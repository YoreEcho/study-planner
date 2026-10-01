/**
 * QA 补充测试：规则引擎边界与错误路径（任务 #3，独立于工程师 72 用例）
 * 覆盖：空/乱码文本、无空格紧凑行、仅节次无课程名、非法日期（9月31日 / 2025-02-29 / 2026-02-30）、
 *       闰年合法日（2024-02-29）、置信度恰好 0.60 临界、多课程同一行、英文/数字混合课程名
 */
import { describe, expect, it } from 'vitest'
import { extract, scoreConfidence, normalizeLine } from '../../electron/ruleEngine'
import { isValidDateStr } from '../../src/lib/dateUtils'
import type { PeriodMapping } from '../../src/types'

const PERIOD_TIMES: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:00', end: '11:50' },
  { periods: [5, 6], start: '14:00', end: '15:50' },
  { periods: [7, 8], start: '16:00', end: '17:50' },
  { periods: [9, 10], start: '19:00', end: '20:50' }
]

const NOW = '2026-09-29' // 当前年份 2026

/** 控制字符垃圾（NUL/SOH/BS），用 fromCharCode 避免源码文件混入不可见字节 */
const CTRL_GARBAGE = String.fromCharCode(0, 1, 8)

function extractOne(line: string) {
  return extract([line], PERIOD_TIMES, 'qa.docx', NOW)
}

describe('QA-空输入与乱码文本', () => {
  it('空数组输入 → 0 条目 0 未识别', () => {
    const r = extract([], PERIOD_TIMES, 'qa.docx', NOW)
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(0)
  })

  it('纯乱码/控制符/符号行（无时间信号）→ 静默丢弃不进 unrecognized', () => {
    const garbage = [CTRL_GARBAGE, '☠☃★♞', '���', '【】【】', '............']
    const r = extract(garbage, PERIOD_TIMES, 'qa.docx', NOW)
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(0)
  })

  it('乱码但含时间信号（控制符混杂）→ 不崩溃且进 unrecognized', () => {
    const r = extractOne(CTRL_GARBAGE + '8:00-10:00' + CTRL_GARBAGE)
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(1)
    expect(r.unrecognized[0].reason).toBeTruthy()
  })

  it('normalizeLine 对控制字符垃圾不抛异常', () => {
    expect(() => normalizeLine(CTRL_GARBAGE)).not.toThrow()
  })
})

describe('QA-无空格紧凑行', () => {
  it('星期与时间之间无空格：周一8:00-10:00 高等数学 思源302 → 正常解析', () => {
    const r = extractOne('周一8:00-10:00 高等数学 思源302')
    expect(r.items).toHaveLength(1)
    const item = r.items[0]
    expect(item.weekday).toBe(1)
    expect(item.startTime).toBe('08:00')
    expect(item.endTime).toBe('10:00')
    expect(item.title).toContain('高等数学')
    expect(item.location).toBe('思源302')
  })

  it('全紧凑无分隔（周一8:00-10:00高等数学思源302）→ 安全降级为 unrecognized，不静默错解析', () => {
    const r = extractOne('周一8:00-10:00高等数学思源302')
    // 地点启发式会把"高等数学思源302"整体吞为地点导致标题为空 → 应进 unrecognized（安全失败），而非产出错误条目
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(1)
  })
})

describe('QA-仅节次无课程名', () => {
  it('"周三 第3-4节"（星期+节次，无事项名）→ unrecognized，reason 指明未识别出事项名称', () => {
    const r = extractOne('周三 第3-4节')
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(1)
    expect(r.unrecognized[0].reason).toContain('未识别出事项名称')
  })

  it('"第1-2节"（仅节次，连星期都没有）→ 无星期无法成条目，进 unrecognized', () => {
    const r = extractOne('第1-2节')
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(1)
  })
})

