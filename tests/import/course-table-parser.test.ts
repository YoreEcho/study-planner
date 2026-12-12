/**
 * 课表解析器单测（架构 T08 验收）
 * 覆盖：教务网格（含垂直合并单元格 / 多行单元格 / 1-16周）/ 列表模板 / 单元格拆解 / 无表头降级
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

/** 教务系统风格网格：行=节次（首列），列=星期（表头行） */
const GRID_ROWS: string[][] = [
  ['节次', '周一', '周二', '周三', '周四', '周五'],
  ['第1-2节\n08:00-09:50', '高等数学\n思源302\n张老师', '线性代数\n思源108\n李老师', '高等数学\n思源302\n张老师', '大学英语\n思源206\n王老师', '数据结构\n思西201\n赵老师'],
  ['第3-4节\n10:00-11:50', '', '', '', '', ''],
  ['第5-6节\n14:00-15:50', '大学物理\n东区101\n刘老师', '', '数据结构实验\nXG402\n赵老师', '', ''],
  ['第7-8节', '', '体育\n东操场', '', '', ''] // 无明文时间 → 节次映射补全
]

/** 垂直合并单元格：首列为空 → 继承上一非空行节次 */
const MERGED_ROWS: string[][] = [
  ['', '周一', '周二', '周三', '周四', '周五'],
  ['第1-2节', '高等数学(1-16周)\n思源302\n张老师', '', '', '', ''],
  ['', '', '线性代数\n思源108\n李老师', '', '', ''], // 首列空 → 继承第1-2节
  ['第3-4节', '', '', '', '大学英语\n思西104\n王老师', '']
]

/** 普通列表模板：表头字段（星期/节次/课程/教室/教师/周次） */
const LIST_ROWS: string[][] = [
  ['星期', '节次', '课程', '教室', '教师', '周次'],
  ['周一', '第1-2节', '高等数学', '思源302', '张老师', '1-16周'],
  ['周一', '第3-4节', '线性代数', '思源108', '李老师', ''],
  ['周三', '第5-6节', '数据结构', '思西201', '赵老师', '1-8周'],
  ['周五', '第9-10节', '程序设计基础', 'XG402', '钱老师', '']
]

describe('splitCell（单元格拆解）', () => {
  it('三行信息：课程/教室/教师', () => {
    const parts = splitCell('高等数学\n思源302\n张老师')
    expect(parts.courseName).toBe('高等数学')
    expect(parts.location).toBe('思源302')
    expect(parts.teacher).toBe('张老师')
  })

  it('括号内周次剔除并归档 weeksRaw', () => {
    const parts = splitCell('高等数学(1-16周)\n思源302\n张老师')
    expect(parts.courseName).toBe('高等数学')
    expect(parts.weeksRaw).toBe('1-16周')
    expect(parts.location).toBe('思源302')
  })

  it('分号分段：高等数学；思西104；王老师', () => {
    const parts = splitCell('高等数学；思西104；王老师')
    expect(parts.courseName).toBe('高等数学')
    expect(parts.location).toBe('思西104')
    expect(parts.teacher).toBe('王老师')
  })

  it('单双周：单周字样归档', () => {
    const parts = splitCell('大学英语\n思源206\n王老师\n单周')
    expect(parts.weeksRaw).toContain('单周')
  })

  it('纯数字/符号空壳：courseName 为空', () => {
    const parts = splitCell('202')
    expect(parts.courseName).toBe('')
  })

  it('教师为"教授/讲师"称谓', () => {
    const parts = splitCell('高等数学\n思源302\n刘教授')
    expect(parts.teacher).toBe('刘教授')
  })

  it('枚举+区间周次逗号不被段拆分（P0-③ 回归：1,3,5-7周 完整归档）', () => {
    const parts = splitCell('线性代数\n思源302\n李老师\n1,3,5-7周')
    expect(parts.weeksRaw).toBe('1,3,5-7周')
    expect(parts.courseName).toBe('线性代数')
    expect(parts.location).toBe('思源302')
    expect(parts.teacher).toBe('李老师')
  })

  it('枚举带「第」周次完整归档（P0-③ 回归：第01,03,05周）', () => {
    const parts = splitCell('物理\nA101\n王老师\n第01,03,05周')
    expect(parts.weeksRaw).toBe('第01,03,05周')
  })

  it('括号内枚举周次：课程名剔除括号、weeksRaw 完整（化学(1,3,5-7周)）', () => {
    const parts = splitCell('化学(1,3,5-7周)\nB202')
    expect(parts.courseName).toBe('化学')
    expect(parts.weeksRaw).toBe('1,3,5-7周')
    expect(parts.location).toBe('B202')
  })

  it('逗号分隔字段中含枚举周次：周次完整且课程/教室不丢（P0-③ 回归核心场景）', () => {
    // 历史 bug：逗号既作字段分隔又作枚举分隔 → 拆成 ["高等数学","1","3","5-7周","思源302"]，丢 1,3
    const parts = splitCell('高等数学,1,3,5-7周,思源302')
    expect(parts.courseName).toBe('高等数学')
    expect(parts.weeksRaw).toBe('1,3,5-7周')
    expect(parts.location).toBe('思源302')
  })

  it('无「周」字的裸区间 01-16 不误判为周次（保护 location）', () => {
    const parts = splitCell('化学\nB202\n01-16')
    expect(parts.weeksRaw).toBeUndefined()
    expect(parts.location).toBe('B202')
  })
})

