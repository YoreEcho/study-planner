/**
 * V3.4 · 院校图片裁切工具（uni-image-cropper）的定位与启动。
 *
 * 为什么单独成文件：这是本应用**唯一** spawn 外部进程的地方，
 * 路径解析规则（四级兜底）与启动参数（env / GPU 标志）都值得被单测钉住 ——
 * 这类代码一旦配错，现象是"按钮点了没反应"或"弹黑窗一闪而过"，极难排查。
 *
 * ★ 所有外部依赖（app 路径 / resourcesPath / 偏好路径 / fs.existsSync / spawn）都通过 opts 注入，
 *   因为 tests/electron-stub.ts 的 app.getAppPath() 固定返回 '/tmp/study-planner-test'，
 *   不注入的话就无法构造任何真实场景断言。
 *
 * ───────────────────────── V4：裁切工具的两种形态 ─────────────────────────
 * 裁切工具在 V4 起有两种并存的存在形式，`launchCropper` 必须分别处理：
 *
 *   ① **源码目录形态**（开发态）：目录里有 `main.js` + 一份 package.json。
 *      启动方式 = Electron 可执行文件 + 目录参数（Electron 读该目录 package.json 的 main）。
 *
 *   ② **打包产物形态**（安装后）：electron-builder 打出的 `win-unpacked` 目录，
 *      代码在 `resources/app.asar` 里、**根目录没有 main.js**，只有一个
 *      `院校图片裁切工具.exe`。启动方式 = 直接 spawn 这个 exe，**不传任何参数**。
 *
 * ★★ 为什么打包后**不能**沿用「宿主 exe + 目录参数」的老写法（这条极易被后人"优化"掉）：
 *   Electron 33 在 **packaged 态**（自身 `resources/app.asar` 存在）下
 *   **完全忽略位置参数** —— 实测（2026-10-03，手工造 packaged 环境验证）：
 *   执行 `electron.exe <另一个 app 目录>`，加载的仍是宿主自己的 app.asar，
 *   `app.getName()` 拿到的是宿主 app 而非传入目录的 app。
 *   原因：唯一会解析 `argv[1]` 的组件是 `default_app.asar`，而它在 app.asar 命中时根本不加载。
 *   ⇒ 老写法在安装后表现为「点启动 → 又开了一个主应用」，裁切工具永远出不来。
 *
 *   正解就是让裁切工具**自带一份 Electron runtime**（electron-builder 独立打一次），
 *   塞进安装包 `resources/uni-image-cropper/`，启动它自己的 exe。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { app, dialog, BrowserWindow } from 'electron'
import type { CropperLaunchResult, CropperPathInfo } from '../src/types'
import { readUiPrefs } from './uiPrefs'

/** 裁切工具的目录名（dev 随仓库内置，packaged 落在 resources 同级） */
export const CROPPER_DIR_NAME = 'uni-image-cropper'
/** 判定依据（源码目录形态）：存在 main.js（package.json 的 main 指向它） */
export const CROPPER_ENTRY = 'main.js'

/**
 * 打包产物形态的可执行文件名候选（判定依据：存在任一即认为该目录是裁切工具）。
 *
 * 顺序有意义：productName（electron-builder.yml 的 `productName: 院校图片裁切工具`）
 * 决定实际 exe 名，`name`（package.json 的 `uni-image-cropper`）作为兜底 ——
 * 万一将来有人改了 productName，这里不至于直接失配。
 */
export const CROPPER_EXE_NAMES: readonly string[] = ['院校图片裁切工具.exe', 'uni-image-cropper.exe']


/** GPU 五标志：照抄 uni-image-cropper/launch.mjs —— 删掉任一个都可能让 GPU 进程崩溃回归 */
const GPU_FLAGS = [
  '--disable-gpu',
  '--disable-gpu-sandbox',
  '--disable-software-rasterizer',
  '--in-process-gpu',
  '--no-sandbox'
] as const

