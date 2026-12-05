import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPlanStore } from '../../src/plan/storage.ts'
import { createPlanState } from '../../src/plan/state.ts'
import { PLAN_KEYS } from '../../src/plan/types.ts'
import { EXAM_KEYS } from '../../src/exam/types.ts'

const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'

function createHarness(opts = {}) {
  const kv = new Map(opts.initialKv || [])
  const ops = []
  let now = opts.now ?? new Date(2026, 5, 10, 9, 0, 0).getTime()
  const ids = [...(opts.uuids || [ID1, ID2, ID3, '44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555'])]
  let idIdx = 0

  const store = createPlanStore({
    async getSetting(key) { return kv.has(key) ? kv.get(key) : null },
    async setSetting(key, value) { ops.push({ op: 'set', key, value }); kv.set(key, value) },
    async deleteSetting(key) { ops.push({ op: 'del', key }); kv.delete(key) },
  })

  let docs = opts.docs || [
    { id: 'doc-1', name: '高等数学.pdf', kind: 'pdf', page: 12, pageCount: 200, progress: 0.35, lastOpenedAt: now - 86_400_000 },
  ]

  const planState = createPlanState({
    store,
    sources: {
      documents: () => docs,
      loadMemory: opts.loadMemory || (async () => ({ memory: null, newer: false })),
      getSetting: async key => (kv.has(key) ? kv.get(key) : null),
    },
    now: () => now,
    uuid: () => ids[idIdx++] || `00000000-0000-4000-8000-${String(idIdx).padStart(12, '0')}`,
    ocrEnabled: () => false,
  })

  return {
    kv,
    ops,
    store,
    planState,
    setNow(ms) { now = ms },
    setDocs(next) { docs = next },
  }
}

test('state load transitions: empty / newer / broken / salvage recovery', async () => {
  // empty
  const h1 = createHarness()
  await h1.planState.load()
  assert.equal(h1.planState.state.view, 'empty')

  // newer
  const h2 = createHarness({
    initialKv: [[PLAN_KEYS.index, JSON.stringify({ version: 2, activeId: ID1, list: [] })]],
  })
  await h2.planState.load()
  assert.equal(h2.planState.state.view, 'newer')
  assert.equal(h2.planState.state.readonly, true)
  assert.equal(h2.ops.length, 0)

  // broken (nothing salvageable) -> stash broken -> resetAfterBroken keeps .broken
  const h3 = createHarness({
    initialKv: [[PLAN_KEYS.index, '{corrupt without uuid']],
  })
  await h3.planState.load()
  assert.equal(h3.planState.state.view, 'broken')
  assert.equal(h3.kv.get(PLAN_KEYS.brokenIndex), '{corrupt without uuid')
  await h3.planState.resetAfterBroken()
  assert.equal(h3.planState.state.view, 'empty')
  assert.equal(h3.kv.get(PLAN_KEYS.brokenIndex), '{corrupt without uuid')

  // salvage recovery: broken index containing valid plan UUID rebuilds index automatically
  const savedPlan = {
    version: 1, id: ID1, title: '被挽救的计划', course: '高数', examDate: '2026-06-25',
    note: '', dailyMinutes: 90, status: 'active', createdAt: 1, updatedAt: 1, archivedAt: 0,
    docs: [{ docId: 'doc-1', title: '高等数学.pdf', role: 'main' }],
    milestones: [], tasks: [], daily: { day: '2026-06-10', done: [] }, ai: null, revision: 1,
  }
  const h4 = createHarness({
    initialKv: [
      [PLAN_KEYS.index, `{"version":1,"list":[{"id":"${ID1}","title":"trunc`],
      [PLAN_KEYS.plan(ID1), JSON.stringify(savedPlan)],
    ],
  })
  await h4.planState.load()
  assert.equal(h4.planState.state.view, 'ready')
  assert.equal(h4.planState.state.plan?.id, ID1)
  assert.equal(h4.planState.state.plan?.title, '被挽救的计划')
})

