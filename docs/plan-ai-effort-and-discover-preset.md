# 学习规划思考强度 · 去除规划时限 · 资料检索改用记忆管理预设 —— 改造方案与施工清单

> 状态：**方案阶段（未改任何代码）**。基线：`main @ 377e40c`（v1.4.0），`npm.cmd --prefix frontend test` 实测 **751/751**。
> 本文所有行号均按 2026-12-06 的仓库实读核对；施工时如行号漂移，以文中给出的函数名 / 代码片段为准。

---

## 1. 改动总览与架构决策

### 1.0 核对结论：与需求描述的偏差和隐藏影响（施工前必读）

| # | 发现 | 位置 | 对方案的影响 |
|---|---|---|---|
| 1 | `rerankTimeoutMs` 实际是 **15 000 ms**，不是 20 秒；`rewriteTimeoutMs` 是 8 000 ms | `frontend/src/materials/types.ts:56`、`:61` | 超时评估按真实值做（见 D3-4） |
| 2 | `ai/plan.ts:17` 确实 `import { rerankAvailability } from './materials.ts'`，且 `available()`（L240–247）直接复用它 | `frontend/src/ai/plan.ts` | 必须先拆分，否则资料检索改判记忆预设后会**误伤学习规划**（D3-1） |
| 3 | `complete.ts` 不能在 Node 单测里直接 import（`import { fastModel } from './predict'` 无扩展名，另有 `./workspace`、`./usage` 重依赖），现有测试只做源码字符串检查 | `frontend/src/ai/complete.ts:6-8` | 路由逻辑要抽成 `ai/settings.mjs` 里的纯函数 `oneShotSettings()`，才能写行为级单测 |
| 4 | 资料检索原来走 `fastModel()`：deepseek → `deepseek-flash`/`none`，openai → `gpt-5.4-mini`/`none`，anthropic → `claude-haiku-5-5`/`low`，自定义接口 → 阅读助手原模型/`''` | `frontend/src/ai/predict.ts:23-29` | 改成记忆预设后，老用户（记忆预设默认沿用阅读助手预设、强度取推荐值）资料检索会**变慢、变贵**，需在文档写明 |
| 5 | **DeepSeek Flash / V4 Pro 的 `defaultEffort` 是 `'high'`**：强度选「模型默认」时实际是高思考 | `frontend/src/ai/providers.mjs:8-9` | 资料检索超时分档时，`''` 要先换算成模型的 `defaultEffort` 再分档 |
| 6 | 查询改写会**挡住搜索**：`submit()` 里先 `await rewriteForSearch()` 再 `client.search()` | `frontend/src/materials/state.ts:436`、`:465-480` | 改写超时直接加在搜索等待时间上，封顶要短；重排在结果出来后才跑，可以放宽 |
| 7 | `preset-row` 上的 `data-uses` 记的是**用途 key**（`assistant translate explain memory`），不是中文标签 | `AiSettings.vue:83`、`:392`；`tests/sim/presets-ui.spec.ts:57` | 改名**不改 key**，`data-uses` 保持原值；需求里「preset-row 使用标注」无需也不应改动（改了会打断 sim 测试和脚本定位） |
| 8 | 设置页有 4 处**写死**的用途名，不随 `TASKS.label` 变化：L317（新建首个预设的状态提示）、L340（删光预设的提示）、L388、L390（说明文字） | `AiSettings.vue` | 必须手动改；L317 同时被 `tests/sim/presets-ui.spec.ts:58` 断言（sim 不在 `npm test` 内，但要同步） |
| 9 | `loadPlanUiPrefs()` / `savePlanUiPrefs()` 已存在但**全仓没有调用方**；`savePlanUiPrefs` 只白名单写 `version/collapsed/lastTab` | `frontend/src/plan/index.ts:72-103` | 新字段 `aiEffort` 必须加进读写白名单，否则任何一次保存都会把它抹掉；另 HANDOFF 对该键的描述「当前选中计划与筛选偏好」与代码不符，一并更正 |
| 10 | `plan.ai` 落盘后由 `normalizeAiResult()` **白名单重建**（只留 `at/inputHash/model/summary/milestones/actions`） | `frontend/src/plan/normalize.ts:260-292` | 新增 `effort` 字段必须同步加入归一化，否则重启后丢失，导致复用判定失效 |
| 11 | `aiOutputChars`（6000）只统计正文 `onDelta`，**不统计推理内容**（`complete` 的 `onReasoning` 学习规划没传） | `ai/plan.ts:284-289`、`complete.ts:41` | 高思考强度不会因推理过长触发「模型输出过长」，可原样保留 |
| 12 | 底层唯一时限：`harness.py:178` `asyncio.timeout(600)`；超时抛的是 `TimeoutError`（非 `ValueError`），前端收到的错误文字是「DeepSeek Harness 超时或连接已中断」（L234-236）；`harness/runtime.mjs` 内无额外超时 | `backend/runtime/harness.py` | 去掉 60 秒后，单次规划最长约 10 分钟，超时会静默回退本地建议并显示该原因；后端不改 |
| 13 | 输入栏换强度（`AiPane.vue:524` `saveModelChoice`）**不会**递增 `settingsVersion`，只有关闭设置窗口 / 保存 AI 设置才递增 | `App.vue:1769`、`:2175` | 学习规划页的强度下拉框不能只靠 `settingsVersion` 刷新：挂载、页面重新可见、点「生成」时都要现读 |
| 14 | 记忆总结单次请求超时 `REQUEST_TIMEOUT_MS = 90_000`（同一个预设、同一个模型） | `frontend/src/memory/scheduler.ts:13` | 资料检索重排的高档超时取 90 秒，与记忆总结一致 |
| 15 | `MEMORY_FALLBACK_EFFORTS` 只有 `none/low/medium/high/xhigh`（没有 `minimal/max/ultra`） | `ai/settings.mjs:29` | 自定义接口的学习规划档位与记忆管理、输入栏后备档位一致，不额外扩充 |
| 16 | 记忆页的提示常量 `NO_MEMORY_PRESET_MESSAGE` 写着「为「记忆管理」选择一个预设」，指向的正是被改名的那一行 | `frontend/src/memory/summarize.ts:9` | 只改这一句里的行名；记忆页其他「记忆管理」字样是页面名，保持不动 |
| 17 | 资料检索的重排缓存键 `rerankKey()` 只含查询与候选 id，不含模型/强度 | `materials/state.ts:349-351` | 会话内换了第四行预设后，同一查询可能命中旧排序（内存缓存、最多 20 条、重启即清）。影响很小，**本次不改**，在 HANDOFF 记为已知行为 |

### 1.1 改动总览

| 需求 | 核心改动 | 主要文件 |
|---|---|---|
| ① 「阅读助手」→「阅读助手与学习规划」 | `TASKS[0].label/aria`、写死文案、底部说明；key 不变 | `components/settings/AiSettings.vue` |
| ② 学习规划自选思考强度 | 强度存 `localStorage['kaizhi.plan.ui.v1'].aiEffort`；`complete({kind:'plan', effort})` 透传；结果记 `plan.ai.effort`；复用与冷却按强度区分；红框位置加下拉框 | `ai/settings.mjs`、`ai/complete.ts`、`ai/plan.ts`、`plan/{types,normalize,state,index}.ts`、`components/plan/{PlanToday,PlanPage}.vue` |
| ③ 去掉学习规划 60 秒时限 | 删除计时器与 `Promise.race`；删 `PLAN_LIMITS.aiTimeoutMs`；保留 6000 字上限与 60 秒冷却；后端 600 秒兜底不动 | `ai/plan.ts`、`plan/types.ts` |
| ④ 资料检索改用记忆管理预设 | `complete` 的 `discover` 走 `memorySettings()`、照用其模型与强度；去掉 `fast: true`；可用性按记忆预设判定；超时按强度分档；第四行改名「记忆管理与AI辅助资料排序」 | `ai/settings.mjs`、`ai/complete.ts`、`ai/materials.ts`、`materials/index.ts`、`components/materials/MaterialsPage.vue`、`AiSettings.vue`、`memory/summarize.ts` |

数据流（改造后）：

```
设置 → AI → 各处默认预设
 ├─ 第 1 行「阅读助手与学习规划」(assistantPreset，强度在输入栏选并记在预设上)
 │     ├─ 阅读助手 / 对话 / btw / compress（不变）
 │     └─ 学习规划 complete({kind:'plan', effort})
 │            effort ← planEffortChoice(settings, localStorage['kaizhi.plan.ui.v1'].aiEffort)
 │                      aiEffort 为 null → 沿用第 1 行预设的强度（= 改造前行为）
 └─ 第 4 行「记忆管理与AI辅助资料排序」(memoryPreset + memoryEffort)
       ├─ 记忆总结 memory/summarize.ts（不变）
       └─ 资料检索 complete({kind:'discover'}) → oneShotSettings('discover') = memorySettings()
              改写 rewriteQuery / 重排 rerankMaterials：不带 fast、不带 effort，由 complete 照用第 4 行
```

### 1.2 决策 D1：学习规划思考强度的归属与持久化（需求 2）

**结论：强度独立存在 `localStorage['kaizhi.plan.ui.v1']` 的新字段 `aiEffort`（`string | null`），不写回 `assistantPreset.effort`；每次生成通过 `complete({ kind: 'plan', effort })` 透传覆盖。**

为什么不直接改 `assistantPreset.effort`：

1. **会串改别的功能**：顶层 `effort` 与阅读助手预设是同一份（`settings.mjs:14-15`、`:108`），阅读助手主对话、对话模式默认、`/btw`、`/compress` 都读它。在学习规划页选「高」会让阅读助手每次提问也变成高强度，用户无从察觉。
2. **预设被多处共用**：同一个预设可能同时是翻译 / 快速解释 / 记忆管理所选；`translationChoices` 还按预设记了翻译专属覆盖。改预设本身的强度会牵动这些语义（虽然翻译用自己的覆盖，但快速解释直接照用预设强度）。
3. **作用域正确**：学习规划强度是「这个设备上学习规划的偏好」，与 `kaizhi.plan.ui.v1`（设备本地 UI 偏好、不进文档库备份）语义一致；预设与该键都不随备份迁移，行为一致。
4. **零迁移**：旧用户没有 `aiEffort` → 读作 `null` → **沿用阅读助手预设上记着的强度**，与改造前完全一致（改造前 `complete` 对 `plan` 用的就是顶层 `settings.effort`，`complete.ts:33`）。

**档位推导**（新纯函数 `resolveEffort(preset, wanted)` / `planEffortChoice(main, chosen)`，放 `ai/settings.mjs`）：

- 可选档位 = `memoryEffortOptions(第 1 行预设)`（`settings.mjs:36-40`，原样复用）：
  - 已知模型 → `known.efforts`（例：DeepSeek Flash `none/low/high/max`；GPT-5.4 `none/low/medium/high/xhigh`；Kimi / Qwen 为空数组）；
  - 自定义接口 / 未知模型 → `MEMORY_FALLBACK_EFFORTS`（`none/low/medium/high/xhigh`）；
  - 没有预设 → `[]`。
- 下拉框首项**始终是 `''`「模型默认」**（不在 options 里，由模板固定渲染）。
- `wanted` = `aiEffort` 为字符串时用它；为 `null` 时用第 1 行预设的 `effort`（标记 `inherited: true`）。

