# 阅迁星穹改造实施进度日志（学习规划看板 + 扫描版 PDF 按需轻量 OCR）

> 方案文档：`docs/plan-study-dashboard-and-ocr.md`（已从用户附件同步）。
> 本日志用于长对话或换新对话接力：接手 AI 只需阅读本文件与 `docs/plan-study-dashboard-and-ocr.md` 即可无损继续。

---

## 执行规则（原样抄录，接力沿用）

- **顺序**：M0 → M1 → M2 → M3 → M4（先做 M4-0 技术验证）→ M5 → M6，严格按方案 §5 的勾选项逐条完成。
- **分支**：在 `feat/plan-and-ocr` 分支上工作；按方案约定的粒度和提交信息本地 `git commit`。**不要 push，不要打 tag，不要发 GitHub Release，不要改 VERSION 版本号**（发布我之后单独决定）。
- **不要把无关的未跟踪文件纳入提交**（例如 `docs/images/ch5/`、`docs/作品说明文档*` 等）；每次提交前用 `git status` 确认只提交本任务相关文件。
- **每个提交前都必须跑通「三件套」**，失败就先修好再提交，不允许带着失败的测试往下走：
  - `npm.cmd --prefix frontend test`
  - `npm.cmd --prefix frontend run build`
  - `.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v`
- **每个里程碑提交前逐条对照附录 B 红线核对表自查**，尤其：`library.py` 不改、`library.sqlite3` schema 与 `user_version=1` 不变、兼容命名不改、新键名合规并接入 `storage-gate`、OCR 缓存独立于书库且不进备份、所有新后端命令走 `server.py` 白名单与令牌校验、返回值和错误文本不含本机路径、四种外观 + 明暗模式都适配。
- **新增测试只增不删**：不允许为了让测试通过而删除或弱化既有断言；确需修改既有断言时，在进度日志里写明原因。
- 遇到方案没覆盖的细节，选**最保守、最小侵入、可单独 revert** 的做法，并记进日志。
- 不要碰我的真实书库（`%APPDATA%\com.phydog.reading.python`）：所有冒烟、走查一律用临时 `--data-dir`。

## 必须停下来找我的节点（其余时间请连续推进，不用每步问我）

1. **M2 完成后**：给我一份「看板手动走查清单」（对应方案 §6.3 的 A1–A10，写成我能照着点的步骤），告诉我怎么启动源码版（`.\.venv\Scripts\python.exe backend\main.py`）。我走查反馈后再继续；如果我暂时没回复，你可以先继续做 M3 的纯代码与单测部分。
2. **M3 完成后**：AI 规划需要真实 API Key 验证（方案 M3 的「手工生成 3 次」），这一步由我来做，你给我操作步骤和判断标准。
3. **M4-0 技术验证结束时**：汇报 pywinrt 实际版本、导入名、计时结果（p50 / p95），以及是否触发「否决门」。**如果触发否决门**，按方案改走「仅路线 C（识图模型单页识别）」，先给我一段说明再继续。
4. **需要真实扫描版 PDF 测试素材时**（M5 的 B1–B12、M6 的 C1–C10）：这些素材不入库，你列出需要的文件类型，我准备好后把路径告诉你。
5. **任何需要联网安装依赖、改打包脚本前**，简要说明要装什么、为什么、对安装包体积的影响（方案要求解包增量 < 3 MB、安装包 ≤ 198,500,000 B）。
6. 发现方案本身有**会违反红线或明显行不通**的设计时，先停下说明，不要硬做。

## 每个里程碑结束时给我的汇报格式

```
## M? 完成汇报
- 做了什么（大白话 3–5 句）
- 提交列表（hash + 提交信息）
- 测试数字：前端 X/X，后端 Ran N tests OK (skipped=?)
- 与方案的偏差及原因
- 需要我手动验证的内容（步骤 + 怎么判断通过）
- 下一步
```

---

## 当前状态

- **当前里程碑**：M3 已完成（停在「必停节点 2」等待用户真实 API Key 手工生成 3 次验证，及「节点 5」联网安装 pywinrt 做 M4-0 技术验证的确认）
- **分支**：`feat/plan-and-ocr`（基于 `main@f37cfaf`，v1.3.0）
- **版本文件**：未改动（仍为 `1.3.0`）
- **最新测试数字（M3 完成后）**：
  - 前端单测：`npm.cmd --prefix frontend test` → **728/728** 通过（基线 690 + M1 25 + M2 7 + M3 6）
  - 前端构建：`npm.cmd --prefix frontend run build` → 通过（`vue-tsc --noEmit` + `vite build`）
  - 后端单测：`.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v` → **Ran 109 tests, OK (skipped=1)**
  - v1.3.0 安装包大小基线：`196,905,352 B`

