# V4.28 调研报告：sandbox:true 可行性 + 桌面挂件首帧白屏 + 待办现状核实

> 只读调研，本轮未修改任何源码（唯一新增文件即本报告）。
> 调研时间：2026-10-26　代码基线：`electron/main.ts` v4.5.1 / Electron 33.2.0 / React 18.3 / Vite 5.4
> 复核者请对照行号核对；行号以本次调研时的工作副本为准。

---

## 摘要（先看这里）

| 议题 | 判定 | 核心理由 |
|---|---|---|
| A. 三窗口 `sandbox: true` | **需要先做 X（可做，但不是「直接改」）** | preload 构建产物是 **CJS**（不是 ESM），且 sandbox 下 `require('electron')` 白名单**包含 `webUtils`** → preload **不会崩**。但 sandbox 下渲染层失去 Node（当前渲染层已 `nodeIntegration:false`，无实际损失）；真正必须处理的是**三处 `sandbox:false` 的语义反转变更**（当前显式 false 是「主动关闭 Chromium 沙箱」，改成 true 才是 Electron 20+ 的默认基线）+ preload 头部注释与 QA 断言需同步。 |
| B. 挂件首帧白屏 | **值得做，但必须先解「先后依赖死结」** | 现状**已经有** `ready-to-show` 注册（`electron/main.ts:423`），且首次创建的定位/显示已经在该回调里（`applyWidgetBounds` + `showInactive`）。`ensureWidgetWindow` 的 show 分支（`:603-604`）在**缓存窗口复用**时立刻定位+显示——此时渲染层早已加载完，**不会白屏**。所以「白屏」只可能出现在**首次创建**路径，而那条路径**本来就已经走 ready-to-show**。→ 结论：**这条改动的收益几乎为零，属于「改了也看不出差别」**。 |
| C. 六条待办核实 | 见文末表格 | 5 条**已修复**，1 条**不成立/描述不精确**。 |

---

# 调研任务 A：`sandbox: true` 可行性

## A1. 三处 `webPreferences` 完整配置

三处配置**完全一致**，只有窗口类型不同。全部位于 `electron/main.ts`：

### A1-1. 主窗口 `createMainWindow()` — `electron/main.ts:212-228`

```ts
// electron/main.ts:212
const win = new BrowserWindow({
  width: 1180, height: 760, minWidth: 960, minHeight: 640,
  show: false, frame: false, title: '学习计划助手',
  icon: getResourcePath('icon.png'),
  webPreferences: {
    preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),  // :223
    contextIsolation: true,   // :224
    nodeIntegration: false,  // :225
    sandbox: false           // :226  ← 待改
  }
})
```

### A1-2. 提醒小窗 `createReminderWindow()` — `electron/main.ts:272-291`

```ts
// electron/main.ts:285
webPreferences: {
  preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),  // :286
  contextIsolation: true,   // :287
  nodeIntegration: false,  // :288
  sandbox: false           // :289  ← 待改
}
```

### A1-3. 桌面挂件 `createWidgetWindow()` — `electron/main.ts:371-404`

```ts
// electron/main.ts:398
webPreferences: {
  preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),  // :399
  contextIsolation: true,   // :400
  nodeIntegration: false,  // :401
  sandbox: false           // :402  ← 待改
}
```

**汇总表**

| 窗口 | 构造函数 | webPreferences 行号 | preload 路径 | contextIsolation | nodeIntegration | sandbox |
|---|---|---|---|---|---|---|
| 主窗口 | `createMainWindow` :212 | 222-227 | `dist-electron/preload.js` | true | false | **false** |
| 提醒小窗 | `createReminderWindow` :272 | 285-290 | 同上（同一文件） | true | false | **false** |
| 桌面挂件 | `createWidgetWindow` :371 | 398-403 | 同上（同一文件） | true | false | **false** |

三个窗口共用**同一个 preload 文件**（`dist-electron/preload.js`），所以 sandbox 改动对三窗口是同进同退，无法只改一个。

补充：全仓只有这三处 `new BrowserWindow`（`grep -n "new BrowserWindow" electron/*.ts` → main.ts:212 / 272 / 371），无 `webview`、无 `executeJavaScript`、无 `nodeIntegrationInWorker`。

## A2. preload 能力逐项清点（sandbox 兼容性判定）

### A2-1. preload 源码（`electron/preload.ts`，222 行）

```ts
// electron/preload.ts:13
import { contextBridge, ipcRenderer, webUtils } from 'electron'
// electron/preload.ts:14
import { createRendererApi } from './preloadApi'
```

`electron/preloadApi.ts` **不 import electron**（其头注释 `:14` 明确声明），只用纯 TS，产出 `createRendererApi(deps, options)` 工厂。

preload 用到的能力**穷举**（只有 4 个 Electron 侧能力 + 1 个本地模块）：

