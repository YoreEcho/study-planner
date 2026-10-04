/**
 * 节假日与调休纯函数库（V4 · P1）
 *
 * 铁律：
 *  - 纯模块：不 import electron、不写盘、不依赖任何全局状态（与 termWeek.ts 同级同风格）
 *  - 一切日期为 'YYYY-MM-DD' 字符串；内部如用 Date 一律本地解析
 *  - 方向铁律「宁可多显示课，绝不可少显示课」：
 *      未确证的日期一律按普通日处理；兜底规则绝不物化 workday、绝不对任何星期做休息假设。
 *
 * 数据来源（由主进程合并后交给本模块消费，本模块只处理「days 稀疏表」）：
 *  - public/holidays-cn.json 种子（国务院年度 + 院校校级差异层）
 *  - userData/data/holidays.json 用户覆盖（overrides 最高优先级）
 *  - 兜底规则（无年度数据的年份只物化公历固定法定假：1/1、5/1、5/2、10/1、10/2、10/3）
 */
import { diffDays, isValidDateStr } from './dateUtils'
import type { EntrySource, HolidayDay, HolidayFile, HolidaySnapshot, HolidayYear, Weekday } from '../types'

/** origin 合法取值 */
const ORIGINS: readonly HolidayDay['origin'][] = ['national', 'school', 'user', 'rule', 'import']

/** 兜底规则：公历固定且不依赖农历的法定假（见种子 legalBasis 注释） */
const FALLBACK_RULE: readonly { month: number; day: number; name: string }[] = [
  { month: 1, day: 1, name: '元旦' },
  { month: 5, day: 1, name: '劳动节' },
  { month: 5, day: 2, name: '劳动节' },
  { month: 10, day: 1, name: '国庆节' },
  { month: 10, day: 2, name: '国庆节' },
  { month: 10, day: 3, name: '国庆节' }
]

/** 是否合法 origin */
function isValidOrigin(v: unknown): v is HolidayDay['origin'] {
  return typeof v === 'string' && (ORIGINS as readonly string[]).includes(v)
}

/** 补零：1 → '01' */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/**
 * ① 查日期性质。无记录 → null（= 普通日）。dateStr 非法 → null。
 */
export function holidayOf(days: Record<string, HolidayDay>, dateStr: string): HolidayDay | null {
  if (!isValidDateStr(dateStr)) return null
  return days[dateStr] ?? null
}

/**
 * ② 是否停课。仅 kind==='holiday' 为 true；workday 与普通日均为 false。
 */
export function isSchoolOff(days: Record<string, HolidayDay>, dateStr: string): boolean {
  return holidayOf(days, dateStr)?.kind === 'holiday'
}

/**
 * ③ 生效星期：有 workday 记录且 asWeekday ∈ 1..7 → asWeekday；其余一切情况 → naturalWeekday。
 *  注意 holiday 不改变生效星期。
 */
export function matchWeekday(days: Record<string, HolidayDay>, dateStr: string, naturalWeekday: Weekday): Weekday {
  const day = holidayOf(days, dateStr)
  if (day && day.kind === 'workday' && typeof day.asWeekday === 'number' && day.asWeekday >= 1 && day.asWeekday <= 7) {
    return day.asWeekday
  }
  return naturalWeekday
}

/**
 * ④ 当日该条目是否被抑制。返回 true 的充要条件：isSchoolOff(date)===true 且 source==='schedule-import'。
 *  source 缺失（老数据）→ 按 'manual' 处理 → 不抑制（宁可多提醒，不可漏提醒）。
 */
export function isReminderSuppressed(
  days: Record<string, HolidayDay>,
  dateStr: string,
  source: EntrySource | undefined
): boolean {
  if (!isSchoolOff(days, dateStr)) return false
  return (source ?? 'manual') === 'schedule-import'
}

/**
 * ⑤ 学期跨度涉及的年份（升序）。任一日期非法 → []。
 *  用 diffDays 做年份区间判定，不逐日遍历。
 */
export function yearsSpannedBy(startDate: string, endDate: string): number[] {
  if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) return []
  if (diffDays(endDate, startDate) < 0) return [] // 起止倒置视为非法区间
  const startYear = Number(startDate.slice(0, 4))
  const endYear = Number(endDate.slice(0, 4))
  const years: number[] = []
  for (let y = startYear; y <= endYear; y++) years.push(y)
  return years
}

