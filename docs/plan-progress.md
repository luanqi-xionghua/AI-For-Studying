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

- **当前里程碑**：M4（OCR 后端）与 M5（OCR 接入阅读器）均已编码完成并通过全部测试与冒烟；停在「必停节点 4」，向用户列出 B1–B12 / C1–C10 手动走查所需的真实扫描版 PDF 素材类型，等待用户反馈或确认继续推进 M6。
- **分支**：`feat/plan-and-ocr`（基于 `main@f37cfaf`，v1.3.0）
- **版本文件**：未改动（仍为 `1.3.0`）
- **最新测试数字（M5 完成后）**：
  - 前端单测：`npm.cmd --prefix frontend test` → **744/744** 通过（基线 690 + M1 25 + M2 7 + M3 6 + M5 16）
  - 前端构建：`npm.cmd --prefix frontend run build` → 通过（`vue-tsc --noEmit` + `vite build`）
  - 后端单测：`.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v` → **Ran 138 tests, OK (skipped=2)**（含前后端 OCR 阈值一致性断言；`KAIZHI_TEST_OCR=1` 实测 `test_ocr_worker` 1/1 通过）
  - Qt 桌面冒烟：`.\.venv\Scripts\python.exe backend\main.py --smoke` → 退出码 **0**
  - 打包自检（M4）：`.\scripts\build-windows.ps1 -Test` → `--harness-smoke`、`--smoke`、`--ocr-smoke` 三项全过；解包增量 **+1,296,370 B（+1.24 MiB）**（< 3 MB 上限，无 `numpy`）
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
- [x] 已由用户确认 M2/M3 暂不需要微调，批准联网安装 pywinrt 并推进至 M4-0

### 已有提交记录（`feat/plan-and-ocr`）
- `d62ac21` `docs: 添加学习规划与 OCR 改造方案及进度日志`
- `ec6fe8b` `feat(plan): 学习规划数据模型、离线规则与状态机`（M1）
- `2d46308` `feat(plan): 学习规划页面与侧栏入口`（M2a）
- `27b56ef` `feat(plan): 今日建议一键直达阅读、测试、对话与资料检索`（M2b）
- `c5d8330` `feat(plan): AI 规划（严格 JSON、校验与静默回退）`（M3）
- `f3cd2a2` `docs: 回填 M4-0 OCR 技术验证实测结论与进度日志`（M4-0）
- `4e47b6a` `feat(ocr): 识别缓存库与纯函数`（M4-1）
- `1ac0b60` `feat(ocr): 识别子进程与 --ocr-smoke`（M4-2）
- `5e7e634` `feat(ocr): OCR 命令接入本机服务白名单`（M4-3）
- `14f670d` `build: 打包 QtPdf 与 Windows OCR 绑定`（M4-4）
- `8ae2dce` `docs: 更新 M4 OCR 后端完成进度日志`
- `4e5cf94` `feat(ocr): 前端识别客户端与合成文字层`（M5a）
- `6bb4f4b` `feat(ocr): 阅读器扫描页提示、单页识别与书内搜索`（M5b）
- `6c88b01` `feat(ocr): 设置页扫描版识别分组`（M5c）

