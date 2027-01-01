/**
 * Electron 主进程入口（架构 §1.3 / §8.8 / §8.9）
 * - 三窗口：主窗口（V3 起 frameless，自绘标题栏）+ 提醒小窗（frameless、alwaysOnTop、skipTaskbar、不抢焦点、停留至手动关闭）
 *   + 桌面挂件（V4.1 阶段 1：frameless、transparent、置顶、不抢焦点；
 *     V4.2 起 resizable:false —— 尺寸锁死 320 宽、高自适应上限 490）
 * - 托盘常驻（关闭窗口最小化到托盘，trayEnabled 可关）
 * - dev/prod 加载路由；调度器启动；IPC 注册
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, Menu, net, Notification, nativeTheme, protocol, screen, Tray, dialog } from 'electron'
import type { ReminderPayload } from '../src/types'
import { todayStr } from '../src/lib/dateUtils'
import { REMINDER_WIDTH, reminderHeightFor } from '../src/lib/reminderLayout'
import { evaluateThemeImage, type ThemeImageReasonCode } from '../src/lib/themeImagePolicy'
import { StoreService } from './store'
import { SchedulerService } from './scheduler'
import { registerIpcHandlers, sendReminderShow } from './ipc'
import { acknowledgeStartup } from './updateGuard'
import { OnlineUpdates } from './onlineUpdates'
import { ReminderExpiryController } from './reminderExpiry'
import { readUiPrefs, writeUiPrefs } from './uiPrefs'
import { resolveThemeMode } from '../src/lib/themeMode'
import { runDailyJobs } from './universityUpdater'
import { getAutoLaunch } from './autoLaunch'
import {
  clampWidgetRect,
  resolveWidgetBounds,
  fittedWidgetHeight,
  heightFits,
  widgetMaxHeight,
  resolveCollapsedAutoFit,
  collapsedWriteHeight,
  collapsedWriteSnapshot,
  WIDGET_COLLAPSED_H,
  WIDGET_DEFAULT_H,
  WIDGET_DEFAULT_W,
  WIDGET_MIN_H,
  WIDGET_MIN_W,
  type WidgetBounds
} from '../src/lib/widgetBounds'
import {
  dockAnchorFromCard,
  dockAnchorFromRect,
  dockPeekRect,
  dockPickSide,
  dockRailRect,
  isPointInDockRect,
  normalizeWidgetDock,
  sameWidgetBounds,
  WIDGET_DOCK_HOVER_MS,
  WIDGET_DOCK_LEAVE_MS,
  WIDGET_DOCK_RAIL,
  type WidgetDockSide
} from '../src/lib/widgetDock'

// ===== 启动期兜底：未捕获异常 / 渲染崩溃 写日志 + 弹窗，避免“闪退无痕” =====
function writeCrashLog(tag: string, err: unknown): void {
  try {
    const dir = process.env.LOCALAPPDATA || process.env.APPDATA || 'C:\\Windows\\Temp'
    const p = path.join(dir, 'sp-crash.log')
    const detail = err instanceof Error ? (err.stack || err.message) : String(err)
    fs.appendFileSync(p, `[${new Date().toISOString()}] ${tag}: ${detail}\n`)
  } catch { /* ignore */ }
}
process.on('uncaughtException', (err) => {
  writeCrashLog('uncaughtException', err)
  if (typeof dialog.showErrorBox === 'function') {
    dialog.showErrorBox('启动异常', err instanceof Error ? (err.stack || err.message) : String(err))
  }
})
process.on('unhandledRejection', (reason) => {
  writeCrashLog('unhandledRejection', reason)
})
app.on('render-process-gone', (_e, _wc, details) => {
  writeCrashLog('render-process-gone', details)
  if (typeof dialog.showErrorBox === 'function') {
    dialog.showErrorBox('页面崩溃', `渲染进程异常退出: ${details?.reason ?? 'unknown'}`)
  }
})

let mainWindow: BrowserWindow | null = null
let reminderWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let tray: Tray | null = null
let store: StoreService | null = null
let scheduler: SchedulerService | null = null
let onlineUpdates: OnlineUpdates | null = null
let quitting = false

/**
 * dev / prod 判定：
 * - dev：`npm run dev` 传入 --dev 参数（electron . --dev）→ 加载 vite dev server
 * - prod：`electron .`（build 后）→ loadFile(dist/…)
 */
const isDev = !app.isPackaged && process.argv.includes('--dev')

/** V3 第二批：开机自启启动时带 --hidden，直接最小化到托盘、不弹主窗口 */
const startHidden = process.argv.includes('--hidden')

// ===== V2 资源路径（架构 v2 §4.2：运行时一律经下列函数，禁止手写绝对路径）=====

/** tessdata 目录：dev=项目 assets/tessdata；prod=安装目录 resources/tessdata（extraResources 包外真实磁盘路径） */
export function getTessdataPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'tessdata') : path.resolve('assets/tessdata')
}

export interface TesseractRuntimePaths {
  /** worker 线程脚本（asarUnpack 后的真实磁盘路径；worker_threads 无法从 asar 内加载） */
  workerPath?: string
  /** tesseract.js-core wasm 目录（asarUnpack 后的真实磁盘路径） */
  corePath?: string
}

/**
 * tesseract worker / wasm core 运行时路径：
 * - dev：留空 → tesseract.js 从 node_modules 默认解析（真实文件系统）
 * - prod：显式指向 app.asar.unpacked（require 进 asar 的副本无法被 worker_threads 加载）
 */
export function getTesseractRuntimePaths(): TesseractRuntimePaths {
  if (!app.isPackaged) return {}
  const unpackedNodeModules = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules')
  return {
    // worker_threads 需要 Node 入口，打包时将其依赖合入独立 worker。
    workerPath: path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'ocr-worker.cjs'),
    corePath: path.join(unpackedNodeModules, 'tesseract.js-core')
  }
}

// ===== V2 主题图片协议（themeimg://）：dev（http 源）与 prod（file 源）统一可加载 userData 本地图片 =====

/** 必须在 app ready 之前注册 scheme 特权 */
protocol.registerSchemesAsPrivileged([
  { scheme: 'themeimg', privileges: { secure: true, supportFetchAPI: true, stream: true, bypassCSP: false } }
])

/**
 * 解析 themeimg://local?path=<encodeURIComponent(绝对路径)> → 真实文件 URL。
 *
 * ★★ V4.13 安全加固：themeimg 从「无白名单的本地文件服务器」收敛为「userData 内的图片」
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 * 原实现只有两步：`searchParams.get('path')` → `fs.existsSync` → `net.fetch(pathToFileURL(path))`。
 * 也就是说**任何**能被拼进 URL 的本地路径都会被主进程读出并回给渲染层。
 * 渲染层 CSP 虽只有 `img-src themeimg:` 放行（index.html），但：
 *   ① `<img>` 本身即是「本地任意文件存在性 / 大小 / 可读性」的信息通道；
 *   ② widget.html 与 reminder.html 的 CSP 是 `default-src 'self'`，
 *      themeimg 在那些窗口连图都加载不了 —— 三个窗口对同一协议的放行口径不一致；
 *   ③ 该协议注册时带 `stream: true`，无体积上限等于把任意大文件读进内存。
 *
 * 收敛后的四道闸（顺序即优先级，任意一道不过即拒）：
 *   ① 扩展名白名单 —— 与 electron/universityImage.ts 的 USER_IMAGE_EXTS 同口径，
 *      顺带杜绝「把 settings.json / holidays.json / ui-prefs.json 当图片读走」；
 *   ② 根目录白名单 —— 只服务 userData 子树（data/theme、uni-images、uni-cache）。
 *      全应用写进 ui-prefs.customBgPath 的图一律来自 app:importImage 的 savedPath
 *      （userData/data/theme 内），院校图来自 userData/uni-images，
 *      故这个白名单不会挡掉任何合法图片；
 *   ③ 体积上限 16 MB；
 *   ④ 显式 Content-Type + X-Content-Type-Options: nosniff ——
 *      .svg 是 XML、可内嵌 script，声明成 image/svg+xml 并禁嗅探后，
 *      即便被非 <img> 上下文取到也不会被当 HTML 执行。
 *
 * ⚠️ 前缀比对必须走 realpath：`path.resolve` 只归一化 `..` 段，
 *   挡不住「userData 内放一个指向 C:\ 的符号链接」这种逃逸。
 *
 * ★ V4.28：判定逻辑（前 3 道闸）已抽离到 src/lib/themeImagePolicy.ts ——
 *   此前这三条闸只有「源码文本断言」保护（tests/qa/qa-v413-security-hardening.test.ts
 *   全文是 readFileSync + toContain），只能证明「代码没变」，不能证明「行为对」。
 *   抽离后由 tests/desktop/theme-image-policy.test.ts 真跑行为用例（部分命中 / `..` 穿越 /
 *   符号链接逃逸 / 体积边界 / 404）。本文件保留：
 *     ① 允许根目录的来源（app.getPath('userData')，依赖 electron，故不能抽离）；
 *     ② 响应文案与响应头（第 4 道闸依赖 electron 的 net）。
 */

/** themeimg 允许服务的根目录集合（userData 全子树） */
function themeImgAllowedRoots(): string[] {
  return [path.resolve(app.getPath('userData'))]
}

/**
 * 拒绝原因文案（对外响应体）。
 * ⚠️ 与 src/lib/themeImagePolicy.ts 的 reason 文案保持一致；
 *   QA 护栏（tests/qa/qa-v413-security-hardening.test.ts）按源码文本钉住这四个字符串，
 *   改动它们等于改动对外契约。
 */
const THEME_IMG_REASON_TEXT: Partial<Record<ThemeImageReasonCode, string>> = {
  forbiddenExtension: 'forbidden extension',
  forbiddenPath: 'forbidden path',
  notFound: 'not found',
  imageTooLarge: 'image too large'
}

async function handleThemeImgRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const filePath = url.searchParams.get('path')
  if (!filePath) return new Response('missing path', { status: 400 })
  // 前 3 道闸（扩展名 / 根目录 / 体积）由策略模块判定 —— 见 src/lib/themeImagePolicy.ts
  const verdict = evaluateThemeImage(filePath, themeImgAllowedRoots())
  if (verdict.status !== 200) {
    const reason = THEME_IMG_REASON_TEXT[verdict.code] ?? verdict.reason
    return new Response(reason, { status: verdict.status })
  }
  try {
    const upstream = await net.fetch(pathToFileURL(filePath).toString())
    if (!upstream.ok) return new Response('not found', { status: 404 })
    // 闸④：显式类型 + 禁嗅探（拷贝而非原地改，避免 Headers 被冻结时抛错）
    const headers = new Headers(upstream.headers)
    headers.set('Content-Type', verdict.mime)
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(upstream.body, { status: 200, headers })
  } catch {
    return new Response('not found', { status: 404 })
  }
}

