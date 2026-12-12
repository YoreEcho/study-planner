/**
 * V4 节假日与调休核心逻辑层单测（纯函数，不依赖 electron）
 *
 * 数据源：public/holidays-cn.json（已校验，只读）。本文件把它当作「冻结契约」逐条固化：
 *  - 2026 年国务院 holiday 33 条 / workday 6 条（与通知逐日差异 0）
 *  - 校级差异层 10 条；2026-09-20 与 2026-10-10 为 tentative
 * 方向铁律：宁可多显示课，绝不可少显示课（兜底不物化 workday、不对星期做休息假设）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  composeHolidaySnapshot,
  holidayOf,
  isReminderSuppressed,
  isSchoolOff,
  matchWeekday,
  normalizeHolidayDay,
  normalizeHolidayFile,
  yearsSpannedBy
} from '../../src/lib/holiday'
import { weekdayOf } from '../../src/lib/dateUtils'
import type { HolidayDay } from '../../src/types'

const seed = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/holidays-cn.json'), 'utf-8')) as Record<
  string,
  any
>

/** 常用学期跨度：2026-09-07 开学，18 周 → 2027-01-10 */
const TERM_START = '2026-09-07'
const TERM_END = '2027-01-10'

/** 直接取合并快照的 days（种子 ∪ 兜底）；默认学校=北京交通大学（与运行库默认 uiPrefs 一致） */
const seedDays = composeHolidaySnapshot(seed, null, TERM_START, TERM_END, '北京交通大学').days

/** 构造单日记录 */
function day(partial: Partial<HolidayDay> & { date: string; kind: HolidayDay['kind'] }): HolidayDay {
  return { origin: 'user', ...partial } as HolidayDay
}

describe('V4 种子守卫（public/holidays-cn.json 冻结契约）', () => {
  it('2026 年 national：holiday 恰 33 条、workday 恰 6 条', () => {
    const days: any[] = seed.years['2026'].days
    expect(days.filter((d) => d.kind === 'holiday')).toHaveLength(33)
    expect(days.filter((d) => d.kind === 'workday')).toHaveLength(6)
  })

  it('校级差异层恰 10 条', () => {
    expect(seed.schoolLayer.differences).toHaveLength(10)
  })

  it('2026-09-20 与 2026-10-10 的 confidence 均为 tentative', () => {
    const find = (date: string) => seed.schoolLayer.differences.find((d: any) => d.date === date)
    expect(find('2026-09-20')?.confidence).toBe('tentative')
    expect(find('2026-10-10')?.confidence).toBe('tentative')
  })
})

describe('holidayOf / isSchoolOff', () => {
  it('holidayOf：非法 dateStr → null；普通日 → null；有记录 → 返回该条', () => {
    expect(holidayOf(seedDays, 'not-a-date')).toBeNull()
    expect(holidayOf(seedDays, '2026-13-40')).toBeNull()
    expect(holidayOf(seedDays, '2026-10-11')).toBeNull() // 周日普通日
    const d = holidayOf(seedDays, '2026-10-01')
    expect(d?.kind).toBe('holiday')
    expect(d?.name).toBe('国庆节')
  })

  it('isSchoolOff：holiday → true；workday → false；无记录周日 → false（不对星期做休息假设）', () => {
    expect(isSchoolOff(seedDays, '2026-10-01')).toBe(true)
    expect(isSchoolOff(seedDays, '2026-10-10')).toBe(false) // workday
    expect(isSchoolOff(seedDays, '2026-10-11')).toBe(false) // 周日、无记录
  })
})

describe('matchWeekday（生效星期）', () => {
  it('2026-10-10 workday(asWeekday 6) → 6', () => {
    expect(matchWeekday(seedDays, '2026-10-10', weekdayOf('2026-10-10'))).toBe(6)
  })

  it('2026-10-01 holiday → 自然星期（周四 = 4），holiday 不改变星期', () => {
    expect(matchWeekday(seedDays, '2026-10-01', 4)).toBe(4)
  })

  it('合成 workday asWeekday:3 → 3', () => {
    const days = { '2026-03-01': day({ date: '2026-03-01', kind: 'workday', asWeekday: 3 }) }
    expect(matchWeekday(days, '2026-03-01', 7)).toBe(3)
  })

  it('空表 → 传什么回什么', () => {
    expect(matchWeekday({}, '2026-10-01', 4)).toBe(4)
    expect(matchWeekday({}, '2026-10-01', 7)).toBe(7)
  })
})

