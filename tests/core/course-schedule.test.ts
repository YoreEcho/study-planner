/**
 * courseSchedule 纯函数单测（V3.2 F6「导入即可提醒」+ V3.3 课程提前量 / 今日日程合并）
 * 覆盖：courseToPlanEntry 映射与提前量写入 / coursesAsReminderPlans 周次·星期·学期·去重过滤 /
 *       课程提前量回归（独立于全局 remindAdvanceMinutes）/ 端到端 courses → computeSlots /
 *       todayScheduleRows 合并（计划 + 当日当周课程，排序、term=null、course: 前缀）
 *
 * 固定参照：
 *  - 学期 startDate 2026-09-07（周一），weeks 18
 *  - 2026-10-08 = 第 5 周 周四（weekday 4）
 */
import { describe, expect, it } from 'vitest'
import { courseToPlanEntry, coursesAsReminderPlans, todayScheduleRows } from '../../src/lib/courseSchedule'
import { computeSlots } from '../../electron/scheduler'
import type { CourseEntry, PlanEntry, Settings, TermSettings } from '../../src/types'

const TERM: TermSettings = { startDate: '2026-09-07', weeks: 18, updatedAt: '2026-09-01T00:00:00.000Z' }
/** 30 周学期：用于「第 20 周」仍需存在于学期内的场景（18 周学期第 20 周即 phase=after） */
const TERM30: TermSettings = { startDate: '2026-09-07', weeks: 30, updatedAt: '2026-09-01T00:00:00.000Z' }

const THU_W3 = '2026-09-24' // 第 3 周 周四
const THU_W4 = '2026-10-01' // 第 4 周 周四
const THU_W5 = '2026-10-08' // 第 5 周 周四
const THU_W17 = '2026-12-31' // 第 17 周 周四（18 周学期内）
const THU_W20 = '2027-01-21' // 第 20 周 周四（需 TERM30）

function makeCourse(partial: Partial<CourseEntry>): CourseEntry {
  return {
    id: partial.id ?? 'c1',
    weekday: partial.weekday ?? 4,
    startTime: partial.startTime ?? '08:00',
    endTime: partial.endTime ?? '09:50',
    courseName: partial.courseName ?? '高等数学',
    location: partial.location ?? '思源302',
    teacher: partial.teacher ?? '张老师',
    weeksRaw: partial.weeksRaw,
    createdAt: partial.createdAt ?? '2026-09-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-09-01T00:00:00.000Z'
  }
}

/** 最小合法 Settings（恰好 6 字段） */
const SETTINGS: Settings = {
  remindAdvanceMinutes: 0,
  soundEnabled: true,
  soundId: 'ding',
  trayEnabled: true,
  periodTimes: [{ periods: [1, 2], start: '08:00', end: '09:50' }],
  theme: { bgType: 'gradient', gradientId: 'g1', customBgDark: false, motto: '知行' }
}

/** 全局提前量 60 分钟：用于证明课程提前量独立于全局值 */
const SETTINGS_GLOBAL_60: Settings = { ...SETTINGS, remindAdvanceMinutes: 60 }

function makePlan(partial: Partial<PlanEntry>): PlanEntry {
  return {
    id: partial.id ?? 'p1',
    title: partial.title ?? '自习',
    type: partial.type ?? 'study',
    repeat: partial.repeat ?? 'weekly',
    weekday: partial.weekday ?? 4,
    startTime: partial.startTime ?? '09:00',
    endTime: partial.endTime ?? '10:00',
    source: 'manual',
    remind: partial.remind ?? { enabled: true },
    createdAt: partial.createdAt ?? '2026-09-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-09-01T00:00:00.000Z'
  }
}

describe('courseToPlanEntry · 映射正确性', () => {
  it('id 前缀 course: / weekly / remind 开启 / 其余字段原样透传', () => {
    const plan = courseToPlanEntry(makeCourse({ id: 'c9', weeksRaw: '第01-16周' }), 0)
    expect(plan.id).toBe('course:c9')
    expect(plan.title).toBe('高等数学')
    expect(plan.type).toBe('course')
    expect(plan.repeat).toBe('weekly')
    expect(plan.weekday).toBe(4)
    expect(plan.startTime).toBe('08:00')
    expect(plan.endTime).toBe('09:50')
    expect(plan.location).toBe('思源302')
    expect(plan.teacher).toBe('张老师')
    expect(plan.weeksRaw).toBe('第01-16周')
    expect(plan.source).toBe('schedule-import')
    expect(plan.remind.enabled).toBe(true)
    expect(plan.createdAt).toBe('2026-09-01T00:00:00.000Z')
    expect(plan.updatedAt).toBe('2026-09-01T00:00:00.000Z')
  })

  it('courseToPlanEntry(c, 30) → remind 深等于 { enabled: true, advanceMinutes: 30 }', () => {
    const plan = courseToPlanEntry(makeCourse({}), 30)
    expect(plan.remind).toEqual({ enabled: true, advanceMinutes: 30 })
  })
})

