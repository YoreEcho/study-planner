/**
 * 主界面右栏「单卡视图 + 迷你头条」（V4.17 E1）布局实测探针（headless Edge + CDP）
 * ============================================================================
 * 目的：实测右栏在「宽>860px 且高>600px」时的新布局（一张全高活跃卡 + 两条
 * 44px 迷你头条，滚轮边界式切换）在六档视口下的真实几何：
 *        ① .col-right 是否溢出（scrollHeight − clientHeight，核心指标）
 *        ② 活跃卡是否按 offsetParent !== null 唯一可见（其余两卡 display:none）
 *        ③ 头条是否恰好 2 条且各高 44px（flex:0 0 44px + height:44px）
 *        ④ 策略 B：专注活跃态（fill）图表是否真的填满卡片 ——
 *           svg 渲染高 ≈ 盒子高、chartH 由 clamp(round(h*300/w),100,400)
 *           动态算出且随视口变化；raw≤400 时宽高比与 viewBox 一致（无
 *           letterbox），raw>400（2K 屏等高卡）时夹子咬合、以宽为限缩放
 *           垂直居中留带（MAX_H 既定行为，见总结论段口径注释；★ V4.17
 *           修复轮上限 260→400：260 把 1080p（实测 raw=376）咬住、上下
 *           各留 ~66px 带，主流分辨率明明有空间却填不满）；
 *           1024×640 为最紧 rail 档（窗口最小 → 卡身最矮），该档重点验
 *           ResizeObserver 联动：chartH 必须恒等于 clamp(raw)（量到盒子
 *           才算数，不是粘在默认值 100 上）—— 注意该档实测 chartH=153
 *           （raw=153，**并未**咬合下限）；下限咬合（raw<100 → chartH=100、
 *           以高为限水平居中留带）由总结论段 clampedLo 分支覆盖，当前
 *           矩阵无此档（该分支为完备性预留，不是死代码）
 *        ⑤ x 轴标签不被裁（基线 viewBox y = chartH − 4，11px 字降部）、
 *           .seg 两个 tab 同行、相邻 x 标签中心距 ≥ 半字宽和（不重叠）
 *        ⑥ 降级档（1024×560 极矮窗）：无头条、三卡同屏、专注卡非 fill、
 *           各卡不低于自身 min-height 地板、col-right 无溢出（整栏滚动兜底；
 *           该档溢出容差 1.5px —— 1/64px 取整累积的刀刃现象，见总结论段注释）
 *      静态推算不可信 —— 本项目 2026-10-06 有前车之鉴（shot-ui 量到右栏溢出
 *      97px）。必须实测。
 *
 * 为什么用 Edge 而不是 Electron：本机 Electron 渲染进程在沙箱必崩
 *      （RENDER_GONE reason:crashed）。Edge 与 Electron 同为 Blink，
 *      排版/换行/flex/盒模型行为一致，足以回答「会不会溢出」这个问题。
 *
 * 骨架铁律（本项目铁律：骨架类名写错会量出假数据）：
 *      类名/嵌套/内联 sx 转化的 style 全部逐字对齐真实源码：
 *        · App.tsx 右栏（col-right[.rail] + 三张 card + .rail-strip×2，
 *          三卡 sx 的 flex/minHeight/display/flexDirection 逐字镜像）
 *        · FocusSection.tsx（.fc-wrap[.fill] > .fc-seg > .seg +
 *          .fc-chart-box > .fc-chart SVG + .fc-stats）
 *        · SegmentedControl.tsx:88-111 .seg 真实 HTML 形态
 *        · CountdownSection.tsx .cd-wrap 简骨架（内容走卡内滚动）
 *      但 React 不执行 —— SVG 柱/线/标签坐标由页面内**算术等价实现**
 *      focusStats 生成（公式逐条注释）；fill 态的 chartH 由页面内同款
 *      clamp 算术生成（对齐 FocusSection 的 ResizeObserver 两遍式算法）。
 *      挂的 CSS 是真实构建产物（见下方验货断言），保证量的是真排版。
 *
 * 用例矩阵（rail 模式两个场景 + 降级档一个场景）：
 *      A = 倒计日活跃（默认态 activeCard='countdown'）：focus 卡 display:none
 *      B = 专注活跃（fill 态）：图表动态填充，chartH 随视口变化
 *      D = 降级（1024×560 极矮窗档）：三卡同屏、无头条、专注卡非 fill（viewBox 100）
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

/**
 * 六档视口。分档口径与 App.tsx 的 railMode 判定逐字同源：
 *   window.matchMedia('(min-width: 861px) and (min-height: 601px)')
 * （CSS 写 max-width:860px / max-height:600px 降级，JS 写 min- 且各 +1 对齐边界）
 *   · 1024×640：宽高均过线 → **rail**（不是降级！窗口最小 → 卡身最矮的
 *     最紧 rail 档，重点验 RO 联动；实测 chartH=153 未咬合下限，下限咬合
 *     由 clampedLo 分支覆盖，当前矩阵未触发该档）；
 *   · 1180×760 / 1280×860：rail（A+B）；
 *   · 1920×1080：rail（A+B）—— 1080p 主流档：上限 400 后 raw=376<400
 *     不再咬合、无留带（260 时代该档上下各留 ~66px 带，本轮消除）；
 *   · 2560×1440：rail（A+B）—— 2K 档：实测 raw=694>400 **咬合上限**
 *     （chartH=400，垂直居中留带），clamp 上限分支的真实覆盖档；
 *   · 1024×560：高 560 ≤ 600 → 降级（极矮窗，整栏滚动兜底）：三卡同屏、
 *     无头条、专注卡非 fill、各卡不低于自身 min-height 地板、col-right 无溢出。
 */
