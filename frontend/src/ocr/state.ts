/** OCR 全局状态机：服务可用状态、批量识别进度与设备本地偏好（纯 DI，不直接依赖 sdk）。 */

import { reactive } from 'vue'
import { OCR_PREFS_KEY, defaultOcrPrefs, normalizeOcrPrefs } from './types.ts'
import type { OcrBatchEvent, OcrBatchResult, OcrClient, OcrPrefs, OcrProbe, OcrStatus } from './types.ts'

export type StorageLike = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type OcrStateDeps = {
  client: OcrClient
  storage?: StorageLike | null
  onBatchPage?: (docId: string, page: number) => void
  onCleared?: (docId?: string) => void
}

export type OcrBatchProgress = {
  docId: string
  phase: OcrBatchEvent['phase']
  done: number
  total: number
  failed: number
  skipped: number
  page: number
  message: string
  etaMs: number
  running: boolean
}

function loadPrefs(storage?: StorageLike | null): OcrPrefs {
  if (!storage) return defaultOcrPrefs()
  try {
    const raw = storage.getItem(OCR_PREFS_KEY)
    if (!raw) return defaultOcrPrefs()
    return normalizeOcrPrefs(JSON.parse(raw))
  } catch {
    return defaultOcrPrefs()
  }
}

function persistPrefs(storage: StorageLike | null | undefined, prefs: OcrPrefs): void {
  if (!storage) return
  try {
    storage.setItem(OCR_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // localStorage 不可写时静默忽略
  }
}

export function createOcrState(deps: OcrStateDeps) {
  const state = reactive({
    status: null as OcrStatus | null,
    loadingStatus: false,
    prefs: loadPrefs(deps.storage),
    batch: null as OcrBatchProgress | null,
    probes: {} as Record<string, OcrProbe>,
    busyClear: false,
    error: '',
  })

  let statusPromise: Promise<OcrStatus | null> | null = null
  const probeInflight = new Map<string, Promise<OcrProbe | null>>()

  async function refreshStatus(refresh = false): Promise<OcrStatus | null> {
    if (!refresh && state.status && !state.loadingStatus) return state.status
    if (!refresh && statusPromise) return statusPromise
    state.loadingStatus = true
    state.error = ''
    const work = (async () => {
      try {
        const res = await deps.client.status(refresh)
        state.status = res
        return res
      } catch (err) {
        state.error = err instanceof Error ? err.message : String(err || '检测失败')
        return state.status
      } finally {
        state.loadingStatus = false
        statusPromise = null
      }
    })()
    statusPromise = work
    return work
  }

  async function probe(docId: string, refresh = false): Promise<OcrProbe | null> {
    if (!docId) return null
    if (!refresh && state.probes[docId]) return state.probes[docId]
    const existing = probeInflight.get(docId)
    if (!refresh && existing) return existing
    const work = (async () => {
      try {
        const res = await deps.client.probe(docId, refresh)
        state.probes[docId] = res
        return res
      } catch {
        return null
      } finally {
        probeInflight.delete(docId)
      }
    })()
    probeInflight.set(docId, work)
    return work
  }

  function updatePrefs(patch: Partial<Omit<OcrPrefs, 'version'>>): OcrPrefs {
    state.prefs = normalizeOcrPrefs({ ...state.prefs, ...patch, version: 1 })
    persistPrefs(deps.storage, state.prefs)
    return state.prefs
  }

  function dismissHint(docId: string): void {
    if (!docId || state.prefs.hintDismissed.includes(docId)) return
    updatePrefs({ hintDismissed: [...state.prefs.hintDismissed, docId].slice(-50) })
  }

  async function startBatch(
    docId: string,
    pages: 'textless' | 'all' | [number, number][] = 'textless',
  ): Promise<OcrBatchResult> {
    state.error = ''
    state.batch = {
      docId,
      phase: 'start',
      done: 0,
      total: 0,
      failed: 0,
      skipped: 0,
      page: 0,
      message: '',
      etaMs: 0,
      running: true,
    }
    try {
      const result = await deps.client.batch(
        docId,
        { pages, lang: state.prefs.lang, cpu: state.prefs.cpu },
        event => {
          state.batch = {
            docId: event.docId || docId,
            phase: event.phase,
            done: event.done,
            total: event.total,
            failed: event.failed,
            skipped: event.skipped,
            page: event.page,
            message: event.message,
            etaMs: event.etaMs,
            running: event.phase === 'start' || event.phase === 'probe' || event.phase === 'page',
          }
          if (event.phase === 'page' && event.page > 0) {
            deps.onBatchPage?.(docId, event.page)
          }
        },
      )
      if (!result.attached && state.batch && state.batch.docId === docId) {
        state.batch.running = false
        if (result.cancelled) state.batch.phase = 'cancelled'
      }
      void refreshStatus(false)
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '批量识别失败')
      state.error = msg
      if (state.batch && state.batch.docId === docId) {
        state.batch.running = false
        state.batch.phase = 'failed'
        state.batch.message = msg
      }
      throw err
    }
  }

  async function cancelBatch(docId?: string): Promise<boolean> {
    const ok = await deps.client.cancel(docId)
    if (state.batch && (!docId || state.batch.docId === docId)) {
      state.batch.running = false
      state.batch.phase = 'cancelled'
    }
    return ok
  }

  async function clearCache(docId?: string): Promise<{ cleared: string; bytes?: number; pages?: number }> {
    state.busyClear = true
    state.error = ''
    try {
      const res = await deps.client.clear(docId)
      if (!docId) {
        for (const k of Object.keys(state.probes)) delete state.probes[k]
      } else {
        delete state.probes[docId]
      }
      deps.onCleared?.(docId)
      await refreshStatus(false)
      return res
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err || '清空缓存失败')
      throw err
    } finally {
      state.busyClear = false
    }
  }

  async function openLanguageSettings(): Promise<boolean> {
    return deps.client.openLanguageSettings()
  }

  return {
    state,
    refreshStatus,
    probe,
    updatePrefs,
    dismissHint,
    startBatch,
    cancelBatch,
    clearCache,
    openLanguageSettings,
  }
}
