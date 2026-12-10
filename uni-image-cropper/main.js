/**
 * 院校图片裁切工具 · 主进程
 *
 * 职责边界：独占磁盘 IO 与自定义协议；不做任何裁切计算（渲染层负责 Canvas）。
 * 零第三方依赖：只用 Electron 内置模块 + node:fs / node:path / node:url。
 *
 * 与主应用「学习计划助手」的接口（只读，不修改它）：
 *   - 院校清单： %APPDATA%/study-planner/data/universities-<code>.json（用户库）
 *     └ 兜底种子：主应用 public|dist/ → ★ 本工具包内 resources/seed/（见 BUNDLED_SEED_DIR）
 *   - 生效目录： %APPDATA%/study-planner/uni-images/
 *     ├ 命名： <院校id>-<emblem|photo>.<ext>（大小写不敏感，多余的点会破坏匹配）
 *     ├ 扩展名白名单按数组顺序匹配 → .png 优先级高于 .jpg
 *     └ ⚠️ 写入前必须清理同 <id>-<kind> stem 的其它扩展名残留
 */
'use strict'

const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const {
  USER_IMAGE_EXTS,
  isSafeId,
  resolveSaveTarget,
  nextPhotoSeq,
  stemOf,
  deleteStems,
  matchStems
} = require('./lib/saveTarget')
const { mergeUniversities, pickFirstNonEmpty, listUniversityFiles } = require('./lib/universitySource')

const APP_DIR = __dirname
/**
 * 主应用根目录 —— **仅 dev 源码态成立**（本工具位于主应用仓库的 uni-image-cropper/ 子目录）。
 *
 * ⚠️ 打包态本变量无意义：工具被收进主应用安装包的 `resources/uni-image-cropper/` 后
 *   `__dirname` 在 asar 内，「并列」推导出的路径不存在。
 *   它在打包态仍被 SEED_DIRS 引用（那两个候选落空属预期，由 `resources/seed/` 兜底），
 *   所以**保留变量、只让语义诚实**；对外展示见 tool:getConfig 的 appRoot（打包态返回 null）。
 */
const APP_ROOT = path.resolve(APP_DIR, '..')

/**
 * ★★★ 随包兜底的种子目录：`resources/seed/`（asar 外层，**不是** asar 内部）。
 *
 * 为什么需要它（V4 打包布局变更导致「与主应用并列」的假设失效）：
 *   本工具改成独立 exe、被主应用收进同一个安装包的 `resources/uni-image-cropper/` 后，
 *   打包态 `__dirname` = `.../uni-image-cropper/resources/app.asar`，
 *   于是上面按「源码态父子目录」算出的 APP_ROOT 变成 `.../uni-image-cropper/resources`
 *   —— 那里没有 public/ 与 dist/，两个种子候选**全部落空**。
 *   而主应用只有启动过一次（StoreService 构造）才会把种子物化到
 *   `%APPDATA%/study-planner/data/universities-<code>.json`。
 *   ⇒ 「用户先双击裁切工具、主应用从未运行过」时院校清单读不出来，左栏 0 所、
 *     保存也必然被 id 白名单拒绝。这是「独立 exe 可直接双击」最自然的用法，必须能独立工作。
 *
 * 为什么用 `process.resourcesPath` 而不是 `__dirname`：
 *   `__dirname` 在 asar **内部**，从它 join 出来的路径落在归档里，
 *   extraResources 放到包外 resources/ 的文件用它是取不到的（asar 也无法作为普通目录遍历）。
 *   `process.resourcesPath` 指向 asar 外层那个真实的 `resources/` 目录，
 *   electron-builder 的 `extraResources` 产物（`resources/seed/*.json`）正在那里。
 *
 * ⚠️ 本目录必须始终排在 SEED_DIRS **末尾**：用户库 > 主应用种子 > 自身包内种子。
 *    用户在主应用里改过的院校名称 / 配色优先级必须高于包内兜底，否则会被旧种子覆盖。
 */
const BUNDLED_SEED_DIR = path.join(process.resourcesPath, 'seed')

/** 排错面板展示用：包内种子里那份通用院校库的真实路径（仅展示，不参与读院校） */
const UNIVERSITIES_JSON = path.join(BUNDLED_SEED_DIR, 'universities.json')

/** 目标目录在 %APPDATA% 下，**不能**用工具自己的 app.getPath('userData') */
const APPDATA_DIR = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming')
const UNI_IMAGES_DIR = path.join(APPDATA_DIR, 'study-planner', 'uni-images')

// ===== 主应用「生效院校库」：用户在主应用里新增的院校落在这里（★ 院校联动的关键）=====

