/**
 * V2 增量测试：格言库扩充与选取规则（F22，独立于 QA 用例）
 * 覆盖：≥300 条、id 1..N 连续、text 全库去重、topic 五类合法且全覆盖、
 *       FNV-1a 标准向量、quoteOfDay 同日确定性、pickRandomExcept 排除当前且结果在库内
 */
import { describe, expect, it } from 'vitest'
import { fnv1a, pickRandomExcept, quoteOfDay, quotes } from '../../src/data/quotes'

const TOPICS = ['study', 'time', 'persist', 'method', 'life'] as const

describe('V2-quotes 库规模与数据质量（≥300 条）', () => {
  it('内置格言 ≥ 300 条', () => {
    expect(quotes.length).toBeGreaterThanOrEqual(300)
  })

  it('id 从 1 连续编号到 N（无跳号、无重复）', () => {
    const ids = quotes.map((q) => q.id)
    expect(ids).toEqual(Array.from({ length: quotes.length }, (_, i) => i + 1))
  })

  it('text 全库去重', () => {
    const texts = new Set(quotes.map((q) => q.text))
    expect(texts.size).toBe(quotes.length)
  })

  it('每条都有合法 topic，且五类均有分布', () => {
    const seen = new Set<string>()
    for (const q of quotes) {
      expect(TOPICS).toContain(q.topic)
      if (q.topic) seen.add(q.topic)
    }
    expect(seen.size).toBe(5)
  })
})

describe('V2-quotes FNV-1a 与当日选取', () => {
  it('fnv1a 符合标准向量（空串 = offset basis；"a" = 0xe40c292c）', () => {
    expect(fnv1a('')).toBe(2166136261)
    expect(fnv1a('a')).toBe(0xe40c292c)
    expect(fnv1a('foobar')).toBe(0xbf9cf968)
  })

  it('quoteOfDay 同日多次调用恒同一条（确定性）', () => {
    const first = quoteOfDay('2026-09-29')
    for (let i = 0; i < 10; i++) {
      expect(quoteOfDay('2026-09-29').id).toBe(first.id)
    }
    // 不同日期可不同（抽样但不强制不同——哈希自然分布）
    expect(quotes).toContain(quoteOfDay('2026-01-01'))
  })
})

describe('V2-quotes 换一条（内存态随机）', () => {
  it('pickRandomExcept 始终排除当前 id 且结果来自内置库', () => {
    const currentId = quoteOfDay('2026-09-29').id
    for (let i = 0; i < 50; i++) {
      const q = pickRandomExcept(currentId)
      expect(q.id).not.toBe(currentId)
      expect(quotes).toContain(q)
    }
  })

  it('首条被排除时仍可取到（库 > 1），且 50 次采样覆盖多条', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 50; i++) {
      seen.add(pickRandomExcept(1).id)
    }
    expect(seen.size).toBeGreaterThanOrEqual(10)
    expect(seen.has(1)).toBe(false)
  })
})
