/**
 * 生成两个分发 zip（4.5.3）：
 *   ① 学习计划助手-4.5.3-安装包.zip   —— NSIS 安装器 + 安装.bat + 安装说明.txt
 *   ② 学习计划助手-4.5.3-绿色版.zip   —— 免安装目录（完整应用）+ 运行.bat + 绿色版说明.txt
 *
 * ★ 为什么绿色版要「完整拷贝安装目录」而不是重新构建 win-unpacked ━━━━━
 *   本仓库的 `release/` 目录已被上一轮清空（打包输出走 C 盘临时目录再搬回），
 *   而已安装目录 `C:\Users\32573\AppData\Local\Programs\study-planner`
 *   里就是**已验证过 7/7 PASS 的 4.5.3 实机产物**（asar version=4.5.3 /
 *   sandbox:true×3 / preload 纯 CJS 只 require electron）。
 *   → 直接复用它，比重新构建更快也更可信。
 *
 * ★ 绿色版目录结构必须与安装版**完全一致** ━━━━━━━━━━━━━━━━━━━━━━━━━
 *   electron/cropper.ts 的 resolveCropperDir 规则② 是
 *     path.resolve(app.getAppPath(), '..', 'uni-image-cropper')
 *   packaged 态 app.getAppPath() = <root>/resources/app.asar
 *     → 命中 <root>/resources/uni-image-cropper ✅
 *   一旦改成「exe 与 resources 平级」或「裁切工具放同级」，
 *   规则② 失效 → 规则③④ 也依赖 resourcesPath 的相对关系 →
 *   裁切工具会「找不到」，功能静默失效。
 *   ⇒ 绿色版保留 <root>/resources/uni-image-cropper/ 这一层级，**不可拍平**。
 *
 * ★ 为什么排除「Uninstall 学习计划助手.exe」 ━━━━━━━━━━━━━━━━━━━━━━━━━
 *   那是 NSIS 安装器在安装时用 WriteUninstaller 现场生成的卸载器，
 *   它依赖注册表里的安装信息才能工作（electron-builder 的
 *   `UNINSTALL_REGISTRY_KEY` = Software\Microsoft\Windows\CurrentVersion\Uninstall\…）。
 *   绿色版从未写过注册表 → 那个 exe 跑起来只会找不到旧安装信息。
 *   → 排除它，绿色版的卸载方式就是「删掉整个文件夹」（写进说明）。
 *
 * ★ 为什么绿色版要带 .fresh-install 标记 ━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   V4.27 产品决策：每次安装完成都弹一次打赏窗。
 *   绿色版没有安装器 → 若不带标记，首次启动就不会弹，与安装版行为不一致。
 *   标记放 exe 同级（installMarker.ts 的 installMarkerPath = dirname(exePath)）
 *   → 放在绿色版根目录即可被消费（读后即删）。
 *
 * ★ 编码纪律 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   本脚本写出的 .bat **只含 ASCII 字符**：cmd.exe 用 OEM 代码页（中文系统 936）
 *   解释批处理，UTF-8 的中文会乱码并可能破坏语法。所有中文说明放 .txt。
 *
 * 用法：
 *   node scripts/_make-release-zips.cjs <7za.exe路径>
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..')

// ============================================================================
// 用户可见文案（由脚本生成，不手工维护文件）
// ============================================================================

/**
 * ★★ 批处理文件的两条铁律（本项目已实测踩坑两次）★★
 *
 * ① **必须 CRLF 换行**（\r\n），不能用 LF。
 *    cmd.exe 逐字节读 bat，遇到 UTF-8 多字节字符时**字节位置与字符位置错位**，
 *    会把下一行开头几个字节吃掉。实测（LF + 多字节）：
 *        'powers' 被吃成 'hell' → PowerShell 根本没执行 → errorlevel 9009
 *        → `if errorlevel 3` 误判为「已有实例」→ 绿色版完全无法启动。
 *    对照（CRLF + 多字节）：正常。
 *
 * ② **必须纯 ASCII**（不含任何 >= 0x80 的字节）。
 *    cmd.exe 用系统 OEM 代码页（中文系统 936 / GBK）解释 bat 里的字符串字面量。
 *    写成 UTF-8 的中文字面量会被解码成乱码 → 模式串永不匹配 → 100% 漏报。
 *    实测：UTF-8 的「计划助手」被 CP936 解成「計″塚鐔㈂墜」（8 个乱码字符）。
 *
 * ⇒ 推论：**需要匹配中文进程名时，绝不能把中文写进 bat**。
 *   正确做法是让 PowerShell 用 [char]0xXXXX 码位构造字符串，
 *   码位是纯 ASCII，且由内联 -Command 传入 cmd 时不受 OEM 解码影响。
// ============================================================================

/** 生成「安装.bat」的内容（纯 ASCII + CRLF） */
function installerBat() {
  return [
    '@echo off',
    'setlocal',
    'set "SP_DIR=%~dp0"',
    '',
    'echo [1/2] Removing Windows download mark (avoids SmartScreen prompt)...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath $env:SP_DIR -Recurse -File -Force -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue"',
    '',
    'echo [2/2] Launching installer...',
    'start "" "%SP_DIR%study-planner-setup-${VERSION}.exe"',
    '',
    'endlocal',
    ''
  ].join('\r\n')
}