/** 资源路径（架构 §8.8）：dev=app.getAppPath()/public；prod=dist（vite 复制 public → dist） */
export function getResourcePath(rel: string): string {
  const base = isDev ? path.join(app.getAppPath(), 'public') : path.join(app.getAppPath(), 'dist')
  return path.join(base, rel)
}

/**
 * ★★ V4.13 安全加固：三窗口统一装「导航护栏」。
 *
 * 为什么必须有：渲染层一旦执行 `window.open(url)` 或点击 `<a target="_blank">`，
 * Electron 会新建一个 **webPreferences 与父窗口完全相同**的 BrowserWindow
 * —— 也就是说新窗口**带着同一份 preload**，因而拿得到全部 IPC 白名单。
 * 而那个窗口是能被导航到任意远程地址的（`loadURL` 由页面自己发起，
 * 不受我们 CSP 的 `default-src 'self'` 约束，CSP 只拦资源不拦顶层导航目标）。
 * 链条凑齐就是「远程页面 + 本机全部 IPC」，属于 Electron 最经典的提权路径。
 *
 * 本应用**近乎零远程内容**：主进程有且仅有一个出网点 —— V4.18 第 2 期的
 * 「软科三榜年度同步」（electron/rankingSync.ts，net.fetch，域名白名单
 * www.shanghairanking.cn + 仅 https + 20s 单请求超时 + 失败静默降级保留原文件，
 * 由设置页「同步院校数据」手动触发）。它拉的是公开榜单 JSON、不存凭据，
 * 且渲染层 CSP 是 default-src 'self'，同步逻辑因此只能放在主进程。
 * 除此之外全仓零出网：themeimg 只是本地 file:// 读取，外链一律走
 * uni:openLink → shell.openExternal 交给系统浏览器。
 * 所以这里可以、也应当一律拒绝：
 *   - `setWindowOpenHandler` 一律 deny（应用内没有任何需要新窗口的场景）；
 *   - `will-navigate` 只放行「同 URL 重载」（dev 态 vite HMR 会触发 reload）。
 *
 * ⚠️ 三个窗口都要装：主窗 / 提醒窗 / 挂件窗各自是独立 BrowserWindow，
 *    漏掉任何一个都会留下一个可被导航的特权窗口。
 */
function hardenWindowNavigation(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    // 同 URL 重载放行（vite HMR / 用户手动刷新）；换成其它地址一律拦掉
    if (url === win.webContents.getURL()) return
    event.preventDefault()
    console.warn('[main] 已拦截跨源导航:', url)
  })
}

/** 主窗口 */
function createMainWindow(): BrowserWindow {
  const bootPrefs = readUiPrefs()
  // Keep native chrome (title bar, scrollbars, native menus) in step with the renderer.
  nativeTheme.themeSource = bootPrefs.themeMode
  const bootTheme = resolveThemeMode(bootPrefs.themeMode, nativeTheme.shouldUseDarkColors)
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: bootTheme === 'dark' ? '#080B11' : '#f6f8fc',
    // V3：隐藏原生标题栏，改用渲染层自绘标题栏（WindowControls ─ □ ✕）
    frame: false,
    title: '循光序',
    icon: getResourcePath('icon.png'),
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // ★ V4.31：启用 Chromium 沙箱（Electron 20+ 默认基线）。
      //   此前显式写 false = 主动关闭 OS 级沙箱，与现代 Electron 相反。
      //   可行性依据见 docs/v4-28-sandbox-and-first-frame-research.md 任务 A。
      sandbox: true
    }
  })

  if (isDev) {
    void win.loadURL('http://localhost:5173/index.html')
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    // 鲁棒加载：依次尝试多个候选路径，避免依赖 app.getAppPath()/CWD 导致「找不到 index.html → 无窗口」
    const htmlCandidates = [
      path.join(app.getAppPath(), 'dist', 'index.html'),
      path.join(__dirname, '..', 'dist', 'index.html'),
      path.join(process.cwd(), 'dist', 'index.html')
    ]
    const htmlPath = htmlCandidates.find((p) => {
      try { return fs.existsSync(p) } catch { return false }
    })
    if (htmlPath) {
      void win.loadFile(htmlPath)
    } else {
      const msg =
        '找不到 dist/index.html，请先运行 npm run build:d-drive。候选路径：\n' + htmlCandidates.join('\n')
      console.error('[main] ' + msg)
      if (typeof dialog.showErrorBox === 'function') dialog.showErrorBox('启动失败', msg)
    }
  }
  hardenWindowNavigation(win)

  // 兜底：若 4s 内未触发 ready-to-show（如渲染加载异常），仍强制显示窗口，避免「进程在但无窗口」
  const showFallback = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      console.warn('[main] ready-to-show 未在 4s 内触发，强制显示主窗口')
      win.show()
    }
  }, 4000)

  win.on('ready-to-show', () => {
    clearTimeout(showFallback)
    // 开机自启（--hidden）时不弹窗，直接进托盘常驻
    if (!startHidden) win.show()
  })

  // 渲染层加载失败时弹错误框并强制显示，避免「进程在但无窗口」
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    const msg = `页面加载失败 (${code}): ${desc}\n${url}`
    console.error('[main] ' + msg)
    if (!win.isVisible()) win.show()
    if (typeof dialog.showErrorBox === 'function') dialog.showErrorBox('页面加载失败', msg)
  })

  // Electron can keep document.hidden false when a native window goes to tray.
  const publishVisibility = (visible: boolean): void => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send('win:visibilityChanged', visible)
    }
  }
  win.on('hide', () => publishVisibility(false))
  win.on('minimize', () => publishVisibility(false))
  win.on('restore', () => publishVisibility(win.isVisible()))
  win.on('show', () => publishVisibility(!win.isMinimized()))

  // 最大化状态变化同步到自绘标题栏。
  win.on('maximize', () => {
    if (!win.isDestroyed()) win.webContents.send('win:maximizedChanged', true)
  })
  win.on('unmaximize', () => {
    if (!win.isDestroyed()) win.webContents.send('win:maximizedChanged', false)
  })

  // 关闭 → 最小化到托盘（trayEnabled）；真正退出走托盘菜单/before-quit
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

  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

/** 提醒小窗：常驻只 hide 不销毁（架构 §8.10） */
function createReminderWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: REMINDER_WIDTH,
    // V4.14方案 C：初始高度=单条卡片高度（80），避免启动瞬间沿用旧版260 高度闪现
    height: reminderHeightFor(1),
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false, // 不抢焦点
    transparent: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true // ★ V4.31：启用 Chromium 沙箱（三窗口同进同退，共用同一 preload）
    }
  })

  if (isDev) {
    void win.loadURL('http://localhost:5173/reminder.html')
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'reminder.html'))
  }
  hardenWindowNavigation(win)

  // 小窗只 hide 不销毁；position 由 show 时移到右下角
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })

  return win
}

/**
 * 提醒小窗显示于右下角（主显示器工作区坐标）
 *
 * ★ V4.14：用 `getContentSize()` 而非 `getSize()` ━━━━━━━━━━━━━━━━━━━━━
 *   设置尺寸时用的是 `setContentSize()`（内容区），定位就必须按内容区量，
 *   否则「设置什么尺寸就按什么尺寸定位」不自洽（挂件曾踩过透明窗每边差 1px 导致回读单调发散的坑）。
 */
function showReminderWindowAtBottomRight(win: BrowserWindow): void {
  const { workArea } = screen.getPrimaryDisplay()
  const [w, h] = win.getContentSize()
  const x = Math.max(workArea.x, workArea.x + workArea.width - w - 16)
  const y = Math.max(workArea.y, workArea.y + workArea.height - h - 16)
  win.setPosition(x, y, false)
  win.showInactive() // 不抢焦点
  win.setAlwaysOnTop(true, 'screen-saver')
}

/**
 * ★ V4.30：提醒小窗**自动退场**控制器（接线处）
 *
 * 用户报：「有时候我上课回来，这节课已经结束了，但是提醒弹窗还在」。
 * 根因是提醒小窗从 V4.14 上线至今**没有任何自动退场定时器**，
 * 只有三条手动关闭路径 —— 用户直接去上课没点它，窗口就一直挂在右下角。
 *
 * 退场语义（按行粒度，见 src/lib/reminderExpiry.ts）：
 *   advance 行（课前）→ 上课时刻失效；start 行（上课）→ 下课时刻失效；
 *   到点移除该行并重绘（不播声），全部行退场才隐藏窗口。
 *
 * 依赖注入而非直接用 electron：控制器只 import type，运行时零 electron 依赖
 * → vitest 可在 node 环境真跑整个退场流程（见 tests/desktop/reminder-expiry.test.ts）。
 */
const reminderExpiry = new ReminderExpiryController({
  getWindow: () => reminderWindow,
  hideWindow: (win) => {
    ;(win as BrowserWindow).hide()
  },
  resizeWindow: (win, lineCount) => {
    // ★ 窗口 resizable:false，只有主进程能改尺寸；且必须用 setContentSize（内容区）
    ;(win as BrowserWindow).setContentSize(REMINDER_WIDTH, reminderHeightFor(lineCount))
  },
  repositionWindow: (win) => {
    // 高度变了 → 右下角坐标要重算（定位内部按 getContentSize 量，与 setContentSize 自洽）
    showReminderWindowAtBottomRight(win as BrowserWindow)
  },
  sendPayload: (win, payload) => {
    sendReminderShow(win as BrowserWindow, payload)
  }
})

/**
 * ★ V4.6 拖出屏幕自愈：把窗口位置夹回「窗口大部分所在显示器」的工作区。
 *
 * ★★ 为什么按窗口当前所在屏夹、而不是恒主屏 ━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   外接显示器场景下，恒夹主屏会把停在副屏边缘的挂件整个拽回主屏。
 *   getDisplayMatching(窗口外框) 返回与该矩形重叠面积最大的显示器
 *   （窗口完全在屏幕外时返回最近的一块），两种情形都落到正确的工作区。
 *
 * 只在夹动真正发生时 setPosition：程序性定位不会触发 moved（不会造成回环）。
 *
 * 背景（用户实拍「挂件右边显示不全」）：Windows 允许把可拖动窗口拖出屏幕边缘，
 * 此前 moved 只落盘不夹紧，autoFit / setCollapsed 又只夹 Y 不夹 X ——
 * 挂件一旦停在屏幕右缘外，整个会话期都不会自愈。
 */
