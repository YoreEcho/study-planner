# V3 实现规范包（供工程师直接开工）

> 作者：software-architect-3　｜　依据：`docs/v3-preview/*` 设计稿 + 真实代码复核
> 约束：本文件**只出规范，不含业务实现**。所有行号引用自 `study-planner/` 真实代码。
> 设计稿根目录：`D:/ForeEcho/WorkBuddy/2026-09-29-16-41-32/docs/v3-preview/`（工作区根，非 study-planner 下）

---

## 0. 前置结论（复核后新增的关键发现）

1. **`_manifest.txt` 无任何授权信息**：内容仅为「文件名 + 字节数」9 行（`tsinghua-dalitang.jpg 1645137` … `_xyjg.html 115974`），**无来源、无 license、无版权声明**。可打包性的法律依据**不在这份清单里**。
2. **真实 `v3.css` 的变量命名与设计稿不同**，这是最容易踩的坑：
   - 设计稿 `preview-common.css` 用 `--brand-2` 表示**院校辅助色/玫红**（大面积第二色）。
   - 真实 `src/theme/v3.css:11-12` 中 `--brand-2` = **「大面积第二色（渐变伙伴）」**（兜底 `#00225C`），而**官方辅助色**单独叫 `--brand-accent`（兜底 `#E03B22`）。
   - **结论**：新设置项「跟随院校标准色」注入时**必须沿用真实命名**（写 `--brand` / `--brand-2` / `--brand-tint` / `--brand-deep` / `--brand-accent`），**禁止照抄设计稿字面量**。首帧兜底色板以 `v3.css` + `src/lib/brand.ts` 的 `FALLBACK_BRAND`（北交大蓝 #003690 系）为准。
3. **毛玻璃变量已存在且集中**：`src/theme/glass.css:7-19` 定义 `--glass-bg / --glass-blur / --glass-border / --glass-text`，`v3.css:53-57` 有兜底。**设置页滑块直接写这些变量，不要新发明 `--card-alpha` 之类**。

---

## (a) 设计稿 → 实现 精确映射表

### A-1 标题栏（需求 2）

| 设计稿选择器（`preview-common.css` / `main-preview.html`） | 行号 | 实现落点（真实文件） | 处理方式 |
|---|---|---|---|
| `.titlebar` | css 111-121 | `src/theme/v3.css` → 重命名/改造成 `.v3-titlebar`（现 158-167） | 保留 `.v3-titlebar`，补 `-webkit-app-region: drag` |
| `.titlebar .app-name` `.logo` | css 122-136 | `src/App.tsx` 258-262 | 保留；`.logo` 规则迁入 `.v3-titlebar .app-name .logo` |
| `.titlebar .no-menu`（虚线胶囊「菜单栏已移除」） | css 138-147 | **不实现**（仅预览示意） | 忽略 |
| `.titlebar .tb-right` | css 148-153 | `App.tsx` 263-280 `.tb-right` | 保留，右侧改为「院校刷新 + 分隔线 + 挂件 + 设置 + ─ □ ✕」 |
| `.titlebar .tb-btn` | css 154-161 | `v3.css` 177-189 `.v3-titlebar .tb-btn` | 已存在，补 `.tb-btn.wide` |
| `.titlebar .tb-btn.wide`（带字按钮） | css 164-175 | `v3.css` 新增 `.v3-titlebar .tb-btn.wide` | **新增**：用于「院校」刷新按钮 |
| `.titlebar .tb-sep` | css 176-180 | `v3.css` 新增 `.v3-titlebar .tb-sep` | **新增**：1px 竖分隔 |
| `.titlebar .tb-motto` | css 183-192 | `v3.css` 新增 `.v3-titlebar .tb-motto` | **新增**：胶囊容器 |
| `.tb-motto .qm` | css 193-199 | 同上 `.tb-motto .qm` | **新增**：❝ 衬线引号 |
| `.tb-motto .qt` | css 200-206 | 同上 `.tb-motto .qt` | **新增**：格言正文（`--font-serif`） |
| `.tb-motto .qa` | css 207-211 | 同上 `.tb-motto .qa` | **新增**：出处 |
| `.tb-motto .qswap` | css 212-224 | 同上 `.tb-motto .qswap` | **新增**：「换一条」按钮，`no-drag` |
| 结构参考 | main-preview 445-462 | `App.tsx` 258-281 | 重写标题栏 JSX |

