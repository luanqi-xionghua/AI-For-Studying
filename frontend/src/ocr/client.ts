/** OCR 本机 RPC 客户端：只经由 sdk/python.ts 的 invoke 与 Channel，把紧凑行元组转为 OcrLine。 */

import { Channel, invoke } from '../sdk/python.ts'
import type {
  OcrBatchEvent,
  OcrBatchResult,
  OcrClient,
  OcrLine,
  OcrLineTuple,
  OcrPage,
  OcrProbe,
  OcrSearchHit,
  OcrStatus,
} from './types.ts'

type RawOcrPage = Omit<OcrPage, 'lines'> & { lines?: (OcrLineTuple | OcrLine)[] }

function unpackLines(raw: (OcrLineTuple | OcrLine)[] | undefined): OcrLine[] {
  if (!Array.isArray(raw)) return []
  const out: OcrLine[] = []
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 5) {
      out.push({
        x0: Number(item[0]) || 0,
        y0: Number(item[1]) || 0,
        x1: Number(item[2]) || 0,
        y1: Number(item[3]) || 0,
        text: String(item[4] ?? ''),
      })
    } else if (item && typeof item === 'object' && 'text' in item) {
      out.push({
        x0: Number(item.x0) || 0,
        y0: Number(item.y0) || 0,
        x1: Number(item.x1) || 0,
        y1: Number(item.y1) || 0,
        text: String(item.text ?? ''),
      })
    }
  }
  return out
}

function unpackPage(raw: RawOcrPage): OcrPage {
  return {
    ...raw,
    lines: unpackLines(raw.lines),
  }
}

export const ocrClient: OcrClient = {
  status: (refresh = false) => invoke<OcrStatus>('ocr_status', { refresh }),

  probe: (docId, refresh = false) => invoke<OcrProbe>('ocr_probe', { docId, refresh }),

  async page(docId, page, opts = {}) {
    const raw = await invoke<RawOcrPage>('ocr_page', {
      docId,
      page,
      lang: opts.lang ?? 'auto',
      force: Boolean(opts.force),
    })
    return unpackPage(raw)
  },

  async pages(docId, opts = {}) {
    const raw = await invoke<{ pages: RawOcrPage[]; next: number }>('ocr_pages', {
      docId,
      fromPage: opts.fromPage ?? 1,
      limit: opts.limit ?? 100,
      lang: opts.lang ?? 'auto',
      textOnly: Boolean(opts.textOnly),
    })
    return {
      pages: (raw.pages || []).map(unpackPage),
      next: Number(raw.next) || (opts.fromPage ?? 1) + (opts.limit ?? 100),
    }
  },

  async putText(docId, page, text) {
    const raw = await invoke<RawOcrPage>('ocr_put_text', { docId, page, text })
    return unpackPage(raw)
  },

  batch(docId, opts = {}, onProgress) {
    const payload: Record<string, unknown> = {
      docId,
      pages: opts.pages ?? 'textless',
      lang: opts.lang ?? 'auto',
      cpu: opts.cpu ?? 'low',
    }
    if (onProgress) {
      const channel = new Channel<OcrBatchEvent>()
      channel.onmessage = event => {
        if (event && event.type === 'progress') onProgress(event)
      }
      payload.onProgress = channel
    }
    return invoke<OcrBatchResult>('ocr_batch', payload)
  },

  cancel: docId => invoke<boolean>('ocr_cancel', docId ? { docId } : {}),

  clear: docId => invoke<{ cleared: string; bytes?: number; pages?: number }>('ocr_clear', docId ? { docId } : {}),

  search: (query, limit = 50) => invoke<OcrSearchHit[]>('ocr_search', { query, limit }),

  openLanguageSettings: () => invoke<boolean>('ocr_open_language_settings', {}),
}
