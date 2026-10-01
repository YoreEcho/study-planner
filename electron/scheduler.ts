/**
 * SchedulerService + 纯函数核心（架构 §1.5 提醒调度）
 * - tick 间隔 20s，分钟键去重（同一分钟只处理一次），误差 ≤1 分钟
 * - 每条目每天至多 2 槽：advance（开始前 N 分钟）与 start；同分钟或 advance 落在过去/负值时只保留一个
 * - 槽 key = entryId|YYYY-MM-DD|advance|HH:mm，持久化 reminder-log.json（48h）
 * - 同分钟合并为一个 ReminderPayload；启动 24h 差集补发（逐条）
 * - 跨零点条目 endTime < startTime 归属开始日，仅按 startTime 提醒
 *
 * 可测性铁律：computeSlots / groupSlotsByMinute / diffMissed 为纯函数，不 import electron 之外的任何运行时状态
 */
import type { PlanEntry, ReminderLine, ReminderPayload, ReminderSlot, Settings } from '../src/types'
import { hmToMinutes, minutesToHM } from '../src/lib/dateUtils'
import type { StoreService } from './store'

export const TICK_INTERVAL_MS = 20 * 1000
export const CATCHUP_WINDOW_HOURS = 24

/** 今天 'YYYY-MM-DD'（本地时区） */
export function todayDateStr(): string {
  const d = new Date()
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 'HH:mm' 当前时刻 */
export function nowHMStr(): string {
  const d = new Date()
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 条目在某具体日期是否生效（weekly 看星期；once 看日期） */
function entryActiveOn(entry: PlanEntry, dateStr: string, weekday: number): boolean {
  if (entry.repeat === 'weekly') return entry.weekday === weekday
  return entry.specificDate === dateStr
}

/** 构造提醒行文本 */
function buildLine(entry: PlanEntry, kind: 'advance' | 'start', advanceMinutes: number): ReminderLine {
  const range = `${entry.startTime}-${entry.endTime}`
  const suffix = kind === 'advance' ? `（${advanceMinutes} 分钟后开始）` : '（现在开始）'
  return {
    entryId: entry.id,
    title: entry.title,
    timeText: `${range}${suffix}`,
    location: entry.location,
    kind
  }
}

/**
 * 纯函数：给定 plans + settings + 日期，计算当日全部提醒槽
 * - 每个启用提醒的条目产生 advance 与 start 两槽
 * - advance 分钟值 = entry.remind.advanceMinutes ?? settings.remindAdvanceMinutes
 * - advance 与 start 同分钟、或 advance ≤ 0（落在过去/负值）时只保留 start 槽
 * - advance 跨零点回退（如 00:10 提前 20 分钟 → 前一天 23:50）时按归属开始日原则丢弃 advance 槽
 */
export function computeSlots(plans: PlanEntry[], settings: Settings, dateStr: string): ReminderSlot[] {
  const slots: ReminderSlot[] = []
  const weekday = (() => {
    const d = new Date(`${dateStr}T00:00:00`)
    const day = d.getDay()
    return day === 0 ? 7 : day
  })()

  for (const entry of plans) {
    if (!entry.remind?.enabled) continue
    if (!entryActiveOn(entry, dateStr, weekday)) continue

    const startMin = hmToMinutes(entry.startTime)
    if (startMin === null) continue

    const advanceMinutes = entry.remind.advanceMinutes ?? settings.remindAdvanceMinutes
    const advanceMin = startMin - advanceMinutes

    // start 槽（永远存在）
    slots.push({
      key: `${entry.id}|${dateStr}|start|${entry.startTime}`,
      entryId: entry.id,
      date: dateStr,
      minute: entry.startTime,
      kind: 'start',
      line: buildLine(entry, 'start', advanceMinutes)
    })

    // advance 槽：同分钟或非法（≤0 即落在零点之前）时跳过
    if (advanceMinutes > 0 && advanceMin > 0 && advanceMin !== startMin) {
      const minute = minutesToHM(advanceMin)
      slots.push({
        key: `${entry.id}|${dateStr}|advance|${minute}`,
        entryId: entry.id,
        date: dateStr,
        minute,
        kind: 'advance',
        line: buildLine(entry, 'advance', advanceMinutes)
      })
    }
  }
  return slots
}

/** 纯函数：按分钟分组（同分钟合并） */
export function groupSlotsByMinute(slots: ReminderSlot[]): Map<string, ReminderSlot[]> {
  const map = new Map<string, ReminderSlot[]>()
  for (const s of slots) {
    const arr = map.get(s.minute)
    if (arr) arr.push(s)
    else map.set(s.minute, [s])
  }
  return map
}

/**
 * 纯函数：24h 补发差集
 * 给定全部槽、已 fired 的 key 集合、当前时刻（dateStr + minute），返回应发而未发的槽
 * - 严格按时间差：0 ≤ (now - slot) ≤ 24h（未来槽不算错过；超过 24h 的不补）
 */
export function diffMissed(
  slots: ReminderSlot[],
  firedKeys: Set<string>,
  nowDateStr: string,
  nowMinute: string
): ReminderSlot[] {
  const nowTs = new Date(`${nowDateStr}T${nowMinute}:00`).getTime()
  const windowMs = CATCHUP_WINDOW_HOURS * 3600 * 1000

  return slots.filter((s) => {
    if (firedKeys.has(s.key)) return false
    const slotTs = new Date(`${s.date}T${s.minute}:00`).getTime()
    if (Number.isNaN(slotTs)) return false
    const delta = nowTs - slotTs
    return delta >= 0 && delta <= windowMs
  })
}

/** 由一批同分钟槽生成合并 payload（同分钟合并机制） */
export function buildPayload(slots: ReminderSlot[]): ReminderPayload {
  return {
    id: `rp-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    firedAt: new Date().toISOString(),
    lines: slots.map((s) => s.line)
  }
}

/** SchedulerService 依赖注入接口（便于测试替身） */
export interface SchedulerDeps {
  store: Pick<
    StoreService,
    'readPlans' | 'readSettings' | 'loadFiredLog' | 'appendFiredKeys' | 'pruneFiredLog'
  >
  /** 展示提醒小窗（payload 合并行） */
  showReminder(payload: ReminderPayload): void
  /** 发送系统通知（silent，正文为明细） */
  sendSystemNotification(title: string, body: string): void
}

export class SchedulerService {
  private timer: ReturnType<typeof setInterval> | null = null
  private lastTickMinute: string | null = null
  private readonly deps: SchedulerDeps

  constructor(deps: SchedulerDeps) {
    this.deps = deps
  }

  /** app ready 后调用：清理过期日志 → 补发 → 定时 tick */
  start(): void {
    this.deps.store.pruneFiredLog()
    this.catchUpMissed()
    this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS)
    // 立即 tick 一次，避免启动后最长 20s 空窗
    this.tick()
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** 启动补发：过去 24h 内应发而未 fired 的槽逐条弹窗 */
  catchUpMissed(): void {
    try {
      const nowDateStr = todayDateStr()
      const nowMinute = nowHMStr()
      const plans = this.deps.store.readPlans()
      const settings = this.deps.store.readSettings()
      const firedKeys = new Set(this.deps.store.loadFiredLog().map((f) => f.key))

      const todaySlots = computeSlots(plans, settings, nowDateStr)
      const yesterdaySlots = computeSlots(plans, settings, addDaysStr(nowDateStr, -1))
      const missed = diffMissed([...todaySlots, ...yesterdaySlots], firedKeys, nowDateStr, nowMinute)

      // 按时间顺序逐条补发（每条独立 payload，带"错过的提醒"标记）
      missed.sort((a, b) => (a.date === b.date ? a.minute.localeCompare(b.minute) : a.date.localeCompare(b.date)))
      for (const slot of missed) {
        const payload: ReminderPayload = {
          id: `rp-catchup-${slot.key}-${Date.now()}`,
          firedAt: new Date().toISOString(),
          lines: [
            {
              ...slot.line,
              timeText: `${slot.line.timeText} · 错过的提醒（${slot.date} ${slot.minute}）`
            }
          ]
        }
        this.fire(payload, [slot.key])
      }
    } catch (err) {
      // 补发失败不阻断启动
      console.error('[scheduler] catchUpMissed failed:', err)
    }
  }

  /** 定时 tick：分钟去重 → 读数据 → computeSlots → 命中过滤 → 合并 → 发通知 → 记 fired */
  tick(): void {
    try {
      const nowMinute = nowHMStr()
      if (this.lastTickMinute === nowMinute) return // 同一分钟只处理一次
      this.lastTickMinute = nowMinute

      const dateStr = todayDateStr()
      const plans = this.deps.store.readPlans()
      const settings = this.deps.store.readSettings()
      const firedKeys = new Set(this.deps.store.loadFiredLog().map((f) => f.key))

      const slots = computeSlots(plans, settings, dateStr)
      const grouped = groupSlotsByMinute(slots)
      const hits = (grouped.get(nowMinute) ?? []).filter((s) => !firedKeys.has(s.key))

      if (hits.length === 0) return

      const payload = buildPayload(hits)
      this.fire(payload, hits.map((s) => s.key))
    } catch (err) {
      console.error('[scheduler] tick failed:', err)
    }
  }

  /** 触发一次提醒：小窗 + silent 系统通知 + 记 fired + 清理 48h 前日志 */
  private fire(payload: ReminderPayload, keys: string[]): void {
    const body =
      payload.lines.map((l) => `${l.timeText} ${l.title}${l.location ? ` · ${l.location}` : ''}`).join('\n') ||
      '学习计划提醒'
    try {
      this.deps.showReminder(payload)
    } catch (err) {
      console.error('[scheduler] showReminder failed:', err)
    }
    try {
      this.deps.sendSystemNotification('学习计划提醒', body)
    } catch (err) {
      console.error('[scheduler] sendSystemNotification failed:', err)
    }
    this.deps.store.appendFiredKeys(keys)
    this.deps.store.pruneFiredLog()
  }
}

/** 日期字符串减一天（本地时区，供补发窗口使用） */
function addDaysStr(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() + n)
  const pad = (x: number) => (x < 10 ? `0${x}` : String(x))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
