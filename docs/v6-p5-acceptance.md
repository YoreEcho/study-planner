# V6 P5 本地发布前验收报告 · 2026-12-28

> 本报告独立于阶段开发记录，汇总当前工作树生成的 5.13.0 本地候选包在 Windows x64 上的最终复验。结论只覆盖本轮 P5 界面、动效与本地安装体验；P1 数据/程序更新链路与自动更新不在本轮范围，继续暂缓。未推送远端、未合并 main、未打 tag、未发布 Release、未改动真实用户安装与数据。

## 一、验收结论

**本地候选包通过本轮 P5 验收，可提交源码并移交正式发布流程；不建议直接对外发布。**

通过依据：

- 类型检查与自动化测试通过，最新最终运行 132 个测试文件，**2686 通过、1 跳过**；独立裁切器 100 通过。
- Windows x64 NSIS 主安装包、blockmap 与独立裁切器产物完整；包内 75 个文件与 `win-unpacked` 逐文件 SHA-256 一致。
- 隔离安装、首次启动、设置、键盘、主题、挂件与持久化共 **23 项交互检查通过**。
- 隔离用户目录下完成本地 **5.12.0 → 5.13.0 覆盖升级**，5 项检查通过，偏好保留、标记生效、卸载清理完成。
- 无资源竞争的打包后性能复测在常速与四倍 CPU 降速下均退出 0，采样窗口无 ≥50 ms 长任务、无横向溢出。
- 两个 Electron 视觉/交互场景与裁切器场景通过，截图为人工目检；本轮没有像素级视觉 diff 基线。

**发布前仍需处理：**分支已本地提交但未推送；本地构建未配置代码签名，且候选包生成于验收文档纳入提交之前；未验证真实远端更新源/增量更新/正式渠道；本轮性能数据来自本机模拟，不等于低配硬件实测。正式发布前应补签名、推送并评审提交、基于提交重新打包并复算哈希，并完成真实渠道的发布与回退演练。

## 二、候选范围与版本基线

- 仓库分支：`release/v5.13.0`，基线 `origin/main` 为 `c906a6c6a264b360ebcc8cd2f0f25bb148da61a3`。验收时工作树中的 P5 修改尚未提交；验收完成后已将 33 个文件本地提交，未推送远端。候选包（20:18 生成）与该工作树的程序/资源内容一致，随后纳入提交的验收报告与计划文档不参与程序逻辑。
- 版本：`package.json` / `package-lock.json` 为 `5.13.0`；独立裁切器为 `4.1.0`。
- 轮次说明：先前的 [界面验收](v6-p5-ui.md)、[设置与动效复验](v6-p5-motion.md)、[交互动效与界面复验](v6-p5-actions.md) 保留历史过程和其当时的测试数字。本报告为最终合并口径：取消跟随系统减少动画，使用固定动效时长；保留减少透明、高对比、键盘、失焦/隐藏收束。先前文档的 2691 通过数与本轮最终 2686 通过数不同，以当前工作树最终执行的测试结果为准；两者均无失败用例。

### 变更摘要

- 设置弹窗按需加载，通用/外观分组分帧挂载，已访问分区保留输入；切换分区复位滚动，关闭后焦点返回入口，快速切换可中断并继续挂载。
- 设置导航、单选、分段控件补全方向键/Home/End/Space/Enter 与焦点语义；移除重复单选标记，紧凑宽度缩窄侧栏。
- 取消系统减少动画联动；增加设置、主题、色卡、按钮、挂件与裁切器的悬停/按压/选中反馈，使用 transform 避免重排。
- 格言切换 180 ms 淡入轻移，操作条统一图标、院校色日历；挂件收起/展开 120/200 ms；保留高对比与减少透明，收藏状态用 aria-pressed 表达。
- 修正旧挂件探针与 V4 样式依赖；修复测试中方向键选中与焦点的偏差，新增动效测试、打包后 E2E、性能测量与视觉测试。

详细改动和原始数据见 `docs/v6-p5-{ui,motion,actions}.{md,json}` 及本报告第六节。

