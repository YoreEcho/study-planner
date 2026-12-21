# 倒计日 V5.6 方案 C 实装记录

> 依据：用户从 `countdown-v56-options.html` 三个方向中选定方案 C，并补充「最多展示 4 条、其余收进查看全部」。

## 最终形态

- 主界面右栏的倒计日卡片为 **2×2 小玻璃卡**，按最近日期优先最多显示 4 条；默认不滚动、不裁切「查看全部」。
- 每条小卡为纵向三段：**日期名 + 状态点** / **大数字 + 天后** / **具体日期**。今天显示品牌渐变实底与「今天」，不显示状态点。
- 状态标签统一为「紧急 `/` 临近 `/` 充裕」，颜色由原有 `--danger`、`--warn-fg`、品牌色令牌承担；具体日期用 `--ink-2`，在带色卡底上仍满足对比度。
- 标题栏右侧保留图标 +「添加」按钮（`.cd-head-add`）；原卡片底部的 `.cd-add` 已移除。
- 超过 4 条或存在已过期/不可计算条目时，卡片底部出现「查看全部 N」；打开 MUI Dialog「全部重要日子」，分「即将到来 / 已过期」两段，可编辑、删除、添加。
- 点击任意小卡或按 Enter/Space 打开原有「编辑重要日子」弹窗；弹窗内的完整列表保留，因此即使当前 4 条全部可见、没有「查看全部」入口，也仍有删除入口。

## 主要文件

| 文件 | 改动 |
| --- | --- |
| `src/components/CountdownSection.tsx` | 取 `buildCountdownItems(days, today, 4)`；重写小卡结构；新增「查看全部」Dialog；`addRequest` 触发新增 |
| `src/App.tsx` | 倒计日标题栏 `.cd-head-add` 与 `AddIcon`；`countdownAddRequest` 信号；移除右栏旧的 `.cd-add` |
| `src/theme/v3.css` | 旧倒计日纵向列表样式替换为 2×2 网格/小卡；所有字号、圆角使用设计令牌；新增查看全部、标题添加按钮样式 |
| `src/theme/apple.css` | 清除 `.card-bd .cd-root` 的旧高度兜底，让内容高度由自身决定 |
| `src/theme/modes.css` | 深色下小卡悬停、聚焦、年度标签等状态覆盖 |
| `tests/ui/ui-prefs.test.ts` | 两列网格断言 |
| `scripts/shot-ui.cjs` | QA 骨架同步为 V5.6 新类名，避免虚构类名导致高度测量失真 |
| `README.md` | 倒计日功能说明同步 |

设计令牌映射：卡片圆角 `calc(var(--r-lg) - 4px)`（当前 `--r-lg` 为 22px，实得 18px）；名称 `var(--fs-md)`；数字 `var(--fs-4xl)`；今天 `var(--fs-today)`；单位/日期 `var(--fs-micro)`。卡片最小高度 116px，内边距 11/12/10px，网格间距 8px。

## 验证

- `npm run typecheck`：通过。
- `npx vitest run`：**118 个测试文件、2583 个测试全部通过**。
- `npm run build`：通过；随后已重启真实应用（主进程 PID 73120）。
- 隔离真实 profile 的 Electron 探针（fixture 9 条：今天 / 1 天 / 8 天 / 45 天 + 5 条隐藏）：
  - 亮、暗两态均展示「今天答辩、高数期末考试、英语六级、寒假」，数字为「今天 / 1 / 8 / 45」；
  - `.card-bd` 可视高度 = 内容高度，`rootH=288`，无裁切、无标题栏溢出；
  - 「查看全部 9」可打开，标题「全部重要日子」，「即将到来（7）」「已过期（2）」共 9 行；
  - 「添加日子」和标题栏「添加」均可打开新增弹窗；Enter 编辑打开「编辑重要日子」；
  - 无 JS 异常/console error。
- 对比度探针（按卡片着色底叠加计算）：亮色 20 项、深色 20 项 **全部通过**；亮色最紧为紧急大数字（4.66，需 3），日期字最低 7.51（需 4.5）。

截图（探针 fixture，非用户真实数据）：

