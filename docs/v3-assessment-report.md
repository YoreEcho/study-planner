# V3 改造 · 技术方案评估报告

> 作者：软件架构师（software-architect-3）
> 范围：**只做技术评估与方案设计，未修改任何业务代码**
> 代码基线：`D:/ForeEcho/WorkBuddy/2026-09-29-16-41-32/study-planner/`
> 测试基线：**27 个测试文件 / 381 个测试用例，全绿**（`vitest-out.txt` 第 49-50 行）

---

## TL;DR

**结论：7 项需求全部可做，无硬阻塞。但存在 1 个必须先由 team lead 澄清的「输入缺失」和 2 个必须先拍板的设计决策。**

- ✅ **测试红线不冲突**：`Settings` 接口**不需要**新增任何字段。项目已有一条**明文硬约束 C1**（`tests/v3-store.test.ts:3` 注释、`electron/store.ts:36` 注释）：「所有新配置一律走独立 JSON，绝不进 settings.json」，并且已有成熟先例 `university-brand-overrides.json`。新增的 6+ 个外观设置项应走**新建独立文件 `ui-prefs.json`**，零测试改动。
- ⛔ **输入缺失（需你决策）**：`docs/v3-preview/` 目录**根本不存在**。需求 2 引用的 `main-preview.html`、需求 4 引用的 `settings-preview.html` 在项目里找不到（已递归搜索 `docs/`、`public/`、全库 `*preview*`，均无）。**需要你提供这两个文件，或明确放弃「严格照稿还原」。**
- ⚠️ **决策点 1**：需求 6 删「明日院校」——建议**只删 UI + `TodayUniversity.next/nextBrand` 字段，保留 `pickForDate` 底层函数**（它同时服务今日轮换）。但删 `next` 字段会连带改动 `v3-university-service.test.ts` 的 2 个用例。
- ⚠️ **决策点 2**：需求 5 课表等高——推荐 **`display:grid` + `grid-template-rows: repeat(5,1fr)`** 而非 `table-layout:fixed`，理由见 §C。

**阻塞性判定：软阻塞（等你补 2 个预览 HTML）**。其余全部可立即开工。

---

## 一、测试红线评估（最高优先级）★

### 1.1 `Settings` 接口的全部字段（`src/types.ts:95-102`）

```ts
export interface Settings {
  remindAdvanceMinutes: number   // 默认 10
  soundEnabled: boolean          // 默认 true
  soundId: SoundId               // 默认 'ding'
  trayEnabled: boolean           // 默认 true
  periodTimes: PeriodMapping[]   // 默认 5 行
  theme: ThemeSettings           // V2：主题（整体读写）
}
```

**恰好 6 个字段**。其中 `theme` 是一个可嵌套扩展的子接口（`src/types.ts:87-94`）：

```ts
export interface ThemeSettings {
  bgType: 'gradient' | 'image'
  gradientId: GradientId
  customBgPath?: string
  customBgDark: boolean
  motto: string
  logoPath?: string
}
```

### 1.2 断言的**确切代码**（`tests/v3-store.test.ts:152-159`）

```ts
describe('v3-store 硬约束 C1：Settings 契约未被污染', () => {
  it('settings 读写仍只有既有的 6 个字段', () => {
    const s = store.readSettings()
    expect(Object.keys(s).sort()).toEqual(
      ['periodTimes', 'remindAdvanceMinutes', 'soundEnabled', 'soundId', 'theme', 'trayEnabled'].sort()
    )
  })
})
```

- 断言口径：`Object.keys(readSettings())` **顶层键集合必须严格等于这 6 个**（`toEqual` 是深比较，多一个键少一个键都会红）。
- ⚠️ **关键细节**：只校验**顶层键**，**不校验 `theme` 内部的键**。所以「往 `theme` 里塞字段」在技术上能过这条断言——**但这是错的**，见下。

### 1.3 设置持久化实现

- 读：`electron/store.ts:468-487` `StoreService.readSettings()` —— 逐字段兜底合并，**白名单式**（只读它认识的 6 个键，其余丢弃）。
- 写：`electron/store.ts:488-490` `writeSettings()` —— 原子写（`.tmp` + `renameSync`，见 `store.ts:252-268`）。
- 写入路径：`electron/ipc.ts:279-299` `handle('settings:set')` —— **浅合并 + 白名单**：只接受 `remindAdvanceMinutes / soundEnabled / soundId / trayEnabled / periodTimes / theme` 六个键，`theme` 整体替换经 `normalizeTheme`。
- 落盘文件：`userData/data/settings.json`（`store.ts:305-307`）。

### 1.4 关键判断：**必须走独立持久化通道**，不要扩充 `Settings`

**推荐方案：新建第 9 个独立 JSON —— `ui-prefs.json`（外观/界面偏好），复用现有「覆盖层」模式。**

理由（按重要性排序）：

1. **项目已有明文硬约束 C1**，不是我的推断，而是代码里的成文规则：
   - `tests/v3-store.test.ts:3`：「硬约束 C1 落点：所有新配置一律走独立 JSON，绝不进 settings.json」
   - `electron/store.ts:36`：「V3 · 院校 / 学期独立 JSON（硬约束 C1：绝不进 settings.json）」
   - `src/types.ts:236-238`：`UniversityBrandOverride` 注释「存储于 userData/data/university-brand-overrides.json（独立覆盖层，绝不写入 universities.json）」
2. **有可直接照抄的先例**：`university-brand-overrides.json` 就是「独立覆盖层」的完整实现（`store.ts:379-420` `readBrandOverrides / writeBrandOverride / clearBrandOverride` + `normalizeBrandOverrides` 脏数据兜底），新增 `ui-prefs.json` 可 1:1 复刻这套写法（原子写、归一化、缺失即返回默认）。
3. **零测试改动**：新建独立文件不触碰 `settings.json`，`v3-store.test.ts:152` 的 6 字段断言**原样通过**。
4. **为什么「塞进 `theme` 子对象」虽然能过断言但不可取**：
   - 语义错位——「挂件透明度 / 毛玻璃模糊」不是「主题背景」概念，塞进 `theme` 污染 V2 既有契约；
   - `settings:set` 的 `theme` 是**整体替换**语义（`ipc.ts:295`），渲染层必须「先读全量 → 前端 merge → 整传」，新增字段后每次保存都要把 10+ 字段的完整对象传回去，易出漏字段 bug；
   - `normalizeTheme`（`store.ts:231-241`）是**固定字段白名单**，新字段会被静默丢弃，还是得改它；
   - 违背 C1 的精神（C1 的用意就是「别再让 settings.json 膨胀」）。

