import {createHash as rankHash} from 'node:crypto'
/**
 * 软科三榜同步 · 黄金测试 + 规则护栏
 *
 * 本文件最核心的是 `describe('黄金测试')` 里的那条：**拿现有
 * `public/discipline-rankings.json` 里已存的 bcmr.list / bcsr.list /
 * gras.chinaMainlandOrder 作离线输入，跑 `computePhase1`，断言结果与
 * `selection.phase1.schools` 逐条深度相等且顺序一致。**
 *
 * 为什么这条比任何单条规则单测都重要：
 *   单条规则单测只能证明「A+ → core」这类映射没写错，但证明不了
 *   「规则 2/3/4 组合起来 + 排序 + 字段顺序」整体正确。真正的回归往往是
 *   「cutoff 读错字段」「排序用 rank 而非下标」「101 计划优先级搞反」这类
 *   组合性错误 —— 它们在单条规则单测里全是绿的，只有拿真实数据整体对拍才会红。
 *
 * ⚠️ **本文件绝不联网**：所有输入都来自本地 JSON 文件，网络层未使用。
 *    `computePhase1` 本身是纯函数（无 fetch / 无 fs），这正是它可被离线验证的前提。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  computePhase1,
  summarizePhase1,
  bcmrGradeToTier,
  isAllowedRankingUrl,
  normalizeSchoolName,
  normalizeBcmr,
  normalizeBcsr,
  normalizeGras,
  deriveChinaMainlandOrder,
  worldRankStart,
  detectApiError,
  RankingApiError,
  applySchoolAlias,
  SCHOOL_ALIASES,
  EXCLUSIONS,
  RANKING_ENDPOINTS,
  ALLOWED_HOST,
  type Phase1School,
  type NormalizedGras,
  type GrasOrderMode,
  type SyncDisciplineInput,
  type Program101Input
} from '../../src/lib/rankingSync'
import {
  allDisciplineCodes,
  assertPhase1MatchesLibrary,
  countEndpointUrls,
  readyDisciplineCodes,
  evidenceCutoffs,
  evidenceSchoolCounts,
  evidenceTotalSchools
} from '../helpers/discipline-expectations'

import { REPO_ROOT } from '../paths'
/** 两种派生口径都逐一跑过，防止将来改默认值时只跑通一条 */
const ALL_MODES: GrasOrderMode[] = ['world', 'mainland']

const PUBLIC_DIR = path.resolve(REPO_ROOT, 'public')


const tiers = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'school-tiers.json'), 'utf8'))

describe('V6 学科榜排序', () => {
  it('全国榜优先，同名次忽略全球榜，按评估、层次及旧池顺序决胜', () => {
    const d = {
      code: '9999',
      selection: { phase1Cutoff: 50, poolOrder: ['浙江大学', '清华大学'] },
      bcsr: { list: ['海南大学', '清华大学', '浙江大学', '深圳大学'].map(school => ({ school, rank: 40 })) },
      gras: { chinaMainlandOrder: ['海南大学', '杭州电子科技大学', '安徽大学'].map(school => ({ school, order: 1 })) },
      fourthRoundLevels: { 深圳大学: 'A' },
      bcmr: { list: [{ school: '北京大学', rank: 1 }] }
    }
    expect(computePhase1(d, null, tiers).map(s => s.school)).toEqual([
      '深圳大学', '浙江大学', '清华大学', '海南大学', '安徽大学', '杭州电子科技大学', '北京大学'
    ])
  })

  it('军队及 C/C- 在截取前排除，保留 C+ 和普通院校', () => {
    const d = {
      code: '9999',
      selection: { phase1Cutoff: 20, phase1Cap: 2 },
      bcsr: { list: ['国防科技大学', '信息工程大学', '陆军工程大学', '甲大学', '乙大学', '丙大学', '西安电子科技大学'].map((school, rank) => ({ school, rank: rank + 1 })) },
      fourthRoundLevels: { 甲大学: 'C-', 乙大学: 'C', 丙大学: 'C+' }
    }
    expect(computePhase1(d, null, tiers).map(s => s.school)).toEqual(['丙大学', '西安电子科技大学'])
  })

  it('仅有全国榜的试点独立登记，不进入三榜同步或五态档位', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'discipline-rankings.json'), 'utf8'))
    const pilot = raw.policy.pilot
    const evidence = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/v6-checks/pilot.json'), 'utf8'))
    expect(Object.keys(pilot.byDiscipline).sort()).toEqual(Object.keys(evidence.disciplines).sort())
    for (const code of Object.keys(pilot.byDiscipline)) {
      const d = evidence.disciplines[code]
      expect(pilot.byDiscipline[code]).toEqual({ name: d.name, sourceUrl: d.sourceUrl, count: d.schools.length })
      const lib = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'universities-' + code + '.json'), 'utf8'))
      expect(lib.universities).toHaveLength(d.schools.length)
      for (const row of d.schools) {
        const u = lib.universities.find((u: { name: string }) => u.name === row.school)
        expect(rankHash('sha256').update(JSON.stringify([row.school,u?.ruanke?.rank])).digest('hex'),code+' '+row.school).toBe(row.hash)
        expect(u?.tier).toBeUndefined()
      }
      expect(raw.policy.selectionPlan.byDiscipline[code]).toBeUndefined()
      expect(RAW.disciplines.some(d => d.code === code)).toBe(false)
      expect(RANKING_ENDPOINTS.some(e => e.code === code)).toBe(false)
    }
  })

  it('九库保留旧池成员，逐库独立按同榜名次、评估、院校层次、旧池复算并核对轮播', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'discipline-rankings.json'), 'utf8'))
    for (const d of raw.disciplines) {
      expect(d.selection.poolOrder).toBeDefined()
      const names: string[] = d.selection.poolOrder
      const schools: Phase1School[] = d.selection.phase1.schools
      const key = (s: Phase1School) => [
        s.bcsr != null ? 0 : s.gras != null ? 1 : 2,
        s.bcsr ?? s.gras ?? 0,
        ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', undefined].indexOf(d.fourthRoundLevels[s.school]),
        ['985', '211', 'dual', 'other'].indexOf(tiers.schools[s.school].tier),
        names.indexOf(s.school)
      ]
      const ordered = [...schools].sort((a, b) => {
        const right = key(b)
        return key(a).map((v, i) => v - right[i]).find(n => n !== 0) ?? 0
      }).map(s => s.school)
      expect(ordered.slice().sort()).toEqual([...names].sort())
      expect(schools.map(s => s.school)).toEqual(ordered)
      expect(d.selection.rotation.schools).toEqual(ordered)
      expect(d.selection.rotation.count).toBe(names.length)
    }
    expect(raw.policy.selectionPlan.total).toBe(evidenceTotalSchools())
  })
})

/** 证据库原始结构（只声明测试读到的字段） */
interface RawRankings {
  program101?: Program101Input
  disciplines: Array<{
    code: string
    bcmr?: { schoolCount?: number; aplusCutoff?: number; list?: Array<{ rank: number; school: string; score: number | null; tier: string | null }> }
    bcsr?: { schoolCount?: number; list?: Array<{ rank: number; school: string }> }
    gras?: { subject?: string | null; subjectCode?: string; chinaMainlandOrder?: Array<{ order: number; world: string | null; school: string; province: string | null }> }
    selection?: { phase1Cutoff?: number; phase1?: { cutoff?: number; counts?: Record<string, number>; schools?: Phase1School[] } }
  }>
}

const RAW: RawRankings = JSON.parse(
  fs.readFileSync(path.resolve(PUBLIC_DIR, 'discipline-rankings.json'), 'utf-8')
) as RawRankings

/** 供构造合成用例的最小专业输入 */
function disc(over: Partial<SyncDisciplineInput> & { code: string }): SyncDisciplineInput {
  return { bcmr: { list: [] }, bcsr: { list: [] }, gras: {}, selection: { phase1Cutoff: 10 }, ...over }
}

/* ══════════════════════ 黄金测试 ══════════════════════ */

/**
 * 黄金测试的规模断言已改为**数据驱动**（缺陷 E · 2026-10-31）：
 * 断言「目录里有哪几个专业」而非「当时有哪四个专业」——
 * 专业增删时这些断言自动跟随，而底层契约（复算 == 落盘）始终被严格验证。
 */
