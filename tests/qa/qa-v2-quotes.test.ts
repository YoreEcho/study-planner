/**
 * QA V2 补充测试：格言库（F22）
 * 与工程师 tests/core/quotes.test.ts 互补：全库 306 条完整性（id 唯一/字段非空/topic 合法）、
 * FNV-1a 选取公式逐日交叉验证（quoteOfDay ≡ quotes[fnv1a % len]）、全年分布抽样、
 * pickRandomExcept 全库遍历、同日确定性。
 */
import { describe, expect, it } from 'vitest'
import { fnv1a, pickRandomExcept, quoteOfDay, quotes } from '../../src/data/quotes'

const TOPICS = ['study', 'time', 'persist', 'method', 'life'] as const

/** 生成 2026 全年 365 个 YYYY-MM-DD（2026 平年，2 月 28 天） */
function allDates2026(): string[] {
  const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  const dates: string[] = []
  for (let m = 1; m <= 12; m++) {
    for (let d = 1; d <= daysInMonth[m - 1]!; d++) {
      dates.push(`2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
    }
  }
  return dates
}

describe('QA-V2-quotes 全库完整性（306 条）', () => {
  it('库规模恰为 306 条（与 V2 交付数据集一致）', () => {
    expect(quotes.length).toBe(306)
  })

  it('id 全库唯一且为正整数（Set 交叉验证，无重复无跳号）', () => {
    const ids = quotes.map((q) => q.id)
    expect(new Set(ids).size).toBe(quotes.length)
    expect(ids).toEqual(Array.from({ length: quotes.length }, (_, i) => i + 1))
    for (const id of ids) {
      expect(Number.isInteger(id)).toBe(true)
      expect(id).toBeGreaterThan(0)
    }
  })

  it('每条 text / author 非空且无首尾空白（数据质量）', () => {
    for (const q of quotes) {
      const author = q.author ?? ''
      expect(q.text.trim().length).toBeGreaterThan(0)
      expect(q.text).toBe(q.text.trim())
      expect(author.trim().length).toBeGreaterThan(0)
      expect(author).toBe(author.trim())
    }
  })

  it('topic 严格 ⊆ 五类合法标签（逐条校验，不引入新类别）', () => {
    for (const q of quotes) {
      expect(TOPICS).toContain(q.topic)
    }
  })
})

describe('QA-V2-quotes FNV-1a 选取公式一致性', () => {
  it('quoteOfDay(d) ≡ quotes[fnv1a(d) % length]（全年 365 天逐日交叉验证）', () => {
    const dates = allDates2026()
    expect(dates).toHaveLength(365)
    for (const d of dates) {
      const expected = quotes[fnv1a(d) % quotes.length]!
      expect(quoteOfDay(d).id).toBe(expected.id)
    }
  })

  it('fnv1a 返回值恒为 [0, 2^32) 内的无符号整数（含中文/长串输入）', () => {
    for (const s of ['', 'a', '2026-09-29', '知行合一', 'x'.repeat(1000)]) {
      const h = fnv1a(s)
      expect(Number.isInteger(h)).toBe(true)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThan(2 ** 32)
    }
  })

  it('全年 365 天分布抽样：覆盖 ≥ 150 条不同格言（哈希均匀性下界，期望约 213 条）', () => {
    const seen = new Set<number>()
    for (const d of allDates2026()) {
      seen.add(quoteOfDay(d).id)
    }
    expect(seen.size).toBeGreaterThanOrEqual(150)
  })
})

describe('QA-V2-quotes pickRandomExcept 全库遍历与确定性', () => {
  it('对全部 306 个 id：随机结果必在库内且 ≠ 当前 id', () => {
    for (const cur of quotes) {
      const q = pickRandomExcept(cur.id)
      expect(quotes).toContain(q)
      expect(q.id).not.toBe(cur.id)
    }
  })

  it('同日确定性：同一日期 1000 次调用恒为同一条', () => {
    const firstId = quoteOfDay('2027-06-15').id
    for (let i = 0; i < 1000; i++) {
      expect(quoteOfDay('2027-06-15').id).toBe(firstId)
    }
  })
})
