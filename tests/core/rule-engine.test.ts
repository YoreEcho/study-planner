/**
 * 规则引擎单测（架构 T06 验收：≥30 条样例行，覆盖三类模式 + 置信度分档 + unrecognized）
 */
import { describe, expect, it } from 'vitest'
import { extract, scoreConfidence, mapPeriodsToTimes, normalizeLine, hasTimeSignal, WEEKS_RE, matchWeekday } from '../../electron/ruleEngine'
import type { PeriodMapping } from '../../src/types'

const PERIOD_TIMES: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:00', end: '11:50' },
  { periods: [5, 6], start: '14:00', end: '15:50' },
  { periods: [7, 8], start: '16:00', end: '17:50' },
  { periods: [9, 10], start: '19:00', end: '20:50' }
]

const NOW = '2026-09-29' // 当前年份 2026

function extractOne(line: string) {
  const result = extract([line], PERIOD_TIMES, 'test.docx', NOW)
  return result
}

describe('P1 周重复型（weekday + 时间段）', () => {
  it('基础：周一 8:00-10:00 高等数学 思源302', () => {
    const r = extractOne('周一 8:00-10:00 高等数学 思源302')
    expect(r.items).toHaveLength(1)
    const item = r.items[0]
    expect(item.kind).toBe('weekly')
    expect(item.weekday).toBe(1)
    expect(item.startTime).toBe('08:00')
    expect(item.endTime).toBe('10:00')
    expect(item.title).toContain('高等数学')
    expect(item.location).toBe('思源302')
    expect(item.confidence).toBeGreaterThanOrEqual(0.6)
  })

  it('全角冒号与波浪线：周二 14：00～16：00 高等数学复习', () => {
    const r = extractOne('周二 14：00～16：00 高等数学复习')
    const item = r.items[0]
    expect(item.weekday).toBe(2)
    expect(item.startTime).toBe('14:00')
    expect(item.endTime).toBe('16:00')
  })

  it('星期/礼拜/周日变体', () => {
    expect(extractOne('星期三 10:00-11:50 大学英语').items[0].weekday).toBe(3)
    expect(extractOne('礼拜五 19:00-20:30 C语言练习').items[0].weekday).toBe(5)
    expect(extractOne('周日 08:00-09:50 数据结构').items[0].weekday).toBe(7)
    expect(extractOne('周天 08:00-09:50 数据结构').items[0].weekday).toBe(7)
  })

  it('半角时间 9:00-10:00 补零为 09:00', () => {
    const r = extractOne('周四 9:00-10:00 线性代数')
    expect(r.items[0].startTime).toBe('09:00')
  })

  it('含周次原文：周五 08:00-09:50 高等数学(1-16周)', () => {
    const r = extractOne('周五 08:00-09:50 高等数学(1-16周)')
    expect(r.items[0].weeksRaw).toBe('1-16周')
  })

  it('无地点时 location 为空、置信度略低', () => {
    const r = extractOne('周六 19:00-21:00 自习')
    expect(r.items[0].location).toBeUndefined()
  })
})

describe('P2 单次日期型', () => {
  it('短日期：9月30日 期末考试 → 补当前年份 2026', () => {
    const r = extractOne('9月30日 期末考试')
    const item = r.items[0]
    expect(item.kind).toBe('once')
    expect(item.specificDate).toBe('2026-09-30')
    expect(item.type).toBe('exam')
  })

  it('完整日期：2026-10-15 09:00-11:00 期中考试', () => {
    const r = extractOne('2026-10-15 09:00-11:00 期中考试')
    const item = r.items[0]
    expect(item.specificDate).toBe('2026-10-15')
    expect(item.startTime).toBe('09:00')
    expect(item.endTime).toBe('11:00')
    expect(item.type).toBe('exam')
    expect(item.confidence).toBeGreaterThanOrEqual(0.8) // 年份+时间+关键词 → 高
  })

  it('年月日格式：2026年12月19日 四级考试', () => {
    const r = extractOne('2026年12月19日 四级考试')
    expect(r.items[0].specificDate).toBe('2026-12-19')
    expect(r.items[0].type).toBe('exam')
  })

  it('仅日期无时间 → 置信度扣分（-0.15）', () => {
    const r = extractOne('10月20日 作业提交截止')
    expect(r.items[0].startTime).toBeUndefined()
    expect(r.items[0].confidence).toBeLessThan(0.9)
    // 0.5 + 0.15(标题) + 0.05(关键词) - 0.15(无时间) = 0.55 < 0.60 → 默认不勾
    expect(r.items[0].confidence).toBeCloseTo(0.55)
  })

  it('事件关键词推断 type=exam', () => {
    for (const line of ['11月5日 期中考试', '12月1日 毕业答辩', '11月30日 报告提交截止', '10月10日 竞赛报名']) {
      const r = extractOne(line)
      expect(r.items[0].type).toBe('exam')
    }
  })

  it('学习类关键词推断 type=study', () => {
    const r = extractOne('10月8日 高等数学复习')
    expect(r.items[0].type).toBe('study')
  })
})

