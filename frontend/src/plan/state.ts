/**
 * 学习规划看板的响应式状态机。
 *
 * 所有外部依赖（store、文档列表、记忆只读查询、模拟测试原始键只读查询、AI、时钟、UUID）
 * 均通过 deps 注入，不 import sdk / settings / memory 运行时。
 */

import { reactive } from 'vue'
import { EXAM_KEYS } from '../exam/types.ts'
import { normalizeExamAnswers, normalizeExamIndex } from '../exam/storage.ts'
import type { DocumentMemory } from '../memory/types.ts'
import type {
  ExamDigest, Plan, PlanAiInput, PlanAiResult, PlanDoc, PlanDocInput, PlanIndex,
  PlanMilestone, PlanOcrVerdict, PlanSnapshot, PlanSuggestion, PlanTask,
} from './types.ts'
import { PLAN_KEYS, PLAN_LIMITS } from './types.ts'
import {
  PlanError, cleanDay, cleanLine, cleanMultiline, clampDay, emptyPlanIndex,
  indexEntryOf, localDay, normalizePlan, salvageIndex,
} from './normalize.ts'
import { candidates, pickSuggestions } from './rules.ts'
import { buildSnapshot, digestExam } from './aggregate.ts'
import { planInputHash } from './prompts.ts'
import type { PlanStore } from './storage.ts'