describe('isReminderSuppressed（假日唯一闸门）', () => {
  it('停课日仅抑制课表来源；其余来源/缺省一律不抑制', () => {
    expect(isReminderSuppressed(seedDays, '2026-10-01', 'schedule-import')).toBe(true)
    expect(isReminderSuppressed(seedDays, '2026-10-01', 'manual')).toBe(false)
    expect(isReminderSuppressed(seedDays, '2026-10-01', 'doc-import')).toBe(false)
    expect(isReminderSuppressed(seedDays, '2026-10-01', undefined)).toBe(false)
  })

  it('workday 不抑制；普通日不抑制', () => {
    expect(isReminderSuppressed(seedDays, '2026-10-10', 'schedule-import')).toBe(false)
    expect(isReminderSuppressed(seedDays, '2026-10-11', 'schedule-import')).toBe(false)
  })
})

describe('yearsSpannedBy', () => {
  it('跨年 → [2026, 2027]', () => {
    expect(yearsSpannedBy('2026-09-07', '2027-01-10')).toEqual([2026, 2027])
  })

  it('单年 → 单元素', () => {
    expect(yearsSpannedBy('2026-09-07', '2026-09-30')).toEqual([2026])
  })

  it('非法日期 → []', () => {
    expect(yearsSpannedBy('bad', '2027-01-10')).toEqual([])
    expect(yearsSpannedBy('2026-09-07', '2026-13-40')).toEqual([])
  })
})

describe('normalizeHolidayDay', () => {
  it('坏 date / 坏 kind → null', () => {
    expect(normalizeHolidayDay({ date: '2026-13-40', kind: 'holiday' }, 'national')).toBeNull()
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'xxx' }, 'national')).toBeNull()
    expect(normalizeHolidayDay(null, 'national')).toBeNull()
  })

  it('asWeekday 只接受 1..7 整数，其余丢弃', () => {
    for (const bad of [0, 8, 'x', 1.5, null]) {
      const d = normalizeHolidayDay({ date: '2026-10-10', kind: 'workday', asWeekday: bad }, 'national')
      expect(d?.asWeekday).toBeUndefined()
    }
    expect(normalizeHolidayDay({ date: '2026-10-10', kind: 'workday', asWeekday: 6 }, 'national')?.asWeekday).toBe(6)
  })

  it('未知 confidence → undefined；已知则保留', () => {
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'holiday', confidence: 'maybe' }, 'national')?.confidence).toBeUndefined()
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'holiday', confidence: 'tentative' }, 'national')?.confidence).toBe(
      'tentative'
    )
  })

  it('raw.origin 合法则用它，否则用 fallbackOrigin', () => {
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'holiday', origin: 'school' }, 'national')?.origin).toBe('school')
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'holiday', origin: 'bogus' }, 'rule')?.origin).toBe('rule')
    expect(normalizeHolidayDay({ date: '2026-10-01', kind: 'holiday' }, 'import')?.origin).toBe('import')
  })
})

describe('normalizeHolidayFile', () => {
  it('脏输入 → 空文件对象（years 为 {}、overrides 为 []）', () => {
    const empty = { schemaVersion: 1, version: '', updatedAt: '', years: {}, overrides: [] }
    expect(normalizeHolidayFile(null)).toEqual(empty)
    expect(normalizeHolidayFile('garbage')).toEqual(empty)
    expect(normalizeHolidayFile({ years: 'x', overrides: 'y' })).toEqual(empty)
  })

  it('overrides 同 date 去重（后者胜）', () => {
    const file = normalizeHolidayFile({
      overrides: [
        { date: '2026-10-08', kind: 'holiday', name: 'A' },
        { date: '2026-10-08', kind: 'holiday', name: 'B' }
      ]
    })
    expect(file.overrides).toHaveLength(1)
    expect(file.overrides[0].name).toBe('B')
  })
})

