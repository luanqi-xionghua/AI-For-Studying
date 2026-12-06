/**
 * 学习规划看板的核心契约：存储键、上限、计划数据模型、看板只读快照类型。
 *
 * 纯类型与常量模块：不 import sdk / settings / ai / memory 运行时，
 * 只使用可擦除 TS 语法，Node 单测可直接加载。
 */

import type { DocKind } from '../exam/types.ts'

export const PLAN_KEYS = Object.freeze({
  index: 'plan.v1.index',
  brokenIndex: 'plan.v1.index.broken',
  plan: (id: string) => `plan.v1.p.${id}`,
  brokenPlan: (id: string) => `plan.v1.p.${id}.broken`,
})

export const PLAN_UI_KEY = 'kaizhi.plan.ui.v1'

export const PLAN_LIMITS = Object.freeze({
  plans: 30,
  title: 40,
  course: 40,
  note: 1000,
  docs: 8,
  docTitle: 200,
  milestones: 20,
  milestoneTitle: 60,
  tasks: 60,
  taskTitle: 80,
  dailyDone: 40,
  dailyMinutesMin: 15,
  dailyMinutesMax: 600,
  dailyMinutesDefault: 90,
  taskMinutesMin: 5,
  taskMinutesMax: 180,
  aiActionsMin: 3,
  aiActionsMax: 5,
  aiMilestones: 8,
  aiReason: 120,
  aiSummary: 300,
  /** 只统计正文（不含推理内容）；超出即中止，防失控输出。学习规划不设前端时限，单次请求的最终兜底是 Harness 的 600 秒。 */
  aiOutputChars: 6000,
  /** 同一思考强度两次请求的最小间隔；换了强度不受限。 */
  aiCooldownMs: 60_000,
  valueBytes: 64 * 1024,
  indexBytes: 16 * 1024,
  brokenMaxBytes: 900 * 1024,
  brokenTruncateBytes: 800 * 1024,
  examsPerDoc: 10,
  examsTotal: 30,
  weakTop: 8,
})

export type PlanStatus = 'active' | 'archived'
export type PlanDocRole = 'main' | 'reference' | 'exercise'
export type PlanSource = 'user' | 'ai' | 'suggestion'
export type PlanOcrVerdict = 'unknown' | 'text' | 'mixed' | 'scanned'

/** 绑定的书。title 是绑定时的快照：书被移出文档库后仍能显示「已移除」。 */
export type PlanDoc = { docId: string; title: string; role: PlanDocRole }

export type PlanMilestone = {
  id: string
  title: string
  /** 'YYYY-MM-DD'，本地日期；必须 ≤ Plan.examDate（若考试日期已填）。 */
  due: string
  /** ⊆ Plan.docs[].docId */
  docIds: string[]
  done: boolean
  doneAt: number
  source: PlanSource
}

export type PlanTask = {
  id: string
  title: string
  /** stage：阶段任务（可挂里程碑）；daily：每日任务（跨日自动复位）。 */
  kind: 'stage' | 'daily'
  /** '' 表示不挂里程碑。 */
  milestoneId: string
  /** '' 表示不绑书。 */
  docId: string
  /** stage 用；daily 为 ''。 */
  due: string
  /** 5–180 分钟。 */
  minutes: number
  /** daily 任务以 Plan.daily 判定当日完成，done 恒 false。 */
  done: boolean
  doneAt: number
  createdAt: number
  source: PlanSource
}

/** 每日打卡：day 不是今天就整体视为空（跨日自动复位，不需要定时器）。 */
export type PlanDaily = { day: string; done: string[] }

export type PlanActionKind = 'read' | 'exam' | 'chat' | 'materials' | 'ocr'
export type PlanAction =
  | { kind: 'read'; docId: string; page: number }
  | { kind: 'exam'; docId: string; focus: string }
  | { kind: 'chat'; docId: string; prompt: string }
  | { kind: 'materials'; query: string }
  | { kind: 'ocr'; docId: string }

export type PlanSuggestion = {
  /** 确定性 id：`read:<docId>`、`exam:<docId>`、`materials:<hash>`…；打卡与去重靠它。 */
  id: string
  /** ≤ 40 字。 */
  title: string
  /** ≤ 120 字。 */
  reason: string
  /** 5–180 分钟。 */
  minutes: number
  /** 仅 materials 可为 ''。 */
  docId: string
  /** 0 表示不适用。 */
  pageFrom: number
  pageTo: number
  action: PlanAction
  /** 离线排序分；AI 建议为 0。 */
  score: number
  source: 'rules' | 'ai'
}

export type PlanAiMilestone = { title: string; due: string; docIds: string[] }
export type PlanAiResult = {
  at: number
  inputHash: string
  model: string
  /** ≤ 300 字。 */
  summary: string
  /** 只是「建议」；用户点「采纳」才写入 Plan.milestones（source:'ai'）。 */
  milestones: PlanAiMilestone[]
  /** 3–5 条，source:'ai'。 */
  actions: PlanSuggestion[]
}

