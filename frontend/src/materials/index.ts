/** 资料检索的默认实例：把真实 client、AI 改写/重排和 localStorage 接上。 */

import { loadAiSettings, memorySettings, memoryModelOf } from '../ai/settings.mjs'
import { discoverTimeouts, rerankAvailability } from '../ai/materials.ts'
import { materialsClient } from './client.ts'
import { createMaterialsState } from './state.ts'

const complete = (options: any) =>
  import('../ai/complete.ts').then(module => module.complete(options))

/** 资料检索的 AI 辅助用「记忆管理与AI辅助资料排序」那一行；每次现读，设置改了立即生效。 */
const discoverSettings = () => memorySettings(loadAiSettings())
/** 「模型默认」先换算成该模型的默认档位再分档（DeepSeek 的默认是高思考）。 */
const timeouts = () => {
  const settings: any = discoverSettings()
  return discoverTimeouts(String(settings.effort || memoryModelOf(settings.preset)?.defaultEffort || ''))
}

export const materials = createMaterialsState({
  client: materialsClient,
  // 改写查询：口语 → 「规范课程名 + 资料类型」；失败就用原话
  rewrite: async (input, signal) => {
    const { rewriteQuery } = await import('../ai/materials.ts')
    return rewriteQuery(input, { signal, complete, timeoutMs: timeouts().rewrite })
  },
  // 在已召回的候选里重排并写一句理由；模型不生成链接
  rerank: async (input, signal) => {
    const { rerankMaterials } = await import('../ai/materials.ts')
    return rerankMaterials(input, { signal, complete, timeoutMs: timeouts().rerank })
  },
  rerankAvailable: () => rerankAvailability(discoverSettings()),
  storage: typeof localStorage === 'undefined' ? null : localStorage,
  now: () => Date.now(),
})

export const materialsSyncing = () => materials.state.sync.running
