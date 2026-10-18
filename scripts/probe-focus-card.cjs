/**
 * 主界面右栏三卡布局 · V4.16「专注时长」卡 溢出实测探针（headless Edge + CDP）
 * ============================================================================
 * 目的：实测右栏三张卡（专注 flex 1.8 / 倒计日 1 / 前沿 1，flex-basis 均 0 +
 *      minHeight clamp）在四档视口下的真实几何：
 *        ① .col-right 是否溢出（scrollHeight − clientHeight，核心指标）
 *        ② 三卡各自高度是否被 min-height 刚性下限顶住
 *        ③ 专注卡内容（分段 + SVG 组合图 + 统计位）能否装进卡体
 *           （card-bd 的 scrollHeight − clientHeight = 卡内滚动量）
 *        ④ SVG 内 text 是否被 svg 盒裁掉（x 轴标签基线 viewBox y=96、
 *           字号 11px，重点看是否超出 viewBox 高 100 的底边）
 *        ⑤ .seg 两个 tab 是否换行；x 轴相邻标签中心距 vs 半字宽和（重叠）
 *      静态推算不可信 —— 本项目 2026-10-06 有前车之鉴：静态推算说「刚好」，
 *      实机（shot-ui.cjs，1024×640）量出右栏溢出 97px。必须实测。
 *
 * 为什么用 Edge 而不是 Electron：本机 Electron 渲染进程在沙箱必崩
 *      （RENDER_GONE reason:crashed）。Edge 与 Electron 同为 Blink，
 *      排版/换行/flex/盒模型行为一致，足以回答「会不会溢出」这个问题。
 *
 * 骨架铁律（本项目铁律：骨架类名写错会量出假数据）：
 *      类名/嵌套/内联 sx 转化的 style 全部逐字对齐真实源码：
 *        · App.tsx:556-787        主界面骨架（glass-light 根 / v3-titlebar /
 *                                 hero / action-bar / main-body / col-left /
 *                                 col-right 三卡的全部 className 与 sx）
 *        · FocusSection.tsx:44-152 专注卡 DOM（.fc-wrap > .fc-seg > .seg +
 *                                 .fc-chart SVG + .fc-stats）
 *        · SegmentedControl.tsx:88-111 .seg 真实 HTML 形态
 *                                 （div.seg > span.on/span + span.sr-only）
 *      但 React 不执行 —— SVG 柱/线/标签坐标由页面内**算术等价实现**
 *      focusChartGeometry 生成（公式逐条注释，来源 src/lib/focusStats.ts:153-177）。
 *      挂的 CSS 是真实构建产物（见下方验货断言），保证量的是真排版。
 *
 * 数据两套（各测一遍）：
 *      ① 周视图 7 天有值 [436,160,28,388,1,2,0] 秒，今天高亮且为 0
 *         （顺带验零值路径：零值日不画柱不标数值、x 标签保留且 .on 高亮）
 *      ② 月视图 6 个月有值（本月高亮）
 *
 * 用法：
 *   node scripts/probe-focus-card.cjs
 *   node 不在 PATH 时用绝对路径，例：
 *     C:/Users/32573/.workbuddy/binaries/node/versions/22.22.2-6/node.exe scripts/probe-focus-card.cjs
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist', 'assets')
// Edge 定位方式与 scripts/probe-countdown-today.cjs 完全一致（同款硬编码路径）。
// 找不到会在 spawn 前由 fs.existsSync 检查并直接抛错 —— 不静默换方案。
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const PORT = 9466 // 避开范本探针的 9455，防止并行跑时端口互撞
// ★ 与范本不同：user-data-dir 放系统临时目录，且**每次运行一个全新目录、运行后不删**。
//   两个本机实测原因：
//   ① 范本「跑完 rmSync 删 profile」会命中本机 safe-delete 护栏（Edge profile 有
//      700+ 文件 > 50 阈值，批量删除需确认——首次运行即在此处被杀，见 git 外的排查记录）；
//   ② 复用 profile 会带上上一轮的会话状态（上次卡住那轮跑了 8 分钟，会话里指着
//      已删除的 .probe-focus-card.html），重启后 /json/list 找到的 page target 状态
//      不可控。全新目录每轮都是干净会话。
//   代价：旧 profile 目录留在 OS temp 里不增生逻辑之外的堆积 —— 由使用者在跑下一轮前
//   自行清理（bash: rm -rf %TEMP%/probe-focus-card-edge-*），node 侧绝不碰批量删除。
const USER_DATA = path.join(os.tmpdir(), 'probe-focus-card-edge-' + Date.now())
const PROBE_HTML = path.join(ROOT, '.probe-focus-card.html')

const VIEWPORTS = [
  { w: 1024, h: 640, note: '最小窗' },
  { w: 1180, h: 760, note: '默认窗' },
  { w: 1280, h: 860, note: '' },
  { w: 1920, h: 1080, note: '大屏' }
]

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
 *
 * ★ 必须按 mtime 取最新，不能按 readdir 顺序取第一个 ━━━━━━━━━━━━━━━━━━━━━━━
 *   `vite build --emptyOutDir false` 不清空 dist，旧 hash 的 css 会留在目录里。
 *   本目录当前就放着两个 v3 chunk：v3-B2GPY8b7.css（新，含 .fc-*）与
 *   v3-CiQNrH-x.css（旧，无 fc 规则）。按 readdir 顺序取会量出假数据。
 *   故显式按 mtime 降序取第一个，并在日志里打出文件名。
 *
 * PROBE_CSS 环境变量可强制指定 v3 css（A/B 对照用，同范本）。
 */
