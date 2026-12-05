/** 扫描版 PDF 按需 OCR 的类型定义与共享阈值常量（与 backend/services/ocr_core.py 同值）。 */

export type OcrEngineId = 'winrt' | 'vision'
export type OcrVerdict = 'unknown' | 'text' | 'mixed' | 'scanned'
export type OcrErrorCode =
  | 'OCR_UNAVAILABLE'
  | 'OCR_NO_LANGUAGE'
  | 'OCR_NOT_PDF'
  | 'OCR_MISSING'
  | 'OCR_ENCRYPTED'
  | 'OCR_PAGE_RANGE'
  | 'OCR_TIMEOUT'
  | 'OCR_BUSY'
  | 'OCR_CANCELLED'
  | 'OCR_RENDER'
  | 'OCR_WORKER'
  | 'OCR_DB'
  | 'OCR_TOO_LARGE'
  | 'OCR_CHANGED'

export const OCR_PREFS_KEY = 'kaizhi.ocr.v1'

export const OCR_LIMITS = Object.freeze({
  textlessMaxChars: 16,      // 非空白字符 ≤ 16 视为无文字层（页眉页码、扫描仪水印通常 < 16）
  blankInk: 0.004,           // 128px 缩略图墨迹率 < 0.4% 视为空白页，不 OCR
  sampleMax: 24,             // 文档级判定最多均匀抽 24 页
  scannedRatio: 0.6,         // 非空白页中无文字页 ≥ 60% → scanned
  mixedRatio: 0.1,           // 10%–60% → mixed；< 10% → text
  livePagesPerSession: 3,    // DocumentService 单次 AI 会话最多现场识别 3 页
  lruPages: 64,              // 前端 OcrSource 内存 LRU
  fetchChunk: 100,           // ocr_pages 每次最多取 100 页
  lowQuality: 0.45,          // quality < 0.45 标「可能识别不准」
  autoRetryMs: 600_000,      // failed 页 10 分钟内不自动重试
})

/** 页框归一化坐标，左上原点；方向与 pdf.js viewport(scale=1) 屏幕坐标一致（已含页面旋转）。 */
export type OcrLine = { x0: number; y0: number; x1: number; y1: number; text: string }

/** 线上传输的紧凑行元组。 */
export type OcrLineTuple = [number, number, number, number, string]

export type OcrPage = {
  docId: string
  page: number
  engine: OcrEngineId
  lang: string
  status: 'ok' | 'empty' | 'failed'
  chars: number
  quality: number
  lowQuality: boolean
  lines: OcrLine[]
  text: string
  tookMs: number
  cached: boolean
  error: OcrErrorCode | ''
}

export type OcrStatus = {
  available: boolean
  engine: 'winrt'
  rev: number
  languages: string[]
  zhHans: boolean
  reason: '' | 'OCR_UNAVAILABLE' | 'OCR_NO_LANGUAGE' | 'OCR_DB'
  cacheBytes: number
  cachePages: number
  batch: null | { docId: string; done: number; total: number }
}

export type OcrProbe = {
  docId: string
  pageCount: number
  verdict: OcrVerdict
  textless: number[]
  blank: number[]
  sampled: number
  encrypted: boolean
}

export type OcrBatchEvent = {
  type: 'progress'
  phase: 'start' | 'probe' | 'page' | 'done' | 'cancelled' | 'failed'
  docId: string
  done: number
  total: number
  failed: number
  skipped: number
  page: number
  message: string
  etaMs: number
}

export type OcrBatchResult = {
  done?: number
  failed?: number
  skipped?: number
  cancelled?: boolean
  attached?: boolean
}

export type OcrSearchHit = {
  docId: string
  pages: number[]
  hits: number
}

export type OcrPrefs = {
  version: 1
  autoPage: boolean
  searchLibrary: boolean
  cpu: 'low' | 'normal'
  lang: 'auto' | string
  hintDismissed: string[]
}

export type OcrClient = {
  status(refresh?: boolean): Promise<OcrStatus>
  probe(docId: string, refresh?: boolean): Promise<OcrProbe>
  page(docId: string, page: number, opts?: { lang?: string; force?: boolean }): Promise<OcrPage>
  pages(docId: string, opts?: { fromPage?: number; limit?: number; lang?: string; textOnly?: boolean }): Promise<{ pages: OcrPage[]; next: number }>
  putText(docId: string, page: number, text: string): Promise<OcrPage>
  batch(
    docId: string,
    opts: { pages?: 'textless' | 'all' | [number, number][]; lang?: string; cpu?: 'low' | 'normal' },
    onProgress?: (event: OcrBatchEvent) => void,
  ): Promise<OcrBatchResult>
  cancel(docId?: string): Promise<boolean>
  clear(docId?: string): Promise<{ cleared: string; bytes?: number; pages?: number }>
  search(query: string, limit?: number): Promise<OcrSearchHit[]>
  openLanguageSettings(): Promise<boolean>
}

export function defaultOcrPrefs(): OcrPrefs {
  return {
    version: 1,
    autoPage: true,
    searchLibrary: true,
    cpu: 'low',
    lang: 'auto',
    hintDismissed: [],
  }
}

export function normalizeOcrPrefs(raw: unknown): OcrPrefs {
  const base = defaultOcrPrefs()
  if (!raw || typeof raw !== 'object') return base
  const obj = raw as Record<string, unknown>
  const dismissed = Array.isArray(obj.hintDismissed)
    ? [...new Set(obj.hintDismissed.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 100))].slice(-50)
    : []
  return {
    version: 1,
    autoPage: typeof obj.autoPage === 'boolean' ? obj.autoPage : base.autoPage,
    searchLibrary: typeof obj.searchLibrary === 'boolean' ? obj.searchLibrary : base.searchLibrary,
    cpu: obj.cpu === 'normal' ? 'normal' : 'low',
    lang: typeof obj.lang === 'string' && obj.lang.trim() && obj.lang.length <= 20 ? obj.lang.trim() : 'auto',
    hintDismissed: dismissed,
  }
}
