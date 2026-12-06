/**
 * AI 学习规划调用、严格 JSON 解析与白名单校验。
 *
 * 依赖全部通过 createPlanAi(deps) 注入，不顶层 import sdk / settings / complete，
 * 可在 Node 单测里直接注入假 complete 与假计时器验证。
 */

import type {
  PlanAiInput, PlanAiMilestone, PlanAiResult, PlanSuggestion,
} from '../plan/types.ts'
import { PLAN_LIMITS } from '../plan/types.ts'
import {
  cleanDay, cleanLine, cleanMultiline, localDay, parseDay,
  sliceCodePoints, stripUrlsAndAngles, validateSuggestion,
} from '../plan/normalize.ts'
import { PLAN_SYSTEM, buildPlanPrompt, planInputHash } from '../plan/prompts.ts'

/** 学习规划能不能调用模型：只看阅读助手的预设（顶层 model），与资料检索的判定（rerankAvailability，看记忆管理那一行）互不影响。 */
export function planAvailability(settings: any): { ok: boolean; reason: '' | 'no-preset' | 'no-model' } {
  const presets = Array.isArray(settings?.presets) ? settings.presets : []
  if (!presets.length) return { ok: false, reason: 'no-preset' }
  if (!String(settings?.model || '')) return { ok: false, reason: 'no-model' }
  return { ok: true, reason: '' }
}

const DAY_MS = 86_400_000
const URL_EXTRA_RE = /www\.\S+/gi

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 容错解析模型输出：去掉 Markdown JSON 代码围栏，提取最外层 {…} 后 JSON.parse。 */
export function parsePlanJson(text: string): unknown | null {
  let body = String(text ?? '').trim()
  if (!body) return null
  body = body.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    return null
  }
}

export type ValidatePlanAiContext = {
  input: PlanAiInput
  model: string
  inputHash: string
  at: number
}

function maxMilestoneDue(examDate: string, today: string): string {
  if (examDate) return examDate
  const base = parseDay(today)
  if (Number.isNaN(base)) return ''
  return localDay(base + 180 * DAY_MS)
}

/**
 * 校验模型产出的 JSON 对象并把书目编号 D1…Dn 映射回真实 docId。
 * 任何未知书目被丢弃；read 动作越界 pages 退回上次阅读页；
 * 里程碑 due 晚于考试日期（或未定时超过 180 天）被拒绝；
 * 合法动作不足 3 条时整体返回 null（触发静默回退到本地建议）。
 */
export function validatePlanAi(raw: unknown, ctx: ValidatePlanAiContext): PlanAiResult | null {
  if (!isPlainObject(raw)) return null
  const { input } = ctx

  const bookByCode = new Map(input.books.map(b => [b.code.toUpperCase(), b]))
  const docIds = new Set(input.books.map(b => b.docId))
  const pageCounts = new Map(input.books.map(b => [b.docId, b.pageCount]))

  const rawActions = Array.isArray(raw.actions) ? raw.actions : []
  const actions: PlanSuggestion[] = []

  for (const item of rawActions) {
    if (!isPlainObject(item)) continue
    const kind = typeof item.action === 'string' ? item.action.trim().toLowerCase() : ''
    if (kind !== 'read' && kind !== 'exam' && kind !== 'chat' && kind !== 'materials') continue

    const title = cleanLine(item.title, PLAN_LIMITS.title)
    if (!title) continue
    const reason = cleanLine(item.reason, PLAN_LIMITS.aiReason)
    const rawMinutes = typeof item.minutes === 'number' && Number.isFinite(item.minutes) ? item.minutes : 20
    const minutes = Math.min(PLAN_LIMITS.taskMinutesMax, Math.max(PLAN_LIMITS.taskMinutesMin, Math.round(rawMinutes)))

    let candidate: Record<string, unknown>

    if (kind === 'materials') {
      const cleanedQuery = sliceCodePoints(
        stripUrlsAndAngles(cleanLine(item.query || item.focus || title, 120).replace(URL_EXTRA_RE, ' ')),
        40,
      )
      if (!cleanedQuery) continue
      candidate = {
        id: `ai:materials::${actions.length + 1}`,
        title,
        reason,
        minutes,
        docId: '',
        pageFrom: 0,
        pageTo: 0,
        action: { kind: 'materials', query: cleanedQuery },
        score: 0,
        source: 'ai',
      }
    } else {
      const code = typeof item.book === 'string' ? item.book.trim().toUpperCase() : ''
      const book = bookByCode.get(code)
      if (!book) continue
      const docId = book.docId

      if (kind === 'read') {
        let page = book.page > 0 ? Math.min(book.page, book.pageCount || book.page) : 1
        let pageFrom = 0
        let pageTo = 0
        if (Array.isArray(item.pages) && item.pages.length === 2) {
          const [p1, p2] = item.pages
          const validInts = typeof p1 === 'number' && typeof p2 === 'number' && Number.isInteger(p1) && Number.isInteger(p2)
          const inBounds = validInts && p1 >= 1 && p2 >= p1 && (book.pageCount <= 0 || p2 <= book.pageCount)
          if (inBounds) {
            page = p1
            pageFrom = p1
            pageTo = p2
          }
          // 越界时丢弃 pages 字段，read 动作退回「上次页」
        }
        candidate = {
          id: `ai:read:${docId}:${actions.length + 1}`,
          title,
          reason,
          minutes,
          docId,
          pageFrom,
          pageTo,
          action: { kind: 'read', docId, page },
          score: 0,
          source: 'ai',
        }
      } else if (kind === 'exam') {
        const focus = cleanLine(item.focus, 120)
        candidate = {
          id: `ai:exam:${docId}:${actions.length + 1}`,
          title,
          reason,
          minutes,
          docId,
          pageFrom: 0,
          pageTo: 0,
          action: { kind: 'exam', docId, focus },
          score: 0,
          source: 'ai',
        }
      } else {
        const prompt = cleanMultiline(
          item.prompt || item.focus || item.query || item.reason || `请结合《${book.title}》讲解「${title}」，并出 3 道小题检验我。`,
          400,
        )
        if (!prompt) continue
        candidate = {
          id: `ai:chat:${docId}:${actions.length + 1}`,
          title,
          reason,
          minutes,
          docId,
          pageFrom: 0,
          pageTo: 0,
          action: { kind: 'chat', docId, prompt },
          score: 0,
          source: 'ai',
        }
      }
    }

    const validated = validateSuggestion(candidate, {
      docIds,
      pageCounts,
      examDate: input.examDate,
      today: input.today,
    })
    if (!validated) continue
    actions.push({ ...validated, source: 'ai', score: 0 })
    if (actions.length >= PLAN_LIMITS.aiActionsMax) break
  }

  if (actions.length < PLAN_LIMITS.aiActionsMin) return null

  const maxDue = maxMilestoneDue(input.examDate, input.today)
  const rawMilestones = Array.isArray(raw.milestones) ? raw.milestones : []
  const milestones: PlanAiMilestone[] = []
  for (const item of rawMilestones) {
    if (!isPlainObject(item)) continue
    const title = cleanLine(item.title, PLAN_LIMITS.milestoneTitle)
    const due = cleanDay(item.due)
    if (!title || !due) continue
    // 严格拒绝晚于考试日期（或未定时超过今天 + 180 天）的里程碑
    if (maxDue && due > maxDue) continue
    const mappedDocs: string[] = []
    const seenDocs = new Set<string>()
    for (const rawCode of Array.isArray(item.books) ? item.books : []) {
      const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : ''
      const book = bookByCode.get(code)
      if (book && !seenDocs.has(book.docId)) {
        seenDocs.add(book.docId)
        mappedDocs.push(book.docId)
      }
    }
    milestones.push({ title, due, docIds: mappedDocs })
    if (milestones.length >= PLAN_LIMITS.aiMilestones) break
  }

  const summary = cleanMultiline(raw.summary, PLAN_LIMITS.aiSummary)
  return {
    at: ctx.at,
    inputHash: ctx.inputHash,
    model: cleanLine(ctx.model, 80),
    summary,
    milestones,
    actions,
  }
}

