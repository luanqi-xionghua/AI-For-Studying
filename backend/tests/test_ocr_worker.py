"""真实 QtPdf + WinRT OCR worker 集成测试。

默认跳过；设置环境变量 KAIZHI_TEST_OCR=1 后运行：
  $env:KAIZHI_TEST_OCR='1'; .\\.venv\\Scripts\\python.exe -m unittest backend.tests.test_ocr_worker -v
"""

import asyncio
import os
import re
import tempfile
import unittest
from pathlib import Path

from backend.scripts.ocr_smoke import make_image_pdf
from backend.services.ocr import spawn_worker
from backend.services.ocr_core import BLANK_INK, DPI, MAX_PIXELS, MAX_SIDE, select_language


def _patch_pdf_page_dict(src: Path, dst: Path, extra_entries: bytes) -> None:
    data = src.read_bytes()
    m = re.search(rb"/Type\s*/Page(?![sA-Za-z])", data)
    if not m:
        raise RuntimeError("No /Type /Page found")
    pos = m.end()
    body_end = data.rfind(b"\nxref")
    if body_end < 0:
        raise RuntimeError("No xref found")
    body_end += 1
    body = data[:pos] + b" " + extra_entries + data[pos:body_end]
    obj_matches = list(re.finditer(rb"(?m)^(\d+)\s+0\s+obj\b", body))
    max_obj = max(int(om.group(1)) for om in obj_matches)
    offsets = {int(om.group(1)): om.start() for om in obj_matches}
    xref_pos = len(body)
    lines = [b"xref\n", f"0 {max_obj + 1}\n".encode("ascii"), b"0000000000 65535 f \n"]
    for i in range(1, max_obj + 1):
        lines.append(f"{offsets[i]:010d} 00000 n \n".encode("ascii") if i in offsets else b"0000000000 65535 f \n")
    trailer = re.search(rb"trailer\s*<<.*?>>", data[body_end:], re.S).group(0)
    dst.write_bytes(body + b"".join(lines) + trailer + b"\nstartxref\n" + str(xref_pos).encode("ascii") + b"\n%%EOF\n")


def _make_rotated90_pdf(out_path: Path) -> None:
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from PySide6.QtCore import QMarginsF, QRect, QSizeF
    from PySide6.QtGui import (
        QColor,
        QFont,
        QFontDatabase,
        QGuiApplication,
        QImage,
        QPageLayout,
        QPageSize,
        QPainter,
        QPdfWriter,
        QTransform,
    )

    QGuiApplication.instance() or QGuiApplication(["ocr-worker-test"])
    font_family = ""
    for fp in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\arial.ttf"):
        if Path(fp).is_file():
            fid = QFontDatabase.addApplicationFont(fp)
            if fid >= 0 and QFontDatabase.applicationFontFamilies(fid):
                font_family = QFontDatabase.applicationFontFamilies(fid)[0]
                break

    raw_pdf = out_path.with_suffix(".raw.pdf")
    dpi = 200
    writer = QPdfWriter(str(raw_pdf))
    writer.setPageSize(QPageSize(QSizeF(595, 842), QPageSize.Unit.Point))
    writer.setPageMargins(QMarginsF(0, 0, 0, 0), QPageLayout.Unit.Point)
    writer.setResolution(dpi)

    land_w, land_h = round(842 * dpi / 72), round(595 * dpi / 72)
    land = QImage(land_w, land_h, QImage.Format.Format_ARGB32)
    land.fill(QColor(255, 255, 255))
    lp = QPainter(land)
    lp.setPen(QColor(20, 20, 20))
    font = QFont(font_family) if font_family else QFont()
    font.setPixelSize(round(16 * dpi / 72))
    lp.setFont(font)
    lp.drawText(round(120 * dpi / 72), round(140 * dpi / 72), "Rotate90 TopLeft 123")
    lp.drawText(round(450 * dpi / 72), round(480 * dpi / 72), "BottomRight ABC")
    lp.end()

    rot = land.transformed(QTransform().rotate(-90))
    pw = QPainter(writer)
    pw.drawImage(QRect(0, 0, rot.width(), rot.height()), rot)
    pw.end()
    del writer
    _patch_pdf_page_dict(raw_pdf, out_path, b"/Rotate 90")


