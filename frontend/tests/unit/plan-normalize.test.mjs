import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PlanError,
  localDay,
  normalizePlan,
  normalizePlanIndex,
  normalizePlanUiPrefs,
  parseDay,
  salvageIndex,
  serializePlan,
  utf8Bytes,
} from '../../src/plan/normalize.ts'
import { PLAN_LIMITS } from '../../src/plan/types.ts'

const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'

test('plan normalize: non-objects and malformed JSON report broken; version > 1 reports newer', () => {
  for (const bad of [null, undefined, 42, [], 'not-json{', '"str"']) {
    const idx = normalizePlanIndex(bad)
    assert.equal(idx.broken, true)
    assert.equal(idx.newer, false)
    const plan = normalizePlan(bad, ID1)
    assert.equal(plan.broken, true)
    assert.equal(plan.newer, false)
  }

  const idxNewer = normalizePlanIndex({ version: 2, activeId: ID1, list: [{ id: ID1, title: '未来计划' }] })
  assert.equal(idxNewer.newer, true)
  assert.equal(idxNewer.broken, false)

  const planNewer = normalizePlan({ version: 2, id: ID1, title: '未来计划' }, ID1)
  assert.equal(planNewer.newer, true)
  assert.equal(planNewer.broken, false)
})

test('plan normalize: strings truncate by code points without splitting emoji surrogate pairs', () => {
  const emojiTitle = '📘'.repeat(PLAN_LIMITS.title + 5)
  const { plan, broken } = normalizePlan({
    version: 1,
    id: ID1,
    title: `  ${emojiTitle}  `,
    course: '🎯'.repeat(PLAN_LIMITS.course + 3),
    note: '✍️'.repeat(PLAN_LIMITS.note + 10),
  }, ID1)
  assert.equal(broken, false)
  assert.equal(Array.from(plan.title).length, PLAN_LIMITS.title)
  assert.equal(plan.title, '📘'.repeat(PLAN_LIMITS.title))
  assert.equal(Array.from(plan.course).length, PLAN_LIMITS.course)
  // 无孤立代理对
  assert.equal(/[\uD800-\uDFFF]/.test(plan.title.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), false)
})

test('plan normalize: invalid dates become empty, milestones clamp to examDate, dangling milestoneId clears', () => {
  assert.ok(Number.isNaN(parseDay('2026-02-29')))
  assert.ok(Number.isNaN(parseDay('2026-04-31')))
  assert.ok(Number.isNaN(parseDay('2026-13-01')))
  assert.ok(Number.isNaN(parseDay('2026/05/01')))
  assert.ok(Number.isFinite(parseDay('2028-02-29')))

  const { plan } = normalizePlan({
    version: 1,
    id: ID1,
    title: '高等数学期末',
    examDate: '2026-06-20',
    docs: [
      { docId: 'doc-1', title: '高数上.pdf', role: 'main' },
      { docId: 'doc-1', title: '重复书', role: 'reference' },
    ],
    milestones: [
      { id: 'm1', title: '第一轮', due: '2026-07-01', docIds: ['doc-1', 'doc-unknown'], done: false, doneAt: 0, source: 'user' },
      { id: 'm2', title: '非法日期', due: '2026-02-30', docIds: ['doc-1'], done: false, doneAt: 0, source: 'user' },
    ],
    tasks: [
      { id: 't1', title: '刷微积分', kind: 'stage', milestoneId: 'm-missing', docId: 'doc-1', due: '2026-06-15', minutes: 40, done: false, doneAt: 0, createdAt: 1, source: 'user' },
      { id: 't2', title: '绑定有效里程碑', kind: 'stage', milestoneId: 'm1', docId: 'doc-1', due: '2026-02-29', minutes: 500, done: false, doneAt: 0, createdAt: 2, source: 'user' },
      { id: 't3', title: '每日复盘', kind: 'daily', milestoneId: 'm1', docId: 'doc-1', due: '2026-06-15', minutes: 1, done: true, doneAt: 99, createdAt: 3, source: 'user' },
    ],
    revision: -5,
  }, ID1)

  assert.equal(plan.docs.length, 1)
  assert.equal(plan.milestones[0].due, '2026-06-20')
  assert.deepEqual(plan.milestones[0].docIds, ['doc-1'])
  assert.equal(plan.milestones[1].due, '')
  assert.equal(plan.tasks[0].milestoneId, '')
  assert.equal(plan.tasks[1].milestoneId, 'm1')
  assert.equal(plan.tasks[1].due, '')
  assert.equal(plan.tasks[1].minutes, PLAN_LIMITS.taskMinutesMax)
  assert.equal(plan.tasks[2].kind, 'daily')
  assert.equal(plan.tasks[2].done, false)
  assert.equal(plan.tasks[2].due, '')
  assert.equal(plan.tasks[2].minutes, PLAN_LIMITS.taskMinutesMin)
  assert.equal(plan.revision, 0)
})

