/**
 * 日期 / 时间滚轮选择器的纯函数层。
 * 只处理字符串与数字，不依赖 DOM / Electron，便于单测。
 *
 * 值格式与 dateUtils 保持一致：
 *   日期 YYYY-MM-DD（如 2026-09-07）
 *   时间 HH:mm / H:mm（如 08:05）
 */

export interface DateParts {
  year: number
  month: number
  day: number
}

export interface TimeParts {
  hour: number
  minute: number
}

export interface WheelOption {
  value: number
  label: string
}

/** 滚轮视觉常量：每行 34px、上下各留 2 行、可视 5 行；中心行固定在第 3 行（索引 2）。 */
export const WHEEL_ITEM_HEIGHT = 34
export const WHEEL_VISIBLE_ROWS = 5
export const WHEEL_VIEW_HEIGHT = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_ROWS
export const WHEEL_CENTER_INDEX = Math.floor(WHEEL_VISIBLE_ROWS / 2)
export const WHEEL_VIEW_ROW_HEIGHT = 1

/** 某选项处于中心行时，轨道需要向上平移的像素数（向下为负）。 */
export function wheelOffsetForIndex(index: number): number {
  return (WHEEL_CENTER_INDEX - index) * WHEEL_ITEM_HEIGHT
}

/** 当前轨道偏移对应的最近选项索引（夹在 [0, count-1]）。 */
export function wheelIndexFromOffset(offset: number, count: number): number {
  if (count <= 0) return 0
  const raw = Math.round(WHEEL_CENTER_INDEX - offset / WHEEL_ITEM_HEIGHT)
  return Math.max(0, Math.min(count - 1, raw))
}

/**
 * 拖拽释放时的目标索引：
 * 用“轻微惯性投影”（速度 × 96ms，速度夹在 ±2.4 px/ms）落到最近的选项，再交给 CSS 吸附动画。
 */
export function wheelTargetIndexFromFling(currentOffset: number, velocityPxPerMs: number, count: number): number {
  if (!Number.isFinite(currentOffset)) return 0
  const v = Math.max(-2.4, Math.min(2.4, Number.isFinite(velocityPxPerMs) ? velocityPxPerMs : 0))
  const projected = currentOffset + v * 96
  return wheelIndexFromOffset(projected, count)
}