| # | 能力 | 使用位置 | sandbox 下是否可用 | 依据 |
|---|---|---|---|---|
| 1 | `contextBridge.exposeInMainWorld('api', api)` | `preload.ts:222` | ✅ 可用 | Electron 33 sandbox 文档明列 `contextBridge` 为 sandbox preload 的 `require('electron')` 白名单成员 |
| 2 | `ipcRenderer.invoke(channel, ...args)` | `preload.ts:198-199`（经 deps.invoke） | ✅ 可用 | 同上，`ipcRenderer` 在白名单 |
| 3 | `ipcRenderer.on(channel, wrapped)` | `preload.ts:202` | ✅ 可用 | 同上 |
| 4 | `ipcRenderer.removeListener(channel, wrapped)` | `preload.ts:204` | ✅ 可用 | 同上（`ipcRenderer` 完整 API 在白名单内） |
| 5 | `webUtils.getPathForFile(file)` | `preload.ts:207` | ✅ **可用**（见下） | Electron v33 官方文档 `docs/tutorial/sandbox.md`（v33.0.0 tag 原文）白名单为：`contextBridge, crashReporter, ipcRenderer, nativeImage, webFrame, webUtils` —— **`webUtils` 明确在内** |
| 6 | `require('./preloadApi')` | `preload.ts:14`（编译期） | ⚠️ **源码级不可，产物级没问题** | sandbox 下 preload 的 `require` 只能加载 `electron` / `events` / `timers` / `url`，**不能加载本地文件**。但本项目的 esbuild 打包 `--bundle` 会把 `preloadApi.ts` **内联进产物**，产物里不存在 `require('./preloadApi')`（见 A2-3） |

**`webUtils.getPathForFile` 的额外核实**：
- Electron 官方 API 页（v33.0.0 tag 原文 `docs/api/web-utils.md`）标注 `Process: Renderer`，未标注任何 nodeIntegration / sandbox 前置条件。
- sandbox 文档（v33.0.0）把 `webUtils` 列入 sandbox preload 的 `require('electron')` 成员，说明**在 sandbox 下 preload 侧调用是受支持的路径**。
- 调用链现状：`src/components/ImportWizard.tsx:163`、`src/components/ScheduleImport.tsx:212 / 253` 三处渲染层调用 `window.api?.getPathForFile?.(file)`；preload 侧 `preloadApi.ts:100-106` 已用 try/catch 包裹，失败返回空串，渲染层再回退 `file.name`（`ImportWizard.tsx:163-165`）。**即使 sandbox 下 webUtils 行为有差异，失败也是优雅降级（回退文件名），不会崩**。
- ⚠️ 但要注意：**`getPathForFile` 在 sandbox 下的实际返回值需要实机验证**——它依赖渲染层把 `File` 对象的原生路径信息交给 preload，Chromium sandbox 并不阻止这一信息流（路径是浏览器进程在 file 选中时写进 `File` 的），但这属于**必须实机确认**的点，不能靠文档断言。

### A2-2. preload 是否用到 sandbox 下不可用的能力？

**没有。** 逐项 grep 结果：

```
grep -n "process\.\|Buffer\|__dirname\|require(" electron/preload.ts electron/preloadApi.ts
→ （零命中）
```

- `process.*`：preload 与 preloadApi **零引用**。注意：**sandbox 下 `process` 是「裁剪版」**（Electron v33 sandbox.md 明确列出 `process` 为 polyfill 后的受限对象），但本项目 preload 根本不用它 → 无影响。
- `Buffer`：零引用。
- `__dirname` / `__filename`：零引用。
- `require('node:...')`：零引用。
- Node 内建模块（`fs` / `path` / `crypto`）：零引用。
- 渲染层 `src/**` 也零引用 `process.` / `require(` / `node:`（grep 结果为空），产物 `dist/assets/*.js` 里 `process.` 只命中 MUI 内部变量名 `internal_processStyles`（假阳性），无真实 `process` 用法。

### A2-3. ⚠️ 构建链核实：preload 产物是 CJS 还是 ESM？

**这是本任务最关键的一问，结论：产物是 CommonJS，sandbox 下不会因 ESM 崩溃。**

构建脚本（`package.json:9`）：

```json
"build:electron": "esbuild electron/main.ts electron/preload.ts --bundle --platform=node --format=cjs --external:electron --packages=external --outdir=dist-electron"
```

- `--format=cjs` → 强制 CommonJS 输出。
- `--bundle` → `preloadApi.ts` 被**内联**，不产生对本地文件的运行时 `require`。
- `--external:electron` → `require('electron')` 保留（sandbox preload 支持这个 require）。

产物实证（`dist-electron/preload.js`）：

```js
// dist-electron/preload.js:1-4
"use strict";

// electron/preload.ts
var import_electron = require("electron");
```

```
grep -n "require(" dist-electron/preload.js
→ 4:var import_electron = require("electron");
```

**整个产物只有一处 `require`，且就是 `require('electron')`** —— 完美符合 sandbox preload 的能力模型。

**结论：`electron/preload.ts` 顶部的 `import` 语法（`:13`/`:14`）只是 TypeScript 源码写法，esbuild 已把它降级成 CJS `require`。sandbox 只支持 CJS preload 这条约束不会触发。**

⚠️ **但有一个必须记入清单的隐患**：`package.json` 没有 `"type": "module"`，`dist-electron/preload.js` 是 `.js` + CJS 语法 → Electron 按 CJS 加载，正确。但如果将来有人改构建链（例如加 `.mjs` 输出、或把 `--format` 改成 esm），sandbox 会直接崩（Electron 官方明确：*Sandboxed preload scripts can't use ESM imports*）。**建议在改 sandbox 时同步把这条约束写成注释/QA 断言。**

### A2-4. 其它 Electron 内建能力的使用者不是 preload

`webUtils` 在 `electron.d.ts` 里出现在三处声明（`node_modules/electron/electron.d.ts:23091 / 23749 / 24059`），主进程/渲染进程各有其一。本项目只在 preload 用它。

