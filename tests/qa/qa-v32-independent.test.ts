/**
 * QA 独立验证（V3.2 终审版）—— 不复用工程师自测断言，全部按规格重算期望值
 *
 * 覆盖：
 *   QA-A  buildRows 行数恒定（periodTimes 空 / 5 段 / 3 段 / 非数组）
 *   QA-B  rowIndexForCourse 真实 7 大节作息逐行命中（含 periodRaw 缺失时纯时间匹配）
 *   QA-C  resolveWeekSet / weekInSet 在第 4 周（2026-09-28 那周）的判定矩阵
 *   QA-D  TimetableMatrix 真实渲染：非本周课程灰显而非隐藏（主表与浮层同一渲染源）
 *   QA-E  weekDateRange 校历锚点 / 越界夹取 / 非法起始日
 *   QA-F  switchToNextUniversity 轮换顺序 · 只写 dayPick 不写 pin · 跨日回落
 *
 * 说明：environment='node'，用 react-dom/server 的 renderToStaticMarkup 做真实渲染断言，
 *      不引入 jsdom，保持与既有基线一致的轻量依赖。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CourseEntry, PeriodMapping, UniversityLibrary } from '../../src/types'
import {
  MAX_PERIOD_NUMBER,
  TIMETABLE_ROW_COUNT,
  buildRows,
  rowIndexForCourse
} from '../../src/lib/timetableRows'
import {
  clampTermWeek,
  formatMonthDay,
  resolveWeekSet,
  weekDateRange,
  weekInSet
} from '../../src/lib/termWeek'
import TimetableMatrix, { countOffWeek } from '../../src/components/v3/TimetableMatrix'
import { DEFAULT_PERIOD_TIMES, DEFAULT_SETTINGS, StoreService } from '../../electron/store'
import {
  buildTodayUniversity,
  pickForDate,
  pinUniversity,
  resolveCurrentUniversity,
  rotationPool,
  switchToNextUniversity
} from '../../electron/universityService'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = JSON.parse(
  fs.readFileSync(path.resolve(here, '../../public/universities.json'), 'utf-8')
) as UniversityLibrary

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-qa-v32'

const store = new StoreService()
function resetUniState(): void {
  store.writeUniversities(lib.universities)
  store.writeUniversityState({
    version: 1,
    pin: { universityId: null, duration: null, pinnedOn: null, expiresOn: null },
    photos: [],
    lastPhotoAttemptOn: {},
    photoIndex: {},
    lastLibraryUpdatedAt: null,
    lastQsRefreshedYear: null,
    qsRefreshDue: false
  })
}

/** 终审确认的真实作息 7 大节（QA 独立录入，不 import 工程师测试里的常量） */
const REAL_7: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:10', end: '12:00' },
  { periods: [5, 6], start: '12:10', end: '14:00' },
  { periods: [7, 8], start: '14:10', end: '16:00' },
  { periods: [9, 10], start: '16:20', end: '18:10' },
  { periods: [11, 12], start: '19:00', end: '20:50' },
  { periods: [13, 14], start: '21:00', end: '21:50' }
]

function course(patch: Partial<CourseEntry> & { courseName: string }): CourseEntry {
  return {
    id: `qa-${patch.courseName}`,
    weekday: 1,
    startTime: '08:00',
    endTime: '09:50',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...patch
  }
}

