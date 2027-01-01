/**
 * V6 P1 · 56 专业覆盖看板与分库门禁（纯函数，可复现）
 *
 * 本模块只读取调用方传入的目录、院校库与前沿 feed，不补值、不联网、不修改数据。
 * 字段三态的唯一实现仍是 universityFieldStatus.ts；这里只汇总与判定 G0–G4，
 * 避免另建一套状态系统。门禁按单个院校库计算，未建库不等于通过。
 * 规范见 docs/university-field-status-spec.md「最低达标线（G0–G4）」。
 */
import {
  aggregateFieldStatus,
  evaluateRecordFieldStatus,
  settledRate,
  type FieldStatusAggregate,
  type FieldStatusCounts,
  type RecordFieldStatusEvaluation,
  type RecordFieldStatusIssue,
} from './universityFieldStatus'
import type { FieldTier } from './universityFieldStatus'
import type { University } from '../types'

export const COVERAGE_SCHEMA_VERSION = 1
export const CORE_VERIFIED_THRESHOLD = 0.9
export const G4_SUGGESTED_SETTLED_THRESHOLD = 0.8

export interface CoverageStructuralIssue {
  code:
    | 'library_not_object'
    | 'universities_not_array'
    | 'library_empty'
    | 'record_not_object'
    | 'record_id_missing'
    | 'record_id_duplicate'
  message: string
  recordIndex?: number
}

export interface CoverageTierProgress extends FieldStatusCounts {
  applicableTotal: number
  verifiedRate: number
  settledRate: number
  /** 该层是否全部为有证据状态（无 unchecked）。 */
  fullySettled: boolean
  /** G2/G3 的硬件门槛：≥90% verified 且无 unchecked；无记录为 false。 */
  meetsRequiredThreshold: boolean
}

export interface CoverageGateResult {
  id: 'G0' | 'G1' | 'G2' | 'G3'
  label: string
  /** 未建库（或库结构无记录）时不可评估，不能算通过。 */
  applicable: boolean
  passed: boolean
  target: string
  observed: string
  reasons: string[]
}

export interface CoverageEnhancedFieldProgress {
  field: string
  label: string
  total: number
  verified: number
  officially_absent: number
  unchecked: number
  verifiedRate: number
  settledRate: number
  /** 建议值 80%，仅用于提示进展，不参与 corePassed。 */
  suggestedMet: boolean
}

export interface CoverageG4Progress {
  id: 'G4'
  label: string
  hardGate: false
  suggestedThreshold: number
  allFieldsMeetSuggestion: boolean
  byField: CoverageEnhancedFieldProgress[]
}

export type CoverageLibraryStatus = 'not_built' | 'core_gate_not_met' | 'core_gate_passed'

export interface DisciplineCoverage {
  code: string
  name: string
  majorName: string
  majorCode: string
  library: string
  hasLibrary: boolean
  universityCount: number
  evaluatedRecordCount: number
  staticDirectionCount: number
  dynamicUpdateCount: number
  /** 13 字段 × 已成功评估的记录；完整明细在 fieldStatus.byField。 */
  fieldStatus: FieldStatusAggregate
  rates: {
    notApplicable: number
    verified: number
    settled: number
  }
  gates: {
    g0: CoverageGateResult
    g1: CoverageGateResult
    g2: CoverageGateResult
    g3: CoverageGateResult
  }
  g4: CoverageG4Progress
  /** G0–G3 全部通过（G4 不参与），且必须是已建库。 */
  corePassed: boolean
  status: CoverageLibraryStatus
  structuralIssues: CoverageStructuralIssue[]
  /** fieldStatus 的逐字段/记录级问题明细（id 来自院校记录）。 */
  fieldStatusIssues: RecordFieldStatusIssue[]
  /** fieldStatus 完整性问题 + 结构问题；G0 的 observed 口径。 */
  integrityIssueCount: number
}

export interface CoverageDisciplineInput {
  code: string
  name: string
  majorName?: string
  majorCode?: string
  library?: string
  hasLibrary: boolean
  /** 文件存在时传入解析后的 data-disciplines JSON；未建库时省略。 */
  libraryData?: unknown
  staticDirectionCount?: number
  dynamicUpdateCount?: number
}

