/**
 * 学习规划的归一化、损坏挽救、64 KiB 序列化裁剪与本地日期工具。
 *
 * 纯函数模块，不依赖桌面壳或 DOM。
 */

import type {
  Plan, PlanAction, PlanAiMilestone, PlanAiResult, PlanDoc, PlanDocRole,
  PlanIndex, PlanIndexEntry, PlanMilestone, PlanSource, PlanStatus, PlanSuggestion, PlanTask, PlanUiPrefs,
} from './types.ts'
import { PLAN_LIMITS, PLAN_AI_EFFORTS } from './types.ts'

export class PlanError extends Error {
  readonly code: string
  constructor(code: string, message?: string) {
    super(message || code)
    this.name = 'PlanError'
    this.code = code
  }
}

const encoder = new TextEncoder()
export const utf8Bytes = (value: string): number => encoder.encode(value).length

export const PLAN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const UUID_EXTRACT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ROLES: readonly PlanDocRole[] = ['main', 'reference', 'exercise']
const SOURCES: readonly PlanSource[] = ['user', 'ai', 'suggestion']
const STATUSES: readonly PlanStatus[] = ['active', 'archived']

/** 按码点截断，避免把 emoji 或代理对劈成半个。 */
export function sliceCodePoints(text: string, max: number): string {
  if (max <= 0) return ''
  const points = Array.from(text)
  return points.length <= max ? text : points.slice(0, max).join('')
}

/** 清洗单行文本：去控制字符、压缩空白、trim、按码点截断。 */
export function cleanLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim()
  return sliceCodePoints(cleaned, max)
}

