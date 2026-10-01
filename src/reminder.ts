/**
 * 提醒小窗脚本（渲染进程，原生 DOM，不用 React —— 架构 §2 文件列表）
 * - 接收 'reminder:show' payload 渲染明细行
 * - 播放提示音（settings.soundId → ./sounds/*.wav；soundEnabled 由主进程查 settings 后经 payload 外的字段传入？——约定：声音开关走 settings，小窗自行 invoke settings:get）
 * - "关闭"按钮与"点击条目聚焦主窗口"回传 IPC
 */
import type { ReminderPayload } from './types'
import { ipcErrorMessage, onReminderShow, reminderClose, reminderFocusEntry, settingsGet } from './ipc'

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

function render(payload: ReminderPayload): void {
  if (!app) return
  app.innerHTML = ''

  const card = document.createElement('div')
  card.style.cssText = `
    margin: 10px; border-radius: 12px; background: #ffffff;
    box-shadow: 0 8px 32px rgba(0,0,0,0.28); border: 1px solid #e0e0e0;
    overflow: hidden; font-family: "Microsoft YaHei","PingFang SC",sans-serif;
  `

  // 标题栏
  const header = document.createElement('div')
  header.style.cssText = `
    background: linear-gradient(135deg,#003690,#00225C); color:#fff;
    padding: 10px 16px; display:flex; align-items:center; justify-content:space-between;
  `
  const titleEl = document.createElement('span')
  titleEl.textContent = `⏰ 学习计划提醒（${payload.lines.length} 条）`
  titleEl.style.cssText = 'font-size:14px;font-weight:600;'
  const closeBtn = document.createElement('button')
  closeBtn.textContent = '✕'
  closeBtn.title = '关闭'
  closeBtn.style.cssText = `
    background:rgba(255,255,255,0.2); border:none; color:#fff; width:24px; height:24px;
    border-radius:6px; cursor:pointer; font-size:13px; line-height:1;
  `
  closeBtn.addEventListener('click', () => {
    void reminderClose(payload.id).catch((err) => console.error(ipcErrorMessage(err)))
  })
  header.appendChild(titleEl)
  header.appendChild(closeBtn)

  // 明细行
  const list = document.createElement('div')
  list.style.cssText = 'padding: 4px 0;'
  for (const line of payload.lines) {
    const row = document.createElement('div')
    row.style.cssText = `
      padding: 10px 16px; cursor: pointer; border-bottom: 1px solid #f0f0f0;
    `
    row.addEventListener('mouseenter', () => (row.style.background = '#f5f8ff'))
    row.addEventListener('mouseleave', () => (row.style.background = ''))
    row.addEventListener('click', () => {
      void reminderFocusEntry(line.entryId).catch((err) => console.error(ipcErrorMessage(err)))
    })

    const line1 = document.createElement('div')
    line1.style.cssText = 'font-size:15px; font-weight:600; color:#1a1a1a; margin-bottom:2px;'
    line1.textContent = line.title

    const line2 = document.createElement('div')
    line2.style.cssText = 'font-size:13px; color:#5f6368;'
    const kindTag = document.createElement('span')
    kindTag.textContent = line.kind === 'advance' ? '即将开始' : '现在开始'
    kindTag.style.cssText = `
      display:inline-block; margin-right:6px; padding:1px 8px; border-radius:10px;
      font-size:11px; color:#003690; background:#E8EEF9;
    `
    line2.appendChild(kindTag)
    line2.appendChild(document.createTextNode(line.timeText))
    if (line.location) {
      const loc = document.createElement('span')
      loc.textContent = ` · ${line.location}`
      loc.style.color = '#188038'
      line2.appendChild(loc)
    }

    row.appendChild(line1)
    row.appendChild(line2)
    list.appendChild(row)
  }

  card.appendChild(header)
  card.appendChild(list)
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

// 主流程：订阅 reminder:show → 渲染 + 播声
onReminderShow((payload) => {
  render(payload)
  void playSound()
})
