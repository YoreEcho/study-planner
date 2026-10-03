/**
 * QA 独立复核（V4 · P1 节假日与调休）——**渲染层**
 *
 * 为什么单独建这一份：工程师自测集中在「纯函数 + 数据层」（holiday.ts 归一化、
 * computeSlots / selectTodayPlans / todayScheduleRows 的注入），却**没有任何用例真正
 * 渲染 UI**。而用户提出的验收标准恰恰是可视行为：
 *   ① 节假日课表该日无课程   ② 今日日程中不显示该日的课
 * 本文件用 react-dom/server 真实渲染 TimetableMatrix / TodaySchedulePane，独立验证这两条。
 *
 * 数据来源：不硬编码期望值，直接走 `composeHolidaySnapshot(真实种子, null, 学期起止)`
 * —— 即主进程同一条数据路径，避免「测试自己编的数据自己通过」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CourseEntry, HolidayDay, PeriodMapping, PlanEntry, TermSettings } from '../../src/types'
import { composeHolidaySnapshot } from '../../src/lib/holiday'
import { weekDateRange } from '../../src/lib/termWeek'
import TimetableMatrix from '../../src/components/v3/TimetableMatrix'
import TodaySchedulePane from '../../src/components/v3/TodaySchedulePane'

const here = path.dirname(fileURLToPath(import.meta.url))

/** 真实种子（与主进程 getSeedPath('holidays-cn.json') 同一文件） */
const seed = JSON.parse(
  fs.readFileSync(path.resolve(here, '../../public/holidays-cn.json'), 'utf-8')
) as unknown

/** 与 electron/store.ts 的 readHolidaySnapshot() 完全同构的调用（学期 2026-09-07 / 18 周；默认学校=北京交通大学） */
const snap = composeHolidaySnapshot(seed, null, '2026-09-07', '2027-01-10', '北京交通大学')
const days: Record<string, HolidayDay> = snap.days

/** 真实作息 7 大节（独立录入，不 import 工程师测试里的常量） */
const PERIODS: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:10', end: '12:00' },
  { periods: [5, 6], start: '12:10', end: '14:00' },
  { periods: [7, 8], start: '14:10', end: '16:00' },
  { periods: [9, 10], start: '16:20', end: '18:10' },
  { periods: [11, 12], start: '19:00', end: '20:50' },
  { periods: [13, 14], start: '21:00', end: '21:50' }
]

const TERM: TermSettings = { startDate: '2026-09-07', weeks: 18, updatedAt: '' }

/** 一门「周N课」，课名带星期标识，便于断言是哪一列被渲染出来 */
function courseOfWeekday(weekday: number): CourseEntry {
  return {
    id: `c-${weekday}`,
    weekday: weekday as CourseEntry['weekday'],
    startTime: '08:00',
    endTime: '09:50',
    courseName: `周${weekday}课`,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z'
  }
}

const COURSES: CourseEntry[] = [1, 2, 3, 4, 5, 6, 7].map(courseOfWeekday)

