# 阅迁星穹 Python 桌面版 · 开发交接

**2026-11-21（上海时间）｜仓库：`luanqi-xionghua/AI-For-Studying`（`main`）｜源码版本：`1.1.5`（发布 tag `v1.1.5`；上一个发行版 `v1.1.1`）**

## 接手先看

以 `README.md` 为运行、打包和发布依据，`USAGE.md` 是给使用者的手册。产品只有 Windows 桌面版：使用者从 Releases 下载安装版或免安装版；开发时运行 `Start.cmd`（源码）。不可把可写数据目录指向别的已有书库；默认书库在 `%APPDATA%\com.phydog.reading.python`。

软件名「阅迁星穹」，发行文件用拼音 ASCII 名 `YueqianXingqiong`（GitHub 会把附件名里的中文改成点号）：程序 `YueqianXingqiong.exe`，发布附件 `YueqianXingqiong-X.Y.Z-setup.exe` / `-portable.zip`，标签 `vX.Y.Z`。**数据目录 `com.phydog.reading.python`、`KAIZHI_*` 环境变量、`kaizhi.*` 存储键、`X-Kaizhi-Token`、Qt 内部应用名 `KaizhiPython` 为兼容既有安装保持不变**：已保存的书库、设置和密钥继续可用，不要顺手改掉。

## 1.0.1 启动回归与验证

- 启动对照：同一台 Windows 主机，在独立桌面上交错启动 1.0.0 单文件和 1.0.1 目录版，各三次，使用独立测试数据目录。从创建进程到首次检测到可见的「阅迁星穹」主窗口，中位数分别为 10.63 秒与 1.34 秒。未重置系统磁盘缓存；这是本机抽样，不是冷启动上限，也不是书架可交互时间。
- 外观回归测试在真实 Qt WebEngine 中延迟设置响应，验证默认风格没有挂载、随后第一次挂载就是保存的风格、启动不调用换肤过渡。首次安装保留暖色、旧设置保留玻璃，主动切换仍沿用原动画。

## Windows 发行与更新