/** 主应用 userData/data —— 与 UNI_IMAGES_DIR 同源，均在 %APPDATA%/study-planner 之下 */
const SP_DATA_DIR = path.join(APPDATA_DIR, 'study-planner', 'data')
/** 当前专业代号文件（主应用切专业时写这个文件，本工具据此自动跟随） */
const DISCIPLINE_JSON = path.join(SP_DATA_DIR, 'discipline.json')
/**
 * 种子库目录候选，**顺序即优先级**：
 *   dev 源码态 = public/（源）
 *   主应用打包后 = dist/（vite 由 public 复制而来）
 *   本工具打包后 = resources/seed/（extraResources 打进本包，★ 兜底，见 BUNDLED_SEED_DIR 注释）
 */
const SEED_DIRS = [
  path.join(APP_ROOT, 'public'),
  path.join(APP_ROOT, 'dist'),
  BUNDLED_SEED_DIR
]

/**
 * 读主应用当前专业代号（如 0812 计算机科学与技术）；读不到返回 null。
 * discipline.json 形如：{ "schemaVersion": 1, "current": "0812", "updatedAt": "…" }
 */
function readCurrentCode() {
  try {
    const j = JSON.parse(fs.readFileSync(DISCIPLINE_JSON, 'utf8'))
    return typeof j.current === 'string' && j.current !== '' ? j.current : null
  } catch {
    return null
  }
}

/** 单张源图体积上限 */
const MAX_IMAGE_BYTES = 64 * 1024 * 1024
const DEFAULT_BRAND = '#003690'

// ===== cropimg:// 自定义协议（照抄主应用 themeimg:// 范式，避免 base64 撑内存） =====

/** 必须在 app ready 之前注册 scheme 特权（唯一的自定义协议：本地图片，零网络） */
protocol.registerSchemesAsPrivileged([
  { scheme: 'cropimg', privileges: { secure: true, supportFetchAPI: true, stream: true, bypassCSP: false } }
])

/** 解析 cropimg://local?path=<encodeURIComponent(绝对路径)> → 真实文件 URL */
async function handleCropImgRequest(request) {
  const url = new URL(request.url)
  const filePath = url.searchParams.get('path')
  if (!filePath) return new Response('missing path', { status: 400 })
  if (!fs.existsSync(filePath)) return new Response('not found', { status: 404 })
  return await net.fetch(pathToFileURL(filePath).toString())
}

// ===== 工具函数 =====

/** 扩展名优先级排名（越小越优先） */
function extRank(fileName) {
  const base = fileName.toLowerCase().endsWith('.tmp') ? fileName.slice(0, -4) : fileName
  const idx = USER_IMAGE_EXTS.indexOf(path.extname(base).toLowerCase())
  return idx < 0 ? Number.MAX_SAFE_INTEGER : idx
}

/**
 * 主应用院校清单（每次现读，保证 id 白名单随主应用同步变化）。
 *
 * ★ 逐级回落，首个非空者胜出 —— 而不是并集：
 *   左栏必须严格等于「主应用当前生效的那一批院校」。若做并集，切到 0812 之后
 *   仍会看到只属于 0810 的 njupt 之类院校，给它传完图在当前专业里根本不显示。
 *
 *   ① data/universities-<当前专业>.json   ← 在主应用里新增的院校落在这里（最高优先）
 *   ② data/universities.json（legacy，无专业后缀）
 *   ③ public|dist|resources/seed/universities-<当前专业>.json（种子）
 *   ④ public|dist|resources/seed/universities.json（通用种子）
 *   ⑤ data/universities-*.json（扫目录，主应用尚未初始化时的最后兜底）
 *
 * ★ `resources/seed/` = 本工具自己包内的那份种子（SEED_DIRS 末位），是「主应用从未运行过」
 *   时唯一的救命候选；详见 BUNDLED_SEED_DIR 的注释。删掉它会让本工具在「主应用未启动」时全线失效。
 *
 * 因此：在主应用「设置 → 院校库」新增院校后，回本工具点左栏「刷新」即可看到；
 * 在主应用里切换专业，本工具也会自动跟随到对应专业的院校库。
 */
