// Package the existing Windows build. Never read the user's installation.
const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')
const { execFileSync } = require('child_process')
const ROOT = path.resolve(__dirname, '..')
const { installerBat, portableBat } = require('./launchers.cjs')
function installerNotes() {
  return `循光序 ${VERSION} · 安装版

完整解压后双击“安装.bat”或“study-planner-setup-${VERSION}.exe”。
安装前关闭正在运行的循光序及旧版学习计划助手。覆盖升级时沿用原安装目录。
安装器 SHA-256 为 ${INSTALLER_SHA256}。请与可信发布渠道公布的校验值比对。
本地候选未经签名。请保留 Windows 安全检查，来源不明时不要运行。
安装版与绿色版共用当前用户的学习数据。请先备份，卸载后数据会保留。
`
}
function portableNotes() {
  return `循光序 ${VERSION} · 绿色版

先把整个文件夹解压到可写位置，双击“运行.bat”。不要单独移动程序文件。
兼容旧版的主程序仍名为“学习计划助手.exe”。请先退出安装版，包括托盘中的进程。
本地候选未经签名。请保留 Windows 安全检查，首次运行前核对压缩包来源与校验值。
绿色版免安装，数据保存在 %APPDATA%\\study-planner，与安装版共用。
迁移到其他电脑前请另行备份数据。移除绿色版时，退出应用后只移除解压目录。
`
}
function resolveSevenza(given) {
  const candidates = given
    ? [given]
    : [
        path.join(os.tmpdir(), 'sp-build-tools', '7za.exe'),
        path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe')
      ]
  for (const c of candidates) {
    if (!fs.existsSync(c)) continue
    // 探测：能否启动并打印版本
    try {
      const r = execFileSync(c, ['-h'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      if (r.includes('7-Zip')) return c
    } catch {
      /* 启动失败 → 试下一个候选 */
    }
  }
  // 都不可用 → 若有 D 盘源，拷到 C 盘再试
  const src = path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe')
  if (fs.existsSync(src)) {
    const dir = path.join(os.tmpdir(), 'sp-build-tools')
    fs.mkdirSync(dir, { recursive: true })
    const dst = path.join(dir, '7za.exe')
    fs.copyFileSync(src, dst)
    console.log(`[release] 7za 已复制到 C 盘副本：${dst}`)
    return dst
  }
  throw new Error('找不到可用的 7za.exe（node_modules/7zip-bin 也缺失）')
}

const SEVENZA = resolveSevenza(process.argv[2])

// ★ REL 必须是**绝对路径**：makeZip() 的 cwd 是 STAGING，
//   若 REL 是相对路径，输出路径会相对 STAGING 解析 → 写到不存在的目录 → 静默失败。
const REL = path.join(ROOT, 'release-v10')
const STAGING = path.join(REL, 'dist-staging')
const VERSION = require('../package.json').version
const GREEN_SRC = path.resolve(process.env.GREEN_SRC || path.join(REL,'win-unpacked'))
if(fs.existsSync(STAGING)) throw Error('Use a clean staging directory for this build')
const PKG_DIR = path.join(STAGING, `循光序-${VERSION}-安装包`)
const GREEN_DIR = path.join(STAGING, `循光序-${VERSION}-绿色版`)

/**
 * 安装包 exe 的 SHA256（写进用户说明供校验）。
 * 从真实文件现算，不硬编码 —— 换版本重打包后自动更新。
 */
const INSTALLER_SHA256 = (() => {
  const f = path.join(REL, `study-planner-setup-${VERSION}.exe`)
  if (!fs.existsSync(f)) return '(待计算)'
  return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').toUpperCase()
})()

/** 统计目录字节 */
function dirSize(d) {
  let n = 0
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const fp = path.join(p, e.name)
      if (e.isDirectory()) walk(fp)
      else n += fs.statSync(fp).size
    }
  }
  walk(d)
  return n
}

/**
 * 递归拷贝（排除指定文件名）
 *
 * ★ 覆盖语义：已存在的文件先尝试删除再复制。
 *   直接 copyFileSync 覆盖在「目标文件被进程占用」时会抛 EBUSY/EPERM
 *   （实测：残留的 app.exe 进程 + Defender 扫描会锁住 app.asar）。
 *   删除单个文件失败时**不致命** —— 若内容一致，保留旧文件也能用；
 *   但我们会用「文件数 + 大小 + 关键文件存在性」在打包后校验。
 */
function copyTree(src, dest, exclude) {
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name)
    const d = path.join(dest, e.name)
    if (exclude.includes(e.name)) continue
    if (e.isDirectory()) copyTree(s, d, exclude)
    else {
      try {
        fs.unlinkSync(d)
      } catch {
        /* 文件不存在或被占用 → 下面 copyFileSync 若成功即覆盖，失败再报错 */
      }
      fs.copyFileSync(s, d)
    }
  }
}

