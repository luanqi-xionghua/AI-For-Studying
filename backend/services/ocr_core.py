"""扫描版 PDF 按需 OCR 的纯函数层（无 Qt / WinRT / SQLite 依赖）。

负责文件指纹、抽样与扫描判定、页码区间压缩、CJK 去空格拼接、
坐标归一化、行校验、启发式质量评分与固定错误码。
"""

from __future__ import annotations

import math
import re
import stat
import statistics
from pathlib import Path

# ---------------------------------------------------------------- 常量

ENGINE_REV = 1

# 与前端 frontend/src/ocr/types.ts 的 OCR_LIMITS 保持完全一致（两端单测锁死）
TEXTLESS_MAX_CHARS = 16
BLANK_INK = 0.004
SAMPLE_MAX = 24
SCANNED_RATIO = 0.6
MIXED_RATIO = 0.1
LOW_QUALITY = 0.45
AUTO_RETRY_MS = 600_000
FETCH_CHUNK = 100

# 渲染与 worker 生命周期参数
DPI = 200
MAX_SIDE = 2600
MAX_PIXELS = 10_000_000
MIN_SIDE = 600
MAX_PT_SIDE = 14_400  # 约 5.08 m（PDF 1.6 常规页尺寸上限）
PAGE_TIMEOUT_S = 30
IDLE_EXIT_S = 60
RECYCLE_PAGES = 200

# 输出与缓存安全上限
MAX_LINES = 400
MAX_LINE_CHARS = 2000
MAX_PAGE_CHARS = 20_000
MAX_DB_BYTES = 1024 * 1024 * 1024  # 1 GiB 软上限

# 与 backend/services/library.py 中的 KEY 保持同一模式，不跨模块 import 私有名
KEY_PATTERN = re.compile(r"[a-zA-Z0-9._-]{1,100}")

# 与 material_index._CJK_RANGE 同区间，外加 CJK 标点与全角区
_CJK_RE = re.compile(r"[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]")
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_COMMON_PUNCT = frozenset(
    ".,;:!?'\"()[]{}-_/+=*%@#$&~<>—–·…，。、；：？！“”‘’（）【】《》〈〉「」『』～·"
)

MESSAGES = {
    "OCR_UNAVAILABLE": "本机无法使用系统文字识别（需要 Windows 10/11 自带的 OCR 组件）",
    "OCR_NO_LANGUAGE": "没有可用的文字识别语言，请在 Windows「语言和区域」中添加中文（简体）",
    "OCR_NOT_PDF": "只有 PDF 文档需要文字识别",
    "OCR_MISSING": "原文件不存在或已移动",
    "OCR_ENCRYPTED": "这份 PDF 设有密码或加密，暂不支持识别",
    "OCR_PAGE_RANGE": "页码超出范围",
    "OCR_TIMEOUT": "识别超时",
    "OCR_BUSY": "正在识别另一本书，请等它完成或先取消",
    "OCR_CANCELLED": "已取消识别",
    "OCR_RENDER": "这一页无法渲染",
    "OCR_WORKER": "识别进程异常退出",
    "OCR_DB": "识别缓存不可用",
    "OCR_TOO_LARGE": "页面尺寸过大",
    "OCR_CHANGED": "识别过程中原文件发生了变化",
}


class OcrError(ValueError):
    """固定错误码 + 固定中文；detail 只允许放页码或数字，绝不放路径。"""

    def __init__(self, code: str, detail: str = ""):
        self.code = code if code in MESSAGES else "OCR_WORKER"
        msg = f"{self.code}：{MESSAGES[self.code]}"
        if detail:
            msg = f"{msg}：{detail}"
        super().__init__(msg)


# ---------------------------------------------------------------- 文件指纹与判定


def fingerprint(path: Path | str) -> str:
    """按文件大小与纳秒级修改时间生成指纹；缺失或不可读一律抛无路径的 OCR_MISSING。"""
    try:
        st = Path(path).stat()
    except OSError:
        raise OcrError("OCR_MISSING") from None
    if not stat.S_ISREG(st.st_mode):
        raise OcrError("OCR_MISSING")
    return f"{st.st_size}-{st.st_mtime_ns}"


def is_textless(chars: int) -> bool:
    return int(chars) <= TEXTLESS_MAX_CHARS


def sample_pages(page_count: int, n: int = SAMPLE_MAX) -> list[int]:
    """均匀抽样 1..page_count，必含首末页，结果升序去重且不超过 n 页。"""
    total = int(page_count)
    limit = int(n)
    if total <= 0 or limit <= 0:
        return []
    if total <= limit:
        return list(range(1, total + 1))
    if limit == 1:
        return [1]
    picked = {1, total}
    for i in range(limit):
        p = round(1 + i * (total - 1) / (limit - 1))
        picked.add(max(1, min(total, p)))
    return sorted(picked)