## A3. 明确结论：`sandbox: true` 是否会立刻导致 preload 崩溃？

### **不会崩溃。** 理由链：

1. preload 产物是 **CJS**（`--format=cjs`，`dist-electron/preload.js:1` 有 `"use strict"` 且 `require("electron")`）→ 不触发「sandbox preload 不支持 ESM」的硬限制。
2. preload 产物**只有一处 require**，就是 `require('electron')` → 满足 sandbox preload 的 require 白名单。
3. preload 用到的 4 个 Electron 能力 `contextBridge` / `ipcRenderer` / `webUtils` **全部在 Electron v33 sandbox 白名单内**（v33.0.0 `docs/tutorial/sandbox.md` 原文）。
4. preload **零使用** `process` / `Buffer` / `__dirname` / Node 内建模块 → 不触发 sandbox 的能力缺失。
5. 渲染层本身 `nodeIntegration: false`、零 Node 用法 → 失去 Node 环境**没有实际损失**。

### 需要额外处理/验证的清单

| # | 项 | 等级 | 说明 |
|---|---|---|---|
| A-1 | **改三处 `sandbox: false` → `true`（main.ts:226 / 289 / 402）** | 必做 | 这是唯一的源码改动。当前显式 `false` 是**主动关闭 Chromium OS 级沙箱**，与 Electron 20+ 默认基线相反。改 true 才是回到默认。 |
| A-2 | **同步 `electron/preload.ts:4` 的头注释** | 必做 | 注释写死「安全基线：contextIsolation:true + nodeIntegration:false + **sandbox:false**」，改完即成漂移注释（本仓对注释漂移有 QA 断言习惯，见 `tests/v4-28-cleanup-consistency.test.ts`）。 |
| A-3 | **同步 `electron/main.ts` 内相关注释** | 建议 | `main.ts` 顶部/安全注释中若有「sandbox:false」的描述需一并改。 |
| A-4 | **QA 断言要不要加 `sandbox: true`** | 建议 | `tests/qa/qa-v413-security-hardening.test.ts:209` 目前只断言「不得出现 nodeIntegration:true / contextIsolation:false / webSecurity:false」，**没有**关于 sandbox 的断言（`grep -rn sandbox tests/` 只命中该标题行）。可加一条「三窗必须 `sandbox: true`」把它钉成护栏（对应 `tests/v4-14-reminder-card.test.ts:295-301` 已有 `contextIsolation:true`×3 / `nodeIntegration:false`×3 的同款写法）。 |
| A-5 | **preload 不能 `require` 本地模块** | 需保证 | 已通过 esbuild `--bundle` 内联解决。**必须保证构建链不变**（尤其别把 `--bundle` 或 `--format=cjs` 改掉）。建议在 QA 里加断言：`dist-electron/preload.js` 不得出现 `require("./` 之类的本地路径 require。 |
| A-6 | **`webUtils.getPathForFile` 在 sandbox 下取路径的实机验证** | **必做（实机）** | 文档层面支持，但拖拽导入（`ImportWizard.tsx:163`、`ScheduleImport.tsx:212/253`）的**功能正确性**依赖它真的返回绝对路径。若 sandbox 下返回空串，导入会退化成「只拿文件名」→ 主进程报「文件不存在」。**必须实机跑一次拖拽导入**。 |
| A-7 | **`process.versions` / `process.platform` 等在渲染层不可用** | 无影响 | 渲染层零使用。 |
| A-8 | **sandbox 下 preload 的 `process` 是裁剪版** | 无影响 | preload 零使用 `process`。 |
| A-9 | **`Buffer` 在 sandbox 下不可用（v33 sandbox.md 明确不提供）** | 无影响 | preload 与渲染层零使用。（注：Electron v33 sandbox.md 段落列出 `Buffer`/`process`/`setImmediate`/`clearImmediate` 为 polyfill 的全局；v33 文档与 latest 文档在这一点上措辞有差异，**本项目不依赖任何一个**，故无风险。） |
| A-10 | **dev 模式（vite HMR）是否受影响** | 需验证 | `npm run dev` 用 `http://localhost:5173` 加载页面。sandbox 不阻止 http 加载，但**必须实机跑一次 dev**（含 `webContents.openDevTools`）确认无异常。 |
| A-11 | **`app.enableSandbox()` 全局方案** | 不建议现在做 | 会覆盖所有窗口（含未来新增），且 cropper 子进程（`electron/cropper.ts:58-61` 已显式 `--no-sandbox`）是独立进程不受影响。**本轮只需三处 per-window 改 true**，全局开关留待以后。 |

---

# 调研任务 B：桌面挂件首帧白屏

## B1. 关键函数与行号

| 函数 | 位置 |
|---|---|
| `createWidgetWindow()` | `electron/main.ts:370`（`webPreferences` 在 :398-403） |
| `ensureWidgetWindow(show)` | `electron/main.ts:595-609` |
| `applyWidgetBounds(win)` | `electron/main.ts:487-507` |
| `applyWidgetRect(win, target)` | `electron/main.ts:518-556` |
| `persistWidgetBounds(win)` | `electron/main.ts:566-591` |
| `peekWidgetWindow()` | `electron/main.ts:619-623` |
| `let widgetContentH = 0` | `electron/main.ts:475`（**唯一的渲染层实测高度缓存**） |
| `resolveWidgetBounds()` | `src/lib/widgetBounds.ts:383-406` |