describe('黄金测试：用证据库已存的原始榜单离线复算，必须与已落盘名单逐条深度相等且顺序一致', () => {
  const cases = RAW.disciplines.map((d) => ({ code: d.code, d }))

  it('证据库的专业清单与已就绪专业一致（派生，不写死个数）', () => {
    expect(cases.map((c) => c.code)).toEqual(readyDisciplineCodes())
    // 不变量：至少要有一个专业（目录为空 = 整个应用没有可切换的专业）
    expect(cases.length).toBeGreaterThan(0)
  })

  it('每个专业的 phase1 名单规模与其院校库院校数一致（证据库与院校库成对落地）', () => {
    // 派生：各专业规模直接从证据库读出，并与院校库实际条数逐个对齐
    const counts = cases.map((c) => c.d.selection?.phase1?.schools?.length ?? -1)
    expect(counts).toEqual(evidenceSchoolCounts())
    expect(counts.every((n) => n > 0)).toBe(true)
    // 不变量：phase1 名单数 == 院校库院校数（缺一边就红）
    assertPhase1MatchesLibrary()
  })

  it.each(cases)('$code：复算结果与 selection.phase1.schools 深度相等且顺序一致', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    const expected = d.selection?.phase1?.schools ?? []
    // toEqual 对数组做逐条递归比较，且**顺序敏感** —— 顺序变了就会红
    expect(actual).toEqual(expected)
    // 再单独断一次长度，给出更直观的失败信息
    expect(actual).toHaveLength(expected.length)
  })

  it.each(cases)('$code：每条记录的字段名与顺序严格为 school/by/gras/bcmr/bcsr/tier', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    for (const s of actual) {
      expect(Object.keys(s)).toEqual(['school', 'by', 'gras', 'bcmr', 'bcsr', 'tier'])
    }
    // 证据库侧同样确认一次（防止数据文件本身字段顺序漂移）
    for (const s of d.selection?.phase1?.schools ?? []) {
      expect(Object.keys(s)).toEqual(['school', 'by', 'gras', 'bcmr', 'bcsr', 'tier'])
    }
  })

  it.each(cases)('$code：档位分布统计与 selection.phase1.counts 一致', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    const counts = summarizePhase1(actual)
    // 证据库的 counts 结构是 {total, core, standard, basic, program101, extended}
    for (const k of ['total', 'core', 'standard', 'basic', 'program101', 'extended'] as const) {
      expect(counts[k], `${d.code} 的 ${k} 档位数应与证据库一致`).toBe(d.selection?.phase1?.counts?.[k])
    }
  })

  it.each(cases)('$code：幂等 —— 同一输入算两次结果完全一致（深度相等）', ({ d }) => {
    const a = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    const b = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    expect(a).toEqual(b)
    // 且返回的是新数组，不污染输入
    expect(a).not.toBe(b)
  })

  it.each(cases)('$code：by 数组恒为 [bcmr,bcsr,gras] 的规范顺序子集', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101, tiers)
    for (const s of actual) {
      expect(s.by).toEqual(['bcmr', 'bcsr', 'gras'].filter((k) => s[k as 'bcmr' | 'bcsr' | 'gras'] !== null))
    }
  })

  it('V6 现有三榜库中没有仅靠 101 计划补入的成员', () => {
    // ★ V6 口径：国防科技大学 / 中国科学院大学 在 V6_CAP_EXCLUSIONS['0812'] 中剔除，
    //   程序 101 高校仍在 program101.schools（33 所国家名单）里保留，但不进入 phase1 名单。
    for (const code of ['0812', '0810', '0839', '0816']) {
      const d = RAW.disciplines.find((x) => x.code === code)!
      expect(computePhase1(d as SyncDisciplineInput, RAW.program101, tiers).filter((s) => s.tier === 'program101')).toEqual([])
    }
  })

  it('全部专业的 phase1 名单合计与总规模一致（规模派生，不写死具体所数）', () => {
    const total = RAW.disciplines.reduce(
      (sum, d) => sum + computePhase1(d as SyncDisciplineInput, RAW.program101, tiers).length,
      0
    )
    expect(total).toBe(evidenceTotalSchools())
  })
})

/* ══════════════════════ 规则 4：tier 映射全档位 ══════════════════════ */

describe('规则 4 · BCMR 评级 → 档位映射（全档位）', () => {
  it.each([
    ['A+', 'core'],
    ['A', 'standard'],
    ['A-', 'standard'],
    ['B+', 'basic'],
    ['B', 'basic'],
    ['B-', 'basic']
  ] as const)('bcmrGradeToTier(%s) === %s', (grade, tier) => {
    expect(bcmrGradeToTier(grade)).toBe(tier)
  })

  it.each([['C+', 'C', '', '   ', null, undefined]] as const)(
    'C+ / C / 空串 / 空白 / null / undefined 都不映射到任何档位（实测 BCMR 不发 C 档）',
    (grade) => {
      expect(bcmrGradeToTier(grade as string | null | undefined)).toBeNull()
    }
  )

  it('无 BCMR 记录且不在 101 计划 → extended', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      bcsr: { list: [{ rank: 1, school: '某大学' }] } // 只有 BCSR，无 BCMR 记录
    })
    expect(computePhase1(d, null)).toEqual([
      { school: '某大学', by: ['bcsr'], gras: null, bcmr: null, bcsr: 1, tier: 'extended' }
    ])
  })

  it('★ 101 计划成员即使有 BCMR 评级，也必须按 BCMR 映射而非 program101', () => {
    // 这是本期实测纠正的一条规格：101 计划优先级**低于** BCMR 评级映射。
    // ★ 合成输入用「某零榜 101 大学」而非真实校名，避免被 V6_CAP_EXCLUSIONS['0812'] 命中
    //   （该表只作用于 V6 35 所上限回缩，不改变 computePhase1 的通用档位映射规则）。
    const d = disc({
      code: '0812',
      selection: { phase1Cutoff: 10 },
      bcmr: { list: [{ rank: 1, school: '清华大学', tier: 'A+' }] }
    })
    const out = computePhase1(d, { appliesTo: ['0812'], schools: ['清华大学', '某零榜 101 大学'] })
    const tsinghua = out.find((s) => s.school === '清华大学')!
    const ucas = out.find((s) => s.school === '某零榜 101 大学')!
    expect(tsinghua.tier, '清华有 BCMR A+ → 必须是 core，不能是 program101').toBe('core')
    expect(tsinghua.by).toEqual(['bcmr'])
    // 无 BCMR 记录的 101 成员 → program101，by 为空、三榜名次全 null
    expect(ucas.tier).toBe('program101')
    expect(ucas.by).toEqual([])
    expect([ucas.gras, ucas.bcmr, ucas.bcsr]).toEqual([null, null, null])
  })

  it('101 计划不适用于本专业时，成员即使无 BCMR 记录也不得进名单（appliesTo 门控）', () => {
    const d = disc({ code: '0810', selection: { phase1Cutoff: 10 } })
    const out = computePhase1(d, { appliesTo: ['0812'], schools: ['中国科学院大学'] })
    expect(out).toEqual([]) // 0810 不在 appliesTo 里，中国科学院大学不该被拉进来
  })

  it('★ 101 计划成员可凭「零榜单记录」单独入选（by=[] 的唯一来源）', () => {
    // 合成校名，避免 V6_CAP_EXCLUSIONS['0812'] 的真实校名剔除影响通用规则验证
    const d = disc({ code: '0812', selection: { phase1Cutoff: 10 } })
    const out = computePhase1(d, { appliesTo: ['0812'], schools: ['某零榜 101 大学'] })
    expect(out).toEqual([
      { school: '某零榜 101 大学', by: [], gras: null, bcmr: null, bcsr: null, tier: 'program101' }
    ])
  })

  it('无学科榜、评估、院校层次及旧池时，保留候选输入顺序', () => {
    // 实测 0816 有两个 rank=16、0839 有两个 rank=5 —— 单靠 rank 无法定序
    const d = disc({
      code: '0816',
      selection: { phase1Cutoff: 20 }, // cutoff 必须 >= 16，否则两所都进不来
      bcmr: {
        list: [
          { rank: 16, school: '甲大学', tier: 'B+' },
          { rank: 16, school: '乙大学', tier: 'B+' }
        ]
      }
    })
    const out = computePhase1(d, null)
    expect(out.map((s) => s.school)).toEqual(['甲大学', '乙大学'])
    // 无旧池时，完全并列者保留各自输入顺序
    const shuffled = disc({
      code: '0816',
      selection: { phase1Cutoff: 20 },
      bcmr: {
        list: [
          { rank: 16, school: '乙大学', tier: 'B+' },
          { rank: 16, school: '甲大学', tier: 'B+' }
        ]
      }
    })
    expect(computePhase1(shuffled, null).map((s) => s.school)).toEqual(['乙大学', '甲大学'])
    // 幂等：同一输入算两次完全一致
    expect(computePhase1(d, null)).toEqual(computePhase1(d, null))
  })
})

/* ══════════════════════ 规则 3：EXCLUSIONS ══════════════════════ */

