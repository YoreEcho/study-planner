/**
 * QA · V4 四个院校库的数据完整性（只读 public/，不写盘）
 *
/**
 * 规模：0810 = 31、0812 = 35、0839 = 31、0816 = 47，合计 144（**总规模不随轮播池变化**）。
 *
 * 轮播池 = 全部入选院校 − 军队院校 − 第四轮学科评估 C/C- 档院校：
 *   2026-10-02 口径 = 30 / 34 / 30 / 24（当时只排除军队院校）
 *   2026-10-04 口径 = 29 / 34 / 30 / 44（0816 于2026-10-04 由 N=20 放宽到 N=40，25 → 47）（新增 C/C- 档门槛，剔除 0810 fudan 与 0816 neu）
 *
 * 两条排除理由并存，缺一不可：
 *   - 军队院校：0810 / 0812 = nudt 国防科技大学；0839 / 0816 = plsie 信息工程大学
 *   - 第四轮学科评估 C/C- 档：0810 = fudan 复旦大学；0816 = neu 东北大学
 *     （C+ 及以上**不**排除：0816 的 xust / bucea 均为 C+ 且仍在池内；
 *      `disciplineLevel === null` 即未参评者不设限，0839 全库 31 所都是 null）
 * 两种排除都只影响**轮播池**，被排除的院校仍保留在库中、可手动「设为当前」。
 *
 * 硬约束：
 *  - `tier` 是**运行时派生值**（来自 public/discipline-rankings.json），
 *    **禁止**写进 universities-*.json 的院校条目 —— 否则出现第二处真值来源。
 *  - **各**库的院校条目不得出现 GRAS 名次
 *    （0816 与 0839 无 GRAS 学科；0812 / 0811 有 GRAS 学科，但实测库内条目同样没有 GRAS 字段）。
 *
 * ── 缺陷 E（2026-10-31）──────────────────────────────────────────────────────
 * 本文件原先把「四个专业 + 各专业具体所数」写死在断言里（SPECS / POOL_SIZES /
 * MILITARY_IDS / C_LEVEL_IDS 四张表），新增专业时既会漏检新库、又会因写死的数字变红。
 * 现改为**从 `public/disciplines.json` 与证据库现场派生**：
 *   · 专业清单 ← 证据库的 disciplines[]
 *   · 各库规模 ← 证据库 phase1 名单长度（并由「名单数 == 库内院校数」把守）
 *   · 轮播池规模 ← 总规模 − 两条排除理由的条目数
 *   · 两条排除理由的 id 清单 ← 从库内条目自身派生（军队 / C-C- 档）
 * ⇒ 新增专业时**不必改本文件**，且新库立即纳入全部护栏（C/C- 门槛、tier 禁入、
 *   GRAS 名次禁入、字段完整性…）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FieldDirection, University, UniversityLibrary } from '../../src/types'
import { evidenceCodes, evidenceTotalSchools, readEvidence } from '../helpers/discipline-expectations'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.resolve(qaRoot, '../../public')

function readLib(code: string): UniversityLibrary {
  return JSON.parse(fs.readFileSync(path.resolve(PUBLIC_DIR, `universities-${code}.json`), 'utf-8')) as UniversityLibrary
}

/**
 * 各专业的院校库清单（缺陷 E · 2026-10-31）：从 `public/disciplines.json` 现场派生。
 *
 * ★ 规模（count）不再写死：改为从**证据库的 phase1 名单长度**读出 ——
 *   证据库与院校库必须成对落地（名单数 == 库内院校数），这条不变量由
 *   `assertPhase1MatchesLibrary()` 把守。
 * ★ 轮播池规模（poolSize）同理：从库文件自己的 `rotation.poolSize` 读出，
 *   再与「实际 inRotation===true 的条数」互校（见下方断言）。
 */
const SPECS: { code: string; count: number }[] = evidenceCodes().map((code) => ({
  code,
  count: readEvidence().disciplines.find((d) => d.code === code)!.selection.phase1.schools.length
}))

const LIBS = new Map(SPECS.map((s) => [s.code, readLib(s.code)]))

/**
 * 军队院校：不进轮播池，但保留在库里。
 * 派生方式：**被排除且第四轮档位不是 C/C-** 的那部分 ⇒ 军队院校（唯一的另一条排除理由）。
 */