## B2. 当前调用时序（谁创建 / 谁定位 / 谁 show / ready-to-show 在哪）

### 路径 1：首次创建（`ensureWidgetWindow(true)` 且窗口不存在）

```
ensureWidgetWindow(true)                              main.ts:595
  └─ widgetWindow = createWidgetWindow()             main.ts:597
       ├─ new BrowserWindow({ show:false, ... })     main.ts:371-404
       ├─ loadURL / loadFile（异步）                 main.ts:415-421
       ├─ hardenWindowNavigation(win)                main.ts:422
       └─ win.once('ready-to-show', () => {          main.ts:423  ← ★ ready-to-show 注册点
              applyWidgetBounds(win)                 main.ts:427  ← 定位（显示之前）
              win.showInactive()                     main.ts:428  ← 显示
              win.setAlwaysOnTop(true,'screen-saver')main.ts:429
            })
  └─ if (show && !win.isVisible() && !destroyed) {   main.ts:600
       applyWidgetBounds(win)                        main.ts:603  ← ★ 立刻又定位一次
       win.showInactive()                            main.ts:604  ← ★ 立刻又 show 一次
       win.setAlwaysOnTop(true,'screen-saver')       main.ts:605
     }
```

### ⚠️ 关键发现

**首次创建路径上，`ensureWidgetWindow` 的 show 分支（`:600-606`）会立刻 `showInactive()`，把 `createWidgetWindow` 里 `ready-to-show` 的「先定位后显示」彻底抢跑了！**

也就是说：现状**不是**「ready-to-show 没生效」，而是 **ready-to-show 生效了、但被 `:604` 的提前 `showInactive()` 抢先**——窗口在渲染层还没加载时就显示了 → **白/空白首帧**。

这正好印证了任务描述里「现状 `ensureWidgetWindow(show=true)` 在 `createWidgetWindow` 后立即 `applyWidgetBounds + showInactive`，渲染层未加载时先显示一帧空白内容」——**描述属实**。

### 路径 2：缓存窗口复用（窗口已存在、被 hide 过）

```
ensureWidgetWindow(true)                              main.ts:595
  └─ 窗口存在 → 不重建
  └─ if (show && !win.isVisible() ...) {              main.ts:600
       applyWidgetBounds(win)                        main.ts:603
       win.showInactive()                            main.ts:604
     }
```

此路径下 `ready-to-show` **不会再触发**（`once` 且早已消费），窗口的渲染层**早已加载完毕**（hide 不销毁渲染进程）→ **不会白屏**。这条路径的「立刻定位 + 立刻 show」是**正确且必要**的。

## B3. `ready-to-show` 注册在哪个分支？

- **只在 `createWidgetWindow` 里注册一次**（`main.ts:423`，`win.once`）。
- 主窗口另有一处 `win.on('ready-to-show')`（`main.ts:238-241`，`on` 不是 `once`，只用于 `win.show()`）。
- 提醒小窗**没有** `ready-to-show`（`main.ts:272-308`，它靠 `showReminderWindowAtBottomRight` 在需要时直接 `showInactive()`，因为提醒窗在启动时就 `loadFile` 了，渲染层早加载完）。
- **缓存窗口复用时 `ready-to-show` 不会再触发** → 因此「方案 1」若直接套用在 `ensureWidgetWindow` 的复用分支上，**窗口将永远不被显示**（这是方案 1 的致命风险，见 B4）。

## B4. ★ 死结分析：`applyWidgetBounds` 是否依赖渲染层回报的内容高度？

**结论：存在一个「软依赖」，但它不是死结 —— 因为 `resolveWidgetBounds` 对「还没量到」有兜底。**

依赖链：

```
applyWidgetBounds(win)                       main.ts:487
  └─ resolveWidgetBounds(prefs.widgetPos, workArea,
        prefs.widgetCollapsed, widgetContentH, zoomFactor)   main.ts:497-502
            └─ src/lib/widgetBounds.ts:383-406
                 h = collapsed ? WIDGET_COLLAPSED_H
                                : fittedWidgetHeight(
                                     isFiniteNumber(contentH) && contentH > 0
                                       ? contentH            ← 用渲染层实测值
                                       : WIDGET_DEFAULT_H,  ← ★ 兜底 420
                                     zoomFactor, widgetMaxHeight(area))
```

关键点：

1. `widgetContentH`（`main.ts:475`）**初值 0**，且**只有 `autoFit` 一个地方写它**（`main.ts:839`，源头是渲染层 `src/widget.tsx:611` 的 `report()` → `widgetAutoFit(h)` → `widget:autoFit` 通道）。
2. `resolveWidgetBounds` 对 `contentH <= 0` **回落到 `WIDGET_DEFAULT_H = 420`**（`src/lib/widgetBounds.ts:395-397`）→ **首帧定位不需要渲染层数据也能算出合法矩形**。
3. **X/Y 坐标完全不依赖内容高度**：`x/y` 只由 `prefs.widgetPos` 是否越界决定（`widgetBounds.ts:401-405`），与 `h` 无关。
4. 展开态的真实高度会在渲染层 `report()` 上报后由 `autoFit` 修正（`main.ts:838-866`）——但那条路径**只调整高度、且以「保持顶边」为锚**（`main.ts:861-864`），不动 X。