describe('P3 节次型（weekday + 第X节 → 映射补时间）', () => {
  it('周三 第3-4节 大学英语 思西104 → 10:00-11:50', () => {
    const r = extractOne('周三 第3-4节 大学英语 思西104')
    const item = r.items[0]
    expect(item.weekday).toBe(3)
    expect(item.startTime).toBe('10:00')
    expect(item.endTime).toBe('11:50')
    expect(item.title).toContain('大学英语')
    expect(item.location).toBe('思西104')
  })

  it('单节次：周五 第2节 答疑', () => {
    const r = extractOne('周五 第2节 答疑')
    expect(r.items[0].startTime).toBe('08:00')
    expect(r.items[0].endTime).toBe('09:50')
  })

  it('带空格变体：第 5 - 6 节', () => {
    const r = extractOne('周一 第 5 - 6 节 体育 东区')
    expect(r.items[0].startTime).toBe('14:00')
    expect(r.items[0].endTime).toBe('15:50')
  })

  it('单元格明文时间优先于节次映射', () => {
    const r = extractOne('周二 第3-4节 大学英语 10:10-12:00')
    expect(r.items[0].startTime).toBe('10:10')
    expect(r.items[0].endTime).toBe('12:00')
  })

  it('节次超出映射表 → 走 P1 匹配失败 → unrecognized', () => {
    const r = extractOne('周四 第13-14节 晚自习')
    // 第13-14节 无映射；但无时间段 → P1 也失败 → unrecognized
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(1)
  })
})

describe('mapPeriodsToTimes', () => {
  it('区间包含即命中（[3,4] 起始节 3）', () => {
    expect(mapPeriodsToTimes(3, 4, PERIOD_TIMES)).toEqual({ start: '10:00', end: '11:50' })
  })
  it('单节命中所在区间', () => {
    expect(mapPeriodsToTimes(6, 6, PERIOD_TIMES)).toEqual({ start: '14:00', end: '15:50' })
  })
  it('跨区间（2-3节）取最早开始+最晚结束（08:00-11:50，不再是旧实现的 09:50）', () => {
    expect(mapPeriodsToTimes(2, 3, PERIOD_TIMES)).toEqual({ start: '08:00', end: '11:50' })
  })
  it('超界返回 null', () => {
    expect(mapPeriodsToTimes(13, 14, PERIOD_TIMES)).toBeNull()
  })
  it('跨大节取最早开始+最晚结束（演示：段1 08:00-09:00、段2 10:00-11:00 → 08:00-11:00）', () => {
    const pts = [
      { periods: [1, 2], start: '08:00', end: '09:00' },
      { periods: [3, 4], start: '10:00', end: '11:00' }
    ] as any
    expect(mapPeriodsToTimes(2, 3, pts)).toEqual({ start: '08:00', end: '11:00' })
  })
})

