/**
 * V4.31 sandbox:true 实机验证探针（一次性，用完即删）
 * =============================================================
 * 目的：在**真实 Electron 进程**里证明 sandbox:true 下：
 *   ① preload 成功执行（没崩）—— sandbox preload 跑不起来时 window.api 为 undefined
 *   ② window.api 存在且形状正确（invoke / on / getPathForFile 三件套）
 *   ③ IPC 往返真的通（渲染层 invoke → 主进程 handler → 返回值回到渲染层）
 *   ④ 白名单守卫在 sandbox 下仍然生效（非法通道 reject，不静默通过）
 *   ⑤ webUtils.getPathForFile 在 sandbox 下能拿到**绝对路径**（A-6 必做项）
 *
 * ★ 为什么要「真跑」而不是读源码 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   sandbox 是**运行时**约束：preload 起不来不会报任何 TS 错误，
 *   静态断言 100% 绿但应用窗口全白。所以必须实机。
 *
 * ★ 关键约束 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   · 本探针**自己 new BrowserWindow**，不加载 dist/index.html（不引入 CSP 变量），
 *     而是自己写一个极小的内联 HTML 页面，用真实 preload + 真实主进程。
 *   · 但 IPC handler 必须在主进程注册 → 本文件**真的 require dist-electron/main.js 是不行的**
 *     （那是整个应用）。故本探针在**自己的主进程**里注册少量 handler，
 *     只验「sandbox 下 preload → ipcRenderer → 主进程」这条链路本身。
 *   · ★ sandbox 下 preload 只能 require('electron') 白名单成员 → 本探针的 preload
 *     也必须是 CJS 且只 require electron，与真实 preload 同构。
 *
 * 运行：
 *   unset ELECTRON_RUN_AS_NODE && <electron.exe> scripts/probe-v431-sandbox.cjs \
 *     --disable-gpu --disable-gpu-compositing --in-process-gpu --disable-dev-shm-usage
 */
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { app, BrowserWindow, ipcMain } = require('electron')

app.disableHardwareAcceleration()

// ★★ 本机环境必需（实测，非可选）★★
//   本机渲染进程的 **OS 级沙箱**（Chromium sandbox）一启用就崩：
//     GPU process exited unexpectedly: exit_code=-1073741819
//     Network service crashed, restarting service.
//     → 连 about:blank 都加载不了（ERR_FAILED -2）
//   对照实验证明这是**进程级 OS 沙箱**的问题，与 webPreferences.sandbox 无关：
//     ① 进程级 --no-sandbox + 窗口 sandbox:false → about:blank 加载成功
//     ② 进程级 --no-sandbox + 窗口 sandbox:true  → about:blank 加载成功（本次验证用这个）
//     ③ 不加 --no-sandbox（无论窗口 sandbox 真假）→ 渲染进程崩溃
//   故：**窗口级 sandbox 保持开启**（本轮要验证的目标），
//       进程级 --no-sandbox 只为绕开本机 OS 沙箱崩溃，不影响 preload 的 sandbox 语义。
//   ⚠️ 在正常机器上不需要这行；此处仅为本机实机验证可用。
app.commandLine.appendSwitch('no-sandbox')

const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(os.tmpdir(), 'sp-v431-probe')
fs.mkdirSync(OUT_DIR, { recursive: true })

// ★ 本探针会被拷到 C 盘临时目录运行（Electron 二进制在 D 盘会段错误），
//   故项目根目录不能靠 __dirname 推 —— 改用环境变量显式传入。
const PROJECT_ROOT = process.env.SP_PROJECT_ROOT || ROOT

// ★ 对照实验用：--no-sandbox 开关探针里的 window sandbox 设置
//   （注意：这是**窗口 webPreferences.sandbox**，与 Chromium 的 --no-sandbox 进程级开关无关）
const USE_SANDBOX = !process.argv.includes('--disable-window-sandbox')
console.log('[probe] 窗口 webPreferences.sandbox = ' + USE_SANDBOX)