**`ui-prefs.json` 数据结构建议：**

```ts
// src/types.ts 新增（放在 V3 段）
export type ThemeColorMode = 'followBrand' | 'fixed'

/** 界面外观偏好：独立 JSON（userData/data/ui-prefs.json），绝不进 settings.json */
export interface UiPrefs {
  version: number
  /** 主题配色来源：跟随今日院校 / 固定色 */
  colorMode: ThemeColorMode
  /** colorMode='fixed' 时生效，主色 #RRGGBB */
  fixedColor: string | null
  /** 卡片不透明度 0.3~1 */
  cardAlpha: number
  /** 毛玻璃模糊强度 px 0~40 */
  blurPx: number
  /** 背景图遮罩深度 0~1 */
  maskDepth: number
  /** 挂件（hero 上格言等）透明度 0.3~1 */
  widgetAlpha: number
  /** 背景图开关 */
  bgImageEnabled: boolean
  /** 自定义背景图绝对路径（userData/theme/ 内），复用 V2 的 themeimg:// 协议 */
  customBgPath: string | null
}
```

- 存取：`StoreService.readUiPrefs()` / `writeUiPrefs(prefs)`，路径 `userData/data/ui-prefs.json`。
- 归一化：`normalizeUiPrefs(raw)`，逐字段 clamp（数值越界回默认、枚举非法回默认、路径空串→null），照抄 `normalizeUniversityState` 的写法。
- IPC：新增 `ui:getPrefs` / `ui:setPrefs` 两个通道（加入 `V3_INVOKE_CHANNELS`，见 §B.2 的通道追加规则）。

### 1.5 其他受「Settings 红线」波及的测试面（需保持原样）

- `tests/qa/storeConflict.qa.test.ts:93-119`：`settings.json` 首启默认写回 + `remindAdvanceMinutes` 取整/钳负 —— **不受影响**（我们不动 settings 结构）。
- `tests/qa/qa-v2-ipc.test.ts:58-70`：断言 `INVOKE_CHANNELS` **恰好 25 项**、`EVENT_CHANNELS` 恰好 3 项。
  - ⚠️ **这条是冻结契约**（`electron/preload.ts:10-12` 注释也明确写了「既有 25 项为冻结契约，禁止增删」）。
  - **新增通道必须加到 `V3_INVOKE_CHANNELS` / `V3_EVENT_CHANNELS` 数组**（`preload.ts:42-64`），**绝不能动 `INVOKE_CHANNELS` / `EVENT_CHANNELS`**。该测试按名字解析这两个常量数组，加在 V3 数组里不会触发断言。✅

### 1.6 测试基线汇总

| 指标 | 数值 | 证据 |
|---|---|---|
| 测试文件数 | **27** | `vitest-out.txt:49` |
| 测试用例数 | **381** | `vitest-out.txt:50` |
| 全绿基线 | ✅ 27 passed / 381 passed | 同上 |
| 与本次改造直接冲突的测试 | **2 处** | `v3-store.test.ts:152`（不需改，因走独立 JSON）；`v3-university-service.test.ts:167-187`（删 `next` 字段需改） |
| 冻结契约测试 | 1 处 | `qa-v2-ipc.test.ts`（新增通道须放 V3 数组） |

---

## 二、逐需求技术方案

### 需求 1 + 2：隐藏原生标题栏 + 自绘格言标题栏（含窗口控件）

#### 2.1 三种方式的优劣对比（Windows 优先）

| 方式 | 效果 | 本项目适配性 |
|---|---|---|
| **`frame: false`** ✅ **推荐** | 完全无原生边框，整窗由渲染层自绘 | 需求 2 要「整条标题栏替换为格言」，需要**完全控制**整条 42px 区域。`titleBarOverlay` 会在右上角**强插**系统按钮，与自绘 ✕ 冲突。选它。 |
| `titleBarStyle: 'hidden'` | 隐藏标题文字但**保留**左上角系统按钮（Windows 上行为不一致，macOS 才有 traffic light） | Windows 上收益低，且不解决「标题文字」问题，不选。 |
| `titleBarOverlay: {...}` | 保留系统最小化/最大化/关闭，可配色 | 需求明确要**自绘**按钮，用它会双份按钮，不选。 |

**决策：`electron/main.ts:89` 的 `BrowserWindow` 配置加 `frame: false`。** 同时可移除 `title: '学习计划助手'`（`main.ts:95`）——无原生栏后 `title` 仅影响任务栏悬浮提示，可保留亦可删，建议保留（无害）。

#### 2.2 现有 IPC 契约报告（`electron/preload.ts`）

- 暴露方式：`contextBridge.exposeInMainWorld('api', api)`（`preload.ts:94`），`window.api` 只有 2 个方法：
  - `invoke(channel, ...args)`（白名单校验，`preload.ts:75-80`）
  - `on(channel, callback)`（返回取消订阅函数，`preload.ts:82-91`）
- **R→M invoke 白名单**：`INVOKE_CHANNELS`（25 项冻结，`preload.ts:13-39`）+ `V3_INVOKE_CHANNELS`（15 项，`preload.ts:42-58`）。
- **M→R 事件白名单**：`EVENT_CHANNELS`（3 项冻结：`reminder:show` / `app:activateEntry` / `ocr:progress`）+ `V3_EVENT_CHANNELS`（1 项：`uni:updated`）。
- ⚠️ **注意**：`window:minimize` 等窗口控制通道**属于 R→M 事件（渲染层主动触发）**，不是 M→R。因此 `win:minimize / win:toggleMaximize / win:close`（invoke）要加进 **`V3_INVOKE_CHANNELS`**；而「最大化状态变化」是从主进程推给渲染层的 **M→R**，要加进 **`V3_EVENT_CHANNELS`**（新增 `win:maximizedChanged`）。