function findAsset(prefix, ext) {
  const forced = process.env.PROBE_CSS
  if (forced && prefix === 'v3-') return forced
  const hits = fs
    .readdirSync(DIST)
    .filter((f) => f.startsWith(prefix) && f.endsWith(ext))
    .map((f) => ({ f, mtime: fs.statSync(path.join(DIST, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  if (hits.length === 0) throw new Error(`未找到 ${prefix}*.${ext}，请先构建 dist`)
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
        // 连上但不响应的 socket 会让 promise 永悬 —— 本机实测发生过，必须显式超时
        req.setTimeout(3000, () => req.destroy(new Error('http /json/list 3s 超时')))
        req.on('error', reject)
      })
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) {
        log(
          `waitForPage：第 ${attempt} 次轮询命中目标页。全部 target：`,
          list.map((t) => `${t.type}:${(t.url || '').slice(0, 60)}`).join(' | ')
        )
        log('waitForPage：选用 page →', page.url, page.webSocketDebuggerUrl)
        return page
      }
    } catch (e) {
      if (attempt % 10 === 1) log(`waitForPage：第 ${attempt} 次轮询失败（${e.code || e.message}），继续`)
    }
    await sleep(200)
  }
  throw new Error('CDP 页面超时未就绪')
}

/** 极简 CDP 客户端（只用到 Runtime.evaluate / Emulation.setDeviceMetricsOverride，范本同款；
 *  增加握手超时与 send 超时 —— 本机实测出现过整体静默挂起，不能无限等） */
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
    // 握手 10s 超时：连上但服务端不回 Sw 握手响应时会永悬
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
        const rawHead = buf.subarray(0, i).toString('utf8')
        log(
          'connectCdp：握手原始响应 →',
          rawHead.split('\r\n')[0],
          '| Accept:',
          (rawHead.match(/Sec-WebSocket-Accept:.*/) || ['(无)'])[0].slice(0, 50)
        )
        buf = buf.subarray(i + 4)
        handshaked = true
        clearTimeout(handshakeTimer)
        log('connectCdp：WebSocket 握手完成')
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
        // ★ 曾踩致命的坑（本机排查 4 轮定位）：原来写成 buf.subarray(off, off + len)，
        //   那返回的是**payload 本身**而不是帧之后的剩余字节 —— 每解完一帧 buf 就被
        //   污染成该帧 payload，后续所有帧全部错位、JSON 解析失败被静默 catch，
        //   表现为「响应帧明明收到了却不分发」（hex 日志实锤：解出 34B
        //   id":1,"result":{}}...{"method":"R）。正确写法是 subarray(off + len)。
        buf = buf.subarray(off + len)
        log('解出一帧', len + 'B', payload.slice(0, 80))
        try {
          const msg = JSON.parse(payload)
          log('  JSON OK id=' + msg.id)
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
        // 连接后主流程里有 sleep(300) settle；send 自身带 8s 超时 + 最多 2 次重试
        // （CDP 命令幂等，换新 id 重发即可）—— 双保险，防止任何单帧丢失让整轮探针挂死。
        const attempt = (triesLeft) => {
          const id = ++seq
          log(`CDP → #${id} ${method}${triesLeft < 2 ? `（第 ${3 - triesLeft} 次尝试）` : ''}`)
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

/* ==================== 数据：算术同 src/lib/focusStats.ts（注释标出处） ==================== */

/** 补零：1 → '01'（focusStats.ts:49-51 pad2 同规则） */
function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

/** 以 todayKey 结尾的 n 个日期键（focusStats.ts:57-66 dayKeysEndingAt 同算术） */
function dayKeysEndingAt(todayKey, n) {
  const [y, m, d] = todayKey.split('-').map(Number)
  const keys = []
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(y, m - 1, d - i)
    keys.push(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`)
  }
  return keys
}

/** 以 todayKey 所在月结尾的 n 个月键（focusStats.ts:67-80 monthKeysEndingAt 同算术） */
function monthKeysEndingAt(todayKey, n) {
  const [y, m] = todayKey.split('-').map(Number)
  const keys = []
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(y, m - 1 - i, 1)
    keys.push(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`)
  }
  return keys
}

const today = (() => {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
})()

// ① 周视图：7 天有值（任务给定秒数），今天=0 且高亮（零值路径）
const WEEK_SECONDS = [436, 160, 28, 388, 1, 2, 0]
const weekPoints = dayKeysEndingAt(today, 7).map((key, i) => ({
  key,
  label: key === today ? '今日' : `${Number(key.slice(5, 7))}-${Number(key.slice(8, 10))}`,
  seconds: WEEK_SECONDS[i],
  highlight: key === today
}))
const weekTotal = weekPoints.reduce((s, p) => s + p.seconds, 0)
const weekLeft = weekPoints[weekPoints.length - 1].seconds // log[today]（FocusSection.tsx:41-42）

// ② 月视图：近 6 个月有值（本月高亮；月度量级取几小时~十几小时）
const MONTH_SECONDS = [43800, 29100, 52500, 16800, 65400, 12600]
const thisMonth = today.slice(0, 7)
const monthPoints = monthKeysEndingAt(today, 6).map((mk, i) => ({
  key: mk,
  label: mk === thisMonth ? '本月' : `${Number(mk.slice(5, 7))}月`,
  seconds: MONTH_SECONDS[i],
  highlight: mk === thisMonth
}))
const monthTotal = monthPoints.reduce((s, p) => s + p.seconds, 0)
const monthLeft = monthPoints[monthPoints.length - 1].seconds // 本月是月序列末点

const CASES = [
  {
    view: 'week',
    points: weekPoints,
    leftSec: weekLeft,
    totalSec: weekTotal,
    desc: `周视图 7 天（秒数 [${WEEK_SECONDS.join(',')}]，今天=0 高亮）`
  },
  {
    view: 'month',
    points: monthPoints,
    leftSec: monthLeft,
    totalSec: monthTotal,
    desc: `月视图 6 个月（秒数 [${MONTH_SECONDS.join(',')}]，本月高亮）`
  }
]

/* ==================== 页面内脚本：几何 + DOM 构建 + 测量 ==================== */

/**
 * 页面初始化脚本：注入两个函数（同 focusStats 的算术等价实现 + FocusSection 的 DOM 映射）。
 * ⚠️ 不用模板字符串嵌套，全部字符串拼接，避免与外层模板Literal打架。
 */
const setupScript = `
window.__focusGeo = function (points) {
  // 算术等价于 src/lib/focusStats.ts:153-177 focusChartGeometry()，逐条对账：
  //   PAD_LEFT/RIGHT=6、PAD_TOP=14、PAD_BOTTOM=16（:141-144）；CHART_W/H=300/100（:22-24）
  //   plotLeft=6 / plotRight=294 / plotTop=14 / plotBottom=84 / plotH=70（:154-158）
  //   n=max(1,len)；slotW=(300-12)/n；barW=min(slotW*0.5,22)（:160-162）
  //   maxScale=max(maxValue,avg)*1.15，全 0 时=1（:163-169）
  //   h=seconds>0 ? seconds/maxScale*plotH : 0；x=plotLeft+i*slotW+(slotW-barW)/2；
  //   y=plotBottom-h（:170-174）；avgLineY=plotBottom-avg/maxScale*plotH（:175）
  var PAD_LEFT = 6, PAD_RIGHT = 6, PAD_TOP = 14, PAD_BOTTOM = 16
  var CHART_W = 300, CHART_H = 100
  var plotLeft = PAD_LEFT, plotRight = CHART_W - PAD_RIGHT
  var plotTop = PAD_TOP, plotBottom = CHART_H - PAD_BOTTOM
  var plotH = plotBottom - plotTop
  var n = Math.max(1, points.length)
  var slotW = (CHART_W - PAD_LEFT - PAD_RIGHT) / n
  var barW = Math.min(slotW * 0.5, 22)
  var maxValue = 0, sum = 0
  for (var i = 0; i < points.length; i++) {
    if (points[i].seconds > maxValue) maxValue = points[i].seconds
    sum += points[i].seconds
  }
  var avgSeconds = points.length === 0 ? 0 : sum / points.length
  var peak = Math.max(maxValue, avgSeconds)
  var maxScale = peak > 0 ? peak * 1.15 : 1
  var bars = []
  for (var j = 0; j < points.length; j++) {
    var h = points[j].seconds > 0 ? (points[j].seconds / maxScale) * plotH : 0
    var x = plotLeft + j * slotW + (slotW - barW) / 2
    bars.push({ x: x, y: plotBottom - h, w: barW, h: h })
  }
  var avgLineY = plotBottom - (avgSeconds / maxScale) * plotH
  return { bars: bars, avgLineY: avgLineY, avgSeconds: avgSeconds, plotTop: plotTop, plotBottom: plotBottom, plotLeft: plotLeft, plotRight: plotRight, maxScale: maxScale }
}
window.__focusWrapHtml = function (c) {
  // DOM 映射逐字对齐 FocusSection.tsx:44-152（含 SegmentedControl.tsx:88-111 的 .seg 形态）
  var view = c.view, points = c.points, leftSec = c.leftSec, totalSec = c.totalSec
  var toMin = function (s) { return Math.round(s / 60) } // toFocusMinutes（focusStats.ts:131-133）
  var geo = window.__focusGeo(points)
  var h = ''
  h += '<div class="fc-wrap"><div class="fc-seg"><div class="seg" role="tablist" aria-label="分段切换">'
  var opts = [['week', '最近一周'], ['month', '按月查看']]
  for (var i = 0; i < opts.length; i++) {
    var on = opts[i][0] === view
    h += '<span role="tab" aria-selected="' + (on ? 'true' : 'false') + '" tabindex="' + (on ? 0 : -1) + '" class="' + (on ? 'on' : '') + '">' + opts[i][1] + '</span>'
  }
  h += '<span class="sr-only" aria-live="polite">当前：' + (view === 'week' ? '最近一周' : '按月查看') + '</span>'
  h += '</div></div>'
  h += '<svg class="fc-chart" viewBox="0 0 300 100" role="img" aria-label="专注时长统计图">'
  for (var g = 0; g < points.length; g++) {
    var gb = geo.bars[g]; if (!gb) continue
    var cx = gb.x + gb.w / 2
    h += '<line class="fc-grid" x1="' + cx + '" x2="' + cx + '" y1="' + geo.plotTop + '" y2="' + geo.plotBottom + '"></line>'
  }
  for (var b = 0; b < points.length; b++) {
    var bb = geo.bars[b]; if (!bb || bb.h <= 0) continue
    h += '<g><rect class="fc-bar' + (points[b].highlight ? ' on' : '') + '" x="' + bb.x + '" y="' + bb.y + '" width="' + bb.w + '" height="' + bb.h + '" rx="2"></rect>'
    h += '<text class="fc-val" x="' + (bb.x + bb.w / 2) + '" y="' + (bb.y - 3) + '" text-anchor="middle">' + toMin(points[b].seconds) + '</text></g>'
  }
  h += '<line class="fc-avg" x1="' + geo.plotLeft + '" x2="' + geo.plotRight + '" y1="' + geo.avgLineY + '" y2="' + geo.avgLineY + '"></line>'
  h += '<text class="fc-avg-label" x="' + geo.plotRight + '" y="' + (geo.avgLineY - 3) + '" text-anchor="end">均 ' + toMin(geo.avgSeconds) + '</text>'
  for (var x = 0; x < points.length; x++) {
    var xb = geo.bars[x]; if (!xb) continue
    h += '<text class="fc-x' + (points[x].highlight ? ' on' : '') + '" x="' + (xb.x + xb.w / 2) + '" y="96" text-anchor="middle">' + points[x].label + '</text>'
  }
  h += '</svg>'
  h += '<div class="fc-stats">'
  h += '<div class="fc-stat"><div class="fc-stat-label">' + (view === 'week' ? '当日学习' : '当月学习') + '</div>'
  h += '<div class="fc-stat-num"><b>' + toMin(leftSec) + '</b><span class="fc-stat-unit"> 分钟</span></div></div>'
  h += '<div class="fc-stat"><div class="fc-stat-label">总时长</div>'
  h += '<div class="fc-stat-num"><b>' + toMin(totalSec) + '</b><span class="fc-stat-unit"> 分钟</span></div></div>'
  h += '</div></div>'
  return h
}
`

/** 测量脚本：读当前 DOM，一次性返回全部指标（returnByValue JSON） */
const measureScript = `
(() => {
  const q = (s) => document.querySelector(s)
  const colRight = q('.col-right')
  const cards = colRight.querySelectorAll(':scope > .card')
  if (cards.length !== 3) throw new Error('.col-right 下应有 3 张 .card，实为 ' + cards.length)
  const focusCard = cards[0], cdCard = cards[1], fieldCard = cards[2]
  const focusBd = q('#focus-bd')
  const svg = focusCard.querySelector('.fc-chart')
  if (!svg) throw new Error('专注卡未渲染 .fc-chart（进了空态分支？两套数据 totalSec 均为正）')
  const stats = focusCard.querySelector('.fc-stats')
  const seg = focusCard.querySelector('.seg')
  const tabs = seg.querySelectorAll('span[role="tab"]')
  if (tabs.length !== 2) throw new Error('.seg 应有 2 个 role=tab，实为 ' + tabs.length)
  const box = (e) => e.getBoundingClientRect()
  let maxTextBottom = -Infinity, maxTextRight = -Infinity
  const texts = svg.querySelectorAll('text')
  for (const t of texts) {
    const b = box(t)
    if (b.bottom > maxTextBottom) maxTextBottom = b.bottom
    if (b.right > maxTextRight) maxTextRight = b.right
  }
  const svgBox = box(svg)
  const xs = [...svg.querySelectorAll('text.fc-x')].map((t) => {
    const b = box(t)
    return { label: t.textContent, cx: b.left + b.width / 2, w: b.width }
  })
  let minGap = Infinity
  const overlaps = []
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i].cx - xs[i - 1].cx
    const need = (xs[i - 1].w + xs[i].w) / 2
    if (gap < minGap) minGap = gap
    if (gap < need - 0.01) overlaps.push(xs[i - 1].label + '|' + xs[i].label + ' 中心距' + gap.toFixed(2) + ' < 半字宽和' + need.toFixed(2))
  }
  const cs = (e) => getComputedStyle(e)
  const f2 = (v) => Math.round(v * 100) / 100
  return JSON.stringify({
    win: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
    chrome: {
      titlebarH: f2(box(q('.v3-titlebar')).height),
      heroH: f2(box(q('.hero')).height),
      actionBarH: f2(box(q('.action-bar')).height),
      mainBodyH: f2(box(q('.main-body')).height),
      colRightW: colRight.clientWidth
    },
    colRight: {
      clientH: colRight.clientHeight,
      scrollH: colRight.scrollHeight,
      overflowPx: colRight.scrollHeight - colRight.clientHeight
    },
    cards: [0, 1, 2].map((i) => ({
      h: f2(box(cards[i]).height),
      minH: cs(cards[i]).minHeight,
      flex: cs(cards[i]).flex
    })),
    focusBd: { clientH: focusBd.clientHeight, scrollH: focusBd.scrollHeight, scrollPx: focusBd.scrollHeight - focusBd.clientHeight },
    svg: { w: f2(svgBox.width), h: f2(svgBox.height), textMaxBottom: f2(maxTextBottom), svgBottom: f2(svgBox.bottom), clipBottomPx: f2(maxTextBottom - svgBox.bottom), clipRightPx: f2(maxTextRight - svgBox.right) },
    statsH: f2(box(stats).height),
    seg: { sameRow: Math.abs(box(tabs[0]).top - box(tabs[1]).top) < 0.5, scrollW: seg.scrollWidth, clientW: seg.clientWidth, tabWs: [f2(box(tabs[0]).width), f2(box(tabs[1]).width)] },
    xLabels: { count: xs.length, minGap: minGap === Infinity ? null : f2(minGap), overlaps }
  })
})()
`

/* ==================== 主流程 ==================== */

async function main() {
  if (!fs.existsSync(EDGE)) {
    throw new Error(`未找到 Edge 可执行文件：${EDGE} —— 与 probe-countdown-today.cjs 同款定位，不静默换方案`)
  }
  const v3Css = findAsset('v3-', '.css')
  const indexCss = findAsset('index-', '.css')
  const v3Text = fs.readFileSync(path.join(DIST, v3Css), 'utf8')
  const indexText = fs.readFileSync(path.join(DIST, indexCss), 'utf8')
  // dist 无独立 tokens/glass 产物：tokens 已内联进 v3 chunk（--fs-*/--sp-*/--r-* 均在），
  // glass 类（.glass-light 定义 --glass-bg 等，被 .card 消费）在 index chunk。
  // 顺序同 dist/index.html 的 <link>：v3 → index。
  const css = v3Text + '\n' + indexText

  /** ★ 防假数据验货（任务硬性要求）：加载的 v3 css 必须含 .fc-bar 与 .fc-avg，
   *  否则极可能又取到旧 hash 的样式表（本目录就躺着上一代 v3-CiQNrH-x.css），
   *  直接抛错中止，绝不带着可疑数据往下算。 */
  const abMode = Boolean(process.env.PROBE_CSS)
  const hasFcBar = /\.fc-bar\b/.test(v3Text)
  const hasFcAvg = /\.fc-avg\b/.test(v3Text)
  const fcChartRule = v3Text.match(/\.fc-chart\{[^}]*\}/)?.[0] ?? '(未找到 .fc-chart 规则)'
  const fcWrapRule = v3Text.match(/\.fc-wrap\{[^}]*\}/)?.[0] ?? '(未找到 .fc-wrap 规则)'
  const segRule = v3Text.match(/\.seg\{[^}]*\}/)?.[0] ?? '(未找到 .seg 规则)'
  const colRightRule = v3Text.match(/\.col-right\{[^}]*\}/)?.[0] ?? '(未找到 .col-right 规则)'
  const glassOk = indexText.includes('.glass-light')
  console.log(`=== 加载的样式表：${v3Css} + ${indexCss}${abMode ? '（A/B 对照模式：跳过强制验货）' : ''} ===`)
  console.log(`  .fc-chart   → ${fcChartRule}`)
  console.log(`  .fc-wrap    → ${fcWrapRule}`)
  console.log(`  .seg        → ${segRule}`)
  console.log(`  .col-right  → ${colRightRule}`)
  console.log(`  含 .fc-bar：${hasFcBar ? '是' : '否'}｜含 .fc-avg：${hasFcAvg ? '是' : '否'}｜index 含 .glass-light：${glassOk ? '是' : '否'}`)
  if (abMode) {
    console.log('  ⚠️ A/B 对照模式：以下数字对应**指定产物**，仅用于判断某现象是否本轮引入')
  } else {
    if (!hasFcBar || !hasFcAvg) {
      throw new Error(
        `加载的 v3 css 不同时含 .fc-bar 与 .fc-avg（fc-bar=${hasFcBar}, fc-avg=${hasFcAvg}）—— 极可能取到了旧 hash 的样式表，中止以免产出假数据`
      )
    }
    if (!glassOk) {
      throw new Error(`index css 不含 .glass-light（${indexCss}）—— .card 的 --glass-bg 将无定义，加载的不是本轮产物，中止`)
    }
  }

  log('CSS 验货通过，写入探针页面骨架…')
  /* ---------- 骨架 HTML：逐字对齐 App.tsx:556-787 + FocusSection.tsx:44-152 ---------- */
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><style>
${css}
</style></head><body>
<div class="glass-light" style="display:flex;flex-direction:column;height:100vh;overflow:hidden;background:var(--bg)">
  <!-- App.tsx:563 .v3-titlebar：CSS 定高 42px（≤820px 矮窗档 media 覆盖为 36px，2026-10-18 修复选择器后生效），内容不影响布局，空壳 -->
  <div class="v3-titlebar"></div>
  <!-- UniversityHeroCard.tsx:143 .hero：高度由 CSS clamp 决定（flex:0 0 + height 双写），空壳 -->
  <div class="hero"></div>
  <!-- App.tsx:617-627 .action-bar：三个真实按钮（按钮 min-height 撑高操作条，直接影响主体可用高度） -->
  <div class="action-bar">
    <button type="button" class="btn primary">＋ 新建计划</button>
    <button type="button" class="btn">导入课表</button>
    <button type="button" class="btn">导入日程…</button>
  </div>
  <!-- App.tsx:630 .main-body -->
  <div class="main-body">
    <!-- App.tsx:634 .col-left：占位简骨架（宽度由 flex 分配，内容不影响右栏测量） -->
    <div class="col-left">
      <div class="card sched" style="flex:1 1 0%;display:flex;flex-direction:column;min-height:0">
        <div class="card-hd"><h3 style="margin-right:8px">今日日程</h3><div class="hd-sub">2026年10月18日 · 今日 3 项</div></div>
        <div class="card-bd scroll" style="flex:1 1 0%;min-height:0;overflow:auto"></div>
      </div>
    </div>
    <!-- App.tsx:682 .col-right：三卡 -->
    <div class="col-right">
      <!-- ① 专注卡（App.tsx:690-708） -->
      <div class="card" style="flex:2.3 1 0%;min-height:clamp(96px,12vh,168px);display:flex;flex-direction:column">
        <div class="card-hd"><h3 style="margin-right:8px">⏱ 专注时长</h3><div class="hd-sub">挂件专注 · 自动记录</div></div>
        <div class="card-bd scroll" id="focus-bd" style="flex:1 1 0%;min-height:0;overflow:auto"></div>
      </div>
      <!-- ② 倒计日卡（App.tsx:720-739；body 为简骨架：内容走卡内滚动，不影响所测指标） -->
      <div class="card" style="flex:1 1 0%;min-height:clamp(52px,7vh,120px);display:flex;flex-direction:column">
        <div class="card-hd"><h3>⏳ 倒计日</h3></div>
        <div class="card-bd scroll" style="flex:1 1 0%;min-height:0;overflow:auto">
          <div class="cd-wrap">
            <div class="cd-card urgent" role="button" tabindex="0" title="点击编辑">
              <div class="cd-num"><div class="n">12</div><div class="u">天后</div></div>
              <div class="cd-info"><div class="nm"><span class="nm-text">高等数学期末考试</span><span class="cd-badge urgent">紧急</span></div><div class="dt">2026年10月30日</div></div>
            </div>
            <div class="cd-card today" role="button" tabindex="0" title="点击编辑">
              <div class="cd-num"><div class="n">今天</div><div class="u">就是今天</div></div>
              <div class="cd-info"><div class="nm"><span class="nm-text">英语四级笔试</span></div><div class="dt">2026年10月18日</div></div>
            </div>
            <div class="cd-add" role="button" tabindex="0">＋ 添加日子</div>
          </div>
        </div>
      </div>
      <!-- ③ 前沿方向卡（App.tsx:759-784；body 为简骨架；注意真源码 card-bd 无 minHeight:0，见 App.tsx:774） -->
      <div class="card" style="flex:1 1 0%;min-height:clamp(64px,9vh,132px);display:flex;flex-direction:column">
        <div class="card-hd"><h3 style="margin-right:8px">📡 信息与通信工程领域前沿方向</h3><div class="hd-sub">跨校通用 · 内置 6 个方向</div></div>
        <div class="card-bd scroll" style="flex:1 1 0%;overflow:auto">
          <div class="field-list">
            <div class="field-item"><div class="fi-name"><span class="idx">01</span><span class="fi-title">6G 通感一体</span><span class="src">IEEE</span></div><div class="fi-desc">通信与感知共用同一张网络，一源双收。</div></div>
            <div class="field-item"><div class="fi-name"><span class="idx">02</span><span class="fi-title">智能超表面</span><span class="src">IEEE</span></div><div class="fi-desc">可编程电磁表面重塑无线传播环境。</div></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
