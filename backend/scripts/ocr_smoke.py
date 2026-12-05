"""--ocr-smoke 自检：生成纯图片 PDF，经真实管道启动 --ocr-worker 校验全链路。

退出码：
  0  通过
  2  系统未安装任何 OCR 语言组件（打包自检视为警告而非硬失败）
  1  失败
"""

from __future__ import annotations

import asyncio
import os
import sys
import tempfile
from pathlib import Path

from ..services.ocr import spawn_worker
from ..services.ocr_core import BLANK_INK, DPI, MAX_PIXELS, MAX_SIDE, join_words, select_language

FONT_CANDIDATES = (
    (r"C:\Windows\Fonts\msyh.ttc", True),
    (r"C:\Windows\Fonts\simhei.ttf", True),
    (r"C:\Windows\Fonts\simsun.ttc", True),
    (r"C:\Windows\Fonts\segoeui.ttf", False),
    (r"C:\Windows\Fonts\arial.ttf", False),
)


def make_image_pdf(
    path: Path,
    pages_lines: list[list[tuple[int, int, str]]],
    *,
    size_pt: tuple[int, int] = (595, 842),
    dpi: int = 200,
) -> bool:
    """用 QImage 离屏绘字再整页 drawImage 写入 QPdfWriter，生成无文字层的图片型 PDF。

    返回是否成功加载了支持中文的字体（QT_QPA_PLATFORM=offscreen 下不会自动加载系统字体，
    因此显式调用 QFontDatabase.addApplicationFont 加载 Windows 字体）。
    """
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    from PySide6.QtCore import QMarginsF, QRect, QSizeF
    from PySide6.QtGui import QColor, QFont, QFontDatabase, QGuiApplication, QImage, QPageLayout, QPageSize, QPainter, QPdfWriter

    app = QGuiApplication.instance() or QGuiApplication(["ocr-smoke"])
    _ = app

    font_family = ""
    has_cjk_font = False
    for font_path, is_cjk in FONT_CANDIDATES:
        if Path(font_path).is_file():
            fid = QFontDatabase.addApplicationFont(font_path)
            if fid >= 0:
                fams = QFontDatabase.applicationFontFamilies(fid)
                if fams:
                    font_family = fams[0]
                    has_cjk_font = is_cjk
                    break

    writer = QPdfWriter(str(path))
    writer.setPageSize(QPageSize(QSizeF(size_pt[0], size_pt[1]), QPageSize.Unit.Point))
    writer.setPageMargins(QMarginsF(0, 0, 0, 0), QPageLayout.Unit.Point)
    writer.setResolution(dpi)

    img_w = round(size_pt[0] * dpi / 72)
    img_h = round(size_pt[1] * dpi / 72)

    painter = QPainter(writer)
    for idx, lines in enumerate(pages_lines):
        if idx > 0:
            writer.newPage()
        img = QImage(img_w, img_h, QImage.Format.Format_ARGB32)
        img.fill(QColor(255, 255, 255))
        if lines:
            ip = QPainter(img)
            ip.setPen(QColor(20, 20, 20))
            font = QFont(font_family) if font_family else QFont()
            font.setPixelSize(round(16 * dpi / 72))
            ip.setFont(font)
            for x_pt, y_pt, text in lines:
                ip.drawText(round(x_pt * dpi / 72), round(y_pt * dpi / 72), text)
            ip.end()
        painter.drawImage(QRect(0, 0, img_w, img_h), img)
    painter.end()
    del writer
    return has_cjk_font


async def _run_smoke() -> int:
    with tempfile.TemporaryDirectory(prefix="kaizhi-ocr-smoke-") as tmp:
        pdf_path = Path(tmp) / "ocr-smoke.pdf"
        has_cjk_font = make_image_pdf(
            pdf_path,
            [[(90, 160, "阅迁星穹 OCR 123 ABC"), (90, 240, "线性代数 and Matrix")]],
        )
        worker = await spawn_worker()
        try:
            hello = await asyncio.wait_for(worker.request({"id": 1, "op": "hello"}), 20)
            if not hello.get("ok"):
                print("ocr-smoke: worker hello failed:", hello.get("code"), file=sys.stderr)
                return 1
            langs = list(hello.get("languages") or [])
            if not langs:
                print("ocr-smoke: no Windows OCR language installed (exit 2)", file=sys.stderr)
                return 2

            probe = await asyncio.wait_for(
                worker.request({"id": 2, "op": "probe", "path": str(pdf_path), "pages": None, "thumb": True}),
                20,
            )
            if not probe.get("ok") or probe.get("pageCount") != 1:
                print("ocr-smoke: probe failed", file=sys.stderr)
                return 1
            p0 = (probe.get("pages") or [{}])[0]
            if p0.get("chars") != 0 or float(p0.get("ink") or 0) <= BLANK_INK:
                print("ocr-smoke: probe unexpected chars/ink:", p0, file=sys.stderr)
                return 1

            lang = select_language(langs, "auto")
            zh_hans = lang.lower().startswith("zh-hans")
            page_resp = await asyncio.wait_for(
                worker.request({
                    "id": 3,
                    "op": "page",
                    "path": str(pdf_path),
                    "page": 1,
                    "lang": lang,
                    "dpi": DPI,
                    "maxSide": MAX_SIDE,
                    "maxPixels": MAX_PIXELS,
                }),
                30,
            )
            if not page_resp.get("ok"):
                print("ocr-smoke: page failed:", page_resp.get("code"), file=sys.stderr)
                return 1
            lines = page_resp.get("lines") or []
            full_text = "\n".join(str(line[4]) for line in lines if len(line) >= 5)
            compact = full_text.replace(" ", "")
            if "123" not in compact or "ABC" not in full_text:
                print("ocr-smoke: missing expected ASCII tokens in OCR output:", full_text, file=sys.stderr)
                return 1
            if zh_hans and has_cjk_font and "线性代数" not in full_text:
                print("ocr-smoke: missing expected CJK text without spaces:", full_text, file=sys.stderr)
                return 1
            return 0
        finally:
            await worker.quit()


def smoke() -> int:
    try:
        return asyncio.run(_run_smoke())
    except Exception as exc:
        print(f"ocr-smoke: unexpected error: {type(exc).__name__}", file=sys.stderr)
        return 1