describe('置信度打分', () => {
  it('三要素齐全（时间+标题+地点）≥ 0.90', () => {
    const r = extractOne('周一 08:00-09:50 高等数学 思源302')
    expect(r.items[0].confidence).toBeGreaterThanOrEqual(0.9)
  })

  it('分档边界：≥0.80 高 / 0.60-0.79 中 / <0.60 低', () => {
    const high = extractOne('2026-11-20 14:00-16:00 数据结构期中考试 思西201').items[0]
    expect(high.confidence).toBeGreaterThanOrEqual(0.8)

    const mid = extractOne('周一 08:00-09:50 高等数学').items[0] // 无地点：0.5+0.25+0.15=0.90？无地点无年份关键词 → 0.9
    expect(mid.confidence).toBeGreaterThanOrEqual(0.6)

    const low = extractOne('10月20日 作业提交').items[0] // 无时间 -0.15
    expect(low.confidence).toBeLessThanOrEqual(0.6)
  })

  it('clamp 到 [0,1]', () => {
    expect(scoreConfidence({ kind: 'once', title: '考试', hasYear: true, startTime: '08:00', endTime: '09:00', hasPeriodMapped: false, residual: '' })).toBeLessThanOrEqual(1)
  })
})

describe('行预处理', () => {
  it('全角冒号/点/连字符统一化 + 空白折叠', () => {
    expect(normalizeLine('周一　8：00－10：00　　高等数学')).toBe('周一 8:00-10:00 高等数学')
  })
  it('hasTimeSignal：无时间信号行识别', () => {
    expect(hasTimeSignal('第三章 线性代数基础')).toBe(false)
    expect(hasTimeSignal('第一章 绪论')).toBe(false)
    expect(hasTimeSignal('周一 8:00-10:00 高数')).toBe(true)
    expect(hasTimeSignal('9月30日 考试')).toBe(true)
    expect(hasTimeSignal('第3-4节 英语')).toBe(true)
  })
})

describe('无时间信号行静默丢弃 / 异常行进 unrecognized', () => {
  it('章节标题行不计入 unrecognized', () => {
    const r = extract(['第一章 绪论', '第二章 矩阵理论', '附录A 参考文献'], PERIOD_TIMES, 't.docx', NOW)
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(0)
  })

  it('有时间信号但无法完整解析的行进 unrecognized（含 reason）', () => {
    const r = extract(['周一 无效时间 高等数学', '周三 hh:mm-hh:mm 英语'], PERIOD_TIMES, 't.docx', NOW)
    expect(r.unrecognized.length).toBeGreaterThanOrEqual(1)
    expect(r.unrecognized[0].reason).toBeTruthy()
  })

  it('空行/纯空白跳过', () => {
    const r = extract(['', '   ', '\t'], PERIOD_TIMES, 't.docx', NOW)
    expect(r.items).toHaveLength(0)
    expect(r.unrecognized).toHaveLength(0)
  })
})

describe('批量 30+ 条样例总检（G2 内部测试集缩影）', () => {
  const LINES = [
    '周一 8:00-10:00 高等数学 思源302',
    '周一 10:00-11:50 线性代数 思源108',
    '周二 14:00-16:00 高等数学复习 自习',
    '周二 19:00-20:30 C语言程序设计练习 图书馆',
    '星期三 10:00-11:50 大学英语 思西104',
    '星期三 14:00-15:50 数据结构 思西201',
    '礼拜四 08:00-09:50 大学物理 东区101',
    '礼拜四 16:00-17:50 体育 东操场',
    '周五 08:00-09:50 高等数学(1-16周) 思源206',
    '周五 19:00-20:50 程序设计基础 XG402',
    '周六 09:00-11:30 数学建模竞赛培训',
    '周日 14:00-17:00 自习 图书馆三层',
    '周三 第3-4节 大学英语 思西104',
    '周三 第1-2节 高等数学 思源302',
    '周五 第5-6节 大学物理 东区101',
    '周一 第9-10节 数据结构实验 XG402',
    '9月30日 期末考试',
    '10月15日 09:00-11:00 期中考试',
    '2026-10-15 09:00-11:00 期中考试',
    '2026年12月19日 四级考试',
    '11月5日 14:00-16:00 毕业答辩 东区会议室',
    '12月1日 09:00-12:00 数学竞赛',
    '11月30日 作业提交截止',
    '10月10日 竞赛报名截止',
    '2026-11-20 数据结构期中考试',
    '10月8日 高等数学复习',
    '第一章 绪论',
    '第二章 矩阵与行列式',
    '参考文献',
    '教学大纲说明',
    '周一 无效时间 高等数学'
  ]

  it('识别出足够条目且低置信度正确分档', () => {
    const r = extract(LINES, PERIOD_TIMES, '培养方案.docx', NOW)
    // 31 行中 5 行无时间信号静默丢弃、1 行无效 → items ≈ 25
    expect(r.items.length).toBeGreaterThanOrEqual(24)
    expect(r.unrecognized.length).toBeGreaterThanOrEqual(1)

    const lowConf = r.items.filter((i) => i.confidence < 0.6)
    expect(lowConf.length).toBeGreaterThanOrEqual(1) // 无时间型日期条目
    const highConf = r.items.filter((i) => i.confidence >= 0.8)
    expect(highConf.length).toBeGreaterThanOrEqual(10)
  })

  it('P1/P2/P3 三类均有命中', () => {
    const r = extract(LINES, PERIOD_TIMES, '培养方案.docx', NOW)
    expect(r.items.some((i) => i.kind === 'weekly' && i.startTime && i.endTime)).toBe(true)
    expect(r.items.some((i) => i.kind === 'once')).toBe(true)
    expect(r.items.some((i) => i.weekday === 3 && i.startTime === '10:00')).toBe(true) // P3 映射
  })
})