**换预设 / 换模型后档位不支持时的回退**：

- 实际使用 `effort = ''`（模型默认），并标记 `degraded: true`；**不改写存储的 `aiEffort`**。
- 界面：下拉框显示「模型默认」，下方出现一行说明「已选的「很高」当前模型不支持，这次按「模型默认」生成；换回支持它的模型后会自动恢复。」（`aria-describedby` 关联）。
- 换回支持该档位的模型后，`degraded` 自动消失，恢复用户原选择——比「回落后写回」更优雅，也避免用户在不同预设间来回切换时丢失偏好。
- 不回落到 `known.defaultEffort` 的理由：`''` 正是下拉框里可见的「模型默认」，显示与行为一致；而 DeepSeek 的 `defaultEffort` 是 `high`，回落成「高」反而让人误以为用户选过高强度。

**红框位置 DOM**（`PlanToday.vue` 的 `.plan-ai-actions` 内、「生成 AI 规划 / 停止生成」按钮之前）：

```html
<div class="plan-ai-actions">
  <label v-if="effort" class="plan-ai-effort" :data-tip="effortTip">
    <span class="plan-ai-effort-text">思考强度</span>
    <select :value="effort.value" aria-label="学习规划的思考强度"
            :aria-describedby="effort.degraded ? 'plan-ai-effort-note' : undefined"
            :disabled="effortDisabled" @change="pickEffort">
      <option value="">{{ effort.names[''] }}</option>
      <option v-for="item in effort.options" :key="item.value" :value="item.value">{{ item.label }}</option>
    </select>
  </label>
  <button v-if="aiState.status === 'running'" …>停止生成</button>
  <button v-else …>生成 AI 规划</button>
  <button v-if="aiState.status === 'unavailable'" …>去配置模型</button>
</div>
```

- 无障碍：原生 `<select>`（键盘、读屏天然可用）；`aria-label="学习规划的思考强度"`（比可见文字「思考强度」更具体）；降级时 `aria-describedby` 指向说明行；生成中下拉框禁用，焦点不会丢。
- 禁用态（`effortDisabled`）：`readonly || frozen`、`aiState.status === 'running'`、`aiState.status === 'unavailable'`、没有预设、该模型无可选档位（`options.length === 0`，只剩「模型默认」）。
- 悬停提示 `data-tip`（沿用项目现有提示机制）：没预设 →「在设置中配置 AI 模型后可选」；无档位 →「这个模型没有可选的思考强度，按模型默认」；`inherited` →「未单独选择：沿用阅读助手在输入栏选的强度」；其他 →「只影响学习规划；思考强度越高越慢、消耗越多」。
- 窄屏：`.plan-ai-head` 本来就 `flex-wrap: wrap`；`.plan-ai-actions` 加 `flex-wrap: wrap; justify-content: flex-end`，≤ 560 px 时 `width: 100%; justify-content: space-between`，下拉框与按钮各占一侧、不溢出。
- 生成时间元信息：`生成于 12月6日 10:00 · deepseek-flash · 思考强度 高`（`ai.effort` 为空串时不显示，兼容旧结果）。

**`planInputHash` 与「已复用」的处理（明确结论）**：

- **不把强度塞进 `planInputHash`**：该哈希语义是「今日学习状态」（`plan/prompts.ts:96-123`），改它会让提示词输入与哈希含义混杂，也会改变 `plan-ai.test.mjs:104` 依赖的 `planInputHash(input)` 等式。
- 改为在 `PlanAiResult` 增加 `effort` 字段（生成时实际使用的强度，随 `plan.ai` 落盘），复用条件从「同 hash + 同一天」改为「**同 hash + 同一天 + 同强度**」。
  → 刚用「低」生成过、切「高」再点：`plan.ai.effort('low') !== 'high'`，**不复用，立刻重算**。
- **60 秒冷却按强度区分**：`state.ai` 新增 `lastEffort`（上次发起请求所用强度），冷却只拦「同一强度」的重复请求；换了强度不拦。若用户先被冷却挡住（按钮变灰）再改强度，`refreshAiAvailability()` 发现强度已变，把状态从 `cooldown` 复位为 `idle`，按钮立即可点。
- 旧结果（1.4.0 生成、无 `effort`）归一化为 `''`：若用户当前实际强度非空，升级后当天第一次点击会重算一次（仅限当天、仅一次），可接受并写入 HANDOFF。

### 1.3 决策 D2：去除学习规划时间上限（需求 3）

| 项 | 结论 | 理由 |
|---|---|---|
| `ai/plan.ts` 的 `timeoutPromise` / `Promise.race` / `timedOut` / `setTimer` / `clearTimer` / `timeoutMs` | **全部删除** | 不留可被误用的死参数；Node 测试用 `globalThis.setTimeout` 计数守护不回退 |
| `PLAN_LIMITS.aiTimeoutMs` | **删除**（`plan/types.ts:42`） | 不再有读者；全仓除 `ai/plan.ts:236` 外无引用（测试也无），留着会误导；新增断言防止回潮 |
| 「停止生成」/ 切页卸载 / 换计划 | 链路不变：`PlanPage` 卸载 `cancelAi()`（`PlanPage.vue:63`）、`openPlan()` 先 `cancelAi()`（`state.ts:214`）、`dispose()`（`state.ts:942`）→ `aiController.abort()` → `ai/plan.ts` 的 `onExternalAbort` → `inner.abort()` → `complete` 的 `signal` → `runHarness` 的 `cancel`（`harness.mjs:10`、`:26`）→ Python `ai_cancel`（`harness.py:258-263`）杀掉 worker | 原链路不依赖计时器；删计时器后仅保留 `inner` 控制器（6000 字超长仍需它中止） |
| `aiOutputChars: 6000` | **保留** | 只统计正文，不统计推理（见 1.0-#11），高强度不受影响；仍是防失控输出的唯一前端护栏 |
| `aiCooldownMs: 60_000` | **保留**，改为按强度区分 | 防连点 / 失败后反复重试；换强度属于显式意图，不拦 |
| 后端 `harness.py` 600 秒 | **保持不变** | ① 是全部 AI 任务共享的进程级兜底，防止服务商挂起连接导致 worker（并发上限 8）被长期占用；② 10 分钟足以覆盖高强度规划；③ 红线要求后端零改动。超过 600 秒时前端收到「DeepSeek Harness 超时或连接已中断」，状态机按失败走静默回退并显示原因 |
| 运行中提示 | 改为「正在根据你的进度与薄弱点生成建议…思考强度越高用时越长，可随时点「停止生成」。」 | 没有时限后要告诉用户可以主动停止 |

### 1.4 决策 D3：资料检索改用记忆管理预设与思考强度（需求 4）

**D3-1 拆分 `rerankAvailability` 隐藏耦合**：

- `ai/plan.ts` 新增并导出纯函数 `planAvailability(settings)`（逻辑与旧 `rerankAvailability` 完全一致：有预设 + 顶层 `model` 非空），删掉对 `./materials.ts` 的 import。学习规划继续看**第 1 行**（顶层 = 阅读助手预设）。
- `ai/materials.ts` 的 `rerankAvailability(settings)` 增加一条：`settings.preset === null` 视为 `no-preset`（`memorySettings()` 在没有预设时返回 `preset: null`，`settings.mjs:200`）。旧调用方式（不带 `preset` 键的普通对象）结果不变，现有 3 条断言不受影响。
- `materials/index.ts` 改为 `rerankAvailable: () => rerankAvailability(memorySettings(loadAiSettings()))`，资料检索看**第 4 行**。

**D3-2 `complete.ts` 路由**：

- `ai/settings.mjs` 新增 `OWN_PRESET_KINDS = ['translate','explain','discover']` 与纯函数 `oneShotSettings(kind, main, translation)`：`discover → memorySettings(main)`。
- `complete.ts` 中 `own` 改为 `OWN_PRESET_KINDS.includes(kind)`，`discover` 走 `presetChoice()`：**照用 `memorySettings` 给出的 `model` 与 `effort`（即 `memoryEffort`，已在 `settings.mjs:201` 校验过合法性）**，不经过 `fastModel()`，`fast` 恒为 `false`（`memorySettings` 自身 `fast:false`）。
- 提示文案：没有任何预设 → 沿用 `NO_PRESET_MESSAGE`（此时 `memorySettings` 返回 `preset:null`，由于归一化会把 `memoryPreset` 回落到阅读助手预设，`preset:null` 只在「一个预设都没有」时出现，通用文案准确）；预设没选模型 → `「记忆管理与AI辅助资料排序」用的模型预设没有选模型：请在 设置 → AI 里给它选一个模型。`（复用 `presetChoice()` 模板）。这两句只在 `complete` 被直接调用时出现；资料检索页正常路径会先被 `rerankAvailability` 拦下，显示页面上的「去设置」提示（D3-5）。
- `ai/materials.ts` 的 `rewriteQuery` / `rerankMaterials` **删除 `fast: true`**，也**不传 `effort`**（由 `complete` 统一决定，纯层不碰设置）。

**D3-3 用量记账**：`recordUsage` 的 `provider/model` 自动变为第 4 行预设，「资料检索」分类不变（`usage.ts:9`）。

**D3-4 资料检索超时评估（保守建议）**：现值 改写 8 s / 重排 15 s 是为「小模型 + 不思考」设计的；改用记忆预设后：低档基本够用但偏紧，**中 / 高档明显不够**（DeepSeek 选「模型默认」时实际是高思考）。改写失败只会回落原话（无害），但它挡住搜索；重排在结果出来后异步进行，可以等更久。建议按强度分档（新增 `discoverTimeouts(effort)`，纯函数，放 `ai/materials.ts`）：

| 档 | 强度（`''` 先换算为模型 `defaultEffort`，仍未知则按「中」） | 改写（挡住搜索） | 重排（后台） |
|---|---|---|---|
| light | `none` / `minimal` / `low` | 12 s | 30 s |
| medium | `medium`，或无法推断的模型默认 | 15 s | 60 s |
| heavy | `high` / `xhigh` / `max` / `ultra` | 20 s | 90 s（与记忆总结单次 90 s 一致） |

- `MATERIALS_LIMITS.rewriteTimeoutMs / rerankTimeoutMs` **数值不改**，降级为「调用方未传 `timeoutMs` 时的兜底」（现有超时测试都显式传 `timeoutMs: 20`）；默认装配 `materials/index.ts` 总是按档传入。
- 改写封顶 20 s 而不是更长：高强度下宁可回落原话，也不让用户每次搜索干等半分钟。设置页说明里写明「推荐低档」。

**D3-5 界面与文案**：

- `MaterialsPage.vue:103-105`：`no-model` →「按本地相关度排序。「记忆管理与AI辅助资料排序」用的预设还没有选模型。」；`no-preset` 保持原文。
- `MaterialsPage.vue:366` AI 辅助开关的 `data-tip` 末尾补「（用 设置 → AI 里「记忆管理与AI辅助资料排序」的预设与思考强度）」。

**D3-6 记忆管理相关页面（避免过度扩散）**：