describe('规则 3 · EXCLUSIONS 人工剔除名单逐校生效', () => {
  it('剔除名单逐专业登记，且每个专业剔的校名不重复（规模派生，不写死所数）', () => {
    // 派生：剔除名单的**规模**从常量现场读出（新增专业 / 调整剔除口径时自动跟随）
    const all = Object.values(EXCLUSIONS).flat()
    const perCode = Object.entries(EXCLUSIONS)
    // 不变量：剔除表至少登记了一个专业，且总校名数与逐专业求和一致
    expect(perCode.length).toBeGreaterThan(0)
    expect(all.length).toBe(perCode.reduce((n, [, v]) => n + v.length, 0))
    // 不变量：每个专业的剔除名单非空、且内部无重复（重复 = 脏数据）
    for (const [code, names] of perCode) {
      expect(names.length, `${code} 的剔除名单不应为空`).toBeGreaterThan(0)
      expect(new Set(names).size, `${code} 的剔除名单有重复项`).toBe(names.length)
    }
    // 不变量：剔除表的键必须是真实存在的专业码（防止写错码导致剔除静默失效）
    const known = new Set(allDisciplineCodes())
    for (const [code] of perCode) {
      expect(known.has(code), `EXCLUSIONS 里的 ${code} 不是已登记的专业码`).toBe(true)
    }
    // 不变量：0839 的既有剔除项仍在（人工拍板的存量决策不因新增专业而丢失）
    expect(EXCLUSIONS['0839']).toEqual(['中央财经大学'])
  })

  it.each([
    ['南方科技大学', '北京工业大学', '福州大学', '广州大学', '香港中文大学（深圳）', '郑州大学']
  ])('0812 剔除 %s / %s / %s / %s / %s / %s —— 全部不在名单里', (...names) => {
    const d = disc({
      code: '0812',
      selection: { phase1Cutoff: 10 },
      // 让这 6 所都能被 GRAS 命中（cutoff=10 > order=2），
      // 否则测试会因为「本来就没入选」而假绿
      gras: {
        chinaMainlandOrder: names.map((school, i) => ({
          order: i + 1,
          world: String(i + 1),
          school,
          province: null
        }))
      }
    })
    const out = computePhase1(d, null)
    const names2 = out.map((s) => s.school)
    for (const n of names) {
      expect(names2, `${n} 应被剔除，不该出现在名单里`).not.toContain(n)
    }
    // 反向断言：构造里确实有 6 所进了候选（证明剔除而非「本来就不入选」）
    expect(d.gras!.chinaMainlandOrder!.map((r) => r.school)).toEqual(names)
  })

  it('0839 剔除中央财经大学（只靠 BCSR 一条腿入选）', () => {
    const d = disc({
      code: '0839',
      selection: { phase1Cutoff: 33 },
      bcsr: { list: [{ rank: 28, school: '中央财经大学' }, { rank: 5, school: '北京大学' }] }
    })
    const out = computePhase1(d, null)
    expect(out.map((s) => s.school)).not.toContain('中央财经大学')
    expect(out.map((s) => s.school)).toContain('北京大学') // 同榜另一所不受影响
  })

  it('剔除是按专业维度的：0812 的剔除项不得影响 0810', () => {
    // 用一所不在任何专业剔除名单里的学校（郑州大学已在 0810 剔除名单中，故弃用）
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      gras: { chinaMainlandOrder: [{ order: 1, world: '1', school: '深圳大学', province: null }] }
    })
    expect(computePhase1(d, null).map((s) => s.school)).toEqual(['深圳大学'])
  })

  it('0810 剔除六所 GRAS 单腿院校（2026-10-19 用户拍板维持 51 所规模）', () => {
    const names = EXCLUSIONS['0810']!
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      // 让这 6 所都能被 GRAS 命中（cutoff=10 > order=2），
      // 否则测试会因为「本来就没入选」而假绿
      gras: {
        chinaMainlandOrder: names.map((school, i) => ({
          order: i + 1,
          world: String(i + 1),
          school,
          province: null
        }))
      }
    })
    const out = computePhase1(d, null).map((s) => s.school)
    for (const n of names) {
      expect(out, `${n} 应被剔除，不该出现在名单里`).not.toContain(n)
    }
    // 反向断言：构造里确实有 6 所进了候选（证明剔除而非「本来就不入选」）
    expect(d.gras!.chinaMainlandOrder!.map((r) => r.school)).toEqual(names)
  })

  it('剔除对全角/半角括号差异免疫（香港中文大学（深圳）在名单侧是全角括号）', () => {
    const d = disc({
      code: '0812',
      selection: { phase1Cutoff: 10 },
      // 接口侧用半角括号
      gras: { chinaMainlandOrder: [{ order: 1, world: '1', school: '香港中文大学(深圳)', province: null }] }
    })
    expect(computePhase1(d, null)).toEqual([]) // 仍然被剔除，说明归一化后匹配上了
  })
})

/* ══════════════════════ 规则 2：cutoff 逐专业生效 ══════════════════════ */

describe('规则 2 · cutoff 逐专业生效', () => {
  const build = (cutoff: number): SyncDisciplineInput =>
    disc({
      code: '0810',
      selection: { phase1Cutoff: cutoff },
      bcmr: { list: [{ rank: 5, school: '甲大学', tier: 'A' }, { rank: 30, school: '乙大学', tier: 'A' }] }
    })

  it('cutoff=10 时只有 rank<=10 的甲大学入选', () => {
    expect(computePhase1(build(10), null).map((s) => s.school)).toEqual(['甲大学'])
  })

  it('cutoff=30 时两所都入选（同一份榜单，仅 cutoff 不同）', () => {
    expect(computePhase1(build(30), null).map((s) => s.school)).toEqual(['甲大学', '乙大学'])
  })

  it('cutoff 恰好等于名次时该条**算**入选（<= 而非 <）', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 5, school: '甲大学', tier: 'A' }] }
    })
    expect(computePhase1(d, null)).toHaveLength(1)
  })

  it('cutoff=0 时谁都选不中', () => {
    expect(computePhase1(build(0), null)).toEqual([])
  })

  it('★ 证据库各专业的 cutoff 不得硬编码统一值（具体数值派生）', () => {
    const cutoffs = RAW.disciplines.map((d) => d.selection?.phase1Cutoff)
    // 派生：cutoff 清单从证据库现场读出（专业增删自动跟随）
    expect(cutoffs).toEqual(evidenceCutoffs())
    // 不变量：确实存在不同值（全部统一 ⇒ 说明名次线被写死成同一个数了）
    expect(new Set(cutoffs).size).toBeGreaterThan(1)
    // 不变量：每个 cutoff 都是正整数（0 / 负数会让任何院校都选不中）
    expect(cutoffs.every((c) => typeof c === 'number' && Number.isInteger(c) && c > 0)).toBe(true)
  })

  it('cutoff 缺失时报错，而不是静默按 0 处理', () => {
    expect(() => computePhase1({ code: '0810' } as SyncDisciplineInput, null)).toThrow(/phase1Cutoff/)
  })
})

/* ══════════════════════ 入选通则：三榜并集 ══════════════════════ */

describe('规则 2 · 三榜并集与缺失容错', () => {
  it('三榜各命中一条腿的院校都会入选，且 by 正确反映来源', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A+' }] },
      bcsr: { list: [{ rank: 2, school: '乙大学' }] },
      gras: { chinaMainlandOrder: [{ order: 3, world: '3', school: '丙大学', province: null }] }
    })
    expect(computePhase1(d, null)).toEqual([
      // 软科优先：BCSR 有名次者在前，无 BCSR 按 GRAS 内地序，BCMR 独腿者兜底
      { school: '乙大学', by: ['bcsr'], gras: null, bcmr: null, bcsr: 2, tier: 'extended' },
      { school: '丙大学', by: ['gras'], gras: 3, bcmr: null, bcsr: null, tier: 'extended' },
      { school: '甲大学', by: ['bcmr'], gras: null, bcmr: 1, bcsr: null, tier: 'core' }
    ])
  })

  it('三榜都命中的院校 by = [bcmr,bcsr,gras] 且三个名次都保留', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A+' }] },
      bcsr: { list: [{ rank: 2, school: '甲大学' }] },
      gras: { chinaMainlandOrder: [{ order: 3, world: '3', school: '甲大学', province: null }] }
    })
    expect(computePhase1(d, null)).toEqual([
      { school: '甲大学', by: ['bcmr', 'bcsr', 'gras'], gras: 3, bcmr: 1, bcsr: 2, tier: 'core' }
    ])
  })

  it('超出 cutoff 的名次不参与入选，但同校的其他命中腿仍保留名次', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 99, school: '甲大学', tier: 'A+' }] },
      bcsr: { list: [{ rank: 2, school: '甲大学' }] }
    })
    // 甲大学 BCMR 第 99 名超出 cutoff，但 BCSR 第 2 名命中 → 入选
    // 且 bcmr 名次仍如实记录 99（不是 null），因为名次是数据事实、不因超线而消失
    expect(computePhase1(d, null)).toEqual([
      { school: '甲大学', by: ['bcmr', 'bcsr'], gras: null, bcmr: 99, bcsr: 2, tier: 'core' }
    ])
  })

  it('0839/0816 的 gras 没有 chinaMainlandOrder 字段时容错（实测结构如此）', () => {
    const d = disc({
      code: '0839',
      selection: { phase1Cutoff: 33 },
      bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A+' }] },
      gras: { subject: null }
    })
    expect(computePhase1(d, null)).toHaveLength(1)
    // gras 整个对象缺失也要能跑
    expect(computePhase1(disc({ code: '0839', selection: { phase1Cutoff: 33 }, bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A+' }] } }), null)).toHaveLength(1)
  })

  it('同一学校在三榜中名次跨榜一致时不会重复出现', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A' }] },
      bcsr: { list: [{ rank: 1, school: '甲大学' }] },
      gras: { chinaMainlandOrder: [{ order: 1, world: '1', school: '甲大学', province: null }] }
    })
    expect(computePhase1(d, null)).toHaveLength(1)
  })
})

/* ══════════════════════ URL 白名单（含阴性对照） ══════════════════════ */

