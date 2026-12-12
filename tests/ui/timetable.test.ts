/**
 * V3.2 终审版 · 课表 / 周次 / 日期 纯函数契约
 *
 * 覆盖终审四条决策的可测部分：
 *   A. 作息 7 行（buildRows 恒 7 行 · rowIndexForCourse 四级匹配）
 *   B. 非本周灰显（resolveWeekSet 精确解析单双周 / 枚举；空值视为每周都上）
 *   D. 校历锚点 2026-09-07（weekDateRange 第 N 周周一 = 起始 + (N-1)*7）
 *   C. 院校切换不写 pin（normalizeDayPick 日作用域语义）
 *
 * 硬约束 C2/C3：周次解释只在渲染层现算，绝不写回 CourseEntry。
 */
import { describe, expect, it } from 'vitest'
import type { CourseEntry, PeriodMapping } from '../../src/types'
import {
  MAX_PERIOD_NUMBER,
  TIMETABLE_ROW_COUNT,
  buildRows,
  rowIndexForCourse,
  slotTierClass
} from '../../src/lib/timetableRows'
import {
  DEFAULT_TERM_START,
  clampTermWeek,
  formatMonthDay,
  resolveWeekSet,
  weekDateRange,
  weekInSet
} from '../../src/lib/termWeek'
import { DEFAULT_PERIOD_TIMES, normalizeDayPick } from '../../electron/store'

/** 终审确认的 7 大节（与 electron/store.ts DEFAULT_PERIOD_TIMES 同源） */
const PERIODS: PeriodMapping[] = [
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
    id: `c-${patch.courseName}`,
    weekday: 1,
    startTime: '08:00',
    endTime: '09:50',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...patch
  }
}

describe('终审 A · 作息 7 行', () => {
  it('TIMETABLE_ROW_COUNT = 7，节次上限 = 14', () => {
    expect(TIMETABLE_ROW_COUNT).toBe(7)
    expect(MAX_PERIOD_NUMBER).toBe(14)
  })

  it('buildRows 恒产出 7 行（periodTimes 充足时标签为连续小节）', () => {
    const rows = buildRows(PERIODS)
    expect(rows).toHaveLength(7)
    expect(rows.map((r) => r.label)).toEqual(['1-2', '3-4', '5-6', '7-8', '9-10', '11-12', '13-14'])
    expect(rows[0]).toEqual({ label: '1-2', start: '08:00', end: '09:50' })
    expect(rows[6]).toEqual({ label: '13-14', start: '21:00', end: '21:50' })
  })

  it('buildRows 行数 = periodTimes 实际段数（P0-② 动态，不再锁 7 行）', () => {
    expect(buildRows([])).toHaveLength(0)
    expect(buildRows(PERIODS.slice(0, 5))).toHaveLength(5)
    expect(buildRows(PERIODS.slice(0, 5)).map((r) => r.label)).toEqual(['1-2', '3-4', '5-6', '7-8', '9-10'])
    expect(buildRows(PERIODS)).toHaveLength(7)
  })

  it('P0-② 8 段作息：buildRows 产出 8 行、rowIndexForCourse 命中第 8 行（periods 15-16）', () => {
    const eight: PeriodMapping[] = [
      ...PERIODS,
      // ★ 必须标PeriodMapping：否则字面量里的 [15, 16] 被推断成 number[]，赋不进 [number, number] 元组
      { periods: [15, 16], start: '22:00', end: '23:50' } satisfies PeriodMapping
    ]
    expect(buildRows(eight)).toHaveLength(8)
    // 第 8 行标签
    expect(buildRows(eight)[7]).toEqual({ label: '15-16', start: '22:00', end: '23:50' })
    // periodRaw「第15-16节」命中行 7
    expect(rowIndexForCourse(course({ courseName: '晚课', periodRaw: '第15-16节' }), eight)).toBe(7)
    // 时间匹配命中第 8 行
    expect(rowIndexForCourse(course({ courseName: '晚课2', startTime: '22:00', endTime: '23:50' }), eight)).toBe(7)
  })

  it('store 默认作息与渲染层兜底同为 7 段（一次性值迁移的迁移目标）', () => {
    expect(DEFAULT_PERIOD_TIMES).toHaveLength(7)
    expect(DEFAULT_PERIOD_TIMES[6]).toEqual({ periods: [13, 14], start: '21:00', end: '21:50' })
  })

  it('rowIndexForCourse ① periodRaw 前导节次', () => {
    expect(rowIndexForCourse(course({ courseName: 'A', periodRaw: '第1-2节' }), PERIODS)).toBe(0)
    expect(rowIndexForCourse(course({ courseName: 'B', periodRaw: '第5-6节' }), PERIODS)).toBe(2)
    expect(rowIndexForCourse(course({ courseName: 'C', periodRaw: '第13-14节' }), PERIODS)).toBe(6)
  })

  it('rowIndexForCourse ② 起止时间精确相等', () => {
    const rows = [
      { start: '08:00', end: '09:50' },
      { start: '10:10', end: '12:00' },
      { start: '12:10', end: '14:00' },
      { start: '14:10', end: '16:00' },
      { start: '16:20', end: '18:10' },
      { start: '19:00', end: '20:50' },
      { start: '21:00', end: '21:50' }
    ]
    rows.forEach((r, i) => {
      expect(rowIndexForCourse(course({ courseName: `E${i}`, startTime: r.start, endTime: r.end }), PERIODS)).toBe(i)
    })
  })

  it('rowIndexForCourse ③ 区间包含（±10 分钟容错，兜住旧 5 段作息 14:00-15:50）', () => {
    // 旧作息第 4 大节 14:00-15:50 落在终审第④节 14:10-16:00 的容错区间内
    expect(rowIndexForCourse(course({ courseName: '旧第4节', startTime: '14:00', endTime: '15:50' }), PERIODS)).toBe(3)
    expect(rowIndexForCourse(course({ courseName: '旧第5节', startTime: '16:00', endTime: '17:50' }), PERIODS)).toBe(4)
    expect(rowIndexForCourse(course({ courseName: '午间', startTime: '12:10', endTime: '14:00' }), PERIODS)).toBe(2)
    expect(rowIndexForCourse(course({ courseName: '晚间', startTime: '19:00', endTime: '20:50' }), PERIODS)).toBe(5)
  })

  it('rowIndexForCourse ④ 兜底：起始时间最接近的大节（绝不无脑 return 0）', () => {
    // 23:30 不属于任何大节 → 落在离 21:00 最近的第⑦节
    expect(rowIndexForCourse(course({ courseName: '深夜', startTime: '23:30', endTime: '23:50' }), PERIODS)).toBe(6)
    // 09:55 落在第①节（08:00）与第②节（10:10）之间 → 更接近第②节
    expect(rowIndexForCourse(course({ courseName: '课间', startTime: '09:55', endTime: '10:05' }), PERIODS)).toBe(1)
  })

  it('rowIndexForCourse 越界节次被夹到最后一行，不产生 undefined 行', () => {
    const idx = rowIndexForCourse(course({ courseName: '越界', periodRaw: '第99节' }), PERIODS)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(TIMETABLE_ROW_COUNT)
  })

  it('slotTierClass 只产出 a/b/c 且同源课程恒定同档', () => {
    for (const name of ['工科数学分析 (A)Ⅰ', '体育 1', '高级语言程序设计', '几何与代数(B)']) {
      expect(['a', 'b', 'c']).toContain(slotTierClass(name))
      expect(slotTierClass(name)).toBe(slotTierClass(name))
    }
  })
})

