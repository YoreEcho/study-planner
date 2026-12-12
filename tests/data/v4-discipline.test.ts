/**
 * V4 多专业（P2）· 纯函数层：src/lib/discipline.ts
 *
 * 目的：锁住「档位是派生值、目录永不抛错」这两条硬口径。
 * 这里只测纯函数，不碰磁盘、不碰 electron。
 */
import { describe, expect, it } from 'vitest'
import type { Discipline, DisciplineCatalog, DisciplineTier } from '../../src/types'
import {
  DEFAULT_DISCIPLINE_CODE,
  bcmrTierToTier,
  enabledDisciplines,
  findDiscipline,
  isDisciplineTier,
  normalizeDiscipline,
  normalizeDisciplineCatalog,
  resolveDiscipline,
  tierMissingText,
  tierRuleText,
  tierShort,
  tierText
} from '../../src/lib/discipline'

/** 造一条最小可用专业（缺的字段交给 normalizeDiscipline 兜底） */
function rawDiscipline(over: Partial<Discipline> & { code: string }): unknown {
  return {
    name: `专业-${over.code}`,
    library: `universities-${over.code}.json`,
    ...over
  }
}

/** 造一个最小可用目录；disciplines 允许塞脏数据以测剔除 */
function rawCatalog(disciplines: unknown[], defaultCode?: string): unknown {
  return {
    schemaVersion: 2,
    version: 'test',
    updatedAt: '2026-10-01',
    ...(defaultCode === undefined ? {} : { defaultCode }),
    disciplines
  }
}

describe('v4-discipline 常量与类型守卫', () => {
  it("DEFAULT_DISCIPLINE_CODE === '0000'（中性兜底通用代码，与 store 同源）", () => {
    expect(DEFAULT_DISCIPLINE_CODE).toBe('0000')
  })

  it("isDisciplineTier：五态 core / standard / basic / program101 / extended 全为 true；'A+' / '' / null / undefined 为 false", () => {
    // 2026-10-02 新口径：basic（有 BCMR 评级但低于 A）与 program101（101 计划）都是合法档位
    expect(isDisciplineTier('core')).toBe(true)
    expect(isDisciplineTier('standard')).toBe(true)
    expect(isDisciplineTier('basic')).toBe(true)
    expect(isDisciplineTier('program101')).toBe(true)
    expect(isDisciplineTier('extended')).toBe(true)
    // 'A+' 是 BCMR 评级，不是档位 —— 两者不可混用
    expect(isDisciplineTier('A+')).toBe(false)
    expect(isDisciplineTier('')).toBe(false)
    expect(isDisciplineTier(null)).toBe(false)
    expect(isDisciplineTier(undefined)).toBe(false)
  })
})

describe('v4-discipline bcmrTierToTier（五态口径：A+ → core、A → standard、其它非空评级 → basic）', () => {
  it("'A+' → core、'A' → standard", () => {
    expect(bcmrTierToTier('A+')).toBe('core')
    expect(bcmrTierToTier('A')).toBe('standard')
  })

  it("'A-' / 'B+' → basic（2026-10-02 新口径：有 BCMR 评级但低于 A 的归 basic，避免出现「未入选」的空洞显示）", () => {
    // 名次线放宽到 20 后，0839 / 0816 各自进来一批 BCMR 评为 B+ 的院校（同济大学、杭州电子科技大学等）。
    // 它们「有评级但低于 A」，归 basic；归 null 会让界面显示「未入选」，看着像数据缺失，
    // 归 extended 又违反 extended「无 BCMR 评级」的定义，故只能是 basic。
    expect(bcmrTierToTier('A-')).toBe('basic')
    expect(bcmrTierToTier('B+')).toBe('basic')
    expect(bcmrTierToTier('B')).toBe('basic')
    expect(bcmrTierToTier('')).toBeNull()
    expect(bcmrTierToTier(null)).toBeNull()
    expect(bcmrTierToTier(undefined)).toBeNull()
  })
})

describe('v4-discipline 档位文案', () => {
  const ALL: DisciplineTier[] = ['core', 'standard', 'basic', 'program101', 'extended']

  it('tierText / tierShort 五档中文文案非空且互不相同', () => {
    const texts = ALL.map((t) => tierText(t))
    const shorts = ALL.map((t) => tierShort(t))
    for (const t of [...texts, ...shorts]) {
      expect(typeof t).toBe('string')
      expect(t.length).toBeGreaterThan(0)
    }
    expect(new Set(texts).size).toBe(5)
    expect(new Set(shorts).size).toBe(5)
  })

  it('tierMissingText() 非空，且与五档文案都不相同（绝不用「扩展档」顶替「未入选」）', () => {
    const missing = tierMissingText()
    expect(missing.length).toBeGreaterThan(0)
    expect(missing).not.toBe(tierText('extended'))
    expect(missing).not.toBe(tierShort('extended'))
    expect(ALL.map((t) => tierText(t))).not.toContain(missing)
    expect(ALL.map((t) => tierShort(t))).not.toContain(missing)
  })
})