/* ============================================================ QA-A */
describe('QA-A · buildRows 行数 = periodTimes 实际段数（P0-② 动态）', () => {
  it('periodTimes 为空数组 → 0 行（真实渲染层由 normalizePeriodTimes 保证 ≥ 1 段）', () => {
    expect(buildRows([])).toHaveLength(0)
  })

  it('periodTimes 只有 5 段（旧作息）→ 5 行，标签按序号推导', () => {
    const rows = buildRows(REAL_7.slice(0, 5))
    expect(rows).toHaveLength(5)
    expect(rows.map((r) => r.label)).toEqual(['1-2', '3-4', '5-6', '7-8', '9-10'])
    expect(rows[0]).toEqual({ label: '1-2', start: '08:00', end: '09:50' })
    expect(rows[4]).toEqual({ label: '9-10', start: '16:20', end: '18:10' })
  })

  it('periodTimes 被裁到 3 段 → 3 行，标签按序号推导', () => {
    const rows = buildRows(REAL_7.slice(0, 3))
    expect(rows).toHaveLength(3)
    expect(rows[2]).toEqual({ label: '5-6', start: '12:10', end: '14:00' })
  })

  it('periodTimes 非数组（undefined / null）→ 不抛错，0 行', () => {
    expect(buildRows(undefined as unknown as PeriodMapping[])).toHaveLength(0)
    expect(buildRows(null as unknown as PeriodMapping[])).toHaveLength(0)
  })

  it('某段脏元素（缺 periods）→ 标签回落到序号推导，不抛错', () => {
    const dirty: PeriodMapping[] = [
      { periods: [1, 2], start: '08:00', end: '09:50' },
      // ★ 故意构造缺 periods 的脏数据：必须显式标 PeriodMapping[]，
      //   否则 TS 会从数组字面量反推 number[]，与[number, number] 元组不兼容而报错
      { start: '10:10', end: '12:00' } as unknown as PeriodMapping
    ]
    const rows = buildRows(dirty)
    expect(rows).toHaveLength(2)
    // 时间一并置空：脏段落的 start/end 不可信，宁可留空也不显示错的时间
    expect(rows[1]).toEqual({ label: '3-4', start: '', end: '' })
  })

  it('store 默认作息与真实作息逐段一致（7 段，末段 21:00-21:50）', () => {
    expect(DEFAULT_PERIOD_TIMES).toHaveLength(7)
    expect(DEFAULT_PERIOD_TIMES).toEqual(REAL_7)
  })

  it('TIMETABLE_ROW_COUNT = 7 且 MAX_PERIOD_NUMBER = 14', () => {
    expect(TIMETABLE_ROW_COUNT).toBe(7)
    expect(MAX_PERIOD_NUMBER).toBe(TIMETABLE_ROW_COUNT * 2)
    expect(MAX_PERIOD_NUMBER).toBe(14)
  })
})

/* ============================================================ QA-B */
describe('QA-B · rowIndexForCourse 真实作息逐行命中（终审 A）', () => {
  it('periodRaw 缺失时，仅靠起止时间即可命中 ①~⑦ 每一行', () => {
    const rows = [
      ['08:00', '09:50'],
      ['10:10', '12:00'],
      ['12:10', '14:00'],
      ['14:10', '16:00'],
      ['16:20', '18:10'],
      ['19:00', '20:50'],
      ['21:00', '21:50']
    ] as const
    rows.forEach(([s, e], i) => {
      const got = rowIndexForCourse(
        course({ courseName: `仅时间${i}`, startTime: s, endTime: e, periodRaw: undefined }),
        REAL_7
      )
      expect(got, `节次 ${i + 1}（${s}-${e}）应命中第 ${i + 1} 行（索引 ${i}）`).toBe(i)
    })
  })

  it('periodRaw 与时间同时存在时，7 行同样逐行命中', () => {
    const pairs: [string, string, string][] = [
      ['第1-2节', '08:00', '09:50'],
      ['第3-4节', '10:10', '12:00'],
      ['第5-6节', '12:10', '14:00'],
      ['第7-8节', '14:10', '16:00'],
      ['第9-10节', '16:20', '18:10'],
      ['第11-12节', '19:00', '20:50'],
      ['第13-14节', '21:00', '21:50']
    ]
    pairs.forEach(([pr, s, e], i) => {
      expect(rowIndexForCourse(course({ courseName: `双证据${i}`, periodRaw: pr, startTime: s, endTime: e }), REAL_7)).toBe(i)
    })
  })

  it('periodRaw 缺失 + 时间带微小偏移（±10 分钟容错）仍命中正确行', () => {
    // 教务常见偏移：晚 5 分钟开始、早 5 分钟结束
    expect(rowIndexForCourse(course({ courseName: '偏移②', startTime: '10:15', endTime: '11:55' }), REAL_7)).toBe(1)
    expect(rowIndexForCourse(course({ courseName: '偏移③', startTime: '12:15', endTime: '13:55' }), REAL_7)).toBe(2)
    expect(rowIndexForCourse(course({ courseName: '偏移⑤', startTime: '16:25', endTime: '18:05' }), REAL_7)).toBe(4)
  })

  it('periodRaw 越界（第99节）被夹进合法行，绝不产生越界索引', () => {
    const idx = rowIndexForCourse(course({ courseName: '越界', periodRaw: '第99节' }), REAL_7)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(7)
  })

  it('periodTimes 只有 5 段时，第 6/7 节课程被夹到最后有效行（不越界）', () => {
    const idx = rowIndexForCourse(course({ courseName: '第7节', periodRaw: '第13-14节', startTime: '21:00', endTime: '21:50' }), REAL_7.slice(0, 5))
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(7)
  })
})

