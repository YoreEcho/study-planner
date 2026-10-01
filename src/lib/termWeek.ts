/**
 * 学期周次纯函数（V3 §4.5 / §4.6，硬约束 C2 的落点）
 * 只做字符串日期运算，不写盘、不依赖 Electron，可单测。
 * 铁律：一切日期为 'YYYY-MM-DD' 字符串。
 */
import { addDays, diffDays, isValidDateStr } from './dateUtils'
import type { TermWeekInfo, WeekRange } from '../types'

/** 默认学期周数 */
export const DEFAULT_TERM_WEEKS = 18
/** 默认开学日期（2026-09-07，周一） */
export const DEFAULT_TERM_START = '2026-09-07'
/** 学期周数合法区间 */
export const MIN_TERM_WEEKS = 1
export const MAX_TERM_WEEKS = 30

/** 学期周数归一化：非数字 / 越界 → 18 兜底 */
export function normalizeTermWeeks(weeks: unknown, fallback: number = DEFAULT_TERM_WEEKS): number {
  const n = typeof weeks === 'number' && Number.isFinite(weeks) ? Math.round(weeks) : NaN
  if (!Number.isFinite(n)) return fallback
  if (n < MIN_TERM_WEEKS || n > MAX_TERM_WEEKS) return fallback
  return n
}

/**
 * 学期起止日期（闭区间）：start = 开学日，end = start + weeks*7 - 1 天
 * 开学日非法时按「零长度学期」处理（start = end = 原值），不抛错。
 */
export function termWeekBounds(termStart: string, termWeeks: number): { start: string; end: string } {
  const weeks = normalizeTermWeeks(termWeeks)
  if (!isValidDateStr(termStart)) return { start: termStart, end: termStart }
  return { start: termStart, end: addDays(termStart, weeks * 7 - 1) }
}

/**
 * 当前教学周三态（§4.6）：
 * - 开学前 → { phase: 'before', week: null }
 * - 学期内 → { phase: 'in', week: floor(diffDays / 7) + 1 }
 * - 学期结束 → { phase: 'after', week: null }
 * 开学日非法 / 今日非法 → 返回 before，不抛错；周数非法 → 用 18 兜底。
 */
export function currentTermWeek(termStart: string, today: string, termWeeks: number): TermWeekInfo {
  const weeks = normalizeTermWeeks(termWeeks)
  const info = (phase: TermWeekInfo['phase'], week: number | null): TermWeekInfo => ({
    phase,
    week,
    totalWeeks: weeks,
    termStart
  })
  if (!isValidDateStr(termStart) || !isValidDateStr(today)) return info('before', null)

  const diff = diffDays(today, termStart)
  if (diff < 0) return info('before', null)
  if (diff >= weeks * 7) return info('after', null)
  return info('in', Math.floor(diff / 7) + 1)
}

/** 「第 N 周 / 距开学 N 天 / 学期已结束」展示文案（设置页预览与课表脚注共用） */
export function termWeekText(info: TermWeekInfo, today: string): string {
  if (info.phase === 'in') return `第 ${info.week} 周 / 共 ${info.totalWeeks} 周`
  if (info.phase === 'before') {
    const days = isValidDateStr(today) && isValidDateStr(info.termStart) ? -diffDays(today, info.termStart) : null
    return days === null ? '尚未开学' : `距开学 ${days} 天`
  }
  return '学期已结束'
}

/** 连续周次范围正则：1-16 / 1~16 / 1—16 / 1－16，允许两侧空格 */
const RANGE_RE = /^(\d{1,2})\s*[-~—－]\s*(\d{1,2})/
/** 单周 / 双周标记（含 '1-16周(单)' 这类括号变体） */
const ODD_EVEN_RE = /[单双]/
/** 逗号 / 顿号枚举标记 */
const ENUM_RE = /[，,、]/

/**
 * 周次原文 → 连续范围（渲染层现算，不落盘 CourseEntry —— 硬约束 C2）
 *
 * | 输入            | start | end  | unsupported |
 * |-----------------|-------|------|-------------|
 * | undefined / ''  | 1     | 全部 | false       |
 * | '1-16周'        | 1     | 16   | false       |
 * | '单周'/'1,3,5周'| 1     | 全部 | true        |
 * | '3'             | 3     | 3    | false       |
 * | 无法解析        | 1     | 全部 | false       |
 */