function readUniversities() {
  const code = readCurrentCode()
  const candidates = []
  // ① 当前专业的用户库
  if (code) candidates.push(path.join(SP_DATA_DIR, `universities-${code}.json`))
  // ② legacy 用户库
  candidates.push(path.join(SP_DATA_DIR, 'universities.json'))
  // ③④ 种子库
  for (const d of SEED_DIRS) {
    if (code) candidates.push(path.join(d, `universities-${code}.json`))
    candidates.push(path.join(d, 'universities.json'))
  }
  const primary = pickFirstNonEmpty(candidates, fs.readFileSync)
  if (primary.length > 0) return primary
  // ⑤ 最后兜底：以上全部读不出东西（主应用数据目录尚未建立）→ 扫 data 目录里任意专业的库
  return mergeUniversities(
    listUniversityFiles(SP_DATA_DIR, fs.readdirSync).map((f) => path.join(SP_DATA_DIR, f)),
    fs.readFileSync
  )
}

/** 主应用院校 id 集合 —— saveCrop 的白名单来源（顺带挡掉一切含分隔符的 id） */
function knownUniversityIds() {
  return new Set(readUniversities().map((u) => u && u.id).filter(Boolean))
}

/** 取文件大小与修改时间（stat 失败一律给 0，不因单个坏文件拖垮整次扫描） */
function fileMeta(file) {
  try {
    const st = fs.statSync(path.join(UNI_IMAGES_DIR, file))
    return { size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return { size: 0, mtimeMs: 0 }
  }
}

/**
 * 扫描生效目录 → { byId: { [id]: { emblem, emblemSize, emblemMtimeMs, photo, photos, photoCount, nextPhotoSeq } } }
 * - emblem：单张（校徽）；emblemSize / emblemMtimeMs 供"已保存列表"展示
 * - photo：兼容旧字段 = 第一张背景文件名；photos = 全部背景（按序号升序，含 size/mtimeMs）；
 *          photoCount 张数；nextPhotoSeq = 下一张应写入的序号（永不覆盖既有背景）
 */
function scanStatus() {
  const byId = {}
  if (!fs.existsSync(UNI_IMAGES_DIR)) return byId
  const files = fs.readdirSync(UNI_IMAGES_DIR).filter((f) => !f.toLowerCase().endsWith('.tmp'))
  // 同一 stem 可能残留多个扩展名 → 取优先级最高的那个
  const best = new Map()
  for (const f of files) {
    const stem = stemOf(f)
    const cur = best.get(stem)
    if (!cur || extRank(f) < extRank(cur)) best.set(stem, f)
  }
  for (const [stem, file] of best) {
    // 支持同校多背景：<id>-photo / <id>-photo-<N>
    const m = /^(.*)-(emblem|photo)(?:-(\d+))?$/.exec(stem)
    if (!m) continue
    const id = m[1]
    const kind = m[2]
    if (!byId[id]) {
      byId[id] = { emblem: null, emblemSize: 0, emblemMtimeMs: 0, photo: null, photos: [], photoCount: 0, nextPhotoSeq: 1 }
    }
    if (kind === 'emblem') {
      const meta = fileMeta(file)
      byId[id].emblem = file
      byId[id].emblemSize = meta.size
      byId[id].emblemMtimeMs = meta.mtimeMs
    } else {
      const meta = fileMeta(file)
      byId[id].photos.push({ num: m[3] ? parseInt(m[3], 10) : 1, file, size: meta.size, mtimeMs: meta.mtimeMs })
    }
  }
  for (const id of Object.keys(byId)) {
    const e = byId[id]
    e.photos.sort((a, b) => a.num - b.num)
    e.photoCount = e.photos.length
    e.photo = e.photos.length ? e.photos[0].file : null
    e.nextPhotoSeq = nextPhotoSeq(files, id)
  }
  return byId
}

// ===== IPC =====

/** 院校清单（id / name / enName / brand） */
ipcMain.handle('tool:getUniversities', () => {
  return readUniversities().map((u) => {
    const b = u.brand || {}
    return {
      id: u.id,
      name: u.name || u.id,
      enName: u.enName || '',
      brand: {
        primary: b.primary || DEFAULT_BRAND,
        secondary: b.secondary || b.primary || DEFAULT_BRAND,
        deep: b.deep || b.primary || DEFAULT_BRAND
      }
    }
  })
})

/** 生效目录的真实命中状态（完成状态即磁盘状态，无需额外持久化） */
ipcMain.handle('tool:getStatus', () => ({
  dir: UNI_IMAGES_DIR,
  dirExists: fs.existsSync(UNI_IMAGES_DIR),
  byId: scanStatus()
}))

/** 文件选择（图片过滤 + 64MB 上限） */
ipcMain.handle('tool:pickImage', async () => {
  const res = await dialog.showOpenDialog({
    title: '选择要裁切的图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: USER_IMAGE_EXTS.map((e) => e.slice(1)) }]
  })
  if (res.canceled || !res.filePaths.length) return { canceled: true }
  const filePath = res.filePaths[0]
  let size = 0
  try {
    size = fs.statSync(filePath).size
  } catch {
    return { canceled: false, error: '无法读取该文件' }
  }
  if (size > MAX_IMAGE_BYTES) {
    return {
      canceled: false,
      error: `文件过大（${(size / 1048576).toFixed(1)} MB），上限 64 MB`
    }
  }
  return { canceled: false, path: filePath, size, name: path.basename(filePath) }
})

/**
 * 保存裁切结果。payload = { id, kind: 'emblem'|'photo', ext, seq?, data: ArrayBuffer|Uint8Array }
 *   seq 仅背景（photo）生效：>=1 时落盘为 `<id>-photo-<seq>.<ext>`（同校多背景，不覆盖既有）；
 *   不传/为 null 时沿用旧命名 `<id>-photo.<ext>`。
 * 落盘流程（顺序不可调换）：
 *   0) 校验 id / kind / ext 并备好 Buffer —— **必须在删任何文件之前**，失败即中止且零副作用
 *   1) mkdirSync(recursive)
 *   2) 先删同 <id>-<kind> stem 的**所有**扩展名残留（含 .tmp）—— 否则新写的 .jpg 会被旧 .png 压住
 *   3) 原子写：writeFileSync(<目标>.tmp) → renameSync 覆盖
 *
 * ⚠️ id 走院校清单白名单（lib/saveTarget.js）：未净化时 `..\..\evil` 这类 id 会拼出目录外路径。
 */
ipcMain.handle('tool:saveCrop', (_e, payload) => {
  const { id, kind, ext, seq } = payload || {}
  // seq=0/undefined/'' 一律视为「不编号」（旧口径）；负数与非整数交由 resolveSaveTarget 拦截
  const useSeq = seq === 0 || seq === '' || seq == null ? null : seq

  // 1) 先把一切校验与数据准备做完 —— 任何一步失败都不许碰磁盘上的既有文件
  //    （旧顺序先删残留再验 data，缺 data 时会先把用户已存的图删掉再报错）
  const data = payload && payload.data
  if (!data) throw new Error('缺少图片数据')
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  // id 必须命中主应用院校清单 + 形态白名单；resolveSaveTarget 内部还会断言路径未越出目录
  const { stem, ext: useExt, target } = resolveSaveTarget(UNI_IMAGES_DIR, id, kind, ext, knownUniversityIds(), useSeq)

  fs.mkdirSync(UNI_IMAGES_DIR, { recursive: true })

  // 2) 清理同 stem 残留（任意扩展名 + .tmp）—— 否则新写的 .jpg 会被旧 .png 压住
  for (const f of fs.readdirSync(UNI_IMAGES_DIR)) {
    if (stemOf(f) === stem) {
      try {
        fs.unlinkSync(path.join(UNI_IMAGES_DIR, f))
      } catch {
        /* 忽略：可能被占用，交给 rename 覆盖 */
      }
    }
  }

  // 3) 原子写
  const tmp = `${target}.tmp`
  fs.writeFileSync(tmp, buf)
  fs.renameSync(tmp, target)

  return {
    ok: true,
    fileName: path.basename(target),
    path: target,
    bytes: buf.length,
    mtimeMs: fs.statSync(target).mtimeMs
  }
})

/**
 * 删除已保存的图（**进系统回收站，可恢复**）。
 * payload = { id, kind: 'emblem'|'photo', seq?, file? }
 *
 * 三道闸（与 saveCrop 写侧严格互逆，保证"写进去的都能删、删的不会越界"）：
 *   1) id 必须命中主应用院校清单 + 形态白名单 —— 与 tool:saveCrop 同口径
 *   2) deleteStems(id, kind, seq) 给出合法 stem 候选；kind/seq 非法直接抛错
 *   3) 命中文件的真实路径必须仍在 uni-images 目录内（防 symlink 等非常规情形）
 *
 * 传 `file` 时收敛到该文件名的 stem（seq=1 时 `<id>-photo.*` 与 `<id>-photo-1.*` 都算第 1 张，
 * 界面逐项删除必须只删用户点的那一份，不能顺手带走另一份）。
 *
 * ⚠️ 用 `shell.trashItem()` 而非 `fs.unlinkSync()`：删错可原地还原，代价只是多占一点回收站空间。
 */
ipcMain.handle('tool:deleteImage', async (_e, payload) => {
  const { id, kind, seq, file } = payload || {}

  // 1) 院校白名单 + id 形态
  if (!isSafeId(id, knownUniversityIds())) {
    throw new Error(`非法参数：id 不合法或不属于院校清单（${JSON.stringify(id)}）`)
  }
  // 2) stem 候选（kind / seq 非法在此抛错）
  const stems = deleteStems(id, kind, seq)
  let targets = stems
  if (file) {
    const s = stemOf(file)
    if (stems.indexOf(s) < 0) {
      throw new Error(`非法参数：文件名 ${JSON.stringify(file)} 与 id/kind/seq 不匹配`)
    }
    targets = [s]
  }

  if (!fs.existsSync(UNI_IMAGES_DIR)) return { ok: false, error: '生效目录不存在', deleted: [], failed: [] }

  const hit = matchStems(fs.readdirSync(UNI_IMAGES_DIR), targets)
  if (!hit.length) return { ok: false, error: '文件已不存在（可能刚被删过）', deleted: [], failed: [] }

  const deleted = []
  const failed = []
  for (const f of hit) {
    const abs = path.join(UNI_IMAGES_DIR, f)
    // 3) 路径兜底断言：绝不允许删到目录外（含 .tmp 残留一并清）
    const rel = path.relative(path.resolve(UNI_IMAGES_DIR), path.resolve(abs))
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      failed.push(f)
      continue
    }
    try {
      await shell.trashItem(abs)
      deleted.push(f)
    } catch (e) {
      // ★ Windows / Electron 实测坑（2026-10-02 e2e 抓到）：
      //   `shell.trashItem()` **已经把文件移进回收站**（回收站 $I 元数据里能查到原路径），
      //   却仍然 reject `Operation was aborted` —— 多见于没有可见 owner 窗口 / 非交互会话。
      //   若就此判失败，界面会提示「删除失败」但图其实已经删了，比真失败更容易误导人。
      //   → 一律以**磁盘真值**为准：调用后原位置已无此文件，就算成功。
      if (!fs.existsSync(abs)) {
        deleted.push(f)
        console.warn('[deleteImage] 已进入回收站但 trashItem 报错，按磁盘状态判成功：', abs, e && e.message)
      } else {
        console.error('[deleteImage] 删除失败：', abs, e)
        failed.push(f)
      }
    }
  }
  return { ok: deleted.length > 0, deleted, failed }
})

