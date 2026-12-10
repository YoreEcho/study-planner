/**
 * 常驻启动器（零依赖，直接跑在 Node 上）。
 *
 * 本机三个坑必须在这里一次性绕开：
 *   1) 环境里被注入了 ELECTRON_RUN_AS_NODE=1 → 不删掉的话 electron 会退化成纯 Node，
 *      主进程里 require('electron').app 为 undefined，启动即崩。
 *   2) 沙箱无 GPU → 固定传 5 个 disable 标志，避免 GPU 进程崩溃。
 *   3) spawn(detached) + unref() 会让父进程退出时子进程被回收 → 改用 stdio:'inherit' + 等待子进程。
 *
 * 启动命令（本机 npm 不可用，一律绝对路径直调 node）：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe <本文件>
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

const __dir = path.dirname(fileURLToPath(import.meta.url))

/** 复用主应用自带的 Electron（Electron 33），零额外安装 */
const ELECTRON_EXE = path.resolve(
  __dir,
  '..',
  'study-planner',
  'node_modules',
  'electron',
  'dist',
  'electron.exe'
)

if (!fs.existsSync(ELECTRON_EXE)) {
  console.error(`[launch] 找不到 Electron：${ELECTRON_EXE}`)
  console.error('[launch] 请确认主应用 study-planner 已安装依赖（node_modules/electron/dist/electron.exe）')
  process.exit(1)
}

const env = { ...process.env }
// ★ 必须：否则 electron 退化成纯 Node，主进程里的 app 为 undefined
delete env.ELECTRON_RUN_AS_NODE

const args = [
  __dir, // electron.exe <目录> → 读取该目录 package.json 的 main
  // 沙箱无 GPU：固定关闭。这 5 个标志不能放开，否则 GPU 进程崩溃回归（历史踩坑，勿删）。
  '--disable-gpu',
  '--disable-gpu-sandbox',
  '--disable-software-rasterizer',
  '--in-process-gpu',
  '--no-sandbox'
]

console.log(`[launch] electron: ${ELECTRON_EXE}`)
console.log(`[launch] app dir : ${__dir}`)

// ★ stdio:'inherit' + 等待子进程：父子同生命周期，进程不会被回收
const child = spawn(ELECTRON_EXE, args, { env, stdio: 'inherit' })

child.on('error', (err) => {
  console.error('[launch] 启动失败：', err)
  process.exit(1)
})

child.on('exit', (code, signal) => {
  console.log(`[launch] 工具已退出（code=${code} signal=${signal ?? 'none'}）`)
  process.exit(code == null ? 0 : code)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try {
      child.kill()
    } catch {
      /* ignore */
    }
  })
}
