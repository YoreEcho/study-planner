/**
 * vitest 的 electron 模块替身（vite.config.ts resolve.alias：/^electron$/ → 本文件）
 * 提供 Notification / app / ipcMain / ipcRenderer / contextBridge / dialog / shell / Tray / Menu / screen / BrowserWindow 的空实现
 */

export class Notification {
  static isSupported(): boolean {
    return false
  }
  constructor(_opts: { title: string; body: string; silent?: boolean }) {}
  show(): void {}
  close(): void {}
}

/**
 * 测试用存储根目录：默认 /tmp/study-planner-test；
 * 需要独占目录的测试文件可在模块顶部设置 STUDY_PLANNER_TEST_ROOT 隔离（避免并发用例互相覆盖）。
 */
function testRoot(): string {
  return process.env.STUDY_PLANNER_TEST_ROOT || '/tmp/study-planner-test'
}

export const app = {
  getPath(name: string): string {
    if (name === 'userData') return `${testRoot()}/userData`
    return testRoot()
  },
  getAppPath(): string {
    return '/tmp/study-planner-test'
  },
  getName(): string {
    return 'study-planner-test'
  },
  isPackaged: false,
  whenReady(): Promise<void> {
    return Promise.resolve()
  },
  requestSingleInstanceLock(): boolean {
    return true
  },
  quit(): void {},
  on(_event: string, _cb: (...args: unknown[]) => void): void {},
  /** V3 第二批：开机自启（测试环境视为未开启、设置即刻回读） */
  getLoginItemSettings(_opts?: unknown): { openAtLogin: boolean } {
    return { openAtLogin: false }
  },
  setLoginItemSettings(_settings: unknown): void {}
}

export const ipcMain = {
  handle(_channel: string, _handler: (...args: unknown[]) => unknown): void {}
}

export const ipcRenderer = {
  invoke(_channel: string, ..._args: unknown[]): Promise<unknown> {
    return Promise.resolve(undefined)
  },
  on(_channel: string, _listener: (...args: unknown[]) => void): void {},
  removeListener(_channel: string, _listener: (...args: unknown[]) => void): void {}
}

export const contextBridge = {
  exposeInMainWorld(_key: string, _api: unknown): void {}
}

export const dialog = {
  async showOpenDialog(): Promise<{ canceled: boolean; filePaths: string[] }> {
    return { canceled: true, filePaths: [] }
  }
}

export const shell = {
  async openPath(_p: string): Promise<string> {
    return ''
  },
  /** V3：外链用系统浏览器打开；测试环境为空实现 */
  async openExternal(_url: string): Promise<void> {
    return
  }
}

/** V3：Electron 内置网络栈（主进程下载院校图片用）；测试环境视为离线 */
export const net = {
  fetch(_url: string, _opts?: unknown): Promise<unknown> {
    return Promise.reject(new Error('offline（测试环境不联网）'))
  }
}

/** V3：自定义协议（themeimg://）注册；测试环境为空实现 */
export const protocol = {
  registerSchemesAsPrivileged(_schemes: unknown[]): void {},
  handle(_scheme: string, _handler: unknown): void {}
}

export class Tray {
  constructor(_img: unknown) {}
  setToolTip(_t: string): void {}
  setContextMenu(_m: unknown): void {}
  on(_e: string, _cb: () => void): void {}
  /** V3 第二批：右键弹出托盘菜单 */
  popUpContextMenu(_m?: unknown): void {}
  destroy(): void {}
}

export const Menu = {
  buildFromTemplate(_t: unknown[]): unknown {
    return {}
  },
  /** V3 第二批：移除系统菜单栏 */
  setApplicationMenu(_menu: unknown): void {}
}

export const screen = {
  get workArea(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 1920, height: 1080 }
  }
}

export class BrowserWindow {
  constructor(_opts: unknown) {}
  loadURL(_u: string): Promise<void> {
    return Promise.resolve()
  }
  loadFile(_f: string): Promise<void> {
    return Promise.resolve()
  }
  show(): void {}
  hide(): void {}
  focus(): void {}
  showInactive(): void {}
  close(): void {}
  isDestroyed(): boolean {
    return false
  }
  getSize(): [number, number] {
    return [420, 260]
  }
  setPosition(_x: number, _y: number, _animate: boolean): void {}
  setAlwaysOnTop(_v: boolean, _level?: string): void {}
  on(_e: string, _cb: (...args: unknown[]) => void): void {}
  static getAllWindows(): BrowserWindow[] {
    return []
  }
}

export default {
  app,
  Notification,
  ipcMain,
  ipcRenderer,
  contextBridge,
  dialog,
  shell,
  net,
  protocol,
  Tray,
  Menu,
  screen,
  BrowserWindow
}