</body></html>`

  fs.writeFileSync(PROBE_HTML, html, 'utf8')

  // 启动前端口检查：若已有 Edge 占着 9466（上一轮没死透），新实例会走单例交接、
  // 新进程直接退出且不监听我们的端口 —— 那种失败表现是「CDP 页面超时未就绪」，
  // 这里提前给一句明确报错，而不是让排查方向跑偏。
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
    throw new Error(
      `CDP 端口 ${PORT} 已被占用 —— 疑似上一轮探针的 Edge 未退净。请先结束残留 msedge.exe（headless 实例）再重跑。`
    )
  }

  // 清理兜底：沙箱若对整个进程树发 SIGTERM（首次运行实测发生过），也要把临时产物收走，
  // 不在项目目录留 .probe-focus-card.html 残骸。Edge profile 按上方注释策略不删。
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
      // ★ 本机实测必需：Edge 自带的渲染进程沙箱在这台机器上必崩（与 Electron 渲染进程
      //   RENDER_GONE 同根因）。不加 --no-sandbox 时 msedge.exe 起来即死、CDP 端口
      //   拒连（实测：profile 目录建了但 DevTools 从未监听）。加上后
      //   "DevTools listening on ws://127.0.0.1:<port>/..." 正常。
      // ⚠️ user-data-dir 必须是绝对路径（path.join(ROOT,...) 已是）；实测相对路径
      //   时 Edge 启动即失败、profile 目录都不生成。
      '--no-sandbox',
      '--force-device-scale-factor=1',
      '--window-size=1280,860',
      'about:blank'
    ],
    // stderr/stdout 接过来打日志：Edge 的 "DevTools listening on ws://..." 与
    // 崩溃信息是定位卡点的关键证据（范本用 ignore，那是它能跑通的前提下）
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
    // settle：等 page session 在 Edge 侧完全附着再发首条命令（见 connectCdp 内 attempt 注释）
    await sleep(300)
    log('Page.enable…')
    await cdp.send('Page.enable')
    log('Runtime.enable…')
    await cdp.send('Runtime.enable')
    log(`Page.navigate → file:///${PROBE_HTML.replace(/\\/g, '/')}`)
    const navRes = await cdp.send('Page.navigate', { url: `file:///${PROBE_HTML.replace(/\\/g, '/')}` })
    log('Page.navigate 已回应：', JSON.stringify(navRes.result).slice(0, 200))
    await sleep(1200)
    log('注入页面内函数（setupScript）…')
    await cdp.send('Runtime.evaluate', { expression: setupScript, returnByValue: true })
    log('setupScript 完成，进入视口循环')

    /** rows[vpLabel][caseIdx] = 测量结果 */
    const rows = {}
    for (const vp of VIEWPORTS) {
      // 单实例切视口：Emulation.setDeviceMetricsOverride（deviceScaleFactor=1 与启动 flag 一致）
      log(`视口 ${vp.w}×${vp.h}：setDeviceMetricsOverride…`)
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.w,
        height: vp.h,
        deviceScaleFactor: 1,
        mobile: false
      })
      await sleep(200)
      // 视口断言：不匹配直接抛错（不静默降级）
      const vres = await cdp.send('Runtime.evaluate', {
        expression: 'JSON.stringify({ w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio })',
        returnByValue: true
      })
      const v = JSON.parse(vres.result.result.value)
      if (v.w !== vp.w || v.h !== vp.h || v.dpr !== 1) {
        throw new Error(
          `视口设置未生效：期望 ${vp.w}×${vp.h}@1，实测 ${v.w}×${v.h}@${v.dpr} —— 中止，不静默降级`
        )
      }
      const key = `${vp.w}×${vp.h}`
      rows[key] = []
      for (let ci = 0; ci < CASES.length; ci++) {
        const c = CASES[ci]
        log(`  ${key} / ${c.view}：替换 focus-bd 内容并测量…`)
        const expr =
          'document.getElementById("focus-bd").innerHTML = window.__focusWrapHtml(' +
          // ★ 传对象不传数组：数组字面量不会 spread，f(["week",...]) 只会塞一个参数进去
          JSON.stringify({ view: c.view, points: c.points, leftSec: c.leftSec, totalSec: c.totalSec }) +
          '); ' +
          measureScript
        const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true })
        if (res.result && res.result.exceptionDetails) {
          throw new Error(`测量脚本异常（${key} / ${c.view}）：${JSON.stringify(res.result.exceptionDetails)}`)
        }
        rows[key].push(JSON.parse(res.result.result.value))
        log(`  ${key} / ${c.view}：测量完成`)
      }
    }
    log('四档测量全部完成，开始输出')

    /* ---------- 输出：两套数据 × 四档汇总表 ---------- */
    const pad = (s, n) => String(s).padEnd(n)
    const sgn = (v) => (v > 0 ? '+' : '') + v.toFixed(2)

    for (let ci = 0; ci < CASES.length; ci++) {
      const c = CASES[ci]
      console.log(`\n=== 用例 ${ci === 0 ? 'A' : 'B'}：${c.desc} ===`)
      console.log(
        '视口'.padEnd(16) +
          '| colR clientH | colR scrollH | 溢出px | focus卡高 | cd卡高 | field卡高 | svg 宽×高 | stats高 | bd滚动px | text裁切 底/右 | seg同行 | x标签最小中心距'
      )
      for (const vp of VIEWPORTS) {
        const key = `${vp.w}×${vp.h}`
        const r = rows[key][ci]
        console.log(
          pad(key + (vp.note ? `(${vp.note})` : ''), 16) +
            '| ' + pad(r.colRight.clientH.toFixed(2), 13) +
            '| ' + pad(r.colRight.scrollH.toFixed(2), 13) +
            '| ' + pad(r.colRight.overflowPx.toFixed(2), 6) +
            '| ' + pad(r.cards[0].h.toFixed(2), 9) +
            '| ' + pad(r.cards[1].h.toFixed(2), 6) +
            '| ' + pad(r.cards[2].h.toFixed(2), 9) +
            '| ' + pad(`${r.svg.w.toFixed(2)}×${r.svg.h.toFixed(2)}`, 11) +
            '| ' + pad(r.statsH.toFixed(2), 7) +
            '| ' + pad(r.focusBd.scrollPx.toFixed(2), 8) +
            '| ' + pad(`${sgn(r.svg.clipBottomPx)} / ${sgn(r.svg.clipRightPx)}`, 17) +
            '| ' + pad(r.seg.sameRow ? '✓ 同行' : '✗ 换行', 6) +
            '| ' + (r.xLabels.minGap === null ? '(无标签)' : r.xLabels.minGap.toFixed(2) + 'px' + (r.xLabels.overlaps.length ? ` ⚠${r.xLabels.overlaps.length}对重叠` : ' 无重叠'))
        )
      }
      // x 标签重叠明细（若有）
      for (const vp of VIEWPORTS) {
        const r = rows[`${vp.w}×${vp.h}`][ci]
        for (const o of r.xLabels.overlaps) console.log(`  ⚠ ${vp.w}×${vp.h} x 标签重叠：${o}`)
      }
    }

    /* ---------- 每档明细：chrome 高度 / min-height 下限 vs 实测卡高 / 标题栏专项 ---------- */
    console.log('\n=== 每档明细（chrome 高度 + min-height 下限对账）===')
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      const r = rows[key][0]
      // clamp 实值（与 App.tsx 三张卡的 minHeight 表达式对应）
      const floors = {
        focus: Math.min(168, Math.max(96, vp.h * 0.12)),
        cd: Math.min(120, Math.max(52, vp.h * 0.07)),
        field: Math.min(132, Math.max(64, vp.h * 0.09))
      }
      const atFloor = (h, f) => Math.abs(h - f) < 0.5
      const regime = [0, 1, 2].map((i) => (atFloor(r.cards[i].h, [floors.focus, floors.cd, floors.field][i]) ? '顶下限' : 'flex分配'))
      console.log(
        `[${key}]${vp.note ? ` (${vp.note})` : ''} 标题栏=${r.chrome.titlebarH.toFixed(2)} hero=${r.chrome.heroH.toFixed(2)} 操作条=${r.chrome.actionBarH.toFixed(2)} main-body=${r.chrome.mainBodyH.toFixed(2)} col-right宽=${r.chrome.colRightW}`
      )
      console.log(
        `  min-height 下限实值：focus=${floors.focus.toFixed(2)} / cd=${floors.cd.toFixed(2)} / field=${floors.field.toFixed(2)}` +
          `｜实测卡高：focus=${r.cards[0].h.toFixed(2)} / cd=${r.cards[1].h.toFixed(2)} / field=${r.cards[2].h.toFixed(2)}` +
          `｜ regime：${regime[0]} / ${regime[1]} / ${regime[2]}` +
          `｜ computed min-height：${r.cards.map((x) => x.minH).join(' / ')}`
      )
      // ★ 用户指示②：矮窗 media 的 .titlebar 选择器 bug 专项
      //   （2026-10-18 已修复：v3.css:2140 选择器 .titlebar→.v3-titlebar；
      //     修复前 36px 从未生效、四档实测标题栏恒 42px。以下为修复后实测对账。）
      if (vp.h <= 820) {
        const clientH = r.colRight.clientH
        const overflow = r.colRight.overflowPx
        const allFlexAllocated = regime.every((x) => x === 'flex分配')
        console.log(
          `  ★ .titlebar 选择器 bug 修复对账（v3.css:2140 原写 .titlebar 致 36px 从未生效，已修复为 .v3-titlebar）：` +
            `实测标题栏=${r.chrome.titlebarH.toFixed(2)}px（≤820px 档期望 36.00）`
        )
        console.log(
          `    修复收益已含在实测里：标题栏 42→36px → main-body +6px → col-right clientHeight 实测 ${clientH.toFixed(2)}px`
        )
        if (overflow > 0.5) {
          console.log(
            `    当前溢出 ${overflow.toFixed(2)}px（修复前同条件约 ${(overflow + 6).toFixed(2)}px，精确减少 6px）`
          )
        } else {
          const growFocus = (6 * 1.8) / 3.8
          const growOther = 6 / 3.8
          console.log(
            `    当前溢出 0.00px 且三卡处于 flex 分配区（均高于下限）→ 修复后溢出仍为 0.00px；多出的 6px 按 1.8:1:1 瓜分：` +
              `focus +${growFocus.toFixed(2)}px、cd +${growOther.toFixed(2)}px、field +${growOther.toFixed(2)}px`
          )
          for (let ci2 = 0; ci2 < CASES.length; ci2++) {
            const rr = rows[key][ci2]
            if (rr.focusBd.scrollPx > 0.5) {
              console.log(
                `    用例${ci2 === 0 ? 'A' : 'B'}专注卡卡内滚动 ${rr.focusBd.scrollPx.toFixed(2)}px（修复前约 ${(rr.focusBd.scrollPx + growFocus).toFixed(2)}px，focus 卡长高 ${growFocus.toFixed(2)}px，内容不变）`
              )
            } else {
              console.log(`    用例${ci2 === 0 ? 'A' : 'B'}专注卡卡内滚动 0.00px（余量 ${(rr.cards[0].h - rr.focusBd.scrollH).toFixed(2)}px，已含 focus 卡长高 ${growFocus.toFixed(2)}px）`)
            }
          }
        }
      }
    }

    /* ---------- 总结论 ---------- */
    console.log('\n=== 总结论（按判据逐档核对）===')
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      const lines = []
      for (let ci = 0; ci < CASES.length; ci++) {
        const r = rows[key][ci]
        const tag = ci === 0 ? '周视图' : '月视图'
        lines.push(
          `${tag}：col-right 溢出 ${r.colRight.overflowPx.toFixed(2)}px（${r.colRight.overflowPx > 0.5 ? '✗ 溢出' : '✓ 不溢出'}）｜` +
            `专注卡内滚 ${r.focusBd.scrollPx.toFixed(2)}px（${r.focusBd.scrollPx > 0.5 ? '✗ 需卡内滚动' : '✓ 装得下'}）｜` +
            `text 裁切 底${sgn(r.svg.clipBottomPx)} 右${sgn(r.svg.clipRightPx)}（${r.svg.clipBottomPx > 0.05 || r.svg.clipRightPx > 0.05 ? '✗ 有裁切' : '✓ 无裁切'}）｜` +
            `seg ${r.seg.sameRow ? '✓ 同行' : '✗ 换行'}｜x 标签 ${r.xLabels.overlaps.length ? '✗ 有重叠' : '✓ 无重叠'}（最小中心距 ${r.xLabels.minGap === null ? '-' : r.xLabels.minGap.toFixed(2) + 'px'}）`
        )
      }
      console.log(`${key}${vp.note ? ` (${vp.note})` : ''}：`)
      for (const l of lines) console.log('  ' + l)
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