def classify(samples: list[dict]) -> tuple[str, list[int], list[int]]:
    """根据抽样页的字符数与墨迹率判定文档类型：unknown / text / mixed / scanned。"""
    textless: list[int] = []
    blank: list[int] = []
    for item in samples:
        page = int(item["page"])
        chars = int(item.get("chars", 0))
        ink = item.get("ink")
        if chars <= TEXTLESS_MAX_CHARS:
            if ink is not None and float(ink) < BLANK_INK:
                blank.append(page)
            else:
                textless.append(page)
    non_blank = len(samples) - len(blank)
    if non_blank <= 0:
        return "unknown", sorted(textless), sorted(blank)
    ratio = len(textless) / non_blank
    if ratio >= SCANNED_RATIO:
        verdict = "scanned"
    elif ratio >= MIXED_RATIO:
        verdict = "mixed"
    else:
        verdict = "text"
    return verdict, sorted(textless), sorted(blank)


def to_ranges(pages: list[int]) -> list[list[int]]:
    """把页码列表压缩为闭区间数组：[1,2,3,7] -> [[1,3],[7,7]]。"""
    nums = sorted({int(p) for p in pages if isinstance(p, int) and not isinstance(p, bool) and p >= 1})
    if not nums:
        return []
    out: list[list[int]] = []
    start = end = nums[0]
    for p in nums[1:]:
        if p == end + 1:
            end = p
        else:
            out.append([start, end])
            start = end = p
    out.append([start, end])
    return out


def from_ranges(ranges: list[list[int]] | list[tuple[int, int]], *, max_page: int = 100_000) -> list[int]:
    """把闭区间数组展开为升序去重页码列表。"""
    if not isinstance(ranges, (list, tuple)):
        return []
    picked: set[int] = set()
    for pair in ranges:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            continue
        a, b = pair
        if isinstance(a, bool) or isinstance(b, bool):
            continue
        if not isinstance(a, int) or not isinstance(b, int):
            continue
        lo = max(1, a)
        hi = min(max_page, b)
        if lo <= hi:
            picked.update(range(lo, hi + 1))
    return sorted(picked)


# ---------------------------------------------------------------- 语言、尺寸与文字后处理


def select_language(available: list[str], preferred: str = "auto") -> str:
    """从本机可用 OCR 语言中选出目标语言标签。"""
    langs = [t for t in available if isinstance(t, str) and t.strip()]
    if not langs:
        raise OcrError("OCR_NO_LANGUAGE")
    if isinstance(preferred, str) and preferred and preferred != "auto":
        low = preferred.strip().lower()
        for tag in langs:
            if tag.lower() == low:
                return tag
        for tag in langs:
            if tag.lower().startswith(low):
                return tag
    for tag in langs:
        if tag.lower().startswith("zh-hans"):
            return tag
    for tag in langs:
        if tag.lower().startswith("zh"):
            return tag
    return langs[0]


def render_dimensions(
    pt_w: float,
    pt_h: float,
    *,
    dpi: int = DPI,
    max_side: int = MAX_SIDE,
    max_pixels: int = MAX_PIXELS,
    max_dim: int = 10_000,
) -> tuple[int, int]:
    """根据 PDF 页点尺寸与上限计算安全渲染像素尺寸；极端尺寸抛 OCR_TOO_LARGE。"""
    if not (math.isfinite(pt_w) and math.isfinite(pt_h)) or pt_w <= 0 or pt_h <= 0:
        raise OcrError("OCR_RENDER")
    if max(pt_w, pt_h) > MAX_PT_SIDE:
        raise OcrError("OCR_TOO_LARGE")
    cap_side = max(1, min(int(max_side), int(max_dim)))
    cap_pixels = max(1, int(max_pixels))
    scale = max(36, int(dpi)) / 72.0
    w0 = pt_w * scale
    h0 = pt_h * scale
    w, h = w0, h0
    if max(w, h) > cap_side:
        factor = cap_side / max(w, h)
        w *= factor
        h *= factor
    if w * h > cap_pixels:
        factor = math.sqrt(cap_pixels / (w * h))
        w *= factor
        h *= factor
    # 原图短边不小，但为了满足长边或总像素上限而被压到 600 px 以下：极端长卷，直接拒绝
    if min(w0, h0) >= MIN_SIDE and min(w, h) < MIN_SIDE:
        raise OcrError("OCR_TOO_LARGE")
    return max(1, round(w)), max(1, round(h))


