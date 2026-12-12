/**
 * V3 §T01 N21：FNV-1a 标准向量 + 院校轮换确定性
 */
import { describe, expect, it } from 'vitest'
import { fnv1a, hashIndex } from '../../src/lib/hash'
import { fnv1a as fnv1aFromQuotes } from '../../src/data/quotes'
import { quotes } from '../../src/data/quotes'

describe('v3-hash FNV-1a 标准向量', () => {
  it('空串 = 2166136261（FNV offset basis）', () => {
    expect(fnv1a('')).toBe(2166136261)
  })

  it("'a' = 0xe40c292c", () => {
    expect(fnv1a('a')).toBe(0xe40c292c)
  })

  it("'foobar' = 0xbf9cf968", () => {
    expect(fnv1a('foobar')).toBe(0xbf9cf968)
  })

  it('返回值恒为非负 32 位整数', () => {
    for (const s of ['', '2026-09-07', '清华大学', 'a', 'zzzzzzzzzzzz']) {
      const h = fnv1a(s)
      expect(Number.isInteger(h)).toBe(true)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThanOrEqual(0xffffffff)
    }
  })

  it('quotes.ts 的 re-export 与 src/lib/hash 完全一致（同一实现）', () => {
    expect(fnv1aFromQuotes).toBe(fnv1a)
    expect(fnv1aFromQuotes('2026-09-30')).toBe(fnv1a('2026-09-30'))
  })
})

describe('v3-hash 确定性取模（院校轮换 / 课表格子档位）', () => {
  it('同一字符串恒定同一索引', () => {
    const idx = hashIndex('2026-09-30', 18)
    for (let i = 0; i < 10; i++) {
      expect(hashIndex('2026-09-30', 18)).toBe(idx)
    }
  })

  it('索引恒落在 [0, size) 区间内', () => {
    for (let d = 1; d <= 28; d++) {
      const day = `2026-09-${String(d).padStart(2, '0')}`
      const idx = hashIndex(day, 18)
      expect(idx).toBeGreaterThanOrEqual(0)
      expect(idx).toBeLessThan(18)
    }
  })

  it('size 非法（0 / 负数 / NaN）时返回 0，不产生负索引', () => {
    expect(hashIndex('2026-09-30', 0)).toBe(0)
    expect(hashIndex('2026-09-30', -5)).toBe(0)
    expect(hashIndex('2026-09-30', Number.NaN)).toBe(0)
  })

  it('不同日期大概率落到不同院校（轮换不是恒定值）', () => {
    const set = new Set<number>()
    for (let d = 1; d <= 28; d++) {
      set.add(hashIndex(`2026-09-${String(d).padStart(2, '0')}`, 18))
    }
    expect(set.size).toBeGreaterThan(3)
  })

  it('与格言选取同款思路：quoteOfDay 与 hashIndex 同源且落在库内', () => {
    const idx = hashIndex('2026-09-30', quotes.length)
    expect(idx).toBeGreaterThanOrEqual(0)
    expect(idx).toBeLessThan(quotes.length)
  })
})
