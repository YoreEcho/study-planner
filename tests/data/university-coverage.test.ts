import { describe, expect, it } from 'vitest'
import type { University } from '../../src/types'
import {
  TRACKED_FIELDS,
  type FieldStatusMap,
  type TrackedFieldKey,
} from '../../src/lib/universityFieldStatus'
import {
  buildCoverageReport,
  evaluateDisciplineCoverage,
  formatCoverageMarkdown,
} from '../../src/lib/universityCoverage'

function university(id = 'alpha'): University {
  return {
    id,
    name: '甲大学',
    enName: 'Alpha University',
    motto: '求真',
    mottoEn: 'Seek truth',
    location: '上海',
    inRotation: true,
    disciplineLevel: 'A+',
    qsRank: 20,
    qsRankBand: '20-30',
    brand: { primary: '#111111', secondary: '#222222', tint: '#333333', deep: '#444444' },
    colorSource: '学校视觉识别手册',
    colorCalibrated: false,
    intro: '一所用于测试的大学',
    strengths: ['数学', '物理'],
    links: [{ label: '官网', url: 'https://alpha.example' }],
    ruanke: { rank: 5, percentile: '12.5%', year: 2025 },
  }
}

function allVerified(): FieldStatusMap {
  return Object.fromEntries(
    TRACKED_FIELDS.map(({ key }) => [
      key,
      { state: 'verified', sourceUrl: 'https://source.example/' + key, checkedAt: '2026-12-01' },
    ]),
  ) as FieldStatusMap
}

function declared(): University {
  return { ...university(), fieldStatus: allVerified() }
}

describe('V6 P1 单库 G0–G4 门禁', () => {
  it('仅排除有证据的不适用，未公布仍计入，缺证据退回待核', () => {
    const u = declared()
    u.disciplineLevel = null
    const check = () => evaluateDisciplineCoverage({
      code: '1405', name: '智能科学与技术', hasLibrary: true, libraryData: { universities: [u] },
    }, { asOf: '2026-12-29' })
    const status = u.fieldStatus!
    status.disciplineLevel = { state: 'officially_absent', checkedAt: '2026-12-29',
      sourceUrl: 'https://source.example/catalog', note: '该轮之后才设立' }
    expect(check().gates.g3.passed).toBe(false)
    status.disciplineLevel.notApplicable = true
    expect(check().gates.g3.passed).toBe(true)
    expect(check().rates).toMatchObject({ verified: 1, settled: 1, notApplicable: 1 })
    delete status.disciplineLevel.sourceUrl
    expect(check().rates.notApplicable).toBe(0)
    expect(check().gates.g3.passed).toBe(false)
    expect(check().gates.g1.passed).toBe(false)
  })
  it('13 个受控字段全部合法核实才通过 G0–G3；G4 达标不影响核心结论', () => {
    const row = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [declared()] },
    }, { asOf: '2026-12-28' })

    expect(row.corePassed).toBe(true)
    expect(row.status).toBe('core_gate_passed')
    expect(row.integrityIssueCount).toBe(0)
    expect(row.gates.g0.passed).toBe(true)
    expect(row.gates.g1.passed).toBe(true)
    expect(row.gates.g2.observed).toContain('3/3')
    expect(row.gates.g3.observed).toContain('5/5')
    expect(row.g4.hardGate).toBe(false)
    expect(row.g4.byField.every((field) => field.suggestedMet)).toBe(true)
  })

  it('G1 可过但 G2 失败：必备字段只有 2/3 有证据核实，其余有证据不代表已核实', () => {
    const item = declared()
    item.fieldStatus = {
      ...item.fieldStatus,
      location: { state: 'officially_absent', sourceUrl: 'https://source.example/absent', checkedAt: '2026-12-01' },
    }
    item.location = ''
    const row = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [item] },
    }, { asOf: '2026-12-28' })

    expect(row.integrityIssueCount).toBe(0)
    expect(row.gates.g0.passed).toBe(true)
    expect(row.gates.g1.passed).toBe(true)
    expect(row.gates.g2.passed).toBe(false)
    expect(row.gates.g2.observed).toContain('2/3 verified（66.67%）')
    expect(row.corePassed).toBe(false)
  })

  it('未声明的字段按 unchecked，不把已有值当作已核实；G4 缺失不是硬门槛', () => {
    const core = university()
    const enhanced: TrackedFieldKey[] = TRACKED_FIELDS.filter((f) => f.tier === 'enhanced').map((f) => f.key)
    const statuses = Object.fromEntries(
      TRACKED_FIELDS.filter((f) => f.tier !== 'enhanced').map((f) => [
        f.key,
        { state: 'verified', sourceUrl: 'https://source.example/' + f.key, checkedAt: '2026-12-01' },
      ]),
    ) as FieldStatusMap
    core.fieldStatus = statuses
    const row = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [core] },
    }, { asOf: '2026-12-28' })

    expect(row.gates.g1.passed).toBe(false)
    expect(row.gates.g2.passed).toBe(true)
    expect(row.gates.g3.passed).toBe(true)
    expect(row.fieldStatus.byState.unchecked).toBe(enhanced.length)
    expect(row.g4.allFieldsMeetSuggestion).toBe(false)
    expect(row.corePassed).toBe(false)
  })

  it('增强层未交代只登记为 G4 进展缺口：G0/G2/G3 通过，核心仍因 G1 未过而失败', () => {
    const statuses = allVerified()
    for (const field of TRACKED_FIELDS.filter((f) => f.tier === 'enhanced')) {
      delete statuses[field.key]
    }
    const core = university()
    core.fieldStatus = statuses
    const row = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [core] },
    }, { asOf: '2026-12-28' })

    expect(row.g4.allFieldsMeetSuggestion).toBe(false)
    expect(row.g4.byField.every((field) => field.settledRate === 0)).toBe(true)
    expect(row.gates.g0.passed).toBe(true)
    expect(row.gates.g1.passed).toBe(false)
    expect(row.gates.g2.passed).toBe(true)
    expect(row.gates.g3.passed).toBe(true)
    expect(row.corePassed).toBe(false)
  })

  it('未建库不得标为通过，也不得虚构 13 字段槽位', () => {
    const row = evaluateDisciplineCoverage({
      code: '0701', name: '数学', hasLibrary: false,
      staticDirectionCount: 3, dynamicUpdateCount: 2,
    }, { asOf: '2026-12-28' })

    expect(row.status).toBe('not_built')
    expect(row.corePassed).toBe(false)
    expect(row.evaluatedRecordCount).toBe(0)
    expect(row.fieldStatus.totalSlots).toBe(0)
    expect(Object.values(row.gates).every((gate) => !gate.applicable && !gate.passed)).toBe(true)
    expect(row.staticDirectionCount).toBe(3)
    expect(row.dynamicUpdateCount).toBe(2)
  })

  it('重复 id、空库与非对象记录是结构问题，不被算作通过', () => {
    const duplicate = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [declared(), declared()] },
    }, { asOf: '2026-12-28' })
    expect(duplicate.structuralIssues.map((issue) => issue.code)).toContain('record_id_duplicate')
    expect(duplicate.gates.g0.passed).toBe(false)
    expect(duplicate.integrityIssueCount).toBe(duplicate.structuralIssues.length)

    const empty = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [] },
    }, { asOf: '2026-12-28' })
    expect(empty.structuralIssues.map((issue) => issue.code)).toEqual(['library_empty'])
    expect(empty.gates.g0.passed).toBe(false)
    expect(empty.corePassed).toBe(false)

    const malformed = evaluateDisciplineCoverage({
      code: '0812', name: '计算机科学与技术', hasLibrary: true,
      libraryData: { universities: [null, 'not-a-record'] },
    }, { asOf: '2026-12-28' })
    expect(malformed.structuralIssues.map((issue) => issue.code)).toEqual([
      'record_not_object', 'record_not_object',
    ])
    expect(malformed.evaluatedRecordCount).toBe(0)
    expect(malformed.corePassed).toBe(false)
  })
})