describe('QA-非法日期与闰年边界（日期铁律：真实日历校验）', () => {
  it('合法对照：2026-13-01（月份超界）→ 被拒绝进 unrecognized', () => {
    const r = extractOne('2026-13-01 开学考试')
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized.length).toBeGreaterThanOrEqual(1)
  })

  it('闰年合法日：2024-02-29 10:00-11:00 开学考试 → 正常产出条目', () => {
    const r = extractOne('2024-02-29 10:00-11:00 开学考试')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].specificDate).toBe('2024-02-29')
  })

  it('非法日期"9月31日"（9 月仅 30 天）→ 不应产出带非法 specificDate 的条目', () => {
    const r = extractOne('9月31日 期末考试')
    for (const item of r.items) {
      if (item.specificDate !== undefined) {
        expect(isValidDateStr(item.specificDate)).toBe(true)
      }
    }
  })

  it('非法日期"2025-02-29"（2025 非闰年）→ 不应产出带非法 specificDate 的条目', () => {
    const r = extractOne('2025-02-29 开学考试')
    for (const item of r.items) {
      if (item.specificDate !== undefined) {
        expect(isValidDateStr(item.specificDate)).toBe(true)
      }
    }
  })

  it('非法日期"2026-02-30"（2 月无 30 日）→ 不应产出带非法 specificDate 的条目', () => {
    const r = extractOne('2026-02-30 开学考试')
    for (const item of r.items) {
      if (item.specificDate !== undefined) {
        expect(isValidDateStr(item.specificDate)).toBe(true)
      }
    }
  })
})

describe('QA-置信度恰好 0.60 临界（≥0.60 默认勾选）', () => {
  it('0.50 基础 + 0.10 地点 = 恰好 0.60', () => {
    const score = scoreConfidence({
      kind: 'weekly',
      title: 'AB', // 无中文 → 不加 0.15
      hasYear: false,
      hasPeriodMapped: false,
      residual: 'AB',
      location: '思源302'
    })
    expect(score).toBe(0.6)
    // 架构 §5.2：≥0.60 默认勾选 —— 0.60 本身必须落在"勾选"侧
    expect(score >= 0.6).toBe(true)
  })

  it('恰好低于临界：0.50 + 0.15 标题 + 0.05 年份 − 0.15 无时间 = 0.55 < 0.60', () => {
    const score = scoreConfidence({
      kind: 'once',
      title: '考试',
      hasYear: true,
      hasPeriodMapped: false,
      residual: '考试'
    })
    expect(score).toBe(0.55)
    expect(score >= 0.6).toBe(false)
  })
})

describe('QA-多课程同一行', () => {
  it('一行两课程 → 按行取向只产出 1 条（首个星期/时间段），不崩溃不复制', () => {
    const r = extractOne('周一 8:00-10:00 高等数学 周三 14:00-16:00 大学英语')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].weekday).toBe(1)
    expect(r.items[0].startTime).toBe('08:00')
    expect(r.items[0].endTime).toBe('10:00')
    expect(r.items[0].title).toBeTruthy()
  })
})

describe('QA-英文/数字混合课程名', () => {
  it('Python程序设计：英文前缀课程名完整保留，地点照常识别', () => {
    const r = extractOne('周一 8:00-10:00 Python程序设计 思源302')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].title).toContain('Python程序设计')
    expect(r.items[0].location).toBe('思源302')
    expect(r.items[0].confidence).toBeGreaterThanOrEqual(0.8)
  })

  it('3D建模基础：数字开头课程名不被吞，XG402 识别为地点', () => {
    const r = extractOne('周二 14:00-16:00 3D建模基础 XG402')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].title).toContain('3D建模基础')
    expect(r.items[0].location).toBe('XG402')
  })

  it('C语言程序设计：单字母前缀课程名保留', () => {
    const r = extractOne('周五 19:00-20:30 C语言程序设计 图书馆三层')
    expect(r.items).toHaveLength(1)
    expect(r.items[0].title).toContain('C语言程序设计')
  })
})
