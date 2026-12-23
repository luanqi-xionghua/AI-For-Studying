# 阅迁星穹 · AI For Studying

> 乱崎凶华 —— 面向深度学习与备考场景的 Windows 本地 AI 阅读器与学习工作台。

**阅迁星穹** 将 **本地文档库、学习规划、对话模式、学习记忆、资料检索、模拟测试、阅读助手 / 翻译助手与扫描版 PDF 按需 OCR** 整合在同一套轻量桌面工作台中。界面基于 Vue 3，桌面外壳基于 PySide6 / Qt WebEngine，文档库、凭据与本地索引由本机 Python 服务管理，所有模型请求经由本机 DeepSeek Harness 发往你自己配置的 API；原文档、阅读进度、学习记忆与规划数据全部留在本机。

**立即下载**：前往 [GitHub Releases](https://github.com/luanqi-xionghua/AI-For-Studying/releases) 下载最新版本（最新版排在最上方，历史版本向下翻阅），提供 `YueqianXingqiong-<版本>-setup.exe`（安装版，推荐）与 `-portable.zip`（免安装便携版），支持 Windows 10 / 11 x64，开箱即用，无需另装 Python 或 Node.js。详细用法见 [使用手册](USAGE.md)。

![阅迁星穹整体布局](docs/images/overview.png)

---

## 目录

- [功能全景与界面预览](#功能全景与界面预览)
  - [1. 整体布局与本地文档库](#1-整体布局与本地文档库)
  - [2. 学习规划看板](#2-学习规划看板)
  - [3. 对话模式与学习记忆](#3-对话模式与学习记忆)
  - [4. 资料检索](#4-资料检索)
  - [5. 模拟测试](#5-模拟测试)
  - [6. 深度阅读、阅读助手、翻译助手与扫描版 OCR](#6-深度阅读阅读助手翻译助手与扫描版-ocr)
- [核心特性速览](#核心特性速览)
- [本地启动与打包](#本地启动与打包)
- [技术架构与项目结构](#技术架构与项目结构)
- [开发与测试](#开发与测试)
- [数据、隐私与安全说明](#数据隐私与安全说明)
- [更新与发布](#更新与发布)
- [License](#license)

---

## 功能全景与界面预览

### 1. 整体布局与本地文档库

主界面默认采用「暖色极简」视觉风格与缓慢流动的动态数学/机器学习线稿背景（另提供「液态玻璃」「新液态玻璃」「铅笔草稿」共四种外观，浅色 / 深色默认跟随系统，左下角可一键切换）。

- **左侧工作台导航**：顶部一键「加入文档」（`Ctrl+O`）；上方管理「全部文档 / 最近阅读 / 我的收藏 / 分组 / 标签」，中部直达五大核心学习模块——**学习规划、对话模式、记忆管理、资料检索、模拟测试**；底部集成时钟计时器、主题切换、置顶/收起与全屏入口。
- **无侵入本地文档库**：原生支持 **PDF、Markdown**，加入 **Word（`.doc` / `.docx`）** 时自动调用本机 Word / WPS / LibreOffice 转为 PDF 并展示转换进度；仅记录文件路径，不复制、不修改原文件。支持 `Ctrl+K` 跨书搜索（可合并扫描版 OCR 命中页码）、多维排序、卡片/列表视图与框选批量操作。
- **学习模式入库**：加入文档时可开启「学习模式」，填写两道自评与学习目标，作为该批文档的初始学习记忆保存在本机。

<details>
<summary>查看「加入文档与 Word 转换」窗口预览</summary>

![加入文档窗口](docs/images/import-dialog.jpg)

</details>

---

### 2. 学习规划看板

侧栏首位的 **学习规划**（快捷键 `Ctrl+Shift+P`）将考试倒计时、阅读进度、学习记忆薄弱点与模拟测试成绩聚合到同一看板中，让每天的复习有据可依：

- **计划总览与进度跟踪**：按课程或考试日期创建多个学习计划并绑定多本教材，自动计算倒计时、日均预算与紧急程度，集中展示阅读进度、阶段任务、里程碑与模拟测试成绩折线。
- **薄弱知识点汇总**：自动融合模拟测试失分记录与学习记忆中的薄弱项，按近期失分权重排序。
- **任务与里程碑**：支持「每日任务」（每天零点自动复位）、「阶段任务」与不晚于考试日期的「里程碑」，回车即可快速添加。
- **今日复习建议与 AI 规划**：不配置 AI 也能离线按进度与薄弱点生成 3–5 条可执行建议，点击一键直达教材对应页、定向模拟测试、带记忆复盘对话或资料检索；配置 AI 预设后可点击「生成 AI 规划」生成定制建议与阶段里程碑（按钮左侧支持独立自选思考强度，生成不设前端时限并可随时「停止生成」，断网或格式不合格自动静默回退本地建议）。

![学习规划看板](docs/images/study-plan.jpg)

---

### 3. 对话模式与学习记忆

**对话模式** 提供整页沉浸式对话界面，无需打开文档即可直接与模型交流，并与本地 **学习记忆** 系统深度联动：

- **灵活选择记忆范围**：输入栏左下角随时切换「不使用记忆」「全局记忆」或「指定某本书的记忆」，也可以一键跳转「记忆管理」查看、编辑或清空记忆条目；「不使用记忆」的会话既不读取也不写入任何记忆。
- **多模态与多文档对比**：输入栏支持附加最多 6 张图片、最多 3 份文档库书目（2–3 份时自动分书提取证据再合成带页码引用的对比回答）以及仅本次运行有效的本机临时文档（PDF / Markdown / Word）。
- **独立模型与思考强度**：输入栏右侧直接切换当前对话的模型与思考强度（不影响阅读助手或其他预设），回答支持折叠思考过程、LaTeX 公式、代码高亮与 Mermaid 图表，顶部随时管理最近 40 段历史会话。

![对话模式与记忆范围选择](docs/images/chat-mode.jpg)

---

### 4. 资料检索

**资料检索** 聚合了 **OpenISE、SYSU-Exam、破壁计划与 SYSU-DOCS** 四个公开高校课程资料来源（逾 3,000 条目录，涵盖课程 PDF 与百度网盘课程资料索引），帮你快速定位历年期末/期中试卷、课后答案、课堂笔记与课件讲义：

- **本机离线高速检索**：首次点「同步资料索引」只拉取公开文件列表（约 2 MB，不下载任何文件），之后搜索全部在本机完成，断网也能查；内置示例芯片与最近搜索记录，支持「高数 / 线代 / 计网 / 模电 / 概统 / 大物 / 毛中特」等常见课程简称。
- **按网站分站查看**：搜索完成后，先陈列 4 个资料网站及各自的命中条数，点击哪个网站就在下方只显示该网站的搜索结果，并可随时一键切换其他网站。
- **文档库联合去重**：本地文档库已有的书目会排在 4 个网站上方，网络结果中若与书库同名会标出「你已有」。
- **AI 辅助改写与重排**：配置 AI 预设并开启「AI 辅助」时，使用「设置 → AI → 记忆管理与AI辅助资料排序」的预设与思考强度，先将口语改写成规范课程名与资料类型，点击进入某网站后按需对该网站前 12 条候选重新排序并写明理由（模型不编造链接，且按站点缓存）。
- **只给原站链接**：点击结果在系统默认浏览器打开 GitHub、破壁计划或百度网盘原链接，应用不下载、不代托管第三方文件。

![资料检索页面](docs/images/materials-search.jpg)

---

### 5. 模拟测试

**模拟测试** 只需四步即可基于你的教材生成一套带原文出处的高质量自测卷：

1. **选一本书**：从本地文档库中搜索并选择 PDF / Markdown / Word 教材。
2. **选模型**：独立选择出题用的模型预设与思考强度（不影响阅读助手）。
3. **出题要求（选填）**：指定章节范围、题型偏好或重点方向（例如「只考第三章；多出计算题」）。
4. **题型配比**：支持「自动判断（推荐）」（先读目录与前几页识别学科，理工科用 A、文科用 B、混合用 C）或手动选择计算推导型 / 记忆论述型 / 混合型。

- **带来源分批出卷**：模型先做知识点规划再分 4 批生成 20 题（满分 200 分），每题附带原文页码或行号；某批失败可单独重新生成，出题中随时可停止。
- **自动判分 + 大题自评 + 写入记忆**：单选、多选自动判分，大题在结果页展开参考答案与评分要点自评；交卷后自动统计各题型得分与薄弱知识点，离开结果页时可将分数与薄弱点写入学习记忆（不写题干原文），并支持一键导出 Markdown 试卷加入文档库。

![模拟测试出题配置](docs/images/mock-exam.jpg)

---

### 6. 深度阅读、阅读助手、翻译助手与扫描版 OCR

打开任意文档即可进入专注阅读工作区：

- **PDF / Markdown 阅读器**：连续滚动渲染、文档内搜索（`Ctrl+F`）、目录、书签、钢笔 / 荧光笔 / 下划线标记，支持最多 **三份文档并排阅读**（`Ctrl+\`）与同书双开。
- **阅读助手与翻译助手**：右侧「阅读助手」自动检索当前文档并引用页码证据作答，支持 `Alt+Shift+S` 框选图表公式提问、多助手窗口、`/btw` 旁支提问与 `/compress` 摘要压缩；左侧「翻译助手」（`Ctrl+T`）支持选中即译与多语种互译，选中文字按鼠标中键触发「快速解释」；三者都会自动读取当前文档的学习记忆。
- **扫描版 PDF 按需轻量 OCR**：调用 Windows 10/11 系统自带 WinRT OCR + QtPdf 在低优先级子进程中完全离线识别扫描页（零额外大模型体积、原 PDF 只读不改），自动合成透明文字层支持选字、复制、划词翻译与全文搜索，支持后台全书批量识别与断点续跑；配置识图模型后还可选用「高精度识别（AI）」转写复杂公式与手写内容。

![阅读助手与翻译助手](docs/images/reading-assistants.jpg)

---

## 核心特性速览

| 维度 | 说明 |
| --- | --- |
| **文档支持** | 原生 PDF / Markdown；Word（`.doc` / `.docx`）本机自动转 PDF；扫描版 PDF 离线按需 OCR + 可选 AI 识图转写 |
| **学习闭环** | 文档库 → 深度阅读/划词翻译/问答 → 自动沉淀学习记忆 → 学习规划看板 → 资料检索 & 模拟测试 → 反馈回记忆 |
| **多模型自带 API** | 支持 DeepSeek、OpenAI、Claude（Anthropic）、Kimi、智谱 GLM、通义千问及任意自定义接口（Chat Completions / Responses / Anthropic Messages），支持本机 Ollama / LM Studio |
| **精细预设分流** | 「设置 → AI → 各处默认预设」分四行配置：阅读助手与学习规划、翻译、快速解释、记忆管理与AI辅助资料排序；学习规划、对话模式、翻译助手与模拟测试均支持独立控制思考强度 |
| **外观与交互** | 液态玻璃 / 新液态玻璃 / 暖色极简（默认）/ 铅笔草稿 × 浅色 / 深色（8 套完整主题）；所有快捷键可自定义 |
| **本地优先** | 书库、记忆、规划与试卷存于本机 `library.sqlite3` 并支持一键备份恢复；API Key 使用 Windows DPAPI 加密，界面无法读回明文 |

---

## 本地启动与打包

### 方式一：安装版 / 免安装版（推荐普通用户）

从 [Releases](https://github.com/luanqi-xionghua/AI-For-Studying/releases) 下载（最新版排在最上面）：

- **安装版 `YueqianXingqiong-<版本>-setup.exe`**：仅安装给当前用户（无需管理员权限），装至 `%LOCALAPPDATA%\Programs\YueqianXingqiong`，创建开始菜单项与可选桌面快捷方式，支持应用内自动校验与一键更新。
- **免安装版 `YueqianXingqiong-<版本>-portable.zip`**：完整解压后运行目录中的 `YueqianXingqiong.exe`（请勿直接在压缩包内启动或单独移动 EXE），支持就地便携更新。

两种形态共用同一数据目录，下载后可用同页的 `SHA256SUMS.txt` 校验文件完整性。安装包未附带商业代码签名证书，首次运行如遇 Windows SmartScreen 提示，确认来源为本仓库 Releases 后点「更多信息 → 仍要运行」即可。

### 方式二：源码运行（推荐开发者）

需要 Windows 10/11 x64、Python 3.13 x64、Node.js（推荐 Node 26 x64）与 npm。在项目根目录执行：

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix harness ci
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe backend\main.py
```

环境就绪后也可直接双击根目录的 `Start.cmd`。修改前端后需重新运行 `npm.cmd --prefix frontend run build` 并重启窗口；仅修改 Python 时直接重启即可。请勿用浏览器直接打开前端静态页面。

### 打包 Windows 发布物

```powershell
.\.venv\Scripts\python.exe -m pip install 'PyInstaller>=6.18,<7'
winget install NSIS.NSIS --source winget          # 仅生成 setup.exe 安装包时需要
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Test -Release
```

打包前请关闭来自本仓库 `dist` 目录的运行实例。`-Test` 会先运行全量前后端测试，打包后对生成的 EXE 依次执行 `--harness-smoke`、`--smoke` 与 `--ocr-smoke` 三项冒烟检查；`-Release` 自动包含 `-Installer`，最终在 `dist\release\` 生成安装包、便携版压缩包与 `SHA256SUMS.txt`。版本号统一从 `backend/__init__.py` 的 `VERSION` 读取。

---

## 技术架构与项目结构

| 层 | 技术栈 | 职责 |
| --- | --- | --- |
| **前端界面** | Vue 3 / TypeScript / Vite，PDF.js，KaTeX，Mermaid | 文档库、阅读器、学习规划、对话模式、记忆管理、资料检索、模拟测试与设置 |
| **桌面外壳** | PySide6 / Qt WebEngine | 桌面窗口、拖放、原生文件对话框、全屏、单实例激活与崩溃看护 |
| **本机服务** | Python / aiohttp，SQLite（WAL + FTS5） | 仅监听 IPv4 回环地址；令牌鉴权的 HTTP 命令与 WebSocket 事件流 |
| **模型运行时** | DeepSeek Harness（Node.js 子进程） | 统一适配多服务商协议、流式输出、文档工具回传与请求取消 |
| **文档转换** | 本机 Word / WPS / LibreOffice | Word 转 PDF 并在本地缓存 |
| **扫描版 OCR** | PySide6.QtPdf + Windows WinRT OCR（`pywinrt`） | 独立低优先级子进程离线按需识别，结果独立缓存在 `ocr.sqlite3` |

所有模型请求只走一条受控链路：**阅读器界面 → 已认证的本机 Python 服务 → Harness 子进程 → 用户选择的 API 地址**，前端绝不直连外网。

```text
AI-For-Studying/
  README.md / USAGE.md      项目说明 / 使用手册
  Start.cmd                 源码环境一键启动
  backend/                  Python 本机服务
    main.py                 主入口（源码与打包 EXE 共用）：--smoke / --harness-smoke / --ocr-smoke / --ocr-worker / --office
    requirements.txt        Python 依赖（含 pywinrt Windows OCR 绑定）
    api/                    HTTP / WebSocket 接口、鉴权与命令分派（server.py）
    core/                   桌面外壳（desktop.py）、Windows DPAPI 凭据与子进程作业（windows.py）、日志（applog.py）
    runtime/                Harness 子进程管理、并发控制与取消（harness.py）
    services/               文档库（library.py）、Word 转换（word.py）、更新器（updates.py）、资料检索（materials*.py）、模拟测试导出（exams.py）、扫描版 OCR（ocr*.py）
    scripts/                自检脚本（pdf_smoke.py / harness_smoke.py / ocr_smoke.py）
    tests/                  后端单元测试（unittest）
  frontend/                 Vue 3 + TypeScript 前端
    src/components/         按业务域划分的界面组件（plan / chat / memory / materials / exam / reader / assistant / translate / library / settings / layout / ui）
    src/ai/                 模型预设、统一单次调用（complete.ts）、阅读助手工作区、翻译、解释、模拟测试、资料检索与学习规划 AI
    src/plan/               学习规划数据模型、离线规则、数据聚合、存储与状态机
    src/ocr/                扫描版 OCR 客户端、页型判定、合成透明文字层、LRU 源与状态管理
    src/chat/               对话模式会话状态、记忆范围、附件、模型选择与存储
    src/memory/             学习记忆类型、归一化、事件、提示词、合并、调度与引擎
    src/materials/          资料检索契约、RPC、状态机与默认装配
    src/exam/               模拟测试状态机、评分、导出与存储
    src/reader/ src/document/  PDF 渲染核心、选区、索引、标记与文档会话
    src/library/ src/sdk/ src/settings/ src/shared/ src/styles/
    tests/unit/、tests/sim/  前端 Node 单元测试、Vue 组件模拟测试
  harness/                  独立 Node 模型运行时工程
  scripts/                  Windows 打包脚本（build-windows.ps1 / freeze.ps1 / installer.nsi）与图标/版本资源生成
  docs/                     架构说明（STRUCTURE.md）、开发交接（HANDOFF.md）、方案文档、发布说明与截图（images/）
```

---

## 开发与测试

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `KAIZHI_DATA_DIR` | 指定独立数据目录（同 `--data-dir`）。默认 `%APPDATA%\com.phydog.reading.python` |
| `KAIZHI_RELEASE_REPO` | 检查更新用的 GitHub 仓库，默认 `luanqi-xionghua/AI-For-Studying` |
| `KAIZHI_NODE_LICENSE` | 打包时随 EXE 附带的 Node 许可文件 |
| `KAIZHI_TEST_OFFICE=1` | 测试时调用本机 Word / WPS / LibreOffice 执行真实转换 |
| `KAIZHI_TEST_OCR=1` | 测试时启动真实 QtPdf + Windows WinRT OCR 子进程运行端到端识别 |

### 测试与自检命令

```powershell
npm.cmd --prefix frontend test                                              # 前端单元测试（Node 原生测试运行器）
npm.cmd --prefix frontend run build                                         # TypeScript 类型检查（vue-tsc）与 Vite 构建
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -t . -v    # 后端单元测试
.\.venv\Scripts\python.exe backend\main.py --smoke                          # 临时书库导入合成 PDF，检查渲染与本机接口
.\.venv\Scripts\python.exe backend\main.py --harness-smoke                  # 本机模拟 API 检查模型运行时，无需真实密钥
.\.venv\Scripts\python.exe backend\main.py --ocr-smoke                      # 合成图片 PDF 检查 QtPdf + Windows OCR 子进程
```

### 关键模块入口

| 功能 | 位置 |
| --- | --- |
| 启动、窗口、原生对话框、拖放与全屏 | `backend/main.py`、`backend/core/desktop.py` |
| 桌面命令、二进制响应、流式事件与鉴权 | `backend/api/server.py`、`frontend/src/sdk/python.ts` |
| SQLite 书库、全文检索、备份恢复、重定位 | `backend/services/library.py` |
| Word 转换与 Windows DPAPI 凭据 | `backend/services/word.py`、`backend/core/windows.py` |
| AI 运行时、取消与文档工具回传 | `backend/runtime/harness.py`、`harness/runtime.mjs`、`frontend/src/ai/harness.mjs` |
| 一次性模型调用路由（翻译 / 解释 / 检索 / 规划） | `frontend/src/ai/complete.ts`、`frontend/src/ai/settings.mjs` |
| 学习规划看板与 AI 规划 | `frontend/src/plan/`、`frontend/src/ai/plan.ts`、`frontend/src/components/plan/` |
| 扫描版 PDF OCR 引擎与合成文字层 | `backend/services/ocr*.py`、`frontend/src/ocr/` |
| 应用内更新筛选、SHA-256 校验与安装 | `backend/services/updates.py` |

---

## 数据、隐私与安全说明

- **数据目录与隔离**：默认数据目录为 `%APPDATA%\com.phydog.reading.python`。请勿让两个实例同时写同一个书库；如需试读副本，先退出程序并把 `library.sqlite3`（及存在的 `-wal` / `-shm`）复制到空目录，再以 `--data-dir "<副本绝对路径>"` 启动。
- **备份与恢复**：在「设置 → 文档库」可导出/恢复 SQLite 备份，包含文档条目、阅读进度、书签、分组、AI 对话、学习记忆、学习规划、模拟测试与对话模式记录；不含原文件与 API 密钥。模型预设（含「记忆管理与AI辅助资料排序」预设与思考强度、学习规划自选思考强度）仅存本机，不随备份迁移。
- **API 密钥安全**：密钥按服务商与完整端点地址隔离，可仅存内存，勾选「记住密钥」时经 Windows DPAPI 加密保存；界面无法读回明文。远程 API 强制 HTTPS，仅本机回环地址允许 HTTP。
- **外发内容边界**：仅在你主动提问、翻译、生成学习规划、出题或二次确认「高精度识别（AI）」时，相关的选文、检索证据、脱敏摘要或单页图像才会发往你配置的模型服务商；不会上传本机路径或整本书全文。Harness 只加载模型适配器，不加载 Shell 或磁盘工具。
- **扫描版 OCR 与资料检索缓存**：OCR 结果独立存于 `ocr.sqlite3`，资料目录缓存独立存于 `materials.sqlite3`，均不进文档库备份，随时可在应用内一键清空。资料检索同步时仅由本机 Python 服务访问公开目录（`api.github.com`、`raw.githubusercontent.com` 与 `arxiv.jaison.ink`），不携带文档信息或搜索词；开启「AI 辅助」时，仅把搜索词与至多 12 条候选元数据发给「记忆管理与AI辅助资料排序」所选预设的模型服务商。
- **回环鉴权**：本机 HTTP / WebSocket 服务仅监听 IPv4 回环地址，所有特权命令校验 Host、Origin 与每次启动生成的随机令牌。

---

## 更新与发布

版本号统一维护在 `backend/__init__.py`（`VERSION`）及 `frontend/package.json` / `package-lock.json`。发布新版本：

1. 更新版本号并编写 `docs/release-notes-<版本>.md`，执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\build-windows.ps1 -Test -Release`。
2. 推送 `main` 与标签 `vX.Y.Z`，创建 GitHub Release 并上传 `dist\release\` 中的安装包、便携版与 `SHA256SUMS.txt`：
   ```powershell
   gh release create vX.Y.Z dist\release\* --repo luanqi-xionghua/AI-For-Studying --title "阅迁星穹 X.Y.Z" --notes-file docs/release-notes-X.Y.Z.md
   ```

应用内更新器会校验 `vX.Y.Z` 标签下附件的 SHA-256 摘要，安装版与便携版均支持自动更新。详细研发记录与交接文档见 [docs/HANDOFF.md](docs/HANDOFF.md) 与 [docs/STRUCTURE.md](docs/STRUCTURE.md)。

---

## License

本项目以 [MIT 许可](LICENSE) 发布；第三方组件许可声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

本项目是在 [graohene10-spec/pdf-copilot](https://github.com/graohene10-spec/pdf-copilot) 基础上重写并持续扩展而来，按 MIT 许可要求保留上游版权声明（`Copyright (c) 2026 PDF Copilot contributors`），上游许可原文见 [LICENSE-pdf-copilot](LICENSE-pdf-copilot)。