- `MemorySettingsCard.vue`：**保持原样**（「记忆总结使用：…」「记忆管理用的模型预设没有选模型」描述的是记忆功能本身，仍然准确）。
- `MemoryPage.vue`：页面名「记忆管理」**保持原样**。
- `memory/summarize.ts:9` `NO_MEMORY_PRESET_MESSAGE`：**只改行名**为「为「记忆管理与AI辅助资料排序」选择一个预设」（它告诉用户去设置页找哪一行，行名变了就必须跟着变）。`NO_MEMORY_MODEL_MESSAGE` 保持。
- `memory/engine.ts:374` 后台通知「使用「记忆管理」预设」：**保持**（属于记忆功能自述，改了扩散面大、收益小）。
- `SettingsDialog.vue:524` 备份说明里的「包括「记忆管理」用哪个预设和思考强度」：改为「记忆管理与AI辅助资料排序」（指向设置行名）。

### 1.5 决策 D4：改名范围（需求 1、需求 4 的前端标签）

- **改**：`TASKS` 的 `label` / `aria`、记忆强度下拉框 `aria-label`、高强度确认框与常驻提示、L317 / L340 / L388 / L390 / L413 / L415 文案。
- **不改**：`TASKS` 的 `key`（`assistant` / `memory`）与 `field`、`data-uses`、`PRESET_TASKS`、存储键 `paperdesk.ai.settings.v1` 及其中的 `assistantPreset` / `memoryPreset` / `memoryEffort` 字段名、`USAGE_KINDS`（`plan: '学习规划'`、`discover: '资料检索'`）。
- 标签照用户原文「记忆管理与AI辅助资料排序」（AI 与中文之间不加空格），项目其余正文仍写「AI 辅助」。

---

## 2. 改动文件清单

> 记号：🟢 新增　🟡 修改　⚪ 只核对不改。所有 `.ts` 里的类型导入一律单独写 `import type`。

### 2.1 🟡 `frontend/src/ai/settings.mjs`

1. 文件头注释（L8-19）补一句：「学习规划沿用阅读助手的预设，思考强度可在学习规划页单独选（存 `kaizhi.plan.ui.v1`）；资料检索的 AI 辅助沿用记忆管理那一行的预设与思考强度。」
2. 在 `memorySettings()`（L197-203）之后新增：

```js
/** complete() 里自带模型预设的一次性任务：翻译、快速解释各用自己的预设；资料检索（discover）用「记忆管理与AI辅助资料排序」那一行。 */
export const OWN_PRESET_KINDS = Object.freeze(['translate', 'explain', 'discover']);

/**
 * 一次性调用（complete）用哪份连接设置。
 * translate → translationSettings；explain → explainSettings；discover → memorySettings（模型与思考强度照用，不换小模型）；
 * 其余（plan / btw / compress …）沿用阅读助手的预设，即归一化后的顶层字段。
 */
export function oneShotSettings(kind, main = loadAiSettings(), translation) {
  if (kind === 'translate') return translation ?? translationSettings(main);
  if (kind === 'explain') return explainSettings(main);
  if (kind === 'discover') return memorySettings(main);
  return main?.presets ? main : normalizeAiSettings(main);
}

/**
 * wanted 在这个预设的模型上能不能用：能用（含 ''）照用；不能用按 ''（模型默认），degraded 为真。
 * 没有预设：options 为空、effort 为 ''、degraded 为假（这时 AI 本来就不可用）。
 */
export function resolveEffort(preset, wanted) {
  const options = memoryEffortOptions(preset);
  const value = typeof wanted === 'string' ? wanted : '';
  const ok = value === '' || options.includes(value);
  return { options, effort: ok ? value : '', degraded: Boolean(preset) && !ok };
}

/**
 * 学习规划这次用的思考强度。chosen 来自 localStorage['kaizhi.plan.ui.v1'].aiEffort：
 * 不是字符串（null，没单独选过）→ 沿用阅读助手预设上记着的强度（输入栏里选的），与改造前一致。
 */
export function planEffortChoice(main = loadAiSettings(), chosen = null) {
  const settings = main?.presets ? main : normalizeAiSettings(main);
  const preset = settings.presets.find(item => item.id === settings.assistantPreset);
  const inherited = typeof chosen !== 'string';
  const wanted = inherited ? String(preset?.effort ?? '') : chosen;
  return { ...resolveEffort(preset, wanted), wanted, inherited };
}
```

- `normalizeAiSettings()`、`memorySettings()`、`memoryEffortOptions()`、`MEMORY_FALLBACK_EFFORTS`、`recommendedMemoryEffort()` **不改**，存储结构零变化。

### 2.2 ⚪ `frontend/src/ai/presets.ts`

- 不改。`EFFORT_NAMES`（L10）由 `plan/index.ts` 读取用作下拉框文字；`MemoryEffort`（L8）作为 `PLAN_AI_EFFORTS` 白名单的对照来源（在 2.6 注释中注明保持同步）；`effortForModel()`（L22-24）本次不用（理由见 D1「回退」）。

### 2.3 🟡 `frontend/src/ai/complete.ts`

替换 L1-33（其余不动；**保留** `extraInstructions: options.extraInstructions` 与 `systemPrefix: options.systemPrefix` 两段原文，`materials-surfaces` / `memory-surfaces` 有源码断言）：

```ts
/**
 * 一次性的模型调用（翻译、快速解释、资料检索、学习规划、/btw、/compress）：读当前 AI 设置，流式返回文字，并把用量记进账本。
 * 翻译、快速解释、资料检索用各自所选的模型预设，模型和强度照原样（资料检索用「记忆管理与AI辅助资料排序」那一行）；
 * fast（小而快的模型，与问题预判相同的选法）只对其余几种起作用；effort 只对沿用阅读助手预设的任务（目前只有学习规划）起作用。
 */
import { loadAiSettings, oneShotSettings, OWN_PRESET_KINDS, NO_PRESET_MESSAGE, hasPresets } from './settings.mjs'
import type { translationSettings } from './settings.mjs'   // 仅用于 CompleteOptions 的类型
…
const OWN_LABELS: Record<string, string> = { translate: '翻译', explain: '快速解释', discover: '「记忆管理与AI辅助资料排序」' }

export type CompleteOptions = { …原有字段…; /** 覆盖这次请求的思考强度（'' = 模型默认）。只对沿用阅读助手预设的任务生效；翻译、快速解释、资料检索照用各自预设的强度，忽略这一项。 */ effort?: string }

export async function complete(options: CompleteOptions): Promise<string> {
  // 翻译、快速解释、资料检索各用自己选的模型预设，其余（学习规划、/btw、/compress）沿用阅读助手的预设。
  const own = (OWN_PRESET_KINDS as readonly string[]).includes(options.kind)
  const settings: any = oneShotSettings(options.kind, loadAiSettings(), options.translation)
  if (own ? !settings.preset : !hasPresets(settings)) throw new Error(NO_PRESET_MESSAGE)
  options.signal.throwIfAborted()
  const choice = own ? presetChoice(settings, OWN_LABELS[options.kind])
    : options.fast ? fastModel(settings)
    : { model: settings.model || '', effort: typeof options.effort === 'string' ? options.effort : String(settings.effort || '') }
  …（L34 起原样）
```

注意：
- `translationSettings` / `explainSettings` 不再在 `complete.ts` 里以值调用，只剩 `CompleteOptions` 中的 `ReturnType<typeof translationSettings>`；`import type` 可以用于 `typeof` 查询，故改为单独一行 `import type { translationSettings } from './settings.mjs'`。`fastModel`、`estimateTokens`、`recordUsage` 的导入保持不变。以 `npm.cmd --prefix frontend run build`（含 `vue-tsc --noEmit`）通过为准。
- L38 `fast: own ? settings.fast : …` 不变：`discover` 进入 `own` 分支后取 `memorySettings` 的 `fast:false`。

### 2.4 🟡 `frontend/src/ai/materials.ts`（保持纯 DI，不 import settings / complete / sdk）

1. 文件头注释补：「模型、思考强度由调用方注入的 `complete` 按「记忆管理与AI辅助资料排序」预设决定，这里不传 `fast`、不传 `effort`。」
2. `rerankAvailability`（L31-36）：

```ts
/** 资料检索能不能用模型。传入 memorySettings(loadAiSettings()) 的结果：preset 为 null 视为没有预设。 */
export function rerankAvailability(settings: any): { ok: boolean; reason: '' | 'no-preset' | 'no-model' } {
  const presets = Array.isArray(settings?.presets) ? settings.presets : []
  if (!presets.length || settings?.preset === null) return { ok: false, reason: 'no-preset' }
  if (!String(settings?.model || '')) return { ok: false, reason: 'no-model' }
  return { ok: true, reason: '' }
}
```

3. 新增超时分档（放在 `RerankDeps` 定义附近，L115 前后）：

```ts
/** 资料检索 AI 辅助按思考强度分档的超时（毫秒）。改写会挡住搜索，封顶较短；重排在结果出来后进行，可以等久一些。 */
export const DISCOVER_TIMEOUTS = Object.freeze({
  light: Object.freeze({ rewrite: 12_000, rerank: 30_000 }),
  medium: Object.freeze({ rewrite: 15_000, rerank: 60_000 }),
  heavy: Object.freeze({ rewrite: 20_000, rerank: 90_000 }),
})
const LIGHT_EFFORTS = ['none', 'minimal', 'low']
const HEAVY_EFFORTS = ['high', 'xhigh', 'max', 'ultra']
/** effort 应先由调用方把 ''（模型默认）换算成模型的 defaultEffort；仍为空或未知时按中档。 */
export function discoverTimeouts(effort: string): { rewrite: number; rerank: number } {
  if (LIGHT_EFFORTS.includes(effort)) return DISCOVER_TIMEOUTS.light
  if (HEAVY_EFFORTS.includes(effort)) return DISCOVER_TIMEOUTS.heavy
  return DISCOVER_TIMEOUTS.medium
}
```

4. `rewriteQuery`（L158-164）与 `rerankMaterials`（L195-207）的 `deps.complete({...})` 中**删除 `fast: true,`** 一行；`kind: 'discover'` 保留。
5. 函数注释 L147 / L184 不涉及小模型字样，无需改；`RerankDeps.timeoutMs` 注释补「默认装配按 discoverTimeouts 传入；不传时用 MATERIALS_LIMITS 兜底」。

### 2.5 🟡 `frontend/src/materials/index.ts`

```ts
import { loadAiSettings, memorySettings, memoryModelOf } from '../ai/settings.mjs'
import { discoverTimeouts, rerankAvailability } from '../ai/materials.ts'
…
/** 资料检索的 AI 辅助用「记忆管理与AI辅助资料排序」那一行；每次现读，设置改了立即生效。 */
const discoverSettings = () => memorySettings(loadAiSettings())
/** 「模型默认」先换算成该模型的默认档位再分档（DeepSeek 的默认是高思考）。 */
const timeouts = () => {
  const settings: any = discoverSettings()
  return discoverTimeouts(String(settings.effort || memoryModelOf(settings.preset)?.defaultEffort || ''))
}

export const materials = createMaterialsState({
  client: materialsClient,
  rewrite: async (input, signal) => {
    const { rewriteQuery } = await import('../ai/materials.ts')
    return rewriteQuery(input, { signal, complete, timeoutMs: timeouts().rewrite })
  },
  rerank: async (input, signal) => {
    const { rerankMaterials } = await import('../ai/materials.ts')
    return rerankMaterials(input, { signal, complete, timeoutMs: timeouts().rerank })
  },
  rerankAvailable: () => rerankAvailability(discoverSettings()),
  …
})
```