test('createPlan writes plan & index; deletePlan writes index BEFORE deleting plan key; archive switches activeId', async () => {
  const h = createHarness()
  await h.planState.load()

  const p1 = await h.planState.createPlan({
    title: '高数期末',
    course: '高等数学',
    examDate: '2026-06-20',
    docs: [{ docId: 'doc-1', title: '高等数学.pdf', role: 'main' }],
  })
  assert.ok(p1)
  assert.equal(h.planState.state.view, 'ready')
  assert.equal(h.planState.state.index.activeId, p1.id)
  assert.ok(h.kv.has(PLAN_KEYS.plan(p1.id)))
  assert.ok(h.kv.has(PLAN_KEYS.index))

  const p2 = await h.planState.createPlan({ title: '线代期末', examDate: '2026-06-28' })
  assert.ok(p2)
  assert.equal(h.planState.state.index.activeId, p2.id)

  // 归档当前计划 p2 -> activeId 自动切回 p1
  await h.planState.archivePlan(p2.id)
  assert.equal(h.planState.state.index.activeId, p1.id)
  assert.equal(h.planState.state.plan?.id, p1.id)

  // 删除 p1：先写 index，再删 plan.v1.p.<id>
  const opsBeforeDelete = h.ops.length
  await h.planState.deletePlan(p1.id)
  const deleteOps = h.ops.slice(opsBeforeDelete)
  const idxWriteAt = deleteOps.findIndex(o => o.op === 'set' && o.key === PLAN_KEYS.index)
  const planDelAt = deleteOps.findIndex(o => o.op === 'del' && o.key === PLAN_KEYS.plan(p1.id))
  assert.ok(idxWriteAt >= 0, 'index must be updated on delete')
  assert.ok(planDelAt > idxWriteAt, 'plan key must be deleted AFTER index is saved')
  assert.equal(h.planState.state.view, 'empty') // 只剩归档计划且未显示归档
})

test('daily tasks reset across midnight while stage tasks stay done', async () => {
  const h = createHarness()
  await h.planState.load()
  await h.planState.createPlan({ title: '每日复位测试', examDate: '2026-06-25' })

  await h.planState.addTask({ title: '背公式', kind: 'daily', minutes: 15 })
  await h.planState.addTask({ title: '刷完第三章', kind: 'stage', minutes: 60 })
  const dailyTask = h.planState.state.plan.tasks.find(t => t.kind === 'daily')
  const stageTask = h.planState.state.plan.tasks.find(t => t.kind === 'stage')

  await h.planState.toggleTask(dailyTask.id)
  await h.planState.toggleTask(stageTask.id)
  assert.equal(h.planState.isDailyDone(dailyTask.id), true)
  assert.equal(h.planState.state.plan.tasks.find(t => t.id === stageTask.id).done, true)

  // 推进时钟到次日 00:15
  h.setNow(new Date(2026, 5, 11, 0, 15, 0).getTime())
  await h.planState.refreshSnapshot('day-change', { immediate: true })
  assert.equal(h.planState.isDailyDone(dailyTask.id), false)
  assert.equal(h.planState.state.snapshot.todayTasks.done, 0)
  assert.equal(h.planState.state.plan.tasks.find(t => t.id === stageTask.id).done, true)
})