/* ============================================================ QA-C */
describe('QA-C · 第 4 周（2026-09-28 那周）周次判定矩阵（终审 B）', () => {
  const W = 4
  const cases: [string | undefined, boolean, string][] = [
    ['第01,03,05,07,09,11,13,15周', false, '单周枚举课 · 第 4 周不上'],
    ['双周', true, '双周课 · 第 4 周上'],
    ['1-16周', true, '连续区间覆盖第 4 周'],
    ['09-16周', false, '第 9 周才开始 · 第 4 周不上'],
    ['05-12周', false, '第 5 周才开始 · 第 4 周不上'],
    [undefined, true, 'weeksRaw 为空 → 视为每周都上、不灰显'],
    ['', true, 'weeksRaw 空串 → 视为每周都上、不灰显'],
    ['待教务排课', true, '无法解析 → 视为每周都上、不灰显']
  ]

  it.each(cases)('%s → 第 4 周是否有课 = %s（%s）', (raw, expected) => {
    expect(weekInSet(W, resolveWeekSet(raw, 18))).toBe(expected)
  })

  it('单周课在第 3 周上课、第 4 周不上（奇偶确实生效）', () => {
    const r = resolveWeekSet('第01,03,05,07,09,11,13,15周', 18)
    expect(weekInSet(3, r)).toBe(true)
    expect(weekInSet(4, r)).toBe(false)
    expect(weekInSet(5, r)).toBe(true)
  })

  it('同一门课的判定只依赖渲染层现算，不改动 CourseEntry（硬约束 C3）', () => {
    const c = course({ courseName: '单周课', weeksRaw: '第01-15周(单)' })
    const snapshot = JSON.stringify(c)
    resolveWeekSet(c.weeksRaw, 18)
    weekInSet(4, resolveWeekSet(c.weeksRaw, 18))
    expect(JSON.stringify(c)).toBe(snapshot)
    expect(Object.keys(c)).not.toContain('weeks')
  })
})

