/**
 * 倒计日 remain === 0 「今日」文案 · 溢出实测探针（headless Edge + CDP）
 * ============================================================================
 * 目的：「今日」是两个汉字而非数字，被塞进 .wg-cd-stack .dn .n 这个按
 *      --fs-2xl(28px) 排版的「焦点数字位」。必须实测它会不会撑破 320px 窗口
 *      或被裁剪 —— 静态读 CSS 只能推测，Blink 实测才是数。
 *
 * 为什么用 Edge 而不是 Electron：本机 Electron 渲染进程在沙箱必崩
 *      （RENDER_GONE reason:crashed）。Edge 与 Electron 同为 Blink，
 *      排版/换行/ellipsis 行为一致，足以回答「会不会溢出」这个问题。
 *
 * 为什么不用 dist/widget.html 直接跑：挂件数据全靠 IPC 注入，浏览器里
 *      window.api 不存在，组件根本进不到渲染分支。故此处**照抄 widget.tsx
 *      折叠态/模块2 的真实 DOM 结构**，但挂**真实构建产物 CSS**
 *      （dist/assets/widget-*.css + v3-*.css），保证量的是真排版。
 *
 * 用法：
 *   node scripts/probe-countdown-today.cjs
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist', 'assets')
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9455
const USER_DATA = path.join(ROOT, '.probe-edge-today')

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * 在 dist/assets 里按前缀找**最新**的那个文件（vite 产物带 hash）。
 *
 * ★ 必须按 mtime 取最新，不能按 readdir 顺序取第一个 ━━━━━━━━━━━━━━━━━━━━━━━
 *   上一版用 `.find()` 取 readdir 顺序的首个匹配，而 `vite build --emptyOutDir false`
 *   **不清空 dist**，于是旧 hash 的 css 会留在目录里。结果探针加载了上一轮的旧样式，
 *   量出「font-size 还是 16px」这种与源码矛盾的假数据 —— 而这类假数据最难被发现，
 *   因为它看起来完全合理。故此处显式按 mtime 降序取第一个，并在日志里打出文件名。
 *
 * PROBE_CSS 环境变量可强制指定 widget css（A/B 对照用）：把旧 hash 的文件名传进来，
 * 就能在**同一套测量代码**下对比改动前后的几何，避免「换了探针导致结论不可比」。
 */
