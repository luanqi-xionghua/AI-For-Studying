/**
 * 看板只读快照聚合：把文档库进度、学习记忆、模拟测试成绩与薄弱点汇成一份 PlanSnapshot。
 *
 * 纯函数模块，不访问存储、不修改外部状态。
 */

import type { ExamAnswers, ExamIndexEntry } from '../exam/types.ts'
import type { DocumentMemory } from '../memory/types.ts'
import type {
  DocProgress, ExamDigest, Plan, PlanDocInput, PlanMilestone, PlanOcrVerdict,
  PlanSnapshot, WeakPoint,
} from './types.ts'
import { PLAN_LIMITS } from './types.ts'
import { localDay, sliceCodePoints } from './normalize.ts'
import { daysLeft, pacing, urgencyOf } from './rules.ts'

export type SnapshotInputs = {
  docs: PlanDocInput[]
  memories: Map<string, { memory: DocumentMemory | null; newer: boolean }>
  /** 已按绑定书过滤、每本 ≤ 10 次、总 ≤ 30 次。 */
  exams: ExamDigest[]
  /** M5 前为空 Map。 */
  probes: Map<string, PlanOcrVerdict>
  failed: ('memory' | 'exam')[]
}

const DAY_MS = 86_400_000
const HALF_LIFE_DAYS = 14

function clamp01(n: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
}

function decay(ageMs: number): number {
  const days = Math.max(0, ageMs / DAY_MS)
  return 0.5 ** (days / HALF_LIFE_DAYS)
}

/** 知识点标签规范化：NFKC、trim、去首尾标点、拉丁小写、≤ 24 码点。 */
export function normalizeTag(tag: string): string {
  if (typeof tag !== 'string') return ''
  const nfkc = tag.normalize('NFKC').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim()
  const stripped = nfkc.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '').trim()
  if (!stripped) return ''
  const lower = stripped.replace(/[A-Z]/g, ch => ch.toLowerCase())
  return sliceCodePoints(lower, 24)
}

/** 把一套已交卷的模拟测试转成摘要；只认 status === 'done' 且有 result。 */
export function digestExam(entry: ExamIndexEntry, answers: ExamAnswers | null): ExamDigest | null {
  if (entry.status !== 'done' || !answers?.result) return null
  const result = answers.result
  const max = Math.max(0, result.max)
  const score = Math.max(0, result.total)
  const ratio = max > 0 ? clamp01(score / max) : 0
  const at = answers.submittedAt || entry.updatedAt || entry.createdAt
  return {
    examId: entry.id,
    docId: entry.docId,
    title: entry.title,
    at,
    score,
    max,
    ratio,
    weak: (result.weak || []).map(item => ({ tag: item.tag, lost: item.lost, count: item.count })),
  }
}