def is_cjk(ch: str) -> bool:
    return bool(ch) and bool(_CJK_RE.match(ch))


def join_words(words: list[str]) -> str:
    """拼接 OCR 词序列：相邻两词边界字符都是 CJK 时不加空格，其余以单空格连接。"""
    out: list[str] = []
    for raw in words:
        w = str(raw).strip()
        if not w:
            continue
        if out and not (is_cjk(out[-1][-1]) and is_cjk(w[0])):
            out.append(" ")
        out.append(w)
    return "".join(out)


def _clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def normalize_box(rect: tuple[float, float, float, float] | list[float], img_w: float, img_h: float) -> list[float]:
    """把位图像素框 (x0, y0, x1, y1) 归一化到 [0, 1] 并保留 4 位小数。"""
    if img_w <= 0 or img_h <= 0:
        raise OcrError("OCR_RENDER")
    x0, y0, x1, y1 = rect
    return [
        round(_clamp01(float(x0) / float(img_w)), 4),
        round(_clamp01(float(y0) / float(img_h)), 4),
        round(_clamp01(float(x1) / float(img_w)), 4),
        round(_clamp01(float(y1) / float(img_h)), 4),
    ]


def validate_lines(raw: object, *, max_line_chars: int = MAX_LINE_CHARS) -> list[list]:
    """严格校验 worker 输出的 lines 数组：防半行、越界坐标、超长文本与超量行数。"""
    if not isinstance(raw, (list, tuple)):
        raise OcrError("OCR_WORKER")
    if len(raw) > MAX_LINES:
        raise OcrError("OCR_WORKER")
    out: list[list] = []
    for item in raw:
        if not isinstance(item, (list, tuple)) or len(item) != 5:
            raise OcrError("OCR_WORKER")
        x0, y0, x1, y1, text = item
        coords = (x0, y0, x1, y1)
        if any(isinstance(c, bool) or not isinstance(c, (int, float)) or not math.isfinite(c) for c in coords):
            raise OcrError("OCR_WORKER")
        fx0, fy0, fx1, fy1 = float(x0), float(y0), float(x1), float(y1)
        if not (0.0 <= fx0 < fx1 <= 1.0 and 0.0 <= fy0 < fy1 <= 1.0):
            raise OcrError("OCR_WORKER")
        if not isinstance(text, str):
            raise OcrError("OCR_WORKER")
        cleaned = _CTRL_RE.sub("", text).replace("\r", " ").replace("\n", " ").replace("\t", " ").strip()
        if len(cleaned) > max_line_chars:
            raise OcrError("OCR_WORKER")
        if not cleaned:
            continue
        out.append([round(fx0, 4), round(fy0, 4), round(fx1, 4), round(fy1, 4), cleaned])
    return out


def page_text(lines: list[list]) -> str:
    """按阅读顺序以换行拼接各行文字，总长截断到 MAX_PAGE_CHARS。"""
    joined = "\n".join(line[4] for line in lines if len(line) >= 5 and line[4])
    return joined[:MAX_PAGE_CHARS]


def _is_valid_char(ch: str) -> bool:
    if is_cjk(ch):
        return True
    if ch.isascii() and (ch.isalpha() or ch.isdigit()):
        return True
    return ch in _COMMON_PUNCT


def quality(lines: list[list]) -> float:
    """启发式识别质量分（0..1）；低于 0.45 视为低质量。"""
    if not lines:
        return 0.0
    texts = [line[4] for line in lines if len(line) >= 5 and line[4]]
    if not texts:
        return 0.0
    all_text = " ".join(texts)
    non_ws = [ch for ch in all_text if not ch.isspace()]
    chars = len(non_ws)
    if chars == 0:
        return 0.0

    valid = sum(1 for ch in non_ws if _is_valid_char(ch))
    q1 = valid / chars

    words = [w for w in all_text.split() if w]
    if words:
        single_lat = sum(1 for w in words if len(w) == 1 and w.isascii() and w.isalpha()) / len(words)
    else:
        single_lat = 0.0
    q2 = 1.0 - single_lat

    heights = [float(line[3]) - float(line[1]) for line in lines if len(line) >= 4 and float(line[3]) > float(line[1])]
    if len(heights) <= 1:
        height_cv = 0.0
    else:
        mean_h = sum(heights) / len(heights)
        height_cv = min(1.0, statistics.pstdev(heights) / mean_h) if mean_h > 0 else 1.0
    q3 = 1.0 - height_cv

    q4 = min(1.0, chars / 40.0)
    score = 0.5 * q1 + 0.2 * q2 + 0.2 * q3 + 0.1 * q4
    return round(_clamp01(score), 4)
