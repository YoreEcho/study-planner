/**
 * 课表行定位纯函数（V3.2 F2 终审版）
 *
 * 背景：课表曾固定 5 行（1-2 / 3-4 / 5-6 / 7-8 / 9-10），且行匹配只做
 * 「periodRaw 前导节次 → floor((p-1)/2)」+「起止时间精确相等」，匹配不到一律
 * `return 0` —— 真实作息 7 大节的课程大量塌进第 1 行。
 *
 * V3.2 终审确认作息 7 大节（主理人裁决）：
 *   ① 08:00-09:50  ② 10:10-12:00  ③ 12:10-14:00  ④ 14:10-16:00
 *   ⑤ 16:20-18:10  ⑥ 19:00-20:50  ⑦ 21:00-21:50（暂无课 → 矮行）
 *
 * 本模块同时被主课表（TimetableGrid）与放大浮层（TimetableZoomDialog）复用，
 * 消除两处同款函数的重复实现；纯函数、无 DOM 依赖，可直接单测。
 */
import type { CourseEntry, PeriodMapping } from '../types'
import { hmToMinutes } from './dateUtils'
import { fnv1a } from './hash'

/** 课表行数：终审确认 7 个大节（第 1 ~ 第 7 节） */
export const TIMETABLE_ROW_COUNT = 7

/** 节次上限（7 行 × 2 小节 = 14） */
export const MAX_PERIOD_NUMBER = TIMETABLE_ROW_COUNT * 2

/** 起止时间容错（分钟）：真实作息与内置默认常有 ±10 分钟差 */
export const TIME_TOLERANCE_MIN = 10

export interface TimetableRow {
  /** 行标签（小节区间），如 '1-2'；periodTimes 缺段时由序号推导 */
  label: string
  start: string
  end: string
}

/**
 * 时段行定义：固定 7 行。periodTimes 不足 7 段时，缺行用「序号推导标签 + 空时间」兜底，
 * 保证网格行数恒定（不会因数据缺失抖成 5 / 6 行）。
 */
export function buildRows(periodTimes: PeriodMapping[]): TimetableRow[] {
  return Array.from({ length: TIMETABLE_ROW_COUNT }, (_, i) => {
    const pt = Array.isArray(periodTimes) ? periodTimes[i] : undefined
    if (pt && Array.isArray(pt.periods) && pt.periods.length >= 2) {
      return { label: `${pt.periods[0]}-${pt.periods[1]}`, start: pt.start ?? '', end: pt.end ?? '' }
    }
    return { label: `${i * 2 + 1}-${i * 2 + 2}`, start: '', end: '' }
  })
}

/**
 * 由课程推断其所属行（0..6），四级匹配，绝不无脑 return 0：
 *  ① periodRaw 前导节次（第 13-14 节 → 行 6）
 *  ② 起止时间与某大节精确相等
 *  ③ 时间区间被某大节包含（±10 分钟容错，覆盖 10:10-12:00 这类偏移作息）
 *  ④ 兜底：起始时间与该大节起始时间最接近的一行
 *
 * 脏数据防护（QA DEFECT-2）：periodTimes 长度正确但元素为 null / 非对象时跳过该行，
 * 绝不抛 TypeError —— 渲染层对脏配置只允许降级，不允许白屏。
 */
export function rowIndexForCourse(course: CourseEntry, periodTimes: PeriodMapping[]): number {
  const list = Array.isArray(periodTimes) ? periodTimes : []
  const lastIndex = Math.max(0, Math.min(TIMETABLE_ROW_COUNT, list.length) - 1)

  // ① periodRaw 前导节次（仅在合法节次范围内生效）
  const m = course.periodRaw ? course.periodRaw.match(/\d+/) : null
  if (m) {
    const p = Number(m[0])
    if (Number.isFinite(p) && p >= 1 && p <= MAX_PERIOD_NUMBER) {
      return Math.min(lastIndex, Math.floor((p - 1) / 2))
    }
  }

  const startMin = hmToMinutes(course.startTime ?? '')
  const endMin = hmToMinutes(course.endTime ?? '')
  if (startMin === null || endMin === null) return 0

  // ② 起止时间精确相等（脏元素守卫：periodTimes 元素可能为 null / 非对象，见 QA DEFECT-2）
  const exact = list.findIndex((pt) => !!pt && pt.start === course.startTime && pt.end === course.endTime)
  if (exact >= 0) return Math.min(lastIndex, exact)

  // ③ 时间区间包含（±10 分钟容错）
  for (let i = 0; i <= lastIndex; i++) {
    const pt = list[i]
    if (!pt) continue
    const ps = hmToMinutes(pt.start ?? '')
    const pe = hmToMinutes(pt.end ?? '')
    if (ps === null || pe === null) continue
    if (startMin >= ps - TIME_TOLERANCE_MIN && endMin <= pe + TIME_TOLERANCE_MIN) return i
  }

  // ④ 兜底：起始时间最接近的大节
  let best = 0
  let bestDiff = Number.POSITIVE_INFINITY
  for (let i = 0; i <= lastIndex; i++) {
    const pt = list[i]
    if (!pt) continue
    const ps = hmToMinutes(pt.start ?? '')
    if (ps === null) continue
    const diff = Math.abs(ps - startMin)
    if (diff < bestDiff) {
      bestDiff = diff
      best = i
    }
  }
  return best
}

/** 课表格子档位：fnv1a(courseName) % 3 → a/b/c（同源课程恒定同色，无新字段） */
export function slotTierClass(courseName: string): string {
  const tier = fnv1a(courseName) % 3
  return tier === 0 ? 'a' : tier === 1 ? 'b' : 'c'
}
