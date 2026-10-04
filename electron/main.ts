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
import { app, BrowserWindow, Menu, net, Notification, protocol, screen, Tray } from 'electron'
import type { ReminderPayload } from '../src/types'
import { todayStr } from '../src/lib/dateUtils'
import { StoreService } from './store'
import { SchedulerService } from './scheduler'
import { registerIpcHandlers, sendReminderShow } from './ipc'
import { readUiPrefs, writeUiPrefs } from './uiPrefs'
import { runDailyJobs } from './universityUpdater'
import { getAutoLaunch } from './autoLaunch'
import {
  resolveWidgetBounds,
  fittedWidgetHeight,
  heightFits,
  widgetMaxHeight,
  WIDGET_COLLAPSED_H,
  WIDGET_DEFAULT_H,
  WIDGET_DEFAULT_W,
  WIDGET_MIN_H,
  WIDGET_MIN_W,
  type WidgetBounds
} from '../src/lib/widgetBounds'

let mainWindow: BrowserWindow | null = null
let reminderWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let tray: Tray | null = null
let store: StoreService | null = null
let scheduler: SchedulerService | null = null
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
    // 注意：tesseract.js 包内实际只发布 worker.min.js（无 worker.js）
    workerPath: path.join(unpackedNodeModules, 'tesseract.js', 'dist', 'worker.min.js'),
    corePath: path.join(unpackedNodeModules, 'tesseract.js-core')
  }
}

// ===== V2 主题图片协议（themeimg://）：dev（http 源）与 prod（file 源）统一可加载 userData 本地图片 =====

/** 必须在 app ready 之前注册 scheme 特权 */
protocol.registerSchemesAsPrivileged([
  { scheme: 'themeimg', privileges: { secure: true, supportFetchAPI: true, stream: true, bypassCSP: false } }
])

/** 解析 themeimg://local?path=<encodeURIComponent(绝对路径)> → 真实文件 URL */
async function handleThemeImgRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const filePath = url.searchParams.get('path')
  if (!filePath) return new Response('missing path', { status: 400 })
  if (!fs.existsSync(filePath)) return new Response('not found', { status: 404 })
  return await net.fetch(pathToFileURL(filePath).toString())
}

/** 资源路径（架构 §8.8）：dev=app.getAppPath()/public；prod=dist（vite 复制 public → dist） */
export function getResourcePath(rel: string): string {
  const base = isDev ? path.join(app.getAppPath(), 'public') : path.join(app.getAppPath(), 'dist')
  return path.join(base, rel)
}

/** 主窗口 */
function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 640,
    show: false,
    // V3：隐藏原生标题栏，改用渲染层自绘标题栏（WindowControls ─ □ ✕）
    frame: false,
    title: '学习计划助手',
    icon: getResourcePath('icon.png'),
    webPreferences: {
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  if (isDev) {
    void win.loadURL('http://localhost:5173/index.html')
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
  }

  win.on('ready-to-show', () => {
    // 开机自启（--hidden）时不弹窗，直接进托盘常驻
    if (!startHidden) win.show()
  })

  // V3：最大化状态变化 → 推送给渲染层，用于自绘标题栏按钮「□ / ❐」图标切换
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
    width: 420,
    height: 260,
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
      sandbox: false
    }
  })

  if (isDev) {
    void win.loadURL('http://localhost:5173/reminder.html')
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'reminder.html'))
  }

  // 小窗只 hide 不销毁；position 由 show 时移到右下角
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })

  return win
}