![亮色主界面](../screenshots/countdown-v56/light-home.png)
![深色主界面](../screenshots/countdown-v56/dark-home.png)
![亮色查看全部](../screenshots/countdown-v56/light-all-dialog.png)

本次仍未 commit / push，等用户确认。

---

## V5.7 改版记录（2026-12-21，当前生效，取代上文 4 条上限）

用户反馈上一版卡片留白偏多、右栏最多 4 条不够用，且 30 天算「临近」过宽、生日/寒假不应标红标黄。V5.7 调整如下：

- **去掉 4 条上限**：`CountdownSection` 改调 `buildCountdownItems(days, today)`，有 1 条显示 1 条、有 10 条显示 10 条。卡片 `flex: 0 1 auto`，`apple.css` 不再令 `.cd-root { min-height: 100% }`，卡片随内容自适应高度；仅当内容高度超过右栏 `card-bd` 可视高度时才内部滚动。「查看全部」仍保留，但只负责集中管理（含已过期、添加、编辑、删除），不再是「隐藏第 5 条」的入口；已过期条目仍收在管理弹窗的折叠段里。
- **少留空白**：单卡/少卡时，`.col-right.rail > .rail-strip:first-of-type { margin-top: auto }` 把头条推到底部，空白留在标题下、卡片上方；右栏头部的倒计日头条按最近一条显示，`flex: 0 1 auto`。
- **区分任务与日子**：`ImportantDay.kind?: 'task' | 'event'`。新增条目自动归类（截至、答辩、报告、考试、作业、报名、提交等关键词 → 任务，其余如生日、寒假、演唱会 → 日子），用户可手动切换，手动选择优先且编辑改名不回退。旧数据缺省按自动归类兜底；`days:create/update` 在 IPC 层补全缺省 kind。
- **新时效口径**：仅任务参与紧急度，`<=0` 今天、`1–3` 天紧急（红）、`4–7` 天临近（橙）、`>7` 天充裕；生日、寒假等日子恒为中性蓝灰「日子」徽标，不红不黄。首页右栏小卡、管理列表状态胶囊、头条状态与桌面挂件统一使用 `resolveCountdownTier` / `countdownTierLabel` 与 `kind` 判断。挂件主区规则不变（待办 ≤60 分钟显示分钟倒计时，>60 分钟才显示倒计日）。

### V5.7 验证

- `npm run typecheck` 通过；`npm run build` 通过。
- `npx vitest run`：**119 个测试文件、2601 个测试全部通过**（含新增 `tests/ui/countdown-v57.test.ts` 18 条和更新过的 right-rail / focus-card / ui-prefs 断言）。
- 隔离真实 profile 的 Electron 探针（`probe-countdown-v57.cjs`，10 条未过期 + 1 条过期 fixture）：
  - 亮/暗两态主卡全部渲染（无上限）；10 条时 `.card-bd` clientH=312 / scrollH=607，overflowY auto，两列等宽，卡片高 98（两行长标题 114）；2 条时 clientH=scrollH=152，无滚动。
  - 管理弹窗完整列出全部即将到来 + 已过期折叠段；添加→返回→管理、编辑改名、保存、snackbar、管理行同步均通过。
  - 颜色实测：任务 urgent `rgb(197,34,31)`、warn `rgb(150,86,0)`、calm 品牌蓝；今天任务品牌色；所有日子类（4/7 天生日、寒假、显式日子）恒 `rgb(63,96,124)`，事件点 `rgb(124,151,179)`。
  - 挂件 hero 单测确认：日子一律 `muted` +「日子」，任务今天 accent、紧急 danger、其余 accent。
- 对比度探针（`audit-countdown-v57.cjs`）：亮/暗两态主界面各 52 处、管理弹窗标题/内容/操作各 44 处、编辑表单各 13 处，**均 0 处不达标**（含卡片着色底最坏叠加计算）。
- 探针截图存于 `docs/screenshots/countdown-v57/`：`light-home.png`、`dark-home.png`、`light-manage.png`、`dark-manage.png`、`light-few.png`、`light-form.png`。
- 已重启真实应用（主进程 PID 84984；主窗口「学习计划助手」、提醒窗与桌面挂件窗口均正常）。

本次仍未 commit / push，等用户确认。
