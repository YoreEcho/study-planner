/**
 * QA 补充测试：每日格言确定性（任务 #3，PRD F12/G5）
 * 覆盖：库规模 ≥200、同日多次调用恒同一条、不同日期分布合理（不塌缩、不崩溃）、
 *       返回对象始终来自内置库、闰日 2024-02-29 可用
 */
import { describe, expect, it } from 'vitest'
import { quoteOfDay, quotes } from '../../src/data/quotes'
import { addDays } from '../../src/lib/dateUtils'

describe('QA-格言库规模与质量（G5：≥200 条）', () => {
  it('内置格言 ≥ 200 条', () => {
    expect(quotes.length).toBeGreaterThanOrEqual(200)
  })

  it('id 全局唯一且 text 非空', () => {
    const ids = new Set(quotes.map((q) => q.id))
    expect(ids.size).toBe(quotes.length)
    for (const q of quotes) {
      expect(q.text.trim().length).toBeGreaterThan(0)
    }
  })
})

describe('QA-同日确定性（同一天任意次启动/刷新同一条）', () => {
  it('同一日期连续 5 次调用返回完全相同的一条', () => {
    const first = quoteOfDay('2026-09-29')
    for (let i = 0; i < 5; i++) {
      const q = quoteOfDay('2026-09-29')
      expect(q.id).toBe(first.id)
      expect(q.text).toBe(first.text)
    }
  })

  it('返回对象始终来自内置 quotes 数组', () => {
    for (const d of ['2026-01-01', '2026-06-15', '2026-12-31', '2024-02-29']) {
      expect(quotes).toContain(quoteOfDay(d))
    }
  })
})

describe('QA-不同日期分布合理', () => {
  it('全年 365 天：不崩溃、结果在库内、distinct 数 ≥ 100（不塌缩到少数几条）', () => {
    const seen = new Set<number>()
    let d = '2026-01-01'
    for (let i = 0; i < 365; i++) {
      const q = quoteOfDay(d)
      expect(q.id).toBeGreaterThanOrEqual(1)
      expect(q.id).toBeLessThanOrEqual(quotes.length)
      seen.add(q.id)
      d = addDays(d, 1)
    }
    // FNV-1a 取模分布预期 ~170+，100 为安全下限
    expect(seen.size).toBeGreaterThanOrEqual(100)
  })

  it('相邻两天通常不同条（抽样 30 对，允许少量碰撞）', () => {
    let sameCount = 0
    let d = '2026-03-01'
    for (let i = 0; i < 30; i++) {
      const next = addDays(d, 1)
      if (quoteOfDay(d).id === quoteOfDay(next).id) sameCount++
      d = next
    }
    expect(sameCount).toBeLessThanOrEqual(3)
  })
})