- `materials/state.ts`：**不改**（`MaterialsDeps` 形状不变，`materials-surfaces` 对它的纯度断言不受影响）。
- `materials/types.ts`：**不改**数值；仅给 `rerankTimeoutMs` / `rewriteTimeoutMs` 加行尾注释「调用方未传 timeoutMs 时的兜底」。

### 2.6 🟡 `frontend/src/plan/types.ts`（纯层，不 import ai / settings）

1. `PLAN_LIMITS`（L19-51）：**删除** `aiTimeoutMs: 60_000,`（L42）；`aiOutputChars: 6000`、`aiCooldownMs: 60_000` 保留，并在其上加注释：

```ts
  /** 只统计正文（不含推理内容）；超出即中止，防失控输出。学习规划不设前端时限，单次请求的最终兜底是 Harness 的 600 秒。 */
  aiOutputChars: 6000,
  /** 同一思考强度两次请求的最小间隔；换了强度不受限。 */
  aiCooldownMs: 60_000,
```

2. 新增常量（`PLAN_LIMITS` 之后）：

```ts
/** 学习规划可记录的思考强度；与 ai/presets.ts 的 MemoryEffort 保持一致（'' = 模型默认）。纯层不 import ai/*，单独列白名单。 */
export const PLAN_AI_EFFORTS = Object.freeze(['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const)
```

3. `PlanAiResult`（L125-135）在 `model` 后加：

```ts
  /** 生成这份规划时实际使用的思考强度；'' = 模型默认（1.4.0 及更早生成的结果也读作 ''）。 */
  effort: string
```

4. `PlanUiPrefs`（L289-293）加：

```ts
  /** 学习规划自选的思考强度；null = 没单独选过，沿用阅读助手的强度。 */
  aiEffort: string | null
```

5. 新增界面视图类型（供 `PlanToday.vue` 以 `import type` 使用）：

```ts
/** 「生成 AI 规划」左边的思考强度下拉框。由 plan/index.ts 组装，组件只负责显示。 */
export type PlanEffortView = {
  /** 至少有一个模型预设。 */
  available: boolean
  /** 这次实际会用的强度（'' = 模型默认）。 */
  value: string
  /** 用户选的强度（或沿用阅读助手的强度）。 */
  wanted: string
  inherited: boolean
  /** wanted 当前模型不支持，已按模型默认。 */
  degraded: boolean
  /** 不含 ''（模型默认由模板固定渲染在第一项）。 */
  options: { value: string; label: string }[]
  /** 档位中文名，含 ''：'模型默认'。 */
  names: Record<string, string>
}
```

### 2.7 🟡 `frontend/src/plan/normalize.ts`（纯层）

1. 新增并导出：

```ts
/** 思考强度白名单；未知值一律当作 ''。 */
export function cleanEffort(value: unknown): string {
  return typeof value === 'string' && (PLAN_AI_EFFORTS as readonly string[]).includes(value) ? value : ''
}

/** localStorage['kaizhi.plan.ui.v1'] 的归一化（从 plan/index.ts 挪来，便于 Node 单测）。 */
export function normalizePlanUiPrefs(raw: unknown): PlanUiPrefs {
  const parsed = isPlainObject(raw) ? raw : {}
  const lastTab = ['today', 'tasks', 'weak'].includes(parsed.lastTab as string) ? parsed.lastTab as PlanUiPrefs['lastTab'] : 'today'
  const collapsed: Record<string, boolean> = {}
  if (isPlainObject(parsed.collapsed)) {
    for (const [k, v] of Object.entries(parsed.collapsed)) if (typeof v === 'boolean' && k.length <= 40) collapsed[k] = v
  }
  const aiEffort = typeof parsed.aiEffort === 'string' && (PLAN_AI_EFFORTS as readonly string[]).includes(parsed.aiEffort) ? parsed.aiEffort : null
  return { version: 1, collapsed, lastTab, aiEffort }
}
```

（`isPlainObject` 复用本文件 L144 已有的实现；`PLAN_AI_EFFORTS` 加进 L11 的值导入 `import { PLAN_LIMITS, PLAN_AI_EFFORTS } from './types.ts'`，`PlanUiPrefs` 加进 L7 起的 `import type { … }` 块。）

2. `normalizeAiResult()` 返回对象（L284-291）在 `model` 后加 `effort: cleanEffort(raw.effort),`。
3. `serializePlan()` 的裁剪（L448 `...plan.ai`）天然保留 `effort`，无需改。

### 2.8 🟡 `frontend/src/ai/plan.ts`（纯 DI，不 import sdk / settings / complete / materials）

1. **删除** L17 `import { rerankAvailability } from './materials.ts'`；从 `../plan/normalize.ts` 的导入里加 `cleanEffort`。
2. 新增导出：

```ts
/** 学习规划能不能调用模型：只看阅读助手的预设（顶层 model），与资料检索的判定（rerankAvailability，看记忆管理那一行）互不影响。 */
export function planAvailability(settings: any): { ok: boolean; reason: '' | 'no-preset' | 'no-model' } {
  const presets = Array.isArray(settings?.presets) ? settings.presets : []
  if (!presets.length) return { ok: false, reason: 'no-preset' }
  if (!String(settings?.model || '')) return { ok: false, reason: 'no-model' }
  return { ok: true, reason: '' }
}
```

3. `ValidatePlanAiContext`（L41-46）加 `/** 实际使用的思考强度，写进结果。 */ effort?: string`；`validatePlanAi` 返回对象（L209-216）在 `model` 后加 `effort: cleanEffort(ctx.effort),`。
4. `PlanAiDeps`（L219-232）改为：

```ts
export type PlanAiDeps = {
  complete: (options: {
    kind: 'plan'
    systemPrefix: string
    messages: { role: 'user'; content: string }[]
    signal: AbortSignal
    /** '' = 模型默认。 */
    effort: string
    onDelta?: (delta: string, all: string) => void
  }) => Promise<string>
  settings: () => any
  /** 这次学习规划用的思考强度（plan/index.ts 接 planEffortChoice）；不传时沿用 settings().effort。 */
  effort?: () => string
  now?: () => number
}
```

（`timeoutMs` / `setTimer` / `clearTimer` 删除。）

5. `createPlanAi()`（L234-318）重写为：

```ts
export function createPlanAi(deps: PlanAiDeps) {
  const now = deps.now || (() => Date.now())

  function effort(): string {
    return String((deps.effort ? deps.effort() : deps.settings()?.effort) ?? '')
  }

  function available(): { ok: boolean; reason: string } {
    const check = planAvailability(deps.settings())
    if (check.ok) return { ok: true, reason: '' }
    if (check.reason === 'no-model') {
      return { ok: false, reason: '「阅读助手与学习规划」用的预设还没有选模型，请在 设置 → AI 中选择模型' }
    }
    return { ok: false, reason: '在设置中配置 AI 模型后可用' }
  }

  async function generate(input: PlanAiInput, signal: AbortSignal, options: { effort?: string } = {}): Promise<PlanAiResult> {
    const check = available()
    if (!check.ok) throw new Error(check.reason)
    if (signal.aborted) {
      const err = new Error('已取消')
      err.name = 'AbortError'
      throw err
    }

    const currentSettings = deps.settings()
    const modelName = String(currentSettings?.model || '')
    const chosen = typeof options.effort === 'string' ? options.effort : effort()
    const hash = planInputHash(input)

    // 不设前端时限：高思考强度可能要几分钟。「停止生成」、切走页面、换计划都经 signal 取消；
    // 单次请求的最终兜底是 backend/runtime/harness.py 的 600 秒。inner 只用于输出超长时中止。
    const inner = new AbortController()
    let tooLong = false
    const onExternalAbort = () => inner.abort()
    signal.addEventListener('abort', onExternalAbort, { once: true })

    try {
      const rawText = await deps.complete({
        kind: 'plan',
        systemPrefix: PLAN_SYSTEM,
        messages: [{ role: 'user', content: buildPlanPrompt(input) }],
        signal: inner.signal,
        effort: chosen,
        onDelta: (_delta, all) => {
          if (all.length > PLAN_LIMITS.aiOutputChars) {
            tooLong = true
            inner.abort()
          }
        },
      })
      if (tooLong || rawText.length > PLAN_LIMITS.aiOutputChars) throw new Error('模型输出过长')
      const parsed = parsePlanJson(rawText)
      if (!parsed) throw new Error('返回不是有效的 JSON')
      const validated = validatePlanAi(parsed, { input, model: modelName, inputHash: hash, at: now(), effort: chosen })
      if (!validated) throw new Error('生成的建议未通过校验')
      return validated
    } catch (error) {
      if (signal.aborted) throw error
      if (tooLong) throw new Error('模型输出过长')
      throw error instanceof Error ? error : new Error(String(error))
    } finally {
      signal.removeEventListener('abort', onExternalAbort)
    }
  }

  return { available, effort, generate }
}
```

文件头注释 L1-6 的「可在 Node 单测里直接注入假 complete 与假计时器验证」改为「…注入假 complete 验证；本模块不排任何计时器」。

### 2.9 🟡 `frontend/src/plan/state.ts`（纯 DI）

1. `PlanStateDeps.ai`（L35-38）：

```ts
  ai?: {
    available(): { ok: boolean; reason: string }
    /** 这次会用的思考强度；每次点「生成」时现取。不提供时按 ''。 */
    effort?(): string
    generate(input: PlanAiInput, signal: AbortSignal, options?: { effort?: string }): Promise<PlanAiResult>
  }
```

2. `state.ai`（L103-107）加 `lastEffort: '',`（上次发起请求所用强度，冷却按它区分）。
3. 新增内部函数 `function currentEffort(): string { return String(deps.ai?.effort?.() ?? '') }`。
4. `refreshAiAvailability()`（L136-151）在 `else if (state.ai.status === 'unavailable') {…}` 之后追加：

```ts
    } else if (state.ai.status === 'cooldown' && currentEffort() !== state.ai.lastEffort) {
      // 冷却只拦同一强度的重复请求；换了强度立刻可以再生成
      state.ai.status = 'idle'
      state.ai.message = ''
    }
```

5. `startCooldown()`（L862-872）签名改为 `startCooldown(effort: string)`，首行加 `state.ai.lastEffort = effort`。
6. `generateAi()`（L874-925）：

```ts
    const input = buildAiInput(state.plan, state.snapshot)
    const hash = planInputHash(input)
    const effort = currentEffort()
    // 同输入、同一天、同一思考强度：直接复用，不重复消耗额度；换了强度就重新生成
    if (state.plan.ai && state.plan.ai.inputHash === hash && localDay(state.plan.ai.at) === input.today
      && (state.plan.ai.effort || '') === effort) {
      state.ai.status = 'ok'
      state.ai.message = '今日学习状态与思考强度都没有变化，已复用本次 AI 规划'
      return state.plan.ai
    }
    const now = deps.now()
    if (state.ai.at > 0 && now - state.ai.at < PLAN_LIMITS.aiCooldownMs && state.ai.lastEffort === effort) {
      state.ai.status = 'cooldown'
      state.ai.message = '刚生成过规划，请稍候再试'
      return null
    }
    …
    state.ai.message = '正在根据你的进度与薄弱点生成建议…思考强度越高用时越长，可随时点「停止生成」。'
    try {
      const result = await deps.ai.generate(input, controller.signal, { effort })
      …
      startCooldown(effort)       // 成功
    } catch (error) {
      …
      startCooldown(effort)       // 失败回退
```

