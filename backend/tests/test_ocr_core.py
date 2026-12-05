"""OCR 纯函数层单元测试。"""

import math
import re
import tempfile
import unittest
from pathlib import Path

from backend.services import library
from backend.services import ocr_core as core
from backend.services.ocr_core import (
    ENGINE_REV,
    MAX_LINE_CHARS,
    MAX_LINES,
    OcrError,
    classify,
    fingerprint,
    from_ranges,
    join_words,
    normalize_box,
    page_text,
    quality,
    render_dimensions,
    sample_pages,
    select_language,
    to_ranges,
    validate_lines,
)


class OcrCoreTests(unittest.TestCase):
    def test_fingerprint_missing_raises_without_path(self):
        with tempfile.TemporaryDirectory(prefix="kaizhi-ocr-fp-") as tmp:
            missing = Path(tmp) / "secret-folder" / "does-not-exist.pdf"
            with self.assertRaises(OcrError) as ctx:
                fingerprint(missing)
            self.assertEqual(ctx.exception.code, "OCR_MISSING")
            self.assertNotIn("secret-folder", str(ctx.exception))
            self.assertNotIn("does-not-exist", str(ctx.exception))
            self.assertNotIn(tmp, str(ctx.exception))

            # Directory instead of regular file also rejected without leaking path
            with self.assertRaises(OcrError) as ctx2:
                fingerprint(Path(tmp))
            self.assertEqual(ctx2.exception.code, "OCR_MISSING")
            self.assertNotIn(tmp, str(ctx2.exception))

    def test_fingerprint_changes_with_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "sample.pdf"
            p.write_bytes(b"%PDF-1.4\nhello")
            fp1 = fingerprint(p)
            p.write_bytes(b"%PDF-1.4\nhello world longer")
            fp2 = fingerprint(p)
            self.assertNotEqual(fp1, fp2)

    def test_sample_pages_bounds_and_dedup(self):
        self.assertEqual(sample_pages(0), [])
        self.assertEqual(sample_pages(1), [1])
        self.assertEqual(sample_pages(10), list(range(1, 11)))
        self.assertEqual(sample_pages(24), list(range(1, 25)))
        s = sample_pages(200)
        self.assertEqual(s[0], 1)
        self.assertEqual(s[-1], 200)
        self.assertLessEqual(len(s), 24)
        self.assertEqual(s, sorted(set(s)))

    def test_classify_thresholds_and_blank(self):
        # 16 vs 17 char boundary
        self.assertTrue(core.is_textless(16))
        self.assertFalse(core.is_textless(17))

        # All blank -> unknown
        v, tl, bl = classify([
            {"page": 1, "chars": 0, "ink": 0.001},
            {"page": 2, "chars": 5, "ink": 0.0039},
        ])
        self.assertEqual((v, tl, bl), ("unknown", [], [1, 2]))

        # Exactly 60% textless among non-blank -> scanned (blank page excluded from denominator)
        v, tl, bl = classify([
            {"page": 1, "chars": 0, "ink": 0.001},   # blank
            {"page": 2, "chars": 16, "ink": 0.004},  # textless (boundary)
            {"page": 3, "chars": 0, "ink": 0.1},     # textless
            {"page": 4, "chars": 10, "ink": 0.2},    # textless
            {"page": 5, "chars": 17, "ink": 0.2},    # text (boundary)
            {"page": 6, "chars": 100, "ink": 0.2},   # text
        ])
        self.assertEqual(v, "scanned")
        self.assertEqual(tl, [2, 3, 4])
        self.assertEqual(bl, [1])

        # Exactly 10% -> mixed; < 10% -> text
        samples_10 = [{"page": i, "chars": 0 if i == 1 else 50, "ink": 0.1} for i in range(1, 11)]
        self.assertEqual(classify(samples_10)[0], "mixed")
        samples_11 = [{"page": i, "chars": 0 if i == 1 else 50, "ink": 0.1} for i in range(1, 12)]
        self.assertEqual(classify(samples_11)[0], "text")

    def test_ranges_roundtrip(self):
        self.assertEqual(to_ranges([]), [])
        self.assertEqual(to_ranges([7, 2, 1, 3, 2]), [[1, 3], [7, 7]])
        self.assertEqual(from_ranges([[1, 3], [7, 7]]), [1, 2, 3, 7])
        for pages in ([1], [1, 2, 3, 4], [2, 4, 6, 7, 8, 20]):
            self.assertEqual(from_ranges(to_ranges(pages)), pages)

    def test_join_words_cjk_and_latin(self):
        self.assertEqual(
            join_words(["线", "性", "代", "数", "and", "Matrix"]),
            "线性代数 and Matrix",
        )
        self.assertEqual(join_words(["  ", "阅", "迁", "123", "测", "试"]), "阅迁 123 测试")
        self.assertEqual(join_words(["第", "一", "章", "：", "概", "述"]), "第一章：概述")

    def test_normalize_box_clamps(self):
        self.assertEqual(normalize_box((-10, 50, 500, 1200), 1000, 1000), [0.0, 0.05, 0.5, 1.0])

    def test_validate_lines_rejects_bad_payloads(self):
        good = validate_lines([[0.1, 0.2, 0.8, 0.25, "hello\x00\x07\nworld"]])
        self.assertEqual(good, [[0.1, 0.2, 0.8, 0.25, "hello world"]])

        # Out-of-bounds coordinates
        for bad_box in (
            [[-0.01, 0.1, 0.5, 0.2, "a"]],
            [[0.1, 0.1, 1.01, 0.2, "a"]],
            [[0.1, 0.1, 0.5, 1.5, "a"]],
            [[math.nan, 0.1, 0.5, 0.2, "a"]],
            # x0 >= x1 or y0 >= y1
            [[0.5, 0.1, 0.5, 0.2, "a"]],
            [[0.6, 0.1, 0.5, 0.2, "a"]],
            [[0.1, 0.3, 0.5, 0.2, "a"]],
            # Overlong text
            [[0.1, 0.1, 0.5, 0.2, "x" * (MAX_LINE_CHARS + 1)]],
            # Too many lines
            [[0.1, 0.1, 0.5, 0.2, "a"] for _ in range(MAX_LINES + 1)],
        ):
            with self.assertRaises(OcrError) as ctx:
                validate_lines(bad_box)
            self.assertEqual(ctx.exception.code, "OCR_WORKER")

    def test_quality_distinguishes_good_and_garbled(self):
        normal = [
            [0.1, 0.10, 0.85, 0.13, "线性代数研究向量空间与线性变换的基本性质，包含矩阵分解与特征值。"],
            [0.1, 0.15, 0.85, 0.18, "矩阵的秩等于其行空间和列空间的维数，且在初等变换下保持不变。"],
        ]
        garbled = [
            [0.1, 0.10, 0.9, 0.11, "§¤¶ a b c d e ▓▒░"],
            [0.1, 0.20, 0.9, 0.55, "¤¥¦ x y z q w"],
        ]
        self.assertGreater(quality(normal), 0.7)
        self.assertLess(quality(garbled), 0.45)
        self.assertEqual(quality([]), 0.0)

    def test_render_dimensions_and_too_large(self):
        self.assertEqual(render_dimensions(595, 842), (1653, 2339))
        w, h = render_dimensions(842, 1191)
        self.assertLessEqual(max(w, h), 2600)
        self.assertGreaterEqual(min(w, h), 600)
        # Extreme long scroll -> OCR_TOO_LARGE
        with self.assertRaises(OcrError) as ctx:
            render_dimensions(595, 8000)
        self.assertEqual(ctx.exception.code, "OCR_TOO_LARGE")

    def test_select_language_and_page_text(self):
        self.assertEqual(select_language(["en-US", "zh-Hans-CN"], "auto"), "zh-Hans-CN")
        self.assertEqual(select_language(["en-US", "zh-Hans-CN"], "en-US"), "en-US")
        with self.assertRaises(OcrError) as ctx:
            select_language([])
        self.assertEqual(ctx.exception.code, "OCR_NO_LANGUAGE")
        self.assertEqual(page_text([[0.1, 0.1, 0.5, 0.2, "A"], [0.1, 0.3, 0.5, 0.4, "B"]]), "A\nB")
        self.assertGreaterEqual(ENGINE_REV, 1)

    def test_key_pattern_matches_library(self):
        self.assertEqual(core.KEY_PATTERN.pattern, library.KEY.pattern)

    def test_thresholds_match_frontend(self):
        ts_path = Path(__file__).resolve().parents[2] / "frontend" / "src" / "ocr" / "types.ts"
        self.assertTrue(ts_path.is_file(), "frontend/src/ocr/types.ts must exist")
        src = ts_path.read_text("utf-8")
        pairs = {
            "textlessMaxChars": core.TEXTLESS_MAX_CHARS,
            "blankInk": core.BLANK_INK,
            "sampleMax": core.SAMPLE_MAX,
            "scannedRatio": core.SCANNED_RATIO,
            "mixedRatio": core.MIXED_RATIO,
            "lowQuality": core.LOW_QUALITY,
            "autoRetryMs": core.AUTO_RETRY_MS,
            "fetchChunk": core.FETCH_CHUNK,
        }
        for name, expected in pairs.items():
            m = re.search(rf"{name}\s*:\s*([0-9_]+(?:\.[0-9]+)?)", src)
            self.assertIsNotNone(m, f"missing {name} in frontend/src/ocr/types.ts")
            val = float(m.group(1).replace("_", ""))
            self.assertEqual(val, float(expected), f"threshold drift on {name}")


if __name__ == "__main__":
    unittest.main()