#### 2.3 新增 IPC 通道设计

**Invoke（渲染层 → 主进程，加进 `V3_INVOKE_CHANNELS`）：**

| 通道 | 入参 | 返回 | 主进程实现 |
|---|---|---|---|
| `win:minimize` | — | `void` | `getMainWindow()?.minimize()` |
| `win:toggleMaximize` | — | `boolean`（切换后是否最大化） | `win.isMaximized() ? win.unmaximize() : win.maximize()`，返回新状态 |
| `win:close` | — | `void` | `getMainWindow()?.close()` ← **关键**：走 `close` 才会触发托盘最小化拦截（见 §B.5） |
| `win:isMaximized` | — | `boolean` | `win?.isMaximized() ?? false`（首帧对齐用） |
| `win:getPrefs` / `win:setPrefs` | 见 §一 | `UiPrefs` | 见 §一 |

**Event（主进程 → 渲染层，加进 `V3_EVENT_CHANNELS`）：**

| 通道 | payload | 触发时机 |
|---|---|---|
| `win:maximizedChanged` | `{ maximized: boolean }` | `win.on('maximize')` → `send({maximized:true})`；`win.on('unmaximize')` → `send({maximized:false})` |

渲染侧封装（`src/ipc.ts` 追加，照现有 `invokeTyped` 风格）：
```ts
export const winMinimize = () => invokeTyped<void>('win:minimize')
export const winToggleMaximize = () => invokeTyped<boolean>('win:toggleMaximize')
export const winClose = () => invokeTyped<void>('win:close')
export const winIsMaximized = () => invokeTyped<boolean>('win:isMaximized')
export function onWinMaximizedChanged(cb: (e: {maximized:boolean}) => void): () => void {
  return api().on('win:maximizedChanged', (p) => cb(p as {maximized:boolean}))
}
```

#### 2.4 状态同步机制（最大化 ⇄ 还原图标）

- **首帧**：组件挂载时 `useEffect` 调 `winIsMaximized()` 对齐一次（避免「主进程已最大化但图标还是还原态」）。
- **变化**：订阅 `onWinMaximizedChanged`，「最大化/还原」按钮图标根据 `maximized` state 切换（`CropSquareIcon` ⇄ `FilterNoneIcon`，或 `MaximizeIcon` ⇄ `RestoreIcon`）。返回清理函数。
- **兜底**：`win:toggleMaximize` 的返回值也可直接用于乐观更新（主进程是唯一事实源，以它的返回值为准）。

#### 2.5 CSP / 拖拽区 / CSS 结合（**关键可用性**）

`frame:false` 后窗口失去原生拖拽区，必须显式声明 `-webkit-app-region`：

- **标题栏容器 `.v3-titlebar`（`v3.css:158`）**：加 `-webkit-app-region: drag;`（整条可拖）。
- **按钮区禁用拖拽**：
  - 现有 `.tb-btn`（`v3.css:177`，功能图标位）加 `-webkit-app-region: no-drag;`
  - 新增的窗口控件 `.tb-win-btn`（自绘 ─ □ ✕）加 `no-drag`
  - 「换一条」`.qswap` 按钮加 `no-drag`
- **注意**：`-webkit-app-region` 有继承陷阱——子元素默认继承父的 `drag`，**所有可点击元素必须显式 `no-drag`**，否则点不动。建议直接写成规则：`.v3-titlebar button, .v3-titlebar .tb-right > * { -webkit-app-region: no-drag; }`。
- 现有标题栏是 `<Box className="v3-titlebar">`（`App.tsx:258`）内含 `SchoolIcon` + `.app-name` + `.tb-right`（两个 `IconButton`）。改造后：`.app-name` 区替换为 `.tb-motto`（格言+出处+换一条），`.tb-right` 里在原有「时间表编辑/设置」右侧**追加三个自绘窗口按钮**（中间用一条 1px 分隔线分组）。

#### 2.6 提醒小窗参考（`createReminderWindow()`，`main.ts:137-173`）

它做了什么，可参考的点：
- `frame: false`（`main.ts:142`）+ `resizable:false` + `skipTaskbar:true` + `alwaysOnTop:true` + `focusable:false`（不抢焦点）。
- `win.on('close')` 拦截：非 quitting 时 `e.preventDefault()` + `win.hide()`（`main.ts:165-170`）—— **只隐藏不销毁**。
- **可复用结论**：小窗已证明「`frame:false` + 自定义渲染 + close 拦截」这套在本项目能正常工作；主窗口照抄这个模式即可。

#### 2.7 ⚠️ 风险：关闭 → 最小化到托盘，以及托盘「退出」必须仍能真退出

现有逻辑（`electron/main.ts:118-127`）：
```ts
win.on('close', (e) => {
  if (!quitting) {
    const settings = store?.readSettings()
    if (settings?.trayEnabled !== false) {
      e.preventDefault()
      win.hide()
      return
    }
  }
})
```
托盘菜单「退出」（`main.ts:208`）：`{ label: '退出', click: () => { quitting = true; app.quit() } }`。

**必须注意的三点：**

1. **自绘 ✕ 必须调 `win.close()`（走 `win.on('close')` 拦截链），绝不能调 `win.destroy()` 或 `app.quit()`**。
   - 走 `close()` → `trayEnabled=true` 时被 `preventDefault` 拦下 → `hide()` → 进托盘（**正确**）。
   - 走 `destroy()` → 绕过拦截 → 窗口销毁但进程可能残留（无托盘时会进 `window-all-closed`，行为分叉）。
   - 走 `app.quit()` → 直接退出，**破坏「关闭＝最小化到托盘」的产品行为**。
   - 所以 IPC `win:close` 的主进程实现**必须**是 `getMainWindow()?.close()`。

2. **托盘「退出」路径**：`quitting = true` 后 `app.quit()` → 触发 `before-quit`（`main.ts:339-344`，此时 `quitting` 已 true）→ `win.on('close')` 判断 `!quitting` 为 false → **不拦截 → 真正退出**。✅ **该路径不经过 IPC，自绘按钮改不到它，天然安全。**
   - **但**：`win:close` handler 里**不要**去改 `quitting` 变量（`quitting` 在 `main.ts` 模块作用域，`ipc.ts` 拿不到）。保持 `quitting` 只由 `before-quit` 和托盘「退出」控制即可。

