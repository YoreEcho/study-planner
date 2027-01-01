/**
 * V6 P1 · 院校字段三态规范（唯一实现）
 *
 * 三态：verified（已核实）/ officially_absent（官方未公布或不适用）/ unchecked（未核实）。
 * 任何未声明、声明非法或与值不一致的字段，生效状态一律按 unchecked 统计，并记入 integrityIssues，
 * 避免下游把「声明写错」误读成「已核实」。
 *
 * 本模块只读，不补值、不联网；审计脚本、测试与后续 UI 共用同一份 TRACKED_FIELDS 定义。
 * 规范说明见 docs/university-field-status-spec.md。
 */
import type { University } from '../types'

export const FIELD_STATES = ['verified', 'officially_absent', 'unchecked'] as const
export type FieldState = (typeof FIELD_STATES)[number]

export const FIELD_TIERS = ['required', 'important', 'enhanced'] as const
export type FieldTier = (typeof FIELD_TIERS)[number]

export const FIELD_STATE_LABELS: Record<FieldState, string> = {
  verified: '已核实',
  officially_absent: '官方未公布/不适用',
  unchecked: '未核实',
}

export const FIELD_TIER_LABELS: Record<FieldTier, string> = {
  required: '必备',
  important: '重要',
  enhanced: '增强',
}

/** 非空字符串（trim 后仍有内容）。 */
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

const BRAND_KEYS = ['primary', 'secondary', 'tint', 'deep'] as const

/** 字段值完整性：complete 可被 verified；partial 只能保持 unchecked；missing 可被 officially_absent。 */
export type FieldValuePresence = 'complete' | 'partial' | 'missing'

export interface TrackedFieldDef {
  /** fieldStatus 的键；除 qsRank（覆盖 qsRank/qsRankBand）与 intro 外与 University 字段同名。 */
  key: string
  label: string
  tier: FieldTier
  /** 判断「已有完整值」的口径；改口径必须同步 docs/university-field-status-spec.md。 */
  valueRule: string
  valueStatus: (u: University) => FieldValuePresence
}

/**
 * 被三态台账跟踪的 13 个字段（按 必备 → 重要 → 增强 排列）。
 * 不入表的字段：id/inRotation 属机制字段；fieldDirections 属专业库级；colorCalibrated 是颜色质量信号
 * （单独统计），不作为字段三态；notes 为自由文本，由占位文字扫描负责。
 */