export type PlanAiDeps = {
  complete: (options: {
    kind: 'plan'
    systemPrefix: string
    messages: { role: 'user'; content: string }[]
    signal: AbortSignal
    onDelta?: (delta: string, all: string) => void
  }) => Promise<string>
  settings: () => any
  now?: () => number
  timeoutMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export function createPlanAi(deps: PlanAiDeps) {
  const now = deps.now || (() => Date.now())
  const timeoutMs = deps.timeoutMs ?? PLAN_LIMITS.aiTimeoutMs
  const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer || (h => clearTimeout(h as ReturnType<typeof setTimeout>))

  function available(): { ok: boolean; reason: string } {
    const check = planAvailability(deps.settings())
    if (check.ok) return { ok: true, reason: '' }
    if (check.reason === 'no-model') {
      return { ok: false, reason: '阅读助手用的预设还没有选模型，请在设置 → AI 中选择模型' }
    }
    return { ok: false, reason: '在设置中配置 AI 模型后可用' }
  }

  async function generate(input: PlanAiInput, signal: AbortSignal): Promise<PlanAiResult> {
    const check = available()
    if (!check.ok) throw new Error(check.reason)
    if (signal.aborted) {
      const err = new Error('已取消')
      err.name = 'AbortError'
      throw err
    }

    const currentSettings = deps.settings()
    const modelName = String(currentSettings?.model || '')
    const hash = planInputHash(input)

    const inner = new AbortController()
    let timedOut = false
    let tooLong = false
    let timer: unknown = null

    const onExternalAbort = () => inner.abort()
    signal.addEventListener('abort', onExternalAbort, { once: true })

    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimer(() => {
          timedOut = true
          inner.abort()
          reject(new Error('响应超时'))
        }, timeoutMs)
      })

      const callPromise = deps.complete({
        kind: 'plan',
        systemPrefix: PLAN_SYSTEM,
        messages: [{ role: 'user', content: buildPlanPrompt(input) }],
        signal: inner.signal,
        onDelta: (_delta, all) => {
          if (all.length > PLAN_LIMITS.aiOutputChars) {
            tooLong = true
            inner.abort()
          }
        },
      })

      const rawText = await Promise.race([callPromise, timeoutPromise])
      if (tooLong || rawText.length > PLAN_LIMITS.aiOutputChars) {
        throw new Error('模型输出过长')
      }
      const parsed = parsePlanJson(rawText)
      if (!parsed) throw new Error('返回不是有效的 JSON')
      const validated = validatePlanAi(parsed, {
        input,
        model: modelName,
        inputHash: hash,
        at: now(),
      })
      if (!validated) throw new Error('生成的建议未通过校验')
      return validated
    } catch (error) {
      if (signal.aborted) throw error
      if (timedOut) throw new Error('响应超时')
      if (tooLong) throw new Error('模型输出过长')
      throw error instanceof Error ? error : new Error(String(error))
    } finally {
      if (timer !== null) clearTimer(timer)
      signal.removeEventListener('abort', onExternalAbort)
    }
  }

  return { available, generate }
}
