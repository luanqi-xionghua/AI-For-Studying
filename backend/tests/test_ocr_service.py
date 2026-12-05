"""OCR 服务单元测试：注入 FakeLibrary 与 FakeWorker，不依赖真实 Qt/WinRT。"""

import asyncio
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.services.ocr import Ocr
from backend.services.ocr_core import ENGINE_REV, OcrError


class FakeLibrary:
    def __init__(self, root: Path):
        self.root = root
        self.docs: dict[str, dict] = {}

    def add(self, doc_id: str, path: Path, kind: str = "pdf"):
        self.docs[doc_id] = {"id": doc_id, "path": str(path), "kind": kind, "name": path.name}

    def remove(self, doc_id: str):
        self.docs.pop(doc_id, None)

    def get(self, doc_id: str):
        if doc_id not in self.docs:
            raise ValueError("文档不在文档库中")
        return dict(self.docs[doc_id])

    def list_documents(self, query=None):
        return list(self.docs.values())


class FakeLog:
    def __init__(self):
        self.entries = []

    def write(self, source, event, level="info", **fields):
        self.entries.append((source, event, level, fields))
        return True


class FakeWorker:
    def __init__(self, handler):
        self._handler = handler
        self.calls: list[dict] = []
        self.killed = False
        self.quit_called = False
        self._alive = True

    def alive(self) -> bool:
        return self._alive and not self.killed

    async def request(self, payload: dict) -> dict:
        self.calls.append(dict(payload))
        resp = await self._handler(payload, self)
        if resp.get("recycle"):
            self._alive = False
        return resp

    def kill(self) -> None:
        self.killed = True
        self._alive = False

    async def quit(self) -> None:
        self.quit_called = True
        self._alive = False

    def close_sync(self) -> None:
        self.quit_called = True
        self._alive = False


class OcrServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="kaizhi-ocr-svc-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.lib = FakeLibrary(self.root)
        self.log = FakeLog()
        self.events: list[tuple[str, dict]] = []
        self.now_s = 100.0
        self.now_ms_val = 1_700_000_000_000
        self.workers: list[FakeWorker] = []

        self.pdf1 = self.root / "book1.pdf"
        self.pdf1.write_bytes(b"%PDF-1.4\nbook1-v1")
        self.pdf2 = self.root / "book2.pdf"
        self.pdf2.write_bytes(b"%PDF-1.4\nbook2-v1")
        self.word1 = self.root / "notes.docx"
        self.word1.write_bytes(b"PK\x03\x04fake-docx")

        self.lib.add("doc-1", self.pdf1, "pdf")
        self.lib.add("doc-2", self.pdf2, "pdf")
        self.lib.add("doc-word", self.word1, "word")

    def make_service(self, handler, *, emit=None, page_timeout_s=1.0):
        async def default_emit(channel, event):
            self.events.append((channel, event))

        async def spawn():
            w = FakeWorker(handler)
            self.workers.append(w)
            return w

        async def fast_sleep(_delay):
            self.now_s += 0.05

        svc = Ocr(
            self.lib,
            self.root,
            emit or default_emit,
            self.log,
            spawn=spawn,
            clock=lambda: self.now_s,
            now_ms=lambda: self.now_ms_val,
            sleep=fast_sleep,
            page_timeout_s=page_timeout_s,
        )
        self.addCleanup(svc.close)
        return svc

    @staticmethod
    def default_handler(page_count=5, languages=("zh-Hans-CN", "en-US")):
        async def handle(req, _w):
            op = req["op"]
            if op == "hello":
                return {"id": req["id"], "ok": True, "engine": "winrt", "rev": ENGINE_REV, "languages": list(languages), "maxDim": 10000, "pid": 42}
            if op == "probe":
                pages = req.get("pages") or list(range(1, page_count + 1))
                pages = [p for p in pages if 1 <= p <= page_count]
                return {
                    "id": req["id"],
                    "ok": True,
                    "pageCount": page_count,
                    "encrypted": False,
                    "pages": [{"page": p, "chars": 0, "ink": 0.12, "w": 595, "h": 842} for p in pages],
                }
            if op == "page":
                p = req["page"]
                return {
                    "id": req["id"],
                    "ok": True,
                    "width": 1653,
                    "height": 2339,
                    "angle": 0.0,
                    "lines": [[0.1, 0.1, 0.8, 0.14, f"第{p}页 线性代数特征值与矩阵分解测试内容"]],
                    "renderMs": 20,
                    "ocrMs": 80,
                }
            return {"id": req["id"], "ok": False, "code": "OCR_WORKER"}

        return handle

    async def test_cache_hit_and_fp_change_and_rev_miss(self):
        svc = self.make_service(self.default_handler())

        r1 = await svc.ocr_page("doc-1", 1)
        self.assertEqual(r1["status"], "ok")
        self.assertFalse(r1["cached"])
        self.assertEqual(r1["lang"], "zh-Hans-CN")
        self.assertIn("第1页", r1["text"])

        # Second read hits cache and does NOT call worker again
        calls_before = sum(len(w.calls) for w in self.workers)
        r2 = await svc.ocr_page("doc-1", 1)
        self.assertTrue(r2["cached"])
        self.assertEqual(sum(len(w.calls) for w in self.workers), calls_before)

        # ocr_pages pure cache read does not spawn worker even on a fresh service
        svc2 = self.make_service(self.default_handler())
        workers_before = len(self.workers)
        res = await svc2.ocr_pages("doc-1", fromPage=1, limit=10)
        self.assertEqual(len(res["pages"]), 1)
        self.assertEqual(len(self.workers), workers_before)

        # rev mismatch -> treated as miss
        with svc._db_lock:
            cx = svc._open_db_locked()
            cx.execute("UPDATE pages SET rev=0 WHERE doc_id='doc-1'")
            cx.commit()
        r3 = await svc.ocr_page("doc-1", 1)
        self.assertFalse(r3["cached"])
        self.assertGreater(sum(len(w.calls) for w in self.workers), calls_before)

        # File fingerprint changes -> purges old cache and re-runs OCR
        self.pdf1.write_bytes(b"%PDF-1.4\nbook1-v2-modified-size")
        r4 = await svc.ocr_page("doc-1", 1)
        self.assertFalse(r4["cached"])

    async def test_batch_resume_and_progress_throttle(self):
        svc = self.make_service(self.default_handler(page_count=5))
        # Pre-cache page 1 and 2
        await svc.ocr_page("doc-1", 1)
        await svc.ocr_page("doc-1", 2)

        async def timed_handler(req, w):
            res = await self.default_handler(page_count=5)(req, w)
            if req["op"] == "page":
                self.now_s += 0.05  # slower than 0.15s throttle on middle pages
            return res

        svc.worker = None
        svc.spawn = lambda: self._spawn_one(timed_handler)

        result = await svc.ocr_batch("doc-1", pages="textless", cpu="normal", onProgress="ch-1")
        self.assertEqual(result, {"done": 3, "failed": 0, "skipped": 2, "cancelled": False})

        phases = [ev["phase"] for _, ev in self.events]
        self.assertEqual(phases[0], "start")
        self.assertEqual(phases[-1], "done")
        # 3 target pages: page 1 (forced), page 2 (+0.05s < 0.15s throttled!), page 3 (forced)
        page_events = [ev for _, ev in self.events if ev["phase"] == "page"]
        self.assertEqual([ev["page"] for ev in page_events], [3, 5])

    async def _spawn_one(self, handler):
        w = FakeWorker(handler)
        self.workers.append(w)
        return w

    async def test_batch_three_consecutive_failures_stop(self):
        async def failing_handler(req, w):
            if req["op"] == "page":
                return {"id": req["id"], "ok": False, "code": "OCR_RENDER"}
            return await self.default_handler(page_count=6)(req, w)

        svc = self.make_service(failing_handler)
        result = await svc.ocr_batch("doc-1", pages="textless", cpu="normal", onProgress="ch-fail")
        self.assertEqual(result["done"], 0)
        self.assertEqual(result["failed"], 3)
        self.assertFalse(result["cancelled"])
        self.assertEqual(self.events[-1][1]["phase"], "failed")

    async def test_single_page_timeout_kills_worker_and_caches_failure(self):
        async def slow_handler(req, w):
            if req["op"] == "page":
                await asyncio.sleep(5)
            return await self.default_handler()(req, w)

        svc = self.make_service(slow_handler, page_timeout_s=0.05)
        with self.assertRaises(OcrError) as ctx:
            await svc.ocr_page("doc-1", 1)
        self.assertEqual(ctx.exception.code, "OCR_TIMEOUT")
        self.assertTrue(self.workers[-1].killed)

        # Within 10 minutes, non-force returns cached failed result without calling worker
        calls_now = sum(len(w.calls) for w in self.workers)
        cached_fail = await svc.ocr_page("doc-1", 1)
        self.assertEqual(cached_fail["status"], "failed")
        self.assertEqual(cached_fail["error"], "OCR_TIMEOUT")
        self.assertTrue(cached_fail["cached"])
        self.assertEqual(sum(len(w.calls) for w in self.workers), calls_now)

    async def test_batch_cancel_and_busy_and_attach(self):
        started = asyncio.Event()
        gate = asyncio.Event()

        async def gated_handler(req, w):
            if req["op"] == "page":
                started.set()
                await gate.wait()
            return await self.default_handler(page_count=4)(req, w)

        svc = self.make_service(gated_handler, page_timeout_s=5.0)
        task = asyncio.create_task(svc.ocr_batch("doc-1", pages="textless", cpu="normal", onProgress="ch-c"))
        await asyncio.wait_for(started.wait(), 2.0)

        # Second doc gets OCR_BUSY; same doc attaches
        with self.assertRaises(OcrError) as ctx:
            await svc.ocr_batch("doc-2", pages="textless")
        self.assertEqual(ctx.exception.code, "OCR_BUSY")
        self.assertEqual(await svc.ocr_batch("doc-1", pages="textless"), {"attached": True})

        await svc.ocr_cancel("doc-1")
        res = await asyncio.wait_for(task, 2.0)
        self.assertTrue(res["cancelled"])
        self.assertTrue(any(ev["phase"] == "cancelled" for _, ev in self.events))
        self.assertTrue(self.workers[-1].killed)

    async def test_batch_stops_silently_on_connection_error(self):
        async def broken_emit(_ch, _ev):
            raise ConnectionError("window closed")

        svc = self.make_service(self.default_handler(page_count=3), emit=broken_emit)
        res = await svc.ocr_batch("doc-1", pages="textless", cpu="normal", onProgress="ch-dead")
        self.assertTrue(res["cancelled"])
        self.assertEqual(res["done"], 0)

    async def test_corrupt_db_rebuilds_and_unrecoverable_raises_ocr_db(self):
        db_path = self.root / "ocr.sqlite3"
        db_path.write_bytes(b"not a valid sqlite database file at all")

        svc = self.make_service(self.default_handler())
        status = await svc.ocr_status()
        self.assertTrue(status["available"])
        self.assertEqual(status["reason"], "")
        self.assertTrue((self.root / "ocr.sqlite3.corrupt").exists())
        self.assertTrue(any(ev == "db-reset" for _, ev, _, _ in self.log.entries))

        # Unrecoverable rebuild -> OCR_DB
        svc.close()
        svc2 = self.make_service(self.default_handler())
        with patch.object(svc2, "_connect_locked", side_effect=sqlite3.DatabaseError("disk full")):
            st2 = await svc2.ocr_status()
            self.assertFalse(st2["available"])
            self.assertEqual(st2["reason"], "OCR_DB")
            with self.assertRaises(OcrError) as ctx:
                await svc2.ocr_page("doc-1", 1)
            self.assertEqual(ctx.exception.code, "OCR_DB")

    async def test_clear_gc_search_and_not_pdf(self):
        svc = self.make_service(self.default_handler())

        # Word doc rejected with OCR_NOT_PDF
        with self.assertRaises(OcrError) as ctx:
            await svc.ocr_page("doc-word", 1)
        self.assertEqual(ctx.exception.code, "OCR_NOT_PDF")

        await svc.ocr_page("doc-1", 1)
        await svc.ocr_page("doc-2", 2)

        # Search >= 3 chars (FTS5 trigram) and < 3 chars (instr)
        hits_long = await svc.ocr_search("线性代数")
        self.assertEqual({h["docId"] for h in hits_long}, {"doc-1", "doc-2"})
        hits_short = await svc.ocr_search("矩阵")
        self.assertEqual({h["docId"] for h in hits_short}, {"doc-1", "doc-2"})

        # Clear single doc
        cleared_doc = await svc.ocr_clear("doc-1")
        self.assertEqual(cleared_doc, {"cleared": "doc-1", "pages": 1})
        hits_after = await svc.ocr_search("线性代数")
        self.assertEqual([h["docId"] for h in hits_after], ["doc-2"])

        # Remove doc-2 from library -> GC cleans it during ocr_status
        self.lib.remove("doc-2")
        st = await svc.ocr_status()
        self.assertEqual(st["cachePages"], 0)

        # Populate again, then clear all -> deletes file and remains usable
        await svc.ocr_page("doc-1", 1)
        res_all = await svc.ocr_clear()
        self.assertEqual(res_all["cleared"], "all")
        self.assertGreater(res_all["bytes"], 0)
        st2 = await svc.ocr_status()
        self.assertEqual(st2["cachePages"], 0)
        # Still usable after clear all
        again = await svc.ocr_page("doc-1", 1)
        self.assertEqual(again["status"], "ok")

    async def test_encrypted_probe_and_page(self):
        async def enc_handler(req, _w):
            if req["op"] == "hello":
                return {"id": req["id"], "ok": True, "engine": "winrt", "rev": ENGINE_REV, "languages": ["zh-Hans-CN"], "maxDim": 10000}
            return {"id": req["id"], "ok": False, "code": "OCR_ENCRYPTED"}

        svc = self.make_service(enc_handler)
        p = await svc.ocr_probe("doc-1")
        self.assertTrue(p["encrypted"])
        with self.assertRaises(OcrError) as ctx:
            await svc.ocr_page("doc-1", 1)
        self.assertEqual(ctx.exception.code, "OCR_ENCRYPTED")

    async def test_recycle_stale_search_and_circuit_breaker(self):
        async def recycling_handler(req, w):
            res = await self.default_handler()(req, w)
            if req["op"] == "page":
                res["recycle"] = True
            return res

        svc = self.make_service(recycling_handler)
        await svc.ocr_page("doc-1", 1)
        first_workers = len(self.workers)
        await svc.ocr_page("doc-1", 2)
        self.assertEqual(len(self.workers), first_workers + 1)

        # Modify file on disk without calling _resolve -> ocr_search must filter stale fp!
        self.pdf1.write_bytes(b"%PDF-1.4\ncompletely-different-content-size")
        self.assertEqual(await svc.ocr_search("线性代数"), [])

        # Circuit breaker: > 3 crashes within 60s -> fast-fail OCR_WORKER without spawning
        async def crashing_handler(req, _w):
            raise EOFError("boom")

        svc2 = self.make_service(crashing_handler)
        svc2.hello = {"available": True, "languages": ["zh-Hans-CN"], "maxDim": 10000, "reason": ""}
        for i in range(4):
            with self.assertRaises(OcrError) as ctx:
                await svc2.ocr_page("doc-2", i + 1, force=True)
            self.assertEqual(ctx.exception.code, "OCR_WORKER")
        spawned_before = len(self.workers)
        with self.assertRaises(OcrError) as ctx:
            await svc2.ocr_page("doc-2", 5, force=True)
        self.assertEqual(ctx.exception.code, "OCR_WORKER")
        self.assertEqual(len(self.workers), spawned_before)

    async def test_ocr_put_text_vision_storage_search_and_validation(self):
        svc = self.make_service(self.default_handler())
        # 先跑一次本机 winrt 识别第 1 页
        winrt_res = await svc.ocr_page("doc-1", 1)
        self.assertEqual(winrt_res["engine"], "winrt")

        # 再写入 AI 识图高精度结果（不启动 worker）
        spawned_before = len(self.workers)
        vision_res = await svc.ocr_put_text("doc-1", 1, "定理 1（拉格朗日中值定理）：\n存在 ξ ∈ (a, b) 使得 f'(ξ) = (f(b)-f(a))/(b-a)")
        self.assertEqual(len(self.workers), spawned_before)
        self.assertEqual(vision_res["engine"], "vision")
        self.assertEqual(vision_res["lang"], "vision")
        self.assertEqual(vision_res["status"], "ok")
        self.assertEqual(len(vision_res["lines"]), 1)
        self.assertEqual(vision_res["lines"][0][:4], [0.0, 0.0, 1.0, 1.0])
        self.assertIn("\n", vision_res["text"])

        # ocr_pages 同时返回 vision 与 winrt（且 vision 在前）
        fetched = await svc.ocr_pages("doc-1", fromPage=1, limit=1, lang="zh-Hans-CN")
        engines = [p["engine"] for p in fetched["pages"]]
        self.assertEqual(engines, ["vision", "winrt"])

        # ocr_search 可命中 AI 识图写入的文本
        hits = await svc.ocr_search("拉格朗日中值定理")
        self.assertEqual(hits, [{"docId": "doc-1", "pages": [1], "hits": 1}])

        # 超过 20,000 字 / 空文本 / 非 PDF / 越界页码均被拒
        with self.assertRaises(OcrError) as ctx_len:
            await svc.ocr_put_text("doc-1", 1, "字" * 20_001)
        self.assertEqual(ctx_len.exception.code, "OCR_WORKER")
        with self.assertRaises(OcrError) as ctx_empty:
            await svc.ocr_put_text("doc-1", 1, "   \n\t  ")
        self.assertEqual(ctx_empty.exception.code, "OCR_WORKER")
        with self.assertRaises(OcrError) as ctx_kind:
            await svc.ocr_put_text("doc-word", 1, "正文")
        self.assertEqual(ctx_kind.exception.code, "OCR_NOT_PDF")
        with self.assertRaises(OcrError) as ctx_page:
            await svc.ocr_put_text("doc-1", 0, "正文")
        self.assertEqual(ctx_page.exception.code, "OCR_PAGE_RANGE")


if __name__ == "__main__":
    unittest.main()