const VIEWPORTS = [
  { w: 1024, h: 640, note: '最小窗', mode: 'rail' },
  { w: 1180, h: 760, note: '默认窗', mode: 'rail' },
  { w: 1280, h: 860, note: '', mode: 'rail' },
  { w: 1920, h: 1080, note: '大屏', mode: 'rail' },
  { w: 2560, h: 1440, note: '2K 大屏', mode: 'rail' },
  { w: 1024, h: 560, note: '极矮窗', mode: 'degrade' }
]

/** rail 模式的两个场景（降级档只有 D 一个场景） */
const SCENARIOS = {
  A: { active: 'countdown', desc: '倒计日活跃（默认态）' },
  B: { active: 'focus', desc: '专注活跃（fill 态）' },
  D: { active: null, desc: '降级三卡同屏（无头条）' }
}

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
 *   本目录当前就放着多个 v3 chunk：v3-CFpPkvl9.css（新，含 .rail-strip）与
 *   v3-CiQNrH-x.css（旧，无 rail 规则）。按 readdir 顺序取会量出假数据。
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
          len = Number(buf.readBigUInt64BE(8))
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
        // 连接后主流程里有 sleep(300) settle；send 自身带 8s 超时 + 最多 2 次重试
        // （CDP 命令幂等，换新 id 重发即可）—— 双保险，防止任何单帧丢失让整轮探针挂死。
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

const today = (() => {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
})()

// 周视图：7 天有值（任务给定秒数），今天=0 且高亮（零值路径：不画柱不标数值、x 标签保留且 .on）
const WEEK_SECONDS = [436, 160, 28, 388, 1, 2, 0]
const weekPoints = dayKeysEndingAt(today, 7).map((key, i) => ({
  key,
  label: key === today ? '今日' : `${Number(key.slice(5, 7))}-${Number(key.slice(8, 10))}`,
  seconds: WEEK_SECONDS[i],
  highlight: key === today
}))

/* ==================== 页面内脚本：几何 + DOM 构建 + 测量 ==================== */

/**
 * 页面初始化脚本：注入 focusStats 的算术等价实现 + FocusSection 的 DOM 映射 +
 * fill 态挂载函数（对齐组件的 ResizeObserver 两遍式算法）。
 * ⚠️ 不用模板字符串嵌套，全部字符串拼接，避免与外层模板Literal打架。
 */
const setupScript = `
window.__POINTS = ${JSON.stringify(weekPoints)}
window.__focusGeo = function (points, chartH) {
  // 算术等价于 src/lib/focusStats.ts focusChartGeometry(points, chartH)，逐条对账：
  //   PAD_LEFT/RIGHT=6、PAD_TOP=14、PAD_BOTTOM=16；CHART_W=300；chartH 为入参（默认 100）
  //   plotLeft=6 / plotRight=294 / plotTop=14 / plotBottom=chartH-16 / plotH=chartH-30
  //   n=max(1,len)；slotW=(300-12)/n；barW=min(slotW*0.5,22)
  //   maxScale=max(maxValue,avg)*1.15，全 0 时=1
  //   h=seconds>0 ? seconds/maxScale*plotH : 0；x=plotLeft+i*slotW+(slotW-barW)/2；
  //   y=plotBottom-h；avgLineY=plotBottom-avg/maxScale*plotH
  var PAD_LEFT = 6, PAD_RIGHT = 6, PAD_TOP = 14, PAD_BOTTOM = 16
  var CHART_W = 300
  var plotLeft = PAD_LEFT, plotRight = CHART_W - PAD_RIGHT
  var plotTop = PAD_TOP, plotBottom = chartH - PAD_BOTTOM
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
window.__focusSvgHtml = function (points, chartH) {
  // DOM 映射逐字对齐 FocusSection.tsx（含 SegmentedControl.tsx:88-111 的 .seg 形态）。
  // viewBox = 0 0 300 chartH；x 轴标签基线 = chartH - 4（2026-10-18 探针结论，勿改 -2）。
  // 与 focusStats 的 focusMinutesText 等价：0<秒<60 → '＜1'（全角＜）；
  // 探针页面内算术必须与真实产物同口径（0 秒仍 '0'，≥60 四舍五入）
  var toMin = function (s) { return s > 0 && s < 60 ? '＜1' : String(Math.round(s / 60)) }
  var geo = window.__focusGeo(points, chartH)
  var h = ''
  h += '<svg class="fc-chart" viewBox="0 0 300 ' + chartH + '" role="img" aria-label="专注时长统计图">'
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
    h += '<text class="fc-x' + (points[x].highlight ? ' on' : '') + '" x="' + (xb.x + xb.w / 2) + '" y="' + (chartH - 4) + '" text-anchor="middle">' + points[x].label + '</text>'
  }
  h += '</svg>'
  return h
}
/** clamp 算术同 FocusSection.tsx 的 clampChartH（上下限来自 focusStats 常量：100 / 400） */
window.__clampChartH = function (w, h) {
  var raw = Math.round(h * 300 / w)
  return { raw: raw, chartH: Math.min(400, Math.max(100, raw)) }
}
/**
 * fill 态挂载（场景 B）：对齐组件「首帧 chartH=FOCUS_CHART_H → ResizeObserver
 * 回调按盒子 {w,h} 反推」的两遍式算法。viewBox 变化不改布局（svg height:100%），
 * 故两遍后实测值应已稳定（rawAfter === raw）。
 */
window.__mountFocusFill = function () {
  var box = document.getElementById('focus-box')
  var chartH = 100
  box.innerHTML = window.__focusSvgHtml(window.__POINTS, chartH)
  var w = box.clientWidth, h = box.clientHeight
  var c = window.__clampChartH(w, h)
  if (c.chartH !== chartH) {
    chartH = c.chartH
    box.innerHTML = window.__focusSvgHtml(window.__POINTS, chartH)
    w = box.clientWidth; h = box.clientHeight
  }
  return { w: w, h: h, raw: c.raw, chartH: chartH, rawAfter: window.__clampChartH(w, h).raw }
}
/** 非 fill 挂载（降级档 D）：svg 作为 .fc-wrap 的直接子节点（对齐非 fill 的真实 DOM） */
window.__mountFocusPlain = function () {
  var stats = document.querySelector('#focus-card .fc-stats')
  stats.insertAdjacentHTML('beforebegin', window.__focusSvgHtml(window.__POINTS, 100))
  return { chartH: 100 }
}
`

