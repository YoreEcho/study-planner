/**
 * V4.31 sandbox:true 实机验证 —— 驱动脚本
 * =============================================================
 * 目的：把「sandbox 实机验证」固化成一条可重复执行的命令，
 *   而不是每次靠人记「Electron 要拷到 C 盘、要加 --no-sandbox、要设 SP_PROJECT_ROOT」。
 *
 * ★ 为什么必须有这个脚本（本机实测踩了 5 个坑）━━━━━━━━━━━━━━━━━━
 *   ① **Electron 二进制在 D 盘会段错误**（exit 139、零输出）：
 *      连 `electron --version` 都是 Segmentation fault + 零 stdout。
 *      与 esbuild / app-builder 同源的 D 盘原生二进制限制。
 *      → 解法：整目录（不只是 exe！）复制到 os.tmpdir() 再跑。
 *         ⚠️ 只拷 electron.exe 不行 —— 它依赖同目录的 DLL / resources / *.pak。
 *   ② **本机渲染进程 OS 沙箱必崩**：开 Chromium OS 沙箱时
 *      `GPU process exited unexpectedly` + `Network service crashed`
 *      → 连 about:blank 都 ERR_FAILED (-2)。
 *      → 解法：进程级 `app.commandLine.appendSwitch('no-sandbox')`。
 *         ★ 这**不影响**窗口级 webPreferences.sandbox 的语义（已用 A/B 对照证明）。
 *   ③ GPU 沙箱无 GPU 环境：需 `--disable-gpu --disable-gpu-compositing
 *      --in-process-gpu --disable-dev-shm-usage`。
 *   ④ Electron 的 debugger API 是 `sendCommand()`，**不是** CDP 的 `send()`。
 *   ⑤ 探针被拷到 C 盘后 `__dirname` 推不出项目根 → 用 SP_PROJECT_ROOT 显式传。
 *
 * 用法：
 *   node scripts/verify-sandbox.mjs            # 跑 sandbox=true 组
 *   node scripts/verify-sandbox.mjs --control  # 跑 sandbox=false 对照组
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROBE_SRC = path.join(ROOT, 'scripts', 'probe-v431-sandbox.cjs')
const ELECTRON_DIST = path.join(ROOT, 'node_modules', 'electron', 'dist')

const USE_CONTROL = process.argv.includes('--control')

/** 准备一个能正常运行的 Electron（整目录拷到 C 盘） */
function prepareElectron() {
  if (!fs.existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
    throw new Error(`Electron 未安装：${ELECTRON_DIST}`)
  }
  const dest = path.join(os.tmpdir(), 'sp-electron-dist')
  const srcVersion = fs.readFileSync(path.join(ELECTRON_DIST, 'version'), 'utf8').trim()

  // 已在 C 盘且版本一致 → 直接复用（避免每次拷 269MB）
  if (fs.existsSync(path.join(dest, 'version'))) {
    const destVersion = fs.readFileSync(path.join(dest, 'version'), 'utf8').trim()
    if (destVersion === srcVersion) return { dir: dest, exe: path.join(dest, 'electron.exe') }
  }
  console.log('[verify] 复制 Electron 到 C 盘（D 盘原位会段错误）…')
  fs.rmSync(dest, { recursive: true, force: true })
  fs.cpSync(ELECTRON_DIST, dest, { recursive: true })
  // 校验：版本文件必须一致
  const copied = fs.readFileSync(path.join(dest, 'version'), 'utf8').trim()
  if (copied !== srcVersion) {
    throw new Error(`Electron 副本版本不符：期望 ${srcVersion}，实际 ${copied}`)
  }
  console.log(`[verify] Electron v${copied} 已就绪：${dest}`)
  return { dir: dest, exe: path.join(dest, 'electron.exe') }
}

/** 探针里 preload 的产物目录必须每次清空（残留会掩盖问题） */
function prepareProbe() {
  const tmp = path.join(os.tmpdir(), 'sp-v431-probe')
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp, { recursive: true })
  const dest = path.join(tmp, 'probe-v431-sandbox.cjs')
  fs.copyFileSync(PROBE_SRC, dest)
  return { probe: dest, outDir: tmp }
}

function main() {
  const { exe } = prepareElectron()
  const { probe, outDir } = prepareProbe()

  // ★ 探针内会自己 appendSwitch('no-sandbox')（进程级，绕开本机 OS 沙箱崩溃）
  const args = [
    probe,
    '--disable-gpu',
    '--disable-gpu-compositing',
    '--in-process-gpu',
    '--disable-dev-shm-usage',
    `--user-data-dir=${path.join(os.tmpdir(), 'sp-v431-verify-' + Date.now())}`
  ]
  if (USE_CONTROL) args.push('--disable-window-sandbox')

  const env = { ...process.env, SP_PROJECT_ROOT: ROOT }
  delete env.ELECTRON_RUN_AS_NODE

  console.log(`\n[verify] 启动：${USE_CONTROL ? 'sandbox=false（对照组）' : 'sandbox=true'}`)
  const r = spawnSync(exe, args, {
    encoding: 'utf8',
    timeout: 180_000,
    env,
    cwd: os.tmpdir()
  })

  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`
  for (const line of out.split(/\r?\n/)) {
    if (/^\[probe\]/.test(line)) console.log(line)
  }

  const m = out.match(/总计 (\d+)，通过 (\d+)，失败 (\d+)/)
  console.log('\n[verify] 产物目录：' + outDir)
  if (!m) {
    console.error('[verify] ✗ 未拿到汇总（探针可能提前崩溃）')
    console.error(out.slice(-2000))
    process.exit(1)
  }
  const [, total, pass, fail] = m.map(Number)
  console.log(`[verify] 结果：${pass}/${total} 通过，${fail} 失败`)
  process.exit(fail === 0 ? 0 : 1)
}

main()