describe('coursesAsReminderPlans · 周次过滤', () => {
  it('第01-16周：第5周命中、第17周（学期内）不命中', () => {
    const c = makeCourse({ weeksRaw: '第01-16周' })
    expect(coursesAsReminderPlans([c], [], THU_W5, TERM, 0)).toHaveLength(1)
    expect(coursesAsReminderPlans([c], [], THU_W17, TERM, 0)).toHaveLength(0)
  })

  it('第01-16周：第20周（30 周学期内）不命中', () => {
    const c = makeCourse({ weeksRaw: '第01-16周' })
    expect(coursesAsReminderPlans([c], [], THU_W20, TERM30, 0)).toHaveLength(0)
  })

  it('单周（奇数周）：第4周不命中、第5周命中', () => {
    const c = makeCourse({ weeksRaw: '单周' })
    expect(coursesAsReminderPlans([c], [], THU_W4, TERM, 0)).toHaveLength(0)
    expect(coursesAsReminderPlans([c], [], THU_W5, TERM, 0)).toHaveLength(1)
  })

  it('第01,03,05周 枚举：第3周命中、第4周不命中', () => {
    const c = makeCourse({ weeksRaw: '第01,03,05周' })
    expect(coursesAsReminderPlans([c], [], THU_W3, TERM, 0)).toHaveLength(1)
    expect(coursesAsReminderPlans([c], [], THU_W4, TERM, 0)).toHaveLength(0)
  })

  it('空 weeksRaw：任意周都命中（兜底「每周都上」）', () => {
    const c = makeCourse({ weeksRaw: undefined })
    expect(coursesAsReminderPlans([c], [], THU_W4, TERM, 0)).toHaveLength(1)
    expect(coursesAsReminderPlans([c], [], THU_W17, TERM, 0)).toHaveLength(1)
  })
})

describe('coursesAsReminderPlans · 星期过滤', () => {
  it('仅返回与 dateStr 星期一致的课', () => {
    const thu = makeCourse({ id: 'thu', weekday: 4, courseName: '高等数学' })
    const mon = makeCourse({ id: 'mon', weekday: 1, courseName: '大学英语' })
    const res = coursesAsReminderPlans([thu, mon], [], THU_W5, TERM, 0)
    expect(res).toHaveLength(1)
    expect(res[0].id).toBe('course:thu')
    expect(res[0].title).toBe('高等数学')
  })
})

describe('coursesAsReminderPlans · 学期外', () => {
  it('学期前（phase=before）→ []', () => {
    const c = makeCourse({ weekday: 4 })
    const before: TermSettings = { startDate: '2026-11-01', weeks: 18, updatedAt: '2026-01-01T00:00:00.000Z' }
    expect(coursesAsReminderPlans([c], [], THU_W5, before, 0)).toHaveLength(0)
  })

  it('学期后（phase=after）→ []', () => {
    const c = makeCourse({ weekday: 4 })
    const after: TermSettings = { startDate: '2026-08-01', weeks: 8, updatedAt: '2026-01-01T00:00:00.000Z' }
    expect(coursesAsReminderPlans([c], [], THU_W5, after, 0)).toHaveLength(0)
  })
})

describe('coursesAsReminderPlans · 去重', () => {
  it('plans 中已有全等身份条目 → 该课程被跳过；非全等则不跳过', () => {
    const c = makeCourse({ weeksRaw: undefined })
    const dup: PlanEntry = { ...courseToPlanEntry(c, 0), id: 'legacy-1' }
    expect(coursesAsReminderPlans([c], [dup], THU_W5, TERM, 0)).toHaveLength(0)

    const notDup: PlanEntry = { ...dup, startTime: '10:00' }
    expect(coursesAsReminderPlans([c], [notDup], THU_W5, TERM, 0)).toHaveLength(1)
  })
})