### A-2 hero + 白字格言（需求 3）

| 设计稿 | 行号 | 实现落点 | 处理 |
|---|---|---|---|
| `.hero` `.hero-img` `.hero-mask` `.hero-inner` | main-preview 465-522 / css（`.hero` 在 v3.css 192-218） | `src/components/v3/UniversityHeroCard.tsx` | 已存在，**仅新增白字格言层** |
| `.uni-card` `.uni-left` `.emblem-ring` | main-preview 490-500 | `UniversityHeroCard.tsx` | 保留 |
| `.uni-name/cn/en/loc` | main-preview 500-512 | 同上 | 保留 |
| **hero 白字格言**（左栏 motto 上移） | main-preview 左栏 678-696 | `UniversityHeroCard.tsx` 新增块 | **新增 `.hero-motto`**（见 (e)） |
| `.credit` 图源署名 | css 329-341 | `UniversityHeroCard.tsx` | 保留 |

### A-3 课表（需求 5）

| 设计稿 | 行号 | 实现落点 | 处理 |
|---|---|---|---|
| `.tt` 表格 | main-preview 609-668 | `src/components/v3/TimetableGrid.tsx` | 改造为等行高 |
| `.tt td` / `.slot` | v3.css 329-370 | `v3.css` 对应规则 | 改 `display:grid` + `repeat(5,1fr)`（见 (d)） |
| 放大浮层 | main-preview 无（新增） | 新建 `TimetableZoomDialog.tsx` | **新增组件** |

### A-4 设置页（需求 4）— 全部落 `src/components/SettingsView.tsx` 重写 + `v3.css` 追加

| 设计稿选择器 | 行号 | 实现落点 | 处理 |
|---|---|---|---|
| `.win-set` `.set-body` | settings 10-12 | `SettingsView.tsx` 根 | 抽屉/窗口尺寸 1180×760 → 适配现有 Dialog |
| `.nav` `.nav .grp` `.nav-item` `.nav-item .ic/.cnt` `.nav-item.active/.muted` `.nav-foot` | settings 15-48 | `SettingsView.tsx` 左导航 + `v3.css` 新增 `.set-nav*` | **新增** |
| `.content` `.page` `.page.active` `.page-hd` | settings 51-60 | `SettingsView.tsx` 右内容 | **新增** |
| `.sec` `.sec-t` `.panel` | settings 62-76 | 同上 | **新增** |
| `.opt` `.opt.sel` `.opt .radio` `.opt .body/.tt/.ds` | settings 79-101 | 外观页配色方案 | **新增** |
| `.swatches` `.sw-card` `.sw-card.sel/.bar/.nm/.hex/.src` `.btn-add` | settings 103-127 | 固定色卡组 | **新增** |
| `.skin-demo` `.skin-demo .l/.r/.chip` | settings 130-148 | 配色实时预览 | **新增** |
| `.slider-row` `.lb` `input[type=range]` `.vl` | settings 151-158 | 4 个滑块 | **新增** |
| `.pin-bar` `.pb-*` `.dchip` `.lib tr.pinned` `.op-pin` | settings 161-198 | 院校库锁定条 | **新增** |
| `.lib-bar` `.search` `.fchip` `.fchip.on` | settings 201-220 | 搜索 + 筛选 chips | **新增** |
| `table.lib` th/td/`.s-cn` `.s-en` `.s-mt` `.sw` `.sw-col` `.vi-src` `.lvl.*` `.rk` `.qs` `.rot-on/off` `.ops` | settings 222-276 | 院校库表格 | **新增** |
| `.lib-foot` | settings 278-284 | 表尾 | **新增** |
| `.set-row` `.set-row .lb/.t/.d` `.ctl` | settings 287-295 | 常规页行 | **新增** |
| `select.sel` `input.inp` | settings 297-307 | 下拉/输入 | **新增** |
| `.tip` | settings 309-318 | 说明块 | **新增** |
| `.switch` `.switch.on` | css 351-371 | 开关 | **复用（已存在）** |
| `.statusbar` `.dot` `.sb-right` | css 227-245 | 底部状态栏 | **新增**（注：`main-preview.html:855` 明确「底部状态栏已移除」**仅指主界面**；设置页**保留**） |

