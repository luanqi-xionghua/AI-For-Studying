import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSnapshot,
  digestExam,
  mergeWeakPoints,
  normalizeTag,
} from '../../src/plan/aggregate.ts'
import { emptyPlan } from '../../src/plan/normalize.ts'

const DAY_MS = 86_400_000
const ID = '11111111-1111-4111-8111-111111111111'

test('digestExam accepts only status === done with result, and returns ratio 0 when max = 0', () => {
  const baseEntry = {
    id: 'e1',
    docId: 'd1',
    title: '线性代数',
    docKind: 'pdf',
    createdAt: 1000,
    updatedAt: 2000,
    status: 'taking',
    count: 20,
    max: 200,
    answered: 10,
    score: null,
    template: 'A',
    grounded: true,
  }
  const baseAnswers = {
    version: 1,
    examId: 'e1',
    startedAt: 1000,
    elapsedMs: 5000,
    updatedAt: 2000,
    items: {},
    submittedAt: 3000,
    result: {
      total: 120,
      max: 200,
      count: 20,
      byType: {
        single: { score: 60, max: 100, count: 10 },
        multiple: { score: 20, max: 40, count: 4 },
        essay: { score: 40, max: 60, count: 6 },
      },
      weak: [{ tag: '特征值', lost: 20, count: 2 }],
      unanswered: 0,
      unscored: 0,
      elapsedMs: 5000,
    },
    memory: { want: true, sentAt: 0, skipped: '' },
    finalizedAt: 0,
    exported: null,
  }

  assert.equal(digestExam(baseEntry, baseAnswers), null)
  assert.equal(digestExam({ ...baseEntry, status: 'done' }, null), null)
  assert.equal(digestExam({ ...baseEntry, status: 'done' }, { ...baseAnswers, result: null }), null)

  const ok = digestExam({ ...baseEntry, status: 'done' }, baseAnswers)
  assert.ok(ok)
  assert.equal(ok.ratio, 0.6)
  assert.equal(ok.at, 3000)

  const zeroMax = digestExam(
    { ...baseEntry, status: 'done' },
    { ...baseAnswers, result: { ...baseAnswers.result, total: 0, max: 0 } },
  )
  assert.ok(zeroMax)
  assert.equal(zeroMax.ratio, 0)
})

test('mergeWeakPoints normalizes tags, applies 14-day half-life decay, merges sources, and caps at 8', () => {
  assert.equal(normalizeTag('  （SVD 分解！） '), 'svd 分解')

  const now = 1_750_000_000_000
  const exams = [
    {
      examId: 'e-recent',
      docId: 'd1',
      title: '线代',
      at: now,
      score: 140,
      max: 200,
      ratio: 0.7,
      weak: [
        { tag: 'SVD', lost: 10, count: 1 },
        ...Array.from({ length: 10 }, (_, i) => ({ tag: `考点${i}`, lost: 1 + i * 0.2, count: 1 })),
      ],
    },
    {
      examId: 'e-old',
      docId: 'd1',
      title: '线代',
      at: now - 14 * DAY_MS, // 正好一个半衰期，权重减半
      score: 120,
      max: 200,
      ratio: 0.6,
      weak: [
        { tag: '  svd！', lost: 10, count: 1 }, // 与上面合并：10*1 + 10*0.5 = 15
      ],
    },
  ]

  const memories = new Map([
    ['d1', {
      newer: false,
      memory: {
        version: 1,
        docId: 'd1',
        title: '线代',
        createdAt: 1,
        updatedAt: now,
        summarizedAt: now - 14 * DAY_MS, // 2 * 0.5 = 1
        onboarding: null,
        summary: '',
        profile: { goals: [], level: '', interests: [], strengths: [], weaknesses: ['svd'], misconceptions: ['矩阵求逆'], preferences: [] },
        questions: [],
        reading: { page: 1, pageCount: 100, progress: 0.1, maxProgress: 0.1, sessions: 1, firstOpenedAt: 1, lastOpenedAt: 1, activeDays: 1, lastDay: '', questions: 0 },
        evidence: [],
        pending: [],
        dirty: false,
        dirtyAt: 0,
        manual: { locked: {}, pinned: {}, suppressed: [] },
        status: { state: 'idle', error: '', failedAt: 0, failures: 0, nextRetryAt: 0 },
        revision: 1,
      },
    }],
  ])

  const weak = mergeWeakPoints(exams, memories, now)
  assert.equal(weak.length, 8)
  assert.equal(weak[0].tag, 'svd')
  assert.equal(weak[0].weight, 16) // 10 + 5 + 1
  assert.equal(weak[0].lost, 20)
  assert.equal(weak[0].count, 2)
  assert.deepEqual(weak[0].sources.sort(), ['exam', 'memory'])
})