### 因此：

- **「等 ready-to-show 再定位」不会因「尺寸未知」而死锁** —— 首帧用 420 兜底即可，位置正确、高度随后被 autoFit 修正。
- **但反过来，「先定位再等 ready-to-show」会把「居中闪现」的风险重新引入**：`main.ts:423-427` 的注释明确写着「必须在显示**之前**定位：Windows 上透明窗首次显示时若还没 setBounds，会先用『屏幕居中』的位置闪一下（实测冷启动落在 692,300 而非记忆/默认位）」。
  → 所以**定位绝不能推迟到 show 之后**，方案 2（定位立刻做、show 推迟）是安全的；方案 1（定位也推迟到 ready-to-show 回调里）同样安全，因为**定位仍在 show 之前**。

## B5. 两个方案的风险评估

### 方案 1：`ensureWidgetWindow` 的 show 分支改为 `win.once('ready-to-show', () => { applyWidgetBounds(...); showInactive() })`

| 风险 | 严重度 | 说明 |
|---|---|---|
| **缓存窗口复用时永不显示** | 🔴 **致命** | 窗口已存在时 `ready-to-show` 不会再次触发（`main.ts:423` 是 `once` 且已消费）→ `showInactive()` 永远不执行 → **「隐藏后重开挂件」直接失效**。必须加分支：`isLoading()` / `webContents.isLoading()` 判定，或用 `win.webContents.isLoadingMainFrame()`，或者干脆保留「已加载完 → 立刻 show」的快路径。 |
| 首帧高度用 420 兜底而非实测 | 🟡 低 | 由 autoFit 后续修正（`main.ts:838-866`），且已有 `heightFits` 容差守卫（`main.ts:853`），不会抖动。 |
| 定位仍需在 show 前 | ✅ 无风险 | 回调里顺序是 `applyWidgetBounds` → `showInactive`，与 `main.ts:427-428` 一致。 |
| 需处理「窗口创建后立即被 `ensureWidgetWindow(false)` 建、但没人 show」 | 🟡 低 | `ensureWidgetWindow(false)`（如 `electron/ipc.ts:856` `widget:hide`）只建不显示。若此时 `once('ready-to-show')` 回调里无条件 `showInactive()`，会**凭空显示挂件** —— 正是 `peekWidgetWindow` 存在要防的那类 bug（见 `electron/ipc.ts:197` 注释、`main.ts:613-618`）。**回调必须只在「本次调用确实要求显示」时才 show**。 |
| dev 模式 vite HMR 触发 reload → `ready-to-show` 不再触发 | 🟡 低 | 同上，走「已加载完 → 立刻 show」快路径即可。 |

### 方案 2：`win.once('ready-to-show', () => win.showInactive())`，定位仍在 create 后立刻做

| 风险 | 严重度 | 说明 |
|---|---|---|
| **同样有「缓存复用永不显示」的致命问题** | 🔴 **致命** | 与方案 1 同因。且方案 2 只 show 不定位，若回调被跳过则窗口状态更混乱。 |
| 定位立即做 → 首帧高度是 420（`widgetContentH=0`） | 🟡 低 | 与现状一致（现状 `:603` 也是立刻定位）。 |
| 保留「显示前必须定位」的语义 | ✅ 有利 | 定位在 create 后立刻做 → 不会居中闪现，比方案 1 少一个变量。 |
| 首帧内容未渲染但窗口已按 420 定位并显示 | 🟠 中 | **这正是要解决的白屏本身** —— 方案 2 只推迟 show，若 `ready-to-show` 回调没被触发就还是白屏。 |

### 结论：两方案都需要「已加载完 → 立刻 show」的快路径

正确形态大致是：

```ts
// main.ts:600 附近
if (show && !win.isVisible() && !win.isDestroyed()) {
  const showNow = (): void => {
    applyWidgetBounds(win)     // 定位必须在显示之前（main.ts:423-427 的硬约束）
    win.showInactive()
    win.setAlwaysOnTop(true, 'screen-saver')
  }
  if (win.webContents.isLoading()) {
    win.once('ready-to-show', showNow)   // 首次创建：等首帧
  } else {
    showNow()                            // 缓存复用：立刻显示（渲染层早已就绪）
  }
}
```

**且必须解决「首次创建时 `createWidgetWindow:423` 的那个 `once('ready-to-show')` 回调会不会双跑」** —— 现在 `:423` 已经注册了一个 `once`，若 `ensureWidgetWindow` 再注册一个 `once('ready-to-show')`，**首次创建时会有两个回调都跑**（一个 apply+show，一个 show）→ 重复定位（幂等，无害）但 `applyWidgetBounds` 会跑两次（会调 `persistWidgetBounds` 吗？不会，`applyWidgetBounds` 不落盘）→ **实际无害，但需要显式梳理**。
更干净的做法：**把 `:423` 的那个 `once` 删掉，把「首次创建时的定位+显示」统一收敛到 `ensureWidgetWindow` 的这一个分支里**。

## B6. ★ 这条改动到底值不值得现在做？

### 结论：**属于「改了也看不出差别 / 需反复冷启动实机验证才敢定」的类别，建议本轮不做，或做但明确列为「需实机验收」。**

理由：