### M4 OCR 后端（全部完成）
- [x] **M4-0 技术验证 spike（全部通过，未触发否决门）**：
  - [x] 已在 `.venv` 安装 7 个 `pywinrt` 包（总 wheel ≈ 394 kB，零 `numpy`）：
    - `winrt-runtime==4.2.1`（仅依赖 `typing-extensions==4.16.0`）
    - `winrt-Windows.Media.Ocr==4!10.0.28000.2957`
    - `winrt-Windows.Graphics.Imaging==4!10.0.28000.2957`
    - `winrt-Windows.Storage.Streams==4!10.0.28000.2957`
    - `winrt-Windows.Foundation==4!10.0.28000.2957`
    - `winrt-Windows.Foundation.Collections==4!10.0.28000.2957`
    - `winrt-Windows.Globalization==4!10.0.28000.2957`
  - [x] 确切导入名与 apartment API：`winrt.runtime.init_apartment(winrt.runtime.MTA)`、`winrt.windows.media.ocr.OcrEngine`、`winrt.windows.graphics.imaging.{SoftwareBitmap,BitmapPixelFormat,BitmapAlphaMode}`、`winrt.windows.storage.streams.DataWriter`、`winrt.windows.globalization.Language`；本机可用语言 `['zh-Hans-CN']`，`max_image_dimension = 10000`。
  - [x] `QT_QPA_PLATFORM=offscreen` + `QGuiApplication` + `QPdfDocument.render` 在 `init_apartment(MTA)` 下稳定可用。
  - [x] `QImage(Format_ARGB32_Premultiplied)` → `DataWriter.write_bytes` → `SoftwareBitmap.create_copy_from_buffer(..., BGRA8, w, h, PREMULTIPLIED)` 直接可用，无需 PNG `BitmapDecoder` 备选。
  - [x] 中文样页确认 WinRT 原始 `line.text` 带字间空格（如 `"线 性 代 数 and Matrix Theory"`），`join_words` 干净消除为 `"线性代数 and Matrix Theory"`。
  - [x] 坐标对齐实测（对比真实 `pdfjs-dist` `getViewport({scale:1})`）：P1 最大误差 **0.13%**、P2 `/Rotate 90` **0.14%**、P3 `/CropBox` **0.15%**（远低于 2% 门槛，矩阵往返误差 0.0000 pt）。
  - [x] 10 页 A4 200 dpi 密集排布（28 行/页）计时：**p50 = 375.0 ms**，**p95 = 385.5 ms**；连续 50 页均速 375.3 ms/页，零异常。
- [x] `backend/services/ocr_core.py` + `tests/test_ocr_core.py`（13 项）+ `backend/services/ocr.py` + `tests/test_ocr_service.py`（10 项）
- [x] `backend/services/ocr_worker.py` + `backend/main.py`（`--ocr-worker`/`--ocr-smoke`）+ `backend/scripts/ocr_smoke.py` + `tests/test_ocr_worker.py`（`KAIZHI_TEST_OCR=1` 实测通过，`--ocr-smoke` 退出码 0）
- [x] `backend/api/server.py`（`OCR` 白名单、`self.ocr`、`clear()`、`close()`）+ `tests/test_ocr_server.py`（5 项）
- [x] `backend/requirements.txt` + `scripts/build-windows.ps1` + `THIRD_PARTY_NOTICES.md` + `build-windows.ps1 -Test` 全过（三项打包冒烟均过，解包增量 +1.24 MiB < 3 MB，无 numpy）
- [x] 红线自查通过（`library.py` 及全部禁止修改文件零改动、`VERSION` 未改、兼容名未改、零文件写原 PDF、错误与日志均不含本机路径）

