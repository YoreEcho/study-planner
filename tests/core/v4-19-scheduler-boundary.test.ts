/**
 * P1-4：scheduler 补发窗口的**边界值**单测
 *
 * 背景：DSH 审查报告 P1-4 指出 `diffMissed` 的 24h 补发窗口只有
 * 「23h 补 / 25h 不补」这种远离边界的用例，**0h 与 24h 两个临界点没被测到**。
 * 补发窗口的判定是 `0 ≤ (now - slot) ≤ 24h`（闭区间），
 * 一旦实现里把 `<=` 写成 `<`（或把 `>= 0` 写成 `> 0`），
 * 差值就是 24h 的槽漏发、或者「刚好现在」的槽被当成未来槽而漏发 ——
 * 而这两种都只在**整点对齐**时才出现，随机测试几乎撞不上。
 *
 * 本文件专门钉死这些临界值，以及跨零点 / 非法输入的退化行为。
 */
import { describe, expect, it } from 'vitest'
import { CATCHUP_WINDOW_HOURS, computeSlots, diffMissed } from '../../electron/scheduler'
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
    weekday: 1, // 2026-09-28 是周一
    startTime: '10:00',
    endTime: '11:00',
    source: 'manual',
    createdAt: '2026-09-28T00:00:00.000Z',
    updatedAt: '2026-09-28T00:00:00.000Z',
    ...partial,
    remind: partial.remind ?? { enabled: true }
  }
}

const MONDAY = '2026-09-28'
const TUESDAY = '2026-09-29'

describe('P1-4 · diffMissed 补发窗口的 0h 临界值', () => {
  it('★ 差值恰为 0h（槽就在此刻）→ 必须补发', () => {
    // 周一 10:00 的 start 槽；now = 周一 10:00 → delta = 0
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')
    expect(startSlot).toBeTruthy()

    const missed = diffMissed(slots, new Set(), MONDAY, '10:00')
    // 10:00 的 start 槽差值为 0 → 在闭区间内 → 补发
    expect(missed.map((s) => s.key)).toContain(startSlot!.key)
  })

  it('★ 差值为 0 的槽不会被当成「未来槽」漏掉', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const missed = diffMissed(slots, new Set(), MONDAY, startSlot.minute)
    expect(missed.some((s) => s.key === startSlot.key)).toBe(true)
  })

  it('★ 差值 1 分钟（刚过去）→ 补发', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const [h, m] = startSlot.minute.split(':').map(Number)
    const nextMinute = m + 1 === 60 ? `${h + 1}:00` : `${h}:${String(m + 1).padStart(2, '0')}`
    const missed = diffMissed(slots, new Set(), MONDAY, nextMinute)
    expect(missed.some((s) => s.key === startSlot.key)).toBe(true)
  })

  it('★ 差值为 -1 分钟（还没到）→ 不补发', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const missed = diffMissed(slots, new Set(), MONDAY, '09:59')
    expect(missed.some((s) => s.key === startSlot.key)).toBe(false)
  })
})

describe('P1-4 · diffMissed 补发窗口的 24h 临界值', () => {
  it('★ 差值恰为 24h → 必须补发（闭区间上界）', () => {
    // 周一 10:00 的槽；now = 周二 10:00 → delta = 24h
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const missed = diffMissed(slots, new Set(), TUESDAY, '10:00')
    expect(missed.map((s) => s.key)).toContain(startSlot.key)
  })

  it('★ 差值 24h + 1 分钟 → 不补发（闭区间外）', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const missed = diffMissed(slots, new Set(), TUESDAY, '10:01')
    expect(missed.map((s) => s.key)).not.toContain(startSlot.key)
  })

  it('★ 24h 恰好命中时，窗口内的其它槽也一并补发（3 个槽全在界内）', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    // 提前 10 分钟 → 09:50 / 09:55 / 10:00 三个槽
    expect(slots).toHaveLength(3)
    const missed = diffMissed(slots, new Set(), TUESDAY, '10:00')
    // 09:50 距周二 10:00 = 24h10m → 已在界外；09:55 = 24h05m → 界外；10:00 = 24h → 界内
    expect(missed).toHaveLength(1)
    expect(missed[0]!.minute).toBe('10:00')
  })

  it('★ 窗口常量就是 24（改动会被这条用例挡住）', () => {
    expect(CATCHUP_WINDOW_HOURS).toBe(24)
  })
})

describe('P1-4 · diffMissed 跨零点与非法输入', () => {
  it('★ 跨零点：昨天 23:50 的槽，距今天 00:10 = 20 分钟 → 补发', () => {
    const e = makeEntry({ weekday: 1, startTime: '23:00', endTime: '23:55' })
    const slots = computeSlots([e], SETTINGS, MONDAY)
    const startSlot = slots.find((s) => s.kind === 'start')!
    const missed = diffMissed(slots, new Set(), TUESDAY, '00:10')
    expect(missed.map((s) => s.key)).toContain(startSlot.key)
  })

  it('★ 跨零点：昨天 23:50 的槽，距今天 00:10 = 20 分钟（advance 槽）→ 补发', () => {
    const e = makeEntry({ weekday: 1, startTime: '23:00', endTime: '23:55' })
    const slots = computeSlots([e], SETTINGS, MONDAY)
    // 提前 10 分钟 → 22:50 / 22:55 / 23:00
    const advance = slots.filter((s) => s.kind === 'advance')
    expect(advance.length).toBeGreaterThan(0)
    const missed = diffMissed(slots, new Set(), TUESDAY, '00:10')
    // 三个槽距现在分别是 80 / 75 / 70 分钟 → 全在 24h 内
    expect(missed).toHaveLength(3)
  })

  it('非法日期（now 解析失败）→ 不抛错，返回空数组', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    expect(() => diffMissed(slots, new Set(), 'not-a-date', '10:00')).not.toThrow()
    expect(diffMissed(slots, new Set(), 'not-a-date', '10:00')).toEqual([])
  })

  it('非法分钟（now 解析失败）→ 不抛错，返回空数组', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    expect(diffMissed(slots, new Set(), MONDAY, '99:99')).toEqual([])
  })

  it('槽本身的日期非法 → 该槽被跳过（不补发），其余槽不受影响', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    // key 必须与正常槽不同，否则断言「该 key 未被补发」会被同名正常槽干扰
    const broken = { ...slots[0]!, key: 'broken-key|date|start|10:00', date: 'bad-date' }
    const mixed = [...slots, broken]
    const missed = diffMissed(mixed, new Set(), MONDAY, '10:00')
    expect(missed.some((s) => s.key === broken.key)).toBe(false)
    expect(missed.length).toBe(3) // 09:50 / 09:55 / 10:00 三个正常槽仍被补发
  })

  it('★ 空槽列表 → 空数组', () => {
    expect(diffMissed([], new Set(), MONDAY, '10:00')).toEqual([])
  })

  it('★ 全部槽都已 fired → 空数组（firedKeys 优先于窗口判定）', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, MONDAY)
    const fired = new Set(slots.map((s) => s.key))
    expect(diffMissed(slots, fired, MONDAY, '10:00')).toEqual([])
  })
})
