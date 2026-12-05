"""扫描版 PDF 按需 OCR 服务：管理独立缓存库 ocr.sqlite3 与隔离 worker 子进程。

- 缓存库位于 <数据目录>/ocr.sqlite3，与 library.sqlite3 完全独立，不进书库备份；
- 原 PDF 只读不改，本机绝对路径只留在服务端与 worker 的 stdin 管道内，不进日志、不回前端；
- worker 以独立子进程运行（BELOW_NORMAL 优先级 + ChildJob），单页超时即 kill。
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

from ..core.windows import ChildJob
from . import ocr_core as core
from .ocr_core import (
    AUTO_RETRY_MS,
    DPI,
    ENGINE_REV,
    FETCH_CHUNK,
    KEY_PATTERN,
    LOW_QUALITY,
    MAX_DB_BYTES,
    MAX_PAGE_CHARS,
    MAX_PIXELS,
    MAX_SIDE,
    MESSAGES,
    PAGE_TIMEOUT_S,
    OcrError,
    classify,
    fingerprint,
    from_ranges,
    page_text,
    quality,
    select_language,
    to_ranges,
    validate_lines,
)

DB_NAME = "ocr.sqlite3"
SCHEMA_VERSION = 1
PROGRESS_THROTTLE_S = 0.15
HELLO_TIMEOUT_S = 15.0
PROBE_TIMEOUT_S = 30.0
GC_BATCH_LIMIT = 2000
CIRCUIT_WINDOW_S = 60.0
CIRCUIT_MAX_FAILURES = 3

PAGES_COLUMNS = frozenset({
    "id", "doc_id", "page", "engine", "lang", "fp", "rev", "status",
    "width", "height", "chars", "quality", "lines", "text", "error",
    "took_ms", "created_at",
})
REQUIRED_TABLES = frozenset({"meta", "docs", "pages", "page_search"})

DDL = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS meta(
  key   TEXT PRIMARY KEY CHECK(length(key) BETWEEN 1 AND 64),
  value TEXT NOT NULL CHECK(length(value) <= 4096)
);
CREATE TABLE IF NOT EXISTS docs(
  doc_id     TEXT PRIMARY KEY CHECK(length(doc_id) BETWEEN 1 AND 100),
  fp         TEXT NOT NULL CHECK(length(fp) BETWEEN 3 AND 64),
  page_count INTEGER NOT NULL CHECK(page_count BETWEEN 0 AND 100000),
  verdict    TEXT NOT NULL CHECK(verdict IN ('unknown','text','mixed','scanned')),
  textless   TEXT NOT NULL DEFAULT '[]',
  blank      TEXT NOT NULL DEFAULT '[]',
  sampled    INTEGER NOT NULL DEFAULT 0,
  probed_at  INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pages(
  id         INTEGER PRIMARY KEY,
  doc_id     TEXT NOT NULL CHECK(length(doc_id) BETWEEN 1 AND 100),
  page       INTEGER NOT NULL CHECK(page BETWEEN 1 AND 100000),
  engine     TEXT NOT NULL CHECK(engine IN ('winrt','vision')),
  lang       TEXT NOT NULL CHECK(length(lang) BETWEEN 2 AND 20),
  fp         TEXT NOT NULL,
  rev        INTEGER NOT NULL,
  status     TEXT NOT NULL CHECK(status IN ('ok','empty','failed')),
  width      INTEGER NOT NULL DEFAULT 0,
  height     INTEGER NOT NULL DEFAULT 0,
  chars      INTEGER NOT NULL DEFAULT 0,
  quality    REAL NOT NULL DEFAULT 0 CHECK(quality BETWEEN 0 AND 1),
  lines      TEXT NOT NULL DEFAULT '[]',
  text       TEXT NOT NULL DEFAULT '',
  error      TEXT NOT NULL DEFAULT '' CHECK(length(error) <= 40),
  took_ms    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(doc_id, page, engine, lang)
);
CREATE INDEX IF NOT EXISTS pages_doc ON pages(doc_id, fp, rev);
CREATE INDEX IF NOT EXISTS pages_age ON pages(created_at);
CREATE VIRTUAL TABLE IF NOT EXISTS page_search USING fts5(text, tokenize='trigram');
PRAGMA user_version=1;
"""


class WorkerHandle:
    """封装 --ocr-worker 子进程的 JSON-lines 往返通信与生命周期清理。"""

    def __init__(self, proc: asyncio.subprocess.Process, job: ChildJob | None):
        self.proc = proc
        self.job = job
        self._closed = False

    def alive(self) -> bool:
        return not self._closed and self.proc.returncode is None

    async def request(self, payload: dict) -> dict:
        if not self.alive() or self.proc.stdin is None or self.proc.stdout is None:
            raise EOFError("worker closed")
        data = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
        self.proc.stdin.write(data)
        await self.proc.stdin.drain()
        raw = await self.proc.stdout.readline()
        if not raw:
            raise EOFError("worker eof")
        resp = json.loads(raw.decode("utf-8"))
        if not isinstance(resp, dict) or resp.get("id") != payload.get("id"):
            raise ValueError("worker protocol mismatch")
        return resp

    def kill(self) -> None:
        self._closed = True
        try:
            if self.proc.returncode is None:
                self.proc.kill()
        except ProcessLookupError:
            pass
        except OSError:
            pass
        if self.job is not None:
            try:
                self.job.close()
            except Exception:
                pass
            self.job = None

    async def quit(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if self.proc.returncode is None and self.proc.stdin is not None:
                self.proc.stdin.write(b'{"op":"quit"}\n')
                await self.proc.stdin.drain()
                try:
                    await asyncio.wait_for(self.proc.wait(), 0.5)
                except asyncio.TimeoutError:
                    self.proc.kill()
                    await self.proc.wait()
        except Exception:
            try:
                if self.proc.returncode is None:
                    self.proc.kill()
            except Exception:
                pass
        finally:
            if self.job is not None:
                try:
                    self.job.close()
                except Exception:
                    pass
                self.job = None

    def close_sync(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if self.proc.returncode is None and self.proc.stdin is not None:
                try:
                    self.proc.stdin.write(b'{"op":"quit"}\n')
                except Exception:
                    pass
            if self.proc.returncode is None:
                self.proc.kill()
        except Exception:
            pass
        finally:
            if self.job is not None:
                try:
                    self.job.close()
                except Exception:
                    pass
                self.job = None


def worker_argv() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable, "--ocr-worker"]
    return [sys.executable, str(Path(__file__).resolve().parents[1] / "main.py"), "--ocr-worker"]


async def spawn_worker() -> WorkerHandle:
    argv = worker_argv()
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        limit=2 * 1024 * 1024,
        creationflags=flags,
    )
    job = None
    try:
        job = ChildJob(proc.pid)
    except Exception:
        job = None
    return WorkerHandle(proc, job)


