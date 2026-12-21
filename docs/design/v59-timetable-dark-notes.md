# V5.9 深色课表 · 方案 A（石墨中性 + 品牌色点睛）

用户确认设计稿中的方案 A 后实装。设计稿：[timetable-dark-v59-options.html](timetable-dark-v59-options.html)（预览图见 `timetable-v59-previews/`）。**本轮验收前不提交、不推送。**

## 改动

- **配色改成中性石墨**（`src/theme/modes.css` 的深色课表段）：
  - 空格 `#17191F`、表头 `#20232B`、时间列 `#1B1D24`、网格线 `#292C35`、本周课程卡 `#252832`、非本周卡 `#1D2028`；
  - 取消按 a/b/c 染色的多彩课程底与橙色周次 `--tt-warn`；所有本周课程共用一块中性卡，只用左侧 3px 院校主色竖条点睛；
  - 文字层级全部改为中性色：课程名 `#F4F5F9`、周次 `#C7CBD7`、教师 `#BEC3D0`、地点 `#ABB1C1`；非本周用 `#AFB5C4 / #9198AA`，不再用 filter/opacity 压暗；
  - **今天列**：表头染 24% 主色 + 2px 主色下划条 + 白色「今天」胶囊；表体通过 `.tt-grid[data-today-col="c"]` 给整列格子叠加 4.5% 主色淡染，不改动既有 `tt-slot-cell offday` DOM 结构。
- **课表周次文案**（`src/components/v3/TimetableMatrix.tsx`）：新增 `formatWeeksShort()`，把枚举/连续范围压缩为「单周 1–15周」「双周 2–16周」「1–16周」；不规则序列用顿号列出，无法解析的原样返回。`.slot` 的 title 仍保留原始 `weeksRaw`。
- **放大浮层**（`TimetableZoomDialog.tsx` / `modes.css` / `v3.css`）：深色下只显示一枚「课程（统一中性卡）」图例（左侧主色竖条），隐藏旧的 a/b/c 三色图例；标题栏、工具栏、按钮、底部图例/脚注沿用同一套石墨中性色。
- **浅色模式**：课表配色与版式未改，浅色对比度测试保持通过。
- **测试**：重写 `tests/ui/dark-timetable-contrast.test.ts`（9 项），静态护栏方案 A 令牌、统一卡片、今天列 7 列规则、非本周中性灰、周次短文案与 AA 对比度。

## 验证（2026-12-21 20:55–20:57）

- `npm run typecheck` 通过。
- `npm run build` 通过。
- `npx vitest run`：**120 个测试文件 / 2610 项通过**。
- 真实构建产物 + Playwright 探针（隔离 userData，深色模式，2026-12-21 第 15 周真实课表数据：36 节/格，其中 10 个非本周），依次切换 5 个代表院校主色并重载：
  - 黄 / 粉 / 青 / 紫 / 红：每轮审计主网格 + 放大浮层共 **216 个文字元素**，最低对比度 **5.56:1**，**0 项不达 AA（4.5:1）**，页面报错 0；
  - 第 15 周周一今天列正确高亮；三类本周课程计算背景完全一致 `rgb(37,40,50)`；非本周 `rgb(29,32,40)`；放大浮层打开正常；
  - 首轮探针发现放大浮层底部图例/脚注在暖主色透出的底色上只有 4.42:1，已改用 `--tt-loc`（`#ABB1C1`）并加静态护栏，复跑全部通过。
- 真实应用已用最新构建重启（Electron PID 45396），等待验收。

## 截图证据（`docs/screenshots/v59/`）

- 主课表：`timetable-yellow.png`、`timetable-pink.png`、`timetable-cyan.png`、`timetable-purple.png`、`timetable-red.png`
- 放大浮层：同名 `-zoom.png`
- 机器可读结果：`timetable-dark-report.json`

> 后续：V5.10 将方案 A 同步扩展到浅色课表，修复放大浮层课程卡文字裁切，并让右栏倒计日卡片铺满剩余高度；见 [`v510-unified-timetable-notes.md`](v510-unified-timetable-notes.md)。