export const TRACKED_FIELDS = [
  {
    key: 'name',
    label: '学校名称',
    tier: 'required',
    valueRule: 'name 为非空字符串',
    valueStatus: (u) => (text(u.name) ? 'complete' : 'missing'),
  },
  {
    key: 'location',
    label: '所在省市',
    tier: 'required',
    valueRule: 'location 为非空字符串',
    valueStatus: (u) => (text(u.location) ? 'complete' : 'missing'),
  },
  {
    key: 'links',
    label: '官网 / 官方确认链接',
    tier: 'required',
    valueRule: 'links 至少含 1 条 url 非空的链接记录',
    valueStatus: (u) =>
      Array.isArray(u.links) && u.links.some((l) => text(l?.url)) ? 'complete' : 'missing',
  },
  {
    key: 'enName',
    label: '官方英文名',
    tier: 'important',
    valueRule: 'enName 为非空字符串',
    valueStatus: (u) => (text(u.enName) ? 'complete' : 'missing'),
  },
  {
    key: 'motto',
    label: '官方现行校训',
    tier: 'important',
    valueRule: 'motto 为非空字符串；null/空串为 missing',
    valueStatus: (u) => (text(u.motto) ? 'complete' : 'missing'),
  },
  {
    key: 'strengths',
    label: '学科优势方向',
    tier: 'important',
    valueRule: 'strengths 至少含 1 条非空字符串',
    valueStatus: (u) =>
      Array.isArray(u.strengths) && u.strengths.some((s) => text(s)) ? 'complete' : 'missing',
  },
  {
    key: 'disciplineLevel',
    label: '学科评估 / 建设层级',
    tier: 'important',
    valueRule: 'disciplineLevel 为非空字符串',
    valueStatus: (u) => (text(u.disciplineLevel) ? 'complete' : 'missing'),
  },
  {
    key: 'ruanke',
    label: '软科最好学科排名',
    tier: 'important',
    valueRule: 'ruanke.rank 为有限数字；未上榜或 null 为 missing',
    valueStatus: (u) =>
      u.ruanke != null && typeof u.ruanke.rank === 'number' && Number.isFinite(u.ruanke.rank)
        ? 'complete'
        : 'missing',
  },
  {
    key: 'mottoEn',
    label: '官方英文校训',
    tier: 'enhanced',
    valueRule: 'mottoEn 为非空字符串；官方英文站未刊载为 missing（由 evidence 判 officially_absent）',
    valueStatus: (u) => (text(u.mottoEn) ? 'complete' : 'missing'),
  },
  {
    key: 'qsRank',
    label: 'QS 世界大学综合排名（名次或区间）',
    tier: 'enhanced',
    valueRule: 'qsRank 为有限数字，或 qsRankBand 为非空字符串',
    valueStatus: (u) =>
      (typeof u.qsRank === 'number' && Number.isFinite(u.qsRank)) || text(u.qsRankBand)
        ? 'complete'
        : 'missing',
  },
  {
    key: 'brand',
    label: '品牌四色（含色值来源）',
    tier: 'enhanced',
    valueRule: 'brand 非空且 primary/secondary/tint/deep 四色均为非空字符串为 complete；缺色为 partial；null 为 missing',
    valueStatus: (u) => {
      const b = u.brand
      if (!b || typeof b !== 'object') return 'missing'
      if (BRAND_KEYS.every((k) => text(b[k]))) return 'complete'
      return BRAND_KEYS.some((k) => text(b[k])) ? 'partial' : 'missing'
    },
  },
  {
    key: 'colorSource',
    label: '品牌色来源说明',
    tier: 'enhanced',
    valueRule: 'colorSource 为非空字符串',
    valueStatus: (u) => (text(u.colorSource) ? 'complete' : 'missing'),
  },
  {
    key: 'intro',
    label: '学校简介',
    tier: 'enhanced',
    valueRule: 'intro 为非空字符串',
    valueStatus: (u) => (text(u.intro) ? 'complete' : 'missing'),
  },
] as const satisfies readonly TrackedFieldDef[]

export type TrackedFieldKey = (typeof TRACKED_FIELDS)[number]['key']

export function isTrackedFieldKey(key: string): key is TrackedFieldKey {
  return TRACKED_FIELDS.some((f) => f.key === key)
}

export function getTrackedField(key: TrackedFieldKey): TrackedFieldDef {
  const found = TRACKED_FIELDS.find((f) => f.key === key)
  if (!found) throw new Error(`未登记的字段：${key}`)
  return found
}

export function isFieldState(value: unknown): value is FieldState {
  return value === 'verified' || value === 'officially_absent' || value === 'unchecked'
}

/** 单字段三态声明。verified / officially_absent 必须带 sourceUrl + checkedAt。 */
export interface FieldStatusDeclaration {
  /** 仅用于有证据的整项不适用，未公布仍计入分母。 */
  notApplicable?: true
  state: FieldState
  /** 官方来源 URL，仅接受 http/https。 */
  sourceUrl?: string
  /** 核查日期，YYYY-MM-DD。 */
  checkedAt?: string
  /** 核查说明（如「官方英文站未见英文文字校训」）；不参与状态判定。 */
  note?: string
}

export type FieldStatusMap = Partial<Record<TrackedFieldKey, FieldStatusDeclaration>>

export type FieldStatusIssueCode =
  | 'invalid_not_applicable'
  | 'field_status_not_object'
  | 'unknown_field'
  | 'declaration_not_object'
  | 'unknown_state'
  | 'evidence_url_missing'
  | 'evidence_url_invalid'
  | 'evidence_date_missing'
  | 'evidence_date_invalid'
  | 'evidence_date_in_future'
  | 'note_not_string'
  | 'value_missing_for_verified'
  | 'value_incomplete_for_verified'
  | 'value_present_for_absent'