def _row_to_ocr_page(row: sqlite3.Row, *, cached: bool, text_only: bool = False) -> dict:
    try:
        lines = [] if text_only else json.loads(row["lines"] or "[]")
    except (TypeError, ValueError):
        lines = []
    status = row["status"]
    q = float(row["quality"] or 0.0)
    return {
        "docId": row["doc_id"],
        "page": int(row["page"]),
        "engine": row["engine"],
        "lang": row["lang"],
        "status": status,
        "chars": int(row["chars"] or 0),
        "quality": q,
        "lowQuality": status == "ok" and q < LOW_QUALITY,
        "lines": lines,
        "text": row["text"] or "",
        "tookMs": int(row["took_ms"] or 0),
        "cached": cached,
        "error": row["error"] or "",
    }


def _fts_phrase(query: str) -> str:
    return '"' + query.replace('"', '""') + '"'


class Ocr:
    """扫描版 PDF 轻量 OCR 服务（供 DesktopService 白名单分派）。"""

    def __init__(
        self,
        lib,
        root: Path | str,
        emit,
        log=None,
        *,
        spawn=None,
        clock=time.monotonic,
        now_ms=None,
        sleep=None,
        page_timeout_s: float = PAGE_TIMEOUT_S,
        max_db_bytes: int = MAX_DB_BYTES,
    ):
        self.lib = lib
        self.root = Path(root)
        self.emit = emit
        self.log = log
        self.path = self.root / DB_NAME
        self.db: sqlite3.Connection | None = None
        self.broken = False
        self.spawn = spawn or spawn_worker
        self.clock = clock
        self._now_ms = now_ms or (lambda: int(time.time() * 1000))
        self._sleep = sleep or asyncio.sleep
        self._page_timeout_s = float(page_timeout_s)
        self._max_db_bytes = int(max_db_bytes)

        self._db_lock = threading.RLock()
        self.worker = None
        self.hello: dict | None = None
        self.lock = asyncio.Lock()
        self.batch: asyncio.Task | None = None
        self.batch_doc = ""
        self.batch_state: dict | None = None
        self.failures: list[float] = []
        self._req_id = 0
        self._worker_busy = False
        self._batch_cancelled = False

    def _log(self, event: str, level: str = "info", **fields) -> None:
        if self.log is not None:
            try:
                self.log.write("ocr", event, level, **fields)
            except Exception:
                pass

    # ------------------------------------------------------------ 数据库

    def _close_db_locked(self) -> None:
        if self.db is not None:
            try:
                self.db.close()
            except Exception:
                pass
            self.db = None

    def _connect_locked(self) -> sqlite3.Connection:
        self.root.mkdir(parents=True, exist_ok=True)
        cx = sqlite3.connect(str(self.path), timeout=5, check_same_thread=False)
        cx.row_factory = sqlite3.Row
        return cx

    def _open_db_locked(self) -> sqlite3.Connection:
        if self.broken:
            raise OcrError("OCR_DB")
        if self.db is not None:
            return self.db
        try:
            cx = self._connect_locked()
            try:
                version = cx.execute("PRAGMA user_version").fetchone()[0]
                if version == 0:
                    cx.executescript(DDL)
                    cx.commit()
                    self.db = cx
                    return cx
                if version != SCHEMA_VERSION:
                    raise sqlite3.DatabaseError("version")
                if cx.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise sqlite3.DatabaseError("quick_check")
                tables = {
                    row[0]
                    for row in cx.execute("SELECT name FROM sqlite_master WHERE type='table'")
                }
                if not REQUIRED_TABLES <= tables:
                    raise sqlite3.DatabaseError("tables")
                cols = {row[1] for row in cx.execute("PRAGMA table_info(pages)")}
                if not PAGES_COLUMNS <= cols:
                    raise sqlite3.DatabaseError("columns")
                cx.execute("PRAGMA journal_mode=WAL")
                cx.execute("PRAGMA synchronous=NORMAL")
                self.db = cx
                return cx
            except Exception:
                cx.close()
                raise
        except (sqlite3.DatabaseError, OSError) as exc:
            return self._reset_db_locked(type(exc).__name__)

    def _reset_db_locked(self, reason: str) -> sqlite3.Connection:
        self._close_db_locked()
        corrupt = Path(str(self.path) + ".corrupt")
        try:
            if corrupt.exists():
                corrupt.unlink()
        except OSError:
            pass
        try:
            if self.path.exists():
                self.path.replace(corrupt)
        except OSError:
            pass
        for suffix in ("-wal", "-shm"):
            extra = Path(str(self.path) + suffix)
            try:
                if extra.exists():
                    extra.unlink()
            except OSError:
                pass
        self._log("db-reset", "warn", reason=reason)
        try:
            cx = self._connect_locked()
            cx.executescript(DDL)
            cx.commit()
            self.db = cx
            return cx
        except (sqlite3.DatabaseError, OSError):
            self._close_db_locked()
            self.broken = True
            raise OcrError("OCR_DB") from None

    def _db_bytes_locked(self) -> int:
        total = 0
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(self.path) + suffix)
            try:
                if p.exists():
                    total += p.stat().st_size
            except OSError:
                pass
        return total

    def _purge_doc_locked(self, cx: sqlite3.Connection, doc_id: str) -> int:
        cx.execute("DELETE FROM page_search WHERE rowid IN (SELECT id FROM pages WHERE doc_id=?)", (doc_id,))
        cur = cx.execute("DELETE FROM pages WHERE doc_id=?", (doc_id,))
        cx.execute("DELETE FROM docs WHERE doc_id=?", (doc_id,))
        return int(cur.rowcount or 0)

    def _resolve_sync(self, doc_id: object) -> tuple[Path, str]:
        if not isinstance(doc_id, str) or not KEY_PATTERN.fullmatch(doc_id):
            raise OcrError("OCR_MISSING")
        try:
            doc = self.lib.get(doc_id)
        except Exception:
            raise OcrError("OCR_MISSING") from None
        if not isinstance(doc, dict):
            raise OcrError("OCR_MISSING")
        if doc.get("kind") != "pdf":
            raise OcrError("OCR_NOT_PDF")
        raw_path = doc.get("path")
        if not isinstance(raw_path, str) or not raw_path:
            raise OcrError("OCR_MISSING")
        path = Path(raw_path)
        fp = fingerprint(path)

        with self._db_lock:
            cx = self._open_db_locked()
            row = cx.execute("SELECT fp FROM docs WHERE doc_id=?", (doc_id,)).fetchone()
            stale = row is not None and row["fp"] != fp
            if not stale:
                prow = cx.execute("SELECT fp FROM pages WHERE doc_id=? AND fp!=? LIMIT 1", (doc_id, fp)).fetchone()
                stale = prow is not None
            if stale:
                self._purge_doc_locked(cx, doc_id)
                cx.commit()
        return path, fp

    def _gc_sync(self) -> None:
        try:
            docs = self.lib.list_documents()
            valid_ids = {d["id"] for d in docs if isinstance(d, dict) and isinstance(d.get("id"), str)}
        except Exception:
            return
        with self._db_lock:
            cx = self._open_db_locked()
            doc_ids = {row[0] for row in cx.execute("SELECT doc_id FROM docs")}
            doc_ids.update(row[0] for row in cx.execute("SELECT DISTINCT doc_id FROM pages"))
            orphans = [did for did in doc_ids if did not in valid_ids]
            if not orphans:
                return
            remaining = GC_BATCH_LIMIT
            for did in orphans:
                if remaining <= 0:
                    break
                rows = cx.execute("SELECT id FROM pages WHERE doc_id=? LIMIT ?", (did, remaining)).fetchall()
                ids = [int(r[0]) for r in rows]
                if ids:
                    ph = ",".join("?" * len(ids))
                    cx.execute(f"DELETE FROM page_search WHERE rowid IN ({ph})", ids)
                    cx.execute(f"DELETE FROM pages WHERE id IN ({ph})", ids)
                    remaining -= len(ids)
                left = cx.execute("SELECT 1 FROM pages WHERE doc_id=? LIMIT 1", (did,)).fetchone()
                if left is None:
                    cx.execute("DELETE FROM docs WHERE doc_id=?", (did,))
            cx.commit()

    def _enforce_db_limit_sync(self) -> None:
        with self._db_lock:
            cx = self._open_db_locked()
            if self._db_bytes_locked() <= self._max_db_bytes:
                return
            target = int(self._max_db_bytes * 0.8)
            rows = cx.execute(
                "SELECT doc_id, MAX(created_at) AS last_at FROM pages GROUP BY doc_id ORDER BY last_at ASC"
            ).fetchall()
            for row in rows:
                if self._db_bytes_locked() <= target:
                    break
                self._purge_doc_locked(cx, row["doc_id"])
                cx.commit()
                try:
                    cx.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                except sqlite3.DatabaseError:
                    pass

    def _cache_stats_sync(self) -> tuple[int, int]:
        with self._db_lock:
            cx = self._open_db_locked()
            count = int(cx.execute("SELECT COUNT(*) FROM pages").fetchone()[0])
            return self._db_bytes_locked(), count

    def _read_probe_sync(self, doc_id: str, fp: str) -> dict | None:
        with self._db_lock:
            cx = self._open_db_locked()
            row = cx.execute("SELECT * FROM docs WHERE doc_id=? AND fp=?", (doc_id, fp)).fetchone()
            if row is None:
                return None
            try:
                textless = from_ranges(json.loads(row["textless"] or "[]"))
                blank = from_ranges(json.loads(row["blank"] or "[]"))
            except (TypeError, ValueError):
                textless, blank = [], []
            return {
                "docId": doc_id,
                "pageCount": int(row["page_count"]),
                "verdict": row["verdict"],
                "textless": textless,
                "blank": blank,
                "sampled": int(row["sampled"]),
                "encrypted": False,
            }

    def _write_probe_sync(
        self, doc_id: str, fp: str, page_count: int, verdict: str, textless: list[int], blank: list[int], sampled: int
    ) -> dict:
        ts = self._now_ms()
        with self._db_lock:
            cx = self._open_db_locked()
            cx.execute(
                "INSERT INTO docs(doc_id, fp, page_count, verdict, textless, blank, sampled, probed_at) "
                "VALUES(?,?,?,?,?,?,?,?) "
                "ON CONFLICT(doc_id) DO UPDATE SET fp=excluded.fp, page_count=excluded.page_count, "
                "verdict=excluded.verdict, textless=excluded.textless, blank=excluded.blank, "
                "sampled=excluded.sampled, probed_at=excluded.probed_at",
                (
                    doc_id, fp, int(page_count), verdict,
                    json.dumps(to_ranges(textless)), json.dumps(to_ranges(blank)),
                    int(sampled), ts,
                ),
            )
            cx.commit()
        return {
            "docId": doc_id,
            "pageCount": int(page_count),
            "verdict": verdict,
            "textless": list(textless),
            "blank": list(blank),
            "sampled": int(sampled),
            "encrypted": False,
        }

    def _read_cached_page_sync(self, doc_id: str, page: int, engine: str, lang: str, fp: str) -> sqlite3.Row | None:
        with self._db_lock:
            cx = self._open_db_locked()
            return cx.execute(
                "SELECT * FROM pages WHERE doc_id=? AND page=? AND engine=? AND lang=? AND fp=? AND rev=?",
                (doc_id, page, engine, lang, fp, ENGINE_REV),
            ).fetchone()

    def _write_page_sync(
        self,
        *,
        doc_id: str,
        page: int,
        engine: str,
        lang: str,
        fp: str,
        status: str,
        width: int,
        height: int,
        chars: int,
        q: float,
        lines: list,
        text: str,
        error: str,
        took_ms: int,
    ) -> dict:
        ts = self._now_ms()
        lines_json = json.dumps(lines, ensure_ascii=False, separators=(",", ":"))
        with self._db_lock:
            cx = self._open_db_locked()
            existing = cx.execute(
                "SELECT id FROM pages WHERE doc_id=? AND page=? AND engine=? AND lang=?",
                (doc_id, page, engine, lang),
            ).fetchone()
            if existing is not None:
                row_id = int(existing["id"])
                cx.execute(
                    "UPDATE pages SET fp=?, rev=?, status=?, width=?, height=?, chars=?, quality=?, "
                    "lines=?, text=?, error=?, took_ms=?, created_at=? WHERE id=?",
                    (fp, ENGINE_REV, status, width, height, chars, q, lines_json, text, error[:40], took_ms, ts, row_id),
                )
                cx.execute("DELETE FROM page_search WHERE rowid=?", (row_id,))
            else:
                cur = cx.execute(
                    "INSERT INTO pages(doc_id, page, engine, lang, fp, rev, status, width, height, chars, "
                    "quality, lines, text, error, took_ms, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (doc_id, page, engine, lang, fp, ENGINE_REV, status, width, height, chars, q, lines_json, text, error[:40], took_ms, ts),
                )
                row_id = int(cur.lastrowid)
            if status == "ok" and text:
                cx.execute("INSERT INTO page_search(rowid, text) VALUES(?, ?)", (row_id, text))
            cx.commit()
        return {
            "docId": doc_id,
            "page": page,
            "engine": engine,
            "lang": lang,
            "status": status,
            "chars": chars,
            "quality": q,
            "lowQuality": status == "ok" and q < LOW_QUALITY,
            "lines": lines,
            "text": text,
            "tookMs": took_ms,
            "cached": False,
            "error": error[:40],
        }

    def _read_pages_sync(self, doc_id: str, fp: str, from_page: int, limit: int, lang: str, text_only: bool) -> list[dict]:
        end_page = from_page + limit - 1
        with self._db_lock:
            cx = self._open_db_locked()
            if lang and lang != "auto":
                rows = cx.execute(
                    "SELECT * FROM pages WHERE doc_id=? AND fp=? AND rev=? AND page BETWEEN ? AND ? "
                    "AND (engine='vision' OR lang=?) "
                    "ORDER BY page ASC, CASE WHEN engine='vision' THEN 0 ELSE 1 END, created_at DESC",
                    (doc_id, fp, ENGINE_REV, from_page, end_page, lang),
                ).fetchall()
            else:
                rows = cx.execute(
                    "SELECT * FROM pages WHERE doc_id=? AND fp=? AND rev=? AND page BETWEEN ? AND ? "
                    "ORDER BY page ASC, CASE WHEN engine='vision' THEN 0 ELSE 1 END, created_at DESC",
                    (doc_id, fp, ENGINE_REV, from_page, end_page),
                ).fetchall()
        seen: set[tuple[int, str]] = set()
        out: list[dict] = []
        for row in rows:
            key = (int(row["page"]), row["engine"])
            if key in seen:
                continue
            seen.add(key)
            out.append(_row_to_ocr_page(row, cached=True, text_only=text_only))
        return out

    def _cached_ok_pages_sync(self, doc_id: str, fp: str, lang: str) -> set[int]:
        with self._db_lock:
            cx = self._open_db_locked()
            rows = cx.execute(
                "SELECT page FROM pages WHERE doc_id=? AND fp=? AND rev=? AND engine='winrt' AND lang=? "
                "AND status IN ('ok','empty')",
                (doc_id, fp, ENGINE_REV, lang),
            ).fetchall()
            return {int(r[0]) for r in rows}

    # ------------------------------------------------------------ worker 通信

    def _prune_failures(self) -> None:
        now = self.clock()
        self.failures = [t for t in self.failures if now - t < CIRCUIT_WINDOW_S]

    def _record_failure(self) -> None:
        self._prune_failures()
        self.failures.append(self.clock())

    def _check_circuit(self) -> None:
        self._prune_failures()
        if len(self.failures) > CIRCUIT_MAX_FAILURES:
            raise OcrError("OCR_WORKER")

    def _kill_worker(self) -> None:
        w = self.worker
        self.worker = None
        if w is not None:
            try:
                w.kill()
            except Exception:
                pass

    async def _ensure_worker(self):
        if self.worker is not None and self.worker.alive():
            return self.worker
        self.worker = await self.spawn()
        return self.worker

    async def _call_worker_locked(self, op: str, payload: dict, timeout_s: float) -> dict:
        self._check_circuit()
        self._req_id += 1
        req = {"id": self._req_id, "op": op, **payload}
        worker = await self._ensure_worker()
        self._worker_busy = True
        try:
            resp = await asyncio.wait_for(worker.request(req), timeout_s)
        except asyncio.TimeoutError:
            self._kill_worker()
            self._record_failure()
            self._log("worker-timeout", "warn", op=op)
            raise OcrError("OCR_TIMEOUT") from None
        except asyncio.CancelledError:
            self._kill_worker()
            raise
        except Exception as exc:
            self._kill_worker()
            self._record_failure()
            self._log("worker-error", "warn", op=op, kind=type(exc).__name__)
            raise OcrError("OCR_WORKER") from None
        finally:
            self._worker_busy = False

        if resp.get("recycle"):
            old = self.worker
            self.worker = None
            if old is not None:
                try:
                    await old.quit()
                except Exception:
                    old.kill()
        return resp

    async def _ensure_hello(self, *, refresh: bool = False) -> dict:
        if self.hello is not None and not refresh:
            return self.hello
        async with self.lock:
            if self.hello is not None and not refresh:
                return self.hello
            try:
                resp = await self._call_worker_locked("hello", {}, HELLO_TIMEOUT_S)
            except OcrError:
                self.hello = {
                    "available": False,
                    "languages": [],
                    "maxDim": 10_000,
                    "reason": "OCR_UNAVAILABLE",
                }
                return self.hello
            if not resp.get("ok"):
                code = resp.get("code")
                reason = code if code in ("OCR_UNAVAILABLE", "OCR_NO_LANGUAGE") else "OCR_UNAVAILABLE"
                self.hello = {"available": False, "languages": [], "maxDim": 10_000, "reason": reason}
                return self.hello
            langs = [str(x) for x in (resp.get("languages") or []) if isinstance(x, str) and x.strip()]
            reason = "" if langs else "OCR_NO_LANGUAGE"
            self.hello = {
                "available": bool(langs),
                "languages": langs,
                "maxDim": int(resp.get("maxDim") or 10_000),
                "reason": reason,
            }
            return self.hello

    # ------------------------------------------------------------ 命令实现

    async def ocr_status(self, refresh: bool = False) -> dict:
        batch_info = None
        if self.batch is not None and not self.batch.done() and self.batch_state is not None:
            batch_info = {
                "docId": self.batch_doc,
                "done": int(self.batch_state.get("done", 0)),
                "total": int(self.batch_state.get("total", 0)),
            }

        db_broken = False
        cache_bytes = 0
        cache_pages = 0
        try:
            await asyncio.to_thread(self._gc_sync)
            cache_bytes, cache_pages = await asyncio.to_thread(self._cache_stats_sync)
        except OcrError:
            db_broken = True

        hello = await self._ensure_hello(refresh=bool(refresh))
        langs = list(hello.get("languages") or [])
        zh_hans = any(t.lower().startswith("zh-hans") for t in langs)
        reason = "OCR_DB" if db_broken else (hello.get("reason") or ("" if langs else "OCR_NO_LANGUAGE"))
        available = bool(langs) and not db_broken and reason == ""
        return {
            "available": available,
            "engine": "winrt",
            "rev": ENGINE_REV,
            "languages": langs,
            "zhHans": zh_hans,
            "reason": reason,
            "cacheBytes": cache_bytes,
            "cachePages": cache_pages,
            "batch": batch_info,
        }

    async def ocr_probe(self, docId: str, refresh: bool = False) -> dict:
        path, fp = await asyncio.to_thread(self._resolve_sync, docId)
        if not refresh:
            cached = await asyncio.to_thread(self._read_probe_sync, docId, fp)
            if cached is not None:
                return cached
        async with self.lock:
            resp = await self._call_worker_locked(
                "probe", {"path": str(path), "pages": None, "thumb": True}, PROBE_TIMEOUT_S
            )
        if not resp.get("ok"):
            code = str(resp.get("code") or "OCR_RENDER")
            if code == "OCR_ENCRYPTED":
                return {
                    "docId": docId,
                    "pageCount": 0,
                    "verdict": "unknown",
                    "textless": [],
                    "blank": [],
                    "sampled": 0,
                    "encrypted": True,
                }
            raise OcrError(code)
        if resp.get("encrypted"):
            return {
                "docId": docId,
                "pageCount": int(resp.get("pageCount") or 0),
                "verdict": "unknown",
                "textless": [],
                "blank": [],
                "sampled": 0,
                "encrypted": True,
            }
        samples = resp.get("pages") or []
        page_count = int(resp.get("pageCount") or 0)
        verdict, textless, blank = classify(samples)
        return await asyncio.to_thread(
            self._write_probe_sync, docId, fp, page_count, verdict, textless, blank, len(samples)
        )

    async def ocr_page(self, docId: str, page: int, lang: str = "auto", force: bool = False) -> dict:
        if isinstance(page, bool) or not isinstance(page, int) or not 1 <= page <= 100_000:
            raise OcrError("OCR_PAGE_RANGE")
        path, fp = await asyncio.to_thread(self._resolve_sync, docId)
        hello = await self._ensure_hello()
        if not hello.get("available"):
            raise OcrError(hello.get("reason") or "OCR_UNAVAILABLE")
        actual_lang = select_language(hello["languages"], lang)

        if not force:
            row = await asyncio.to_thread(self._read_cached_page_sync, docId, page, "winrt", actual_lang, fp)
            if row is not None:
                if row["status"] in ("ok", "empty"):
                    return _row_to_ocr_page(row, cached=True)
                if row["status"] == "failed" and self._now_ms() - int(row["created_at"]) < AUTO_RETRY_MS:
                    return _row_to_ocr_page(row, cached=True)

        async with self.lock:
            try:
                resp = await self._call_worker_locked(
                    "page",
                    {
                        "path": str(path),
                        "page": page,
                        "lang": actual_lang,
                        "dpi": DPI,
                        "maxSide": MAX_SIDE,
                        "maxPixels": MAX_PIXELS,
                    },
                    self._page_timeout_s,
                )
            except OcrError as exc:
                if exc.code in ("OCR_TIMEOUT", "OCR_WORKER", "OCR_RENDER", "OCR_TOO_LARGE"):
                    await asyncio.to_thread(
                        self._write_page_sync,
                        doc_id=docId, page=page, engine="winrt", lang=actual_lang, fp=fp,
                        status="failed", width=0, height=0, chars=0, q=0.0, lines=[], text="",
                        error=exc.code, took_ms=0,
                    )
                raise

        if not resp.get("ok"):
            code = str(resp.get("code") or "OCR_RENDER")
            if code not in ("OCR_ENCRYPTED", "OCR_MISSING", "OCR_PAGE_RANGE"):
                await asyncio.to_thread(
                    self._write_page_sync,
                    doc_id=docId, page=page, engine="winrt", lang=actual_lang, fp=fp,
                    status="failed", width=0, height=0, chars=0, q=0.0, lines=[], text="",
                    error=code, took_ms=0,
                )
            raise OcrError(code)

        return await asyncio.to_thread(self._store_worker_page_sync, docId, page, actual_lang, fp, resp)

    def _store_worker_page_sync(self, doc_id: str, page: int, lang: str, fp: str, resp: dict) -> dict:
        lines = validate_lines(resp.get("lines", []))
        text = page_text(lines)
        chars = len("".join(text.split()))
        status = "empty" if (not lines or chars < 4) else "ok"
        q = quality(lines) if status == "ok" else 0.0
        width = max(0, int(resp.get("width") or 0))
        height = max(0, int(resp.get("height") or 0))
        took_ms = max(0, int(round(float(resp.get("renderMs") or 0) + float(resp.get("ocrMs") or 0))))
        return self._write_page_sync(
            doc_id=doc_id,
            page=page,
            engine="winrt",
            lang=lang,
            fp=fp,
            status=status,
            width=width,
            height=height,
            chars=chars,
            q=q,
            lines=lines if status == "ok" else [],
            text=text if status == "ok" else "",
            error="",
            took_ms=took_ms,
        )

    async def ocr_pages(
        self,
        docId: str,
        fromPage: int = 1,
        limit: int = FETCH_CHUNK,
        lang: str = "auto",
        textOnly: bool = False,
    ) -> dict:
        if isinstance(fromPage, bool) or not isinstance(fromPage, int) or fromPage < 1:
            raise OcrError("OCR_PAGE_RANGE")
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
            limit = FETCH_CHUNK
        limit = min(FETCH_CHUNK, limit)
        _path, fp = await asyncio.to_thread(self._resolve_sync, docId)
        target_lang = lang
        if lang == "auto" and self.hello and self.hello.get("languages"):
            target_lang = select_language(self.hello["languages"], "auto")
        pages = await asyncio.to_thread(self._read_pages_sync, docId, fp, fromPage, limit, target_lang, bool(textOnly))
        return {"pages": pages, "next": fromPage + limit}

    async def ocr_put_text(self, docId: str, page: int, text: str) -> dict:
        """写入 AI 识图高精度识别结果（路线 C）：engine 固定 'vision'，单块 lines 经 validate_lines 校验。"""
        if isinstance(page, bool) or not isinstance(page, int) or page < 1 or page > 100_000:
            raise OcrError("OCR_PAGE_RANGE")
        if not isinstance(text, str):
            raise OcrError("OCR_WORKER")
        cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text.replace("\r\n", "\n").replace("\r", "\n")).strip()
        if not cleaned or len(cleaned) > MAX_PAGE_CHARS:
            raise OcrError("OCR_WORKER")
        lines = validate_lines([[0.0, 0.0, 1.0, 1.0, cleaned]], max_line_chars=MAX_PAGE_CHARS)
        if not lines:
            raise OcrError("OCR_WORKER")
        _path, fp = await asyncio.to_thread(self._resolve_sync, docId)
        chars = len("".join(cleaned.split()))
        stored = await asyncio.to_thread(
            self._write_page_sync,
            doc_id=docId,
            page=page,
            engine="vision",
            lang="vision",
            fp=fp,
            status="ok",
            width=0,
            height=0,
            chars=chars,
            q=1.0,
            lines=lines,
            text=cleaned,
            error="",
            took_ms=0,
        )
        await asyncio.to_thread(self._enforce_db_limit_sync)
        return stored

    async def ocr_batch(
        self,
        docId: str,
        pages="textless",
        lang: str = "auto",
        cpu: str = "low",
        onProgress=None,
    ) -> dict:
        if self.batch is not None and not self.batch.done():
            if self.batch_doc == docId:
                return {"attached": True}
            raise OcrError("OCR_BUSY")

        path, fp = await asyncio.to_thread(self._resolve_sync, docId)
        hello = await self._ensure_hello()
        if not hello.get("available"):
            raise OcrError(hello.get("reason") or "OCR_UNAVAILABLE")
        actual_lang = select_language(hello["languages"], lang)
        low_cpu = cpu != "normal"

        self.batch = asyncio.current_task()
        self.batch_doc = docId
        self._batch_cancelled = False
        state = {"done": 0, "total": 0, "failed": 0, "skipped": 0}
        self.batch_state = state
        last_emit = -1e9
        disconnected = False

        async def emit_progress(phase: str, *, page: int = 0, message: str = "", eta_ms: int = 0, force: bool = False) -> bool:
            nonlocal last_emit, disconnected
            if onProgress is None or disconnected:
                return not disconnected
            now = self.clock()
            if not force and (now - last_emit) < PROGRESS_THROTTLE_S:
                return True
            last_emit = now
            event = {
                "type": "progress",
                "phase": phase,
                "docId": docId,
                "done": state["done"],
                "total": state["total"],
                "failed": state["failed"],
                "skipped": state["skipped"],
                "page": page,
                "message": message,
                "etaMs": int(max(0, eta_ms)),
            }
            try:
                await self.emit(onProgress, event)
                return True
            except ConnectionError:
                disconnected = True
                return False

        try:
            if not await emit_progress("start", force=True):
                return {"done": 0, "failed": 0, "skipped": 0, "cancelled": True}

            if pages in ("textless", "all"):
                all_samples: list[dict] = []
                page_count = 0
                start_p = 1
                while True:
                    if self._batch_cancelled:
                        await emit_progress("cancelled", force=True)
                        return {"done": 0, "failed": 0, "skipped": 0, "cancelled": True}
                    chunk = list(range(start_p, start_p + 50)) if page_count == 0 else list(
                        range(start_p, min(page_count, start_p + 49) + 1)
                    )
                    async with self.lock:
                        resp = await self._call_worker_locked(
                            "probe", {"path": str(path), "pages": chunk, "thumb": True}, PROBE_TIMEOUT_S
                        )
                    if not resp.get("ok"):
                        code = str(resp.get("code") or "OCR_RENDER")
                        await emit_progress("failed", message=MESSAGES.get(code, ""), force=True)
                        raise OcrError(code)
                    if resp.get("encrypted"):
                        await emit_progress("failed", message=MESSAGES["OCR_ENCRYPTED"], force=True)
                        raise OcrError("OCR_ENCRYPTED")
                    page_count = int(resp.get("pageCount") or 0)
                    all_samples.extend(resp.get("pages") or [])
                    if not await emit_progress("probe", page=min(page_count, start_p + 49), force=(start_p == 1)):
                        return {"done": 0, "failed": 0, "skipped": 0, "cancelled": True}
                    start_p += 50
                    if start_p > page_count:
                        break
                verdict, textless, blank = classify(all_samples)
                await asyncio.to_thread(
                    self._write_probe_sync, docId, fp, page_count, verdict, textless, blank, len(all_samples)
                )
                blank_set = set(blank)
                if pages == "textless":
                    candidates = [p for p in textless if p not in blank_set]
                else:
                    candidates = [p for p in range(1, page_count + 1) if p not in blank_set]
            elif isinstance(pages, list):
                candidates = from_ranges(pages)
            else:
                raise OcrError("OCR_PAGE_RANGE")

            cached_pages = await asyncio.to_thread(self._cached_ok_pages_sync, docId, fp, actual_lang)
            targets = [p for p in candidates if p not in cached_pages]
            state["skipped"] = len(candidates) - len(targets)
            state["total"] = len(targets)

            recent_ms: deque[float] = deque(maxlen=10)
            consecutive_fail = 0

            for idx, page_no in enumerate(targets):
                if self._batch_cancelled:
                    await emit_progress("cancelled", page=page_no, force=True)
                    return {"done": state["done"], "failed": state["failed"], "skipped": state["skipped"], "cancelled": True}

                if fingerprint(path) != fp:
                    await asyncio.to_thread(self._resolve_sync, docId)
                    await emit_progress("failed", page=page_no, message=MESSAGES["OCR_CHANGED"], force=True)
                    raise OcrError("OCR_CHANGED")

                page_err = ""
                took = 0.0
                try:
                    async with self.lock:
                        resp = await self._call_worker_locked(
                            "page",
                            {
                                "path": str(path),
                                "page": page_no,
                                "lang": actual_lang,
                                "dpi": DPI,
                                "maxSide": MAX_SIDE,
                                "maxPixels": MAX_PIXELS,
                            },
                            self._page_timeout_s,
                        )
                    if not resp.get("ok"):
                        page_err = str(resp.get("code") or "OCR_RENDER")
                    else:
                        stored = await asyncio.to_thread(
                            self._store_worker_page_sync, docId, page_no, actual_lang, fp, resp
                        )
                        took = float(stored.get("tookMs") or 0)
                except OcrError as exc:
                    page_err = exc.code

                if page_err:
                    consecutive_fail += 1
                    state["failed"] += 1
                    await asyncio.to_thread(
                        self._write_page_sync,
                        doc_id=docId, page=page_no, engine="winrt", lang=actual_lang, fp=fp,
                        status="failed", width=0, height=0, chars=0, q=0.0, lines=[], text="",
                        error=page_err, took_ms=0,
                    )
                else:
                    consecutive_fail = 0
                    state["done"] += 1
                    if took > 0:
                        recent_ms.append(took)

                remaining = len(targets) - (idx + 1)
                avg_ms = (sum(recent_ms) / len(recent_ms)) if recent_ms else 500.0
                eta_ms = int(remaining * avg_ms)
                is_edge = idx == 0 or idx == len(targets) - 1
                if not await emit_progress("page", page=page_no, eta_ms=eta_ms, force=is_edge):
                    return {"done": state["done"], "failed": state["failed"], "skipped": state["skipped"], "cancelled": True}

                if consecutive_fail >= 3:
                    await emit_progress("failed", page=page_no, message=MESSAGES.get(page_err, ""), force=True)
                    return {"done": state["done"], "failed": state["failed"], "skipped": state["skipped"], "cancelled": False}

                if low_cpu and remaining > 0:
                    await self._sleep(0.15)

            await asyncio.to_thread(self._enforce_db_limit_sync)
            await emit_progress("done", force=True)
            return {"done": state["done"], "failed": state["failed"], "skipped": state["skipped"], "cancelled": False}
        except asyncio.CancelledError:
            await emit_progress("cancelled", force=True)
            return {"done": state["done"], "failed": state["failed"], "skipped": state["skipped"], "cancelled": True}
        finally:
            self.batch = None
            self.batch_doc = ""
            self.batch_state = None
            self._batch_cancelled = False

    async def ocr_cancel(self, docId: str | None = None) -> bool:
        if docId is not None and self.batch_doc and self.batch_doc != docId:
            return True
        self._batch_cancelled = True
        if self.batch is not None and not self.batch.done():
            self.batch.cancel()
        if self._worker_busy:
            self._kill_worker()
        return True

    async def ocr_clear(self, docId: str | None = None) -> dict:
        if docId is None:
            await self.ocr_cancel()
            task = self.batch
            if task is not None and not task.done():
                try:
                    await asyncio.wait_for(asyncio.shield(task), 1.0)
                except Exception:
                    pass
            cleared_bytes = await asyncio.to_thread(self._clear_all_sync)
            return {"cleared": "all", "bytes": cleared_bytes}
        if not isinstance(docId, str) or not KEY_PATTERN.fullmatch(docId):
            raise OcrError("OCR_MISSING")
        deleted = await asyncio.to_thread(self._clear_doc_sync, docId)
        return {"cleared": docId, "pages": deleted}

    def _clear_all_sync(self) -> int:
        with self._db_lock:
            before = self._db_bytes_locked()
            self._close_db_locked()
            for suffix in ("", "-wal", "-shm", ".corrupt"):
                p = Path(str(self.path) + suffix)
                try:
                    if p.exists():
                        p.unlink()
                except OSError:
                    pass
            self.broken = False
            self._open_db_locked()
            return before

    def _clear_doc_sync(self, doc_id: str) -> int:
        with self._db_lock:
            cx = self._open_db_locked()
            deleted = self._purge_doc_locked(cx, doc_id)
            cx.commit()
            return deleted

    async def ocr_search(self, query: str, limit: int = 50) -> list[dict]:
        if not isinstance(query, str):
            return []
        q = query.strip()
        if not q:
            return []
        if isinstance(limit, bool) or not isinstance(limit, int):
            limit = 50
        limit = max(1, min(50, limit))
        return await asyncio.to_thread(self._search_sync, q, limit)

    def _search_sync(self, query: str, limit: int) -> list[dict]:
        with self._db_lock:
            cx = self._open_db_locked()
            rows = None
            if len(query) >= 3:
                try:
                    rows = cx.execute(
                        "SELECT p.doc_id, p.page, p.fp FROM page_search s "
                        "JOIN pages p ON p.id = s.rowid "
                        "WHERE s.text MATCH ? AND p.status='ok' AND p.rev=? "
                        "ORDER BY p.doc_id, p.page LIMIT 20000",
                        (_fts_phrase(query), ENGINE_REV),
                    ).fetchall()
                except sqlite3.OperationalError:
                    rows = None
            if rows is None:
                rows = cx.execute(
                    "SELECT doc_id, page, fp FROM pages "
                    "WHERE status='ok' AND rev=? AND instr(lower(text), lower(?)) > 0 "
                    "ORDER BY doc_id, page LIMIT 20000",
                    (ENGINE_REV, query),
                ).fetchall()

        # 只返回文档库中仍存在且文件指纹仍有效的书
        fp_cache: dict[str, str | None] = {}
        grouped: dict[str, set[int]] = {}
        for row in rows:
            did = row["doc_id"]
            if did not in fp_cache:
                try:
                    doc = self.lib.get(did)
                    if isinstance(doc, dict) and doc.get("kind") == "pdf" and doc.get("path"):
                        fp_cache[did] = fingerprint(doc["path"])
                    else:
                        fp_cache[did] = None
                except Exception:
                    fp_cache[did] = None
            cur_fp = fp_cache[did]
            if cur_fp is None or row["fp"] != cur_fp:
                continue
            grouped.setdefault(did, set()).add(int(row["page"]))

        results = []
        for did, pset in grouped.items():
            ordered = sorted(pset)
            results.append({"docId": did, "pages": ordered[:5], "hits": len(ordered)})
        results.sort(key=lambda r: (-r["hits"], r["docId"]))
        return results[:limit]

    async def ocr_open_language_settings(self) -> bool:
        def _open():
            import pythoncom

            pythoncom.CoInitialize()
            try:
                os.startfile("ms-settings:regionlanguage")
            finally:
                pythoncom.CoUninitialize()
            return True

        return await asyncio.to_thread(_open)

    def close(self) -> None:
        self._batch_cancelled = True
        w = self.worker
        self.worker = None
        if w is not None:
            try:
                w.close_sync()
            except Exception:
                try:
                    w.kill()
                except Exception:
                    pass
        with self._db_lock:
            self._close_db_locked()
