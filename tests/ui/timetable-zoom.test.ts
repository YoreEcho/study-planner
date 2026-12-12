/**
 * V3 T05 课表放大浮层 · 周次过滤（§(d) D-2）
 *
 * 直接用真实纯函数（src/lib/termWeek.ts）验证组件内同款过滤表达式：
 *   courses.filter(c => weekInRange(week, resolveWeekRange(c.weeksRaw, totalWeeks)))
 *
 * 硬约束 C2：周次解释**只在渲染层现算**，绝不写回 CourseEntry —— 最后一例专门守卫这点。
 */
import { describe, expect, it } from 'vitest'
import { resolveWeekRange, weekInRange } from '../../src/lib/termWeek'
import type { CourseEntry } from '../../src/types'

const TOTAL = 18

/** 便于断言的精简课程样本（只看 courseName / weeksRaw） */
interface MiniCourse {
  id: string
  courseName: string
  weeksRaw?: string
}

const courses: MiniCourse[] = [
  { id: '1', courseName: '高等数学 A' }, // 无 weeksRaw → 全学期
  { id: '2', courseName: '线性代数', weeksRaw: '1-8周' },
  { id: '3', courseName: '大学物理 B', weeksRaw: '9-16周' },
  { id: '4', courseName: '军事理论', weeksRaw: '3' }, // 单周数字 → 3..3
  { id: '5', courseName: '英语听力', weeksRaw: '单周' }, // unsupported → 全学期
  { id: '6', courseName: '体育（篮球）', weeksRaw: '1,3,5,7,9周' } // 枚举 → unsupported
]

/** 组件内实际使用的过滤表达式（此处用 MiniCourse 以缩小断言噪音） */
const filterForWeek = (w: number): string[] =>
  courses
    .filter((c) => weekInRange(w, resolveWeekRange(c.weeksRaw, TOTAL)))
    .map((c) => c.courseName)

describe('T05 周次过滤 · 连续范围', () => {
  it('第 1 周：1-8 起始周命中，9-16 未开始', () => {
    expect(filterForWeek(1)).toEqual(['高等数学 A', '线性代数', '英语听力', '体育（篮球）'])
  })

  it('第 8 周：1-8 末边仍命中', () => {
    const got = filterForWeek(8)
    expect(got).toContain('线性代数')
    expect(got).not.toContain('大学物理 B')
  })

  it('第 9 周：9-16 起始周生效，1-8 退场', () => {
    const got = filterForWeek(9)
    expect(got).toContain('大学物理 B')
    expect(got).not.toContain('线性代数')
  })

  it('第 16 周：9-16 末边仍命中', () => {
    expect(filterForWeek(16)).toContain('大学物理 B')
  })

  it('第 17 周：两个连续范围均过期', () => {
    const got = filterForWeek(17)
    expect(got).not.toContain('线性代数')
    expect(got).not.toContain('大学物理 B')
  })
})

describe('T05 周次过滤 · 单周数字 / unsupported', () => {
  it("单周数字 '3' 仅在第 3 周命中", () => {
    expect(filterForWeek(3)).toContain('军事理论')
    expect(filterForWeek(2)).not.toContain('军事理论')
    expect(filterForWeek(4)).not.toContain('军事理论')
  })

  it('无 weeksRaw → 全学期可见', () => {
    expect(filterForWeek(1)).toContain('高等数学 A')
    expect(filterForWeek(18)).toContain('高等数学 A')
  })

  it('unsupported（单周 / 枚举）一律视为全学期包含', () => {
    expect(filterForWeek(1)).toContain('英语听力')
    expect(filterForWeek(18)).toContain('英语听力')
    expect(filterForWeek(18)).toContain('体育（篮球）')
  })
})

describe('T05 周次过滤 · 边界与不变量', () => {
  it('越界周次（0 / 99）不崩：连续范围课程退场，unsupported 课程仍在', () => {
    // 注意：真实语义下「无 weeksRaw」= 1..totalWeeks 闭区间，
    // 故 week=0 / 99 落在区间外 → 该课也退场；只有 unsupported（单周/枚举）恒为「全学期包含」。
    expect(filterForWeek(0)).toEqual(['英语听力', '体育（篮球）'])
    expect(filterForWeek(99)).toEqual(['英语听力', '体育（篮球）'])
  })

  it('硬约束 C2：过滤不修改原 course 对象（解释只发生在渲染层）', () => {
    const before = JSON.stringify(courses)
    filterForWeek(9)
    filterForWeek(1)
    expect(JSON.stringify(courses)).toBe(before)
  })

  it('maxWeek 作为 totalWeeks 传入时，空 weeksRaw 的 end 跟随学期周数', () => {
    expect(resolveWeekRange(undefined, 20).end).toBe(20)
    expect(resolveWeekRange(undefined, TOTAL).end).toBe(TOTAL)
  })
})

describe('T05 周次过滤 · 与真实 CourseEntry 结构兼容', () => {
  const realCourse: CourseEntry = {
    id: 'c1',
    weekday: 1,
    periodRaw: '第1-2节',
    startTime: '08:00',
    endTime: '09:50',
    courseName: '高等数学 A',
    location: '思源 302',
    teacher: '张老师',
    weeksRaw: '1-16周',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z'
  }

  it('CourseEntry 只需 weeksRaw 即可完成周次过滤（无 weeks 数组新字段）', () => {
    const inWeek = (w: number): boolean => weekInRange(w, resolveWeekRange(realCourse.weeksRaw, TOTAL))
    expect(inWeek(1)).toBe(true)
    expect(inWeek(16)).toBe(true)
    expect(inWeek(17)).toBe(false)
    // 过滤结果不产生新字段
    expect(Object.keys(realCourse)).not.toContain('weeks')
  })
})