- 取消分支（`controller.signal.aborted`）**不**起冷却，保持原行为。
- `cancelAi()` / `openPlan()` / `dispose()` 不改。

### 2.10 🟡 `frontend/src/plan/index.ts`（装配层，允许 import settings）

```ts
import { loadAiSettings, planEffortChoice } from '../ai/settings.mjs'
import { EFFORT_NAMES } from '../ai/presets.ts'
import { normalizePlanUiPrefs } from './normalize.ts'
import type { PlanDocInput, PlanEffortView, PlanUiPrefs } from './types.ts'
…
  ai: createPlanAi({
    complete: options => import('../ai/complete.ts').then(mod => mod.complete(options)),
    settings: () => loadAiSettings(),
    effort: () => planAiEffortView().value,
    now: () => Date.now(),
  }),
…
export function loadPlanUiPrefs(): PlanUiPrefs {
  try { return normalizePlanUiPrefs(JSON.parse(localStorage.getItem(PLAN_UI_KEY) || 'null')) }
  catch { return normalizePlanUiPrefs(null) }
}

export function savePlanUiPrefs(prefs: PlanUiPrefs): void {
  try {
    localStorage.setItem(PLAN_UI_KEY, JSON.stringify({
      version: 1, collapsed: prefs.collapsed, lastTab: prefs.lastTab, aiEffort: prefs.aiEffort,
    }))
  } catch {
    // 设备本地 UI 偏好写不下时静默忽略
  }
}

/** 学习规划自选的思考强度：读-改-写，不动其他偏好。 */
export function setPlanAiEffort(effort: string): void {
  savePlanUiPrefs({ ...loadPlanUiPrefs(), aiEffort: effort })
}

/** 思考强度下拉框要显示的内容。每次现读：输入栏换强度不会触发 settingsVersion。 */
export function planAiEffortView(): PlanEffortView {
  const settings = loadAiSettings()
  const choice = planEffortChoice(settings, loadPlanUiPrefs().aiEffort)
  const label = (value: string) => EFFORT_NAMES[value] ?? value
  return {
    available: settings.presets.length > 0,
    value: choice.effort,
    wanted: choice.wanted,
    inherited: choice.inherited,
    degraded: choice.degraded,
    options: choice.options.map(value => ({ value, label: label(value) })),
    names: { ...EFFORT_NAMES },
  }
}
```

- 删除旧的 `DEFAULT_UI_PREFS`（L72）与手写解析（L74-91），统一走 `normalizePlanUiPrefs`。`PLAN_UI_KEY` 不改。
- 存储形状 `{version:1, collapsed, lastTab, aiEffort}`：旧版本读到多出的 `aiEffort` 会忽略（且旧版本本无调用方），向下兼容。

### 2.11 🟡 `frontend/src/components/plan/PlanToday.vue`

1. `<script setup>`：
   - `import type { PlanAction, PlanActionKind, PlanAiResult, PlanEffortView, PlanSuggestion } from '../../plan/types.ts'`
   - props 加 `effort?: PlanEffortView | null`（默认 `null`，为 `null` 时不渲染控件，兼容其他用法）。
   - emits 加 `'set-effort': [effort: string]`。
   - 新增：

```ts
const effortDisabled = computed(() => {
  const view = props.effort
  return disabled.value || !view?.available || !view.options.length
    || props.aiState.status === 'running' || props.aiState.status === 'unavailable'
})
const effortTip = computed(() => {
  const view = props.effort
  if (!view) return ''
  if (!view.available) return '在设置中配置 AI 模型后可选'
  if (!view.options.length) return '这个模型没有可选的思考强度，按模型默认'
  if (view.inherited) return '未单独选择：沿用阅读助手在输入栏选的强度'
  return '只影响学习规划；思考强度越高越慢、消耗越多'
})
function pickEffort(event: Event): void {
  emit('set-effort', (event.target as HTMLSelectElement).value)
}
```

2. 模板：
   - L130-132 元信息改为 `生成于 {{ formatAiTime(ai.at) }}<template v-if="ai.model"> · {{ ai.model }}</template><template v-if="ai.effort"> · 思考强度 {{ effort?.names[ai.effort] ?? ai.effort }}</template>`。
   - L134 `.plan-ai-actions` 内第一项插入 1.2 节给出的 `<label class="plan-ai-effort">…</label>`。
   - `.plan-ai-head` 闭合（L161）之后、L163 `aiState.message` 之前插入：

```html
      <p v-if="effort?.degraded" id="plan-ai-effort-note" class="plan-ai-note">
        已选的「{{ effort.names[effort.wanted] ?? effort.wanted }}」当前模型不支持，这次按「{{ effort.names[''] }}」生成；换回支持它的模型后会自动恢复。
      </p>
```

3. CSS（scoped，只用现有 token，不写 `:global(x) .y`；select 的外形、明暗、四种外观的箭头与弹出菜单沿用全局规则 `styles.css` L94-131 与 `styles/select.css`）：

```css
.plan-ai-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.plan-ai-effort {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}
.plan-ai-effort select {
  height: 32px;
  min-width: 96px;
  padding: 4px 28px 4px 10px;
  font-size: 12.5px;
  background-position: right 9px center;
}
.plan-ai-effort select:disabled {
  opacity: .55;
  cursor: default;
}
@media (max-width: 560px) {
  .plan-ai-actions {
    width: 100%;
    justify-content: space-between;
  }
}
```

（替换原 L348-352 的 `.plan-ai-actions`；`.plan-ai-btn` 不变。）

### 2.12 🟡 `frontend/src/components/plan/PlanPage.vue`

```ts
import { planState, setPlanDocuments, planAiEffortView, setPlanAiEffort } from '../../plan/index.ts'
import type { PlanAction, PlanDocInput, PlanEffortView } from '../../plan/types.ts'
…
const effortView = shallowRef<PlanEffortView>(planAiEffortView())
function refreshEffort(): void { effortView.value = planAiEffortView() }
```

- `onVisible()`（L43-47）：可见时先 `refreshEffort()`。
- `onMounted`（L49）：首行 `refreshEffort()`。
- `watch(() => props.settingsVersion, …)`（L71-73）：先 `refreshEffort()` 再 `planState.refreshAiAvailability()`。
- 新增：

```ts
function handleSetEffort(value: string): void {
  setPlanAiEffort(value)
  refreshEffort()
  planState.refreshAiAvailability()   // 被冷却挡住后换了强度：按钮立即可点
}
function handleGenerate(): void {
  refreshEffort()
  void planState.generateAi()
}
```

- `<PlanToday>`（L206-219）：加 `:effort="effortView"`、`@set-effort="handleSetEffort"`，`@generate-ai` 改为 `"handleGenerate"`。
- `onBeforeUnmount` 的 `planState.cancelAi()`（L63）保持，这是切页取消链路的起点。

### 2.13 🟡 `frontend/src/components/materials/MaterialsPage.vue`

- L103-105：

```ts
      return state.rerank.unavailableReason === 'no-model'
        ? '按本地相关度排序。「记忆管理与AI辅助资料排序」用的预设还没有选模型。'
        : '按本地相关度排序。配置 AI 预设后，可让模型挑选并说明理由。'
```

- L366 `data-tip`：`让模型先把查询改写成规范的课程名，再在结果里挑选并说明理由（用 设置 → AI 里「记忆管理与AI辅助资料排序」的预设与思考强度）`。

### 2.14 🟡 `frontend/src/components/settings/AiSettings.vue`

| 行 | 旧 | 新 |
|---|---|---|
| L75 注释 | `// 四处用途各选一个预设；记忆管理另外还选思考强度。` | `// 四处用途各选一个预设；最后一行（记忆管理与AI辅助资料排序）另外还选思考强度。key 是脚本定位用的，不随标签改。` |
| L77 | `label: '阅读助手', aria: '阅读助手用的预设'` | `label: '阅读助手与学习规划', aria: '阅读助手与学习规划用的预设'` |
| L80 | `label: '记忆管理', aria: '记忆管理用的预设'` | `label: '记忆管理与AI辅助资料排序', aria: '记忆管理与AI辅助资料排序用的预设'` |
| L94 注释 | `「记忆管理」这一行` | `「记忆管理与AI辅助资料排序」这一行` |
| L95 `HIGH_EFFORT_NOTE` | `当前为高强度，自动记忆更新可能消耗较多额度。` | `当前为高强度：自动记忆更新可能消耗较多额度，资料检索的 AI 辅助也会变慢。` |
| L112 确认框 | `记忆总结会在后台自动运行，高强度可能明显增加 API 消耗。确定使用「…」吗？` | `记忆总结会在后台自动运行，资料检索的 AI 辅助每次搜索也会用到；高强度可能明显增加 API 消耗并让搜索变慢。确定使用「…」吗？` |
| L317 | `'阅读助手、翻译、快速解释和记忆管理先都用它；可以在下面「各处默认预设」里再换。'` | `` `${TASKS.map(task => task.label).join('、')}先都用它；可以在下面「各处默认预设」里再换。` ``（→「阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序先都用它…」） |
| L340 | `现在没有模型预设了，阅读助手、翻译、快速解释、对话模式和记忆管理要先新建一个才能用。` | `现在没有模型预设了，阅读助手、学习规划、翻译、快速解释、对话模式、记忆管理和资料检索的 AI 辅助要先新建一个才能用。`（保留前缀「现在没有模型预设了」，sim L182 断言它） |
| L388 | `再在下面给阅读助手、翻译、快速解释和记忆管理各选一个。` | `再在下面「各处默认预设」里给四处用途各选一个。` |
| L390 | `…阅读助手、翻译、快速解释、对话模式和记忆管理就能用了。` | `…阅读助手、学习规划、翻译、快速解释、对话模式、记忆管理和资料检索的 AI 辅助就能用了。` |
| L409 | `aria-label="记忆管理的思考强度"` | `aria-label="记忆管理与AI辅助资料排序的思考强度"` |
| L413 | 见下 | 见下 |
| L415 | `新建预设后，在这里给阅读助手、翻译、快速解释和记忆管理各选一个；第一个预设会先用在这四处，记忆管理的思考强度默认取推荐的低档。` | `新建预设后，在这里给阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序各选一个；第一个预设会先用在这四处，最后一行的思考强度默认取推荐的低档。` |

L413 新文案：

