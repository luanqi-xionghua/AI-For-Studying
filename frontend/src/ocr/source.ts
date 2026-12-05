/** 单本书的 OCR 缓存与按需识别源（纯 DI，不直接依赖 sdk / settings）。 */

import { OCR_LIMITS } from './types.ts'
import type { OcrClient, OcrPage, OcrPrefs } from './types.ts'
import { visibleChars } from './probe.ts'
import { OCR_FONT, OCR_STYLE, compose } from './synth.ts'
import type { TextItemLike, ViewportLike } from './synth.ts'

export type PdfPageLike = {
  pageNumber: number
  getViewport(opts: { scale: number }): ViewportLike
  streamTextContent?: () => ReadableStream<{ items: TextItemLike[]; styles?: Record<string, unknown> }>
  getTextContent?: () => Promise<{ items: TextItemLike[]; styles?: Record<string, unknown> }>
}

export type OcrSourceDeps = {
  client: Pick<OcrClient, 'page' | 'pages'> & Partial<Pick<OcrClient, 'putText'>>
  docId: string
  prefs(): OcrPrefs
  available(): boolean
  now(): number
  lruMax?: number
}

type CacheEntry = {
  winrt: OcrPage | null
  vision: OcrPage | null
  at: number
}

export type OcrSource = ReturnType<typeof createOcrSource>