/* ============================================================ QA-D */
describe('QA-D · TimetableMatrix 真实渲染：灰显而非隐藏（终审 B）', () => {
  /** 7 门课分布在不同行；其中 3 门第 4 周不上（应灰显） */
  const courses: CourseEntry[] = [
    course({ courseName: '工科数学分析', weekday: 1, startTime: '08:00', endTime: '09:50', weeksRaw: '1-16周' }),
    course({ courseName: '体育', weekday: 2, startTime: '10:10', endTime: '12:00', weeksRaw: '第01,03,05,07,09,11,13,15周' }),
    course({ courseName: '高级语言程序设计', weekday: 3, startTime: '12:10', endTime: '14:00', weeksRaw: '双周' }),
    course({ courseName: '几何与代数', weekday: 4, startTime: '14:10', endTime: '16:00', weeksRaw: '09-16周' }),
    course({ courseName: '大学英语', weekday: 5, startTime: '16:20', endTime: '18:10', weeksRaw: '05-12周' }),
    course({ courseName: '线性代数', weekday: 6, startTime: '19:00', endTime: '20:50', weeksRaw: undefined }),
    course({ courseName: '晚自习', weekday: 7, startTime: '21:00', endTime: '21:50', weeksRaw: '待教务排课' })
  ]
  const dates = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']

  function render(): string {
    return renderToStaticMarkup(
      React.createElement(TimetableMatrix, {
        courses,
        periodTimes: REAL_7,
        week: 4,
        totalWeeks: 18,
        dates,
        todayColIndex: 2
      })
    )
  }

  it('7 行节次行全部渲染（第1节 … 第7节）', () => {
    const html = render()
    for (let i = 1; i <= 7; i++) {
      expect(html).toContain(`第${i}节`)
    }
  })

  it('全部 7 门课都被渲染出来 —— 一门都不得被过滤隐藏', () => {
    const html = render()
    const slotCount = (html.match(/class="slot [abc](?: offweek)?"/g) ?? []).length
    expect(slotCount).toBe(courses.length)
    for (const c of courses) {
      expect(html).toContain(c.courseName)
    }
  })

  it('第 4 周不上的 3 门课带 .offweek 灰显，其余 4 门不带', () => {
    const html = render()
    const offweekCount = (html.match(/class="slot [abc] offweek"/g) ?? []).length
    // 不上：体育（单周枚举）/ 几何与代数（09-16周）/ 大学英语（05-12周）
    expect(offweekCount).toBe(3)
    expect(offweekCount).toBe(countOffWeek(courses, 4, 18))

    const offNames = ['体育', '几何与代数', '大学英语']
    const onNames = ['工科数学分析', '高级语言程序设计', '线性代数', '晚自习']
    // 逐个定位每门课所在 slot 的 class，确认灰/不灰分组正确
    for (const [name, shouldBeOff] of [...offNames.map((n) => [n, true] as const), ...onNames.map((n) => [n, false] as const)]) {
      const i = html.indexOf(`>${name}<`)
      expect(i).toBeGreaterThan(0)
      const slotStart = html.lastIndexOf('class="slot ', i)
      const slotClass = html.slice(slotStart, html.indexOf('"', slotStart + 13))
      expect(slotClass.includes('offweek'), `${name} offweek 应为 ${shouldBeOff}`).toBe(shouldBeOff)
    }
  })

  it('灰显格子的 title 保留周次原文与「本周无课」提示（不隐藏信息）', () => {
    const html = render()
    expect(html).toContain('本周无课')
    expect(html).toContain('第01,03,05,07,09,11,13,15周 · 本周无课')
  })

  it('放大浮层与主表同一渲染源：除附加 class 与行高外 HTML 完全一致', () => {
    const main = renderToStaticMarkup(
      React.createElement(TimetableMatrix, { courses, periodTimes: REAL_7, week: 4, totalWeeks: 18, dates, todayColIndex: 2 })
    )
    const zoom = renderToStaticMarkup(
      React.createElement(TimetableMatrix, {
        courses,
        periodTimes: REAL_7,
        week: 4,
        totalWeeks: 18,
        dates,
        todayColIndex: 2,
        className: 'tt-zoom-grid'
      })
    )
    expect(zoom).toContain('tt-zoom-grid')
    // ★ 行高是刻意的差异：主网格 46px、放大浮层 66px（浮层要更大更易读）。
    //   所以只能归一化掉这一处再比 —— 原断言直接 toBe 会把行高也锁死成相等，
    //   属于把「实现细节」误当「契约」，一旦调行高就假红。
    const normalized = zoom
      .replace('tt-grid tt-zoom-grid', 'tt-grid')
      .replace('minmax(66px, auto)', 'minmax(46px, auto)')
    expect(normalized).toBe(main)
    // 反向钉住：行高差异确实来自 className，而非两处硬编码
    expect(main).toContain('minmax(46px, auto)')
    expect(zoom).toContain('minmax(66px, auto)')
  })

  it('periodTimes 只有 5 段时网格渲染 5 行（P0-②：行数跟随实际作息，不再抖成 7 行）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TimetableMatrix, { courses, periodTimes: REAL_7.slice(0, 5), week: 4, totalWeeks: 18, dates, todayColIndex: 2 })
    )
    const timeCells = html.match(/class="tt-time-cell"/g) ?? []
    expect(timeCells).toHaveLength(5)
  })
})