describe('导入即提醒 · 端到端（courses → computeSlots）', () => {
  it('空 plans + 某天有课 → computeSlots 产出该课 start 槽且 title 为课程名', () => {
    const c = makeCourse({ id: 'e2e', courseName: '数字信号处理', weekday: 4, startTime: '08:00', endTime: '09:50' })
    const plans: PlanEntry[] = []
    const derived = coursesAsReminderPlans([c], plans, THU_W5, TERM, 0)
    expect(derived).toHaveLength(1)

    const slots = computeSlots([...plans, ...derived], SETTINGS, THU_W5)
    const start = slots.find((s) => s.kind === 'start')
    expect(start).toBeDefined()
    expect(start?.line.title).toBe('数字信号处理')
    expect(start?.entryId).toBe('course:e2e')
    expect(start?.minute).toBe('08:00')
  })
})

describe('导入即提醒 · 课程提前量回归（独立于全局 remindAdvanceMinutes）', () => {
  it('全局 60 + 课程提前量 0 → 仅 1 个 start 槽、无 advance 槽', () => {
    const c = makeCourse({ id: 'reg0', weekday: 4, startTime: '08:00', endTime: '09:50', weeksRaw: undefined })
    const derived = coursesAsReminderPlans([c], [], THU_W5, TERM, 0)
    const slots = computeSlots(derived, SETTINGS_GLOBAL_60, THU_W5)

    expect(slots).toHaveLength(1)
    expect(slots.filter((s) => s.kind === 'start')).toHaveLength(1)
    expect(slots.filter((s) => s.kind === 'advance')).toHaveLength(0)
    expect(slots[0].minute).toBe('08:00')
  })

  it('全局 60 + 课程提前量 15 → 1 start + 3 advance（07:45/07:50/07:55）', () => {
    const c = makeCourse({ id: 'reg15', weekday: 4, startTime: '08:00', endTime: '09:50', weeksRaw: undefined })
    const derived = coursesAsReminderPlans([c], [], THU_W5, TERM, 15)
    const slots = computeSlots(derived, SETTINGS_GLOBAL_60, THU_W5)

    expect(slots).toHaveLength(4)
    expect(slots.filter((s) => s.kind === 'start')).toHaveLength(1)
    const advances = slots
      .filter((s) => s.kind === 'advance')
      .map((s) => s.minute)
      .sort()
    expect(advances).toEqual(['07:45', '07:50', '07:55'])
  })
})

describe('todayScheduleRows · 今日计划 + 今日当周课程合并', () => {
  it('1 条计划 + 2 门当日课（1 门当周、1 门非当周被滤除）→ 2 行且按 startTime 升序', () => {
    const plan = makePlan({ id: 'p1', weekday: 4, startTime: '09:00', endTime: '10:00' })
    const inWeek = makeCourse({ id: 'in', weekday: 4, startTime: '08:00', endTime: '09:50', weeksRaw: '第01-16周' })
    const outWeek = makeCourse({ id: 'out', weekday: 4, startTime: '14:00', endTime: '15:50', weeksRaw: '第17-18周' })

    const rows = todayScheduleRows([plan], [inWeek, outWeek], THU_W5, TERM, 0)
    expect(rows).toHaveLength(2)
    // 升序：08:00（课程）< 09:00（计划）
    expect(rows[0].startTime).toBe('08:00')
    expect(rows[1].startTime).toBe('09:00')
  })

  it('课程行 id 带 course: 前缀（可依赖该前缀做点击分流）', () => {
    const plan = makePlan({ id: 'p1', weekday: 4, startTime: '09:00' })
    const inWeek = makeCourse({ id: 'in', weekday: 4, startTime: '08:00', weeksRaw: '第01-16周' })
    const rows = todayScheduleRows([plan], [inWeek], THU_W5, TERM, 0)
    const courseRow = rows.find((r) => r.startTime === '08:00')
    expect(courseRow?.id).toBe('course:in')
    expect(rows.find((r) => r.startTime === '09:00')?.id).toBe('p1')
  })

  it('term=null → 只返回计划行（不产出课程行）', () => {
    const plan = makePlan({ id: 'p1', weekday: 4, startTime: '09:00' })
    const inWeek = makeCourse({ id: 'in', weekday: 4, startTime: '08:00', weeksRaw: '第01-16周' })
    const rows = todayScheduleRows([plan], [inWeek], THU_W5, null, 0)
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe('p1')
  })
})