describe('v4-discipline tierRuleText（五档口径文案）', () => {
  it('五个键齐全且逐字透传 rankingPolicy.tier', () => {
    const raw = rawCatalog([rawDiscipline({ code: '0810', order: 1 })]) as Record<string, unknown>
    const rp = {
      primary: [],
      crossCheck: [],
      statement: 's',
      evidenceFile: 'e',
      selection: 'sel',
      tier: {
        core: 'A+ 口径',
        standard: 'A 口径',
        basic: '达标口径',
        program101: '101 计划口径',
        extended: '扩展口径'
      },
      conflictHandling: 'c'
    }
    const cat = normalizeDisciplineCatalog({ ...raw, rankingPolicy: rp })
    expect(tierRuleText(cat)).toEqual({
      core: 'A+ 口径',
      standard: 'A 口径',
      basic: '达标口径',
      program101: '101 计划口径',
      extended: '扩展口径'
    })
  })

  it('缺 rankingPolicy / tier 缺键 → 五键全回落空串（不另造词、不抛错）', () => {
    const empty = { core: '', standard: '', basic: '', program101: '', extended: '' }
    expect(tierRuleText(null)).toEqual(empty)
    expect(tierRuleText(undefined)).toEqual(empty)
    expect(tierRuleText({} as DisciplineCatalog)).toEqual(empty)
    expect(
      tierRuleText(normalizeDisciplineCatalog(rawCatalog([rawDiscipline({ code: '0810', order: 1 })])))
    ).toEqual(empty)
    // 只有三键的旧种子：走归一化后补出来的 basic / program101 为空串，不猜文案
    const legacy = normalizeDisciplineCatalog({
      ...(rawCatalog([rawDiscipline({ code: '0810', order: 1 })]) as Record<string, unknown>),
      rankingPolicy: { tier: { core: 'A+', standard: 'A', extended: 'E' } }
    })
    expect(tierRuleText(legacy)).toEqual({
      core: 'A+',
      standard: 'A',
      basic: '',
      program101: '',
      extended: 'E'
    })
  })
})

describe('v4-discipline normalizeDiscipline', () => {
  it('缺 code / name / library 的条目一律剔除；null / 非对象同样剔除', () => {
    expect(normalizeDiscipline(null)).toBeNull()
    expect(normalizeDiscipline(undefined)).toBeNull()
    expect(normalizeDiscipline(42)).toBeNull()
    expect(normalizeDiscipline('x')).toBeNull()
    expect(normalizeDiscipline([])).toBeNull()
    expect(normalizeDiscipline({ name: '无名', library: 'a.json' })).toBeNull() // 缺 code
    expect(normalizeDiscipline({ code: '0810', library: 'a.json' })).toBeNull() // 缺 name
    expect(normalizeDiscipline({ code: '0810', name: 'X' })).toBeNull() // 缺 library
    expect(normalizeDiscipline({ code: '', name: 'X', library: 'a.json' })).toBeNull() // 空 code
  })

  it('最小可用条目被补齐默认字段（order=999 / enabled=true / grasSubjectAvailable=false）', () => {
    const d = normalizeDiscipline(rawDiscipline({ code: '0810' }))
    expect(d).not.toBeNull()
    expect(d!.code).toBe('0810')
    expect(d!.majorName).toBe('专业-0810') // 缺 majorName 时回落 name
    expect(d!.majorCode).toBe('')
    expect(d!.category).toBe('')
    expect(d!.order).toBe(999)
    expect(d!.enabled).toBe(true) // 缺失视为启用
    expect(d!.isDefault).toBe(false)
    expect(d!.grasSubject).toBeNull()
    expect(d!.grasSubjectAvailable).toBe(false)
  })
})