export type Plan = {
  version: 1
  id: string
  title: string
  course: string
  /** 'YYYY-MM-DD'；'' 表示未定。 */
  examDate: string
  note: string
  dailyMinutes: number
  status: PlanStatus
  createdAt: number
  updatedAt: number
  archivedAt: number
  docs: PlanDoc[]
  milestones: PlanMilestone[]
  tasks: PlanTask[]
  daily: PlanDaily
  ai: PlanAiResult | null
  /** 每次保存 +1。 */
  revision: number
}

export type PlanIndexEntry = {
  id: string
  title: string
  examDate: string
  status: PlanStatus
  docCount: number
  updatedAt: number
}

export type PlanIndex = {
  version: 1
  updatedAt: number
  activeId: string
  list: PlanIndexEntry[]
}

export type Urgency = 'none' | 'relaxed' | 'normal' | 'high' | 'critical' | 'overdue'

export type PlanDocInput = {
  id: string
  name: string
  kind: DocKind
  page: number
  pageCount: number
  progress: number
  lastOpenedAt: number
  sourceMissing?: boolean
}

export type DocProgress = {
  docId: string
  title: string
  kind: DocKind
  role: PlanDocRole
  /** 已不在文档库（plan 里有、documents 里没有）。 */
  missing: boolean
  /** 文档库有记录但原文件丢失（Doc.sourceMissing）。 */
  sourceMissing: boolean
  page: number
  pageCount: number
  /** 0..1，Doc.progress。 */
  progress: number
  /** 0..1，memory.reading.maxProgress（无记忆时 = progress）。 */
  maxProgress: number
  lastOpenedAt: number
  activeDays: number
  /** memory.onboarding?.goal || memory.profile.goals[0] || ''。 */
  goal: string
  memory: 'none' | 'ok' | 'newer'
  /** M5 之前恒为 'unknown'。 */
  scanned: PlanOcrVerdict
}

export type ExamDigest = {
  examId: string
  docId: string
  title: string
  at: number
  score: number
  max: number
  ratio: number
  weak: { tag: string; lost: number; count: number }[]
}

export type WeakPoint = {
  /** 规范化后的展示文本（≤ 24 字）。 */
  tag: string
  /** 衰减加权后的分值，排序用。 */
  weight: number
  lost: number
  count: number
  docIds: string[]
  sources: ('exam' | 'memory')[]
  lastAt: number
}

export type PlanSnapshot = {
  planId: string
  builtAt: number
  today: string
  /** examDate 为空 → null；考试当天 = 0；已过 → 负数。 */
  daysLeft: number | null
  urgency: Urgency
  docs: DocProgress[]
  reading: { pagesRead: number; pagesTotal: number; ratio: number }
  /** 仅 stage 任务。 */
  tasks: { done: number; total: number }
  milestones: { done: number; total: number; next: PlanMilestone | null }
  /** 当日 daily 任务 + 已打卡建议。 */
  todayTasks: { done: number; total: number }
  /** 按 at 倒序，≤ examsTotal。 */
  exams: ExamDigest[]
  /** 最近 5 次 ratio，旧→新，供迷你折线。 */
  trend: number[]
  /** ≤ weakTop。 */
  weak: WeakPoint[]
  pacing: { pagesLeft: number; studyDays: number; reviewDays: number; pagesPerDay: number; onTrack: boolean }
  /** 读失败的数据源；看板照常渲染，并标注「部分数据未能读取」。 */
  partial: ('memory' | 'exam')[]
}

export type PlanAiBookInput = {
  code: string
  docId: string
  title: string
  role: PlanDocRole
  page: number
  pageCount: number
  progress: number
  maxProgress: number
  goal: string
  weakTags: string[]
}

export type PlanAiInput = {
  today: string
  title: string
  course: string
  examDate: string
  daysLeft: number | null
  urgency: Urgency
  dailyMinutes: number
  note: string
  tasksDone: number
  tasksTotal: number
  books: PlanAiBookInput[]
  recentExams: { title: string; ratio: number; score: number; max: number; at: string }[]
  weak: { tag: string; lost: number; count: number }[]
}

export type PlanUiPrefs = {
  version: 1
  collapsed: Record<string, boolean>
  lastTab: 'today' | 'tasks' | 'weak'
}

export const ROLE_LABELS: Record<PlanDocRole, string> = {
  main: '主教材',
  reference: '参考书',
  exercise: '习题集',
}

export const URGENCY_LABELS: Record<Urgency, string> = {
  none: '未定考试日',
  relaxed: '节奏充裕',
  normal: '稳步推进',
  high: '冲刺阶段',
  critical: '最后冲刺',
  overdue: '考试日已过',
}
