"""隔离的 OCR worker 子进程（--ocr-worker）。

主线程初始化 WinRT MTA，在 QT_QPA_PLATFORM=offscreen 下创建 QGuiApplication，
通过 stdin/stdout JSON-lines 协议串行处理 hello / probe / page / quit 请求。
本模块只在 worker 子进程内按需导入，桌面主进程不加载任何 WinRT / QtPdf 绑定。
"""

from __future__ import annotations

import asyncio
import json
import os
import queue
import sys
import threading
import time
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtCore import QSize
from PySide6.QtGui import QGuiApplication, QImage
from PySide6.QtPdf import QPdfDocument

import winrt.runtime as wrt
from winrt.windows.globalization import Language
from winrt.windows.graphics.imaging import BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap
from winrt.windows.media.ocr import OcrEngine
from winrt.windows.storage.streams import DataWriter

from .ocr_core import (
    DPI,
    ENGINE_REV,
    IDLE_EXIT_S,
    MAX_LINE_CHARS,
    MAX_LINES,
    MAX_PIXELS,
    MAX_SIDE,
    RECYCLE_PAGES,
    TEXTLESS_MAX_CHARS,
    OcrError,
    fingerprint,
    join_words,
    normalize_box,
    render_dimensions,
    sample_pages,
)

# 256 字节查表：亮度 < 200 视为墨迹（1），其余为白底（0），避免纯 Python 逐像素循环
_INK_TABLE = bytes(1 if i < 200 else 0 for i in range(256))
_THUMB_SIDE = 128


def _open_pipe_fds() -> tuple[int, int]:
    """在 PyInstaller --windowed 构建下安全取得 stdin/stdout 底层文件描述符。

    不经由 sys.stdin.buffer（BufferedReader）做阻塞读，避免子进程退出时
    daemon 线程持有 BufferedReader 锁导致 Python 3.13 `_enter_buffered_busy` 卡死。
    """
    in_fd: int | None = None
    out_fd: int | None = None
    if sys.stdin is not None:
        try:
            in_fd = sys.stdin.fileno()
        except Exception:
            in_fd = None
    if sys.stdout is not None:
        try:
            out_fd = sys.stdout.fileno()
        except Exception:
            out_fd = None

    if in_fd is None or out_fd is None:
        import msvcrt
        import win32api

        if in_fd is None:
            handle = win32api.GetStdHandle(win32api.STD_INPUT_HANDLE)
            in_fd = msvcrt.open_osfhandle(int(handle), os.O_RDONLY)
        if out_fd is None:
            handle = win32api.GetStdHandle(win32api.STD_OUTPUT_HANDLE)
            out_fd = msvcrt.open_osfhandle(int(handle), 0)
    return in_fd, out_fd


def _map_pdf_error(err: QPdfDocument.Error) -> str:
    if err in (QPdfDocument.Error.IncorrectPassword, QPdfDocument.Error.UnsupportedSecurityScheme):
        return "OCR_ENCRYPTED"
    if err == QPdfDocument.Error.FileNotFound:
        return "OCR_MISSING"
    return "OCR_RENDER"


def _thumbnail_ink(doc: QPdfDocument, page_index: int, pt_w: float, pt_h: float) -> float:
    if pt_w <= 0 or pt_h <= 0:
        return 0.0
    scale = _THUMB_SIDE / max(pt_w, pt_h)
    tw = max(1, round(pt_w * scale))
    th = max(1, round(pt_h * scale))
    img = doc.render(page_index, QSize(tw, th))
    if img.isNull():
        return 0.0
    gray = img.convertToFormat(QImage.Format.Format_Grayscale8)
    w, h = gray.width(), gray.height()
    bpl = gray.bytesPerLine()
    raw = bytes(gray.constBits())
    if bpl == w:
        ink_pixels = raw[: w * h].translate(_INK_TABLE).count(1)
    else:
        ink_pixels = sum(
            raw[row * bpl : row * bpl + w].translate(_INK_TABLE).count(1)
            for row in range(h)
        )
    total = max(1, w * h)
    return round(ink_pixels / total, 5)


