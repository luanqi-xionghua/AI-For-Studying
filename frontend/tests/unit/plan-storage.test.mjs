import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPlanStore } from '../../src/plan/storage.ts'
import { emptyPlan } from '../../src/plan/normalize.ts'
import { PLAN_KEYS } from '../../src/plan/types.ts'

const ID = '11111111-1111-4111-8111-111111111111'

function createMemDeps(overrides = {}) {
  const map = new Map()
  const writes = []
  const deletes = []
  const failures = []
  const cleared = []
  const deps = {
    async getSetting(key) { return map.has(key) ? map.get(key) : null },
    async setSetting(key, value) { writes.push({ key, value }); map.set(key, value) },
    async deleteSetting(key) { deletes.push(key); map.delete(key) },
    reportFailure(key, error) { failures.push({ key, error }) },
    clearFailure(key) { cleared.push(key) },
    ...overrides,
  }
  return { map, writes, deletes, failures, cleared, deps }
}

test('storage coalesces 3 back-to-back saves on the same key into a single latest write', async () => {
  const { writes, deps } = createMemDeps()
  const store = createPlanStore(deps)
  const p1 = { ...emptyPlan(ID), title: '第一版', revision: 1 }
  const p2 = { ...emptyPlan(ID), title: '第二版', revision: 2 }
  const p3 = { ...emptyPlan(ID), title: '第三版', revision: 3 }

  const results = await Promise.all([
    store.savePlan(p1),
    store.savePlan(p2),
    store.savePlan(p3),
  ])
  assert.deepEqual(results, [{ skipped: false }, { skipped: false }, { skipped: false }])
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(writes[0].value).title, '第三版')
})

test('storage freeze waits for in-flight write, skips new writes, and unfreeze resumes', async () => {
  let releaseFirst
  const firstStarted = new Promise(resolve => { releaseFirst = resolve })
  let finishFirst
  const firstGate = new Promise(resolve => { finishFirst = resolve })
  let callCount = 0

  const { map, deps } = createMemDeps({
    async setSetting(key, value) {
      callCount++
      if (callCount === 1) {
        releaseFirst()
        await firstGate
      }
      map.set(key, value)
    },
  })
  const store = createPlanStore(deps)

  const inFlight = store.savePlan({ ...emptyPlan(ID), title: '在途写入' })
  await firstStarted

  let freezeResolved = false
  const freezing = store.freeze().then(() => { freezeResolved = true })

  // 冻结后立即拒绝新写入
  const skipped = await store.savePlan({ ...emptyPlan(ID), title: '冻结期间写入' })
  assert.deepEqual(skipped, { skipped: true })
  assert.equal(store.frozen(), true)
  assert.equal(freezeResolved, false)

  // 放行在途写，freeze 随后完成
  finishFirst()
  await inFlight
  await freezing
  assert.equal(freezeResolved, true)
  assert.equal(JSON.parse(map.get(PLAN_KEYS.plan(ID))).title, '在途写入')

  // 解冻后恢复写入
  store.unfreeze()
  assert.equal(store.frozen(), false)
  const after = await store.savePlan({ ...emptyPlan(ID), title: '解冻后写入' })
  assert.deepEqual(after, { skipped: false })
  assert.equal(JSON.parse(map.get(PLAN_KEYS.plan(ID))).title, '解冻后写入')
})

test('storage reports failure on setSetting error and clears it on next success', async () => {
  let shouldFail = true
  const { failures, cleared, map, deps } = createMemDeps({
    async setSetting(key, value) {
      if (shouldFail) throw new Error('disk full')
      map.set(key, value)
    },
  })
  const store = createPlanStore(deps)

  await assert.rejects(() => store.savePlan({ ...emptyPlan(ID), title: 'A' }), /disk full/)
  assert.equal(failures.length, 1)
  assert.equal(failures[0].key, PLAN_KEYS.plan(ID))
  assert.equal(cleared.length, 0)

  shouldFail = false
  await store.savePlan({ ...emptyPlan(ID), title: 'B' })
  assert.deepEqual(cleared, [PLAN_KEYS.plan(ID)])
})

test('stashBroken never overwrites an existing .broken key, and loadIndex never calls setSetting', async () => {
  const { map, writes, deps } = createMemDeps()
  map.set(PLAN_KEYS.index, '{corrupt json')
  const store = createPlanStore(deps)

  const loaded = await store.loadIndex()
  assert.equal(loaded.broken, true)
  assert.equal(writes.length, 0)

  await store.stashBroken(PLAN_KEYS.brokenIndex, '{first corrupt')
  assert.equal(map.get(PLAN_KEYS.brokenIndex), '{first corrupt')

  const second = await store.stashBroken(PLAN_KEYS.brokenIndex, '{second corrupt')
  assert.deepEqual(second, { skipped: true })
  assert.equal(map.get(PLAN_KEYS.brokenIndex), '{first corrupt')
})
