import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  candidates,
  daysLeft,
  pacing,
  pickSuggestions,
  urgencyOf,
  validateSuggestion,
} from '../../src/plan/rules.ts'
import { emptyPlan } from '../../src/plan/normalize.ts'

const ID = '11111111-1111-4111-8111-111111111111'

function makeDoc(overrides = {}) {
  return {
    docId: 'doc-1',
    title: '线性代数.pdf',
    kind: 'pdf',
    role: 'main',
    missing: false,
    sourceMissing: false,
    page: 21,
    pageCount: 200,
    progress: 0.4,
    maxProgress: 0.4,
    lastOpenedAt: Date.now() - 4 * 86_400_000,
    activeDays: 3,
    goal: '期末 90+',
    memory: 'ok',
    scanned: 'unknown',
    ...overrides,
  }
}

function makeSnapshot(overrides = {}) {
  const now = new Date(2026, 5, 10, 12, 0, 0).getTime()
  const docs = overrides.docs || [makeDoc({ lastOpenedAt: now - 4 * 86_400_000 })]
  const days = overrides.daysLeft !== undefined ? overrides.daysLeft : 10
  return {
    planId: ID,
    builtAt: now,
    today: '2026-06-10',
    daysLeft: days,
    urgency: overrides.urgency || urgencyOf(days),
    docs,
    reading: { pagesRead: 80, pagesTotal: 200, ratio: 0.4 },
    tasks: { done: 0, total: 0 },
    milestones: { done: 0, total: 0, next: null },
    todayTasks: { done: 0, total: 0 },
    exams: overrides.exams || [],
    trend: [],
    weak: overrides.weak || [],
    pacing: pacing(docs, days, 90),
    partial: [],
  }
}

test('daysLeft handles cross-month, leap years, exam day = 0, overdue < 0, and empty date', () => {
  assert.equal(daysLeft('', '2026-06-10'), null)
  assert.equal(daysLeft('2026-06-10', '2026-06-10'), 0)
  assert.equal(daysLeft('2026-06-08', '2026-06-10'), -2)
  assert.equal(daysLeft('2026-03-01', '2026-02-28'), 1)
  assert.equal(daysLeft('2028-03-01', '2028-02-28'), 2) // 2028 闰年
  assert.equal(daysLeft('2026-07-05', '2026-06-25'), 10)
})

test('urgencyOf matches boundary values 3 / 7 / 21', () => {
  assert.equal(urgencyOf(null), 'none')
  assert.equal(urgencyOf(-1), 'overdue')
  assert.equal(urgencyOf(0), 'critical')
  assert.equal(urgencyOf(3), 'critical')
  assert.equal(urgencyOf(4), 'high')
  assert.equal(urgencyOf(7), 'high')
  assert.equal(urgencyOf(8), 'normal')
  assert.equal(urgencyOf(21), 'normal')
  assert.equal(urgencyOf(22), 'relaxed')
})

test('pacing never divides by zero for days = null / 0 / 1 / 2 / negative', () => {
  const docs = [makeDoc({ pageCount: 100, maxProgress: 0.2 })]
  for (const d of [null, -5, 0, 1, 2, 3, 10, 40]) {
    const p = pacing(docs, d, 90)
    assert.ok(p.studyDays >= 1, `days=${d} studyDays must be >= 1`)
    assert.ok(Number.isFinite(p.pagesPerDay))
    assert.equal(p.pagesLeft, 80)
  }
  assert.equal(pacing(docs, null, 90).studyDays, 14)
  assert.equal(pacing(docs, null, 90).reviewDays, 0)
  assert.equal(pacing(docs, 0, 90).studyDays, 1)
  assert.equal(pacing(docs, 1, 90).studyDays, 1)
  assert.equal(pacing(docs, 2, 90).studyDays, 2)
})

test('candidates skips missing/sourceMissing docs and emits ocr only when opts.ocr is true', () => {
  const plan = { ...emptyPlan(ID), course: '线性代数', examDate: '2026-06-20' }
  const snap = makeSnapshot({
    docs: [
      makeDoc({ docId: 'd-ok', scanned: 'scanned' }),
      makeDoc({ docId: 'd-missing', missing: true, scanned: 'scanned' }),
      makeDoc({ docId: 'd-moved', sourceMissing: true, scanned: 'scanned' }),
    ],
    weak: [{ tag: '特征值', weight: 4, lost: 10, count: 2, docIds: ['d-ok', 'd-missing'], sources: ['exam'], lastAt: 1 }],
  })

  const withoutOcr = candidates(plan, snap, { ocr: false })
  assert.ok(withoutOcr.every(c => c.docId !== 'd-missing' && c.docId !== 'd-moved'))
  assert.equal(withoutOcr.some(c => c.action.kind === 'ocr'), false)
  assert.ok(withoutOcr.some(c => c.id === 'read:d-ok'))
  assert.ok(withoutOcr.some(c => c.id === 'exam:d-ok'))
  assert.ok(withoutOcr.some(c => c.action.kind === 'chat' && c.docId === 'd-ok'))
  assert.ok(withoutOcr.some(c => c.action.kind === 'materials'))

  const withOcr = candidates(plan, snap, { ocr: true })
  const ocrItem = withOcr.find(c => c.id === 'ocr:d-ok')
  assert.ok(ocrItem)
  assert.equal(ocrItem.score, 50)
  assert.deepEqual(ocrItem.action, { kind: 'ocr', docId: 'd-ok' })
})