def _qimage_to_software_bitmap(img: QImage) -> SoftwareBitmap:
    argb = img.convertToFormat(QImage.Format.Format_ARGB32_Premultiplied)
    w, h = argb.width(), argb.height()
    bpl = argb.bytesPerLine()
    raw = bytes(argb.constBits())
    if bpl != w * 4:
        buf = bytearray(w * h * 4)
        for row in range(h):
            buf[row * w * 4 : (row + 1) * w * 4] = raw[row * bpl : row * bpl + w * 4]
        payload = bytes(buf)
    else:
        payload = raw[: w * h * 4]
    writer = DataWriter()
    writer.write_bytes(payload)
    ibuf = writer.detach_buffer()
    return SoftwareBitmap.create_copy_from_buffer(
        ibuf, BitmapPixelFormat.BGRA8, w, h, BitmapAlphaMode.PREMULTIPLIED
    )


class _WorkerState:
    def __init__(self, loop: asyncio.AbstractEventLoop):
        self.loop = loop
        self.doc_key: tuple[str, str] | None = None
        self.doc: QPdfDocument | None = None
        self.engines: dict[str, OcrEngine] = {}
        self.processed_pages = 0
        self.max_dim = 10_000

    def close_doc(self) -> None:
        if self.doc is not None:
            try:
                self.doc.close()
            except Exception:
                pass
            self.doc = None
            self.doc_key = None

    def open_doc(self, raw_path: object) -> QPdfDocument:
        if not isinstance(raw_path, str) or not raw_path:
            raise OcrError("OCR_MISSING")
        path = Path(raw_path)
        fp = fingerprint(path)
        key = (raw_path, fp)
        if self.doc is not None and self.doc_key == key:
            return self.doc
        self.close_doc()
        doc = QPdfDocument()
        err = doc.load(raw_path)
        if err != QPdfDocument.Error.None_:
            doc.close()
            raise OcrError(_map_pdf_error(err))
        self.doc = doc
        self.doc_key = key
        return doc

    def get_engine(self, lang: str) -> OcrEngine:
        eng = self.engines.get(lang)
        if eng is not None:
            return eng
        eng = OcrEngine.try_create_from_language(Language(lang))
        if eng is None:
            raise OcrError("OCR_NO_LANGUAGE")
        self.engines[lang] = eng
        return eng

    def handle_hello(self, req_id: int) -> dict:
        langs = [l.language_tag for l in OcrEngine.available_recognizer_languages]
        self.max_dim = int(OcrEngine.max_image_dimension or 10_000)
        return {
            "id": req_id,
            "ok": True,
            "engine": "winrt",
            "rev": ENGINE_REV,
            "languages": langs,
            "maxDim": self.max_dim,
            "pid": os.getpid(),
        }

    def handle_probe(self, req_id: int, req: dict) -> dict:
        doc = self.open_doc(req.get("path"))
        page_count = int(doc.pageCount())
        raw_pages = req.get("pages")
        thumb = bool(req.get("thumb", True))
        if raw_pages is None:
            targets = sample_pages(page_count)
        elif isinstance(raw_pages, list):
            targets = [int(p) for p in raw_pages if isinstance(p, int) and not isinstance(p, bool) and 1 <= p <= page_count]
        else:
            raise OcrError("OCR_PAGE_RANGE")

        items = []
        for p in targets:
            idx = p - 1
            pt = doc.pagePointSize(idx)
            w, h = float(pt.width()), float(pt.height())
            chars = len("".join(doc.getAllText(idx).text().split()))
            ink = _thumbnail_ink(doc, idx, w, h) if (thumb and chars <= TEXTLESS_MAX_CHARS) else None
            items.append({
                "page": p,
                "chars": chars,
                "ink": ink,
                "w": round(w, 2),
                "h": round(h, 2),
            })
        return {
            "id": req_id,
            "ok": True,
            "pageCount": page_count,
            "encrypted": False,
            "pages": items,
        }

    def handle_page(self, req_id: int, req: dict) -> dict:
        doc = self.open_doc(req.get("path"))
        page = req.get("page")
        page_count = int(doc.pageCount())
        if isinstance(page, bool) or not isinstance(page, int) or not 1 <= page <= page_count:
            raise OcrError("OCR_PAGE_RANGE")
        lang = req.get("lang")
        if not isinstance(lang, str) or not lang.strip():
            raise OcrError("OCR_NO_LANGUAGE")

        dpi = int(req.get("dpi") or DPI)
        max_side = int(req.get("maxSide") or MAX_SIDE)
        max_pixels = int(req.get("maxPixels") or MAX_PIXELS)

        idx = page - 1
        t0 = time.perf_counter()
        pt = doc.pagePointSize(idx)
        w, h = render_dimensions(
            float(pt.width()),
            float(pt.height()),
            dpi=dpi,
            max_side=max_side,
            max_pixels=max_pixels,
            max_dim=self.max_dim,
        )
        img = doc.render(idx, QSize(w, h))
        if img.isNull():
            raise OcrError("OCR_RENDER")
        t1 = time.perf_counter()

        bmp = _qimage_to_software_bitmap(img)
        try:
            engine = self.get_engine(lang)
            result = self.loop.run_until_complete(engine.recognize_async(bmp))
        finally:
            try:
                bmp.close()
            except Exception:
                pass
        t2 = time.perf_counter()

        lines: list[list] = []
        for line in result.lines:
            if len(lines) >= MAX_LINES:
                break
            words = list(line.words)
            if not words:
                continue
            x0 = min(wd.bounding_rect.x for wd in words)
            y0 = min(wd.bounding_rect.y for wd in words)
            x1 = max(wd.bounding_rect.x + wd.bounding_rect.width for wd in words)
            y1 = max(wd.bounding_rect.y + wd.bounding_rect.height for wd in words)
            box = normalize_box((x0, y0, x1, y1), w, h)
            if box[0] >= box[2] or box[1] >= box[3]:
                continue
            text = join_words([wd.text for wd in words]).strip()[:MAX_LINE_CHARS]
            if not text:
                continue
            lines.append([box[0], box[1], box[2], box[3], text])

        self.processed_pages += 1
        resp = {
            "id": req_id,
            "ok": True,
            "width": w,
            "height": h,
            "angle": result.text_angle,
            "lines": lines,
            "renderMs": round((t1 - t0) * 1000, 1),
            "ocrMs": round((t2 - t1) * 1000, 1),
        }
        if self.processed_pages >= RECYCLE_PAGES:
            resp["recycle"] = True
        return resp


