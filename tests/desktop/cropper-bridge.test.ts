/**
 * V3.4 · 院校图片裁切工具的定位与启动（electron/cropper.ts）
 *
 * 为什么要测：这是「设置页点一下就能打开裁切工具」的全部兑现点。
 * 路径解析在 dev 态一定成立（同级目录），但**打包后**会换成 resources/app.asar ——
 * 而打包一年才做一次，到时候再发现就晚了。用可注入的 opts 把四种来源都提前钉住。
 *
 * ★ 全程通过 opts 注入：tests/electron-stub.ts 的 app.getAppPath() 固定返回
 *   '/tmp/study-planner-test'，不注入就构造不出任何真实场景。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CROPPER_DIR_NAME,
  CROPPER_ENTRY,
  CROPPER_EXE_NAMES,
  findCropperExe,
  launchCropper,
  looksLikeCropperDir,
  resolveCropperDir,
  resolveElectronExe
} from '../../electron/cropper'
import { DEFAULT_UI_PREFS, normalizeUiPrefs } from '../../electron/uiPrefs'

const tempRoots: string[] = []

/** 建一个真实临时目录；可选在里面放 main.js 让它「看起来像」裁切工具 */
function makeTempDir(withEntry = false): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-cropper-'))
  tempRoots.push(dir)
  if (withEntry) fs.writeFileSync(path.join(dir, CROPPER_ENTRY), '// stub main')
  return dir
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* 清理失败不影响断言 */
    }
  }
})

/**
 * 建一个独立的「假安装根目录」+ 其中的 app 目录。
 *
 * ★ 必须每个用例独占，且 appDir 要**多套一层**（<root>/apps/study-planner）：
 *   解析链里有一条是 `appPath/../..`，若 appDir 直接是 <root>/study-planner，
 *   那 `../..` 就会退到共享的系统临时目录，扫到别处留下的 uni-image-cropper 而误命中。
 */
function makeApp(): { root: string; appDir: string } {
  const root = makeTempDir(false)
  const appDir = path.join(root, 'apps', 'study-planner')
  fs.mkdirSync(appDir, { recursive: true })
  return { root, appDir }
}

/** 在 parent 下造一个"看起来像裁切工具"的目录（含 main.js） */
function makeCropperDirIn(parent: string): string {
  const dir = path.join(parent, CROPPER_DIR_NAME)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, CROPPER_ENTRY), '// stub main')
  return dir
}

/**
 * 造一个「打包产物形态」的裁切工具目录：只有 exe、**没有 main.js**
 * （真实产物里代码在 resources/app.asar，根目录是干净的）。
 */
function makePackagedCropperDirIn(parent: string, exeName = CROPPER_EXE_NAMES[0]): string {
  const dir = path.join(parent, CROPPER_DIR_NAME)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, exeName), '')
  return dir
}

/** apps 目录 = appDir 的同级 */
const appsOf = (root: string): string => path.join(root, 'apps')

describe('T1 looksLikeCropperDir：靠 main.js 判定，而不是只看目录存在', () => {
  it('空目录不算裁切工具（防止用户随手选了 Downloads）', () => {
    const empty = makeTempDir(false)
    expect(looksLikeCropperDir(empty)).toBe(false)
  })

  it('含 main.js 的目录才算', () => {
    const ok = makeTempDir(true)
    expect(looksLikeCropperDir(ok)).toBe(true)
  })

  it('只含 package.json 但没 main.js → 不算', () => {
    const dir = makeTempDir(false)
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"x"}')
    expect(looksLikeCropperDir(dir)).toBe(false)
  })

  // ───────────── V4：打包产物形态（只有 exe、没有 main.js）─────────────
  //
  // 为什么这组必须有：V4 起裁切工具改由 electron-builder 打成 win-unpacked 再收进安装包，
  // 代码进了 resources/app.asar，**根目录不再有 main.js**。
  // 若 looksLikeCropperDir 仍只认 main.js，「启动裁切工具」按钮在安装后必然失效。
  it('★ 只有 exe、没有 main.js 的打包产物目录也算裁切工具', () => {
    const dir = makePackagedCropperDirIn(makeTempDir(false))
    expect(fs.existsSync(path.join(dir, CROPPER_ENTRY))).toBe(false) // 前提：确实没有 main.js
    expect(looksLikeCropperDir(dir)).toBe(true)
  })
})

