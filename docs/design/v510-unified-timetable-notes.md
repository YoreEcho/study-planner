# V5.10 深浅课表统一（方案 A） + 倒计日卡片铺满

用户反馈：V5.9 的深色课表方案 A 方向对了，但「深浅色课程表都要按这套风格统一」，同时右栏倒计日卡片没有铺满，卡片与底部两条迷你头条之间会露出一截背景。**本轮仍按约定先验收，不提交、不推送。**

## 改动

### 1. 浅色课表也采用方案 A（`src/theme/v3.css` V5.10 段）

- 空格/表头/时间列改为纸灰中性：`--tt-grid #D9DAD6`、`--tt-cell #F7F7F5`、`--tt-head #ECECEA`、`--tt-time #F0F0EE`、`--tt-slot #FEFEFC`；网格线、隔行线、阴影均为中性灰。
- 课程卡不再按 a/b/c 染紫/粉/蓝底：三类本周课程统一暖白卡 + 左侧 3px 院校主色竖条；文字统一中性墨色（课程名 `#171B24`、周次 `#3F4654`、教师 `#4B5261`、地点 `#565E6E`、非本周 `#555C6A`）。旧「周次橙色」的 `.tt-wrap ... .wk` 规则被本段中性色覆盖。
- 今天列：表头 16% 品牌淡染 + 2px 主色下划条 + 白底「今天」胶囊；表体整列 5% 品牌淡染，沿用 `.tt-grid[data-today-col="c"]` 选择器，不改 DOM。
- 放大浮层：标题条/工具栏/按钮/图例/脚注改为纸白中性条 + 品牌色选中态，不再用旧渐变标题栏；浅色与深色都只显示一枚「课程（统一中性卡）」图例，旧的必修/通识/实验三色图例隐藏。
- 深色课表继续由 `src/theme/modes.css` V5.9 段覆盖同名 `--tt-*` 令牌（v3.css 后加载且选择器带 `data-theme`），两套主题结构一致。

### 2. 放大浮层课程卡文字裁切修复（`src/theme/v3.css`）

- 复核发现 V5.9 的放大浮层已存在文字裁切（非 V5.10 引入）：`.slot-stack { flex: 1 1 0 }` 让课程卡固有高度趋近 0，grid 行只落到 66px，长课名被 `overflow:hidden` 切掉。
- V5.10 段增加：
  - `.tt-zoom-dialog .tt-wrap .tt-zoom-grid { flex: 1 0 auto; }`
  - `.tt-zoom-dialog .tt-wrap .tt-zoom-grid .slot-stack { flex: 0 0 auto; }`
- 结果：放大的课表网格按内容撑开行高，整行课名/周次/教师/地点完整显示；内容超过浮层窗口高度时由已有的 `.tt-zoom-body { overflow: auto }` 滚动。

### 3. 右栏倒计日外卡铺满、内部小卡统一紧凑高度

- 根因：V5.7 起倒计日卡片 `flex: 0 1 auto` 只按内容自然撑高，而右栏迷你头条用 `margin-top: auto` 吸底，中间就露出背景；右栏单卡视图高度约 360px，5–6 条倒计时只占上半段。
- `src/App.tsx`：倒计日卡片改为 `flex: railMode ? '1 1 0' : '0 1 auto'`，正文加 `cd-body` 类；窄屏非 rail 模式仍按内容自适应。
- `src/theme/v3.css`：
  - 外层：`.card-bd.cd-body { display: flex; flex-direction: column; }`、`.cd-root { display: flex; flex-direction: column; flex: 1 0 auto; gap: 4px; }`，让外层玻璃卡吃掉右栏剩余高度；正文 `.card-bd` 仍 `flex: 1 1 auto; min-height: 0; overflow: auto`。
  - 内部小卡：`.cd-wrap { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 116px; gap: 8px; flex: 0 0 auto; align-content: start; }`；`.col-right.rail .cd-wrap { grid-auto-rows: 80px; gap: 6px; }`。所有小卡固定同一高度，不再用 `minmax(…, 1fr)` 随条目数拉伸/压缩。
  - `.cd-view-all { margin-top: auto; }` 把「管理重要日子」入口吸在外层玻璃卡底部；条目少时多余空间留在外层玻璃卡内（不再露出背景）；12 条时按 80px 行高溢出，由 `.card-bd` 滚动，滚到底仍能看见管理入口。
  - `.col-right.rail` 下保留紧凑排版：`.cd-card { padding: 7px 10px 6px; }`、标题单行省略、数字/日期间距压低、`.cd-card-n.is-today { font-size: calc(var(--fs-2xl) * 0.86) }`。由此 2 列 3 行（6 条）+「管理重要日子」在 1180×762 视口内完整落入一屏。
  - 说明：首版曾把内部小卡也设为 `1fr` 拉伸，用户验收时纠正——要铺满的是外层倒计日卡片（与底部迷你头条一起占满右栏），内部每张倒计日小卡应保持统一紧凑高度；因此改为固定行高。
  - 字号/圆角全部走既有令牌：`var(--fs-micro)`、`var(--r-full)`、`var(--r-sm)`；`--focus-ring` 等既有规则不动。

