/**
 * Scheduler 纯函数单测（架构 T03 验收）
 * 覆盖：computeSlots / 同分钟合并 groupSlotsByMinute / 跨零点 / 去重
 */
import { describe, expect, it } from 'vitest'
import { computeSlots, groupSlotsByMinute } from '../../electron/scheduler'
import type { PlanEntry, Settings } from '../../src/types'

const SETTINGS: Settings = {
  remindAdvanceMinutes: 10,
  soundEnabled: true,
  soundId: 'ding',
  trayEnabled: true,
  periodTimes: [
    { periods: [1, 2], start: '08:00', end: '09:50' },
    { periods: [3, 4], start: '10:00', end: '11:50' },
    { periods: [5, 6], start: '14:00', end: '15:50' }
  ],
  theme: { bgType: 'gradient', gradientId: 'g1', customBgDark: false, motto: '知行' }
}

function makeEntry(partial: Partial<PlanEntry>): PlanEntry {
  return {
    id: partial.id ?? 'e1',
    title: partial.title ?? '高等数学',
    type: 'course',
    repeat: 'weekly',
    weekday: 2, // 2026-09-29 是周二
    startTime: '14:00',
    endTime: '16:00',
    source: 'manual',
    createdAt: '2026-09-29T00:00:00.000Z',
    updatedAt: '2026-09-29T00:00:00.000Z',
    ...partial,
    remind: partial.remind ?? { enabled: true }
  }
}

const TUESDAY = '2026-09-29' // 星期二
const WEDNESDAY = '2026-09-30' // 星期三

describe('computeSlots', () => {
  it('启用提醒的 weekly 条目产生 advance 窗口内每 5 分钟一槽 + start 槽', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, TUESDAY)
    // 提前 10 分钟：13:50 / 13:55 两个 advance 槽 + 14:00 start 槽 = 3 槽
    expect(slots).toHaveLength(3)
    const advances = slots.filter((s) => s.kind === 'advance').map((s) => s.minute)
    expect(advances).toEqual(['13:50', '13:55'])
    const start = slots.find((s) => s.kind === 'start')
    expect(start?.minute).toBe('14:00')
    expect(slots.find((s) => s.minute === '13:50')?.line.timeText).toContain('10 分钟后开始')
    expect(slots.find((s) => s.minute === '13:55')?.line.timeText).toContain('5 分钟后开始')
    expect(start?.line.timeText).toContain('现在开始')
  })

  it('非当日星期不产生槽', () => {
    const slots = computeSlots([makeEntry({ weekday: 3 })], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(0)
  })

  it('once 条目仅对应日期产生槽', () => {
    const once = makeEntry({ repeat: 'once', specificDate: TUESDAY, weekday: undefined })
    const slots = computeSlots([once], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(3)

    const wrongDay = computeSlots([makeEntry({ repeat: 'once', specificDate: WEDNESDAY, weekday: undefined })], SETTINGS, TUESDAY)
    expect(wrongDay).toHaveLength(0)
  })

  it('remind.enabled=false 的条目不产生槽', () => {
    const slots = computeSlots([makeEntry({ remind: { enabled: false } })], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(0)
  })

  it('单条覆盖提前分钟数优先于全局设置', () => {
    const slots = computeSlots([makeEntry({ remind: { enabled: true, advanceMinutes: 30 } })], SETTINGS, TUESDAY)
    const advance = slots.find((s) => s.kind === 'advance')
    expect(advance?.minute).toBe('13:30')
  })

  it('advance=0（不提前）时只保留 start 槽', () => {
    const slots = computeSlots([makeEntry({ remind: { enabled: true, advanceMinutes: 0 } })], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(1)
    expect(slots[0].kind).toBe('start')
  })

  it('advance 窗口内产生多个 5 分钟一报的槽，且与 start 互不重合（key 含分钟天然去重）', () => {
    const slots = computeSlots(
      [makeEntry({ startTime: '14:00', endTime: '16:00', remind: { enabled: true, advanceMinutes: 10 } })],
      SETTINGS,
      TUESDAY
    )
    // 13:50 / 13:55 + 14:00 = 3 槽；advance 槽与 start 槽分钟不同
    expect(slots).toHaveLength(3)
    const advances = slots.filter((s) => s.kind === 'advance').map((s) => s.minute)
    expect(advances).toEqual(['13:50', '13:55'])
    expect(slots.some((s) => s.minute === '14:00' && s.kind === 'advance')).toBe(false)
  })

  it('提前量跨零点时仅保留当天内（00:00 之后）的 advance 槽，跨日槽丢弃', () => {
    const slots = computeSlots(
      [makeEntry({ startTime: '00:10', endTime: '01:00', remind: { enabled: true, advanceMinutes: 20 } })],
      SETTINGS,
      TUESDAY
    )
    // 00:10 提前 20 分钟 → 最早 23:50（前日，丢弃）；当天 00:00 / 00:05 保留 + start 00:10 = 3 槽
    expect(slots).toHaveLength(3)
    const advances = slots.filter((s) => s.kind === 'advance').map((s) => s.minute)
    expect(advances).toEqual(['00:00', '00:05'])
    expect(slots.find((s) => s.kind === 'start')?.minute).toBe('00:10')
  })

  it('跨零点条目（endTime<startTime）按 startTime 正常提醒、归属开始日', () => {
    const slots = computeSlots([makeEntry({ startTime: '23:00', endTime: '01:00' })], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(3)
    const start = slots.find((s) => s.kind === 'start')
    expect(start?.minute).toBe('23:00')
    expect(start?.line.timeText).toContain('23:00-01:00')
  })

  it('槽 key 格式为 entryId|date|kind|HH:mm 且同条目多槽 key 互异', () => {
    const slots = computeSlots([makeEntry({ id: 'x1' })], SETTINGS, TUESDAY)
    expect(slots.map((s) => s.key)).toEqual([
      'x1|2026-09-29|start|14:00',
      'x1|2026-09-29|advance|13:50',
      'x1|2026-09-29|advance|13:55'
    ])
  })
})

describe('groupSlotsByMinute（同分钟合并）', () => {
  it('同一分钟多条槽合并为一组', () => {
    const e1 = makeEntry({ id: 'a', title: '高数复习' })
    const e2 = makeEntry({ id: 'b', title: '英语听力', startTime: '14:00', endTime: '15:00' })
    const slots = computeSlots([e1, e2], SETTINGS, TUESDAY)
    const grouped = groupSlotsByMinute(slots)
    expect(grouped.get('14:00')).toHaveLength(2)
    expect(grouped.get('13:50')).toHaveLength(2)
  })

  it('不同分钟不合并', () => {
    const e1 = makeEntry({ id: 'a', startTime: '14:00', endTime: '15:00' })
    const e2 = makeEntry({ id: 'b', startTime: '14:01', endTime: '15:00' })
    const grouped = groupSlotsByMinute(computeSlots([e1, e2], SETTINGS, TUESDAY))
    expect(grouped.get('14:00')).toHaveLength(1)
    expect(grouped.get('14:01')).toHaveLength(1)
  })
})

describe('computeSlots 去重键唯一性（防重启重发）', () => {
  it('同一日期 + 同一 entry 的槽 key 稳定且互异', () => {
    const e = makeEntry({ id: 'dup-test' })
    const s1 = computeSlots([e], SETTINGS, TUESDAY)
    const s2 = computeSlots([e], SETTINGS, TUESDAY)
    expect(s1.map((s) => s.key)).toEqual(s2.map((s) => s.key))
    expect(new Set(s1.map((s) => s.key)).size).toBe(s1.length)
  })
})