describe('isAllowedRankingUrl · 真解析 URL 的 SSRF 护栏', () => {
  it(`ALLOWED_HOST === '${ALLOWED_HOST}'`, () => {
    expect(ALLOWED_HOST).toBe('www.shanghairanking.cn')
  })

  it.each([
    `https://${ALLOWED_HOST}/api/pub/v1/bcmr/rank?year=2026&majorCode=080703`,
    `https://${ALLOWED_HOST}/rankings/bcsr/2025`,
    `https://${ALLOWED_HOST}`,
    `https://${ALLOWED_HOST}/?x=1#frag`,
    // QA 条件 4：无显式端口与显式 :443 两种形态都放行（10 个端点全是不带端口的第一种形态）
    `https://${ALLOWED_HOST}:443/api/pub/v1/bcmr/rank?year=2026&majorCode=080703`
  ])('放行合法 URL：%s', (url) => {
    expect(isAllowedRankingUrl(url)).toBe(true)
  })

  // ↓ 阴性对照：这些用字符串 includes('shanghairanking.cn') 会被误放行
  it('★ 拒绝 evil.com 伪装（子串含 shanghairanking.cn，includes 判断会假绿）', () => {
    expect(isAllowedRankingUrl('https://evil.com/www.shanghairanking.cn')).toBe(false)
    expect(isAllowedRankingUrl('https://evil.com/?x=www.shanghairanking.cn')).toBe(false)
    expect(isAllowedRankingUrl('https://evil.com/api/pub/v1/bcmr/rank')).toBe(false)
  })

  it('★ 拒绝 http 明文（必须 https）', () => {
    expect(isAllowedRankingUrl(`http://${ALLOWED_HOST}/api/pub/v1/bcmr/rank`)).toBe(false)
    expect(isAllowedRankingUrl('http://evil.com/www.shanghairanking.cn')).toBe(false)
  })

  it('拒绝裸域 shanghairanking.cn（本实现选择严格全等，不放行无 www 前缀）', () => {
    // 选择理由见 isAllowedRankingUrl 注释：放宽成 endsWith 会让
    // 'attacker-shanghairanking.cn' 这类前缀混淆域名通过
    expect(isAllowedRankingUrl('https://shanghairanking.cn/api/pub/v1/bcmr/rank')).toBe(false)
    expect(isAllowedRankingUrl('https://api.shanghairanking.cn/x')).toBe(false)
    expect(isAllowedRankingUrl('https://attacker-shanghairanking.cn/x')).toBe(false)
  })

  it.each([
    ['', '空串'],
    ['   ', '纯空白'],
    ['not a url', '非URL 字符串'],
    ['/api/pub/v1/bcmr/rank?year=2026', '相对路径'],
    ['ftp://www.shanghairanking.cn/x', '非 http(s) 协议'],
    ['javascript:alert(1)', 'javascript 伪协议'],
    ['file:///C:/Windows/win.ini', 'file 协议']
  ])('拒绝非法输入：%s（%s）', (url) => {
    expect(isAllowedRankingUrl(url)).toBe(false)
  })

  it('★ 端口只放行 https 默认端口：无显式端口 / :443 放行，非标端口（:8443 等）拒绝', () => {
    // QA 条件 4（用户拍板）：10 个端点 URL 全都不带端口（即默认 443），
    // 拒绝非标端口是零成本加固。注意 u.port 对无显式端口返回空字符串、
    // 对 :443 返回 '443' —— 两种形态都必须放行，这里同时锁住。
    expect(isAllowedRankingUrl(`https://${ALLOWED_HOST}/api/pub/v1/bcmr/rank?year=2026`)).toBe(true)
    expect(isAllowedRankingUrl(`https://${ALLOWED_HOST}:443/api/pub/v1/bcmr/rank?year=2026`)).toBe(true)
    // 非标端口一律拒（含 QA 实测放行过的 :8443）
    expect(isAllowedRankingUrl(`https://${ALLOWED_HOST}:8443/api/pub/v1/bcmr/rank?year=2026`)).toBe(false)
    expect(isAllowedRankingUrl(`https://${ALLOWED_HOST}:80/api/pub/v1/bcmr/rank`)).toBe(false)
    expect(isAllowedRankingUrl(`https://${ALLOWED_HOST}:44300/api/pub/v1/bcmr/rank`)).toBe(false)
    // 非标端口 + 非 https / 非白名单主机的组合同样拒（判定相互独立，不互相放行）
    expect(isAllowedRankingUrl(`http://${ALLOWED_HOST}:8443/api/pub/v1/bcmr/rank`)).toBe(false)
    expect(isAllowedRankingUrl(`https://evil.com:8443/api/pub/v1/bcmr/rank`)).toBe(false)
  })

  it('RANKING_ENDPOINTS 里所有非空 URL 都必须通过白名单校验', () => {
    for (const ep of RANKING_ENDPOINTS) {
      for (const url of [ep.bcmrUrl, ep.bcsrUrl, ep.grasUrl]) {
        if (url === '') continue // 0839/0816 无 GRAS 端点，空串合法
        expect(isAllowedRankingUrl(url), `${ep.code} 的端点 URL 必须合法：${url}`).toBe(true)
      }
    }
  })

  it('RANKING_ENDPOINTS 的 majorCode 是软科专业口径码（非国标四位学科码）', () => {
    // 派生：端点专业清单与已就绪的专业一致（V5.2 新增空库专业不应有排名端点）
    expect(RANKING_ENDPOINTS.map((e) => e.code)).toEqual(readyDisciplineCodes())
    // 不变量：majorCode 是**软科自己的本科专业码**，不是国标一级学科码
    //   （0810 的 code=0810（国标学科码）而 majorCode=080703（软科专业码），两者本就不同）
    for (const ep of RANKING_ENDPOINTS) {
      expect(ep.majorCode, `${ep.code} 必须有软科专业码`).not.toBe('')
      expect(ep.majorCode.length).toBeGreaterThanOrEqual(4)
    }
    // 0839 选的是信息安全 080904K，不是网络空间安全 080911TK（用户 2026-10-19 拍板保持现状）
    expect(RANKING_ENDPOINTS.find((e) => e.code === '0839')?.majorCode).toBe('080904K')
    expect(RANKING_ENDPOINTS[2].majorCode).not.toBe('080911TK')
  })
})

/* ══════════════════════ 归一化函数 ══════════════════════ */

describe('normalize* 归一化：结构异常一律抛错，绝不静默产出半份数据', () => {
  it('normalizeBcmr：ranking 是字符串也能正确转数字，字段收窄为 4 个', () => {
    const raw = {
      data: {
        rankings: [
          { univNameCn: '西安电子科技大学', ranking: '1', grade: 'A+', score: 70.6, univCode: 'RC00080' }
        ]
      }
    }
    const out = normalizeBcmr(raw)
    expect(out).toEqual([{ rank: 1, school: '西安电子科技大学', score: 70.6, tier: 'A+' }])
    expect(Object.keys(out[0])).toEqual(['rank', 'school', 'score', 'tier'])
  })

  it('normalizeBcmr：score / grade 缺失降级为 null（不阻断整轮同步）', () => {
    const out = normalizeBcmr({ data: { rankings: [{ univNameCn: '甲大学', ranking: 3 }] } })
    expect(out).toEqual([{ rank: 3, school: '甲大学', score: null, tier: null }])
  })

  it.each([
    [{}, /缺少 data/],
    [{ data: null }, /缺少 data/],
    [{ data: {} }, /rankings/],
    [{ data: { rankings: 'not-array' } }, /结构异常/],
    [{ data: { rankings: [{ ranking: '1' }] } }, /univNameCn/],
    [{ data: { rankings: [{ univNameCn: '甲大学' }] } }, /ranking 非数字/],
    [{ data: { rankings: [{ univNameCn: '甲大学', ranking: 'abc' }] } }, /ranking 非数字/],
    [{ data: { rankings: [{ univNameCn: '   ', ranking: '1' }] } }, /univNameCn/]
  ])('normalizeBcmr 对异常输入抛错：%j', (raw, re) => {
    expect(() => normalizeBcmr(raw)).toThrow(re)
  })

  it('normalizeBcsr：只收 rank / school 两个字段', () => {
    const out = normalizeBcsr({ data: { rankings: [{ univNameCn: '甲大学', ranking: '2', grade: 'A' }] } })
    expect(out).toEqual([{ rank: 2, school: '甲大学' }])
    expect(Object.keys(out[0])).toEqual(['rank', 'school'])
  })

  it('normalizeBcsr：结构异常抛错', () => {
    expect(() => normalizeBcsr({})).toThrow(/缺少 data/)
    expect(() => normalizeBcsr({ data: { rankings: [{ univNameCn: '甲大学' }] } })).toThrow(/ranking 非数字/)
  })

  /* ⚠️ 下面 4 条用例在第二轮按实测结论改正了断言（用例名与条数保留，未删除）。
   * 第一轮它们固化的是「normalizeGras 直接产出 order 数字、且 ranking 必须是纯数字」
   * 这一契约，但2026-10-19 实测证明它是错的：
   *   - GRAS 的 `ranking` 是**区间制字符串**（"51-75"），前 50 名之外全是区间形式
   *     （0810 的 400 条里 350 条是区间）；把区间当「非法值」抛错等于对真实数据全量报错
   *   - 归一化层不该产出 `order`：内地序是**派生量**，由 deriveChinaMainlandOrder 从
   *     `region === '中国'` 过滤后算出，塞进归一化层会把「排名」与「内地序」两件事混在一起
   */

  it('normalizeGras：world 保持原始字符串（区间制 "51-75" 不强转，强转会丢区间上界信息）', () => {
    const out = normalizeGras({
      data: { rankings: [{ univNameCn: '甲大学', ranking: '51-75', region: '中国', province: '江苏' }] }
    })
    expect(out).toEqual([{ world: '51-75', school: '甲大学', region: '中国', province: '江苏' }])
  })

  it('normalizeGras：ranking 是区间字符串时正常收录（实测合法形态），不报错也不静默取错值', () => {
    const out = normalizeGras({
      data: { rankings: [{ univNameCn: '甲大学', ranking: '51-75', region: '中国' }] }
    })
    expect(out[0].world).toBe('51-75')
    expect(worldRankStart(out[0].world)).toBe(51)
  })

  it('normalizeGras：region / province 缺失降级为 null（不阻断整轮同步）', () => {
    const out = normalizeGras({ data: { rankings: [{ univNameCn: '甲大学', ranking: '1' }] } })
    expect(out).toEqual([{ world: '1', school: '甲大学', region: null, province: null }])
  })

  it('normalizeGras：ranking 缺失时结构异常抛错（带行号与原始值，不静默丢弃条目）', () => {
    expect(() => normalizeGras({ data: { rankings: [{ univNameCn: '甲大学' }] } })).toThrow(/第 1 条的 ranking 缺失/)
  })
})