## 三、产物与完整性

产物目录：`D:\tmp\sp-p1-docs-v2\release-v10\`（被 `.gitignore` 的 `release-v*/` 排除，仅本地留存）。

| 产物 | 大小（字节） | SHA-256 |
|---|---:|---|
| `study-planner-setup-5.13.0.exe`（主 NSIS 安装包） | 227,520,970 | `231CF2B2E18EF5BEF98A5A644B6F3DCBB387CF7FCD4ADF0BA99F59AD49B2B302` |
| `study-planner-setup-5.13.0.exe.blockmap` | 238,931 | `95C1AE0D4E3B92A6D42982AC85D994165B7C10CF878B2E144003F5A7811C149E` |
| `release-cropper\win-unpacked\院校图片裁切工具.exe` | 188,784,128 | `AE0F5319FA30D5D41DF16D3E42B7912517304879D62E53AEFBBD92B87F7D523D` |
| `win-unpacked\学习计划助手.exe`（主载荷） | 251,046,400 | `63F8366CEBEC50693BDA9C9473AE9FED70FF15185798867F96050BF25A59BEC4` |
| `win-unpacked\resources\app.asar` | 72,427,289 | `C7687DE394BC3B75C0F451551ECA233E33B30BCBB3C8299CC0C9386B4E074881` |

**包内一致性复验（本轮最终）：**

1. 对正式主安装包执行 `7za x`，退出 0，解出 11 个目录 / 75 个文件、706,321,035 字节到 `D:\tmp\sp-v513-pkg-extract`；NSIS tail 的 `Can not open output file` 属 non-solid 提取的已知末尾日志，不影响结果。测试身份同版本包的 `7za t` 亦退出 0（75 个文件）。
2. 与打包输出 `%TEMP%\eb-out-5130\win-unpacked` 对比：两边均 **75 个文件**，相对路径集合差异 **0**，逐文件 SHA-256 不匹配 **0**。
3. 从安装包解出的 `学习计划助手.exe` 哈希为上表 `63F8366C…A59BEC4`，`resources\app.asar` 哈希为 `C7687DE3…4E074881`，二者均与 `win-unpacked` 一致。
4. `blockmap` 经 gzip 解压为合法 JSON：`version=2`、`files=1`（内部文件名 `file`），含校验块；可用于后续增量更新基础设施，但本轮未用它做真实更新验证。
5. 主安装包与裁切器均为本机生成的**未签名**本地包；未做 SmartScreen、AV 厂商或 Authenticode 验签。

## 四、验证结果

### 4.1 源码测试与静态检查

| 项目 | 命令/位置 | 结果 |
|---|---|---|
| 主项目测试 | `npm test`（vitest run） | **132 文件通过；2686 通过，1 跳过**；退出 0 |
| 类型检查 | `node_modules\.bin\tsc.cmd --noEmit`（最终工作树） | 退出 0 |
| 数据审计 | `node scripts/audit-data-gaps.mjs` | 退出 0；56 学科、9 库有数据/47 无库、315 校、54 方向；`fieldStatus` 共 4095 槽，verified 1838 / officially_absent 46 / unchecked 2211，`integrityIssueCount=0`；未改写数据文件，仅还原了审计脚本自动刷新 `asOf` 的生成快照以保持提交聚焦 |
| 独立裁切器 | `uni-image-cropper` 下 `node --test test/*.mjs`（最终工作树） | **100 通过，0 失败，0 跳过**；退出 0 |
| 构建与打包 | `npm run build` / electron-builder Windows x64 NSIS | 已有当前工作树的正式产物，hash 见第三节 |

日志：`D:\tmp\sp-v513-typecheck.log`（旧次成功运行；最终工作树重跑同样退出 0）、`D:\tmp\sp-v513-data-audit-final.log`（最终数据审计）、`D:\tmp\sp-v513-cropper-test-final.log`（最终重跑）、vitest 作业 `pwsh-6072d6af03404b2c` 输出（最终工作树）。审计列出的未核字段/缺失是既有数据缺口盘点结果，本轮未修改任何院校数据；`integrityIssueCount=0` 表示字段状态完整性检查无异常，不等同于所有字段已核实。

### 4.2 打包后交互冒烟（隔离安装）

对象：测试身份重封安装包，安装目录 `D:\tmp\sp-p5-lab-pack\installed-5130`（已卸载验证后清理），独立 profile/APPDATA/LOCALAPPDATA/TEMP；不触碰生产 `study-planner`。最终结果文件：`D:\tmp\sp-v513-e2e-run5\e2e-results.json`，**23 passed / 0 failed，退出 0**。

覆盖：首次启动院校引导可跳过；安装答谢弹窗只触发一次；reduced-motion 模拟下齿轮/按钮悬停与 action-bar 仍启用动效；设置导航只渲染当前分区且关于/外观等按需挂载；`End`/`Enter`/方向键焦点与回绕；`Escape` 关闭并归还焦点；主题单选 ArrowRight 生效且 `data-theme=dark`；外观预览标准色不跳变；色卡点击/Space 保存 `fixedColor`；挂件显示、收起/展开动画；重启后无首次引导，绿色固定色 `#4D7C2C`（东南绿）及完整 deep/c2/tint/src 字段保留、卡片 aria-pressed 正确、版本仍 v5.13.0。截图保存在 `D:\tmp\sp-v513-e2e-run5\screens\`，已人工目检。

### 4.3 打包后性能（无竞争环境）

脚本：`node scripts/measure-ui.cjs`，分别以 `PLANNER_CPU_RATE=1` 与 `=4` 在隔离配置下运行打包程序；rate=4 另模拟 reduced-motion。每次依次测浅色 1280×800 与深色 960×640 的设置首开、切至外观、滚动各 800 ms。

- 结果目录 `D:\tmp\sp-v513-measure-pack1`、`D:\tmp\sp-v513-measure-pack4`，均退出 0：分组挂载完成、无横向溢出、滚动后切回通用归顶。
- 最终 rate=4 数据（宽浅 / 紧凑深）：控件挂载 ms **350.6 / 283.3**（弹窗）、**456.3 / 272.7**（切外观）；rAF 回调 Hz **134.98 / 170.38**（弹窗）、**117.49 / 181.25**（切页）、**169.11 / 224.97**（滚动）；最大帧间隔 ms **50.0 / 45.8**、**58.3 / 29.2**、**112.4 / 25.1**；四组动作 **longTasks 均为空（无 ≥50 ms 长任务）**。滚动场景最大帧间隔偏高不等于主线程长任务。
- 此前与打包/压缩并发的一次 rate=4 运行存在 CPU 竞争，其数据作废，不计入产品结论。rAF 回调频率不是显示器实显帧率；未测主题切换本身、格言操作长任务、真实低配设备。

### 4.4 视觉与 Electron 场景

- `playwright test`：**2 passed**（`desktop UI screens` 与裁切器场景；日志 `D:\tmp\sp-v513-visual-run2.log`，截图已移出仓库保存于 `D:\tmp\sp-v513-visual-run2-artifacts\ui-screenshots\*.png`）。首轮仅因 Electron 二进制缺失现场下载触发超时，下载完成后通过。
- 覆盖首启、主页、设置各页、键盘主题切换、色卡、挂件与裁切器，以及交互动效断言。属于截图冒烟与功能断言，不是整库像素 diff，且截图未提交版本库。

### 4.5 覆盖升级、偏好迁移与卸载（隔离 lab 身份）

仅使用测试身份 `PlannerP5Lab9C81`（appId `com.foreecho.studyplanner.lab9c81`），未写入生产身份 `学习计划助手 5.12.0` 的 HKCU 卸载键 `819062ef-3fa2-5ca9-b3f5-803d365a1b7e` 或用户配置。过程：

1. 用旧 5.12.0 载荷 + 相同 lab identity 打包本地 `planner-p5-lab9c81-old-setup-5.12.0.exe`，隔离安装到 `D:\tmp\sp-p5-lab-pack\upgrade-5130`；旧版 UI 将偏好设为固定色「清华紫」`#660874`（`seeded-prefs.json`）。
2. 用正式 5.13.0 主安装包静默覆盖安装同一目录，退出 0；`PlannerP5Lab9C81` 注册版本变为 **5.13.0**，安装 exe SHA-256 等于候选载荷，`.fresh-install` 标记由 false 变 true；生产键未动。
3. `verify-upgrade.cjs`：**5 passed / 0 failed**（`D:\tmp\sp-v513-upgrade-profile\upgrade-results.json`）：升级首启无学校引导；marker 触发一次答谢弹窗；旧固定紫偏好原样保留；页脚显示 v5.13.0；UI 紫卡 aria-pressed 正确。截图 `screens/new-5130-after-upgrade.png` 已目检。
4. 运行隔离版 `Uninstall PlannerP5Lab9C81.exe /S` 退出 0；无常驻进程、测试快捷方式、测试卸载键、安装目录残留；仅删除已空的测试目录。生产安装与 `%APPDATA%\study-planner` 未改动。

**边界：**这验证的是 NSIS 覆盖安装与同身份偏好保留；不等同 electron-updater 在真实发布渠道的远程增量更新验证，也不是生产签名包跨版本实测。

## 五、风险与未覆盖项

1. **签名/信任链**：候选包未签名，正式分发会触发 SmartScreen 等提示；发布前须配置并验证签名。
2. **真实自动更新**：P1 与远程更新本轮暂缓；未连正式 feed，未验证签名校验、失败回滚、生产 5.12.0 用户的真实升级路径。blockmap 结构有效仅说明产物完整。
3. **性能样本边界**：只覆盖本机 Windows x64、CPU 模拟降速与两个窗口尺寸，不代表所有低配设备；rAF 计数、首次检测、控件挂载和长任务不是同一指标。
4. **完整性边界**：包内哈希证明安装载荷与 `win-unpacked` 一致；验收用候选包在提交前由同一内容工作树生成，验收文档随后才纳入提交，当前提交尚未重新打包，不能声称已从提交复现同一哈希。正式发布应基于提交重新打包并保留构建日志。
5. **生产数据零写入**：全程隔离路径/测试身份；生产仍为 5.12.0，未升级、未重启、未卸载、未清除个人数据。

## 六、可复现入口与证据索引

- 测试：仓库内 `npm test`、`node_modules\.bin\tsc.cmd --noEmit`、`uni-image-cropper` 下 `node --test test/*.mjs`。
- 安装包提取校验：`7za x release-v10\study-planner-setup-5.13.0.exe -oD:\tmp\sp-v513-pkg-extract -y` 后与 `win-unpacked` 比对哈希；本轮验证输出：75/75 文件、路径差 0、哈希差 0。
- 交互 E2E：`D:\tmp\sp-v513-e2e\e2e.cjs`（通过 `NODE_PATH` 加载临时目录 node_modules），结果 `D:\tmp\sp-v513-e2e-run5\e2e-results.json`。
- 性能：`node scripts/measure-ui.cjs <新目录> <打包主程序>`；模板见 `docs/v6-p5-actions.md`。
- 升级：`D:\tmp\sp-v513-e2e\seed-old.cjs`、`verify-upgrade.cjs`，结果 `D:\tmp\sp-v513-upgrade-profile\upgrade-results.json`；lab 包与旧载荷位于 `D:\tmp\sp-p5-lab-pack\`。
- 视觉：`npm run test:visual`（在此工作树上运行 `playwright test`），日志 `D:\tmp\sp-v513-visual-run2.log`；截图已移出仓库，保存于 `D:\tmp\sp-v513-visual-run2-artifacts\`（未入库）。
- 阶段文档：`docs/v6-p5-ui.md`、`docs/v6-p5-motion.md`、`docs/v6-p5-actions.md` 及其 JSON 原始记录；测量脚本 `scripts/measure-ui.cjs` 已纳入本轮交付。