/** 统计渲染结果里的课程格子数量（.slot-stack 的 class 属性为 class="slot-stack"，不会误命中） */
function countSlots(html: string): number {
  return (html.match(/class="slot /g) ?? []).length
}

function renderMatrix(week: number, holidays?: Record<string, HolidayDay>): string {
  const range = weekDateRange('2026-09-07', week, 18)
  return renderToStaticMarkup(
    React.createElement(TimetableMatrix, {
      courses: COURSES,
      periodTimes: PERIODS,
      week,
      totalWeeks: 18,
      dates: range.dates,
      todayColIndex: -1,
      holidayDays: holidays
    })
  )
}

/** 手写计划：周四（2026-10-01 恰为周四）每周重复、开启提醒 —— 假日必须仍在日程里 */
const MANUAL_PLAN: PlanEntry = {
  id: 'p-manual',
  title: '手写计划（假日不该消失）',
  type: 'study',
  repeat: 'weekly',
  weekday: 4,
  startTime: '19:00',
  endTime: '20:50',
  source: 'manual',
  remind: { enabled: true },
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z'
}

function renderPane(todayStr: string, plans: PlanEntry[], courses: CourseEntry[]): string {
  return renderToStaticMarkup(
    React.createElement(TodaySchedulePane, {
      plans,
      courses,
      todayStr,
      term: TERM,
      courseAdvanceMinutes: 10,
      highlightEntryId: null,
      onEditEntry: () => undefined,
      onOpenCourse: () => undefined,
      holidayDays: days
    })
  )
}

// ============================ 数据前置 ============================

describe('QA-0 · 复核所依赖的种子事实（若数据变了，下面的期望也要跟着复核）', () => {
  it('学期跨度 coveredYears=[2026] / fallbackYears=[2027]', () => {
    expect(snap.coveredYears).toEqual([2026])
    expect(snap.fallbackYears).toEqual([2027])
  })

  it('第 4 教学周（2026-09-28 ~ 10-04）7 天全部是 holiday —— 这是「整周留白」的天然样本', () => {
    const range = weekDateRange('2026-09-07', 4, 18)
    expect(range.dates).toEqual([
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04'
    ])
    for (const d of range.dates) expect(days[d]?.kind, `${d} 应为 holiday`).toBe('holiday')
  })

  it('第 5 教学周（2026-10-05 ~ 10-11）：05/06/07 停课，08/09/11 为普通日，10 为调休上课日', () => {
    const range = weekDateRange('2026-09-07', 5, 18)
    expect(range.dates).toEqual([
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
      '2026-10-10',
      '2026-10-11'
    ])
    expect(days['2026-10-05'].kind).toBe('holiday')
    expect(days['2026-10-06'].kind).toBe('holiday')
    expect(days['2026-10-07'].kind).toBe('holiday')
    expect(days['2026-10-08']).toBeUndefined()
    expect(days['2026-10-09']).toBeUndefined()
    expect(days['2026-10-10'].kind).toBe('workday')
    expect(days['2026-10-11']).toBeUndefined()
  })
})

// ============================ 课表渲染 ============================

describe('QA-A · TimetableMatrix：停课列课程保留但灰显（用户口径「课要留着，但是灰显」）', () => {
  it('第 4 周（09-28 ~ 10-04 全为假期）→ 7 门课全部保留（不隐藏），且全部灰显', () => {
    const html = renderMatrix(4, days)
    expect(countSlots(html)).toBe(7)
    for (let w = 1; w <= 7; w++) expect(html).toContain(`周${w}课`)
    expect((html.match(/class="slot[^"]*offday"/g) ?? []).length).toBe(7)
    expect(html).toContain(' · 当日停课）')
  })

  it('第 4 周 → 停课列的全部格位（7 列 × 7 行）都带 offday 类（留白而非隐藏列，列位仍保留）', () => {
    const html = renderMatrix(4, days)
    // .tt-slot-cell 是「行 × 列」的格子级元素：7 个停课列 × 7 个节次行
    expect((html.match(/class="tt-slot-cell offday"/g) ?? []).length).toBe(7 * 7)
  })

  it('第 5 周：停课的三天（05/06/07）课程保留但灰显，其余四天正常', () => {
    const html = renderMatrix(5, days)
    // 7 门课全部保留 —— 停课日绝不隐藏课程
    expect(countSlots(html)).toBe(7)
    for (let w = 1; w <= 7; w++) expect(html).toContain(`周${w}课`)
    // 灰显的恰是 周一(1) 周二(2) 周三(3) 三列；周四(4) 周五(5) 周六(6，调休上课) 周日(7) 正常
    expect((html.match(/class="slot[^"]*offday"/g) ?? []).length).toBe(3)
    // 3 个停课列 × 7 个节次行（.tt-slot-cell 为格子级元素）
    expect((html.match(/class="tt-slot-cell offday"/g) ?? []).length).toBe(3 * 7)
  })

  it('第 5 周列头：停课列标注节日名（「国庆节」），调休日标注「待确认」', () => {
    const html = renderMatrix(5, days)
    expect(html).toContain('国庆节')
    expect(html).toContain('待确认')
  })

  it('边界：停课 + 本周不上同时成立 → 两个类都挂上（不丢类），title 以「当日停课」为准', () => {
    // 第 4 周的周四是 2026-10-01（国庆节，停课）；该课 weeksRaw 只含第 1-2 周 → 同时 offweek
    const onlyEarly: CourseEntry[] = [
      {
        id: 'c-early',
        weekday: 4,
        startTime: '08:00',
        endTime: '09:50',
        courseName: '前两周课',
        weeksRaw: '第01-02周',
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z'
      }
    ]
    const range = weekDateRange('2026-09-07', 4, 18)
    const html = renderToStaticMarkup(
      React.createElement(TimetableMatrix, {
        courses: onlyEarly,
        periodTimes: PERIODS,
        week: 4,
        totalWeeks: 18,
        dates: range.dates,
        todayColIndex: -1,
        holidayDays: days
      })
    )
    expect(html).toContain('前两周课') // 仍然保留，绝不隐藏
    // 注意用 `slot `（带空格）区分 .slot-stack
    const cls = /class="(slot [^"]*)"/.exec(html)?.[1] ?? ''
    expect(cls).toContain('offweek')
    expect(cls).toContain('offday')
    expect(html).toContain(' · 当日停课）')
    expect(html).not.toContain('本周无课）')
  })
})

describe('QA-B · 零回归：不传 holidayDays 时渲染结果与改造前一致', () => {
  it('第 4 周无节假日信息 → 7 天课程全部照常渲染，无 offday / 无节日徽章', () => {
    const html = renderMatrix(4)
    expect(countSlots(html)).toBe(7)
    for (let w = 1; w <= 7; w++) expect(html).toContain(`周${w}课`)
    expect(html).not.toContain('offday')
    expect(html).not.toContain('class="holi')
  })

  it('第 5 周无节假日信息 → 7 天课程全部照常渲染', () => {
    const html = renderMatrix(5)
    expect(countSlots(html)).toBe(7)
    expect(html).not.toContain('offday')
  })
})

// ============================ 今日日程 ============================

describe('QA-C · TodaySchedulePane：假日「日程中无该日课程」，手写计划保留', () => {
  it('2026-10-01（国庆节）：课表来源的课消失，手写计划仍在，顶部显示假日条', () => {
    const html = renderPane('2026-10-01', [MANUAL_PLAN], COURSES)
    expect(html).toContain('手写计划（假日不该消失）')
    expect(html).not.toContain('周4课') // 周四课程：正常日会出现，假日必须消失
    expect(html).not.toContain('course:') // 不得有以 course: 为 id 的课程行
    expect(html).toContain('今日放假')
    expect(html).toContain('国庆节')
    expect(html).toContain('sched-holi')
  })

  it('2026-10-01 且只有课程、无手写计划 → 空态文案为「今日放假 · 国庆节」', () => {
    const html = renderPane('2026-10-01', [], COURSES)
    expect(html).toContain('今日放假')
    expect(html).not.toContain('今日暂无计划')
  })

  it('对照：同样数据在普通日 2026-10-08（周四）→ 课程行出现，且无假日条', () => {
    const html = renderPane('2026-10-08', [], COURSES)
    expect(html).toContain('周4课')
    expect(html).not.toContain('sched-holi')
    expect(html).not.toContain('今日放假')
  })

  it('2026-10-10（调休上课日，周六）：周六课程照常出现，顶部提示「调休上课日」', () => {
    const html = renderPane('2026-10-10', [], COURSES)
    expect(html).toContain('周6课')
    expect(html).toContain('调休上课日')
    expect(html).toContain('sched-holi')
  })

  it('普通日 2026-10-11（周日）：既无假日条，课程也照常', () => {
    const html = renderPane('2026-10-11', [], COURSES)
    expect(html).toContain('周7课')
    expect(html).not.toContain('sched-holi')
  })
})