export function resolveWeekRange(weeksRaw?: string | null, totalWeeks: number = DEFAULT_TERM_WEEKS): WeekRange {
  const total = normalizeTermWeeks(totalWeeks)
  const raw = typeof weeksRaw === 'string' ? weeksRaw.trim() : ''
  const full = (unsupported: boolean, start = 1, end = total): WeekRange => ({
    start,
    end,
    unsupported,
    raw: raw === '' ? null : raw
  })

  // 空值：按全学期处理
  if (raw === '') return full(false)

  // 单周 / 双周优先判定（'1-16周(单)' 亦属此类）
  if (ODD_EVEN_RE.test(raw)) return full(true)

  // 连续范围
  const m = RANGE_RE.exec(raw)
  if (m) {
    const start = Math.max(1, Number(m[1]))
    const end = Math.max(start, Number(m[2]))
    return full(false, start, end)
  }

  // 逗号 / 顿号枚举
  if (ENUM_RE.test(raw)) return full(true)

  // 单个周次数字（闭区间长度为 1，属合法连续范围）
  if (/^\d{1,2}$/.test(raw)) {
    const n = Number(raw)
    return full(false, n, n)
  }

  // 无法解析：按全学期显示
  return full(false)
}

/** 判断某周是否落在范围内（unsupported 时一律视为全学期包含） */
export function weekInRange(week: number, range: WeekRange): boolean {
  if (range.unsupported) return true
  return week >= range.start && week <= range.end
}

/* =================================================================================
 * V3.2 F2：周次精确解析（枚举 / 单双周）—— 渲染层现算，不落盘（硬约束 C2）
 *
 * 背景：resolveWeekRange 只能表达「连续范围」，遇到「单周」「第01,03,05周」一律
 * 标 unsupported → weekInRange 兜底为「每周都上」，导致单周课被当成每周课。
 * 这里新增一套能精确表达「奇偶周 + 离散枚举」的解析，供课表判断「本周是否有课」。
 *
 * 铁律：resolveWeekRange / weekInRange 的签名与行为保持原样（既有用例依赖其契约），
 *      本组函数为**纯增量**，两者互不干扰。
 * ================================================================================= */

/**
 * 周次解析结果（渲染层现算）
 * - range：连续区间；step 缺省 = 每周；step=1 = 单周（只取奇数周）；step=2 = 双周（只取偶数周）
 * - set：离散枚举（去重升序）
 * - unknown：空值 / 无法解析 → 由 weekInSet 兜底为「包含」
 */
export type WeekSetResult =
  | { kind: 'range'; start: number; end: number; step?: 1 | 2 }
  | { kind: 'set'; weeks: number[] }
  | { kind: 'unknown' }

/** 枚举分隔符：英文逗号 / 中文逗号 / 顿号 / 分号 */
const ENUM_SPLIT_RE = /[,，、;；]/
/** 枚举项：单个周次（3）或子区间（1-8） */
const TOKEN_RANGE_RE = /^(\d{1,2})\s*[-~—－]\s*(\d{1,2})$/

/** 抽取字符串中的全部 1-2 位数字（用于「第1-16周(单)」这类带修饰的原文） */
function digitsOf(raw: string): number[] {
  return Array.from(raw.matchAll(/\d{1,2}/g)).map((m) => Number(m[0]))
}

/** 把周次夹到学期范围 [1, total] */
function clampWeekToTerm(week: number, total: number): number {
  if (!Number.isFinite(week)) return 1
  return Math.min(total, Math.max(1, Math.round(week)))
}

/**
 * 周次原文 → 精确周次集合（渲染层现算，绝不写回 CourseEntry —— 硬约束 C2）
 *
 * | 输入                        | 结果                          |
 * |-----------------------------|-------------------------------|
 * | undefined / '' / 无法解析    | { kind:'unknown' }            |
 * | '1-16周' / '第1-16周'       | range 1..16                   |
 * | '单周' / '1-16周(单)'       | range 1..16 step 1（奇数周）  |
 * | '双周' / '1-16周(双)'       | range 1..16 step 2（偶数周）  |
 * | '第01,03,05,07周'           | set [1,3,5,7]                 |
 * | '3'                         | range 3..3                    |
 */
