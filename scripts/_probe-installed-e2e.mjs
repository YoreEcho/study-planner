/**
 * 对「已安装目录」做**真正的打包态端到端验证**：
 *   直接跑用户安装目录里的 学习计划助手.exe（即真实主进程），
 *   用 CDP 附加到它的渲染进程，验证 preload/IPC/sandbox 语义。
 *
 * ★ 为什么必须用真实 exe 而不是自建 BrowserWindow ★
 *   自建窗口时没有主进程的 ipcMain handler → 渲染层 invoke 全是
 *   "No handler registered"，只能证明 preload 注入成功，
 *   证不了 IPC 往返。跑真实 exe 才能验完整链路。
 *
 * 用法：node scripts/_probe-installed-e2e.cjs <安装目录>
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const INSTALLED = process.argv[2] || 'C:\\Users\\32573\\AppData\\Local\\Programs\\study-planner'
const EXE = path.join(INSTALLED, '学习计划助手.exe')
if (!fs.existsSync(EXE)) {
  console.error('找不到已安装主程序：', EXE)
  process.exit(1)
}

let failed = 0
const ok = (n, c, extra = '') => {
  console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${extra ? '  ' + extra : ''}`)
  if (!c) failed++
}

// ---------- 1) 起真实主进程 ----------
//   --no-sandbox          : 绕开本机渲染进程 OS 沙箱崩溃（与 webPreferences.sandbox 无关）
//   --remote-debugging-port: 开 DevTools 端口供 CDP 附加
const child = spawn(EXE, ['--no-sandbox', '--remote-debugging-port=9222'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  stdio: ['ignore', 'pipe', 'pipe']
})
let out = ''
child.stdout.on('data', (d) => { out += d.toString() })
child.stderr.on('data', (d) => { out += d.toString() })

// ---------- 2) 等 DevTools 端口 ----------
const getPort = () =>
  new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:9222/json/list', (res) => {
      let b = ''
      res.on('data', (c) => { b += c })
      res.on('end', () => {
        try { resolve(JSON.parse(b)) } catch { resolve([]) }
      })
    })
    req.on('error', () => resolve([]))
    req.setTimeout(1500, () => { req.destroy(); resolve([]) })
  })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let targets = []
for (let i = 0; i < 40; i++) {
  await sleep(1000)
  targets = (await getPort()).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl)
  if (targets.length) break
}
if (!targets.length) {
  console.log('FAIL  主进程未暴露 DevTools 端口 9222')
  console.log('---- 子进程输出 ----')
  console.log(out.slice(0, 3000))
  child.kill()
  process.exit(2)
}
console.log('  发现渲染目标：', targets.map((t) => t.title || t.url).join(' | '))

// ---------- 3) 用 CDP 附加并求值 ----------
const evalIn = async (target, expression) => {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  return new Promise((resolve, reject) => {
    let id = 0
    const timer = setTimeout(() => { try { ws.close() } catch {} ; reject(new Error('CDP 超时')) }, 20000)
    ws.addEventListener('open', () => {
      id += 1
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id === id) {
        clearTimeout(timer)
        try { ws.close() } catch {}
        if (m.error) reject(new Error(JSON.stringify(m.error)))
        else resolve(m.result?.result?.value)
      }
    })
    ws.addEventListener('error', (e) => { clearTimeout(timer); reject(e) })
  })
}

try {
  const t = targets[0]
  const shape = await evalIn(t, `(() => {
    const has = (k) => typeof window[k] !== 'undefined'
    return {
      api: has('api'),
      invoke: has('api') && typeof window.api.invoke === 'function',
      on: has('api') && typeof window.api.on === 'function',
      hasRequire: typeof require !== 'undefined',
      hasProcess: typeof process !== 'undefined',
      nodeVersion: (typeof process !== 'undefined' && process.versions && process.versions.node) || null
    }
  })()`)
  console.log('  shape =', JSON.stringify(shape))
  ok('preload 注入 window.api', shape?.api === true)
  ok('api.invoke 可用', shape?.invoke === true)
  ok('api.on 可用', shape?.on === true)
  ok('渲染层无 require 泄漏', shape?.hasRequire === false)

  // ★ IPC 往返：调用一个真实存在的通道，期望拿到主进程返回的数据
  const settings = await evalIn(t, `window.api.invoke('settings:get').then(v => ({ ok: true, has: !!v })).catch(e => ({ ok: false, err: String(e) }))`)
  console.log('  settings:get =', JSON.stringify(settings))
  ok('IPC 往返成功（settings:get 有真实响应）', settings?.ok === true)

  // ★ sandbox 判据：渲染层 require 不可用（sandbox:true 的可观察差异）
  const sb = await evalIn(t, `(() => {
    let fsWorks = false
    try { require('fs'); fsWorks = true } catch (e) { fsWorks = false }
    return { fsWorks }
  })()`)
  console.log('  sandbox =', JSON.stringify(sb))
  ok('sandbox 生效（渲染层 require 被拒）', sb?.fsWorks === false)
} catch (e) {
  ok('CDP 附加与求值', false, e.message)
} finally {
  child.kill()
}

console.log(failed === 0 ? '\n[probe-installed-e2e] ✅ 全部通过' : `\n[probe-installed-e2e] ❌ ${failed} 项失败`)
process.exit(failed === 0 ? 0 : 2)
