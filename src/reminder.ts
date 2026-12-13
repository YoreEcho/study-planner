/**
 * 提醒小窗脚本（渲染进程，原生 DOM，不用 React —— 架构 §2 文件列表）
 *
 * V4.14 方案 C：时间轴卡片
 * - 单条：左栏 84px 品牌蓝实心块（大字开始时间 + 小字相对时间），右栏课程名/地点
 * - 多条：左栏 84px 浅色聚合栏（列表头 + 各条开始时间），右栏逐条列出 + 底部「关闭全部」行
 * - 窗口高度由主进程按 `reminderHeightFor(lines.length)` 用 `setContentSize()` 设置，
 *   因此**每行容器高度必须严格等于 `REMINDER_ROW_H`**，否则算式与实际渲染会错位。
 *
 * 不变的行为：订阅 reminder:show → 渲染 + 播声；点行 → reminderFocusEntry；关闭 → reminderClose。
 */
import type { ReminderLine, ReminderPayload } from './types'
import {
  ipcErrorMessage,
  onReminderShow,
  reminderClose,
  reminderFocusEntry,
  settingsGet,
  uiGetPrefs,
  uniToday
} from './ipc'
import { REMINDER_BIG_FONT, REMINDER_FOOTER_H, REMINDER_LEAD_FONT, REMINDER_LEAD_GAP, REMINDER_LEFT_PAD_Y, REMINDER_ROW_H } from './lib/reminderLayout'
import { resolveBrand } from './lib/brand'
import { applyReminderTheme, buildReminderTheme } from './lib/reminderTheme'
import { todayStr } from './lib/dateUtils'

interface AudioBridge {
  play(src: string): Promise<void>
}

/** 统一播放入口（便于测试/静音兜底） */
const audioBridge: AudioBridge = {
  async play(src: string): Promise<void> {
    const a = new Audio(src)
    a.volume = 0.8
    await a.play().catch(() => {
      // 自动播放策略或文件缺失时静默失败（系统通知已留痕）
    })
  }
}

const app = document.getElementById('app')
if (app) {
  // ★ 必须显式 overflow:hidden —— 否则卡片的 margin-top 会与 #app 发生外边距折叠，
  //   卡片被顶出内容区，实际占高与 reminderHeightFor 的算式对不上。
  app.style.cssText = 'height:100vh; box-sizing:border-box; overflow:hidden;'
}

// ===== 主题（品牌色 + 减少透明效果）=====
/** 主题样式表挂在 <head>；颜色全部走 --rm-* 变量，见 src/lib/reminderTheme.ts */
const THEME_STYLE_ID = 'reminder-theme'

function themeStyleEl(): HTMLStyleElement | null {
  if (!document.head) return null
  const existing = document.getElementById(THEME_STYLE_ID)
  if (existing instanceof HTMLStyleElement) return existing
  const el = document.createElement('style')
  el.id = THEME_STYLE_ID
  document.head.appendChild(el)
  return el
}

/**
 * 同步主题。优先级：今日院校品牌色 → 「减少透明效果」开关。
 * ★ 失败时保留上一份主题并继续渲染 —— 提醒窗是定时弹出的，绝不能因为
 *   一次 IPC 抖动就整窗空白（宁可颜色旧一点）。
 */
async function syncTheme(): Promise<void> {
  const style = themeStyleEl()
  if (!style || !document.documentElement) return
  let theme = buildReminderTheme(resolveBrand(null))
  let reduce = false
  try {
    const [today, prefs] = await Promise.all([uniToday(todayStr()), uiGetPrefs()])
    theme = buildReminderTheme(today?.brand ?? resolveBrand(null))
    reduce = prefs?.reduceTransparency === true
  } catch (err) {
    console.error(ipcErrorMessage(err))
  }
  applyReminderTheme({ root: document.documentElement, style }, theme, reduce)
}

// 首帧先落一份默认主题，避免首次弹出时变量为空
{
  const style = themeStyleEl()
  if (style && document.documentElement) {
    applyReminderTheme(
      { root: document.documentElement, style },
      buildReminderTheme(resolveBrand(null)),
      false
    )
  }
}

