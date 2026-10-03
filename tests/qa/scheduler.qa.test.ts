/**
 * QA 补充测试：调度器纯函数边界（任务 #3，独立于工程师用例）
 * 覆盖：同一分钟 3+ 条合并、跨午夜归属开始日、00:00 恰好触发、settings 提前分钟数为 0、
 *       24h 补发精确边界（恰 24h 补 / 24h+1min 不补）、weekday 匹配与不匹配（周日/周六）、
 *       specificDate 过期项不再触发、advance 恰落 00:00 的现行行为刻画
 */
import { describe, expect, it } from 'vitest'
import { buildPayload, computeSlots, diffMissed, groupSlotsByMinute } from '../../electron/scheduler'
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

const TUESDAY = '2026-09-29'
const WEDNESDAY = '2026-09-30'
const MONDAY = '2026-09-28'
const SATURDAY = '2026-10-03'
const SUNDAY = '2026-10-04'

describe('QA-同一分钟 3+ 条合并', () => {
  it('3 条同startTime条目 → 同分钟组 3 条，合并 payload 3 行明细', () => {
    const entries = [
      makeEntry({ id: 'a', title: '高数复习' }),
      makeEntry({ id: 'b', title: '英语听力' }),
      makeEntry({ id: 'c', title: '编程练习' })
    ]
    const slots = computeSlots(entries, SETTINGS, TUESDAY)
    const grouped = groupSlotsByMinute(slots)
    expect(grouped.get('14:00')).toHaveLength(3) // start 槽
    expect(grouped.get('13:50')).toHaveLength(3) // advance 槽

    const payload = buildPayload(grouped.get('14:00')!)
    expect(payload.lines).toHaveLength(3)
    expect(new Set(payload.lines.map((l) => l.entryId)).size).toBe(3)
  })
})

describe('QA-跨午夜事件归属开始日', () => {
  it('23:30-01:30 条目的槽全部归属开始日，次日不再产生', () => {
    const e = makeEntry({ startTime: '23:30', endTime: '01:30' })
    const slots = computeSlots([e], SETTINGS, TUESDAY)
    expect(slots.length).toBeGreaterThanOrEqual(1)
    for (const s of slots) {
      expect(s.date).toBe(TUESDAY) // 归属开始日
    }
    expect(slots.find((s) => s.kind === 'start')?.minute).toBe('23:30')
    // 次日（周三，weekday=3）该周二条目不产生任何槽
    expect(computeSlots([e], SETTINGS, WEDNESDAY)).toHaveLength(0)
  })
})

describe('QA-00:00 恰好触发边界', () => {
  it('startTime=00:00（advance 回退为负被丢弃）→ 仅 start 槽，minute=00:00', () => {
    const e = makeEntry({ startTime: '00:00', endTime: '01:00' })
    const slots = computeSlots([e], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(1)
    expect(slots[0].kind).toBe('start')
    expect(slots[0].minute).toBe('00:00')
    expect(slots[0].key).toBe(`${e.id}|${TUESDAY}|start|00:00`)
  })

  it('diffMissed：恰为当前分钟（delta=0）的槽计入补发差集', () => {
    const e = makeEntry({ startTime: '00:00', endTime: '01:00' })
    const slots = computeSlots([e], SETTINGS, TUESDAY)
    const missed = diffMissed(slots, new Set(), TUESDAY, '00:00')
    expect(missed).toHaveLength(1)
  })

  it('advance 槽落在 00:00（00:10 提前 10 分钟）→ 当天 00:00 / 00:05 两槽 + start（跨日槽已丢弃）', () => {
    const e = makeEntry({ startTime: '00:10', endTime: '01:00', remind: { enabled: true, advanceMinutes: 10 } })
    const slots = computeSlots([e], SETTINGS, TUESDAY)
    expect(slots).toHaveLength(3)
    const advances = slots.filter((s) => s.kind === 'advance').map((s) => s.minute)
    expect(advances).toEqual(['00:00', '00:05'])
    expect(slots.find((s) => s.kind === 'start')?.minute).toBe('00:10')
  })
})

describe('QA-settings 提前分钟数为 0', () => {
  it('全局 remindAdvanceMinutes=0 且条目无覆盖 → 仅 start 槽', () => {
    const s0: Settings = { ...SETTINGS, remindAdvanceMinutes: 0 }
    const slots = computeSlots([makeEntry({})], s0, TUESDAY)
    expect(slots).toHaveLength(1)
    expect(slots[0].kind).toBe('start')
    expect(slots[0].minute).toBe('14:00')
  })
})

describe('QA-24h 补发精确边界', () => {
  const mondayEntry = makeEntry({ id: 'm1', weekday: 1, startTime: '10:00', endTime: '11:00' })

  it('恰好 24h 前（周一 10:00 vs 周二 10:00）→ 仍补发（窗口含端点）；advance 槽 24h10m 已超窗', () => {
    const slots = computeSlots([mondayEntry], SETTINGS, MONDAY)
    expect(slots).toHaveLength(3) // 09:50 / 09:55 / 10:00 三槽
    const missed = diffMissed(slots, new Set(), TUESDAY, '10:00')
    expect(missed).toHaveLength(1)
    expect(missed[0].kind).toBe('start')
    expect(missed[0].minute).toBe('10:00')
  })

  it('24h+1min（周一 10:00 vs 周二 10:01）→ 不补发', () => {
    const slots = computeSlots([mondayEntry], SETTINGS, MONDAY)
    const missed = diffMissed(slots, new Set(), TUESDAY, '10:01')
    expect(missed).toHaveLength(0)
  })

  it('远超 24h（3 天前）→ 不补发', () => {
    const slots = computeSlots([mondayEntry], SETTINGS, MONDAY)
    const missed = diffMissed(slots, new Set(), '2026-10-01', '12:00')
    expect(missed).toHaveLength(0)
  })
})

describe('QA-weekday 匹配与不匹配', () => {
  it('weekday=7 条目：周日（2026-10-04）产生槽，周六（2026-10-03）不产生', () => {
    const e = makeEntry({ weekday: 7 })
    expect(computeSlots([e], SETTINGS, SUNDAY).length).toBeGreaterThanOrEqual(1)
    expect(computeSlots([e], SETTINGS, SATURDAY)).toHaveLength(0)
  })
})

describe('QA-specificDate 过期项不再触发', () => {
  it('once 条目日期为昨天 → 今天不产槽；日期为今天 → 产槽', () => {
    const expired = makeEntry({ repeat: 'once', specificDate: MONDAY, weekday: undefined })
    expect(computeSlots([expired], SETTINGS, TUESDAY)).toHaveLength(0)

    const today = makeEntry({ repeat: 'once', specificDate: TUESDAY, weekday: undefined })
    expect(computeSlots([today], SETTINGS, TUESDAY).length).toBeGreaterThanOrEqual(1)
  })
})
