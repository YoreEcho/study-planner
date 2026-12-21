import { describe, expect, it } from 'vitest'
import type { PlanEntry } from '../../src/types'
import {
  formatFuturePlanMeta,
  formatRemaining,
  localDayStartMs,
  nextQuickSlot,
  pickUpcomingPlan
} from '../../src/lib/widgetHero'

function plan(over: Partial<PlanEntry> & Pick<PlanEntry, 'id' | 'title'>): PlanEntry {
  return {
    type: 'custom',
    repeat: 'once',
    specificDate: '2026-12-25',
    startTime: '09:00',
    endTime: '10:00',
    source: 'manual',
    remind: { enabled: false, advanceMinutes: 10 },
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...over
  }
}

describe('widgetHero · formatRemaining（≤60 分钟逐秒 / <24 小时小时 / ≥24 小时天）', () => {
  it('1 秒到 60 分钟整走 MM:SS 逐秒倒计时', () => {
    expect(formatRemaining(1, '还有')).toMatchObject({ value: '00:01', ticking: true })
    expect(formatRemaining(3599, '还有')).toMatchObject({ lead: '还有', value: '59:59', unit: '', ticking: true })
    expect(formatRemaining(3600, '还剩')).toMatchObject({ lead: '还剩', value: '60:00', unit: '', ticking: true })
  })

  it('超过 60 分钟不足 24 小时显示整小时', () => {
    expect(formatRemaining(3601, '还有')).toMatchObject({ value: '1', unit: '小时', ticking: false })
    expect(formatRemaining(23 * 3600 + 59 * 60, '还有')).toMatchObject({ value: '23', unit: '小时' })
    expect(formatRemaining(86399, '还有')).toMatchObject({ value: '23', unit: '小时' })
  })

  it('24 小时以上显示天数并向下取整', () => {
    expect(formatRemaining(86400, '还有')).toMatchObject({ value: '1', unit: '天' })
    // 25 小时仍是 1 天，不向上凑成 2 天
    expect(formatRemaining(25 * 3600, '还有')).toMatchObject({ value: '1', unit: '天' })
    expect(formatRemaining(36 * 3600, '还有')).toMatchObject({ value: '1', unit: '天' })
    expect(formatRemaining(48 * 3600, '还有')).toMatchObject({ value: '2', unit: '天' })
    expect(formatRemaining(10 * 86400, '还有')).toMatchObject({ value: '10', unit: '天' })
  })

  it('负数与非法值安全回落', () => {
    expect(formatRemaining(-5, '还有')).toMatchObject({ value: '00:00', ticking: true })
    expect(formatRemaining(Number.NaN, '还有')).toMatchObject({ value: '00:00' })
  })
})

describe('widgetHero · pickUpcomingPlan（未来一次性待办）', () => {
  const today = '2026-12-21'
  const nowMs = new Date(2026, 11, 21, 3, 40, 0, 0).getTime()

  it('选最早的一次性未来待办，忽略今天、每周重复、非法日期/时间', () => {
    const out = pickUpcomingPlan(
      [
        plan({ id: 'today', title: '今天的事', specificDate: '2026-12-21', startTime: '23:00' }),
        plan({ id: 'weekly', title: '每周例会', repeat: 'weekly', weekday: 1, specificDate: undefined }),
        plan({ id: 'bad-date', title: '坏日期', specificDate: '2026-02-30' }),
        plan({ id: 'bad-time', title: '坏时间', specificDate: '2026-12-22', startTime: '25:99' }),
        plan({ id: 'later', title: '圣诞安排', specificDate: '2026-12-25', startTime: '08:00' }),
        plan({ id: 'near', title: '明天交报告', specificDate: '2026-12-22', startTime: '09:00' })
      ],
      today,
      nowMs
    )
    expect(out?.plan.id).toBe('near')
    expect(out?.date).toBe('2026-12-22')
    expect(out?.startTime).toBe('09:00')
    expect(out?.targetMs).toBe(new Date(2026, 11, 22, 9, 0, 0, 0).getTime())
  })

  it('相同开始时刻保持输入顺序', () => {
    const out = pickUpcomingPlan(
      [
        plan({ id: 'first', title: '先来的', specificDate: '2026-12-23' }),
        plan({ id: 'second', title: '后来的', specificDate: '2026-12-23' })
      ],
      today,
      nowMs
    )
    expect(out?.plan.id).toBe('first')
  })

  it('无未来待办时返回 null', () => {
    expect(
      pickUpcomingPlan([plan({ id: 'today', title: '今天', specificDate: '2026-12-21' })], today, nowMs)
    ).toBeNull()
    expect(pickUpcomingPlan([], today, nowMs)).toBeNull()
  })

  it('跨年待办可以看出年份', () => {
    const out = pickUpcomingPlan(
      [plan({ id: 'ny', title: '跨年计划', specificDate: '2027-01-04', startTime: '09:30' })],
      today,
      nowMs
    )
    expect(out?.date).toBe('2027-01-04')
    expect(formatFuturePlanMeta(out!.date, today, out!.startTime)).toBe('2027 年 1 月 4 日 09:30 开始')
  })
})

describe('widgetHero · 日期与默认快捷时间', () => {
  it('meta 同年不带年份，跨年带年份', () => {
    expect(formatFuturePlanMeta('2026-12-25', '2026-12-21', '09:00')).toBe('12 月 25 日 09:00 开始')
    expect(formatFuturePlanMeta('2027-01-04', '2026-12-21', '09:30')).toBe('2027 年 1 月 4 日 09:30 开始')
  })

  it('nextQuickSlot 取下一个整点并处理跨日', () => {
    expect(nextQuickSlot(new Date(2026, 11, 21, 3, 35, 0).getTime())).toEqual({
      date: '2026-12-21',
      time: '04:00'
    })
    expect(nextQuickSlot(new Date(2026, 11, 21, 23, 35, 0).getTime())).toEqual({
      date: '2026-12-22',
      time: '00:00'
    })
    expect(nextQuickSlot(new Date(2026, 11, 31, 23, 0, 0).getTime())).toEqual({
      date: '2027-01-01',
      time: '00:00'
    })
  })

  it('localDayStartMs 返回本地零点，非法日期为 NaN', () => {
    expect(localDayStartMs('2026-12-21')).toBe(new Date(2026, 11, 21, 0, 0, 0, 0).getTime())
    expect(Number.isNaN(localDayStartMs('2026-13-40'))).toBe(true)
  })
})
