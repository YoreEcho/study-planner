/**
 * 挂件 V5.3 主区「下一件要做的事」纯函数。
 *
 * 规则（用户确认）：
 *  - 剩余 ≤ 60 分钟：逐秒倒计时（MM:SS / 超过 60 分钟累加分钟）
 *  - 60 分钟 < 剩余 < 24 小时：「N 小时」
 *  - 剩余 ≥ 24 小时：「N 天」
 *  - 目标日/考试（ImportantDay）：始终按「还有 N 天」
 *
 * 本模块不读全局、不写盘、不依赖 Electron，便于单测。
 */
import type { PlanEntry } from '../types'
import { hmToMinutes, isValidDateStr } from './dateUtils'
import { formatCountdown } from './widgetData'

export interface RemainingDisplay {
  lead: string
  value: string
  unit: string
  ticking: boolean
  compact: string
}

/** 按已批准的阈值格式化剩余秒数；负值按 0 处理 */
export function formatRemaining(seconds: number, lead: string): RemainingDisplay {
  const s = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  if (s <= 3600) {
    const text = formatCountdown(s)
    return { lead, value: text, unit: '', ticking: true, compact: `${lead} ${text}` }
  }
  if (s < 86_400) {
    const hours = Math.max(1, Math.floor(s / 3600))
    return { lead, value: String(hours), unit: '小时', ticking: false, compact: `${lead} ${hours} 小时` }
  }
  // 用向下取整：还剩 25 小时按「1 天」而不是向上凑成「2 天」
  const days = Math.max(1, Math.floor(s / 86_400))
  return { lead, value: String(days), unit: '天', ticking: false, compact: `${lead} ${days} 天` }
}

export interface UpcomingPlanOccurrence {
  plan: PlanEntry
  /** 开始时刻（本地时区 epoch 毫秒） */
  targetMs: number
  date: string
  startTime: string
}

function parseLocalDate(dateStr: string): Date | null {
  if (!isValidDateStr(dateStr)) return null
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y, m - 1, d, 0, 0, 0, 0)
}

function localDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * 从 `plans` 中选「下一个未来的一次性待办」：
 *  - 只看 repeat === 'once' 且有合法 specificDate 的条目；
 *  - 仅日期晚于 today 的条目（今天的事项由 todayScheduleRows 负责，含正在进行/即将开始）；
 *  - 返回开始时刻最早的一条；同一时刻保持输入顺序。
 * 每周重复条目视为常规日程，不算「倒计日」目标。
 */
export function pickUpcomingPlan(plans: PlanEntry[], today: string, nowMs: number): UpcomingPlanOccurrence | null {
  let best: UpcomingPlanOccurrence | null = null
  for (const plan of plans) {
    if (plan.repeat !== 'once') continue
    const date = plan.specificDate
    if (!date || date <= today || !isValidDateStr(date)) continue
    const startMin = hmToMinutes(plan.startTime)
    if (startMin === null) continue
    const [y, m, d] = date.split('-').map(Number)
    const target = new Date(y, m - 1, d, Math.floor(startMin / 60), startMin % 60, 0, 0)
    const targetMs = target.getTime()
    if (!Number.isFinite(targetMs) || targetMs <= nowMs) continue
    if (!best || targetMs < best.targetMs) {
      best = { plan, targetMs, date, startTime: plan.startTime }
    }
  }
  return best
}

/** 未来待办的日期说明：「12 月 25 日 09:00 开始」（跨年时带年份） */
export function formatFuturePlanMeta(date: string, today: string, startTime: string): string {
  const parsed = parseLocalDate(date)
  if (!parsed) return `${date} ${startTime} 开始`
  const d = parsed.getDate()
  const m = parsed.getMonth() + 1
  const y = parsed.getFullYear()
  const ty = Number(today.slice(0, 4))
  return `${y === ty ? '' : `${y} 年 `}${m} 月 ${d} 日 ${startTime} 开始`
}

/** 当前时刻的下一个整点（用于快捷添加默认开始时间）；23:xx 会滚到次日 00:00 */
export function nextQuickSlot(nowMs: number): { date: string; time: string } {
  const d = new Date(nowMs)
  d.setMinutes(0, 0, 0)
  d.setHours(d.getHours() + 1)
  return {
    date: localDateStr(d),
    time: `${String(d.getHours()).padStart(2, '0')}:00`
  }
}

/** 本地日期 'YYYY-MM-DD' 的零点 epoch 毫秒；非法返回 NaN */
export function localDayStartMs(dateStr: string): number {
  const d = parseLocalDate(dateStr)
  return d ? d.getTime() : NaN
}
