/**
 * 学习规划的默认装配：接入本机存储、保存错误提示、storage-gate 备份/恢复闸门、
 * 动态按需加载学习记忆（不顶层 import，避免提前初始化记忆引擎）。
 */

import { library } from '../sdk'
import { loadAiSettings } from '../ai/settings.mjs'
import { createPlanAi } from '../ai/plan.ts'
import { reportSaveFailure, clearSaveFailure } from '../ui/save-errors.ts'
import { joinStorageGate } from '../shared/storage-gate.ts'
import { ensureOcrStatus, isOcrAvailable, ocr } from '../ocr/index.ts'
import type { PlanDocInput, PlanUiPrefs } from './types.ts'
import { PLAN_UI_KEY } from './types.ts'
import { createPlanStore } from './storage.ts'
import { createPlanState } from './state.ts'

let currentDocuments: PlanDocInput[] = []

export function setPlanDocuments(docs: PlanDocInput[]): void {
  currentDocuments = docs
}

const store = createPlanStore({
  getSetting: key => library.getSetting(key),
  setSetting: (key, value) => library.setSetting(key, value),
  deleteSetting: key => library.deleteSetting(key),
  reportFailure: (key, error, retry) => reportSaveFailure(
    key,
    '学习规划保存失败',
    error,
    retry ?? (() => store.flush()),
  ),
  clearFailure: key => clearSaveFailure(key),
})

export const planState = createPlanState({
  store,
  sources: {
    documents: () => currentDocuments,
    loadMemory: async docId => {
      const mod = await import('../memory/index.ts')
      return mod.loadDocumentMemory(docId)
    },
    getSetting: key => library.getSetting(key),
    probe: async docId => {
      const status = await ensureOcrStatus(false)
      if (!status?.available) return null
      const res = await ocr.probe(docId)
      return res?.verdict ?? null
    },
  },
  ai: createPlanAi({
    complete: options => import('../ai/complete.ts').then(mod => mod.complete(options)),
    settings: () => loadAiSettings(),
    now: () => Date.now(),
  }),
  now: () => Date.now(),
  uuid: () => crypto.randomUUID(),
  ocrEnabled: () => isOcrAvailable(),
})

joinStorageGate({
  flush: () => planState.flush(),
  freeze: () => { void planState.freeze() },
  unfreeze: () => planState.unfreeze(),
})

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void planState.flush() })
}

const DEFAULT_UI_PREFS: PlanUiPrefs = { version: 1, collapsed: {}, lastTab: 'today' }

export function loadPlanUiPrefs(): PlanUiPrefs {
  try {
    const raw = localStorage.getItem(PLAN_UI_KEY)
    if (!raw) return { ...DEFAULT_UI_PREFS, collapsed: {} }
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_UI_PREFS, collapsed: {} }
    const lastTab = ['today', 'tasks', 'weak'].includes(parsed.lastTab) ? parsed.lastTab : 'today'
    const collapsed: Record<string, boolean> = {}
    if (parsed.collapsed && typeof parsed.collapsed === 'object') {
      for (const [k, v] of Object.entries(parsed.collapsed)) {
        if (typeof v === 'boolean' && k.length <= 40) collapsed[k] = v
      }
    }
    return { version: 1, collapsed, lastTab }
  } catch {
    return { ...DEFAULT_UI_PREFS, collapsed: {} }
  }
}

export function savePlanUiPrefs(prefs: PlanUiPrefs): void {
  try {
    localStorage.setItem(PLAN_UI_KEY, JSON.stringify({
      version: 1,
      collapsed: prefs.collapsed,
      lastTab: prefs.lastTab,
    }))
  } catch {
    // 设备本地 UI 偏好写不下时静默忽略
  }
}