export interface FieldStatusIssue {
  code: FieldStatusIssueCode
  message: string
}

export interface RecordFieldStatusIssue extends FieldStatusIssue {
  /** 具体字段键，或 '(record)' 表示整条记录层面的问题。 */
  field: string
}

export const RECORD_SCOPE = '(record)'

export interface FieldStatusEvaluation {
  field: TrackedFieldKey
  label: string
  tier: FieldTier
  valueRule: string
  valueStatus: FieldValuePresence
  /** 原始声明的 state（仅在它是三态之一时有值）；未声明为 null。 */
  declaredState: FieldState | null
  /** 生效状态：未声明或声明非法一律按 unchecked。 */
  state: FieldState
  /** 声明合法时的证据，便于报告回溯。 */
  sourceUrl?: string
  checkedAt?: string
  note?: string
  issues: FieldStatusIssue[]
}

export interface RecordFieldStatusEvaluation {
  id: string
  fields: FieldStatusEvaluation[]
  counts: Record<FieldState, number>
  issues: RecordFieldStatusIssue[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 仅接受 http/https 且带主机名的绝对 URL。 */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const raw = value.trim()
  if (raw === '') return false
  try {
    const url = new URL(raw)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 合法且真实存在的日历日期（YYYY-MM-DD）。 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export interface EvaluateFieldDeclarationResult {
  declaredState: FieldState | null
  state: FieldState
  issues: FieldStatusIssue[]
  sourceUrl?: string
  checkedAt?: string
  note?: string
}

/**
 * 校验单字段声明：格式（state/URL/日期）与「值-状态一致」。
 * 任一问题都会把生效状态降级为 unchecked 并保留全部问题，供审计输出。
 */
export function evaluateFieldDeclaration(
  field: Pick<TrackedFieldDef, 'label'>,
  declaration: unknown,
  valueStatus: FieldValuePresence,
  options: { asOf?: string } = {}
): EvaluateFieldDeclarationResult {
  const issues: FieldStatusIssue[] = []
  const push = (code: FieldStatusIssueCode, message: string): void => {
    issues.push({ code, message })
  }
  let declaredState: FieldState | null = null
  let sourceUrl: string | undefined
  let checkedAt: string | undefined
  let note: string | undefined
  const label = field.label

  if (!isPlainObject(declaration)) {
    push('declaration_not_object', `字段「${label}」的 fieldStatus 声明必须是对象`)
  } else {
    if (isFieldState(declaration.state)) declaredState = declaration.state
    else push('unknown_state', `字段「${label}」的 state=${JSON.stringify(declaration.state)} 不是三态之一`)

    if (declaration.notApplicable !== undefined &&
        (declaration.notApplicable !== true || declaredState !== 'officially_absent' ||
         typeof declaration.note !== 'string' || !declaration.note.trim())) {
      push('invalid_not_applicable', '不适用标记要求 officially_absent 和非空原因')
    }
    if (declaration.note !== undefined) {
      if (typeof declaration.note === 'string') note = declaration.note
      else push('note_not_string', `字段「${label}」的 note 必须是字符串`)
    }

    if (declaredState === 'verified' || declaredState === 'officially_absent') {
      const url = declaration.sourceUrl
      if (url === undefined || url === null || (typeof url === 'string' && url.trim() === '')) {
        push('evidence_url_missing', `字段「${label}」声明为 ${declaredState}，但缺少 sourceUrl`)
      } else if (!isHttpUrl(url)) {
        push('evidence_url_invalid', `字段「${label}」的 sourceUrl 不是合法的 http(s) URL：${String(url)}`)
      } else {
        sourceUrl = url.trim()
      }

      const at = declaration.checkedAt
      if (at === undefined || at === null || (typeof at === 'string' && at.trim() === '')) {
        push('evidence_date_missing', `字段「${label}」声明为 ${declaredState}，但缺少 checkedAt`)
      } else if (!isIsoDate(at)) {
        push('evidence_date_invalid', `字段「${label}」的 checkedAt 不是合法日期（YYYY-MM-DD）：${String(at)}`)
      } else if (options.asOf !== undefined && isIsoDate(options.asOf) && at > options.asOf) {
        push('evidence_date_in_future', `字段「${label}」的 checkedAt=${at} 晚于审计日 ${options.asOf}`)
      } else {
        checkedAt = at
      }
    }

    if (declaredState === 'verified') {
      if (valueStatus === 'missing') {
        push('value_missing_for_verified', `字段「${label}」声明为 verified，但记录中该值缺失`)
      } else if (valueStatus === 'partial') {
        push(
          'value_incomplete_for_verified',
          `字段「${label}」声明为 verified，但记录中该值只有部分内容（partial），不能算已核实`
        )
      }
    } else if (declaredState === 'officially_absent') {
      if (valueStatus !== 'missing') {
        push(
          'value_present_for_absent',
          `字段「${label}」声明为 officially_absent，但记录中已存在该值，状态与数据矛盾`
        )
      }
    }
  }

  const state: FieldState = declaredState !== null && issues.length === 0 ? declaredState : 'unchecked'
  return { declaredState, state, issues, sourceUrl, checkedAt, note }
}

export interface EvaluateRecordOptions {
  /** 审计基准日（YYYY-MM-DD），用于拒绝未来日期；省略则不检查。 */
  asOf?: string
}

/** 评估一条院校记录的 13 个受控字段。纯函数，不修改入参。 */
export function evaluateRecordFieldStatus(
  u: University,
  options: EvaluateRecordOptions = {}
): RecordFieldStatusEvaluation {
  const fields: FieldStatusEvaluation[] = []
  const issues: RecordFieldStatusIssue[] = []
  const uid = typeof u.id === 'string' && u.id.trim() !== '' ? u.id : '(unknown-id)'

  const rawStatus = (u as { fieldStatus?: unknown }).fieldStatus
  let map: Record<string, unknown> = {}
  if (rawStatus === undefined) {
    map = {}
  } else if (isPlainObject(rawStatus)) {
    map = rawStatus
  } else {
    issues.push({
      field: RECORD_SCOPE,
      code: 'field_status_not_object',
      message: `院校 ${uid} 的 fieldStatus 必须是对象，实际为 ${rawStatus === null ? 'null' : Array.isArray(rawStatus) ? 'array' : typeof rawStatus}`,
    })
  }

  for (const def of TRACKED_FIELDS) {
    const valueStatus = def.valueStatus(u)
    const hasDeclaration = Object.prototype.hasOwnProperty.call(map, def.key)
    let declaredState: FieldState | null = null
    let state: FieldState = 'unchecked'
    let sourceUrl: string | undefined
    let checkedAt: string | undefined
    let note: string | undefined
    const fieldIssues: FieldStatusIssue[] = []

    if (hasDeclaration) {
      const result = evaluateFieldDeclaration(def, map[def.key], valueStatus, options)
      declaredState = result.declaredState
      state = result.state
      sourceUrl = result.sourceUrl
      checkedAt = result.checkedAt
      note = result.note
      for (const issue of result.issues) {
        fieldIssues.push(issue)
        issues.push({ field: def.key, ...issue })
      }
    }

    fields.push({
      field: def.key,
      label: def.label,
      tier: def.tier,
      valueRule: def.valueRule,
      valueStatus,
      declaredState,
      state,
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      ...(checkedAt !== undefined ? { checkedAt } : {}),
      ...(note !== undefined ? { note } : {}),
      issues: fieldIssues,
    })
  }

  for (const key of Object.keys(map)) {
    if (!isTrackedFieldKey(key)) {
      issues.push({
        field: key,
        code: 'unknown_field',
        message: `院校 ${uid} 的 fieldStatus 含未登记字段「${key}」`,
      })
    }
  }

  const counts: Record<FieldState, number> = { verified: 0, officially_absent: 0, unchecked: 0 }
  for (const f of fields) counts[f.state] += 1

  return { id: uid, fields, counts, issues }
}

export interface FieldStatusCounts {
  total: number
  verified: number
  officially_absent: number
  unchecked: number
}

export interface FieldStatusAggregate {
  universityCount: number
  totalSlots: number
  byState: Record<FieldState, number>
  byTier: Record<FieldTier, FieldStatusCounts>
  byField: Array<{
    field: TrackedFieldKey
    label: string
    tier: FieldTier
    total: number
    verified: number
    officially_absent: number
    unchecked: number
    valueComplete: number
    valuePartial: number
    valueMissing: number
  }>
  /** 13 个字段都没有任何声明（fieldStatus 缺省或未覆盖任何受控字段）的记录数。 */
  recordsWithNoProvenance: number
  /** 整条记录 13 个字段生效状态全为 unchecked 的记录数（含声明全非法的记录）。 */
  recordsFullyUnchecked: number
  /** 记录级 + 字段级完整性问题总数。 */
  integrityIssueCount: number
}

function emptyCounts(): FieldStatusCounts {
  return { total: 0, verified: 0, officially_absent: 0, unchecked: 0 }
}

/** 把逐条评估结果汇总为库级 / 全局覆盖率；只统计生效状态。 */
export function aggregateFieldStatus(
  evaluations: readonly RecordFieldStatusEvaluation[]
): FieldStatusAggregate {
  const byState: Record<FieldState, number> = { verified: 0, officially_absent: 0, unchecked: 0 }
  const byTier: Record<FieldTier, FieldStatusCounts> = {
    required: emptyCounts(),
    important: emptyCounts(),
    enhanced: emptyCounts(),
  }
  const fieldCounters = new Map<
    TrackedFieldKey,
    FieldStatusAggregate['byField'][number]
  >()
  for (const def of TRACKED_FIELDS) {
    fieldCounters.set(def.key, {
      field: def.key,
      label: def.label,
      tier: def.tier,
      total: 0,
      verified: 0,
      officially_absent: 0,
      unchecked: 0,
      valueComplete: 0,
      valuePartial: 0,
      valueMissing: 0,
    })
  }

  let recordsWithNoProvenance = 0
  let recordsFullyUnchecked = 0
  let integrityIssueCount = 0

  for (const record of evaluations) {
    integrityIssueCount += record.issues.length
    if (record.counts.unchecked === record.fields.length) recordsFullyUnchecked += 1
    if (record.fields.every((f) => f.declaredState === null)) recordsWithNoProvenance += 1

    for (const f of record.fields) {
      byState[f.state] += 1
      byTier[f.tier].total += 1
      byTier[f.tier][f.state] += 1
      const counter = fieldCounters.get(f.field)
      if (!counter) continue
      counter.total += 1
      counter[f.state] += 1
      if (f.valueStatus === 'complete') counter.valueComplete += 1
      else if (f.valueStatus === 'partial') counter.valuePartial += 1
      else counter.valueMissing += 1
    }
  }

  return {
    universityCount: evaluations.length,
    totalSlots: evaluations.length * TRACKED_FIELDS.length,
    byState,
    byTier,
    byField: TRACKED_FIELDS.map((def) => {
      const counter = fieldCounters.get(def.key)
      if (!counter) throw new Error(`缺少字段计数：${def.key}`)
      return counter
    }),
    recordsWithNoProvenance,
    recordsFullyUnchecked,
    integrityIssueCount,
  }
}

/** 覆盖率口径：已核实 + 有证据的官方未公布/不适用 都算「已有交代」。 */
export function settledRate(counts: Pick<FieldStatusCounts, 'total' | 'verified' | 'officially_absent'>): number {
  if (counts.total === 0) return 0
  return (counts.verified + counts.officially_absent) / counts.total
}
