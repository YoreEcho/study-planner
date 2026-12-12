/**
 * V3 §T01 N23：resolveWeekRange 连续 / 单双周 / 枚举 / 空（§4.5，硬约束 C2 的落点）
 */
import { describe, expect, it } from 'vitest'
import { resolveWeekRange, weekInRange } from '../../src/lib/termWeek'

const TOTAL = 18

describe('v3-weekRange 连续范围', () => {
  it("'1-16周' → 1..16", () => {
    expect(resolveWeekRange('1-16周', TOTAL)).toEqual({ start: 1, end: 16, unsupported: false, raw: '1-16周' })
  })

  it("'1-16' → 1..16", () => {
    expect(resolveWeekRange('1-16', TOTAL)).toEqual({ start: 1, end: 16, unsupported: false, raw: '1-16' })
  })

  it("'1~16' → 1..16（波浪线等价）", () => {
    expect(resolveWeekRange('1~16', TOTAL).end).toBe(16)
    expect(resolveWeekRange('1~16', TOTAL).unsupported).toBe(false)
  })

  it("'1—16' 全角破折号等价", () => {
    expect(resolveWeekRange('1—16', TOTAL)).toMatchObject({ start: 1, end: 16, unsupported: false })
  })

  it("'1－16' 全角连字符等价", () => {
    expect(resolveWeekRange('1－16', TOTAL)).toMatchObject({ start: 1, end: 16, unsupported: false })
  })

  it("'1-18周(1)' 带括号变体 → 1..18", () => {
    expect(resolveWeekRange('1-18周(1)', TOTAL)).toMatchObject({ start: 1, end: 18, unsupported: false })
  })

  it("两侧空格容错：' 3 - 8 周' → 3..8", () => {
    expect(resolveWeekRange(' 3 - 8 周', TOTAL)).toMatchObject({ start: 3, end: 8, unsupported: false })
  })
})

describe('v3-weekRange 单周 / 双周 / 枚举 → unsupported', () => {
  it("'单周' → 全学期 + unsupported", () => {
    expect(resolveWeekRange('单周', TOTAL)).toEqual({ start: 1, end: TOTAL, unsupported: true, raw: '单周' })
  })

  it("'双周' → 全学期 + unsupported", () => {
    expect(resolveWeekRange('双周', TOTAL)).toMatchObject({ start: 1, end: TOTAL, unsupported: true })
  })

  it("'1,3,5周'（英文逗号枚举）→ unsupported", () => {
    expect(resolveWeekRange('1,3,5周', TOTAL)).toMatchObject({ start: 1, end: TOTAL, unsupported: true })
  })

  it("'1，3，5周'（中文逗号枚举）→ unsupported", () => {
    expect(resolveWeekRange('1，3，5周', TOTAL).unsupported).toBe(true)
  })

  it("'1、3、5周'（顿号枚举）→ unsupported", () => {
    expect(resolveWeekRange('1、3、5周', TOTAL).unsupported).toBe(true)
  })

  it("'1-16周(单)' → unsupported（先判单双周，再判范围）", () => {
    expect(resolveWeekRange('1-16周(单)', TOTAL)).toMatchObject({ start: 1, end: TOTAL, unsupported: true })
  })

  it("'1-16周(双)' → unsupported", () => {
    expect(resolveWeekRange('1-16周(双)', TOTAL).unsupported).toBe(true)
  })
})

describe('v3-weekRange 空值 / 单周数字 / 无法解析', () => {
  it('undefined → 1..全学期，raw 为 null，不标 unsupported', () => {
    expect(resolveWeekRange(undefined, TOTAL)).toEqual({ start: 1, end: TOTAL, unsupported: false, raw: null })
  })

  it("'' → 1..全学期，raw 为 null", () => {
    expect(resolveWeekRange('', TOTAL)).toEqual({ start: 1, end: TOTAL, unsupported: false, raw: null })
  })

  it('null → 同上（不崩）', () => {
    expect(resolveWeekRange(null, TOTAL)).toMatchObject({ start: 1, end: TOTAL, unsupported: false, raw: null })
  })

  it("'3' 单周数字 → 3..3（闭区间长度 1，合法连续范围）", () => {
    expect(resolveWeekRange('3', TOTAL)).toEqual({ start: 3, end: 3, unsupported: false, raw: '3' })
  })

  it('无法解析（如「第1-16周」）→ 1..全学期，不标 unsupported', () => {
    expect(resolveWeekRange('第1-16周', TOTAL)).toMatchObject({ start: 1, end: TOTAL, unsupported: false })
  })

  it('全部周次：1-18 与 totalWeeks 一致', () => {
    expect(resolveWeekRange('1-18', TOTAL)).toMatchObject({ start: 1, end: 18 })
  })

  it('totalWeeks 非法时用 18 兜底', () => {
    expect(resolveWeekRange(undefined, 0).end).toBe(18)
    expect(resolveWeekRange(undefined, Number.NaN).end).toBe(18)
    expect(resolveWeekRange(undefined, 20).end).toBe(20)
  })
})

describe('v3-weekRange weekInRange', () => {
  it('连续范围按闭区间判断', () => {
    const r = resolveWeekRange('1-16周', TOTAL)
    expect(weekInRange(1, r)).toBe(true)
    expect(weekInRange(16, r)).toBe(true)
    expect(weekInRange(17, r)).toBe(false)
  })

  it('unsupported 时一律视为全学期包含', () => {
    const r = resolveWeekRange('单周', TOTAL)
    expect(weekInRange(1, r)).toBe(true)
    expect(weekInRange(18, r)).toBe(true)
  })
})
