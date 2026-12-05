/** OCR 前端默认装配：懒初始化状态、共享 4 本书的 OcrSource LRU、对外暴露统一入口。 */

import { isPythonDesktop } from '../sdk/python.ts'
import { ocrClient } from './client.ts'
import { createOcrSource } from './source.ts'
import type { OcrSource } from './source.ts'
import { createOcrState } from './state.ts'

const MAX_SOURCES = 4
const sources = new Map<string, OcrSource>()

const storage = typeof localStorage !== 'undefined' ? localStorage : null

export const ocr = createOcrState({
  client: ocrClient,
  storage,
  onBatchPage(docId, page) {
    const src = sources.get(docId)
    if (!src) return
    void src.reloadCached(page)
  },
  onCleared(docId) {
    if (!docId) {
      for (const src of sources.values()) src.invalidate()
    } else {
      sources.get(docId)?.invalidate()
    }
  },
})

export const ocrState = ocr.state
export const ocrApi = ocrClient

let bootChecked = false

export async function ensureOcrStatus(refresh = false) {
  if (!isPythonDesktop) return null
  if (bootChecked && !refresh && ocrState.status) return ocrState.status
  bootChecked = true
  return ocr.refreshStatus(refresh)
}

export async function refreshOcrStatus(refresh = true) {
  if (!isPythonDesktop) return null
  bootChecked = true
  return ocr.refreshStatus(refresh)
}

/** 按 docId 返回共享 OcrSource（阅读器与 AI 共用同一份 LRU，最多保留 4 本）。 */
export async function ocrSourceFor(docId: string): Promise<OcrSource | null> {
  if (!isPythonDesktop || !docId) return null
  void ensureOcrStatus(false)
  const existing = sources.get(docId)
  if (existing) {
    // 刷新使用顺序
    sources.delete(docId)
    sources.set(docId, existing)
    return existing
  }
  const created = createOcrSource({
    client: ocrClient,
    docId,
    prefs: () => ocrState.prefs,
    available: () => ocrState.status?.available === true,
    now: () => Date.now(),
  })
  sources.set(docId, created)
  while (sources.size > MAX_SOURCES) {
    const oldestKey = sources.keys().next().value
    if (!oldestKey) break
    const oldest = sources.get(oldestKey)
    sources.delete(oldestKey)
    oldest?.dispose()
  }
  return created
}

export function disposeOcrSource(docId: string): void {
  const existing = sources.get(docId)
  if (!existing) return
  sources.delete(docId)
  existing.dispose()
}

export function isOcrAvailable(): boolean {
  return isPythonDesktop && ocrState.status?.available === true
}
