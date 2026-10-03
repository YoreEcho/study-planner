/**
 * Electron 主进程入口（架构 §1.3 / §8.8 / §8.9）
 * - 双窗口：主窗口（V3 起 frameless，自绘标题栏）+ 提醒小窗（frameless、alwaysOnTop、skipTaskbar、不抢焦点、停留至手动关闭）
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
import { readUiPrefs } from './uiPrefs'
import { runDailyJobs } from './universityUpdater'
import { getAutoLaunch } from './autoLaunch'

let mainWindow: BrowserWindow | null = null
let reminderWindow: BrowserWindow | null = null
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
 * 托盘右键菜单（V3 第二批）：显示主窗口 / 今日计划条目预览 / 退出。
 * 菜单在每次右键时重建，保证「今日 N 项」与数据同步。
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

  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: () => { mainWindow?.show(); mainWindow?.focus() } },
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