test('plan normalize: index filters invalid ids, deduplicates, picks active fallback', () => {
  const { index, broken, newer } = normalizePlanIndex({
    version: 1,
    updatedAt: 100,
    activeId: 'not-in-list',
    list: [
      { id: 'bad-id', title: '非法', examDate: '', status: 'active', docCount: 1, updatedAt: 1 },
      { id: ID1, title: '归档计划', examDate: '2026-06-01', status: 'archived', docCount: 2, updatedAt: 2 },
      { id: ID2, title: '当前备考', examDate: '2026-06-20', status: 'active', docCount: 3, updatedAt: 3 },
      { id: ID2, title: '重复', examDate: '', status: 'active', docCount: 1, updatedAt: 4 },
    ],
  })
  assert.equal(broken, false)
  assert.equal(newer, false)
  assert.equal(index.list.length, 2)
  assert.equal(index.activeId, ID2)
})

test('salvageIndex extracts all unique UUIDs from truncated broken JSON', () => {
  const truncated = `{"version":1,"activeId":"${ID1}","list":[{"id":"${ID1}","title":"A"},{"id":"${ID2}","title":"B"},{"id":"${ID3.slice(0, 14)}`
  const found = salvageIndex(truncated)
  assert.deepEqual(found, [ID1, ID2])

  const withThird = `{"list":[{"id":"${ID1}"},{"id":"${ID2.toUpperCase()}"},{"id":"${ID3}"},{"id":"${ID1}"`
  assert.deepEqual(salvageIndex(withThird), [ID1, ID2, ID3])
})

test('serializePlan trims completed oldest stage tasks, ai.milestones, note in order and throws PLAN_TOO_LARGE if still oversized', () => {
  const makeBigPlan = (opts = {}) => ({
    version: 1,
    id: ID1,
    title: '极限体积测试',
    course: '数分',
    examDate: '2026-07-01',
    note: opts.note ?? '',
    dailyMinutes: 90,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    archivedAt: 0,
    docs: [{ docId: 'd1', title: '数学分析.pdf', role: 'main' }],
    milestones: opts.milestones ?? [],
    tasks: opts.tasks ?? [],
    daily: { day: '2026-06-01', done: [] },
    ai: opts.ai ?? null,
    revision: 1,
  })

  // ① 通过裁剪已完成最旧 stage 任务落回 64 KiB 以内
  const bigCompleted = Array.from({ length: 12 }, (_, i) => ({
    id: `done-${i}`,
    title: '完'.repeat(2000),
    kind: 'stage',
    milestoneId: '',
    docId: '',
    due: '',
    minutes: 30,
    done: true,
    doneAt: 100 + i,
    createdAt: 100 + i,
    source: 'user',
  }))
  const activeTask = {
    id: 'active-1',
    title: '未完成任务',
    kind: 'stage',
    milestoneId: '',
    docId: '',
    due: '',
    minutes: 30,
    done: false,
    doneAt: 0,
    createdAt: 50,
    source: 'user',
  }
  const plan1 = makeBigPlan({ tasks: [...bigCompleted, activeTask] })
  assert.ok(utf8Bytes(JSON.stringify(plan1)) > PLAN_LIMITS.valueBytes)
  const out1 = JSON.parse(serializePlan(plan1))
  assert.ok(utf8Bytes(JSON.stringify(out1)) <= PLAN_LIMITS.valueBytes)
  assert.ok(out1.tasks.some(t => t.id === 'active-1'))
  assert.equal(out1.tasks.some(t => t.id === 'done-0'), false)
  assert.ok(out1.tasks.some(t => t.id === 'done-11'))

  // ② 无已完成任务时，清空 ai.milestones 后落回 64 KiB
  const plan2 = makeBigPlan({
    note: '备'.repeat(18000),
    ai: {
      at: 1,
      inputHash: 'abc',
      model: 'm',
      summary: 's',
      milestones: Array.from({ length: 5 }, (_, i) => ({ title: '里'.repeat(2000) + i, due: '2026-06-20', docIds: ['d1'] })),
      actions: [],
    },
  })
  assert.ok(utf8Bytes(JSON.stringify(plan2)) > PLAN_LIMITS.valueBytes)
  const out2 = JSON.parse(serializePlan(plan2))
  assert.ok(utf8Bytes(JSON.stringify(out2)) <= PLAN_LIMITS.valueBytes)
  assert.deepEqual(out2.ai.milestones, [])
  assert.equal(out2.note.length, 18000)

  // ③ 无已完成任务与 ai.milestones，仅靠 note 截半落回 64 KiB
  const plan3 = makeBigPlan({ note: '注'.repeat(26000) }) // 78 KiB -> 截半 39 KiB
  assert.ok(utf8Bytes(JSON.stringify(plan3)) > PLAN_LIMITS.valueBytes)
  const out3 = JSON.parse(serializePlan(plan3))
  assert.ok(utf8Bytes(JSON.stringify(out3)) <= PLAN_LIMITS.valueBytes)
  assert.equal(out3.note.length, 13000)

  // ④ 截半后仍超 64 KiB → 抛 PlanError('PLAN_TOO_LARGE')
  const plan4 = makeBigPlan({ note: '超'.repeat(50000) }) // 150 KiB -> 截半 75 KiB 仍超
  assert.throws(
    () => serializePlan(plan4),
    err => err instanceof PlanError && err.code === 'PLAN_TOO_LARGE',
  )
})

