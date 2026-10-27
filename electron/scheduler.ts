/**
 * SchedulerService + 纯函数核心（架构 §1.5 提醒调度）
 * - tick 间隔 20s，分钟键去重（同一分钟只处理一次），误差 ≤1 分钟
 * - 每条目每天：1 个 start 槽 + advance 窗口内每 5 分钟一个 advance 槽；槽 key 含分钟天然去重
 * - 槽 key = entryId|YYYY-MM-DD|advance|HH:mm，持久化 reminder-log.json（48h）
 * - 同分钟合并为一个 ReminderPayload；启动 24h 差集补发（逐条）
 * - 跨零点条目 endTime < startTime 归属开始日，仅按 startTime 提醒
 *
 * 提醒数据源 = plans + courses 合并（V3.2 F6「导入即可提醒」）：
 *   - tick / catchUpMissed 经 slotsForDate() 统一读数据 → 合并 → computeSlots，避免两处分叉
 *   - 导入课表（courses）按周次过滤（coursesAsReminderPlans）后与 plans 一并参与提醒
 *   - 课程提前量取自 ui-prefs.json 的 UiPrefs.courseAdvanceMinutes（默认 10），独立于全局 remindAdvanceMinutes
 *
 * 可测性铁律：computeSlots / groupSlotsByMinute / diffMissed 为纯函数，不 import electron 之外的任何运行时状态
 */
import type { HolidayDay, PlanEntry, ReminderLine, ReminderPayload, ReminderSlot, Settings, UiPrefs } from '../src/types'
import { hmToMinutes, minutesToHM, weekdayOf } from '../src/lib/dateUtils'
import { coursesAsReminderPlans } from '../src/lib/courseSchedule'
import { isReminderSuppressed, matchWeekday } from '../src/lib/holiday'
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

/**
 * 构造提醒行文本
 *
 * @param courseDate 课程归属日 'YYYY-MM-DD'（V4.30 自动退场需要它算退场时刻；
 *                   跨零点条目归属开始日）
 */
function buildLine(
  entry: PlanEntry,
  kind: 'advance' | 'start',
  advanceMinutes: number,
  courseDate: string
): ReminderLine {
  const range = `${entry.startTime}-${entry.endTime}`
  const suffix = kind === 'advance' ? `（${advanceMinutes} 分钟后开始）` : '（现在开始）'
  return {
    entryId: entry.id,
    title: entry.title,
    timeText: `${range}${suffix}`,
    location: entry.location,
    kind,
    // V4.14 方案 C：结构化字段供提醒小窗左栏大字/小字分排（timeText 格式保持不变）
    startTime: entry.startTime,
    endTime: entry.endTime,
    leadText: kind === 'advance' ? `${advanceMinutes} 分钟后` : '现在',
    // V4.30：课程归属日 —— 提醒小窗据此判断「这行到点该退场了」
    courseDate
  }
}

/** 提前量规整：四舍五入 snap 到 5 的倍数，钳 0..120（防御脏数据） */
function clampAdvance(x: number): number {
  if (!Number.isFinite(x)) return 0
  return Math.round(Math.min(120, Math.max(0, x)) / 5) * 5
}

/**
 * 纯函数：给定 plans + settings + 日期，计算当日全部提醒槽
 * - 每个启用提醒的条目产生 1 个 start 槽 + advance 窗口内每 5 分钟一个 advance 槽
 * - advance 分钟值 = entry.remind.advanceMinutes ?? settings.remindAdvanceMinutes（snap 到 5 的倍数、钳 0..120）
 * - advance 槽从 startMin−advanceMinutes 到 startMin（不含 start）每 5 分钟一槽；槽距开始的实际分钟数 N 写入文案
 * - advance ≤ 0 时只保留 start 槽；advance 槽落在前日（m<0）时丢弃，归属开始日
 * - 节假日闸门（第 4 参，可选）：
 *     ① 停课日（kind==='holiday'）抑制 source==='schedule-import' 的条目；
 *     ② 生效星期由 matchWeekday 现算（workday 且带 asWeekday 时重映射，holiday 不改变星期）。
 *   缺省 {} → 与改造前逐字行为完全一致（零回归）。
 */
