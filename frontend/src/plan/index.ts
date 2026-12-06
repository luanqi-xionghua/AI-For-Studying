/**
 * 学习规划的默认装配：接入本机存储、保存错误提示、storage-gate 备份/恢复闸门、
 * 动态按需加载学习记忆（不顶层 import，避免提前初始化记忆引擎）。
 */

import { library } from '../sdk'
import { loadAiSettings, planEffortChoice } from '../ai/settings.mjs'
import { EFFORT_NAMES } from '../ai/presets.ts'
import { createPlanAi } from '../ai/plan.ts'
import { reportSaveFailure, clearSaveFailure } from '../ui/save-errors.ts'
import { joinStorageGate } from '../shared/storage-gate.ts'
import { ensureOcrStatus, isOcrAvailable, ocr } from '../ocr/index.ts'
import type { PlanDocInput, PlanEffortView, PlanUiPrefs } from './types.ts'
import { PLAN_UI_KEY } from './types.ts'
import { normalizePlanUiPrefs } from './normalize.ts'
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
    effort: () => planAiEffortView().value,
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

export function loadPlanUiPrefs(): PlanUiPrefs {
  try { return normalizePlanUiPrefs(JSON.parse(localStorage.getItem(PLAN_UI_KEY) || 'null')) }
  catch { return normalizePlanUiPrefs(null) }
}

export function savePlanUiPrefs(prefs: PlanUiPrefs): void {
  try {
    localStorage.setItem(PLAN_UI_KEY, JSON.stringify({
      version: 1, collapsed: prefs.collapsed, lastTab: prefs.lastTab, aiEffort: prefs.aiEffort,
    }))
  } catch {
    // 设备本地 UI 偏好写不下时静默忽略
  }
}

/** 学习规划自选的思考强度：读-改-写，不动其他偏好。 */
export function setPlanAiEffort(effort: string): void {
  savePlanUiPrefs({ ...loadPlanUiPrefs(), aiEffort: effort })
}

/** 思考强度下拉框要显示的内容。每次现读：输入栏换强度不会触发 settingsVersion。 */
export function planAiEffortView(): PlanEffortView {
  const settings = loadAiSettings()
  const choice = planEffortChoice(settings, loadPlanUiPrefs().aiEffort)
  const label = (value: string) => EFFORT_NAMES[value] ?? value
  return {
    available: settings.presets.length > 0,
    value: choice.effort,
    wanted: choice.wanted,
    inherited: choice.inherited,
    degraded: choice.degraded,
    options: choice.options.map(value => ({ value, label: label(value) })),
    names: { ...EFFORT_NAMES },
  }
}
