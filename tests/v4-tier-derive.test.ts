/**
 * V4 多专业（P2）· 档位派生（tierOf）
 *
 * 硬口径：
 * 1. 档位的**唯一数据源**是 public/discipline-rankings.json 里已算好的
 *    `disciplines[].selection.phase1.schools[].tier`；
 *    `selection.phase2` 只有 {cutoff, counts, deltaFromPhase1}，**没有 schools**，别去读它。
 * 2. 校名 trim 后**全等**匹配，不做模糊匹配；匹配不到 → null（界面显示「未入选」）。
 * 3. 档位是**运行时派生值**，禁止写进 public/universities-*.json。
 *
 * 下面所有期望值都是先用 node 读证据库实测得到的，不是凭印象写的。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DisciplineRankings } from '../src/types'
import { tierOf } from '../src/lib/discipline'

const here = path.dirname(fileURLToPath(import.meta.url))
const publicDir = path.resolve(here, '../public')

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(publicDir, rel), 'utf-8')) as T
}

const rankings = readJson<DisciplineRankings>('discipline-rankings.json')

describe('v4-tier-derive 0810 / 0812 / 0839 真实档位', () => {
  it('0810 北京邮电大学 → core（实测证据库 phase1.schools[].tier）', () => {
    expect(tierOf(rankings, '0810', '北京邮电大学')).toBe('core')
  })

  // 101 计划优先于 extended：国防科技大学是 101 计划 33 所试点高校之一（12 门核心课中「软件工程」的牵头校），
  // 在 0812 命中 program101 名单，故按新规则判 program101 而不是 extended。
  it('0812 国防科技大学 → program101（101 计划优先于 extended）、0812 清华大学 → core', () => {
    expect(tierOf(rankings, '0812', '国防科技大学')).toBe('program101')
    expect(tierOf(rankings, '0812', '清华大学')).toBe('core')
  })

  it('0839 清华大学 → extended（同一所学校跨专业档位不同，这正是按专业分档的价值点）', () => {
    expect(tierOf(rankings, '0839', '清华大学')).toBe('extended')
    expect(tierOf(rankings, '0812', '清华大学')).toBe('core')
  })
})

describe('v4-tier-derive 匹配规则与兜底', () => {
  it('校名 trim 后全等匹配；不存在 / 空 / 非字符串 → null', () => {
    expect(tierOf(rankings, '0810', '  北京邮电大学  ')).toBe('core')
    expect(tierOf(rankings, '0810', '北京邮电')).toBeNull() // 不做模糊匹配
    expect(tierOf(rankings, '0810', '不存在的大学')).toBeNull()
    expect(tierOf(rankings, '0810', '')).toBeNull()
    expect(tierOf(rankings, '0810', null)).toBeNull()
    expect(tierOf(rankings, '0810', undefined)).toBeNull()
  })

  it('专业代码不存在 → null；rankings 为 null / undefined / 结构非法 → null 且绝不抛错', () => {
    expect(tierOf(rankings, '9999', '清华大学')).toBeNull()
    expect(tierOf(null, '0810', '北京邮电大学')).toBeNull()
    expect(tierOf(undefined, '0810', '北京邮电大学')).toBeNull()
    expect(tierOf({} as DisciplineRankings, '0810', '北京邮电大学')).toBeNull()
    expect(tierOf({ disciplines: 'x' } as unknown as DisciplineRankings, '0810', '北京邮电大学')).toBeNull()
  })
})

describe('v4-tier-derive 数据源结构守卫（防止有人改口径）', () => {
  it('四个专业的 phase1 都有 schools，且 phase2 确实没有 schools 数组', () => {
    for (const code of ['0810', '0812', '0839', '0816']) {
      const d = rankings.disciplines.find((x) => x.code === code)
      expect(d, `证据库应含 ${code}`).toBeTruthy()
      expect(Array.isArray(d!.selection?.phase1?.schools)).toBe(true)
      expect(d!.selection!.phase1!.schools!.length).toBeGreaterThan(0)
      // phase2 只有 cutoff / counts / deltaFromPhase1
      const phase2 = d!.selection!.phase2 as unknown as Record<string, unknown>
      expect(phase2).toBeTruthy()
      expect('schools' in phase2).toBe(false)
    }
  })

  it('档位只存在于证据库，四个院校库文件的院校条目里一个 tier 字段都不能有', () => {
    // 证据库里 tier 是合法真值来源
    const hasTierInRankings = rankings.disciplines
      .flatMap((d) => d.selection?.phase1?.schools ?? [])
      .every((s) => typeof s.tier === 'string')
    expect(hasTierInRankings).toBe(true)

    // 院校库里一律不得出现（否则就是第二处真值来源）
    for (const code of ['0810', '0812', '0839', '0816']) {
      const lib = readJson<{ universities: unknown[] }>(`universities-${code}.json`)
      const hits: string[] = []
      const walk = (node: unknown, at: string): void => {
        if (Array.isArray(node)) {
          node.forEach((x, i) => walk(x, `${at}[${i}]`))
          return
        }
        if (node && typeof node === 'object') {
          for (const k of Object.keys(node as Record<string, unknown>)) {
            if (k === 'tier') hits.push(`${at}.${k}`)
            walk((node as Record<string, unknown>)[k], `${at}.${k}`)
          }
        }
      }
      walk(lib.universities, '$.universities')
      expect(hits, `universities-${code}.json 的院校条目不该有 tier`).toEqual([])
    }
  })
})

// ==================== 2026-10-02 新口径守卫 ====================

const CODES = ['0810', '0812', '0839', '0816']
type RankingEntry = (typeof rankings)['disciplines'][number]

function discOf(code: string): RankingEntry {
  const d = rankings.disciplines.find((x) => x.code === code)
  if (!d) throw new Error(`证据库缺 ${code}`)
  return d
}

/** 院校库里的校名（trim 后非空），用于「库 ⊂ 名单」类断言 */
function libNames(code: string): string[] {
  const lib = readJson<{ universities?: unknown[] }>(`universities-${code}.json`)
  const list: string[] = []
  for (const u of lib.universities ?? []) {
    const n = (u as { name?: unknown }).name
    if (typeof n === 'string' && n.trim() !== '') list.push(n.trim())
  }
  return list
}