3. **最小化 vs 关闭的语义要分离**：自绘 ─ 按钮 → `win:minimize` → `win.minimize()`（进任务栏，非托盘）；自绘 ✕ → `win:close()` → `hide()`（进托盘）。**不要混用**。
   - 另注：`trayEnabled=false` 时，`close()` 不拦截 → 走 `window-all-closed`（`main.ts:346-354`）→ `quitting=true; app.quit()` → 正常退出。✅ 逻辑自洽。

---

### 需求 3：左栏格言上移为背景图上的白字行书

**现状**：左栏底部「💬 每日格言」卡（`App.tsx:333-357`），内嵌 `QuoteCard`（`src/components/QuoteCard.tsx`）。视觉走 `.quote` 体系（`v3.css:311-327` + `501-505`），正文 `.quote .txt` 15.5px 衬线、署名 `.by`。

**改法（推荐方案 A：移到 hero 之上）**：
- 需求原文给了两个选项（「课程表上方」**或**「背景图之上」）。既然标题栏已经是格言、这里也要「白字 + 毛笔感 + 醒目」，**叠在 hero 背景图上**最能体现「白字行书」，且能复用 `.hero-mask` 的暗色遮罩保证可读性。
- 在 `UniversityHeroCard`（`src/components/v3/UniversityHeroCard.tsx`）的 `.hero-foot`（`v3.css:455`）上方，或 `.hero-inner` 内新增一块 `.hero-motto` 区域，渲染 `displayQuote`。
- ⚠️ **数据流问题**：`displayQuote` / `handleNextQuote` / `handleToggleFavorite` 都在 `App.tsx`（第 177-219 行）。`UniversityHeroCard` 目前只收 `today` / `onRefreshImage`。需要**把格言相关 props 下传给 hero**（新增 `quote / onNextQuote / onToggleFavorite / isFavorite` 四个 props），或在 hero 内独立取格言。推荐**下传 props**（保持 App 是唯一格言状态源，避免两处 state 分叉）。
- **字体**：`v3.css` 已有 `--font-serif: "Songti SC","SimSun","Noto Serif SC",Georgia,serif`（`v3.css:51`）。「行书/楷体」Windows 优先要加：`"KaiTi"`（楷体，Windows 自带）、`"STKaiti"`（macOS 楷体）。建议新增变量 `--font-brush: "STKaiti","KaiTi","Kaiti SC","Songti SC",serif;`，字重 `font-weight:700`+（楷体过粗会糊，建议 600 并配 `text-shadow` 提可读性）。
- **视觉**：`color:#fff`、`text-shadow: 0 2px 12px rgba(0,0,0,.45)`、字号 20-24px、`letter-spacing:1px`。

**方案 B（移到课程表上方）**：在 `.col-left` 内、`card.sched`（`App.tsx:290`）**之前**插入格言卡。好处是不挤占 hero、不动 hero 组件；坏处是「白字在背景图上」的诉求落空（卡是白底，看不到背景图）。**如果坚持「白字毛笔感」，必须选方案 A。**

⚠️ 需求 3 与需求 4 联动：hero 上的格言透明度受新增 `--ui-widget-alpha` 控制（见 §E）。

---

### 需求 4：设置页完全重构

**现状**：`src/components/SettingsView.tsx`（775 行）是**纵向堆叠 Card**：提醒 → 节次映射 → 外观 → 格言收藏 → 数据 → `UniversityLibrarySettings` → `TermSettingsPanel`。

**目标结构**（按需求 4）：左侧导航（外观 / 院校库 / 常规）+ 右侧分页 + 底部状态栏。

**改法**：
1. **容器改造**：`SettingsView` 改为**两栏布局**（左导航 160-180px 固定宽 + 右侧 flex 内容区），沿用 `v3.css` 的类名体系（新增 `.settings-*` 一组类）。可继续用 MUI `Dialog` 承载（`App.tsx:436-444` 不变）。
2. **分页拆组件**（避免单文件过大）：
   - `src/components/v3/settings/AppearancePane.tsx`（外观）：主题配色（跟随今日院校 / 固定色）+ 实时预览 + 4 个滑杆 + 背景图开关/上传/恢复默认。
   - `src/components/v3/settings/UniversityPane.tsx`（院校库）：**复用现有 `UniversityLibrarySettings`** + 顶部加搜索框 + 筛选 chips。**不要重写表格**——现有组件已实现 7 列全逻辑（学科评估/软科/QS/配色手填/轮播/设为当前）。只需在它外层包一个「搜索 + chips」过滤层（按 `name/enName/location/disciplineLevel/inRotation` 过滤后再传入 `universities`）。
   - `src/components/v3/settings/GeneralPane.tsx`（常规）：启动与常驻（`trayEnabled` + `autoLaunch`）/ 院校数据更新（QS 刷新提示 + 导入按钮）/ 提醒（`remindAdvanceMinutes` + `soundEnabled` + `soundId` + 试听）。**节次映射**建议归入「常规」或独立折叠区（现有 `periodTimes` 编辑逻辑直接搬迁，`SettingsView.tsx:306-366`）。
   - `src/components/v3/settings/SettingsNav.tsx` + `SettingsStatusBar.tsx`（底部状态栏：显示存储路径 / 版本 / 「打开数据目录」）。
   - **滑杆控件**：MUI `Slider`（`@mui/material` 已装，`package.json:24`）。⚠️ 项目现有 UI 混用 MUI 组件 + 原生 `<button className="btn">`（见 `App.tsx:305`）。滑杆建议用 MUI `Slider`（原生 `<input type=range>` 样式难统一）。
3. **外观项 → `ui-prefs.json`**（走 §一的独立通道，**不进 settings.json**）。
4. **主题配色「跟随今日院校 / 固定色」**：`colorMode='fixed'` 时，用 `fixedColor` 覆盖 `applyBrandTheme` 的入参（`src/theme/brand.ts:34`）。改法：`App.tsx:147-149` 的 `applyBrandTheme(todayUni.brand)` 改为 `applyBrandTheme(resolveEffectiveBrand(todayUni.brand, uiPrefs))`——`fixed` 时用单色派生出一个 `ResolvedBrand`（可直接复用 `src/lib/brand.ts` 的 `resolveBrand` 逻辑，传一个 `{primary:fixedColor,...}`）。

