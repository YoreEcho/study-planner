/**
 * 今日日程「行身份」与分类计数的守卫（2026-12-14）
 * ================================================================
 * 背景：左栏副标题原先只数 `selectTodayPlans`，会出现「今日 0 项」下面还挂着一条课程行；
 * 修好后用 `r.id.startsWith('course:')` 区分课程/计划 —— 字符串前缀散落在 App 与面板两处，
 * 一旦某处写法漂移（前缀常量改名、大小写、拼接方式），计数与点击分流就会各自出错，
 * 而且这种错**不会报错**，只会悄悄把课程行算成计划行。
 *
 * 本文件钉死三件事：
 *   ① `courseToPlanEntry` 的 id 形态（`course:<CourseEntry.id>`，长期稳定）；
 *   ② `isCourseRow` 只认这个前缀 —— 并且**不能**改成 `type === 'course'`：
 *      用户手工新建「课程」类计划时 type 同样是 'course'，但它不来自课表、也不该跳课表；
 *   ③ `countTodayRows` 在「只有课程 / 课程+计划混合 / 节假日停课 / 完全无安排」四类场景下的计数。
 */
import { describe, expect, it } from 'vitest'
import {
  COURSE_ROW_PREFIX,
  countTodayRows,
  courseToPlanEntry,
  isCourseRow,
  todayScheduleRows
} from '../../src/lib/courseSchedule'
import type { CourseEntry, HolidayDay, PlanEntry, TermSettings } from '../../src/types'

/** 学期起点 2026-09-07（周一），18 周 → 2026-10-08 是第 5 周周四 */
const TERM: TermSettings = { startDate: '2026-09-07', weeks: 18, updatedAt: '2026-09-01T00:00:00.000Z' }
const THU_W5 = '2026-10-08'

function makeCourse(partial: Partial<CourseEntry> = {}): CourseEntry {
  return {
    id: partial.id ?? 'c1',
    weekday: partial.weekday ?? 4,
    startTime: partial.startTime ?? '08:00',
    endTime: partial.endTime ?? '09:50',
    courseName: partial.courseName ?? '工科数学分析（A）Ⅰ',
    location: partial.location ?? 'DQ210',
    teacher: partial.teacher,
    weeksRaw: partial.weeksRaw,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z'
  }
}

function makePlan(partial: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: partial.id ?? '8f14e45f-ceea-4670-9c1f-0e0b6b1a2c3d',
    title: partial.title ?? '写实验报告',
    type: partial.type ?? 'study',
    repeat: partial.repeat ?? 'once',
    specificDate: partial.specificDate ?? THU_W5,
    weekday: partial.weekday,
    startTime: partial.startTime ?? '14:00',
    endTime: partial.endTime ?? '15:30',
    source: partial.source ?? 'manual',
    remind: { enabled: true },
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z'
  }
}

const HOLIDAY: Record<string, HolidayDay> = {
  [THU_W5]: { date: THU_W5, kind: 'holiday', name: '国庆节', origin: 'national' }
}

describe('课程行的身份判定', () => {
  it('courseToPlanEntry 的 id 固定为 course:<CourseEntry.id>', () => {
    const row = courseToPlanEntry(makeCourse({ id: 'abc-123' }), 10)
    expect(row.id).toBe(`${COURSE_ROW_PREFIX}abc-123`)
    expect(row.id.startsWith(COURSE_ROW_PREFIX)).toBe(true)
    expect(isCourseRow(row)).toBe(true)
  })

  it('手写计划（UUID 形式 id）不是课程行', () => {
    expect(isCourseRow(makePlan())).toBe(false)
  })

  it('★ 用户手工新建「课程」类计划时，type 为 course 但 id 无前缀 → 仍不是课程行', () => {
    // 这条正是「不能用 type 判定」的反例：EntryDialog / ImportWizard 的 TYPE_OPTIONS 里
    // 都有「课程」这一项，用户完全可能手建一条课程类计划。
    const manualCourse = makePlan({ type: 'course', title: '体育（手填）' })
    expect(manualCourse.type).toBe('course')
    expect(isCourseRow(manualCourse)).toBe(false)
  })

  it('前缀大小写敏感：Course: 不算课程行（防止口径被悄悄放宽）', () => {
    expect(isCourseRow({ id: 'Course:abc' })).toBe(false)
  })
})

describe('countTodayRows · 四类场景', () => {
  it('只有课程 → 课程 N / 计划 0', () => {
    const rows = todayScheduleRows(
      [],
      [makeCourse({ id: 'c1' }), makeCourse({ id: 'c2', startTime: '10:10', endTime: '12:00' })],
      THU_W5,
      TERM,
      10
    )
    expect(rows).toHaveLength(2)
    expect(countTodayRows(rows)).toEqual({ course: 2, plan: 0 })
  })

  it('课程 + 计划混合 → 分别计数，且总数等于面板行数', () => {
    const rows = todayScheduleRows(
      [makePlan({ id: 'plan-a' }), makePlan({ id: 'plan-b', startTime: '16:20', endTime: '18:10' })],
      [makeCourse({ id: 'c1' })],
      THU_W5,
      TERM,
      10
    )
    expect(countTodayRows(rows)).toEqual({ course: 1, plan: 2 })
    // 副标题 = 节课程 · 项计划，必须与渲染行数一致
    expect(countTodayRows(rows).course + countTodayRows(rows).plan).toBe(rows.length)
  })

  it('节假日停课 → 课程行整块不产出，只剩计划', () => {
    const rows = todayScheduleRows([makePlan({ id: 'plan-a' })], [makeCourse({ id: 'c1' })], THU_W5, TERM, 10, HOLIDAY)
    expect(rows.every((r) => !isCourseRow(r))).toBe(true)
    expect(countTodayRows(rows)).toEqual({ course: 0, plan: 1 })
  })

  it('完全无安排 → 0 / 0（面板走空态，副标题文案为「今天没有安排」）', () => {
    const rows = todayScheduleRows([], [], THU_W5, TERM, 10)
    expect(rows).toHaveLength(0)
    expect(countTodayRows(rows)).toEqual({ course: 0, plan: 0 })
  })

  it('term 为 null → 只有计划行参与计数（未设学期时不产出课程行）', () => {
    const rows = todayScheduleRows([makePlan({ id: 'plan-a' })], [makeCourse()], THU_W5, null, 10)
    expect(countTodayRows(rows)).toEqual({ course: 0, plan: 1 })
  })
})