/**
 * ⑥ 归一化单日；非法（date 未过 isValidDateStr / kind 非 holiday|workday）→ null，绝不抛错。
 *  asWeekday 只接受 1..7 整数，其余丢弃；confidence 只接受 confirmed|tentative，其余 → undefined；
 *  raw.origin 合法则用它，否则用 fallbackOrigin。
 */
export function normalizeHolidayDay(raw: unknown, fallbackOrigin: HolidayDay['origin']): HolidayDay | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.date !== 'string' || !isValidDateStr(r.date)) return null
  if (r.kind !== 'holiday' && r.kind !== 'workday') return null

  const origin: HolidayDay['origin'] = isValidOrigin(r.origin) ? r.origin : fallbackOrigin
  const day: HolidayDay = { date: r.date, kind: r.kind, origin }

  if (typeof r.name === 'string' && r.name !== '') day.name = r.name
  if (
    typeof r.asWeekday === 'number' &&
    Number.isInteger(r.asWeekday) &&
    r.asWeekday >= 1 &&
    r.asWeekday <= 7
  ) {
    day.asWeekday = r.asWeekday as Weekday
  }
  if (r.confidence === 'confirmed' || r.confidence === 'tentative') day.confidence = r.confidence
  if (typeof r.source === 'string' && r.source !== '') day.source = r.source

  return day
}

/**
 * ⑦ 归一化用户文件；脏数据一律回 { schemaVersion:1, version:'', updatedAt:'', years:{}, overrides:[] }。
 *  years[*].days 默认 origin 'import'；overrides 默认 origin 'user'；overrides 内同 date 去重（后者胜）。
 */