function snapWidgetIntoWorkArea(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const [x, y] = win.getPosition()
  const [, h] = win.getContentSize()
  const { workArea } = screen.getDisplayMatching(win.getBounds())
  const c = clampWidgetRect({ x, y, w: WIDGET_DEFAULT_W, h }, workArea)
  if (c.x !== x || c.y !== y) win.setPosition(c.x, c.y)
}

/**
 * 桌面挂件窗口（V4.1 阶段 1 · 架构见 docs/桌面挂件开发计划-V4.1.md 第 2 节）
 *
 * ⚠️ 本阶段只做「骨架 + 透明可行性实机验证」，不接任何业务数据。
 *
 * 关键参数与理由：
 * - `transparent: true`：**全项目零先例**（此前唯一出现处是提醒窗显式 `false`）。
 *   Windows 上 `transparent` + `resizable` 组合易出现圆角锯齿 / 黑边 / 拖动残影，
 *   故本阶段专门用圆角色块验证；若不可用，阶段 2~4 需整体降级。
 * - `backgroundColor: '#00000000'`：透明窗口必须显式给全透明底色，
 *   否则 Windows 上会残留一层不透明默认底（等价于提醒窗的 `#ffffff` 反例）。
 * - `resizable: true` + `minWidth/minHeight`：给下限，防止拖到负尺寸导致渲染异常。
 * - `hasShadow: false`：透明窗自带阴影在 Windows 上是黑边来源之一，阶段 1 先关掉排除干扰。
 * - `focusable: false`：置顶常驻小窗不得抢走输入焦点（打字时焦点不能被夺走）。
 * - `show:false` + `once('ready-to-show')`：避免白屏闪烁。
 *
 * 单例复用：由 `ensureWidgetWindow()` 负责「建一次」，之后只 hide/show，永不重复建窗
 * （与提醒窗 `:302` 建一次、`:329-334` 复用的模式一致）。
 */
function createWidgetWindow(): BrowserWindow {
  widgetDockPeek = false
  widgetDockHold = false
  widgetUserDragging = false
  clearWidgetDockHoverTimers()
  stopWidgetDockWatcher()
  const win = new BrowserWindow({
    // ★ 冲突①：原300×220 / min200×140 装不下四模块（最少需~340px 高），
    //   按视觉稿 :535-537 改为 320×420、最小 260×180。
    //   ⚠️ 420 只是首屏兜底；真实高度由渲染层实测内容后经 autoFit 贴合（N1）。
    // ★ V4.2：resizable:false —— 用户反馈「固定悬浮窗窗口大小」。实测过的两个后果：
    //   ①折叠态被拖下边缘 → 窗口变巨大白框（内容仍只有 WIDGET_COLLAPSED_H 那么高：
    //     V4.20 起是两行 = 骨架 56 + 激励语 18，.wg-root min-height:100%撑满）
    //   ② 展开态被拖高/拖矮 → 内容底部被裁且无法恢复
    //   两者都源于「用户能改尺寸」这一前提本身。锁死后该前提不成立，
    //   尺寸只在 [WIDGET_COLLAPSED_H] ∪ [WIDGET_BARE_H, widgetMaxHeight] 内由内容决定。
    //   minWidth/minHeight 保留：resizable:false 下它们不生效，但 setMinimumSize
    //   与 QA 静态断言都依赖这两个常量，去掉反而会让下限保护失去依托。
    width: WIDGET_DEFAULT_W,
    height: WIDGET_DEFAULT_H,
    minWidth: WIDGET_MIN_W,
    minHeight: WIDGET_MIN_H,
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false, // 不抢焦点（冲突②：仅输入态临时放开，见 setInputMode）
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: '桌面挂件',
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true // ★ V4.31：启用 Chromium 沙箱（三窗口同进同退，共用同一 preload）
    }
  })
  // ★★ V4.26：建窗时把「磁盘折叠态」用 query 传给渲染层 ━━━━━━━━━━━━━━━━━━━━
  //   渲染层的 collapsed 原本硬编码初始为 false，要等异步 IPC 回来才同步，
  //   而高度 effect 是挂载即同步上报的 —— 于是「磁盘说折叠、首帧却是展开态」
  //   的窗口期会先上报一次展开态高度（约 440），被下面的折叠分支当成折叠
  //   内容高把窗口撑高，之后再也缩不回来（实机：窗口卡在高高度 + 下方大片空白）。
  //   传 query 让首帧 DOM 与磁盘一致，竞态从源头消失。不新增 IPC 通道（C2）。
  const collapsedQuery = readUiPrefs().widgetCollapsed ? '1' : '0'
  if (isDev) {
    void win.loadURL(`http://localhost:5173/widget.html?collapsed=${collapsedQuery}`)
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'widget.html'), {
      query: { collapsed: collapsedQuery }
    })
  }
  hardenWindowNavigation(win)
  win.webContents.on('did-finish-load', () => sendWidgetLayout(win))

  // 就绪后再显示，避免透明窗先闪一帧白底
  win.once('ready-to-show', () => {
    // ★ 必须在显示**之前**定位：Windows 上透明窗首次显示时若还没 setBounds，
    //   会先用「屏幕居中」的位置闪一下（实测冷启动落在 692,300 而非记忆/默认位）。
    //   这里再定位一次，保证「首次创建」与「隐藏后重开」两条路径位置一致。
    applyWidgetBounds(win)
    win.showInactive()
    win.setAlwaysOnTop(true, 'screen-saver')
    sendWidgetLayout(win)
    startWidgetDockWatcherIfNeeded()
  })

  // 单例复用：非退出态的关闭一律转 hide，保留窗口与渲染层状态
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      // 关闭前落盘一次，保证「关窗 → 重开 → 位置恢复」成立（程序性路径，不采信回读宽度）
      persistWidgetBounds(win)
      win.hide()
    }
  })

  // 位置记忆：只在「拖动结束(moved)」落盘一次。
  // ⚠️ 必须用 moved（**结束后**触发），不能用 move（连续触发），否则拖动过程中会高频写盘。
  // ★ V4.2：resized 监听已删除。resizable:false 之后用户无法缩放，而 Windows 上
  //   程序性 setContentSize 是**会**触发 resized 的 ——留着它只会让每次 autoFit
  //   都回调进persistWidgetBounds，形成「贴合 → 落盘 → 再贴合」的回环。
  //   旧代码注释断言「moved/resized 只覆盖用户手势，程序性 setBounds 不触发」，
  //   该断言过强且已被实测证伪，不要再依赖它。
  // ★ 程序性定位（applyWidgetBounds / setCollapsed / autoFit / resetPos）不会触发 moved，
  //   故这些函数各自显式调 persistWidgetBounds（见下）。
  // V5.3：拖动已贴边 peek 时，悬停 watcher 的收起计时会先于 moved 触发而把窗口改回 rail，
  // 原生移动循环随之被打断，表现为「卡片拖不回其他边/中间」。
  // will-move 只在用户开始拖动时触发（Windows），借此挂起 hover 状态直到 moved 结束；
  // 程序性 applyWidgetDockRect 的 160ms 忽略窗口避免被误判为用户拖动。
  win.on('will-move', () => {
    if (Date.now() < widgetIgnoreMovedUntil) return
    const prefs = readUiPrefs()
    if (!normalizeWidgetDock(prefs.widgetDock)) return
    widgetUserDragging = true
    clearWidgetDockHoverTimers()
  })
  win.on('moved', () => {
    // V5.3：程序性 setContentSize/setPosition 也会让部分 Electron 版本发 moved；
    // 自己贴边的那一下 150ms 内直接忽略，避免把 rail→peek 误判成用户拖动。
    if (Date.now() < widgetIgnoreMovedUntil) return
    // V5.8：自定义拖动期间窗口由主进程逐帧 setPosition，这些 moved 不算最终落点
    if (widgetDragTimer) return
    try {
      settleWidgetAfterUserMove(win)
    } finally {
      widgetUserDragging = false
    }
  })

  // 隐藏前也落盘一次：程序性移动后若直接隐藏（无moved 事件），位置会丢。
  win.on('hide', () => {
    stopWidgetDragTimer()
    persistWidgetBounds(win)
    stopWidgetDockWatcher()
    widgetUserDragging = false
  })

  win.on('closed', () => {
    stopWidgetDragTimer()
    stopWidgetDockWatcher()
    widgetDockPeek = false
    widgetDockHold = false
    widgetUserDragging = false
    widgetWindow = null
  })

  return win
}

/**
 * 挂件渲染层最近一次实测的内容自然高度（CSS px，未乘 zoom）；0 = 还没量到。
 *
 * ★ V4.2：**只有 autoFit(contentH) 会写它**。persistWidgetBounds 曾把「窗口高」
 *   写进来，那是把两个不同语义的量混为一谈：窗口高包含 minHeight 弹回、用户
 *   拖动残留等一切噪声，用它当内容高会让展开目标高度算错、底部被裁。
 */
let widgetContentH = 0
// V5.3 四边贴边（仅主进程内存态；是否贴边、贴哪边由 uiPrefs.widgetDock 持久化）
let widgetDockPeek = false
let widgetDockHold = false
let widgetUserDragging = false
let widgetDockWatcher: ReturnType<typeof setInterval> | null = null
let widgetDockEnterTimer: ReturnType<typeof setTimeout> | null = null
let widgetDockLeaveTimer: ReturnType<typeof setTimeout> | null = null
let widgetIgnoreMovedUntil = 0
// V5.8 自定义拖动：透明无焦点窗上 -webkit-app-region 在部分区域不触发原生拖动，
// 改为渲染层 pointerdown 后逐帧读取全局光标、主进程 setPosition 移动窗口。
let widgetDragTimer: ReturnType<typeof setInterval> | null = null
let widgetDragOffset: { x: number; y: number } | null = null
// V5.8：贴边 rail ⇄ 卡片展开的平滑过渡（主进程按帧插值窗口矩形，避免硬弹）
const WIDGET_DOCK_ANIM_MS = 200
let widgetDockAnimTimer: ReturnType<typeof setInterval> | null = null

function stopWidgetDockAnim(): void {
  if (widgetDockAnimTimer) {
    clearInterval(widgetDockAnimTimer)
    widgetDockAnimTimer = null
  }
}