export function computeSlots(
  plans: PlanEntry[],
  settings: Settings,
  dateStr: string,
  holidayDays: Record<string, HolidayDay> = {}
): ReminderSlot[] {
  const slots: ReminderSlot[] = []
  const natural = weekdayOf(dateStr)
  const effWeekday = matchWeekday(holidayDays, dateStr, natural)

  for (const entry of plans) {
    if (!entry.remind?.enabled) continue
    if (isReminderSuppressed(holidayDays, dateStr, entry.source)) continue // ← 假日唯一闸门
    if (!entryActiveOn(entry, dateStr, effWeekday)) continue

    const startMin = hmToMinutes(entry.startTime)
    if (startMin === null) continue

    // advance 窗口（snap 到 5 的倍数、钳 0..120，防御脏数据）
    const advanceMinutes = clampAdvance(entry.remind.advanceMinutes ?? settings.remindAdvanceMinutes)

    // start 槽（永远存在）
    slots.push({
      key: `${entry.id}|${dateStr}|start|${entry.startTime}`,
      entryId: entry.id,
      date: dateStr,
      minute: entry.startTime,
      kind: 'start',
      line: buildLine(entry, 'start', advanceMinutes, dateStr)
    })

    // advance 槽：从 startMin−advanceMinutes 到 startMin（不含 start）每 5 分钟一槽
    // 槽距开始的实际分钟数 N 写入文案；m<0（前日）的槽丢弃，归属开始日
    if (advanceMinutes > 0) {
      const earliest = startMin - advanceMinutes
      for (let m = earliest; m < startMin; m += 5) {
        if (m < 0) continue
        const minute = minutesToHM(m)
        const n = startMin - m
        slots.push({
          key: `${entry.id}|${dateStr}|advance|${minute}`,
          entryId: entry.id,
          date: dateStr,
          minute,
          kind: 'advance',
          line: buildLine(entry, 'advance', n, dateStr)
        })
      }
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
    'readPlans' | 'readCourses' | 'readTerm' | 'readSettings' | 'loadFiredLog' | 'appendFiredKeys' | 'pruneFiredLog'
  > & { readHolidayDays?: () => Record<string, HolidayDay> }
  /**
   * 读取 UI 偏好（userData/ui-prefs.json）。
   * 课程提前量 courseAdvanceMinutes 取自此处（默认 10），与全局 Settings.remindAdvanceMinutes 相互独立。
   */
  readUiPrefs: () => UiPrefs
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

  /**
   * 单一数据出口：读 plans + courses → 合并 → computeSlots。
   * 把「读数据 → 合并 → computeSlots」收敛到一处，避免 tick / catchUpMissed 两处分叉。
   */
  private slotsForDate(settings: Settings, dateStr: string): ReminderSlot[] {
    const plans = this.deps.store.readPlans()
    const courses = this.deps.store.readCourses()
    const term = this.deps.store.readTerm()
    // 课程提前量取自 ui-prefs.json（UiPrefs.courseAdvanceMinutes），默认 10（上课前 10 分钟提醒）；
    // 与 settings.remindAdvanceMinutes（全局提前量，作用于手动计划）相互独立。
    const courseAdvanceMinutes = this.deps.readUiPrefs().courseAdvanceMinutes
    // 节假日稀疏表（可选注入；测试替身未提供 → {} → 与改造前行为一致）
    const holidayDays = this.deps.store.readHolidayDays?.() ?? {}
    const merged = [
      ...plans,
      ...coursesAsReminderPlans(courses, plans, dateStr, term, courseAdvanceMinutes, holidayDays)
    ]
    return computeSlots(merged, settings, dateStr, holidayDays)
  }

  /** 启动补发：过去 24h 内应发而未 fired 的槽逐条弹窗 */
  catchUpMissed(): void {
    try {
      const nowDateStr = todayDateStr()
      const nowMinute = nowHMStr()
      const settings = this.deps.store.readSettings()
      const firedKeys = new Set(this.deps.store.loadFiredLog().map((f) => f.key))

      const todaySlots = this.slotsForDate(settings, nowDateStr)
      const yesterdaySlots = this.slotsForDate(settings, addDaysStr(nowDateStr, -1))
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
      const settings = this.deps.store.readSettings()
      const firedKeys = new Set(this.deps.store.loadFiredLog().map((f) => f.key))

      const slots = this.slotsForDate(settings, dateStr)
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