### A-5 右栏「通信前沿」+ 删除「明日院校」（需求 6）

| 设计稿 | 行号 | 实现落点 | 处理 |
|---|---|---|---|
| `.field-list` `.field-item` `.fi-name` `.idx` `.src` `.fi-desc` | field-card-preview 58-66 | 新组件 `FieldList.tsx`（或内联 `App.tsx`） | **新增** |
| `.seg`（二选一分段控件「明日院校/通信前沿」） | field-card-preview 44-56 | `App.tsx` 右栏 `SegmentedControl` | **改为固定展示**，无切换 |
| 明日院校预览卡 | main-preview 780-809 | 删除 | 删组件 + `.nx-*` CSS |
| `.nx-note` | field-card-preview 68-71 | 归入 `.field-list` 底部说明 | 迁移 |

---

## (b) `UiPrefs` 完整字段契约

> 依据：`settings-preview.html` 滑块 `min/max/value`（**全部从设计稿读出，未自造**）+ 决策 OpQ4（独立 `ui-prefs.json`，绝不进 `settings.json`）。
> 存盘：`app.getPath('userData')/ui-prefs.json`，原子写（复用 `store.ts` 的 `writeJsonAtomic`，`electron/store.ts:252-268`）。

### B-1 TypeScript 接口（放 `src/types.ts`，**与 `Settings` 完全隔离**）

```ts
/** V3 新增 UI 偏好。独立 ui-prefs.json（C1：绝不进 settings.json）。 */
export type ColorMode = 'follow' | 'fixed'

/** 固定色卡（来自设计稿 .sw-card 的 data-* 四值） */
export interface UiColorCard {
  hex: string    // 主色，如 #660874
  deep: string   // 深色（遮罩），如 #3A0644
  c2: string     // 第二色/辅助色，如 #D93379
  tint: string   // 浅色底，如 #F3E6F7
  name: string   // 显示名，如「清华紫」
  src?: string   // 来源小字，如「章程附件三 · 已校准」
}

export interface UiPrefs {
  /** 契约版本，便于后续迁移 */
  version: 1

  // —— 外观 · 配色方案 ——
  colorMode: ColorMode          // 默认 'follow'
  fixedColor: UiColorCard | null// 默认 null；colorMode==='fixed' 时生效

  // —— 外观 · 卡片与背景（4 个滑块） ——
  cardAlpha: number             // 卡片不透明度 %   设计稿 min=60 max=100 默认 92  step=1
  blurPx: number                // 毛玻璃模糊强度 px 设计稿 min=0  max=24  默认 10  step=1
  maskDepth: number             // 背景图遮罩深度 % 设计稿 min=40 max=95  默认 78  step=1
  widgetAlpha: number           // 挂件透明度 %     设计稿 min=50 max=100 默认 92  step=1

  // —— 外观 · 背景图 ——
  bgImageEnabled: boolean       // 「使用今日院校校园图作为背景图」默认 true
  customBgPath: string | null   // 自定义背景图绝对路径；null = 未设置（沿用校园图）
}
```

### B-2 滑块取值范围 / 步长（**逐条来自 `settings-preview.html:436-455`**）

| 字段 | 标签（设计稿） | min | max | 默认 | step | 单位 | 输出格式 |
|---|---|---|---|---|---|---|---|
| `cardAlpha` | 卡片不透明度 | 60 | 100 | 92 | 1 | % | `92%` |
| `blurPx` | 毛玻璃模糊强度 | 0 | 24 | 10 | 1 | px | `10 px` |
| `maskDepth` | 背景图遮罩深度 | 40 | 95 | 78 | 1 | % | `78%` |
| `widgetAlpha` | 挂件透明度 | 50 | 100 | 92 | 1 | % | `92%` |