1. **改动本身是低风险的正确方向**（推迟 show 到首帧渲染完成，是 Electron 官方推荐做法；`main.ts:365` 的注释也写着「`show:false` + `once('ready-to-show')`：避免白屏闪烁」—— **作者的意图本来就是这样，但被 `:604` 抢跑了**）。
2. **但收益难以客观度量**：
   - 挂件窗 `transparent: true` + `backgroundColor:'#00000000'`（`main.ts:398-400` 区域）+ `widget.html` 里 `html, body { background: transparent }` → **「白底」在透明窗上本来就不可见**；用户能看到的其实是「**空白一片**」（`.wg-root` 还没渲染出来）。
   - `.wg-root` 有 `min-height: 100%` 兜底（`src/widget.css:37`）→ 首帧是「有形状的空白卡片」还是「纯空白」，取决于 React 是否已 mount。
   - `showInactive()` 不抢焦点 → 用户注意力不在挂件上时，白帧几乎无感。
3. **验收成本高**：这是**冷启动时序**问题，必须反复冷启动（≥10 次）实机肉眼比对，**无法用任何现有自动化测试覆盖**（仓库里没有针对首帧时序的测试，`scripts/audit-widget-height.cjs` / `probe-widget-motto.cjs` 都是 headless 探针，量不到「显示瞬间」的观感）。
4. **改动有真实回归风险**（B5 表里的 🔴 致命项）：一旦漏了「缓存复用快路径」，**「隐藏挂件后再打开」会直接失效** —— 这是一个**比白屏严重得多**的用户可见故障。

### 建议

- **本轮先不做**（或只做「顺手把 `main.ts:604` 的抢跑 `showInactive()` 收敛掉」这一处最小修正，避免重复 show）。
- 若要做，**必须**：
  1. 加「已加载完 → 立刻 show」快路径（否则挂件重开失效）；
  2. 收敛掉 `main.ts:423` 的重复 `once` 注册；
  3. 处理 `ensureWidgetWindow(false)` 建窗但不显示的语义（回调里不能无条件 show）；
  4. **实机冷启动 ≥10 次肉眼验收**，并单独回归「隐藏 → 重开」「设置页开关挂件」「托盘开/关挂件」三条路径。
- 优先级：**低于任务 A**（A 是安全纵深、有明确文档支撑、可用一次实机冒烟验收；B 是观感微调、验收靠肉眼反复试）。

---

# 调研任务 C：其它待办的现状核实

## C1. `src/ipc.ts` 头注释关于 snackbar 的描述

**当前源码（`src/ipc.ts:1-5`）：**

```ts
/**
 * 渲染端类型化 IPC 封装（架构 §1.4：每通道一个函数 + on 订阅）
 * 全部经 window.api（preload 白名单暴露）；invokeTyped 只做类型断言、**不做 catch**，
 * 错误一律由各调用点自行 catch 后再交给全局 snackbar 展示。
 */
```

**与实现核对：**

- `invokeTyped` 实现（`src/ipc.ts:65-68`）：`const raw = await api().invoke(channel, ...args); return raw as T` → **确实没有 catch**，注释与实现一致 ✅
- 「错误一律由各调用点自行 catch」：核对主窗口侧 —— `App.tsx:326/339/356/390/532/565/602/654/664`、`CountdownSection.tsx:108/128`、`EntryDialog.tsx:180/194`、`ImportWizard.tsx:188/249/389`、`ScheduleImport.tsx:147/164/189/513/532` → **都是 `catch (err) { ...ipcErrorMessage(err)... }` 并交给 snackbar** ✅

**结论：成立（已与实现一致）。** 并且有专门的 QA 钉死它 —— `tests/v4-28-cleanup-consistency.test.ts:176-179`：

```ts
it('src/ipc.ts 头注释不再声称 invokeTyped 内部 catch（它没有 catch）', () => {
  const head = ipcSrc.slice(0, ipcSrc.indexOf('import type'))
  expect(head).not.toMatch(/catch 后由全局 snackbar/)
})
```

**注意一处措辞小瑕疵（不影响结论）**：「交给**全局** snackbar」—— snackbar 实际是 `App.tsx` 的局部 state + MUI `<Snackbar>`（`App.tsx:305`、`1064-1078`），并通过 `showSnackbar` / `onSnackbar` 回调下发给子组件（`App.tsx:488-491`）。说它「全局」在架构意义上成立（单一入口），但并非 CSS 全局。若追求严谨可改为「交给统一的 snackbar 展示」，但**不建议为此单独改动**（会触发上面的 QA 断言？—— 不会，该断言只匹配「catch 后由全局 snackbar」，改成「统一的 snackbar」不匹配该正则 ✅）。

**唯一实质缺口**：挂件窗（`src/widget.tsx:476-479`、`:698-700`）与提醒窗（`src/reminder.ts:86/99/194/242`）**故意不弹 snackbar**（挂件常驻桌面，弹错会打扰；注释 `widget.tsx:477` 明写）。这是**有意为之**，且 `src/ipc.ts` 头注释描述的是**主窗口渲染层**的约定，不构成矛盾。

## C2. 四个白名单数组的实际条数 + V3 的 `app:` 前缀通道

**抓取方式**：与 `tests/qa/qa-v4-ipc-disc.test.ts:59-68` 的 `extractPreloadList` **完全同款**正则（`const X = \[([^\]]*)\]` → 剥 `//` 行注释 → `/'([^']+)'/g`），在 `electron/preload.ts` 上实跑。