---

## 里程碑进度清单

### M0 基线
- [x] 复制附件方案至 `docs/plan-study-dashboard-and-ocr.md`
- [x] 完整通读方案文档、`docs/HANDOFF.md`、`README.md` 及 M1/M2 相关源文件
- [x] 从 `main@f37cfaf` 建立分支 `feat/plan-and-ocr`
- [x] 跑通三件套并记录基线（前端 690/690，构建通过，后端 109 OK skipped=1）
- [x] 记录 1.3.0 安装包字节数：196,905,352 B
- [x] 新建本进度日志 `docs/plan-progress.md`
- [ ] 测试素材准备（扫描版教材/试卷/拍照 PDF/加密 PDF/图片封面 PDF）：延至 M4-0 / M5 前由用户按清单提供，不入库

### M1 学习规划：纯层与存储（无界面）
- [x] `frontend/src/plan/types.ts`
- [x] `frontend/src/plan/normalize.ts`
- [x] `frontend/src/plan/rules.ts`
- [x] `frontend/src/plan/aggregate.ts`
- [x] `frontend/src/plan/storage.ts`
- [x] `frontend/src/plan/state.ts`
- [x] `frontend/src/plan/index.ts`
- [x] 单测：`plan-normalize`、`plan-rules`、`plan-aggregate`、`plan-storage`、`plan-state`（共 25 项全部通过）
- [x] 红线自查通过（`library.py` 未改、settings 键合规、无 `onLearningEvent`、对 `exam.v1.*`/`memory.v1.*` 零写入）

### M2 看板页面、侧栏入口与一键动作
- [x] `components/ui/AppIcon.vue` 新增 `plan` 图标
- [x] `components/plan/*.vue` 8 个组件（`PlanPage`、`PlanSidebar`、`PlanEditor`、`PlanOverview`、`PlanToday`、`PlanTasks`、`PlanWeakCard`、`PlanEmpty`）+ `styles/themes.css` 暖色/草稿覆写
- [x] `App.vue` 接线（`Page += 'plan'`、侧栏首位、右键菜单、快捷键、`planDocuments`、`openDocumentAt`、`pendingJump`、`runPlanAction`、三个一次性 ref）
- [x] `ExamPage.vue`：`initialDocId` / `initialRequirement` / `focus-applied`（遵守 `examBusy()`，总行数 313 ≤ 350）
- [x] `MaterialsPage.vue`：`initialQuery` / `query-applied`（并补齐 `defineExpose({ focusSearch })`）
- [x] `ChatModePage.vue`：`initialPrompt` / `prompt-applied`（仅预填 `draft`，不自动发送）
- [x] `settings/model.ts`：快捷键 `plan`（`Ctrl+Shift+KeyP`）与冲突安全迁移
- [x] 单测：`plan-surfaces.test.mjs`（5 项）、`settings.test.mjs` 增补 2 项
- [x] 红线自查通过（`backend/` 零改动、`package.json` 版本号未改、兼容名未改、`planDocuments` 无 `path`、无 `v-html`/`<a>`/`:global`）
- [x] 已停下来向用户交付 M2 手动走查清单（A1–A10），等待反馈

### M3 AI 规划智能体
- [x] `frontend/src/ai/usage.ts`：`UsageKind` 加 `'plan'`，`USAGE_KINDS.plan = '学习规划'`
- [x] `frontend/src/plan/prompts.ts`：`PLAN_SYSTEM`、`buildPlanPrompt`、`planInputHash`（书目 D1…Dn 编号化，无 docId/path，备注用 `<<<备注…备注>>>` 隔离）
- [x] `frontend/src/ai/plan.ts`：`createPlanAi({ complete, settings })`、`parsePlanJson`、`validatePlanAi`（60 s 超时、6000 字中止、未知书丢弃、越界 pages 退回上次页、晚于考试里程碑拒收、URL 剥离、< 3 条动作回退）
- [x] `frontend/src/plan/state.ts`：同日同 `inputHash` 复用 + 60 s 冷却 + 静默回退保留本地建议
- [x] `frontend/src/plan/index.ts` 与 `PlanPage.vue` / `PlanToday.vue`：注入真实 AI、启用 AI 规划卡片与「采纳全部里程碑」反馈
- [x] 单测：`frontend/tests/unit/plan-ai.test.mjs`（6 项）+ `plan-surfaces.test.mjs` 增补 AI 边界检查
- [x] 红线自查通过（`backend/` 仍零改动、`VERSION` 未改、无 `fetch(`、无路径泄漏）
- [ ] 待用户使用真实 API Key 手工生成 3 次验收（节点 2）