⚠️ **本需求的还原精度依赖 `settings-preview.html`**（缺失，见 TL;DR）。若最终拿不到稿，需你给出「三页各自具体放哪些控件」的清单，否则只能按本报告的推测结构实现。

---

### 需求 5：课程表严格等高 + 点击放大浮层（含周次切换）

#### 5.1 现状 DOM 结构（`src/components/v3/TimetableGrid.tsx`）

```
div.tt-wrap
└─ table.tt                (5 行 × 7 列 + 时间列；border-collapse:separate)
   ├─ thead > tr > th.th-time + th.today?(7 个星期)
   └─ tbody > tr × 5
      ├─ td.td-time        (节次标签 + 起止时间)
      └─ td × 7
         └─ div.slot.a|.b|.c(.today-cell)?   ← 每格可能 0..N 个 slot
    div.tt-note            (学期脚注)
```
档位：`fnv1a(courseName) % 3` → `a`/`b`/`c`（`TimetableGrid.tsx:104-105`）。

#### 5.2 决定行高的关键 CSS（`src/theme/v3.css:329-370`）

```css
.tt { width:100%; border-collapse:separate; border-spacing:3px; }
.tt td { vertical-align: top; }                       /* ← 行高由内容撑 */
.tt .td-time { padding-top:6px; }
.tt .slot { min-height:46px; ... }                    /* ← 有课的格 ≥46px，空格 0 */
```
**行高不等的根因**：`.tt td { vertical-align:top }` + `.slot{min-height:46px}` —— 有课的 `<td>` 被 46px 的 slot 撑高，空 `<td>` 只有 `border-spacing`，于是「有课行高 > 无课行高」。这是 `<table>` 语义的固有行为，靠 padding 补不齐。

#### 5.3 方案对比

| 方案 | 做法 | 评价 |
|---|---|---|
| A. `table-layout:fixed` + `height:100%` | `table{table-layout:fixed;height:100%}` + `tr{height:20%}` | `<table>` 的 `tr` 高度在浏览器里**只是建议值**，仍会被内容撑破；`height:100%` 需父级有确定高度且 `tbody` 传递链易断。**不推荐**。 |
| **B. `display:grid` + `grid-template-rows: repeat(5,1fr)`** ✅ **推荐** | 容器改 `display:grid; grid-template-columns: 52px repeat(7,1fr); grid-template-rows: auto repeat(5,1fr)` | **一行一列严格等分**，与内容无关；`fr` 精确填满；空/满格视觉一致。 |

**推荐 B，理由：**
- 需求要「所有节次行固定等高 + 填满可用空间」，`fr` 是唯一能同时满足「绝对等分」+「响应式填满」的机制；`<table>` 做不到。
- **对现有样式的影响评估**：
  - ✅ `.slot.a/.b/.c` 配色（`v3.css:354-359`）：**不受影响**——它们作用在 slot 自身，与父是 table 还是 grid 无关。
  - ✅ `.today-cell` 高亮（`v3.css:360`，`border-color:var(--brand)`）：**不受影响**。
  - ✅ `th.today::after`（`v3.css:337-338`）：若把表头也改成 grid 项，需保留 `::after`；建议表头**仍用 `<table>`/或用 grid 的 header 行**并保留类名。
  - ⚠️ `.tt { border-spacing:3px }`：grid 无此概念，改用 `gap:3px`。
  - ⚠️ `.tt td { vertical-align:top }`：改 `align-self:start` 或 `align-items:start`。
  - ⚠️ 每格多课（0..N slots）：grid 单元内改为 `display:flex; flex-direction:column; gap:2px` + `overflow:auto`，避免 3 门课时撑破等高行。

**改造建议**：**新增一套 `.tt-grid` 类**（保留旧 `.tt` 类以便回退 / 减少 diff 风险），TimetableGrid 结构改为：
```
div.tt-grid-wrap
 └─ div.tt-grid (grid)
     ├─ div.tt-head (8 个表头单元)  ← row 1: auto
     └─ 5 × (div.td-time + 7 × div.tt-cell)  ← rows 2-6: 1fr
```
表头行高 `auto`、5 个节次行 `1fr`，容器 `height:100%`（父 `.card-bd` 需 `display:flex` 且 TimetableGrid 根节点 `flex:1; min-height:0`；`App.tsx:313` 的 `.card-bd scroll` 已 `flex:1; overflow:auto`，需把 `overflow:auto` 改为 `overflow:hidden` 或让 grid 自适应，避免出现滚动条破坏「填满」）。

#### 5.4 放大浮层（Dialog + 周次切换）

- **入口**：给整个课表容器绑 `onClick`（或用一层透明 overlay）弹出 MUI `Dialog`（`fullWidth maxWidth="xl"`）。⚠️ 需与格内点击区分——建议**只在容器空白/整体点击**触发，避免与未来 slot 交互冲突。
- **内容**：放大版课表（同一 `TimetableGrid` 传 `scale` 变体，或新组件 `TimetableZoomDialog.tsx` 复用列/行构建逻辑）。
- **周次切换**：`src/lib/termWeek.ts:124-127` 的 `weekInRange(week, range)` + `resolveWeekRange(weeksRaw, totalWeeks)`——**筛选工具函数已就绪**。

#### 5.5 周次信息存储方式（**关键结论**）

- `CourseEntry`（`src/types.ts:41-53`）**没有** `weeks: number[]`，**也没有** `weekRange`/`oddEven` 结构化字段，**只有** `weeksRaw?: string`（周次原文）。
- 这是硬约束 C2（`src/types.ts:442` 注释）：「周次范围解释结果（渲染层现算，不落盘 CourseEntry）」。
- **现成工具函数都在 `src/lib/termWeek.ts`**：
  - `resolveWeekRange(weeksRaw, totalWeeks) → { start, end, unsupported, raw }`（`termWeek.ts:86-121`），已处理单双周/枚举/范围/单周数字。
  - `weekInRange(week, range) → boolean`（`termWeek.ts:124-127`），`unsupported` 一律返回 true。