describe('终审 B · 周次精确解析（灰显判定）', () => {
  it('连续区间', () => {
    expect(resolveWeekSet('第01-16周', 18)).toEqual({ kind: 'range', start: 1, end: 16 })
    expect(resolveWeekSet('第09-16周', 18)).toEqual({ kind: 'range', start: 9, end: 16 })
    expect(weekInSet(4, resolveWeekSet('第09-16周', 18))).toBe(false) // 第 4 周 → 灰显
    expect(weekInSet(9, resolveWeekSet('第09-16周', 18))).toBe(true)
  })

  it('单周 = 奇数周（第01-15周(单) 在第 4 周灰显）', () => {
    const r = resolveWeekSet('第01-15周(单)', 18)
    expect(r).toEqual({ kind: 'range', start: 1, end: 15, step: 1 })
    expect(weekInSet(1, r)).toBe(true)
    expect(weekInSet(3, r)).toBe(true)
    expect(weekInSet(4, r)).toBe(false) // 偶数周 → 本周不上
    expect(weekInSet(16, r)).toBe(false) // 越界
  })

  it('双周 = 偶数周', () => {
    const r = resolveWeekSet('双周', 18)
    expect(r).toEqual({ kind: 'range', start: 1, end: 18, step: 2 })
    expect(weekInSet(2, r)).toBe(true)
    expect(weekInSet(3, r)).toBe(false)
    expect(weekInSet(4, r)).toBe(true)
  })

  it('离散枚举（教务「第01,03,05…周」）', () => {
    const r = resolveWeekSet('第01,03,05,07,09,11,13,15周', 18)
    expect(r).toEqual({ kind: 'set', weeks: [1, 3, 5, 7, 9, 11, 13, 15] })
    expect(weekInSet(3, r)).toBe(true)
    expect(weekInSet(4, r)).toBe(false)
  })

  it('单个周次数字', () => {
    const r = resolveWeekSet('3', 18)
    expect(r).toEqual({ kind: 'range', start: 3, end: 3 })
    expect(weekInSet(3, r)).toBe(true)
    expect(weekInSet(4, r)).toBe(false)
  })

  it('空值 / 无法解析 → unknown → 一律视为每周都上（不灰显）', () => {
    expect(resolveWeekSet(undefined, 18)).toEqual({ kind: 'unknown' })
    expect(resolveWeekSet('', 18)).toEqual({ kind: 'unknown' })
    expect(resolveWeekSet(null, 18)).toEqual({ kind: 'unknown' })
    expect(resolveWeekSet('待教务排课', 18)).toEqual({ kind: 'unknown' })
    expect(weekInSet(4, { kind: 'unknown' })).toBe(true)
    expect(weekInSet(18, { kind: 'unknown' })).toBe(true)
  })

  it('硬约束 C2/C3：解析不写回 CourseEntry，也不产生 weeks 字段', () => {
    const c = course({ courseName: '单周课', weeksRaw: '第01-15周(单)' })
    const before = JSON.stringify(c)
    resolveWeekSet(c.weeksRaw, 18)
    weekInSet(4, resolveWeekSet(c.weeksRaw, 18))
    expect(JSON.stringify(c)).toBe(before)
    expect(Object.keys(c)).not.toContain('weeks')
  })
})