/** 合并模拟测试失分项与学习记忆薄弱点，按 14 天半衰期衰减，返回前 8 项。 */
export function mergeWeakPoints(
  exams: ExamDigest[],
  memories: SnapshotInputs['memories'],
  now: number,
): WeakPoint[] {
  const map = new Map<string, {
    tag: string
    weight: number
    lost: number
    count: number
    docIds: Set<string>
    sources: Set<'exam' | 'memory'>
    lastAt: number
  }>()

  const touch = (rawTag: string, displayTag?: string) => {
    const key = normalizeTag(rawTag)
    if (!key) return null
    let bucket = map.get(key)
    if (!bucket) {
      bucket = {
        tag: displayTag ? sliceCodePoints(displayTag.trim(), 24) : key,
        weight: 0,
        lost: 0,
        count: 0,
        docIds: new Set(),
        sources: new Set(),
        lastAt: 0,
      }
      map.set(key, bucket)
    }
    return bucket
  }

  for (const exam of exams) {
    const factor = decay(exam.at > 0 ? now - exam.at : 0)
    for (const item of exam.weak) {
      const bucket = touch(item.tag)
      if (!bucket) continue
      const lost = Math.max(0, item.lost)
      bucket.weight += lost * factor
      bucket.lost += lost
      bucket.count += Math.max(0, item.count)
      if (exam.docId) bucket.docIds.add(exam.docId)
      bucket.sources.add('exam')
      if (exam.at > bucket.lastAt) bucket.lastAt = exam.at
    }
  }

  for (const [docId, entry] of memories.entries()) {
    if (entry.newer || !entry.memory) continue
    const mem = entry.memory
    const at = mem.summarizedAt || mem.updatedAt || now
    const factor = decay(now - at)
    const tags = [...(mem.profile.weaknesses || []), ...(mem.profile.misconceptions || [])]
    for (const rawTag of tags) {
      const bucket = touch(rawTag)
      if (!bucket) continue
      bucket.weight += 2 * factor
      bucket.docIds.add(docId)
      bucket.sources.add('memory')
      if (at > bucket.lastAt) bucket.lastAt = at
    }
  }

  return [...map.values()]
    .filter(item => item.weight > 0)
    .sort((a, b) => (b.weight - a.weight) || (b.lastAt - a.lastAt) || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
    .slice(0, PLAN_LIMITS.weakTop)
    .map(item => ({
      tag: item.tag,
      weight: Math.round(item.weight * 1000) / 1000,
      lost: item.lost,
      count: item.count,
      docIds: [...item.docIds],
      sources: [...item.sources],
      lastAt: item.lastAt,
    }))
}

export function buildSnapshot(plan: Plan, inputs: SnapshotInputs, now: number): PlanSnapshot {
  const today = localDay(now)
  const days = daysLeft(plan.examDate, today)
  const urgency = urgencyOf(days)
  const docMap = new Map(inputs.docs.map(doc => [doc.id, doc]))

  const docs: DocProgress[] = plan.docs.map(bound => {
    const live = docMap.get(bound.docId)
    const memEntry = inputs.memories.get(bound.docId)
    const memoryStatus: DocProgress['memory'] = !memEntry
      ? 'none'
      : memEntry.newer ? 'newer' : memEntry.memory ? 'ok' : 'none'
    const mem = memoryStatus === 'ok' ? memEntry!.memory : null

    if (!live) {
      return {
        docId: bound.docId,
        title: bound.title,
        kind: 'pdf',
        role: bound.role,
        missing: true,
        sourceMissing: false,
        page: 0,
        pageCount: 0,
        progress: 0,
        maxProgress: 0,
        lastOpenedAt: 0,
        activeDays: 0,
        goal: mem ? (mem.onboarding?.goal || mem.profile.goals[0] || '') : '',
        memory: memoryStatus,
        scanned: 'unknown',
      }
    }

    const progress = clamp01(live.progress)
    const maxProgress = Math.max(progress, clamp01(mem?.reading.maxProgress ?? progress))
    return {
      docId: bound.docId,
      title: live.name || bound.title,
      kind: live.kind,
      role: bound.role,
      missing: false,
      sourceMissing: live.sourceMissing === true,
      page: Math.max(0, Math.floor(live.page || 0)),
      pageCount: Math.max(0, Math.floor(live.pageCount || 0)),
      progress,
      maxProgress,
      lastOpenedAt: Math.max(live.lastOpenedAt || 0, mem?.reading.lastOpenedAt || 0),
      activeDays: mem?.reading.activeDays || 0,
      goal: mem ? (mem.onboarding?.goal || mem.profile.goals[0] || '') : '',
      memory: memoryStatus,
      scanned: inputs.probes.get(bound.docId) ?? 'unknown',
    }
  })

  let pagesRead = 0
  let pagesTotal = 0
  for (const doc of docs) {
    if (doc.missing || doc.sourceMissing || doc.pageCount <= 0) continue
    pagesTotal += doc.pageCount
    pagesRead += Math.min(doc.pageCount, Math.round(doc.maxProgress * doc.pageCount))
  }
  const reading = {
    pagesRead,
    pagesTotal,
    ratio: pagesTotal > 0 ? pagesRead / pagesTotal : 0,
  }

  const stageTasks = plan.tasks.filter(t => t.kind === 'stage')
  const tasks = {
    done: stageTasks.filter(t => t.done).length,
    total: stageTasks.length,
  }

  const undoneMilestones = plan.milestones
    .filter(m => !m.done)
    .sort((a, b) => (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99'))
  const nextMilestone: PlanMilestone | null = undoneMilestones[0] || null
  const milestones = {
    done: plan.milestones.filter(m => m.done).length,
    total: plan.milestones.length,
    next: nextMilestone,
  }

  const todayDone = plan.daily.day === today ? new Set(plan.daily.done) : new Set<string>()
  const dailyTasks = plan.tasks.filter(t => t.kind === 'daily')
  const dailyTaskIds = new Set(dailyTasks.map(t => t.id))
  const dailyDoneCount = dailyTasks.filter(t => todayDone.has(t.id)).length
  const suggestionDoneCount = [...todayDone].filter(id => !dailyTaskIds.has(id)).length
  const todayTasks = {
    done: dailyDoneCount + suggestionDoneCount,
    total: dailyTasks.length + suggestionDoneCount,
  }

  const sortedExams = [...inputs.exams]
    .sort((a, b) => b.at - a.at)
    .slice(0, PLAN_LIMITS.examsTotal)
  const trend = sortedExams.slice(0, 5).reverse().map(e => e.ratio)
  const weak = mergeWeakPoints(sortedExams, inputs.memories, now)

  return {
    planId: plan.id,
    builtAt: now,
    today,
    daysLeft: days,
    urgency,
    docs,
    reading,
    tasks,
    milestones,
    todayTasks,
    exams: sortedExams,
    trend,
    weak,
    pacing: pacing(docs, days, plan.dailyMinutes),
    partial: [...new Set(inputs.failed)],
  }
}