/** 清洗多行文本（如备注）：保留换行、去其余控制字符、trim、按码点截断。 */
export function cleanMultiline(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
  return sliceCodePoints(cleaned, max)
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function nonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/** 按本地时区生成 'YYYY-MM-DD'（不用 toISOString，避免东八区凌晨算成前一天）。 */
export function localDay(ms: number): string {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const y = String(date.getFullYear()).padStart(4, '0')
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 解析 'YYYY-MM-DD' 为本地零点毫秒时间戳；非法日期或不存在的日历日返回 NaN。 */
export function parseDay(value: string): number {
  if (typeof value !== 'string') return Number.NaN
  const match = DAY_RE.exec(value.trim())
  if (!match) return Number.NaN
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return Number.NaN
  const dt = new Date(year, month - 1, day)
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return Number.NaN
  return dt.getTime()
}

export function cleanDay(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return Number.isNaN(parseDay(trimmed)) ? '' : trimmed
}

/** 思考强度白名单；未知值一律当作 ''。 */
export function cleanEffort(value: unknown): string {
  return typeof value === 'string' && (PLAN_AI_EFFORTS as readonly string[]).includes(value) ? value : ''
}

export function clampDay(day: string, maxDay: string): string {
  if (!day) return ''
  if (maxDay && day > maxDay) return maxDay
  return day
}

export function emptyPlanIndex(): PlanIndex {
  return { version: 1, updatedAt: 0, activeId: '', list: [] }
}

export function emptyPlan(id: string, now = 0): Plan {
  return {
    version: 1,
    id,
    title: '',
    course: '',
    examDate: '',
    note: '',
    dailyMinutes: PLAN_LIMITS.dailyMinutesDefault,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    archivedAt: 0,
    docs: [],
    milestones: [],
    tasks: [],
    daily: { day: '', done: [] },
    ai: null,
    revision: 0,
  }
}

export function indexEntryOf(plan: Plan): PlanIndexEntry {
  return {
    id: plan.id,
    title: cleanLine(plan.title, PLAN_LIMITS.title),
    examDate: cleanDay(plan.examDate),
    status: plan.status,
    docCount: Math.min(PLAN_LIMITS.docs, plan.docs.length),
    updatedAt: nonNegInt(plan.updatedAt),
  }
}

function parseMaybeJson(raw: unknown): { value: unknown; failed: boolean } {
  if (typeof raw !== 'string') return { value: raw, failed: false }
  try {
    return { value: JSON.parse(raw), failed: false }
  } catch {
    return { value: null, failed: true }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** localStorage['kaizhi.plan.ui.v1'] 的归一化（从 plan/index.ts 挪来，便于 Node 单测）。 */
export function normalizePlanUiPrefs(raw: unknown): PlanUiPrefs {
  const parsed = isPlainObject(raw) ? raw : {}
  const lastTab = ['today', 'tasks', 'weak'].includes(parsed.lastTab as string) ? parsed.lastTab as PlanUiPrefs['lastTab'] : 'today'
  const collapsed: Record<string, boolean> = {}
  if (isPlainObject(parsed.collapsed)) {
    for (const [k, v] of Object.entries(parsed.collapsed)) if (typeof v === 'boolean' && k.length <= 40) collapsed[k] = v
  }
  const aiEffort = typeof parsed.aiEffort === 'string' && (PLAN_AI_EFFORTS as readonly string[]).includes(parsed.aiEffort) ? parsed.aiEffort : null
  return { version: 1, collapsed, lastTab, aiEffort }
}

export function normalizePlanIndex(raw: unknown): { index: PlanIndex; broken: boolean; newer: boolean } {
  const parsed = parseMaybeJson(raw)
  if (parsed.failed || !isPlainObject(parsed.value)) {
    return { index: emptyPlanIndex(), broken: true, newer: false }
  }
  const input = parsed.value
  if (typeof input.version === 'number' && input.version > 1) {
    return { index: emptyPlanIndex(), broken: false, newer: true }
  }
  const seen = new Set<string>()
  const list: PlanIndexEntry[] = []
  for (const item of Array.isArray(input.list) ? input.list : []) {
    if (!isPlainObject(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : ''
    if (!PLAN_ID_RE.test(id) || seen.has(id)) continue
    seen.add(id)
    const status = STATUSES.includes(item.status as PlanStatus) ? (item.status as PlanStatus) : 'active'
    list.push({
      id,
      title: cleanLine(item.title, PLAN_LIMITS.title) || '未命名计划',
      examDate: cleanDay(item.examDate),
      status,
      docCount: clampInt(item.docCount, 0, PLAN_LIMITS.docs, 0),
      updatedAt: nonNegInt(item.updatedAt),
    })
    if (list.length >= PLAN_LIMITS.plans) break
  }
  const rawActive = typeof input.activeId === 'string' ? input.activeId.trim().toLowerCase() : ''
  const activeId = list.some(entry => entry.id === rawActive)
    ? rawActive
    : (list.find(entry => entry.status === 'active')?.id || '')
  return {
    index: {
      version: 1,
      updatedAt: nonNegInt(input.updatedAt),
      activeId,
      list,
    },
    broken: false,
    newer: false,
  }
}

export function stripUrlsAndAngles(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
}

export type ValidateSuggestionContext = {
  docIds: Set<string>
  pageCounts?: Map<string, number>
  examDate?: string
  today?: string
}

/** 校验单条复习建议（离线持久化恢复与 AI 规划共用）。 */
export function validateSuggestion(raw: unknown, ctx: ValidateSuggestionContext): PlanSuggestion | null {
  if (!isPlainObject(raw)) return null
  const id = cleanLine(raw.id, 120)
  const title = cleanLine(raw.title, PLAN_LIMITS.title)
  if (!id || !title) return null
  const reason = cleanLine(raw.reason, PLAN_LIMITS.aiReason)
  const minutes = clampInt(raw.minutes, PLAN_LIMITS.taskMinutesMin, PLAN_LIMITS.taskMinutesMax, 20)
  const rawAction = raw.action
  if (!isPlainObject(rawAction)) return null
  const kind = rawAction.kind

  let docId = ''
  let pageFrom = 0
  let pageTo = 0
  let action: PlanAction

  if (kind === 'materials') {
    const query = sliceCodePoints(stripUrlsAndAngles(cleanLine(rawAction.query, 120)), 40)
    if (!query) return null
    action = { kind: 'materials', query }
  } else if (kind === 'read' || kind === 'exam' || kind === 'chat' || kind === 'ocr') {
    const candidateId = cleanLine(rawAction.docId ?? raw.docId, 100)
    if (!candidateId || !ctx.docIds.has(candidateId)) return null
    docId = candidateId
    if (kind === 'read') {
      const pageCount = ctx.pageCounts?.get(docId)
      const rawPage = rawAction.page
      if (typeof rawPage !== 'number' || !Number.isFinite(rawPage) || !Number.isInteger(rawPage) || rawPage < 0) return null
      if (pageCount && pageCount > 0 && rawPage > pageCount) return null
      const pf = typeof raw.pageFrom === 'number' && Number.isFinite(raw.pageFrom) ? raw.pageFrom : 0
      const pt = typeof raw.pageTo === 'number' && Number.isFinite(raw.pageTo) ? raw.pageTo : 0
      if (pf !== 0 || pt !== 0) {
        if (!Number.isInteger(pf) || !Number.isInteger(pt) || pf < 1 || pt < pf) return null
        if (pageCount && pageCount > 0 && pt > pageCount) return null
        pageFrom = pf
        pageTo = pt
      }
      action = { kind: 'read', docId, page: rawPage }
    } else if (kind === 'exam') {
      const focus = cleanLine(rawAction.focus, 120)
      action = { kind: 'exam', docId, focus }
    } else if (kind === 'chat') {
      const prompt = cleanMultiline(rawAction.prompt, 400)
      if (!prompt) return null
      action = { kind: 'chat', docId, prompt }
    } else {
      action = { kind: 'ocr', docId }
    }
  } else {
    return null
  }

  const score = typeof raw.score === 'number' && Number.isFinite(raw.score) && raw.score >= 0 ? raw.score : 0
  const source = raw.source === 'ai' ? 'ai' : 'rules'
  return { id, title, reason, minutes, docId, pageFrom, pageTo, action, score, source }
}

function normalizeAiResult(raw: unknown, docIds: Set<string>, examDate: string): PlanAiResult | null {
  if (!isPlainObject(raw)) return null
  const summary = cleanMultiline(raw.summary, PLAN_LIMITS.aiSummary)
  const milestones: PlanAiMilestone[] = []
  for (const item of Array.isArray(raw.milestones) ? raw.milestones : []) {
    if (!isPlainObject(item)) continue
    const title = cleanLine(item.title, PLAN_LIMITS.milestoneTitle)
    const due = clampDay(cleanDay(item.due), examDate)
    if (!title || !due) continue
    const books = [...new Set((Array.isArray(item.docIds) ? item.docIds : [])
      .filter((d): d is string => typeof d === 'string' && docIds.has(d)))]
    milestones.push({ title, due, docIds: books })
    if (milestones.length >= PLAN_LIMITS.aiMilestones) break
  }
  const actions: PlanSuggestion[] = []
  const seenIds = new Set<string>()
  for (const item of Array.isArray(raw.actions) ? raw.actions : []) {
    const valid = validateSuggestion(item, { docIds, examDate })
    if (!valid || seenIds.has(valid.id)) continue
    seenIds.add(valid.id)
    actions.push({ ...valid, source: 'ai', score: 0 })
    if (actions.length >= PLAN_LIMITS.aiActionsMax) break
  }
  if (!summary && !actions.length && !milestones.length) return null
  return {
    at: nonNegInt(raw.at),
    inputHash: cleanLine(raw.inputHash, 40),
    model: cleanLine(raw.model, 80),
    effort: cleanEffort(raw.effort),
    summary,
    milestones,
    actions,
  }
}

export function normalizePlan(raw: unknown, id: string): { plan: Plan; broken: boolean; newer: boolean } {
  const parsed = parseMaybeJson(raw)
  if (parsed.failed || !isPlainObject(parsed.value)) {
    return { plan: emptyPlan(id), broken: true, newer: false }
  }
  const input = parsed.value
  if (typeof input.version === 'number' && input.version > 1) {
    return { plan: emptyPlan(id), broken: false, newer: true }
  }
  const examDate = cleanDay(input.examDate)
  const status = STATUSES.includes(input.status as PlanStatus) ? (input.status as PlanStatus) : 'active'

  // 绑定的书：按 docId 去重，≤ 8
  const docs: PlanDoc[] = []
  const docIds = new Set<string>()
  for (const item of Array.isArray(input.docs) ? input.docs : []) {
    if (!isPlainObject(item)) continue
    const docId = cleanLine(item.docId, 100)
    if (!docId || docIds.has(docId)) continue
    docIds.add(docId)
    const role = ROLES.includes(item.role as PlanDocRole) ? (item.role as PlanDocRole) : 'main'
    docs.push({
      docId,
      title: cleanLine(item.title, PLAN_LIMITS.docTitle) || '未命名文档',
      role,
    })
    if (docs.length >= PLAN_LIMITS.docs) break
  }

  // 里程碑：≤ 20，due > examDate 时夹紧到 examDate
  const milestones: PlanMilestone[] = []
  const milestoneIds = new Set<string>()
  for (const item of Array.isArray(input.milestones) ? input.milestones : []) {
    if (!isPlainObject(item)) continue
    const mid = cleanLine(item.id, 100)
    const title = cleanLine(item.title, PLAN_LIMITS.milestoneTitle)
    if (!mid || !title || milestoneIds.has(mid)) continue
    milestoneIds.add(mid)
    const due = clampDay(cleanDay(item.due), examDate)
    const mDocs = [...new Set((Array.isArray(item.docIds) ? item.docIds : [])
      .filter((d): d is string => typeof d === 'string' && docIds.has(d)))]
    const done = item.done === true
    milestones.push({
      id: mid,
      title,
      due,
      docIds: mDocs,
      done,
      doneAt: done ? nonNegInt(item.doneAt) : 0,
      source: SOURCES.includes(item.source as PlanSource) ? (item.source as PlanSource) : 'user',
    })
    if (milestones.length >= PLAN_LIMITS.milestones) break
  }

  // 任务：≤ 60，悬空 milestoneId 置 ''
  const tasks: PlanTask[] = []
  const taskIds = new Set<string>()
  for (const item of Array.isArray(input.tasks) ? input.tasks : []) {
    if (!isPlainObject(item)) continue
    const tid = cleanLine(item.id, 100)
    const title = cleanLine(item.title, PLAN_LIMITS.taskTitle)
    if (!tid || !title || taskIds.has(tid)) continue
    taskIds.add(tid)
    const kind = item.kind === 'daily' ? 'daily' : 'stage'
    const rawMid = cleanLine(item.milestoneId, 100)
    const milestoneId = kind === 'stage' && milestoneIds.has(rawMid) ? rawMid : ''
    const rawDocId = cleanLine(item.docId, 100)
    const docId = docIds.has(rawDocId) ? rawDocId : ''
    const done = kind === 'stage' && item.done === true
    tasks.push({
      id: tid,
      title,
      kind,
      milestoneId,
      docId,
      due: kind === 'stage' ? cleanDay(item.due) : '',
      minutes: clampInt(item.minutes, PLAN_LIMITS.taskMinutesMin, PLAN_LIMITS.taskMinutesMax, 30),
      done,
      doneAt: done ? nonNegInt(item.doneAt) : 0,
      createdAt: nonNegInt(item.createdAt),
      source: SOURCES.includes(item.source as PlanSource) ? (item.source as PlanSource) : 'user',
    })
    if (tasks.length >= PLAN_LIMITS.tasks) break
  }

  // 每日打卡
  const rawDaily = isPlainObject(input.daily) ? input.daily : {}
  const dailyDone: string[] = []
  const seenDone = new Set<string>()
  for (const entry of Array.isArray(rawDaily.done) ? rawDaily.done : []) {
    const key = cleanLine(entry, 120)
    if (!key || seenDone.has(key)) continue
    seenDone.add(key)
    dailyDone.push(key)
    if (dailyDone.length >= PLAN_LIMITS.dailyDone) break
  }

  return {
    plan: {
      version: 1,
      id,
      title: cleanLine(input.title, PLAN_LIMITS.title) || '未命名计划',
      course: cleanLine(input.course, PLAN_LIMITS.course),
      examDate,
      note: cleanMultiline(input.note, PLAN_LIMITS.note),
      dailyMinutes: clampInt(
        input.dailyMinutes,
        PLAN_LIMITS.dailyMinutesMin,
        PLAN_LIMITS.dailyMinutesMax,
        PLAN_LIMITS.dailyMinutesDefault,
      ),
      status,
      createdAt: nonNegInt(input.createdAt),
      updatedAt: nonNegInt(input.updatedAt),
      archivedAt: status === 'archived' ? nonNegInt(input.archivedAt) : 0,
      docs,
      milestones,
      tasks,
      daily: { day: cleanDay(rawDaily.day), done: dailyDone },
      ai: normalizeAiResult(input.ai, docIds, examDate),
      revision: nonNegInt(input.revision),
    },
    broken: false,
    newer: false,
  }
}

/** 索引 JSON 损坏时，从原文抽取候选 UUID 供外层逐个探测重建。 */
export function salvageIndex(raw: string): string[] {
  if (typeof raw !== 'string' || !raw) return []
  const found: string[] = []
  const seen = new Set<string>()
  for (const match of raw.matchAll(UUID_EXTRACT_RE)) {
    const id = match[0].toLowerCase()
    if (seen.has(id)) continue
    seen.add(id)
    found.push(id)
    if (found.length >= PLAN_LIMITS.plans) break
  }
  return found
}

/**
 * 序列化单个计划并守卫 64 KiB 上限：
 * 超限时依次裁剪 ① 已完成且最旧的 stage 任务 ② ai.milestones ③ note 截半；
 * 仍超则抛 PlanError('PLAN_TOO_LARGE')。
 */
export function serializePlan(plan: Plan): string {
  let json = JSON.stringify(plan)
  if (utf8Bytes(json) <= PLAN_LIMITS.valueBytes) return json

  const copy: Plan = {
    ...plan,
    tasks: plan.tasks.map(t => ({ ...t })),
    ai: plan.ai ? { ...plan.ai, milestones: [...plan.ai.milestones], actions: [...plan.ai.actions] } : null,
  }

  // ① 依次删除已完成且最旧的 stage 任务
  const completedStages = copy.tasks
    .filter(t => t.kind === 'stage' && t.done)
    .sort((a, b) => (a.doneAt || a.createdAt) - (b.doneAt || b.createdAt))
  for (const oldest of completedStages) {
    copy.tasks = copy.tasks.filter(t => t.id !== oldest.id)
    json = JSON.stringify(copy)
    if (utf8Bytes(json) <= PLAN_LIMITS.valueBytes) return json
  }

  // ② 清空 ai.milestones
  if (copy.ai && copy.ai.milestones.length) {
    copy.ai = { ...copy.ai, milestones: [] }
    json = JSON.stringify(copy)
    if (utf8Bytes(json) <= PLAN_LIMITS.valueBytes) return json
  }

  // ③ note 截半
  if (copy.note.length > 0) {
    const points = Array.from(copy.note)
    copy.note = points.slice(0, Math.floor(points.length / 2)).join('')
    json = JSON.stringify(copy)
    if (utf8Bytes(json) <= PLAN_LIMITS.valueBytes) return json
  }

  throw new PlanError('PLAN_TOO_LARGE', '计划内容过多，请归档部分任务')
}

export function serializePlanIndex(index: PlanIndex): string {
  const json = JSON.stringify(index)
  if (utf8Bytes(json) > PLAN_LIMITS.indexBytes) {
    throw new PlanError('PLAN_TOO_LARGE', '计划索引超出上限，请删除部分归档计划')
  }
  return json
}

/** 截断超长损坏原文到 800 KiB 以内（按码点与字节边界双守卫）。 */
export function truncateBrokenRaw(raw: string): string {
  if (utf8Bytes(raw) <= PLAN_LIMITS.brokenMaxBytes) return raw
  let out = raw.slice(0, PLAN_LIMITS.brokenTruncateBytes)
  while (out.length > 0 && utf8Bytes(out) > PLAN_LIMITS.brokenTruncateBytes) {
    out = out.slice(0, Math.floor(out.length * 0.9))
  }
  return out
}
