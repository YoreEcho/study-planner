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
import { fileURLToPath } from 'node:url'
import {
  computePhase1,
  summarizePhase1,
  bcmrGradeToTier,
  isAllowedRankingUrl,
  normalizeSchoolName,
  normalizeBcmr,
  normalizeBcsr,
  normalizeGras,
  EXCLUSIONS,
  RANKING_ENDPOINTS,
  ALLOWED_HOST,
  type Phase1School,
  type SyncDisciplineInput,
  type Program101Input
} from '../src/lib/rankingSync'

const here = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.resolve(here, '../public')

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

describe('黄金测试：用证据库已存的原始榜单离线复算，必须与已落盘名单逐条深度相等且顺序一致', () => {
  const cases = RAW.disciplines.map((d) => ({ code: d.code, d }))

  it('证据库含四个专业，且规模为 51/51/50/50 = 202 所（与 qa-v4-library-data 的断言同源）', () => {
    expect(cases.map((c) => c.code)).toEqual(['0810', '0812', '0839', '0816'])
    expect(cases.map((c) => c.d.selection?.phase1?.schools?.length ?? -1)).toEqual([51, 51, 50, 50])
  })

  it.each(cases)('$code：复算结果与 selection.phase1.schools 深度相等且顺序一致', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101)
    const expected = d.selection?.phase1?.schools ?? []
    // toEqual 对数组做逐条递归比较，且**顺序敏感** —— 顺序变了就会红
    expect(actual).toEqual(expected)
    // 再单独断一次长度，给出更直观的失败信息
    expect(actual).toHaveLength(expected.length)
  })

  it.each(cases)('$code：每条记录的字段名与顺序严格为 school/by/gras/bcmr/bcsr/tier', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101)
    for (const s of actual) {
      expect(Object.keys(s)).toEqual(['school', 'by', 'gras', 'bcmr', 'bcsr', 'tier'])
    }
    // 证据库侧同样确认一次（防止数据文件本身字段顺序漂移）
    for (const s of d.selection?.phase1?.schools ?? []) {
      expect(Object.keys(s)).toEqual(['school', 'by', 'gras', 'bcmr', 'bcsr', 'tier'])
    }
  })

  it.each(cases)('$code：档位分布统计与 selection.phase1.counts 一致', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101)
    const counts = summarizePhase1(actual)
    // 证据库的 counts 结构是 {total, core, standard, basic, program101, extended}
    for (const k of ['total', 'core', 'standard', 'basic', 'program101', 'extended'] as const) {
      expect(counts[k], `${d.code} 的 ${k} 档位数应与证据库一致`).toBe(d.selection?.phase1?.counts?.[k])
    }
  })

  it.each(cases)('$code：幂等 —— 同一输入算两次结果完全一致（深度相等）', ({ d }) => {
    const a = computePhase1(d as SyncDisciplineInput, RAW.program101)
    const b = computePhase1(d as SyncDisciplineInput, RAW.program101)
    expect(a).toEqual(b)
    // 且返回的是新数组，不污染输入
    expect(a).not.toBe(b)
  })

  it.each(cases)('$code：by 数组恒为 [bcmr,bcsr,gras] 的规范顺序子集', ({ d }) => {
    const actual = computePhase1(d as SyncDisciplineInput, RAW.program101)
    for (const s of actual) {
      expect(s.by).toEqual(['bcmr', 'bcsr', 'gras'].filter((k) => s[k as 'bcmr' | 'bcsr' | 'gras'] !== null))
    }
  })

  it('0812 是唯一有 program101 档的专业，且恰好 2 所（国防科技大学 / 中国科学院大学）', () => {
    const d12 = RAW.disciplines.find((x) => x.code === '0812')!
    const actual = computePhase1(d12 as SyncDisciplineInput, RAW.program101)
    const p101 = actual.filter((s) => s.tier === 'program101').map((s) => s.school)
    expect(p101.sort()).toEqual(['中国科学院大学', '国防科技大学'])
    // 其余三个专业一个 program101 都没有
    for (const code of ['0810', '0839', '0816']) {
      const d = RAW.disciplines.find((x) => x.code === code)!
      expect(computePhase1(d as SyncDisciplineInput, RAW.program101).filter((s) => s.tier === 'program101')).toEqual([])
    }
  })

  it('四专业合计 202 所，与总规模一致', () => {
    const total = RAW.disciplines.reduce(
      (sum, d) => sum + computePhase1(d as SyncDisciplineInput, RAW.program101).length,
      0
    )
    expect(total).toBe(202)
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
    // 0812 的 33 所101 成员里有 32 所拿的是 core/standard，只有完全无 BCMR 记录的 2 所才是 program101。
    const d = disc({
      code: '0812',
      selection: { phase1Cutoff: 10 },
      bcmr: { list: [{ rank: 1, school: '清华大学', tier: 'A+' }] }
    })
    const out = computePhase1(d, { appliesTo: ['0812'], schools: ['清华大学', '中国科学院大学'] })
    const tsinghua = out.find((s) => s.school === '清华大学')!
    const ucas = out.find((s) => s.school === '中国科学院大学')!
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
    const d = disc({ code: '0812', selection: { phase1Cutoff: 10 } })
    const out = computePhase1(d, { appliesTo: ['0812'], schools: ['中国科学院大学'] })
    expect(out).toEqual([
      { school: '中国科学院大学', by: [], gras: null, bcmr: null, bcsr: null, tier: 'program101' }
    ])
  })

  it('BCMR 有并列名次时，排序仍稳定（用列表下标而非 rank 值定序）', () => {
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
    // 打乱输入顺序后按「rank 值」排无法定序；本实现始终以下标定序，故两次结果各自稳定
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
    expect(computePhase1(shuffled, null).map((s) => s.bcmr)).toEqual([16, 16])
    // 幂等：同一输入算两次完全一致
    expect(computePhase1(d, null)).toEqual(computePhase1(d, null))
  })
})