test('refreshSnapshot epoch drops stale slow result and NEVER writes to exam.v1.* or memory.v1.*', async () => {
  let resolveSlow
  let call = 0
  const h = createHarness({
    initialKv: [
      [EXAM_KEYS.index, '{broken exam index'], // 故意损坏：只读不写回
      ['memory.v1.doc.doc-1', '{"version":1}'],
    ],
    loadMemory: async () => {
      call++
      if (call === 2) {
        // 第二次刷新故意挂起，等第三次刷新完成后再返回旧数据
        await new Promise(resolve => { resolveSlow = resolve })
        return {
          newer: false,
          memory: {
            version: 1, docId: 'doc-1', title: '旧', createdAt: 1, updatedAt: 1, summarizedAt: 1,
            onboarding: { docLevel: 1, fieldLevel: 1, goal: '过期的目标', preference: '', note: '', answeredAt: 1, source: 'import' },
            summary: '',
            profile: { goals: [], level: '', interests: [], strengths: [], weaknesses: [], misconceptions: [], preferences: [] },
            questions: [],
            reading: { page: 1, pageCount: 200, progress: 0.1, maxProgress: 0.1, sessions: 1, firstOpenedAt: 1, lastOpenedAt: 1, activeDays: 1, lastDay: '', questions: 0 },
            evidence: [], pending: [], dirty: false, dirtyAt: 0,
            manual: { locked: {}, pinned: {}, suppressed: [] },
            status: { state: 'idle', error: '', failedAt: 0, failures: 0, nextRetryAt: 0 },
            revision: 1,
          },
        }
      }
      return {
        newer: false,
        memory: {
          version: 1, docId: 'doc-1', title: '新', createdAt: 1, updatedAt: 1, summarizedAt: 1,
          onboarding: { docLevel: 2, fieldLevel: 2, goal: '最新的目标', preference: '', note: '', answeredAt: 1, source: 'import' },
          summary: '',
          profile: { goals: [], level: '', interests: [], strengths: [], weaknesses: [], misconceptions: [], preferences: [] },
          questions: [],
          reading: { page: 50, pageCount: 200, progress: 0.4, maxProgress: 0.5, sessions: 2, firstOpenedAt: 1, lastOpenedAt: 1, activeDays: 2, lastDay: '', questions: 0 },
          evidence: [], pending: [], dirty: false, dirtyAt: 0,
          manual: { locked: {}, pinned: {}, suppressed: [] },
          status: { state: 'idle', error: '', failedAt: 0, failures: 0, nextRetryAt: 0 },
          revision: 2,
        },
      }
    },
  })

  await h.planState.load()
  await h.planState.createPlan({
    title: '竞态与只读测试',
    examDate: '2026-06-20',
    docs: [{ docId: 'doc-1', title: '高等数学.pdf', role: 'main' }],
  })

  const slowRun = h.planState.refreshSnapshot('slow', { immediate: true })
  const fastRun = h.planState.refreshSnapshot('fast', { immediate: true })
  await fastRun
  assert.equal(h.planState.state.snapshot.docs[0].goal, '最新的目标')

  resolveSlow()
  await slowRun
  // 慢请求返回后不得覆盖更新的快照
  assert.equal(h.planState.state.snapshot.docs[0].goal, '最新的目标')

  // 绝不对 exam.v1.* 或 memory.v1.* 调用 setSetting
  const forbiddenWrites = h.ops.filter(o => o.key.startsWith('exam.v1.') || o.key.startsWith('memory.v1.'))
  assert.equal(forbiddenWrites.length, 0)
})

test('edits during freeze set saving = frozen and perform zero writes', async () => {
  const h = createHarness()
  await h.planState.load()
  await h.planState.createPlan({ title: '冻结前计划', examDate: '2026-06-20' })

  await h.planState.freeze()
  const writesBefore = h.ops.length
  const ok = await h.planState.updatePlan({ title: '冻结期间改动' })
  assert.equal(ok, false)
  assert.equal(h.planState.state.saving, 'frozen')
  assert.equal(h.ops.length, writesBefore)
  assert.equal(h.planState.state.plan?.title, '冻结前计划')

  h.planState.unfreeze()
  assert.equal(h.planState.state.saving, 'idle')
  const okAfter = await h.planState.updatePlan({ title: '解冻后改动' })
  assert.equal(okAfter, true)
  assert.equal(h.planState.state.plan?.title, '解冻后改动')
})