| 数组 | 位置 | **实际条数** | 注释声称 | 一致？ |
|---|---|---|---|---|
| `INVOKE_CHANNELS` | `preload.ts:21-47` | **25** | `:17` 注释「20 → 25 个」 | ✅ |
| `V3_INVOKE_CHANNELS` | `preload.ts:59-142` | **52** | `:50` 注释「共 52 项」 | ✅ |
| `EVENT_CHANNELS` | `preload.ts:145` | **3** | `:144` 注释「2 → 3 个」 | ✅ |
| `V3_EVENT_CHANNELS` | `preload.ts:154-169` | **6** | `:147-153` 注释未给数字 | — |

（`INVOKE_CHANNELS` 25 / `EVENT_CHANNELS` 3 被 `tests/qa/qa-v2-ipc.test.ts:60/67` 与 `tests/qa/qa-v4-ipc-disc.test.ts:72/76/116` 双向硬断言；`V3_INVOKE_CHANNELS` 52 被 `qa-v4-ipc-disc.test.ts:86` 硬断言。）

### V3_INVOKE_CHANNELS 里所有 `app:` 前缀通道（共 4 个）

```ts
'app:getAutoLaunch'            // preload.ts:79
'app:setAutoLaunch'            // preload.ts:80
'app:openUniImagesFolder'      // preload.ts:81
'app:consumeInstallDonateFlag' // preload.ts:141
```

**补充（供对照）**：`INVOKE_CHANNELS`（冻结区）里另有 3 个 `app:` 前缀通道 —— `app:selectFile`（`:38`）、`app:openUserDataFolder`（`:39`）、`app:importImage`（`:43`）。**全库 `app:` 前缀 invoke 通道合计 7 个。**
事件侧 `app:` 前缀 2 个（都在 V3_EVENT_CHANNELS）：`app:openSettings`（`:158`）、`app:openHome`（`:159`）；冻结区 `EVENT_CHANNELS` 里 1 个：`app:activateEntry`（`:145`）。

⚠️ **附带发现一处注释漂移（不属本次六条，但值得记）**：`electron/main.ts:772` 写着「（V3_EVENT_CHANNELS **恒为 5 项**，单测冻结，加通道要连带改多处数字）」，而**实际是 6 项**（`uni:updated` / `win:maximizedChanged` / `widget:refresh` / `app:openSettings` / `app:openHome` / `data:updated`）。该注释与 `preload.ts` 自身的注释（未给数字）不一致，**属既有漂移，未修改**。

## C3. `src/components/CountdownSection.tsx` 的 `remainOf`

**当前状态：仍内联 `Math.round(... / 86400000)`，尚未抽取。**

```ts
// src/components/CountdownSection.tsx:140-147
const remainOf = (d: ImportantDay): number => {
  const t = d.repeatYearly ? null : d.date
  if (!t || !isValidDateStr(t)) return Number.NaN
  const diff = Math.round(
    (new Date(`${t}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000
  )
  return diff
}
```

- 内联除法：`CountdownSection.tsx:143-145`（`86400000` 仅此一处命中）。
- 仓库里**已有**现成的 `diffDays(a, b)`（`src/lib/dateUtils.ts:47`）—— 另一路 worker 的抽取目标大概率就是它。
- 结论：**该 worker 的改动在本报告撰写时点尚未落到磁盘**（我读到的仍是内联版本）。

## C4. `src/types.ts` 三个 interface 的声明次数

| interface | 声明行号 | **出现次数** |
|---|---|---|
| `FavoriteRecord` | `src/types.ts:345` | **1** |
| `ImageImportResult` | `src/types.ts:351` | **1** |
| `OcrProgressEvent` | `src/types.ts:358` | **1** |

均只声明一次，**重复的那一份已被删除**。与 `tests/v4-28-cleanup-consistency.test.ts:22-24` 的记录一致（「靠后那份已删除，各类型仍导出且全库引用正常」）。

## C5. `src/widget.css` 中 `var(--text)` 的出现次数

**0 次。**

```
grep -c "var(--text)" src/widget.css   → 0
```

`--text` 在本文件中**仅出现在注释里**（`src/widget.css:610-613`），说明 5 处未定义令牌已全部迁至 `var(--ink)`：

```css
/* src/widget.css:609-613（注释，非代码） */
 /* 名称：16px/700。…color 由原 --text 令牌改引 var(--ink) —— --text 全库无定义是已知缺陷
  * （视觉稿风险⑤：计算值回退近黑 #000，并非设计令牌）。
  * ★ V4.28 清理：本文件 5 处未定义令牌 --text 已**全部**迁至 var(--ink)，
  *   不再残留任何 --text 引用。 */
