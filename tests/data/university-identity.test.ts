/**
 * 院校身份字段（英文名 / 校训 / 英文简称）完整性回归 —— 2026-12-23 补齐后建立。
 *
 * 约束来源：库内 `fieldNotes.motto` ——「仅记录学校官方现行校训；无官方校训者填 null」。
 *   - 九个学科种子库（0802/0808/0810/0811/0812/0814/0816/0839/1401）去重后 101 所院校。
 *   - 北京大学（pku）查无官方校训，是唯一允许 motto 为 null 的院校（见
 *     docs/evidence/university-identity-audit-20261223.md §三）。
 *   - 英文简称表须覆盖当前全部院校 id，且显式登记，不依赖 id.toUpperCase() 兜底。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { UNIVERSITY_ABBR, universityAbbr } from '../../src/data/universityAbbr'
import type { University, UniversityLibrary } from '../../src/types'

const SEED_CODES = ['0802', '0808', '0810', '0811', '0812', '0814', '0816', '0839', '1401'] as const

function readSeed(code: string): UniversityLibrary {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public', `universities-${code}.json`), 'utf-8')
  ) as UniversityLibrary
}

const seeds = SEED_CODES.map((code) => ({ code, lib: readSeed(code) }))
const occurrences: Array<{ code: string; u: University }> = seeds.flatMap(({ code, lib }) =>
  lib.universities.map((u) => ({ code, u }))
)

/** id → 该校所有出现记录（同一学校可在多个学科库出现，身份字段须一致） */
const byId = new Map<string, Array<{ code: string; u: University }>>()
for (const occ of occurrences) {
  const list = byId.get(occ.u.id) ?? []
  list.push(occ)
  byId.set(occ.u.id, list)
}
const ids = [...byId.keys()].sort()

describe('院校身份字段完整性（9 库去重院校）', () => {
  it('9 库去重后共 101 所院校（本批 35×9 冻结口径）', () => {
    expect(ids).toHaveLength(101)
  })

  it('所有院校的 enName 非空、跨库一致', () => {
    const bad: string[] = []
    for (const [id, list] of byId) {
      const values = [...new Set(list.map(({ u }) => (u.enName ?? '').trim()))]
      if (values.length !== 1 || !values[0] || values[0].length < 3) bad.push(`${id}: ${JSON.stringify(values)}`)
    }
    expect(bad).toEqual([])
  })

  it('所有校训非空且跨库一致；仅 pku（北京大学）按「无官方校训填 null」保持 null', () => {
    const missing = ids.filter((id) => byId.get(id)!.some(({ u }) => !u.motto?.trim()))
    expect(missing).toEqual(['pku'])

    const inconsistent: string[] = []
    for (const [id, list] of byId) {
      const values = [...new Set(list.map(({ u }) => (u.motto ?? '').trim()))]
      if (values.length !== 1) inconsistent.push(`${id}: ${JSON.stringify(values)}`)
    }
    expect(inconsistent).toEqual([])
  })

  it('本次补齐/统一的代表值落盘正确（防止写错库或写错值）', () => {
    const pick = (id: string) => byId.get(id)![0].u
    expect(pick('hfut').motto).toBe('厚德、笃学、崇实、尚新')
    expect(pick('gdut').motto).toBe('团结、勤奋、求是、创新')
    expect(pick('qtech').motto).toBe('严谨、勤奋、求实、创新')
    expect(pick('njfu').motto).toBe('诚朴雄伟，树木树人')
    expect(pick('sdau').name).toBe('山东建筑大学')
    expect(pick('sdau').motto).toBe('厚德博学 筑基建业')
    expect(pick('sdau').enName).toBe('Shandong Jianzhu University')
    expect(pick('pku').motto).toBeNull()
    expect(pick('sustech').enName).toBe('Southern University of Science and Technology')
    expect(pick('xauat').enName).toBe("Xi'an University of Architecture and Technology")
  })
})