function findAsset(prefix, ext) {
  const forced = process.env.PROBE_CSS
  if (forced && prefix === 'widget-') return forced
  const hits = fs
    .readdirSync(DIST)
    .filter((f) => f.startsWith(prefix) && f.endsWith(ext))
    .map((f) => ({ f, mtime: fs.statSync(path.join(DIST, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  if (hits.length === 0) throw new Error(`未找到 ${prefix}*.${ext}，请先构建 dist`)
  return hits[0].f
}

/** 轮询 CDP /json/list 直到出现目标页面 */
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
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      /* 还没起来，继续轮询 */
    }
    await sleep(200)
  }
  throw new Error('CDP 页面超时未就绪')
}

/** 极简 CDP 客户端（只用到 Runtime.evaluate） */
function connectCdp(wsUrl) {
  const url = new URL(wsUrl)
  const key = Buffer.from(
    Math.random().toString(36) + Math.random().toString(36)
  ).toString('base64')
  const crypto = require('node:crypto')
  const sock = new (require('node:net').Socket)()
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    let handshaked = false
    const pending = new Map()
    let seq = 0

    sock.connect({ host: url.hostname, port: Number(url.port) }, () => {
      sock.write(
        `GET ${url.pathname}${url.search} HTTP/1.1\r\n` +
          `Host: ${url.host}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      )
    })
    sock.on('error', reject)

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (!handshaked) {
        const i = buf.indexOf('\r\n\r\n')
        if (i < 0) return
        buf = buf.subarray(i + 4)
        handshaked = true
        resolve(api)
      }
      // 解帧（客户端→服务端必须掩码；服务端帧不掩码）
      for (;;) {
        if (buf.length < 2) return
        let off = 2
        let len = buf[1] & 0x7f
        if (len === 126) {
          if (buf.length < 4) return
          len = buf.readUInt16BE(2)
          off = 4
        } else if (len === 127) {
          if (buf.length < 10) return
          len = Number(buf.readBigUInt64BE(2))
          off = 10
        }
        if (buf.length < off + len) return
        const payload = buf.subarray(off, off + len).toString('utf8')
        buf = buf.subarray(off + len)
        try {
          const msg = JSON.parse(payload)
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg)
            pending.delete(msg.id)
          }
        } catch {
          /* 非 JSON（事件帧）忽略 */
        }
      }
    })

    const api = {
      send(method, params) {
        // 移植自 probe-focus-card.cjs:235-285 的 attempt(triesLeft) 成熟范本：
        // 单次 8s 超时 + 最多 2 次重试（CDP 命令幂等，每次重试换新 id 重发），
        // pending 按 id 分发，超时后先从 pending 删除再决定重发或 reject。
        // 修复前 send() 返回的 promise 永不 reject、无重试 —— 单个 CDP 响应帧
        // 丢失就会让整轮探针永久挂死。本文件无 log helper，保持安静不逐帧打印。
        const attempt = (triesLeft) => {
          const id = ++seq
          const json = JSON.stringify({ id, method, params: params || {} })
          const data = Buffer.from(json, 'utf8')
          const mask = crypto.randomBytes(4)
          const masked = Buffer.alloc(data.length)
          for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4]
          let header
          if (data.length < 126) {
            header = Buffer.from([0x81, 0x80 | data.length])
          } else if (data.length < 65536) {
            header = Buffer.alloc(4)
            header[0] = 0x81
            header[1] = 0xfe
            header.writeUInt16BE(data.length, 2)
          } else {
            header = Buffer.alloc(10)
            header[0] = 0x81
            header[1] = 0xff
            header.writeBigUInt64BE(BigInt(data.length), 2)
          }
          sock.write(Buffer.concat([header, mask, masked]))
          return new Promise((res, rej) => {
            pending.set(id, res)
            // 单次 8s 超时：命令发了但永无回应时重发，而不是静默卡死
            setTimeout(() => {
              if (pending.has(id)) {
                pending.delete(id)
                if (triesLeft > 0) {
                  res(attempt(triesLeft - 1))
                } else {
                  rej(new Error(`CDP ${method} 3 次尝试均无回应`))
                }
              }
            }, 8000)
          })
        }
        return attempt(2)
      },
      close() {
        sock.destroy()
      }
    }
  })
}

async function main() {
  const widgetCss = findAsset('widget-', '.css')
  const v3Css = findAsset('v3-', '.css')

  const css = ['widget-', 'v3-']
    .map((p) => fs.readFileSync(path.join(DIST, p === 'widget-' ? widgetCss : v3Css), 'utf8'))
    .join('\n')

  /** ★ 防假数据自检：确认加载的 css 里确实是本轮改动后的值。
   *   上一轮踩过的坑：--emptyOutDir false 不清 dist，readdir 顺序取到旧 hash 的
   *   样式表，量出与源码矛盾的结论。这里在跑断言前先验货，不一致直接抛错，
   *   绝不带着可疑数据往下算。
   *   ⚠️ PROBE_CSS 显式指定时（A/B 对照旧产物）跳过这三条强制断言，
   *      否则拿旧 css 做对照会被自己的护栏拦死。 */
  const abMode = Boolean(process.env.PROBE_CSS)
  const expectFsXl = css.includes('--fs-xl')
  const dayBRule = css.match(/\.wg-day \.d b\{[^}]*\}/)?.[0] ?? '(未找到 .wg-day .d b 规则)'
  const dayNRule = css.match(/\.wg-day \.n\{[^}]*\}/)?.[0] ?? '(未找到 .wg-day .n 规则)'
  console.log(`=== 加载的样式表：${widgetCss} + ${v3Css}${abMode ? '（A/B 对照模式：跳过产物自检）' : ''} ===`)
  console.log(`  .wg-day .d b → ${dayBRule}`)
  console.log(`  .wg-day .n  → ${dayNRule}`)
  console.log(`  含 --fs-xl 令牌：${expectFsXl ? '是' : '否'}`)
  if (abMode) {
    console.log('  ⚠️ A/B 对照模式：以下数字对应**旧产物**，仅用于判断某现象是否本轮引入')
  } else {
    if (!expectFsXl) {
      throw new Error(
        '加载的 widget css 不含 --fs-xl —— 极可能又取到了旧 hash 的样式表，中止以免产出假数据'
      )
    }
    if (!dayBRule.includes('var(--fs-xl)')) {
      throw new Error(`.wg-day .d b 未使用 --fs-xl（实为 ${dayBRule}）—— 加载的不是本轮产物，中止`)
    }
    if (!/text-overflow:\s*ellipsis/.test(dayNRule)) {
      throw new Error(`.wg-day .n 未含 ellipsis 三件套（实为 ${dayNRule}）—— 加载的不是本轮产物，中止`)
    }
  }

  /**
   * 折叠态真实 DOM（照抄 widget.tsx:790-804）：
   *   .wg-root.wg-cb > .wg-collapsed > .wg-cd-stack(.up + .dn(.nm + .n + .u)) + button.wg-exp
   * 四组样本：remain=0（就是今天）、remain=5（对照组）、超长倒计日名（压力组）+ 其对照。
   * 窗口宽度按 CSS 注释「V4.2 起窗口宽度锁死 320」取 320。
   * ★ .wg-collapsed 是 height:56px; flex:none 定高 —— 折叠态窗口高与内容无关，
   *   故本轮只验宽度，不验高度。
   */
  const cases = [
    { key: 'today', name: '期末考试', num: '就是今天', unit: '' },
    { key: 'n5', name: '期末考试', num: '5', unit: '天' },
    { key: 'long', name: '全国大学生数学建模竞赛决赛', num: '就是今天', unit: '' },
    { key: 'long365', name: '全国大学生数学建模竞赛决赛', num: '365', unit: '天' }
  ]

  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><style>
* { margin:0; padding:0; box-sizing:border-box; }
html,body { width:320px; background:#fff; font-family:"Microsoft YaHei","PingFang SC",sans-serif; -webkit-user-select:none; overflow:hidden; }
#app { width:320px; }
${css}
</style></head><body><div id="app"></div></body></html>`

  const probeFile = path.join(ROOT, '.probe-today.html')
  fs.writeFileSync(probeFile, html, 'utf8')
  fs.rmSync(USER_DATA, { recursive: true, force: true })

  const child = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${USER_DATA}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--force-device-scale-factor=1',
      '--window-size=320,600',
      'about:blank'
    ],
    { stdio: 'ignore' }
  )

  let cdp = null
  try {
    const page = await waitForPage(20000)
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Page.navigate', { url: `file:///${probeFile.replace(/\\/g, '/')}` })
    await sleep(1200)

    const script = `
      (() => {
        const cases = ${JSON.stringify(cases)};
        const app = document.getElementById('app');
        const out = [];
        for (const c of cases) {
          app.innerHTML =
            '<div class="wg-root wg-cb" style="opacity:1">' +
              '<div class="wg-collapsed">' +
                '<div class="wg-cd-stack">' +
                  '<span class="up">今日无课 · 距离</span>' +
                  '<span class="dn">' +
                    '<span class="nm">' + c.name + '</span>' +
                    '<span class="n">' + c.num + '</span>' +
                    (c.unit ? '<span class="u">' + c.unit + '</span>' : '') +
                  '</span>' +
                '</div>' +
                '<button type="button" class="wg-exp" title="展开挂件" aria-label="展开挂件">展开<span class="wg-caret" aria-hidden="true">▾</span></button>' +
              '</div>' +
            '</div>';
          const root = app.querySelector('.wg-root');
          const stack = app.querySelector('.wg-cd-stack');
          const dn = app.querySelector('.dn');
          const nm = app.querySelector('.nm');
          const n = app.querySelector('.n');
          const u = app.querySelector('.u');
          const r = (e) => { const b = e.getBoundingClientRect(); return { w: +b.width.toFixed(2), h: +b.height.toFixed(2), right: +b.right.toFixed(2) }; };
          const cs = getComputedStyle(n);
          // 用 Range 量「今日」两字的真实墨水宽度（含字距，排除元素 padding）
          const rg = document.createRange();
          rg.selectNodeContents(n);
          const ink = rg.getBoundingClientRect();
          out.push({
            key: c.key, name: c.name, num: c.num, unit: c.unit,
            fontSize: cs.fontSize, fontWeight: cs.fontWeight, letterSpacing: cs.letterSpacing,
            nBox: r(n), inkW: +ink.width.toFixed(2), inkH: +ink.height.toFixed(2),
            nScrollW: n.scrollWidth, nClientW: n.clientWidth,
            nOverflowsSelf: n.scrollWidth > n.clientWidth,
            nmBox: r(nm), nmScrollW: nm.scrollWidth, nmClientW: nm.clientWidth,
            nmEllipsis: nm.scrollWidth > nm.clientWidth,
            // ★ 硬验收：.nm 被压缩后不得被压到 0 宽（0 宽 = 名称彻底消失）
            nmCollapsedToZero: nm.clientWidth <= 0,
            dnBox: r(dn), dnScrollW: dn.scrollWidth, dnClientW: dn.clientWidth,
            dnOverflows: dn.scrollWidth > dn.clientWidth,
            stackBox: r(stack), rootBox: r(root),
            rootScrollW: root.scrollWidth, rootClientW: root.clientWidth,
            uW: u ? r(u).w : 0,
            winW: window.innerWidth,
            // 关键判据：.n 右缘是否越过 .dn 右缘（越过即视觉溢出/被裁）
            nBeyondDn: +(r(n).right - r(dn).right).toFixed(2),
            nBeyondWin: +(r(n).right - window.innerWidth).toFixed(2)
          });
        }
        return JSON.stringify(out);
      })()
    `

    const res = await cdp.send('Runtime.evaluate', {
      expression: script,
      returnByValue: true
    })
    const rows = JSON.parse(res.result.result.value)

    console.log('=== 折叠态 .wg-cd-stack .dn .n 「就是今天」溢出实测（headless Edge / Blink，320px 窗口，DPR=1）===')
    for (const r of rows) {
      console.log(`\n[${r.key}] name=${r.name} num=${r.num} unit=${r.unit || '(空)'}`)
      console.log(`  .n  computed font-size=${r.fontSize} weight=${r.fontWeight} ls=${r.letterSpacing}`)
      console.log(`  .n  元素盒宽 = ${r.nBox.w}px（高 ${r.nBox.h}px）｜ Range 墨水宽 = ${r.inkW}px（高 ${r.inkH}px）`)
      console.log(`  .n  scrollWidth=${r.nScrollW} clientWidth=${r.nClientW} → 自身溢出=${r.nOverflowsSelf}`)
      console.log(`  .nm 盒宽 = ${r.nmBox.w}px ｜ scrollWidth=${r.nmScrollW} clientWidth=${r.nmClientW} → ellipsis=${r.nmEllipsis}｜压到0宽=${r.nmCollapsedToZero}`)
      console.log(`  .dn  盒宽 = ${r.dnBox.w}px ｜ scrollWidth=${r.dnScrollW} clientWidth=${r.dnClientW} → 溢出=${r.dnOverflows}`)
      console.log(`  .u  宽 = ${r.uW}px ｜ .wg-root clientWidth=${r.rootClientW} scrollWidth=${r.rootScrollW} ｜ 窗口 ${r.winW}px`)
      console.log(
        `  判据：.n 右缘 - .dn 右缘 = ${r.nBeyondDn}px（>0 即越过行盒）｜ .n 右缘 - 窗口右缘 = ${r.nBeyondWin}px（>0 即出血）`
      )
    }

    // ---------- 模块2 展开态 .wg-day ----------
    // 本轮两项验收：
    //   ① remain===0 与 remain>0 两态 .wg-day 盒高必须相等（窗口高由内容 autoFit
    //      贴合，不等就会在跨过 0 点时跳高）。两态都命中 .wg-day .d b，理论上同步。
    //   ② .wg-day .n 新增 ellipsis 三件套后，长倒计日名不得把 .n 顶出容器
    //      （.wg-day 是 space-between，flex 子项默认 min-width:auto 不收缩）。
    // 压力样本用 13 字超长名；窗口 320 但 .wg-bd 有左右 padding，故 .wg-day 盒宽 < 320。
    const dayScript = `
      (() => {
        const cases = [
          { key: 'today',  label: 'remain=0（就是今天）', name: '期末考试',               mode: 'today' },
          { key: 'n5',     label: 'remain>0（还有 N 天）', name: '期末考试',               mode: 'n' },
          { key: 'todayL', label: 'remain=0 + 13字超长名', name: '全国大学生数学建模竞赛决赛', mode: 'today' },
          { key: 'n5L',    label: 'remain>0 + 13字超长名', name: '全国大学生数学建模竞赛决赛', mode: 'n' },
          { key: 'todayXL', label: 'remain=0 + 22字超长名', name: '全国大学生数学建模竞赛决赛暨颁奖典礼', mode: 'today' },
          { key: 'n5XL',    label: 'remain>0 + 22字超长名', name: '全国大学生数学建模竞赛决赛暨颁奖典礼', mode: 'n' }
        ];
        const app = document.getElementById('app');
        const out = [];
        for (const c of cases) {
          const inner = c.mode === 'today' ? '<b>就是今天</b>' : '还有 <b>5</b> 天';
          app.innerHTML =
            '<div class="wg-root" style="opacity:1"><div class="wg-bd">' +
              '<div class="wg-day"><span class="n">' + c.name + '</span>' +
              '<span class="d">' + inner + '</span></div>' +
            '</div></div>';
          const box = app.querySelector('.wg-day');
          const n = app.querySelector('.wg-day .n');
          const d = app.querySelector('.wg-day .d');
          const b = d.querySelector('b');
          const r = (e) => { const bb = e.getBoundingClientRect(); return { w:+bb.width.toFixed(2), h:+bb.height.toFixed(2), right:+bb.right.toFixed(2) }; };
          out.push({
            key: c.key, label: c.label, name: c.name, text: d.textContent.trim(),
            dayH: r(box).h, dayBoxW: r(box).w,
            dayScrollW: box.scrollWidth, dayClientW: box.clientWidth,
            dayOverflows: box.scrollWidth > box.clientWidth,
            nameW: r(n).w, nameScrollW: n.scrollWidth, nameClientW: n.clientWidth,
            nameEllipsis: n.scrollWidth > n.clientWidth,
            nameCollapsedToZero: n.clientWidth <= 0,
            nameRight: r(n).right,
            dW: r(d).w, dRight: r(d).right, winW: window.innerWidth,
            dBeyondDay: +(r(d).right - r(box).right).toFixed(2),
            dBeyondWin: +(r(d).right - window.innerWidth).toFixed(2),
            bW: b ? r(b).w : 0, bFS: b ? getComputedStyle(b).fontSize : '(无 b)'
          });
        }
        return JSON.stringify(out);
      })()
    `
    const res2 = await cdp.send('Runtime.evaluate', {
      expression: dayScript,
      returnByValue: true
    })
    const dayRows = JSON.parse(res2.result.result.value)
    console.log('\n=== 展开态 .wg-day 模块2 实测（两态盒高相等性 + .n ellipsis）===')
    for (const r of dayRows) {
      console.log(`\n[${r.key}] ${r.label}  文案=「${r.text}」`)
      console.log(`  .wg-day 盒宽 = ${r.dayBoxW}px，**盒高 = ${r.dayH}px** ｜ scrollWidth=${r.dayScrollW} clientWidth=${r.dayClientW} → 溢出=${r.dayOverflows}`)
      console.log(`  .wg-day .n 宽 = ${r.nameW}px ｜ scrollWidth=${r.nameScrollW} clientWidth=${r.nameClientW} → ellipsis=${r.nameEllipsis}｜压到0宽=${r.nameCollapsedToZero}`)
      console.log(`  .wg-day .d 宽 = ${r.dW}px（右缘 ${r.dRight}px）｜ 内含 <b> 宽 = ${r.bW}px @ ${r.bFS}`)
      console.log(`  判据：.d 右缘 - .wg-day 右缘 = ${r.dBeyondDay}px ｜ .d 右缘 - 窗口右缘 = ${r.dBeyondWin}px（>0 即出血）`)
    }
    // 验收①：同名义下两态盒高必须相等
    console.log('\n--- 验收①：remain===0 vs remain>0 盒高是否相等 ---')
    for (const suffix of ['', 'L', 'XL']) {
      const t = dayRows.find((r) => r.key === 'today' + suffix)
      const n = dayRows.find((r) => r.key === 'n5' + suffix)
      if (!t || !n) continue
      const ok = t.dayH === n.dayH
      console.log(
        `  ${t.name}：remain=0 → ${t.dayH}px ｜ remain>0 → ${n.dayH}px → ${
          ok ? '✓ 相等' : '✗ 不等（差 ' + (t.dayH - n.dayH).toFixed(2) + 'px）'
        }`
      )
    }
    // 验收②：.n 不得顶出容器
    console.log('\n--- 验收②：.wg-day .n 是否顶出容器 ---')
    for (const r of dayRows) {
      const ok = r.dBeyondDay <= 0 && !r.nameCollapsedToZero && !r.dayOverflows
      console.log(
        `  ${r.label}：.d 右缘越界=${r.dBeyondDay}px，.n 压到0宽=${r.nameCollapsedToZero}，.wg-day 溢出=${r.dayOverflows} → ${ok ? '✓ 通过' : '✗ 未过'}`
      )
    }
  } finally {
    if (cdp) cdp.close()
    child.kill('SIGKILL')
    fs.rmSync(USER_DATA, { recursive: true, force: true })
    fs.rmSync(probeFile, { force: true })
  }
}

main().catch((e) => {
  console.error('PROBE_ERROR', e)
  process.exit(1)
})