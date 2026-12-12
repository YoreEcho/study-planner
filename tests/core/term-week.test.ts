/**
 * V3 §T01 N22：currentTermWeek 三态与边界（§4.6）
 * 开学日期 2026-09-07（周一），学期 18 周 → 最后一天为 2027-01-10
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TERM_START,
  DEFAULT_TERM_WEEKS,
  currentTermWeek,
  normalizeTermWeeks,
  termWeekBounds,
  termWeekText
} from '../../src/lib/termWeek'

const START = '2026-09-07'

describe('v3-termWeek currentTermWeek 三态', () => {
  it('开学当天 = 第 1 周', () => {
    const info = currentTermWeek(START, START, 18)
    expect(info.phase).toBe('in')
    expect(info.week).toBe(1)
    expect(info.totalWeeks).toBe(18)
    expect(info.termStart).toBe(START)
  })

  it('开学前 1 天 = before', () => {
    const info = currentTermWeek(START, '2026-09-06', 18)
    expect(info.phase).toBe('before')
    expect(info.week).toBeNull()
  })

  it('第 1 周内（+6 天）仍为第 1 周；+7 天进入第 2 周', () => {
    expect(currentTermWeek(START, '2026-09-13', 18).week).toBe(1)
    expect(currentTermWeek(START, '2026-09-14', 18).week).toBe(2)
  })

  it('学期最后一天（+125 天）= 第 18 周 in', () => {
    const info = currentTermWeek(START, '2027-01-10', 18)
    expect(info.phase).toBe('in')
    expect(info.week).toBe(18)
  })

  it('学期结束次日（+126 天）= after', () => {
    const info = currentTermWeek(START, '2027-01-11', 18)
    expect(info.phase).toBe('after')
    expect(info.week).toBeNull()
  })

  it('远离学期（一年后）仍为 after', () => {
    expect(currentTermWeek(START, '2027-09-01', 18).phase).toBe('after')
  })
})

describe('v3-termWeek 非法输入兜底（不抛错）', () => {
  it('开学日期非法 → before', () => {
    const info = currentTermWeek('not-a-date', '2026-09-07', 18)
    expect(info.phase).toBe('before')
    expect(info.week).toBeNull()
  })

  it('开学日期为 2 月 30 日（日历不存在）→ before', () => {
    expect(currentTermWeek('2026-02-30', '2026-09-07', 18).phase).toBe('before')
  })

  it('today 非法 → before', () => {
    expect(currentTermWeek(START, '', 18).phase).toBe('before')
  })

  it('周数非数字 / <=0 / >30 → 用 18 兜底', () => {
    expect(currentTermWeek(START, '2026-09-14', Number.NaN).totalWeeks).toBe(18)
    expect(currentTermWeek(START, '2026-09-14', 0).totalWeeks).toBe(18)
    expect(currentTermWeek(START, '2026-09-14', -3).totalWeeks).toBe(18)
    expect(currentTermWeek(START, '2026-09-14', 99).totalWeeks).toBe(18)
  })

  it('normalizeTermWeeks 保留合法值、兜底非法值', () => {
    expect(normalizeTermWeeks(20)).toBe(20)
    expect(normalizeTermWeeks(1)).toBe(1)
    expect(normalizeTermWeeks(30)).toBe(30)
    expect(normalizeTermWeeks(31)).toBe(DEFAULT_TERM_WEEKS)
    expect(normalizeTermWeeks(undefined)).toBe(DEFAULT_TERM_WEEKS)
    expect(normalizeTermWeeks('18' as unknown as number)).toBe(DEFAULT_TERM_WEEKS)
  })
})

describe('v3-termWeek termWeekBounds 与文案', () => {
  it('18 周学期的起止日期（闭区间）', () => {
    const b = termWeekBounds(START, 18)
    expect(b.start).toBe(START)
    expect(b.end).toBe('2027-01-10')
  })

  it('开学日非法时不抛错，起止均为原值', () => {
    const b = termWeekBounds('bad', 18)
    expect(b.start).toBe('bad')
    expect(b.end).toBe('bad')
  })

  it('三态文案：第 N 周 / 距开学 N 天 / 学期已结束', () => {
    expect(termWeekText(currentTermWeek(START, '2026-10-19', 18), '2026-10-19')).toBe('第 7 周 / 共 18 周')
    expect(termWeekText(currentTermWeek(START, '2026-08-26', 18), '2026-08-26')).toBe('距开学 12 天')
    expect(termWeekText(currentTermWeek(START, '2027-03-01', 18), '2027-03-01')).toBe('学期已结束')
  })

  it('默认常量与需求一致：2026-09-07 / 18 周，且该日为周一', () => {
    expect(DEFAULT_TERM_START).toBe('2026-09-07')
    expect(DEFAULT_TERM_WEEKS).toBe(18)
    // 2026-09-07 为周一
    expect(new Date('2026-09-07T00:00:00').getDay()).toBe(1)
  })
})