/**
 * 生成「运行.bat」的内容（纯 ASCII + CRLF）
 *
 * 单实例预检：绿色版与安装版共用 userData → electron/main.ts 的
 * requestSingleInstanceLock() 会让第二个实例直接 quit() → 用户看到「双击没反应」。
 * 这里在启动前先检测并给出明确提示。
 *
 * ★ 进程名匹配用 [char] 码位构造（纯 ASCII），见文件头铁律②。
 * ★ 用 $_.Path 而非 $_.ProcessName：Path 是完整路径，含 exe 名，
 *   而 ProcessName 在某些系统上会被截断到 15 字符。
 */
function portableBat() {
  return [
    '@echo off',
    'setlocal',
    'set "SP_DIR=%~dp0"',
    '',
    'echo [1/3] Checking for a running instance...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$pat = \'*\' + [char]0x5B66 + [char]0x4E60 + [char]0x8BA1 + [char]0x5212 + [char]0x52A9 + [char]0x624B + \'*\'; $n = (Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like $pat } | Select-Object -First 1); if ($n) { Write-Host (\'  An instance is already running (PID \' + $n.Id + \').\'); Write-Host \'  The installed version and the portable version share the same data folder,\'; Write-Host \'  so only one of them can run at a time.\'; Write-Host \'  Please close it first, then run this again.\'; exit 3 } else { exit 0 }"',
    'if errorlevel 3 goto :blocked',
    '',
    'echo [2/3] Removing Windows download mark (avoids SmartScreen prompt)...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath $env:SP_DIR -Recurse -File -Force -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue"',
    '',
    'echo [3/3] Launching Study Planner...',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$e = Get-ChildItem -LiteralPath $env:SP_DIR -Filter \'*.exe\' -File | Where-Object { $_.Name -notlike \'Uninstall*\' } | Select-Object -First 1; if ($e) { Start-Process -FilePath $e.FullName } else { Write-Host \'ERROR: application exe not found\' }"',
    'goto :done',
    '',
    ':blocked',
    'echo.',
    'echo Aborted. Nothing was started.',
    'pause',
    '',
    ':done',
    'endlocal',
    'exit /b 0',
    ''
  ].join('\r\n')
}