/* ============================================================ QA-E */
describe('QA-E · 校历锚点与第 N 周日期（终审 D）', () => {
  it('weekDateRange(2026-09-07, 4) = 2026-09-28 ~ 2026-10-04，dates[0] = 2026-09-28', () => {
    const r = weekDateRange('2026-09-07', 4, 18)
    expect(r.start).toBe('2026-09-28')
    expect(r.end).toBe('2026-10-04')
    expect(r.dates[0]).toBe('2026-09-28')
    expect(r.dates).toHaveLength(7)
    expect(r.dates[6]).toBe('2026-10-04')
    expect(r.week).toBe(4)
  })

  it('第 1 周周一 = 学期起始日 2026-09-07', () => {
    const r = weekDateRange('2026-09-07', 1, 18)
    expect(r.start).toBe('2026-09-07')
    expect(r.end).toBe('2026-09-13')
  })

  it('第 18 周 = 2027-01-04 ~ 2027-01-10（18 周学期末）', () => {
    const r = weekDateRange('2026-09-07', 18, 18)
    expect(r.start).toBe('2027-01-04')
    expect(r.end).toBe('2027-01-10')
  })

  it('周次越界自动夹取：0 → 第 1 周，99 → 第 18 周', () => {
    expect(weekDateRange('2026-09-07', 0, 18).start).toBe('2026-09-07')
    expect(weekDateRange('2026-09-07', 0, 18).week).toBe(1)
    expect(weekDateRange('2026-09-07', 99, 18).week).toBe(18)
    expect(weekDateRange('2026-09-07', 99, 18).start).toBe('2027-01-04')
    expect(clampTermWeek(0, 18)).toBe(1)
    expect(clampTermWeek(-5, 18)).toBe(1)
    expect(clampTermWeek(99, 18)).toBe(18)
    expect(clampTermWeek(Number.NaN, 18)).toBe(1)
  })

  it('学期起始非法 → 日期全为空串、不抛错（渲染层降级不显示日期）', () => {
    const r = weekDateRange('2026-13-45', 3, 18)
    expect(r.week).toBe(3)
    expect(r.start).toBe('')
    expect(r.end).toBe('')
    expect(r.dates).toEqual(['', '', '', '', '', '', ''])
    expect(formatMonthDay('')).toBe('')
  })

  it('formatMonthDay 输出 MM-DD', () => {
    expect(formatMonthDay('2026-09-28')).toBe('09-28')
    expect(formatMonthDay('2026-10-04')).toBe('10-04')
  })

  it('相邻周首尾相接（第 N 周周日 + 1 天 = 第 N+1 周周一）', () => {
    for (let w = 1; w < 18; w++) {
      const a = weekDateRange('2026-09-07', w, 18)
      const b = weekDateRange('2026-09-07', w + 1, 18)
      // 第 N 周周日 + 1 天应等于第 N+1 周周一
      const d = new Date(`${a.end}T00:00:00Z`)
      d.setUTCDate(d.getUTCDate() + 1)
      expect(d.toISOString().slice(0, 10)).toBe(b.start)
    }
  })
})