### 已有提交记录（`feat/plan-and-ocr`）
- `d62ac21` `docs: 添加学习规划与 OCR 改造方案及进度日志`
- `ec6fe8b` `feat(plan): 学习规划数据模型、离线规则与状态机`（M1）
- `2d46308` `feat(plan): 学习规划页面与侧栏入口`（M2a）
- `27b56ef` `feat(plan): 今日建议一键直达阅读、测试、对话与资料检索`（M2b）
- 本提交 `feat(plan): AI 规划（严格 JSON、校验与静默回退）`（M3）

### M4 OCR 后端（先做 M4-0 技术验证）
- [ ] 待开始

### M5 OCR 接入阅读器
- [ ] 待开始

### M6 OCR 进入 AI / 模拟测试 / 文档库搜索 + 批量识别 + 文档更新
- [ ] 待开始

---

## 核对源码发现的偏差与技术决定

1. **`shared/storage-gate.ts` 的 `freeze` 返回类型为 `void`**：方案 §1.7 与 §4.3 写 `store.freeze(): Promise<void>`；真实 `StorageParticipant` 定义为 `{ flush(): Promise<void>; freeze(): void; unfreeze(): void }`。决定：`createPlanStore` 内部 `freeze()` 仍返回 `Promise<void>`（方便单测 await 在途写入落完），`plan/index.ts` 接入 `joinStorageGate` 时写成 `freeze: () => { void store.freeze() }`。
2. **`ui/save-errors.ts` 的 `reportSaveFailure` 签名**：真实签名为 `(id: string, label: string, error: unknown, retry: () => Promise<void>)`（4 参数）。决定：`PlanStorageDeps.reportFailure` 签名为 `(key: string, error: unknown, retry?: () => Promise<void>) => void`，单测可以只关心前 2 个参数，`plan/index.ts` 接入时传 `reportSaveFailure(key, '学习规划保存失败', error, retry ?? (() => store.flush()))`。
3. **`App.vue` 侧栏 `mode-nav` 选中样式**：真实代码（L1905–1908）采用 `:class="{ selected: page === '...' }"` 与 `:aria-current="page === '...' ? 'page' : undefined"`（而非方案示例里的 `active`）。决定：严格照抄相邻按钮写法（`:class="{ selected: page === 'plan' && !active }"` 保持与阅读态一致——注意切去打开文档时 `showDocument` 会设 `page.value = 'library'`，因此 `page === 'plan'` 与 `page === 'plan' && !active` 等价，写 `selected: page === 'plan'` 与相邻按钮完全一致）。
4. **`MaterialsPage.vue` 缺少 `defineExpose({ focusSearch })`**：`App.vue` L1744 调用 `materialsPage.value?.focusSearch?.()`，但 `MaterialsPage.vue` 当前只定义了 `focusSearch()` 函数而未 expose。M2b 改 `MaterialsPage.vue` 时顺手补上 `defineExpose({ focusSearch })`。
5. **`ExamPage.vue` 行数测试上限**：既有单测 `exam-surfaces.test.mjs` 断言 `ExamPage.vue` 不超过 350 行（现 298 行）。M2b 新增 `initialDocId` / `initialRequirement` 逻辑将保持精简，控制在 320 行以内。
6. **全局 checkbox 样式为 iOS 开关**：`styles.css` L142 将所有 `input[type='checkbox']` 渲染为 38×23px 的开关。决定：看板任务勾选框使用 `<button type="button" role="checkbox" :aria-checked="...">`，视觉更贴合待办勾选且保留完整键盘/无障碍语义。
7. **`App.vue` 的 `pendingJump` 消费时机**：首次冷打开 PDF 时，`watch(reader)` 触发早于 PDF 解析完成，`goToPage` 需在 `cacheReader` 的 `ready` 回调里消费（复用已打开的标签页则同时兜底于 `watch(reader)`）；此外 `showDocument` 内部会调用 `pauseReader()`，因此 `pauseReader` / `leaveFocus` 仅在 `active.value?.id === pendingJump.id` 时才清空 `pendingJump`，避免刚设置的跳页意图在开书瞬间被清掉。

---

## 下一步

1. 用户使用真实 API Key 验证 M3（手工生成 3 次、查看 `/usage` 用量页、断网验证静默回退）。
2. 获用户确认联网安装 `pywinrt` 7 个轻量系统绑定包（总 wheel < 0.5 MiB）后，进入 **M4-0 技术验证 spike**，完成后汇报 pywinrt 版本、导入名、旋转坐标误差与 10 页计时（p50 / p95）及否决门结论。