// ===== 视觉常量（与 src/lib/reminderLayout.ts 的算式配套）=====
/** 左栏固定宽（px） */
const LEFT_COL_W = 84
/** 卡片上下外边距合计 19px + 上下边框 2px = REMINDER_CARD_PAD(21) */
const CARD_MARGIN = '10px 10px 9px 10px'
/**
 * 右栏关闭 × 的点击热区（px）。
 * 20px 在高 DPI（125% / 150%）下缩到掌心只有十几像素，按不中；
 * 与 --hit-min(28px) 对齐。视觉上的 ✕ 仍按原位置居中，热区向外扩 4px 不外溢：
 * top/right 从 6 收到 2，抵消一半的扩张，字形位置与原先一致。
 */
const CLOSE_BOX = 28
/** 右栏为关闭 × 预留的右侧内边距（px） */
const CLOSE_GUTTER = 28

/** 左栏大字：开始时间。缺失时退回语义占位，绝不出现 undefined */
function bigTimeOf(line: ReminderLine): string {
  if (line.startTime) return line.startTime
  return line.kind === 'start' ? '现在' : '即将'
}

/** 相对时间短文案。缺失时退回完整文案 */
function leadOf(line: ReminderLine): string {
  if (line.leadText) return line.leadText
  return line.kind === 'start' ? '现在开始' : '即将开始'
}

/** 卡片外框（白底圆角 + 细边），高度由内部行撑开 */
function createCard(): HTMLDivElement {
  const card = document.createElement('div')
  card.style.cssText = `
    margin: ${CARD_MARGIN}; border-radius: 10px; background: var(--rm-card);
    border: 1px solid var(--rm-border); box-shadow: var(--rm-shadow);
    overflow: hidden; font-family: "Microsoft YaHei","PingFang SC",sans-serif;
  `
  return card
}

/** 关闭按钮：右上角 ×（14px 灰#8a8a8a） */
function createCloseButton(payloadId: string): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.textContent = '✕'
  btn.title = '关闭'
  btn.setAttribute('aria-label', '关闭提醒')
  btn.style.cssText = `
    position:absolute; top:2px; right:2px; width:${CLOSE_BOX}px; height:${CLOSE_BOX}px;
    display:flex; align-items:center; justify-content:center;
    background:transparent; border:none; color:var(--rm-close); cursor:pointer;
    font-size:14px; line-height:1; padding:0; border-radius:4px;
  `
  btn.addEventListener('mouseenter', () => (btn.style.background = 'rgba(0,0,0,0.06)'))
  btn.addEventListener('mouseleave', () => (btn.style.background = 'transparent'))
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    void reminderClose(payloadId).catch((err) => console.error(ipcErrorMessage(err)))
  })
  return btn
}