describe('composeHolidaySnapshot 合并语义', () => {
  const snap = composeHolidaySnapshot(seed, null, TERM_START, TERM_END, '北京交通大学')

  it('coveredYears 含 2026；fallbackYears 恰 [2027]', () => {
    expect(snap.coveredYears).toContain(2026)
    expect(snap.fallbackYears).toEqual([2027])
  })

  it('兜底规则物化 2027-01-01（origin rule / kind holiday），且只物化 holiday', () => {
    const d = snap.days['2027-01-01']
    expect(d).toBeTruthy()
    expect(d.origin).toBe('rule')
    expect(d.kind).toBe('holiday')
    // 2027 年内不存在任何 workday 条目（兜底不推调休）
    const y2027Workdays = Object.values(snap.days).filter((x) => x.date.startsWith('2027-') && x.kind === 'workday')
    expect(y2027Workdays).toHaveLength(0)
  })

  it('种子 national / school 正确合入', () => {
    expect(snap.days['2026-10-01'].kind).toBe('holiday')
    expect(snap.days['2026-10-10'].kind).toBe('workday')
    expect(snap.days['2026-10-10'].asWeekday).toBe(6)
    expect(snap.days['2026-09-09']?.origin).toBe('school')
    expect(snap.days['2026-09-10']?.origin).toBe('school')
  })

  it('version / updatedAt / source 取种子', () => {
    expect(snap.version).toBe('2026.3')
    expect(snap.updatedAt).toBe('2026-10-01')
    expect(snap.source).toContain('国务院办公厅')
    expect(snap.overrideCount).toBe(0)
  })
})

describe('用户覆盖优先级', () => {
  it('overrides 最高优先级，覆盖为 origin user', () => {
    const user = { overrides: [{ date: '2026-10-08', kind: 'holiday', name: '校运会' }] }
    const snap = composeHolidaySnapshot(seed, user, TERM_START, TERM_END, '北京交通大学')
    const d = snap.days['2026-10-08']
    expect(d).toBeTruthy()
    expect(d.origin).toBe('user')
    expect(d.kind).toBe('holiday')
    expect(d.name).toBe('校运会')
    expect(snap.overrideCount).toBe(1)
  })
})

describe('confidence 只影响角标，不改变任何判定', () => {
  it('2026-10-10 tentative → confirmed 后 matchWeekday 逐项一致', () => {
    const modified = JSON.parse(JSON.stringify(seed)) as any
    const target = modified.schoolLayer.differences.find((d: any) => d.date === '2026-10-10')
    target.confidence = 'confirmed'

    const daysA = composeHolidaySnapshot(seed, null, TERM_START, TERM_END, '北京交通大学').days
    const daysB = composeHolidaySnapshot(modified, null, TERM_START, TERM_END, '北京交通大学').days

    const dates = ['2026-10-10', '2026-09-20', '2026-10-01', '2026-09-28', '2026-09-09', '2026-10-11']
    for (const d of dates) {
      expect(matchWeekday(daysB, d, weekdayOf(d))).toBe(matchWeekday(daysA, d, weekdayOf(d)))
    }
  })
})

describe('P0-① 校级层按校名生效（school 参数）', () => {
  // 校庆停课 2026-09-09：仅 school 层含此日，national 层无 → 用作「校级专属」探针
  const schoolOnlyDate = '2026-09-09'

  it('school 缺省（undefined）→ 校级层不并入，school-only 日不存在', () => {
    const days = composeHolidaySnapshot(seed, null, TERM_START, TERM_END).days
    expect(days[schoolOnlyDate]).toBeUndefined()
  })

  it('school 与 schoolLayer.school 不一致 → 校级层不并入；国家统一节假日不受影响', () => {
    const days = composeHolidaySnapshot(seed, null, TERM_START, TERM_END, '清华大学').days
    expect(days[schoolOnlyDate]).toBeUndefined()
    expect(days['2026-10-01']?.kind).toBe('holiday') // 国庆（national）仍在
  })

  it('school 与 schoolLayer.school 一致 → 校级层并入（origin school）', () => {
    const days = composeHolidaySnapshot(seed, null, TERM_START, TERM_END, '北京交通大学').days
    expect(days[schoolOnlyDate]?.origin).toBe('school')
    expect(days['2026-09-09']?.kind).toBe('holiday')
  })

  it('向后兼容：schoolLayer 无 school 字段（旧数据）→ 无条件生效', () => {
    const seedNoSchool = JSON.parse(JSON.stringify(seed)) as Record<string, any>
    delete seedNoSchool.schoolLayer.school
    const days = composeHolidaySnapshot(seedNoSchool, null, TERM_START, TERM_END).days
    expect(days[schoolOnlyDate]?.origin).toBe('school')
  })
})