/** 用户拖动结束后的统一落点处理（原生 moved 与自定义 pointer 拖动共用）。 */
function settleWidgetAfterUserMove(win: BrowserWindow): void {
  const prefs = readUiPrefs()
  const side = normalizeWidgetDock(prefs.widgetDock)
  const cursor = screen.getCursorScreenPoint()
  const { workArea } = screen.getDisplayNearestPoint(cursor)
  const rect = readWidgetWindowRect(win)
  if (side) {
    const expected = widgetDockWindowRect(win, prefs, side, widgetDockPeek)
    if (sameWidgetBounds(rect, expected, 3)) return
    const nextSide = dockPickSide(rect, workArea)
    if (nextSide) dockWidgetWindow(win, nextSide, rect, true)
    else undockWidgetWindow(win, rect)
    return
  }
  // 自由卡片拖到四边附近 → 吸附成 rail；否则保持原 V4.6 的夹回+落盘。
  const clamped = clampWidgetRect({ ...rect, w: WIDGET_DEFAULT_W }, workArea)
  const nextSide = dockPickSide(clamped, workArea)
  if (nextSide) {
    dockWidgetWindow(win, nextSide, clamped, false)
    return
  }
  // ★ V4.6 拖出屏幕自愈：拖动结束先把窗口夹回工作区，再落盘。
  snapWidgetIntoWorkArea(win)
  persistWidgetBounds(win)
}

/**
 * 按持久化偏好定位挂件窗口（越界自动回落默认位）。
 *
 * 两处调用，缺一不可：
 *  - ensureWidgetWindow：隐藏后重开时定位
 *  - createWidgetWindow 的 ready-to-show：**首次创建**时定位（否则会先按屏幕居中闪一下）
 *
 * ★ V4.2：删掉了 `persist` 形参。它从来没被传true过（两处调用点都是单参），
 *   是一段永远不会走到的分支 —— 留着只会让人误以为「定位时会顺带落盘」。
 */
function applyWidgetBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const prefs = readUiPrefs()
  const { workArea } = screen.getPrimaryDisplay()
  // ★ 越界校验：换过显示器 / 拔掉外设后磁盘坐标会落到当前 workArea 之外，
  //   resolveWidgetBounds 会回落到稿子默认位置（右下角距边 24px）。
  //   第5 参传zoomFactor：CSS px → 窗口 DIP 的换算口径与 autoFit 保持一致，
  //   否则 150%缩放下首帧窗口会比autoFit 后续贴合的目标矮一截。
  const target = resolveWidgetBounds(
    prefs.widgetPos,
    workArea,
    prefs.widgetCollapsed,
    widgetContentH,
    win.webContents.getZoomFactor()
  )
  const dockSide = normalizeWidgetDock(prefs.widgetDock)
  if (dockSide) {
    applyWidgetDockRect(win, widgetDockWindowRect(win, prefs, dockSide, widgetDockPeek))
    sendWidgetLayout(win)
  } else {
    applyWidgetRect(win, target)
  }
}

/**
 * ★★ 尺寸/位置写盘的唯一入口（N2 根治点）
 *
 * 实测结论（本机 Electron 33 + Windows，见 scripts/probe-geometry.cjs）：
 *   setBounds({width:320}) → getBounds().width 回读 **322**（Windows 不可见边框，每边 +1）
 *   setContentSize(320)   → getContentSize() 回读 **320**（严格互逆，4 轮往返零漂移）
 *
 * 因此：**尺寸一律走 contentSize 通道**。只要用 getBounds() 的回读值当「用户期望宽度」
 * 存回磁盘，就会形成 +2px 的正反馈环：
 *   setBounds(320) → 落盘 322 → 下轮把 322 当用户宽度 → setBounds(322) → 落盘 324 → …
 * 这正是 N2「连点重置位置宽高各+2」的全部机制。
 * 而 contentSize 通道严格互逆，天然收敛 —— 这不是打补丁，是让反馈环在数学上不存在。
 */
function applyWidgetRect(win: BrowserWindow, target: WidgetBounds): void {
  stopWidgetDockAnim()
  // ★★ V4.6 最终防线：任何来源的目标矩形都先夹回「目标所在显示器」的工作区 ━━
  //   resolveWidgetBounds 已对恢复位做了主屏校验，但 autoFit / setCollapsed 传来的
  //   x 是窗口当前位置（可能已被拖到屏外），这里统一兜底「落窗必可见」。
  //   按目标矩形匹配显示器：resetPos 这类主动换位的定位也能落到正确的屏。
  const { workArea } = screen.getDisplayMatching({
    x: target.x,
    y: target.y,
    width: target.w,
    height: target.h
  })
  const t = clampWidgetRect(target, workArea)
  // ★ minHeight 必须跟着目标高度一起降：模块全关时内容仅约 101px，
  //   若把 minHeight 固定在 WIDGET_MIN_H(180)，setContentSize 会被弹回 180，
  //   「三个都关掉时不留一大块空白」就落空了（WIDGET_BARE_H 的存在意义）。
  //   折叠态同理要放开到 WIDGET_COLLAPSED_H。
  //   +8 是「折叠尺寸容差」：WIDGET_COLLAPSED_H 与最矮展开态 101 之间没有别的合法值，
  //   判据与 normalizeWidgetHeight / reconcileWidgetCollapsed 保持同一套口径
  //   （见 widgetBounds.ts 的 COLLAPSED_TOLERANCE）。
  const minH = t.h <= WIDGET_COLLAPSED_H + 8
    ? WIDGET_COLLAPSED_H
    : Math.min(WIDGET_MIN_H, t.h)
  win.setMinimumSize(WIDGET_MIN_W, minH)
  // 尺寸走 contentSize（与落盘回读同坐标系）；位置走 setPosition（与 getPosition 同坐标系）
  win.setContentSize(t.w, t.h)
  win.setPosition(t.x, t.y)
}

/**
 * 把挂件窗口的位置/尺寸写入 ui-prefs.json（绝不碰恒6 字段的 Settings）。
 * 落盘前先经normalizeUiPrefs 归一化，脏数据不会进磁盘。
 *
 * ★ 必须用 getContentSize()（内容框）而不是 getBounds()（外框）：
 *   Windows 上透明窗存在不可见边框，外框比内容框每边大 1px。
 *   落盘外框值 → 下轮当用户期望写回 → 每轮 +2px 发散（见 applyWidgetRect 的实测注释）。
 *
 * ★★ V4.2 三处删除，各自对应一个实测到的 bug ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   ① `fromUserGesture` 形参整个删掉：它唯一的存在理由是「区分用户拖出来的尺寸
 *      与程序设定的尺寸」，而 resizable:false 之后用户已无法拖出尺寸，区分失去意义。
 *   ② 不再写 widgetCollapsed：旧代码用 `h <= 64` 反推折叠态。用户在折叠态拖了
 *      一下窗口 → 被反推成「展开」落盘 → 下次启动渲染层按展开渲染却只有折叠内容，
 *      窗口又高 → 用户看到的正是那张巨大白框截图。
 *      现在折叠态是**显式用户动作**，只由 setCollapsed 一个地方写。
 *   ③ 不再写 `widgetContentH = h`：这里的 h 是**窗口高**，而 widgetContentH 的语义是
 *      **渲染层实测的内容自然高**。两者混用后，setCollapsed 会用「窗口高」当内容高去
 *      算展开目标高度，把窗口开得过高（配合 .wg-bd overflow:hidden 就是底部裁切）。
 *      widgetContentH 现在只由 autoFit(contentH) 一个地方写。
 */
