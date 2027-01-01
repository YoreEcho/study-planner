/**
 * QA · 多专业院校库的数据完整性（只读 public/，不写盘）
 *
 * ★ 本文件是**完全数据驱动**的：所有断言都从 `public/disciplines.json` 的
 *   `disciplines[]` 出发遍历，**不硬编码任何专业码、任何数量**。
 *   ⇒ 新增一个专业（往 disciplines.json 加一条 + 放一个 universities-<code>.json）
 *     之后，本文件必须仍然全绿 —— 这是「多专业支持真的可扩展」的硬检验。
 *
 * 它补的是既有测试没覆盖的四个缺口：
 *   ① 目录兜底：catalog 里的每个专业都必须有对应的库文件，且能解析。
 *   ② 数组字段契约：`strengths` / `links` 必须是**数组**。
 *      消费点 `src/components/v3/UniversityHeroCard.tsx` 直接读 `uni.strengths.length`，
 *      值为 null 时渲染直接抛 `TypeError: Cannot read properties of null (reading 'length')`
 *      ⇒ 院校主卡片整块崩溃（V4.32 · 多专业扩展的 P0）。
 *      契约见 `src/types.ts`：`strengths: string[]` / `links: UniversityLink[]`。
 *   ③ 名单对账：库内院校数与证据库 `selection.phase1.schools` 必须**条数相等、
 *      校名逐一对得上**（两边是同一份名单的两个投影，漂移了就说明有一侧没更新）。
 *   ④ tier 是**派生值**：`src/lib/discipline.ts` 的 `tierOf()` 从证据库推导，
 *      院校库里**绝不能**出现 tier 字段 —— 否则出现第二处真值来源。
 *      证据库侧的 tier 必须落在 `src/types.ts` 的五态
 *      （core / standard / basic / program101 / extended）之内。
 *
 * 另外两条零 .bak / ruanke 形态守卫：
 *   ⑤ `public/` 下零 `.bak`（原子写铁律：先 `.tmp` 再 `renameSync`，不许留备份文件）。
 *   ⑥ 软科徽章字段形态：`rank` 必须是 number|null、`percentile` 必须是 string|null、
 *      `year` 必须是 number；`notRanked === true` 时 `rank` 必须是 null
 *      （否则徽章出显判定 `typeof rk.rank === 'number' && Number.isFinite(rk.rank)`
 *        会把「未上榜」的院校错误地画成有名次的徽章）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { DisciplineTier, University, UniversityLibrary } from '../../src/types'
import { TIER_FALLBACK_TEXT } from '../../src/lib/discipline'

import { REPO_ROOT } from '../paths'
const PUBLIC_DIR = path.resolve(REPO_ROOT, 'public')

/** `src/types.ts` 的 DisciplineTier 五态 */
const VALID_TIERS: readonly DisciplineTier[] = ['core', 'standard', 'basic', 'program101', 'extended']

interface CatalogEntry {
  code: string
  name: string
  library: string
  grasSubjectAvailable?: boolean
}

interface Catalog {
  disciplines: CatalogEntry[]
}

interface EvidenceDiscipline {
  code: string
  selection?: {
    phase1Cutoff?: number
    phase1?: {
      counts?: Record<string, number>
      schools?: Array<{ school: string; tier?: string }>
    }
  }
}

interface Evidence {
  disciplines: EvidenceDiscipline[]
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.resolve(PUBLIC_DIR, file), 'utf-8')) as T
}

const CATALOG = readJson<Catalog>('disciplines.json')
const EVIDENCE = readJson<Evidence>('discipline-rankings.json')

/** 目录里的专业码 → 证据库条目（找不到就是数据层对不上账，必须让测试红） */
const EVIDENCE_BY_CODE = new Map(EVIDENCE.disciplines.map((d) => [d.code, d]))

/**
 * V5.2：目录已扩至全部 56 个一级学科；其中只有「证据库已落地」的旧 9 个专业
 * 才拥有真实院校库。院校质量/结构断言只跑这批，空库专业由下面的目录契约与
 * 生产代码空态兜底，不伪造院校数据。
 */
const READY_ENTRIES = CATALOG.disciplines.filter((d) => EVIDENCE_BY_CODE.has(d.code))