/** 单条形态：左栏品牌蓝实心块 + 右栏课程名/地点 */
function renderSingle(card: HTMLDivElement, payload: ReminderPayload, line: ReminderLine): void {
  const row = document.createElement('div')
  row.style.cssText = `
    display:flex; align-items:stretch; width:100%;
    height:${REMINDER_ROW_H}px; cursor:pointer;
  `
  row.addEventListener('click', () => {
    void reminderFocusEntry(line.entryId).catch((err) => console.error(ipcErrorMessage(err)))
  })

  // 左栏：品牌蓝实心，大字开始时间 + 小字相对时间
  // ★ 上下padding 由 REMINDER_ROW_H 反推（见 reminderLayout.REMINDER_LEFT_PAD_Y 注释），
  //   不是手调的 9px：改字号时 padding 自动重算，
  //   不会出现「内容总高 > 行高 → 被 overflow:hidden 裁掉『分钟后』」且无测试变红。
  const left = document.createElement('div')
  left.style.cssText = `
    flex:0 0 ${LEFT_COL_W}px; width:${LEFT_COL_W}px; background:var(--rm-block);
    display:flex; flex-direction:column; align-items:center; justify-content:center;
    padding:${REMINDER_LEFT_PAD_Y}px 0; box-sizing:border-box;
  `
  const bigTime = document.createElement('div')
  bigTime.textContent = bigTimeOf(line)
  bigTime.style.cssText = `color:var(--rm-block-fg); font-size:${REMINDER_BIG_FONT}px; font-weight:500; line-height:1;`
  const lead = document.createElement('div')
  lead.textContent = leadOf(line)
  lead.style.cssText = `color:var(--rm-block-lead); font-size:${REMINDER_LEAD_FONT}px; line-height:1; margin-top:${REMINDER_LEAD_GAP}px;`
  left.appendChild(bigTime)
  left.appendChild(lead)

  // 右栏：课程名（超长截断）+ 地点（无则整行省略）+ 右上角关闭 ×
  const right = document.createElement('div')
  right.style.cssText = `
    flex:1 1 auto; min-width:0; position:relative; box-sizing:border-box;
    display:flex; flex-direction:column; justify-content:center;
    padding:12px ${CLOSE_GUTTER}px 12px 12px;
  `
  const title = document.createElement('div')
  title.textContent = line.title
  title.title = line.title // hover 显示全文
  title.style.cssText = `
    font-size:15px; font-weight:500; color:var(--rm-ink); line-height:1.3;
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  `
  right.appendChild(title)
  // 无 location 时整行省略，不留空白占位
  if (line.location) {
    const loc = document.createElement('div')
    loc.textContent = line.location
    loc.style.cssText = `
      font-size:12px; color:var(--rm-ink-2); line-height:1.3; margin-top:3px;
      white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    `
    right.appendChild(loc)
  }
  right.appendChild(createCloseButton(payload.id))

  // hover 只染右栏浅底，左栏实心色块保持不动
  row.addEventListener('mouseenter', () => (right.style.background = 'var(--rm-hover)'))
  row.addEventListener('mouseleave', () => (right.style.background = 'transparent'))

  row.appendChild(left)
  row.appendChild(right)
  card.appendChild(row)
}