function persistWidgetBounds(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  // 贴边时窗口真实尺寸是 42×168 细条或 320×peek；绝不能把 rail 尺寸写进
  // widgetPos（它只存 320×展开高 的逻辑卡片锚点），也不破坏折叠态 flag。
  if (normalizeWidgetDock(readUiPrefs().widgetDock)) return
  try {
    // ★ contentSize 通道严格互逆（实测 4 轮往返零漂移），外框通道每轮 +2
    const [, h] = win.getContentSize()
    const [x, y] = win.getPosition()
    // ★★ V4.6：落盘前先夹回「窗口所在显示器」的工作区（与 snapWidgetIntoWorkArea
    //   同一口径）—— 磁盘坐标必须是屏内的。否则脏值（拖出屏后落的盘、换缩放后
    //   失效的坐标）即使下次启动被 resolveWidgetBounds 判越界丢弃，
    //   也只能整体回落默认位，白白丢掉用户的摆放位置。
    //   本机实测过的脏值：x=1412（右缘 1732 > 屏幕 DIP 宽 1707）。
    const { workArea } = screen.getDisplayMatching(win.getBounds())
    const c = clampWidgetRect({ x, y, w: WIDGET_DEFAULT_W, h }, workArea)
    const prefs = readUiPrefs()
    // 宽度恒定：即便回读出 321 的初始化瞬态也不采信（resizable:false 下用户改不了宽度）
    writeUiPrefs({
      ...prefs,
      // h 仍然落盘：它是 reconcileWidgetCollapsed 纠正折叠态 flag 的唯一依据
      widgetPos: { x: c.x, y: c.y, w: WIDGET_DEFAULT_W, h }
    })
  } catch (err) {
    console.error('[main] persistWidgetBounds failed:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * 挂件单例获取：首次调用时创建，之后一律复用（绝不每次调用都建新窗）。
 * @param show true = 确保存在并显示；false = 确保存在即可（不改变可见性）
 */
function ensureWidgetWindow(show: boolean): BrowserWindow | null {
  if (!widgetWindow || widgetWindow.isDestroyed()) {
    widgetWindow = createWidgetWindow()
  }
  const win = widgetWindow
  if (show && !win.isDestroyed() && !win.isVisible()) {
    //阶段 4：恢复用户上次位置；越界（含换显示器 / 拔外设）自动回落默认位。
    //首次创建的位置由 createWidgetWindow 的 ready-to-show 负责，这里只管「重开」。
    if (normalizeWidgetDock(readUiPrefs().widgetDock)) widgetDockPeek = false
    applyWidgetBounds(win)
    win.showInactive() // 不抢焦点
    win.setAlwaysOnTop(true, 'screen-saver')
    sendWidgetLayout(win)
    startWidgetDockWatcherIfNeeded()
  }
  return win
}

// ===== V5.3：四边停靠（rail ⇄ peek）与拖离恢复自由卡片 =====

function readWidgetWindowRect(win: BrowserWindow): WidgetBounds {
  const [x, y] = win.getPosition()
  const [w, h] = win.getContentSize()
  return { x, y, w, h }
}

function widgetDockCardHeight(win: BrowserWindow): number {
  const { workArea } = screen.getPrimaryDisplay()
  return fittedWidgetHeight(
    widgetContentH,
    win.webContents.getZoomFactor(),
    widgetMaxHeight(workArea)
  )
}

/** 由逻辑卡片锚点推导当前 dock 的真实窗口矩形（rail 或 peek）。 */
function widgetDockWindowRect(
  win: BrowserWindow,
  prefs: ReturnType<typeof readUiPrefs>,
  side: WidgetDockSide,
  peek: boolean
): WidgetBounds {
  const { workArea } = screen.getPrimaryDisplay()
  const cardH = widgetDockCardHeight(win)
  const free = resolveWidgetBounds(
    prefs.widgetPos,
    workArea,
    false,
    widgetContentH,
    win.webContents.getZoomFactor()
  )
  const anchor = dockAnchorFromCard(free, workArea, cardH)
  return peek ? dockPeekRect(anchor, side, workArea, cardH) : dockRailRect(anchor, side, workArea, cardH)
}

function applyWidgetDockRect(win: BrowserWindow, rect: WidgetBounds): void {
  if (win.isDestroyed()) return
  stopWidgetDockAnim()
  // rail 只有 42px 宽/高，必须先把旧的最小尺寸 260×180 放开，否则 setContentSize 会被 Window 的
  // 最小尺寸约束夹回 260px 宽，rail 就变成一块大空白；回归自由卡片时 applyWidgetRect 会恢复旧下限。
  win.setMinimumSize(WIDGET_DOCK_RAIL, WIDGET_DOCK_RAIL)
  win.setContentSize(Math.max(1, Math.round(rect.w)), Math.max(1, Math.round(rect.h)))
  win.setPosition(Math.round(rect.x), Math.round(rect.y))
  widgetIgnoreMovedUntil = Date.now() + 160
}

/**
 * V5.8：把窗口从当前矩形缓动到目标矩形（rail ⇄ peek）。
 * 注意不能用 setBounds：Windows 透明窗有 1px 不可见边框，setBounds 会与
 * readWidgetWindowRect 的 contentSize 口径错位；继续走 setContentSize + setPosition。
 */
function animateWidgetDockRect(win: BrowserWindow, target: WidgetBounds, durationMs = WIDGET_DOCK_ANIM_MS): void {
  if (win.isDestroyed()) return
  stopWidgetDockAnim()
  const from = readWidgetWindowRect(win)
  if (sameWidgetBounds(from, target, 1)) {
    applyWidgetDockRect(win, target)
    return
  }
  win.setMinimumSize(WIDGET_DOCK_RAIL, WIDGET_DOCK_RAIL)
  const startedAt = Date.now()
  const timer = setInterval(() => {
    const w = widgetWindow
    if (!w || w.isDestroyed() || widgetDockAnimTimer !== timer) {
      clearInterval(timer)
      if (widgetDockAnimTimer === timer) widgetDockAnimTimer = null
      return
    }
    const progress = Math.min(1, (Date.now() - startedAt) / durationMs)
    const eased = 1 - Math.pow(1 - progress, 3)
    const ww = Math.max(1, Math.round(from.w + (target.w - from.w) * eased))
    const hh = Math.max(1, Math.round(from.h + (target.h - from.h) * eased))
    const xx = Math.round(from.x + (target.x - from.x) * eased)
    const yy = Math.round(from.y + (target.y - from.y) * eased)
    w.setContentSize(ww, hh)
    w.setPosition(xx, yy)
    widgetIgnoreMovedUntil = Date.now() + 160
    if (progress >= 1) {
      clearInterval(timer)
      if (widgetDockAnimTimer === timer) widgetDockAnimTimer = null
      // 动画期间内容高度可能变化（ResizeObserver 在上报），结束前按当前偏好重算最终矩形
      const p = readUiPrefs()
      const s = normalizeWidgetDock(p.widgetDock)
      applyWidgetDockRect(w, s ? widgetDockWindowRect(w, p, s, widgetDockPeek) : target)
    }
  }, 16)
  widgetDockAnimTimer = timer
  widgetIgnoreMovedUntil = Date.now() + durationMs + 160
}

/** playwright/probe 与主进程共用：切换 peek 态并带动画与布局广播。 */
function transitionWidgetDockPeek(
  win: BrowserWindow,
  prefs: ReturnType<typeof readUiPrefs>,
  side: WidgetDockSide,
  peek: boolean
): void {
  animateWidgetDockRect(win, widgetDockWindowRect(win, prefs, side, peek))
  sendWidgetLayout(win)
}

function clearWidgetDockHoverTimers(): void {
  if (widgetDockEnterTimer) {
    clearTimeout(widgetDockEnterTimer)
    widgetDockEnterTimer = null
  }
  if (widgetDockLeaveTimer) {
    clearTimeout(widgetDockLeaveTimer)
    widgetDockLeaveTimer = null
  }
}

function stopWidgetDockWatcher(): void {
  stopWidgetDockAnim()
  clearWidgetDockHoverTimers()
  if (widgetDockWatcher) {
    clearInterval(widgetDockWatcher)
    widgetDockWatcher = null
  }
}

function startWidgetDockWatcherIfNeeded(): void {
  if (widgetDockWatcher) return
  if (!normalizeWidgetDock(readUiPrefs().widgetDock)) return
  widgetDockWatcher = setInterval(checkWidgetDockHover, 120)
}

function sendWidgetLayout(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  const prefs = readUiPrefs()
  const dock = normalizeWidgetDock(prefs.widgetDock)
  if (win.webContents) {
    win.webContents.send('widget:refresh', { dock, peek: widgetDockPeek })
  }
}

function setWidgetDockPeek(win: BrowserWindow, peek: boolean): void {
  if (win.isDestroyed()) return
  const prefs = readUiPrefs()
  const side = normalizeWidgetDock(prefs.widgetDock)
  if (!side) return stopWidgetDockWatcher()
  if (widgetDockPeek === peek) {
    sendWidgetLayout(win)
    return
  }
  clearWidgetDockHoverTimers()
  widgetDockPeek = peek
  transitionWidgetDockPeek(win, prefs, side, peek)
}

function checkWidgetDockHover(): void {
  const win = widgetWindow
  if (!win || win.isDestroyed() || !win.isVisible()) return
  // 过渡动画进行中先不参与悬停判定，避免读到中间矩形误触发下一次展开/收起
  if (widgetDockAnimTimer) return
  // Keep idle hover checks free of disk reads. Revalidate docking at each transition.
  // 用户正按住窗口拖动时，既不要自动展开 rail，也不要把 peek 收起成 rail：
  // 拖动跨越屏幕常超过 560ms，若收起会在原生移动循环中途 setBounds，导致松手又弹回原边。
  if (widgetUserDragging) {
    clearWidgetDockHoverTimers()
    return
  }
  const rect = readWidgetWindowRect(win)
  const cursor = screen.getCursorScreenPoint()
  const inside = isPointInDockRect(cursor.x, cursor.y, rect)
  if (widgetDockPeek) {
    if (inside || widgetDockHold) {
      if (widgetDockLeaveTimer) {
        clearTimeout(widgetDockLeaveTimer)
        widgetDockLeaveTimer = null
      }
      return
    }
    if (!widgetDockLeaveTimer) {
      widgetDockLeaveTimer = setTimeout(() => {
        widgetDockLeaveTimer = null
        const w = widgetWindow
        if (!w || w.isDestroyed()) return
        const p = readUiPrefs()
        if (!normalizeWidgetDock(p.widgetDock)) return stopWidgetDockWatcher()
        const r = readWidgetWindowRect(w)
        const c = screen.getCursorScreenPoint()
        if (widgetDockHold || isPointInDockRect(c.x, c.y, r)) return
        widgetDockPeek = false
        const s = normalizeWidgetDock(p.widgetDock)
        if (s) {
          transitionWidgetDockPeek(w, p, s, false)
        }
      }, WIDGET_DOCK_LEAVE_MS)
    }
    return
  }
  // rail：指针移入延迟展开；移出取消尚未触发的展开定时器
  if (widgetDockLeaveTimer) {
    clearTimeout(widgetDockLeaveTimer)
    widgetDockLeaveTimer = null
  }
  if (inside && !widgetDockEnterTimer) {
    widgetDockEnterTimer = setTimeout(() => {
      widgetDockEnterTimer = null
      const w = widgetWindow
      if (!w || w.isDestroyed()) return
      const r = readWidgetWindowRect(w)
      const c = screen.getCursorScreenPoint()
      if (!isPointInDockRect(c.x, c.y, r)) return
      setWidgetDockPeek(w, true)
    }, WIDGET_DOCK_HOVER_MS)
  } else if (!inside && widgetDockEnterTimer) {
    clearTimeout(widgetDockEnterTimer)
    widgetDockEnterTimer = null
  }
}

function dockWidgetWindow(
  win: BrowserWindow,
  side: WidgetDockSide,
  sourceRect: WidgetBounds,
  fromRail: boolean
): void {
  clearWidgetDockHoverTimers()
  const { workArea } = screen.getPrimaryDisplay()
  const cardH = widgetDockCardHeight(win)
  const prefs = readUiPrefs()
  const anchor = fromRail
    ? dockAnchorFromRect(sourceRect, workArea, cardH)
    : dockAnchorFromCard(sourceRect, workArea, cardH)
  widgetDockPeek = widgetDockHold
  writeUiPrefs({ ...prefs, widgetPos: anchor, widgetDock: side, widgetCollapsed: false })
  applyWidgetDockRect(win, widgetDockWindowRect(win, readUiPrefs(), side, widgetDockPeek))
  startWidgetDockWatcherIfNeeded()
  sendWidgetLayout(win)
}

function undockWidgetWindow(win: BrowserWindow, sourceRect?: WidgetBounds): void {
  stopWidgetDockWatcher()
  const { workArea } = screen.getPrimaryDisplay()
  const prefs = readUiPrefs()
  const cardH = widgetDockCardHeight(win)
  let target: WidgetBounds
  if (sourceRect) {
    target = dockAnchorFromRect(sourceRect, workArea, cardH)
  } else {
    const free = resolveWidgetBounds(
      prefs.widgetPos,
      workArea,
      false,
      widgetContentH,
      win.webContents.getZoomFactor()
    )
    target = dockAnchorFromCard(free, workArea, cardH)
  }
  widgetDockPeek = false
  widgetDockHold = false
  writeUiPrefs({ ...prefs, widgetPos: target, widgetDock: null, widgetCollapsed: false })
  applyWidgetRect(win, target)
  widgetIgnoreMovedUntil = Date.now() + 160
  sendWidgetLayout(win)
}

function setWidgetDockHold(hold: boolean): void {
  widgetDockHold = hold === true
  const win = widgetWindow
  if (!win || win.isDestroyed()) return
  const prefs = readUiPrefs()
  const side = normalizeWidgetDock(prefs.widgetDock)
  if (!side) return
  clearWidgetDockHoverTimers()
  if (widgetDockHold && !widgetDockPeek) {
    widgetDockPeek = true
    applyWidgetDockRect(win, widgetDockWindowRect(win, prefs, side, true))
    sendWidgetLayout(win)
  }
}

function stopWidgetDragTimer(): void {
  if (widgetDragTimer) {
    clearInterval(widgetDragTimer)
    widgetDragTimer = null
  }
  widgetDragOffset = null
}

/**
 * V5.8 自定义拖动开始：由渲染层在指针移动超过阈值后调用。
 * 若当前是贴边 rail，先展开成卡片并把悬停保持打开，避免 watcher 在拖动中把它收起；
 * 之后每 16ms 按全局光标位移 setPosition，彻底绕开 -webkit-app-region 的区域失效。
 */
function beginWidgetDrag(): void {
  const win = widgetWindow
  if (!win || win.isDestroyed()) return
  stopWidgetDragTimer()
  const prefs = readUiPrefs()
  const side = normalizeWidgetDock(prefs.widgetDock)
  clearWidgetDockHoverTimers()
  widgetUserDragging = true
  widgetDockHold = Boolean(side)
  if (side && !widgetDockPeek) {
    widgetDockPeek = true
    applyWidgetDockRect(win, widgetDockWindowRect(win, prefs, side, true))
    sendWidgetLayout(win)
  }
  const cursor = screen.getCursorScreenPoint()
  const [wx, wy] = win.getPosition()
  widgetDragOffset = { x: cursor.x - wx, y: cursor.y - wy }
  widgetIgnoreMovedUntil = Date.now() + 10 * 60 * 1000
  widgetDragTimer = setInterval(() => {
    const w = widgetWindow
    if (!w || w.isDestroyed() || !widgetDragOffset) {
      stopWidgetDragTimer()
      return
    }
    const c = screen.getCursorScreenPoint()
    w.setPosition(Math.round(c.x - widgetDragOffset.x), Math.round(c.y - widgetDragOffset.y))
  }, 16)
}

/** V5.8 自定义拖动结束：停表、清除抑制标记，并复用统一的贴边/吸附/落盘逻辑。 */
function endWidgetDrag(): void {
  const wasDragging = widgetDragTimer !== null
  stopWidgetDragTimer()
  const win = widgetWindow
  widgetDockHold = false
  if (!win || win.isDestroyed() || !wasDragging) {
    widgetUserDragging = false
    widgetIgnoreMovedUntil = 0
    return
  }
  widgetUserDragging = false
  widgetIgnoreMovedUntil = 0
  try {
    settleWidgetAfterUserMove(win)
  } finally {
    widgetDockHold = false
    // 吞掉 setPosition 尾部异步到达的 moved，避免同一落点重复结算
    widgetIgnoreMovedUntil = Date.now() + 160
  }
}

/**
 * ★★ V4.12 新增：**只读**获取挂件窗口，绝不创建。
 *
 * 为什么需要它：ensureWidgetWindow(false) 的语义是「确保存在」——
 * 挂件窗口不存在时它会**凭空建一个**（懒建策略）。
 * 于是「给挂件发个事件」这种只读用途绝不能走它：
 * 用户关了挂件，却因为别人切院校而被悄悄建出一个隐藏窗口。
 * （这正是 V4.12 修「关掉开关挂件还在」时要一并守住的不变量。）
 */
function peekWidgetWindow(): BrowserWindow | null {
  if (!widgetWindow || widgetWindow.isDestroyed()) return null
  return widgetWindow
}

/**
 * V4.1 阶段 4 ·挂件窗口操作（由 ipc.ts 调用，窗口机制一律留在 main.ts，
 * 避免 ipc↔main 循环依赖 —— 与 ensureWidgetWindow 同一注入模式）。
 */
export interface WidgetOps {
  /** 拖动结束后（或调用方主动要求时）落盘位置；尺寸恒定故无需单独处理 */
  saveBounds: () => void
  /** 折叠 / 展开：换 minHeight 档位 + setContentSize + 落盘 collapsed（唯一写折叠态的地方） */
  setCollapsed: (collapsed: boolean) => void
  /**
   * ★ 冲突②：展开输入态时 setFocusable(true) + focus()，否则 <input> 收不到键盘输入；
   *   收起后立即 setFocusable(false) 复原「不抢焦点」。
   */
  setInputMode: (enabled: boolean) => void
  /** 清空持久化坐标并回落到稿子默认位置（设置页「重置位置」） */
  resetPos: () => void
  /**
   * ★★ V4.12 新增：真正**销毁**挂件窗口（不是隐藏）。
   *
   * 为什么必须 destroy 而不能 hide：`hide` 只是不可见，窗口对象仍在、
   * 仍在跑渲染进程、仍占着位置。用户抱怨的「关掉开关后挂件还在」就是
   * 只做了 hide（或干脆什么都没做）。
   *
   * ★ 不落盘 widgetEnabled —— 开关状态由设置页的 uiSetPrefs 负责，
   *   这里只管窗口。两者分开才不会出现「托盘关窗把用户的开关偏好也改了」。
   */
  close: () => void
  /**
   * ★★ V4.12 新增：设置里把「启用桌面挂件」打开时**创建并显示**挂件。
   *
   * 与托盘「打开桌面挂件」的区别：托盘那项只是用户的临时入口，
   * 而这是「偏好从 false 变 true」的补偿动作 —— 语义上是「恢复」。
   * 之所以不直接复用 ensureWidgetWindow(true)：
   *   后者在 prefs 写入**之前**调用会读到旧的 widgetEnabled，
   *   将来若给它加「开关关闭就不建」的守卫就会死锁。
   *   这里显式表达「已经确认过开关是开的」，不依赖读 prefs 的时序。
   */
  openFromSettings: () => void
  /**
   * 唤起主窗口：`settings` 打开设置页（挂件头部 ⚙），`main` 回到今日主页（底栏「主界面」）。
   *
   * ★ 参数化而非两个独立函数：唤起样板（restore / show / focus）完全相同，
   *   拆成两个必然有一份忘记 restore，症状是「点了没反应」且极难定位。
   *
   * @param section V4.11：'widget' 时让设置页额外滚动到「桌面挂件」分区。
   *   只对 target==='settings' 有意义；传 'main' 时忽略。
   */
  openSettings: (target?: 'settings' | 'main', section?: 'widget') => void
  /**
   * 把窗口高度贴合**渲染层实测的内容高度**。
   * @param contentH 渲染层量到的内容自然高度（CSS px，未乘 zoom）；缺省时用上次实测值
   */
  autoFit: (contentH?: number) => void
  /** V5.3：停靠悬停保持（专注运行/输入态/轮盘展开时不让 peek 自动收起） */
  setDockHold?: (hold: boolean) => void
  /** V5.8：自定义拖动（渲染层指针手势 → 主进程逐帧 setPosition） */
  beginDrag?: () => void
  endDrag?: () => void
}

function createWidgetOps(): WidgetOps {
  return {
    saveBounds: () => {
      if (widgetWindow && !widgetWindow.isDestroyed()) persistWidgetBounds(widgetWindow)
    },
    setCollapsed: (collapsed: boolean) => {
      const win = peekWidgetWindow()
      if (!win || win.isDestroyed()) return
      const prefs = readUiPrefs()
      if (normalizeWidgetDock(prefs.widgetDock)) return
      // ★ 不再取 curH：V4.3 锚点改为「保持顶边」，算nextY 只需 curY 与 nextH。
      //   顶边锚定是「向上折叠」的关键 —— 底边锚定（curY + (curH - nextH)）
      //   会让窗口从下往上收，视觉上像往屏幕下滑进去，不是用户要的「向上折叠」。
      const [curX, curY] = win.getPosition()
      const { workArea } = screen.getPrimaryDisplay()
      // 折叠固定 WIDGET_COLLAPSED_H；展开用实测内容高度（无实测值时由 fittedWidgetHeight 回落 420兜底）。
      // 上限走 widgetMaxHeight：min(490, 屏幕可用高 - 48)——与 autoFit 同一口径，
      // 且矮屏会自动降档。旧代码写死「屏幕高 - 48」，笔记本外接小屏时窗口会长到 700+。
      // ★★ V4.29 展开目标高度再经 collapsedWriteHeight 收敛：它保证落盘高度
      //   落在「归一化后仍判为展开」的区间（≥103），否则小于等于 102 会被
      //   normalizeWidgetHeight 压回 94 → reconcileWidgetCollapsed 判成折叠态
      //   → 刚写下的展开意图被自己的尺寸反转。
      const nextH = collapsed
        ? WIDGET_COLLAPSED_H
        : collapsedWriteHeight(
            false,
            fittedWidgetHeight(widgetContentH, win.webContents.getZoomFactor(), widgetMaxHeight(workArea)),
            widgetMaxHeight(workArea)
          )
      // 宽度锁死 320（不再取落盘的用户宽度 —— resizable:false 后那已是历史值）
      // ★ zoom 口径：这里曾硬编码 1，与 autoFit 的 getZoomFactor() 不一致，
      //   150% 缩放下展开出的窗口会比 autoFit 随后贴合的目标矮一截 → 底部露白/裁切。
      // ★★ V4.3 锚点改为**保持顶边不动**（原 `curY + (curH - nextH)` 是保持底边）━━
      //   用户反馈「折叠向上折叠」：底边锚定 → 窗口从下往上收，像往下滑进去。
      //   顶边锚定 → 内容向上折叠，标题栏位置不动。
      //   双向夹紧：顶边不越 workArea 上沿，底边不越下沿（否则展开时顶穿屏幕底部）。
      const maxY = workArea.y + workArea.height - nextH
      const nextY = Math.max(workArea.y, Math.min(curY, maxY))
      applyWidgetRect(win, { x: curX, y: nextY, w: WIDGET_DEFAULT_W, h: nextH })
      // ★★★ V4.29 修「写盘时序反转」：折叠 flag 与**新高度**必须同一次落盘 ━━━
      //   旧写法 `writeUiPrefs({...prefs, widgetCollapsed: collapsed})` 只改 flag、
      //   不带新高度 → 归一化链拿**旧高度**当权威去反推 flag，于是：
      //     折叠意图（旧高 441）→ 落盘 flag=false（反转成展开）
      //     展开意图（旧高 94） → 落盘 flag=true （反转成折叠）
      //   旧代码之所以「看起来正常」，纯粹是因为紧接着的 persistWidgetBounds 又写了
      //   一次带新高度的 widgetPos，把 flag 纠正回来 —— 依赖两次写盘的时序巧合，
      //   一旦中途崩溃/被别处覆盖，磁盘上的折叠态就是反的。
      //   修法：flag 与新高度同一次落盘，让单次写盘自身自洽。
      writeUiPrefs({
        ...prefs,
        ...collapsedWriteSnapshot(collapsed, curX, nextY, nextH)
      })
      persistWidgetBounds(win)
    },
    setInputMode: (enabled: boolean) => {
      const win = peekWidgetWindow()
      if (!win || win.isDestroyed()) return
      if (enabled) {
        win.setFocusable(true)
        win.focus()
      } else {
        win.setFocusable(false)
      }
    },
    // ★★ V4.12：托盘「关闭桌面挂件」与设置开关关闭共用这一个入口。
    //   置空 widgetWindow 由 createWidgetWindow 里的 'closed' 事件统一负责，
    //   这里**不要**再手动置 null —— 重复赋值会在 destroy 触发前留下野引用。
    close: () => {
      const win = widgetWindow
      if (!win || win.isDestroyed()) return
      // 先落盘位置/折叠态再销毁：destroy 之后就读不到窗口了。
      persistWidgetBounds(win)
      win.destroy()
    },
    openFromSettings: () => {
      ensureWidgetWindow(true)
    },
    resetPos: () => {
      const prefs = readUiPrefs()
      // 先清空持久化值 → resolveWidgetBounds 必然走「默认位置」分支
      writeUiPrefs({ ...prefs, widgetPos: null, widgetDock: null })
      stopWidgetDragTimer()
      stopWidgetDockWatcher()
      widgetDockPeek = false
      widgetDockHold = false
      widgetUserDragging = false
      const win = peekWidgetWindow()
      if (!win || win.isDestroyed()) return
      const { workArea } = screen.getPrimaryDisplay()
      // 第 5 参传 zoom：与 autoFit 同一口径，避免 150% 缩放下重置出的高度偏低
      const target = resolveWidgetBounds(
        null,
        workArea,
        prefs.widgetCollapsed,
        widgetContentH,
        win.webContents.getZoomFactor()
      )
      applyWidgetRect(win, target)
      // ★★ 落盘「我们要求写入的值」target，而不是 setBounds 之后 getBounds() 的回读值。
      //   实测：setBounds(320) 回读是 322（Windows 不可见边框，每边 +1）。
      //   旧代码落盘回读值 → 下一轮 resolveWidgetBounds 把 322 当成「用户拖过的宽度」
      //   → setBounds(322) → 回读 324 → 每点一次各 +2px，单调发散。
      //   写 target 本身 = 幂等：连点 5 次结果完全一致。
      writeUiPrefs({ ...readUiPrefs(), widgetPos: { x: target.x, y: target.y, w: target.w, h: target.h } })
    },
    /**
     * V4.3：唤起主窗口，`target` 决定落在设置页还是今日主页。
     *
     * ★ 为什么底栏「主界面」不能复用 openSettings ━━━━━━━━━━━━━━━━━━━━━
     *   早期实现底栏那个按钮直接调 openSettings（写代码时图省事，两处调同一个函数），
     *   结果用户点「主界面」被丢进设置页 —— 用户反馈「主界面打开是设置界面」。
     *   事件也必须是独立的 app:openHome：主窗口需要的是「**关掉**设置页」，
     *   与 app:openSettings 的「打开设置页」方向相反，不可能靠参数复用同一条事件。
     *
     * ★ V4.11：section='widget' 时带 payload，让设置页落在「常规」页并滚动到挂件分区。
     *   payload 形状刻意做成 `{ section }` 可选对象而非裸字符串：
     *   后续要加别的锚点时只需往对象里加字段，**不必改事件名或新增通道**
     *   （V3_EVENT_CHANNELS 恒为 6 项，单测冻结，加通道要连带改多处数字）。
     *   target==='main' 时忽略 section —— 回主页没有「分区」概念。
     */
    openSettings: (target: 'settings' | 'main' = 'settings', section?: 'widget') => {
      const main = mainWindow
      if (main && !main.isDestroyed()) {
        // 已最小化时 show() 不会还原 —— 少了 restore 就变成「点了没反应」
        if (main.isMinimized()) main.restore()
        main.show()
        main.focus()
        if (target === 'main') {
          main.webContents.send('app:openHome')
          return
        }
        main.webContents.send('app:openSettings', { section: section ?? null })
      }
    },
    setDockHold: (hold: boolean) => setWidgetDockHold(hold),
    beginDrag: () => beginWidgetDrag(),
    endDrag: () => endWidgetDrag(),
    autoFit: (contentH?: number) => {
      const win = peekWidgetWindow()
      if (!win || win.isDestroyed()) return
      const prefs = readUiPrefs()
      const dockSide = normalizeWidgetDock(prefs.widgetDock)
      if (dockSide) {
        if (typeof contentH === 'number' && Number.isFinite(contentH) && contentH > 0) {
          widgetContentH = contentH
        }
        if (widgetDockPeek) {
          if (!widgetDockAnimTimer) applyWidgetDockRect(win, widgetDockWindowRect(win, prefs, dockSide, true))
        }
        return
      }
      // ★★ V4.21 折叠态「裁切自愈」：窗口比内容矮时只增不减地撑开 ━━━━━━━━━━━━━
      //   为什么要自愈：折叠态窗口高由 WIDGET_COLLAPSED_H 独裁（setCollapsed →
      //   applyWidgetRect → setContentSize），内容高却由 CSS 决定（两行 56+26=82）。
      //   这两个数分居两个文件、跨渲染层与主进程，一旦不同步 —— 典型是 esbuild 把
      //   常量**内联**成旧值、或改了 CSS 忘了改常量 —— 窗口就会比内容矮，
      //   而 .wg-root 的 overflow:hidden 会把多出来的那一行**静默裁掉**：
      //   不报错、不留痕，用户只看到「折叠态激励语没有出现」。
      //   ★ 为什么探针救不了：probe-widget-motto.cjs 只量 DOM，不启主进程，
      //     量不到真实窗口高度 —— 探针全绿 ≠ 实机可见。这道防线只能落在主进程。
      //   ★★ V4.26 修正：原「只增不减」已被改为「折叠档内双向贴合 + 拒绝超档上报」━━━
      //     只有增长路径意味着「窗口一旦被撑高就永远缩不回」—— 加上渲染层首帧
      //     折叠态与磁盘不同步（见 createWidgetWindow 的 V4.26 注释），
      //     展开态误报（约 440）会被当成折叠内容高照单全收，之后真实折叠内容
      //     上报 94 时又因 94 < curH 被跳过 → 窗口永久停在高高度、下方大片空白。
      //     现在由 resolveCollapsedAutoFit 先按**折叠档**分类：
      //       ≤102（折叠档）→ 矮了撑高（V4.21 自愈保住）、高了缩回（补上缺失路径，
      //         已卡死的用户下次启动即自愈）；
      //       >102 → 直接拒绝：磁盘折叠时渲染层不可能有 >102 的折叠 DOM
      //         （28+36+30=94 恒等式），那只能是未同步的首帧展开骨架。
      //     高度常态仍由 WIDGET_COLLAPSED_H 独裁，本段依旧是**空转**。
      if (prefs.widgetCollapsed) {
        if (typeof contentH === 'number' && Number.isFinite(contentH) && contentH > 0) {
          const zoom = win.webContents.getZoomFactor()
          const [, curH] = win.getContentSize()
          // CSS px → 窗口 DIP 的换算与档位判断都在纯函数里（zoom 之前分类，
          // 否则 zoom≠1 时阈值整体偏移会判反方向）
          const { apply, target } = resolveCollapsedAutoFit(contentH, curH, zoom)
          if (apply) {
            const [curX, curY] = win.getPosition()
            const { workArea } = screen.getPrimaryDisplay()
            // 顶边锚定 + 夹下沿：与展开态 autoFit 同一套（见下方展开分支的注释）
            const maxY = workArea.y + workArea.height - target
            const nextY = Math.max(workArea.y, Math.min(curY, maxY))
            applyWidgetRect(win, { x: curX, y: nextY, w: WIDGET_DEFAULT_W, h: target })
            // 落盘只在贴合后仍落在「折叠档」内时才做：落盘 h 是 reconcileWidgetCollapsed
            // 判折叠/展开的唯一线索（> WIDGET_COLLAPSED_H + 8 会被判成展开档，
            // 下次启动折叠态被误开）；而折叠态窗口高每次启动都由常量重新推导，
            // 落盘对尺寸本身毫无作用 —— 撑出折叠档时宁可不落盘。
            // ★ V4.26：缩回 94 时同样落盘，顺带把被高白框污染过的 h 洗回正常值。
            if (target <= WIDGET_COLLAPSED_H + 8) persistWidgetBounds(win)
          }
        }
        return
      }
      // 渲染层没量到（首帧 / 测量失败）→ 沿用上次实测值
      if (typeof contentH === 'number' && Number.isFinite(contentH) && contentH > 0) {
        widgetContentH = contentH
      }
      const { workArea } = screen.getPrimaryDisplay()
      // 高度上限走 widgetMaxHeight：min(490, 屏幕可用高 - 48)。
      // ★ 旧代码只按「屏幕可用高」设限（笔记本外接 1080p 屏时会开到 979），
      //   窗口一旦高过屏幕就再也拖不回来；而内容实测值天然不会超过 490 太多，
      //   用 490 作业务上限正好把「内容决定窗口」和「不许顶穿屏幕」两头都保住。
      const maxH = widgetMaxHeight(workArea)
      const zoom = win.webContents.getZoomFactor()
      const target = fittedWidgetHeight(widgetContentH, zoom, maxH)
      const [, curH] = win.getContentSize()
      // ★ 容差比较：target 常是小数经zoom 换算 / 取整而来，严格相等会永远不成立
      //   → 每次 autoFit 都重写 bounds → 窗口反复重排并把回读值存回磁盘（N2 同类反馈环）
      if (heightFits(curH, target)) return
      const [curX, curY] = win.getPosition()
      // ★ 宽度恒320：resizable:false 之后用户改不了宽度，落盘的 w 已是历史值，
      //   再拿它参与计算只会把旧脏数据（如被手改成 500 的宽度）无限继承下去。
      // ★★ V4.3 锚点改为**保持顶边不动**（原代码是 `curY + (curH - target)`，保持底边）━━
      //   用户反馈「折叠向上折叠」：底边锚定意味着窗口从**下往上收**，
      //   视觉上像「往下滑进去」。顶边锚定才是内容向上折叠。
      //   同时必须夹下沿：顶边不动 + 变高时，窗口会从顶边往下长，
      //   若curY + target 超出 workArea 底部就会被顶出屏幕（用户够不到）。
      const maxY = workArea.y + workArea.height - target
      const nextY = Math.max(workArea.y, Math.min(curY, maxY))
      applyWidgetRect(win, { x: curX, y: nextY, w: WIDGET_DEFAULT_W, h: target })
      persistWidgetBounds(win)
    }
  }
}

/**
 * 托盘右键菜单（V3 第二批 + V4.1 阶段 4）：显示主窗口 / 打开桌面挂件 / 今日计划条目预览 / 退出。
 * 菜单在每次右键时重建，保证「今日 N 项」与数据同步。
 *
 * ★ V4.1 阶段 4：补上「打开桌面挂件」—— 兑现 SettingsView.tsx:1571 早已向用户承诺、
 *   但一直没有实现的文案（阶段 1~3 的挂件是懒建的，没有入口等于用户永远看不到）。
 */
function buildTrayMenu(): Menu {
  let todayCount = 0
  try {
    const plans = store?.readPlans() ?? []
    const today = todayStr()
    const weekday = new Date(today + 'T00:00:00').getDay()
    todayCount = plans.filter((p) =>
      p.repeat === 'once' ? p.specificDate === today : p.weekday === weekday
    ).length
  } catch {
    todayCount = 0
  }

  const widgetOn = readUiPrefs().widgetEnabled
  // ★★ V4.12：菜单项按「窗口此刻是否真的存在」在**打开/关闭**之间切换。
  //   之前只有「打开」且 enabled:widgetOn，于是用户反馈两个问题：
  //     ① 想关掉挂件却找不到任何入口；
  //     ② 设置里把「启用桌面挂件」关掉，挂件却还在——
  //        因为 widgetEnabled 只被用来置灰菜单，**没有任何代码据此关窗**。
  //   现在：enabled 只表达「用户是否允许挂件存在」，
  //   label 表达「当前实际状态」，两者语义正交，不再混用。
  const widgetAlive = !!widgetWindow && !widgetWindow.isDestroyed()
  const widgetItem = widgetOn
    ? widgetAlive
      ? {
          label: '关闭桌面挂件',
          click: () => {
            // ★ 这里不能调 widgetOps.close() —— buildTrayMenu 在 createWidgetOps()
            //   之前定义，拿不到那个实例（tsc 会报「Cannot find name 'widgetOps'」）。
            //   托盘与 widgetOps 是同一个窗口的两种入口，直接用 peek + destroy 等价，
            //   且落盘顺序与 widgetOps.close 一致（先存位置再销毁）。
            const win = peekWidgetWindow()
            if (win) {
              persistWidgetBounds(win)
              win.destroy()
            }
            // 立刻重建菜单，让用户马上看到「打开/关闭」翻转
            refreshTrayMenu()
          }
        }
      : {
          label: '打开桌面挂件',
          click: () => {
            ensureWidgetWindow(true)
            refreshTrayMenu()
          }
        }
    : { label: '桌面挂件（已在设置中关闭）', enabled: false }

  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { mainWindow?.show(); mainWindow?.focus() } },
    widgetItem,
    { type: 'separator' },
    { label: todayCount > 0 ? `今日计划 ${todayCount} 项` : '今日暂无计划', enabled: false },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit() } }
  ])
}