describe('T1b findCropperExe：在目录里定位裁切工具自带的 exe', () => {
  it('命中 productName 对应的 exe（院校图片裁切工具.exe）', () => {
    const dir = makePackagedCropperDirIn(makeTempDir(false), '院校图片裁切工具.exe')
    expect(findCropperExe(dir)).toBe(path.join(dir, '院校图片裁切工具.exe'))
  })

  it('命中 name 兜底的 exe（uni-image-cropper.exe）', () => {
    const dir = makePackagedCropperDirIn(makeTempDir(false), 'uni-image-cropper.exe')
    expect(findCropperExe(dir)).toBe(path.join(dir, 'uni-image-cropper.exe'))
  })

  it('两个 exe 都在时优先 productName 那个（顺序即优先级）', () => {
    const dir = makeTempDir(false)
    for (const n of CROPPER_EXE_NAMES) fs.writeFileSync(path.join(dir, n), '')
    expect(findCropperExe(dir)).toBe(path.join(dir, CROPPER_EXE_NAMES[0]))
  })

  it('源码目录形态（有 main.js 无 exe）→ null，交给宿主 bootloader 路径', () => {
    const dir = makeTempDir(true)
    expect(findCropperExe(dir)).toBeNull()
  })

  it('空目录 → null', () => {
    expect(findCropperExe(makeTempDir(false))).toBeNull()
  })
})

