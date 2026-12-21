/**
 * vitest 的 electron 模块替身（vite.config.ts resolve.alias：/^electron$/ → 本文件）
 * 提供 Notification / app / nativeTheme / ipcMain / ipcRenderer / contextBridge / dialog / shell / Tray / Menu / screen / BrowserWindow 的空实现
 */
import os from 'node:os'
import path from 'node:path'

export class Notification {
  static isSupported(): boolean {
    return false
  }
  constructor(_opts: { title: string; body: string; silent?: boolean }) {}
  show(): void {}
  close(): void {}
}

/**
 * 未设置 STUDY_PLANNER_TEST_ROOT 时的默认隔离根。
 *
 * ★ 2026-10-21：原为 POSIX 风格的 `'/tmp/study-planner-test'`。
 * 在 Windows 上它会被解析成当前盘符根下的 \tmp（本机 D:\tmp），
 * 既不在系统临时目录内（因此删文件要逐个过批量删除守卫），又往盘根堆垃圾。
 * 改为直接落在 os.tmpdir() 下，语义不变（仍是「一个公用的默认隔离根」）。
 *
 * ⚠️ 注意：这里**不做**任何路径换算。
 *    换算只能发生在 tests/test-root.ts 的 setTestRoot()（即 env 赋值处），
 *    否则 env 值与本函数的返回值会分裂到两个位置，
 *    而部分测试是用 env 原始值自己拼夹具目录的（详见 test-root.ts 头注释）。
 */
const DEFAULT_ROOT = path.join(os.tmpdir(), 'study-planner-test')

/**
 * 测试用存储根目录：默认落在系统临时目录下的 study-planner-test；
 * 需要独占目录的测试文件用 tests/test-root.ts 的 setTestRoot() 设置
 * STUDY_PLANNER_TEST_ROOT 隔离（避免并发用例互相覆盖）。
 *
 * 导出供 tests/qa/qa-test-isolation.test.ts 的落盘探测复用 ——
 * 探测必须与真实实现同源，否则「护栏自己另算一份路径」会退化成摆设。
 */
export function testRoot(): string {
  return process.env.STUDY_PLANNER_TEST_ROOT || DEFAULT_ROOT
}

export const app = {
  getPath(name: string): string {
    if (name === 'userData') return `${testRoot()}/userData`
    return testRoot()
  },
  /**
   * ★★ 2026-10-06 修正：原为**硬编码** `/tmp/study-planner-test`（与 testRoot() 无关）。
   *
   * 后果是并发测试的真实竞态：种子院校库路径由 `getSeedPath` 拼出，
   * 主选 = `${getAppPath()}/public/...`，备选 = `${cwd}/public/...`。
   * 硬编码 getAppPath 让**所有 worker 的主选路径完全相同**，
   * 而 `readUniversityLibrary` 命中种子时会把它**物化**（写盘）到用户库 ——
   * 于是 N 个 worker 同时读同一份种子、同时往同一目标写，
   * 谁先写完谁赢，后来者读到的是别人写下的库，断言随即随机失败。
   *
   * 这正是 tests/data/rotation-gate.test.ts 的「C+ 及以上全部放行」用例
   * 在全量并发下偶发失败、重跑即恢复的根因（该用例耗时 300ms+，恰好最容易被并发压到）。
   *
   * 修法：getAppPath 跟随 testRoot()，使 appPath 与 userData 落在**同一隔离根**下——
   * 种子物化写入各worker 自己的目录，跨文件互不干扰。
   * ⚠️ 必须保持向后兼容：未设 STUDY_PLANNER_TEST_ROOT 时返回值与改前逐字相同
   *   （都是 /tmp/study-planner-test），不改变默认行为。
   */
  getAppPath(): string {
    return testRoot()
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

/** V5.5：系统明暗信号（测试环境按浅色处理；注册/广播路径需要 .on 存在） */
export const nativeTheme = {
  shouldUseDarkColors: false,
  themeSource: 'system' as 'system' | 'light' | 'dark',
  on(_event: string, _listener: (...args: unknown[]) => void): void {}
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
  nativeTheme,
  net,
  protocol,
  Tray,
  Menu,
  screen,
  BrowserWindow
}
