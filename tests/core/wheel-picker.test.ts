/**
 * 统一日期 / 时间滚轮选择器 —— 纯函数层验收。
 * 覆盖：滚轮定位与轻微惯性吸附、闰年/月末联动、日期边界、时间解析规范化。
 */
import { describe, expect, it } from 'vitest'
import {
  WHEEL_CENTER_INDEX,
  clampDateParts,
  daysInMonth,
  formatDateParts,
  formatTimeParts,
  getDateColumnOptions,
  isLeapYear,
  normalizeDateValue,
  normalizeTimeValue,
  parseDateBound,
  parseTimeValue,
  setDatePart,
  setTimePart,
  wheelIndexFromOffset,
  wheelOffsetForIndex,
  wheelTargetIndexFromFling
} from '../../src/lib/wheelPicker'

describe('wheel-picker 滚轮定位', () => {
  it('第 index 项居中时的偏移与反推一致', () => {
    for (let index = 0; index < 60; index += 1) {
      expect(wheelIndexFromOffset(wheelOffsetForIndex(index), 60)).toBe(index)
    }
    expect(wheelOffsetForIndex(WHEEL_CENTER_INDEX)).toBe(0)
  })

  it('越界索引被夹在合法范围', () => {
    expect(wheelIndexFromOffset(100000, 27)).toBe(0)
    expect(wheelIndexFromOffset(-100000, 27)).toBe(26)
    expect(wheelIndexFromOffset(0, 0)).toBe(0)
  })

  it('拖拽松手的轻微惯性会投影到更远一项并吸附', () => {
    const base = wheelOffsetForIndex(10)
    // 向下拖（正速度）→ 更小索引；足够大速度跨过一整格
    expect(wheelTargetIndexFromFling(base, 0.6, 60)).toBe(8)
    // 向上拖（负速度）→ 更大索引
    expect(wheelTargetIndexFromFling(base, -0.6, 60)).toBe(12)
  })

  it('惯性很轻时仍落到最近项；极端速度与非法速度有上限兜底', () => {
    const base = wheelOffsetForIndex(10)
    expect(wheelTargetIndexFromFling(base - 5, 0.02, 60)).toBe(10)
    expect(wheelTargetIndexFromFling(base, 100, 60)).toBe(3)
    expect(wheelTargetIndexFromFling(base, -100, 60)).toBe(17)
    expect(wheelTargetIndexFromFling(base, Number.NaN, 60)).toBe(10)
  })
})

describe('wheel-picker 日期联动与边界', () => {
  it('闰年判定与每月天数', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2100)).toBe(false)
    expect(isLeapYear(2000)).toBe(true)
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2025, 2)).toBe(28)
    expect([1, 3, 5, 7, 8, 10, 12].every((m) => daysInMonth(2025, m) === 31)).toBe(true)
    expect([4, 6, 9, 11].every((m) => daysInMonth(2025, m) === 30)).toBe(true)
  })

  it('从 1/31 切到 2 月会自动收敛到 28/29 日，切回长月保留合法日', () => {
    const jan31 = { year: 2025, month: 1, day: 31 }
    expect(setDatePart(jan31, 'month', 2)).toEqual({ year: 2025, month: 2, day: 28 })
    expect(setDatePart({ ...jan31, year: 2024 }, 'month', 2)).toEqual({ year: 2024, month: 2, day: 29 })
  })

  it('日期列候选随年月联动，并包含当前值', () => {
    const feb2025 = { year: 2025, month: 2, day: 28 }
    expect(getDateColumnOptions(feb2025, 'day')).toEqual(Array.from({ length: 28 }, (_, i) => i + 1))
    const febLeap = { year: 2024, month: 2, day: 29 }
    expect(getDateColumnOptions(febLeap, 'day')).toHaveLength(29)
  })

  it('min/max 约束日期与各列选项', () => {
    const min = parseDateBound('2026-09-07')!
    const max = parseDateBound('2027-01-10')!
    const yearOptions = getDateColumnOptions({ year: 2026, month: 9, day: 7 }, 'year', min, max)
    expect(yearOptions).toEqual([2026, 2027])
    expect(getDateColumnOptions({ year: 2027, month: 1, day: 10 }, 'day', min, max)).toHaveLength(10)
    expect(getDateColumnOptions({ year: 2026, month: 9, day: 7 }, 'month', min, max)).toEqual([9, 10, 11, 12])
    expect(clampDateParts({ year: 2026, month: 8, day: 31 }, min, max)).toEqual(min)
    expect(clampDateParts({ year: 2027, month: 2, day: 3 }, min, max)).toEqual(max)
  })

  it('非法日期归一化与空值回退', () => {
    expect(parseDateBound('2025-02-29')).toBeNull()
    expect(parseDateBound('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
    expect(normalizeDateValue('', '2026-09-07')).toBe('2026-09-07')
    expect(normalizeDateValue('2026-09-31', '2026-09-07')).toBe('2026-09-07')
    expect(formatDateParts(clampDateParts({ year: 2026, month: 2, day: 31 }))).toBe('2026-02-28')
  })
})

describe('wheel-picker 时间解析与规范化', () => {
  it('接受 HH:mm / H:mm / :ss 并规范为两位', () => {
    expect(parseTimeValue('8:05')).toEqual({ hour: 8, minute: 5 })
    expect(parseTimeValue('23:59:59')).toEqual({ hour: 23, minute: 59 })
    expect(formatTimeParts({ hour: 8, minute: 5 })).toBe('08:05')
  })

  it('非法或空时间回退到 fallback', () => {
    expect(parseTimeValue('', { hour: 14, minute: 0 })).toEqual({ hour: 14, minute: 0 })
    expect(parseTimeValue('25:00')).toEqual({ hour: 8, minute: 0 })
    expect(parseTimeValue('12:60')).toEqual({ hour: 8, minute: 0 })
    expect(normalizeTimeValue('', '09:50')).toBe('09:50')
    expect(normalizeTimeValue('7:3', '09:50')).toBe('09:50')
  })

  it('小时与分钟钳制在合法范围内', () => {
    expect(setTimePart({ hour: 23, minute: 0 }, 'hour', 99)).toEqual({ hour: 23, minute: 0 })
    expect(setTimePart({ hour: 23, minute: 0 }, 'minute', 60)).toEqual({ hour: 23, minute: 59 })
  })
})