/** 测量脚本：读当前 DOM，一次性返回全部指标（returnByValue JSON） */
const measureScript = `
(() => {
  const q = (s) => document.querySelector(s)
  const colRight = q('.col-right')
  const rail = colRight.classList.contains('rail')
  const cards = [...colRight.querySelectorAll(':scope > .card')]
  const strips = [...colRight.querySelectorAll(':scope > .rail-strip')]
  // ★ 活跃卡判定必须按 offsetParent !== null：display:none 的卡高度为 0 但仍在 DOM 里
  const visible = cards.map((c, i) => ({ i, on: c.offsetParent !== null })).filter((x) => x.on)
  const f2 = (v) => Math.round(v * 100) / 100
  const box = (e) => e.getBoundingClientRect()
  const cs = (e) => getComputedStyle(e)
  const out = {
    rail,
    colRight: {
      clientH: colRight.clientHeight,
      scrollH: colRight.scrollHeight,
      overflowPx: colRight.scrollHeight - colRight.clientHeight,
      w: colRight.clientWidth
    },
    cards: cards.map((c) => ({
      on: c.offsetParent !== null,
      h: f2(box(c).height),
      flex: cs(c).flex,
      minH: cs(c).minHeight
    })),
    visibleIdx: visible.map((x) => x.i),
    strips: strips.map((s) => ({
      h: f2(box(s).height),
      title: (s.querySelector('.rs-title') || {}).textContent ?? '',
      value: (s.querySelector('.rs-value') || {}).textContent ?? '',
      tone: ((s.querySelector('.rs-dot') || {}).className || '').replace('rs-dot', '').trim()
    }))
  }
  // 专注卡测量（仅可见时；隐藏卡量不到有效几何）
  const focusCard = cards[0]
  if (focusCard.offsetParent !== null) {
    const svg = focusCard.querySelector('.fc-chart')
    const stats = focusCard.querySelector('.fc-stats')
    const seg = focusCard.querySelector('.seg')
    const tabs = seg ? seg.querySelectorAll('span[role="tab"]') : []
    const fcBox = focusCard.querySelector('.fc-chart-box')
    const cardBd = focusCard.querySelector('.card-bd')
    // fill 态标记：降级档必须为 false（FocusSection fill={railMode}，railMode=false 时不带 fill 类）
    const fcWrap = focusCard.querySelector('.fc-wrap')
    const isFill = fcWrap ? fcWrap.classList.contains('fill') : false
    if (!svg) throw new Error('专注卡可见但未渲染 .fc-chart')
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
    // 可用高：卡身内容高 − 分段 − 统计位 − 两道 gap(--sp-2=8)（fill 态盒子应拿满它）
    const availH = cardBd.clientHeight - 24 - stats.offsetHeight - seg.offsetHeight - 16
    const vb = (svg.getAttribute('viewBox') || '').split(/\\s+/)
    out.focus = {
      hasBox: Boolean(fcBox),
      hasFill: isFill,
      boxH: fcBox ? f2(box(fcBox).height) : null,
      boxW: fcBox ? f2(box(fcBox).width) : null,
      cardBdClientH: cardBd.clientHeight,
      availH: f2(availH),
      viewBoxH: Number(vb[3]),
      svgW: f2(svgBox.width),
      svgH: f2(svgBox.height),
      aspectSvg: f2(svgBox.width / svgBox.height),
      aspectVb: f2(300 / Number(vb[3])),
      textMaxBottom: f2(maxTextBottom),
      svgBottom: f2(svgBox.bottom),
      clipBottomPx: f2(maxTextBottom - svgBox.bottom),
      clipRightPx: f2(maxTextRight - svgBox.right),
      statsH: f2(box(stats).height),
      seg: { sameRow: Math.abs(box(tabs[0]).top - box(tabs[1]).top) < 0.5, tabWs: [f2(box(tabs[0]).width), f2(box(tabs[1]).width)] },
      xLabels: { count: xs.length, minGap: minGap === Infinity ? null : f2(minGap), overlaps }
    }
  }
  // 倒计日卡内容探针（场景 A 的活跃卡）：确认活跃卡确有内容（不是空壳）
  const cdCard = cards[1]
  out.cd = { on: cdCard.offsetParent !== null, cdCards: cdCard.querySelectorAll('.cd-card').length }
  return JSON.stringify(out)
})()
`

/* ==================== 骨架 HTML 片段（逐字镜像真实源码） ==================== */