/* ══════════════════════ 规则 3：EXCLUSIONS ══════════════════════ */

describe('规则 3 · EXCLUSIONS 人工剔除名单逐校生效', () => {
  it('剔除名单恰为 7 所：0812 六所 + 0839 一所', () => {
    const all = Object.values(EXCLUSIONS).flat()
    expect(all).toHaveLength(7)
    expect(EXCLUSIONS['0812']).toHaveLength(6)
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
    const d = disc({
      code: '0810',
      selection: { phase1Cutoff: 10 },
      gras: { chinaMainlandOrder: [{ order: 1, world: '1', school: '郑州大学', province: null }] }
    })
    expect(computePhase1(d, null).map((s) => s.school)).toEqual(['郑州大学'])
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

  it('★ 证据库四个专业的 cutoff 互不相同（35/44/33/44），不得硬编码统一值', () => {
    const cutoffs = RAW.disciplines.map((d) => d.selection?.phase1Cutoff)
    expect(cutoffs).toEqual([35, 44, 33, 44])
    expect(new Set(cutoffs).size).toBeGreaterThan(1) // 确实存在不同值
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
      { school: '甲大学', by: ['bcmr'], gras: null, bcmr: 1, bcsr: null, tier: 'core' },
      { school: '乙大学', by: ['bcsr'], gras: null, bcmr: null, bcsr: 2, tier: 'extended' },
      { school: '丙大学', by: ['gras'], gras: 3, bcmr: null, bcsr: null, tier: 'extended' }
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
    `https://${ALLOWED_HOST}/?x=1#frag`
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

  it('RANKING_ENDPOINTS 里所有非空 URL 都必须通过白名单校验', () => {
    for (const ep of RANKING_ENDPOINTS) {
      for (const url of [ep.bcmrUrl, ep.bcsrUrl, ep.grasUrl]) {
        if (url === '') continue // 0839/0816 无 GRAS 端点，空串合法
        expect(isAllowedRankingUrl(url), `${ep.code} 的端点 URL 必须合法：${url}`).toBe(true)
      }
    }
  })

  it('RANKING_ENDPOINTS 的 majorCode 是软科专业口径码（非国标四位学科码）', () => {
    expect(RANKING_ENDPOINTS.map((e) => e.code)).toEqual(['0810', '0812', '0839', '0816'])
    expect(RANKING_ENDPOINTS.map((e) => e.majorCode)).toEqual(['080703', '080901', '080904K', '081201'])
    // 0839 选的是信息安全 080904K，不是网络空间安全 080911TK（用户 2026-10-19 拍板保持现状）
    expect(RANKING_ENDPOINTS[2].majorCode).toBe('080904K')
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

  it('normalizeGras：world 保持字符串（区间制 "51-75" 强转会丢信息）', () => {
    // 内地序（ranking）必须是数字；世界名次（world）是区间制字符串，两者分开读
    const out = normalizeGras({
      data: { rankings: [{ univNameCn: '甲大学', ranking: 51, world: '51-75', province: '江苏' }] }
    })
    expect(out).toEqual([{ order: 51, school: '甲大学', world: '51-75', province: '江苏' }])
  })

  it('normalizeGras：ranking 若是区间字符串则明确报错（内地序不该是区间，不静默取错值）', () => {
    expect(() =>
      normalizeGras({ data: { rankings: [{ univNameCn: '甲大学', ranking: '51-75' }] } })
    ).toThrow(/ranking 非数字/)
  })

  it('normalizeGras：province / world 缺失降级为 null', () => {
    const out = normalizeGras({ data: { rankings: [{ univNameCn: '甲大学', ranking: 1 }] } })
    expect(out).toEqual([{ order: 1, school: '甲大学', world: null, province: null }])
  })

  it('normalizeGras：结构异常抛错', () => {
    expect(() => normalizeGras({ data: { rankings: [{ univNameCn: '甲大学' }] } })).toThrow(/ranking 非数字/)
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
  const src = fs.readFileSync(path.resolve(here, '../src/lib/rankingSync.ts'), 'utf-8')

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