## 测试

- 更新 `tests/ui/light-contrast.test.ts`：表头日期与时间列改为断言新中性令牌 `--tt-date` / `--tt-time-sub`，补充 `#474E5C on #ECECEA`、`#4B5261 on #F0F0EE` 的对比度断言；删除旧的橙周次期望。
- 新增 `tests/ui/timetable-scheme-v510.test.ts`（10 项）：V5.10 段位置与令牌、课程卡三类统一、今天列规则、浅色对比度、深色 V5.9 令牌、图例、放大浮层防裁切规则、App 倒计日 rail 铺满、内部小卡固定 80px（rail）/116px（默认）与入口吸底。
- 更新 V5.7 倒计日断言：`tests/ui/countdown-v57.test.ts`、`tests/ui/ui-prefs.test.ts`、`tests/ui/timetable-scheme-v510.test.ts` 断言 `.cd-wrap` 固定行高 `grid-auto-rows: 116px`（rail `80px`）、`flex: 0 0 auto`、`align-content: start`、`.cd-view-all { margin-top: auto }`；外卡仍为 rail 态 `1 1 0`、非 rail 态 `0 1 auto`（`right-rail.test.ts`、`focus-card.test.ts` 保持通过）。

## 验证（2026-12-22 00:00–00:47，本地）

- `npm run typecheck` 通过。
- `npm test`：**121 个测试文件 / 2620 项全部通过**（修正后复跑仍为 121 / 2620）。
- `npm run build` 通过。
- 真实构建 + Playwright 探针（隔离 userData，2026-12-21 第 15 周真实课表 36 节/格；5 个代表院校主色，浅色/深色各一轮，共 10 轮）：
  - 课表主网格 105 个文字元素、放大浮层 109 个文字元素；全部 ≥ 4.5:1；浅色最低 **5.21**、深色最低 **5.56**；不达 AA **0**；页面/控制台错误 **0**。
  - 三类本周课程背景/文字/品牌竖条完全一致；旧三色图例隐藏、只显示「课程（统一中性卡）」；放大浮层 18 个课程卡 `scrollHeight > clientHeight` 数量 **0**，长课名完整；放大浮层可滚动关闭正常。
- 倒计日探针（浅/深 × 输入 5/6/12 条，其中 1 条为已过期，右栏分别渲染 4/5/11 张即将到来小卡）：
  - 外卡固定 `flex: 1 1 0`、高 362px；内层每张小卡 **统一 80px**（4 张=166px、5 张=252px、11 张=510px 的网格高度），不再随条目数拉伸。
  - 4/5 张：正文 `scrollHeight == clientHeight == 312`，管理入口吸底可见，与底部迷你头条间距 8px（外卡铺满、无背景空白）。
  - 11 张：正文 312/564 可滚，滚到底管理入口可见；小卡仍为 80px。
  - 浅/深色 0 页面错误；窄屏非 rail 模式外卡保持 `0 1 auto` 自适应高度。
- 探针脚本位于临时目录 `%TEMP%\sp-ui-probe\probe-v510.cjs`（不进仓库）；机器可读结果见 `docs/screenshots/v510/report.json`。

## 截图证据（`docs/screenshots/v510/`）

- 课表主视图：`timetable-light-yellow.png`、`timetable-light-purple.png`、`timetable-dark-yellow.png`、`timetable-dark-purple.png`
- 放大浮层：`zoom-light-yellow.png`、`zoom-light-purple.png`、`zoom-dark-yellow.png`
- 倒计日：`countdown-light-few-rail.png`、`countdown-light-six-rail.png`、`countdown-dark-few-rail.png`、`countdown-dark-six-rail.png`、`countdown-light-many-rail.png`、`countdown-dark-many-rail.png`、`countdown-light-many-rail-scrolled.png`、`countdown-dark-many-rail-scrolled.png`
- `report.json`：课表与倒计日全部探针原始结果（课表为 V5.10 首轮完整 10 轮结果，倒计日为修正后 6 轮结果）。

## 验收

真实应用已用最新构建（含 80px 固定小卡修正）重启：2026-12-22 00:47，主窗口 PID 44824（窗口标题「学习计划助手」，挂件窗口 PID 44824 同进程），等待用户在桌面验收；验收通过并得到明确指示前不 commit / push。