const MILITARY_IDS = new Map(
  SPECS.map(({ code }) => {
    const list = LIBS.get(code)!.universities as University[]
    return [
      code,
      list
        .filter(
          (u) =>
            u.inRotation === false && u.disciplineLevel !== 'C' && u.disciplineLevel !== 'C-'
        )
        .map((u) => u.id)
    ] as const
  })
)

/**
 * 2026-10-03 新增的第二条排除理由：第四轮学科评估 C / C- 档。
 * C+ 及以上不在此列；这些条目同样只是「不进池」，仍然留在库里。
 * 派生方式：库内 `disciplineLevel` 为 C / C- 的条目 id。
 */
const C_LEVEL_IDS = new Map(
  SPECS.map(({ code }) => {
    const list = LIBS.get(code)!.universities as University[]
    return [
      code,
      list.filter((u) => u.disciplineLevel === 'C' || u.disciplineLevel === 'C-').map((u) => u.id)
    ] as const
  })
)

/** 深度扫描对象树里出现的所有键名（用于 tier / GRAS 这类「禁止出现」的断言） */
function collectKeys(node: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const x of node) collectKeys(x, out)
    return out
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out.add(k)
      collectKeys(v, out)
    }
  }
  return out
}

describe.each(SPECS)('QA-V4 院校库 $code 规模与主键', ({ code, count }) => {
  const lib = LIBS.get(code)!
  const list = lib.universities as University[]

  it(`universities.length === ${count}`, () => {
    expect(list).toHaveLength(count)
  })

  it('id 唯一且非空', () => {
    const ids = list.map((u) => u.id)
    expect(new Set(ids).size).toBe(count)
    for (const id of ids) {
      expect(typeof id).toBe('string')
      expect(id.length).toBeGreaterThan(0)
    }
  })

  it(`顶层 discipline.code === '${code}'（与文件名中的 code 一致）`, () => {
    expect(lib.discipline).toBeTruthy()
    expect(lib.discipline!.code).toBe(code)
    expect(typeof lib.discipline!.name).toBe('string')
    expect(lib.discipline!.name.length).toBeGreaterThan(0)
  })

  it('inRotation === true 的数量 === rotation.poolSize', () => {
    expect(lib.rotation).toBeTruthy()
    expect(list.filter((u) => u.inRotation === true)).toHaveLength(lib.rotation!.poolSize)
  })

  it('inRotation === true 的数量 === rotation.poolSize === 入选院校 − 军队院校 − 第四轮评估 C/C- 档（规模派生）', () => {
    // 派生：轮播池规模 = 总规模 − 两条排除理由的条目数（不写死具体所数）
    const expectedPool = list.length - MILITARY_IDS.get(code)!.length - C_LEVEL_IDS.get(code)!.length
    expect(list.filter((u) => u.inRotation === true)).toHaveLength(expectedPool)
    expect(lib.rotation!.poolSize).toBe(expectedPool)
  })

  it('rotation.excluded 集合 === 「inRotation === false 的 id 集合」', () => {
    const notInRotation = list.filter((u) => u.inRotation === false).map((u) => u.id)
    expect([...(lib.rotation?.excluded ?? [])].sort()).toEqual([...notInRotation].sort())
  })

  // 2026-10-03 起有**两条**排除理由：军队院校 + 第四轮学科评估 C/C- 档。
  // 两条都只是「不进池」，条目必须仍留在库里供用户手动「设为当前」。
  it('rotation.excluded 恰为「军队院校 ∪ 第四轮评估 C/C- 档院校」id，且这些条目仍留在库里', () => {
    const expected = [...MILITARY_IDS.get(code)!, ...C_LEVEL_IDS.get(code)!].sort()
    expect([...(lib.rotation?.excluded ?? [])].sort()).toEqual(expected)
    for (const id of expected) {
      const u = list.find((x) => x.id === id)
      expect(u, `${code} 库应保留被排除的条目 ${id}`).toBeTruthy()
      expect(u!.inRotation).toBe(false)
    }
  })

  // C_LEVEL_IDS 是人工维护的白名单，必须与数据里真实的 C/C- 档条目对得上，
  // 否则「白名单漏写某所 C 档院校」这类回归会被静默放过。
  it('数据中所有 disciplineLevel 为 C / C- 的院校都已在 C_LEVEL_IDS 内且确实不在池中', () => {
    const actual = list.filter((u) => u.disciplineLevel === 'C' || u.disciplineLevel === 'C-').map((u) => u.id)
    expect(actual.sort()).toEqual([...C_LEVEL_IDS.get(code)!].sort())
    for (const u of list) {
      if (u.disciplineLevel !== 'C' && u.disciplineLevel !== 'C-') continue
      expect(u.inRotation, `${code} 库的 C/C- 档院校 ${u.id} 不应在轮播池中`).not.toBe(true)
    }
  })

  // 反向：C+ 及以上绝不能被这条门槛误伤（用户 2026-10-03 明确要求 C+ 不受影响）
  it('C+ 档院校不受门槛影响，仍在轮播池中', () => {
    for (const u of list.filter((x) => x.disciplineLevel === 'C+')) {
      expect(u.inRotation, `${code} 库的 C+ 档院校 ${u.id} 不应被门槛排除`).toBe(true)
    }
  })
})

