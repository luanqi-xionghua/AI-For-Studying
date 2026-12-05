/**
 * 学习规划的离线确定性规则：倒计时、紧迫度、每日配速、复习建议候选生成与挑选。
 *
 * 相同输入永远产生相同排序结果；纯函数，无 IO 或时间副作用。
 */

import type { DocProgress, Plan, PlanSnapshot, PlanSuggestion, Urgency } from './types.ts'
import { PLAN_LIMITS } from './types.ts'
import { parseDay, sliceCodePoints, validateSuggestion } from './normalize.ts'

export { validateSuggestion }

export const MINUTES_PER_PAGE = 3

export const URGENCY_WEIGHT: Record<Urgency, number> = {
  none: 0.3,
  relaxed: 0.3,
  normal: 0.55,
  high: 0.8,
  critical: 1,
  overdue: 0.2,
}

const DAY_MS = 86_400_000

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** 去掉常见扩展名，让建议标题更可读。 */
function stripExt(name: string): string {
  return name.replace(/\.(?:pdf|md|markdown|docx?)$/i, '').trim() || name
}

/** 确定性 32 位 FNV-1a 短哈希，用于生成稳定的建议 id。 */
export function shortHash(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 计算 examDate − today 的日历天数差；考试当天 = 0，已过 < 0，未定 = null。 */
export function daysLeft(examDate: string, today: string): number | null {
  if (!examDate) return null
  const examMs = parseDay(examDate)
  const todayMs = parseDay(today)
  if (Number.isNaN(examMs) || Number.isNaN(todayMs)) return null
  const e = new Date(examMs)
  const t = new Date(todayMs)
  const diffUtc = Date.UTC(e.getFullYear(), e.getMonth(), e.getDate()) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())
  return Math.round(diffUtc / DAY_MS)
}

export function urgencyOf(days: number | null): Urgency {
  if (days === null) return 'none'
  if (days < 0) return 'overdue'
  if (days <= 3) return 'critical'
  if (days <= 7) return 'high'
  if (days <= 21) return 'normal'
  return 'relaxed'
}

export function docPagesLeft(doc: Pick<DocProgress, 'missing' | 'sourceMissing' | 'pageCount' | 'maxProgress'>): number {
  if (doc.missing || doc.sourceMissing || doc.pageCount <= 0) return 0
  const read = Math.round(clamp(doc.maxProgress, 0, 1) * doc.pageCount)
  return Math.max(0, doc.pageCount - read)
}

export function pacing(docs: DocProgress[], days: number | null, dailyMinutes: number): PlanSnapshot['pacing'] {
  const reviewDays = days === null || days < 0 ? 0 : clamp(Math.round(days * 0.2), days >= 3 ? 1 : 0, 7)
  const studyDays = days === null ? 14 : Math.max(1, days - reviewDays)
  let pagesLeft = 0
  for (const doc of docs) pagesLeft += docPagesLeft(doc)
  const pagesPerDay = pagesLeft > 0 ? Math.ceil(pagesLeft / studyDays) : 0
  const capacity = Math.floor(Math.max(0, dailyMinutes) / MINUTES_PER_PAGE)
  return {
    pagesLeft,
    studyDays,
    reviewDays,
    pagesPerDay,
    onTrack: pagesPerDay <= capacity,
  }
}

export type CandidateOptions = {
  ocr: boolean
  /** 可选：docId → 已识别覆盖率 0..1（M5 后注入，默认按 0 处理）。 */
  ocrCoverage?: Map<string, number>
}