describe('T2 resolveCropperDir 五级兜底', () => {
  it('① pref（用户记住的路径）优先于同级目录', () => {
    const pref = makeTempDir(true)
    const { root, appDir } = makeApp()
    makeCropperDirIn(appsOf(root)) // 同级也有一个（应被 pref 压过）

    const got = resolveCropperDir({ appPath: appDir, prefPath: pref, exists: fs.existsSync, resourcesPath: '' })
    expect(got.source).toBe('pref')
    expect(got.path).toBe(pref)
    expect(got.exists).toBe(true)
  })

  it('① pref 指向**不存在**的路径时自动回落到同级（脏偏好必须被丢弃）', () => {
    const { root, appDir } = makeApp()
    const sibling = makeCropperDirIn(appsOf(root))

    const got = resolveCropperDir({
      appPath: appDir,
      prefPath: 'C:/no/such/cropper/dir',
      exists: fs.existsSync,
      resourcesPath: ''
    })
    expect(got.source).toBe('sibling')
    expect(got.path).toBe(sibling)
  })

  it('② sibling：dev 态 app.getAppPath() 的同级命中', () => {
    const { root, appDir } = makeApp()
    makeCropperDirIn(appsOf(root))

    const got = resolveCropperDir({ appPath: appDir, prefPath: null, exists: fs.existsSync, resourcesPath: '' })
    expect(got.source).toBe('sibling')
    expect(got.exists).toBe(true)
  })

  it('② bundled：仓库内置目录（appPath 子目录）优先于同级命中', () => {
    const { root, appDir } = makeApp()
    const bundled = makeCropperDirIn(appDir) // 仓库内 uni-image-cropper/
    makeCropperDirIn(appsOf(root)) // 旧布局的兄弟目录同时存在

    const got = resolveCropperDir({ appPath: appDir, prefPath: null, exists: fs.existsSync, resourcesPath: '' })
    expect(got.source).toBe('bundled')
    expect(got.path).toBe(bundled)
    expect(got.exists).toBe(true)
  })

  it('② 同级目录**不含 main.js** 时不算命中（防止误选空目录）', () => {
    const { root, appDir } = makeApp()
    fs.mkdirSync(path.join(appsOf(root), CROPPER_DIR_NAME), { recursive: true }) // 空目录，没有 main.js

    // ★ resourcesPath 必须显式注入成「不存在的路径」：否则会退到真实 process.resourcesPath，
    //   进而顺着 appPath/../.. 扫到系统临时目录里其它用例的残留。
    const got = resolveCropperDir({ appPath: appDir, prefPath: null, exists: fs.existsSync, resourcesPath: '' })
    expect(got.source).toBe('none')
    expect(got.path).toBeNull()
  })

  it('③ resources：packaged 态经 resourcesPath 回到安装根目录', () => {
    const installRoot = makeTempDir(false)
    const resources = path.join(installRoot, 'resources')
    // ★ appPath 故意深一层：让「appPath 的上两级」落到 resources（不存在），
    //   从而确保命中的是 resourcesPath 这条分支，而不是前一条等价路径。
    const appAsar = path.join(resources, 'app.asar', 'inner')
    fs.mkdirSync(appAsar, { recursive: true })
    const target = makeCropperDirIn(installRoot)

    const got = resolveCropperDir({
      appPath: appAsar,
      resourcesPath: resources,
      prefPath: null,
      exists: fs.existsSync
    })
    expect(got.source).toBe('resources')
    expect(got.path).toBe(target)
  })

  it('④ 全部不存在 → none + 明确 reason，绝不返回空路径让调用方崩', () => {
    const got = resolveCropperDir({
      appPath: '/definitely/not/here',
      resourcesPath: '/also/not/here',
      prefPath: null,
      exists: () => false
    })
    expect(got).toEqual({ path: null, source: 'none', exists: false, reason: 'not-found' })
  })

  it('prefPath 传 null 时不读真实 ui-prefs（避免单测依赖真实落盘）', () => {
    // resourcesPath 在测试替身环境里可能缺失，这里必须优雅降级而不是抛 TypeError
    const got = resolveCropperDir({ appPath: '/no/such/app', resourcesPath: '', prefPath: null, exists: () => false })
    expect(got.source).toBe('none')
    expect(got.path).toBeNull()
  })

  it('resourcesPath 缺失（测试替身环境）也不崩', () => {
    const got = resolveCropperDir({ appPath: '/no/such/app', prefPath: null, exists: () => false })
    expect(got.source).toBe('none')
  })
})

describe('T3 UiPrefs.cropperPath 归一化（保证老配置文件升上来不炸）', () => {
  it('默认值为 null', () => {
    expect(DEFAULT_UI_PREFS.cropperPath).toBeNull()
  })

  it('缺失 / 非字符串 / 空白 → null', () => {
    expect(normalizeUiPrefs({}).cropperPath).toBeNull()
    expect(normalizeUiPrefs({ cropperPath: 123 }).cropperPath).toBeNull()
    expect(normalizeUiPrefs({ cropperPath: '   ' }).cropperPath).toBeNull()
    expect(normalizeUiPrefs({ cropperPath: null }).cropperPath).toBeNull()
  })

  it('合法路径 trim 后原样保留', () => {
    expect(normalizeUiPrefs({ cropperPath: '  D:\\tools\\uni-image-cropper  ' }).cropperPath).toBe(
      'D:\\tools\\uni-image-cropper'
    )
  })

  it('★ 归一化不校验路径是否存在（保持纯函数，不碰 fs）', () => {
    // 存在性由 resolveCropperDir 判断；这里故意给个不存在的路径也应原样保留
    expect(normalizeUiPrefs({ cropperPath: 'Z:/not/exist' }).cropperPath).toBe('Z:/not/exist')
  })
})