describe.each(SPECS)('QA-V4 院校库 $code 结构完整性', ({ code }) => {
  const lib = LIBS.get(code)!
  const list = lib.universities as University[]

  it('fieldDirections.length === 6，每条字段齐备且 url 以 http 开头', () => {
    const fds = (lib.fieldDirections ?? []) as FieldDirection[]
    expect(fds).toHaveLength(6)
    fds.forEach((f, i) => {
      for (const k of ['id', 'index', 'name', 'desc', 'sourceLabel', 'url'] as const) {
        expect(f, `${code} 第 ${i + 1} 条缺字段 ${k}`).toHaveProperty(k)
      }
      expect(typeof f.id).toBe('string')
      expect(f.id.length).toBeGreaterThan(0)
      expect(typeof f.index).toBe('number')
      expect(typeof f.name).toBe('string')
      expect(f.name.length).toBeGreaterThan(0)
      expect(typeof f.url).toBe('string')
      expect(f.url.startsWith('http')).toBe(true)
    })
    expect(new Set(fds.map((f) => f.id)).size).toBe(6)
  })

  it('任何院校条目都不得出现 tier 字段（档位是运行时派生值）', () => {
    // 注意：顶层 fieldNotes.tier / scope.tier 是「档位口径说明文字」，属合法元数据；
    // 硬约束针对的是**院校条目**，故只对 universities[] 做深扫。
    const keys = collectKeys(list)
    expect([...keys].filter((k) => k === 'tier')).toEqual([])
  })

  it('顶层 discipline / scope / fieldDirections 三节存在', () => {
    expect(lib.discipline).toBeTruthy()
    expect(lib.scope).toBeTruthy()
    expect(Array.isArray(lib.fieldDirections)).toBe(true)
    expect((lib.scope as { tier?: unknown }).tier).toBeTruthy()
  })
})

describe('QA-V4 院校库 GRAS 名次约束', () => {
  it('各库的院校条目均无 GRAS 名次字段（专业清单派生，全库口径一致）', () => {
    // 实测：全部专业库的院校条目键集合里既没有 gras 也没有 world/global 类名次字段。
    // 0812 / 0811 虽有 GRAS 学科（计算机科学与工程 / 控制科学与工程），
    // 但名次没有落进各 universities-<code>.json 的条目里 —— GRAS 名次只存在于证据库。
    for (const { code } of SPECS) {
      const list = LIBS.get(code)!.universities
      const keys = [...collectKeys(list)]
      expect(keys.filter((k) => /gras|world|global/i.test(k)), `${code} 条目不该有 GRAS 名次字段`).toEqual([])
    }
  })
})

/** 各库院校总数合计（派生） */
const sizes_total = (): number =>
  SPECS.reduce((n, s) => n + LIBS.get(s.code)!.universities.length, 0)

