/**
 * V4 节假日与调休集成测试（注入式）
 * 覆盖：computeSlots / selectTodayPlans / coursesAsReminderPlans / todayScheduleRows
 * 在「假日抑制」与「调休生效星期重映射」两方面的真实行为。
 *
 * 零回归基线：新增的 holidayDays 参数一律可选，缺省 {} → 与改造前逐字行为一致。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { computeSlots } from '../../electron/scheduler'
import { StoreService } from '../../electron/store'
import { composeHolidaySnapshot } from '../../src/lib/holiday'
import { normalizeUiPrefs } from '../../electron/uiPrefs'
import { selectTodayPlans } from '../../src/lib/today'
import { coursesAsReminderPlans, todayScheduleRows } from '../../src/lib/courseSchedule'
import type { CourseEntry, HolidayDay, PlanEntry, Settings, TermSettings, Weekday } from '../../src/types'

const seed = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/holidays-cn.json'), 'utf-8')) as unknown
/** 真实合并快照的稀疏表（含种子 national + school + 兜底规则） */
const days = composeHolidaySnapshot(seed, null, '2026-09-07', '2027-01-10').days

const TERM: TermSettings = { startDate: '2026-09-07', weeks: 18, updatedAt: '' }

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
    weekday: 4, // 2026-10-01 / 2026-10-15 均为周四
    startTime: '14:00',
    endTime: '16:00',
    source: 'manual',
    createdAt: '2026-09-07T00:00:00.000Z',
    updatedAt: '2026-09-07T00:00:00.000Z',
    ...partial,
    remind: partial.remind ?? { enabled: true }
  }
}

function makeCourse(id: string, weekday: Weekday): CourseEntry {
  return {
    id,
    weekday,
    startTime: '14:00',
    endTime: '16:00',
    courseName: `课程-${id}`,
    createdAt: '2026-09-07T00:00:00.000Z',
    updatedAt: '2026-09-07T00:00:00.000Z'
  }
}

describe('零回归：可选参数缺省与 {} 行为一致', () => {
  it('computeSlots 3 参 == 4 参 {}（2026-10-01）', () => {
    const plans = [makeEntry({ id: 'p1', source: 'manual', weekday: 4 })]
    expect(computeSlots(plans, SETTINGS, '2026-10-01')).toEqual(computeSlots(plans, SETTINGS, '2026-10-01', {}))
  })

  it('selectTodayPlans 2 参 == 3 参 {}（2026-10-08）', () => {
    const plans = [
      makeEntry({ id: 'p1', source: 'manual', weekday: 4 }),
      makeEntry({ id: 'p2', source: 'schedule-import', weekday: 4 })
    ]
    expect(selectTodayPlans(plans, '2026-10-08')).toEqual(selectTodayPlans(plans, '2026-10-08', {}))
  })
})

describe('假日抑制只作用于课表来源（schedule-import）', () => {
  it('2026-10-01 停课日：schedule-import 0 槽、manual ≥1 槽', () => {
    const plans = [
      makeEntry({ id: 'sch', source: 'schedule-import', weekday: 4 }),
      makeEntry({ id: 'man', source: 'manual', weekday: 4 })
    ]
    const slots = computeSlots(plans, SETTINGS, '2026-10-01', days)
    expect(slots.filter((s) => s.entryId === 'sch')).toHaveLength(0)
    expect(slots.filter((s) => s.entryId === 'man').length).toBeGreaterThanOrEqual(1)
  })

  it('selectTodayPlans 2026-10-01：schedule-import 被剔除、manual 保留', () => {
    const plans = [
      makeEntry({ id: 'sch', source: 'schedule-import', weekday: 4 }),
      makeEntry({ id: 'man', source: 'manual', weekday: 4 })
    ]
    const ids = selectTodayPlans(plans, '2026-10-01', days).map((p) => p.id)
    expect(ids).toContain('man')
    expect(ids).not.toContain('sch')
  })
})

describe('调休（workday）不抑制且按生效星期匹配', () => {
  it('2026-10-10 workday：schedule-import / manual 均产槽；weekday6 有槽、weekday4 无槽', () => {
    const plans = [
      makeEntry({ id: 'sch6', source: 'schedule-import', weekday: 6 }),
      makeEntry({ id: 'man6', source: 'manual', weekday: 6 }),
      makeEntry({ id: 'man4', source: 'manual', weekday: 4 })
    ]
    const slots = computeSlots(plans, SETTINGS, '2026-10-10', days)
    expect(slots.filter((s) => s.entryId === 'sch6').length).toBeGreaterThanOrEqual(1)
    expect(slots.filter((s) => s.entryId === 'man6').length).toBeGreaterThanOrEqual(1)
    expect(slots.filter((s) => s.entryId === 'man4')).toHaveLength(0)
  })
})