> 阅读助手的预设也可以在输入栏的模型按钮里随时切换；学习规划的「生成 AI 规划」也用这一行的预设和模型，思考强度在学习规划页按钮左边单独选（没选过就沿用输入栏里选的强度）。阅读助手、翻译和快速解释的思考强度不在这里设：用的时候在输入栏的模型按钮里选，会记在当前这个预设上；翻译和快速解释照用所选预设的模型和这个强度（没选过就是模型默认），不做降级。「记忆管理与AI辅助资料排序」这一行同时选预设和思考强度：所有记忆总结（文档记忆、全局记忆）和资料检索的 AI 辅助（查询改写、候选重排）都照用这里的模型和强度，不换小模型、不降级；默认推荐低档。记忆总结会在后台自动运行，资料检索每次搜索都要先等改写完成，高强度会明显增加 API 消耗并让搜索变慢。

- `data-uses`（L392）、`usesOf()`（L83）、`TASKS[*].key/field`、CSS **不改**（`.memory-task` 的标签在下拉框上方，长标签不影响网格）。

### 2.15 🟡 其他文案

- `frontend/src/memory/summarize.ts:9`：`…里为「记忆管理」选择一个预设。` → `…里为「记忆管理与AI辅助资料排序」选择一个预设。`（`memory-engine.test.mjs` 用的是自造 config 文本，不受影响）
- `frontend/src/components/settings/SettingsDialog.vue:524`：`（包括「记忆管理」用哪个预设和思考强度）` → `（包括「记忆管理与AI辅助资料排序」用哪个预设和思考强度；学习规划自选的思考强度也只存在本机）`
- `frontend/tests/sim/presets-ui.spec.ts:58`：期望文本改为 `'阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序先都用它'`（sim 不在 `npm test` 里，见 4.8）

### 2.16 ⚪ 只核对不改

- `backend/runtime/harness.py`（L146 并发 8、L178 600 秒、L234-236 超时错误文案、L258-263 取消）——**零改动**。
- `harness/runtime.mjs`、`harness/worker.mjs`：无额外超时，零改动。
- `frontend/src/ai/harness.mjs`、`frontend/src/ai/providers.mjs`、`frontend/src/ai/predict.ts`（`fastModel` 仍供问题预判与其他 `fast` 调用）、`frontend/src/ai/usage.ts`、`frontend/src/materials/state.ts`、`frontend/src/plan/prompts.ts`、`MemorySettingsCard.vue`、`MemoryPage.vue`、`memory/engine.ts`。

---

## 3. 分步施工清单（可单独 `git revert` 的小提交）

> 每步做完都跑 `npm.cmd --prefix frontend test`；第 7 步后跑完整三件套。建议按顺序提交；若需单独回退中间提交（C3 与 C4 都改 `ai/plan.ts` 的 `generate()`），请按倒序回退，或手工保留另一提交的改动。

- [ ] **C1 `refactor(plan): 学习规划的可用性判定与资料检索解耦`**
  - `ai/plan.ts`：新增 `planAvailability()`，`available()` 改用它，删除 `import { rerankAvailability } from './materials.ts'`；无行为变化（`no-model` 提示文案暂不改，留到 C6 统一改名）。
  - 测试：`plan-ai.test.mjs` 新增 T-A4 的前半（两函数分歧），`plan-surfaces.test.mjs` 新增「ai/plan.ts 不 import ./materials」。
- [ ] **C2 `feat(materials): 资料检索 AI 辅助改用记忆管理预设与思考强度`**
  - `ai/settings.mjs`：`OWN_PRESET_KINDS`、`oneShotSettings()`。
  - `ai/complete.ts`：按 2.3 改路由。
  - `ai/materials.ts`：`rerankAvailability` 认 `preset:null`；删两处 `fast: true`；新增 `DISCOVER_TIMEOUTS` / `discoverTimeouts()`。
  - `materials/index.ts`：按 2.5 接 `memorySettings` 与分档超时。
  - `MaterialsPage.vue`：L103-105、L366 文案。
  - 测试：`materials-rerank.test.mjs` 更新 2 处断言 + 新增 2 项；`presets.test.mjs` 新增 S1–S3；`materials-surfaces.test.mjs` 新增 1 项。
- [ ] **C3 `feat(plan): 学习规划 AI 不再限时，保留停止生成`**
  - `ai/plan.ts`：删计时器、`Promise.race`、`timeoutMs/setTimer/clearTimer`。
  - `plan/types.ts`：删 `aiTimeoutMs`，补 `aiOutputChars` / `aiCooldownMs` 注释。
  - 测试：替换 `plan-ai.test.mjs` L151-174；新增 T-A2；`plan-surfaces.test.mjs` 新增「无前端时限」。
- [ ] **C4 `feat(plan): 学习规划可自选思考强度（数据与状态层）`**
  - `plan/types.ts`：`PLAN_AI_EFFORTS`、`PlanAiResult.effort`、`PlanUiPrefs.aiEffort`、`PlanEffortView`。
  - `plan/normalize.ts`：`cleanEffort`、`normalizePlanUiPrefs`、`normalizeAiResult` 加 `effort`。
  - `ai/settings.mjs`：`resolveEffort()`、`planEffortChoice()`。
  - `ai/complete.ts`：`CompleteOptions.effort` 及非 own 分支透传。
  - `ai/plan.ts`：`effort` 依赖、`generate(…, { effort })`、结果写 `effort`。
  - `plan/state.ts`：复用与冷却按强度、`lastEffort`、`refreshAiAvailability` 复位、运行中提示。
  - `plan/index.ts`：`loadPlanUiPrefs` / `savePlanUiPrefs` / `setPlanAiEffort` / `planAiEffortView`，`createPlanAi` 接 `effort`。
  - 测试：T-A3、T-A5、N1、N2、S4、S5。
- [ ] **C5 `feat(plan): 「生成 AI 规划」左侧加入思考强度选择`**
  - `PlanToday.vue`、`PlanPage.vue` 按 2.11 / 2.12。
  - 测试：`plan-surfaces.test.mjs` 新增「红框控件」。
- [ ] **C6 `feat(settings): 各处默认预设改名为「阅读助手与学习规划」「记忆管理与AI辅助资料排序」`**
  - `AiSettings.vue` 按 2.14；`memory/summarize.ts:9`；`SettingsDialog.vue:524`；`ai/plan.ts` 的 `no-model` 提示改为新名字；`tests/sim/presets-ui.spec.ts:58`。
  - 测试：新增 `settings-labels.test.mjs`；T-A4 后半（新提示文案）。
- [ ] **C7 `docs: 学习规划思考强度、去除规划时限与资料检索改用记忆管理预设`**
  - 按第 6 节同步 `USAGE.md`、`README.md`、`docs/HANDOFF.md`、`docs/STRUCTURE.md`、`docs/plan-study-dashboard-and-ocr.md`（加后续变更注记）。
- [ ] **交付前三件套**（第 5 节红线表逐条打勾）：

```powershell
npm.cmd --prefix frontend test
```