@unittest.skipUnless(os.environ.get("KAIZHI_TEST_OCR"), "requires KAIZHI_TEST_OCR=1 (real QtPdf + WinRT)")
class OcrWorkerIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_hello_probe_page_rotate90_and_quit(self):
        with tempfile.TemporaryDirectory(prefix="kaizhi-ocr-worker-test-") as tmp:
            root = Path(tmp)
            normal_pdf = root / "normal.pdf"
            has_cjk_font = make_image_pdf(
                normal_pdf,
                [
                    [(100, 140, "线性代数 and Matrix"), (100, 220, "阅迁星穹 OCR 123 ABC")],
                    [],  # blank page
                ],
            )
            rot_pdf = root / "rotate90.pdf"
            _make_rotated90_pdf(rot_pdf)

            worker = await spawn_worker()
            try:
                hello = await asyncio.wait_for(worker.request({"id": 1, "op": "hello"}), 20)
                self.assertTrue(hello["ok"])
                langs = hello["languages"]
                self.assertTrue(langs, "expected at least one Windows OCR language")

                probe = await asyncio.wait_for(
                    worker.request({"id": 2, "op": "probe", "path": str(normal_pdf), "pages": None, "thumb": True}),
                    20,
                )
                self.assertTrue(probe["ok"])
                self.assertEqual(probe["pageCount"], 2)
                self.assertEqual(probe["pages"][0]["chars"], 0)
                self.assertGreater(probe["pages"][0]["ink"], BLANK_INK)
                self.assertLess(probe["pages"][1]["ink"], BLANK_INK)

                lang = select_language(langs, "auto")
                page_res = await asyncio.wait_for(
                    worker.request({
                        "id": 3,
                        "op": "page",
                        "path": str(normal_pdf),
                        "page": 1,
                        "lang": lang,
                        "dpi": DPI,
                        "maxSide": MAX_SIDE,
                        "maxPixels": MAX_PIXELS,
                    }),
                    30,
                )
                self.assertTrue(page_res["ok"])
                text = "\n".join(line[4] for line in page_res["lines"])
                self.assertIn("Matrix", text)
                self.assertIn("ABC", text)
                if lang.lower().startswith("zh-hans") and has_cjk_font:
                    self.assertIn("线性代数 and Matrix", text)

                # Rotate 90 coordinate orientation check (<= 2% error vs drawn upright landscape coords)
                rot_res = await asyncio.wait_for(
                    worker.request({
                        "id": 4,
                        "op": "page",
                        "path": str(rot_pdf),
                        "page": 1,
                        "lang": lang,
                        "dpi": DPI,
                        "maxSide": MAX_SIDE,
                        "maxPixels": MAX_PIXELS,
                    }),
                    30,
                )
                self.assertTrue(rot_res["ok"])
                self.assertGreater(rot_res["width"], rot_res["height"])
                top_left = next((ln for ln in rot_res["lines"] if "123" in ln[4] or "TopLeft" in ln[4]), None)
                bottom_right = next((ln for ln in rot_res["lines"] if "ABC" in ln[4]), None)
                self.assertIsNotNone(top_left, rot_res["lines"])
                self.assertIsNotNone(bottom_right, rot_res["lines"])
                self.assertLess(abs(top_left[0] - 120 / 842), 0.02)
                self.assertLess(abs(bottom_right[0] - 450 / 842), 0.02)
                self.assertLess(top_left[1], bottom_right[1])

                # Graceful quit exits within 2s
                worker.proc.stdin.write(b'{"op":"quit"}\n')
                await worker.proc.stdin.drain()
                rc = await asyncio.wait_for(worker.proc.wait(), 2.0)
                self.assertEqual(rc, 0)
            finally:
                await worker.quit()


if __name__ == "__main__":
    unittest.main()