> ⚠️ 设计稿 HTML 未写 `step`，**默认 step=1**（range 控件缺省）。这四个值已由我核实 min/max/value，**没有臆造**。

### B-3 `ui-prefs.json` 示例

```json
{
  "version": 1,
  "colorMode": "follow",
  "fixedColor": null,
  "cardAlpha": 92,
  "blurPx": 10,
  "maskDepth": 78,
  "widgetAlpha": 92,
  "bgImageEnabled": true,
  "customBgPath": null
}
```

### B-4 变量注入映射（**关键**：消费真实变量名）

| UiPrefs 字段 | 写入的 CSS 变量 | 落点 |
|---|---|---|
| `cardAlpha` | `--glass-bg` 的 alpha 分量（`rgba(255,255,255, α)`，α = 0.30..1.0 由 60–100% 映射） | `glass.css` 作用域内覆写 |
| `blurPx` | `--glass-blur` | 同上 |
| `maskDepth` | `--hero-mask-strength`（**新增**，用于 `.hero-mask` 三段线性渐变的不透明度） | `v3.css` + `UniversityHeroCard` |
| `widgetAlpha` | `--widget-alpha`（**新增**，挂件窗口根容器 opacity） | 挂件渲染层 |
| `colorMode==='fixed'` | `--brand` / `--brand-2` / `--brand-tint` / `--brand-deep`（+ 可选 `--brand-accent`） | `src/theme/brand.ts applyBrandTheme()`（34-52） |
| `colorMode==='follow'` | 仍走 `applyBrandTheme(todayUni.brand)`（`App.tsx:147-149`） | 不新增逻辑 |

> `maskDepth` / `widgetAlpha` 两个变量**目前不存在**，需新增；其余全部复用既有变量。

---

## (c) `WindowControls.tsx` 组件契约 + IPC + 最大化同步

### C-1 组件 props

```ts
export interface WindowControlsProps {
  /** 当前是否最大化（由主进程事件同步，见 C-3） */
  isMaximized: boolean
  /** 最小化：调 win.minimize() */
  onMinimize: () => void
  /** 最大化/还原切换：调 win.toggleMaximize() */
  onToggleMaximize: () => void
  /** 关闭：**必须**调 win.close()（走 close→tray 逻辑），禁止 destroy/quit */
  onClose: () => void
}
```

### C-2 IPC 通道（**追加到 `electron/preload.ts` 的 `V3_INVOKE_CHANNELS` 与 `V3_EVENT_CHANNELS`**）

```
# invoke（渲染 → 主，15 项冻结数组中追加，不改既有 25 项）
'win:minimize'        → void
'win:toggleMaximize'  → boolean(新 isMaximized)
'win:close'           → void
'win:isMaximized'     → boolean

# event（主 → 渲染，V3_EVENT_CHANNELS 现仅 uni:updated，追加）
'win:maximizedChanged' → boolean
```

主进程 `electron/ipc.ts` 新增 handler（`handle()` 包装，126-139）：

```ts
// 伪代码骨架（仅规范）
handle('win:minimize', () => { mainWindow?.minimize() })
handle('win:toggleMaximize', () => {
  if (!mainWindow) return false
  if (mainWindow.isMaximized()) mainWindow.unmaximize()
  else mainWindow.maximize()
  return mainWindow.isMaximized()
})
handle('win:close', () => { mainWindow?.close() })   // ← 走 close→tray，禁止 quit/destroy
handle('win:isMaximized', () => mainWindow?.isMaximized() ?? false)

// 在 createMainWindow() 内绑定事件（main.ts:88-134）
mainWindow.on('maximize',   () => mainWindow?.webContents.send('win:maximizedChanged', true))
mainWindow.on('unmaximize', () => mainWindow?.webContents.send('win:maximizedChanged', false))
```

### C-3 最大化同步（渲染侧骨架）

```ts
// hooks/useWindowState.ts（或内联 App.tsx）
const [isMaximized, setIsMaximized] = useState(false)
useEffect(() => {
  void window.api.invoke('win:isMaximized').then(setIsMaximized)
  const off = window.api.on('win:maximizedChanged', setIsMaximized)
  return off   // 组件卸载时移除监听
}, [])
```