```powershell
npm.cmd --prefix frontend run build
```

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v
```

- [ ] `VERSION`（`backend/__init__.py` / `frontend/package.json`）**不改**；发版时另起 `chore(release)` 提交。

---

## 4. 测试改造与新增用例清单

> 基线 751；预计新增 17 项、替换 1 项、更新 2 处断言 → 约 **768**（以实际为准）。所有旧断言只在需求本身改变处更新，并给出理由；不删除任何仍成立的断言。

### 4.1 `frontend/tests/unit/plan-ai.test.mjs`

| 编号 | 类型 | 用例 | 关键断言 |
|---|---|---|---|
| T-A1 | **替换** L151-174 `createPlanAi: 60s timeout (fake timer) aborts and fails cleanly` | `createPlanAi: 不设前端时限——不排计时器，慢响应也能完整跑完` | 临时把 `globalThis.setTimeout` 换成计数包装；`setTimer` 传一个调用即抛错的函数；`complete` 返回一个手动 `release()` 的 Promise；`generate()` 后连续 `await Promise.resolve()` 5 次 → 计数 `=== 0`；`release()` 后结果 `actions.length === 4`；`finally` 恢复 `setTimeout`。**理由**：需求 3 明确去掉时限，原断言（排了 60 000 ms 计时器并报「响应超时」）与新需求直接矛盾；新用例同时守护「不再有计时器」与「慢请求能完成」，强度不低于原用例 |
| T-A2 | 新增 | `createPlanAi: 停止生成 / 切页——外部 signal 取消会中止内层请求` | `complete` 记录 `options` 并在 `options.signal` abort 时 reject；`controller.abort()` 前 `received.signal.aborted === false`，之后 `await assert.rejects(pending)` 且 `received.signal.aborted === true`；另测已取消的 signal：`rejects` 且 `err.name === 'AbortError'`、`complete` 未被调用 |
| T-A3 | 新增 | `createPlanAi: 思考强度透传给 complete 并写进结果` | ① `generate(input, sig, { effort: 'high' })` → `captured.effort === 'high'`、`result.effort === 'high'`；② 不传 options、`deps.effort = () => 'low'` → `'low'`；③ 两者都没有、`settings().effort = 'medium'` → `'medium'`；④ `deps.effort = () => 'turbo'`（非法）→ `captured.effort === 'turbo'` 但 `result.effort === ''`（结果白名单） |
| T-A4 | 新增 | `planAvailability 与 rerankAvailability 各看各的预设` | `planAvailability({presets:[{}], model:'m', preset:null})` → `{ok:true}`；`rerankAvailability(同一对象)` → `{ok:false, reason:'no-preset'}`；`createPlanAi({settings:()=>({presets:[{}], model:''})}).available().reason` 匹配 `/「阅读助手与学习规划」用的预设还没有选模型/`（后半在 C6 加） |
| T-A5 | 新增 | `planState.generateAi: 复用与冷却按思考强度区分` | 复用 L195 的装配，`createPlanAi({ effort: () => current })`：`current='low'` 生成 → `calls 1`、`plan.ai.effort === 'low'`；`now += 120_000` 同强度 → 复用（`calls 1`，message 匹配 `/已复用/`）；`current='high'` 不前进时间 → `calls 2`、`plan.ai.effort === 'high'`（不复用、不被冷却拦）；`now += 10_000`、`current='low'` → `calls 3`；`now += 10_000`、改备注、同为 `'low'` → `status === 'cooldown'`、`calls 3`；`current='high'` 后调 `refreshAiAvailability()` → `status === 'idle'` |
| 原 L195 | **保持不变** | `reuses same-day inputHash, enforces 60s cooldown…` | 不传 `effort` 时全为 `''`，证明默认路径行为与改造前一致 |

### 4.2 `frontend/tests/unit/plan-normalize.test.mjs`

| 编号 | 用例 | 关键断言 |
|---|---|---|
| N1 | `normalizePlanUiPrefs：aiEffort 白名单与缺省` | `null` / `{}` → `{version:1, collapsed:{}, lastTab:'today', aiEffort:null}`；`aiEffort:'high'` 保留；`''` 保留为 `''`；`'HIGH'` / `'turbo'` / `123` / `'x'.repeat(50)` → `null`；`collapsed`、`lastTab` 规则与旧版一致（非布尔丢弃、键名 > 40 丢弃、非法 tab → `'today'`） |
| N2 | `normalizePlan：ai.effort 合法保留，旧数据与未知值读作 ''` | 合法 `'xhigh'` 保留；无 `effort`（旧数据）→ `''`；`'turbo'` → `''`；经 `serializePlan` 往返后仍保留 |

### 4.3 `frontend/tests/unit/presets.test.mjs`

| 编号 | 用例 | 关键断言 |
|---|---|---|
| S1 | `oneShotSettings('discover') 用记忆管理那一行的预设、模型和强度` | 阅读助手 = DeepSeek Flash、记忆 = GPT-5.4 Mini + `memoryEffort:'medium'` → `provider 'openai'`、`model 'gpt-5.4-mini'`、`effort 'medium'`、`fast false`、`preset.id === memoryPreset`；与 `loadAiSettings().model` 不同 |
| S2 | `oneShotSettings 其余用途的路由` | `'plan'` / `'btw'` → 顶层（阅读助手）；`'explain'` → `explainSettings`；`'translate'` 带覆盖对象时原样返回；无预设时 `'discover'` 的 `preset === null` |
| S3 | `OWN_PRESET_KINDS 只含 translate / explain / discover` | `deepEqual(OWN_PRESET_KINDS, ['translate','explain','discover'])`；`Object.isFrozen` 为真 |
| S4 | `resolveEffort：已知 / 自定义 / 无档位 / 无预设` | GPT-5.4：`'xhigh'` 合法；DeepSeek Flash：`'medium'` → `effort ''`、`degraded true`；自定义接口模型 `deepseek-flash` → `options` 等于 `MEMORY_FALLBACK_EFFORTS`、`'max'` 降级；Kimi（`efforts: []`）：`options []`、`'low'` 降级；`''` 永不降级；`preset undefined` → `options []`、`degraded false` |
| S5 | `planEffortChoice：沿用、自选与换模型回退` | 未自选（`null`）且阅读助手预设 `effort:'high'` → `effort 'high'`、`inherited true`；自选 `'low'` → `'low'`、`inherited false`；自选 `'xhigh'` 后把阅读助手切到 DeepSeek → `effort ''`、`degraded true`、`wanted 'xhigh'`；切回 GPT → 恢复 `'xhigh'`、`degraded false`（证明未改写存储） |

### 4.4 `frontend/tests/unit/materials-rerank.test.mjs`

| 位置 | 类型 | 内容 | 理由 |
|---|---|---|---|
| L117 | **更新断言** | `assert.equal(captured.fast, true)` → `assert.equal('fast' in captured, false)`，并追加 `assert.equal('effort' in captured, false)` | 需求 4 要求不再走小模型；新断言更严格（连强度覆盖也禁止） |
| L147 标题 + L156 | **更新** | 标题改 `rewrite: 调用参数不带 fast / effort，由 complete 按记忆管理预设决定`；L156 同上替换 | 同上 |
| 新增 | `rerank: 可用性按 memorySettings 的结果判断` | `{presets:[{}], model:'m', preset:null}` → `no-preset`；`{presets:[{}], model:'', preset:{id:'p'}}` → `no-model`；`{presets:[{}], model:'m', preset:{id:'p'}}` → `ok`；原 L124-128 三条保持 |
| 新增 | `discoverTimeouts：按思考强度分档，改写封顶 20 秒` | `none/minimal/low` → light；`medium` / `''` / `'turbo'` → medium；`high/xhigh/max/ultra` → heavy；三档 `rewrite`、`rerank` 单调不减；所有 `rewrite ≤ 20_000`；heavy `rerank === 90_000` |

### 4.5 `frontend/tests/unit/materials-surfaces.test.mjs`

- 新增 `materials surfaces: 资料检索 AI 辅助走记忆管理预设`：
  - `materials/index.ts` 含 `rerankAvailability(discoverSettings())` 与 `memorySettings(loadAiSettings())`、含 `discoverTimeouts(`、含 `timeoutMs: timeouts().rewrite` 与 `timeoutMs: timeouts().rerank`；
  - `ai/materials.ts` 不含 `fast: true`，仍不含 `from '../ai/settings` / `from './settings` / `from './complete`；
  - `ai/complete.ts` 含 `oneShotSettings(` 与 `OWN_PRESET_KINDS`；
  - `MaterialsPage.vue` 含 `「记忆管理与AI辅助资料排序」用的预设还没有选模型`，不含 `阅读助手用的预设还没有选模型`。
- 原 L46-52（`systemPrefix` / `extraInstructions` 源码断言）保持通过。

### 4.6 `frontend/tests/unit/plan-surfaces.test.mjs`

- 新增 `plan surfaces: 学习规划 AI 不设前端时限`：`ai/plan.ts` 不含 `setTimeout`、`setTimer`、`aiTimeoutMs`、`响应超时`、`from './materials`；动态 `import('../../src/plan/types.ts')` 后 `'aiTimeoutMs' in PLAN_LIMITS === false`、`aiOutputChars === 6000`、`aiCooldownMs === 60_000`。
- 新增 `plan surfaces: 「生成 AI 规划」左边是思考强度选择`：`PlanToday.vue` 含 `aria-label="学习规划的思考强度"`、`'set-effort'`；在 `class="plan-ai-actions"` 到其后第一个 `生成 AI 规划` 之间能找到 `<select`（位置断言，仿照 L18-24 的 nav 写法）；`PlanPage.vue` 含 `:effort="effortView"`、`@set-effort="handleSetEffort"`；`plan/index.ts` 含 `planEffortChoice(`、`aiEffort: prefs.aiEffort`、`PLAN_UI_KEY`。
- 原 L32-41（`.vue` 禁用项）、L43-55（纯层禁用 import）自动覆盖 `normalize.ts` 与 `PlanToday.vue` 的新代码。

### 4.7 🟢 `frontend/tests/unit/settings-labels.test.mjs`（新文件）

- `settings labels: 各处默认预设改名，key 不变`：`AiSettings.vue` 含 `key: 'assistant', label: '阅读助手与学习规划', aria: '阅读助手与学习规划用的预设'`、`key: 'memory', label: '记忆管理与AI辅助资料排序', aria: '记忆管理与AI辅助资料排序用的预设'`、`aria-label="记忆管理与AI辅助资料排序的思考强度"`、`TASKS.map(task => task.label).join('、')`；不含 `label: '阅读助手',` 与 `label: '记忆管理',`；`memory/summarize.ts` 含 `为「记忆管理与AI辅助资料排序」选择一个预设`；`SettingsDialog.vue` 含 `「记忆管理与AI辅助资料排序」用哪个预设`。

### 4.8 组件模拟测试（`tests/sim/`，不在 `npm test` 内）

- `presets-ui.spec.ts:58` 改期望文本（见 2.15）；L57 `data-uses` 期望保持 `'assistant translate explain memory'`（证明 key 未变）；L182 前缀「现在没有模型预设了」保持。
- 有条件时按该文件头部说明临时安装依赖后运行 `npx vitest run tests/sim`；在 HANDOFF 如实记录是否运行。

### 4.9 不需改动、但需确认仍通过的既有测试

- `plan-state.test.mjs`（不涉及 AI；`ai: null` 计划不受 `effort` 字段影响）
- `materials-state.test.mjs`（`rerankAvailable` 由测试注入，形状未变）
- `memory-surfaces.test.mjs`（`complete.ts` 的 `extraInstructions` 原文保留）
- `r7-reading.test.mjs`（新 CSS 不含 `:global(x) .y`）
- `memory-engine.test.mjs`、`memory-presets.test.mjs`（不读被改的常量文本）

---

## 5. 红线核对表与人工走查步骤

### 5.1 红线核对表

| 红线 | 本方案做法 | 核对方式 |
|---|---|---|
| 后端零改动 | 不改 `backend/` 任何文件；`harness.py` 600 秒兜底只核对 | `git diff --stat` 中无 `backend/` |
| `library.sqlite3` schema / `user_version = 1` | 不动；`plan.ai.effort` 只是 `plan.v1.p.<id>` JSON 里的新字段，归一化兼容旧数据 | 后端单测全过；N2 |
| 兼容名不改 | `paperdesk.ai.settings.v1`、`kaizhi.plan.ui.v1`、`assistantPreset` / `memoryPreset` / `memoryEffort`、`TASKS.key`、`data-uses`、`com.phydog.reading.python`、`KAIZHI_*`、`X-Kaizhi-Token` 全部保留 | 4.7、sim L57 |
| 旧配置平滑迁移 | `aiEffort` 缺省 `null` → 沿用阅读助手强度；`plan.ai` 无 `effort` → `''`；设置存储结构零变化 | S5、N1、N2 |
| 纯层 DI | `plan/*.ts`（除 `index.ts`）、`ai/plan.ts`、`ai/materials.ts` 不顶层 import sdk / settings / complete；新纯函数放 `ai/settings.mjs` 与 `plan/normalize.ts` | `plan-surfaces` L43-66、`materials-surfaces` L54-59 |
| `.vue` 安全 | 无 `fetch(`、`v-html`、`<a `、`:global(x) .y` | `plan-surfaces` L32-41、`materials-surfaces` L22-28 / L61-67、`r7-reading` L92-100 |
| `import type` 单独写 | `plan/index.ts`、`plan/normalize.ts`、`PlanToday.vue`、`PlanPage.vue` 的类型导入均单独一行 | Node 单测能加载 `.ts`；`vue-tsc` 通过 |
| 8 组外观 | 新控件只用 `--muted` 与全局 `select` 规则，无新增颜色 token | 5.2 E 组走查 |
| 测试只增不弱化 | 1 项替换（需求改变）、2 处断言收紧、17 项新增 | 第 4 节 |
| 三件套全过 | 见第 3 节命令 | 交付记录写入 HANDOFF |
| 不改 `VERSION`、小粒度提交 | C1–C7 | `git log --oneline` |

### 5.2 人工走查（普通用户照着点，每步写明「对 / 错」怎么判断）

**准备**：至少两个模型预设，例如「DeepSeek Flash」和「GPT-5.4 Mini」（或你已有的自定义接口预设），都能通过「测试连接」。

**A. 设置页改名（需求 1、4）**

1. 打开 设置 → AI，往下看「各处默认预设」。
   - ✅ 第一行标题是「阅读助手与学习规划」，第四行标题是「记忆管理与AI辅助资料排序」，第四行右边仍有「思考强度」。
   - ❌ 仍显示「阅读助手」「记忆管理」，或第四行的思考强度不见了。
2. 读这一组下面的灰色说明。
   - ✅ 提到「学习规划的思考强度在学习规划页单独选」，并提到「资料检索的 AI 辅助（查询改写、候选重排）都照用这里的模型和强度」。
3. 把第四行的思考强度改成「高」。
   - ✅ 弹出确认框，内容提到「资料检索的 AI 辅助每次搜索也会用到」；点「取消」后仍是原来的档位。
   - ✅ 确认后下方出现橙色提示「当前为高强度：自动记忆更新可能消耗较多额度，资料检索的 AI 辅助也会变慢。」
4. （可选）删光所有预设，再新建一个。
   - ✅ 提示「阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序先都用它」。

**B. 学习规划自选思考强度（需求 2）**

1. 打开「学习规划」，找到「今日复习建议 → AI 规划建议」。
   - ✅ 「生成 AI 规划」按钮左边多了「思考强度 [下拉框]」。
2. 不要动它，把鼠标停在下拉框上。
   - ✅ 显示的档位就是你在阅读助手输入栏给当前预设选的强度；悬停提示「未单独选择：沿用阅读助手在输入栏选的强度」。
3. 下拉框里看选项。
   - ✅ 第一项永远是「模型默认」。DeepSeek Flash 有「不思考 / 低 / 高 / 最高」；GPT 有「不思考 / 低 / 中 / 高 / 很高」；Kimi、Qwen 只有「模型默认」且下拉框是灰的；自定义接口有「不思考 / 低 / 中 / 高 / 很高」。
4. 选「低」，点「生成 AI 规划」，等它完成。
   - ✅ 标题下出现「生成于 … · 模型名 · 思考强度 低」。
5. 马上再点「重新生成 AI 规划」。
   - ✅ 立刻显示「今日学习状态与思考强度都没有变化，已复用本次 AI 规划」，AI 用量里学习规划的次数**没有增加**。
6. 把下拉框改成「高」，马上点「重新生成」。
   - ✅ 立即开始生成（按钮变成「停止生成」，下拉框变灰）。
   - ❌ 出现「已复用」或「刚生成过规划，请稍候再试」。
7. 生成中点「停止生成」。
   - ✅ 回到可点状态，没有红色错误，本地建议列表不变。
8. 到 设置 → AI 把「阅读助手与学习规划」换成不支持你所选档位的预设（例如选了「很高」后换成 DeepSeek），保存后回到学习规划。
   - ✅ 下拉框显示「模型默认」，下面一行灰字「已选的「很高」当前模型不支持，这次按「模型默认」生成；换回支持它的模型后会自动恢复。」
   - ✅ 再换回 GPT 预设：自动恢复「很高」，灰字消失。
9. 关掉应用重新打开学习规划。
   - ✅ 你选的档位还在。
10. 把窗口拖窄（约 500 像素宽）。
    - ✅ 「思考强度」和按钮各自换行排开，不重叠、不被裁掉。
11. 设置 → 文档库 → 恢复备份过程中（或打开一份「更新版本创建」的只读计划）。
    - ✅ 下拉框和「生成 AI 规划」按钮都是灰的。

**C. 去除学习规划时间上限（需求 3）**

1. 把思考强度选成最高档（DeepSeek「最高」或 GPT「很高」），点「生成 AI 规划」，用手机计时。
   - ✅ 超过 1 分钟仍显示「正在根据你的进度与薄弱点生成建议…思考强度越高用时越长，可随时点「停止生成」。」，最后正常出结果。
   - ❌ 1 分钟左右出现「AI 建议暂不可用…（原因：响应超时）」。
2. 再生成一次，生成中切到「文档库」，再切回「学习规划」。
   - ✅ 回来时按钮是「生成 AI 规划」（上一次请求已取消），没有报错。
3. （可选）断网后生成。
   - ✅ 显示「AI 建议暂不可用，已显示本地建议（原因：…）」，本地建议不变。

**D. 资料检索改用记忆管理预设（需求 4）**

1. 设置 → AI：第一行选 DeepSeek，第四行「记忆管理与AI辅助资料排序」选 GPT-5.4 Mini、强度「低」，保存。
2. 打开「资料检索」，确认「AI 辅助」开关打开，搜「计网 期末」。
   - ✅ 显示「已按「计算机网络 期末试卷」检索」，结果上方写「前 N 条已由 AI 重新排序，并附上理由」。
3. 打开 AI 用量面板。
   - ✅ 「资料检索」那一项的请求记在 **GPT-5.4 Mini** 名下，而不是 deepseek-flash。
4. 「没选模型」这种状态在界面里造不出来（`AiSettings.vue:279` 保存预设时会拦「请填写模型名称」，只有旧版本遗留数据才会出现），这句提示由 4.4 / 4.5 的单测覆盖，人工不用测。可选：在**测试用的数据目录**里删光所有预设，再到资料检索搜一次。
   - ✅ 结果按本地相关度排序，上方写「按本地相关度排序。配置 AI 预设后，可让模型挑选并说明理由。」并有「去设置」。
   - ⚠️ 不要在日常使用的配置里删预设：密钥要重新填。
5. 把第四行强度改成「高」，再搜一个新词。
   - ✅ 搜索会慢一些（改写最多等约 20 秒，等不到就用原话），结果照常出现；AI 排序在约 1.5 分钟内完成，或显示「AI 排序没有完成，已按本地相关度排序」。
6. 打开「记忆管理」页。
   - ✅ 页面名仍是「记忆管理」，记忆设置区显示「记忆总结使用：GPT-5.4 Mini … · 思考强度 …」，和第四行一致。

**E. 四种外观 × 明暗（8 组）**

设置 → 外观，依次选「液态玻璃」「新液态玻璃」「暖色极简」「铅笔草稿」，每种分别切「浅色」「深色」，回到学习规划看「思考强度」下拉框：

- ✅ 文字清楚、右侧下拉箭头可见、按 Tab 聚焦时有描边、打开后选项底色正常；禁用时整体变淡；与「生成 AI 规划」按钮高度对齐。
- 同时在设置页确认第一、四行的长标题没有被截断或挤压下拉框。

**F. 兼容性**

1. 升级前已有的 AI 规划仍显示，标题下没有「思考强度」字样（旧结果按模型默认处理）。
2. 升级后同一天第一次点「重新生成」，若你在输入栏选过非默认强度，可能会重新生成一次（预期行为）。

---

## 6. 文档同步清单

### 6.1 `USAGE.md`

| 行 | 旧句 | 新句 |
|---|---|---|
| L40 | `4. 给阅读助手、翻译、快速解释选默认预设，可以共用一个，也可以分开。` | `4. 在「各处默认预设」里给四处用途选预设（可以共用一个，也可以分开）：阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序。` |
| L140 | `- 记忆总结使用 设置 → AI → 各处默认预设 里「记忆管理」那一行选的预设与思考强度（…）。…` | `- 记忆总结和资料检索的 AI 辅助都使用 设置 → AI → 各处默认预设 里「记忆管理与AI辅助资料排序」那一行选的预设与思考强度（默认推荐低档，切到高强度会二次确认并常驻提示）。记忆页只读显示，点「去 设置 → AI 修改」跳转。` |
| L151 | `…都用阅读助手预设对应的小模型，用量计入「资料检索」。…` | `…都用 设置 → AI 里「记忆管理与AI辅助资料排序」那一行的预设、模型和思考强度（照用，不换小模型、不降强度），用量计入「资料检索」。…（句末追加）思考强度越高越慢：改写最多等约 12 / 15 / 20 秒（低 / 中或模型默认 / 高及以上），等不到就用原话搜索；重排最多等约 30 / 60 / 90 秒。` |
| L157 | `「各处默认预设」里现在有四行：阅读助手、翻译、快速解释、记忆管理；记忆管理一行同时选预设和思考强度。` | `「各处默认预设」里有四行：阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序；最后一行同时选预设和思考强度。` |
| L186 末尾追加 | — | `「生成 AI 规划」按钮左边可以选这次用的思考强度（模型默认 / 不思考 / 低 / 中 / 高…，可选档位随「阅读助手与学习规划」所选模型变化；没单独选过时沿用阅读助手输入栏里选的强度）。选择只保存在本机、只影响学习规划。生成不设时间上限，思考强度高时可能要几分钟，可随时点「停止生成」；同一天学习状态和思考强度都没变时直接复用上次结果，换了强度可以立刻重新生成。` |
| L230 | `模型预设（包括「记忆管理」用哪个预设和思考强度）保存在本机…` | `模型预设（包括「记忆管理与AI辅助资料排序」用哪个预设和思考强度、学习规划自选的思考强度）保存在本机…` |
| L248 | `…在 设置 → AI 把「记忆管理」的思考强度设为模型默认或低。` | `…在 设置 → AI 把「记忆管理与AI辅助资料排序」的思考强度设为低（注意这一档也用于资料检索的 AI 辅助；DeepSeek 的「模型默认」其实是高思考）。` |

### 6.2 `README.md`

| 行 | 修改 |
|---|---|
| L12 | `配置 AI 预设后可生成个性化学习规划与里程碑（…）` → 追加「，可在按钮旁自选思考强度，生成不限时、可随时停止」 |
| L18 | `配置了 AI 预设时，先由模型把口语改写…` → `配置了 AI 预设时，用「记忆管理与AI辅助资料排序」那一行的预设与思考强度，先由模型把口语改写…` |
| L181 | `模型预设（包括「记忆管理」用的预设与思考强度）保存在本机` → `模型预设（包括「记忆管理与AI辅助资料排序」用的预设与思考强度、学习规划自选的思考强度）保存在本机` |
| L183 | `会先把你输入的搜索词发给你选的模型服务商` → `会先把你输入的搜索词发给「记忆管理与AI辅助资料排序」那一行所选预设的模型服务商` |

### 6.3 `docs/STRUCTURE.md`

| 行 | 修改 |
|---|---|
| L158 | 追加：`oneShotSettings` / `OWN_PRESET_KINDS`（一次性调用路由，资料检索走记忆管理那一行）、`resolveEffort` / `planEffortChoice`（学习规划强度） |
| L161 | 追加：`discover` 用记忆管理预设的模型与强度；`effort` 选项供学习规划覆盖强度 |
| L274 | `「各处默认预设」四行（含记忆管理与思考强度）` → `「各处默认预设」四行：阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序（含思考强度）` |
| L480 | `loadAiSettings()` → `memorySettings(loadAiSettings())`（可用性与按思考强度分档的超时） |
| L483 | 追加 `DISCOVER_TIMEOUTS` / `discoverTimeouts`；`rerankAvailability` 改为接收 `memorySettings` 结果 |
| L614 | `60s 超时与静默回退` → `不设前端时限（「停止生成」可取消，Harness 600s 兜底）、可选思考强度、静默回退；planAvailability` |

### 6.4 `docs/HANDOFF.md`

- 文末新增一节 `## 学习规划思考强度 · 去除规划时限 · 资料检索改用记忆管理预设（待发版）`，包含：需求与决策摘要（D1–D4）、改动文件清单、`kaizhi.plan.ui.v1` 新字段 `aiEffort` 与 `plan.v1.p.<id>` 的 `ai.effort`、已知行为（1.0 表 #12、#17，升级当天可能多重算一次）、三件套实测结果与 sim 是否运行。
- L294（1.2.0 历史记录「`fast:true`、阅读助手预设」）：保留原文，句末加「（之后改为记忆管理那一行的预设与强度，见文末）」。
- L461 `kaizhi.plan.ui.v1`（当前选中计划与筛选偏好）→ 更正为「设备本地 UI 偏好：折叠状态、上次标签页、学习规划自选的思考强度 `aiEffort`」。

### 6.5 `docs/plan-study-dashboard-and-ocr.md`（历史设计文档）

- 不改正文；在 L292（`aiTimeoutMs: 60_000`）、L1068（`超时 60s`）、L1111（复用 `rerankAvailability`）、L1781（`60 s 超时`）附近各加一行引用块：`> 后续变更：已去掉前端 60 秒时限并改用 planAvailability，见 docs/plan-ai-effort-and-discover-preset.md。`

### 6.6 不需要改的文档

- `docs/作品说明文档.tex`：只提到「单请求超时 600 s」（L168），仍然准确；记忆总结配置描述（L506）不涉及行名。若后续要写新功能再另行补充。
- `docs/release-notes-*.md`：历史发布说明不改；发版时新建下一版发布说明。