describe('英文简称映射表（universityAbbr）', () => {
  it('当前 101 所院校全部显式登记（不靠 id.toUpperCase() 兜底）', () => {
    const missing = ids.filter((id) => !Object.prototype.hasOwnProperty.call(UNIVERSITY_ABBR, id))
    expect(missing).toEqual([])
    for (const id of ids) expect(universityAbbr(id)).toBeTruthy()
  })

  it('官方缩写与 id 大写不同者取官方值（防按 id 直译回归）', () => {
    const expected: Record<string, string> = {
      nwpu: 'NPU',
      ujs: 'JSU',
      sdau: 'SDJZU',
      glut: 'GUT',
      kmust: 'KUST',
      fjnu: 'FNU',
      jiangnan: 'JU',
      qtech: 'QUT',
      'nanjing-tech': 'NJTech',
      sustech: 'SUSTech',
      zjut: 'ZJUT',
      shiep: 'SUEP',
      cqjtu: 'CQJTU'
    }
    for (const [id, abbr] of Object.entries(expected)) {
      expect(universityAbbr(id), id).toBe(abbr)
    }
  })

  it('官方重名缩写按官方写法保留，两个 id 都能取到（HNU / HUST）', () => {
    expect(universityAbbr('hnu')).toBe('HNU')
    expect(universityAbbr('hainu')).toBe('HNU')
    expect(universityAbbr('hust')).toBe('HUST')
    expect(universityAbbr('hrbust')).toBe('HUST')
  })

  it('表内全部条目的简称形如大写字母（允许大小写混排的品牌写法）且非空', () => {
    for (const [id, abbr] of Object.entries(UNIVERSITY_ABBR)) {
      expect(abbr, id).toMatch(/^[A-Za-z]+$/)
    }
  })
})

describe('种子版本元信息', () => {
  it('官方英文校训补齐后 9 库 libRevision 均已递增，version 的 rN 与之一致', () => {
    const expected: Record<string, number> = {
      '0802': 3,
      '0808': 4,
      '0810': 4,
      '0811': 3,
      '0812': 4,
      '0814': 4,
      '0816': 6,
      '0839': 4,
      '1401': 3
    }
    for (const { code, lib } of seeds) {
      expect(lib.libRevision, code).toBe(String(expected[code]))
      expect(lib.version, code).toMatch(new RegExp(` r${expected[code]}$`))
      if (code === '0839') expect(lib.revision, code).not.toContain('【2026-12-23 身份字段补齐】')
      else expect(lib.revision, code).toContain('【2026-12-23 身份字段补齐】')
      expect(lib.revision, code).toContain('【2026-12-23 官方英文校训补齐】')
    }
  })
})

describe('官方英文校训 mottoEn（2026-12-23 补齐）', () => {
  it('315 条全部写入 mottoEn，且字段顺序紧随 motto，18 键契约一致', () => {
    const expectedKeys = [
      'id', 'name', 'enName', 'motto', 'mottoEn', 'location', 'inRotation',
      'disciplineLevel', 'qsRank', 'qsRankBand', 'brand', 'colorSource',
      'colorCalibrated', 'intro', 'strengths', 'links', 'notes', 'ruanke'
    ]
    expect(occurrences).toHaveLength(315)
    for (const { code, u } of occurrences) {
      expect(Object.keys(u).join(','), `${code}/${u.id}`).toBe(expectedKeys.join(','))
      expect('mottoEn' in u, `${code}/${u.id}`).toBe(true)
      expect(u.mottoEn === null || (typeof u.mottoEn === 'string' && u.mottoEn.length > 0), `${code}/${u.id}`).toBe(true)
    }
  })

  it('101 所唯一院校的 mottoEn 跨库一致，81 所有官方英文校训、20 所留 null', () => {
    const nonNull = new Set<string>()
    const nulls = new Set<string>()
    for (const [id, list] of byId) {
      const first = list[0].u.mottoEn
      for (const { code, u } of list) {
        expect(u.mottoEn, `${code}/${id}`).toBe(first)
      }
      if (first === null) nulls.add(id)
      else nonNull.add(id)
    }
    expect(nonNull.size).toBe(81)
    expect(nulls.size).toBe(20)
  })

  it('核查索引覆盖每个院校 id 和对应英文校训，9 库 fieldNotes.mottoEn 均记录口径', () => {
    const evidence = fs.readFileSync(
      path.resolve(process.cwd(), 'docs/evidence/university-english-motto-20261223.md'), 'utf-8'
    )
    expect(evidence).toContain('| id | 学校 | mottoEn | 核查来源 | 说明 |')
    const rows = evidence.split('\n')
    for (const [id, list] of byId) {
      const row = rows.find((line) => line.startsWith(`| ${id} |`))
      expect(row, id).toContain(`| ${list[0].u.mottoEn ?? 'null'} |`)
    }
    for (const { code, lib } of seeds) {
      expect(typeof lib.fieldNotes?.mottoEn, code).toBe('string')
      expect(String(lib.fieldNotes?.mottoEn), code).toContain('docs/evidence/university-english-motto-20261223.md')
    }
  })
})
