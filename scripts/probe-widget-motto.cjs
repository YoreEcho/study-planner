/**
 * 挂件激励语「为了没有泪水的明天」艺术字几何实测探针（headless Edge + CDP）
 * ============================================================================
 * 目的：实测 V4.20 新增的 .wg-motto（楷体 + 品牌渐变字）在两个状态下的**真实
 * 几何**，回答四个只能实测、不能看注释的问题：
 *      ① 单行不换行：320px 宽下 9 个汉字是否一行装下（Range 墨迹只有一个
 *         行盒 rect），且不触发 overflow 裁切（scrollWidth ≤ clientWidth）；
 *      ② 折叠态三带不重叠、总高恰为 WIDGET_COLLAPSED_H(94)：
 *         语境带 .wg-ctx-band 28px + 信息带 .wg-info-band 36px
 *         + 激励语带 .wg-motto 30px = 94，与常量严格相等
 *         （常态窗口高由常量决定；矮 1px 都会被 .wg-root 的
 *         overflow:hidden 静默裁掉激励语带 —— V4.21 起主进程虽有一道
 *         「撑高自愈」兜底，但兜底只在渲染层上报后才生效，不能当依赖）；
 *         .wg-motto-rule 是 3px 全宽渐变线（--grad-motto 五段流光）、**零布局高度**，不参与求和；
 *      ③ 展开态条带位置：夹在 .wg-bd 与 .wg-ft 之间，不与任一重叠，
 *         底栏仍是最后一个子元素且贴在根容器底部；总高不超 WIDGET_MAX_H(490)；
 *      ④ 艺术字真的生效：解析出的平台字体命中楷体族（KaiTi/STKaiti/楷体…），
 *         computed style 里 background-clip:text + 透明填充 + 品牌渐变
 *         （--brand-deep/--brand/--brand-2 既有令牌，不新增色值）都在。
 *
 * 阴性对照（A/B，环境变量 MOTTO=0）：渲染**不带**激励语的骨架（V4.25 之前的
 * 形态），验证「高度差恰为激励语带行高」——折叠 94−64=30、展开 total−30。
 * 没有这一组，前面的数字可能只是骨架自带的，证明不了激励语的贡献。
 *
 * ★★★★★ V4.21 血泪教训：本探针**只量 DOM**，不启主进程、不量真实窗口高度 ━━
 *   2026-10-21 用户实机反馈「折叠态激励语完全没有出现」。本探针当时**全绿**，
 *   因为它测的是「内容 74px 排得对不对」，而事故是「**窗口只有 56px**」——
 *   两者根本不在同一个维度，探针再准也看不见。
 *   事故根因：src/lib/widgetBounds.ts 已把 WIDGET_COLLAPSED_H 改成 74，
 *   但 dist-electron/main.js 还是旧产物，esbuild 把常量**内联**成字面量 56，
 *   主进程于是按 56 开窗；渲染层内容实为 74，多出的 18px 被 .wg-root 的
 *   overflow:hidden **静默裁掉** —— 不报错、不留痕。
 *   ★ 由此确立本探针的判据边界（别再越界解读它的结论）：
 *     - 本探针能证明：内容排版对不对（换行/裁切/重叠/字体/渐变）。
 *     - 本探针**不能**证明：实机上看得见（窗口有没有开够高）。
 *     - 因此「折叠态真实窗口高必须 ≥ DOM 实测总高」是一条**独立于本探针**的判据，
 *       由两道防线守住：① electron/main.ts 的 autoFit 折叠态自愈
 *       （窗口矮于内容就撑开，只增不减）；② scripts/check-build-geometry.mjs
 *       （源码常量与 esbuild 产物内联值不一致就让构建失败）。
 *   ★ 结论要连着这句一起读：「探针全绿」≠「实机可见」。
 *
 * 为什么用 Edge 而不是 Electron：本机 Electron 渲染进程必崩（RENDER_GONE，
 * 与 probe-focus-card.cjs 注释记载同根因）。Edge 与 Electron 同为 Blink，
 * 排版/换行/flex/盒模型行为一致，足以回答「会不会换行/裁切/重叠」。
 *
 * 骨架铁律（本项目铁律：骨架类名写错会量出假数据）：
 *      类名/嵌套逐字对齐真实源码 src/widget.tsx：
 *        · 折叠态：.wg-root.wg-cb > .wg-collapsed > .wg-ctx-band
 *          （.up + button.wg-exp[>span.wg-caret]）+ .wg-info-band（.nm+.n+.u）
 *          + .wg-motto-rule + .wg-motto[data-text]；
 *        · 展开态（空闲最重态，镜像 widget.tsx 常驻分支 + audit 脚本同款
 *          最重内容：两行标题 line-clamp:2 上限 + 倒计时行 + 轮盘 + 单按钮）：
 *          .wg-root > .wg-hd + .wg-bd（.wg-sched/.wg-day/
 *          .wg-label/.wg-focus/.wg-focus-btns；两处 .wg-divider 已随
 *          V4.25 删除）+ .wg-motto-rule + .wg-motto[data-text] + .wg-ft。
 *      React 不执行，但挂的 CSS 是**真实构建产物**（见下方验货断言），
 *      量的是真排版；内容取最重情形，因为要回答「最坏情况装不装得下」。
 *
 * 高度口径与 autoFit 完全同源：root 子元素高度之和 → Math.ceil
 * （src/widget.tsx:542-547 的 report()）。
 *
 * 用法：
 *   node scripts/probe-widget-motto.cjs                # 正常模式（带激励语）
 *   MOTTO=0 node scripts/probe-widget-motto.cjs        # 阴性对照（不带激励语）
 *   node 不在 PATH 时用绝对路径，例：
 *     C:/Users/32573/.workbuddy/binaries/node/versions/22.22.2-6/node.exe scripts/probe-widget-motto.cjs
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist', 'assets')
// Edge 定位方式与 scripts/probe-countdown-today.cjs / probe-focus-card.cjs 完全一致。
// 找不到会在 spawn 前由 fs.existsSync 检查并直接抛错 —— 不静默换方案。
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
// 避开范本探针的 9455 / 9466 与既有占用，防止并行跑时端口互撞
const PORT = 9340
// ★ 与 probe-focus-card.cjs 同款教训：user-data-dir 放系统临时目录、每次运行一个
//   全新目录、运行后**不删**（本机 safe-delete 护栏会拦 Edge profile 的批量删除；
//   复用 profile 会带上上一轮会话状态）。代价由使用者自行清理旧目录。
const USER_DATA = path.join(os.tmpdir(), 'probe-widget-motto-edge-' + Date.now())
const PROBE_HTML = path.join(ROOT, '.probe-widget-motto.html')

/** 激励语文案（硬编码于 src/widget.tsx 三处，本探针只读不写） */
const MOTTO = '为了没有泪水的明天'
/** 阴性对照开关：MOTTO=0 → 骨架不含 .wg-motto（V4.20 之前的形态） */
const AB_MODE = process.env.MOTTO === '0'

/**
 * 从 src/lib/widgetBounds.ts 读常量（单一事实源，探针不另抄字面量）。
 * 读不到直接抛错 —— 宁可中止也不带一个猜的值去断言。
 */
function readConst(name) {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'widgetBounds.ts'), 'utf8')
  const m = src.match(new RegExp('export const ' + name + ' = (\\d+)'))
  if (!m) throw new Error(`widgetBounds.ts 里读不到 ${name}`)
  return Number(m[1])
}
const COLLAPSED_H = readConst('WIDGET_COLLAPSED_H')
const MAX_H = readConst('WIDGET_MAX_H')
/**
 * 展开态总高必须给 WIDGET_MAX_H 留出的余量（px）。
 *
 * ★ 为什么不直接写死「总高 = 469」：469 是「当前骨架 + 当前激励语字号」的
 *   快照，内容自然长高/长矮都得回来改探针 —— 久而久之就没人改了。
 *   真正要守住的不变量是「离上限还有一截余量」，那个量与骨架无关。
 * ★ 为什么不能松成「≤ WIDGET_MAX_H 就算过」：撞上上限的那一刻，
 *   autoFit 会被 widgetMaxHeight 夹住，而被裁掉的正是底栏 —— 用户看到的是
 *   「按钮点不到」。留 15px 提前报警：涨到 475 就该有人回头看内容了。
 */