| 项 | 做法 |
| --- | --- |
| 版本号 | 只在 `backend/__init__.py` 的 `VERSION` 改；EXE 版本信息（`scripts/make-version-info.py`）、安装包（`makensis /DVERSION`）、更新器都从这里读 |
| 图标 | `scripts/make-icon.py` 把 `frontend/public/favicon.svg` 渲染成 `frontend/public/app.ico`（16–256 px）；用于 EXE、安装包和窗口 / 任务栏（`backend/core/desktop.py` 设置 `setWindowIcon`） |
| 安装包 | `scripts/installer.nsi`（NSIS 3，Modern UI 2，简体中文）：欢迎页、MIT 许可页、可选桌面快捷方式、选择目录、完成后可运行。按用户安装到 `%LOCALAPPDATA%\Programs\YueqianXingqiong`，不要管理员权限；登记到「设置 → 应用」（HKCU Uninstall 键，含版本、发布者、图标、大小）；附带 `LICENSE.txt` 与 `THIRD_PARTY_NOTICES.md`；程序在运行时会等它关闭。卸载保留书库与设置，并在确认页说明数据位置 |
| 应用内更新 | `backend/services/updates.py`：仓库 `AI-For-Studying`，标签 `vX.Y.Z`（兼容旧的 `python-vX.Y.Z`），附件名见上，校验 GitHub 记录的 SHA-256。安装版以 `/S` 静默安装到原目录（`InstallDirRegKey`），完成后自动重新打开；目录便携版使用同一已验证 setup 的 `/S /PORTABLE` 模式原地更新，不写注册表或快捷方式。旧单文件用户手动迁移一次 |
| 构建 | `scripts\build-windows.ps1 -Test -Release`：测试 → 打包 → 打包后冒烟 → NSIS → `dist\release\`（setup、portable、`SHA256SUMS.txt`）。找不到 `makensis` 时会看 NSIS 默认安装目录 |
| 未做 | 没有代码签名证书，首次运行可能出现 SmartScreen 提示（README / USAGE 已说明）。Anthropic Serif 字体与阅读助手按钮的菊花图标按用户决定原样保留，授权由用户负责（见 `THIRD_PARTY_NOTICES.md`） |

历史验收（1.0.0 发行文件本身）：静默安装到临时目录后，四个文件齐全；「应用」列表显示阅迁星穹 1.0.0、发布者与大小；开始菜单快捷方式存在；EXE 属性的产品名与版本正确；安装完自动重新打开，窗口标题为「阅迁星穹」（用临时书库）；正常关闭后静默卸载，程序、注册表项、快捷方式都已移除，用户数据保留。

## 删除了什么，留下了什么

| 变更 | 接手时要知道的原因 |
| --- | --- |
| 移除整个扩展、浏览器消息 Host、独立 Host 入口、构建/注册/检查脚本及本地旧 Host 产物 | 命令行不再分派扩展消息；只有桌面程序入口；从 1.0.1 起其依赖目录随安装包和 ZIP 一并交付。历史安装如曾注册助手，本轮不自动注销，以免误动既有安装的配置。 |
| 迁出仍在使用的纯前端模块 | PDF 几何、选区、文本索引与渲染基类在 `frontend/src/reader/core/`；文档工具协议、限流队列及 API 地址校验在 `frontend/src/shared/`。桌面阅读、框选、AI 工具仍使用这些实现，不依赖扩展源码。 |
| 移除旧桌面打包/发布工具和旧 UI 验收脚本 | 删除指向原工具链、旧安装包、浏览器预览或已不存在 fixture 的脚本。桌面验收入口改为真实 Qt `--smoke`；不等于所有旧 UI 场景都已有 Qt 自动化覆盖。 |
| 移除独立网页版 | 不再创建浏览器文档库；无桌面令牌的页面只提示从桌面启动。选文件、拖放、全屏、更新和 AI 请求均由桌面桥接处理。Qt WebEngine 是桌面界面的渲染引擎，不能删除。 |
| AI 全部改用 DeepSeek Harness | 已删除 `backend/codex.py`、`native_*` 和旧 HTTP 代理。阅读助手、翻译等任务统一从 Python 转交本机 Harness，使用用户配置端点的 API Key。Windows 路径、SQLite 格式及数据目录保持不变。 |
| 收敛更新逻辑 | 后端 `backend/services/updates.py` 是发布版本与附件选择的唯一实现。测试故意放入比 Python 版本号更高的 `desktop-v…` 反例，防止误装历史版本。 |
| 导入统一走「加入文档」队列 | 删除 `library.importDocuments` 和 `importDroppedDocuments`；按钮、Ctrl+O、右键菜单和拖放都交给 `frontend/src/library/importer.ts` 逐份加入。后端 `import_documents` 的批量接口保留，一次传多个路径仍是全有或全无。 |

## 目录结构整理（仿照 ZhiPath）

11-19 晚按 `ZhiPath-main` 的目录习惯整理：Python 的入口、依赖和测试都收进 `backend/`，后端按职责分层；前端组件按业务分子目录；根目录只留说明、启动脚本和各子工程。全部用 `git mv`，文件历史可用 `git log --follow` 追溯。**行为没有变化**：前后端测试、Qt 冒烟、真实 Word 转换和打包后的 EXE 均重新验证。

| 原位置 | 现位置 |
| --- | --- |
| `run.py` | `backend/main.py`（源码运行 `python backend\main.py`；文件开头把项目根目录放进 `sys.path`，打包时 PyInstaller 加 `--paths .`） |
| `requirements.txt` | `backend/requirements.txt` |
| `tests/` | `backend/tests/`（运行：`python -m unittest discover -s backend/tests -t .`） |
| `backend/server.py` | `backend/api/server.py` |
| `backend/desktop.py`、`backend/windows.py` | `backend/core/` |
| `backend/harness.py` | `backend/runtime/harness.py` |
| `backend/library.py`、`word.py`、`updates.py` | `backend/services/` |
| `backend/pdf_smoke.py`、`harness_smoke.py` | `backend/scripts/` |
| `frontend/src/components/*`（30 个平铺文件） | `components/assistant/`、`translate/`、`reader/`（含 `ink/`）、`library/`、`settings/`、`layout/`、`markdown/`、`ui/` |
| — | 新增 `USAGE.md`（使用手册）和 `docs/images/`（README 截图） |

`harness/` 是独立的 Node 工程，和 `frontend/` 一样留在根目录。打包产物名、数据目录、环境变量都没变。改结构时注意三处按文件位置计算的路径：`backend/main.py` 的 `ROOT`、`backend/runtime/harness.py` 找 `harness/` 的 `parents[2]`、`backend/services/word.py` 启动 `--office` 子进程用的 `backend/main.py`。前端组件之间、测试到组件的相对路径由一次性脚本按旧位置逐条换算，`tests/unit/r7-reading.test.mjs` 也改为递归扫描组件目录。

## 界面改动（11-19 下午）

| 改动 | 行为 | 位置 |
| --- | --- | --- |
| 打开文档时默认开启阅读助手 | 从文档库点开文档或打开新文档时自动打开；已开标签之间切换不强制打开，用户关掉后保持关着 | `frontend/src/App.vue` 的 `showDocument` |
| 修复：退出文档后翻译栏残留 | 翻译助手属于阅读工作区：回文档库时隐藏、回到文档时恢复，关掉最后一个文档时关闭；文档库里 Ctrl+T 与「机翻」不生效 | `App.vue` 的 `translateShown`、`clearWorkspace` |
| 首次安装默认「暖色极简」 | 没有保存过设置**且**文档库为空才算新装，用暖色极简并立即写入设置；已有书的老用户、老设置里缺少界面风格时按液态玻璃处理，外观不变。「恢复默认」回到暖色极简 | `frontend/src/settings/index.ts` 的 `firstRunPreferences`、`model.ts` 的 `LEGACY_UI_STYLE` |
| 「翻译」改为「翻译助手」 | 顶栏按钮与阅读助手同款胶囊；面板标题与提示同步改名（面板宽度 ≤360px 时标题只显示图标，是原有规则） | `App.vue`、`frontend/src/components/translate/TranslatePane.vue` |
| 发行名「阅迁星穹」 | 见「接手先看」；`installer.nsi` 改为带 BOM 的 UTF-8，覆盖安装会清掉旧版快捷方式 | `frontend/index.html`、`App.vue`、`backend/core/desktop.py`、`scripts/installer.nsi` |
| 「加入文档」窗口 | 见下一节 | `frontend/src/components/library/ImportDialog.vue`、`frontend/src/library/importer.ts` |

## 「加入文档」窗口与 Word 转换反馈

- **窗口**：上方拖放区（窗口开着时拖入的文件交给它，不再显示整屏遮罩）兼「选择文件」；下方一行小字说明 PDF / Markdown 原生支持、Word 先转为 PDF；再下面逐份列出状态。全部成功时自动关闭并打开第一份；有失败时保留窗口并给出「打开」按钮。窗口没开时拖入纯 PDF / Markdown 仍直接导入，批次里有 Word 或无法加入的文件才自动弹出。转换中可关闭窗口，后台继续。
- **进度**：`import_documents(paths, onProgress=None)` 在 Word 转换时报告 `office` → `libreoffice` → `adding` 步骤；`backend/api/server.py` 的 `progress` 把它转成 WebSocket 事件通道（与更新下载同一机制），前端 `importDocument` 用 `Channel` 接收。转换工具不报告百分比，所以进度条按时间在每步内逼近上限、只进不退，转换完成才到 100%（`wordProgress`）。
- **失败原因**：`backend/services/word.py` 的 `--office` 子进程用退出码区分 0 成功 / 2 找不到 Word·WPS / 3 打不开或导出失败（可能有密码或已损坏）/ 4 Word·WPS 正开着别的文档；Word·WPS 超时、LibreOffice 缺失 / 失败 / 超时都会拼进原因。导入校验也改为逐项说明：找不到文件、不支持的扩展名、超出大小、文件头与扩展名不符、Markdown 非 UTF-8。Word 失败时界面附带「先另存为 PDF 再加入」的建议。
- **已知限制**：损坏的 Word 可能让 Word / WPS 停在隐藏对话框上，要等满 `TIMEOUT`（100 秒）才失败，且还没有取消按钮。WPS 超时后可能留下无窗口的后台进程（`wpscloudsvr.exe`、`wps.exe`）。

## 本轮验收

- Windows，Python 3.13.5 / PySide6 6.12.0 / Node 26.13.0 / PyInstaller 6.22.3。
- 前端：`npm.cmd --prefix frontend test` **143/143**（含新增 `import-queue.test.mjs`）；类型检查与 Vite 构建通过。Vue 组件模拟测试（`tests/sim/`）在 Harness 重构时为 16/16，下午未重跑：所需测试依赖不在 `package.json` 里，需要临时安装。
- Python：`unittest discover -s backend/tests -t .` **29 项：28 通过，1 跳过**（可选 Office 测试）。新增 `backend/tests/test_import_feedback.py`（导入错误原因、模拟 Word / LibreOffice 缺失、失败、超时、占用时的原因与进度步骤）和进度事件经 HTTP + WebSocket 送达的测试。另开 `KAIZHI_TEST_OFFICE=1` 时 `backend.tests.test_word_integration` 用本机 Word 真实转换通过。
- Qt：`backend\main.py --smoke` 与最终 `dist\YueqianXingqiong.exe` 的 `--smoke`、`--harness-smoke` 均返回 0；临时书库导入合成 PDF（经过新的导入队列）。最终 EXE 的 `--office` 能把真实 .docx 转成有效 PDF，EXE 内含 `ImportDialog` 资源，窗口标题为「阅迁星穹」。
- 界面改动和「加入文档」窗口另用本地脚本驱动隐藏的真实 Qt 窗口（临时书库）逐步检查并截图，覆盖：自动打开阅读助手、翻译助手隐藏 / 恢复 / 关闭、新装暖色极简与老用户保持液态玻璃、真实 Word 转换进度、失败原因与建议、打开文档、纯 PDF 拖入不弹窗。这些脚本是一次性的，未纳入仓库。
- 源码仓库不含 EXE、虚拟环境、依赖缓存、书库、密钥或本地备份；发行文件只在 GitHub Releases。

## 版本控制、恢复与下一步

目标分支原先只有占位 README（`da617d6`）；清理阶段沿用该提交历史，不基于旧主分支，也不推送清理前源码，提交为 `6916ea8`。改动前已在本机保存并校验 303 个源文件的归档。恢复某个已移除文件时，请在独立目录解包比对，不要覆盖正在使用的项目。

**发行仓库是 `luanqi-xionghua/AI-For-Studying` 的 `main`。** 它在仓库自带的 Initial commit 之上合入了原 `AI-For-Reading` 的完整历史（`6916ea8` 清理 → `0ea9f1b` Harness 重构与 11-19 下午的改动 → `5d304a8` 目录结构整理 → 1.0.0 发行改造），所以 `git log --follow` 能追到旧文件。`AI-For-Reading` 的 `main--from-rust-to-python--my-own` 停在 `5d304a8`，不含发行改造。新增的 Node 工程 `harness/`（含 `package-lock.json` 与 `licenses/`）必须随源码提交；`harness/node_modules`、`harness/dist`、`frontend/dist`、`dist/` 是生成物，不入库。

AI 打包会一同封装 Node 与 Harness；使用 `scripts/build-windows.ps1 -Test` 可检查打包好的 EXE 是否能独立完成本机模拟模型请求。打包前先关闭正在运行的阅迁星穹，否则无法覆盖 `dist` 里的文件。首次使用需在设置中填入对应端点的 API Key。

下一轮如改 PDF 或 AI，请同时跑前后端单测和 Qt 冒烟，再手工检查并排阅读、框选和长文档滚动；改导入或 Word 转换时再开 `KAIZHI_TEST_OFFICE=1` 跑一次真实转换。建议的后续：给 Word 转换加取消（结束 `--office` / LibreOffice 子进程并清理临时文件），重跑 Vue 组件模拟测试。尚未验收：付费 AI 端到端会话、从 1.0.0 升到下一版的真实在线更新（需要先发布更高版本）、在没有装过开发环境的干净 Windows 上安装。`THIRD_PARTY_NOTICES.md` 标出的独立字体授权说明仍待补齐。

## 对话模式 · 记忆管理 · 学习模式

**后端 Python 零改动**：`backend/` 下所有文件未修改，SQLite `user_version` 仍为 1，旧备份可继续恢复；没有新增 npm / Python 依赖；本功能实现期间 `VERSION` 与 `frontend/package.json` 的 `version` 保持 1.0.5 不变，发布时统一提升到 1.1.0；`import_documents` 的签名与参数未变。

### 模块清单

- `frontend/src/chat/`：`types.ts`、`history.ts`、`choice.ts`、`storage.ts`、`state.ts`、`index.ts`；页面组件 `components/chat/*`（页面、记忆范围、历史、消息列表、输入栏）与 `components/ui/MarkdownAnswer.vue`
- `frontend/src/memory/`：`types.ts`、`normalize.ts`、`events.ts`、`prompts.ts`、`merge.ts`、`scheduler.ts`、`store.ts`、`summarize.ts`、`engine.ts`、`index.ts`；页面组件 `components/memory/*` 与 `components/ui/ConfirmDialog.vue`
- `frontend/src/shared/storage-gate.ts`：备份前 flush、恢复前 freeze
- 接线：`ai/workspace.ts`（assistant-turn）、`App.vue`（opened / reading / document-removed、引擎启动停止、文档列表同步、侧栏与整页导航）、`library/importer.ts`（学习模式）、`components/settings/SettingsDialog.vue`（备份冻结）、`ai/settings.mjs`（memoryPreset / memoryEffort）、`ai/providers.mjs`（READER_SYSTEM / systemPrefix）、`ai/usage.ts`（chatmode / memory）

### 记忆注入范围（2026-11-20 追加，随 1.1.1 发布）

- 新增 `frontend/src/ai/memory-context.ts`：统一给阅读助手（含文档工具调用）、翻译、快速解释、问题预判取记忆；优先当前文档记忆，没有可注入内容时退回全局记忆；记忆模块未加载/存储异常时静默返回空串，不影响这些功能本身。
- `memory/prompts.ts` 的 `buildInjection` 与 `engine.injectionFor` 增加 `MemoryPurpose`（`chat / assistant / translate / explain / predict`），记忆正文相同，只替换最后一行「使用要求」；注入长度上限仍是 1500 字。
- `App.vue` 在切换当前阅读文档时登记 active document（并排副本按原文档 id），翻译/解释/预判据此取记忆。
- 对话模式的「记忆范围」按钮从页头移到输入栏（`ChatComposer` 的 `scope` 插槽），弹层向上展开；页头保留历史/新对话，状态行不变。
- 翻译缓存 `via` 包含记忆文本，记忆变化会使旧译文缓存失效。
- 新增 `frontend/tests/unit/memory-surfaces.test.mjs`；`memory-prompts` / `memory-engine` 覆盖用途文案。最终前端 **344/344** 通过，构建通过。
- 已随 **1.1.1** 发布（tag `v1.1.1`）；真实模型下「记忆是否真的改变回答风格」仍建议人工验收。

### 学习模式新增两问（2026-11-20 追加，随 1.1.1 发布）

- `memory/types.ts` 的 `OnboardingAnswers` 增加 `goal`（学习目标，必填，≤100 字）与 `preference`（学习偏好说明，选填，≤200 字）；`note`（补充）上限仍 200 字。旧数据归一化为空串，旧记忆仍可读取。
- 共用表单 `components/memory/OnboardingFields.vue` 增加两个问题与字数计数；`library/importer.ts` 的 `learningReady` / `currentLearningAnswers` 要求目标非空，导入弹窗的「点选择区/拖放」都会在缺目标时拦截并提示。
- 记忆页「补填自评」与编辑表单同步显示/可编辑学习目标与偏好；`DocumentMemoryDetail` 展示这两项，`MemoryEditForm` 的 patch 会写回。
- 归一化、合并证据、两份总结输入、对话/阅读助手等注入文本都包含学习目标与偏好：`normalizeOnboarding`、`applyOnboarding`、`onboardingSummary`、`buildDocumentInput`、`buildGlobalInput`、`buildInjection`。
- 导入弹窗内容区改为可滚动（标题固定，滚轮/滚动条查看下面的问题与列表），学习模式展开后不再溢出窗口底部。
- 测试：`import-learning`（目标必填/截断）、`memory-normalize`、`memory-prompts` 同步更新；前端 **344/344** 通过，构建通过。

### 存储键

SQLite `settings` 表：`memory.v1.index`、`memory.v1.global`、`memory.v1.doc.<docId>`、`memory.v1.settings`、`chatmode.v1.index`、`chatmode.v1.c.<conversationId>`。
`localStorage`：`paperdesk.ai.settings.v1`（新增 `memoryPreset` / `memoryEffort`）、`kaizhi.chatmode.choice.v1`、`kaizhi.import.learning.v1`。
所有键满足后端 `[a-zA-Z0-9._-]{1,100}`，单值写入前按 900 KiB 守卫（后端硬上限 1 MiB）。

### 额度护栏（定义在 `memory/scheduler.ts`，单测直接断言）

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `TURNS_PER_SUMMARY` | 3 | 每 3 条待总结问答触发一次 |
| `SUMMARY_DEBOUNCE_MS` | 45s | 最后一条事件后的静默时间 |
| `DOC_COOLDOWN_MS` | 10min | 同一本书两次自动总结的最小间隔 |
| `GLOBAL_COOLDOWN_MS` | 15min | 全局记忆两次自动总结的最小间隔 |
| `REQUEST_GAP_MS` | 60s | 任意两次自动记忆请求的最小间隔 |
| `LEFTOVER_AGE_MS` | 30min | 不足 3 条的遗留问答最迟多久后总结 |
| `AUTO_DAILY_CAP` | 40 | 每天自动记忆请求硬上限（文档 + 全局合计） |
| `REQUEST_TIMEOUT_MS` | 90s | 单次记忆请求超时 |
| `RETRY_BACKOFF_MS` | [5min, 30min] | 同一对象第 1、2 次失败后的重试等待；第 3 次起不再自动重试 |
| `BREAKER_FAILURES` / `BREAKER_PAUSE_MS` | 3 / 30min | 连续失败 3 次暂停自动更新 |
| `OUTPUT_CHAR_CAP` | 12000 | 模型输出超过则中止并判失败 |

### 基线（M0，本次实施前实跑）

- 前端：`npm.cmd --prefix frontend test` → **144/144 通过**；`npm.cmd --prefix frontend run build` 通过
- 后端：`unittest discover -s backend/tests -t .` → **Ran 32 tests，OK (skipped=1)**（Word 集成需本机 Office）
- 最终回归：前端 **340/340 通过**（30 个既有 + 12 个新增测试文件）；构建通过；后端仍 **32 OK (skipped=1)**；`backend\main.py --smoke` 退出码 0

### 已知限制

1. 后端没有列键接口（`server.py` 白名单只有 get/set/delete），索引或对话清单损坏时只能按文档 id / 已知会话 id 探测；库里已不存在的文档记忆键会成为无害孤儿，对话清单损坏时旧会话键无法找回（最多 40 段）。
2. 全局记忆没有「更新版本」标志（对话与文档记忆有）：更新版本写入的全局记忆在旧版本里按空处理，存在被旧版本覆盖的理论风险。
3. 重启后若 `globalStale=false` 且 `global.pending` 里还有待总结的全局问答，调度器不会主动读全局记忆（为保持「启动只读两个键」的取舍）；下一次全局事件或文档记忆更新会补上。
4. `MarkdownAnswer.vue` 复制了 `AiPane.vue` 的 `.answer-body` 样式（约 40 行）；两处改动需同步。
5. 对话模式的 `dark/appearance` 在页面挂载时取当前主题，切换主题后要等下一次消息重绘才更新图示外观。
6. 移除文档后 `ai.conversations.v1.<docId>`（阅读助手的分块对话）仍会残留，这是既有行为，本次未动。
7. 第 12.12 节的手工场景仍需人工验收：2026-11-20 已用临时书库（`D:\work\test-data`）和 QtWebEngine 远程调试完成 **55 项界面自动走查**（导航/空态/无预设、阅读→对话→记忆→返回阅读、记忆建立/编辑锁定/清空、导入学习模式校验、四种外观与深浅色切换），截图保存在开发机 `C:\Users\15076\Desktop\dsh workspace\screenshots`。走查发现并修复 2 个界面缺陷（新建空会话被误判为损坏记录、记忆页标签按钮被全局分段控件样式压成竖排）。真实模型端到端（自动/手动记忆总结、用量面板）、原生文件选择框导入、备份导出/恢复仍建议发布前人工验收。

## 对话模式附件 · 会话附属栏 · 记忆写入规则（2026-11-21，v1.1.5）

依据：`对话模式附件与会话附属栏-实施清单.md`（M0 + M1–M5）。实现期间保持 **1.1.1**、使用 `feature/chat-attachments` 本地分支；发布时统一提升到 **1.1.5**，合入 `main` 并打 tag `v1.1.5`（见下方「1.1.5 发布」）。

### 1.1.5 发布（2026-11-21）

- 内容：对话模式图片附件、文档库附件（单本直答 / 2–3 本对比 + 引用）、临时文档（后端 `tempdocs.py`）、会话附属栏、学习记忆写入规则、界面细节修复、背景动画越界修复。完整说明见 `docs/release-notes-1.1.5.md`，与 GitHub Release `v1.1.5` 的正文一致。
- 兼容：数据目录、`KAIZHI_*` 环境变量、SQLite `user_version = 1`、`chatmode.v1 / memory.v1` 键语义都不变；1.1.1 的书库、记忆、对话记录与备份可直接沿用，新字段对旧版本是可选字段。
- 发布物：`YueqianXingqiong-1.1.5-setup.exe`、`YueqianXingqiong-1.1.5-portable.zip`、`SHA256SUMS.txt`；应用内更新器按 `v1.1.5` 的 `sha256` digest 校验后安装。
- 测试：前端 431/431、后端 47 项（skipped=1）、`vue-tsc`、构建、打包后 `--smoke` / `--harness-smoke` 全部通过。

### 基线（M0，2026-11-21 实跑）

- 分支 `feature/chat-attachments`，基于 `52df48e chore(release): 1.1.1`；工作区干净；与桌面快照 `AI-For-Studying-main` 逐文件一致（264 个文件，仅 CRLF/LF 差异）。
- 前端：`npm.cmd --prefix frontend test` → **344/344 通过**（43 个测试文件，约 12.1s）；`npm.cmd --prefix frontend run build` 通过（`vue-tsc --noEmit` + vite，约 9.5s；`ChatModePage` 24.57 kB / CSS 13.45 kB，`desktop-app` 1,005.57 kB，>500 kB chunk 警告为既有）。
- 后端：`.venv\Scripts\python -m unittest discover -s backend/tests -t .` → **Ran 32 tests，OK (skipped=1)**（约 11.3s；Word 集成用例需本机 Office）。
- 冒烟：`backend\main.py --harness-smoke` 退出码 0；`backend\main.py --smoke` 退出码 0（临时数据目录，未碰真实书库）。
- 日志：`D:\work\logs\m0-*.log`。

### 本次改动范围（M1–M5，按里程碑提交）

| 里程碑 | 内容 | 提交 |
| --- | --- | --- |
| M1 | 数据模型（附件描述符/标记/引用/进度、`CHAT_ATTACH_LIMITS`）、落库清洗与引用截断、索引读改写串行化；`learningTargets` 规则、`chat-turn.turnId` 幂等、文档范围同时写 doc + global、全局读失败不覆盖真实记忆 | `99e22ac`、`1469c47` |
| M2 | 会话附属栏（`ChatConversationRail` / `rail.ts`）、重命名、搜索、删除、收起与窄窗口抽屉；删除页头「历史」与 `ChatHistoryPanel`；抽屉焦点归还与搜索后键盘复位 | `1c16089`、`7016731` |
| M3 | 图片附件（采集/压缩/预算、粘贴与拖入、预览条、识图判断与拦截、T1 编排、历史文字标记、拖放提示） | `d9352d1`、`49c1431` |
| M4 | 文档库附件（多选弹层、探测、失效标记、持久化）、T2/T3 对比编排、引用渲染与「参考原文」、每本进度与用量合计、`ai-context` 支持 `descriptor.read` | `5d6c5eb`、`e0438da` |
| M5 | 临时文档后端接口（`tempdocs.py` + `server.py` TEMP 接线 + 14 项后端测试）、前端 `sdk.tempDocs`、上传入口/转换状态/失效占位、删除会话释放句柄、三份文档 | 见 `git log` |

### 后端改动范围（唯一改动）

- 新增 `backend/services/tempdocs.py`：不透明句柄、路径只留在后端、扩展名/大小/文件头/UTF-8 校验、Word 转 PDF、指纹校验、`chat-temp/` 清理、固定错误码（`TEMP_*`，永不含路径）。
- `backend/api/server.py`：`TEMP` 命令组（`temp_doc_pick/prepare/read/release`）、`self.temp = TempDocs(root)`、pick 走原生对话框、prepare 进度通道、`clear()`/`close()` 清理。
- **未改**：`library.py`、`word.py`、`core/desktop.py`、`runtime/harness.py`、`harness/*`。SQLite `user_version` 仍为 1，未新增 npm / Python 依赖。

### 存储字段

- `chatmode.v1.c.<id>` 新增可选字段：会话 `attachments`（≤3，temp 只存「临时文档 N」占位）、`customTitle`；用户消息 `attach`（图片张数 + 本轮文档标记，落库前临时标题匿名化）、`refs`（docs/cites，≤40 条，`snippets` 只在内存）、`progress` 只在内存；图片 data URL 只在内存；`usage.calls` 可选。
- `memory.v1.*`：`MemoryEvent.turnId` 可选，用于重新回答时替换待总结项。
- localStorage 新增 `kaizhi.chatmode.rail.v1`（`{version:1,collapsed}`）。
- 临时文档句柄、真实文件名、转换目录都只在内存/`chat-temp/`，不进 SQLite、不进备份。

### 记忆写入规则（优先级从高到低）

| 记忆范围 \ 本轮 | 无附件且成功 | 带图片或文档 | 失败 / 停止 / 空回答 |
| --- | --- | --- | --- |
| 文档 A | 写 A + 全局 | 不写 | 不写 |
| 全局 | 只写全局 | 不写 | 不写 |
| 不使用记忆 | 不写 | 不写 | 不写 |
| A 已从文档库移除（降级为 none） | 不写 | 不写 | 不写 |

同一 `turnId` 重新回答时只替换待总结项的 answer/at，不追加、不新增证据、不重复计问题数。

### 界面与测试

- 界面走查（临时书库 + CDP 远程调试）：M2 **29/29**、M3 **21/21**、M4 **18/18**、M5 **9/9**；截图 `C:\Users\15076\Desktop\dsh workspace\screenshots\m2-* / m3-* / m4-* / m5-*`。
- 最终回归：前端 `npm test`（427 项）+ `vue-tsc` + `npm run build`；后端 `unittest`（46 项，skipped=1）；`--smoke` / `--harness-smoke` 退出码 0。

### 已知限制（本次）

1. **Word 转换不能中途取消**：`release` 只打取消标记，chip 会显示「正在取消…」，等本机 Office/LibreOffice 转换结束后才清理临时目录（最长约 200s）。
2. **资源管理器拖入图片不支持**：Qt 只把文件路径交给页面；对话页提示改用「图片」按钮或 Ctrl+V；从浏览器/截图工具拖出的图片数据可以拖放。
3. **真实模型端到端未自动跑**：3 本对比、带图回合、引用页码抽查需要有效 API Key，留给发布前人工验收（S09/S10/S12/S17–S19）。
4. **加密 PDF**：文档库里的加密 PDF 必须在本次运行内先在阅读器里解锁；临时文档的加密 PDF 直接拒绝并提示另存无密码副本。
5. **扫描件**：只在「附加时探测第一页有没有文字」；识图模型可读，不识图模型直接标错误并提示换模型。
6. **全局总结重复计入**：文档范围的问答会同时进入「A 的总结来源」和「全局待总结」，这是决策 6 的预期行为，额度护栏不变。
7. **首屏不加载 pdf.js**：`pdf-engine` 仍是独立 chunk，对话页 chunk 里只有动态导入引用；M4 的 `pdf-engine` 预览警告属既有结构（`providers.mjs` 在 `settings.mjs` 里本来就有静态引用）。
8. **回退**：按里程碑 `git revert` 即可；数据层不迁移、不升版本，旧版会把新字段静默丢弃（正文/标题保留）。撤回 M5 后如残留 `chat-temp/` 需要手动删除。



## 资料检索（三源公开资料目录，待发布 1.2.0）

侧栏新增与「对话模式」「记忆管理」并列的整页「资料检索」：缓存 OpenISE、SYSU-Exam、破壁计划（arxiv.jaison.ink）三个公开来源的资料目录，在本机按课程与意图做 BM25 检索；文档库里已有的书排在最前、网络结果标「你已有」；配置了 AI 预设时由模型在候选集内重排并各写一句理由；结果只给外链，点开交给系统默认浏览器。

### 模块清单

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 后端（纯函数） | `backend/services/material_index.py` | NFKC 与中文二元组分词、三源记录解析与过滤、按「文件名+大小」合并去重、BM25 索引、查询解析（课程简称、意图正则、课程边界规则）、置信度闸门、文档库匹配、URL 白名单 |
| 后端（服务） | `backend/services/materials.py` | 独立 `materials.sqlite3`、三源同步（显式 30s 超时、3 次退避重试、重定向白名单、可取消、WebSocket 进度）、索引懒加载、六个命令、`webbrowser.open` 开外链 |
| 后端（接线） | `backend/api/server.py` | `MATERIAL` 命令组、`start()` 建实例、`api()` owner 链、`clear()`/`close()` 取消与收尾 |
| 前端 | `frontend/src/materials/{types,client,state,index}.ts` | 契约、RPC、状态机、默认装配 |
| 前端 | `frontend/src/components/materials/{MaterialsPage,MaterialResultRow}.vue` | 整页与结果行 |
| 前端 | `frontend/src/ai/materials.ts` | 重排提示词、序列化、解析校验、超时/超长中止 |
| 接线 | `App.vue`（6 处）、`AppIcon.vue`（1 行）、`sdk/python.ts`（1 处）、`ai/usage.ts`（2 行）、`ai/complete.ts`（2 行） | 页面入口、图标、通道注销、`discover` 用量、`systemPrefix` 透传 |

### 后端改动范围

- 只**新增**两个 service 文件与一个测试文件；`server.py` 六处接线。
- **未改动**：`library.py`、`word.py`、`updates.py`、`tempdocs.py`、`core/*`、`runtime/*`、`main.py`、`requirements.txt`、`harness/*`。`library.sqlite3` 的 schema 与 `user_version` 仍为 1，只被只读调用 `list_documents()`。
- **无新依赖**：分词、BM25、SQLite 全部用标准库 + 已有 aiohttp。
- 数据文件：`<数据目录>/materials.sqlite3`（WAL），独立于书库，不进备份，损坏时改名 `.corrupt` 并自动重建。
- 外部访问：`api.github.com`、`arxiv.jaison.ink`；`allow_redirects=False` 且手动跟随只在白名单内，UA 为 `YueqianXingqiong-Materials/<版本>`，不带 Cookie/Authorization。
- 开外链：`material_open` 只收条目 id，URL 从本机索引取，再过 `validate_open_url`（https、主机白名单、无 userinfo、端口空/443、无 fragment）。资料页**不使用 `<a>`**（`desktop.py` 的 `acceptNavigationRequest` 会把任意 http 链接交给系统打开）。

### 实测数据（2026-11-21）

| 来源 | 原始 | 过滤后 | 合并后主条目 |
| --- | --- | --- | --- |
| OpenISE | 2988 blob | 1608 | 1549 |
| SYSU-Exam | 376 | 301（含 12 个图片目录折叠） | 247 |
| 破壁计划 materials | 5303 | 2641 | 998 |
| 破壁计划 packages | 199 | 188 | 188 |
| 合计 | — | 4738 | **2982** |

索引构建约 90 ms，单次检索 2–10 ms。真实同步约 81 s（57 个请求）。

### 基线（本次实施后实跑）

- 后端：`unittest discover -s backend/tests -t .` → 67 项，其中资料检索 26 项全过；环境性失败 11 项（缺 `harness/dist`、缺 PySide6、缺 DPAPI），与本次改动无关。
- 前端：`npm test` → **468 项全部通过**（原有 431 + 新增 37）。
- 前端构建：`npm run build` 通过，`MaterialsPage` 独立 chunk 约 31.6 kB。
- 未跑：Qt 真机走查（本机没装 PySide6，无法启动桌面壳）；发布前需按方案 §12.4 人工过一遍四种外观。

### 已知限制（本次）

1. **不下载、不预览、不加入文档库**：只给外链。破壁计划的下载接口需要登录，所以产品上不承诺能直接拿到文件。
2. **只索引目录，不索引正文**：能回答「有没有这份资料」，不能回答「哪份资料里讲了某个定理」。
3. **不上后台定时同步**：只有用户点「同步/更新索引」才联网；索引超过 7 天只在页面上提示。
4. **破壁计划是个人站点**：接口没有稳定性承诺，字段或分页行为变化会表现为「部分来源没有连上」，旧索引照常可用。
5. **GitHub 未认证限速 60 次/小时**：一次同步只用 2 次，并强制 60 秒冷却；被限流时只保留 GitHub 的旧数据。
6. **AI 重排只在已召回候选内排序**：模型不生成链接；失败、超时、输出超长都静默回落到本地顺序，不弹提示。
7. **`category` 元数据不可用**：实测 88.6% 是 `other` 或空，所以意图判断完全走标题正则。
8. **回退**：只新增文件 + 少量接线，按里程碑 `git revert` 即可；旧版本程序会忽略 `materials.sqlite3`，`localStorage['kaizhi.materials.v1']` 留着无害。

### 1.2.0 增补：查询改写（AI 辅助的第一步）

- 位置：`frontend/src/ai/materials.ts`（`REWRITE_SYSTEM` / `parseRewrite` / `rewriteQuery`）+ `materials/state.ts` 的 `submit()`（`rewriteForSearch`）。
- 时机：`prefs.aiRerank` 为真、`rerankAvailable().ok` 为真、查询长度 ≥ 2 时，先调一次小模型（`kind:'discover'`、`fast:true`、阅读助手预设）把口语改写成「规范课程名 + 资料类型」。（之后改为记忆管理那一行的预设与强度，见文末）
- 兜底：改写失败/超时（8s）/输出为空/越界，一律回落到原查询；改写后 `found=false` 时用原话再搜一次，原话有结果就以原话为准。
- 展示：`state.search.rewritten` 非空时，页面在搜索框下方显示「已按「…」检索」。
- 接口开关：页面上的「AI 排序」改名为「AI 辅助」，一处开关同时管改写与重排。
- 测试：`materials-rerank.test.mjs` 增 5 项（解析、空输出、截断、调用参数、超时中止）；`materials-state.test.mjs` 增 4 项（改写生效、失败回落、改写无结果回落、无预设不改写）。

## 模拟测试（1.2.3）

- **模块**：`frontend/src/exam/` 状态机与数据层；`frontend/src/ai/exam.ts` 提示词与调用；`frontend/src/components/exam/` 四个组件；`backend/services/exams.py` 导出服务。
- **后端改动范围**：新增 `services/exams.py`；`api/server.py` 加 import、`EXAM` 常量、`self.exams`、`exam_export()` 与 `api()` 分支；`core/desktop.py` 加 `select_exam_export` 分支。`library.py` / `word.py` / `tempdocs.py` / `materials*.py` / `updates.py` / `runtime/*` / `harness/*` / `main.py` / `requirements.txt` 未改，SQLite schema 与 `user_version` 未变。
- **存储键**：`exam.v1.*`；`kaizhi.exam.choice.v1`（localStorage）。备份 / 恢复沿用现有机制，试卷在 `settings` 表里随书库一起走。
- **测试基线**：前端 **578 项**（1.2.2 为 484），后端 **88 项**（73 + 15）。
- **已知限制**：
  1. 真实模型走查（方案 §13.3 前三行）尚未完成：开发副本没有 API Key，只验证到「打开原书 → 读到证据 → 模型请求停在缺少 Key」。发版前应在一台有 Key 的机器上各出一套。
  2. `memory-engine` 的 `quiz-result` 分支没有单独的引擎用例，覆盖靠 `memory-quiz`（normalize / merge / prompts 纯函数）。
  3. 导出用的是后端原生「另存为」，人工走查（只读目录、U 盘、同名）留给发版前；HTTP 层与文件层已有 `test_exams.py` 覆盖。

### 1.2.6（2026-11-22）

- **真实模型出题**：deepseek-flash 思考「中」（实际回退为 high）0/20 的根因与修复见 `docs/bug-report-1.2.6.md` A 节。应用外对照 16 次请求 + 开发副本真机整卷 30 次请求（按工具轮计）；真机 20/20（第 2 批靠收尾调用救回），交卷、结果页、导出 md、写记忆都走过。
- **bug-report 摘要**（共 16 条：11 条代码修复、均带单测，1 条文档修正，其余为补测试 / 确认 / 待观察）：
  - 严重：A 出题 0/20——最后一轮思考吃掉输出上限、工具轮用尽后模型把工具调用标记当正文 → `examMaxTokens` + 收尾调用。
  - 高：N1 交卷后不能展开答案、不能给大题自评（大题永远 0 分）；C2 失败批次刷新后丢失，且部分成功时单批重试按钮本来就不可达。
  - 中：C1 失败后残留「正在准备出题…」；C4 选项 Markdown 放在 `<button>` 里。
  - 低：C3 导出确认文案；C5 卸载后提示丢失；N2 用量从未回报；N3 / N4 重试与停止的状态残留；N5 评分要点「1. 1.」。
  - 未修 / 待观察：C6 记忆 pending「替换」分支重复写一次（内容幂等，影响可忽略）；C7 只读目录导出未走查；N7 自动化中各出现一次、无法复现的提示与跳页。
- **改动范围**：`frontend/src/ai/exam.ts`、`frontend/src/exam/{state,scoring,index,progress,notify}.ts`、`frontend/src/components/exam/{ExamPage,ExamSetupPanel,ExamQuestionCard}.vue`、`frontend/src/components/assistant/ModelPicker.vue`（新增 `confirmPlacement`，默认值保持原行为）。后端只改 `backend/__init__.py` 的版本号；harness、document-chat、providers、complete、schema 均未改，未新增依赖。
- **测试基线**：前端 **612 项**（新增 33 项：`exam-prompts` 12、`exam-state` 7、`exam-progress` 4、`exam-surfaces` 5、`exam-scoring` 1、`memory-quiz-engine` 4），后端 **88 项**。
- **调试**：`localStorage.setItem('kaizhi.exam.debug.v1', '1')` 打开出题调试记录，用 CDP `Runtime.consoleAPICalled` 读 `[exam-debug]` 行；用完删掉这个键。
- **已知限制**：deepseek-v4-pro 思考「低 / 高」没有做整卷实测，单批可能逼近 240 秒超时；N7 待观察。


## 冻结根因与修复（1.2.7）

- 现象：最小化/锁屏/休眠恢复后界面卡死；后端 HTTP 正常、Qt 主线程空闲、渲染进程 1.4 核满载。
- 根因：`frontend/src/sketch/scenes.ts` 凯莱图 A₅ 画面把 `walk.length - 1` 当步数进度，但数组每超过 40 条被裁回 21 条；`steps = floor(env.t/2800)` 超过 40（播放约 115 秒，或恢复时时间跳变）后 while 永不退出。
- 修复：新增 `frontend/src/sketch/walk.ts`，用绝对步数 `done` 推进；时间跳变时只补最近 40 步（与洛伦兹/生命游戏一致）；`scenes.ts` 改为调用 `advanceWalk`。
- 证据与验证：`docs/bug-report-1.2.7.md`（旧版注入 +200s 跳变后 10 秒吃 11.73 秒 CPU，修复版 3ms 响应；旧算法 41 步模拟 10 万次未退出）。
- 测试：前端 618 项（新增 `sketch-walk` 6 项），后端 88 项；vue-tsc、构建通过。
- 同类排查：洛伦兹（`target - done > 40`）、生命游戏（`target - done > 2`）、画面切换（`env.t - since > STEP*3`）均已有跳变保护；其余循环有界。

## 1.2.8（2026-11-23）：首开空白、设置页闪烁、整体排查

- **首开空白**：根因是 `index.html` 没有 `Cache-Control`，被 Chromium 启发式缓存；应用内更新后首开仍跑旧入口，请求已删除的 chunk（404）。修复：`server.py` 缓存头（`/assets/` immutable、其余 no-cache）、`desktop.py` 按版本清 `web-cache`（`web-cache.version`）、前端 `ui/lazy.ts` 包装全部懒加载组件（重试 / 刷新一次 / 错误卡片）。新装空库首开也显示文档库空状态。
- **设置页闪**：模态窗打开时背景动画仍 60 帧重画整窗，软件合成下帧率 29 → 5。`ManifoldDoodle` 新增 `paused`，App 在设置 / 加入文档 / 移除确认打开时暂停；缩略图预览封顶 30 帧。回归 `backend/tests/test_settings_render.py` 在真实前端里数重画次数。
- **看护与日志**：`desktop.py` 的 `Watchdog`（崩溃重载 → 换新页面 → 4 次停手；45 秒心跳判定无响应）、`QuitFlush`（关窗前调用 `window.__kaizhiBeforeQuit`，最多 1.5 秒）、重复启动唤起已有窗口；`backend/core/applog.py` 写 `<数据目录>/logs/app.log`，页面经 `client_log` 上报（`ui/error-log.ts`），全部脱敏。
- **安全**：静态路由拒绝 UNC / 绝对路径（`static_path_is_safe`）；AI 回答里的远程图片改为链接（`ai/markdown-images.ts`）。
- **其他修复**：`_blank` 外链走系统浏览器（`Page.newWindowRequested`）、事件通道重连等旧通道收尾、临时文档进度通道释放（`PROGRESS_ONLY`）、出题开始失败复位、资料同步轮询容错、划词翻译停旧请求、sdk 纯文本错误。
- **排查方法**：`build/cdp-lib.mjs`（CDP 客户端）、`flicker-probe.mjs` / `doodle-draws.mjs` / `ab-settings.mjs`（闪烁与帧率）、`first-open.mjs`（入口版本与缓存命中）、`chunk-fallback.mjs`、`freeze-regress.mjs`、`screen-shots.py` + `shot-diff.py`（原生截屏对比）；升级复现用安装包 `/S /PORTABLE` + `YUEQIAN_PORTABLE_DIR` + `KAIZHI_DATA_DIR`（不碰注册表与快捷方式）。这些都在 `build/`，不入库。
- **调试**：日志看 `%APPDATA%\com.phydog.reading.python\logs\app.log`；CDP 用 `QTWEBENGINE_REMOTE_DEBUGGING=9222`；模拟无显卡加速用 `QTWEBENGINE_CHROMIUM_FLAGS="--disable-gpu --disable-gpu-compositing"`。
- **测试基线**：前端 637 项，后端 109 项（skipped 1）。schema 与 `user_version`（1）未变，无新依赖。
- **未修（P3）**：见 `docs/bug-report-1.2.8.md` 末尾表格。


## 1.2.9 五项桌面端改动（2026-11-26）

**边界**：本次改动只涉及前端与文档（后端 Python 代码未改）；随后按发布流程统一提升版本号为 1.2.9 并发布。`library.sqlite3` 的 schema 与 `PRAGMA user_version`（仍为 1）未变，本地 `localStorage` 键名与存储对象形状、备份格式、模型协议、Harness、原生拖放桥、Word 转换器、安装器均未动；未新增 npm / Python 依赖。基线实跑：前端 637 项、后端 109 项（108 通过 + 1 项 Office 环境跳过）；完成后前端 **689/689**。

### ① 学习模式统一入库门禁

- `library/importer.ts`：新增 `firstMissingLearningField()`、`admitImport(intent)` / `finishImportAdmission(gate, n)`、`importFeedback`（`seq/intent`）、`IMPORT_INCOMPLETE_MESSAGE`、模块内 `draftRevision`（开关 + 五个答案值的同步修订号，不持久化）。`learningReady()` / `currentLearningAnswers()` 与门禁共用同一判断（两自评必须为整数 1–4）。`enqueue(paths)` 收紧为单参：入口先过门禁，被拒时整批零写入（连「不支持」错误行也不生成、不发记忆事件）；受支持的新条目各拷贝一份同一批快照；草稿消费移入 `enqueue` 成功分支（`n > 0` 且修订号未变才消费一次）。关学习模式不再清草稿，只清提示状态。
- 新增 `library/import-flow.ts`：`chooseLibraryPaths(pick)` 先 `admitImport('library')` 再调 `pick()`，返回去空路径；Node 单测可注入 spy 断言「被拒时选择框一次都没打开」。
- `App.vue`：监听 `importFeedback.seq`（`flush:'sync'`）→ 设 `importIntent`/`validationTicket`/递增 `interactionEpoch`，开窗；若设置有设置 / 删除确认模态挡着，只 `notify` 提示并留 `importPending`，等模态关闭再呈现表单（不抢焦点、不强关）。`addPaths` 去掉 `fromDialog` 与手传答案；600 ms 自动收尾前后核对 `runId` / `interactionEpoch` / `validationTicket` / `disposed`，不匹配只完成刷新、不关窗不抢焦点；拖放遮罩待填写时加 `.is-blocked` 并显示「先填写学习模式必填项」；`closeImport()` 与懒加载失败卡片 dismiss 走同一清理函数，清本次 ticket 但不归零全局 `seq`。
- `components/library/ImportDialog.vue`：新增 `validationTicket` / `intent` props（默认 0 / `library`）与 `interact` 事件；常驻空 `role="status" aria-live="polite" aria-atomic="true"` 提示位；`onMounted` 读初始 ticket，已挂载时 `watch(ticket, …, {flush:'post'})`；被拒时先清空再写统一提示、下一帧聚焦缺失项，重复尝试仍重新聚焦；`intent='exam-export'` 隐藏选文件入口、显示「返回试卷」和返回结果页说明；卸载不再 `resetLearningAnswers()`。
- `components/memory/OnboardingFields.vue`：新增可选 `invalidField` / `validationId`，`aria-invalid` / `aria-describedby` 只接当前缺失的 radio 组或目标 textarea；`focusFirstUnanswered()` 优先用 `invalidField`，记忆编辑页不传时保持原顺序（程序写入越界自评也能聚焦正确组）。
- 新增 `exam/library-export.ts` + `exam/index.ts` 装配：`createLibraryExport` 在 `examClient.exportMarkdown` 之前 `admitImport('exam-export')`；被拒返回 `{cancelled:true}`，不弹另存为、不写文件、不入库、不发记忆事件（状态机现有 `finally` 收起 exporting）。成功才用新 `document.id` 发一条 `onboarding` 学习事件并 `finishImportAdmission(grant, 1)`；不再次 `enqueue`，导出 JSON/SQLite 协议未变。
- 测试：重写 `import-learning`（含门禁顺序、伪传旧答案、整批拒绝零写入、同批快照 + 只消费一次、关开关保草稿、`chooseLibraryPaths` spy）；新增 `import-surfaces`（App/弹窗/遮罩/适配器接线 + 假 client 的考试导出拒绝/取消/成功/异步改草稿）；`import-queue` 保持。

### ② 「加入文档」窗口加宽

- 只改 `ImportDialog.vue` scoped CSS：`width: min(688px, calc(100vw - 24px))`、`max-width:none`、`max-height: min(760px, calc(100vh - 32px))`；标题固定，只有 `.import-body` 滚动（`scrollbar-gutter: stable`）；学习区选项 4 列 →（≤719px）2 列 →（≤419px）1 列；textarea 全宽、`.import-row` 极窄时换行；底部动作 2 / 1 列；配合 `:deep()` 只影响本弹窗。公共 `.confirm-dialog`（380px）与两处记忆表单未改，未用 `overflow-x:hidden` 掩盖。

### ③ 九项预算默认取上限 + 秒/毫秒

- `shared/document-limits.mjs` 七项默认改上限（images 10 / pages 40 / characters 120000 / calls 60 / rounds 8 / searchPages 500 / searchMilliseconds 30000）；`shared/request-queue.mjs` 改 concurrent 4 / queued 16。`.min/.max/.step/.scale` 与 normalize 逻辑不变：缺键或非有限 number 才取新默认，有限旧值只夹取、不会被写成上限；`queued:0` 仍有效；`seedCharacters:8000`、`pageBatch:3` 等非这九项的常量未动。补 JSDoc typedef 供 strict 类型检查。
- 新增 `settings/limit-input.ts`：`displayValue` / `displayStep` / `parseLimit` / `displayDraft` / `parseDraft`。秒/毫秒只在显示边界换算，解析用十进制整数字符串构造毫秒（`10.025` 秒 ↔ `10025` 毫秒无损）；`characters` 离格有效值（如 24567）自动 `step=1`。
- `components/settings/AiSettings.vue`：`requestFields` 从 `REQUEST_LIMIT_FIELDS` 派生（只映射界面短标签）；阅读组输入改为显示草稿（搜索时间显示秒，min 1 / max 30 / step 0.001），编辑中允许空串、无 watcher 归一化；`save()` 改为先 parse 全部 → normalize → `saveAiSettings` → 用返回值刷新草稿；任一预算不合法则整次不保存，展开对应 `<details>`、`aria-invalid`、聚焦出错的 `[data-limit-key]`；两组各加 `type="button"`「恢复本组默认」→ `resetBudget('document'|'request')`，只改内存 + `markEdited()`，点保存才落盘，关闭不保存；预设 / 密钥 / 脏标志逻辑未动。
- **模拟测试预算路径未改**：`ai/exam.ts` 的 `examDocLimits` 与私有默认、`exam/state.ts` 规划和各批次的 `limits: null`、PDF / Markdown 会话现有预算归一化全部原样；`ai-document` / `exam-prompts` 回归固定这些值。
- 测试：新增 `limit-input`；`presets` / `chat-attachments` / `request-scheduler` / `ai-document` / `document-search` 同步更新（保留显式小配额、旧值、离格值用例，不删断言）。

### ④ 术语

- `document-limits.mjs` 七个标签统一为「/ 每次对话」，两个搜索项注明「按单次搜索」；`AiSettings.vue` 折叠标题改为「阅读助手每次对话」，并说明「阅读助手每次提问使用这组预算。搜索页数和时间按单次搜索计算。模拟测试的规划和出题使用独立预算。」；`USAGE.md` 同步。真正表示题目的文案（试卷、每题来源等）未改。

### ⑤ 对话模式模型抽屉「确定」

- `components/chat/ChatComposer.vue`：新增 `canConfirm`（非忙碌/禁用、模型非空且在 `pickerModels` 候选中）与 `confirmPicker()`；只给 `ModelPicker` 传 `show-confirm`、`confirm-placement="footer"`、`:confirm-disabled="!canConfirm"`、`@confirm="confirmPicker"`。确认只复用已有 `closePicker()`（收起 + 下一帧回焦），不 `emit('choice')`、不发消息、不写全局预设；Esc/点外部/管理按钮行为不变；共享 `ModelPicker.vue`、`AiPane.vue`、`TranslatePane.vue`、`ExamSetupPanel.vue` 未改。
- 测试：`exam-surfaces` 把「对话抽屉不能显示确定」的反向断言改为正向接线断言（保留考试 footer、阅读助手/翻译默认位置断言）；`chat-mode` 增「确定只收起、不额外保存」的接线断言。

### 验证（2026-11-26 本机实跑）

- 前端单测：`node --test 'frontend/tests/unit/*.test.mjs'` → **689 tests / 689 pass / 0 fail**（基线 637；新增 52 项：import-surfaces 15、limit-input 15、import-learning 与既有文件等价更新、presets +5、request-scheduler +3、ai-document +3、document-search +1、chat-mode +1）。
- 构建：`npm.cmd --prefix frontend run build`（`prepare-assets` + `vue-tsc --noEmit` + Vite）通过。
- 后端：`.venv\Scripts\python.exe -m unittest discover -s backend/tests -t .` → **Ran 109 tests，OK (skipped=1)**；`python backend\main.py --smoke`、`--harness-smoke` 退出码 0（冒烟使用临时数据目录）。
- 测试库（临时 `--data-dir`）：`PRAGMA user_version = 1`；表/索引集合与基线一致；真实拖入一份 PDF 后 `documents` 1 条、`settings` 3 条，学习模式草稿只消费一次。
- Qt 人工走查（临时数据目录 + `QTWEBENGINE_REMOTE_DEBUGGING`，CDP 驱动真实 QWebEngine，共 **95 项断言全过**）：
  - 门禁 20 项：点选、键盘、拖主窗口、遮罩 hover 均被同一句提示拦下；焦点依次落在第一题 / 第二题 / 目标框；被拒时 `select_files` / `import_documents` 调用数为 0、队列无新条目；填好后提示与待填写样式消失；关窗保草稿、重开仍在。
  - 布局 30 项：1280/1024/720/719/640/480/360 客户区与 DPR 1.25/1.5 下外宽依次 688/688/688/688/616/456/336，选项 4/4/4/2/2/2/1 列，`.import-body` 无横向滚动，左右各留 ≥12px。
  - 预算 25 项：新装九项默认 10/40/120000/60/8/500/30 秒 + 4/16；旧配置 10025ms 显示 10.025 秒、24567 字符合法且 `step=1`；非法 10.0251 秒阻止保存、提示、aria-invalid 与聚焦；保存后内部仍是 10025；「恢复本组默认」只改本组、未保存不落盘，保存后本组变上限且不动另一组 / 模型预设；两组分别重置与保存均通过。
  - 对话抽屉 13 项：「确定」在抽屉最下一行右侧；鼠标与键盘 Enter 各只收起一次、焦点回模型按钮、`aria-expanded=false`、`inert` 保留；不额外保存选择、不发消息；重开仍保持选中模型。
  - 真实入库 7 项：学习模式填完后经原生拖放事件入库、自动打开文档、草稿消费一次、重开显示「已记下这批 1 份」并恢复待填写。
  - 截图：`build/qa-shots/`（gate-01…05、layout-01/02/03、layout-04-dpr1.25/1.5、settings-01…04、chat-01）；`build/` 不入库。需求附件里的四张截图未随本次对话提供，视觉核对以本机真实 Qt 截图为准。
- 未做 / 已知限制：考试导出旁路只能用假 client 单测（本机无 API Key，未生成真实试卷走「导出并加入文档库」）；真实资源管理器拖拽用同一 `kaizhi:native-drop` 事件模拟（Qt 端到端 smoke 已过）；「抽屉已打开后失去有效模型时确定置灰」只有源码级判定断言，未在 Qt 里构造该现场。

### 1.2.9 发布（2026-11-26）

- 版本：`backend/__init__.py` 的 `VERSION`、`frontend/package.json`、`frontend/package-lock.json` 统一为 **1.2.9**；tag **`v1.2.9`**（轻量标签，指向发布提交 `8ce62fc`，其下为 `337c2bd` 的五项改动）。推送前已 rebase 到远端 `origin/main`（`9809d43`，含远端 5 个与该功能无关的提交），`main` 与 tag 均指向 `8ce62fc`。
- 构建：`scripts\build-windows.ps1 -Test -Release` 退出码 0（前后端测试 → Harness / 前端构建 → PyInstaller 目录包 → 打包后 EXE 的 `--harness-smoke` / `--smoke` 均 passed → NSIS 安装包 → `dist\release\`）。构建日志 `build/release-1.2.9.log`（不入库）。
- 发布物（`dist\release\`，已上传 GitHub Release）：
  | 文件 | 大小（字节） | SHA-256 |
  |---|---:|---|
  | `YueqianXingqiong-1.2.9-setup.exe` | 196838961 | `dd5d71f66ad8906eb62d5636b785cac5ad41b3caa1462c1f77d938d0c18f5656` |
  | `YueqianXingqiong-1.2.9-portable.zip` | 280831568 | `d424f1d24e1a564062de61af509092ef69d9911b29861b321cb67e674e9b5305` |
  | `SHA256SUMS.txt` | 201 | `897d7defc97c2c749324258163a65d97a1f07d802f0b8821c54d1eace0cbdcc6` |
- GitHub Release：<https://github.com/luanqi-xionghua/AI-For-Studying/releases/tag/v1.2.9>（非 draft、非 prerelease，title「阅迁星穹 1.2.9」，正文与 `docs/release-notes-1.2.9.md` 逐字一致）。GitHub API 记录的资产 `digest` 与上表 SHA-256 一致。
- 更新器实测：用真实 GitHub API 模拟一台停在 1.2.8 的安装版客户端调用 `backend/services/updates.py` 的 `Updates.update_check()`，返回 `version=1.2.9`、`tag=v1.2.9`、setup 资产 `size`/`sha256` 与 `SHA256SUMS.txt` 一致、说明正文以「# 1.2.9」开头；便携版资产 URL 也按既有目录版规则被识别。未实际下载/安装（避免改动本机安装）。
- 发布说明：`docs/release-notes-1.2.9.md`，与 GitHub Release 正文一致。
- 兼容：数据目录、SQLite `user_version`、`localStorage` 键、备份格式、模型协议不变；升级后首次启动按既有机制清理一次浏览器缓存。
- 发布边界：本次未做代码签名（首次运行可能触发 SmartScreen）；真实模型端到端、原生另存为等人工场景沿用上文的剩余风险说明。

## 获取模型列表在 Anthropic 协议下 404（2026-11-29，随 1.3.0 发布）

- **现象**：设置里选「自定义接口 + Anthropic Messages」，地址填 `https://api.deepseek.com/anthropic`，点「获取模型列表」报 `…/anthropic/v1/models?limit=1000 answered 404`。
- **根因**：不是本应用的请求出错。Harness 依赖 `@deepseek-ai/dsh-llm-pi-ai` 的 `listingUrl()`（`lib/index.js`）对 `anthropic-messages` 只请求 `{根}/v1/models?limit=1000`（带 `x-api-key` + `anthropic-version`），而 DeepSeek 的 `/anthropic` 入口只开放 `POST /v1/messages`，没有模型列表；DeepSeek 自己的列表在 `GET https://api.deepseek.com/models`（OpenAI 格式，Chat Completions 协议能读到）。聊天不受影响。同类只开放 `/v1/messages` 的 Anthropic 兼容网关都会遇到。官方 `https://api.anthropic.com` 不受影响。
- **本次改动（仅提示文案）**：`frontend/src/ai/connection.mjs` 新增 `listingFailure(message)`；`listModels` 遇到 `answered 404 / 405 / 501` 时改抛「这个接口没有提供模型列表（/anthropic/v1/models 返回 404），请直接填写模型名称。」，原错误挂在 `cause`。401 / 403 / 5xx / 连不上等其他失败文案不变。后端、worker、依赖、协议、存储键均未动。
- **测试**：`connection.test.mjs` 新增一项（404/405/501 换文案；401、500、连不上、`4040` 保持原样）。前端 690/690，`npm.cmd --prefix frontend run build` 通过；后端未改，未重跑。未在 Qt 里走查界面，也没有真实 Key 验证。
- **没做**：没有对 Anthropic 协议回退到 `{根}/models`（Bearer）再试一次，所以这类网关仍读不到列表，只是提示更清楚。若以后要做，改动点在 `harness/worker.mjs`（同源 `fetch` 不受跨域限制影响）。

### 1.3.0 发布（2026-11-29）

- 版本：`backend/__init__.py` 的 `VERSION`、`frontend/package.json`、`frontend/package-lock.json` 统一为 **1.3.0**；tag **`v1.3.0`**（轻量标签，指向发布提交 `13430da`，其下为 `14ccc14` 的提示文案修复）。推送前 `origin/main` 无新提交，直接快进到 `13430da`。
- 内容：只有上一节的「获取模型列表」404 提示文案；后端、Harness worker、依赖、协议、存储键、数据库 schema（`user_version` 仍为 1）均未动。
- 验证（本机实跑）：前端 `node --test` **690/690**；`scripts\build-windows.ps1 -Test -Release` 退出码 0（后端 **Ran 109 tests，OK (skipped=1)**，跳过的是需本机 Word / WPS / LibreOffice 的那一项；打包后 EXE 的 `--harness-smoke` / `--smoke` 均 passed → NSIS 安装包 → `dist\release\`）。构建日志 `build/release-1.3.0.log`（不入库）。
- 发布物（`dist\release\`，已上传 GitHub Release）：
  | 文件 | 大小（字节） | SHA-256 |
  |---|---:|---|
  | `YueqianXingqiong-1.3.0-setup.exe` | 196905352 | `adebd6eb9d5700c087e109404be926de6eab10fb5eda8d1e7d0b7a093d1af9e2` |
  | `YueqianXingqiong-1.3.0-portable.zip` | 280831598 | `0b2081628bf065aa68e945f5549d1c0b6313f2fa7a12842c7c1b234228b1c1c1` |
  | `SHA256SUMS.txt` | 201 | `b5bce3fcad6216a636140cd3a64bec474544434e8a02a21f483328d8f2109f7a` |
- GitHub Release：<https://github.com/luanqi-xionghua/AI-For-Studying/releases/tag/v1.3.0>（非 draft、非 prerelease，title「阅迁星穹 1.3.0」，正文与 `docs/release-notes-1.3.0.md` 一致）。GitHub API 记录的资产 `digest` 与上表一致。
- 更新器实测：用真实 GitHub API 模拟停在 1.2.9 的客户端调用 `Updates.update_check()`，返回 `version=1.3.0`、`tag=v1.3.0`，选中的 setup 资产 `size` / `sha256` 与上表一致（安装版 `kind=setup`、便携版 `kind=portable`）；停在 1.3.0 时返回 `None`。未实际下载或安装。
- 未做：没有用真实 Key 在界面里点过「获取模型列表」（预期文案见上一节）；本次未做代码签名（首次运行可能触发 SmartScreen）。

## 学习规划看板与扫描版 PDF 按需 OCR（`feat/plan-and-ocr`，待发版）

> 依据：`docs/plan-study-dashboard-and-ocr.md`（M0–M6，含可选路线 C「AI 识图高精度识别」）。当前实现在本地分支 `feat/plan-and-ocr` 上，`VERSION`（`backend/__init__.py` / `frontend/package.json`）保持 `1.3.0` 未变，待用户验收走查后统一决定发版。

### 功能与模块清单

- **① 学习规划看板（M1–M3）**：
  - 核心：`frontend/src/plan/{types,normalize,rules,aggregate,prompts,storage,state,index}.ts`、`frontend/src/ai/plan.ts`。
  - 界面：`frontend/src/components/plan/{PlanPage,PlanSidebar,PlanEditor,PlanOverview,PlanToday,PlanTasks,PlanWeakCard,PlanEmpty}.vue`，侧栏首位入口 + 右键菜单 + 快捷键 `Ctrl+Shift+P`（`settings/model.ts` 冲突安全迁移，老用户占用该键时只把 `plan` 置空不重置其余快捷键）。
  - 闭环接线：`App.vue`（`openDocumentAt` / `pendingJump` / `runPlanAction`）、`ExamPage.vue`（`initialDocId` / `initialRequirement`，遵守 `examBusy()`）、`MaterialsPage.vue`（`initialQuery`）、`ChatModePage.vue`（`initialPrompt` 仅预填 `draft`）、`ai/usage.ts`（`'plan'`）。
  - 红线遵守：接入 `shared/storage-gate.ts`（备份前 flush、恢复前 freeze）；对 `exam.v1.*` / `memory.v1.*` 只读不写；**不订阅** `onLearningEvent`（避免抢走记忆引擎积压事件）；`planDocuments` 与 AI prompt 不含本机路径或原始 docId。
- **② 扫描版 PDF 按需轻量 OCR（M4–M6，含路线 C）**：
  - 后端：`backend/services/ocr_core.py`（纯函数 + `OCR_*` 错误码）、`backend/services/ocr_worker.py`（独立低优先级 `--ocr-worker` 子进程，`QT_QPA_PLATFORM=offscreen` + `winrt.runtime.init_apartment(MTA)` + `QPdfDocument.render` → `SoftwareBitmap(BGRA8, PREMULTIPLIED)` → `OcrEngine.recognize_async`，200 页自动回收，2s 自动释放 PDF 只读句柄）、`backend/services/ocr.py`（独立 `ocr.sqlite3` WAL + FTS5 trigram、损坏 `.corrupt` 重建、1 GiB 软上限、熔断、10 个命令含路线 C `ocr_put_text`）、`backend/scripts/ocr_smoke.py`（`--ocr-smoke`）。
  - 后端接线：`backend/api/server.py`（`OCR` 白名单 10 个命令，均经 token / Origin / Host 校验；`clear()` / `close()` 清理）、`backend/main.py`（`--ocr-worker` / `--ocr-smoke`）、`backend/requirements.txt`（7 个 `pywinrt` 包，零 `numpy`）、`scripts/build-windows.ps1`（`--hidden-import=PySide6.QtPdf`、`--collect-submodules winrt`、`--ocr-smoke` 纳入 `-Test` 自检）、`THIRD_PARTY_NOTICES.md`（补 pywinrt MIT）。
  - 前端：`frontend/src/ocr/{types,client,probe,synth,source,state,index}.ts`、`components/reader/OcrBanner.vue`、`PdfReader.vue`（合成透明 `TextLayer`、`onPageReady` 对 `ocrSubstituted` 替身页提前返回杜绝进入 `document_text`、600ms 防抖自动单页识别、32×32 空白页快筛、Ctrl+F `augment`、`ocrCopyPage` 兜底、路线 C AI 识图二次确认与转写）、`reader/core/continuous.mjs`、`reader/continuous.mjs`、`reader/search.mjs`、`sdk/python.ts`（`PROGRESS_ONLY` 加 `'ocr_batch'`）、`SettingsDialog.vue`（文档库页新增「扫描版识别（OCR）」分组 + `ConfirmDialog` 清空确认）。
  - AI / 测试 / 搜索接入：`reader/core/document-service.mjs`（第 6 参数 `options.ocr`、单会话最多 3 页现场识别、`search()` 仅用缓存、`evidence.ocr`、`textNotice`）、`document/ai-context.mjs`（跳过 `descriptor.read` 临时文档与 Word）、`document/session.mjs`、`ai/workspace.ts`、`ai/exam.ts`（启用 `'scanned'` 退出码）、`components/exam/ExamSetupPanel.vue`、`components/chat/ChatModePage.vue`（24 页抽样避免图片封面误判，不改 `ChatDocRuntime`）、`App.vue`（`refresh()` 合并 `ocr_search` 并展示「识别文字命中 · 第 N 页」直达标签）、`ai/usage.ts`（`'ocr'`）。

### 新增存储键与后端命令

- **SQLite `settings` 表（随书库备份，`library.sqlite3` schema 与 `user_version = 1` 未变）**：
  - `plan.v1.index`、`plan.v1.p.<planId>`（单值 64 KiB 自动裁剪守卫；损坏按 `.broken` 备份不覆盖）。
- **独立缓存库（不进文档库备份）**：
  - `<数据目录>/ocr.sqlite3`（WAL 模式；含 `meta`、`docs`、`pages`、`page_search` FTS5 trigram；独立于 `library.sqlite3`，可随时清空或删除重建）。
- **`localStorage` 键**：
  - `kaizhi.plan.ui.v1`（设备本地 UI 偏好：折叠状态、上次标签页、学习规划自选的思考强度 `aiEffort`）、`kaizhi.ocr.v1`（自动单页识别、文档库搜索合并、后台占用、语言与忽略提示列表）。
- **新增后端白名单命令（`server.py` `OCR` 集合）**：
  - `ocr_status`、`ocr_probe`、`ocr_page`、`ocr_pages`、`ocr_put_text`、`ocr_batch`、`ocr_cancel`、`ocr_clear`、`ocr_search`、`ocr_open_language_settings`。
- **明确未改文件**：`backend/services/library.py`、`word.py`、`updates.py`、`tempdocs.py`、`materials*.py`、`exams.py`、`runtime/harness.py`、`core/{desktop,windows,applog}.py`、`harness/*`、`frontend/src/shared/{storage-gate.ts,document-tools.mjs,document-limits.mjs}`、`reader/core/text-index.mjs`、`memory/*`、`exam/{types,storage,state}.ts`。

### 实测基线与打包验证（M6）

- **前端单测**：`npm.cmd --prefix frontend test` → **751/751** 通过（基线 690 + 新增 61 项：plan 38 项 + ocr 23 项；零删改旧断言）。
- **前端构建**：`npm.cmd --prefix frontend run build`（`prepare-assets` + `vue-tsc --noEmit` + Vite）通过。
- **后端单测**：`.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v` → **Ran 140 tests, OK (skipped=2)**（基线 109 + 新增 31 项；另设 `KAIZHI_TEST_OCR=1` 实跑 `test_ocr_worker` 1/1 通过）。
- **M4-0 实测性能**：10 页 A4 200 dpi（28 行/页）p50 = **375.0 ms**、p95 = **385.5 ms**（门槛 1.5 s / 4 s）；坐标对比 `pdfjs-dist` 最大误差 **0.15%**（P1 0.13%、P2 `/Rotate 90` 0.14%、P3 `/CropBox` 0.15%，门槛 ≤ 2%）。
- **Windows 发布打包验证**（`scripts\build-windows.ps1 -Test -Release`，基于当前 1.3.0 版本号验证，未改 VERSION、未推送、未发 Release）：
  - 打包后三项冒烟：`--harness-smoke` **passed**、`--smoke` **passed**、`--ocr-smoke` **passed**（单独复跑退出码 **0**）。
  - 运行库检查：`PySide6\QtPdf.pyd` 存在、`winrt\` 存在、`numpy` 不存在。
  - 体积对比（对比 v1.3.0 基线）：
    - 解包目录 `dist\YueqianXingqiong`：`721,396,339 B`（基线 `720,057,098 B`，净增 **+1,339,241 B / +1.28 MiB**，< 3 MB 预算）。
    - 安装包 `YueqianXingqiong-1.3.0-setup.exe`：**`197,308,409 B`**（基线 `196,905,352 B`，净增 **+403,057 B / +0.38 MiB**，远低于 ≤ `198,500,000 B` 上限）。
    - 便携版 `YueqianXingqiong-1.3.0-portable.zip`：`281,420,185 B`（基线 `280,831,598 B`，净增 +0.56 MiB）。

### 已知限制（v1 范围，按方案 §7 登记）

1. **识别范围**：对话模式「从本机选择」的临时文档不做 OCR；Word 文档（转换后已有文字层）不做 OCR；加密 PDF 不做 OCR（密码只留在前端内存，不跨进程传递）。
2. **识别质量**：扫描时整页倒置或横置的页面不自动纠偏；复杂公式与表格的本机 WinRT OCR 只输出近似文字（可通过识图模型的「高精度识别（AI）」转写为带 LaTeX 的文本）。
3. **系统依赖**：Windows OCR 语言包更新可能改变识别结果，但不会自动失效旧缓存，需要时可在「设置 → 文档库 → 扫描版识别」手动清空。
4. **待人工验收**：真实扫描版 PDF（教材/试卷/手机拍照/加密 PDF/图片封面 PDF）的 B1–B12 / C1–C10 人工走查、真实 API Key 下的 AI 规划与路线 C 高精度识图、以及四风格 × 明暗 8 组视觉走查留待发版前由用户确认。

### 1.4.0 发布（2026-12-05）

- 版本：`backend/__init__.py` 的 `VERSION`、`frontend/package.json`、`frontend/package-lock.json` 统一为 **1.4.0**；tag **`v1.4.0`**（轻量标签，指向 `main` 发布提交 `92667a7`，其下由 `feat/plan-and-ocr` 快进合入 M0–M6 全部提交）。
- 内容：学习规划看板（M1–M3，离线规则 + 一键直达 + AI 智能体规划）与扫描版 PDF 按需轻量 OCR（M4–M6，Windows WinRT OCR 离线识别 + 阅读器透明文字层 + 书内/文档库搜索 + AI 问答/对话附件/模拟测试接入 + 可选 AI 识图高精度识别）。完整说明见 `docs/release-notes-1.4.0.md`，与 GitHub Release `v1.4.0` 正文一致。
- 验证（本机实跑）：`scripts\build-windows.ps1 -Test -Release` 退出码 0（前端 **751/751**、后端 **Ran 140 tests, OK (skipped=2)**；打包后 EXE 的 `--harness-smoke`、`--smoke`、`--ocr-smoke` 三项全部 passed → NSIS 安装包 → `dist\release\`）。
- 发布物（`dist\release\`，已上传 GitHub Release）：
  | 文件 | 大小（字节） | SHA-256 |
  |---|---:|---|
  | `YueqianXingqiong-1.4.0-setup.exe` | 197239721 | `bcb2b9a04beb3873bb0b68398287c4b8f128de403ee1056ae6d4ef2895d2f186` |
  | `YueqianXingqiong-1.4.0-portable.zip` | 281420879 | `eef8363e3b96aa377fcaf69233eddd2de5c307bc39d61f79fb5cf12e6a11e21d` |
  | `SHA256SUMS.txt` | 201 | `ef899a8a02b7478909ee1d5be6742e5dd97af6e94016af0c43ac177fdb310ccb` |
- GitHub Release：<https://github.com/luanqi-xionghua/AI-For-Studying/releases/tag/v1.4.0>（非 draft、非 prerelease，title「阅迁星穹 1.4.0」）。GitHub API 记录的三个资产 `size` 与 `digest` 与上表完全一致。
- 更新器实测：用真实 GitHub API 模拟停在 `1.3.0` 的客户端调用 `Updates.update_check()`（`setup` 与 `portable` 两种形态），均返回 `version=1.4.0`、`tag=v1.4.0`；停在 `1.4.0` 时返回 `None`。未实际下载或安装。

## 学习规划思考强度 · 去除规划时限 · 资料检索改用记忆管理预设（1.4.5）

> 由 `feat/plan-effort-and-discover-preset`（C1–C7，基于 `main @ 377e40c`）快进合入 `main` 并发布为 `v1.4.5`。完整方案见 `docs/plan-ai-effort-and-discover-preset.md`。

### 需求与决策摘要（D1–D4）

- **D1 学习规划自选思考强度**：学习规划继续沿用第 1 行「阅读助手与学习规划」的模型预设，但思考强度独立存放在设备本地 `localStorage['kaizhi.plan.ui.v1'].aiEffort`（`string | null`），不写回 `assistantPreset.effort`（避免串改阅读助手主对话、`/btw`、`/compress`）。未单独选择（`null`）时沿用阅读助手预设上记着的强度；换到不支持该档位的模型时按 `''`（模型默认）生成并展示降级提示，不覆盖已存选择，换回支持该档位的模型后自动恢复。`PlanAiResult` 新增 `effort` 字段，同日复用与 60 秒冷却均按思考强度区分（换强度立即可重新生成）。
- **D2 去除学习规划前端 60 秒时限**：删除 `ai/plan.ts` 的 `timeoutPromise` / `Promise.race` / 计时器参数，删除 `PLAN_LIMITS.aiTimeoutMs`；保留 6000 字正文上限（不统计推理内容）与「停止生成」/ 切页 / 换计划取消链路；后端 `backend/runtime/harness.py` 的 600 秒单请求兜底保持不变（后端零改动）。
- **D3 资料检索 AI 辅助改用记忆管理预设与思考强度**：先拆分 `ai/plan.ts` 对 `ai/materials.ts` 的隐式耦合（新增 `planAvailability`），再将 `complete({ kind: 'discover' })` 路由至 `oneShotSettings('discover')` = `memorySettings(main)`（照用第 4 行模型与 `memoryEffort`，移除 `fast: true`），可用性判定改看 `memorySettings`（`preset === null` 视作 `no-preset`），超时按思考强度分档（`DISCOVER_TIMEOUTS` / `discoverTimeouts`：改写 12 / 15 / 20 秒，重排 30 / 60 / 90 秒；`''` 先换算为模型的 `defaultEffort`）。
- **D4 各处默认预设改名**：`AiSettings.vue` 第 1 行改名「阅读助手与学习规划」，第 4 行改名「记忆管理与AI辅助资料排序」，同步更新关联提示、高强度确认框、底部说明、`memory/summarize.ts` 与 `SettingsDialog.vue`；`TASKS.key`（`assistant` / `memory`）、`data-uses`、存储键与字段名全部保持不变。

### 改动文件清单

- **源码**：`frontend/src/ai/{settings.mjs,complete.ts,materials.ts,plan.ts}`、`frontend/src/materials/{types.ts,index.ts}`、`frontend/src/plan/{types.ts,normalize.ts,state.ts,index.ts}`、`frontend/src/memory/summarize.ts`、`frontend/src/components/plan/{PlanToday.vue,PlanPage.vue}`、`frontend/src/components/materials/MaterialsPage.vue`、`frontend/src/components/settings/{AiSettings.vue,SettingsDialog.vue}`。
- **测试**：`frontend/tests/unit/{plan-ai,plan-normalize,plan-surfaces,presets,materials-rerank,materials-surfaces}.test.mjs`、新增 `frontend/tests/unit/settings-labels.test.mjs`、同步 `frontend/tests/sim/presets-ui.spec.ts`。
- **文档**：`USAGE.md`、`README.md`、`docs/STRUCTURE.md`、`docs/HANDOFF.md`、`docs/plan-study-dashboard-and-ocr.md`（历史设计文档加后续变更注记）、`docs/plan-ai-effort-and-discover-preset.md`。
- **后端**：`backend/` 零改动，`library.sqlite3` schema 与 `user_version = 1` 不变。

### 存储字段变更

- `localStorage['kaizhi.plan.ui.v1']`：新增 `aiEffort: string | null`（经 `normalizePlanUiPrefs` 白名单校验，缺省 `null`）。
- `plan.v1.p.<id>`（SQLite `settings` 表 JSON）：`ai` 对象新增 `effort: string`（经 `normalizeAiResult` 清洗，旧数据读作 `''`；`serializePlan` 天然保留）。

### 已知行为与兼容说明

1. **后端 600 秒兜底**：去掉前端 60 秒时限后，单次学习规划最长仍受 `backend/runtime/harness.py` 的 600 秒共享超时保护；超时后前端收到「DeepSeek Harness 超时或连接已中断」并静默回退本地建议。
2. **资料检索重排缓存键**：`materials/state.ts` 的 `rerankKey()` 仅含查询与候选 id，不含模型或思考强度；同一会话内切换第 4 行预设后，相同查询可能命中内存旧排序（最多 20 条，重启即清），本次不改。
3. **老用户升级当天行为**：1.4.0 及更早生成的 `plan.ai` 无 `effort`（读作 `''`），若用户在输入栏选过非默认强度，升级后当天首次点「重新生成」会重算一次（仅限当天一次）；资料检索改用第 4 行预设后不再自动降级为小模型，若第 4 行沿用高强度/大模型可能比旧版更慢、消耗更多额度，推荐在「记忆管理与AI辅助资料排序」选择低档。

### 实测验证结果

- **前端单测**：`npm.cmd --prefix frontend test` → **768/768** 通过（基线 751，替换 1 项、更新 2 处断言、新增 17 项）。
- **前端构建**：`npm.cmd --prefix frontend run build`（`prepare-assets` + `vue-tsc --noEmit` + Vite）通过。
- **后端单测**：`.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v` → **Ran 140 tests, OK (skipped=2)**；`git diff --stat main -- backend/` 为空。
- **组件模拟测试（`tests/sim/`）**：未运行（不在 `npm test` 且不联网安装临时依赖；已同步更新 `frontend/tests/sim/presets-ui.spec.ts` 中的标签与提示断言）。

### 1.4.5 发布（2026-12-06）

- 版本：`backend/__init__.py` 的 `VERSION`、`frontend/package.json`、`frontend/package-lock.json` 统一为 **1.4.5**；tag **`v1.4.5`**（轻量标签，指向 `main` 发布提交 `3045edd`，其下由 `feat/plan-effort-and-discover-preset` 快进合入 C1–C7 全部提交）。
- 内容：学习规划自选思考强度（独立存本机、切换不支持模型自动回退与恢复、复用与冷却按强度区分）、去除学习规划前端 60 秒时限、资料检索 AI 辅助改用记忆管理预设与思考强度（按强度分档超时），以及「设置 → AI → 各处默认预设」第一、四行改名。完整说明见 `docs/release-notes-1.4.5.md`，与 GitHub Release `v1.4.5` 正文一致。
- 验证（本机实跑）：`scripts\build-windows.ps1 -Test -Release` 退出码 0（前端 **768/768**、后端 **Ran 140 tests, OK (skipped=2)**；打包后 EXE 的 `--harness-smoke`、`--smoke`、`--ocr-smoke` 三项全部 passed → NSIS 安装包 → `dist\release\`）。
- 发布物（`dist\release\`，已上传 GitHub Release）：
  | 文件 | 大小（字节） | SHA-256 |
  |---|---:|---|
  | `YueqianXingqiong-1.4.5-setup.exe` | 197297983 | `a59e9417392743b233cebc4af2753b8862bab9bb396f8d5bffad99e8b6b14749` |
  | `YueqianXingqiong-1.4.5-portable.zip` | 281421463 | `e1dfd196845bcf42ea1c1613268f59a0bd731140882c10ad41f455aa69349bef` |
  | `SHA256SUMS.txt` | 201 | `236d87dafcffcd4f4d889a93fff794077bfe52c3c9e3e9ce39bf73beaa018a82` |
- GitHub Release：<https://github.com/luanqi-xionghua/AI-For-Studying/releases/tag/v1.4.5>（非 draft、非 prerelease，title「阅迁星穹 1.4.5」）。GitHub API 记录的三个资产 `size` 与 `digest` 与上表完全一致。
- 更新器实测：用 `gh api` 拉取线上 Release JSON，模拟停在 `1.4.0` 的冻结客户端调用 `Updates.update_check()`（`setup` 与 `portable` 两种形态），均返回 `version=1.4.5`、`tag=v1.4.5` 且 `installer` 指向 `YueqianXingqiong-1.4.5-setup.exe` 与对应 SHA-256；停在 `1.4.5` 时返回 `None`。未实际下载或安装。

## 资料检索：新增 SYSU-DOCS 来源与 4 网站分站展示（1.5.0）

- **新增第 4 来源 `SYSU-DOCS`**：接入 `luanqi-xionghua/AI-For-Studying-resourse-index`（`main`），解析 `SYSU-DOCS-Kang/<科目>/*.pdf`（过滤 `说明.txt`、`文件清单.csv`）并用纯标准库 `zipfile` + `xml.etree.ElementTree` 拆解 `SYSU-DOCS-Original/SYSU-DOCS.xlsx` 的百度网盘分享链接与提取码（白名单 `OPEN_HOSTS` 扩展 `pan.baidu.com`，`FETCH_HOSTS` 扩展 `raw.githubusercontent.com` 且失败回落 GitHub Git Blob API）。`materials.sqlite3` 升级至 `SCHEMA_VERSION = 2`，提供 `v1 → v2` 原地无损迁移。
- **4 网站分站选择与按需单站 AI 重排**：`material_index.search()` 原生按 `openise / sysu / arxiv / sysu-docs` 独立分桶、独立去重并各保留前 30 条，单站主链与 `links` 严格归属该站；前端搜索完成后先在「文档库里已有」下方陈列 4 个网站卡片（只展示网站名称、命中条数与网址），点击任意网站才在下方展示该网站结果并按需触发该站前 12 条的 AI 重排（按站点缓存）；结果行移除跨站镜像按钮并新增「在百度网盘打开」；修复搜索栏下方改写提示 `.materials-rewritten` 与居中搜索栏对齐问题。
- **未改动**：`library.sqlite3`（`user_version` 仍为 1）、`ocr.sqlite3`、`harness/`、AI 预设结构与备份格式均未变动，无新增第三方依赖。

### 1.5.0 发布（2026-12-23）

- 版本：`backend/__init__.py` 的 `VERSION`、`frontend/package.json`、`frontend/package-lock.json` 统一为 **1.5.0**；tag **`v1.5.0`**（轻量标签，指向 `main` 发布提交 `de847f1`，其下为 `62c63b4` 的资料检索改动与文档同步）。
- 完整发布说明见 `docs/release-notes-1.5.0.md`，与 GitHub Release `v1.5.0` 正文一致。
- 验证（本机实跑）：`scripts\build-windows.ps1 -Test -Release` 退出码 0（后端 **Ran 144 tests, OK (skipped=2)**，前端 **769/769**；打包后 EXE 的 `--harness-smoke`、`--smoke`、`--ocr-smoke` 三项全部 passed → NSIS 安装包 → `dist\release\`）。真实同步 `SYSU-DOCS` 实测拉取 59 条（38 份 PDF + 21 条百度网盘课程资料，0 杂项）。
- 发布物（`dist\release\`，已上传 GitHub Release）：
  | 文件 | 大小（字节） | SHA-256 |
  |---|---:|---|
  | `YueqianXingqiong-1.5.0-setup.exe` | 197839221 | `a9825941f1e56c65b3e16dcb9d8e61cee7b3f03e1fba25098f1f46dfdd4f6815` |
  | `YueqianXingqiong-1.5.0-portable.zip` | 282047253 | `5a924e311afd27f8c6e998db2619a08db8aaec0f690bad06577eb9ff33bc9ef5` |
  | `SHA256SUMS.txt` | 201 | `86828d247a2aef3208b98a1a5ca87926ab9de6b3105d7937d25ff7222a24ae59` |
- GitHub Release：<https://github.com/luanqi-xionghua/AI-For-Studying/releases/tag/v1.5.0>（非 draft、非 prerelease，title「阅迁星穹 1.5.0」）。GitHub API 记录的三个资产 `size` 与 `digest` 与上表完全一致。
- 更新器实测：用 `gh api` 拉取线上 Release `v1.5.0` JSON，模拟停在 `1.4.5` 的客户端调用 `Updates.update_check()`（安装版与便携版两种形态），均准确识别 `version=1.5.0`、`tag=v1.5.0` 及对应资产摘要；停在 `1.5.0` 时返回 `None`。未实际下载或安装。