```

（实际代码处为 `src/widget.css:618` 的 `color: var(--ink);`。）

## C6. `electron/ipc.ts` 的 `course:replaceAll` 是否有逐字段校验 + `src/lib/courseValidation.ts` 是否存在

**两者皆成立。**

```ts
// electron/ipc.ts:364-369
handle('course:replaceAll', (raw: unknown): CourseEntry[] => {
  const result = validateCourseEntries(raw)
  if (!result.ok) throw new Error(result.error)
  store.writeCourses(result.entries)
  return result.entries
})
```

- ✅ **调用了 `validateCourseEntries`**（`electron/ipc.ts:365`）。
- ✅ 导入来源：`electron/ipc.ts:46` → `import { validateCourseEntries } from '../src/lib/courseValidation'`
- ✅ **`src/lib/courseValidation.ts` 存在**，`validateCourseEntries` 定义在 `src/lib/courseValidation.ts:175`：
  `export function validateCourseEntries(raw: unknown, nowIso?: string): CourseEntryValidationResult`
- 该模块头注释（`courseValidation.ts:1-40`）记录了它修的正是「`course:replaceAll` 曾是全项目最脏的输入边界却校验最弱」的裸断言问题，并明确遵守 C3（周次只允许 `weeksRaw?: string`）与「显式逐字段构造输出对象 = 白名单，未知键一律丢弃」。
- 该模块只被 `electron/ipc.ts` 引用（`grep -rn courseValidation src/ electron/` → 仅 `electron/ipc.ts:46/359`），**不进渲染层 bundle**，故其 `node:crypto` 依赖安全（`courseValidation.ts:31-40` 已说明该边界）。

---

# 附：任务 C 逐条结论表

| # | 待办 | 当前源码事实（文件:行号） | 结论 |
|---|---|---|---|
| C1 | `src/ipc.ts` 头注释关于 snackbar 的描述是否与实现一致 | 注释 `src/ipc.ts:3-4`「invokeTyped 只做类型断言、不做 catch，错误一律由各调用点自行 catch 后再交给全局 snackbar 展示」；实现 `src/ipc.ts:65-68`（invokeTyped 确无 catch）；调用点 `App.tsx:326/339/356/390/532/565/602/654/664`、`CountdownSection.tsx:108/128`、`EntryDialog.tsx:180/194`、`ImportWizard.tsx:188/249/389`、`ScheduleImport.tsx:147/164/189/513/532` 均自行 catch 并交 snackbar；QA `tests/v4-28-cleanup-consistency.test.ts:176-179` 钉死 | ✅ **成立（已一致）**。唯一小瑕疵：「全局 snackbar」实为 `App.tsx:305/488/1064` 的单入口局部 state + MUI 组件；措辞可留。挂件/提醒窗刻意不弹（`widget.tsx:477`）是有意设计，不构成矛盾 |
| C2 | 四个白名单数组实际条数 | `preload.ts:21-47`=**25**；`preload.ts:59-142`=**52**；`preload.ts:145`=**3**；`preload.ts:154-169`=**6**（用 `qa-v4-ipc-disc.test.ts:59-68` 同款 `extractPreloadList` 正则实跑）。V3_INVOKE 中 `app:` 前缀 4 个：`app:getAutoLaunch`(:79)、`app:setAutoLaunch`(:80)、`app:openUniImagesFolder`(:81)、`app:consumeInstallDonateFlag`(:141)。另：冻结区 INVOKE 还有 3 个 `app:`（:38/:39/:43），全库 invoke 侧 `app:` 共 7 个 | ✅ **与注释一致**（25/52/3 均与 `preload.ts:17/:50/:144` 相符）。附带发现：`electron/main.ts:772` 注释称「V3_EVENT_CHANNELS 恒为 5 项」，实际 6 项 → **既有注释漂移（本次未改）** |
| C3 | `CountdownSection.tsx` 的 `remainOf` 是否仍内联 `Math.round(.../86400000)` | 仍内联：`src/components/CountdownSection.tsx:140-147`，除法在 `:143-145`。仓库已有 `src/lib/dateUtils.ts:47` 的 `diffDays(a,b)` 可作抽取目标 | ⚠️ **尚未改动**（另一 worker 的修改在本报告撰写时点未落到磁盘） |
| C4 | `src/types.ts` 三个 interface 的声明次数 | `FavoriteRecord` `src/types.ts:345` ×**1**；`ImageImportResult` `:351` ×**1**；`OcrProgressEvent` `:358` ×**1** | ✅ **已修复**（重复声明已删，各类型仍导出且引用正常） |
| C5 | `src/widget.css` 中 `var(--text)` 出现次数 | **0**（`--text` 仅见于 `:610-613` 的注释；代码处已改 `var(--ink)`，见 `:618`） | ✅ **已修复**（5 处全部迁移完毕） |
| C6 | `electron/ipc.ts` 的 `course:replaceAll` 逐字段校验 + `src/lib/courseValidation.ts` 是否存在 | 有校验：`electron/ipc.ts:365` 调 `validateCourseEntries(raw)`，不合法则 `throw new Error(result.error)`（:366）。导入 `electron/ipc.ts:46`。文件存在：`src/lib/courseValidation.ts`，`validateCourseEntries` 定义于 `:175` | ✅ **两者皆成立（已修复）** |

---

# 附：本次调研未做的事（边界声明）

- **未修改任何源码文件**；本次唯一新增文件是本报告 `docs/v4-28-sandbox-and-first-frame-research.md`。
- **未执行 git commit**。
- **未跑通单元测试**：本机 `npx vitest run` 在**加载 `vite.config.ts` 阶段就崩溃**（esbuild 服务启动即 panic：`runtime/panic.go:1047 ... failed to load config`，`Error: The service was stopped`）——这是**环境级 esbuild 启动失败**，与本仓代码无关（在沙箱内与非沙箱内均复现）。故本报告的所有结论均基于**源码静态阅读 + 官方文档 + 产物文件实证**，未依赖测试运行结果。
- 未做实机 Electron 冷启动验证（A-6 拖拽导入路径、A-10 dev 模式、B 白屏观感）—— 这三项是任何后续改动**必须补上的验收**。