/** 打开生效目录（不存在先建） */
ipcMain.handle('tool:openDir', async () => {
  fs.mkdirSync(UNI_IMAGES_DIR, { recursive: true })
  const err = await shell.openPath(UNI_IMAGES_DIR)
  return { ok: !err, error: err || null, dir: UNI_IMAGES_DIR }
})

/** 路径/常量（供界面显示与排错） */
ipcMain.handle('tool:getConfig', () => ({
  /**
   * 主应用根目录 —— **仅 dev 源码态有意义**。
   * 打包态返回 null：工具已被收进主应用安装包的 resources/uni-image-cropper/，
   * 「与主应用同级并列」的假设失效，APP_ROOT 算出来是个不存在的路径，
   * 展示它只会把排障者引向一个空目录。打包态请看 bundledSeedDir。
   */
  appRoot: app.isPackaged ? null : APP_ROOT,
  /** ★ 随包兜底种子目录（打包态真实可达，打包后院校清单靠它才不为空） */
  bundledSeedDir: BUNDLED_SEED_DIR,
  universitiesJson: UNIVERSITIES_JSON,
  /** ★ 实际生效的院校来源（用户库优先，逐级回落）—— 与 universitiesJson（仅种子）不同 */
  spDataDir: SP_DATA_DIR,
  disciplineCode: readCurrentCode(),
  universityCount: readUniversities().length,
  uniImagesDir: UNI_IMAGES_DIR,
  photoRatio: 1180 / 268,
  emblemRatio: 1,
  supportedExts: USER_IMAGE_EXTS.slice(),
  maxImageBytes: MAX_IMAGE_BYTES
}))

// ===== 窗口 =====

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 1120,
    minHeight: 740,
    title: '院校图片裁切工具',
    backgroundColor: '#0f1115',
    show: false,
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  win.once('ready-to-show', () => win.show())
  void win.loadFile(path.join(APP_DIR, 'index.html'))
  return win
}

// ===== 单实例锁：重复启动 → 聚焦已有窗口，绝不开第二个 =====
//
// 场景：主应用「设置 → 外观 → 背景图 → 打开图片上传工具」会被反复点击，
//       没有锁的话会堆出一排重复窗口。范式照抄 study-planner/electron/main.ts:269-278。
//
// ⚠️ whenReady 必须**整体搬进 else 分支**：留在外面的话，未抢到锁的第二个实例
//    依旧会走到 createWindow()，锁就白加了。
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.whenReady().then(() => {
    protocol.handle('cropimg', handleCropImgRequest)
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  app.quit()
})