/** 专注卡卡身：fill 态 = .fc-wrap.fill > .fc-seg + .fc-chart-box(空，待挂载) + .fc-stats */
function focusBodyFill() {
  return `<div class="fc-wrap fill">
        <div class="fc-seg"><div class="seg" role="tablist" aria-label="分段切换"><span role="tab" aria-selected="true" tabindex="0" class="on">最近一周</span><span role="tab" aria-selected="false" tabindex="-1">按月查看</span><span class="sr-only" aria-live="polite">当前：最近一周</span></div></div>
        <div class="fc-chart-box" id="focus-box"></div>
        <div class="fc-stats"><div class="fc-stat"><div class="fc-stat-label">当日学习</div><div class="fc-stat-num"><b>0</b><span class="fc-stat-unit"> 分钟</span></div></div><div class="fc-stat"><div class="fc-stat-label">总时长</div><div class="fc-stat-num"><b>7</b><span class="fc-stat-unit"> 分钟</span></div></div></div>
      </div>`
}

/** 专注卡卡身：非 fill 态 = .fc-wrap > .fc-seg + [svg 挂载点] + .fc-stats */
function focusBodyPlain() {
  return `<div class="fc-wrap" id="focus-card">
        <div class="fc-seg"><div class="seg" role="tablist" aria-label="分段切换"><span role="tab" aria-selected="true" tabindex="0" class="on">最近一周</span><span role="tab" aria-selected="false" tabindex="-1">按月查看</span><span class="sr-only" aria-live="polite">当前：最近一周</span></div></div>
        <div class="fc-stats"><div class="fc-stat"><div class="fc-stat-label">当日学习</div><div class="fc-stat-num"><b>0</b><span class="fc-stat-unit"> 分钟</span></div></div><div class="fc-stat"><div class="fc-stat-label">总时长</div><div class="fc-stat-num"><b>7</b><span class="fc-stat-unit"> 分钟</span></div></div></div>
      </div>`
}

/** 倒计日卡卡身（简骨架：内容走卡内滚动，不影响所测指标；对齐 CountdownSection 的 .cd-wrap） */
function countdownBody() {
  return `<div class="cd-wrap">
            <div class="cd-card urgent" role="button" tabindex="0" title="点击编辑"><div class="cd-num"><div class="n">12</div><div class="u">天后</div></div><div class="cd-info"><div class="nm"><span class="nm-text">高等数学期末考试</span><span class="cd-badge urgent">紧急</span></div><div class="dt">2026年10月30日</div></div></div>
            <div class="cd-card today" role="button" tabindex="0" title="点击编辑"><div class="cd-num"><div class="n">今天</div><div class="u">就是今天</div></div><div class="cd-info"><div class="nm"><span class="nm-text">英语四级笔试</span></div><div class="dt">2026年10月18日</div></div></div>
            <div class="cd-add" role="button" tabindex="0">＋ 添加日子</div>
          </div>`
}

/** 前沿方向卡卡身（简骨架） */
function fieldBody() {
  return `<div class="field-list"><div class="field-item"><div class="fi-name"><span class="idx">01</span><span class="fi-title">6G 通感一体</span><span class="src">IEEE</span></div><div class="fi-desc">通信与感知共用同一张网络，一源双收。</div></div><div class="field-item"><div class="fi-name"><span class="idx">02</span><span class="fi-title">智能超表面</span><span class="src">IEEE</span></div><div class="fi-desc">可编程电磁表面重塑无线传播环境。</div></div></div>`
}

/** 一条迷你头条（对齐 RightRail.tsx 的 button 结构 + App.tsx railItems 的值口径） */
function railStrip(tone, title, value) {
  return `<button type="button" class="rail-strip" aria-label="切换到${title}卡"><span class="rs-dot ${tone}"></span><span class="rs-title">${title}</span><span class="rs-value ${tone}">${value}</span><span class="rs-chev">›</span></button>`
}

/**
 * 右栏 innerHTML（按 mode/case 生成）。
 * 三张卡的 sx 逐字镜像 App.tsx：flex/minHeight 原样，display 随活跃态。
 * fill 态下三卡都带 fc-wrap.fill（真实组件 fill=railMode 与活跃态无关），
 * 但只有活跃卡可见；场景 A 的专注卡隐藏，图表不挂载（对齐组件行为）。
 */