/* ============================================================ QA-F */
describe('QA-F · switchToNextUniversity 日作用域轮换（终审 C）', () => {
  beforeEach(() => {
    resetUniState()
  })

  it('连续切换按轮换池顺序逐所前进（4 次都不重复且严格 +1 步进）', async () => {
    const pool = rotationPool(lib.universities)
    expect(pool.length).toBeGreaterThan(1)
    const start = pickForDate('2026-09-30', pool)
    expect(start).toBeTruthy()
    const startIdx = pool.findIndex((u) => u.id === start!.id)

    const seen: string[] = []
    for (let k = 1; k <= 4; k++) {
      const t = await switchToNextUniversity(store, '2026-09-30')
      const expected = pool[(startIdx + k) % pool.length].id
      expect(t.university.id, `第 ${k} 次切换应到池内第 ${(startIdx + k) % pool.length} 所`).toBe(expected)
      seen.push(t.university.id)
    }
    expect(new Set(seen).size).toBe(4)
  })

  it('只写 dayPick，绝不写 pin（state.pin 保持全空且 isPinned=false）', async () => {
    const t = await switchToNextUniversity(store, '2026-09-30')
    const st = store.readUniversityState()
    expect(st.pin.universityId).toBeNull()
    expect(st.pin.duration).toBeNull()
    expect(st.pin.pinnedOn).toBeNull()
    expect(st.pin.expiresOn).toBeNull()
    expect(st.dayPick).toEqual({ date: '2026-09-30', universityId: t.university.id })
    expect(t.isPinned).toBe(false)
    expect(t.pinExpiresOn).toBeNull()
  })

  it('同日重启保持：重读 state 仍是 dayPick 那所', async () => {
    const t = await switchToNextUniversity(store, '2026-09-30')
    const again = await buildTodayUniversity(store, '2026-09-30')
    expect(again.university.id).toBe(t.university.id)
    expect(again.isPinned).toBe(false)
  })

  it('跨日回落：次日 = pickForDate(次日) 日期哈希结果，且过期 dayPick 被清空写回', async () => {
    await switchToNextUniversity(store, '2026-09-30')
    const pool = rotationPool(lib.universities)
    const tomorrow = await buildTodayUniversity(store, '2026-10-01')
    expect(tomorrow.university.id).toBe(pickForDate('2026-10-01', pool)!.id)
    expect(store.readUniversityState().dayPick).toBeNull()
    expect(tomorrow.isPinned).toBe(false)
  })

  it('切满一圈后回到起点（轮换池闭环）', async () => {
    const pool = rotationPool(lib.universities)
    const start = pickForDate('2026-09-30', pool)!
    const startIdx = pool.findIndex((u) => u.id === start.id)
    let last: string = start.id
    for (let k = 0; k < pool.length; k++) {
      const t = await switchToNextUniversity(store, '2026-09-30')
      last = t.university.id
    }
    expect(last).toBe(pool[startIdx].id)
  })
})