test('pickSuggestions is deterministic, respects per-doc <=2, per-kind <=2, min 3 when available, and separates doneToday', () => {
  const items = [
    { id: 'read:d1', title: '读1', reason: '', minutes: 60, docId: 'd1', pageFrom: 1, pageTo: 20, action: { kind: 'read', docId: 'd1', page: 1 }, score: 30, source: 'rules' },
    { id: 'exam:d1', title: '测1', reason: '', minutes: 60, docId: 'd1', pageFrom: 0, pageTo: 0, action: { kind: 'exam', docId: 'd1', focus: '' }, score: 30, source: 'rules' },
    { id: 'chat:d1:aaa', title: '聊1', reason: '', minutes: 20, docId: 'd1', pageFrom: 0, pageTo: 0, action: { kind: 'chat', docId: 'd1', prompt: 'p' }, score: 25, source: 'rules' },
    { id: 'read:d2', title: '读2', reason: '', minutes: 20, docId: 'd2', pageFrom: 1, pageTo: 5, action: { kind: 'read', docId: 'd2', page: 1 }, score: 20, source: 'rules' },
    { id: 'read:d3', title: '读3', reason: '', minutes: 20, docId: 'd3', pageFrom: 1, pageTo: 5, action: { kind: 'read', docId: 'd3', page: 1 }, score: 19, source: 'rules' },
    { id: 'materials:q1', title: '找题', reason: '', minutes: 20, docId: '', pageFrom: 0, pageTo: 0, action: { kind: 'materials', query: '线代 往年题' }, score: 15, source: 'rules' },
  ]

  // 两次调用结果逐项完全相同
  const first = pickSuggestions(items, 50, ['materials:q1'])
  const second = pickSuggestions(items, 50, ['materials:q1'])
  assert.deepEqual(first, second)

  // 已打卡的进 doneToday
  assert.deepEqual(first.doneToday.map(x => x.id), ['materials:q1'])

  // 同分（score=30）按 id 字典序：exam:d1 在 read:d1 前；
  // 尽管 dailyMinutes=50，仍至少给 3 条；且 d1 已满 2 条，跳过 chat:d1:aaa 选 read:d2
  assert.deepEqual(first.picked.map(x => x.id), ['exam:d1', 'read:d1', 'read:d2'])

  // 大预算下测试每类 <= 2（read 最多 2 条，跳过 read:d3）
  const wide = pickSuggestions(items, 300, [])
  assert.equal(wide.picked.filter(x => x.action.kind === 'read').length, 2)
  assert.equal(wide.picked.filter(x => x.docId === 'd1').length, 2)
  assert.equal(wide.picked.some(x => x.id === 'read:d3'), false)
  assert.equal(wide.picked.some(x => x.id === 'chat:d1:aaa'), false)
})

test('validateSuggestion rejects unknown docId, out-of-range pages, and strips URLs from materials query', () => {
  const ctx = {
    docIds: new Set(['d1']),
    pageCounts: new Map([['d1', 120]]),
    examDate: '2026-06-20',
    today: '2026-06-10',
  }

  assert.equal(validateSuggestion({
    id: 'read:d2',
    title: '读未知书',
    reason: 'r',
    minutes: 20,
    docId: 'd2',
    pageFrom: 1,
    pageTo: 5,
    action: { kind: 'read', docId: 'd2', page: 1 },
  }, ctx), null)

  assert.equal(validateSuggestion({
    id: 'read:d1',
    title: '页码越界',
    reason: 'r',
    minutes: 20,
    docId: 'd1',
    pageFrom: 1,
    pageTo: 150,
    action: { kind: 'read', docId: 'd1', page: 1 },
  }, ctx), null)

  assert.equal(validateSuggestion({
    id: 'read:d1',
    title: '起始页越界',
    reason: 'r',
    minutes: 20,
    docId: 'd1',
    pageFrom: 0,
    pageTo: 0,
    action: { kind: 'read', docId: 'd1', page: 200 },
  }, ctx), null)

  const okRead = validateSuggestion({
    id: 'read:d1',
    title: '正常阅读',
    reason: 'r',
    minutes: 999,
    docId: 'd1',
    pageFrom: 10,
    pageTo: 20,
    action: { kind: 'read', docId: 'd1', page: 10 },
    source: 'ai',
  }, ctx)
  assert.ok(okRead)
  assert.equal(okRead.minutes, 180)
  assert.equal(okRead.pageFrom, 10)
  assert.equal(okRead.pageTo, 20)

  const mat = validateSuggestion({
    id: 'materials:1',
    title: '找题',
    reason: 'r',
    minutes: 2,
    docId: '',
    action: { kind: 'materials', query: '高数 往年题 https://evil.example/a <script>' },
  }, ctx)
  assert.ok(mat)
  assert.equal(mat.minutes, 5)
  assert.equal(mat.action.kind, 'materials')
  assert.equal(mat.action.query.includes('http'), false)
  assert.equal(mat.action.query.includes('<'), false)
})