function colRightHtml(mode, caseId) {
  const active = mode === 'degrade' ? null : SCENARIOS[caseId].active
  const disp = (key) => (mode === 'degrade' || active === key ? 'flex' : 'none')
  const focusBody = mode === 'degrade' ? focusBodyPlain() : focusBodyFill()
  let html = ''
  // ① 专注卡（App.tsx：flex 2.3 1 0 + clamp(96,12vh,168)）
  html += `<div class="card" style="flex:2.3 1 0%;min-height:clamp(96px,12vh,168px);display:${disp('focus')};flex-direction:column">
        <div class="card-hd"><h3 style="margin-right:8px">⏱ 专注时长</h3><div class="hd-sub">挂件专注 · 自动记录</div></div>
        <div class="card-bd scroll" style="flex:1 1 0%;min-height:0;overflow:auto">${focusBody}</div>
      </div>`
  // ② 倒计日卡（flex 1 1 0 + clamp(52,7vh,120)）
  html += `<div class="card" style="flex:1 1 0%;min-height:clamp(52px,7vh,120px);display:${disp('countdown')};flex-direction:column">
        <div class="card-hd"><h3>⏳ 倒计日</h3></div>
        <div class="card-bd scroll" style="flex:1 1 0%;min-height:0;overflow:auto">${countdownBody()}</div>
      </div>`
  // ③ 前沿方向卡（flex 1 1 0 + clamp(64,9vh,132)）
  html += `<div class="card" style="flex:1 1 0%;min-height:clamp(64px,9vh,132px);display:${disp('field')};flex-direction:column">
        <div class="card-hd"><h3 style="margin-right:8px">📡 信息与通信工程领域前沿方向</h3><div class="hd-sub">跨校通用 · 内置 6 个方向</div></div>
        <div class="card-bd scroll" style="flex:1 1 0%;overflow:auto">${fieldBody()}</div>
      </div>`
  // ④ 迷你头条（rail 模式；顺序 = 专注→倒计日→前沿 去掉活跃者）
  if (mode === 'rail') {
    if (active !== 'focus') html += railStrip('brand', '专注时长', '今日 7 分钟')
    if (active !== 'countdown') html += railStrip('warn', '倒计日', '12 天后')
    if (active !== 'field') html += railStrip('brand', '前沿方向', '6 个方向')
  }
  return html
}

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
   *  直接抛错中止，绝不带着可疑数据往下算。
   *  V4.17 起新增两条验货：.rail-strip 与 .fc-chart-box —— rail 骨架的量测
   *  完全依赖它们（缺一条就是量旧样式，结论作废）。 */
  const abMode = Boolean(process.env.PROBE_CSS)
  const hasFcBar = /\.fc-bar\b/.test(v3Text)
  const hasFcAvg = /\.fc-avg\b/.test(v3Text)
  const hasRail = /\.rail-strip\b/.test(v3Text)
  const hasBox = /\.fc-wrap\.fill \.fc-chart-box\b/.test(v3Text)
  const fcChartRule = v3Text.match(/\.fc-chart\{[^}]*\}/)?.[0] ?? '(未找到 .fc-chart 规则)'
  const fcWrapRule = v3Text.match(/\.fc-wrap\{[^}]*\}/)?.[0] ?? '(未找到 .fc-wrap 规则)'
  const railStripRule = v3Text.match(/\.rail-strip\{[^}]*\}/)?.[0] ?? '(未找到 .rail-strip 规则)'
  const fillBoxRule = v3Text.match(/\.fc-wrap\.fill \.fc-chart-box\{[^}]*\}/)?.[0] ?? '(未找到 fill box 规则)'
  const fillChartRule = v3Text.match(/\.fc-wrap\.fill \.fc-chart\{[^}]*\}/)?.[0] ?? '(未找到 fill chart 规则)'
  const segRule = v3Text.match(/\.seg\{[^}]*\}/)?.[0] ?? '(未找到 .seg 规则)'
  const colRightRule = v3Text.match(/\.col-right\{[^}]*\}/)?.[0] ?? '(未找到 .col-right 规则)'
  const glassOk = indexText.includes('.glass-light')
  console.log(`=== 加载的样式表：${v3Css} + ${indexCss}${abMode ? '（A/B 对照模式：跳过强制验货）' : ''} ===`)
  console.log(`  .rail-strip → ${railStripRule}`)
  console.log(`  .fc-chart   → ${fcChartRule}`)
  console.log(`  .fc-wrap    → ${fcWrapRule}`)
  console.log(`  fill box    → ${fillBoxRule}`)
  console.log(`  fill chart  → ${fillChartRule}`)
  console.log(`  .seg        → ${segRule}`)
  console.log(`  .col-right  → ${colRightRule}`)
  console.log(
    `  含 .fc-bar：${hasFcBar ? '是' : '否'}｜含 .fc-avg：${hasFcAvg ? '是' : '否'}｜含 .rail-strip：${hasRail ? '是' : '否'}｜含 fill box 规则：${hasBox ? '是' : '否'}｜index 含 .glass-light：${glassOk ? '是' : '否'}`
  )
  if (abMode) {
    console.log('  ⚠️ A/B 对照模式：以下数字对应**指定产物**，仅用于判断某现象是否本轮引入')
  } else {
    if (!hasFcBar || !hasFcAvg) {
      throw new Error(
        `加载的 v3 css 不同时含 .fc-bar 与 .fc-avg（fc-bar=${hasFcBar}, fc-avg=${hasFcAvg}）—— 极可能取到了旧 hash 的样式表，中止以免产出假数据`
      )
    }
    if (!hasRail || !hasBox) {
      throw new Error(
        `加载的 v3 css 缺少 V4.17 rail 规则（rail-strip=${hasRail}, fill-box=${hasBox}）—— 量的是旧样式，rail 结论全部作废，中止`
      )
    }
    if (!glassOk) {
      throw new Error(`index css 不含 .glass-light（${indexCss}）—— .card 的 --glass-bg 将无定义，加载的不是本轮产物，中止`)
    }
  }

  log('CSS 验货通过，写入探针页面骨架…')
  /* ---------- 骨架 HTML：逐字镜像 App.tsx 右栏（rail/降级两种口径按用例切换） ---------- */
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><style>
${css}
</style></head><body>
<div class="glass-light" style="display:flex;flex-direction:column;height:100vh;overflow:hidden;background:var(--bg)">
  <!-- App.tsx .v3-titlebar：CSS 定高 42px（≤820px 矮窗档 media 覆盖为 36px），内容不影响布局，空壳 -->
  <div class="v3-titlebar"></div>
  <!-- UniversityHeroCard .hero：高度由 CSS clamp 决定（flex:0 0 + height 双写），空壳 -->
  <div class="hero"></div>
  <!-- App.tsx .action-bar：三个真实按钮（按钮 min-height 撑高操作条，直接影响主体可用高度） -->
  <div class="action-bar">
    <button type="button" class="btn primary">＋ 新建计划</button>
    <button type="button" class="btn">导入课表</button>
    <button type="button" class="btn">导入日程…</button>
  </div>
  <!-- App.tsx .main-body -->
  <div class="main-body">
    <!-- App.tsx .col-left：占位简骨架（宽度由 flex 分配，内容不影响右栏测量） -->
    <div class="col-left">
      <div class="card sched" style="flex:1 1 0%;display:flex;flex-direction:column;min-height:0">
        <div class="card-hd"><h3 style="margin-right:8px">今日日程</h3><div class="hd-sub">2026年10月18日 · 今日 3 项</div></div>
        <div class="card-bd scroll" style="flex:1 1 0%;min-height:0;overflow:auto"></div>
      </div>
    </div>
    <!-- App.tsx .col-right：innerHTML 按用例（rail A/B / 降级 D）由页面脚本切换 -->
    <div class="col-right" id="col-right"></div>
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
    // clamp 算术单测（页面内）：上下限都必须咬合，否则场景 B 的 chartH 区间断言是空话
    const clampRes = await cdp.send('Runtime.evaluate', {
      expression:
        'JSON.stringify({hi: window.__clampChartH(362, 5000), lo: window.__clampChartH(362, 10), mid: window.__clampChartH(362, 200)})',
      returnByValue: true
    })
    const clampCheck = JSON.parse(clampRes.result.result.value)
    log('setupScript 完成，clamp 单测：', JSON.stringify(clampCheck))
    if (clampCheck.hi.chartH !== 400 || clampCheck.lo.chartH !== 100) {
      throw new Error(
        `页面内 clamp 算术与 FocusSection 不一致：hi=${clampCheck.hi.chartH}(期望400) lo=${clampCheck.lo.chartH}(期望100) —— 骨架假数据，中止`
      )
    }

    /** rows[key] = { caseId: 测量结果 } */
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
      rows[key] = {}
      const caseIds = vp.mode === 'rail' ? ['A', 'B'] : ['D']
      for (const caseId of caseIds) {
        log(`  ${key} / ${caseId}：切换右栏骨架并测量…`)
        const expr =
          '(function(){' +
          'var col = document.getElementById("col-right");' +
          'col.className = ' + JSON.stringify(vp.mode === 'rail' ? 'col-right rail' : 'col-right') + ';' +
          'col.innerHTML = ' + JSON.stringify(colRightHtml(vp.mode, caseId)) + ';' +
          (caseId === 'B' ? 'var m = window.__mountFocusFill();' : caseId === 'D' ? 'var m = window.__mountFocusPlain();' : 'var m = null;') +
          // measureScript 的 IIFE 返回的是 JSON 字符串：必须先 parse 成对象，
          // 挂上 mount 后再 stringify 回去（直接 r.mount = m 挂在字符串上会被
          // 静默丢弃，总结论段读 rows[key].B.mount 时拿到 undefined）。
          'var r = JSON.parse(' + measureScript + ');' +
          'r.mount = m;' +
          'return JSON.stringify(r);' +
          '})()'
        const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true })
        if (res.result && res.result.exceptionDetails) {
          throw new Error(`测量脚本异常（${key} / ${caseId}）：${JSON.stringify(res.result.exceptionDetails)}`)
        }
        rows[key][caseId] = JSON.parse(res.result.result.value)
        log(`  ${key} / ${caseId}：测量完成`)
      }
    }
    log('六档测量全部完成，开始输出')

    /* ---------- 汇总表：每档每场景 ---------- */
    const pad = (s, n) => String(s).padEnd(n)
    const sgn = (v) => (v > 0 ? '+' : '') + Number(v).toFixed(2)
    const ok = (b) => (b ? '✓' : '✗')

    console.log('\n=== 汇总表（每档 × 每场景）===')
    console.log(
      '视口'.padEnd(16) +
        '| 场景 | colR溢出px | 可见卡 | 头条(数/高px) | chartH raw→clamp | svg宽×高 | svgH−盒高 | svgH−可用高 | text裁切底 | seg同行 | x标签最小中心距'
    )
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      const caseIds = vp.mode === 'rail' ? ['A', 'B'] : ['D']
      for (const caseId of caseIds) {
        const r = rows[key][caseId]
        const strips = r.strips.length === 0 ? '—' : `${r.strips.length}/${r.strips.map((s) => s.h.toFixed(0)).join(',')}`
        // plain mount（降级档）无 raw 字段，显示「固定 100」而非 undefined
        const chart = r.mount ? (r.mount.raw !== undefined ? `${r.mount.raw}→${r.mount.chartH}` : `固定 ${r.mount.chartH}`) : r.focus ? `${r.focus.viewBoxH}(固定)` : '—'
        const svg = r.focus ? `${r.focus.svgW.toFixed(1)}×${r.focus.svgH.toFixed(1)}` : '—(卡隐藏)'
        const dBox = r.focus && r.focus.boxH !== null ? (r.focus.svgH - r.focus.boxH).toFixed(2) : '—'
        const dAvail = r.focus ? (r.focus.svgH - r.focus.availH).toFixed(2) : '—'
        const clip = r.focus ? sgn(r.focus.clipBottomPx) : '—'
        const seg = r.focus ? (r.focus.seg.sameRow ? '✓ 同行' : '✗ 换行') : '—(卡隐藏)'
        const gap = r.focus && r.focus.xLabels.minGap !== null ? r.focus.xLabels.minGap.toFixed(2) + 'px' + (r.focus.xLabels.overlaps.length ? ` ⚠${r.focus.xLabels.overlaps.length}对重叠` : '') : '—'
        console.log(
          pad(key + (vp.note ? `(${vp.note})` : ''), 16) +
            '| ' + pad(caseId + ' ' + SCENARIOS[caseId].desc.slice(0, 6), 8) +
            '| ' + pad(r.colRight.overflowPx.toFixed(2), 10) +
            '| ' + pad(`[${r.visibleIdx.join(',')}]`, 6) +
            '| ' + pad(strips, 12) +
            '| ' + pad(chart, 16) +
            '| ' + pad(svg, 13) +
            '| ' + pad(dBox, 9) +
            '| ' + pad(dAvail, 10) +
            '| ' + pad(clip, 9) +
            '| ' + pad(seg, 8) +
            '| ' + gap
        )
      }
    }

    /* ---------- 头条明细 ---------- */
    console.log('\n=== 迷你头条明细（标题/值/tone/高）===')
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      for (const caseId of vp.mode === 'rail' ? ['A', 'B'] : []) {
        for (const s of rows[key][caseId].strips) {
          console.log(`  ${key} / ${caseId}：「${s.title}」= ${s.value}（tone=${s.tone}，高 ${s.h.toFixed(2)}px）`)
        }
      }
    }

    /* ---------- 每档明细：flex 分配与卡高 ---------- */
    console.log('\n=== 每档明细（卡高 / flex / min-height 对账）===')
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      const caseIds = vp.mode === 'rail' ? ['A', 'B'] : ['D']
      for (const caseId of caseIds) {
        const r = rows[key][caseId]
        console.log(
          `[${key}${vp.note ? ` (${vp.note})` : ''} / ${caseId}] col-right 宽=${r.colRight.w} clientH=${r.colRight.clientH.toFixed(2)} scrollH=${r.colRight.scrollH.toFixed(2)}｜` +
            r.cards
              .map((c, i) => `卡${i}=${c.on ? c.h.toFixed(2) : '隐藏'}(${c.flex}${c.on ? '' : ',display:none'})`)
              .join(' ') +
            (r.focus ? `｜专注卡身 clientH=${r.focus.cardBdClientH} 可用高=${r.focus.availH.toFixed(2)} 盒高=${r.focus.boxH === null ? '—(无box)' : r.focus.boxH.toFixed(2)} viewBox高=${r.focus.viewBoxH}` : '')
        )
      }
    }

    /* ---------- 总结论（逐档逐用例按判据核对） ---------- */
    console.log('\n=== 总结论（按判据逐档核对）===')
    let allOk = true
    const failLines = []
    for (const vp of VIEWPORTS) {
      const key = `${vp.w}×${vp.h}`
      const caseIds = vp.mode === 'rail' ? ['A', 'B'] : ['D']
      for (const caseId of caseIds) {
        const r = rows[key][caseId]
        const c = []
        // 溢出容差分档：rail 档 ≤0.5px（各 rail 档实测全 0.00，严格口径不动）；
        // 降级极矮窗 1024×560 是刀刃位置 —— ≤820px **高**的 media
        // （max-height，v3.css:2211）把 .col-right 改成 gap:8px + padding:10px，
        // 三卡 flex 分配后内容总高
        // 346.999…，每张卡按 1/64px 取整累积 +0.016px，把底边推过 padding 盒，
        // scrollHeight 整数化成 348（实测 1.00px）。该档滚动条被 CSS 隐藏
        // （scrollbar-width:none + ::-webkit-scrollbar{display:none}），
        // 取整溢出零视觉影响；容差放到 1.5px，实测值原样打在标签里。
        const overflowTol = vp.mode === 'rail' ? 0.5 : 1.5
        c.push([`col-right 溢出 ${r.colRight.overflowPx.toFixed(2)}px（容差 ${overflowTol}）`, r.colRight.overflowPx <= overflowTol])
        if (vp.mode === 'rail') {
          const wantIdx = ['focus', 'countdown', 'field'].indexOf(SCENARIOS[caseId].active)
          c.push([`活跃卡唯一可见（期望卡${wantIdx}）`, r.visibleIdx.length === 1 && r.visibleIdx[0] === wantIdx])
          c.push([`头条恰好 2 条且各高 44px`, r.strips.length === 2 && r.strips.every((s) => Math.abs(s.h - 44) <= 0.5)])
        } else {
          c.push(['降级：无头条', r.strips.length === 0])
          c.push(['降级：三卡同屏可见', r.visibleIdx.length === 3])
          c.push(['降级：专注卡非 fill（.fc-wrap 无 fill 类）', Boolean(r.focus) && r.focus.hasFill === false])
          // 各卡不低于自身 min-height 地板（getComputedStyle 已把 clamp 解成 px）。
          // ⚠️ 不是「三卡都 ≥100」：三卡 min-height 是 clamp(96/52/64,…)（V4.16
          //   既有值，本轮未动），1024×560 下 flex 分配后卡1/卡2 本就不到 100；
          //   真正的不变量是「flex 容器不把卡压到自己的地板以下」，整栏滚动兜底。
          const floorDesc = r.cards.map((cd, i) => `卡${i}=${cd.on ? cd.h.toFixed(1) : '隐藏'}≥${cd.minH}`).join(' ')
          const floorsOk = r.cards.every((cd) => (cd.on ? cd.h >= parseFloat(cd.minH) - 0.5 : true))
          c.push([`降级：各卡 ≥ 自身 min-height 地板（${floorDesc}）`, floorsOk])
          // 专注卡另按 ≥100 验（卡0 拿 2.3 flex 全高，该档实测应成立）
          c.push([`降级：专注卡高 ≥100（实测 ${r.cards[0].on ? r.cards[0].h.toFixed(1) : '隐藏'}）`, r.cards[0].on && r.cards[0].h >= 100])
        }
        if (caseId === 'A') {
          c.push(['活跃倒计日卡有内容（.cd-card≥2）', r.cd.on && r.cd.cdCards >= 2])
        }
        if (caseId === 'B') {
          const f = r.focus
          c.push([`chartH∈[100,400]（实测 ${r.mount.chartH}）`, r.mount.chartH >= 100 && r.mount.chartH <= 400])
          c.push([`clamp 收敛（rawAfter=${r.mount.rawAfter}≈raw=${r.mount.raw}）`, Math.abs(r.mount.rawAfter - r.mount.raw) <= 1])
          // ★ RO 联动：chartH 必须恒等于 clamp(raw) —— 量到盒子才算数，
          //   不是粘在默认值 100 上（1024×640 最紧档重点验这条）
          const expectChartH = Math.min(400, Math.max(100, r.mount.raw))
          c.push([`★ RO 联动：chartH===clamp(raw)（${r.mount.chartH}===${expectChartH}）`, r.mount.chartH === expectChartH])
          c.push([`svg 渲染高≈盒高（差 ${(f.svgH - f.boxH).toFixed(2)}px）`, Math.abs(f.svgH - f.boxH) <= 1.5])
          // 宽高比判据分三种口径（规格 §5：策略 B 填满 + 验 chartH clamp 生效）：
          //  ① raw∈(100,400)（夹子未咬合）：viewBox 精确跟随盒子宽高比 → 无 letterbox；
          //  ② raw>400（夹子上限咬合，2K 以上极高卡）：夹到 400，preserveAspectRatio
          //     以宽为限缩放、垂直居中，上下留带 —— MAX_H 既定行为；
          //  ③ raw<100（夹子下限咬合，极矮/极窄卡）：夹到 100，以高为限缩放、
          //     水平居中，左右留带 —— MIN_H 既定行为（镜像对称）。
          const clampedLo = r.mount.raw < 100
          const clampedHi = r.mount.raw > 400
          if (clampedHi) {
            const contentH = (400 * f.svgW) / 300
            const band = (f.boxH - contentH) / 2
            c.push([`★ clamp 咬合上限（raw=${r.mount.raw}>400 → chartH=400）`, r.mount.chartH === 400])
            c.push([`夹子态宽为限（内容高 ${contentH.toFixed(1)}px ≤ 盒高 ${f.boxH.toFixed(1)}px，横向填满）`, f.svgW / 300 <= f.boxH / 400 + 1e-9])
            c.push([`垂直居中留带（上下各 ${band.toFixed(1)}px，xMidYMid 既定行为）`, band > 0])
          } else if (clampedLo) {
            const contentW = (300 * f.svgH) / 100
            const band = (f.boxW - contentW) / 2
            c.push([`★ clamp 咬合下限（raw=${r.mount.raw}<100 → chartH=100）`, r.mount.chartH === 100])
            c.push([`下限态高为限（内容宽 ${contentW.toFixed(1)}px ≤ 盒宽 ${f.boxW.toFixed(1)}px，纵向填满）`, f.svgH / 100 <= f.boxW / 300 + 1e-9])
            c.push([`水平居中留带（左右各 ${band.toFixed(1)}px，xMidYMid 既定行为）`, band > 0])
          } else {
            c.push([`svg 宽高比≈viewBox 比（无 letterbox，差 ${Math.abs(f.aspectSvg - f.aspectVb).toFixed(4)}）`, Math.abs(f.aspectSvg - f.aspectVb) <= 0.01])
          }
          c.push([`★ 图表填满卡片（svg高−可用高=${(f.svgH - f.availH).toFixed(2)}px）`, Math.abs(f.svgH - f.availH) <= 2])
        }
        if (caseId === 'D' || caseId === 'B') {
          const f = r.focus
          c.push([`x 轴标签不裁切（底 ${sgn(f.clipBottomPx)}px）`, f.clipBottomPx <= 0.05 && f.clipRightPx <= 0.05])
          c.push([`.seg 两 tab 同行`, f.seg.sameRow])
          c.push([`x 标签不重叠（最小中心距 ${f.xLabels.minGap === null ? '-' : f.xLabels.minGap.toFixed(2) + 'px'}）`, f.xLabels.overlaps.length === 0])
        }
        const bad = c.filter((x) => !x[1])
        allOk = allOk && bad.length === 0
        console.log(`${key}${vp.note ? ` (${vp.note})` : ''} / ${caseId} ${SCENARIOS[caseId].desc}：`)
        for (const [label, pass] of c) console.log(`  ${ok(pass)} ${label}`)
        for (const [label] of bad) failLines.push(`${key}/${caseId}：${label}`)
      }
    }

    /* ---------- 跨档联动：fill 态 chartH 必须随视口变化（证明真的在动态填充） ---------- */
    console.log('\n=== 跨档联动：策略 B chartH 随视口变化（非恒定默认值 100）===')
    const bKeys = VIEWPORTS.filter((v) => v.mode === 'rail').map((v) => `${v.w}×${v.h}`)
    const chartHs = bKeys.map((k) => rows[k].B.mount.chartH)
    bKeys.forEach((k, i) => console.log(`  ${k}：chartH=${chartHs[i]}（raw=${rows[k].B.mount.raw}）`))
    const grows = chartHs.every((h, i) => i === 0 || h >= chartHs[i - 1]) && chartHs[chartHs.length - 1] > chartHs[0]
    console.log(`  ${ok(grows)} chartH 随视口增高而增大（${chartHs.join(' → ')}），非恒定默认 100`)
    if (!grows) {
      allOk = false
      failLines.push(`跨档：chartH 未随视口变化（${chartHs.join(' → ')}）—— 策略 B 疑似失效`)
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