export function createOcrSource(deps: OcrSourceDeps) {
  const maxEntries = Math.max(1, deps.lruMax ?? OCR_LIMITS.lruPages)
  const cache = new Map<number, CacheEntry>()
  const inflight = new Map<number, Promise<OcrPage | null>>()
  const listeners = new Set<(page: number) => void>()
  let disposed = false

  function put(pageNum: number, data: OcrPage): void {
    const prev = cache.get(pageNum)
    const next: CacheEntry = {
      winrt: prev?.winrt ?? null,
      vision: prev?.vision ?? null,
      at: deps.now(),
    }
    if (data.engine === 'vision') next.vision = data
    else next.winrt = data
    cache.delete(pageNum)
    cache.set(pageNum, next)
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }

  function notify(pageNum: number): void {
    for (const fn of [...listeners]) {
      try { fn(pageNum) } catch { /* 单个订阅者异常不阻断其他订阅者 */ }
    }
  }

  function touchEntry(page: number): CacheEntry | null {
    const hit = cache.get(page)
    if (!hit) return null
    cache.delete(page)
    cache.set(page, hit)
    return hit
  }

  /** 读取当前页最佳识别结果（AI / 复制 / 提示条优先使用高精度 vision，其次 winrt）。 */
  function peek(page: number): OcrPage | null {
    const hit = touchEntry(page)
    if (!hit) return null
    if (hit.vision?.status === 'ok') return hit.vision
    return hit.winrt ?? hit.vision ?? null
  }

  /** 读取用于阅读器透明文字层覆盖的识别结果（严格只用带行框坐标的 winrt）。 */
  function peekOverlay(page: number): OcrPage | null {
    const hit = touchEntry(page)
    if (!hit) return null
    return hit.winrt?.status === 'ok' ? hit.winrt : null
  }

  function isFreshFailed(page: number): boolean {
    const hit = cache.get(page)
    if (!hit || hit.winrt?.status !== 'failed') return false
    return deps.now() - hit.at < OCR_LIMITS.autoRetryMs
  }

  async function cached(page: number): Promise<OcrPage | null> {
    if (disposed) return null
    const local = peek(page)
    if (local) return local
    try {
      const res = await deps.client.pages(deps.docId, {
        fromPage: page,
        limit: 1,
        lang: deps.prefs().lang,
      })
      if (disposed) return null
      for (const item of res.pages || []) {
        if (item.page === page) put(page, item)
      }
      return peek(page)
    } catch {
      return null
    }
  }

  async function saveVisionText(page: number, text: string): Promise<OcrPage | null> {
    if (disposed || !deps.client.putText) return null
    const saved = await deps.client.putText(deps.docId, page, text)
    if (disposed) return null
    put(page, saved)
    notify(page)
    return saved
  }

  async function recognize(
    page: number,
    signal?: AbortSignal,
    opts?: { force?: boolean },
  ): Promise<OcrPage | null> {
    if (disposed || !deps.available() || signal?.aborted) return null
    const force = Boolean(opts?.force)
    if (!force) {
      const entry = touchEntry(page)
      const localWinrt = entry?.winrt ?? null
      if (localWinrt && (localWinrt.status === 'ok' || localWinrt.status === 'empty')) return peek(page)
      if (isFreshFailed(page)) return localWinrt
    }
    const existing = inflight.get(page)
    if (existing) return existing

    const work = (async () => {
      try {
        const res = await deps.client.page(deps.docId, page, {
          lang: deps.prefs().lang,
          force,
        })
        if (disposed || signal?.aborted) return null
        put(page, res)
        notify(page)
        return res
      } catch (err: unknown) {
        if (disposed || signal?.aborted) return null
        const msg = err instanceof Error ? err.message : String(err || '')
        const codeMatch = /^(OCR_[A-Z_]+)/.exec(msg)
        const failed: OcrPage = {
          docId: deps.docId,
          page,
          engine: 'winrt',
          lang: deps.prefs().lang,
          status: 'failed',
          chars: 0,
          quality: 0,
          lowQuality: false,
          lines: [],
          text: '',
          tookMs: 0,
          cached: false,
          error: (codeMatch?.[1] as OcrPage['error']) || 'OCR_WORKER',
        }
        put(page, failed)
        notify(page)
        return failed
      } finally {
        inflight.delete(page)
      }
    })()

    inflight.set(page, work)
    return work
  }

  async function prefetch(from: number, to: number): Promise<void> {
    if (disposed) return
    const start = Math.max(1, Math.trunc(from))
    const end = Math.max(start, Math.trunc(to))
    const chunk = OCR_LIMITS.fetchChunk
    for (let p = start; p <= end && !disposed; p += chunk) {
      const limit = Math.min(chunk, end - p + 1)
      try {
        const res = await deps.client.pages(deps.docId, {
          fromPage: p,
          limit,
          lang: deps.prefs().lang,
        })
        if (disposed) return
        for (const item of res.pages || []) put(item.page, item)
      } catch {
        break
      }
    }
  }

  async function augment(
    page: number,
    real: TextItemLike[],
    viewport: ViewportLike,
  ): Promise<{ items: TextItemLike[]; substituted: boolean }> {
    await cached(page)
    // Ctrl+F 高亮下标必须与 TextLayer 覆盖层一致，故同样只采用带行框的 winrt 结果
    return compose(real, peekOverlay(page), viewport)
  }

  function textContentFor(
    pdfPage: PdfPageLike,
    onInspect?: (info: { realChars: number; substituted: boolean }) => void,
  ): ReadableStream<{
    items: TextItemLike[]
    styles: Record<string, unknown>
    lang: null
  }> {
    return new ReadableStream({
      async start(controller) {
        try {
          const items: TextItemLike[] = []
          const styles: Record<string, unknown> = {}
          if (typeof pdfPage.streamTextContent === 'function') {
            const reader = pdfPage.streamTextContent().getReader()
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (value?.items) items.push(...value.items)
                if (value?.styles) Object.assign(styles, value.styles)
              }
            } finally {
              reader.releaseLock()
            }
          } else if (typeof pdfPage.getTextContent === 'function') {
            const content = await pdfPage.getTextContent()
            if (content?.items) items.push(...content.items)
            if (content?.styles) Object.assign(styles, content.styles)
          }
          const realChars = visibleChars(items)
          const hit = peekOverlay(pdfPage.pageNumber)
          const merged = compose(items, hit, pdfPage.getViewport({ scale: 1 }))
          onInspect?.({ realChars, substituted: merged.substituted })
          controller.enqueue({
            items: merged.items,
            styles: { ...styles, [OCR_FONT]: OCR_STYLE },
            lang: null,
          })
          controller.close()
        } catch (err) {
          controller.error(err)
        }
      },
    })
  }

  function onUpdate(listener: (page: number) => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function textOf(page: number): string {
    const hit = peek(page)
    return hit?.status === 'ok' ? hit.text : ''
  }

  function invalidate(page?: number): void {
    if (page === undefined) cache.clear()
    else cache.delete(page)
  }

  async function reloadCached(page: number): Promise<OcrPage | null> {
    if (disposed) return null
    cache.delete(page)
    const found = await cached(page)
    if (found && !disposed) notify(page)
    return found
  }

  function dispose(): void {
    disposed = true
    cache.clear()
    inflight.clear()
    listeners.clear()
  }

  return {
    peek,
    peekOverlay,
    cached,
    reloadCached,
    recognize,
    saveVisionText,
    prefetch,
    augment,
    textContentFor,
    onUpdate,
    textOf,
    invalidate,
    dispose,
  }
}