### C-4 拖拽区规则（**必须**）

- `.v3-titlebar { -webkit-app-region: drag }`（设计稿 css:120）
- **所有可点击元素**（`.tb-btn` / `.qswap` / `WindowControls` 三个按钮）必须 `-webkit-app-region: no-drag`，否则点不到。
- `createMainWindow()` 加 `frame: false`（`electron/main.ts:89-103` 的 BrowserWindow options）。

### C-5 关闭按钮红线（最高风险）

- 自绘 ✕ → `window.api.invoke('win:close')` → 主进程 `mainWindow.close()`。
- **绝不**调 `app.quit()` 或 `win.destroy()`，否则绕过 `win.on('close')`（`main.ts:118-127`）的 `e.preventDefault(); win.hide()`，导致托盘常驻逻辑失效、进程残留。
- 托盘「退出」路径（`main.ts:208` 设 `quitting=true`）保持不变。

---

## (d) `TimetableZoomDialog.tsx` 组件契约

### D-1 props

```ts
export interface TimetableZoomDialogProps {
  open: boolean
  onClose: () => void
  /** 当前查看的周次（1-based）；初始 = 当前教学周 */
  week: number
  onWeekChange: (week: number) => void
  /** 学期周数上限（用于周次选择器范围） */
  maxWeek: number
  courses: CourseEntry[]
  periodTimes: PeriodTime[]
  todayStr: string
  term: TermInfo
}
```

### D-2 周过滤（**复用既有纯函数，零新数据结构**）

> ⚠️ **勘误（T05 实现期发现，已核实真实代码）**：本节原写的函数签名有误，以下为 `src/lib/termWeek.ts` 的**真实签名**：
> - `resolveWeekRange(weeksRaw?: string | null, totalWeeks: number = DEFAULT_TERM_WEEKS): WeekRange` → `src/lib/termWeek.ts:86`
>   —— **第二参数是「学期周数（number）」，不是 `term` 对象**。传对象会类型不符且语义错误。
> - `weekInRange(week: number, range: WeekRange): boolean` → `src/lib/termWeek.ts:124`
>   —— **参数顺序是 `(week, range)`**，不是 `(range, week)`。

- 正确用法：
  ```ts
  courses.filter(c => weekInRange(week, resolveWeekRange(c.weeksRaw, totalWeeks)))
  ```
- `totalWeeks` 取学期周数（实现时复用 `App.tsx` 现有 `termInfo.totalWeeks`，无学期时兜底 18，与 `normalizeTermWeeks` 兜底一致）。
- **C2 硬约束**：周范围解释**只在渲染层计算**，**绝不写回 `CourseEntry`**（`CourseEntry` 只有 `weeksRaw?: string`，`src/types.ts:41-53`）。

### D-3 等行高（需求 5 核心）

- 触发器：**整表点击**打开（OpQ7 决策），**单元格无单独点击交互**（已确认 `main-preview` 单元格无 onclick）。
- 等行高实现（推荐）：
  ```css
  .tt-zoom-grid {
    display: grid;
    grid-template-rows: auto repeat(5, 1fr);   /* 表头 + 5 节等分 */
    height: 100%;
  }
  ```
- 主表同步治本：`v3.css:329-370` 现为 `.tt .slot { min-height: 46px }` + `td { vertical-align: top }`，行高由内容撑开 → 不等。改 `display:grid; grid-template-rows: repeat(5,1fr)`。

### D-4 周切换 UI

- 顶部 `SegmentedControl` 或 `◀ 第 N 周 ▶`，范围 `1..maxWeek`，`maxWeek` 取 `term.weeks`（若存在）否则默认 20。

---

## (e) Hero 白字格言 DOM + CSS（需求 3，两处均留）

> 决策 OpQ3：hero **新增**白字格言 + **保留**左栏格言卡（用户「两处均留」）。
> 视觉去重建议：左栏格言卡保留「⭐收藏 / 换一条」交互（收藏是唯一入口），hero 只作**纯展示**，避免两个「换一条」按钮。