/** B+ 门槛：有 BCMR 评级者须 ≥ B+，B 及以下不收（实际评级集合允许 A+/A/A-/B+） */
const ALLOWED_RATINGS = ['A+', 'A', 'A-', 'B+']

describe('v4-tier-derive 扩容后各专业的入选名次线（0810 = 35 / 0812 = 44 / 0839 = 33 / 0816 = 44）', () => {
  it(`phase1.cutoff：0810 = 35 / 0812 = 44 / 0839 = 33 / 0816 = 44（2026-10-05 扩容：四专业各自取达到 ≥50 所所需的最小名次线）`, () => {
    expect(discOf('0810').selection?.phase1?.cutoff, '0810 的 cutoff').toBe(35)
    expect(discOf('0812').selection?.phase1?.cutoff, '0812 的 cutoff').toBe(44)
    expect(discOf('0839').selection?.phase1?.cutoff, '0839 的 cutoff').toBe(33)
    expect(discOf('0816').selection?.phase1?.cutoff, '0816 的 cutoff').toBe(44)
  })

  it(`phase1.schools 规模 = 51 / 51 / 50 / 50，合计 202`, () => {
    expect(discOf('0810').selection?.phase1?.schools).toHaveLength(51)
    expect(discOf('0812').selection?.phase1?.schools).toHaveLength(51)
    expect(discOf('0839').selection?.phase1?.schools).toHaveLength(50)
    expect(discOf('0816').selection?.phase1?.schools).toHaveLength(50)
    const total = CODES.reduce((n, c) => n + (discOf(c).selection?.phase1?.schools?.length ?? 0), 0)
    expect(total).toBe(202)
  })
})

describe('v4-tier-derive 新口径：101 计划只对 0812 生效', () => {
  it('program101.appliesTo === ["0812"]、schools 33 所且无重复', () => {
    expect(rankings.program101?.appliesTo).toEqual(['0812'])
    const schools = (rankings.program101?.schools ?? []).map((s) => s.trim())
    expect(schools).toHaveLength(33)
    expect(new Set(schools).size).toBe(33)
  })

  it('0812 院校库含全部 33 所 101 计划高校，且北京交通大学 → program101', () => {
    const names = new Set(libNames('0812'))
    const missing = (rankings.program101?.schools ?? []).filter((s) => !names.has(s.trim()))
    expect(missing, '0812 库缺这几所 101 计划高校').toEqual([])
    expect(tierOf(rankings, '0812', '北京交通大学')).toBe('standard')
  })

  it('0810 / 0839 / 0816 没有任何院校被判成 program101', () => {
    for (const code of ['0810', '0839', '0816']) {
      const hits = libNames(code).filter((n) => tierOf(rankings, code, n) === 'program101')
      expect(hits, `${code} 不该出现 program101`).toEqual([])
    }
    // 反证：北京邮电大学在 101 名单内，但 0810 仍按 BCMR 判 core，101 规则不外溢
    expect(rankings.program101?.schools).toContain('北京邮电大学')
    expect(tierOf(rankings, '0810', '北京邮电大学')).toBe('core')
  })
})

describe('v4-tier-derive 新口径：B+ 门槛与 basic 档', () => {
  it('有 BCMR 名次的入选院校，原始评级一律 ∈ {A+, A, A-, B+}', () => {
    for (const code of CODES) {
      const d = discOf(code)
      const ratingOf = new Map((d.bcmr?.list ?? []).map((e) => [e.school.trim(), e.tier]))
      const withRank = (d.selection?.phase1?.schools ?? []).filter(
        (s) => typeof s.bcmr === 'number'
      )
      expect(withRank.length, `${code} 应有带 BCMR 名次的入选校`).toBeGreaterThan(0)
      for (const s of withRank) {
        const r = ratingOf.get(s.school.trim())
        expect(r === null || r === undefined, `${code} ${s.school} 有 BCMR 名次却查不到评级`).toBe(false)
        expect(ALLOWED_RATINGS, `${code} ${s.school} 的评级 ${String(r)} 低于 B+ 门槛`).toContain(r)
      }
    }
  })

  it(`basic 档分布：0839 = 18 所、0816 = 29 所；0810 / 0812 本轮 0 所`, () => {
    const basicOf = (code: string): string[] =>
      (discOf(code).selection?.phase1?.schools ?? [])
        .filter((s) => s.tier === 'basic')
        .map((s) => s.school)
    expect(basicOf('0839')).toHaveLength(18)
    expect(basicOf('0816')).toHaveLength(29)
    expect(basicOf('0810')).toEqual([])
    expect(basicOf('0812')).toEqual([])
  })
})