describe('todayScheduleRows：停课日不产出课程行', () => {
  it('2026-10-01 无任何 course: 行，手写计划行保留', () => {
    const plans = [
      makeEntry({ id: 'manual-thu', source: 'manual', weekday: 4 }),
      makeEntry({ id: 'sch-thu', source: 'schedule-import', weekday: 4 })
    ]
    const courses = [makeCourse('c-thu', 4)]
    const rows = todayScheduleRows(plans, courses, '2026-10-01', TERM, 10, days)
    expect(rows.some((r) => r.id.startsWith('course:'))).toBe(false)
    expect(rows.map((r) => r.id)).toContain('manual-thu')
    expect(rows.map((r) => r.id)).not.toContain('sch-thu')
  })
})

describe('生效星期重映射（workday + asWeekday）', () => {
  const remapDays: Record<string, HolidayDay> = {
    '2026-10-15': { date: '2026-10-15', kind: 'workday', asWeekday: 3, origin: 'user' }
  }
  const courses = [makeCourse('c-wed', 3), makeCourse('c-thu', 4)]

  it('todayScheduleRows：2026-10-15（自然周四）按周三课表匹配', () => {
    const rows = todayScheduleRows([], courses, '2026-10-15', TERM, 10, remapDays)
    const ids = rows.map((r) => r.id)
    expect(ids).toContain('course:c-wed')
    expect(ids).not.toContain('course:c-thu')
  })

  it('coursesAsReminderPlans：同一日期同样重映射（term.phase === in）', () => {
    const plans = coursesAsReminderPlans(courses, [], '2026-10-15', TERM, 10, remapDays)
    const ids = plans.map((p) => p.id)
    expect(ids).toContain('course:c-wed')
    expect(ids).not.toContain('course:c-thu')
  })
})

describe('StoreService 节假日落盘（快照 / 覆盖 / 幂等）', () => {
  // 独占 userData 目录，避免与其他测试文件互相覆盖
  process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-qa-v4-holiday'
  const store = new StoreService()
  const hPath = path.join(store.getDataDir(), 'holidays.json')

  it('开箱即用无用户文件：快照来自种子且零写盘', () => {
    if (fs.existsSync(hPath)) fs.rmSync(hPath)
    const snap = store.readHolidaySnapshot()
    expect(snap.coveredYears).toContain(2026)
    expect(snap.source).toContain('国务院办公厅')
    expect(fs.existsSync(hPath)).toBe(false)
  })

  it('setHolidayOverride 生效；同值重复调用字节一致（幂等）', () => {
    const s1 = store.setHolidayOverride({ date: '2026-10-08', kind: 'holiday', name: '校运会' })
    expect(s1.days['2026-10-08']).toMatchObject({ kind: 'holiday', name: '校运会', origin: 'user' })
    const b1 = fs.readFileSync(hPath, 'utf-8')
    store.setHolidayOverride({ date: '2026-10-08', kind: 'holiday', name: '校运会' })
    expect(fs.readFileSync(hPath, 'utf-8')).toBe(b1)
  })

  it('readHolidayDays 反映覆盖；clearHolidayOverride 移除且不存在时不写盘', () => {
    expect(store.readHolidayDays()['2026-10-08']).toBeTruthy()
    const after = store.clearHolidayOverride('2026-10-08')
    expect(after.days['2026-10-08']).toBeUndefined()
    const b1 = fs.readFileSync(hPath, 'utf-8')
    store.clearHolidayOverride('2026-10-08')
    expect(fs.readFileSync(hPath, 'utf-8')).toBe(b1)
  })

  it('非法日期 → throw（中文消息）', () => {
    expect(() => store.setHolidayOverride({ date: '2026/10/08', kind: 'holiday' })).toThrow('日期必须为 YYYY-MM-DD 格式')
  })
})

describe('P0-① 所在学校归一化（uiPrefs.school 回落默认）', () => {
  it('缺省 / 空白 school → 回落空（未选院校）；合法值原样保留', () => {
    expect(normalizeUiPrefs({}).school).toBe('')
    expect(normalizeUiPrefs({ school: '   ' }).school).toBe('')
    expect(normalizeUiPrefs({ school: '清华大学' }).school).toBe('清华大学')
  })
})