describe('终审 D · 校历锚点与第 N 周日期', () => {
  it('锚点：第 1 周周一 = 学期起始日 2026-09-07', () => {
    expect(DEFAULT_TERM_START).toBe('2026-09-07')
    const r = weekDateRange(DEFAULT_TERM_START, 1, 18)
    expect(r.start).toBe('2026-09-07')
    expect(r.end).toBe('2026-09-13')
    expect(r.dates).toHaveLength(7)
  })

  it('第 4 周 = 2026-09-28 ~ 2026-10-04（逐日 7 天，周一在首）', () => {
    const r = weekDateRange(DEFAULT_TERM_START, 4, 18)
    expect(r.start).toBe('2026-09-28')
    expect(r.end).toBe('2026-10-04')
    expect(r.dates).toEqual([
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
      '2026-10-04'
    ])
  })

  it('第 18 周为学期最后一周', () => {
    const r = weekDateRange(DEFAULT_TERM_START, 18, 18)
    expect(r.start).toBe('2027-01-04')
    expect(r.end).toBe('2027-01-10')
  })

  it('周次越界被夹到 [1, 总周数]', () => {
    expect(clampTermWeek(0, 18)).toBe(1)
    expect(clampTermWeek(-3, 18)).toBe(1)
    expect(clampTermWeek(99, 18)).toBe(18)
    expect(clampTermWeek(Number.NaN, 18)).toBe(1)
    expect(weekDateRange(DEFAULT_TERM_START, 0, 18).start).toBe('2026-09-07')
    expect(weekDateRange(DEFAULT_TERM_START, 99, 18).week).toBe(18)
  })

  it('学期起始非法时不崩：日期全为空串，渲染层降级不显示', () => {
    const r = weekDateRange('not-a-date', 3, 18)
    expect(r.week).toBe(3)
    expect(r.dates).toEqual(['', '', '', '', '', '', ''])
    expect(formatMonthDay('')).toBe('')
  })

  it('formatMonthDay 输出 MM-DD', () => {
    expect(formatMonthDay('2026-09-28')).toBe('09-28')
    expect(formatMonthDay('2026-10-04')).toBe('10-04')
  })
})

describe('终审 C · 院校切换为日作用域（不写 pin）', () => {
  it('当日有效', () => {
    expect(normalizeDayPick({ date: '2026-09-30', universityId: 'sjtu' }, '2026-09-30')).toEqual({
      date: '2026-09-30',
      universityId: 'sjtu'
    })
  })

  it('跨日即失效（次日自然恢复日期哈希轮换）', () => {
    expect(normalizeDayPick({ date: '2026-09-30', universityId: 'sjtu' }, '2026-10-01')).toBeNull()
  })

  it('脏数据 / 缺字段一律 null', () => {
    expect(normalizeDayPick(null, '2026-09-30')).toBeNull()
    expect(normalizeDayPick(undefined, '2026-09-30')).toBeNull()
    expect(normalizeDayPick({ date: '2026/09/30', universityId: 'sjtu' }, '2026-09-30')).toBeNull()
    expect(normalizeDayPick({ date: '2026-09-30', universityId: '' }, '2026-09-30')).toBeNull()
  })

  it('不传 today 时只做结构校验（落盘归一化用）', () => {
    expect(normalizeDayPick({ date: '2026-09-30', universityId: 'sjtu' })).toEqual({
      date: '2026-09-30',
      universityId: 'sjtu'
    })
  })
})