/** 安装说明（UTF-8，中文） */
function installerNotes() {
  return `学习计划助手 ${VERSION} · 安装版
============================================================

【第 1 步】解除下载标记（重要，只需做一次）

  为什么需要做这一步？
  本安装包尚未购买微软代码签名证书，Windows 的 SmartScreen 会把
  「从互联网下载的未签名程序」拦下来。解除下载标记后就不会再拦。

  方法 A（推荐，零弹窗）：
    1) 右键点击下载的「学习计划助手-${VERSION}-安装包.zip」
    2) 选择「属性」
    3) 在「常规」标签页最下方勾选「解除锁定」（Unblock）
    4) 点「确定」
    5) 再解压到任意目录

  方法 B：
    用 7-Zip 或 WinRAR 解压（不会传递下载标记）。

  方法 C：
    不做这一步，直接解压后双击「安装.bat」——
    批处理会自动完成解除标记的工作，只是批处理本身可能先弹一次
    「打开文件 - 安全警告」，点「仍要运行 / Run anyway」即可。

【第 2 步】安装

  方式 1（推荐）：双击解压出来的「安装.bat」
  方式 2：双击「study-planner-setup-${VERSION}.exe」
  方式 3：命令行静默安装
     study-planner-setup-${VERSION}.exe /currentuser /S

  安装位置：%LOCALAPPDATA%\\Programs\\study-planner
  （即 C:\\Users\\你的用户名\\AppData\\Local\\Programs\\study-planner）
  无需管理员权限，不会碰注册表以外的系统区域。

  安装完成后桌面和开始菜单都会出现「学习计划助手」快捷方式。

  ⚠️ 如果之前装过旧版本，安装器会自动覆盖升级，你的学习计划数据会保留。
  ⚠️ 如果你用的是「绿色版」（免安装版），请先把它关掉再运行安装器 ——
     两者共用同一份数据目录，同一时间只能运行其中一个。

【第 3 步】启动

  双击桌面上的「学习计划助手」图标即可。
  首次启动会弹出一次打赏对话框（感谢对话框），关掉即可，不影响使用。

【重要说明】

  · 安装完成后，应用启动时不会再出现任何安全提示。
    （应用本体是在安装过程中解压生成的全新文件，不带下载标记。）

  · 如果杀毒软件（360 / 火绒 / 腾讯电脑管家等）误报：
    在「Windows 安全中心 → 病毒和威胁防护 → 保护历史记录」中找到被拦截的记录，
    点右侧「…」→「允许在设备上」，即可永久放行。

  · 本软件完全离线运行，不联网、不上传任何数据。

【校验安装包完整性】（可选，但推荐）

  在安装包所在目录打开命令提示符，执行：
     certutil -hashfile study-planner-setup-${VERSION}.exe SHA256

  正确的输出应该是：
     ${INSTALLER_SHA256}

  如果对不上，请不要安装，并重新下载。

【卸载】

  开始菜单 →「学习计划助手」→「卸载学习计划助手」
  卸载会保留你的学习计划数据（不删除用户数据目录）。
`
}