- **结论**：放大浮层的「周次切换」**很好做**——有周次开关 state（1..totalWeeks）→ 用 `weekInRange` 过滤 `courses` → 传入 `TimetableGrid`。日期/周次换算用 `currentTermWeek`（`termWeek.ts:42`）。**无需任何新数据结构、无需落盘。**

---

### 需求 6：移除「明日院校」

#### 依赖排查清单（穷尽搜索结果）

| 位置 | 内容 | 处理建议 |
|---|---|---|
| `src/components/v3/NextUniversityCard.tsx` | 整文件（62 行） | ✅ **删除**。仅被 `App.tsx:398` 引用（grep 确认）。 |
| `src/App.tsx:66` | `import NextUniversityCard` | ✅ 删除 import |
| `src/App.tsx:96` | `const [rightPane, setRightPane] = useState<'uni'|'field'>('uni')` | ✅ 删除 |
| `src/App.tsx:378-403` | 右栏分段卡 JSX（含 `SegmentedControl`、`rightPane === 'uni'` 分支） | ✅ 改写为「常驻 📡 通信领域前沿方向」卡（保留 `FieldDirectionCard`） |
| `src/App.tsx:398` | `<NextUniversityCard next={todayUni?.next} nextBrand={todayUni?.nextBrand} />` | ✅ 删除 |
| `src/App.tsx:382/387/393` | `rightPane` 文案/选项/副标题 | ✅ 删除，改为单一标题 |
| `src/types.ts:396-398` | `TodayUniversity.next / nextBrand` 字段 | ⚠️ **见下方决策** |
| `electron/universityService.ts:233-234, 246-247` | `const next = pickForDate(addDays(today,1), pool)` + 返回值 `next/nextBrand` | ⚠️ **见下方决策** |
| `src/ipc.ts:109` | 注释「明日院校一次算完」 | 文档性注释，可顺手改 |
| `electron/universityService.ts:3` | 文件头注释含「明日院校」 | 同上 |
| `src/theme/v3.css:372-389, 481-491` | `.nx-thumb` / `.nx-card` / `.nx-row` 等（**T04 占位结构，也用于其他？**） | ⚠️ 见下 |

#### ⚠️ 关键建议：**底层计算逻辑不要一起删**（过度删除风险）

- `pickForDate`（`universityService.ts`）**不只服务「明日」**——它同时是**今日轮换**的核心（`universityService.ts:227` `pickForDate(today, pool)`）。**绝不能删。**
- 计算「明日」只多了一行 `pickForDate(addDays(today,1), pool)`，**成本可忽略**。**建议保留该行 + 保留 `next/nextBrand` 字段**，仅删 UI。
  - **理由**：① 无性能顾虑；② 保留字段则 **`v3-university-service.test.ts` 零改动**；③ 未来若想恢复功能，零成本。
  - **但**：这与「移除功能」的彻底性有冲突。若团队要求「代码里不留死代码」，则需连带删字段，代价见下。
- **持久化状态**：明日院校**不依赖任何持久化状态**（纯日期哈希），`UniversityState`（`types.ts:355-366`）里**没有**轮换记录字段。所以「要不要删持久化状态」→ **不涉及**，无需处理。✅

#### 测试影响（若选择「连字段一起删」）

- `tests/v3-university-service.test.ts:167-187` → `describe('v3-uni 明日院校')` 下 **2 个用例**必须同步删/改：
  - 第 168 行 `'明日院校 = 按明日日期哈希轮换，不受 pin 影响'`
  - 第 178 行 `'pin 与否不改变明日院校结果'`
- 若**保留字段**（推荐）→ 该测试**原样通过**，零改动。
- `tests/v3-university-service.test.ts:2` 的头部注释也提到「明日院校」，属文字，不影响断言。

#### CSS 处理
`.nx-*` 类（`v3.css:372-391, 481-491`）**仅服务于 `NextUniversityCard`**（grep 确认无其他引用）。可删，也可留着（无害）。建议**随组件一起删**，保持整洁。⚠️ 但 `.nx-thumb` 的注释写「T04 占位结构，沿用」——若其他开发可能复用，请 team lead 确认。

---

### 需求 7：补全院校图片白名单

- 现状：`public/university-photos.json` = `[]`（空数组，1 行）。
- 类型定义已就绪：`PhotoWhitelistItem`（`src/types.ts:459-463`）：`{ universityId, kind:'photo'|'emblem', sources: PhotoSource[] }`，`PhotoSource = { url, attribution, license }`（`types.ts:453-457`）。
- 消费方：`electron/universityImage.ts`（`ensureImage`）+ `public/universities.json` 的 20 所院校 id。
- **代码侧需要改什么**：**理论上零改动**——只要 JSON 结构符合 `PhotoWhitelistItem[]`，`ensureImage` 即可读取并下载（走 `themeimg://` 协议 + `uni-cache/`）。**风险点**：
  - `universityId` 必须与 `universities.json` 的 `id` 严格一致，否则白名单命中不了；
  - `url` 必须是 https 且可直连（CSP 只放行 `themeimg://`，下载在主进程 `net.fetch`，不受 CSP 限制）；
  - 图片下载后 `absPath` 落在 `userData/uni-cache/`，由 `themeimg://local?path=` 加载（`main.ts:73-79`）。
- **需数据调研方保证**：每个 `universityId` 至少 1 个 `photo` 源；`attribution`/`license` 非空（否则 `.credit` 署名空白，且可能有版权风险）。
- ✅ 这部分**无测试覆盖**（无断言白名单内容），补数据零测试风险。（另：`electron/universityImage.ts` 我未逐行细读，建议实现前由工程师复核其读取路径与容错。）

---

## 三、文件改动清单