/** 打包成 zip（Deflate）。-mx 越高越慢，installer 里的 exe 已压缩故用低档 */
function makeZip(stagingDir, outZip, mx) {
  // ★ 不能用 fs.rmSync：D 盘 safe-delete 护栏 fail-closed（见 removeDir 注释）
  if (fs.existsSync(outZip)) {
    try {
      fs.unlinkSync(outZip)
    } catch {
      /* 删不掉就交给 7za 的 a 命令覆盖（同名归档会被更新） */
    }
  }
  // ★ 不加 -bso0：7za 的错误信息必须能看到，否则失败会被静默吞掉
  execFileSync(SEVENZA, ['a', '-tzip', `-mx=${mx}`, '-bsp0', outZip, path.basename(stagingDir)], {
    cwd: STAGING,
    stdio: 'inherit'
  })
  if (!fs.existsSync(outZip)) {
    throw new Error(`7za 未产出归档（检查路径与中文文件名编码）：${outZip}`)
  }
  return fs.statSync(outZip).size
}

/**
 * 写出一个 .bat 文件，并**立刻自检**两条铁律。
 *
 * ★ 为什么必须自检而不是「相信写对了」┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅
 *   本项目在 bat 上连踩两次坑，且两次都**只有真跑一次才发现**：
 *     ① LF 换行 → cmd.exe 字节/字符错位 → `powershell` 被吃成 `hell`
 *        → errorlevel 9009 → 误判「已有实例」→ 绿色版完全无法启动
 *     ② UTF-8 中文 → cmd.exe 按 CP936 解码成乱码 → 模式串永不匹配
 *   → 打包前机器自检，把「跑一次才知道」变成「打包时就知道」。
 *
 * @param file 目标文件
 * @param content 纯 ASCII 内容（内部已用 \r\n 连接）
 */
function writeBatChecked(file, content) {
  const buf = Buffer.from(content, 'ascii')
  const nonAscii = buf.filter((b) => b >= 0x80).length
  if (nonAscii > 0) {
    throw new Error(`[release] ❌ ${path.basename(file)} 含 ${nonAscii} 个非 ASCII 字节 → cmd.exe 会乱码`)
  }
  // CRLF 检查：不能有裸 LF（\n 前面没有 \r）
  const bareLf = buf.filter((b, i) => b === 0x0a && (i === 0 || buf[i - 1] !== 0x0d)).length
  if (bareLf > 0) {
    throw new Error(`[release] ❌ ${path.basename(file)} 含 ${bareLf} 个裸 LF → cmd.exe 会错位吃掉下一行`)
  }
  fs.writeFileSync(file, buf)
  console.log(`[release]   ✓ ${path.basename(file)}（纯 ASCII + CRLF，${buf.length} 字节）`)
}

console.log(`[release] 版本 = ${VERSION}`)
console.log(
  `[release] 绿色版来源 = ${GREEN_SRC}` +
    (process.env.GREEN_SRC ? '（GREEN_SRC 指定：已打包 win-unpacked，等价于安装目录）' : '（本次构建目录）')
)
if (!fs.existsSync(GREEN_SRC)) {
  console.error('[release] 绿色版来源目录不存在，无法生成绿色版')
  process.exit(1)
}

fs.mkdirSync(STAGING, { recursive: true })

// ---------- ① 安装包目录 ----------
fs.mkdirSync(PKG_DIR, { recursive: true })
const installer = path.join(REL, `study-planner-setup-${VERSION}.exe`)
if (!fs.existsSync(installer)) {
  console.error(`[release] 安装包不存在：${installer}`)
  process.exit(1)
}
fs.copyFileSync(installer, path.join(PKG_DIR, `study-planner-setup-${VERSION}.exe`))
console.log(`[release] 安装包目录就绪：${PKG_DIR}`)

// 由脚本生成 bat / txt（不手工维护 → 不会漂移、不会编码出错）
writeBatChecked(path.join(PKG_DIR, '安装.bat'), installerBat(VERSION))
fs.writeFileSync(path.join(PKG_DIR, '安装说明.txt'), installerNotes(), 'utf8')
console.log('[release]   ✓ 安装说明.txt（UTF-8）')

// 安装包目录的三件套必须齐全（缺一个用户就装不成）
for (const f of [`study-planner-setup-${VERSION}.exe`, '安装.bat', '安装说明.txt']) {
  if (!fs.existsSync(path.join(PKG_DIR, f))) {
    console.error(`[release] ❌ 安装包目录缺少 ${f}`)
    process.exit(1)
  }
}
console.log('[release] ✅ 安装包目录三件套齐全')