const EXPANDED_HEADROOM = 15

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** 逐点日志（带相对时间戳）：卡住时能看到最后停在哪一步 */
const T0 = Date.now()
function log(...a) {
  console.log(`[+${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a)
}

/**
 * 在 dist/assets 里按前缀找**最新**的那个文件（vite 产物带 hash）。
 * ★ 必须按 mtime 取最新：`vite build --emptyOutDir false` 不清空 dist，
 *   旧 hash 的 css 会留在目录里（本目录现在就躺着多代 v3 chunk）。
 *   按 readdir 顺序取会量出假数据，故显式按 mtime 降序取第一个。
 */
function findAsset(prefix, ext) {
  const hits = fs
    .readdirSync(DIST)
    .filter((f) => f.startsWith(prefix) && f.endsWith(ext))
    .map((f) => ({ f, mtime: fs.statSync(path.join(DIST, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  if (hits.length === 0) throw new Error(`未找到 ${prefix}*.${ext}，请先构建 dist（npm run build）`)
  return hits[0].f
}

/** 轮询 CDP /json/list 直到出现目标页面（范本同款，加每请求超时防静默挂起） */
async function waitForPage(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let attempt = 0
  while (Date.now() < deadline) {
    attempt++
    try {
      const list = await new Promise((resolve, reject) => {
        const req = http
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
        // 连上但不响应的 socket 会让 promise 永悬 —— 必须显式超时
        req.setTimeout(3000, () => req.destroy(new Error('http /json/list 3s 超时')))
        req.on('error', reject)
      })
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) {
        log('waitForPage：第', attempt, '次轮询命中目标页 →', page.url)
        return page
      }
    } catch (e) {
      if (attempt % 10 === 1) log(`waitForPage：第 ${attempt} 次轮询失败（${e.code || e.message}），继续`)
    }
    await sleep(200)
  }
  throw new Error('CDP 页面超时未就绪')
}

/** 极简 CDP 客户端（范本同款：握手 10s 超时、send 8s 超时 + 2 次重试） */
function connectCdp(wsUrl) {
  const url = new URL(wsUrl)
  const key = Buffer.from(Math.random().toString(36) + Math.random().toString(36)).toString('base64')
  const crypto = require('node:crypto')
  const sock = new (require('node:net').Socket)()
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    let handshaked = false
    const pending = new Map()
    let seq = 0
    const handshakeTimer = setTimeout(() => {
      sock.destroy()
      reject(new Error('CDP WebSocket 握手 10s 超时'))
    }, 10000)

    sock.connect({ host: url.hostname, port: Number(url.port) }, () => {
      sock.write(
        `GET ${url.pathname}${url.search} HTTP/1.1\r\n` +
          `Host: ${url.host}\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      )
    })
    sock.on('error', (e) => {
      clearTimeout(handshakeTimer)
      reject(e)
    })

    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      if (!handshaked) {
        const i = buf.indexOf('\r\n\r\n')
        if (i < 0) return
        buf = buf.subarray(i + 4)
        handshaked = true
        clearTimeout(handshakeTimer)
        log('connectCdp：WebSocket 握手完成')
        resolve(api)
      }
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
          len = Number(buf.readBigUInt64BE(8))
          off = 10
        }
        if (buf.length < off + len) return
        const payload = buf.subarray(off, off + len).toString('utf8')
        // ★ 范本踩过的致命坑：必须 subarray(off + len) 消费掉整帧，
        //   写成 (off, off+len) 会把 buf 污染成 payload 本身，后续帧全部错位。
        buf = buf.subarray(off + len)
        try {
          const msg = JSON.parse(payload)
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg)
            pending.delete(msg.id)
          }
        } catch (e) {
          log('  JSON 解析失败：', e.message)
        }
      }
    })

    const api = {
      send(method, params) {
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
            header.writeBigUInt64BE(BigInt(data.length), 8)
          }
          sock.write(Buffer.concat([header, mask, masked]))
          return new Promise((res, rej) => {
            pending.set(id, res)
            setTimeout(() => {
              if (pending.has(id)) {
                pending.delete(id)
                if (triesLeft > 0) {
                  log(`CDP #${id} ${method} 8s 无回应，重试（剩余 ${triesLeft} 次）`)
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
        clearTimeout(handshakeTimer)
        sock.destroy()
      }
    }
  })
}

/* ==================== 骨架 HTML（逐字镜像 src/widget.tsx） ==================== */

/**
 * 折叠态骨架（V4.25 三带）：.wg-root.wg-cb > .wg-collapsed >
 * [.wg-ctx-band（span.up + button.wg-exp）] + [.wg-info-band（.nm+.n+.u）]
 * + [.wg-motto-rule] + [.wg-motto[data-text]]。
 * 逐字镜像 widget.tsx 折叠态分支（V4.25 起 .wg-collapsed-top/.wg-cd-stack
 * 整组删除）：button.wg-exp 带 type/title/aria-label 与内嵌
 * span.wg-caret(▾)（静态 rotate(180deg)）；.wg-motto 带 data-text 且与文本
 * 内容一致（.wg-motto::before 光照叠层以 attr(data-text) 复现同一层文字）。
 * 内容取 schedule 信息源（mode 无后缀类，与 collapsedView 默认同形）。
 * withMotto=false 时只留语境带 + 信息带（V4.25 之前的形态，阴性对照用，
 * 实测 28+36=64px）。
 */
function collapsedSkeleton(withMotto) {
  return `<div class="wg-root wg-cb" id="root">
      <div class="wg-collapsed">
        <div class="wg-ctx-band">
          <span class="up">接下来 · 10:10-11:50 · DQ203</span>
          <button type="button" class="wg-exp" title="展开挂件" aria-label="展开挂件">展开<span class="wg-caret" aria-hidden="true">▾</span></button>
        </div>
        <div class="wg-info-band"><span class="nm">高等数学 A（二）</span><span class="n">48</span><span class="u">分钟</span></div>${withMotto ? `
        <div class="wg-motto-rule"></div>
        <div class="wg-motto" data-text="${MOTTO}">${MOTTO}</div>` : ''}
      </div>
    </div>`
}

/**
 * 展开态骨架（空闲最重态）：.wg-root > .wg-hd + .wg-bd + .wg-motto-rule
 * + .wg-motto + .wg-ft。
 *  .wg-bd 内容镜像 widget.tsx 常驻分支三模块全开的最重形态（与
 *  scripts/audit-widget-height.cjs 的 idle 同口径：两行标题 line-clamp:2 上限
 *  + .wg-cd-row 倒计时行 + 轮盘 + 单按钮）—— 审计要回答「最坏情况装不装得下」。
 *  .wg-hd / .wg-ft 的按钮逐字对齐真实 JSX（wg-icobtn / wg-ft quick / wg-ft open）。
 *  ★ V4.24：头部「折叠」按钮的字形包进 span.wg-caret（静态不转，与折叠态的
 *    rotate(180deg) 互为状态信号）—— 逐字对齐 widget.tsx。
 *  ★ V4.25 三处同步：
 *    ① 两处 .wg-divider 已随源码删除（视觉稿改进点⑦），不再渲染；
 *    ② .wg-next 是「白卡 + 1px --line 描边壳」（border-box 下描边不占布局高，
 *       真实 CSS 已提供，此处内联等效表达防产物缺规则时量错）；
 *       .wg-day 左侧 4px 品牌竖条由 .wg-day::before 绘制（CSS 伪元素写不进
 *       HTML，由下方验货正则证明产物里这条规则存在）；
 *    ③ 激励语带 = .wg-motto-rule（3px 渐变线，零布局高）+ .wg-motto[data-text]
 *       （V4.20 起常驻展开态就有，旧骨架漏渲染会少算 30px）。
 */
function expandedSkeleton(withMotto) {
  return `<div class="wg-root" id="root">
      <div class="wg-hd"><span class="wk">第 5 教学周 · 周一</span><span class="sp"></span><button type="button" class="wg-icobtn" title="折叠" aria-label="折叠挂件"><span class="wg-caret" aria-hidden="true">▾</span></button><button type="button" class="wg-icobtn" title="设置">⚙</button></div>
      <div class="wg-bd">
        <div class="wg-sched"><div class="wg-next" style="border:1px solid var(--line)">
          <div class="t">高等数学A(2)（重修）与线性代数B的联合辅导课</div>
          <div class="m">10:10-12:00 · DQ203 · 第1-2节</div>
          <div class="wg-cd-row"><span class="wg-cd-pre">还有</span><span class="wg-cd-num">25</span><span class="wg-cd-unit">分钟</span></div>
        </div></div>
        <div class="wg-day"><span class="n">四六级</span><span class="d">还有 <b>42</b> 天</span></div>
        <div>
          <div class="wg-label">专注时长 · 滚轮可调</div>
          <div class="wg-focus">
            <div class="wg-focus-mid">
              <div class="wg-wheel">
                <div class="wg-wheel-list">
                  <div class="wg-wheel-row">20</div>
                  <div class="wg-wheel-row sel"><span class="wg-wheel-band"></span><b class="wg-wheel-num">25</b></div>
                  <div class="wg-wheel-row">30</div>
                </div>
                <div class="wg-wheel-fade"></div>
              </div>
            </div>
          </div>
          <div class="wg-focus-btns"><button class="wg-btn primary">开始专注</button></div>
        </div>
      </div>${withMotto ? `
      <div class="wg-motto-rule"></div>
      <div class="wg-motto" data-text="${MOTTO}">${MOTTO}</div>` : ''}
      <div class="wg-ft"><button type="button" class="wg-ft quick">＋ 快捷添加</button><button type="button" class="wg-ft open">主界面</button></div>
    </div>`
}

/** 页面内测量脚本：读当前 DOM，一次性返回全部指标（returnByValue JSON）。
 *  高度口径与 src/widget.tsx:542-547 的 report() 同源：子元素高之和 → ceil。 */
const measureScript = `
(() => {
  const root = document.getElementById('root')
  const children = Array.from(root.children)
  const parts = children.map((el) => ({ cls: el.className, h: +el.getBoundingClientRect().height.toFixed(2) }))
  const natural = children.reduce((s, el) => s + el.getBoundingClientRect().height, 0)
  const out = { parts, natural: +natural.toFixed(2), fitH: Math.ceil(natural), motto: null, collapsed: null, expanded: null }
  const motto = root.querySelector('.wg-motto')
  if (motto) {
    const cs = getComputedStyle(motto)
    const rng = document.createRange()
    rng.selectNodeContents(motto)
    const rects = rng.getClientRects()
    const box = motto.getBoundingClientRect()
    out.motto = {
      text: motto.textContent,
      dataText: motto.getAttribute('data-text'),
      boxH: +box.height.toFixed(2),
      boxW: +box.width.toFixed(2),
      lineRects: rects.length,
      inkW: +rng.getBoundingClientRect().width.toFixed(2),
      /* ★ V4.25.3：墨迹（Range 行盒）上沿 —— 用于实测「分隔线底 → 激励语字顶」
         的真实间距。原先只量了盒高与宽度，间距只能靠算，
         而「线到字到底挨不挨」正是用户实机反馈的那一条，只能实测。 */
      inkTop: +rng.getBoundingClientRect().top.toFixed(2),
      inkBottom: +rng.getBoundingClientRect().bottom.toFixed(2),
      scrollW: motto.scrollWidth,
      clientW: motto.clientWidth,
      scrollH: motto.scrollHeight,
      clientH: motto.clientHeight,
      fontSize: cs.fontSize,
      letterSpacing: cs.letterSpacing,
      lineHeight: cs.lineHeight,
      fontFamily: cs.fontFamily,
      bgImage: cs.backgroundImage,
      bgClip: cs.backgroundClip || cs.webkitBackgroundClip,
      fillColor: cs.webkitTextFillColor,
      color: cs.color,
      top: +box.top.toFixed(2),
      bottom: +box.bottom.toFixed(2),
      left: +box.left.toFixed(2),
      right: +box.right.toFixed(2)
    }
  }
  const col = root.querySelector('.wg-collapsed')
  if (col) {
    // V4.25 三带：语境带 / 信息带 / 渐变细线 / 激励语带
    const ctx = root.querySelector('.wg-ctx-band')
    const info = root.querySelector('.wg-info-band')
    const rule = root.querySelector('.wg-motto-rule')
    const m = root.querySelector('.wg-motto')
    const b = col.getBoundingClientRect()
    out.collapsed = {
      h: +b.height.toFixed(2),
      scrollH: col.scrollHeight,
      clientH: col.clientHeight,
      childCount: col.children.length,
      childHs: Array.from(col.children).map((el) => +el.getBoundingClientRect().height.toFixed(2)),
      ctxH: ctx ? +ctx.getBoundingClientRect().height.toFixed(2) : null,
      ctxBottom: ctx ? +ctx.getBoundingClientRect().bottom.toFixed(2) : null,
      infoH: info ? +info.getBoundingClientRect().height.toFixed(2) : null,
      infoTop: info ? +info.getBoundingClientRect().top.toFixed(2) : null,
      infoBottom: info ? +info.getBoundingClientRect().bottom.toFixed(2) : null,
      mottoRuleH: rule ? +rule.getBoundingClientRect().height.toFixed(2) : null,
      /* ★ V4.25.3：分隔线带的顶/高（线画在带中央，3px 居中） */
      mottoRuleTop: rule ? +rule.getBoundingClientRect().top.toFixed(2) : null,
      mottoRuleH2: rule ? +rule.getBoundingClientRect().height.toFixed(2) : null,
      mottoH: m ? +m.getBoundingClientRect().height.toFixed(2) : null,
      mottoTop: m ? +m.getBoundingClientRect().top.toFixed(2) : null,
      mottoBottom: m ? +m.getBoundingClientRect().bottom.toFixed(2) : null
    }
  }
  const bd = root.querySelector('.wg-bd')
  const ft = root.querySelector('.wg-ft')
  if (bd && ft) {
    const rule = root.querySelector('.wg-motto-rule')
    out.expanded = {
      bdBottom: +bd.getBoundingClientRect().bottom.toFixed(2),
      ftTop: +ft.getBoundingClientRect().top.toFixed(2),
      ftBottom: +ft.getBoundingClientRect().bottom.toFixed(2),
      ftIsLast: children[children.length - 1] === ft,
      rootBottom: +root.getBoundingClientRect().bottom.toFixed(2),
      mottoIdx: children.findIndex((el) => el.classList.contains('wg-motto')),
      ftIdx: children.findIndex((el) => el === ft),
      mottoRuleH: rule ? +rule.getBoundingClientRect().height.toFixed(2) : null,
      mottoRuleTop: rule ? +rule.getBoundingClientRect().top.toFixed(2) : null
    }
  }
  return JSON.stringify(out)
})()
`

/* ==================== 主流程 ==================== */

async function main() {
  if (!fs.existsSync(EDGE)) {
    throw new Error(`未找到 Edge 可执行文件：${EDGE} —— 与 probe-focus-card.cjs 同款定位，不静默换方案`)
  }
  const v3Css = findAsset('v3-', '.css')
  const widgetCss = findAsset('widget-', '.css')
  const v3Text = fs.readFileSync(path.join(DIST, v3Css), 'utf8')
  const widgetText = fs.readFileSync(path.join(DIST, widgetCss), 'utf8')
  // 顺序同 dist/widget.html 的 <link>：v3（含 tokens）→ widget
  const css = v3Text + '\n' + widgetText

  /** ★ 防假数据验货（硬性要求）：加载的 widget css 必须含 V4.25 三带与
   *  V4.20 激励语的规则，否则极可能又取到旧 hash 的样式表（本目录躺着多代
   *  产物），直接抛错中止，绝不带着可疑数据往下算。 */
  const hasMottoRule = /\.wg-motto\s*\{/.test(widgetText)
  const hasCollapsedMottoRule = /\.wg-collapsed \.wg-motto\s*\{/.test(widgetText)
  /* ★ V4.25 追加验货：三带结构 / 渐变细线 / 艺术字四层必须落在产物里 ——
     否则下面量的是 .wg-collapsed-top 时代的旧样式，结论作废。 */
  const hasCtxBandRule = /\.wg-ctx-band\s*\{[^}]*height:\s*28px/.test(widgetText)
  const hasInfoBandRule = /\.wg-info-band\s*\{[^}]*height:\s*36px/.test(widgetText)
  const hasRuleZeroH = /\.wg-motto-rule\s*\{[^}]*height:\s*0[;}]/.test(widgetText)
  const hasRuleLine = /\.wg-motto-rule::?before\s*\{[^}]*var\(--grad-motto\)/.test(widgetText)
  const hasRuleLineH = /\.wg-motto-rule::?before\s*\{[^}]*height:\s*3px/.test(widgetText)
  /* ★ V4.25.3：展开态呼吸带必须落在产物里（.wg-bd + .wg-motto-rule → 6px）。
     少这一条，探针会量到「间距 1.9px」的旧形态并给出假绿。 */
  const hasRuleBreath = /\.wg-bd\s*\+\s*\.wg-motto-rule\s*\{[^}]*height:\s*6px/.test(widgetText)
  const hasColumn = /\.wg-collapsed\s*\{[^}]*flex-direction:\s*column/.test(widgetText)
  const hasGradient = /linear-gradient\(100deg/.test(widgetText)
  /* 艺术字四层验货（V4.25，参数照抄设计稿第 4 节；V4.25.2 起全部令牌化）：
     渐变层 --grad-motto 五段（深 0% → 主 40% → 高光 52% → 主 64% → 深 100%）；
     描边层 0.5px var(--motto-stroke)（院校深色 28%）；
     光照层 .wg-motto::before 以 attr(data-text) 复现同一层文字 + 垂直渐变
     （transparent 55% → var(--motto-hl-soft)）。
     ★ V4.25.2：--grad-motto 由写死 hex 改为 var() 引用院校色令牌，
       故此处判据改为「是否引用 var(--brand-deep)/var(--brand)/var(--motto-hl)」。 */
  const hasGradMotto =
    /--grad-motto:\s*linear-gradient\(100deg,\s*var\(--brand-deep\)\s*0%\s*,\s*var\(--brand\)\s*40%\s*,\s*var\(--motto-hl\)\s*52%\s*,\s*var\(--brand\)\s*64%\s*,\s*var\(--brand-deep\)\s*100%\)/i.test(
      v3Text
    )
  const hasTextStroke = /\.wg-motto\s*\{[^}]*-webkit-text-stroke:\s*0?\.5px\s+var\(--motto-stroke\)/.test(
    widgetText
  )
  const hasMottoBefore = /\.wg-motto::?before\s*\{[^}]*content:\s*attr\(data-text\)/.test(widgetText)
  const hasMottoBeforeGrad =
    /\.wg-motto::?before\s*\{[^}]*linear-gradient\(180deg,\s*transparent\s+55%\s*,\s*var\(--motto-hl-soft\)\s*100%/.test(
      widgetText
    )
  /* ★ V4.25.2：四个辅色令牌必须在产物里（默认值 = V4.25.1 的写死值，fallback 外观零变化） */
  const hasMottoTokens =
    /--motto-hl:\s*#7BA3DC/i.test(v3Text) &&
    /--motto-stroke:\s*rgba\(25,\s*49,\s*95,\s*\.28\)/.test(v3Text) &&
    /--motto-glow:\s*rgba\(46,\s*90,\s*172,\s*\.18\)/.test(v3Text) &&
    /--motto-hl-soft:\s*rgba\(123,\s*163,\s*220,\s*\.42\)/.test(v3Text)
  const hasBrandDeep = /--brand-deep:\s*#19315F/.test(v3Text)
  /* ★ V4.24 追加验货：过渡关键帧 / .wg-caret / 两态接线也必须落在产物里 ——
     否则下面「动画命中 / reduced-motion 降级」两组判据量的就是旧样式。 */
  const hasCaretRule = /\.wg-caret\s*\{[^}]*display:\s*inline-block/.test(widgetText)
  const hasCaretFlip = /\.wg-collapsed \.wg-caret\s*\{[^}]*rotate\(180deg\)/.test(widgetText)
  const hasEnterKf = /@keyframes\s+wg-enter-(?:collapsed|expanded)\s*\{/.test(widgetText)
  const hasExitKf = /@keyframes\s+wg-exit-to-(?:collapsed|expanded)\s*\{/.test(widgetText)
  const hasCaretKf = /@keyframes\s+wg-caret-to-(?:up|down)\s*\{/.test(widgetText)
  const hasEnterWiring = /\.wg-enter-collapsed\s*>\s*\*\s*\{[^}]*animation:/.test(widgetText)
  const hasExitWiring = /\.wg-exit-to-collapsed\s*>\s*\*\s*\{[^}]*animation:/.test(widgetText)
  const mottoRule = widgetText.match(/\.wg-motto\s*\{[^}]*\}/)?.[0] ?? '(未找到 .wg-motto 规则)'
  const collapsedMottoRule = widgetText.match(/\.wg-collapsed \.wg-motto\s*\{[^}]*\}/)?.[0] ?? '(未找到折叠态规则)'
  const ctxRule = widgetText.match(/\.wg-ctx-band\s*\{[^}]*\}/)?.[0] ?? '(未找到 .wg-ctx-band 规则)'
  const ruleLine = widgetText.match(/\.wg-motto-rule::?before\s*\{[^}]*\}/)?.[0] ?? '(未找到 .wg-motto-rule::before 规则)'
  console.log(`=== 加载的样式表：${v3Css} + ${widgetCss}${AB_MODE ? '（MOTTO=0 阴性对照模式）' : ''} ===`)
  console.log(`  .wg-motto          → ${mottoRule}`)
  console.log(`  .wg-collapsed .wg-motto → ${collapsedMottoRule}`)
  console.log(`  .wg-ctx-band       → ${ctxRule}`)
  console.log(`  .wg-motto-rule::before → ${ruleLine}`)
  console.log(
    `  含 .wg-motto 规则：${hasMottoRule ? '是' : '否'}｜折叠态覆盖规则：${hasCollapsedMottoRule ? '是' : '否'}｜语境带 28px：${hasCtxBandRule ? '是' : '否'}｜信息带 36px：${hasInfoBandRule ? '是' : '否'}｜细线零高：${hasRuleZeroH ? '是' : '否'}｜细线渐变：${hasRuleLine ? '是' : '否'}｜细线 3px：${hasRuleLineH ? '是' : '否'}｜.wg-collapsed 纵向：${hasColumn ? '是' : '否'}｜品牌渐变：${hasGradient ? '是' : '否'}｜--brand-deep 令牌：${hasBrandDeep ? '是' : '否'}`
  )
  console.log(
    `  V4.25 艺术字四层：--grad-motto 五段 ${hasGradMotto ? '✓' : '✗'}｜描边层 ${hasTextStroke ? '✓' : '✗'}｜光照层 attr(data-text) ${hasMottoBefore ? '✓' : '✗'}｜光照层渐变 ${hasMottoBeforeGrad ? '✓' : '✗'}｜四辅色令牌 ${hasMottoTokens ? '✓' : '✗'}`
  )
  console.log(
    `  V4.24 过渡：.wg-caret 载体 ${hasCaretRule ? '✓' : '✗'}｜折叠态 180° ${hasCaretFlip ? '✓' : '✗'}｜入场关键帧 ${hasEnterKf ? '✓' : '✗'}｜退场关键帧 ${hasExitKf ? '✓' : '✗'}｜图标翻转关键帧 ${hasCaretKf ? '✓' : '✗'}｜入场接线 ${hasEnterWiring ? '✓' : '✗'}｜退场接线 ${hasExitWiring ? '✓' : '✗'}`
  )
  if (
    !hasMottoRule ||
    !hasCollapsedMottoRule ||
    !hasCtxBandRule ||
    !hasInfoBandRule ||
    !hasRuleZeroH ||
    !hasRuleLine ||
    !hasRuleLineH ||
    !hasRuleBreath ||
    !hasColumn ||
    !hasGradient ||
    !hasGradMotto ||
    !hasTextStroke ||
    !hasMottoBefore ||
    !hasMottoBeforeGrad ||
    !hasMottoTokens ||
    !hasBrandDeep ||
    !hasCaretRule ||
    !hasCaretFlip ||
    !hasEnterKf ||
    !hasExitKf ||
    !hasCaretKf ||
    !hasEnterWiring ||
    !hasExitWiring
  ) {
    throw new Error(
      `widget/v3 css 缺少 V4.25/V4.24 规则（motto=${hasMottoRule}, collapsedMotto=${hasCollapsedMottoRule}, ctxBand=${hasCtxBandRule}, infoBand=${hasInfoBandRule}, ruleZeroH=${hasRuleZeroH}, ruleLine=${hasRuleLine}, ruleLineH=${hasRuleLineH}, ruleBreath=${hasRuleBreath}, column=${hasColumn}, gradient=${hasGradient}, gradMotto=${hasGradMotto}, textStroke=${hasTextStroke}, mottoBefore=${hasMottoBefore}, mottoBeforeGrad=${hasMottoBeforeGrad}, mottoTokens=${hasMottoTokens}, brandDeep=${hasBrandDeep}, caret=${hasCaretRule}, caretFlip=${hasCaretFlip}, enterKf=${hasEnterKf}, exitKf=${hasExitKf}, caretKf=${hasCaretKf}, enterWiring=${hasEnterWiring}, exitWiring=${hasExitWiring}）—— 量的是旧样式，结论作废，中止`
    )
  }
  log(`CSS 验货通过（WIDGET_COLLAPSED_H=${COLLAPSED_H}, WIDGET_MAX_H=${MAX_H}，读自 src/lib/widgetBounds.ts）`)

  /* ---------- 探针页面：widget.html 的内联三件套原样搬来，容器钉 320px 宽 ---------- */
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><style>
${css}
/* widget.html 内联三件套（原样）：透明窗口下的基础 reset */
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body {
  width: 100%;
  height: 100%;
  background: transparent;
  font-family: "Microsoft YaHei", "PingFang SC", sans-serif;
  -webkit-user-select: none;
  overflow: hidden;
}
/* 真实 #app 铺满 320px 窗口；探针把宽度钉成 320（窗口宽即挂件宽）。
   不设 height：.wg-root 的 min-height:100% 遇不定高父级按 0 处理，
  量与 autoFit 同口径的内容自然高。 */
#app { width: 320px; }
</style></head><body>
<div id="app"></div>
</body></html>`
  fs.writeFileSync(PROBE_HTML, html, 'utf8')

  // 启动前端口检查：已有 Edge 占着 9340 时新实例会走单例交接、直接退出且不监听
  const portBusy = await new Promise((resolve) => {
    const net = require('node:net')
    const s = net.connect(PORT, '127.0.0.1')
    s.on('connect', () => {
      s.destroy()
      resolve(true)
    })
    s.on('error', () => resolve(false))
  })
  if (portBusy) {
    throw new Error(`CDP 端口 ${PORT} 已被占用 —— 疑似上一轮探针的 Edge 未退净，请先结束残留 msedge.exe 再重跑`)
  }

  // 清理兜底：沙箱若对整个进程树发 SIGTERM，也要把临时产物收走
  let edgeChild = null
  let cleaned = false
  function cleanup() {
    if (cleaned) return
    cleaned = true
    try {
      if (edgeChild) edgeChild.kill('SIGKILL')
    } catch {
      /* 已退出 */
    }
    fs.rmSync(PROBE_HTML, { force: true })
  }
  process.on('SIGTERM', () => {
    cleanup()
    process.exit(1)
  })
  process.on('SIGINT', () => {
    cleanup()
    process.exit(1)
  })

  log(`启动 Edge：${EDGE}`)
  const child = spawn(
    EDGE,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${USER_DATA}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      // ★ 本机实测必需：Edge 自带渲染进程沙箱在这台机器上必崩，不加 --no-sandbox
      //   时 msedge 起来即死、CDP 端口拒连（与范本同根因，勿删）。
      '--no-sandbox',
      '--force-device-scale-factor=1',
      '--window-size=360,900',
      'about:blank'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  edgeChild = child
  child.stdout?.on('data', (d) => {
    for (const line of String(d).split('\n')) if (line.trim()) log('[edge:out]', line.trim())
  })
  child.stderr?.on('data', (d) => {
    for (const line of String(d).split('\n')) if (line.trim()) log('[edge:err]', line.trim())
  })
  child.on('exit', (code, signal) => log(`Edge 退出：code=${code} signal=${signal}`))

  let cdp = null
  try {
    log('等待 CDP 目标页（waitForPage）…')
    const page = await waitForPage(20000)
    log('连接 CDP WebSocket…')
    cdp = await connectCdp(page.webSocketDebuggerUrl)
    await sleep(300)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    log(`Page.navigate → file:///${PROBE_HTML.replace(/\\/g, '/')}`)
    await cdp.send('Page.navigate', { url: `file:///${PROBE_HTML.replace(/\\/g, '/')}` })
    await sleep(1000)
    // 视口钉 320×900 DPR=1（挂件窗口宽 320；高给足，避免约束内容）
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 320,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(200)
    const vres = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio })',
      returnByValue: true
    })
    const v = JSON.parse(vres.result.result.value)
    if (v.w !== 320 || v.dpr !== 1) {
      throw new Error(`视口设置未生效：期望 320 宽 @DPR1，实测 ${v.w} @${v.dpr} —— 中止，不静默降级`)
    }
    log(`视口就绪：${v.w}×${v.h} @${v.dpr}`)

    /** 渲染指定骨架并测量 */
    async function measureState(name, skeletonHtml) {
      // ★ measureScript 首尾带换行：直接 'return ' + measureScript 会触发 ASI
      //   （return 后跟 \n → 提前返回 undefined），必须 trim 后再拼。
      const expr =
        '(function(){' +
        'document.getElementById("app").innerHTML = ' + JSON.stringify(skeletonHtml) + ';' +
        'return ' + measureScript.trim() + ';' +
        '})()'
      const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true })
      if (res.result && res.result.exceptionDetails) {
        throw new Error(`测量脚本异常（${name}）：${JSON.stringify(res.result.exceptionDetails)}`)
      }
      return JSON.parse(res.result.result.value)
    }

    /** CSS.getPlatformFontsForNode：直接证据「楷体真的被用上了」。
     *  拿不到（协议/节点问题）时回退 document.fonts.check，再不行返回 null。 */
    async function mottoFont() {
      try {
        await cdp.send('DOM.enable')
        await cdp.send('CSS.enable')
        const doc = await cdp.send('DOM.getDocument')
        const q = await cdp.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '.wg-motto' })
        if (!q.result || !q.result.nodeId) return { via: 'querySelector', ok: false, why: '页面上没有 .wg-motto' }
        const f = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: q.result.nodeId })
        return { via: 'getPlatformFontsForNode', ok: true, fonts: (f.result.fonts || []).map((x) => x.familyName) }
      } catch (e) {
        return { via: 'getPlatformFontsForNode', ok: false, why: e.message }
      }
    }

    const rows = {}
    for (const [name, skeleton] of [
      ['collapsed', collapsedSkeleton],
      ['expanded', expandedSkeleton]
    ]) {
      if (AB_MODE) {
        // 阴性对照模式：只渲染 V4.20 之前的旧形态（无激励语）
        rows[name] = { withoutMotto: await measureState(`${name}/不带激励语`, skeleton(false)) }
        log(`${name} 测量完成（阴性对照）：fitH=${rows[name].withoutMotto.fitH}`)
      } else {
        rows[name] = { withMotto: await measureState(`${name}/带激励语`, skeleton(true)) }
        // 同一页面换骨架（不带激励语），高度差即激励语贡献
        rows[name].withoutMotto = await measureState(`${name}/不带激励语`, skeleton(false))
        log(`${name} 测量完成：fitH(带)=${rows[name].withMotto.fitH} fitH(不带)=${rows[name].withoutMotto.fitH}`)
      }
    }

    /* ---------- 明细输出 ---------- */
    console.log('\n=== 各形态子元素高度（口径同 autoFit：子和 → ceil）===')
    for (const name of ['collapsed', 'expanded']) {
      const r = AB_MODE ? rows[name].withoutMotto : rows[name].withMotto
      console.log(`[${name}]`)
      for (const p of r.parts) console.log(`  ${String(p.h).padStart(7)}px  ${p.cls}`)
      console.log(`  -------- 自然高 ${r.natural}px → fitH ${r.fitH}px`)
      if (r.motto) {
        console.log(
          `  .wg-motto：盒 ${r.motto.boxW}×${r.motto.boxH}｜墨迹宽 ${r.motto.inkW}｜行盒 rect 数 ${r.motto.lineRects}｜scroll(${r.motto.scrollW}×${r.motto.scrollH}) vs client(${r.motto.clientW}×${r.motto.clientH})`
        )
      }
    }

    /* ---------- 总结论（逐条判据） ---------- */
    console.log('\n=== 总结论（按判据逐条核对）===')
    let allOk = true
    const failLines = []
    const ok = (b) => (b ? '✓' : '✗')
    function check(label, pass) {
      if (!pass) {
        allOk = false
        failLines.push(label)
      }
      console.log(`  ${ok(pass)} ${label}`)
    }

    if (AB_MODE) {
      /* ===== 阴性对照模式：只验旧形态（V4.25 之前，无激励语带）的基线 ===== */
      const c0 = rows.collapsed.withoutMotto
      const e0 = rows.expanded.withoutMotto
      check(`阴性对照：折叠态没有 .wg-motto 元素`, c0.motto === null)
      check(
        `阴性对照：折叠态没有 .wg-motto-rule（.wg-collapsed 只剩语境带+信息带 2 个子元素，实测 ${c0.collapsed.childCount}）`,
        c0.collapsed.childCount === 2
      )
      check(`阴性对照：折叠态为两带 64px = 28+36（实测 fitH ${c0.fitH}）`, c0.fitH === 64)
      check(`阴性对照：展开态没有 .wg-motto 元素`, e0.motto === null)
      check(`阴性对照：展开态子块恰为 3 个（hd+bd+ft，实测 ${e0.parts.length}）`, e0.parts.length === 3)
      console.log(
        `  （基线值：折叠 64 / 展开 ${e0.fitH} —— 正常模式应量到 ${COLLAPSED_H} / ${e0.fitH + 30}，差即激励语带行高）`
      )
    } else {
      /* ===== 正常模式：验新形态（两态都有激励语） ===== */
      // 字体证据：先重渲染「折叠态 + 激励语」骨架，保证 DOM 里有 .wg-motto 可查
      //（上面最后一次测量是不带激励语的骨架，直接查会落空）
      await measureState('collapsed/带激励语（字体查询用）', collapsedSkeleton(true))
      const fontInfo = await mottoFont()
      const fontCheck = await cdp.send('Runtime.evaluate', {
        expression: `JSON.stringify({ kaiti: document.fonts.check('15px "KaiTi"'), stkaiti: document.fonts.check('15px "STKaiti"') })`,
        returnByValue: true
      })
      const fontCheckParsed = JSON.parse(fontCheck.result.result.value)

      const cm = rows.collapsed.withMotto.motto
      console.log('\n=== 艺术字 computed style（.wg-motto，折叠态 22px 档）===')
      console.log(`  font-family   : ${cm.fontFamily}`)
      console.log(`  font-size     : ${cm.fontSize}｜letter-spacing: ${cm.letterSpacing}｜line-height: ${cm.lineHeight}`)
      console.log(`  background    : ${cm.bgImage}`)
      console.log(`  background-clip: ${cm.bgClip}｜-webkit-text-fill-color: ${cm.fillColor}｜color(回退): ${cm.color}`)
      console.log(`  平台字体证据  : ${JSON.stringify(fontInfo)}`)
      console.log(`  fonts.check   : KaiTi=${fontCheckParsed.kaiti} STKaiti=${fontCheckParsed.stkaiti}`)

      for (const name of ['collapsed', 'expanded']) {
        const r = rows[name].withMotto
        const m = r.motto
        const isCol = name === 'collapsed'
        check(`${name}：激励语存在且文案精确`, Boolean(m) && m.text === MOTTO)
        if (!m) continue
        // V4.25：data-text 必须与文本一致 —— .wg-motto::before 光照叠层以
        // attr(data-text) 复现同一层文字，缺了它四层艺术字只剩三层
        // （widget.tsx 三处 .wg-motto 都带，探针同步钉住）。
        check(`${name}：data-text 与文案一致（光照叠层依赖，实测 ${m.dataText}）`, m.dataText === MOTTO)
        check(`${name}：单行不换行（Range 行盒 rect 数 = 1，实测 ${m.lineRects}）`, m.lineRects === 1)
        check(
          `${name}：无溢出裁切（scrollW ${m.scrollW} ≤ clientW ${m.clientW}，scrollH ${m.scrollH} ≤ clientH ${m.clientH}）`,
          m.scrollW <= m.clientW + 0.01 && m.scrollH <= m.clientH + 0.01
        )
        check(`${name}：墨迹在盒内（inkW ${m.inkW} ≤ boxW ${m.boxW} + 0.5）`, m.inkW <= m.boxW + 0.5 && m.inkW > 0)
        check(`${name}：320px 宽下不碰边（right ${m.right} ≤ 320）`, m.right <= 320.01)
        // 艺术字生效证据
        check(`${name}：楷体栈第一位 KaiTi`, /font-family:\s*"KaiTi"/.test(`font-family: ${m.fontFamily}`) || m.fontFamily.includes('KaiTi'))
        check(`${name}：background-clip:text`, m.bgClip === 'text')
        check(`${name}：-webkit-text-fill-color 透明`, m.fillColor === 'rgba(0, 0, 0, 0)')
        check(
          `${name}：品牌渐变五段（--grad-motto → rgb，含 52% 高光 rgb(123, 163, 220)）`,
          /linear-gradient\(100deg/.test(m.bgImage) &&
            m.bgImage.includes('rgb(25, 49, 95)') &&
            m.bgImage.includes('rgb(46, 90, 172)') &&
            m.bgImage.includes('rgb(123, 163, 220)')
        )
        check(`${name}：color 回退为品牌深色 rgb(25, 49, 95)`, m.color === 'rgb(25, 49, 95)')
        if (isCol) {
          // V4.25：两态盒高统一 30px，字号对调 —— 折叠常驻取轻 18px、
          // 展开临时取扬 22px（V4.23 的倒挂回调）；字距两态同为 3px。
          check(
            `collapsed：字号/字距/行高/盒高 = 18px / 3px / 30px / 30px（实测 ${m.fontSize}/${m.letterSpacing}/${m.lineHeight}/${m.boxH}）`,
            m.fontSize === '18px' && m.letterSpacing === '3px' && m.lineHeight === '30px' && m.boxH === 30
          )
        } else {
          check(
            `expanded：字号/字距/行高/盒高 = 22px / 3px / 30px / 30px（实测 ${m.fontSize}/${m.letterSpacing}/${m.lineHeight}/${m.boxH}）`,
            m.fontSize === '22px' && m.letterSpacing === '3px' && m.lineHeight === '30px' && m.boxH === 30
          )
        }
      }

      // 折叠态结构判据（V4.25 三带：语境带 + 信息带 + 激励语带，细线零高不计数）
      const c = rows.collapsed.withMotto
      const cc = c.collapsed
      check(
        `折叠态：.wg-collapsed 恰为 4 个子元素（语境带/信息带/渐变细线/激励语带），实测 ${cc.childCount} 个 [${cc.childHs.join(' + ')}]`,
        cc.childCount === 4
      )
      check(
        `折叠态：可见带恰为 3 条（细线零高不计，实测 ${cc.childHs.filter((h) => h > 0).length} 条）`,
        cc.childHs.filter((h) => h > 0).length === 3
      )
      check(`折叠态：语境带 .wg-ctx-band 28px（实测 ${cc.ctxH}）`, cc.ctxH === 28)
      check(`折叠态：信息带 .wg-info-band 36px（实测 ${cc.infoH}）`, cc.infoH === 36)
      check(`折叠态：激励语带 .wg-motto 30px（实测 ${cc.mottoH}）`, cc.mottoH === 30)
      check(`折叠态：.wg-motto-rule 零布局高度（实测 ${cc.mottoRuleH}）`, cc.mottoRuleH === 0)
      check(
        `折叠态：三带不重叠（ctx.bottom ${cc.ctxBottom} ≤ info.top ${cc.infoTop}；info.bottom ${cc.infoBottom} ≤ motto.top ${cc.mottoTop}）`,
        cc.ctxBottom <= cc.infoTop + 0.01 && cc.infoBottom <= cc.mottoTop + 0.01
      )
      check(`折叠态：.wg-collapsed 无隐藏溢出（scrollH ${cc.scrollH} ≤ clientH ${cc.clientH}）`, cc.scrollH <= cc.clientH + 0.01)
      check(`折叠态：内容总高 = WIDGET_COLLAPSED_H(${COLLAPSED_H})，实测 fitH ${c.fitH}`, c.fitH === COLLAPSED_H)
      check(`折叠态：28 + 36 + 30 = ${COLLAPSED_H} 恒等式成立`, cc.ctxH + cc.infoH + cc.mottoH === COLLAPSED_H)

      // 展开态结构判据
      const e = rows.expanded.withMotto
      const ee = e.expanded
      check(`展开态：激励语夹在 .wg-bd 与 .wg-ft 之间（下标 motto=${ee.mottoIdx}, ft=${ee.ftIdx}）`, ee.mottoIdx > 0 && ee.mottoIdx < ee.ftIdx)
      // ★ V4.25.3：展开态的 rule 由「零布局高度」改为 6px 呼吸带
      //   （.wg-bd + .wg-motto-rule），把分隔线与激励语之间的间距拉开。
      //   折叠态仍是 0（94px 硬常量，见上方折叠态判据）。
      check(`展开态：.wg-motto-rule 呼吸带 6px（实测 ${ee.mottoRuleH}）`, ee.mottoRuleH === 6)
      check(`展开态：与 .wg-bd 不重叠（motto.top ${e.motto.top} ≥ bd.bottom ${ee.bdBottom}）`, e.motto.top >= ee.bdBottom - 0.01)
      check(`展开态：与 .wg-ft 不重叠（motto.bottom ${e.motto.bottom} ≤ ft.top ${ee.ftTop}）`, e.motto.bottom <= ee.ftTop + 0.01)
      check(`展开态：底栏是最后一个子元素且贴在根底（ft.bottom ${ee.ftBottom} ≈ root.bottom ${ee.rootBottom}）`, ee.ftIsLast && Math.abs(ee.ftBottom - ee.rootBottom) <= 0.01)

      /* ★ V4.25.3 用户诉求本体的量化判据：「分隔线底 → 激励语字顶」的实测间距。
       * 怎么算：线是 .wg-motto-rule::before 画的 3px 绝对定位线，居中于 rule 带
       *   （top:50% + translateY(-50%)），故
       *     线底 = rule.top + rule 高/2 + 1.5
       *   字顶取 Range 行盒上沿（motto.inkTop）—— 楷体墨迹顶比行盒顶略低，
       *   但行盒顶是唯一可稳定复现的量，故以它为准并配阴性对照。
       * 阈值取 3px：改前实测仅 1.9px（几乎贴着字），改后应 ≥ 3px；
       * 另一条判据要求「展开态不比折叠态更挤」—— 折叠态 94px 不可动，
       *   只能靠展开态加呼吸带来追平。 */
      const lineBottomOf = (ruleTop, ruleH) => ruleTop + ruleH / 2 + 1.5
      const gapCollapsed = lineBottomOf(cc.mottoRuleTop, cc.mottoRuleH)
      const gapExpanded = lineBottomOf(ee.mottoRuleTop, ee.mottoRuleH)
      const gapC = +(rows.collapsed.withMotto.motto.inkTop - gapCollapsed).toFixed(2)
      const gapE = +(e.motto.inkTop - gapExpanded).toFixed(2)
      check(
        `V4.25.3：展开态「分隔线底 → 字顶」间距 ≥ 3px（实测 ${gapE}px，改前 1.9px）`,
        gapE >= 3
      )
      check(
        `V4.25.3：展开态间距不小于折叠态（展开 ${gapE}px vs 折叠 ${gapC}px）`,
        gapE >= gapC - 0.5
      )
      // 展开态总高上限：按「WIDGET_MAX_H 减余量」判定，而不是写死 465/469 这种字面量 ——
      // 判据要能扛住「内容自然长高/长矮」而不必每次改探针，但也不能松成
      // 「≤ 490 就算过」（那等于没有护栏：撞上上限的瞬间底栏就被裁掉了）。
      // EXPANDED_HEADROOM 留出 15px：V4.25 三带化 + 删除 divider 后实测总高
      // ≈467，余 ≈23px，仍在这条线以内；哪天涨到 475 以上，说明该减内容或
      // 重新评估 WIDGET_MAX_H。
      check(
        `展开态：内容总高 ${e.fitH} ≤ WIDGET_MAX_H(${MAX_H}) − 余量 ${EXPANDED_HEADROOM}px（实余 ${MAX_H - e.fitH}px）`,
        e.fitH <= MAX_H - EXPANDED_HEADROOM
      )

      // 阴性对照：高度差恰为「激励语带 + 其上沿呼吸带」（证明数字是激励语带来的，不是骨架自带的）
      const dc = rows.collapsed.withMotto.fitH - rows.collapsed.withoutMotto.fitH
      check(`阴性对照：折叠态高度差 = 30（实测 ${dc}；不带激励语时 ${rows.collapsed.withoutMotto.fitH} = 28+36）`, dc === 30)
      const de = rows.expanded.withMotto.fitH - rows.expanded.withoutMotto.fitH
      // ★ V4.25.3：展开态多了 6px 呼吸带（.wg-motto-rule），故差值 = 30 + 呼吸带高。
      //   期望值**跟着结构写**（而不是写死 36）：结构再变（如呼吸带调 8px），
      //   这条判据会自动跟着对，而不会变成一个需要人记得改的魔数。
      check(
        `阴性对照：展开态高度差 = 30 + 呼吸带 ${ee.mottoRuleH} = ${30 + ee.mottoRuleH}（实测 ${de}；激励语带盒高两态统一 30px）`,
        de === 30 + ee.mottoRuleH
      )
      check(`阴性对照：不带激励语时折叠态回到 64（实测 ${rows.collapsed.withoutMotto.fitH}）`, rows.collapsed.withoutMotto.fitH === 64)

      // 字体命中（楷体族）：平台字体证据优先，拿不到时用 fonts.check 兜底
      const kaitiFamily = /kaiti|楷体/i
      if (fontInfo.ok) {
        const hit = fontInfo.fonts.some((f) => kaitiFamily.test(f))
        check(`平台字体命中楷体族（${fontInfo.fonts.join(', ')}）`, hit)
      } else {
        check(
          `平台字体接口不可用（${fontInfo.why}），回退 fonts.check：KaiTi=${fontCheckParsed.kaiti} STKaiti=${fontCheckParsed.stkaiti}`,
          fontCheckParsed.kaiti || fontCheckParsed.stkaiti
        )
      }

      // ---------- V4.24 过渡链路：静态角度 / 动画接线 / reduced-motion 降级 ----------
      // 为什么这组判据必须在探针里而不是只靠单测：单测钉的是**源码**，
      // 动画是否真的命中 DOM、reduced-motion 是否真的把时长压没，只有
      // 在真实渲染环境里量 computed style 才知道。
      const evalIn = async (expression) => {
        const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true })
        if (r.result && r.result.exceptionDetails) {
          throw new Error(`V4.24 测量脚本异常：${JSON.stringify(r.result.exceptionDetails)}`)
        }
        return JSON.parse(r.result.result.value)
      }
      const withRootClass = (html, cls) => {
        // 两态根元素类名不同（折叠态多一个 wg-cb），按实际形态精确替换
        const marked =
          html.indexOf('class="wg-root wg-cb"') !== -1
            ? html.replace('class="wg-root wg-cb"', `class="wg-root wg-cb ${cls}"`)
            : html.replace('class="wg-root"', `class="wg-root ${cls}"`)
        return JSON.stringify(marked)
      }

      // ① 静态角度：折叠态 rotate(180deg)（computed = matrix(-1,0,0,-1,0,0)，▾ 翻成 ▴）；
      //    展开态不转（none，▾）。同一个字形靠角度差编码两态。
      //    ★ 必须先读 computed 再换 innerHTML：元素被移出文档后
      //      getComputedStyle 对大多数属性返回空串（量到 '' 不是没旋转，是量错了时机）。
      const caretAngles = await evalIn(`(() => {
        const app = document.getElementById('app');
        app.innerHTML = ${JSON.stringify(collapsedSkeleton(true))};
        const a = app.querySelector('.wg-caret');
        const at = a ? getComputedStyle(a).transform : '(无 .wg-caret)';
        app.innerHTML = ${JSON.stringify(expandedSkeleton(true))};
        const b = app.querySelector('.wg-caret');
        const bt = b ? getComputedStyle(b).transform : '(无 .wg-caret)';
        return JSON.stringify({ collapsed: at, expanded: bt });
      })()`)
      check(
        `V4.24：折叠态 .wg-caret 静态 rotate(180deg)（▾→▴，实测 ${caretAngles.collapsed}）`,
        caretAngles.collapsed === 'matrix(-1, 0, 0, -1, 0, 0)'
      )
      check(
        `V4.24：展开态 .wg-caret 静态不转（▾，实测 ${caretAngles.expanded}）`,
        caretAngles.expanded === 'none'
      )

      // ② 动画接线：根元素带上相位 class 后，直接子块必须真的播上对应动画
      //    （入场 200ms=--dur-base；退场 120ms=--dur-fast + forwards 防回闪）。
      const wiring = await evalIn(`(() => {
        const app = document.getElementById('app');
        const read = (html, sel) => {
          app.innerHTML = html;
          const el = app.querySelector(sel);
          if (!el) return null;
          const cs = getComputedStyle(el);
          return { name: cs.animationName, dur: cs.animationDuration, fill: cs.animationFillMode };
        };
        return JSON.stringify({
          enterCollapsed: read(${withRootClass(collapsedSkeleton(true), 'wg-enter-collapsed')}, '.wg-collapsed'),
          exitToCollapsed: read(${withRootClass(expandedSkeleton(true), 'wg-exit-to-collapsed')}, '.wg-hd'),
          enterExpanded: read(${withRootClass(expandedSkeleton(true), 'wg-enter-expanded')}, '.wg-hd'),
          exitToExpanded: read(${withRootClass(collapsedSkeleton(true), 'wg-exit-to-expanded')}, '.wg-collapsed')
        });
      })()`)
      check(
        `V4.24：入场接线 wg-enter-collapsed → .wg-collapsed 播 wg-enter-collapsed/200ms（实测 ${wiring.enterCollapsed && wiring.enterCollapsed.name}/${wiring.enterCollapsed && wiring.enterCollapsed.dur}）`,
        wiring.enterCollapsed && wiring.enterCollapsed.name === 'wg-enter-collapsed' && wiring.enterCollapsed.dur === '0.2s'
      )
      check(
        `V4.24：退场接线 wg-exit-to-collapsed → .wg-hd 播 wg-exit-to-collapsed/120ms/forwards（实测 ${wiring.exitToCollapsed && wiring.exitToCollapsed.name}/${wiring.exitToCollapsed && wiring.exitToCollapsed.dur}/${wiring.exitToCollapsed && wiring.exitToCollapsed.fill}）`,
        wiring.exitToCollapsed &&
          wiring.exitToCollapsed.name === 'wg-exit-to-collapsed' &&
          wiring.exitToCollapsed.dur === '0.12s' &&
          wiring.exitToCollapsed.fill === 'forwards'
      )
      check(
        `V4.24：入场接线 wg-enter-expanded → .wg-hd 播 wg-enter-expanded/200ms（实测 ${wiring.enterExpanded && wiring.enterExpanded.name}/${wiring.enterExpanded && wiring.enterExpanded.dur}）`,
        wiring.enterExpanded && wiring.enterExpanded.name === 'wg-enter-expanded' && wiring.enterExpanded.dur === '0.2s'
      )
      check(
        `V4.24：退场接线 wg-exit-to-expanded → .wg-collapsed 播 wg-exit-to-expanded/120ms/forwards（实测 ${wiring.exitToExpanded && wiring.exitToExpanded.name}/${wiring.exitToExpanded && wiring.exitToExpanded.dur}/${wiring.exitToExpanded && wiring.exitToExpanded.fill}）`,
        wiring.exitToExpanded &&
          wiring.exitToExpanded.name === 'wg-exit-to-expanded' &&
          wiring.exitToExpanded.dur === '0.12s' &&
          wiring.exitToExpanded.fill === 'forwards'
      )

      // ---------- V4.25.2 院校色同步（动态验证）----------
      // 为什么必须动态验：单测钉的是**源码文本**，「写了 var(--brand)」不等于
      // 「运行时渐变真的跟着院校色变」。只有把院校色注进真实渲染环境、
      // 再读 computed style，才能证明：
      //   ① 分隔线与艺术字渐变确实随院校色改变（用户诉求本体）；
      //   ② 主色 / 深色端 / 高光点 / 描边 / 柔光 / 光照六处全都跟着变；
      //   ③ 撤销注入后能干净还原（fallback 不残留上一个院校的色）。
      // 注入值取「红色院校」系，与默认中性蓝差异极大，便于肉眼判别是否真联动。
      const reskin = await evalIn(`(() => {
        const app = document.getElementById('app');
        app.innerHTML = ${JSON.stringify(collapsedSkeleton(true))};
        const root = document.documentElement;
        const motto = app.querySelector('.wg-motto');
        const rule = app.querySelector('.wg-motto-rule');
        if (!motto) return JSON.stringify({ skipped: 'no .wg-motto' });
        const snap = () => {
          const cs = getComputedStyle(motto);
          const bc = getComputedStyle(motto, '::before');
          const rc = rule ? getComputedStyle(rule, '::before') : null;
          return {
            mottoBg: cs.backgroundImage,
            stroke: cs.webkitTextStrokeColor,
            shadow: cs.textShadow,
            beforeBg: bc.backgroundImage,
            ruleBg: rc ? rc.backgroundImage : null
          };
        };
        const before = snap();
        const inj = {
          '--brand': '#C0392B',
          '--brand-deep': '#7B241C',
          '--motto-hl': '#DA8C84',
          '--motto-stroke': 'rgba(123, 36, 28, 0.28)',
          '--motto-glow': 'rgba(192, 57, 43, 0.18)',
          '--motto-hl-soft': 'rgba(218, 140, 132, 0.42)'
        };
        for (const k in inj) root.style.setProperty(k, inj[k]);
        void document.body.offsetHeight;
        const after = snap();
        for (const k in inj) root.style.removeProperty(k);
        void document.body.offsetHeight;
        const restored = snap();
        return JSON.stringify({ before, after, restored });
      })()`)
      const RB = 'rgb(192, 57, 43)' // 院校主色
      const RD = 'rgb(123, 36, 28)' // 院校深色端
      const RH = 'rgb(218, 140, 132)' // 高光停靠点
      check(
        `V4.25.2：注入院校色后艺术字渐变确实改变（实测 ${String(reskin.after && reskin.after.mottoBg).slice(0, 60)}…）`,
        reskin.after && reskin.before && reskin.after.mottoBg !== reskin.before.mottoBg
      )
      check(
        `V4.25.2：渐变含院校主色 ${RB}（两端 40%/64%）`,
        !!(reskin.after && reskin.after.mottoBg && reskin.after.mottoBg.includes(RB))
      )
      check(
        `V4.25.2：渐变含院校深色端 ${RD}（0%/100%）`,
        !!(reskin.after && reskin.after.mottoBg && reskin.after.mottoBg.includes(RD))
      )
      check(
        `V4.25.2：渐变含院校高光点 ${RH}（52%）`,
        !!(reskin.after && reskin.after.mottoBg && reskin.after.mottoBg.includes(RH))
      )
      check(
        `V4.25.2：★ 分隔线渐变随院校色改变（实测 ${String(reskin.after && reskin.after.ruleBg).slice(0, 60)}…）`,
        !!(reskin.after && reskin.before && reskin.after.ruleBg !== reskin.before.ruleBg &&
          reskin.after.ruleBg && reskin.after.ruleBg.includes(RB))
      )
      check(
        `V4.25.2：描边层随院校深色改变（实测 ${reskin.after && reskin.after.stroke}）`,
        !!(reskin.after && reskin.after.stroke && reskin.after.stroke.includes('123, 36, 28'))
      )
      // ⚠️ 匹配用「色值三元组」而不是 'rgb(r, g, b)'：
      //   computed 的 text-shadow 是 rgba(...) 形式（'rgba(192, 57, 43, 0.18)'），
      //   其中 'rgba(' 的第 4 个字符是 'a' 而非 '('，includes('rgb(...)') 必然落空 ——
      //   那是断言写错，不是样式没生效（曾据此误判过一次）。
      check(
        `V4.25.2：柔光层随院校主色改变（实测 ${String(reskin.after && reskin.after.shadow).slice(0, 70)}）`,
        !!(reskin.after && reskin.after.shadow && reskin.after.shadow.includes('192, 57, 43'))
      )
      check(
        `V4.25.2：光照层随院校高光改变`,
        !!(reskin.after && reskin.before && reskin.after.beforeBg !== reskin.before.beforeBg)
      )
      check(
        'V4.25.2：撤销注入后干净还原（fallback 不残留上一个院校的色）',
        !!(reskin.restored && reskin.before && reskin.restored.mottoBg === reskin.before.mottoBg)
      )

      // ③ reduced-motion 降级：全局规则（tokens.css）必须命中挂件文档 ——
      //    把 animation-duration 压到 0.01ms；渲染层侧同步把 setTimeout 归零
      //    （src/lib/widgetTransition.ts 的 switchExitDelay，由单测钉住）。
      //    ★ 0.01ms 的 computed 值是 '1e-05s'（Chromium 统一换算成秒、科学计数），
      //      不是字面 '0.01ms' —— 三种等价写法都认，关键是「被压没了」这个事实。
      await cdp.send('Emulation.setEmulatedMedia', {
        media: '',
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
      })
      const reduced = await evalIn(`(() => {
        const app = document.getElementById('app');
        app.innerHTML = ${withRootClass(collapsedSkeleton(true), 'wg-enter-collapsed')};
        const el = app.querySelector('.wg-collapsed');
        const cs = getComputedStyle(el);
        return JSON.stringify({ dur: cs.animationDuration, name: cs.animationName });
      })()`)
      await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [] })
      const reducedOk = ['1e-05s', '0.00001s', '0.01ms'].includes(reduced.dur)
      check(
        `V4.24：reduced-motion 下入场动画时长被压没（实测 ${reduced.dur}，动画名仍为 ${reduced.name}）`,
        reducedOk && reduced.name === 'wg-enter-collapsed'
      )
    }

    console.log('\n=== 总体结论：' + (allOk ? '全部判据通过 ✓' : '存在未过判据 ✗') + ' ===')
    if (!allOk) {
      for (const l of failLines) console.log('  ✗ ' + l)
      throw new Error(`探针存在未过判据（${failLines.length} 项）`)
    }
  } finally {
    if (cdp) cdp.close()
    child.kill('SIGKILL')
    cleanup()
  }
}

main().catch((e) => {
  console.error('PROBE_ERROR', e)
  process.exit(1)
})