def _write_json_line(out_fd: int, payload: dict) -> None:
    raw = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    view = memoryview(raw)
    written = 0
    while written < len(view):
        n = os.write(out_fd, view[written:])
        if n <= 0:
            break
        written += n


def main(argv: list[str] | None = None) -> int:
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    try:
        wrt.init_apartment(wrt.MTA)
    except Exception:
        pass
    app = QGuiApplication(argv or ["ocr-worker"])
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    state = _WorkerState(loop)

    in_fd, out_fd = _open_pipe_fds()
    inbox: queue.Queue[bytes | None] = queue.Queue()

    def _reader():
        buf = bytearray()
        try:
            while True:
                chunk = os.read(in_fd, 4096)
                if not chunk:
                    if buf:
                        inbox.put(bytes(buf))
                    inbox.put(None)
                    return
                buf.extend(chunk)
                while True:
                    nl = buf.find(b"\n")
                    if nl < 0:
                        break
                    line = bytes(buf[: nl + 1])
                    del buf[: nl + 1]
                    inbox.put(line)
        except Exception:
            inbox.put(None)

    threading.Thread(target=_reader, name="ocr-stdin", daemon=True).start()

    try:
        last_activity = time.monotonic()
        while True:
            remaining = IDLE_EXIT_S - (time.monotonic() - last_activity)
            if remaining <= 0:
                break
            wait_s = min(2.0, remaining) if state.doc is not None else remaining
            try:
                raw = inbox.get(timeout=wait_s)
            except queue.Empty:
                if state.doc is not None:
                    state.close_doc()
                continue
            if raw is None:
                break
            last_activity = time.monotonic()
            raw = raw.strip()
            if not raw:
                continue
            req_id = 0
            try:
                req = json.loads(raw.decode("utf-8"))
                if not isinstance(req, dict):
                    continue
                op = req.get("op")
                if op == "quit":
                    break
                req_id = int(req.get("id") or 0)
                if op == "hello":
                    resp = state.handle_hello(req_id)
                elif op == "probe":
                    resp = state.handle_probe(req_id, req)
                elif op == "page":
                    resp = state.handle_page(req_id, req)
                else:
                    resp = {"id": req_id, "ok": False, "code": "OCR_WORKER"}
            except OcrError as exc:
                resp = {"id": req_id, "ok": False, "code": exc.code}
            except Exception:
                resp = {"id": req_id, "ok": False, "code": "OCR_WORKER"}
            _write_json_line(out_fd, resp)
            if resp.get("recycle"):
                break
        return 0
    finally:
        state.close_doc()
        state.engines.clear()
        try:
            loop.close()
        except Exception:
            pass
        app.quit()
        # 释放只读文档与已写管道后立即退出，避免后台阻塞 os.read(in_fd) 或 COM/Qt 析构拖住退出
        os._exit(0)
