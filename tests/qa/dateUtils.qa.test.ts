/**
 * QA 补充测试：日期工具库边界（任务 #3，独立于工程师用例）
 * 覆盖：isValidDateStr 真实日历校验（2025-13-01 / 2025-2-30 / 2025-02-30 / 2025-02-29 / 2024-02-29）、
 *       nextAnniversary 闰年 2/29 退化（取 3/1）、diffDays 跨年、hmToMinutes/minutesToHM 边界与回绕、
 *       addDays 跨年跨闰年、weekdayOf 已知锚点、hmDiff 负值、countdownTarget
 */
import { describe, expect, it } from 'vitest'
import {
  addDays,
  countdownTarget,
  diffDays,
  formatChineseDate,
  hmDiff,
  hmToMinutes,
  isValidDateStr,
  isValidHM,
  minutesToHM,
  nextAnniversary,
  weekdayName,
  weekdayOf
} from '../../src/lib/dateUtils'

describe('QA-isValidDateStr 真实日历校验', () => {
  it('拒绝非法月份/日期/格式', () => {
    expect(isValidDateStr('2025-13-01')).toBe(false) // 月份 13
    expect(isValidDateStr('2025-2-30')).toBe(false) // 格式不符（单位数月份）
    expect(isValidDateStr('2025-02-30')).toBe(false) // 2 月无 30 日（防 Date 自动进位）
    expect(isValidDateStr('2025-02-29')).toBe(false) // 2025 非闰年
    expect(isValidDateStr('2026-9-29')).toBe(false) // 格式不符（单位数月份）
    expect(isValidDateStr('not-a-date')).toBe(false)
    expect(isValidDateStr('')).toBe(false)
  })

  it('接受合法日期（含闰年 2/29）', () => {
    expect(isValidDateStr('2024-02-29')).toBe(true) // 2024 闰年
    expect(isValidDateStr('2026-09-29')).toBe(true)
    expect(isValidDateStr('2026-12-31')).toBe(true)
  })
})

describe('QA-nextAnniversary 闰年 2/29 退化行为', () => {
  it('非闰年退化为 3/1（当年）', () => {
    // 2026 非闰年：2024-02-29 的周年 → 2026-03-01
    expect(nextAnniversary('2024-02-29', '2026-02-15')).toBe('2026-03-01')
  })

  it('闰年当年保持 2/29', () => {
    expect(nextAnniversary('2024-02-29', '2024-02-28')).toBe('2024-02-29')
  })

  it('今年 2/29 已过 → 下一周年再退化（2025 非闰年 → 2025-03-01）', () => {
    expect(nextAnniversary('2024-02-29', '2024-03-01')).toBe('2025-03-01')
  })

  it('今天即周年日 → 返回今天（不含"已过"）', () => {
    expect(nextAnniversary('2020-09-29', '2026-09-29')).toBe('2026-09-29')
  })

  it('普通日期今年已过 → 明年同日', () => {
    expect(nextAnniversary('2020-06-15', '2026-09-29')).toBe('2027-06-15')
  })
})

describe('QA-diffDays 跨年', () => {
  it('跨年末尾：2027-01-01 - 2026-12-31 = 1', () => {
    expect(diffDays('2027-01-01', '2026-12-31')).toBe(1)
  })

  it('整年跨度：平年 365 天 / 闰年 366 天', () => {
    expect(diffDays('2026-01-01', '2025-01-01')).toBe(365) // 2025 平年
    expect(diffDays('2025-01-01', '2024-01-01')).toBe(366) // 2024 闰年
  })

  it('反向为负、同日为 0', () => {
    expect(diffDays('2026-01-01', '2026-01-02')).toBe(-1)
    expect(diffDays('2026-09-29', '2026-09-29')).toBe(0)
  })
})

describe('QA-hmToMinutes / minutesToHM / isValidHM 边界', () => {
  it('非法时间返回 null', () => {
    expect(hmToMinutes('24:00')).toBeNull() // 小时超界
    expect(hmToMinutes('12:60')).toBeNull() // 分钟超界
    expect(hmToMinutes('8:0')).toBeNull() // 分钟必须两位
    expect(hmToMinutes('abc')).toBeNull()
    expect(isValidHM('23:59')).toBe(true)
    expect(isValidHM('24:00')).toBe(false)
  })

  it('单位数小时与首尾空白容忍', () => {
    expect(hmToMinutes('8:00')).toBe(480)
    expect(hmToMinutes(' 08:00 ')).toBe(480)
  })

  it('minutesToHM 边界与回绕', () => {
    expect(minutesToHM(0)).toBe('00:00')
    expect(minutesToHM(1439)).toBe('23:59')
    expect(minutesToHM(1440)).toBe('00:00') // 回绕
    expect(minutesToHM(-60)).toBe('23:00') // 负值回绕
  })

  it('hmDiff 负值（跨午夜场景的开始-结束）', () => {
    expect(hmDiff('14:00', '13:50')).toBe(10)
    expect(hmDiff('01:00', '23:00')).toBe(-1320)
  })
})

describe('QA-addDays 跨年/跨闰年', () => {
  it('跨年末', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
  })

  it('闰年 2 月', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01')
  })
})

describe('QA-weekdayOf 已知锚点', () => {
  it('2026-09-29 周二 → 2026-10-04 周日', () => {
    expect(weekdayOf('2026-09-28')).toBe(1) // 周一
    expect(weekdayOf('2026-09-29')).toBe(2) // 周二
    expect(weekdayOf('2026-10-03')).toBe(6) // 周六
    expect(weekdayOf('2026-10-04')).toBe(7) // 周日
  })

  it('weekdayName / formatChineseDate 展示', () => {
    expect(weekdayName(1)).toBe('周一')
    expect(weekdayName(7)).toBe('周日')
    expect(weekdayName(0)).toBe('')
    expect(formatChineseDate('2026-09-29')).toBe('9月29日 星期二')
  })
})

describe('QA-countdownTarget', () => {
  it('非法日期 → null', () => {
    expect(countdownTarget({ date: '2025-02-29', repeatYearly: false }, '2026-09-29')).toBeNull()
  })

  it('repeatYearly=false → 原日期（即使已过）', () => {
    expect(countdownTarget({ date: '2026-01-01', repeatYearly: false }, '2026-09-29')).toBe('2026-01-01')
  })

  it('repeatYearly=true → 未来最近周年', () => {
    expect(countdownTarget({ date: '2020-10-15', repeatYearly: true }, '2026-09-29')).toBe('2026-10-15')
  })
})