/**
 * 可注入项，便于单测。未注入时走真实运行时取值。
 */
export interface ResolveOptions {
  /** 默认 app.getAppPath() */
  appPath?: string
  /** 默认 process.resourcesPath */
  resourcesPath?: string
  /** 默认 readUiPrefs().cropperPath；**传 null 可强制跳过**（测试用，避免碰真实落盘） */
  prefPath?: string | null
  /** 默认 fs.existsSync */
  exists?: (p: string) => boolean
}

export interface LaunchOptions extends ResolveOptions {
  /** 选中新目录后回调，用于把路径写回 ui-prefs 长期记住 */
  remember?: (p: string) => void
  /** 默认 node:child_process 的 spawn */
  spawn?: typeof spawn
}

/**
 * 在目录里找裁切工具自己的可执行文件（打包产物形态）。
 *
 * 为什么要单独抽一个函数而不是内联进 looksLikeCropperDir：
 * `launchCropper` 需要拿到**具体的 exe 路径**去 spawn，而 `looksLikeCropperDir`
 * 只需要一个布尔判定。两者共用同一份候选名单（CROPPER_EXE_NAMES），
 * 否则「判定说它是裁切工具」与「启动时找得到 exe」很容易在将来只改一处而脱节。
 *
 * @returns exe 绝对路径；该目录不是打包形态（或不存在）→ null
 */
export function findCropperExe(
  dir: string,
  exists: (p: string) => boolean = fs.existsSync
): string | null {
  for (const name of CROPPER_EXE_NAMES) {
    const p = path.join(dir, name)
    if (exists(p)) return p
  }
  return null
}

/**
 * 判定一个目录是不是裁切工具根目录 —— **两种形态都算**：
 *   - 源码目录形态：存在 `main.js`
 *   - 打包产物形态：存在 `院校图片裁切工具.exe` 之一（代码在 app.asar 里，根目录无 main.js）
 *
 * 只看目录存在是不够的 —— 用户可能随手选了 downloads 之类的目录。
 *
 * ★ V4 起同时接受 exe：安装后 `resources/uni-image-cropper/` 里**没有 main.js**
 *   （被打进 app.asar 了），若只认 main.js，「启动裁切工具」按钮在安装后必然失效。
 */
export function looksLikeCropperDir(dir: string, exists: (p: string) => boolean = fs.existsSync): boolean {
  return exists(path.join(dir, CROPPER_ENTRY)) || findCropperExe(dir, exists) !== null
}

/**
 * 五级兜底解析裁切工具目录，第一个「存在 && 是裁切工具」者胜出。
 *
 *   ① pref      —— 用户手动指定过（ui-prefs.cropperPath），跨 dev / packaged 都最可靠
 *   ② bundled   —— dev 态：工具随仓库内置于 appPath/uni-image-cropper/
 *   ③ sibling   —— packaged 态：app.getAppPath() 的同级 = resources/uni-image-cropper/
 *   ④ resources —— packaged 态：app.asar 的上两级 = 安装根目录；或 resourcesPath 的同级
 *   ⑤ none      —— 全部失败，界面引导手动指定
 *
 * ★ V4 起 packaged 态**不再需要用户手动指定**：electron-builder 把裁切工具打好的
 *   `win-unpacked` 收进安装包 `resources/uni-image-cropper/`，而 packaged 态
 *   `app.getAppPath()` = `<安装根>/resources/app.asar`，于是规则③ 的
 *   `path.resolve(appPath, '..', 'uni-image-cropper')` 正好命中该目录。
 *   「手动指定」退化为兜底（用户把工具挪走、或换用绿色版布局时才有意义）。
 */