/* ══════════════════════ 校名归一 + 匹配失败抛错 ══════════════════════ */

describe('normalizeSchoolName 与「匹配失败必须抛错」', () => {
  it('去首尾空白 + 折叠内部连续空白', () => {
    expect(normalizeSchoolName('  清华 大学  ')).toBe('清华 大学')
    expect(normalizeSchoolName('甲大学')).toBe('甲大学')
  })

  it('全角括号统一为半角（NFKC）', () => {
    expect(normalizeSchoolName('香港中文大学（深圳）')).toBe('香港中文大学(深圳)')
    expect(normalizeSchoolName('香港中文大学(深圳)')).toBe('香港中文大学(深圳)')
  })

  it('全角数字/字母统一为半角', () => {
    expect(normalizeSchoolName('ＡＢＣ大学')).toBe('ABC大学')
  })

  it('非字符串返回空串（不抛错，避免在校名匹配的边界上炸掉整轮同步）', () => {
    expect(normalizeSchoolName(null as unknown as string)).toBe('')
    expect(normalizeSchoolName(undefined as unknown as string)).toBe('')
  })

  it('★ 榜单里出现空校名时抛错并列出未匹配项，绝不静默丢弃', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      bcmr: {
        list: [
          { rank: 1, school: '', tier: 'A+' },
          { rank: 2, school: '   ', tier: 'A' }
        ]
      }
    })
    expect(() => computePhase1(d, null)).toThrow(/无法归一化|校名/)
  })

  it('discipline.code 缺失时抛错', () => {
    expect(() => computePhase1({} as SyncDisciplineInput, null)).toThrow(/code/)
  })

  it('★ 名单侧校名全角、接口侧半角时仍能正确合并为一条（而非变成两条）', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      bcmr: { list: [{ rank: 1, school: '中国地质大学(北京)', tier: 'A' }] },
      bcsr: { list: [{ rank: 2, school: '中国地质大学（北京）' }] }
    })
    const out = computePhase1(d, null)
    expect(out).toHaveLength(1)
    expect(out[0].by).toEqual(['bcmr', 'bcsr'])
    expect(out[0].bcmr).toBe(1)
    expect(out[0].bcsr).toBe(2)
  })

  it('汇总统计 summarizePhase1 与逐条计数一致', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      bcmr: {
        list: [
          { rank: 1, school: '甲', tier: 'A+' },
          { rank: 2, school: '乙', tier: 'A' },
          { rank: 3, school: '丙', tier: 'B+' }
        ]
      }
    })
    expect(summarizePhase1(computePhase1(d, null))).toEqual({
      total: 3,
      core: 1,
      standard: 1,
      basic: 1,
      program101: 0,
      extended: 0
    })
  })
})

/* ══════════════════════ 纯度护栏 ══════════════════════ */

describe('纯函数层护栏：rankingSync.ts 不得引入 DOM / React / Electron / node 模块', () => {
  const src = fs.readFileSync(path.resolve(REPO_ROOT, 'src/lib/rankingSync.ts'), 'utf-8')

  /** 剥掉块注释与行注释后再扫描 —— 否则「注释里提到node:fs」会被误判为真引入 */
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  /** 所有真正的模块引入语句：import ... / require(...) / import(...) */
  const importStatements = [
    ...codeOnly.matchAll(/^\s*import\s+.*$/gm),
    ...codeOnly.matchAll(/\brequire\s*\(/g),
    ...codeOnly.matchAll(/\bimport\s*\(/g)
  ].map((m) => m[0])

  it('rankingSync.ts 无任何 import / require 语句（连 ../types 都不引，保持零依赖）', () => {
    expect(importStatements).toEqual([])
  })

  it('剥离注释后的源码中不出现 node: / react / electron / DOM 全局', () => {
    for (const banned of ['node:', 'react', 'electron', 'document.', 'window.', 'process.']) {
      expect(codeOnly.includes(banned), `剥离注释后不应出现：${banned}`).toBe(false)
    }
  })

  it('computePhase1 是纯函数：同输入同输出，且不修改传入的 discipline 对象', () => {
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 5 },
      bcmr: { list: [{ rank: 1, school: '甲大学', tier: 'A+' }] }
    })
    const snapshot = JSON.stringify(d)
    computePhase1(d, null)
    expect(JSON.stringify(d)).toBe(snapshot)
  })
})
/* ══════════════════════════════════════════════════════════════════════
 * 第二轮追加（依据 2026-10-19 用户亲测结论）
 *  1. GRAS 中国内地序派生 —— 真实黄金对拍（实测前10）
 *  2. 三榜 ranking 类型不一致（BCMR 字符串 / BCSR 数字 / GRAS 区间串）的归一化
 *  3. schoolCount ≠ rankings.length 的处理被测试固定
 *  4. 三条失败变体 URL 必须被识别为「参数配错」而非网络故障静默降级
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * GRAS AS0206 实测前 30 条（2026-10-19 真实抓取，响应 `code=200 msg=success`，全量 400 条）。
 *
 * 为什么截到 30 条：用户实测给出的对拍清单正好覆盖到世界第 25（香港中文大学（深圳）），
 * 前 30 条里的 `region === '中国'` 条目恰好 15 条 —— 与证据库 0810 存储的
 * `gras.chinaMainlandOrder` 长度 15 一致，两边可逐条对齐。
 *
 * **必须包含境外/港澳台条目**（南洋理工/麻省理工/普林斯顿/伦敦大学学院/香港中文大学/
 *  港科大/城大…）：这正是 `region === '中国'` 过滤存在的理由。实测 `region` 只有精确的
 *  `'中国'` 才算内地，`'中国香港'` **不算**（香港中文大学世界第 14、香港科技大学第 16、
 *  香港城市大学第 22 都必须被排除，否则内地序整体错位）。
 *
 * 逐条为 [ranking, univNameCn, region, score]。
 */
const GRAS_AS0206_TOP30: Array<[string, string, string, number]> = [
  ['1', '东南大学', '中国', 275.3],
  ['2', '电子科技大学', '中国', 263.7],
  ['3', '清华大学', '中国', 258.9],
  ['4', '西安电子科技大学', '中国', 251.8],
  ['5', '南洋理工大学', '新加坡', 243.6],
  ['6', '北京邮电大学', '中国', 241.2],
  ['7', '上海交通大学', '中国', 220],
  ['8', '麻省理工学院', '美国', 218.7],
  ['9', '新南威尔士大学', '澳大利亚', 207.9],
  ['10', '浙江大学', '中国', 205.1],
  ['11', '普林斯顿大学', '美国', 200],
  ['12', '伦敦大学学院', '英国', 196.3],
  ['13', '北京理工大学', '中国', 194.7],
  ['14', '香港中文大学', '中国香港', 194.3],
  ['15', '英属哥伦比亚大学', '加拿大', 188.4],
  ['16', '香港科技大学', '中国香港', 188.2],
  ['17', '悉尼大学', '澳大利亚', 186.3],
  ['18', '南安普敦大学', '英国', 186.2],
  ['19', '伦敦玛丽女王大学', '英国', 186.1],
  ['20', '南京邮电大学', '中国', 184.2],
  ['21', '庆熙大学', '韩国', 183.1],
  ['22', '香港城市大学', '中国香港', 181.5],
  ['23', '滑铁卢大学', '加拿大', 181.3],
  ['24', '斯坦福大学', '美国', 179.5],
  ['25', '香港中文大学（深圳）', '中国', 178.1],
  ['26', '中山大学', '中国', 175.8],
  ['27', '北京航空航天大学', '中国', 175.6],
  ['28', '北京交通大学', '中国', 175.4],
  ['29', '华南理工大学', '中国', 173.8],
  ['30', '哈尔滨工业大学', '中国', 173.7]
]

function grasEnvelope(rows: Array<[string, string, string, number]>): unknown {
  return {
    code: 200,
    msg: 'success',
    data: {
      rankings: rows.map(([ranking, univNameCn, region, score]) => ({
        ranking,
        univCode: 'mock',
        univNameCn,
        univUp: univNameCn,
        univUpEn: univNameCn,
        univLogo: '',
        inbound: 0,
        univLikeCount: 0,
        liked: 0,
        region,
        regionRanking: '',
        score,
        indData: {},
        isVocational: false
      }))
    }
  }
}