export interface CoverageTotals {
  disciplines: number
  builtLibraries: number
  missingLibraries: number
  universityRecords: number
  evaluatedRecords: number
  fieldSlots: number
  notApplicable: number
  verified: number
  officiallyAbsent: number
  unchecked: number
  verifiedRate: number
  settledRate: number
  staticDirectionsCovered: number
  staticDirectionCount: number
  dynamicDisciplinesCovered: number
  dynamicUpdateCount: number
  integrityIssueCount: number
  coreGatePassedLibraries: number
  coreGateNotMetLibraries: number
}

export interface CoverageReport {
  schemaVersion: number
  generatedAt: string
  asOf: string
  catalogVersion: string
  methodology: {
    thresholds: { coreVerified: number; g4SuggestedSettled: number }
    rates: string
    gates: string
  }
  totals: CoverageTotals
  rows: DisciplineCoverage[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0
}

function percent(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`
}

function metricRates(counts: FieldStatusCounts, excluded: number): CoverageTierProgress {
  const applicableTotal = counts.total - excluded
  const verifiedRate = ratio(counts.verified, applicableTotal)
  const fullySettled = counts.total > 0 && counts.unchecked === 0
  return {
    ...counts,
    applicableTotal,
    verifiedRate,
    settledRate: settledRate(counts),
    fullySettled,
    meetsRequiredThreshold:
      counts.total > 0 && fullySettled && verifiedRate >= CORE_VERIFIED_THRESHOLD,
  }
}

function evaluateLibrary(
  input: CoverageDisciplineInput,
  asOf: string
): {
  fieldStatus: FieldStatusAggregate
  evaluationsOk: boolean
  excludedFields?: Record<string, number>
  fieldStatusIssues: RecordFieldStatusIssue[]
  universityCount: number
  staticIssues: CoverageStructuralIssue[]
} {
  const empty = aggregateFieldStatus([])
  if (!input.hasLibrary) {
    return {
      fieldStatus: empty,
      evaluationsOk: false,
      fieldStatusIssues: [],
      universityCount: 0,
      staticIssues: [],
    }
  }

  const lib = input.libraryData
  if (!isPlainRecord(lib)) {
    const issue: CoverageStructuralIssue = {
      code: 'library_not_object',
      message: '院校库文件不是 JSON 对象，无法评估',
    }
    return {
      fieldStatus: empty,
      evaluationsOk: false,
      fieldStatusIssues: [],
      universityCount: 0,
      staticIssues: [issue],
    }
  }

  if (!Array.isArray(lib.universities)) {
    const issue: CoverageStructuralIssue = {
      code: 'universities_not_array',
      message: '院校库缺少 universities 数组，无法逐校评估',
    }
    return {
      fieldStatus: empty,
      evaluationsOk: false,
      fieldStatusIssues: [],
      universityCount: 0,
      staticIssues: [issue],
    }
  }

  const rawRecords = lib.universities
  const issues: CoverageStructuralIssue[] = []
  if (rawRecords.length === 0) {
    issues.push({ code: 'library_empty', message: '院校库 universities 为空，不能视为已建库达标' })
  }

  const records: Array<{ raw: unknown; record: Record<string, unknown> }> = []
  rawRecords.forEach((raw, index) => {
    if (!isPlainRecord(raw)) {
      issues.push({
        code: 'record_not_object',
        recordIndex: index,
        message: `第 ${index + 1} 条院校记录不是对象，未纳入字段统计`,
      })
      return
    }
    records.push({ raw, record: raw })
  })

  const seenIds = new Map<string, number>()
  for (let index = 0; index < records.length; index += 1) {
    const id = records[index].record.id
    if (typeof id !== 'string' || id.trim() === '') {
      issues.push({
        code: 'record_id_missing',
        recordIndex: index,
        message: `第 ${index + 1} 条院校记录缺少非空 id`,
      })
      continue
    }
    if (seenIds.has(id)) {
      issues.push({
        code: 'record_id_duplicate',
        recordIndex: index,
        message: `院校 id「${id}」重复（首次出现在有效记录第 ${seenIds.get(id)! + 1} 条）`,
      })
    } else {
      seenIds.set(id, index)
    }
  }

  const evaluations: RecordFieldStatusEvaluation[] = []
  const excludedFields: Record<string, number> = {}
  for (const { record } of records) {
    // 已经过 plain-object 检查；字段缺失/类型错误由唯一三态实现按 missing 处理。
    const university = record as unknown as University
    const evaluation = evaluateRecordFieldStatus(university, { asOf })
    for (const f of evaluation.fields) {
      if (f.state === 'officially_absent' && university.fieldStatus?.[f.field]?.notApplicable === true) {
        excludedFields[f.field] = (excludedFields[f.field] ?? 0) + 1
      }
    }
    evaluations.push(evaluation)
  }
  return {
    fieldStatus: aggregateFieldStatus(evaluations),
    evaluationsOk: true,
    excludedFields,
    fieldStatusIssues: evaluations.flatMap((evaluation) => evaluation.issues),
    universityCount: rawRecords.length,
    staticIssues: issues,
  }
}

function gateBase(
  id: CoverageGateResult['id'],
  label: string,
  hasLibrary: boolean,
  target: string
): CoverageGateResult {
  return {
    id,
    label,
    applicable: hasLibrary,
    passed: false,
    target,
    observed: '',
    reasons: hasLibrary ? [] : ['院校库未建立：门禁不适用，不能标为通过'],
  }
}

/**
 * 评估单个专业。纯函数：不读写文件、不修订数据。
 */
export function evaluateDisciplineCoverage(
  input: CoverageDisciplineInput,
  options: { asOf?: string } = {}
): DisciplineCoverage {
  const asOf = options.asOf ?? new Date().toISOString().slice(0, 10)
  const { fieldStatus, evaluationsOk, fieldStatusIssues, universityCount, staticIssues, excludedFields = {} } =
    evaluateLibrary(input, asOf)
  const totalSlots = fieldStatus.totalSlots
  const evaluatedRecordCount = fieldStatus.universityCount
  const integrityIssueCount = fieldStatus.integrityIssueCount + staticIssues.length

  const notApplicable = Object.values(excludedFields).reduce((a, b) => a + b, 0)
  const tier = (name: FieldTier): CoverageTierProgress => metricRates(fieldStatus.byTier[name],
    fieldStatus.byField.reduce((n, f) => n + (f.tier === name ? excludedFields[f.field] ?? 0 : 0), 0))
  const required = tier('required')
  const important = tier('important')

  const g0 = gateBase('G0', '结构完整性', input.hasLibrary, 'fieldStatus 完整性 0 问题，库/记录结构合法')
  if (input.hasLibrary) {
    g0.passed = evaluationsOk && evaluatedRecordCount > 0 && integrityIssueCount === 0
    if (!evaluationsOk) g0.reasons.push('院校库结构不合法，无法完成逐校评估')
    if (input.hasLibrary && universityCount === 0) g0.reasons.push('没有可评估的院校记录')
    if (fieldStatus.integrityIssueCount > 0) {
      g0.reasons.push(`fieldStatus 完整性问题 ${fieldStatus.integrityIssueCount} 条（非法声明/证据缺失/值-状态矛盾）`)
    }
    for (const issue of staticIssues) g0.reasons.push(issue.message)
    g0.reasons = [...new Set(g0.reasons)]
  }
  g0.observed = input.hasLibrary
    ? `integrityIssueCount=${integrityIssueCount}（fieldStatus ${fieldStatus.integrityIssueCount} + 结构 ${staticIssues.length}），可评估记录 ${evaluatedRecordCount}/${universityCount}`
    : '未建库'

  const g1 = gateBase('G1', '状态完整（13 字段三态全部交代）', input.hasLibrary, '13 个受控字段 100% 具有合法声明（unchecked = 0）')
  if (input.hasLibrary) {
    g1.passed = totalSlots > 0 && fieldStatus.byState.unchecked === 0
    if (totalSlots === 0) g1.reasons.push('没有可评估的字段槽位')
    if (fieldStatus.byState.unchecked > 0) g1.reasons.push(`unchecked ${fieldStatus.byState.unchecked}/${totalSlots} 个槽位尚未有证据状态`)
    if (fieldStatus.integrityIssueCount > 0) g1.reasons.push(`存在 ${fieldStatus.integrityIssueCount} 条完整性问题，非法声明不能算已交代`)
  }
  g1.observed = input.hasLibrary
    ? `${totalSlots} 槽位：verified ${fieldStatus.byState.verified} / officially_absent ${fieldStatus.byState.officially_absent} / unchecked ${fieldStatus.byState.unchecked}`
    : '未建库'

  function coreTierGate(
    id: 'G2' | 'G3',
    label: string,
    progress: CoverageTierProgress
  ): CoverageGateResult {
    const gate = gateBase(id, label, input.hasLibrary, '该层 verified ≥90%（目标 95%），其余为有证据的 officially_absent（unchecked = 0）')
    if (input.hasLibrary) {
      gate.passed = progress.meetsRequiredThreshold
      if (progress.total === 0) gate.reasons.push('没有可评估的该层字段槽位')
      if (progress.unchecked > 0) gate.reasons.push(`该层仍有 unchecked ${progress.unchecked}/${progress.total} 个槽位`)
      if (progress.total > 0 && progress.verifiedRate < CORE_VERIFIED_THRESHOLD) {
        gate.reasons.push(`该层 verified 比例 ${percent(progress.verifiedRate)} 低于 90%`)
      }
      if (fieldStatus.integrityIssueCount > 0) {
        gate.reasons.push(`存在 ${fieldStatus.integrityIssueCount} 条完整性问题，非法声明已按 unchecked 计`)
      }
    }
    gate.observed = input.hasLibrary
      ? `${label} ${progress.verified}/${progress.applicableTotal} verified（${percent(progress.verifiedRate)}），排除不适用 ${progress.total - progress.applicableTotal}，officially_absent ${progress.officially_absent}，unchecked ${progress.unchecked}`
      : '未建库'
    return gate
  }

  const g2 = coreTierGate('G2', '必备字段', required)
  const g3 = coreTierGate('G3', '重要字段', important)

  // G4 只登记进展：逐字段给已交代率与建议值是否达到；不纳入 corePassed / CLI 退出码。
  const g4ByField: CoverageEnhancedFieldProgress[] = fieldStatus.byField
    .filter((f) => f.tier === 'enhanced')
    .map((f) => {
      const rate = settledRate(f)
      return {
        field: f.field,
        label: f.label,
        total: f.total,
        verified: f.verified,
        officially_absent: f.officially_absent,
        unchecked: f.unchecked,
        verifiedRate: ratio(f.verified, f.total - (excludedFields[f.field] ?? 0)),
        settledRate: rate,
        suggestedMet: f.total > 0 && rate >= G4_SUGGESTED_SETTLED_THRESHOLD,
      }
    })
  const g4: CoverageG4Progress = {
    id: 'G4',
    label: '增强字段进展',
    hardGate: false,
    suggestedThreshold: G4_SUGGESTED_SETTLED_THRESHOLD,
    allFieldsMeetSuggestion:
      g4ByField.length > 0 && g4ByField.every((f) => f.total > 0 && f.suggestedMet),
    byField: g4ByField,
  }

  const gates = { g0, g1, g2, g3 }
  const corePassed = input.hasLibrary && g0.passed && g1.passed && g2.passed && g3.passed
  const status: CoverageLibraryStatus = !input.hasLibrary
    ? 'not_built'
    : corePassed
      ? 'core_gate_passed'
      : 'core_gate_not_met'

  return {
    code: input.code,
    name: input.name,
    majorName: input.majorName ?? '',
    majorCode: input.majorCode ?? '',
    library: input.library ?? '',
    hasLibrary: input.hasLibrary,
    universityCount,
    evaluatedRecordCount,
    staticDirectionCount: Math.max(0, input.staticDirectionCount ?? 0),
    dynamicUpdateCount: Math.max(0, input.dynamicUpdateCount ?? 0),
    fieldStatus,
    rates: {
      notApplicable,
      verified: ratio(fieldStatus.byState.verified, totalSlots - notApplicable),
      settled: ratio(fieldStatus.byState.verified + fieldStatus.byState.officially_absent, totalSlots),
    },
    gates,
    g4,
    corePassed,
    status,
    structuralIssues: staticIssues,
    fieldStatusIssues,
    integrityIssueCount,
  }
}

/**
 * 由各专业评估结果合成总报告。totals 仅按已建库的真实数字相加，不把未建库补零后称为达标。
 */
export function buildCoverageReport(
  inputs: readonly CoverageDisciplineInput[],
  meta: { asOf?: string; generatedAt?: string; catalogVersion?: string } = {}
): CoverageReport {
  const asOf = meta.asOf ?? new Date().toISOString().slice(0, 10)
  const rows = inputs.map((input) => evaluateDisciplineCoverage(input, { asOf }))
  let universities = 0
  let evaluatedRecords = 0
  let fieldSlots = 0
  let notApplicable = 0
  let verified = 0
  let officiallyAbsent = 0
  let unchecked = 0
  let staticDirectionsCovered = 0
  let staticDirectionCount = 0
  let dynamicDisciplinesCovered = 0
  let dynamicUpdateCount = 0
  let integrityIssueCount = 0
  let coreGatePassedLibraries = 0
  let coreGateNotMetLibraries = 0
  let builtLibraries = 0

  for (const row of rows) {
    staticDirectionCount += row.staticDirectionCount
    dynamicUpdateCount += row.dynamicUpdateCount
    if (row.staticDirectionCount > 0) staticDirectionsCovered += 1
    if (row.dynamicUpdateCount > 0) dynamicDisciplinesCovered += 1
    if (!row.hasLibrary) continue
    builtLibraries += 1
    universities += row.universityCount
    evaluatedRecords += row.evaluatedRecordCount
    const s = row.fieldStatus.byState
    fieldSlots += row.fieldStatus.totalSlots
    notApplicable += row.rates.notApplicable
    verified += s.verified
    officiallyAbsent += s.officially_absent
    unchecked += s.unchecked
    integrityIssueCount += row.integrityIssueCount
    if (row.corePassed) coreGatePassedLibraries += 1
    else coreGateNotMetLibraries += 1
  }

  return {
    schemaVersion: COVERAGE_SCHEMA_VERSION,
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    asOf,
    catalogVersion: meta.catalogVersion ?? '',
    methodology: {
      thresholds: { coreVerified: CORE_VERIFIED_THRESHOLD, g4SuggestedSettled: G4_SUGGESTED_SETTLED_THRESHOLD },
      rates:
        '已核验率 = verified / (字段槽位 − 有官方证据的不适用项)。已交代率 = (verified + officially_absent) / 字段槽位。未公布和待核实仍计入核实率分母。',
      gates:
        'G0–G3 逐库判定；G1 unchecked=0；G2/G3 该层 verified≥90% 且其余为有证据的 officially_absent。G4 仅登记建议进展（增强层逐字段已交代≥80% 为建议），不是硬门槛，不参与 corePassed。',
    },
    totals: {
      disciplines: rows.length,
      builtLibraries,
      missingLibraries: rows.length - builtLibraries,
      universityRecords: universities,
      evaluatedRecords,
      fieldSlots,
      verified,
      officiallyAbsent,
      unchecked,
      notApplicable,
      verifiedRate: ratio(verified, fieldSlots - notApplicable),
      settledRate: ratio(verified + officiallyAbsent, fieldSlots),
      staticDirectionsCovered,
      staticDirectionCount,
      dynamicDisciplinesCovered,
      dynamicUpdateCount,
      integrityIssueCount,
      coreGatePassedLibraries,
      coreGateNotMetLibraries,
    },
    rows,
  }
}

/** 转义 Markdown 表格单元格；不改变报告数据。 */
function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function yesNo(passed: boolean, applicable = true): string {
  if (!applicable) return '—（未建库）'
  return passed ? '通过' : '未通过'
}

/**
 * 渲染人类可读看板。脚本与测试共用，保证 Markdown 与同一份 JSON 数据同源。
 */
export function formatCoverageMarkdown(report: CoverageReport): string {
  const t = report.totals
  const md: string[] = []
  md.push('# V6 P1 · 56 个理工一级学科覆盖看板')
  md.push('')
  md.push(`> 自动生成：\`scripts/audit-data-gaps.mjs\`。目录版本：\`${report.catalogVersion}\`；审计基准日：\`${report.asOf}\`；生成时间：\`${report.generatedAt}\`。本看板只读汇总，不补值、不联网、不修改院校数据。`)
  md.push('')
  md.push('## 口径')
  md.push('')
  md.push('- 三态唯一定义与校验源：`src/lib/universityFieldStatus.ts`。**verified** 需官方来源、核查日期和完整值；**officially_absent** 需来源、日期和空值；未声明、非法声明或值-状态矛盾一律按 **unchecked**，不把空值/未建库当作已核实。')
  md.push('- G0 结构完整性：`integrityIssueCount = 0` 且库/记录结构合法；G1 状态完整：13 个受控字段均为合法非 unchecked 声明；G2 必备：必备层 verified ≥90% 且其余为有证据的 officially_absent；G3 重要：重要层 verified ≥90%（目标 95%）且其余有证据；G4 增强：逐字段登记已交代率，80% 仅为建议值，**不是硬门槛、不参与 corePassed**。')
  md.push('- 每库独立判定，不用总计掩盖单库短板。**未建库或核心门禁未通过不得称为审核通过或可用数据**；看板是进展/门禁记录，不是批量填充验收。')
  md.push('')
  md.push('## 总览')
  md.push('')
  md.push('| 指标 | 数值 |')
  md.push('| --- | ---: |')
  md.push(`| 目录一级学科 | ${t.disciplines} |`)
  md.push(`| 已建库 / 未建库 | ${t.builtLibraries} / ${t.missingLibraries} |`)
  md.push(`| 院校记录（原始数组条目 / 成功评估） | ${t.universityRecords} / ${t.evaluatedRecords} |`)
  md.push(`| 13 字段槽位（已建库） | ${t.fieldSlots} |`)
  md.push(`| verified | ${t.verified} |`)
  md.push(`| officially_absent | ${t.officiallyAbsent} |`)
  md.push(`| unchecked | ${t.unchecked} |`)
  md.push(`| 核实率分母排除的有据不适用项 | ${t.notApplicable} |`)
  md.push(`| 已核验率（verified / 适用槽位，未公布仍计入） | ${percent(t.verifiedRate)} |`)
  md.push(`| 已交代率（(verified+officially_absent) / 槽位） | ${percent(t.settledRate)} |`)
  md.push(`| 静态研究方向（专业数 / 方向数） | ${t.staticDirectionsCovered} / ${t.staticDirectionCount} |`)
  md.push(`| 动态前沿覆盖（专业数 / 条目与专业关联数） | ${t.dynamicDisciplinesCovered} / ${t.dynamicUpdateCount} |`)
  md.push(`| 完整性/结构问题总数 | ${t.integrityIssueCount} |`)
  md.push(`| 核心门禁通过库 / 未通过库 | ${t.coreGatePassedLibraries} / ${t.coreGateNotMetLibraries} |`)
  md.push('')
  md.push('## 分专业覆盖看板')
  md.push('')
  md.push('| 代码 | 一级学科 | 建库 | 院校记录 | verified | officially_absent | unchecked | 已核验率 | 已交代率 | 静态方向 | 动态前沿 | G0 | G1 | G2 | G3 | 核心门禁 |')
  md.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: | :---: | :---: | --- |')
  for (const row of report.rows) {
    if (!row.hasLibrary) {
      md.push(`| ${row.code} | ${cell(row.name)} | 未建库 | — | — | — | — | — | — | ${row.staticDirectionCount} | ${row.dynamicUpdateCount} | — | — | — | — | 未建库（门禁不适用） |`)
      continue
    }
    const s = row.fieldStatus.byState
    md.push(
      `| ${row.code} | ${cell(row.name)} | 已建库 | ${row.universityCount} | ${s.verified} | ${s.officially_absent} | ${s.unchecked} | ${percent(row.rates.verified)} | ${percent(row.rates.settled)} | ${row.staticDirectionCount} | ${row.dynamicUpdateCount} | ${yesNo(row.gates.g0.passed, row.gates.g0.applicable)} | ${yesNo(row.gates.g1.passed, row.gates.g1.applicable)} | ${yesNo(row.gates.g2.passed, row.gates.g2.applicable)} | ${yesNo(row.gates.g3.passed, row.gates.g3.applicable)} | ${row.corePassed ? 'G0–G3 通过' : '核心门禁未通过'} |`
    )
  }
  md.push('')
  md.push('## 分库门禁详情')
  md.push('')
  for (const row of report.rows.filter((r) => r.hasLibrary)) {
    md.push(`### ${row.code} ${row.name}`)
    md.push('')
    md.push(`- 状态：\`${row.status}\`；核心门禁：${row.corePassed ? 'G0–G3 全部通过' : '存在未通过项'}。`)
    for (const gate of [row.gates.g0, row.gates.g1, row.gates.g2, row.gates.g3]) {
      const reasons = gate.reasons.length ? `；原因：${gate.reasons.join('；')}` : ''
      md.push(`- **${gate.id} ${gate.label}**：${yesNo(gate.passed, true)}。观察：${gate.observed}。目标：${gate.target}${reasons}。`)
    }
    md.push('')
  }
  md.push('## G4 增强字段进展（建议值，非硬门槛）')
  md.push('')
  md.push('增强层逐字段已交代率；`建议达标` 仅表示达到 ≥80% 的建议线，不参与 G0–G3/corePassed。')
  md.push('')
  const enhancedFields = report.rows[0]?.g4.byField.map((f) => f.field) ?? []
  md.push(`| 代码 | ${enhancedFields.join(' | ')} | 建议达标字段数 |`)
  md.push(`| --- | ${enhancedFields.map(() => '---:').join(' | ')} | ---: |`)
  for (const row of report.rows.filter((r) => r.hasLibrary)) {
    const fields = row.g4.byField.map((f) => `${percent(f.settledRate)}${f.suggestedMet ? ' ✓' : ''}`)
    const met = row.g4.byField.filter((f) => f.suggestedMet).length
    md.push(`| ${row.code} | ${fields.join(' | ')} | ${met}/${row.g4.byField.length} |`)
  }
  md.push('')
  md.push('## 数据完整性与结构问题')
  md.push('')
  const issueRows = report.rows.flatMap((row) =>
    row.structuralIssues.map((issue) => ({ row: row.code, issueCode: issue.code, message: issue.message }))
  )
  if (!issueRows.length && report.rows.every((r) => r.fieldStatus.integrityIssueCount === 0)) {
    md.push('无：已建库的字段声明未发现格式、证据或值-状态一致性问题，库/记录结构合法。')
  } else {
    for (const issue of issueRows) md.push(`- ${issue.row} / \`${issue.issueCode}\`：${cell(issue.message)}`)
    for (const row of report.rows) {
      if (row.fieldStatus.integrityIssueCount > 0) {
        md.push(`- ${row.code}：fieldStatus 完整性问题 ${row.fieldStatus.integrityIssueCount} 条，详见 JSON rows[].fieldStatus 的逐条评估结果/原审计问题明细。`)
      }
      for (const issue of row.fieldStatusIssues) {
        md.push(`  - ${row.code} / ${issue.field} / \`${issue.code}\`：${cell(issue.message)}`)
      }
    }
  }
  md.push('')
  md.push('## 与现有数据缺口审计的关系')
  md.push('')
  md.push('- 本文只回答「覆盖与门禁」：建库、三态覆盖、方向/动态覆盖。原始空值和占位文本候选见同批生成的 `docs/data-gap-checklist-20261225.md`，二者不能互相替代。')
  md.push('- `fieldStatus.byField` 保留每专业逐字段的完整三态计数、值完整/部分/缺失数与问题明细，供机器读取；院校、年份映射和原始缺口的审计仍在数据缺口清单。')
  md.push('')
  md.push('## 下一步')
  md.push('')
  md.push('- 按专业独立补齐官方证据与已核验值，优先把各库必备/重要层的 unchecked 清零；不得批量编造或跨专业套用数据。未建库的 ' + t.missingLibraries + ' 个专业单独列出，不沿用已建库覆盖率。')
  md.push('- G4 作为旁路进展提示，可据产品确认再考虑是否升级为门槛；当前绝不把增强层未达建议值等同于核心门禁失败，也不把整体已交代率当作核心字段已核实率。')
  md.push('')
  return md.join('\n')
}