### E-1 DOM（插入 `UniversityHeroCard.tsx`，hero-inner 内、uni-card 下方）

```jsx
{/* hero 白字格言：承接左栏格言，仅展示 */}
<Box className="hero-motto">
  <span className="hm-qm">❝</span>
  <span className="hm-text">{quoteText}</span>
  <span className="hm-author">—— {quoteAuthor}</span>
</Box>
```

### E-2 CSS（新增到 `v3.css`）

```css
.hero-motto {
  position: absolute;
  left: 20px;
  bottom: 16px;
  right: 20px;
  display: flex;
  align-items: baseline;
  gap: 8px;
  pointer-events: none;              /* 不挡 hero 按钮 */
}
.hero-motto .hm-qm {
  font-family: var(--font-serif);    /* Songti SC / SimSun / Noto Serif SC */
  font-size: 20px;
  line-height: 0.6;
  color: rgba(255, 255, 255, 0.72);
  transform: translateY(3px);
}
.hero-motto .hm-text {
  font-family: var(--font-serif);
  font-size: 20px;                    /* 白字「行书/楷体」感：靠字重 + 字距 */
  font-weight: 800;
  letter-spacing: 2px;
  color: #fff;
  text-shadow: 0 2px 12px rgba(20, 10, 26, 0.55),
               0 1px 3px rgba(0, 0, 0, 0.45);   /* 保证亮/暗校园图均可读 */
}
.hero-motto .hm-author {
  font-family: var(--font-serif);
  font-size: 13px;
  letter-spacing: 1px;
  color: rgba(255, 255, 255, 0.80);
  white-space: nowrap;
}
```

> 字体说明：设计稿无独立「行书」字体文件，**用系统衬线栈（`--font-serif`）+ `font-weight:800` + `letter-spacing` 模拟楷体/行书观感**（与 `preview-common.css:38` 的 `--font-serif` 定义一致）。不引第三方字体文件（离线合规 + 无授权风险）。

### E-3 数据来源

- 复用 `App.tsx` 已有 `displayQuote`（176-219）状态，**props 下传**给 `UniversityHeroCard`，不新增状态机。

---

## (f) 文件清单更新

> 删除了上一版报告里的「可选测试改动」项（OpQ2 决策：只删 UI，**保留** `next`/`nextBrand` 字段，测试零改动）。

### F-1 新增文件

| 文件 | 说明 |
|---|---|
| `src/types.ts`（追加） | `UiPrefs` / `UiColorCard` / `ColorMode`（**不碰 `Settings`**） |
| `src/components/v3/WindowControls.tsx` | 自绘 ─ □ ✕ |
| `src/components/v3/TimetableZoomDialog.tsx` | 课表放大浮层 |
| `src/components/v3/FieldList.tsx` | 「📡 通信领域前沿方向」列表 |
| `src/hooks/useWindowState.ts` | 最大化状态同步 |
| `electron/uiPrefs.ts` | `ui-prefs.json` 读写（复用 `writeJsonAtomic`） |
| `src/lib/colorCard.ts` | 固定色卡 → CSS 变量注入 |
| `public/university-photos.json`（填充） | 白名单（原为 `[]`） |
| `public/university-fields.json`（可选） | 6 个前沿方向数据（也可内联） |

### F-2 修改文件

| 文件 | 改动 |
|---|---|
| `electron/main.ts` | `createMainWindow()` 加 `frame:false`；绑 maximize/unmaximize 事件 |
| `electron/preload.ts` | `V3_INVOKE_CHANNELS` +4（win:）；`V3_EVENT_CHANNELS` +1（win:maximizedChanged） |
| `electron/ipc.ts` | 新增 4 个 win handler；新增 ui-prefs 读写 handler |
| `electron/store.ts` | 复用，不改既有 Settings 逻辑 |
| `src/App.tsx` | 标题栏重写（motto + WindowControls）；右栏固定通信前沿；hero 传 quote；挂件透明度注入 |
| `src/components/v3/UniversityHeroCard.tsx` | 新增 `.hero-motto` 块 |
| `src/components/v3/TimetableGrid.tsx` | 等行高 + 整表点击开浮层 |
| `src/components/SettingsView.tsx` | 全量重写（左导航 + 三页签） |
| `src/components/v3/UniversityLibrarySettings.tsx` | 并入设置页院校库 tab（含 pin-bar / chips / 筛选） |
| `src/theme/v3.css` | 追加设置页全部 `.set-*` / `.hero-motto` / `.field-*`；改 `.tt` 等行高；**删 `.nx-*`** |
| `src/theme/glass.css` | 滑块改为可覆写（值来源 UiPrefs） |
| `src/theme/brand.ts` | `applyBrandTheme()` 支持 fixed 模式 |
| `src/ipc.ts` | 追加 win:* 与 uiPrefs 类型化封装 |

