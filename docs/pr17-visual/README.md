# PR #17 视觉验收证据

本目录是 PR #17 的**可审阅**截图，由 `docs/pr17-visual-evidence` 分支承载，
不改变 `feat/apple-hig-desktop-ui` 的代码差异（该分支仍为 UI/CSS/测试改动）。

## 采集条件

| 项 | 值 |
|---|---|
| 应用 | 本仓库 `dist/`（`npx vite build`，860 modules）运行于 Electron 33 |
| 窗口 | 1180×760 CSS，`devicePixelRatio = 1.5`（物理 1770×1140），无边框自绘标题栏 |
| 抓帧 | Win32 `PrintWindow(PW_RENDERFULLCONTENT)`，非 CDP 截图（见下「环境限制」） |
| 数据 | 独立 `--user-data-dir`，复制真实用户数据的副本；背景图替换为一张**已知几何**的测试图（160px 黑白竖条 + 180px 横向色带 + 4px 细线），用于量化模糊 |
| 系统状态 | 本机 Windows「透明效果」为**关闭**（`EnableTransparency=0`），故「非降级」画面由 CDP 覆盖 `prefers-reduced-transparency: no-preference` 得到；未修改系统设置 |

## 文件与结论

| 文件 | 说明 |
|---|---|
| `01-main-blur-0px.jpg` | 主界面，卡片不透明度 60%，模糊 0px |
| `02-main-blur-12px.jpg` | 同上，模糊 12px |
| `03-main-blur-24px.jpg` | 同上，模糊 24px |
| `04-main-alpha-low.jpg` | 模糊 24px，不透明度低档（60%） |
| `05-main-alpha-mid.jpg` | 不透明度中档（80%） |
| `06-main-alpha-high.jpg` | 不透明度高档（100%，实白） |
| `07-mode-normal-main.jpg` | 正常模式主界面（预览与卡片均为毛玻璃） |
| `08-mode-sysreduce-main.jpg` | 系统 `prefers-reduced-transparency: reduce` → 主界面卡片实底 |
| `09-mode-sysreduce-preview.jpg` | 同一状态下**材质预览**亦为实底（修复前此处仍是毛玻璃） |
| `10-mode-apptoggle-preview.jpg` | 应用内「减少透明效果」开关 → 预览实底 |
| `11-mode-forced-main.jpg` | 强制高对比 `forced-colors: active` → 主界面实底 |
| `12-mode-forced-preview.jpg` | 同一状态下预览亦为实底 |
| `13-settings-maximized.jpg` | 最大化（1707×1019 CSS）设置页：内容区 1000px 居中，右侧不再有大片空白 |
| `14-hero-title-banner.jpg` | 顶部标题行 + 院校横幅（与 `origin/main` 逐像素一致，见 PSNR 记录） |
| `15-glass-surface-0-12-24.jpg` | 只保留玻璃表面（隐藏卡片内文字）的裁切：0 / 12 / 24px 纵向对比，模糊逐级增强 |

## 13 号图的配套特写（`zoom/`）

`13-settings-maximized.jpg` 的取景**只覆盖到「卡片不透明度」一行的后缀**，「毛玻璃模糊强度」行落在
窗口可视区之下，因此那张图无法单独证明两个滑块都显示「受限」。这是取景缺陷（非界面缺陷），
按评审意见保留 13 原样不重拍，另附以下特写补足：

| 文件 | 来源 | 放大 | 说明 |
|---|---|---|---|
| `20-original-13-badge-8x.png` | 13 号的 PNG 母版（2582×1550） | 8× | 仅 `74% 受限`，判断字形是否清晰 |
| `17-restricted-badge-4x.png` | 重新采集（模拟降级） | 4× | `80% 受限` 与 `0 px 受限` 两个后缀特写 |
| `16-restricted-rows-2x.png` | 同上 | 2× | 两个档位行同时入镜，证明两处都有后缀 |

前提：`16` / `17` 为重新采集，通过 CDP 覆盖 `prefers-reduced-transparency: reduce` 得到，
采集时系统「透明效果」已开启（应用真实状态为非降级），采集后已清除模拟；档位为 `80%` / `0px`
（与 13 号的 `74%` / `24px` 不同，期间设置被改）。后缀只反映降级状态，与数值无关。
实测样式：`.vl-off` 为 `font-size: 12px`、`color: rgb(110,110,115)`，与数值同字号；降级时两个
`input[type=range]` 均为 `disabled`。

## 量化（与图片同源，取样区固定）

指标定义与数值见 PR 描述「实测」表。要点：
- 边缘过渡宽度（10%–90%）0px → 3px、12px → 47.6px、24px → 88.4px（物理像素），
  换算 CSS 为 2 / 31.7 / 59 px，与 `blur(N)` 即 σ=N、10–90% ≈ 2.56σ 的理论值
  （30.8 / 61.5）相符；
- 不透明度 30% / 65% / 100% 时卡内平均亮度 202.5 / 228.8 / 255.0，
  标准差 31.41 / 15.68 / 0.00（100% 时恰为 0，说明取样区确实是纯净卡片表面，未混入文字）。

## 环境限制（如实记录）

- 本机 Electron 33 上 `Page.captureScreenshot` 直接超时（full 与 clip 均复现），
  故截图走 Win32 `PrintWindow`，样式读值走 CDP。二者在同一窗口同一时刻取得。
- `--force-device-scale-factor=1` 在 250% 系统缩放的机器上会让窗口视口卡在 850×158
  （内容只画在左上角），因此测试启动**不加**该参数，按系统缩放 1.5 采集。
- 未验证：提醒窗口真实弹窗、导入流程「预览/确认」两步（原生文件对话框无法脚本驱动）。