describe('课表导入通用性（P0-③/P1-④ 回归）', () => {
  it('带短横教室名 教三-301 被识别为地点', () => {
    const parts = splitCell('线性代数\n教三-301\n李老师\n1-16周')
    expect(parts.location).toBe('教三-301')
    expect(parts.weeksRaw).toBe('1-16周')
  })

  it('list 布局星期支持数字「周1」（其它学校模板常见）', () => {
    const rows: string[][] = [
      ['星期', '节次', '课程', '教室'],
      ['周1', '第1-2节', '高等数学', '教三-301'],
      ['周3', '第3-4节', '物理', '东教-201']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, 't.csv')
    expect(r.layout).toBe('list')
    const m = r.entries.find((e) => e.courseName === '高等数学')
    expect(m?.weekday).toBe(1)
    expect(m?.location).toBe('教三-301')
  })

  it('grid 表头支持数字「周1…周5」', () => {
    const rows: string[][] = [
      ['节次', '周1', '周2', '周3', '周4', '周5'],
      ['第1-2节', '高等数学\n思源302', '', '', '', '']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, 'g.csv')
    expect(r.layout).toBe('grid')
    const m = r.entries.find((e) => e.courseName === '高等数学')
    expect(m?.weekday).toBe(1)
  })
})

describe('grid 布局（教务系统风格）', () => {
  it('表头探测：星期 token ≥3 → grid', () => {
    const r = parseCourseTable(GRID_ROWS, PERIOD_TIMES, '教务导出.xlsx')
    expect(r.layout).toBe('grid')
  })

  it('解析出课程/教室/教师，节次映射补时间', () => {
    const r = parseCourseTable(GRID_ROWS, PERIOD_TIMES, '教务导出.xlsx')
    expect(r.entries.length).toBeGreaterThanOrEqual(6)

    const mon12 = r.entries.find((e) => e.weekday === 1 && e.courseName === '高等数学')
    expect(mon12).toBeDefined()
    expect(mon12?.startTime).toBe('08:00')
    expect(mon12?.endTime).toBe('09:50')
    expect(mon12?.location).toBe('思源302')
    expect(mon12?.teacher).toBe('张老师')
    expect(mon12?.periodRaw).toContain('第1-2节')
  })

  it('首列无明文时间时经 periodTimes 映射（第7-8节 → 16:00-17:50）', () => {
    const r = parseCourseTable(GRID_ROWS, PERIOD_TIMES, '教务导出.xlsx')
    const sport = r.entries.find((e) => e.courseName === '体育')
    expect(sport?.startTime).toBe('16:00')
    expect(sport?.endTime).toBe('17:50')
  })

  it('空单元格跳过', () => {
    const r = parseCourseTable(GRID_ROWS, PERIOD_TIMES, '教务导出.xlsx')
    expect(r.entries.some((e) => e.courseName === '')).toBe(false)
  })
})

describe('垂直合并单元格继承', () => {
  it('首列为空的行继承上一非空行节次', () => {
    const r = parseCourseTable(MERGED_ROWS, PERIOD_TIMES, '合并单元格.xlsx')
    const linalg = r.entries.find((e) => e.courseName === '线性代数')
    expect(linalg).toBeDefined()
    // 继承第1-2节 → 08:00-09:50
    expect(linalg?.startTime).toBe('08:00')
    expect(linalg?.endTime).toBe('09:50')
  })

  it('weeksRaw 存档（1-16周）', () => {
    const r = parseCourseTable(MERGED_ROWS, PERIOD_TIMES, '合并单元格.xlsx')
    const math = r.entries.find((e) => e.courseName === '高等数学')
    expect(math?.weeksRaw).toBe('1-16周')
  })
})

describe('list 布局（普通模板）', () => {
  it('按表头字段索引取值', () => {
    const r = parseCourseTable(LIST_ROWS, PERIOD_TIMES, '模板.xlsx')
    expect(r.layout).toBe('list')
    expect(r.entries).toHaveLength(4)

    const math = r.entries.find((e) => e.courseName === '高等数学')
    expect(math?.weekday).toBe(1)
    expect(math?.startTime).toBe('08:00')
    expect(math?.location).toBe('思源302')
    expect(math?.teacher).toBe('张老师')
    expect(math?.weeksRaw).toBe('1-16周')
  })

  it('节次映射：第9-10节 → 19:00-20:50', () => {
    const r = parseCourseTable(LIST_ROWS, PERIOD_TIMES, '模板.xlsx')
    const prog = r.entries.find((e) => e.courseName === '程序设计基础')
    expect(prog?.startTime).toBe('19:00')
    expect(prog?.endTime).toBe('20:50')
  })
})

describe('无表头降级', () => {
  it('无星期网格/列表表头 → layout=unknown + warning 引导降级', () => {
    const r = parseCourseTable([['随便', '一些'], ['文本', '行']], PERIOD_TIMES, '无表头.xlsx')
    expect(r.layout).toBe('unknown')
    expect(r.entries).toHaveLength(0)
    expect(r.warnings.length).toBeGreaterThanOrEqual(1)
    expect(r.warnings[0]).toContain('未识别到课表表头')
  })

  it('空表格 → warning"表格内容为空"', () => {
    const r = parseCourseTable([], PERIOD_TIMES, '空.xlsx')
    expect(r.entries).toHaveLength(0)
    expect(r.warnings[0]).toContain('表格内容为空')
  })
})

describe('空壳单元格 warning', () => {
  it('仅数字的单元格被跳过并提示', () => {
    const rows: string[][] = [
      ['节次', '周一', '周二', '周三', '周四', '周五'],
      ['第1-2节', '202', '', '', '', '']
    ]
    const r = parseCourseTable(rows, PERIOD_TIMES, '空壳.xlsx')
    expect(r.entries.filter((e) => e.courseName === '(未识别课程名)' && e.location).length).toBe(0)
  })
})