describe('WEEKS_RE 周次存档捕获（P0-③ 回归）', () => {
  it('枚举+区间：1,3,5-7周 完整捕获', () => {
    expect(WEEKS_RE.exec('1,3,5-7周')?.[1]).toBe('1,3,5-7周')
  })
  it('括号单双标记：1-16周(单) 不丢「(单)」', () => {
    expect(WEEKS_RE.exec('1-16周(单)')?.[1]).toBe('1-16周(单)')
  })
  it('枚举带「第」：第01,03,05周 完整捕获', () => {
    expect(WEEKS_RE.exec('第01,03,05周')?.[1]).toBe('第01,03,05周')
  })
  it('单周次带「第」：第1周', () => {
    expect(WEEKS_RE.exec('第1周')?.[1]).toBe('第1周')
  })
  it('前/后 N 周：前八周 / 后12周', () => {
    expect(WEEKS_RE.exec('前八周')?.[1]).toBe('前八周')
    expect(WEEKS_RE.exec('后12周')?.[1]).toBe('后12周')
  })
  it('裸区间无「周」字：01-16 返回 null（防止教室号误判）', () => {
    expect(WEEKS_RE.exec('01-16')).toBeNull()
  })
  it('extract 文本行保留枚举周次：周一 8:00-9:50 高等数学 1,3,5周', () => {
    const r = extractOne('周一 8:00-9:50 高等数学 1,3,5周')
    expect(r.items[0].weeksRaw).toBe('1,3,5周')
  })
  it('extract 文本行保留括号单双：周二 第1-2节 线性代数 1-16周(双)', () => {
    const r = extractOne('周二 第1-2节 线性代数 1-16周(双)')
    expect(r.items[0].weeksRaw).toBe('1-16周(双)')
  })
})

describe('matchWeekday 三态（中文/数字/英文，P1-④ 回归）', () => {
  it('中文：周一/星期三/礼拜天', () => {
    expect(matchWeekday('周一')).toBe(1)
    expect(matchWeekday('星期三')).toBe(3)
    expect(matchWeekday('礼拜天')).toBe(7)
  })
  it('数字：周1 … 周7', () => {
    expect(matchWeekday('周1')).toBe(1)
    expect(matchWeekday('周5')).toBe(5)
    expect(matchWeekday('周7')).toBe(7)
  })
  it('英文缩写：Mon … Sun（大小写不敏感）', () => {
    expect(matchWeekday('Mon 8:00-10:00')).toBe(1)
    expect(matchWeekday('sun')).toBe(7)
    expect(matchWeekday('WED')).toBe(3)
  })
  it('无星期返回 null', () => {
    expect(matchWeekday('高等数学')).toBeNull()
  })
})

