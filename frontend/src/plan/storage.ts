/**
 * 学习规划存储层：每键一条串行写链（排队未开始时 latest-wins 合并）、
 * 64 KiB 单值守卫、备份恢复冻结（freeze 等待在途写入并拦截新写）、损坏原文保底。
 *
 * 依赖全部通过 deps 注入，不 import sdk，可在 Node 单测直接运行。
 */

import type { Plan, PlanIndex } from './types.ts'
import { PLAN_KEYS } from './types.ts'
import {
  emptyPlanIndex, normalizePlan, normalizePlanIndex,
  serializePlan, serializePlanIndex, truncateBrokenRaw,
} from './normalize.ts'

export type PlanStorageDeps = {
  getSetting(key: string): Promise<string | null>
  setSetting(key: string, value: string): Promise<void>
  deleteSetting(key: string): Promise<void>
  reportFailure?: (key: string, error: unknown, retry?: () => Promise<void>) => void
  clearFailure?: (key: string) => void
}

export type WriteResult = { skipped: boolean }

type QueueOp = { kind: 'set'; value: string } | { kind: 'delete' }
type Waiter = { resolve: (res: WriteResult) => void; reject: (err: unknown) => void }
type PendingEntry = { op: QueueOp; waiters: Waiter[] }

export function createPlanStore(deps: PlanStorageDeps) {
  let isFrozen = false
  const pending = new Map<string, PendingEntry>()
  const running = new Map<string, Promise<void>>()

  function resolveWaiters(waiters: Waiter[], result: WriteResult) {
    for (const w of waiters) w.resolve(result)
  }

  function rejectWaiters(waiters: Waiter[], error: unknown) {
    for (const w of waiters) w.reject(error)
  }

  function startDrain(key: string): void {
    if (running.has(key)) return
    const task = (async () => {
      // 等一个微任务，让同 tick 内对同一个键的连续多次保存合并成最后一次
      await Promise.resolve()
      while (true) {
        const next = pending.get(key)
        if (!next) break
        pending.delete(key)
        if (isFrozen) {
          resolveWaiters(next.waiters, { skipped: true })
          continue
        }
        try {
          if (next.op.kind === 'set') await deps.setSetting(key, next.op.value)
          else await deps.deleteSetting(key)
          deps.clearFailure?.(key)
          resolveWaiters(next.waiters, { skipped: false })
        } catch (error) {
          const retryOp = next.op
          deps.reportFailure?.(key, error, async () => {
            await enqueue(key, retryOp)
          })
          rejectWaiters(next.waiters, error)
        }
      }
    })().finally(() => {
      if (running.get(key) === task) running.delete(key)
      if (pending.has(key)) startDrain(key)
    })
    running.set(key, task)
  }

  function enqueue(key: string, op: QueueOp): Promise<WriteResult> {
    if (isFrozen) return Promise.resolve({ skipped: true })
    return new Promise<WriteResult>((resolve, reject) => {
      const existing = pending.get(key)
      if (existing) {
        existing.op = op
        existing.waiters.push({ resolve, reject })
      } else {
        pending.set(key, { op, waiters: [{ resolve, reject }] })
      }
      startDrain(key)
    })
  }

  async function loadIndex(): Promise<{ index: PlanIndex; broken: boolean; newer: boolean; raw: string | null }> {
    const raw = await deps.getSetting(PLAN_KEYS.index)
    if (raw === null || raw === '') {
      return { index: emptyPlanIndex(), broken: false, newer: false, raw }
    }
    const normalized = normalizePlanIndex(raw)
    return { ...normalized, raw }
  }

  async function loadPlan(id: string): Promise<{ plan: Plan | null; broken: boolean; newer: boolean; raw: string | null }> {
    const raw = await deps.getSetting(PLAN_KEYS.plan(id))
    if (raw === null || raw === '') {
      return { plan: null, broken: false, newer: false, raw }
    }
    const normalized = normalizePlan(raw, id)
    if (normalized.newer) return { plan: null, broken: false, newer: true, raw }
    if (normalized.broken) return { plan: null, broken: true, newer: false, raw }
    return { plan: normalized.plan, broken: false, newer: false, raw }
  }

  async function saveIndex(index: PlanIndex): Promise<WriteResult> {
    if (isFrozen) return { skipped: true }
    const serialized = serializePlanIndex(index)
    return enqueue(PLAN_KEYS.index, { kind: 'set', value: serialized })
  }

  async function savePlan(plan: Plan): Promise<WriteResult> {
    if (isFrozen) return { skipped: true }
    const serialized = serializePlan(plan)
    return enqueue(PLAN_KEYS.plan(plan.id), { kind: 'set', value: serialized })
  }

  async function removePlan(id: string): Promise<WriteResult> {
    if (isFrozen) return { skipped: true }
    return enqueue(PLAN_KEYS.plan(id), { kind: 'delete' })
  }

  /** 保存损坏原文；若目标 .broken 键已存在则不覆盖。 */
  async function stashBroken(key: string, raw: string): Promise<WriteResult> {
    if (isFrozen) return { skipped: true }
    const existing = await deps.getSetting(key)
    if (existing !== null) return { skipped: true }
    const safe = truncateBrokenRaw(raw)
    return enqueue(key, { kind: 'set', value: safe })
  }

  async function flush(): Promise<void> {
    while (running.size > 0 || pending.size > 0) {
      for (const key of pending.keys()) startDrain(key)
      await Promise.allSettled([...running.values()])
    }
  }

  async function freeze(): Promise<void> {
    isFrozen = true
    // 丢弃尚未开始执行的排队写（resolve 为 skipped），同时等待所有已在途的写完成
    for (const [key, entry] of pending.entries()) {
      pending.delete(key)
      resolveWaiters(entry.waiters, { skipped: true })
    }
    while (running.size > 0) {
      await Promise.allSettled([...running.values()])
    }
  }

  function unfreeze(): void {
    isFrozen = false
  }

  function frozen(): boolean {
    return isFrozen
  }

  return {
    loadIndex,
    loadPlan,
    saveIndex,
    savePlan,
    removePlan,
    stashBroken,
    flush,
    freeze,
    unfreeze,
    frozen,
  }
}

export type PlanStore = ReturnType<typeof createPlanStore>