export function normalizeHolidayFile(raw: unknown): HolidayFile {
  const empty = (): HolidayFile => ({ schemaVersion: 1, version: '', updatedAt: '', years: {}, overrides: [] })
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty()
  const r = raw as Record<string, unknown>

  const version = typeof r.version === 'string' ? r.version : ''
  const updatedAt = typeof r.updatedAt === 'string' ? r.updatedAt : ''

  // 年度数据：逐日归一化，只保留有 ≥1 条合法 day 的年份键（空年份不落盘）
  const years: Record<string, HolidayYear> = {}
  if (r.years && typeof r.years === 'object' && !Array.isArray(r.years)) {
    for (const [key, value] of Object.entries(r.years as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const v = value as Record<string, unknown>
      const list = Array.isArray(v.days) ? v.days : []
      const days = list
        .map((d) => normalizeHolidayDay(d, 'import'))
        .filter((d): d is HolidayDay => d !== null)
      if (days.length === 0) continue
      years[key] = { source: typeof v.source === 'string' ? v.source : '', days }
    }
  }

  // 用户覆盖：同 date 去重（后者胜）
  const overrides: HolidayDay[] = []
  if (Array.isArray(r.overrides)) {
    for (const o of r.overrides) {
      const day = normalizeHolidayDay(o, 'user')
      if (day === null) continue
      const idx = overrides.findIndex((x) => x.date === day.date)
      if (idx >= 0) overrides[idx] = day
      else overrides.push(day)
    }
  }

  return { schemaVersion: 1, version, updatedAt, years, overrides }
}

/** 从 { [year]: { days: [...] } } 结构中抽取合法 day 与该年的覆盖情况 */
function collectYearDays(
  rawYears: unknown,
  fallbackOrigin: HolidayDay['origin']
): { days: HolidayDay[]; covered: number[] } {
  const days: HolidayDay[] = []
  const covered: number[] = []
  if (!rawYears || typeof rawYears !== 'object' || Array.isArray(rawYears)) return { days, covered }
  for (const [key, value] of Object.entries(rawYears as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const list = (value as Record<string, unknown>).days
    if (!Array.isArray(list)) continue
    let count = 0
    for (const d of list) {
      const day = normalizeHolidayDay(d, fallbackOrigin)
      if (day === null) continue
      days.push(day)
      count++
    }
    const y = Number(key)
    if (count > 0 && Number.isFinite(y)) covered.push(y)
  }
  return { days, covered }
}

/** 逐年物化兜底规则日（仅 kind:'holiday'，绝不物化任何 workday） */
function fallbackDaysOfYear(year: number): HolidayDay[] {
  return FALLBACK_RULE.map((r) => ({
    date: `${year}-${pad2(r.month)}-${pad2(r.day)}`,
    kind: 'holiday' as const,
    name: r.name,
    origin: 'rule' as const
  }))
}

/**
 * ⑧ 合并种子 + 用户文件 + 兜底规则 → 最终快照（纯函数，可在测试里直接调用）。
 *
 * 合并优先级（由低到高依次覆写，同 date 后者胜）：
 *   兜底规则（仅 fallbackYears） → 种子 national → 种子 school → 用户 years → 用户 overrides
 *
 * 校级层按校名生效（P0-①）：seed.schoolLayer 仅当满足以下任一条件时才并入快照：
 *   - schoolLayer 未声明 school 字段（旧数据）→ 向后兼容，无条件生效；
 *   - schoolLayer.school 与传入的 school 完全一致（如用户设置「北京交通大学」）。
 * 因此非选中校用户在设置页把「所在学校」改为自己学校后，该校专属的秋假 / 校庆停课 /
 * 国庆不补课等校级差异将不再误套到其课表上，只保留国家统一节假日。
 *
 * @param school 用户所在学校（中文校名）；缺省 undefined → 仅旧数据（无 school 字段的层）生效。
 */
export function composeHolidaySnapshot(
  seedRaw: unknown,
  userRaw: unknown,
  termStart: string,
  termEnd: string,
  school?: string
): HolidaySnapshot {
  const seed =
    seedRaw && typeof seedRaw === 'object' && !Array.isArray(seedRaw) ? (seedRaw as Record<string, unknown>) : {}
  const user = normalizeHolidayFile(userRaw)

  // —— 种子年度（national）+ 用户年度（import）——
  const seedNational = collectYearDays(seed.years, 'national')
  const userYearDays: HolidayDay[] = []
  const userCovered: number[] = []
  for (const [key, value] of Object.entries(user.years)) {
    if (!value || value.days.length === 0) continue
    userYearDays.push(...value.days)
    const y = Number(key)
    if (Number.isFinite(y)) userCovered.push(y)
  }

  // —— 种子校级差异层（school）——
  const schoolDays: HolidayDay[] = []
  // 校级层归属的校名：随快照下发给渲染层，供「所在学校」下拉并入选项。
  // ⚠️ 与是否并入本层无关 —— 即使当前用户没选这所学校，也必须能选它。
  let schoolLayerSchool = ''
  const schoolLayer = seed.schoolLayer
  if (schoolLayer && typeof schoolLayer === 'object' && !Array.isArray(schoolLayer)) {
    const sl = schoolLayer as Record<string, unknown>
    // P0-①：仅当层未声明 school（旧数据向后兼容）或 school 与用户所在学校一致时生效
    const slSchool = typeof sl.school === 'string' ? sl.school : undefined
    if (sl.enabled !== false && Array.isArray(sl.differences)) {
      if (typeof slSchool === 'string' && slSchool.trim() !== '') schoolLayerSchool = slSchool.trim()
      if (!slSchool || slSchool === school) {
        for (const d of sl.differences) {
          const day = normalizeHolidayDay(d, 'school')
          if (day !== null) schoolDays.push(day)
        }
      }
    }
  }

  // —— 覆盖年份 / 兜底年份 ——
  const coveredSet = new Set<number>([...seedNational.covered, ...userCovered])
  const coveredYears = Array.from(coveredSet).sort((a, b) => a - b)
  const fallbackYears = yearsSpannedBy(termStart, termEnd)
    .filter((y) => !coveredSet.has(y))
    .sort((a, b) => a - b)

  // —— 由低到高优先级依次覆写 ——
  const days: Record<string, HolidayDay> = {}
  for (const y of fallbackYears) {
    for (const d of fallbackDaysOfYear(y)) days[d.date] = d
  }
  for (const d of seedNational.days) days[d.date] = d
  for (const d of schoolDays) days[d.date] = d
  for (const d of userYearDays) days[d.date] = d
  for (const d of user.overrides) days[d.date] = d

  const seedSource = seed.source
  const nationalSource =
    seedSource && typeof seedSource === 'object' && !Array.isArray(seedSource)
      ? (seedSource as Record<string, unknown>).national
      : undefined
  const sourceName =
    nationalSource && typeof nationalSource === 'object' && !Array.isArray(nationalSource) &&
    typeof (nationalSource as Record<string, unknown>).name === 'string'
      ? ((nationalSource as Record<string, unknown>).name as string)
      : '国务院办公厅节假日安排'

  return {
    version: user.version !== '' ? user.version : typeof seed.version === 'string' ? seed.version : '',
    updatedAt: user.updatedAt !== '' ? user.updatedAt : typeof seed.updatedAt === 'string' ? seed.updatedAt : '',
    source: sourceName,
    coveredYears,
    fallbackYears,
    overrideCount: user.overrides.length,
    schoolLayerSchool,
    days
  }
}