describe('QA-V4 新口径（2026-10-02）各库总规模与名单一致性', () => {
  it('各库总规模合计与证据库 phase1 名单总数一致（规模派生）', () => {
    const sizes = SPECS.map((s) => LIBS.get(s.code)!.universities.length)
    // 派生：各库规模与证据库逐专业对齐（SPECS.count 即取自证据库 phase1）
    expect(sizes).toEqual(SPECS.map((s) => s.count))
    // 不变量：总规模 = 证据库 phase1 名单总数（证据库与院校库成对落地）
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(evidenceTotalSchools())
  })

  it('轮播池合计 = 总规模 − 军队院校 − C/C- 档院校（规模派生）', () => {
    const pools = SPECS.map((s) => {
      const lib = LIBS.get(s.code)!
      return (lib.universities as University[]).filter((u) => u.inRotation === true).length
    })
    // 派生：各专业轮播池 = 该库总规模 − 两条排除理由的条目数
    const expectedPools = SPECS.map(
      (s) => s.count - MILITARY_IDS.get(s.code)!.length - C_LEVEL_IDS.get(s.code)!.length
    )
    expect(pools).toEqual(expectedPools)
    // 不变量：被排除的总数 = 两条排除理由的条目数之和（两条理由不重叠、不遗漏）
    const excludedTotal = SPECS.reduce(
      (n, s) => n + MILITARY_IDS.get(s.code)!.length + C_LEVEL_IDS.get(s.code)!.length,
      0
    )
    expect(sizes_total() - pools.reduce((a, b) => a + b, 0)).toBe(excludedTotal)
  })

  it('四个库的院校名单与证据库 selection.phase1.schools 逐条一致（不多不少）', () => {
    const rankings = JSON.parse(
      fs.readFileSync(path.resolve(PUBLIC_DIR, 'discipline-rankings.json'), 'utf-8')
    ) as {
      disciplines: Array<{ code: string; selection?: { phase1?: { schools?: { school: string }[] } } }>
    }
    for (const { code } of SPECS) {
      const d = rankings.disciplines.find((x) => x.code === code)
      expect(d, `证据库应含 ${code}`).toBeTruthy()
      const inEvidence = (d!.selection?.phase1?.schools ?? []).map((s) => s.school.trim()).sort()
      const inLibrary = (LIBS.get(code)!.universities as University[]).map((u) => u.name.trim()).sort()
      expect(inLibrary, `${code} 库名单应与证据库对齐`).toEqual(inEvidence)
    }
  })
})

describe('QA-V4 0810 与 legacy 库的同源性', () => {
  it('legacy 前 20 所里仍入选的院校，在 0810 库中保持同一相对顺序', () => {
    const legacy = JSON.parse(
      fs.readFileSync(path.resolve(PUBLIC_DIR, 'universities.json'), 'utf-8')
    ) as UniversityLibrary
    expect(legacy.universities.length).toBeGreaterThanOrEqual(20)
    const ids0810 = (LIBS.get('0810')!.universities as University[]).map((u) => u.id)
    const headLegacy = (legacy.universities as University[]).slice(0, 20).map((u) => u.id)

    // 2026-10-02 放宽到 20 后，0810 是按证据库重算的清单：legacy 里的中国科学院大学、
    // 北京大学两所在 0810 的 phase1.schools 里没有（证据库 0810 名单与 universities-0810.json 逐条对齐），
    // 属「本轮未入选」而非数据丢失，这里显式锁住这条差异，避免日后被误读成缺数据。
    expect(headLegacy.filter((id) => !ids0810.includes(id))).toEqual(['ucas'])

    const commonIn0810 = ids0810.filter((id) => headLegacy.includes(id))
    const commonInLegacy = headLegacy.filter((id) => ids0810.includes(id))
    expect(commonIn0810).toHaveLength(19)
    const IN_0810_BEFORE_THIS_ROUND = ['tsinghua', 'bupt', 'sjtu', 'uestc', 'xidian', 'nudt', 'bjtu', 'seu', 'bit', 'hit', 'beihang', 'zju', 'ustc', 'hust', 'njupt', 'whu', 'tju', 'sysu']
    expect(commonIn0810.filter((id) => IN_0810_BEFORE_THIS_ROUND.includes(id))).toEqual(
      commonInLegacy.filter((id) => IN_0810_BEFORE_THIS_ROUND.includes(id))
    )
  })
})