export function resolveCropperDir(opts: ResolveOptions = {}): CropperPathInfo {
  const exists = opts.exists ?? fs.existsSync
  const appPath = opts.appPath ?? app.getAppPath()
  // ★ resourcesPath 在测试替身环境里可能是 undefined：直接 path.resolve 会抛 TypeError，
  //   而"找不到工具"应该是一条友好提示，不是一个崩溃。
  const resourcesPath = opts.resourcesPath ?? process.resourcesPath ?? ''
  const prefPath = opts.prefPath !== undefined ? opts.prefPath : readUiPrefs().cropperPath

  // ① 用户记住的路径
  if (prefPath && exists(prefPath) && looksLikeCropperDir(prefPath, exists)) {
    return { path: prefPath, source: 'pref', exists: true }
  }

  // ② 仓库内置目录：dev 态工具位于 appPath/uni-image-cropper/
  //    （packaged 态 app.asar 内不会有这个真实目录，自然落空）
  const bundled = path.resolve(appPath, CROPPER_DIR_NAME)
  if (exists(bundled) && looksLikeCropperDir(bundled, exists)) {
    return { path: bundled, source: 'bundled', exists: true }
  }

  // ③ 同级目录：packaged 态正好是 resources/uni-image-cropper
  //   （app.getAppPath() = resources/app.asar，其上 = resources/）
  const sibling = path.resolve(appPath, '..', CROPPER_DIR_NAME)
  if (exists(sibling) && looksLikeCropperDir(sibling, exists)) {
    return { path: sibling, source: 'sibling', exists: true }
  }

  // ④ packaged 态的另两条等价路径：app.asar 的上两级 = 安装根目录；或直接用 resourcesPath 的同级
  const fromAppPath = path.resolve(appPath, '..', '..', CROPPER_DIR_NAME)
  if (exists(fromAppPath) && looksLikeCropperDir(fromAppPath, exists)) {
    return { path: fromAppPath, source: 'resources', exists: true }
  }
  const fromResources = resourcesPath === '' ? '' : path.resolve(resourcesPath, '..', CROPPER_DIR_NAME)
  if (fromResources !== '' && exists(fromResources) && looksLikeCropperDir(fromResources, exists)) {
    return { path: fromResources, source: 'resources', exists: true }
  }

  return { path: null, source: 'none', exists: false, reason: 'not-found' }
}

/**
 * 打开「选择文件夹」对话框让用户指定裁切工具根目录。
 * @returns 选中的绝对路径；用户取消 → null
 */
export async function pickCropperDir(win: BrowserWindow | null): Promise<string | null> {
  const res = await dialog.showOpenDialog(win!, {
    title: '选择「院校图片裁切工具」所在的文件夹',
    properties: ['openDirectory']
  })
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null
  return res.filePaths[0]!
}

/**
 * 挑选用来加载裁切工具的 Electron 可执行文件（**仅「宿主当 bootloader」这条路径用**）。
 *
 * ⚠️ V4 起这已不是启动裁切工具的常规方式：packaged 态优先用 findCropperExe 拿
 *   裁切工具自带的 exe。保留本函数是因为开发态仍需要「electron.exe + 目录」这套参数。
 *   （packaged 态的 exe 虽能通过本函数选中，但**传目录参数无效**，见文件头注释。）
 *
 * ★ 优先 process.execPath：dev 态它就是 node_modules/electron/dist/electron.exe。
 *   兜底两条都是开发环境里可能出现的 electron.exe 位置。
 */
export function resolveElectronExe(
  cropperDir: string,
  opts: ResolveOptions = {}
): string | null {
  const exists = opts.exists ?? fs.existsSync
  const appPath = opts.appPath ?? app.getAppPath()
  const candidates = [
    process.execPath,
    path.join(cropperDir, '..', 'node_modules', 'electron', 'dist', 'electron.exe'),
    path.join(appPath, 'node_modules', 'electron', 'dist', 'electron.exe')
  ]
  for (const c of candidates) {
    if (c && exists(c)) return c
  }
  return null
}