export function pad2(value: number): string {
  return String(Math.trunc(value)).padStart(2, '0')
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  const y = Math.max(1, Math.trunc(year))
  const m = Math.max(1, Math.min(12, Math.trunc(month)))
  if (m === 2) return isLeapYear(y) ? 29 : 28
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

export function parseDateBound(value?: string | null): DateParts | null {
  if (!value) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (!Number.isFinite(year) || year < 1 || month < 1 || month > 12) return null
  if (day < 1 || day > daysInMonth(year, month)) return null
  return { year, month, day }
}

export function datePartsFromISO(value: string): DateParts {
  const p = parseDateBound(value)
  if (p) return p
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

export function compareDateParts(a: DateParts, b: DateParts): number {
  if (a.year !== b.year) return a.year - b.year
  if (a.month !== b.month) return a.month - b.month
  return a.day - b.day
}

export function formatDateParts(parts: DateParts): string {
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
}

/** 规范化并夹到 [min, max]；日超出当月天数时自动落到当月最后一天。 */
export function clampDateParts(parts: DateParts, min?: DateParts | null, max?: DateParts | null): DateParts {
  const year = Math.trunc(Number.isFinite(parts.year) ? parts.year : 2026)
  const rawMonth = Math.trunc(Number.isFinite(parts.month) ? parts.month : 1)
  const month = Math.max(1, Math.min(12, rawMonth))
  const dim = daysInMonth(year, month)
  const rawDay = Math.trunc(Number.isFinite(parts.day) ? parts.day : 1)
  const day = Math.max(1, Math.min(dim, rawDay))
  let result: DateParts = { year, month, day }
  if (min && compareDateParts(result, min) < 0) result = { ...min }
  if (max && compareDateParts(result, max) > 0) result = { ...max }
  return result
}

export function parseDateValue(value: string | null | undefined, fallback: DateParts): DateParts {
  return parseDateBound(value ?? '') ?? { ...fallback }
}

/** 把任意输入（包括空串 / 旧格式）规范成合法的 YYYY-MM-DD。 */
export function normalizeDateValue(
  value: string | null | undefined,
  fallbackISO: string,
  min?: string | null,
  max?: string | null
): string {
  const fallback = parseDateBound(fallbackISO) ?? datePartsFromISO(fallbackISO)
  const parsed = parseDateValue(value, fallback)
  return formatDateParts(clampDateParts(parsed, parseDateBound(min), parseDateBound(max)))
}

/** 单列修改（年 / 月 / 日），联动修正当月天数并夹到范围。 */
export function setDatePart(
  parts: DateParts,
  field: 'year' | 'month' | 'day',
  value: number,
  min?: DateParts | null,
  max?: DateParts | null
): DateParts {
  const next: DateParts = { ...parts }
  if (field === 'year') next.year = Math.trunc(value)
  else if (field === 'month') next.month = Math.trunc(value)
  else next.day = Math.trunc(value)
  return clampDateParts(next, min, max)
}

export function rangeNumbers(start: number, end: number): number[] {
  const lo = Math.min(start, end)
  const hi = Math.max(start, end)
  const out: number[] = []
  for (let n = lo; n <= hi; n += 1) out.push(n)
  return out
}

/**
 * 供滚轮列使用的候选值。
 * 年列默认 1900..2100（含当前值与合理边界，避免出现 2999 这种超长空列表）；
 * 月 / 日列会考虑 [min, max] 边界与当月天数，所以月份切换后日期列会立刻变成 28/29/30/31 天。
 */
export function getDateColumnOptions(
  parts: DateParts,
  field: 'year' | 'month' | 'day',
  min?: DateParts | null,
  max?: DateParts | null
): number[] {
  if (field === 'year') {
    let start = 1900
    let end = 2100
    if (min) start = Math.max(start, min.year)
    if (max && max.year <= end) end = Math.min(end, max.year)
    if (parts.year < start) start = parts.year
    if (parts.year > end) end = parts.year
    if (start > end) start = end = parts.year
    return rangeNumbers(start, end)
  }
  if (field === 'month') {
    let lo = 1
    let hi = 12
    if (min && min.year === parts.year) lo = Math.max(lo, min.month)
    if (max && max.year === parts.year) hi = Math.min(hi, max.month)
    if (parts.month < lo) lo = parts.month
    if (parts.month > hi) hi = parts.month
    if (lo > hi) lo = hi = parts.month
    return rangeNumbers(lo, hi)
  }
  const dim = daysInMonth(parts.year, parts.month)
  let lo = 1
  let hi = dim
  if (min && min.year === parts.year && min.month === parts.month) lo = Math.max(lo, min.day)
  if (max && max.year === parts.year && max.month === parts.month) hi = Math.min(hi, max.day)
  if (parts.day < lo) lo = parts.day
  if (parts.day > hi) hi = parts.day
  if (lo > hi) lo = hi = parts.day
  lo = Math.max(1, Math.min(dim, lo))
  hi = Math.max(1, Math.min(dim, hi))
  return rangeNumbers(lo, hi)
}

/** 解析 HH:mm（也容忍 H:mm / :ss）；非法或空回退到 fallback。 */
export function parseTimeValue(
  value: string | null | undefined,
  fallback: TimeParts = { hour: 8, minute: 0 }
): TimeParts {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec((value ?? '').trim())
  if (!m) return { ...fallback }
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return { ...fallback }
  }
  return { hour, minute }
}

export function formatTimeParts(parts: TimeParts): string {
  const hour = Math.max(0, Math.min(23, Math.trunc(parts.hour)))
  const minute = Math.max(0, Math.min(59, Math.trunc(parts.minute)))
  return `${pad2(hour)}:${pad2(minute)}`
}

export function normalizeTimeValue(value: string | null | undefined, fallbackISO = '08:00'): string {
  const fallback = parseTimeValue(fallbackISO, { hour: 8, minute: 0 })
  return formatTimeParts(parseTimeValue(value, fallback))
}

export function setTimePart(parts: TimeParts, field: 'hour' | 'minute', value: number): TimeParts {
  const next: TimeParts = { ...parts }
  if (field === 'hour') next.hour = Math.max(0, Math.min(23, Math.trunc(value)))
  else next.minute = Math.max(0, Math.min(59, Math.trunc(value)))
  return next
}

export function toWheelOptions(values: number[], label: (value: number) => string = String): WheelOption[] {
  return values.map((value) => ({ value, label: label(value) }))
}