/* ============================================================ QA-G（DEFECT-1 复验） */
describe('QA-G · DEFECT-1 复验：pin 激活时切换院校必须当场生效', () => {
  beforeEach(() => {
    resetUniState()
  })

  it('pin 锁「池外」院校（sysu）→ 切换后立刻变池内首所，且 pin 四字段一字不动', async () => {
    const pool = rotationPool(lib.universities)
    expect(pool.some((u) => u.id === 'sysu')).toBe(false) // 确保 sysu 确在池外

    const pinWritten = pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    const before = await buildTodayUniversity(store, '2026-09-30')
    expect(before.university.id).toBe('sysu')
    expect(before.isPinned).toBe(true)

    const after = await switchToNextUniversity(store, '2026-09-30')
    // 原 DEFECT-1：此前返回 sysu（纹丝不动）；修复后应为轮换池首所
    expect(after.university.id).toBe(pool[0].id)
    expect(after.university.id).not.toBe('sysu')
    expect(after.isPinned).toBe(false)
    // 真实 pin 仍通过 pinnedUniversityId 如实回显（设置页据此显示「已锁定」）
    expect(after.pinnedUniversityId).toBe('sysu')

    const st = store.readUniversityState()
    expect(st.pin).toEqual(pinWritten)
    expect(st.dayPick).toEqual({ date: '2026-09-30', universityId: pool[0].id })
  })

  it('pin 锁「池内」院校 → 切换后为池中它的下一所（(idx+1)%len）', async () => {
    const pool = rotationPool(lib.universities)
    const target = pool[0].id
    pinUniversity(store, target, '1w', '2026-09-30')

    const after = await switchToNextUniversity(store, '2026-09-30')
    expect(after.university.id).toBe(pool[1].id)
    expect(after.isPinned).toBe(false)
    expect(after.pinnedUniversityId).toBe(target)
    expect(store.readUniversityState().dayPick).toEqual({ date: '2026-09-30', universityId: pool[1].id })
  })

  it('跨日后 dayPick 失效 → 回落到 pin（仍锁定），且 dayPick 被清理为 null', async () => {
    pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    await switchToNextUniversity(store, '2026-09-30')
    expect((await buildTodayUniversity(store, '2026-09-30')).university.id).not.toBe('sysu')

    const tomorrow = await buildTodayUniversity(store, '2026-10-01')
    expect(tomorrow.university.id).toBe('sysu')
    expect(tomorrow.isPinned).toBe(true)
    expect(store.readUniversityState().dayPick).toBeNull()
  })

  it('无 pin 时回归：切换仍是纯 dayPick 语义（不写 pin、isPinned 恒 false）', async () => {
    const t = await switchToNextUniversity(store, '2026-09-30')
    expect(t.isPinned).toBe(false)
    expect(t.pinnedUniversityId).toBeNull()
    expect(t.pinExpiresOn).toBeNull()
    expect(store.readUniversityState().pin.universityId).toBeNull()
  })

  it('【cosmetic 缺口已修复】dayPick 盖住 pin 的当天：到期日改由 pinnedExpiresOn 如实回显', async () => {
    const pool = rotationPool(lib.universities)
    pinUniversity(store, pool[0].id, '1w', '2026-09-30')
    const after = await switchToNextUniversity(store, '2026-09-30')
    expect(after.isPinned).toBe(false)
    expect(after.pinnedUniversityId).toBe(pool[0].id)
    // 与 isPinned 绑定的旧字段仍为 null（既有契约不动，老用例无感）
    expect(after.pinExpiresOn).toBeNull()
    // 真实 pin 的到期日通过解耦字段回显（1w → 2026-10-07），设置页不再误显示「永久锁定」
    expect(after.pinnedExpiresOn).toBe('2026-10-07')
    // pin 本身与到期回落不受 dayPick 影响
    expect(store.readUniversityState().pin?.universityId).toBe(pool[0].id)
    expect(store.readUniversityState().pin?.duration).toBe('1w')
  })

  it('无 pin（或 forever）时 pinnedExpiresOn 为 null，不与 isPinned 冲突', async () => {
    pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.isPinned).toBe(true)
    expect(t.pinnedUniversityId).toBe('sysu')
    expect(t.pinExpiresOn).toBeNull()
    expect(t.pinnedExpiresOn).toBeNull()
  })

  it('resolveCurrentUniversity 三态 source 判定正确（dayPick > pin > rotation）', () => {
    const pool = rotationPool(lib.universities)
    const all = lib.universities
    const base = {
      version: 1,
      photos: [],
      lastPhotoAttemptOn: {},
      photoIndex: {},
      lastLibraryUpdatedAt: null,
      lastQsRefreshedYear: null,
      qsRefreshDue: false
    }
    const pinned = {
      ...base,
      pin: { universityId: 'sysu', duration: 'forever' as const, pinnedOn: '2026-09-30', expiresOn: null },
      dayPick: null
    }
    expect(resolveCurrentUniversity(pinned, all, pool, '2026-09-30').source).toBe('pin')

    const picked = { ...pinned, dayPick: { date: '2026-09-30', universityId: pool[0].id } }
    expect(resolveCurrentUniversity(picked, all, pool, '2026-09-30').source).toBe('dayPick')

    const rotated = { ...base, pin: { universityId: null, duration: null, pinnedOn: null, expiresOn: null }, dayPick: null }
    expect(resolveCurrentUniversity(rotated, all, pool, '2026-09-30').source).toBe('rotation')
  })
})

