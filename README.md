# study-planner（学习计划助手）

[![CI](https://github.com/YoreEcho/study-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/YoreEcho/study-planner/actions/workflows/ci.yml)

本地优先的 Windows 桌面学习计划工具：周时间表 + 准点提醒 + 课程表文档解析 + 倒计日 + 桌面挂件 + 院校库 / 专业库 + 软科榜单同步。当前版本 `4.6.0`。

## 运行边界（重要）

- **默认完全本地运行**：数据以 JSON 保存在用户目录，无账号、无云端、无后端服务。
- **唯一联网功能**：用户在设置里主动触发「软科榜单同步」时，主进程通过 `net.fetch` 访问 `www.shanghairanking.cn`。不触发该功能时，应用完全离线可用；同步失败也不影响其余功能。
- 本仓库不包含安装包、绿色版 zip 或自动更新配置，只发布源码与必要文档。

## 功能概览

- 周时间表与课程冲突检测，支持跨天补发提醒。
- 三个窗口：主窗口、准点提醒小窗、桌面透明挂件。
- 课程表导入：docx / PDF / XLSX 解析，图片课表 OCR 与网格裁切。
- 倒计日、专注计时、主题换肤、多专业档位与院校轮换。
- 院校库与软科榜单（GRAS / BCMR / BCSR）同步；用户数据以覆盖层形式写入 `userData`，不修改随包种子。
- 内置 `uni-image-cropper/` 独立小工具，用于院校校徽 / 背景图裁切。

## 仓库结构

```text
study-planner/
├── src/                     # 渲染进程（React + TypeScript）
├── electron/                # 主进程、IPC、解析、调度、存储
├── public/                  # 种子数据 JSON 与静态资源
├── scripts/                 # 构建、测试、打包辅助脚本
├── tests/                   # Vitest 用例与 QA 守卫（按功能域分目录，见 tests/README.md）
│   ├── core/ data/ import/ ui/ desktop/   # 业务域用例（纯逻辑 / 数据 / 导入 / 渲染 / 主进程）
│   └── qa/                  # 契约与卫生守卫（字节级断言、IPC 通道比对、目录分层与隔离护栏）
├── docs/                    # 设计与验收文档（阶段性取证 JSON 不入库）
├── uni-image-cropper/       # 独立的院校图片裁切工具源码（MIT）
├── assets/tessdata/         # OCR 训练数据（由依赖生成，不入库）
├── release*/  dist*/        # 构建产物（已忽略，不入库）
└── electron-builder.yml     # NSIS 打包配置
```

`uni-image-cropper/` 是随本仓库一起发布的独立 Electron 小工具。打包时它的 `win-unpacked` 产物会被收进安装包的 `resources/uni-image-cropper/`，该层级不可拍平，否则主应用「启动裁切工具」按钮会失效。

## 开发环境与命令

需要 Node.js 22 与 npm。首次安装依赖会执行 `postinstall`，在本机生成提示音、图标与测试夹具（不联网）。

### 1. 通用命令（任何环境都应能跑，CI 用的就是这一组）

```bash
npm ci
npm run dev          # 启动 Vite + Electron 开发模式
npm run typecheck    # TypeScript 类型检查
npm test             # 全量 Vitest
npm run build        # 主进程 esbuild + 几何校验 + 渲染进程 vite build
npm run dist         # 生成 Windows NSIS 安装包与裁切工具产物
```

CI（`.github/workflows/ci.yml`）在 `windows-latest` 上依次执行 `npm ci → typecheck → test → build`，
任何一步失败即红灯。**合并前请确保 CI 通过**，不要用本地 `:d-drive` 变体的绿灯替代它。

### 2. 本机 workaround：`scripts/d-drive-build.mjs`（仅限把项目放在 D 盘的 Windows）

某些由旧 Go runtime 编译的原生 exe（`esbuild 0.21.x`、`app-builder`）在 **D 盘原位启动即崩**
（`fatal error: winmm.dll not found`），而同一文件拷到 C 盘就正常。脚本会逐个探测工具、
必要时拷到系统临时目录再执行，并把打包输出目录与子进程临时目录挪到可写位置规避 NSIS 收尾失败。

```bash
npm run build:d-drive    # 等价 build，带原生工具规避
npm run test:d-drive     # 等价 test，带隔离 tmpdir
npm run dist:d-drive     # 等价 dist（含 cropper + NSIS）
```

`dist:d-drive` 里还有两个**必须由脚本固定**的参数，手工执行时容易漏：

- `--config.npmRebuild=false`：否则 `@electron/rebuild` 会拿 `node_modules/canvas` 走 node-gyp，
  没装 Visual Studio 的机器直接报 `Could not find any Visual Studio installation`，与打包本身无关却会阻断整条链。
- 输出目录与子进程 `TMP/TEMP` 都指向 `SP_DIST_TMP`（默认 `os.tmpdir()`）。若本机 `%TEMP%` 被安全策略拦截，
  原生子进程会在其中 `mkdir` 报 `Access is denied`，或更糟——静默安装返回 0 但装出空目录。
  此时用 `SP_DIST_TMP=<可写目录> npm run dist:d-drive`。

> 这组命令是**开发机环境适配**，不是发布流程的一部分。项目不在 D 盘、或用 Linux/macOS 时，
> 直接用第 1 组通用命令，不要依赖这些变体。

### 3. 发布流程：真实安装包必须人工验收

`dist` 只负责产出文件，**不等于验收通过**。每次发布按下表逐项打勾：
[`docs/release-checklist-windows.md`](docs/release-checklist-windows.md)
（全新安装、覆盖升级、安装目录权限、裁切工具、离线启动、卸载后数据保留、核心功能冒烟、异常与安全）。
清单 §0.1 另有**覆盖矩阵**：区分「可用脚本验」「逻辑层已有测试覆盖」「只能人工点」三类，
用来判断某个未勾选项到底是「没跑」还是「跑不了」。

`.npmrc` 指向 npmmirror.com 国内镜像，便于国内构建；外部贡献者可删除该文件，自行保证依赖可达。
OCR 训练数据由 `@tesseract.js-data/chi_sim` 生成，不随仓库提交。

## 已知限制与验证状态

- **榜单同步写盘（原 P0）**：生产代码已改为写入 `userData/data/` 覆盖层，种子保持只读；已补充 packaged 态自动化模拟测试（`tests/data/ranking-packaged.test.ts`），覆盖「写覆盖层、种子零改动、读取链切换」。**真实 NSIS 安装包的人工冒烟仍待执行**（清单见 `docs/release-checklist-windows.md`，§0.2 记有 2026-12-12 的实测结果：打包链已跑通、产物内容已核对、卸载保留数据已验证；安装/升级/核心功能冒烟尚未执行），完成前不宣称安装包实测通过。
- 软科榜单同步依赖第三方站点结构，站点改版可能导致解析失败；读取与写入两侧都有结构校验，失败时保留原文件并给出可读错误（离线夹具见 `tests/fixtures/ranking/`）。
- 数据文件带 `schemaVersion`：高于应用支持的版本会被直接拒绝并提示升级，避免旧代码误解析新格式后写坏数据。
- **导入资源边界**（`electron/parser/limits.ts`）：单文件 ≤ 40 MB、xlsx ≤ 12 个工作表且每表 ≤ 3000 行、PDF ≤ 200 页、文档文本 ≤ 20000 行、单次 OCR 识别 ≤ 90 秒。超限给可读提示，不做静默截断（截断会悄悄丢课程）。
- OCR 对图片质量敏感，复杂版式可能静默降级，建议配合裁切工具使用。
- 打包产物仅覆盖 Windows x64 NSIS；无自动更新机制。
- 阶段性取证截图与 JSON 不作为构建依赖，按 `.gitignore` 排除。
- 渲染层可调用的 IPC 通道由 `electron/preload.ts` 白名单 + `tests/qa/qa-channel-parity.test.ts` 双重守护；新增通道若只改一侧，测试会直接失败。白名单**刻意不抽成共享常量**：守卫的价值来自「白名单」与「handler 注册」两处独立来源互相印证，合并成一个来源会让这条测试退化成同义反复。
- 数据来源台账（`docs/data-provenance.md`）中**可机器判定**的部分由 `tests/data/data-provenance.test.ts` 校验（来源字段完整、`verified` 必须带链接与核验日期、待发布榜单不得填发布日）。台账里剩下的缺口是不可自动补的：第三方排名的再分发许可需逐家谈，不做臆断填写。

## 数据来源声明

项目内置的院校、专业、节假日与榜单数据均来自公开渠道，仅供个人学习与研究用途，版权归原权利人所有。
逐份数据的来源 URL、版本、更新日期、再分发风险与**尚未补录的缺口**统一登记在
[`docs/data-provenance.md`](docs/data-provenance.md)。如需用于商业或再分发，请先自行核实相应授权；
如有异议，请通过仓库 Issue 联系维护者处理。

## 许可与致谢

- 主项目与 `uni-image-cropper/` 均采用 [MIT License](LICENSE)。
- 打赏弹窗为兼容旧安装流程保留；公开仓库版本使用中性占位图，不收录个人收款码。欢迎通过 star、Issue 与 Pull Request 支持项目。

## 维护约定

- 主分支：远程默认分支为 `main`，本地对应 `master`（推送时 `master` 映射到 `main`）。只接收 CI（`typecheck` + `test` + `build`）全过的改动。
- 功能与修复使用 `feat/*`、`fix/*` 短分支，通过 Pull Request 合入。
- 版本遵循语义化版本；tag 只在校门全过后打，不移动已推送 tag。
- 本轮不创建 GitHub Releases，安装包与绿色版仅按本地分发流程产出。