describe('图片 OCR 周课表逐行回退', () => {
  it('保留原文，合并中文分字并区分课程和教室', () => {
    const line = '周 一 08:00-09:50 高 等 数 学 思 源 302'
    const r = extract([line, '星 期 三 10：00－11：40 线 性 代 数 A 101', '周五 13:00-14:00 大 学 英 语'], PERIOD_TIMES, '课表.PNG', NOW)
    expect(r.items).toMatchObject([
      { kind: 'weekly', weekday: 1, startTime: '08:00', endTime: '09:50', title: '高等数学', location: '思源302', sourceLine: line },
      { weekday: 3, title: '线性代数', location: 'A101' },
      { weekday: 5, title: '大学英语' }
    ])
    expect(r.items[0].confidence).toBeLessThan(0.6)
    for (const text of ['高等数学 思源302', '高等数学 思 源 302', '高 等 数 学 思源302']) {
      expect(extract(['周一 08:00-09:50 ' + text], PERIOD_TIMES, 'a.png', NOW).items[0])
        .toMatchObject({ title: '高等数学', location: '思源302' })
    }
    expect(r.unrecognized).toEqual([])
  })

  it.each(['高 等 数 学', '高等 数学', '大 学 英 语', '计 算 机 网 络 基 础'])(
    '纯数字教室不能吞掉课程名末尾的汉字 %s', course => {
      const row = '周 一 08:00-09:50 ' + course + ' 302'
      const result = extract([row], PERIOD_TIMES, 'a.png', NOW)
      expect(result.items[0]).toMatchObject({ title: course.replaceAll(' ', ''), location: '302', sourceLine: row })
      expect(result.items[0].confidence).toBeLessThan(0.6)
    }
  )

  it.each(['高 等 数 学 思 源 302 1-16周(单)', '高等数学 思源302 1-16周(单)', '高 等 数 学 1-16周(单) 思源 302'])(
    '周次与教室的顺序不影响图片解析 %s', content => {
      const row = '周 一 08:00-09:50 ' + content
      expect(extract([row], PERIOD_TIMES, 'a.jpg', NOW).items[0]).toMatchObject({
        title: '高等数学', location: '思源302', weeksRaw: '1-16周(单)', sourceLine: row
      })
    }
  )

  it('保留短英文课程名和独立楼号，拒绝只有教室的分字行', () => {
    const rows = ['Java 302', '大学 Java 302', '高 等 数 学 教 三 302', '物 理 XG 402', '思 源 302']
    const result = extract(rows.map(r => '周 一 08:00-09:50 ' + r), PERIOD_TIMES, 'a.png', NOW)
    expect(result.items).toMatchObject([
      { title: 'Java', location: '302' },
      { title: '大学 Java', location: '302' },
      { title: '高等数学', location: '教三302' },
      { title: '物理', location: 'XG402' }
    ])
    expect(result.unrecognized).toHaveLength(1)
  })

  it('不能把非法小时的末一位重新解析为周课表时间', () => {
    const rows = ['周一 38:00-09:00 高等数学', '周 一 08:00-09:500 高 等 数 学']
    const parsed = extract(rows, PERIOD_TIMES, 'a.png', NOW)
    expect(parsed.items).toHaveLength(0)
    expect(parsed.unrecognized).toHaveLength(2)
  })

  it('拒绝无效时间和缺少课程名的识别结果，不改写非图片行', () => {
    expect(extract(['周 一 10:00-08:00 物 理', '周 一 25:00-26:00 英 语', '周 一 08:00-09:00 A 301', '周 一 08:00-09:00'], PERIOD_TIMES, 'a.jpg', NOW).items).toHaveLength(0)
    expect(extract(['周 一 08:00-09:50 高 等 数 学 思 源 302'], PERIOD_TIMES, 'a.xlsx', NOW).items).toHaveLength(0)
    expect(extract(['周五 09:00-10:00 Data Science A301'], PERIOD_TIMES, 'a.jpeg', NOW).items[0]).toMatchObject({ title: 'Data Science', location: 'A301' })
  })
})