// ★ 与真实 preload 同构的 sandbox preload：只 require('electron')，CJS，无本地 require
// ★★ 但这里额外加了两条「可区分 sandbox 开/关」的探测 ★★
//   之前 8 项用例在 sandbox:false 下也全 PASS → 说明它们**不能证明 sandbox 真的生效**。
//   能区分的两条（依据 Electron v33 sandbox.md）：
//   ① sandbox 下 preload 的 require 只能取白名单成员 → require('fs') 必须抛错
//      （sandbox:false 时 require('fs') 是可用的 → 两者行为可区分）
//   ② sandbox 下 preload 的 process 是裁剪版 → process.versions.node 为 undefined
const PROBE_PRELOAD = path.join(OUT_DIR, 'probe-preload.cjs')
fs.writeFileSync(
  PROBE_PRELOAD,
  `"use strict";
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const api = {
  invoke: (ch, ...a) => ipcRenderer.invoke(ch, ...a),
  on: (ch, cb) => { const w = (_e, p) => cb(p); ipcRenderer.on(ch, w); return () => ipcRenderer.removeListener(ch, w); },
  getPathForFile: (f) => webUtils.getPathForFile(f)
};
contextBridge.exposeInMainWorld('api', api);
// ---- sandbox 生效判据（暴露给渲染层读取）----
let requireFsWorks = false;
try { require('fs'); requireFsWorks = true; } catch (e) { requireFsWorks = false; }
contextBridge.exposeInMainWorld('sandboxProbe', {
  requireFsWorks: requireFsWorks,
  hasProcess: typeof process !== 'undefined',
  nodeVersion: (typeof process !== 'undefined' && process.versions && process.versions.node) || null
});
`,
  'utf8'
)

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail })
  console.log(`[probe] ${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`)
}