/**
 * 启动裁切工具。
 *
 * - explicitDir 非空且合法时优先使用，并通过 remember() 记进 ui-prefs 长期记住
 * - 找不到目录 / 找不到可执行文件 → 返回 ok:false + 中文 error，由界面 snackbar 显示
 * - **重复点击不会开第二个窗口**：单实例锁实现在 cropper 侧（requestSingleInstanceLock），
 *   第二个进程会自己把已有窗口带到前台然后退出。宿主无从感知，故 alreadyRunning 恒为 false。
 *
 * ★ 两条启动路径（顺序不可颠倒，见文件头「V4：两种形态」注释）：
 *   ① 目录里有裁切工具自己的 exe（打包产物形态）→ 直接 spawn 它，**不传参数**。
 *      必须走这条：packaged 态的宿主 exe 会忽略目录参数（见文件头），沿用老写法只会
 *      再开一个主应用，裁切工具永远出不来。
 *   ② 否则（源码目录形态，dev 用）→ Electron 可执行文件 + 目录 + GPU 五标志。
 *      GPU 五标志是**本机沙箱专用**（无 GPU 时不关会反复 GPU 进程崩溃），
 *      故只在走「宿主当 bootloader」这条时传。
 */
export function launchCropper(explicitDir: string | null, opts: LaunchOptions = {}): CropperLaunchResult {
  const exists = opts.exists ?? fs.existsSync

  // 用户刚指定过：直接用，并长期记住
  let info: CropperPathInfo
  if (explicitDir && explicitDir.trim() !== '') {
    const dir = explicitDir.trim()
    if (looksLikeCropperDir(dir, exists)) {
      if (opts.remember) {
        try {
          opts.remember(dir)
        } catch (err) {
          console.error('[cropper] 记住目录失败：', err instanceof Error ? err.message : String(err))
        }
      }
      info = { path: dir, source: 'pref', exists: true }
    } else {
      return {
        ok: false,
        path: null,
        source: 'none',
        started: false,
        alreadyRunning: false,
        error: `该目录下没有 ${CROPPER_ENTRY} 或裁切工具的 exe，请选择 ${CROPPER_DIR_NAME} 文件夹`
      }
    }
  } else {
    info = resolveCropperDir(opts)
  }

  if (!info.path || !info.exists) {
    return {
      ok: false,
      path: null,
      source: info.source,
      started: false,
      alreadyRunning: false,
      error: `未找到「院校图片裁切工具」（${CROPPER_DIR_NAME}）`
    }
  }

  // ① 打包产物形态：它自带 Electron runtime，直接启动自己的 exe
  const ownExe = findCropperExe(info.path, exists)
  // ② 源码目录形态：宿主 exe 当 bootloader（dev 专用）
  const exe = ownExe ?? resolveElectronExe(info.path, opts)
  if (!exe) {
    return {
      ok: false,
      path: info.path,
      source: info.source,
      started: false,
      alreadyRunning: false,
      error: '找不到可用来启动工具的可执行文件'
    }
  }
  // 自带 exe 时不传目录参数（传了也会被它自己的 app.asar 忽略），也不传 dev 沙箱的 GPU 标志
  const args: string[] = ownExe ? [] : [info.path, ...GPU_FLAGS]

  try {
    const env = { ...process.env }
    // ★ 必须清除：否则 electron 会退化成纯 Node 运行，主进程 require('electron').app 为 undefined，启动即崩
    delete env.ELECTRON_RUN_AS_NODE

    const doSpawn = opts.spawn ?? spawn
    const child = doSpawn(exe, args, {
      env,
      stdio: 'ignore',
      // ★ 宿主是常驻托盘进程：detach + unref，让裁切工具在本应用退出后仍能独立存活
      detached: true,
      windowsHide: false
    })
    if (child && typeof (child as { unref?: () => void }).unref === 'function') {
      ;(child as { unref: () => void }).unref()
    }
    return { ok: true, path: info.path, source: info.source, started: true, alreadyRunning: false }
  } catch (err) {
    return {
      ok: false,
      path: info.path,
      source: info.source,
      started: false,
      alreadyRunning: false,
      error: `启动失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
}