| 文件路径 | 改动类型 | 改动概述 |
|---|---|---|
| `electron/main.ts` | 修改 | `createMainWindow` 加 `frame:false`；新增 `maximize`/`unmaximize` 监听 → `webContents.send('win:maximizedChanged')` |
| `electron/preload.ts` | 修改 | `V3_INVOKE_CHANNELS` 追加 `win:minimize/toggleMaximize/close/isMaximized/ui:getPrefs/ui:setPrefs`；`V3_EVENT_CHANNELS` 追加 `win:maximizedChanged`（**不动冻结数组**） |
| `electron/ipc.ts` | 修改 | 新增 win 控制 handle 5 个 + ui-prefs handle 2 个；`win:close` 必须调 `win.close()` |
| `electron/store.ts` | 修改 | 新增 `readUiPrefs/writeUiPrefs/normalizeUiPrefs` + 路径 `ui-prefs.json` + `DEFAULT_UI_PREFS` |
| `electron/universityService.ts` | 修改(可选) | 视决策保留/删除 `next`/`nextBrand`（推荐保留） |
| `src/types.ts` | 修改 | 新增 `UiPrefs`/`ThemeColorMode`；视决策处理 `TodayUniversity.next/nextBrand` |
| `src/ipc.ts` | 修改 | 新增 `winMinimize/winToggleMaximize/winClose/winIsMaximized/onWinMaximizedChanged/uiGetPrefs/uiSetPrefs` 封装 |
| `src/theme/brand.ts` | 修改 | 新增 `resolveEffectiveBrand(brand, prefs)`（固定色模式）；新增注入 `--ui-*` 变量函数 `applyUiPrefs` |
| `src/theme/v3.css` | 修改 | `.v3-titlebar` 加 `-webkit-app-region`；新增 `.tb-motto/.qm/.qt/.qa/.qswap/.tb-win-btn`；新增 `.tt-grid`（等高课表）；新增 `.hero-motto`（白字行书格言）；新增 `.settings-*`（设置两栏）；新增 `--ui-card-alpha/--ui-blur/--ui-mask/--ui-widget-alpha` 及消费选择器；视决策删 `.nx-*` |
| `src/App.tsx` | 修改 | 标题栏改格言+窗口按钮；格言上移 hero；删 `rightPane`/`NextUniversityCard`，右栏常驻通信前沿；接入 `uiPrefs` state + `applyUiPrefs`；`applyBrandTheme` 改走 `resolveEffectiveBrand` |
| `src/components/v3/UniversityHeroCard.tsx` | 修改 | 新增格言 props + `.hero-motto` 渲染 |
| `src/components/v3/TimetableGrid.tsx` | 修改 | 结构改 grid；新增点击 → 放大浮层入口 |
| `src/components/v3/TimetableZoomDialog.tsx` | 新增 | 放大课表 Dialog + 周次切换（复用 `termWeek` 工具） |
| `src/components/v3/WindowControls.tsx` | 新增 | 自绘 ─ □ ✕ + 最大化状态同步 |
| `src/components/SettingsView.tsx` | 修改 | 改两栏 + 分页路由（外壳） |
| `src/components/v3/settings/SettingsNav.tsx` | 新增 | 左侧导航 |
| `src/components/v3/settings/AppearancePane.tsx` | 新增 | 外观页（配色/滑杆/背景图） |
| `src/components/v3/settings/UniversityPane.tsx` | 新增 | 院校库页（搜索+chips 包 `UniversityLibrarySettings`） |
| `src/components/v3/settings/GeneralPane.tsx` | 新增 | 常规页（启动常驻/数据更新/提醒/节次映射） |
| `src/components/v3/settings/SettingsStatusBar.tsx` | 新增 | 底部状态栏 |
| `src/components/v3/NextUniversityCard.tsx` | 删除 | 明日院校卡片 |
| `public/university-photos.json` | 修改 | 填充真实图片白名单（数据调研方提供） |
| `tests/v3-university-service.test.ts` | 修改(可选) | **仅当选择删 `next` 字段时**，删/改第 167-187 行的 2 个用例 |
| `tests/v3-ui-prefs.test.ts` | 新增(建议) | `ui-prefs.json` 读写 + 归一化兜底测试（对齐 `v3-store.test.ts` 风格） |

---

## 四、实现顺序与依赖

```
T01 基础设施（IPC 通道 + ui-prefs store + types + brand.ts 注入函数）  ← 所有任务前置
      │  （改动：preload.ts / ipc.ts / store.ts / types.ts / src/ipc.ts / brand.ts）
      ├─→ T02 窗口改造（main.ts frame:false + WindowControls + 标题栏格言）
      │        （依赖 T01 的 win:* 通道）
      ├─→ T03 课表等高 + 放大浮层（TimetableGrid + v3.css .tt-grid + TimetableZoomDialog）
      │        （**完全独立**，仅依赖 T01 的 types）
      ├─→ T04 设置页重构（SettingsView + settings/* 4 组件 + 滑杆 CSS）
      │        （依赖 T01 的 ui:* 通道 + brand.ts）
      ├─→ T05 移除明日院校 + hero 格言上移（App.tsx + UniversityHeroCard + 删 NextUniversityCard）
      │        （**独立**，但 App.tsx 与 T02/T04 同文件 → 需串行合并）
      └─→ T06 院校图片白名单（public/university-photos.json，纯数据，**完全独立**）
```

- **可完全并行**：T03（课表）、T06（数据）——互不依赖、互不碰同一文件。
- **必须串行**：T01 是所有代码任务的前置；**T02 / T04 / T05 都要改 `App.tsx`**，需合并串行（建议同一人连续做，或 T05 最后做）。
- **建议顺序**：T01 → T02 → T04 → T05 →（T03 / T06 可全程并行）。
- **注意**：T02 / T04 / T05 共享 `v3.css`，CSS 追加需协调（建议每人只 append 自己的区块，避免冲突）。

---

## 五、风险清单