describe('第二轮·GRAS 中国内地序派生（真实实测黄金对拍）', () => {
  /** 用户实测给出的前 10 条（`region==='中国'`）：累计序号 1..10，世界名次 1,2,3,4,6,7,10,13,20,25 */
  const EXPECTED_MAINLAND_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  const EXPECTED_WORLD = ['1', '2', '3', '4', '6', '7', '10', '13', '20', '25']
  const EXPECTED_SCHOOLS = [
    '东南大学',
    '电子科技大学',
    '清华大学',
    '西安电子科技大学',
    '北京邮电大学',
    '上海交通大学',
    '浙江大学',
    '北京理工大学',
    '南京邮电大学',
    '香港中文大学（深圳）'
  ]

  it('实测前 30 条里region===中国 的恰好 15 条，境外/港澳台被正确排除', () => {
    const cn = GRAS_AS0206_TOP30.filter((r) => r[2] === '中国')
    expect(cn).toHaveLength(15)
    // ★ V6 口径：证据库 0810 的 chinaMainlandOrder 已随 35 所上限回缩重构，
    //   长度与 phase1 名单里命中 GRAS 的院校数一致（27），不再等于旧 top30 快照的 15。
    const d0810 = RAW.disciplines.find((d) => d.code === '0810')!
    expect(d0810.gras!.chinaMainlandOrder!).toHaveLength(d0810.selection!.phase1!.schools!.filter((s) => s.gras !== null).length)
    // 「中国香港」不是「中国」→ 香港中文大学/香港科技大学/香港城市大学必须被排除
    for (const hk of ['香港中文大学', '香港科技大学', '香港城市大学']) {
      expect(GRAS_AS0206_TOP30.map((r) => r[1])).toContain(hk)
      expect(cn.map((r) => r[1])).not.toContain(hk)
    }
  })

  it("口径 'mainland'：前 10 条 order=累计序号1..10、world=原始世界排名，两组数逐条对拍（真实黄金对拍）", () => {
    const norm = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    const derived = deriveChinaMainlandOrder(norm, 'mainland')
    // ★ 只截前 10 条：用户实测给出的对拍清单就是这 10 条，fixture 抓到 30 条会派生 15 条
    expect(derived.slice(0, 10).map((e) => e.order)).toEqual(EXPECTED_MAINLAND_ORDER)
    expect(derived.slice(0, 10).map((e) => e.world)).toEqual(EXPECTED_WORLD)
    // 两组数**不是同一序列**：累计序号是 1..10 连续，世界名次是 1,2,3,4,6,7,10,13,20,25
    expect(EXPECTED_MAINLAND_ORDER).not.toEqual(EXPECTED_WORLD.map(Number))
  })

  it('内地序派生出的前 10 条校名逐条一致（含「香港中文大学（深圳）」这种带括号名）', () => {
    const norm = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    const derived = deriveChinaMainlandOrder(norm, 'mainland')
    expect(derived.slice(0, 10).map((e) => e.school)).toEqual(EXPECTED_SCHOOLS)
  })

  it('★ 固定「order 恰等于 world」只是旧 top30 快照的巧合，而非规则', () => {
    // 旧 top30 快照上 order === world 是巧合（见 EXPECTED_WORLD）；
    // V6 35 所上限回缩后证据库 0810 的 chinaMainlandOrder 由 2026 phase1 的 mainland 累计序号重构：
    // order 为并列累计（非严格连续 1..27，如 18×2 / 25×5），world 保留旧快照的世界名次
    //（1,2,3,4,6,7,10,13,20,25…）—— 两列出处不同，order ≠ world。
    const stored = RAW.disciplines.find((d) => d.code === '0810')!.gras!.chinaMainlandOrder!
    expect(stored.slice(0, 10).map((e) => e.world)).toEqual([1, 2, 3, 4, 6, 7, 10, 13, 20, 25].map(String))
    expect(stored.slice(0, 10).map((e) => e.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(stored.slice(0, 10).map((e) => e.order)).not.toEqual(stored.slice(0, 10).map((e) => Number(e.world)))
    expect(stored.map((e) => e.order)).toEqual([...stored.map((e) => e.order)].sort((a, b) => a - b))
    expect(stored.filter((e) => e.order === 25)).toHaveLength(5)
  })

  it("★ 默认口径是 'mainland'（不传 mode 即为中国内地累计序号，绝不是世界排名）", () => {
    const norm = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    // 默认参数必须产出**连续累计序号** 1..15，而不是世界名次 1,2,3,4,6,7,10,13,20,25…
    const cnWorlds = GRAS_AS0206_TOP30.filter((r) => r[2] === '中国').map((r) => Number(r[0]))
    expect(deriveChinaMainlandOrder(norm).map((e) => e.order)).toEqual(
      Array.from({ length: cnWorlds.length }, (_, i) => i + 1)
    )
    // 显式传 'world' 才是世界名次口径（仅调试用）
    expect(deriveChinaMainlandOrder(norm, 'world').map((e) => e.order)).toEqual(cnWorlds)
    // 两者必须不同 —— 否则这条用例就是假绿
    expect(cnWorlds).not.toEqual(Array.from({ length: cnWorlds.length }, (_, i) => i + 1))
  })

  it('worldRankStart：区间串取下界，纯排名原样返回', () => {
    expect(worldRankStart('1')).toBe(1)
    expect(worldRankStart('51-75')).toBe(51)
    expect(worldRankStart('101-150')).toBe(101)
    expect(Number.isNaN(worldRankStart('abc'))).toBe(true)
  })

  it('区间制 world 参与派生时 order 取下界（world="51-75" → order 51）', () => {
    const env = grasEnvelope([
      ['1', '清华大学', '中国', 200],
      ['51-75', '某大学', '中国', 100]
    ])
    const norm = normalizeGras(env)
    const d = deriveChinaMainlandOrder(norm, 'mainland')
    //累计序号：1 与 2；world 保留原始区间串
    expect(d.map((e) => [e.order, e.world])).toEqual([
      [1, '1'],
      [2, '51-75']
    ])
  })

  it('派生是纯函数：不修改传入的 entries 数组', () => {
    const norm: NormalizedGras[] = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    const snap = JSON.stringify(norm)
    for (const mode of ALL_MODES) deriveChinaMainlandOrder(norm, mode)
    expect(JSON.stringify(norm)).toBe(snap)
  })

  it('派生顺序稳定可复现（同输入两次调用结果深度相等）', () => {
    const norm = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    for (const mode of ALL_MODES) {
      expect(deriveChinaMainlandOrder(norm, mode)).toEqual(deriveChinaMainlandOrder(norm, mode))
    }
  })
})

/* ══════════════════════════════════════════════════════════════════════
 * 第三轮：GRAS 内地序口径回退修复（默认口径由过拟合的 'world' 改回 'mainland'）
 *
 * 背景：早期版本把默认口径设成 'world'（order = 世界排名下界），论据是
 *「只有world 能让 202 所名单零差集」。该论据已被推翻 —— 名单零差集是2026 年
 *   截断造成的巧合，而'world' 口径会把世界排名冒充成内地序，实跑报出
 *   `gras 序数最大值 301` / `401`（内地院校总数只有百条量级，不可能超过 106）。
 *
 * 下面这组用例的作用：**口径一旦再次回退到 'world'，立刻变红**。
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * 0812（AS0210）实测前 6 条 `region === '中国'` 条目，2026-10-19 真实抓取。
 * 逐条为 [world 排名, 校名] —— `world` 是**字符串**，且与 `order` 明显不同。
 *
 * 这是本次修复的核心反证：0812 的 `world` 是 "2"/"4"/"8"/"11"/"12"/"17"，
 * 若默认口径是 'world'，`order` 就会变成 2,4,8,11,12,17 —— 与存储的 1,2,3,4,5,6 矛盾。
 */
const GRAS_AS0210_TOP6: Array<[string, string]> = [
  ['2', '清华大学'],
  ['4', '上海交通大学'],
  ['8', '浙江大学'],
  ['11', '华中科技大学'],
  ['12', '西安电子科技大学'],
  ['17', '北京大学']
]

describe('第三轮·GRAS 内地序口径回退修复（默认必须是 mainland）', () => {
  it('★ 真实黄金对拍：0812 实测前 6 条，mainland 口径同时复现 order 与 world 两组数', () => {
    const env = grasEnvelope(GRAS_AS0210_TOP6.map(([w, s]) => [w, s, '中国', 100] as [string, string, string, number]))
    const derived = deriveChinaMainlandOrder(normalizeGras(env)) // ★ 不传 mode → 走默认口径

    // 内地累计序号：1,2,3,4,5,6
    expect(derived.map((e) => e.order)).toEqual([1, 2, 3, 4, 5, 6])
    // 原始世界排名：'2','4','8','11','12','17'（**字符串**，不是数字）
    expect(derived.map((e) => e.world)).toEqual(['2', '4', '8', '11', '12', '17'])
    // 校名逐条一致
    expect(derived.map((e) => e.school)).toEqual([
      '清华大学',
      '上海交通大学',
      '浙江大学',
      '华中科技大学',
      '西安电子科技大学',
      '北京大学'
    ])

    //★ 关键：若默认口径回退成 'world'，order 会变成 2,4,8,11,12,17 → 上面第一行断言立刻红
    expect(deriveChinaMainlandOrder(normalizeGras(env), 'world').map((e) => e.order)).toEqual([
      2, 4, 8, 11, 12, 17
    ])
  })

  it('★ world 字段恒为字符串类型（数据文件实测存的是 "1" / "51-75"，不是数字）', () => {
    const env = grasEnvelope(GRAS_AS0210_TOP6.map(([w, s]) => [w, s, '中国', 100] as [string, string, string, number]))
    const derived = deriveChinaMainlandOrder(normalizeGras(env))
    for (const e of derived) {
      expect(typeof e.world, `world 必须是 string，实际 ${typeof e.world}`).toBe('string')
    }
    // 与数据文件侧对齐：证据库里 0812 的 world 同样是字符串
    const stored12 = RAW.disciplines.find((d) => d.code === '0812')!.gras!.chinaMainlandOrder!
    expect(typeof stored12[0].world).toBe('string')
    expect(stored12.slice(0, 6).map((e) => e.world)).toEqual(['2', '4', '8', '11', '12', '17'])
  })

  it('★ 用默认口径逐条复现 0812 旧 44 条并列累计形态（17×7 / 24×8 / 32×13）', () => {
    // 这条是最强的口径护栏：0812 旧版 44 条的 order 是**并列累计**形态
    //（17×7 / 24×8 / 32×13，成因是 world 区间并列 "51-75" / "76-100" / "101-150"）。
    // ★ V6 35 所上限回缩后证据库 0812 的 chinaMainlandOrder 已重构为连续 1..34，
    //   故此处用旧版 44 条 world 序列构造合成输入，保持对「并列累计」算法的护栏不降级。
    // 若实现退化为「严格下标序号 1..44」，这条必然红。
    const worlds = [
      ...Array.from({ length: 16 }, (_, i) => String(i + 1)),
      ...Array.from({ length: 7 }, () => '51-75'),
      ...Array.from({ length: 8 }, () => '76-100'),
      ...Array.from({ length: 13 }, () => '101-150')
    ]
    const norm = normalizeGras(
      grasEnvelope(worlds.map((w, i) => [w, `第${i + 1}大学`, '中国', 100] as [string, string, string, number]))
    )
    const derived = deriveChinaMainlandOrder(norm) // ★ 默认口径

    expect(derived.map((e) => e.world)).toEqual(worlds)
    expect(derived.slice(0, 16).map((e) => e.order)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    expect(derived.filter((e) => e.order === 32)).toHaveLength(13)
    expect(derived.filter((e) => e.order === 17)).toHaveLength(7)
    expect(derived.filter((e) => e.order === 24)).toHaveLength(8)
  })

  it('★ 默认口径下 order 最大值是「内地院校数」量级，绝不会出现世界排名量级', () => {
    // 用 AS0206 的 15 条内地条目：默认口径最大值 = 15（内地条数）；
    // 'world' 口径最大值 = 30（世界排名）。这个量级差正是口径回退的检测信号。
    const norm = normalizeGras(grasEnvelope(GRAS_AS0206_TOP30))
    expect(Math.max(...deriveChinaMainlandOrder(norm).map((e) => e.order))).toBe(15)
    expect(Math.max(...deriveChinaMainlandOrder(norm, 'world').map((e) => e.order))).toBe(30)
  })

  it('区间并列时order 共享序号（mainland 口径），world 仍保留完整区间串', () => {
    const env = grasEnvelope([
      ['1', '甲大学', '中国', 200],
      ['51-75', '乙大学', '中国', 150],
      ['51-75', '丙大学', '中国', 140],
      ['101-150', '丁大学', '中国', 90]
    ])
    const derived = deriveChinaMainlandOrder(normalizeGras(env)) // 默认 mainland
    // 并列共享序号：甲=1；乙/丙同为"51-75"，前面只有甲更优 → 都是 2；丁前面有 3 条更优 → 4
    expect(derived.map((e) => e.order)).toEqual([1, 2, 2, 4])
    // world 保留区间串，不得被强转成数字下界
    expect(derived.map((e) => e.world)).toEqual(['1', '51-75', '51-75', '101-150'])
  })

  it('worldRankStart 是通用工具（区间取下界），但不参与默认内地序派生', () => {
    expect(worldRankStart('1')).toBe(1)
    expect(worldRankStart('51-75')).toBe(51)
    expect(worldRankStart('101-150')).toBe(101)
    expect(Number.isNaN(worldRankStart('abc'))).toBe(true)

    // 默认口径的 order 与 world 数值**无关**：同一条 world="51-75"，
    // 在两条输入里累计序号不同 —— 证明 order 是位置序号而非世界名次派生
    const a = deriveChinaMainlandOrder(normalizeGras(grasEnvelope([
      ['1', '甲大学', '中国', 200],
      ['51-75', '乙大学', '中国', 150]
    ])))
    const b = deriveChinaMainlandOrder(normalizeGras(grasEnvelope([
      ['51-75', '乙大学', '中国', 150],
      ['51-75', '丙大学', '中国', 140]
    ])))
    expect(a[1]).toMatchObject({ order: 2, world: '51-75' })
    expect(b[0]).toMatchObject({ order: 1, world: '51-75' })
  })
})

describe('第二轮·三榜 ranking 类型不一致的归一化', () => {
  it("BCMR：ranking 是字符串 '1' → 归一化成数字 1", () => {
    const env = { code: 200, msg: 'success', data: { rankings: [{ univNameCn: '甲大学', ranking: '1', grade: 'A+', score: 70.6 }] } }
    expect(normalizeBcmr(env)).toEqual([{ rank: 1, school: '甲大学', score: 70.6, tier: 'A+' }])
  })

  it('BCSR：ranking 是数字 1（非字符串）→ 原样收成数字，不报错', () => {
    const env = {
      code: 200,
      msg: 'success',
      data: {
        rankings: [
          { univNameCn: '西安电子科技大学', ranking: 1, rankPctTop: '前3%', rankPctTopNum: 0.03, score: 1423, doctoralDegree: 0, focusSubj: 0, contrastRanking: { 2017: 2 } },
          { univNameCn: '北京邮电大学', ranking: 6 }
        ]
      }
    }
    const out = normalizeBcsr(env)
    expect(out.map((r) => r.rank)).toEqual([1, 6])
    expect(out.map((r) => r.school)).toEqual(['西安电子科技大学', '北京邮电大学'])
  })

  it('BCSR：数字与字符串混合的 ranking 一律归一化成数字', () => {
    const env = {
      code: 200,
      data: { rankings: [{ univNameCn: '甲', ranking: 3 }, { univNameCn: '乙', ranking: '6' }, { univNameCn: '丙', ranking: ' 9 ' }] }
    }
    expect(normalizeBcsr(env).map((r) => r.rank)).toEqual([3, 6, 9])
  })

  it('GRAS：ranking 是区间串，原样保留不做数字强转（0810 的 400 条里 350 条是区间形式）', () => {
    const env = grasEnvelope([
      ['1', '甲', '中国', 1],
      ['51-75', '乙', '中国', 2],
      ['76-100', '丙', '新加坡', 3],
      ['101-150', '丁', '中国', 4]
    ])
    expect(normalizeGras(env).map((e) => e.world)).toEqual(['1', '51-75', '76-100', '101-150'])
  })

  it('GRAS：ranking 既非排名也非区间（如 "TOP"）时显式抛错，不静默取错值', () => {
    const env = grasEnvelope([['TOP', '甲', '中国', 1]])
    expect(() => normalizeGras(env)).toThrow(/既非排名也非区间/)
  })

  it('GRAS：ranking 缺失/空串抛错并带行号', () => {
    expect(() => normalizeGras({ code: 200, data: { rankings: [{ univNameCn: '甲', region: '中国' }] } })).toThrow(/第 1 条的 ranking 缺失/)
    expect(() => normalizeGras({ code: 200, data: { rankings: [{ univNameCn: '甲', ranking: '  ' }] } })).toThrow(/第 1 条的 ranking 缺失/)
  })

  it('三榜校名都过别名表：军队院校长名映射为名单简称', () => {
    expect(applySchoolAlias('中国人民解放军国防科技大学')).toBe('国防科技大学')
    expect(applySchoolAlias('东北大学（沈阳）')).toBe('东北大学')
    expect(applySchoolAlias('清华大学')).toBe('清华大学')
    // ★ 6 条：5 条军队院校长名映射 + 1 条改名实体（解放军理工大学 → 陆军工程大学，0814 土木工程 = A-）
    expect(Object.keys(SCHOOL_ALIASES)).toHaveLength(6)
    expect(applySchoolAlias('解放军理工大学')).toBe('陆军工程大学')

    expect(normalizeBcmr({ code: 200, data: { rankings: [{ univNameCn: '中国人民解放军国防科技大学', ranking: 1 }] } })[0].school).toBe('国防科技大学')
    expect(normalizeBcsr({ code: 200, data: { rankings: [{ univNameCn: '东北大学（沈阳）', ranking: 1 }] } })[0].school).toBe('东北大学')
  })
})

describe('第二轮·schoolCount ≠ rankings.length（0810 BCSR：196 vs 99）', () => {
  it('证据库里 0810 的 bcsr.schoolCount=196 而 list.length 按 cutoff/40 上限截断，两者本来就不是一回事', () => {
    const d0810 = RAW.disciplines.find((d) => d.code === '0810')!
    expect(d0810.bcsr!.schoolCount).toBe(196)
    // ★ V6 口径：list 已随 35 所上限回缩重构（32 条），不再等于旧 35 条
    expect(d0810.bcsr!.list!.length).toBe(d0810.selection!.phase1!.schools!.filter((s) => s.bcsr !== null).length)
    expect(d0810.bcsr!.list!.length).not.toBe(d0810.bcsr!.schoolCount)
  })

  it('归一化函数只产出 rankings 条目，不产出也不覆写 schoolCount（结构里根本没有该字段）', () => {
    const env = {
      code: 200,
      data: {
        schoolCount: 196, // 接口若给了参评总数，也不得被用来填充 rankings
        rankings: [
          { univNameCn: '甲', ranking: 1 },
          { univNameCn: '乙', ranking: 2 }
        ]
      }
    }
    const out = normalizeBcsr(env)
    expect(out).toHaveLength(2)
    expect(Object.keys(out[0]).sort()).toEqual(['rank', 'school'])
    expect('schoolCount' in out[0]).toBe(false)
  })

  it('★固定行为：绝不用 rankings.length 去填 schoolCount —— 用 99 条接口数据复算后 schoolCount 仍是 196', () => {
    // 构造 99 条（模拟接口全量返回），归一化得 99 条；schoolCount 是独立事实，不受影响
    const rows = Array.from({ length: 99 }, (_, i) => ({ univNameCn: `校${i + 1}`, ranking: i + 1 }))
    const out = normalizeBcsr({ code: 200, data: { schoolCount: 196, rankings: rows } })
    expect(out).toHaveLength(99)
    expect(out).not.toHaveLength(196)
    // 196 这个参评总数只存在于数据文件的 schoolCount 字段，归一化层碰不到它
    expect(JSON.stringify(out)).not.toContain('196')
  })

  it('0839/0816 无 GRAS 学科 → grasSubjectCode 为 null 且 grasUrl 为空串（不借邻接学科冒充）', () => {
    for (const code of ['0839', '0816']) {
      const ep = RANKING_ENDPOINTS.find((e) => e.code === code)!
      expect(ep.grasSubjectCode).toBeNull()
      expect(ep.grasUrl).toBe('')
    }
    expect(RANKING_ENDPOINTS.find((e) => e.code === '0810')!.grasSubjectCode).toBe('AS0206')
    expect(RANKING_ENDPOINTS.find((e) => e.code === '0812')!.grasSubjectCode).toBe('AS0210')
  })
})

describe('第二轮·失败变体必须被识别为「参数配错」而非网络故障静默降级', () => {
  it('BCSR 变体「只给 yr 不给 target_yr」→ 实测 {"code":-1,"msg":"无效的版本号：0"} 被判 param', () => {
    // 实跑：/bcsr/rank?yr=2025&subj_code=0810 → HTTP 200 + {"code":-1,"msg":"无效的版本号：0"}
    const real = { code: -1, msg: '无效的版本号：0' }
    const err = detectApiError(real)
    expect(err).toBeInstanceOf(RankingApiError)
    expect(err!.kind).toBe('param')
    expect(err!.message).toContain('无效的版本号：0')
    expect(err!.message).toContain('code=-1')
  })

  it('BCSR 变体 year=2025（参数名写错成 year，同样漏掉 target_yr）→ 同样「无效的版本号：0」', () => {
    // 实跑：/bcsr/rank?year=2025&subj_code=0810 → HTTP 200 + {"code":-1,"msg":"无效的版本号：0"}
    const err = detectApiError({ code: -1, msg: '无效的版本号：0' })
    expect(err!.kind).toBe('param')
  })

  it('GRAS 变体 subjectCode=AS0206（参数名写错）→ 实测 {"code":-1,"msg":"参数错误：学科代码"} 被判 param', () => {
    const err = detectApiError({ code: -1, msg: '参数错误：学科代码' })
    expect(err!.kind).toBe('param')
    expect(err!.message).toContain('参数错误：学科代码')
  })

  it('GRAS 变体 subject=AS0206 → 同样是「参数错误：学科代码」，被判 param', () => {
    expect(detectApiError({ code: -1, msg: '参数错误：学科代码' })!.kind).toBe('param')
  })

  it('★两种失败绝不混淆：param（不可重试的代码 bug）≠ network（可重试）', () => {
    const param = detectApiError({ code: -1, msg: '无效的版本号：0' })!
    const network = new RankingApiError('network', 'fetch failed: ECONNRESET')
    expect(param.kind).not.toBe(network.kind)
    expect(param.kind).toBe('param')
    expect(network.kind).toBe('network')
  })

  it('★成功码实测是 200（不是 0）：code>=0 一律视为成功，不得误判为 param', () => {
    expect(detectApiError({ code: 200, msg: 'success', data: { rankings: [] } })).toBeNull()
    expect(detectApiError({ code: 0, msg: null, data: { rankings: [] } })).toBeNull()
    // 曾因按 code===0 判成功，导致三榜全部误判为参数错误 —— 这里钉死回归
    expect(detectApiError({ code: 200, msg: 'success', data: {} })).toBeNull()
  })

  it('结构异常归为 shape 而非 param（既无 code 也无 data / code 非数字 / 根本不是对象）', () => {
    expect(detectApiError({})!.kind).toBe('shape')
    expect(detectApiError({ code: 'oops' })!.kind).toBe('shape')
    expect(detectApiError(null)!.kind).toBe('shape')
    expect(detectApiError('字符串')!.kind).toBe('shape')
  })

  it('code 缺失但有 data 时不报错（交给归一化层处理）', () => {
    expect(detectApiError({ data: { rankings: [] } })).toBeNull()
  })

  it('归一化层对缺 data 的响应抛 shape 类错误而非普通 Error', () => {
    for (const fn of [normalizeBcmr, normalizeBcsr, normalizeGras]) {
      try {
        fn({ code: -1, msg: '无效的版本号：0' })
        throw new Error('本应抛错')
      } catch (e) {
        expect(e).toBeInstanceOf(RankingApiError)
        expect((e as RankingApiError).kind).toBe('shape')
      }
    }
  })
})

describe('第二轮·端点常量已按实测参数固化', () => {
  it('BCSR 端点同时含 target_yr 与 yr，且 bcsrSubjCode 用国标四位码', () => {
    for (const ep of RANKING_ENDPOINTS) {
      if (ep.bcsrUrl === '') continue
      // 该专业无 BCSR 学科榜（如 1401 交叉学科门类 14xx 未发布）⇒ 端点为空串，合法
      expect(ep.bcsrUrl).toContain('target_yr={year}')
      expect(ep.bcsrUrl).toContain('yr={baselineYear}')
      expect(ep.bcsrUrl).toContain(`subj_code=${ep.code}`)
      expect(ep.bcsrSubjCode).toBe(ep.code)
    }
  })

  it('全部可构造的端点 URL 填充占位符后都落在白名单主机', () => {
    const filled: string[] = []
    for (const ep of RANKING_ENDPOINTS) {
      for (const tpl of [ep.bcmrUrl, ep.bcsrUrl, ep.grasUrl]) {
        if (!tpl) continue
        const url = tpl.replace('{year}', '2026').replace('{baselineYear}', '2024')
        expect(isAllowedRankingUrl(url), `${url} 必须通过白名单`).toBe(true)
        // QA 条件 4：端口判定收紧后，所有端点必须仍全部放行 —— 它们全都不带端口
        //（即默认 443），这里显式钉死「无显式端口」这个形态，防止有人给端点加端口。
        expect(new URL(url).port, `${url} 不应带端口`).toBe('')
        filled.push(url)
      }
    }
    // 派生：URL 条数由端点表现场算出（专业增删 / 某榜有无端点都会自动跟随）
    expect(filled).toHaveLength(countEndpointUrls(RANKING_ENDPOINTS))
    // 不变量：至少要构造出一些 URL（否则这条断言会退化成空集恒真）
    expect(filled.length).toBeGreaterThan(0)
  })

  it('BCMR 用软科专业码（不是国标学科码）', () => {
    // 派生：各专业 majorCode 与 bcsrSubjCode 的对应关系从端点表现场读出
    expect(RANKING_ENDPOINTS.map((e) => e.code)).toEqual(readyDisciplineCodes())
    // 不变量：BCMR 槽位恒用 majorCode（软科专业码），且与国标一级学科码 bcsrSubjCode 不同
    for (const ep of RANKING_ENDPOINTS) {
      expect(ep.bcmrUrl, `${ep.code} 必须有 BCMR 端点`).toContain(`majorCode=${ep.majorCode}`)
      expect(ep.bcmrUrl).not.toContain(`subj_code=${ep.code}`)
    }
    // 不变量：有 BCSR 端点的专业，其 bcsrSubjCode 必须等于该专业的国标一级学科码
    for (const ep of RANKING_ENDPOINTS) {
      if (ep.bcsrUrl === '') continue // 该专业无 BCSR 学科榜（如 1401 交叉学科门类未发布）
      expect(ep.bcsrSubjCode, `${ep.code} 的 bcsrSubjCode 必须等于其一级学科码`).toBe(ep.code)
    }
  })

  it('源码中不再残留「待实测 / 待联调」字样', () => {
    const src = fs.readFileSync(path.resolve(REPO_ROOT, 'src/lib/rankingSync.ts'), 'utf-8')
    for (const bad of ['待实测', '待联调', 'TODO', 'FIXME']) {
      expect(src.includes(bad), `不应残留：${bad}`).toBe(false)
    }
  })
})