describe('v4-discipline normalizeDisciplineCatalog', () => {
  it('脏数据逐条剔除，剩下的按 order 升序', () => {
    const cat = normalizeDisciplineCatalog(
      rawCatalog([
        null,
        1,
        'x',
        { name: '缺 code' },
        rawDiscipline({ code: '0812', order: 2 }),
        rawDiscipline({ code: '0810', order: 1, isDefault: true })
      ])
    )
    expect(cat.disciplines.map((d) => d.code)).toEqual(['0810', '0812'])
    expect(cat.defaultCode).toBe('0810') // 无 defaultCode 时取 isDefault 那条
  })

  it('全脏 / 非对象 / 非数组 → 回落内置最小目录（只含 0810），永不抛错', () => {
    for (const bad of [null, undefined, 42, 'x', [], {}, { disciplines: 'x' }, { disciplines: [] }]) {
      const cat = normalizeDisciplineCatalog(bad)
      expect(cat.disciplines).toHaveLength(1)
      expect(cat.disciplines[0]!.code).toBe(DEFAULT_DISCIPLINE_CODE)
      expect(cat.defaultCode).toBe(DEFAULT_DISCIPLINE_CODE)
      expect(cat.disciplines[0]!.enabled).toBe(true)
      expect(cat.disciplines[0]!.isDefault).toBe(true)
      expect(cat.version).toBe('builtin-fallback')
      expect(cat.rankingPolicy.statement.length).toBeGreaterThan(0)
    }
  })

  it('defaultCode 缺失且无 isDefault → 取 order 最小那条；enabled=false 被保留但不参与解析', () => {
    const cat = normalizeDisciplineCatalog(
      rawCatalog([rawDiscipline({ code: '0816', order: 4 }), rawDiscipline({ code: '0812', order: 2 })])
    )
    expect(cat.defaultCode).toBe('0812')
    const disabled = normalizeDisciplineCatalog(
      rawCatalog([rawDiscipline({ code: '0810', order: 1, enabled: false })], '0810')
    )
    expect(disabled.disciplines[0]!.enabled).toBe(false)
  })
})

describe('v4-discipline enabledDisciplines / findDiscipline', () => {
  it('enabledDisciplines 只返回 enabled === true 的条目', () => {
    const cat = normalizeDisciplineCatalog(
      rawCatalog([
        rawDiscipline({ code: '0810', order: 1, enabled: true }),
        rawDiscipline({ code: '0812', order: 2, enabled: false }),
        rawDiscipline({ code: '0839', order: 3 })
      ])
    ) as DisciplineCatalog
    expect(enabledDisciplines(cat).map((d) => d.code)).toEqual(['0810', '0839'])
    expect(enabledDisciplines(null)).toEqual([])
    expect(enabledDisciplines(undefined)).toEqual([])
    expect(enabledDisciplines({} as DisciplineCatalog)).toEqual([])
  })

  it('findDiscipline 命中返回该条，未命中 / catalog 非法返回 null', () => {
    const cat = normalizeDisciplineCatalog(rawCatalog([rawDiscipline({ code: '0810', order: 1 })]))
    expect(findDiscipline(cat, '0810')!.code).toBe('0810')
    expect(findDiscipline(cat, '9999')).toBeNull()
    expect(findDiscipline(null, '0810')).toBeNull()
    expect(findDiscipline(undefined, '0810')).toBeNull()
  })
})

describe('v4-discipline resolveDiscipline 回落顺序', () => {
  const cat = normalizeDisciplineCatalog(
    rawCatalog(
      [
        rawDiscipline({ code: '0810', order: 1, isDefault: true, enabled: true }),
        rawDiscipline({ code: '0812', order: 2, enabled: true }),
        rawDiscipline({ code: '0839', order: 3, enabled: false })
      ],
      '0810'
    )
  )

  it('code 命中且 enabled → 它；未启用 / 不存在 → defaultCode', () => {
    expect(resolveDiscipline(cat, '0812')!.code).toBe('0812')
    expect(resolveDiscipline(cat, '0839')!.code).toBe('0810') // 未启用 → 回落默认
    expect(resolveDiscipline(cat, '9999')!.code).toBe('0810')
    expect(resolveDiscipline(cat, '')!.code).toBe('0810')
  })

  it('code 为空 / null / undefined → defaultCode', () => {
    expect(resolveDiscipline(cat)!.code).toBe('0810')
    expect(resolveDiscipline(cat, null)!.code).toBe('0810')
    expect(resolveDiscipline(cat, undefined)!.code).toBe('0810')
  })

  it('默认专业未启用 → 首条 enabled；全部未启用 → null；catalog 非法 → null', () => {
    const defDisabled = normalizeDisciplineCatalog(
      rawCatalog(
        [rawDiscipline({ code: '0810', order: 1, enabled: false }), rawDiscipline({ code: '0812', order: 2 })],
        '0810'
      )
    )
    expect(resolveDiscipline(defDisabled)!.code).toBe('0812')

    const allDisabled = normalizeDisciplineCatalog(
      rawCatalog([rawDiscipline({ code: '0810', order: 1, enabled: false })], '0810')
    )
    expect(resolveDiscipline(allDisabled)).toBeNull()
    expect(resolveDiscipline(null)).toBeNull()
    expect(resolveDiscipline(undefined)).toBeNull()
  })
})