export function candidates(plan: Plan, snap: PlanSnapshot, opts: CandidateOptions): PlanSuggestion[] {
  const out: PlanSuggestion[] = []
  const U = URGENCY_WEIGHT[snap.urgency]
  const usableDocs = snap.docs.filter(d => !d.missing && !d.sourceMissing)

  for (const doc of usableDocs) {
    const shortTitle = stripExt(doc.title)
    const left = docPagesLeft(doc)

    // 1. 扫描版 OCR 提示（M5 之后且 opts.ocr 为真时才出现）
    if (opts.ocr && (doc.scanned === 'scanned' || doc.scanned === 'mixed')) {
      const coverage = clamp(opts.ocrCoverage?.get(doc.docId) ?? 0, 0, 1)
      if (coverage < 0.5) {
        const estPages = Math.max(1, Math.round((doc.pageCount || 1) * (1 - coverage)))
        const minutes = clamp(Math.ceil(estPages / 60), PLAN_LIMITS.taskMinutesMin, PLAN_LIMITS.taskMinutesMax)
        out.push({
          id: `ocr:${doc.docId}`,
          title: sliceCodePoints(`识别《${shortTitle}》的扫描页（约 ${estPages} 页）`, PLAN_LIMITS.title),
          reason: '这本书是扫描版，识别后 AI 才能检索和出题',
          minutes,
          docId: doc.docId,
          pageFrom: 0,
          pageTo: 0,
          action: { kind: 'ocr', docId: doc.docId },
          score: 50,
          source: 'rules',
        })
      }
    }

    // 2. 阅读推进
    if (left > 0 && doc.pageCount > 0) {
      const gap = left / doc.pageCount
      const staleDays = doc.lastOpenedAt > 0 ? Math.max(0, (snap.builtAt - doc.lastOpenedAt) / DAY_MS) : 7
      const stale = Math.min(1, staleDays / 7)
      const roleBonus = doc.role === 'main' ? 10 : doc.role === 'exercise' ? 0 : -5
      const score = round2(Math.max(0, 40 * U * gap + 20 * stale + roleBonus))

      const totalLeft = snap.pacing.pagesLeft || left
      const share = clamp(Math.round(snap.pacing.pagesPerDay * (left / totalLeft)), 1, left)
      const startPage = clamp(doc.page > 0 ? doc.page : 1, 1, doc.pageCount)
      const endPage = Math.min(doc.pageCount, startPage + share - 1)
      const span = endPage - startPage + 1
      const minutes = clamp(span * MINUTES_PER_PAGE, 10, 120)

      const pageRange = startPage === endPage ? `第 ${startPage} 页` : `第 ${startPage}–${endPage} 页`
      const reason = snap.daysLeft !== null && snap.daysLeft >= 0
        ? `距考试 ${snap.daysLeft} 天，还剩 ${left} 页，按计划每天约 ${share} 页`
        : `还剩 ${left} 页，建议今天推进 ${share} 页`

      out.push({
        id: `read:${doc.docId}`,
        title: sliceCodePoints(`读《${shortTitle}》${pageRange}`, PLAN_LIMITS.title),
        reason: sliceCodePoints(reason, PLAN_LIMITS.aiReason),
        minutes,
        docId: doc.docId,
        pageFrom: startPage,
        pageTo: endPage,
        action: { kind: 'read', docId: doc.docId, page: startPage },
        score,
        source: 'rules',
      })
    }

    // 3. 模拟测试
    if (doc.progress >= 0.3 || snap.urgency === 'high' || snap.urgency === 'critical') {
      const docExams = snap.exams.filter(e => e.docId === doc.docId)
      const lastExam = docExams[0]
      const daysSince = lastExam ? Math.max(0, (snap.builtAt - lastExam.at) / DAY_MS) : Infinity
      const recency = daysSince >= 3 ? 1 : 0.3
      const lastRatio = lastExam ? clamp(lastExam.ratio, 0, 1) : 0.5
      const score = round2(35 * U * recency + 15 * (1 - lastRatio))
      const weakTags = snap.weak.filter(w => w.docIds.includes(doc.docId)).slice(0, 3).map(w => w.tag)
      const focus = weakTags.length ? `重点考查：${weakTags.join('、')}` : ''
      const reason = lastExam
        ? `上次得分 ${Math.round(lastRatio * 100)}%，已 ${Math.floor(daysSince)} 天没测`
        : '还没做过这套书的模拟测试，测一次摸清薄弱点'

      out.push({
        id: `exam:${doc.docId}`,
        title: sliceCodePoints(`针对《${shortTitle}》做一套模拟测试`, PLAN_LIMITS.title),
        reason: sliceCodePoints(reason, PLAN_LIMITS.aiReason),
        minutes: snap.urgency === 'critical' ? 45 : 30,
        docId: doc.docId,
        pageFrom: 0,
        pageTo: 0,
        action: { kind: 'exam', docId: doc.docId, focus },
        score,
        source: 'rules',
      })
    }

    // 4. 复盘薄弱点（每本书取权重最高且 ≥ 1 的一条）
    const topWeak = snap.weak.find(w => w.docIds.includes(doc.docId) && w.weight >= 1)
    if (topWeak) {
      const score = round2(30 * Math.min(1, topWeak.weight / 5) + 10 * U)
      const prompt = topWeak.lost > 0
        ? `我在「${topWeak.tag}」上失分较多（丢 ${topWeak.lost} 分 / ${topWeak.count} 题），请结合这本书讲清楚要点，再出 3 道小题检验我。`
        : `我在「${topWeak.tag}」上掌握还不牢，请结合这本书讲清楚要点，再出 3 道小题检验我。`
      const reason = topWeak.lost > 0
        ? `最近测试共丢 ${topWeak.lost} 分（${topWeak.count} 题）`
        : '学习记忆中记录为薄弱知识点'

      out.push({
        id: `chat:${doc.docId}:${shortHash(topWeak.tag)}`,
        title: sliceCodePoints(`复盘薄弱点：${topWeak.tag}`, PLAN_LIMITS.title),
        reason: sliceCodePoints(reason, PLAN_LIMITS.aiReason),
        minutes: 20,
        docId: doc.docId,
        pageFrom: 0,
        pageTo: 0,
        action: { kind: 'chat', docId: doc.docId, prompt },
        score,
        source: 'rules',
      })
    }
  }

  // 5. 找往年题（整个计划至多一条）
  if (snap.urgency === 'normal' || snap.urgency === 'high' || snap.urgency === 'critical') {
    const mainDoc = usableDocs.find(d => d.role === 'main') || usableDocs[0]
    const course = plan.course.trim()
    const query = course
      ? `${course} 往年题`
      : mainDoc ? `${stripExt(mainDoc.title)} 习题` : ''
    if (query) {
      const cleanQuery = sliceCodePoints(query, 40)
      const score = round2(15 * U + (snap.exams.length === 0 ? 5 : 0))
      out.push({
        id: `materials:${shortHash(cleanQuery)}`,
        title: sliceCodePoints(`找找往年题：${cleanQuery}`, PLAN_LIMITS.title),
        reason: '临近考试，做真题最有效',
        minutes: 20,
        docId: '',
        pageFrom: 0,
        pageTo: 0,
        action: { kind: 'materials', query: cleanQuery },
        score,
        source: 'rules',
      })
    }
  }

  return out
}

export function pickSuggestions(
  list: PlanSuggestion[],
  dailyMinutes: number,
  done: string[],
): { picked: PlanSuggestion[]; doneToday: PlanSuggestion[] } {
  const doneSet = new Set(done)
  const doneToday: PlanSuggestion[] = []
  const pool: PlanSuggestion[] = []

  for (const item of list) {
    if (doneSet.has(item.id)) doneToday.push(item)
    else pool.push(item)
  }

  // 完全确定性排序：score 降序，同分按 id 字典序
  pool.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const picked: PlanSuggestion[] = []
  const byDoc = new Map<string, number>()
  const byKind = new Map<string, number>()
  let totalMinutes = 0

  for (const item of pool) {
    if (picked.length >= 5) break
    if (picked.length >= 3 && totalMinutes >= dailyMinutes) break

    const docCount = item.docId ? (byDoc.get(item.docId) || 0) : 0
    if (item.docId && docCount >= 2) continue

    const kindCount = byKind.get(item.action.kind) || 0
    if (kindCount >= 2) continue

    picked.push(item)
    if (item.docId) byDoc.set(item.docId, docCount + 1)
    byKind.set(item.action.kind, kindCount + 1)
    totalMinutes += item.minutes
  }

  return { picked, doneToday }
}