describe('V6 P1 56 专业汇总与 Markdown 看板', () => {
  it('只累加已建库的字段槽位；未建库仍计入目录数、方向数和缺口数', () => {
    const report = buildCoverageReport([
      {
        code: '0812', name: '计算机科学与技术', majorName: '工学', majorCode: '08',
        library: 'data-disciplines-0812.json', hasLibrary: true,
        libraryData: { universities: [declared()] }, staticDirectionCount: 6, dynamicUpdateCount: 3,
      },
      {
        code: '0701', name: '数学', library: '', hasLibrary: false,
        staticDirectionCount: 5, dynamicUpdateCount: 2,
      },
    ], { asOf: '2026-12-28', generatedAt: '2026-12-28T19:00:00.000Z', catalogVersion: 'test' })

    expect(report.totals).toMatchObject({
      disciplines: 2,
      builtLibraries: 1,
      missingLibraries: 1,
      universityRecords: 1,
      evaluatedRecords: 1,
      fieldSlots: 13,
      verified: 13,
      officiallyAbsent: 0,
      unchecked: 0,
      integrityIssueCount: 0,
      coreGatePassedLibraries: 1,
      coreGateNotMetLibraries: 0,
      staticDirectionsCovered: 2,
      staticDirectionCount: 11,
      dynamicDisciplinesCovered: 2,
      dynamicUpdateCount: 5,
    })

    const md = formatCoverageMarkdown(report)
    expect(md).toContain('未建库的 1 个专业')
    expect(md).toContain('条目与专业关联数')
    expect(md).toContain('# V6 P1 · 56 个理工一级学科覆盖看板')
    expect(md).toContain('| 已建库 / 未建库 | 1 / 1 |')
    expect(md).toContain('| 13 字段槽位（已建库） | 13 |')
    expect(md).toContain('| 0701 | 数学 | 未建库 | — | — | — | — | — | — | 5 | 2 | — | — | — | — | 未建库（门禁不适用） |')
    expect(md).toContain('| 0812 | 计算机科学与技术 | 已建库 | 1 | 13 | 0 | 0 | 100.00% | 100.00% | 6 | 3 | 通过 | 通过 | 通过 | 通过 | G0–G3 通过 |')
    expect(md).toContain('## G4 增强字段进展（建议值，非硬门槛）')
    expect(md).not.toContain('### 0701 数学')
  })
})
