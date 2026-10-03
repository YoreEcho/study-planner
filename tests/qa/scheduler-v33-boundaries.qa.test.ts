/**
 * QA 独立验证：V3.3 提醒提前量边界（工程师用例未覆盖，需自行构造）
 * 覆盖：advance=7（snap→5，仅 1 个 advance 槽）、advance=15（3 槽+start）、
 *       advance=120（24 槽+start）、条目级 advanceMinutes 覆盖路径也走 snap、
 *       advance 槽分钟数严格 < start 分钟（与 start 互不重合）。
 */
import { describe, expect, it } from 'vitest'
import { computeSlots } from '../../electron/scheduler'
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
    weekday: 2,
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

describe('QA-V33 advance 边界 snap', () => {
  it('advance=7 → snap 到 5 → 仅 1 个 advance 槽（13:55）+ start', () => {
    const slots = computeSlots(
      [makeEntry({ startTime: '14:00', endTime: '16:00', remind: { enabled: true, advanceMinutes: 7 } })],
      SETTINGS,
      TUESDAY
    )
    const advances = slots.filter((s) => s.kind === 'advance')
    expect(advances).toHaveLength(1)
    expect(advances[0].minute).toBe('13:55')
    expect(slots.find((s) => s.kind === 'start')?.minute).toBe('14:00')
  })

  it('advance=15 → 13:45 / 13:50 / 13:55 三槽 + start（共 4 槽）', () => {
    const slots = computeSlots(
      [makeEntry({ startTime: '14:00', endTime: '16:00', remind: { enabled: true, advanceMinutes: 15 } })],
      SETTINGS,
      TUESDAY
    )
    const advances = slots.filter((s) => s.kind === 'advance').map((s) => s.minute)
    expect(advances).toEqual(['13:45', '13:50', '13:55'])
    expect(slots).toHaveLength(4)
  })

  it('advance=120 → 24 个 advance 槽 + start（共 25 槽），且全部分钟 < 14:00', () => {
    const slots = computeSlots(
      [makeEntry({ startTime: '14:00', endTime: '16:00', remind: { enabled: true, advanceMinutes: 120 } })],
      SETTINGS,
      TUESDAY
    )
    const advances = slots.filter((s) => s.kind === 'advance')
    expect(advances).toHaveLength(24)
    expect(slots).toHaveLength(25)
    for (const a of advances) {
      expect(a.minute < '14:00').toBe(true)
    }
  })

  it('条目级 advanceMinutes 覆盖 settings 时同样走 snap（传 7 → 实际 5 分钟槽）', () => {
    const slots = computeSlots(
      [makeEntry({ remind: { enabled: true, advanceMinutes: 7 } })],
      { ...SETTINGS, remindAdvanceMinutes: 30 },
      TUESDAY
    )
    const advances = slots.filter((s) => s.kind === 'advance')
    expect(advances).toHaveLength(1)
    expect(advances[0].minute).toBe('13:55') // 7 snap 到 5，而非 settings 的 30
  })

  it('advance 槽分钟数严格小于 start 分钟（与 start 槽天然不重合，key 去重无重复弹窗）', () => {
    for (const adv of [5, 7, 10, 15, 60, 120]) {
      const slots = computeSlots(
        [makeEntry({ startTime: '14:00', endTime: '16:00', remind: { enabled: true, advanceMinutes: adv } })],
        SETTINGS,
        TUESDAY
      )
      for (const s of slots) {
        if (s.kind === 'advance') expect(s.minute < '14:00').toBe(true)
      }
      expect(new Set(slots.map((s) => s.key)).size).toBe(slots.length)
    }
  })
})