describe('QA · 多专业院校库 · 目录兜底与数据对账', () => {
  it('目录里至少有一个专业（防空跑）', () => {
    expect(CATALOG.disciplines.length).toBeGreaterThan(0)
    expect(READY_ENTRIES.length).toBeGreaterThanOrEqual(9)
  })

  it('全部目录条目都有合法的库文件命名，且未就绪专业不伪造空库文件', () => {
    for (const entry of CATALOG.disciplines) {
      expect(entry.library).toBe(`universities-${entry.code}.json`)
    }
    const pilots = new Set(['0803', '0805', '0809', '0835', '1405']) // 单独核验 pilot-libraries.test.ts
    const pending = CATALOG.disciplines.filter((d) => !EVIDENCE_BY_CODE.has(d.code) && !pilots.has(d.code))
    expect(pending).toHaveLength(42)
    expect(pending.length).toBeGreaterThan(0)
    for (const entry of pending) {
      expect(fs.existsSync(path.resolve(PUBLIC_DIR, entry.library))).toBe(false)
    }
  })

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：库文件存在、可解析，且 universities 是数组',
    (_code, entry) => {
      const file = path.resolve(PUBLIC_DIR, entry.library)
      expect(fs.existsSync(file), `${entry.code} 的库文件 ${entry.library} 必须存在`).toBe(true)
      const lib = readJson<UniversityLibrary>(entry.library)
      expect(Array.isArray(lib.universities)).toBe(true)
      expect(lib.universities.length).toBeGreaterThan(0)
    }
  )

  it.each(CATALOG.disciplines.map((d) => [d.code, d] as const))(
    '%s：库文件名与专业码一致（universities-<code>.json）',
    (code, entry) => {
      expect(entry.library).toBe(`universities-${code}.json`)
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：证据库里有对应条目，且 phase1 名单非空',
    (code) => {
      const ev = EVIDENCE_BY_CODE.get(code)
      expect(ev, `证据库 discipline-rankings.json 缺少专业 ${code}`).toBeTruthy()
      expect(ev?.selection?.phase1?.schools?.length ?? 0).toBeGreaterThan(0)
    }
  )
})

