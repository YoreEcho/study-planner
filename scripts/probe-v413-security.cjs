/**
 * V4.13 安全加固 · 真机取证探针
 * =============================================================
 * 为什么需要它：本轮四处修复全是**入口校验**（themeimg 白名单 / 导航护栏 /
 * periodTimes 归一化 / holiday 覆盖校验），静态护栏只能证明「代码还在」，
 * 证明不了「真机上确实拒了越权路径、也确实没挡掉合法图片」。
 * 后者恰恰是最容易出错的地方 —— 白名单写严一格，hero 背景与校徽就静默变空。
 *
 * 用法：
 *   node scripts/probe-v413-security.cjs
 *
 * 它会：
 *   ① 用一个**全新临时 userData** 起真实 Electron（不干扰用户数据）；
 *   ② 预置一张合法 PNG 进 <userData>/uni-images/ 作为「应当放行」的对照；
 *   ③ 经 CDP 在真实渲染进程里跑断言，打印 PASS/FAIL；
 *   ④ 落盘前先清理，结束时杀掉子进程。
 *
 * ⚠️ 必须用**全新** userData：否则会读到用户真实设置，结论不可复现。
 * ⚠️ 子进程不能 detach+unref：沙箱会回收它，探针会莫名连不上 CDP。
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9333
/** 1x1 透明 PNG（探针专用，仅用于验证「合法路径仍可加载」） */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64'
)

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`)
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** 轮询 CDP /json/list，直到出现目标页面 */
async function waitForPage(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const list = await new Promise((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port: PORT, path: '/json/list' }, (res) => {
            let body = ''
            res.on('data', (c) => (body += c))
            res.on('end', () => {
              try {
                resolve(JSON.parse(body))
              } catch (e) {
                reject(e)
              }
            })
          })
          .on('error', reject)
      })
      const pages = list.filter((t) => t.type === 'page' && /index\.html$/.test(t.url || ''))
      if (pages.length > 0) return pages[0]
    } catch {
      /* 端口还没起来，继续等 */
    }
    await sleep(400)
  }
  return null
}

/** 极简 CDP 客户端（Node 22 自带全局 WebSocket，无需第三方依赖） */
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    let msg
    try {
      msg = JSON.parse(ev.data)
    } catch {
      return
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve())
    ws.addEventListener('error', () => reject(new Error('websocket error')))
  })
  async function send(method, params) {
    await ready
    const id = ++seq
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params: params || {} }))
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id)
          reject(new Error('cdp timeout: ' + method))
        }
      }, 20000)
    })
  }
  return { send, close: () => ws.close() }
}

async function evaluate(client, expression) {
  const r = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (r.exceptionDetails) {
    throw new Error('renderer threw: ' + JSON.stringify(r.exceptionDetails).slice(0, 300))
  }
  return r.result.value
}

async function main() {
  const userData = path.join(ROOT, '.probe-userdata')
  fs.rmSync(userData, { recursive: true, force: true })
  fs.mkdirSync(path.join(userData, 'uni-images'), { recursive: true })
  const legitImg = path.join(userData, 'uni-images', 'probe-emblem.png')
  fs.writeFileSync(legitImg, PNG_1X1)

  // 越权样本：一个一定存在、但绝不在 userData 内的系统文件
  const outside = 'C:\\Windows\\win.ini'
  const outsideExists = fs.existsSync(outside)

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE

  const child = spawn(
    ELECTRON,
    [
      '.',
      '--disable-gpu',
      '--disable-gpu-sandbox',
      '--disable-software-rasterizer',
      '--in-process-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${userData}`
    ],
    { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let childLog = ''
  child.stdout.on('data', (d) => (childLog += d.toString()))
  child.stderr.on('data', (d) => (childLog += d.toString()))

  const cleanup = () => {
    try {
      child.kill()
    } catch {
      /* 已经退了 */
    }
  }
  process.on('exit', cleanup)

  try {
    const target = await waitForPage(45000)
    if (!target) {
      check('渲染进程可被 CDP attach', false, '45s 内没等到 index.html 页面；日志尾部：' + childLog.slice(-400))
      return
    }
    check('渲染进程可被 CDP attach', true, target.url)

    const client = cdp(target.webSocketDebuggerUrl)
    await client.send('Runtime.enable')
    // 等 React 挂载完成（preload 在文档之初就绪，但 window.api 的调用方是 React）
    for (let i = 0; i < 40; i++) {
      const ready = await evaluate(client, 'document.readyState === "complete" && !!window.api')
      if (ready) break
      await sleep(300)
    }

    // ── ① 越权路径必须被拒（403 → <img> 走 onerror，naturalWidth 恒 0）──
    const bad = await evaluate(
      client,
      `(async () => {
        const src = 'themeimg://local?path=' + encodeURIComponent(${JSON.stringify(outside)})
        return await new Promise((res) => {
          const img = new Image()
          const t = setTimeout(() => res('timeout'), 5000)
          img.onload = () => { clearTimeout(t); res('loaded ' + img.naturalWidth + 'x' + img.naturalHeight) }
          img.onerror = () => { clearTimeout(t); res('error') }
          img.src = src
        })
      })()`
    )
    check(
      'themeimg 越权路径被拒（userData 之外）',
      bad === 'error',
      outsideExists ? `样本存在(${outside})，结果=${bad}` : `样本不存在，结果=${bad}（无区分度，需换样本）`
    )

    // ── ② 合法路径必须仍能加载（白名单没有写严一格）──
    const good = await evaluate(
      client,
      `(async () => {
        const src = 'themeimg://local?path=' + encodeURIComponent(${JSON.stringify(legitImg)})
        return await new Promise((res) => {
          const img = new Image()
          const t = setTimeout(() => res('timeout'), 5000)
          img.onload = () => { clearTimeout(t); res('loaded ' + img.naturalWidth + 'x' + img.naturalHeight) }
          img.onerror = () => { clearTimeout(t); res('error') }
          img.src = src
        })
      })()`
    )
    check('themeimg 合法路径仍可加载（userData 内）', good === 'loaded 1x1', '结果=' + good)

    // ── ③ window.open 必须被 deny（否则会得到带 preload 的可导航新窗）──
    // ⚠️ 目标数必须由**探针侧**数，不能由渲染层 fetch CDP：页面 CSP 是
    //   default-src 'self'，渲染层连 127.0.0.1 都被拦（首版就撞在这）。
    const listTargets = async () =>
      new Promise((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port: PORT, path: '/json/list' }, (res) => {
            let body = ''
            res.on('data', (c) => (body += c))
            res.on('end', () => {
              try {
                resolve(JSON.parse(body))
              } catch (e) {
                reject(e)
              }
            })
          })
          .on('error', reject)
      })
    const before = (await listTargets()).length
    const openRet = await evaluate(
      client,
      `(async () => {
        try {
          const w = window.open('https://example.com', '_blank')
          return { isNull: w === null || w === undefined, closed: w ? w.closed : null }
        } catch (e) { return { threw: String(e) } }
      })()`
    )
    await sleep(1200)
    const after = (await listTargets()).length
    check(
      'window.open 被 setWindowOpenHandler 拒绝',
      openRet && openRet.isNull === true && after === before,
      JSON.stringify({ openRet, before, after })
    )

    // ── ④ settings:set 的 periodTimes 必须被归一化 ──
    const pt = await evaluate(
      client,
      `(async () => {
        try {
          const r = await window.api.invoke('settings:set', { periodTimes: [null, { foo: 1 }, 'x'] })
          const ok = Array.isArray(r.periodTimes) && r.periodTimes.length > 0 &&
                     r.periodTimes.every(p => p && typeof p.start === 'string' && typeof p.end === 'string')
          return { ok, len: r.periodTimes.length, sample: JSON.stringify(r.periodTimes[0]) }
        } catch (e) { return { threw: String(e) } }
      })()`
    )
    check('settings:set 归一化 periodTimes（脏元素不落盘）', pt && pt.ok === true, JSON.stringify(pt))

    // ── ⑤ holiday:setOverride 必须校验 kind / asWeekday ──
    const hk = await evaluate(
      client,
      `(async () => {
        const out = {}
        for (const [k, v] of [['kind', { date: '2026-10-01', kind: 'evil' }],
                              ['asWeekday', { date: '2026-10-02', kind: 'workday', asWeekday: 9 }],
                              ['name', { date: '2026-10-03', kind: 'holiday', name: 'x'.repeat(80) }]]) {
          try { await window.api.invoke('holiday:setOverride', v); out[k] = 'ACCEPTED(漏放)' }
          catch (e) { out[k] = String(e).slice(0, 40) }
        }
        return out
      })()`
    )
    check(
      'holiday:setOverride 拒绝非法 kind / asWeekday / name',
      hk && Object.values(hk).every((v) => v !== 'ACCEPTED(漏放)'),
      JSON.stringify(hk)
    )

    // ── ⑥ 落盘的 settings.json 不得含脏 periodTimes ──
    const settingsPath = path.join(userData, 'data', 'settings.json')
    if (fs.existsSync(settingsPath)) {
      const s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
      const clean = Array.isArray(s.periodTimes) && s.periodTimes.every((p) => p && typeof p.start === 'string')
      check('磁盘 settings.json 的 periodTimes 是干净的', clean, 'len=' + (s.periodTimes || []).length)
    } else {
      check('磁盘 settings.json 的 periodTimes 是干净的', false, '文件不存在（handler 可能没跑）')
    }

    // ── ⑦ 挂件窗口仍能正常起来（导航护栏不能把 widget.html 也挡了）──
    //   will-navigate 只在「已加载完成后的再次导航」时触发，理论上不影响首屏；
    //   但这是本轮唯一一处**同时作用于三个窗口**的改动，按「门禁全绿≠功能可用」
    //   的纪律，必须真机确认挂件渲染层真的挂起来了。
    const shown = await evaluate(
      client,
      `(async () => {
        try { await window.api.invoke('widget:show'); return { ok: true } }
        catch (e) { return { threw: String(e) } }
      })()`
    )
    let widgetTarget = null
    for (let i = 0; i < 30; i++) {
      await sleep(300)
      const list = await listTargets()
      widgetTarget = list.find((t) => t.type === 'page' && /widget\.html$/.test(t.url || '')) || null
      if (widgetTarget) break
    }
    if (!widgetTarget) {
      check('挂件窗口渲染层正常挂载', false, 'widget:show 后 9s 内没出现 widget.html 目标；' + JSON.stringify(shown))
    } else {
      const wc = cdp(widgetTarget.webSocketDebuggerUrl)
      await wc.send('Runtime.enable')
      let mounted = ''
      for (let i = 0; i < 30; i++) {
        mounted = await evaluate(wc, 'document.readyState === "complete" && !!window.api && !!document.querySelector(".wg-root")')
        if (mounted) break
        await sleep(300)
      }
      check('挂件窗口渲染层正常挂载（.wg-root 已渲染 + window.api 就绪）', mounted === true, 'url=' + widgetTarget.url)
      wc.close()
    }

    client.close()
  } finally {
    cleanup()
    await sleep(300)
    try {
      fs.rmSync(userData, { recursive: true, force: true })
    } catch {
      /* 清理失败不影响结论 */
    }
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n==== ${results.length - failed.length}/${results.length} 通过 ====`)
  if (failed.length > 0) process.exitCode = 1
}

main().catch((e) => {
  console.error('probe crashed:', e)
  process.exitCode = 1
})