/** 提醒小窗显示于右下角（主显示器工作区坐标） */
function showReminderWindowAtBottomRight(win: BrowserWindow): void {
  const { workArea } = screen.getPrimaryDisplay()
  const [w, h] = win.getSize()
  const x = Math.max(workArea.x, workArea.x + workArea.width - w - 16)
  const y = Math.max(workArea.y, workArea.y + workArea.height - h - 16)
  win.setPosition(x, y, false)
  win.showInactive() // 不抢焦点
  win.setAlwaysOnTop(true, 'screen-saver')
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
  const win = new BrowserWindow({
    // ★ 冲突①：原300×220 / min200×140 装不下四模块（最少需~340px 高），
    //   按视觉稿 :535-537 改为 320×420、最小 260×180。
    //   ⚠️ 420 只是首屏兜底；真实高度由渲染层实测内容后经 autoFit 贴合（N1）。
    // ★ V4.2：resizable:false —— 用户反馈「固定悬浮窗窗口大小」。实测过的两个后果：
    //   ①折叠态被拖下边缘 → 窗口变巨大白框（内容仍56px，.wg-root min-height:100%撑满）
    //   ② 展开态被拖高/拖矮 → 内容底部被裁且无法恢复
    //   两者都源于「用户能改尺寸」这一前提本身。锁死后该前提不成立，
    //   尺寸只在 [56] ∪ [WIDGET_BARE_H, widgetMaxHeight] 内由内容决定。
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
      sandbox: false
    }
  })

  if (isDev) {
    void win.loadURL('http://localhost:5173/widget.html')
  } else {
    void win.loadFile(path.join(app.getAppPath(), 'dist', 'widget.html'))
  }

  // 就绪后再显示，避免透明窗先闪一帧白底
  win.once('ready-to-show', () => {
    // ★ 必须在显示**之前**定位：Windows 上透明窗首次显示时若还没 setBounds，
    //   会先用「屏幕居中」的位置闪一下（实测冷启动落在 692,300 而非记忆/默认位）。
    //   这里再定位一次，保证「首次创建」与「隐藏后重开」两条路径位置一致。
    applyWidgetBounds(win)
    win.showInactive()
    win.setAlwaysOnTop(true, 'screen-saver')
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
  win.on('moved', () => persistWidgetBounds(win))

  // 隐藏前也落盘一次：程序性移动后若直接隐藏（无moved 事件），位置会丢。
  win.on('hide', () => persistWidgetBounds(win))

  win.on('closed', () => {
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
  applyWidgetRect(win, target)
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
  // ★ minHeight 必须跟着目标高度一起降：模块全关时内容仅约 101px，
  //   若把 minHeight 固定在 WIDGET_MIN_H(180)，setContentSize 会被弹回 180，
  //   「三个都关掉时不留一大块空白」就落空了（WIDGET_BARE_H 的存在意义）。
  //   折叠态同理要放开到 56。
  //   +8 是「折叠尺寸容差」：56 与最矮展开态 101 之间没有别的合法值，
  //   判据与 normalizeWidgetHeight / reconcileWidgetCollapsed 保持同一套口径
  //   （见 widgetBounds.ts 的 COLLAPSED_TOLERANCE）。
  const minH = target.h <= WIDGET_COLLAPSED_H + 8
    ? WIDGET_COLLAPSED_H
    : Math.min(WIDGET_MIN_H, target.h)
  win.setMinimumSize(WIDGET_MIN_W, minH)
  // 尺寸走 contentSize（与落盘回读同坐标系）；位置走 setPosition（与 getPosition 同坐标系）
  win.setContentSize(target.w, target.h)
  win.setPosition(target.x, target.y)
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
  try {
    // ★ contentSize 通道严格互逆（实测 4 轮往返零漂移），外框通道每轮 +2
    const [, h] = win.getContentSize()
    const [x, y] = win.getPosition()
    const prefs = readUiPrefs()
    // 宽度恒定：即便回读出 321 的初始化瞬态也不采信（resizable:false 下用户改不了宽度）
    writeUiPrefs({
      ...prefs,
      // h 仍然落盘：它是 reconcileWidgetCollapsed 纠正折叠态 flag 的唯一依据
      widgetPos: { x, y, w: WIDGET_DEFAULT_W, h }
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
    applyWidgetBounds(win)
    win.showInactive() // 不抢焦点
    win.setAlwaysOnTop(true, 'screen-saver')
  }
  return win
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
   * 唤起主窗口：`settings` 打开设置页（挂件头部 ⚙），`main` 回到今日主页（底栏「主界面」）。
   *
   * ★ 参数化而非两个独立函数：唤起样板（restore / show / focus）完全相同，
   *   拆成两个必然有一份忘记 restore，症状是「点了没反应」且极难定位。
   */
  openSettings: (target?: 'settings' | 'main') => void
  /**
   * 把窗口高度贴合**渲染层实测的内容高度**。
   * @param contentH 渲染层量到的内容自然高度（CSS px，未乘 zoom）；缺省时用上次实测值
   */
  autoFit: (contentH?: number) => void
}

function createWidgetOps(): WidgetOps {
  return {
    saveBounds: () => {
      if (widgetWindow && !widgetWindow.isDestroyed()) persistWidgetBounds(widgetWindow)
    },
    setCollapsed: (collapsed: boolean) => {
      const win = ensureWidgetWindow(false)
      if (!win || win.isDestroyed()) return
      const prefs = readUiPrefs()
      // ★ 不再取 curH：V4.3 锚点改为「保持顶边」，算nextY 只需 curY 与 nextH。
      //   顶边锚定是「向上折叠」的关键 —— 底边锚定（curY + (curH - nextH)）
      //   会让窗口从下往上收，视觉上像往屏幕下滑进去，不是用户要的「向上折叠」。
      const [curX, curY] = win.getPosition()
      const { workArea } = screen.getPrimaryDisplay()
      // 折叠固定 56；展开用实测内容高度（无实测值时由 fittedWidgetHeight 回落 420兜底）。
      // 上限走 widgetMaxHeight：min(490, 屏幕可用高 - 48)——与 autoFit 同一口径，
      // 且矮屏会自动降档。旧代码写死「屏幕高 - 48」，笔记本外接小屏时窗口会长到 700+。
      const nextH = collapsed
        ? WIDGET_COLLAPSED_H
        : fittedWidgetHeight(widgetContentH, win.webContents.getZoomFactor(), widgetMaxHeight(workArea))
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
      // ★ 只写一次盘：先写 collapsed 再 persist（persist 会重读 prefs 并整体覆盖，
      //   反过来写会把刚写的 flag 用旧值盖掉）
      writeUiPrefs({ ...prefs, widgetCollapsed: collapsed })
      persistWidgetBounds(win)
    },
    setInputMode: (enabled: boolean) => {
      const win = ensureWidgetWindow(false)
      if (!win || win.isDestroyed()) return
      if (enabled) {
        win.setFocusable(true)
        win.focus()
      } else {
        win.setFocusable(false)
      }
    },
    resetPos: () => {
      const prefs = readUiPrefs()
      // 先清空持久化值 → resolveWidgetBounds 必然走「默认位置」分支
      writeUiPrefs({ ...prefs, widgetPos: null })
      const win = ensureWidgetWindow(false)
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
     */
    openSettings: (target: 'settings' | 'main' = 'settings') => {
      const main = mainWindow
      if (main && !main.isDestroyed()) {
        // 已最小化时 show() 不会还原 —— 少了 restore 就变成「点了没反应」
        if (main.isMinimized()) main.restore()
        main.show()
        main.focus()
        main.webContents.send(target === 'main' ? 'app:openHome' : 'app:openSettings')
      }
    },
    autoFit: (contentH?: number) => {
      const win = ensureWidgetWindow(false)
      if (!win || win.isDestroyed()) return
      const prefs = readUiPrefs()
      // 折叠态高度固定 56，不参与贴合
      if (prefs.widgetCollapsed) return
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
  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { mainWindow?.show(); mainWindow?.focus() } },
    {
      label: '打开桌面挂件',
      enabled: widgetOn,
      click: () => { ensureWidgetWindow(true) }
    },
    { type: 'separator' },
    { label: todayCount > 0 ? `今日计划 ${todayCount} 项` : '今日暂无计划', enabled: false },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit() } }
  ])
}

/** 托盘（图标缺失时跳过并记录，不阻断启动） */
function createTray(): Tray | null {
  const iconPath = getResourcePath('icon.png')
  if (!fs.existsSync(iconPath)) {
    console.error('[main] tray icon missing, skip tray:', iconPath)
    return null
  }
  const t = new Tray(iconPath)
  t.setToolTip('学习计划助手 · 提醒引擎运行中')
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

    store = new StoreService()

    // V3 第二批：开机自启状态与系统同步（以系统实际状态为准，避免设置漂移）
    try {
      syncAutoLaunch(store)
    } catch (err) {
      console.error('[main] syncAutoLaunch failed:', err instanceof Error ? err.message : String(err))
    }
    // V3：年度（9/1）院校库更新幂等调度，启动时跑一次；uni:today 会惰性再检查一次
    try {
      runDailyJobs(store)
    } catch (err) {
      console.error('[main] runDailyJobs failed:', err instanceof Error ? err.message : String(err))
    }
    mainWindow = createMainWindow()
    reminderWindow = createReminderWindow()

    registerIpcHandlers({
      store,
      getMainWindow: () => mainWindow,
      getReminderWindow: () => reminderWindow,
      // V4.1 阶段 1：挂件单例（懒建 —— 只有真正 show/toggle 时才创建窗口，
      // 避免本阶段就改变 window-all-closed 的存活语义；该语义留到阶段 4 决定）
      ensureWidgetWindow,
      // V4.1 阶段 4：位置记忆/折叠/输入态/入口的窗口操作
      widgetOps: createWidgetOps(),
      getTessdataPath,
      getTesseractRuntimePaths
    })

    // 等待提醒小窗渲染层加载完成再启动调度器（避免启动补发丢失；5s 超时兜底不阻断启动）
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

    // 调度器：tick → 匹配 → 去重 → 合并 → 小窗 + silent 通知
    scheduler = new SchedulerService({
      store,
      readUiPrefs,
      showReminder: (payload: ReminderPayload) => {
        if (reminderWindow && !reminderWindow.isDestroyed()) {
          showReminderWindowAtBottomRight(reminderWindow)
          sendReminderShow(reminderWindow, payload)
        }
      },
      sendSystemNotification
    })
    scheduler.start()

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
