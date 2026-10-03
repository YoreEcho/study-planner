/**
 * 今日视图共享纯函数（V3 §T01：从原 src/components/TodayView.tsx 原样搬运）
 * 注：V3.2 F5 后左栏改走 TodaySchedulePane，TodayView.tsx / QuoteCard.tsx 已作为死代码删除；
 *     本文件是这两个纯函数的**唯一归属**，App 与 TodaySchedulePane 均从此处导入。
 */
import type { HolidayDay, PlanEntry, Settings } from '../types'
import { hmToMinutes, weekdayOf } from './dateUtils'
import { isReminderSuppressed, matchWeekday } from './holiday'

/**
 * 今日条目：weekly 当日「生效星期」+ once 当日日期，按 startTime 升序。
 * - 生效星期由 matchWeekday 现算（workday 可重映射；holiday 不改变星期）
 * - 停课日（holiday）抑制课表来源（schedule-import）条目，手写计划照常保留
 */
export function selectTodayPlans(
  plans: PlanEntry[],
  dateStr: string,
  holidayDays: Record<string, HolidayDay> = {}
): PlanEntry[] {
  const wd = matchWeekday(holidayDays, dateStr, weekdayOf(dateStr))
  return plans
    .filter((p) => (p.repeat === 'weekly' ? p.weekday === wd : p.specificDate === dateStr))
    .filter((p) => !isReminderSuppressed(holidayDays, dateStr, p.source))
    .sort((a, b) => (hmToMinutes(a.startTime) ?? 0) - (hmToMinutes(b.startTime) ?? 0))
}

/** 下一次提醒（advance 优先）：返回 HH:mm + 标题 + 提前分钟 */
export function nextReminderInfo(
  plans: PlanEntry[],
  settings: Settings | null,
  dateStr: string,
  nowHm: string,
  holidayDays: Record<string, HolidayDay> = {}
): { time: string; title: string; advance: number } | null {
  const todayPlans = selectTodayPlans(plans, dateStr, holidayDays).filter((p) => p.remind?.enabled)
  const nowMin = hmToMinutes(nowHm) ?? 0
  const defaultAdvance = settings?.remindAdvanceMinutes ?? 10

  let best: { time: string; title: string; advance: number; sortKey: number } | null = null
  for (const p of todayPlans) {
    const startMin = hmToMinutes(p.startTime) ?? 0
    if (startMin < nowMin) continue // 已开始的不算
    const advance = p.remind.advanceMinutes ?? defaultAdvance
    const candidates: { fireMin: number; label: 'advance' | 'start' }[] = []
    if (startMin - advance > nowMin) candidates.push({ fireMin: startMin - advance, label: 'advance' })
    candidates.push({ fireMin: startMin, label: 'start' })
    for (const c of candidates) {
      const hm = `${String(Math.floor(c.fireMin / 60)).padStart(2, '0')}:${String(c.fireMin % 60).padStart(2, '0')}`
      if (!best || c.fireMin < best.sortKey) {
        best = {
          time: hm,
          title: p.title,
          advance: c.label === 'advance' ? advance : 0,
          sortKey: c.fireMin
        }
      }
    }
  }
  if (!best) return null
  return { time: best.time, title: best.title, advance: best.advance }
}