### F-3 删除文件 / 代码

| 目标 | 说明 |
|---|---|
| `src/components/v3/NextUniversityCard.tsx`（62 行） | 整文件删除（OpQ2：只删 UI） |
| `v3.css` `.nx-*`（372-391, 481-491） | 随组件删除（OpQ5） |
| `src/types.ts` `TodayUniversity.next/nextBrand`（396-398） | **保留**（测试零改动） |
| `electron/*` 的 `pickForDate` | **保留**（服务「今日」轮换，非明日功能） |

### F-4 明确「不动」的文件（红线）

- `tests/v3-store.test.ts`（**零改动**，`:152` 的 6 字段断言必须继续绿）
- `electron/store.ts` 的 `Settings` 读写逻辑
- `src/types.ts` 的 `Settings` 接口（95-102，仍 6 字段）

---

## 附：资产打包评估（回答主理人新问题）

**问**：`assets/` 下 9 张清华实景图能否本地打包作为离线兜底？混合方案优先级？

**事实**：
- 9 张图共约 **11.7 MB**（`_manifest.txt` 字节数求和：1645137+783180+1401665+1849379+681632+2384245+949347+803881+1444530 ≈ **11.52 MB**）。
- `_manifest.txt` **无 license / 来源 / 版权**字段 → 无法据此判断再分发合法性。
- 设计稿 `widget-preview.html:237` 与 `settings-preview.html:860` **明确写入产品文案**：「校园图与校徽在首次显示时联网下载、保存在本机自用」「不随安装包分发第三方素材」。这说明**产品设计本身即定调：不打包为发行素材**。

**结论与推荐（优先级）**：

1. **P0（推荐，符合现有设计意图）**：**在线白名单 + 首次下载缓存**。`public/university-photos.json` 填 `PhotoWhitelistItem[]`（`{universityId, kind, sources:[{url, attribution, license}]}`，类型见 `types.ts:453-463`）；图**运行时下载到 userData 缓存**，不入安装包。断网走「纯色 + 校训」三级兜底（widget-preview 变体③）。
2. **P1（可选增强）**：把 `assets/` 9 张图**仅作为开发期/演示期本地预览素材**放进 `docs/`（**不进 `public/`、不进打包产物**），供工程师对稿用。
3. **P2（不推荐）**：直接打包进 `public/` 作为离线兜底。理由：① 11.5 MB 体积膨胀；② **无授权凭据**（`_manifest.txt` 无 license），再分发有版权风险；③ 与产品文案「不随安装包分发第三方素材」直接冲突。

**若要打包必须先解决**：补齐 9 张图的来源与授权（谁拍的/来自哪个官网/授权范围），否则**不建议**纳入发行包。

---

## 附：实施顺序（依赖）

```
T01 基础设施（preload/ipc win:* + frame:false + uiPrefs 读写）
      │
      ├─► T02 标题栏（WindowControls + motto + drag/no-drag）   ← 依赖 T01
      ├─► T03 设置页（UiPrefs 落地 + 三页签）                    ← 依赖 T01
      │        └─► T04 主题/滑块注入（glass 变量 + fixed 色卡）  ← 依赖 T03
      ├─► T05 课表（等行高 + TimetableZoomDialog）               ← 依赖 T01
      └─► T06 右栏（删明日院校 + 通信前沿 + hero 白字格言）       ← 依赖 T01
```

> 注意：T02/T03/T05/T06 相互独立，**只依赖 T01**，可并行。