test('buildSnapshot marks newer memory without reading its content, builds trend oldest->newest, and keeps partial flags', () => {
  const now = new Date(2026, 5, 10, 10, 0, 0).getTime()
  const plan = {
    ...emptyPlan(ID, now),
    title: '概率论备考',
    examDate: '2026-06-20',
    docs: [
      { docId: 'd1', title: '概率论.pdf', role: 'main' },
      { docId: 'd2', title: '已被移除.pdf', role: 'reference' },
    ],
    milestones: [
      { id: 'm2', title: '二轮', due: '2026-06-18', docIds: ['d1'], done: false, doneAt: 0, source: 'user' },
      { id: 'm1', title: '一轮', due: '2026-06-14', docIds: ['d1'], done: false, doneAt: 0, source: 'user' },
    ],
    tasks: [
      { id: 's1', title: '阶段1', kind: 'stage', milestoneId: 'm1', docId: 'd1', due: '', minutes: 30, done: true, doneAt: now, createdAt: now, source: 'user' },
      { id: 'd-task', title: '每日1', kind: 'daily', milestoneId: '', docId: '', due: '', minutes: 20, done: false, doneAt: 0, createdAt: now, source: 'user' },
    ],
    daily: { day: '2026-06-10', done: ['d-task'] },
  }

  const fakeFutureMemory = {
    version: 1,
    docId: 'd1',
    title: '概率论',
    createdAt: 1,
    updatedAt: now,
    summarizedAt: now,
    onboarding: { docLevel: 2, fieldLevel: 2, goal: '不应被读取的未来目标', preference: '', note: '', answeredAt: now, source: 'import' },
    summary: '',
    profile: { goals: ['未来'], level: '', interests: [], strengths: [], weaknesses: ['未来薄弱点'], misconceptions: [], preferences: [] },
    questions: [],
    reading: { page: 50, pageCount: 100, progress: 0.5, maxProgress: 0.9, sessions: 5, firstOpenedAt: 1, lastOpenedAt: now, activeDays: 9, lastDay: '', questions: 0 },
    evidence: [],
    pending: [],
    dirty: false,
    dirtyAt: 0,
    manual: { locked: {}, pinned: {}, suppressed: [] },
    status: { state: 'idle', error: '', failedAt: 0, failures: 0, nextRetryAt: 0 },
    revision: 1,
  }

  const snap = buildSnapshot(plan, {
    docs: [{ id: 'd1', name: '概率论.pdf', kind: 'pdf', page: 30, pageCount: 100, progress: 0.3, lastOpenedAt: now }],
    memories: new Map([['d1', { memory: fakeFutureMemory, newer: true }]]),
    exams: [
      { examId: 'e1', docId: 'd1', title: '概率论', at: 100, score: 50, max: 100, ratio: 0.5, weak: [] },
      { examId: 'e2', docId: 'd1', title: '概率论', at: 200, score: 60, max: 100, ratio: 0.6, weak: [] },
      { examId: 'e3', docId: 'd1', title: '概率论', at: 300, score: 70, max: 100, ratio: 0.7, weak: [] },
      { examId: 'e4', docId: 'd1', title: '概率论', at: 400, score: 80, max: 100, ratio: 0.8, weak: [] },
      { examId: 'e5', docId: 'd1', title: '概率论', at: 500, score: 90, max: 100, ratio: 0.9, weak: [] },
      { examId: 'e6', docId: 'd1', title: '概率论', at: 600, score: 95, max: 100, ratio: 0.95, weak: [] },
    ],
    probes: new Map(),
    failed: ['exam', 'memory', 'exam'],
  }, now)

  assert.equal(snap.daysLeft, 10)
  assert.equal(snap.docs[0].memory, 'newer')
  assert.equal(snap.docs[0].goal, '')
  assert.equal(snap.docs[0].maxProgress, 0.3) // 没有读取 newer 记忆的 0.9
  assert.equal(snap.weak.length, 0) // 没有读取 newer 记忆的薄弱点
  assert.equal(snap.docs[1].missing, true)
  assert.deepEqual(snap.trend, [0.6, 0.7, 0.8, 0.9, 0.95])
  assert.equal(snap.milestones.next?.id, 'm1')
  assert.deepEqual(snap.tasks, { done: 1, total: 1 })
  assert.deepEqual(snap.todayTasks, { done: 1, total: 1 })
  assert.deepEqual(snap.partial, ['exam', 'memory'])
})