/* ============================================================ QA-H（DEFECT-2 复验） */
describe('QA-H · DEFECT-2 复验：periodTimes 脏元素不再白屏', () => {
  it('rowIndexForCourse 遇到 [null × 7] 不抛错，返回合法行索引', () => {
    const dirty = [null, null, null, null, null, null, null] as unknown as PeriodMapping[]
    const c = course({ courseName: '脏配置', startTime: '08:00', endTime: '09:50' })
    let idx = -1
    expect(() => {
      idx = rowIndexForCourse(c, dirty)
    }).not.toThrow()
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(7)
  })

  it('rowIndexForCourse 遇到 null 与有效段交错，仍能命中有效段所在行', () => {
    const dirty = [null, REAL_7[1], null, null, null, null, null] as unknown as PeriodMapping[]
    const c = course({ courseName: '混合脏', startTime: '10:10', endTime: '12:00' })
    expect(() => rowIndexForCourse(c, dirty)).not.toThrow()
    expect(rowIndexForCourse(c, dirty)).toBe(1)
  })

  it('readSettings 吃到 [null × 7] → 整体回落默认 7 段，Settings 仍恰好 6 字段', () => {
    store.writeSettings({
      ...DEFAULT_SETTINGS,
      periodTimes: [null, null, null, null, null, null, null] as unknown as PeriodMapping[]
    })
    const s = store.readSettings()
    expect(s.periodTimes).toHaveLength(7)
    expect(s.periodTimes).toEqual(DEFAULT_PERIOD_TIMES)
    // 硬约束 C1：字段集恒为 6
    expect(Object.keys(s).sort()).toEqual(
      ['periodTimes', 'remindAdvanceMinutes', 'soundEnabled', 'soundId', 'theme', 'trayEnabled'].sort()
    )
  })

  it('readSettings 吃到「7 段但缺 start/end」→ 同样回落到默认 7 段', () => {
    store.writeSettings({
      ...DEFAULT_SETTINGS,
      periodTimes: [
        { periods: [1, 2], start: '08:00', end: '09:50' },
        { periods: [3, 4] },
        { periods: [5, 6], start: '12:10', end: '14:00' },
        { periods: [7, 8], start: '14:10', end: '16:00' },
        { periods: [9, 10], start: '16:20', end: '18:10' },
        { periods: [11, 12], start: '19:00', end: '20:50' },
        { periods: [13, 14], start: '21:00', end: '21:50' }
      ] as unknown as PeriodMapping[]
    })
    expect(store.readSettings().periodTimes).toEqual(DEFAULT_PERIOD_TIMES)
  })

  it('合法自定义 7 段不被误伤（仍原样保留）', () => {
    const custom: PeriodMapping[] = [
      { periods: [1, 2], start: '07:30', end: '09:10' },
      { periods: [3, 4], start: '09:30', end: '11:10' },
      { periods: [5, 6], start: '11:20', end: '13:00' },
      { periods: [7, 8], start: '14:00', end: '15:40' },
      { periods: [9, 10], start: '16:00', end: '17:40' },
      { periods: [11, 12], start: '18:30', end: '20:10' },
      { periods: [13, 14], start: '20:20', end: '21:10' }
    ]
    store.writeSettings({ ...DEFAULT_SETTINGS, periodTimes: custom })
    expect(store.readSettings().periodTimes).toEqual(custom)
  })
})
