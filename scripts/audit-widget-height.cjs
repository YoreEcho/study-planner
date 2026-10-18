/**
 * 挂件高度预算审计（V4.5-C 之后）
 * ---------------------------------------------------------------
 * 用途：实测挂件各形态的**真实渲染高度**，核对与 WIDGET_MAX_H 的余量。
 *
 * ★ 为什么必须有这个脚本（一次真实的教训）━━━━━━━━━━━━━━━
 *   2026-10-05 上一轮结论「contentH ≈ 490 顶格、0 余量、再加内容就会被裁底栏」
 *   是**从 CSS 注释里抄的**，实测发现差了将近 80px ——
 *   注释记的是历史某一轮的回收后数值，早已被后续改动推翻。
 *   高度是**渲染结果**，只能实测，不能读注释推算。
 *
 * 用法：
 *   1) 先构建（脚本读的是 dist 里的真实 CSS）：npm run build
 *   2) 再执行：npm run audit:height
 *      —— 必须用 electron 启动（本脚本要开离屏窗口），不能 `node` 直接跑；
 *         且必须 unset ELECTRON_RUN_AS_NODE，否则 Electron 退化成纯 Node 启动即崩。
 *   3) 退出码非 0 = 有形态超出预算 / 发生裁切 / 两态不恒高（可直接接进 CI）
 *
 * 沙箱无 GPU 时追加：--disable-gpu --disable-gpu-compositing --in-process-gpu
 *   --no-sandbox --disable-dev-shm-usage
 *
 * 为什么不用 jsdom：挂件样式依赖真实布局计算（line-clamp、mask、渐隐、
 *   flex 居中），jsdom 不做布局，量出来的都是 0。
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'dist', 'assets')

/** 高度上限：与 src/lib/widgetBounds.ts 的 WIDGET_MAX_H 保持同一事实 */
const WIDGET_MAX_H = 490
/** 安全缓冲：快捷添加态实测余量 85.7px，留 80px 意味着「不许再吃掉超过 5px」 */
const SAFETY_MARGIN = 80

app.disableHardwareAcceleration()

/**
 * 各形态骨架：与 src/widget.tsx 的真实结构同形。
 * 内容取「最重」情形（下一节标题两行 = line-clamp:2 上限），
 * 因为审计要回答的是「最坏情况会不会溢出」，不是「典型情况」。
 */
const STATES = {
  idle: {
    label: '空闲',
    focus: `<div class="wg-wheel">
        <div class="wg-wheel-list">
          <div class="wg-wheel-row">20</div>
          <div class="wg-wheel-row sel"><span class="wg-wheel-band"></span><b class="wg-wheel-num">25</b></div>
          <div class="wg-wheel-row">30</div>
        </div>
        <div class="wg-wheel-fade"></div>
      </div>`,
    track: ''
  },
  timing: {
    label: '计时中',
    focus: '<div class="tm">16:24</div>',
    track: '<div class="wg-focus-track"><i class="run" style="width:35%"></i></div>'
  },
  quickadd: {
    label: '快捷添加展开',
    // ★ 这个形态在 widget.tsx 里是**独立的提前 return 分支**（if (quick.open)），
    //   .wg-bd 内只有表单，三个模块完全不渲染 —— 是**替换**而非叠加。
    //   所以它的峰值独立计算，不能与 idle 的模块高度相加（相加会得到虚高的 404px）。
    replaceBody: `<div class="wg-add-box">
        <div class="wg-add-inp">高数第三章习题课</div>
        <div class="wg-chips"><span class="wg-chip on">课程</span><span class="wg-chip">考试</span><span class="wg-chip">其他</span></div>
        <div class="wg-add-meta"><input value="10-05" /><input value="19:30" /></div>
        <div class="wg-add-err"></div>
      </div>`
  }
}