/**
 * ★★ V4.12：重建托盘右键菜单（供 ipc.ts 在改完 widgetEnabled 后调用）。
 *
 * 菜单里的「打开/关闭桌面挂件」文案取决于窗口当前是否存在，
 * 而挂件开关是设置页改的 —— 两者分属不同 UI，必须显式同步，
 * 否则用户关掉开关后托盘还写着「打开桌面挂件」。
 *
 * tray 为 null（trayEnabled=false 或图标缺失）时静默返回：
 * 挂件开关与托盘开关是两条独立设置，不能互相牵连。
 */
function refreshTrayMenu(): void {
  if (!tray || tray.isDestroyed()) return
  tray.setContextMenu(buildTrayMenu())
}

/** 托盘（图标缺失时跳过并记录，不阻断启动） */
function createTray(): Tray | null {
  const iconPath = getResourcePath('icon.png')
  if (!fs.existsSync(iconPath)) {
    console.error('[main] tray icon missing, skip tray:', iconPath)
    return null
  }
  const t = new Tray(iconPath)
  t.setToolTip('循光序 · 提醒引擎运行中')
  t.setContextMenu(buildTrayMenu())
  // 右键前重建菜单，使「今日 N 项」实时
  t.on('right-click', () => {
    t.setContextMenu(buildTrayMenu())
    t.popUpContextMenu()
  })
  t.on('click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.focus()
      } else {
        mainWindow.show()
        mainWindow.focus()
      }
    }
  })
  return t
}