test('localDay uses local calendar date at 00:30 local time (never UTC shift)', () => {
  const localHalfPastMidnight = new Date(2026, 5, 15, 0, 30, 0).getTime()
  assert.equal(localDay(localHalfPastMidnight), '2026-06-15')
})

test('normalizePlanUiPrefs：aiEffort 白名单与缺省', () => {
  assert.deepEqual(normalizePlanUiPrefs(null), { version: 1, collapsed: {}, lastTab: 'today', aiEffort: null })
  assert.deepEqual(normalizePlanUiPrefs({}), { version: 1, collapsed: {}, lastTab: 'today', aiEffort: null })
  assert.equal(normalizePlanUiPrefs({ aiEffort: 'high' }).aiEffort, 'high')
  assert.equal(normalizePlanUiPrefs({ aiEffort: '' }).aiEffort, '')
  for (const bad of ['HIGH', 'turbo', 123, 'x'.repeat(50)]) {
    assert.equal(normalizePlanUiPrefs({ aiEffort: bad }).aiEffort, null)
  }
  const prefs = normalizePlanUiPrefs({
    lastTab: 'invalid',
    collapsed: { ok: true, badVal: 'yes', ['k'.repeat(41)]: true, ['k'.repeat(40)]: false },
    aiEffort: 'low',
  })
  assert.equal(prefs.lastTab, 'today')
  assert.deepEqual(prefs.collapsed, { ok: true, ['k'.repeat(40)]: false })
  assert.equal(prefs.aiEffort, 'low')
  assert.equal(normalizePlanUiPrefs({ lastTab: 'weak' }).lastTab, 'weak')
})

test("normalizePlan：ai.effort 合法保留，旧数据与未知值读作 ''", () => {
  const base = effort => ({
    version: 1,
    id: ID1,
    title: '高数',
    docs: [{ docId: 'd1', title: '高数.pdf', role: 'main' }],
    ai: {
      at: 1000,
      inputHash: 'hash1',
      model: 'gpt-5.4',
      ...(effort === undefined ? {} : { effort }),
      summary: '今日重点复习极限。',
      milestones: [],
      actions: [],
    },
  })

  const kept = normalizePlan(base('xhigh'), ID1)
  assert.equal(kept.plan.ai.effort, 'xhigh')
  const roundTripped = normalizePlan(serializePlan(kept.plan), ID1)
  assert.equal(roundTripped.plan.ai.effort, 'xhigh')

  const legacy = normalizePlan(base(undefined), ID1)
  assert.equal(legacy.plan.ai.effort, '')

  const unknown = normalizePlan(base('turbo'), ID1)
  assert.equal(unknown.plan.ai.effort, '')
})