function skeleton (key) {
  const state = key
  const s = STATES[key]
  const focusBlock = `
        <div>
          <div class="wg-label">${state === 'timing' ? '专注中' : '专注时长 · 滚轮可调'}</div>
          <div class="wg-focus">
            <div class="wg-focus-mid${state === 'timing' ? ' timing' : ''}">${s.focus}</div>
            ${s.track}
          </div>
          <div class="wg-focus-btns">
            <button class="wg-btn primary">${state === 'timing' ? '暂停' : '开始专注'}</button>
            <button class="wg-btn">${state === 'timing' ? '结束' : '重置'}</button>
          </div>
        </div>`
  // ★ scheduleBlock 两态必须真实还原（widget.tsx:597-644）：
  //   计时中 → 一行小字 <div class="m">（无底色无内边距）
  //   空闲   → .wg-next 卡片（底色 + 内边距 + .wg-cd-row 倒计时行）
  // 此前骨架只画了 .wg-next 且漏掉倒计时行，漏测了这处 70~80px 的落差。
  const schedule = state === 'timing'
    ? '<div class="m">下一节 10:10 · 高等数学A(2)</div>'
    : `<div class="wg-next">
          <div class="t">高等数学A(2)（重修）与线性代数B的联合辅导课</div>
          <div class="m">10:10-12:00 · DQ203 · 第1-2节</div>
          <div class="wg-cd-row"><span class="wg-cd-pre">还有</span><span class="wg-cd-num">25</span><span class="wg-cd-unit">分钟</span></div>
        </div>`
  const body = s.replaceBody ?? `
        <div class="wg-sched">${schedule}</div>
        <div class="wg-divider"></div>
        <div class="wg-day"><span class="n">四六级</span><span class="d">还有 <b>42</b> 天</span></div>
        <div class="wg-divider"></div>${focusBlock}`

  return `<div class="wg-root" id="root">
      <div class="wg-hd"><span class="wk">第 3 周</span><span class="sp"></span><i>▾</i><i>⚙</i><i>✕</i></div>
      <div class="wg-bd">${body}</div>
      <div class="wg-ft"><button>＋ 快捷添加</button><button>主界面</button></div>
    </div>`
}

async function measure (win) {
  // 与 autoFit 完全同一口径：求和 root 的子元素高度
  return await win.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('root')
    const kids = Array.from(root.children)
    const parts = kids.map(el => ({ cls: el.className, h: +el.getBoundingClientRect().height.toFixed(1) }))
    const total = +kids.reduce((s, el) => s + el.getBoundingClientRect().height, 0).toFixed(1)
    const bd = root.querySelector('.wg-bd')
    return { parts, total, bdScroll: bd.scrollHeight, bdClient: bd.clientHeight }
  })()`, true)
}

app.whenReady().then(async () => {
  if (!fs.existsSync(DIST)) {
    console.error('✗ 未找到 dist/assets —— 请先执行 npm run build')
    app.exit(2)
    return
  }
  const cssFile = fs.readdirSync(DIST).find((f) => /^widget-.*\.css$/.test(f))
  if (!cssFile) {
    console.error('✗ 未找到 dist/assets/widget-*.css —— 请先执行 npm run build')
    app.exit(2)
    return
  }
  const css = fs.readFileSync(path.join(DIST, cssFile), 'utf8')
  console.log(`CSS: ${cssFile} (${css.length} bytes)\n`)

  const win = new BrowserWindow({
    width: 320,
    height: 700,
    show: false,
    frame: false,
    webPreferences: { offscreen: true }
  })

  let failed = false
  const heights = {}
  for (const [key, state] of Object.entries(STATES)) {
    // data: URL 内联整页：executeJavaScript 注入 <style> 会被 CSP 拦（ERR_FAILED）
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head>` +
      `<body style="margin:0">${skeleton(key)}</body></html>`
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    const r = await measure(win)
    heights[key] = r.total

    const remain = WIDGET_MAX_H - r.total
    const clipped = r.bdScroll > r.bdClient
    const overBudget = remain < SAFETY_MARGIN
    if (clipped || overBudget) failed = true

    console.log(`=== ${state.label} ===`)
    for (const p of r.parts) console.log(`  ${String(p.h).padStart(6)}px  ${p.cls}`)
    console.log(`  -------- 合计 ${r.total}px / 上限 ${WIDGET_MAX_H} → 余 ${remain.toFixed(1)}px`)
    console.log(`  缓冲线 ${SAFETY_MARGIN}px：${overBudget ? '✗ 已击穿' : '✓ 安全'}` +
      `   溢出裁切：${clipped ? '✗ 有（.wg-bd scrollHeight > clientHeight）' : '✓ 无'}\n`)
  }

  // 方案 C 的核心不变量：空闲与计时两态高度必须完全相等（窗口不得因开始计时而跳动）
  const drift = Math.abs(heights.idle - heights.timing)
  const stable = drift <= 1
  if (!stable) failed = true
  console.log('=== 恒高校验（方案 C 不变量）===')
  console.log(`  空闲 ${heights.idle}px vs 计时 ${heights.timing}px → 差 ${drift.toFixed(1)}px` +
    `  ${stable ? '✓ 恒高成立' : '✗ 窗口会跳动'}`)

  if (failed) {
    console.error('\n✗ 审计未通过：有形态击穿缓冲线 / 发生裁切 / 两态高度不等')
    app.exit(1)
  } else {
    console.log('\n✓ 审计通过：全部形态有余量、无裁切、两态恒高')
    app.exit(0)
  }
}).catch((e) => {
  console.error('ERR', e && e.message)
  app.exit(1)
})