// ===== V3 第二批：开机自启（实现在 electron/autoLaunch.ts，避免 ipc↔main 循环与副作用）=====

/**
 * 启动时记录自启状态。刻意「以系统为准」而不反向改写系统登录项，
 * 避免应用越权修改用户的登录项配置。
 */
function syncAutoLaunch(_store: StoreService): void {
  if (!app.isPackaged) return
  console.log('[main] autoLaunch =', getAutoLaunch())
}

/** 系统通知（silent:true，声音由提醒小窗统一播） */
function sendSystemNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, silent: true })
  n.show()
}

// 单实例锁：避免多开导致重复提醒
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    // V2：主题图片自定义协议（userData 本地图，dev/prod 通用）
    protocol.handle('themeimg', (request) => handleThemeImgRequest(request))

    // V3 第二批：移除系统菜单栏（纯本地桌面工具，无需 Edit/View/Help 等内置菜单）
    Menu.setApplicationMenu(null)

    // 先让 Chromium 启动主窗渲染进程。同步初始化和 IPC 注册在本轮事件循环内完成。
    mainWindow = createMainWindow()
    store = new StoreService()

    // V3：年度（9/1）院校库更新幂等调度，启动时跑一次；uni:today 会惰性再检查一次
    try {
      runDailyJobs(store)
    } catch (err) {
      console.error('[main] runDailyJobs failed:', err instanceof Error ? err.message : String(err))
    }
    onlineUpdates = new OnlineUpdates({
      userDataDir: app.getPath('userData'),
      allowedCodes: store.readDisciplineCatalog().disciplines.map((d) => d.code),
      appVersion: app.getVersion(),
      notify: (state) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('online:updated', state)
        }
      }
    })

    registerIpcHandlers({
      store,
      getMainWindow: () => mainWindow,
      getReminderWindow: () => reminderWindow,
      // V4.1 阶段 1：挂件单例（懒建 —— 只有真正 show/toggle 时才创建窗口，
      // 避免本阶段就改变 window-all-closed 的存活语义；该语义留到阶段 4 决定）
      ensureWidgetWindow,
      // V4.12：只读访问挂件（发事件用，绝不凭空建窗）
      peekWidgetWindow,
      // V4.12：设置页改「启用桌面挂件」后要立刻同步托盘菜单文案
      refreshTrayMenu,
      // V4.1 阶段 4：位置记忆/折叠/输入态/入口的窗口操作
      widgetOps: createWidgetOps(),
      getTessdataPath,
      getTesseractRuntimePaths,
      onlineUpdates
    })

    // 首屏和隐藏提醒页避免同时解析公共组件。隐藏启动、慢加载也有时间上限。
    const firstWindow = mainWindow
    if (!startHidden && firstWindow.webContents.isLoading()) {
      await new Promise<void>((resolve) => {
        const finish = (): void => {
          clearTimeout(timeout)
          firstWindow.removeListener('ready-to-show', finish)
          // 给首帧后的 React 数据刷新留出一个短窗口，避免抢占首次交互。
          setTimeout(resolve, 75)
        }
        const timeout = setTimeout(finish, 425)
        firstWindow.once('ready-to-show', finish)
      })
    }
    if (quitting) return
    reminderWindow = createReminderWindow()

    // 等待提醒小窗渲染层加载完成再启动调度器（5s 超时兜底不阻断启动）
    const waitLoaded = (win: BrowserWindow | null): Promise<void> =>
      new Promise((resolve) => {
        if (!win || win.isDestroyed()) return resolve()
        if (!win.webContents.isLoading()) return resolve()
        const timer = setTimeout(resolve, 5000)
        win.webContents.once('did-finish-load', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    await waitLoaded(reminderWindow)
    if (quitting) return

    // 调度器：tick → 匹配 → 去重 → 合并 → 小窗 + silent 通知
    scheduler = new SchedulerService({
      store,
      readUiPrefs,
      showReminder: (payload: ReminderPayload) => {
        if (reminderWindow && !reminderWindow.isDestroyed()) {
          // ★ 必须用 setContentSize（渲染层 resizeTo 在 resizable:false 下会被静默忽略）
          // ★ 顺序不能反：先定尺寸，再按新尺寸算右下角坐标
          reminderWindow.setContentSize(REMINDER_WIDTH, reminderHeightFor(payload.lines.length))
          showReminderWindowAtBottomRight(reminderWindow) // 内部 getContentSize() 此时已是新尺寸
          sendReminderShow(reminderWindow, payload)
          // ★ V4.30：登记退场计划 —— 到点自动移除过期行 / 隐藏窗口
          //   （放最后：先让渲染层收到内容，再挂定时器）
          reminderExpiry.arm(payload)
        }
      },
      sendSystemNotification
    })
    scheduler.start()
    void acknowledgeStartup(app.getPath('userData'), app.getVersion(), firstWindow).catch(() => {
      console.warn('[update] 启动状态未能确认')
    })
    onlineUpdates.start()

    // V3 第二批：开机自启状态与系统同步（以系统实际状态为准，避免设置漂移）
    try {
      syncAutoLaunch(store)
    } catch (err) {
      console.error('[main] syncAutoLaunch failed:', err instanceof Error ? err.message : String(err))
    }

    // 托盘（默认开启；trayEnabled=false 时不创建）
    const settings = store.readSettings()
    if (settings.trayEnabled) {
      tray = createTray()
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow()
      }
    })
  })

  app.on('before-quit', () => {
    quitting = true
    scheduler?.stop()
    onlineUpdates?.stop()
    // V4.30：撤销退场定时器（否则进程退出前定时器仍挂着）
    reminderExpiry.clear()
    tray?.destroy()
    tray = null
  })

  app.on('window-all-closed', () => {
    // trayEnabled 关闭时：所有窗口关闭 → 直接退出（避免无托盘僵尸进程）
    // trayEnabled 开启时：常驻托盘不退出
    const settings = store?.readSettings()
    if (settings?.trayEnabled === false) {
      quitting = true
      app.quit()
    }
  })
}