describe('T4 launchCropper', () => {
  it('找不到目录 → ok:false + 中文错误，且**不调用 spawn**', () => {
    const spawnSpy = vi.fn()
    const got = launchCropper(null, {
      appPath: '/no/such/app',
      resourcesPath: '/no/such/res',
      prefPath: null,
      exists: () => false,
      spawn: spawnSpy as never
    })
    expect(got.ok).toBe(false)
    expect(got.started).toBe(false)
    expect(got.error).toMatch(/未找到/)
    expect(spawnSpy).not.toHaveBeenCalled()
  })

  it('explicitDir 合法 → 用它、记住它、并真的 spawn', () => {
    const dir = makeTempDir(true)
    const remembered: string[] = []
    const spawnSpy = vi.fn(() => ({ unref: () => undefined }))

    const got = launchCropper(dir, {
      prefPath: null,
      exists: fs.existsSync,
      remember: (p) => remembered.push(p),
      spawn: spawnSpy as never
    })

    expect(got.ok).toBe(true)
    expect(got.started).toBe(true)
    expect(got.path).toBe(dir)
    expect(got.source).toBe('pref')
    expect(remembered).toEqual([dir])
    expect(spawnSpy).toHaveBeenCalledTimes(1)

    // ★ 关键：第一个参数是 app 目录，第二个开始必须带 GPU 五标志
    const args = spawnSpy.mock.calls[0] as unknown as unknown[]
    expect(args[0]).toBeTruthy() // electron 可执行文件
    expect(args[1] as unknown[]).toContain(dir)
    const argv = args[1] as string[]
    for (const flag of ['--disable-gpu', '--disable-gpu-sandbox', '--disable-software-rasterizer', '--in-process-gpu', '--no-sandbox']) {
      expect(argv).toContain(flag)
    }
  })

  it('explicitDir 不含 main.js 也没有 exe → 报错提示重新选择，不 spawn', () => {
    const empty = makeTempDir(false)
    const spawnSpy = vi.fn()
    const got = launchCropper(empty, {
      prefPath: null,
      exists: fs.existsSync,
      spawn: spawnSpy as never
    })
    expect(got.ok).toBe(false)
    expect(got.error).toMatch(/没有 main\.js/)
    expect(spawnSpy).not.toHaveBeenCalled()
  })

  // ───────────── V4：两条启动路径 ─────────────
  //
  // ★ 这组是本文件最重要的护栏。实测结论：Electron 33 在 packaged 态（自身
  // resources/app.asar 存在）会**完全忽略位置参数** —— `electron.exe <别的app目录>`
  // 加载的仍是宿主自己的 app.asar。所以安装后若还走「宿主 exe + 目录参数」那条老路，
  // 现象是「点启动 → 又开了一个主应用，裁切工具永远出不来」。
  it('★ packaged 形态：直接 spawn 裁切工具自带的 exe，且**不传任何参数**', () => {
    const dir = makePackagedCropperDirIn(makeTempDir(false))
    const spawnSpy = vi.fn(() => ({ unref: () => undefined }))

    const got = launchCropper(dir, { prefPath: null, exists: fs.existsSync, spawn: spawnSpy as never })

    expect(got.ok).toBe(true)
    expect(got.started).toBe(true)
    const [exe, args] = spawnSpy.mock.calls[0] as unknown as [string, string[]]
    // 第一个参数是它自己的 exe（不是宿主 execPath）
    expect(exe).toBe(path.join(dir, CROPPER_EXE_NAMES[0]))
    // ★ 参数必须为空：目录参数会被 packaged 态忽略，dev 沙箱的 GPU 标志对它也无意义
    expect(args).toEqual([])
  })

  it('★ dev 形态回归：仍走「宿主 electron.exe + 目录 + GPU 五标志」', () => {
    const dir = makeTempDir(true) // 只有 main.js，没有 exe
    const spawnSpy = vi.fn(() => ({ unref: () => undefined }))

    const got = launchCropper(dir, { prefPath: null, exists: fs.existsSync, spawn: spawnSpy as never })

    expect(got.ok).toBe(true)
    const [, argv] = spawnSpy.mock.calls[0] as unknown as [string, string[]]
    expect(argv[0]).toBe(dir)
    for (const flag of ['--disable-gpu', '--disable-gpu-sandbox', '--disable-software-rasterizer', '--in-process-gpu', '--no-sandbox']) {
      expect(argv).toContain(flag)
    }
  })

  it('★ packaged 形态经 resolveCropperDir 自动命中（无需用户手动指定）', () => {
    // 模拟安装后布局：<root>/resources/app.asar + <root>/resources/uni-image-cropper/院校图片裁切工具.exe
    const installRoot = makeTempDir(false)
    const resources = path.join(installRoot, 'resources')
    fs.mkdirSync(path.join(resources, 'app.asar'), { recursive: true })
    const target = makePackagedCropperDirIn(resources)

    const info = resolveCropperDir({
      appPath: path.join(resources, 'app.asar'),
      resourcesPath: resources,
      prefPath: null,
      exists: fs.existsSync
    })
    expect(info.source).toBe('sibling') // app.asar 的上同级 = resources/
    expect(info.path).toBe(target)

    const spawnSpy = vi.fn(() => ({ unref: () => undefined }))
    const got = launchCropper(null, {
      appPath: path.join(resources, 'app.asar'),
      resourcesPath: resources,
      prefPath: null,
      exists: fs.existsSync,
      spawn: spawnSpy as never
    })
    expect(got.ok).toBe(true)
    expect((spawnSpy.mock.calls[0] as unknown as [string, string[]])[0]).toBe(
      path.join(target, CROPPER_EXE_NAMES[0])
    )
  })

  it('自动解析到同级目录也能启动（未传 explicitDir）', () => {
    const { root, appDir } = makeApp()
    makeCropperDirIn(appsOf(root))

    const spawnSpy = vi.fn(() => ({ unref: () => undefined }))
    const got = launchCropper(null, {
      appPath: appDir,
      prefPath: null,
      exists: fs.existsSync,
      spawn: spawnSpy as never
    })
    expect(got.ok).toBe(true)
    expect(got.source).toBe('sibling')
    expect(spawnSpy).toHaveBeenCalledTimes(1)
  })

  it('alreadyRunning 恒为 false（宿主无从感知，宁可少说不可谎报）', () => {
    const dir = makeTempDir(true)
    const got = launchCropper(dir, {
      prefPath: null,
      exists: fs.existsSync,
      spawn: (() => ({ unref: () => undefined })) as never
    })
    expect(got.alreadyRunning).toBe(false)
  })

  it('spawn 抛错 → ok:false 且错误中文可读，不向上抛', () => {
    const dir = makeTempDir(true)
    const got = launchCropper(dir, {
      prefPath: null,
      exists: fs.existsSync,
      spawn: (() => {
        throw new Error('ENOENT')
      }) as never
    })
    expect(got.ok).toBe(false)
    expect(got.error).toMatch(/启动失败/)
  })
})

describe('T5 resolveElectronExe', () => {
  it('优先用 process.execPath（dev 与 packaged 都成立）', () => {
    const dir = makeTempDir(true)
    const exe = resolveElectronExe(dir, { exists: fs.existsSync })
    expect(exe).toBe(process.execPath)
  })

  it('process.execPath 被否决时回落到 study-planner 的 electron.exe', () => {
    const installRoot = makeTempDir(false)
    const appDir = path.join(installRoot, 'study-planner')
    const cropperDir = path.join(appDir, CROPPER_DIR_NAME)
    const nested = path.join(appDir, 'node_modules', 'electron', 'dist')
    fs.mkdirSync(cropperDir, { recursive: true })
    fs.mkdirSync(nested, { recursive: true })
    const fallbackExe = path.join(nested, 'electron.exe')
    fs.writeFileSync(fallbackExe, '')

    const realExecPath = process.execPath
    const exe = resolveElectronExe(cropperDir, {
      exists: (p) => p !== realExecPath && fs.existsSync(p)
    })
    expect(exe).toBe(fallbackExe)
  })
})
