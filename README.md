# study-planner（学习计划助手）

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
├── tests/                   # Vitest 用例与 QA 守卫
├── docs/                    # 设计与验收文档（阶段性取证 JSON 不入库）
├── uni-image-cropper/       # 独立的院校图片裁切工具源码（MIT）
├── assets/tessdata/         # OCR 训练数据（由依赖生成，不入库）
├── release*/  dist*/        # 构建产物（已忽略，不入库）
└── electron-builder.yml     # NSIS 打包配置
```

`uni-image-cropper/` 是随本仓库一起发布的独立 Electron 小工具。打包时它的 `win-unpacked` 产物会被收进安装包的 `resources/uni-image-cropper/`，该层级不可拍平，否则主应用「启动裁切工具」按钮会失效。

## 开发环境与命令

需要 Node.js 22 与 npm。首次安装依赖会执行 `postinstall`，生成资源与测试夹具。

```bash
npm ci
npm run dev              # 启动 Vite + Electron 开发模式
npm run typecheck        # TypeScript 类型检查
npm run test:d-drive     # 全量 Vitest
npm run build:d-drive    # 构建渲染进程与主进程
npm run dist:d-drive     # 生成 Windows NSIS 安装包（需要本机打包环境）
```

> D 盘项目必须使用 `:d-drive` 变体。普通 `build` / `test` / `dist` 在部分环境会因原生工具（esbuild / app-builder）的文件句柄问题崩溃。
>
> `.npmrc` 指向 npmmirror.com 国内镜像，便于国内构建；外部贡献者可删除该文件，自行保证依赖可达。OCR 训练数据由 `@tesseract.js-data/chi_sim` 生成，不随仓库提交。

## 已知限制与验证状态

- **榜单同步写盘（原 P0）**：生产代码已改为写入 `userData/data/` 覆盖层，种子保持只读；已补充 packaged 态自动化模拟测试（`tests/v4-19-ranking-packaged.test.ts`），覆盖「写覆盖层、种子零改动、读取链切换」。**真实 NSIS 安装包的人工冒烟仍待执行**，完成前不宣称安装包实测通过。
- 软科榜单同步依赖第三方站点结构，站点改版可能导致解析失败；应用会保留原文件并给出可读错误。
- OCR 对图片质量敏感，复杂版式可能静默降级，建议配合裁切工具使用。
- 打包产物仅覆盖 Windows x64 NSIS；无自动更新机制。
- 阶段性取证截图与 JSON 不作为构建依赖，按 `.gitignore` 排除。

## 数据来源声明

项目内置的部分院校、专业与榜单数据来自公开渠道，仅供个人学习与研究用途，版权归原权利人所有。如需用于商业或再分发，请自行核实相应授权；如有异议，请通过仓库 Issue 联系维护者处理。

## 许可与致谢

- 主项目与 `uni-image-cropper/` 均采用 [MIT License](LICENSE)。
- 打赏弹窗为兼容旧安装流程保留；公开仓库版本使用中性占位图，不收录个人收款码。欢迎通过 star、Issue 与 Pull Request 支持项目。

## 维护约定

- 主分支：远程默认分支为 `main`，本地对应 `master`（推送时 `master` 映射到 `main`）。只接收经过 `typecheck` + `test:d-drive` + `build:d-drive` 的改动。
- 功能与修复使用 `feat/*`、`fix/*` 短分支，通过 Pull Request 合入。
- 版本遵循语义化版本；tag 只在校门全过后打，不移动已推送 tag。
- 本轮不创建 GitHub Releases，安装包与绿色版仅按本地分发流程产出。