### M5 OCR 接入阅读器（代码与单测全部完成，待真实扫描 PDF 走查 B1–B12）
- [x] `frontend/src/ocr/{types,client,probe,synth,source,state,index}.ts`；`sdk/python.ts` 的 `PROGRESS_ONLY` 加 `'ocr_batch'`
- [x] `reader/core/continuous.mjs`（`textContentFor` 选项 + L178）；`reader/continuous.mjs`（L334 + `refreshText`）
- [x] `reader/search.mjs`（`augment` 选项）
- [x] `components/reader/OcrBanner.vue` + `components/reader/PdfReader.vue`（`ocrEnabled`、`textContentFor`、`onPageReady` 跳过 `ocrSubstituted` 替身页、600ms 防抖自动单页识别、32×32 空白页快筛、`augment`、`ocrCopyPage`）
- [x] `App.vue`（`:ocr-enabled="entry.doc.kind === 'pdf'"`、阅读器右键「复制本页识别文字」）+ `styles/themes.css`（warm/sketch 覆写）
- [x] `plan/index.ts`（`ocrEnabled: () => isOcrAvailable()`、`sources.probe` 接 `ocr.probe`）
- [x] `components/settings/SettingsDialog.vue`（「文档库」页新增「扫描版识别（OCR）」分组 + `ConfirmDialog` 清空确认）
- [x] 单测：`ocr-probe`（4 项）、`ocr-synth`（2 项）、`ocr-source`（2 项）、`ocr-search`（2 项）、`ocr-surfaces`（6 项），且后端 `test_ocr_core.py` 的 `test_thresholds_match_frontend` 已启用无条件强校验
- [x] 红线自查通过（所有禁止修改文件零改动、OCR 替身页严禁写入 `indexedText`/`document_text`、`ocr/*.ts` 无 `fetch(`、纯层无 `sdk` 导入）
- [ ] 待用户准备真实扫描版 PDF 素材并走查 B1–B12（节点 4）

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
8. **`QT_QPA_PLATFORM=offscreen` 下系统字体库为空（M4-0 实测发现）**：Windows 上 Qt `offscreen` 平台插件不会自动枚举系统字体（`QFontDatabase.families() == []`），用 `QPainter.drawText` 生成测试图片 PDF 时会画出缺字方框导致 OCR 返回 0 行。生产 `ocr_worker.py` 仅使用 PDFium 渲染已有扫描图像不受影响，但 `backend/scripts/ocr_smoke.py` 与 `test_ocr_worker.py` 在 `offscreen` 模式下生成图片 PDF 时必须显式 `QFontDatabase.addApplicationFont` 加载 Windows 系统字体（如 `C:\Windows\Fonts\msyh.ttc` / `simhei.ttf` / `arial.ttf`）。
9. **pywinrt 4.2.1 携带 `_table.pywinrt` 与官方 PyInstaller hook（M4-0 实测发现）**：`winrt-runtime 4.2.1` 自带 `winrt/__pyinstaller/hook-winrt.py`，自动收集所有 `winrt/windows/*/_table.pywinrt` 元数据表与对应子模块；M4 打包脚本在保留官方 hook 生效的基础上，仍按方案加 `--hidden-import=PySide6.QtPdf` 与 `--collect-submodules winrt`，已通过冻结版 `--ocr-smoke` 实测验证通过。
10. **Python 3.13 子进程 `BufferedReader` 退出锁死与 Windows PDF 文件句柄释放（M4 实测发现）**：daemon 读线程若直接阻塞在 `sys.stdin.buffer.readline()`，主线程收到 `quit` 退出解释器时会触发 Python 3.13 `_enter_buffered_busy` 致命错误卡死。`ocr_worker.py` 改为底层 `os.read(in_fd)` / `os.write(out_fd)`，释放 `QPdfDocument` 与 `loop` 后立即 `os._exit(0)`，实测 `quit` 毫秒级退出；另加入 2 秒无请求自动 `close_doc()` 释放只读 PDF 文件句柄，避免 Windows 上用户替换/移动原 PDF 时提示文件被占用（worker 进程与 WinRT 引擎仍保持 60 秒热态）。
11. **`PdfReader.vue` 替身页判定与空白页快筛（M5b 设计补充）**：在 `OcrSource.textContentFor(pdfPage, onInspect)` 增加回调，记录原始 PDF 合并 OCR 前的真实可见字数 `realChars` 与 `substituted` 标记，从而确保 `onPageReady` 精确识别替身页并提前返回（杜绝 OCR 文字进入 `indexedText` / `document_text`）；同时对无文字页在已渲染 canvas 上做 32×32 极速墨迹率采样（< 0.4% 判空白页），使纯空白页在不发起后端 probe 的情况下也能做到「不提示、不识别」。

---

## 下一步

1. 停在「必停节点 4」：等待用户准备真实扫描版 PDF 素材进行 B1–B12 手动验证（或确认直接推进 M6 编码与单测，待 M6 完成后一并做 B1–B12 + C1–C10 完整验收）。
2. **M6（OCR 进入 AI / 模拟测试 / 文档库搜索 + 批量细节 + 可选路线 C + 文档更新与发布自检）**。