| # | 风险 | 影响 | 缓解措施 |
|---|---|---|---|
| R1 | **`docs/v3-preview/*.html` 缺失** | 需求 2/4 无法「照稿还原」，UI 结构靠猜 | **开工前必须向 team lead 索取**，或让其提供控件清单 |
| R2 | `frame:false` 后所有标题栏元素**点不动** | 窗口控件、换一条、设置按钮全失效 | 按钮区全部加 `-webkit-app-region:no-drag`；用规则一次性覆盖 |
| R3 | 自绘 ✕ 走错退出路径，**破坏「关闭→托盘」** | 用户点 ✕ 直接退进程，提醒引擎停摆 | `win:close` handler **必须** `win.close()`；严禁 `destroy()/app.quit()`；`quitting` 变量不出 `main.ts` |
| R4 | grid 改造后**多课格子撑破等高行** | 一行有多门课时行更高，回到原问题 | 单元内 `display:flex;flex-direction:column; overflow:auto`；`min-height:0` |
| R5 | 新增 IPC 通道误加入**冻结数组** | `qa-v2-ipc.test.ts` 断言 25/3 项失败 | 只改 `V3_INVOKE_CHANNELS`/`V3_EVENT_CHANNELS`；跑 `npm test` 验证 |
| R6 | 把新设置项塞进 `Settings`/`theme` | 触碰 C1 红线，`v3-store.test.ts:152` 或 `normalizeTheme` 静默丢字段 | **强制走 `ui-prefs.json`**；实现后必跑 `npm test` |
| R7 | 删 `next` 字段**顺带删 `pickForDate`** | 今日轮换彻底崩坏 | 明确：`pickForDate` 是今日轮换核心，**保留**；只删 UI |
| R8 | 主题「固定色」模式与 V2 `theme` 设置**语义打架** | 用户设了 background gradient 又被固定色覆盖 | `colorMode` 只管**品牌色**；`bgType` 只管**背景**，两者正交，UI 上分区解释 |
| R9 | `settings:set` 的 theme 整体替换语义 | 新增字段易漏传 | 坚持独立 `ui-prefs.json`，规避整体替换陷阱 |
| R10 | 白名单 `universityId` 与院校库对不上 | 图片永远下载不到，仍走渐变 | 数据侧逐条比对 `universities.json` 的 20 个 id；加一条 `photo` 兜底源 |
| R11 | 课表 grid 改造 `height:100%` 传递断链 | 高度塌陷或出滚动条 | 确保 `.card-bd`（`App.tsx:313`）→ TimetableGrid 根节点链路 `flex:1;min-height:0`；实测 5 行等高 |
| R12 | 楷体/行书字体 Windows 缺失 | 回落到宋体，毛笔感弱 | `font-family` 多级回退链（`STKaiti→KaiTi→Kaiti SC→Songti SC`）；加大字号/字重补偿 |

---

## 六、需要用户 / team lead 决策的开放问题

1. **【必答·阻塞】`docs/v3-preview/main-preview.html` 和 `settings-preview.html` 在哪里？** 目录 `docs/v3-preview/` 不存在，全库也无 `*preview*` 文件。请提供文件，或给出这两页的控件清单。
2. **【必答】需求 6 删到什么程度？**
   - (A) 只删 UI，**保留** `TodayUniversity.next/nextBrand` 字段与计算行 → **`v3-university-service.test.ts` 零改动**（推荐）；
   - (B) 连字段一起删 → 需同步改 `tests/v3-university-service.test.ts:167-187` 的 2 个用例。
   请二选一。
3. **【必答】需求 3 格言位置**：hero 之上（白字行书，推荐）vs 课程表上方（卡片底，无白字效果）？
4. **【建议】新增 `ui-prefs.json` 是否认可？** 若你坚持「设置项必须进 `settings.json`」，则必须改 `tests/v3-store.test.ts:152`——请明确授权，并说明为何可接受（本报告**不建议**，因为违背项目成文的硬约束 C1）。
5. **【建议】`.nx-*` CSS 是否随 `NextUniversityCard` 一起删？**（注释标注为「T04 占位结构」，可能计划复用）
6. **【确认】「固定色」模式下 `ui-prefs.fixedColor` 的颜色个数**：单主色自动派生（推荐）还是允许用户填主/辅两色？
7. **【确认】放大浮层的触发方式**：整表任意位置点击即弹（需求原话）vs 加一个「放大」按钮（避免与格内点击冲突）？

---

## 附：关键文件/行号索引（供工程师实现时定位）

| 用途 | 位置 |
|---|---|
| `Settings` 接口 | `src/types.ts:95-102` |
| `ThemeSettings` 接口 | `src/types.ts:87-94` |
| 红色断言（6 字段） | `tests/v3-store.test.ts:152-159` |
| 硬约束 C1 说明 | `tests/v3-store.test.ts:3`、`electron/store.ts:36` |
| `readSettings/writeSettings` | `electron/store.ts:468-490` |
| `settings:set` 白名单合并 | `electron/ipc.ts:279-299` |
| 覆盖层先例（独立 JSON） | `electron/store.ts:379-420`、`tests/v3-brand-override.test.ts` |
| IPC 白名单（冻结+V3） | `electron/preload.ts:13-68` |
| 冻结契约测试 | `tests/qa/qa-v2-ipc.test.ts:58-70` |
| `createMainWindow` | `electron/main.ts:88-134` |
| `close`→托盘拦截 | `electron/main.ts:118-127` |
| 托盘「退出」 | `electron/main.ts:208` |
| `createReminderWindow`（frameless 参考） | `electron/main.ts:137-173` |
| 标题栏 JSX | `src/App.tsx:258-281` |
| 左栏格言卡 | `src/App.tsx:333-357` |
| 右栏分段（明日院校） | `src/App.tsx:378-403` |
| `TodayUniversity.next` | `src/types.ts:396-398` |
| 明日院校计算 | `electron/universityService.ts:233-234, 246-247` |
| 明日院校测试 | `tests/v3-university-service.test.ts:167-187` |
| `CourseEntry`（weeksRaw） | `src/types.ts:41-53` |
| 周次工具函数 | `src/lib/termWeek.ts:86-127` |
| 课表组件 | `src/components/v3/TimetableGrid.tsx`（全 135 行） |
| 课表 CSS `.tt`/`.slot` | `src/theme/v3.css:329-370` |
| CSS `:root` 变量 | `src/theme/v3.css:8-58` |
| 换肤注入 | `src/theme/brand.ts:34-52` |
| 白名单类型 | `src/types.ts:453-463` |
| 白名单数据（空） | `public/university-photos.json` |
| 测试基线 | `vitest-out.txt:49-50`（27 files / 381 tests） |