export type PlanStateDeps = {
  store: PlanStore
  sources: {
    documents(): PlanDocInput[]
    loadMemory(docId: string): Promise<{ memory: DocumentMemory | null; newer: boolean }>
    /** 只读访问 exam.v1.* 原始键；状态机永远不会写回 exam / memory 键。 */
    getSetting(key: string): Promise<string | null>
    probe?(docId: string): Promise<PlanOcrVerdict | null>
  }
  ai?: {
    available(): { ok: boolean; reason: string }
    /** 这次会用的思考强度；每次点「生成」时现取。不提供时按 ''。 */
    effort?(): string
    generate(input: PlanAiInput, signal: AbortSignal, options?: { effort?: string }): Promise<PlanAiResult>
  }
  now(): number
  uuid(): string
  ocrEnabled(): boolean
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export type CreatePlanInput = {
  title: string
  course?: string
  examDate?: string
  dailyMinutes?: number
  note?: string
  docs?: PlanDoc[]
}

export type UpdatePlanPatch = Partial<CreatePlanInput>

export type AddMilestoneInput = {
  title: string
  due?: string
  docIds?: string[]
  source?: PlanMilestone['source']
}

export type AddTaskInput = {
  title: string
  kind: 'stage' | 'daily'
  milestoneId?: string
  docId?: string
  due?: string
  minutes?: number
  source?: PlanTask['source']
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

function clonePlan(plan: Plan): Plan {
  return JSON.parse(JSON.stringify(plan)) as Plan
}

export function createPlanState(deps: PlanStateDeps) {
  const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer || (h => clearTimeout(h as ReturnType<typeof setTimeout>))

  const state = reactive({
    view: 'loading' as 'loading' | 'empty' | 'ready' | 'broken' | 'newer',
    index: emptyPlanIndex() as PlanIndex,
    plan: null as Plan | null,
    readonly: false,
    snapshot: null as PlanSnapshot | null,
    snapshotStatus: 'idle' as 'idle' | 'building' | 'ready' | 'error',
    suggestions: { picked: [] as PlanSuggestion[], doneToday: [] as PlanSuggestion[] },
    ai: {
      status: 'idle' as 'idle' | 'running' | 'ok' | 'fallback' | 'cooldown' | 'unavailable',
      message: '',
      at: 0,
      lastEffort: '',
    },
    saving: 'idle' as 'idle' | 'saving' | 'error' | 'frozen',
    showArchived: false,
    error: '',
  })

  let snapshotEpoch = 0
  let snapshotTimer: unknown = null
  let aiController: AbortController | null = null
  let aiCooldownTimer: unknown = null

  function today(): string {
    return localDay(deps.now())
  }

  function todayDoneIds(plan: Plan | null, dayStr = today()): string[] {
    if (!plan) return []
    return plan.daily.day === dayStr ? plan.daily.done : []
  }

  function isDailyDone(id: string): boolean {
    return todayDoneIds(state.plan).includes(id)
  }

  function recomputeSuggestions(plan: Plan, snap: PlanSnapshot): void {
    const list = candidates(plan, snap, { ocr: deps.ocrEnabled() })
    state.suggestions = pickSuggestions(list, plan.dailyMinutes, todayDoneIds(plan, snap.today))
  }

  function currentEffort(): string {
    return String(deps.ai?.effort?.() ?? '')
  }

  function refreshAiAvailability(): void {
    if (state.ai.status === 'running') return
    if (!deps.ai) {
      state.ai.status = 'unavailable'
      state.ai.message = '在设置中配置 AI 模型后可用'
      return
    }
    const check = deps.ai.available()
    if (!check.ok) {
      state.ai.status = 'unavailable'
      state.ai.message = check.reason || '在设置中配置 AI 模型后可用'
    } else if (state.ai.status === 'unavailable') {
      state.ai.status = 'idle'
      state.ai.message = ''
    } else if (state.ai.status === 'cooldown' && currentEffort() !== state.ai.lastEffort) {
      // 冷却只拦同一强度的重复请求；换了强度立刻可以再生成
      state.ai.status = 'idle'
      state.ai.message = ''
    }
  }

  function cancelAi(): void {
    if (aiController) {
      aiController.abort()
      aiController = null
    }
    if (state.ai.status === 'running') {
      state.ai.status = 'idle'
      state.ai.message = ''
    }
  }

  function canMutate(): boolean {
    if (deps.store.frozen()) {
      state.saving = 'frozen'
      return false
    }
    if (state.readonly) return false
    return true
  }

  async function persistPlan(plan: Plan, updateIndexEntry = false): Promise<boolean> {
    if (deps.store.frozen()) {
      state.saving = 'frozen'
      return false
    }
    state.saving = 'saving'
    try {
      const res = await deps.store.savePlan(plan)
      if (res.skipped) {
        state.saving = 'frozen'
        return false
      }
      if (updateIndexEntry) {
        const entry = indexEntryOf(plan)
        const exists = state.index.list.some(item => item.id === plan.id)
        const nextList = exists
          ? state.index.list.map(item => (item.id === plan.id ? entry : item))
          : [entry, ...state.index.list]
        const nextIndex: PlanIndex = {
          version: 1,
          updatedAt: deps.now(),
          activeId: state.index.activeId || plan.id,
          list: nextList,
        }
        const idxRes = await deps.store.saveIndex(nextIndex)
        if (idxRes.skipped) {
          state.saving = 'frozen'
          return false
        }
        state.index = nextIndex
      }
      state.saving = deps.store.frozen() ? 'frozen' : 'idle'
      return true
    } catch (error) {
      state.saving = 'error'
      state.error = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  async function openPlan(id: string): Promise<void> {
    cancelAi()
    state.error = ''
    if (!id) {
      state.plan = null
      state.readonly = false
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.view = 'empty'
      return
    }
    const loaded = await deps.store.loadPlan(id)
    if (loaded.newer) {
      state.plan = null
      state.readonly = true
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.view = 'ready'
      state.error = '这份计划由更新版本创建，当前版本仅支持只读查看。'
      return
    }
    if (loaded.broken) {
      if (loaded.raw !== null) await deps.store.stashBroken(PLAN_KEYS.brokenPlan(id), loaded.raw)
      state.plan = null
      state.readonly = false
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.error = '该学习规划数据损坏，原文已备份留存。'
      state.view = state.index.list.length > 1 ? 'ready' : 'broken'
      return
    }
    if (!loaded.plan) {
      state.plan = null
      state.readonly = false
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.view = 'empty'
      return
    }
    state.plan = loaded.plan
    state.readonly = false
    state.view = 'ready'
    await buildSnapshotNow()
  }

  async function load(): Promise<void> {
    state.view = 'loading'
    state.error = ''
    refreshAiAvailability()
    if (deps.store.frozen()) state.saving = 'frozen'

    const loaded = await deps.store.loadIndex()
    if (loaded.newer) {
      state.index = emptyPlanIndex()
      state.plan = null
      state.readonly = true
      state.view = 'newer'
      return
    }
    if (loaded.broken) {
      if (loaded.raw !== null) {
        await deps.store.stashBroken(PLAN_KEYS.brokenIndex, loaded.raw)
      }
      const candidateIds = salvageIndex(loaded.raw || '')
      const recovered: Plan[] = []
      for (const id of candidateIds) {
        const res = await deps.store.loadPlan(id)
        if (res.plan && !res.broken && !res.newer) recovered.push(res.plan)
      }
      if (recovered.length > 0) {
        const list = recovered.map(indexEntryOf)
        const activeId = list.find(e => e.status === 'active')?.id || list[0].id
        const rebuilt: PlanIndex = { version: 1, updatedAt: deps.now(), activeId, list }
        await deps.store.saveIndex(rebuilt)
        state.index = rebuilt
        await openPlan(activeId)
        return
      }
      state.index = emptyPlanIndex()
      state.plan = null
      state.readonly = false
      state.view = 'broken'
      return
    }

    state.index = loaded.index
    const visibleList = state.showArchived
      ? loaded.index.list
      : loaded.index.list.filter(entry => entry.status === 'active')
    if (visibleList.length === 0) {
      state.plan = null
      state.readonly = false
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.view = 'empty'
      return
    }
    const target = visibleList.some(entry => entry.id === loaded.index.activeId)
      ? loaded.index.activeId
      : visibleList[0].id
    await openPlan(target)
  }

  async function resetAfterBroken(): Promise<void> {
    if (!canMutate()) return
    const empty = emptyPlanIndex()
    empty.updatedAt = deps.now()
    const res = await deps.store.saveIndex(empty)
    if (res.skipped) {
      state.saving = 'frozen'
      return
    }
    state.index = empty
    state.plan = null
    state.readonly = false
    state.snapshot = null
    state.suggestions = { picked: [], doneToday: [] }
    state.error = ''
    state.view = 'empty'
  }

  async function selectPlan(id: string): Promise<void> {
    if (!state.index.list.some(entry => entry.id === id)) return
    if (state.index.activeId !== id && !deps.store.frozen() && !state.readonly) {
      const nextIndex: PlanIndex = { ...state.index, activeId: id, updatedAt: deps.now() }
      state.index = nextIndex
      void deps.store.saveIndex(nextIndex)
    } else {
      state.index = { ...state.index, activeId: id }
    }
    await openPlan(id)
  }

  async function createPlan(input: CreatePlanInput): Promise<Plan | null> {
    if (deps.store.frozen()) {
      state.saving = 'frozen'
      return null
    }
    if (state.view === 'newer') return null
    if (state.index.list.length >= PLAN_LIMITS.plans) {
      throw new PlanError('PLAN_LIMIT', `最多可同时保留 ${PLAN_LIMITS.plans} 份学习规划，请先删除旧计划。`)
    }
    const id = deps.uuid()
    const now = deps.now()
    const normalized = normalizePlan({
      version: 1,
      id,
      title: input.title,
      course: input.course || '',
      examDate: input.examDate || '',
      note: input.note || '',
      dailyMinutes: input.dailyMinutes ?? PLAN_LIMITS.dailyMinutesDefault,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      archivedAt: 0,
      docs: input.docs || [],
      milestones: [],
      tasks: [],
      daily: { day: today(), done: [] },
      ai: null,
      revision: 1,
    }, id)
    const plan = normalized.plan
    state.saving = 'saving'
    try {
      const planRes = await deps.store.savePlan(plan)
      if (planRes.skipped) {
        state.saving = 'frozen'
        return null
      }
      const nextIndex: PlanIndex = {
        version: 1,
        updatedAt: now,
        activeId: plan.id,
        list: [indexEntryOf(plan), ...state.index.list],
      }
      const idxRes = await deps.store.saveIndex(nextIndex)
      if (idxRes.skipped) {
        state.saving = 'frozen'
        return null
      }
      state.index = nextIndex
      state.plan = plan
      state.readonly = false
      state.error = ''
      state.view = 'ready'
      state.saving = 'idle'
      await buildSnapshotNow()
      return plan
    } catch (error) {
      state.saving = 'error'
      state.error = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  async function updatePlan(patch: UpdatePlanPatch): Promise<boolean> {
    if (!state.plan || !canMutate()) return false
    const now = deps.now()
    const candidate = clonePlan(state.plan)
    if (patch.title !== undefined) candidate.title = patch.title
    if (patch.course !== undefined) candidate.course = patch.course
    if (patch.examDate !== undefined) candidate.examDate = patch.examDate
    if (patch.note !== undefined) candidate.note = patch.note
    if (patch.dailyMinutes !== undefined) candidate.dailyMinutes = patch.dailyMinutes
    if (patch.docs !== undefined) candidate.docs = patch.docs
    candidate.updatedAt = now
    candidate.revision = state.plan.revision + 1

    const normalized = normalizePlan(candidate, state.plan.id).plan
    const ok = await persistPlan(normalized, true)
    if (!ok) return false
    state.plan = normalized
    await buildSnapshotNow()
    return true
  }

  async function archivePlan(id: string): Promise<boolean> {
    if (!canMutate()) return false
    const target = state.plan?.id === id ? clonePlan(state.plan) : (await deps.store.loadPlan(id)).plan
    if (!target) return false
    const now = deps.now()
    target.status = 'archived'
    target.archivedAt = now
    target.updatedAt = now
    target.revision += 1

    const saved = await deps.store.savePlan(target)
    if (saved.skipped) {
      state.saving = 'frozen'
      return false
    }
    const nextList = state.index.list.map(entry => (entry.id === id ? indexEntryOf(target) : entry))
    let nextActive = state.index.activeId
    if (nextActive === id && !state.showArchived) {
      nextActive = nextList.find(entry => entry.status === 'active')?.id || ''
    }
    const nextIndex: PlanIndex = { version: 1, updatedAt: now, activeId: nextActive, list: nextList }
    const idxRes = await deps.store.saveIndex(nextIndex)
    if (idxRes.skipped) {
      state.saving = 'frozen'
      return false
    }
    state.index = nextIndex
    if (state.plan?.id === id) {
      if (state.showArchived) {
        state.plan = target
        await buildSnapshotNow()
      } else {
        await openPlan(nextActive)
      }
    }
    return true
  }

  async function restorePlan(id: string): Promise<boolean> {
    if (!canMutate()) return false
    const target = state.plan?.id === id ? clonePlan(state.plan) : (await deps.store.loadPlan(id)).plan
    if (!target) return false
    const now = deps.now()
    target.status = 'active'
    target.archivedAt = 0
    target.updatedAt = now
    target.revision += 1

    const saved = await deps.store.savePlan(target)
    if (saved.skipped) {
      state.saving = 'frozen'
      return false
    }
    const nextList = state.index.list.map(entry => (entry.id === id ? indexEntryOf(target) : entry))
    const nextActive = state.index.activeId || id
    const nextIndex: PlanIndex = { version: 1, updatedAt: now, activeId: nextActive, list: nextList }
    const idxRes = await deps.store.saveIndex(nextIndex)
    if (idxRes.skipped) {
      state.saving = 'frozen'
      return false
    }
    state.index = nextIndex
    if (state.plan?.id === id) {
      state.plan = target
      await buildSnapshotNow()
    } else if (!state.plan) {
      await openPlan(id)
    }
    return true
  }

  /** 删除计划：先改写并保存索引，再删除计划正文键，避免中途失败留下悬空引用。 */
  async function deletePlan(id: string): Promise<boolean> {
    if (!canMutate()) return false
    if (!state.index.list.some(entry => entry.id === id)) return false
    const now = deps.now()
    const nextList = state.index.list.filter(entry => entry.id !== id)
    let nextActive = state.index.activeId
    if (nextActive === id) {
      const visible = state.showArchived ? nextList : nextList.filter(e => e.status === 'active')
      nextActive = visible[0]?.id || ''
    }
    const nextIndex: PlanIndex = { version: 1, updatedAt: now, activeId: nextActive, list: nextList }
    state.saving = 'saving'
    try {
      const idxRes = await deps.store.saveIndex(nextIndex)
      if (idxRes.skipped) {
        state.saving = 'frozen'
        return false
      }
      await deps.store.removePlan(id)
      state.index = nextIndex
      state.saving = 'idle'
      if (state.plan?.id === id) {
        await openPlan(nextActive)
      }
      return true
    } catch (error) {
      state.saving = 'error'
      state.error = error instanceof Error ? error.message : String(error)
      throw error
    }
  }

  async function mutateCurrentPlan(mutator: (plan: Plan, now: number) => boolean | void): Promise<boolean> {
    if (!state.plan || !canMutate()) return false
    const now = deps.now()
    const next = clonePlan(state.plan)
    const changed = mutator(next, now)
    if (changed === false) return false
    next.updatedAt = now
    next.revision = state.plan.revision + 1
    const normalized = normalizePlan(next, state.plan.id).plan
    const ok = await persistPlan(normalized, false)
    if (!ok) return false
    state.plan = normalized
    if (state.snapshot) {
      // 同步重算快照里的任务/里程碑/打卡计数与建议列表
      const updatedSnap = buildSnapshot(
        normalized,
        {
          docs: deps.sources.documents(),
          memories: lastMemories,
          exams: state.snapshot.exams,
          probes: lastProbes,
          failed: state.snapshot.partial,
        },
        now,
      )
      state.snapshot = updatedSnap
      recomputeSuggestions(normalized, updatedSnap)
    }
    return true
  }

  async function addMilestone(input: AddMilestoneInput): Promise<boolean> {
    const title = cleanLine(input.title, PLAN_LIMITS.milestoneTitle)
    if (!title) return false
    return mutateCurrentPlan(plan => {
      if (plan.milestones.length >= PLAN_LIMITS.milestones) return false
      const docSet = new Set(plan.docs.map(d => d.docId))
      const due = clampDay(cleanDay(input.due || ''), plan.examDate)
      plan.milestones.push({
        id: deps.uuid(),
        title,
        due,
        docIds: [...new Set((input.docIds || []).filter(d => docSet.has(d)))],
        done: false,
        doneAt: 0,
        source: input.source || 'user',
      })
    })
  }

  async function toggleMilestone(milestoneId: string): Promise<boolean> {
    return mutateCurrentPlan((plan, now) => {
      const target = plan.milestones.find(m => m.id === milestoneId)
      if (!target) return false
      target.done = !target.done
      target.doneAt = target.done ? now : 0
    })
  }

  async function removeMilestone(milestoneId: string): Promise<boolean> {
    return mutateCurrentPlan(plan => {
      const before = plan.milestones.length
      plan.milestones = plan.milestones.filter(m => m.id !== milestoneId)
      if (plan.milestones.length === before) return false
      for (const task of plan.tasks) {
        if (task.milestoneId === milestoneId) task.milestoneId = ''
      }
    })
  }

  async function adoptAiMilestones(): Promise<number> {
    if (!state.plan?.ai?.milestones.length || !canMutate()) return 0
    let added = 0
    const ok = await mutateCurrentPlan(plan => {
      const aiList = plan.ai?.milestones || []
      const docSet = new Set(plan.docs.map(d => d.docId))
      for (const item of aiList) {
        if (plan.milestones.length >= PLAN_LIMITS.milestones) break
        const due = clampDay(cleanDay(item.due), plan.examDate)
        const dup = plan.milestones.some(m => m.title === item.title && m.due === due)
        if (dup) continue
        plan.milestones.push({
          id: deps.uuid(),
          title: cleanLine(item.title, PLAN_LIMITS.milestoneTitle),
          due,
          docIds: item.docIds.filter(d => docSet.has(d)),
          done: false,
          doneAt: 0,
          source: 'ai',
        })
        added++
      }
      if (added === 0) return false
    })
    return ok ? added : 0
  }

  async function addTask(input: AddTaskInput): Promise<boolean> {
    const title = cleanLine(input.title, PLAN_LIMITS.taskTitle)
    if (!title) return false
    return mutateCurrentPlan((plan, now) => {
      if (plan.tasks.length >= PLAN_LIMITS.tasks) return false
      const docSet = new Set(plan.docs.map(d => d.docId))
      const msSet = new Set(plan.milestones.map(m => m.id))
      const kind = input.kind === 'daily' ? 'daily' : 'stage'
      plan.tasks.push({
        id: deps.uuid(),
        title,
        kind,
        milestoneId: kind === 'stage' && input.milestoneId && msSet.has(input.milestoneId) ? input.milestoneId : '',
        docId: input.docId && docSet.has(input.docId) ? input.docId : '',
        due: kind === 'stage' ? cleanDay(input.due || '') : '',
        minutes: Math.min(PLAN_LIMITS.taskMinutesMax, Math.max(PLAN_LIMITS.taskMinutesMin, Math.round(input.minutes ?? 30))),
        done: false,
        doneAt: 0,
        createdAt: now,
        source: input.source || 'user',
      })
    })
  }

  async function toggleTask(taskId: string): Promise<boolean> {
    return mutateCurrentPlan((plan, now) => {
      const task = plan.tasks.find(t => t.id === taskId)
      if (!task) return false
      if (task.kind === 'daily') {
        const dayStr = localDay(now)
        const doneList = plan.daily.day === dayStr ? [...plan.daily.done] : []
        const idx = doneList.indexOf(taskId)
        if (idx >= 0) doneList.splice(idx, 1)
        else if (doneList.length < PLAN_LIMITS.dailyDone) doneList.push(taskId)
        plan.daily = { day: dayStr, done: doneList }
      } else {
        task.done = !task.done
        task.doneAt = task.done ? now : 0
      }
    })
  }

  async function removeTask(taskId: string): Promise<boolean> {
    return mutateCurrentPlan(plan => {
      const before = plan.tasks.length
      plan.tasks = plan.tasks.filter(t => t.id !== taskId)
      if (plan.tasks.length === before) return false
      plan.daily.done = plan.daily.done.filter(id => id !== taskId)
    })
  }

  async function toggleSuggestionDone(suggestionId: string): Promise<boolean> {
    const cleanId = cleanLine(suggestionId, 120)
    if (!cleanId) return false
    return mutateCurrentPlan((plan, now) => {
      const dayStr = localDay(now)
      const doneList = plan.daily.day === dayStr ? [...plan.daily.done] : []
      const idx = doneList.indexOf(cleanId)
      if (idx >= 0) doneList.splice(idx, 1)
      else if (doneList.length < PLAN_LIMITS.dailyDone) doneList.push(cleanId)
      plan.daily = { day: dayStr, done: doneList }
    })
  }

  async function setShowArchived(show: boolean): Promise<void> {
    state.showArchived = show
    if (state.view === 'empty' && show) {
      const first = state.index.list[0]
      if (first) await openPlan(first.id)
    } else if (!show && state.plan?.status === 'archived') {
      const nextActive = state.index.list.find(e => e.status === 'active')?.id || ''
      await openPlan(nextActive)
    }
  }

  // ---- 快照聚合（只读拉取文档进度、学习记忆、模拟测试原始键） --------------------
  let lastMemories = new Map<string, { memory: DocumentMemory | null; newer: boolean }>()
  let lastProbes = new Map<string, PlanOcrVerdict>()

  async function buildSnapshotNow(): Promise<void> {
    const plan = state.plan
    if (!plan) {
      state.snapshot = null
      state.suggestions = { picked: [], doneToday: [] }
      state.snapshotStatus = 'idle'
      return
    }
    const epoch = ++snapshotEpoch
    state.snapshotStatus = 'building'

    const docs = deps.sources.documents()
    const failed: ('memory' | 'exam')[] = []
    const boundIds = plan.docs.map(d => d.docId)
    const boundSet = new Set(boundIds)

    // 1. 并发 4 读取绑定书的学习记忆（只读）
    const memories = new Map<string, { memory: DocumentMemory | null; newer: boolean }>()
    let memoryFailed = false
    await mapLimit(boundIds, 4, async docId => {
      try {
        const res = await deps.sources.loadMemory(docId)
        memories.set(docId, res)
      } catch {
        memoryFailed = true
      }
    })
    if (epoch !== snapshotEpoch) return
    if (memoryFailed) failed.push('memory')

    // 2. 只读读取模拟测试原始键（绝不回写 exam.v1.*）
    const exams: ExamDigest[] = []
    try {
      const rawIdx = await deps.sources.getSetting(EXAM_KEYS.index)
      if (epoch !== snapshotEpoch) return
      if (rawIdx) {
        const parsedIdx = JSON.parse(rawIdx)
        const normalizedIdx = normalizeExamIndex(parsedIdx)
        if (!normalizedIdx.broken && !normalizedIdx.newer) {
          const perDoc = new Map<string, number>()
          const pickedEntries = []
          for (const entry of normalizedIdx.index.list) {
            if (entry.status !== 'done' || !boundSet.has(entry.docId)) continue
            const count = perDoc.get(entry.docId) || 0
            if (count >= PLAN_LIMITS.examsPerDoc) continue
            perDoc.set(entry.docId, count + 1)
            pickedEntries.push(entry)
            if (pickedEntries.length >= PLAN_LIMITS.examsTotal) break
          }
          let answersFailed = false
          await mapLimit(pickedEntries, 4, async entry => {
            try {
              const rawAns = await deps.sources.getSetting(EXAM_KEYS.answers(entry.id))
              if (!rawAns) return
              const parsedAns = JSON.parse(rawAns)
              const normAns = normalizeExamAnswers(parsedAns, entry.id)
              if (normAns.broken || normAns.newer) return
              const digest = digestExam(entry, normAns.answers)
              if (digest) exams.push(digest)
            } catch {
              answersFailed = true
            }
          })
          if (answersFailed) failed.push('exam')
        }
      }
    } catch {
      failed.push('exam')
    }
    if (epoch !== snapshotEpoch) return

    // 3. M5 后：探测 PDF 扫描版状态
    const probes = new Map<string, PlanOcrVerdict>()
    if (deps.sources.probe && deps.ocrEnabled()) {
      const docMap = new Map(docs.map(d => [d.id, d]))
      const pdfIds = boundIds.filter(id => docMap.get(id)?.kind === 'pdf' && !docMap.get(id)?.sourceMissing)
      await mapLimit(pdfIds, 4, async docId => {
        try {
          const verdict = await deps.sources.probe?.(docId)
          if (verdict) probes.set(docId, verdict)
        } catch {
          // 探测失败按 unknown 处理，不影响看板
        }
      })
      if (epoch !== snapshotEpoch) return
    }

    lastMemories = memories
    lastProbes = probes

    const now = deps.now()
    const snap = buildSnapshot(plan, { docs, memories, exams, probes, failed }, now)
    if (epoch !== snapshotEpoch) return
    state.snapshot = snap
    state.snapshotStatus = 'ready'
    recomputeSuggestions(plan, snap)
  }

  function refreshSnapshot(_reason = 'manual', opts?: { immediate?: boolean }): Promise<void> {
    if (snapshotTimer !== null) {
      clearTimer(snapshotTimer)
      snapshotTimer = null
    }
    if (opts?.immediate) return buildSnapshotNow()
    return new Promise(resolve => {
      snapshotTimer = setTimer(() => {
        snapshotTimer = null
        void buildSnapshotNow().finally(resolve)
      }, 300)
    })
  }

  // ---- AI 智能体规划（M3 注入真实 ai 后直接生效） --------------------------------
  function buildAiInput(plan: Plan, snap: PlanSnapshot): PlanAiInput {
    const books = snap.docs
      .filter(d => !d.missing && !d.sourceMissing)
      .map((doc, idx) => ({
        code: `D${idx + 1}`,
        docId: doc.docId,
        title: doc.title,
        role: doc.role,
        page: doc.page,
        pageCount: doc.pageCount,
        progress: doc.progress,
        maxProgress: doc.maxProgress,
        goal: doc.goal,
        weakTags: snap.weak.filter(w => w.docIds.includes(doc.docId)).slice(0, 4).map(w => w.tag),
      }))
    return {
      today: snap.today,
      title: plan.title,
      course: plan.course,
      examDate: plan.examDate,
      daysLeft: snap.daysLeft,
      urgency: snap.urgency,
      dailyMinutes: plan.dailyMinutes,
      note: cleanMultiline(plan.note, 300),
      tasksDone: snap.tasks.done,
      tasksTotal: snap.tasks.total,
      books,
      recentExams: snap.exams.slice(0, 5).map(e => ({
        title: e.title,
        ratio: Math.round(e.ratio * 100),
        score: e.score,
        max: e.max,
        at: localDay(e.at),
      })),
      weak: snap.weak.slice(0, 8).map(w => ({ tag: w.tag, lost: w.lost, count: w.count })),
    }
  }

  function startCooldown(effort: string): void {
    state.ai.lastEffort = effort
    if (aiCooldownTimer !== null) clearTimer(aiCooldownTimer)
    state.ai.at = deps.now()
    aiCooldownTimer = setTimer(() => {
      aiCooldownTimer = null
      if (state.ai.status === 'cooldown') {
        state.ai.status = 'idle'
        state.ai.message = ''
      }
    }, PLAN_LIMITS.aiCooldownMs)
  }

  async function generateAi(): Promise<PlanAiResult | null> {
    if (!state.plan || !state.snapshot || !canMutate()) return null
    refreshAiAvailability()
    if (!deps.ai || !deps.ai.available().ok) return null
    const input = buildAiInput(state.plan, state.snapshot)
    const hash = planInputHash(input)
    const effort = currentEffort()
    // 同输入、同一天、同一思考强度：直接复用，不重复消耗额度；换了强度就重新生成
    if (state.plan.ai && state.plan.ai.inputHash === hash && localDay(state.plan.ai.at) === input.today
      && (state.plan.ai.effort || '') === effort) {
      state.ai.status = 'ok'
      state.ai.message = '今日学习状态与思考强度都没有变化，已复用本次 AI 规划'
      return state.plan.ai
    }
    const now = deps.now()
    if (state.ai.at > 0 && now - state.ai.at < PLAN_LIMITS.aiCooldownMs && state.ai.lastEffort === effort) {
      state.ai.status = 'cooldown'
      state.ai.message = '刚生成过规划，请稍候再试'
      return null
    }
    cancelAi()
    const controller = new AbortController()
    aiController = controller
    const planId = state.plan.id
    state.ai.status = 'running'
    state.ai.message = '正在根据你的进度与薄弱点生成建议…思考强度越高用时越长，可随时点「停止生成」。'
    try {
      const result = await deps.ai.generate(input, controller.signal, { effort })
      if (controller.signal.aborted || state.plan?.id !== planId) return null
      const ok = await mutateCurrentPlan(plan => {
        plan.ai = result
      })
      if (!ok) return null
      state.ai.status = 'ok'
      state.ai.message = ''
      startCooldown(effort)
      return result
    } catch (error) {
      if (controller.signal.aborted) {
        if (state.ai.status === 'running') {
          state.ai.status = 'idle'
          state.ai.message = ''
        }
        return null
      }
      const msg = error instanceof Error ? error.message : String(error)
      state.ai.status = 'fallback'
      state.ai.message = `AI 建议暂不可用，已显示本地建议（原因：${msg || '请求失败'}）`
      startCooldown(effort)
      return null
    } finally {
      if (aiController === controller) aiController = null
    }
  }

  async function flush(): Promise<void> {
    await deps.store.flush()
  }

  async function freeze(): Promise<void> {
    state.saving = 'frozen'
    await deps.store.freeze()
  }

  function unfreeze(): void {
    deps.store.unfreeze()
    if (state.saving === 'frozen') state.saving = 'idle'
  }

  function dispose(): void {
    cancelAi()
    if (snapshotTimer !== null) {
      clearTimer(snapshotTimer)
      snapshotTimer = null
    }
    if (aiCooldownTimer !== null) {
      clearTimer(aiCooldownTimer)
      aiCooldownTimer = null
    }
  }

  return {
    state,
    load,
    resetAfterBroken,
    selectPlan,
    createPlan,
    updatePlan,
    archivePlan,
    restorePlan,
    deletePlan,
    addMilestone,
    toggleMilestone,
    removeMilestone,
    adoptAiMilestones,
    addTask,
    toggleTask,
    removeTask,
    toggleSuggestionDone,
    setShowArchived,
    isDailyDone,
    refreshSnapshot,
    refreshAiAvailability,
    generateAi,
    cancelAi,
    flush,
    freeze,
    unfreeze,
    dispose,
  }
}

export type PlanStateApi = ReturnType<typeof createPlanState>
