/**
 * QA 补充测试：课表结构化解析边界（任务 #3，独立于工程师用例）
 * 覆盖：不规则表格（行缺列）、无节次列 grid、垂直合并到底行、含"（单周）/（双周）"原文单元格、
 *       表头不在首行、list 节次纯数字、仅表头无数据、退化输入（[[]]）、单空格单元格
 */
import { describe, expect, it } from 'vitest'
import { parseCourseTable, splitCell } from '../../electron/courseTableParser'
import type { PeriodMapping } from '../../src/types'

const PERIOD_TIMES: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:00', end: '11:50' },
  { periods: [5, 6], start: '14:00', end: '15:50' },
  { periods: [7, 8], start: '16:00', end: '17:50' },
  { periods: [9, 10], start: '19:00', end: '20:50' }
]

describe('QA-不规则表格', () => {
  it('数据行比表头短（尾部缺列）→ 不崩溃，已有单元格照常解析', () => {
    const rows: string[][] = [
      ['节次', '周一', '周二', '周三', '周四', '周五'],
      ['第1-2节\n08:00-09:50', '高等数学\n思源302\n张老师', '线性代数\n思源108'], // 缺 3 列
      ['第3-4节', '大学英语\n思西104\n王老师'] // 更短
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '缺列.xlsx')
    expect(r.layout).toBe('grid')
    expect(r.entries.some((e) => e.courseName === '高等数学' && e.weekday === 1)).toBe(true)
    expect(r.entries.some((e) => e.courseName === '线性代数' && e.weekday === 2)).toBe(true)
    const eng = r.entries.find((e) => e.courseName === '大学英语')
    expect(eng?.startTime).toBe('10:00') // 第3-4节映射
    expect(eng?.endTime).toBe('11:50')
  })

  it('grid 表头无节次列（首列即周一）→ 条目缺起止时间并给出 warning，不崩溃', () => {
    const rows: string[][] = [
      ['周一', '周二', '周三', '周四', '周五'],
      ['高等数学\n思源302', '线性代数\n思源108', '', '', '']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '无节次列.xlsx')
    expect(r.layout).toBe('grid')
    expect(r.entries.length).toBeGreaterThanOrEqual(1)
    expect(r.warnings.some((w) => w.includes('缺起止时间'))).toBe(true)
  })

  it('仅表头无数据行 → entries 为空 + "未解析出任何课程条目" warning', () => {
    const r = parseCourseTable([['节次', '周一', '周二', '周三', '周四', '周五']], PERIOD_TIMES, '仅表头.xlsx')
    expect(r.layout).toBe('grid')
    expect(r.entries).toHaveLength(0)
    expect(r.warnings.some((w) => w.includes('未解析出任何课程条目'))).toBe(true)
  })

  it('退化输入 [[]]（单个空行）→ layout=unknown + 未识别表头 warning', () => {
    const r = parseCourseTable([[]], PERIOD_TIMES, '退化.xlsx')
    expect(r.layout).toBe('unknown')
    expect(r.entries).toHaveLength(0)
    expect(r.warnings.some((w) => w.includes('未识别到课表表头'))).toBe(true)
  })
})

describe('QA-垂直合并到底行', () => {
  it('首列从中间行一直空到最后一行 → 末行仍继承节次与时间', () => {
    const rows: string[][] = [
      ['', '周一', '周二', '周三', '周四', '周五'],
      ['第1-2节', '高等数学\n思源302\n张老师', '', '', '', ''],
      ['', '', '线性代数\n思源108\n李老师', '', '', ''],
      ['', '', '', '数据结构\n思西201\n赵老师', '', ''] // 末行，首列仍空
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '合并到底.xlsx')
    const ds = r.entries.find((e) => e.courseName === '数据结构')
    expect(ds).toBeDefined()
    expect(ds?.weekday).toBe(3)
    expect(ds?.startTime).toBe('08:00') // 继承第1-2节
    expect(ds?.endTime).toBe('09:50')
    expect(ds?.periodRaw).toContain('第1-2节')
  })
})

describe('QA-含单双周原文的单元格', () => {
  it('grid 单元格"大学英语（单周）"→ courseName 剔除括号，weeksRaw 存档', () => {
    const rows: string[][] = [
      ['节次', '周一', '周二', '周三', '周四', '周五'],
      ['第3-4节', '大学英语（单周）\n思源206\n王老师', '', '', '', '']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '单周.xlsx')
    const eng = r.entries.find((e) => e.weekday === 1)
    expect(eng?.courseName).toBe('大学英语')
    expect(eng?.weeksRaw).toContain('单周')
    expect(eng?.location).toBe('思源206')
    expect(eng?.teacher).toBe('王老师')
  })

  it('splitCell 直测：（双周）括号周次剔除并归档', () => {
    const parts = splitCell('高等数学（双周）\n思源302\n张老师')
    expect(parts.courseName).toBe('高等数学')
    expect(parts.weeksRaw).toContain('双周')
  })

  it('splitCell 直测：单空格分隔的单元格（课程名 教室）→ 课程名与教室均识别', () => {
    const parts = splitCell('高等数学 思源302')
    expect(parts.courseName).toContain('高等数学')
    expect(parts.location).toBe('思源302')
  })
})

describe('QA-表头探测位置', () => {
  it('前两行为标题文字、表头在第 3 行 → 仍识别为 grid', () => {
    const rows: string[][] = [
      ['2026-2027 秋季学期课表'],
      ['詹天佑学院 信息类'],
      ['节次', '周一', '周二', '周三', '周四', '周五'],
      ['第1-2节', '高等数学\n思源302\n张老师', '', '', '', '']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '带标题.xlsx')
    expect(r.layout).toBe('grid')
    expect(r.entries.some((e) => e.courseName === '高等数学' && e.weekday === 1)).toBe(true)
  })
})

describe('QA-list 布局边界', () => {
  it('节次列为纯数字（"3"）→ 映射为所在区间时间', () => {
    const rows: string[][] = [
      ['星期', '节次', '课程', '教室', '教师'],
      ['周二', '3', '大学英语', '思西104', '王老师']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '纯数字节次.xlsx')
    expect(r.layout).toBe('list')
    expect(r.entries).toHaveLength(1)
    expect(r.entries[0].periodRaw).toBe('第3节')
    expect(r.entries[0].startTime).toBe('10:00')
    expect(r.entries[0].endTime).toBe('11:50')
  })

  it('时间段列明文时间优先于节次映射', () => {
    const rows: string[][] = [
      ['星期', '节次', '时间', '课程', '教室'],
      ['周四', '第1-2节', '08:30-10:00', '大学物理', '东区101']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '明文优先.xlsx')
    expect(r.entries[0].startTime).toBe('08:30')
    expect(r.entries[0].endTime).toBe('10:00')
  })

  it('星期列无法解析的行 → 跳过并 warning', () => {
    const rows: string[][] = [
      ['星期', '节次', '课程'],
      ['周八', '第1-2节', '高等数学']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '坏星期.xlsx')
    expect(r.entries).toHaveLength(0)
    expect(r.warnings.some((w) => w.includes('无法解析'))).toBe(true)
  })
})
