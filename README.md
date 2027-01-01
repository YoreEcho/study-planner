<div align="center">

<img src="public/icon.png" width="112" alt="循光序" />

# 循光序

**课表、日程、准点提醒、倒计日、专注计时与桌面挂件，收进一个本地优先的 Windows 桌面应用。**

[![CI](https://github.com/YoreEcho/study-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/YoreEcho/study-planner/actions/workflows/ci.yml)
[![UI Screenshots](https://github.com/YoreEcho/study-planner/actions/workflows/ui-screenshots.yml/badge.svg)](https://github.com/YoreEcho/study-planner/actions/workflows/ui-screenshots.yml)
![Version](https://img.shields.io/badge/version-6.0.0-c8161e)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4)
![License](https://img.shields.io/badge/license-MIT-3c8c40)
![Local-first](https://img.shields.io/badge/data-local--first-555555)

![循光序主界面：今日日程、倒计日、专注时长与前沿方向](docs/screenshots/hero-home.png)

</div>

**[下载安装版](https://github.com/YoreEcho/study-planner/releases/download/v6.0.0/study-planner-6.0.0-installer-bundle.zip) · [下载绿色版](https://github.com/YoreEcho/study-planner/releases/download/v6.0.0/study-planner-6.0.0-portable-win-x64.zip) · [发布说明与校验值](https://github.com/YoreEcho/study-planner/releases/tag/v6.0.0)**

循光序（原名学习计划助手）把课程、计划和提醒放在同一张周课表里。你可以导入课表截图，核对识别结果，再把今天的安排、专注时长和倒计日放到桌面挂件上。核心功能离线可用，无需注册账号。

**Windows x64 · 6.0.0**　更新前请退出托盘中的旧版，并备份 %APPDATA%\study-planner。两版共用这个数据目录，主程序保留旧文件名“学习计划助手.exe”。绿色版需完整解压后运行“运行.bat”。

> **安装提醒**　本版未签名。早期测试包卸载后重装时曾发生 NSIS 崩溃，修订包已引入上游修复，尚未完成重装复验和真实远程更新验收。请核对发布页的 SHA-256，保留 Windows 安全检查。

## 目录

- [界面预览](#界面预览)
- [功能特性](#功能特性)
- [快速开始](#快速开始)
- [技术架构](#技术架构)
- [数据与隐私](#数据与隐私)
- [已知限制](#已知限制)
- [文档](#文档)
- [参与贡献](#参与贡献)
- [许可与致谢](#许可与致谢)

## 界面预览

> 截图为最新界面效果。其中的计划、倒计日与专注时长为演示用的示例数据；院校、专业与前沿条目来自仓库内置数据。

<table>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/timetable.png" alt="课程表视图：按周网格展示全部课程" width="100%"/><br/><b>课程表</b>　按教学周展示课程网格，自动高亮今天，课表与计划可在「今日 / 课程表」间切换</td>
<td width="50%" valign="top"><img src="docs/screenshots/frontier-updates.png" alt="前沿方向卡片：当前专业领域动态与研究方向" width="100%"/><br/><b>前沿方向</b>　按当前专业展示领域内最新动态与研究方向，标注已读/新增条目</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/desktop-widget.png" alt="桌面挂件：下一节、倒计日、专注计时与快捷按钮" width="100%"/><br/><b>桌面挂件</b>　常驻桌边的透明悬浮窗：下一节 / 倒计日 / 专注计时（滚轮调时长）/ 快捷添加</td>
<td width="50%" valign="top"><img src="docs/screenshots/import-wizard.png" alt="导入日程向导：选择文件、预览、确认导入" width="100%"/><br/><b>导入日程</b>　文档/图片 → 预览 → 确认导入三步向导，支持离线 OCR 与 Ctrl+V 粘贴截图</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/screenshots/appearance.png" alt="外观设置：主题色、卡片与背景" width="100%"/><br/><b>外观</b>　主题色可跟随今日院校自动换肤，也可锁定固定色卡</td>
<td width="50%" valign="top"><img src="docs/screenshots/university-library.png" alt="院校库设置：切换专业、轮换与收藏院校" width="100%"/><br/><b>院校库</b>　按专业分档的院校库：每日轮换、收藏锁定、导入 JSON、同步与本地图片</td>
</tr>
</table>

## 功能特性

### 📅 今日日程与课程表

- **今日时间轴**：按时间顺序展示当天课程与计划，突出进行中与即将开始的事项，铃铛图标标记提醒。
- **周课表网格**：按教学周显示每节课的节次、教室与周次范围；自动高亮当前教学周与今天，点击放大查看。支持导入课表与手动录入。浅色与深色采用同一套方案 A：纸感中性底与网格，本周课程统一为中性卡 + 左侧院校主色竖条，不再按课程类型染紫/粉/蓝底，今天整列淡染主色并配品牌色下划条；单双周/连续周次压缩为「单周 1–15周」「双周 2–16周」等短文案；周次、教师、地点在所有院校主色、深浅两种模式下均保持 4.5:1 以上对比度。放大浮层同样统一为中性工具条（仅保留品牌色选中态），课程卡按内容撑开行高、超出窗口时整层滚动，不再裁切课名。
- **教学周历**：配置学期起止、总周数、节次时间映射，以及节假日与调休上课日；课表、提醒与倒计日都跟随这套校历。
- **计划条目**：支持一次性与每周重复的计划，可设起止时间、地点、分类（课程 / 考试 / 自习 / 自定义）与提醒铃；保存前会做必填校验并提示时间冲突，跨零点条目按开始日归属。
- **倒计日**：记录重要日子（支持每年重复，区分「任务」与「日子」：生日、假期等日子类不标红、不标黄）。首页右栏按最近日期用 2 列小卡展示全部未过期条目，有几条显示几条；单卡视图下外层卡片撑满右栏剩余高度，内部每张倒计日小卡保持统一紧凑高度（不随条目数被拉伸或压缩）：条目少时多余空间留在外层玻璃卡内、不露背景空白；5–6 条可在一屏内连同「管理重要日子」入口完整显示（入口吸在外卡底部），条目更多时由卡片内部滚动并在底部保留入口。窄屏与堆叠布局下外层卡片按内容自适应高度。「查看全部」集中管理即将到来与已过期条目。任务 3 天内为「紧急」、7 天内为「临近」，其余为「充裕」；日子类始终显示中性「日子」徽标。

### ⏰ 准点提醒与托盘常驻

- 主进程独立调度，**三个窗口**协同工作：主窗口、准点提醒小窗、桌面透明挂件。
- 提醒提前量全局可配，单条计划可单独覆盖；在提前量窗口内每 5 分钟提醒一次；课程可使用单独的提前量（`0` 表示只在上课时刻提醒一次）。
- 内置 8 种提示音（叮咚、铃声、钟声、日出琶音、竖琴、木琴、玻璃铃、暖和弦），可选择提醒声音。
- 支持系统通知与提醒小窗；只在到点时提醒，错过的提醒不会补发。
- 可开启**开机自启**与**关闭窗口时最小化到托盘**；托盘右键菜单可以显示主窗口、打开/关闭桌面挂件或退出，挂件位置与折叠状态会被记住。

### 📥 文档导入

- **导入日程向导**（选择文件 → 预览 → 确认导入）：支持 `docx` / `xlsx` / `xls` / `csv` / `pdf` / `jpg` / `png`，全程离线完成。
- **图片 OCR**：基于 Tesseract（`chi_sim`）识别课表或日程图片，可以直接 `Ctrl+V` 粘贴截图；也可配合网格裁切工具处理复杂课表版式。
- **课程表导入**：`docx` / `pdf` / `xlsx` 解析与图片课表网格识别，解析结果可在确认前预览与修改。
- **导入资源边界**：单文件 ≤ 40 MB、xlsx ≤ 12 个工作表且每表 ≤ 3000 行、PDF ≤ 200 页、文档文本 ≤ 20000 行、单次 OCR ≤ 90 秒；超限会给出可读提示，不做静默截断。

### 🪟 桌面挂件与专注计时

- **液态玻璃书签卡**：挂件跟随当前学校主色派生可读强调色，支持浅色/深色、减少动态与外发光。主区只突出一个倒计时：待办剩余超过 60 分钟时显示最近倒计日的天数，60 分钟及以内显示待办倒计时；另展示下一节、进行中的课程与专注计时（开始/暂停/继续/重置）。倒计日徽标与主界面同口径：生日、假期等日子类不标红、不标黄。
- **折叠与贴边**：折叠后仍保留待办标题、剩余时间、专注环与下一节；整张卡片可拖动并吸附到显示器上/下/左/右边缘，窄条状态直接标明具体日程或倒计日名称，悬停或键盘聚焦时带缓动过渡展开，离开后自动收回；贴边侧、位置、折叠状态自动记忆。
- **快捷添加**：挂件内快速添加「计划 / 课程 / 倒计日」，日期时间使用滚轮选择；支持直接打开设置或返回主界面，所有数据只写本机。
- 专注记录按天累计，在今日日程页与挂件中同步展示。

### 🎓 院校库与专业档位

- 可按代码或名称搜索 **56 个学科**。其中 **14 个学科已有院校库**，共 442 条院校记录。同一院校可能出现在多个学科中，部分字段仍待核实。
- 院校画像包含学科评估档位、软科排名、QS 排名、优势研究方向与院校标签等信息；可按档位筛选、搜索校名。
- **今日院校**每日轮换，可收藏并锁定 1 日 / 3 日 / 一周 / 一月 / 永久；也可随时切换到轮换池内的其他院校。
- 切换专业只改变院校库、前沿方向与配色，不会改动你的课表、计划与学期设置。
- 院校校徽与背景图**全部取自你上传的本地图片**，不联网下载；可使用内置的 `uni-image-cropper` 裁切工具处理校徽/背景比例。
- 软科榜单（GRAS / BCMR / BCSR）同步、院校数据更新/核对与最新院校库 JSON 导入均由用户主动触发；数据以覆盖层写入 `userData`，不修改随包种子。

### 🔭 前沿方向与每日前沿动态

- 首页右栏「前沿方向」卡片按当前专业展示领域内的**每日前沿动态与研究/技术方向**，每条标出来源胶囊标签、发布日期与最多两行摘要；标题最多两行，跨学科条目带「跨」徽标，点击直接打开原文外链。标记「动态 N · 方向 M」「N 天未更新」以及按专业记录的新条目数。
- 前沿内容由 `src/data/frontier-updates/*.json` 生成公开数据包 `public/frontier-feed.json`（`npm run gen:frontier-feed`），结构校验命令：`npm run verify:frontier`。仓库的 GitHub Actions 每日 **05:23（Asia/Shanghai）** 从 arXiv、OpenAlex、Crossref、Semantic Scholar，以及按专业启用的 PubMed 和 IEEE Xplore 多源抓取近期论文元数据（标题、原文摘要节选、日期与原文链接，不翻译不扩写），按专业与来源限额、跨源去重后滚动入库；IEEE Xplore 仅在配置 `IEEE_API_KEY` Secret 时请求，未配置则跳过。详见 [`docs/frontier-daily-automation.md`](docs/frontier-daily-automation.md)。
- 应用默认自动从公开在线接口同步该数据包：启动后检查一次，并按 **6 / 12 / 24 / 72 小时**（默认 24 小时）周期更新；也可在「设置 → 数据 → 在线更新」改成自己的 HTTPS 接口。下载失败或数据包未通过校验时保留上次在线缓存，没有缓存则继续使用随包内置数据，并在界面提示错误与当前实际数据来源。
- 自动入库的只是公开论文元数据，人工整理的动态继续保留；每日任务失败时旧数据包不变。客户端侧仍是**数据快照**（由维护者或其数据接口发布），不会自行抓取新闻原文；无网络、关闭自动更新或数据源不可用时，首页照常显示内置/缓存内容并标注过期天数。

### 🌐 应用更新

- 应用启动后在后台检查 GitHub Release 的正式版本，并在发现新版本时自动弹出更新提示；关闭提示后仍可从标题栏「更新 vX.Y.Z」或「设置 → 关于 → 应用更新」重新打开。更新检查失败只提示错误，不影响当前版本使用。
- 点击「下载更新」后下载 Windows x64 NSIS 安装包到独立更新目录，并进行大小与（发布资产提供时的）SHA-256 校验；下载进度显示在弹窗与标题栏，关闭弹窗不中断下载。
- **不会静默安装或自动重启**：下载完成后必须再点「安装并重启」，并在二次确认框中明确确认「安装并退出」才会启动安装程序并退出当前应用；取消不会改动当前版本。
- 应用只通过 HTTPS 访问 GitHub Release API 与发布资产，不上传学习数据或使用统计。

### 🎨 主题外观

- **显示模式**：浅色 / 深色 / 跟随系统（默认浅色，兼容旧配置）；设置页、标题栏一键切换、主窗口与桌面挂件实时同步。深色采用自适应配色：中性深石墨底由当前院校主色轻染，院校色只用于选中、焦点、图标、细线和小面积光晕，自动保证文字与强调色对比度；浅色保留原院校配色并修复低对比文字。详见 [`docs/design/theme-v55-adaptive-color.md`](docs/design/theme-v55-adaptive-color.md)。
- **跟随今日院校标准色**：每天 00:00 院校轮换时，主色、强调色、挂件与倒计日数字同步换肤。
- **固定色卡**：默认蓝、清华紫、东南绿等已校准的科研/院校标准色；也可添加当前院校标准色。
- **卡片与背景**：可调卡片不透明度、毛玻璃模糊强度、背景图遮罩深度、挂件透明度；支持「减少透明效果」与系统高对比度适配。
- 可使用今日院校校园图、自定义本地图片作为背景，或开启自动轮播。

### 💾 数据与设置

- 设置面板分七类：**通用 / 外观 / 院校库 / 学期与校历 / 桌面挂件 / 数据 / 关于**。
- 全部数据为本地 JSON，含 `schemaVersion`：高于应用支持版本的数据会被拒绝并提示升级，避免旧代码写坏新格式。
- 支持数据备份/恢复与打开数据目录；提供格言收藏、版本与开源许可说明。

## 快速开始

需要 **Node.js 22** 与 **npm**。首次 `npm ci` 会执行 `postinstall`，在本机离线生成提示音与测试夹具。

```bash
git clone https://github.com/YoreEcho/study-planner.git
cd study-planner
npm ci
npm run dev        # 启动 Vite + Electron 开发模式
```

常用脚本（CI 使用的就是第一组通用命令）：

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动开发模式（Vite + Electron） |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`） |
| `npm test` | 全量 Vitest 用例 |
| `npm run build` | 主进程 esbuild + 几何校验 + 渲染进程 Vite build |
| `npm run test:visual` | Playwright 界面截图测试 |
| `npm run verify:frontier` | 校验前沿动态数据文件 |
| `npm run gen:frontier-feed` | 由当前前沿动态快照生成可在线分发的 `public/frontier-feed.json` |
| `npm run update:frontier-daily` | 按配置从 arXiv、OpenAlex、Crossref、PubMed、Semantic Scholar、IEEE Xplore 抓取每日前沿动态元数据（标题过滤、按专业限额、跨源去重）并滚动写入新批次（加 `-- --dry-run` 可试运行；IEEE 需 `IEEE_API_KEY`） |
| `npm run dist` | 生成 Windows NSIS 安装包与裁切工具产物（Windows x64） |

`.npmrc` 指向 npmmirror.com 国内镜像；外部贡献者可删除该文件，自行保证依赖可达。

> **D 盘 Windows 开发机的环境适配**：部分旧 Go 运行时编译的原生工具（如 `esbuild 0.21.x`、`app-builder`）在 D 盘原位启动可能报 `winmm.dll not found`。项目提供 `npm run build:d-drive` / `npm run test:d-drive` / `npm run dist:d-drive`（封装 `scripts/d-drive-build.mjs`）自动探测并把工具/产物挪到可写临时目录；若 `%TEMP%` 被安全策略拦截，可设置 `SP_DIST_TMP=<可写目录>`。这组命令只是开发机适配，**不属于发布流程**，项目不在 D 盘或使用 Linux/macOS 时不要依赖它。

发布产物与真实安装包验收：`npm run dist` 只负责产出文件；每次发布请按 [`docs/release-checklist-windows.md`](docs/release-checklist-windows.md) 逐项核对（全新安装、覆盖升级、卸载后数据保留、离线启动、在线更新、裁切工具与核心冒烟等）。本仓库只发布源码与必要文档，**不包含现成安装包、绿色版 zip**；应用内更新入口读取 GitHub Releases 页面上已发布的最新正式版。

## 技术架构

- **桌面壳**：Electron 多窗口进程模型（主窗口 / 提醒小窗 / 桌面挂件）+ 托盘常驻；主进程负责调度、存储、导入解析与院校数据服务。
- **界面层**：React + TypeScript + Vite + MUI；主题色通过 CSS 变量随「今日院校」或固定色卡切换。
- **导入与解析**：`mammoth`（docx）、`pdfjs-dist`（pdf）、`xlsx`、`tesseract.js`（离线 OCR）与自研课表网格/裁切逻辑。
- **存储与在线同步**：数据以 JSON 保存于 `userData`；学校/专业/节假日/榜单等种子数据随应用发布，用户修改走覆盖层，不修改种子。主进程 `electron/onlineUpdates.ts` 独立管理 GitHub Release 检查、安装包下载校验、前沿数据同步/缓存/回退与更新定时器；渲染层通过受限的 `online:*` IPC 获取状态并显式触发操作。
- **质量守卫**：Vitest 业务用例 + QA 契约守卫（IPC 白名单与 handler 一致性、测试目录布局、数据来源字段、构建几何校验等）；CI 在 `windows-latest` 上执行 `npm ci → typecheck → test → build`，任何一步失败即红灯。

```text
study-planner/
├── src/                        # 渲染进程（React + TypeScript + MUI）
│   ├── components/             # 今日日程、课程表、倒计日、前沿卡片等界面
│   ├── lib/                    # 纯逻辑模块（排课、冲突、倒计日、主题、前沿更新……）
│   └── data/frontier-updates/  # 按专业发布的前沿动态 JSON
├── electron/                   # 主进程：IPC、解析、调度、存储、院校服务
│   └── parser/                 # docx / pdf / xlsx / csv / image / OCR 解析
├── public/                     # 种子数据：学科专业、院校库、节假日、榜单、图片参考
├── scripts/                    # 构建、资源生成、数据校验辅助脚本
├── tests/                      # Vitest 用例与 QA 守卫（见 tests/README.md）
├── docs/                       # 设计、验收、来源台账与发布清单
├── uni-image-cropper/          # 独立的院校校徽/背景图裁切工具（MIT）
└── electron-builder.yml        # Windows NSIS 打包配置
```

架构与实现细节见 [`docs/system_design.md`](docs/system_design.md)、[`docs/v3-implementation-spec.md`](docs/v3-implementation-spec.md)；多专业与前沿更新见 [`docs/frontier-updates-and-discipline-expansion-plan.md`](docs/frontier-updates-and-discipline-expansion-plan.md)。

## 数据与隐私

- **本地优先、离线可用**：学习数据、图片与设置保存在本机用户目录（`userData`），不上传到任何服务器；没有账号体系、云端同步或统计埋点。断网时，课表、计划、提醒、挂件、院校库与前沿卡片都继续使用本地数据。
- **自动联网范围**：在线更新默认开启，主进程会在启动后及后台定时通过 HTTPS 检查 GitHub Release 最新正式版，并拉取前沿数据包（默认来源为仓库 `main` 分支的公开 JSON，可在设置中自定义 HTTPS 地址；前沿自动更新可关闭，应用版本检查保留）。这两类请求只下载公开内容，不携带用户本地数据；应用更新弹窗展示的是 GitHub 的发布标题/说明与资产信息。
- **其余联网仍由用户主动触发**：例如在设置中点击「软科榜单同步」、同步/核对院校数据、导入最新院校库 JSON，或在院校卡片点开校徽/官网链接。自动更新失败不影响其余功能。
- 背景图与校徽**只使用你本地指定的图片**，不使用联网下载的背景图。
- 应用内置的院校、专业、节假日、榜单与前沿动态均为**数据快照**，会标注版本/更新日期，可能滞后；可在设置中手动更新或维护。
- 逐份数据的来源 URL、版本、更新日期、再分发风险与尚未补录的缺口统一登记在 [`docs/data-provenance.md`](docs/data-provenance.md)；其中可机器判定的字段由 `tests/data/data-provenance.test.ts` 校验。

## 已知限制

- 支持 Windows x64 安装版和绿色版。应用内更新下载后需再次确认，才会启动安装程序。
- **真实安装包的人工冒烟仍按验收清单检查**：详见 [`docs/release-checklist-windows.md`](docs/release-checklist-windows.md)；在按清单全部核对前，不宣称安装包实测通过。
- 软科榜单同步依赖第三方站点页面结构，站点改版可能导致解析失败；读取与写入两侧都有结构校验，失败时保留原文件并给出可读错误。
- OCR 对图片质量敏感：手写体、低分辨率照片识别率有限，复杂版式可能降级，建议配合裁切与网格工具使用。
- 导入文件/资源有大小与页数上限（见「文档导入」），超限会提示而非静默截断。
- 前沿动态条目由维护者整理的人工条目与 arXiv、OpenAlex、Crossref、PubMed、Semantic Scholar、IEEE Xplore 的公开论文元数据节选共同组成，仓库定时任务自动多源入库并运行 `npm run verify:frontier` 与 `npm run gen:frontier-feed` 发布；客户端只同步该数据包，不会自行抓取新闻原文。自动源配置见 [`docs/frontier-daily-automation.md`](docs/frontier-daily-automation.md)；Semantic Scholar 可选 `SEMANTIC_SCHOLAR_API_KEY`，IEEE Xplore 需 `IEEE_API_KEY`（密钥只放环境变量/仓库 Secrets）。上游长期未发布时界面会显示距今天数，数据源失败时回退本地缓存/内置快照。
- 院校校历/节假日数据以公开资料为准，各校差异与临时调整请以学校官方通知为准，可在设置中手动覆盖。

## 文档

- [`docs/system_design.md`](docs/system_design.md) — 系统设计与数据模型
- [`docs/v3-implementation-spec.md`](docs/v3-implementation-spec.md) — V3 界面与交互实现规格
- [`docs/design/v510-unified-timetable-notes.md`](docs/design/v510-unified-timetable-notes.md) — V5.10 深浅课表统一（方案 A）与倒计日铺满验证记录
- [`docs/frontier-updates-and-discipline-expansion-plan.md`](docs/frontier-updates-and-discipline-expansion-plan.md) — 每日前沿动态与专业扩展计划
- [`docs/data-provenance.md`](docs/data-provenance.md) — 数据来源与更新台账
- [`docs/release-checklist-windows.md`](docs/release-checklist-windows.md) — Windows 发布与人工验收清单
- [`tests/README.md`](tests/README.md) — 测试目录约定与新增用例指引

## 参与贡献

欢迎提交 Issue 与 Pull Request 改进功能、数据或文档。

- **分支与合并**：`main` 只接收 CI（`typecheck` + `test` + `build`）全过的改动；功能与修复使用 `feat/*`、`fix/*` 短分支，通过 PR 合入（文档可用 `docs/*`）。版本遵循语义化版本，不移动已推送的 tag。
- **改动自检**：提交前在本地执行 `npm run typecheck && npm test && npm run build`；涉及导入解析时补充对应夹具测试（`tests/fixtures/`）。
- **测试放置**：新用例放入 `tests/` 下对应功能域目录（`core/`、`data/`、`import/`、`ui/`、`desktop/`、`qa/`），并遵守 [`tests/README.md`](tests/README.md) 的约定。
- **数据改动**：更新院校库/学科目录/前沿动态时，同步更新 [`docs/data-provenance.md`](docs/data-provenance.md) 并运行 `npm run verify:frontier` 与数据相关测试。
- **欢迎反馈**：遇到 bug 或有使用建议，请在仓库 [Issues](https://github.com/YoreEcho/study-planner/issues) 留言，尽量附上复现步骤与应用版本。

## 许可与致谢

- 主项目与 `uni-image-cropper/` 均采用 [MIT License](LICENSE)。
- 内置的院校、专业、节假日、榜单与前沿动态数据来源于公开渠道，仅供个人学习与研究用途，版权归原权利人所有；如需商业使用或再分发，请先自行核实授权（逐项记录见 [`docs/data-provenance.md`](docs/data-provenance.md)）。如有异议，请通过仓库 Issue 联系维护者处理。
- 感谢开源社区：Electron、React、MUI、Vite、esbuild、mammoth、PDF.js、SheetJS、Tesseract.js、Playwright、Vitest 等。
- 如果循光序对你有帮助，欢迎给仓库点 Star、提交 Issue 或贡献代码。也可以在应用的「设置 → 关于 → 支持作者」中用微信扫码打赏，或直接查看[微信收款码](src/assets/donate-qr.jpg)。打赏完全自愿，金额随意，不影响任何功能。