export function resolveWeekSet(weeksRaw?: string | null, totalWeeks: number = DEFAULT_TERM_WEEKS): WeekSetResult {
  const total = normalizeTermWeeks(totalWeeks)
  const raw = typeof weeksRaw === 'string' ? weeksRaw.trim() : ''
  if (raw === '') return { kind: 'unknown' }

  // 归一化原文：去掉「第」「周」与括号补充说明（括号内的单/双标记已先行判定）
  const body = raw.replace(/第/g, '').replace(/周/g, '').replace(/[（(][^）)]*[）)]/g, '').trim()
  const isOdd = raw.includes('单')
  const isEven = raw.includes('双')

  // ① 单周 / 双周：连续区间 + 奇偶步长
  if (isOdd || isEven) {
    const nums = digitsOf(body)
    let start = 1
    let end = total
    if (nums.length >= 2) {
      start = clampWeekToTerm(Math.min(nums[0], nums[1]), total)
      end = clampWeekToTerm(Math.max(nums[0], nums[1]), total)
    } else if (nums.length === 1) {
      start = clampWeekToTerm(nums[0], total)
      end = total
    }
    if (start > end) {
      const swap = start
      start = end
      end = swap
    }
    return { kind: 'range', start, end, step: isOdd ? 1 : 2 }
  }

  // ② 枚举（逗号 / 顿号 / 分号分隔，每项可为单周次或 A-B 子区间）
  if (ENUM_SPLIT_RE.test(body)) {
    const weeks = new Set<number>()
    for (const token of body.split(ENUM_SPLIT_RE)) {
      const t = token.trim()
      if (t === '') continue
      const rm = TOKEN_RANGE_RE.exec(t)
      if (rm) {
        const a = clampWeekToTerm(Number(rm[1]), total)
        const b = clampWeekToTerm(Number(rm[2]), total)
        for (let w = Math.min(a, b); w <= Math.max(a, b); w++) weeks.add(w)
      } else {
        const n = Number(t)
        if (Number.isFinite(n)) weeks.add(clampWeekToTerm(n, total))
      }
    }
    if (weeks.size === 0) return { kind: 'unknown' }
    return { kind: 'set', weeks: Array.from(weeks).sort((a, b) => a - b) }
  }

  // ③ 连续区间
  const rm = RANGE_RE.exec(body)
  if (rm) {
    const a = clampWeekToTerm(Number(rm[1]), total)
    const b = clampWeekToTerm(Number(rm[2]), total)
    return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) }
  }

  // ④ 单个周次数字（闭区间长度为 1）
  if (/^\d{1,2}$/.test(body)) {
    const n = clampWeekToTerm(Number(body), total)
    return { kind: 'range', start: n, end: n }
  }

  // ⑤ 无法解析：兜底为「全学期包含」
  return { kind: 'unknown' }
}

/**
 * 判断某周是否有课（与 weekInRange 同款兜底语义：unknown → 视为包含）。
 * - range：先判闭区间，再按 step 过滤奇偶
 * - set：命中集合即可
 */
export function weekInSet(week: number, result: WeekSetResult): boolean {
  const w = Number(week)
  if (!Number.isFinite(w)) return false
  const n = Math.round(w)
  if (result.kind === 'set') return result.weeks.includes(n)
  if (result.kind === 'range') {
    if (n < result.start || n > result.end) return false
    if (result.step === 1) return n % 2 === 1 // 单周：奇数周
    if (result.step === 2) return n % 2 === 0 // 双周：偶数周
    return true
  }
  return true // unknown：按全学期处理
}

/* =================================================================================
 * V3.2 F2 配套：第 N 周起止日期（主课表表头 + 放大浮层工具条共用）
 *
 * 锚点不变（终审 D）：第 1 周周一 = 学期起始日 2026-09-07；
 * 第 N 周周一 = termStart + (N-1) * 7 天，周日 = 周一 + 6 天。
 * 纯函数、不写盘、不依赖 Electron，主视图与浮层共用同一实现 → 日期永不错位。
 * ================================================================================= */

/** 第 N 周日期区间（周一 ~ 周日，闭区间） */
export interface WeekDateRange {
  /** 归一后的周次（已夹到 [1, termWeeks]） */
  week: number
  /** 该周周一 'YYYY-MM-DD' */
  start: string
  /** 该周周日 'YYYY-MM-DD' */
  end: string
  /** 周一 … 周日共 7 个日期；学期起始非法时全为空串（渲染层降级为不显示日期） */
  dates: string[]
}

/** 'YYYY-MM-DD' → 'MM-DD'（表头日期用）；非法返回 '' */
export function formatMonthDay(dateStr: string): string {
  if (!isValidDateStr(dateStr)) return ''
  return dateStr.slice(5, 10)
}

/** 周次夹到 [1, termWeeks]；非法输入一律归为第 1 周 */
export function clampTermWeek(week: number, termWeeks: number = DEFAULT_TERM_WEEKS): number {
  const total = normalizeTermWeeks(termWeeks)
  const n = Number(week)
  if (!Number.isFinite(n)) return 1
  const r = Math.round(n)
  if (r < 1) return 1
  return Math.min(total, r)
}

/**
 * 第 N 周起止日期（闭区间，周一 ~ 周日）
 * @param termStart 学期起始日（第 1 周周一）
 * @param week      周次（1-based，越界自动夹到 [1, termWeeks]）
 * @param termWeeks 学期总周数（默认 18）
 */
export function weekDateRange(
  termStart: string,
  week: number,
  termWeeks: number = DEFAULT_TERM_WEEKS
): WeekDateRange {
  const w = clampTermWeek(week, termWeeks)
  if (!isValidDateStr(termStart)) {
    return { week: w, start: '', end: '', dates: Array.from({ length: 7 }, () => '') }
  }
  const monday = addDays(termStart, (w - 1) * 7)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  return { week: w, start: dates[0] ?? '', end: dates[6] ?? '', dates }
}