// ---------- ② 绿色版目录 ----------
// ★ 不用「先删再建」：删 693MB 目录时会被占用者（残留的 app.exe 进程 /
//   Defender 实时扫描）拒绝，且 safe-delete 护栏在 D 盘 fail-closed。
//   copyTree 本身就是**覆盖语义**（copyFileSync 覆盖已存在文件），
//   目录结构固定不变 → 直接覆盖即可，无需删除。
if (!fs.existsSync(GREEN_DIR)) fs.mkdirSync(GREEN_DIR, { recursive: true })
copyTree(GREEN_SRC, GREEN_DIR, ['Uninstall 学习计划助手.exe'])
// 打赏弹窗标记（V4.27：每次安装/首次使用都弹一次）
fs.writeFileSync(path.join(GREEN_DIR, '.fresh-install'), '', 'utf8')
// ★ bat/txt 必须在 copyTree **之后**生成：
//   copyTree 是覆盖语义，若先写 bat 再 copy，会被同名的旧文件覆盖掉。
writeBatChecked(path.join(GREEN_DIR, '运行.bat'), portableBat())
fs.writeFileSync(path.join(GREEN_DIR, '绿色版说明.txt'), portableNotes(), 'utf8')
console.log(
  `[release] 绿色版目录就绪：${GREEN_DIR}（${(dirSize(GREEN_DIR) / 1024 / 1024).toFixed(1)} MB）`
)

// ---------- 打包 ----------
const pkgZip = path.join(REL, `循光序-${VERSION}-安装包.zip`)
const greenZip = path.join(REL, `循光序-${VERSION}-绿色版.zip`)
const pkgSize = makeZip(PKG_DIR, pkgZip, 1)
const greenSize = makeZip(GREEN_DIR, greenZip, 5)
console.log(
  `\n[release] ✅ 安装包 zip = ${pkgZip}（${(pkgSize / 1024 / 1024).toFixed(1)} MB）`
)
console.log(
  `[release] ✅ 绿色版 zip = ${greenZip}（${(greenSize / 1024 / 1024).toFixed(1)} MB）`
)

// ---------- 打包后校验（防「绿色版功能残缺」） ----------
/**
 * 校验绿色版目录与已安装目录一致，且该有的关键文件都在。
 *
 * ★ 为什么必须校验 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   绿色版少任何一个关键文件都会**静默**降级：
 *   · 少 resources/app.asar        → 主程序根本起不来
 *   · 少 resources/uni-image-cropper → 裁切工具按钮失效（且 UI 只提示「找不到」）
 *   · 少 resources/tessdata        → OCR 识别失败
 *   · 少 locales/zh-CN.pak        → 中文界面变英文
 *   复制过程可能被占用文件打断 → 必须显式核对，而不是「复制完就算完」。
 */
function countFiles(d) {
  let n = 0
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const fp = path.join(p, e.name)
      if (e.isDirectory()) walk(fp)
      else n++
    }
  }
  walk(d)
  return n
}

// 源里可能没有 Uninstall exe（win-unpacked 就没有，只有安装目录才有）⇒ 按实际是否存在扣减
const EXCL_UNINSTALL = 'Uninstall 学习计划助手.exe'
const srcCount = countFiles(GREEN_SRC) - (fs.existsSync(path.join(GREEN_SRC, EXCL_UNINSTALL)) ? 1 : 0)
const greenCount = countFiles(GREEN_DIR)
// ★ 绿色版比已安装目录**多 3 个有意添加的文件**：
//   .fresh-install（打赏弹窗标记）+ 运行.bat + 绿色版说明.txt
const ADDED = ['.fresh-install', '运行.bat', '绿色版说明.txt']
console.log(
  `\n[release] 校验：已安装 ${srcCount} 文件（不含 Uninstall）/ 绿色版 ${greenCount} 文件` +
    `（= ${srcCount} + ${ADDED.length} 个附加文件）`
)

const mustHave = [
  '学习计划助手.exe',
  'resources/app.asar',
  'resources/uni-image-cropper/院校图片裁切工具.exe',
  'resources/tessdata',
  'locales/zh-CN.pak',
  'locales/en-US.pak',
  '.fresh-install',
  '运行.bat',
  '绿色版说明.txt'
]
let bad = 0
for (const f of mustHave) {
  const fp = path.join(GREEN_DIR, f)
  const ok = fs.existsSync(fp)
  if (!ok) bad++
  console.log(`  ${ok ? '✓' : '✗'} ${f}`)
}
// Uninstall exe 必须**不在**绿色版里（它依赖 NSIS 注册表信息）
const hasUninstall = fs.existsSync(path.join(GREEN_DIR, 'Uninstall 学习计划助手.exe'))
console.log(`  ${hasUninstall ? '✗' : '✓'} Uninstall exe 已排除`)
if (hasUninstall) bad++

if (bad > 0 || greenCount !== srcCount + ADDED.length) {
  console.error(
    `\n[release] ❌ 校验未通过（缺失/多余 ${bad} 项，文件数 ${greenCount} vs 期望 ${srcCount + ADDED.length}）`
  )
  process.exit(1)
}
console.log('[release] ✅ 绿色版校验通过')
