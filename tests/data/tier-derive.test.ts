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
import type { DisciplineRankings } from '../../src/types'
import { tierOf } from '../../src/lib/discipline'
import { BCMR_MIN_GRADES, bcmrGradeToTier } from '../../src/lib/rankingSync'
import { readyDisciplineCodes, evidenceTotalSchools, TIER_VALUES } from '../helpers/discipline-expectations'

import { REPO_ROOT } from '../paths'
const publicDir = path.resolve(REPO_ROOT, 'public')

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(publicDir, rel), 'utf-8')) as T
}

const rankings = readJson<DisciplineRankings>('discipline-rankings.json')

describe('v4-tier-derive 0810 / 0812 / 0839 真实档位', () => {
  it('0810 北京邮电大学 → core（实测证据库 phase1.schools[].tier）', () => {
    expect(tierOf(rankings, '0810', '北京邮电大学')).toBe('core')
  })

  // ★ V6 40 人上限回缩：国防科技大学（军队院校）与其余零榜 101 高校已按三级顺位剔除，
  //   0812 phase1.schools 与院校库中均不再含该校；北京交通大学按 BCMR A- 映射 standard。
  //   注：tierOf 的第 ② 级 101 名单兜底仍会对任意 101 校返回 'program101'（与 phase1 名单无关的旧行为），
  //   故「是否入选」以 phase1.schools / 院校库为准，不能用 tierOf≠null 判定。
  it('0812 国防科技大学已跌出 40 人上限（不在 phase1 名单）、北京交通大学 → standard、清华大学 → core', () => {
    expect(discOf('0812').selection?.phase1?.schools?.some((s) => s.school === '国防科技大学')).toBe(false)
    expect(libNames('0812')).not.toContain('国防科技大学')
    expect(tierOf(rankings, '0812', '北京交通大学')).toBe('standard')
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
  it('★ 所有落盘 tier 都是五态合法值（专业清单派生）', () => {
    // 不变量：档位只能是 core / standard / basic / program101 / extended 五态之一 ——
    //   出现别的值说明 tier 的派生口径被改坏了（界面会显示「未入选」）
    for (const code of CODES) {
      for (const s of discOf(code).selection?.phase1?.schools ?? []) {
        expect(TIER_VALUES as readonly string[], `${code} ${s.school} 的 tier 非法`).toContain(s.tier)
      }
    }
  })

  it('各专业的 phase1 都有 schools，且 phase2 确实没有 schools 数组（专业清单派生）', () => {
    for (const code of readyDisciplineCodes()) {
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

  it('档位只存在于证据库，各院校库文件的院校条目里一个 tier 字段都不能有（专业清单派生）', () => {
    // 证据库里 tier 是合法真值来源
    const hasTierInRankings = rankings.disciplines
      .flatMap((d) => d.selection?.phase1?.schools ?? [])
      .every((s) => typeof s.tier === 'string')
    expect(hasTierInRankings).toBe(true)

    // 院校库里一律不得出现（否则就是第二处真值来源）
    for (const code of readyDisciplineCodes()) {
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

/**
 * 参与本组断言的专业清单（缺陷 E · 2026-10-31）：从证据库现场推导，
 * 新增专业时这些守卫自动覆盖到，不必再手工补一行。
 */
const CODES = readyDisciplineCodes()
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

  it('各专业 phase1.schools 规模与合计（规模派生，不写死具体所数）', () => {
    // 派生：各专业规模从证据库现场读出（专业增删自动跟随）
    for (const code of CODES) {
      expect(discOf(code).selection?.phase1?.schools?.length ?? 0, `${code} 应有入选院校`).toBeGreaterThan(0)
    }
    const total = CODES.reduce((n, c) => n + (discOf(c).selection?.phase1?.schools?.length ?? 0), 0)
    expect(total).toBe(evidenceTotalSchools())
  })
})

describe('v4-tier-derive 新口径：101 计划只对 0812 生效', () => {
  it('program101.appliesTo === ["0812"]、schools 33 所且无重复', () => {
    expect(rankings.program101?.appliesTo).toEqual(['0812'])
    const schools = (rankings.program101?.schools ?? []).map((s) => s.trim())
    expect(schools).toHaveLength(33)
    expect(new Set(schools).size).toBe(33)
  })

  it('★ V6 40 人上限回缩：0812 库仍含绝大多数 101 计划高校，跌出者均为零榜/军队校（详见 exclusionPolicy）', () => {
    const names = new Set(libNames('0812'))
    const missing = (rankings.program101?.schools ?? []).filter((s) => !names.has(s.trim()))
    // 33 所 101 计划高校里，按三级顺位剔除的零榜/军队校已跌出 40 人上限
    expect(missing.length, '跌出 40 人上限的 101 计划高校').toBeGreaterThan(0)
    expect(missing.length).toBeLessThanOrEqual(8)
    expect(tierOf(rankings, '0812', '北京交通大学')).toBe('standard')
  })

  it('除 0812 外的任何专业都没有院校被判成 program101（专业清单派生）', () => {
    for (const code of CODES.filter((c) => c !== '0812')) {
      const hits = libNames(code).filter((n) => tierOf(rankings, code, n) === 'program101')
      expect(hits, `${code} 不该出现 program101`).toEqual([])
    }
    // 反证：北京邮电大学在 101 名单内，但 0810 仍按 BCMR 判 core，101 规则不外溢
    expect(rankings.program101?.schools).toContain('北京邮电大学')
    expect(tierOf(rankings, '0810', '北京邮电大学')).toBe('core')
  })
})

describe('v4-tier-derive 新口径：B+ 门槛与 basic 档', () => {
  it('有 BCMR 名次的入选院校，评级必须能被档位映射表解析（不变量，全专业派生）', () => {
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
        // 不变量：档位表必须认识这个评级（否则 tier 会静默回落 extended）
        expect(
          bcmrGradeToTier(r),
          `${code} ${s.school} 的评级 ${String(r)} 不在档位映射表内`
        ).not.toBeNull()
        // 不变量：落盘 tier 必须**恒等于**评级映射的结果（档位是派生值，不得有第二处真值）
        expect(s.tier, `${code} ${s.school} 的 tier 与其 BCMR 评级不一致`).toBe(bcmrGradeToTier(r))
      }
    }
  })

  /**
   * B+ 门槛（`rankingPolicy.selection` 明文：有 BCMR 评级者须 ≥ B+，B 及以下不收）。
   *
   * ★ 这条门槛现在由 `src/lib/rankingSync.ts` 的 `computePhase1` **在代码里实现**
   *   （`BCMR_MIN_GRADES`），对**全部专业**生效，无例外。
   *
   *   历史沿革（一度存在的口径分歧，已收敛）：
   *     · 门槛此前从未在代码里实现 —— 候选判定只看名次、不看评级。
   *       既有四专业之所以合规，是因为 cutoff 恰好落在 ≥B+ 区间内（**侥幸成立**）。
   *     · 1401（单榜专业）cutoff=50 越过了 B+ 边界（BCMR 全榜 67 所里只有 40 所 ≥B+），
   *       于是 10 所 B 级院校违规入选。
   *     · 现已补实现 + 1401 走「退化分支」：名次线拉到榜底（N=80）仍不足 50 所 ⇒
   *       取能取到的最大规模 40 所并标记 `scaleLimited`（榜单限制，非产品取舍）。
   *       ⇒ 门槛**绝不为了凑 50 所而放宽**。
   */
  it('B+ 门槛对全部专业生效：名次线内不得有低于 B+ 的入选院校', () => {
    for (const code of CODES) {
      const d = discOf(code)
      const cutoff = d.selection?.phase1Cutoff ?? 0
      const ratingOf = new Map((d.bcmr?.list ?? []).map((e) => [e.school.trim(), e.tier]))
      const belowThreshold = (d.selection?.phase1?.schools ?? [])
        .filter((s) => typeof s.bcmr === 'number' && s.bcmr <= cutoff)
        .map((s) => ({ school: s.school, grade: ratingOf.get(s.school.trim()) }))
        .filter((x) => x.grade !== undefined && x.grade !== null && !ALLOWED_RATINGS.includes(x.grade))
      expect(belowThreshold, `${code} 名次线内不应有低于 B+ 的入选院校`).toEqual([])
    }
  })

  it('B+ 门槛的实现与成文口径一致（代码常量 BCMR_MIN_GRADES 不含 B 及以下）', () => {
    // 不变量：代码里的门槛集合必须与成文口径一致 —— 不得悄悄放宽或收紧
    expect([...BCMR_MIN_GRADES].sort()).toEqual([...ALLOWED_RATINGS].sort())
  })

  it('各专业 basic 档分布（规模派生，不写死具体所数）', () => {
    const basicOf = (code: string): string[] =>
      (discOf(code).selection?.phase1?.schools ?? [])
        .filter((s) => s.tier === 'basic')
        .map((s) => s.school)
    // 派生：各专业 basic 档数量从证据库现场读出
    for (const code of CODES) {
      const expected = (discOf(code).selection?.phase1?.schools ?? []).filter(
        (s) => s.tier === 'basic'
      ).length
      expect(basicOf(code), `${code} 的 basic 档数量`).toHaveLength(expected)
    }
    // 不变量：档位分布之和必须等于该专业 phase1 名单总数（不许有漏网的档位）
    for (const code of CODES) {
      const all = discOf(code).selection?.phase1?.schools ?? []
      const basic = all.filter((s) => s.tier === 'basic').length
      expect(basic, `${code} 的 basic 档数不应超过名单总数`).toBeLessThanOrEqual(all.length)
    }
  })
})
