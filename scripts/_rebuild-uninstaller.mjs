/**
 * 重跑 electron-builder 的 NSIS 阶段，并在构建过程中**实时监视**并抢救出
 * 官方卸载器二进制（__uninstaller-nsis-<name>.exe）。
 *
 * ★ 为什么需要「监视」而不是「打包完再找」★
 *   electron-builder 的流程（NsisTarget.js）：
 *     ① makensis 先编译出 __uninstaller-nsis-<name>.exe 落到 outDir
 *     ② installer.nsh 用 `File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"`
 *        把它内嵌进安装包
 *     ③ 内嵌完成后**删除** outDir 里那个文件
 *   → 打包结束后再去 outDir 找，必然找不到（实测只剩 4 个条目）。
 *   → 只能在它存在的那个时间窗内抓。本脚本用轮询捕获。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NODE = process.execPath
const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const outDir = path.join(os.tmpdir(), `eb-uninst-${version.replace(/\./g, '')}`)
const keepDir = path.join(os.tmpdir(), 'sp-keep-uninstaller')
fs.mkdirSync(outDir, { recursive: true })
fs.mkdirSync(keepDir, { recursive: true })

const tools = path.join(os.tmpdir(), 'sp-build-tools')
const env = { ...process.env }
env.CUSTOM_APP_BUILDER_PATH = path.join(tools, 'app-builder.exe')
env.USE_SYSTEM_7ZA = 'true'
env.PATH = `${tools}${path.delimiter}${env.PATH ?? ''}`
env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- 启动监视器：发现 __uninstaller* 且大小稳定就立刻复制出来 ----
let grabbed = null
const watcher = (async () => {
  for (let i = 0; i < 20000 && !grabbed; i++) {
    try {
      for (const f of fs.readdirSync(outDir)) {
        if (!f.startsWith('__uninstaller')) continue
        const src = path.join(outDir, f)
        const dst = path.join(keepDir, f)
        if (fs.existsSync(dst)) continue
        // 源文件可能正在被写 → 连续两次大小一致才落盘
        let last = -1
        for (let k = 0; k < 50; k++) {
          const sz = fs.statSync(src).size
          if (sz > 0 && sz === last) {
            fs.copyFileSync(src, dst)
            console.log(`[watch] 已捕获 ${f} (${sz} bytes)`)
            grabbed = dst
            break
          }
          last = sz
          await sleep(30)
        }
      }
    } catch {
      /* outDir 可能被清空，忽略 */
    }
    await sleep(30)
  }
})()

// ---- 跑构建 ----
const args = [
  path.join(ROOT, 'node_modules', 'electron-builder', 'out', 'cli', 'cli.js'),
  '--win', 'nsis',
  '--config.directories.output', outDir
]
const code = await new Promise((resolve) => {
  const p = spawn(NODE, args, { cwd: ROOT, env, stdio: 'inherit' })
  p.on('exit', (c) => resolve(c))
})

await watcher
console.log('[rebuild] electron-builder exit =', code)
console.log('[rebuild] 捕获到的卸载器 =', grabbed ?? '(未捕获)')
if (grabbed) console.log('[rebuild] 大小 =', fs.statSync(grabbed).size)
console.log('[rebuild] outDir 现有条目 =', fs.readdirSync(outDir).join(', '))