/** 绿色版说明（UTF-8，中文） */
function portableNotes() {
  return `学习计划助手 ${VERSION} · 绿色版（免安装）
============================================================

【这是什么】

  免安装版本。解压即用，不写注册表，不创建快捷方式，不装到系统里。
  适合：想先试用看看、放在 U 盘里随身带、或者不想在自己电脑上留安装痕迹。

  与「安装版」的功能完全相同 —— 周时间表、准点提醒、文档解析、
  倒计日、桌面挂件、院校图片裁切工具，全部都在。

【第 1 步】解除下载标记（重要，只需做一次）

  为什么需要做这一步？
  本程序尚未购买微软代码签名证书，Windows 的 SmartScreen 会把
  「从互联网下载的未签名程序」拦下来。解除下载标记后就不会再拦。

  方法 A（推荐，零弹窗）：
    1) 右键点击下载的「学习计划助手-${VERSION}-绿色版.zip」
    2) 选择「属性」
    3) 在「常规」标签页最下方勾选「解除锁定」（Unblock）
    4) 点「确定」
    5) 再解压到任意目录

  方法 B：
    用 7-Zip 或 WinRAR 解压（不会传递下载标记）。

  方法 C：
    不做这一步，直接解压后双击「运行.bat」——
    批处理会自动完成解除标记的工作，只是批处理本身可能先弹一次
    「打开文件 - 安全警告」，点「仍要运行 / Run anyway」即可。

【第 2 步】运行

  方式 1（推荐）：双击「运行.bat」
  方式 2：双击「学习计划助手.exe」

  首次启动会弹出一次打赏对话框（感谢对话框），关掉即可，不影响使用。

  ⚠️ 绿色版与安装版**不能同时运行**：
  两者共用同一份数据目录，程序内部有「单实例锁」保护（防止重复提醒），
  所以同一台电脑上只能跑其中一个。
  「运行.bat」会先检查是否已有实例在跑，如果检测到，会提示你先关闭再启动。
  直接双击「学习计划助手.exe」在这种情况下会「没反应」（这是锁的保护机制，
  不是程序坏了）—— 请先关掉另一个版本再启动。

【放在哪里】

  可以放在任何有读写权限的目录，例如 D:\\Tools\\学习计划助手\\。
  ⚠️ 不要放在 C:\\Program Files\\ 这类需要管理员权限的目录，
     程序需要在自己的目录里写少量文件。

  ⚠️ 建议固定放在一个位置不要频繁移动 —— 桌面挂件会记住路径。

【数据存在哪里】

  绿色版和安装版共用同一份数据，位置都是：
     %APPDATA%\\study-planner\\

  所以：
  · 两种版本可以互相切换使用，数据不丢
  · 卸载 = 直接删掉整个解压出来的文件夹（不会删数据）
  · 想彻底清空数据，把上面那个 AppData\\Roaming 目录也一并删掉

【快捷方式】

  绿色版不会自动创建桌面/开始菜单快捷方式。
  如需创建：右键「学习计划助手.exe」→「发送到」→「桌面快捷方式」。

【开机自启】

  在软件设置里开启「开机自启」即可。
  ⚠️ 如果之后移动了文件夹，需要重新开启一次（因为系统记住的是旧路径）。

【卸载】

  1) 关闭软件（包括右下角托盘图标）
  2) 删除整个解压出来的文件夹
  3) 如需彻底清空数据，再删：
     %APPDATA%\\study-planner\\
`
}

/**
 * 准备一个「能在本机正常运行」的 7za。
 *
 * ★ 为什么必须用 C 盘副本 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   本机实测：7za.exe 放在 D 盘时**能启动但写文件报 Error #00000005 / #80070005**
 *   —— 是「exe 自身所在盘」受限，不是「D 盘路径」受限。
 *   同一份 7za 拷到 C 盘后，写 D 盘输出完全正常。
 *   （项目记忆「D 盘原生 exe 坑」的同款问题，详见 scripts/d-drive-build.mjs 注释②）
 *
 * @param given 用户显式传入的 7za 路径（可选）
 * @returns 可用的 7za 路径
 */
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
const INSTALLED = path.join(
  process.env.LOCALAPPDATA ?? 'C:/Users/32573/AppData/Local',
  'Programs',
  'study-planner'
)
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version

// ★ 绿色版来源：默认「已安装目录」（历史约定，需先装过）；也可用环境变量
//   GREEN_SRC 指向任意「已打包的 win-unpacked 目录」——其内容与安装目录等价
//   （同样含 resources/app.asar、resources/uni-image-cropper、resources/tessdata、locales）。
//   ⇒ 免去「必须先跑安装器」的依赖，也避免沙箱限制写 %LOCALAPPDATA% 的问题。
const GREEN_SRC = process.env.GREEN_SRC ? path.resolve(process.env.GREEN_SRC) : INSTALLED

const PKG_DIR = path.join(STAGING, `学习计划助手-${VERSION}-安装包`)
const GREEN_DIR = path.join(STAGING, `学习计划助手-${VERSION}-绿色版`)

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
    (process.env.GREEN_SRC ? '（GREEN_SRC 指定：已打包 win-unpacked，等价于安装目录）' : '（已安装目录）')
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
writeBatChecked(path.join(PKG_DIR, '安装.bat'), installerBat())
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
const pkgZip = path.join(REL, `学习计划助手-${VERSION}-安装包.zip`)
const greenZip = path.join(REL, `学习计划助手-${VERSION}-绿色版.zip`)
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