describe('QA · 多专业院校库 · 数组字段契约（崩溃 P0 的防线）', () => {
  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：每条院校的 strengths 必须是数组（不得为 null / undefined）',
    (_code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      const bad = lib.universities.filter(
        (u: University) => !Array.isArray((u as { strengths?: unknown }).strengths)
      )
      expect(
        bad.map((u: University) => u.name),
        `${entry.code}：strengths 必须是数组 —— 消费点 UniversityHeroCard 读 uni.strengths.length，null 会让主卡片崩溃`
      ).toEqual([])
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：每条院校的 links 必须是数组（不得为 null / undefined）',
    (_code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      const bad = lib.universities.filter((u: University) => !Array.isArray((u as { links?: unknown }).links))
      expect(bad.map((u: University) => u.name), `${entry.code}：links 必须是数组`).toEqual([])
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：每条院校必须有 id 与 name（跨工具裁切与轮播的最小契约）',
    (_code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      for (const u of lib.universities) {
        expect(typeof u.id, `${entry.code} / ${u.name}：id 必须是字符串`).toBe('string')
        expect(u.id.length, `${entry.code} / ${u.name}：id 不得为空串`).toBeGreaterThan(0)
        expect(typeof u.name, `${entry.code} / ${u.name}：name 必须是字符串`).toBe('string')
        expect(u.name.length, `${entry.code} / ${u.name}：name 不得为空串`).toBeGreaterThan(0)
      }
    }
  )
})

describe('QA · 多专业院校库 · 名单与档位对账', () => {
  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：库内院校与证据库 phase1 名单逐一对得上（条数相等 + 校名一致）',
    (code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      const phase1 = EVIDENCE_BY_CODE.get(code)?.selection?.phase1?.schools ?? []
      const libNames = new Set(lib.universities.map((u: University) => u.name))
      const phase1Names = new Set(phase1.map((s: { school: string }) => s.school))

      expect(
        lib.universities.length,
        `${code}：库内院校数 ${lib.universities.length} 与 phase1 名单数 ${phase1.length} 不一致`
      ).toBe(phase1.length)
      expect(
        phase1.filter((s: { school: string }) => !libNames.has(s.school)).map((s: { school: string }) => s.school),
        `${code}：phase1 名单里有而库里没有的院校`
      ).toEqual([])
      expect(
        lib.universities.filter((u: University) => !phase1Names.has(u.name)).map((u: University) => u.name),
        `${code}：库里有而 phase1 名单没有的院校`
      ).toEqual([])
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：证据库 phase1 的 tier 必须是五态合法值',
    (code) => {
      const phase1 = EVIDENCE_BY_CODE.get(code)?.selection?.phase1?.schools ?? []
      for (const s of phase1) {
        expect(
          VALID_TIERS as readonly string[],
          `${code} / ${s.school}：tier「${String(s.tier)}」不在五态之内`
        ).toContain(s.tier)
      }
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：院校库条目不得自带 tier（tier 是派生值，只能有一处真值来源）',
    (_code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      // ⚠️ 用 hasOwnProperty 而非 `'tier' in u`：`in` 会查原型链，且对无索引签名的
      //   类型 University 需要强制断言。hasOwnProperty 只看自有属性，判定更准确。
      const bad = lib.universities
        .filter((u: University) => Object.prototype.hasOwnProperty.call(u, 'tier'))
        .map((u: University) => u.name)
      expect(bad, `${entry.code}：tier 只能由 src/lib/discipline.ts 的 tierOf() 派生`).toEqual([])
    }
  )

  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：证据库 counts.total 与 phase1 名单条数一致',
    (code) => {
      const ev = EVIDENCE_BY_CODE.get(code)
      const phase1 = ev?.selection?.phase1?.schools ?? []
      expect(ev?.selection?.phase1?.counts?.total).toBe(phase1.length)
    }
  )
})

describe('QA · 多专业院校库 · 软科徽章字段形态', () => {
  it.each(READY_ENTRIES.map((d) => [d.code, d] as const))(
    '%s：ruanke 字段形态合法（rank / percentile / year）',
    (_code, entry) => {
      const lib = readJson<UniversityLibrary>(entry.library)
      for (const u of lib.universities) {
        const rk = (u as { ruanke?: { rank?: unknown; percentile?: unknown; year?: unknown; notRanked?: unknown } })
          .ruanke
        if (rk === undefined || rk === null) continue
        expect(
          rk.rank === null || typeof rk.rank === 'number',
          `${entry.code} / ${u.name}：ruanke.rank 必须是 number 或 null`
        ).toBe(true)
        expect(
          rk.percentile === null || typeof rk.percentile === 'string',
          `${entry.code} / ${u.name}：ruanke.percentile 必须是 string 或 null`
        ).toBe(true)
        expect(typeof rk.year, `${entry.code} / ${u.name}：ruanke.year 必须是 number`).toBe('number')
        if (rk.notRanked === true) {
          expect(
            rk.rank,
            `${entry.code} / ${u.name}：notRanked=true 时 rank 必须是 null，否则徽章会错画成有名次`
          ).toBe(null)
        }
      }
    }
  )
})

describe('QA · 多专业院校库 · 零 .bak 铁律', () => {
  it('public/ 下不存在任何 .bak 文件', () => {
    const baks = fs.readdirSync(PUBLIC_DIR).filter((f) => f.endsWith('.bak'))
    expect(baks, 'public/ 下不允许出现 .bak（原子写：先 .tmp 再 renameSync）').toEqual([])
  })
})

describe('QA · 档位文案单一数据源（V4.32 · P1-7）', () => {
  /**
   * ★ 为什么需要这条断言：
   *   `src/lib/discipline.ts` 的 `TIER_FALLBACK_TEXT`（目录缺失时的兜底）与
   *   `public/disciplines.json` 的 `rankingPolicy.tier` 是**同一份文案的第二个副本**。
   *   实测已发生分叉：目录侧 basic 改成「该评级可来自名次线外」后，兜底侧仍是旧文案。
   *   ⇒ 这条断言让「目录改了、兜底没改」立刻变红。
   */
  it('代码内置兜底必须与专业目录 rankingPolicy.tier 逐字一致（否则 tooltip 会与口径说明不一致）', () => {
    const catalog = JSON.parse(
      fs.readFileSync(path.resolve(PUBLIC_DIR, 'disciplines.json'), 'utf-8')
    ) as { rankingPolicy?: { tier?: Record<string, string> } }
    const rule = catalog.rankingPolicy?.tier
    expect(rule, 'disciplines.json 缺少 rankingPolicy.tier').toBeTruthy()
    const tiers: DisciplineTier[] = ['core', 'standard', 'basic', 'program101', 'extended']
    for (const t of tiers) {
      expect(
        TIER_FALLBACK_TEXT[t],
        `档位「${t}」的内置兜底文案与 public/disciplines.json 的 rankingPolicy.tier.${t} 不一致 —— ` +
          `请同步修改 src/lib/discipline.ts 的 TIER_FALLBACK_TEXT（目录侧是唯一真值源）`
      ).toBe(rule![t])
    }
  })
})