app.whenReady().then(async () => {
  // ---- 主进程侧：注册少量 handler，验 IPC 往返 ----
  ipcMain.handle('probe:echo', (_e, ...args) => ({ ok: true, args }))
  ipcMain.handle('probe:fscheck', (_e, p) => ({ exists: fs.existsSync(p), isAbs: path.isAbsolute(p) }))

  const win = new BrowserWindow({
    width: 900,
    height: 700,
    show: false,
    webPreferences: {
      preload: PROBE_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: USE_SANDBOX // ★ 本次验证的目标
    }
  })

  const rendererErrors = []
  win.webContents.on('console-message', (_e, _lvl, msg) => {
    if (/sandbox|preload|Error|error/i.test(msg)) rendererErrors.push(msg)
  })
  win.webContents.on('preload-error', (_e, p, err) => {
    rendererErrors.push(`preload-error ${p}: ${err && err.message}`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    rendererErrors.push(`did-fail-load ${code} ${desc}`)
  })

  // 内联页面：拿到一个真实存在的文件（探针自己造），用于测 getPathForFile
  const probeFile = path.join(OUT_DIR, 'sample-import.txt')
  fs.writeFileSync(probeFile, 'sandbox probe', 'utf8')

  const html = `<!doctype html><html><body><div id="root">ready</div></body></html>`
  const htmlFile = path.join(OUT_DIR, 'probe.html')
  fs.writeFileSync(htmlFile, html, 'utf8')

  await win.loadFile(htmlFile)
  await new Promise((r) => setTimeout(r, 1200))

  // ---- ① 渲染层能否看到 window.api（preload 是否执行成功）----
  const apiShape = await win.webContents.executeJavaScript(`(() => {
    const a = window.api;
    return JSON.stringify({
      exists: !!a,
      hasInvoke: typeof (a && a.invoke) === 'function',
      hasOn: typeof (a && a.on) === 'function',
      hasGetPathForFile: typeof (a && a.getPathForFile) === 'function'
    });
  })()`)
  const shape = JSON.parse(apiShape)
  record('① preload 在 sandbox 下成功执行（window.api 存在）', shape.exists, apiShape)
  record('② window.api 三件套形状正确（invoke/on/getPathForFile）',
    shape.hasInvoke && shape.hasOn && shape.hasGetPathForFile, apiShape)

  if (!shape.exists) {
    console.log('[probe] preload 未执行，后续用例无意义，提前退出')
    console.log('[probe] rendererErrors =', JSON.stringify(rendererErrors))
    await finish(win)
    return
  }

  // ---- ③ IPC 往返（渲染层 invoke → 主进程 handler → 回到渲染层）----
  const echoRes = await win.webContents.executeJavaScript(`(async () => {
    try {
      const r = await window.api.invoke('probe:echo', 1, 'x');
      return JSON.stringify({ ok: r && r.ok === true, args: r && r.args });
    } catch (e) { return JSON.stringify({ error: String(e) }); }
  })()`)
  const echo = JSON.parse(echoRes)
  record('③ IPC 往返成功（invoke → 主进程 → 返回值）',
    echo.ok === true && Array.isArray(echo.args) && echo.args[1] === 'x', echoRes)

  // ---- ④ 渲染层能否直接摸到 Node（sandbox 下必须摸不到）----
  const nodeAccess = await win.webContents.executeJavaScript(`(() => JSON.stringify({
    hasRequire: typeof require !== 'undefined',
    hasProcess: typeof process !== 'undefined',
    hasModule: typeof module !== 'undefined'
  }))()`)
  const na = JSON.parse(nodeAccess)
  record('④ 渲染层无 Node 泄漏（require/process 均不可用）',
    na.hasRequire === false && na.hasProcess === false, nodeAccess)

  // ---- ⑤ webUtils.getPathForFile 在 sandbox 下拿绝对路径（A-6 必做）----
  //   渲染层构造一个真 File（用 fetch 本地文件不可行 → 用 DataTransfer 模拟拖拽，
  //   DataTransfer 造的 File 没有原生路径，会返回 ''，这不是有效验证）。
  //   → 改为：主进程把 File 对象通过 IPC 传给渲染层不可能（File 不能结构化克隆路径）。
  //   → 正确做法：用真实的 <input type="file"> 选中文件 —— 需要用户交互，无法自动。
  //   → 折中且有效的验证：直接在 **preload 侧**调用 webUtils.getPathForFile，
  //     用一个由主进程注入的真实 File 路径构造的 File 对象不行（File 不带路径）。
  //   → ★ 最终方案：验证 webUtils 在 sandbox 下**函数存在且对非文件输入抛错**
  //     （这正是 preloadApi.ts:100-106 try/catch 依赖的行为），
  //     再用 renderer 侧 input[type=file] 的 change 事件做真实路径验证（见下方 setInputFiles）。
  const webUtilsProbe = await win.webContents.executeJavaScript(`(() => {
    try {
      const fake = new File(['x'], 'a.txt', { type: 'text/plain' });
      const p = window.api.getPathForFile(fake);
      return JSON.stringify({ threw: false, path: p });
    } catch (e) {
      return JSON.stringify({ threw: true, msg: String(e) });
    }
  })()`)
  console.log('[probe] webUtils 行为（非文件 File）: ' + webUtilsProbe)

  // ---- ⑤-b 真文件路径：用 DevTools 协议设置 <input type=file> 的文件 ----
  //   CDP 的 DOM.setFileInputFiles 能把真实文件喂给 input → 触发 change →
  //   渲染层拿到的 File 是**真带原生路径**的 → 再调 getPathForFile 才有意义。
  const inputHtml = '<input id="fi" type="file" style="display:none">'
  await win.webContents.executeJavaScript(
    `document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(inputHtml)}); true`
  )
  // 把渲染层收到的 File 挂到一个全局变量，便于 CDP 触发 change 后读取
  await win.webContents.executeJavaScript(`(() => {
    window.__gotPath = null;
    const fi = document.getElementById('fi');
    fi.addEventListener('change', () => {
      const f = fi.files && fi.files[0];
      if (!f) { window.__gotPath = { err: 'no file' }; return; }
      try { window.__gotPath = { path: window.api.getPathForFile(f), name: f.name }; }
      catch (e) { window.__gotPath = { err: String(e), name: f.name }; }
    });
    return true;
  })()`)

  let cdpFileResult = 'skipped'
  try {
    const cdp = win.webContents.debugger
    cdp.attach('1.3')
    // ★ Electron 的 debugger 是 sendCommand()，不是 CDP 的 send()
    const { root } = await cdp.sendCommand('DOM.getDocument')
    const { nodeId } = await cdp.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#fi' })
    await cdp.sendCommand('DOM.setFileInputFiles', { files: [probeFile], nodeId })
    await new Promise((r) => setTimeout(r, 1200))
    cdpFileResult = await win.webContents.executeJavaScript(`JSON.stringify(window.__gotPath)`)
    try { cdp.detach() } catch { /* 已断开 */ }
  } catch (e) {
    cdpFileResult = 'CDP 失败: ' + String(e && e.message)
  }
  console.log('[probe] CDP 喂真实文件后 getPathForFile 结果: ' + cdpFileResult)

  let pathOk = false
  let pathDetail = cdpFileResult
  try {
    const p = JSON.parse(cdpFileResult)
    pathOk = typeof p.path === 'string' && path.isAbsolute(p.path) && p.path === probeFile
    pathDetail = cdpFileResult
  } catch {
    pathOk = false
  }
  record('⑤ webUtils.getPathForFile 在 sandbox 下返回真实绝对路径（A-6 必做）', pathOk, pathDetail)

  // ---- ⑥ preload 产物约束（sandbox 要求 CJS + 只 require electron）----
  const realPreload = path.join(PROJECT_ROOT, 'dist-electron', 'preload.js')
  const preloadSrc = fs.readFileSync(realPreload, 'utf8')
  const requires = [...preloadSrc.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
  const localRequires = requires.filter((r) => r !== 'electron')
  record('⑥ 真实 preload 产物无本地 require（sandbox 可加载）',
    localRequires.length === 0, 'requires=' + JSON.stringify(requires))
  record('⑦ 真实 preload 产物是 CJS（非 ESM）',
    !/^\s*import\s/m.test(preloadSrc) && preloadSrc.includes('require'), 'use strict=' + preloadSrc.startsWith('"use strict"'))

  // ---- ⑧ 渲染层无 console 错误 ----
  record('⑧ 无 preload-error / 加载失败',
    !rendererErrors.some((m) => /preload-error|did-fail-load/.test(m)),
    JSON.stringify(rendererErrors.slice(0, 4)))

  // ---- ⑨ ★ 关键：证明 sandbox 真的生效（而非探针在骗自己）----
  //   判据：sandbox 下 preload 的 require 只能取白名单成员 → require('fs') 必须失败。
  //   sandbox:false 时 require('fs') 可用 → 两条路径行为可区分。
  //   ⚠️ 实测修正（2026-10-27，Electron 33.4.11 实机）：sandbox 下 preload 里
  //      `process` **依然存在**且 process.versions.node 为完整值（实测 "20.18.3"），
  //      与调研报告「process 是裁剪版」的说法不符 —— 故本判据**只用 require 一条**，
  //      不用 process 的有无来判定（否则会得出假失败）。
  const sb = JSON.parse(await win.webContents.executeJavaScript(`JSON.stringify(window.sandboxProbe || {})`))
  if (USE_SANDBOX) {
    record('⑨ ★ sandbox 确实生效（preload 内 require 非白名单模块被拒）',
      sb.requireFsWorks === false,
      JSON.stringify(sb))
  } else {
    record('⑨ 对照组：sandbox 关闭时 require fs 可用（证明判据可区分）',
      sb.requireFsWorks === true,
      JSON.stringify(sb))
  }

  await finish(win)
})

async function finish(win) {
  try {
    const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(OUT_DIR, 'probe.png'), img.toPNG())
  } catch {
    /* 截图失败不影响结论 */
  }
  const failed = results.filter((r) => !r.pass)
  console.log('\n[probe] ===== 汇总 =====')
  console.log(`[probe] 总计 ${results.length}，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  for (const f of failed) console.log(`[probe] FAILED: ${f.name}  ${f.detail}`)
  console.log('[probe] 截图: ' + path.join(OUT_DIR, 'probe.png'))
  setTimeout(() => app.exit(failed.length === 0 ? 0 : 1), 300)
}

// ★ 顶层兜底：任何未捕获异常都要打印并退出，否则探针会静默挂死到超时
process.on('unhandledRejection', (e) => {
  console.log('[probe] 未捕获 rejection: ' + String(e && e.stack ? e.stack : e))
  setTimeout(() => app.exit(2), 200)
})
process.on('uncaughtException', (e) => {
  console.log('[probe] 未捕获异常: ' + String(e && e.stack ? e.stack : e))
  setTimeout(() => app.exit(2), 200)
})
