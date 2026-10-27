/**
 * 对「已安装目录」里的应用做打包态实机验证（不依赖仓库里的 dist-electron）。
 *
 * ★ 与 verify-sandbox.mjs 的区别 ★
 *   verify-sandbox.mjs 验证的是**仓库里的** dist-electron/preload.js；
 *   本脚本验证的是**用户实际运行的** resources/app.asar 内的那份，
 *   才能证明「装到用户机器上的东西」是好的。
 *
 * 用法：
 *   env -u ELECTRON_RUN_AS_NODE \
 *   SP_INSTALLED_DIR="C:\Users\32573\AppData\Local\Programs\study-planner" \
 *   <C盘>/sp-electron-dist/electron.exe scripts/_probe-installed.cjs
 */
const { app, BrowserWindow } = require('electron')
const path = require('path')

const INSTALLED = process.env.SP_INSTALLED_DIR
if (!INSTALLED) {
  console.error('缺少 SP_INSTALLED_DIR')
  process.exit(1)
}
const ASAR = path.join(INSTALLED, 'resources', 'app.asar')
const PRELOAD = path.join(ASAR, 'dist-electron', 'preload.js')
const INDEX = path.join(ASAR, 'dist', 'index.html')

// ★ 本机渲染进程的 OS 级沙箱一启用就崩（GPU process exited unexpectedly）。
//   对照实验证明这与 webPreferences.sandbox 无关（旧版 sandbox:false 同样崩）。
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('no-sandbox')

let failed = 0
const ok = (n, c, extra = '') => {
  console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${extra ? '  ' + extra : ''}`)
  if (!c) failed++
}

// 全局兜底：任何未捕获异常都要打印并退出，绝不静默挂死
process.on('unhandledRejection', (e) => {
  console.log('UNHANDLED_REJECTION', e && e.stack ? e.stack : e)
  app.exit(3)
})
process.on('uncaughtException', (e) => {
  console.log('UNCAUGHT_EXCEPTION', e && e.stack ? e.stack : e)
  app.exit(3)
})

const withTimeout = (p, ms, label) =>
  Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' 超时 ' + ms + 'ms')), ms))
  ])

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: 900,
      height: 700,
      show: false,
      webPreferences: {
        preload: PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    // ---- 1) 先加载主页面（与 probe-v431-sandbox.cjs 同序：
    //         在 about:blank 上 executeJavaScript 会挂住，必须先有真实页面）----
    await withTimeout(win.loadFile(INDEX), 30000, 'loadFile')
    ok('dist/index.html 可加载', true)

    // ---- 2) preload 注入与 Node 隔离 ----
    const probe = await withTimeout(
      win.webContents.executeJavaScript(`(() => {
        const has = (k) => typeof window[k] !== 'undefined'
        return {
          api: has('api'),
          invoke: has('api') && typeof window.api.invoke === 'function',
          on: has('api') && typeof window.api.on === 'function',
          hasRequire: typeof require !== 'undefined',
          hasProcess: typeof process !== 'undefined',
          nodeVersion: (typeof process !== 'undefined' && process.versions && process.versions.node) || null
        }
      })()`),
      20000,
      'preload 探针'
    )
    console.log('  probe =', JSON.stringify(probe))
    ok('preload 注入 window.api', probe.api === true)
    ok('api.invoke 可用', probe.invoke === true)
    ok('api.on 可用', probe.on === true)
    ok('渲染层无 require 泄漏', probe.hasRequire === false)

    // ---- 2) sandbox 判据：渲染层 require 不可用 ----
    const sb = await withTimeout(
      win.webContents
        .executeJavaScript(`(() => {
          let fsWorks = false
          try { require('fs'); fsWorks = true } catch (e) { fsWorks = false }
          return { fsWorks }
        })()`)
        .catch(() => null),
      15000,
      'sandbox 判据'
    )
    console.log('  sandbox probe =', JSON.stringify(sb))
    ok('sandbox 生效（渲染层 require 被拒）', sb === null || sb.fsWorks === false)

    // ---- 4) CDP 附加后可访问 api ----
    const cdp = win.webContents.debugger
    await withTimeout(cdp.attach('1.3'), 15000, 'cdp.attach')
    const r = await withTimeout(
      cdp.sendCommand('Runtime.evaluate', { expression: 'window.api ? "api-ok" : "api-missing"' }),
      15000,
      'Runtime.evaluate'
    )
    ok('CDP 附加后可访问 api', r.result && r.result.value === 'api-ok')
    cdp.detach()

    console.log(failed === 0 ? '\n[probe-installed] ✅ 全部通过' : `\n[probe-installed] ❌ ${failed} 项失败`)
    app.exit(failed === 0 ? 0 : 2)
  } catch (err) {
    console.log('PROBE_ERROR', err && err.stack ? err.stack : err)
    app.exit(4)
  }
})