/** 多条形态：左栏浅色聚合栏 + 右栏逐条 + 底部「关闭全部」 */
function renderMulti(card: HTMLDivElement, payload: ReminderPayload): void {
  const wrap = document.createElement('div')
  wrap.style.cssText = 'display:flex; align-items:stretch; width:100%;'

  // 左栏：浅色聚合栏，顶部「即将开始」+ 每行一个开始时间
  const left = document.createElement('div')
  left.style.cssText = `
    flex:0 0 ${LEFT_COL_W}px; width:${LEFT_COL_W}px; background:var(--rm-tint);
    border-right:1px solid var(--rm-tint-line); box-sizing:border-box;
    display:flex; flex-direction:column; align-items:center; padding:12px 0;
  `
  const leftHead = document.createElement('div')
  leftHead.textContent = '即将开始'
  leftHead.style.cssText = 'color:var(--rm-accent); font-size:11px; font-weight:500; line-height:1.2;'
  left.appendChild(leftHead)
  for (const line of payload.lines) {
    const t = document.createElement('div')
    t.textContent = bigTimeOf(line)
    t.style.cssText = 'color:var(--rm-ink-2); font-size:12px; line-height:1.5;'
    left.appendChild(t)
  }

  // 右栏容器：上为条目列表，下为「关闭全部」行
  const rightCol = document.createElement('div')
  rightCol.style.cssText = 'flex:1 1 auto; min-width:0; display:flex; flex-direction:column;'

  const list = document.createElement('div')
  payload.lines.forEach((line, idx) => {
    const isLast = idx === payload.lines.length - 1
    const row = document.createElement('div')
    row.style.cssText = `
      display:flex; align-items:center; box-sizing:border-box;
      height:${REMINDER_ROW_H}px; padding:0 ${CLOSE_GUTTER}px 0 12px; cursor:pointer;
      ${isLast ? '' : `border-bottom:1px solid var(--rm-tint-line);`}
    `
    row.addEventListener('click', () => {
      void reminderFocusEntry(line.entryId).catch((err) => console.error(ipcErrorMessage(err)))
    })

    const main = document.createElement('div')
    main.style.cssText = 'flex:1 1 auto; min-width:0;'
    const title = document.createElement('div')
    title.textContent = line.title
    title.title = line.title
    title.style.cssText = `
      font-size:14px; font-weight:500; color:var(--rm-ink); line-height:1.3;
      white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    `
    main.appendChild(title)
    if (line.location) {
      const loc = document.createElement('div')
      loc.textContent = line.location
      loc.style.cssText = `
        font-size:12px; color:var(--rm-ink-2); line-height:1.3; margin-top:3px;
        white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
      `
      main.appendChild(loc)
    }

    // 右侧相对时间文案
    const tail = document.createElement('div')
    tail.textContent = leadOf(line)
    tail.style.cssText = `
      flex:0 0 auto; flex-shrink:0; margin-left:10px;
      color:var(--rm-accent); font-size:11px; line-height:1;
    `

    row.appendChild(main)
    row.appendChild(tail)
    row.addEventListener('mouseenter', () => (row.style.background = 'var(--rm-hover)'))
    row.addEventListener('mouseleave', () => (row.style.background = 'transparent'))
    list.appendChild(row)
  })
  rightCol.appendChild(list)

  // 底部「关闭全部」行（单条形态不渲染此行，省高度）
  const footer = document.createElement('div')
  footer.style.cssText = `
    display:flex; align-items:center; box-sizing:border-box;
    height:${REMINDER_FOOTER_H}px; padding-left:12px; cursor:pointer;
    color:var(--rm-close); font-size:11px; line-height:1;
  `
  footer.title = '关闭全部提醒'
  footer.addEventListener('click', () => {
    void reminderClose(payload.id).catch((err) => console.error(ipcErrorMessage(err)))
  })
  footer.addEventListener('mouseenter', () => (footer.style.background = 'var(--rm-hover)'))
  footer.addEventListener('mouseleave', () => (footer.style.background = 'transparent'))
  const footIcon = document.createElement('span')
  footIcon.textContent = '✕'
  footIcon.style.cssText = 'font-size:12px; color:var(--rm-close); margin-right:6px;'
  const footText = document.createElement('span')
  footText.textContent = '关闭全部'
  footer.appendChild(footIcon)
  footer.appendChild(footText)
  rightCol.appendChild(footer)

  wrap.appendChild(left)
  wrap.appendChild(rightCol)
  card.appendChild(wrap)
}

function render(payload: ReminderPayload): void {
  if (!app) return
  app.innerHTML = ''

  const card = createCard()
  const lines = payload.lines ?? []
  if (lines.length > 1) {
    renderMulti(card, { ...payload, lines })
  } else {
    // 0 条时渲染一条空占位行，保证卡片结构完整（主进程不会发空 payload，这里仅兜底）
    renderSingle(
      card,
      payload,
      lines[0] ?? { entryId: '', title: '暂无提醒', timeText: '', kind: 'start' }
    )
  }
  app.appendChild(card)
}

/** 播放当前设置的声音 */
async function playSound(): Promise<void> {
  try {
    const settings = await settingsGet()
    if (!settings.soundEnabled) return
    // 相对路径：dev 走 vite public；prod 走 dist 同级 sounds/
    await audioBridge.play(`./sounds/${settings.soundId}.wav`)
  } catch (err) {
    console.error(ipcErrorMessage(err))
  }
}

// 主流程：订阅 reminder:show → 同步主题 → 渲染 + 播声
// ★ 每次弹出都重新同步：品牌色卡/减少透明开关可能在两次提醒之间被改过
// ★ V4.30：`noSound` = 本次推送是「自动退场裁剪后的重绘」，不是新提醒 → 不该再「叮」一声
onReminderShow((payload) => {
  void (async () => {
    await syncTheme()
    render(payload)
    if (payload.noSound) return
    void playSound()
  })()
})