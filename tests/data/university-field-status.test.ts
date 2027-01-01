import {createHash as rankHash} from 'node:crypto'
/**
 * V6 P1 · 字段三态规范测试
 *
 * 三组用例：
 *   ① 注册表 / schema / 值口径：13 字段、三档、值完整性判定
 *   ② 声明校验与降级：证据缺失、非法日期、值-状态矛盾、未知字段等都必须降级为 unchecked
 *   ③ 真实数据与快照：9 库 315 条 mottoEn 声明逐条与 2026-12-23 证据表一致；
 *      聚合数字与 docs/data-gap-checklist-20261225.json 一致（防止审计脚本回归）
 */
import { hasVerifiedStrengths } from './strengths-coverage'
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University, UniversityLibrary } from '../../src/types'
import {
  TRACKED_FIELDS,
  FIELD_STATES,
  FIELD_TIERS,
  evaluateFieldDeclaration,
  evaluateRecordFieldStatus,
  aggregateFieldStatus,
  getTrackedField,
  isHttpUrl,
  isIsoDate,
  isTrackedFieldKey,
  settledRate,
  type FieldState,
  type FieldStatusDeclaration,
  type FieldStatusEvaluation,
  type FieldValuePresence,
  type TrackedFieldKey,
} from '../../src/lib/universityFieldStatus'

const ROOT = process.cwd()
const SEED_CODES = ['0802', '0808', '0810', '0811', '0812', '0814', '0816', '0839', '1401']

function baseUniversity(overrides: Partial<University> = {}): University {
  return {
    id: 'test-u',
    name: '测试大学',
    enName: 'Test University',
    motto: '求真务实',
    mottoEn: 'Seek Truth',
    location: '北京',
    inRotation: true,
    disciplineLevel: 'A',
    qsRank: 10,
    qsRankBand: null,
    brand: { primary: '#112233', secondary: '#445566', tint: '#ddeeff', deep: '#001122' },
    colorSource: '官方视觉识别规范',
    colorCalibrated: false,
    intro: '一所以测试为目的的大学。',
    strengths: ['方向一'],
    links: [{ label: '官网', url: 'https://example.edu.cn' }],
    notes: '',
    ruanke: { rank: 5, percentile: null, year: 2025 },
    ...overrides,
  }
}

function fieldOf(university: University, key: TrackedFieldKey): FieldStatusEvaluation {
  const record = evaluateRecordFieldStatus(university)
  const found = record.fields.find((f) => f.field === key)
  if (!found) throw new Error(`结果中缺少字段 ${key}`)
  return found
}

function stateOf(declaration: FieldStatusDeclaration, key: TrackedFieldKey, valueStatus: FieldValuePresence = 'complete', asOf?: string) {
  return evaluateFieldDeclaration(getTrackedField(key), declaration, valueStatus, asOf ? { asOf } : {})
}

const VALID_EVIDENCE = {
  sourceUrl: 'https://www.example.edu.cn/xxgk/xiaoxun.htm',
  checkedAt: '2026-12-23',
}

function readSeed(code: string): UniversityLibrary {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public', `universities-${code}.json`), 'utf-8')) as UniversityLibrary
}

const seeds = SEED_CODES.map((code) => ({ code, lib: readSeed(code) }))
const occurrences = seeds.flatMap(({ code, lib }) => lib.universities.map((u) => ({ code, u })))

type EvidenceRow = { value: string | null; sourceUrl: string; note: string }
const evidenceRows = new Map<string, EvidenceRow>()
for (const line of fs.readFileSync(path.join(ROOT, 'docs', 'evidence', 'university-english-motto-20261223.md'), 'utf-8').split(/\r?\n/)) {
  if (!/^\|\s*[a-z0-9-]+\s*\|/.test(line)) continue
  const parts = line.split('|')
  if (parts.length !== 7) continue
  const cells = parts.slice(1, -1).map((s) => s.trim())
  const [id, , rawValue, rawUrl, note] = cells
  if (id === 'id' || /^[-:]+$/.test(id)) continue
  evidenceRows.set(id, {
    value: /^`?null`?$/.test(rawValue) ? null : rawValue.replace(/^`|`$/g, ''),
    sourceUrl: rawUrl,
    note: note.replace(/`/g, ''),
  })
}

describe('注册表、schema 与值口径', () => {
  it('共 13 个受控字段，按必备/重要/增强分档且键唯一', () => {
    expect(TRACKED_FIELDS).toHaveLength(13)
    expect(new Set(TRACKED_FIELDS.map((f) => f.key)).size).toBe(13)
    const byTier = { required: 0, important: 0, enhanced: 0 }
    for (const f of TRACKED_FIELDS) byTier[f.tier] += 1
    expect(byTier).toEqual({ required: 3, important: 5, enhanced: 5 })
    expect(FIELD_STATES).toEqual(['verified', 'officially_absent', 'unchecked'])
    expect(FIELD_TIERS).toEqual(['required', 'important', 'enhanced'])
    expect(isTrackedFieldKey('mottoEn')).toBe(true)
    expect(isTrackedFieldKey('colorCalibrated')).toBe(false)
  })

  it('JSON Schema 的受控字段与状态枚举和 TRACKED_FIELDS 一致', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'schema', 'university-field-status.schema.json'), 'utf-8')
    ) as {
      additionalProperties: boolean
      properties: Record<string, unknown>
      $defs: { declaration: { additionalProperties: boolean; required: string[]; properties: { state: { enum: string[] } } } }
    }
    expect(schema.additionalProperties).toBe(false)
    expect(Object.keys(schema.properties).sort()).toEqual(TRACKED_FIELDS.map((f) => f.key).sort())
    expect(schema.$defs.declaration.additionalProperties).toBe(false)
    expect(schema.$defs.declaration.required).toEqual(['state'])
    expect(schema.$defs.declaration.properties.state.enum).toEqual([...FIELD_STATES])
  })

  it('完整测试记录的 13 个字段值状态均为 complete', () => {
    const rec = evaluateRecordFieldStatus(baseUniversity())
    expect(rec.issues).toEqual([])
    expect(rec.fields.every((f) => f.valueStatus === 'complete')).toBe(true)
    expect(rec.counts).toEqual({ verified: 0, officially_absent: 0, unchecked: 13 })
  })

  it('空值、部分值与缺省值按口径判为 missing / partial', () => {
    expect(fieldOf(baseUniversity({ name: '   ' }), 'name').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ location: '' }), 'location').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ links: [] }), 'links').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ links: [{ label: '官网', url: '  ' }] }), 'links').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ enName: '' }), 'enName').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ motto: null }), 'motto').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ mottoEn: null }), 'mottoEn').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ strengths: ['', '  '] }), 'strengths').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ disciplineLevel: null }), 'disciplineLevel').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ ruanke: { rank: null, percentile: null, year: 2025, notRanked: true } }), 'ruanke').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ ruanke: null }), 'ruanke').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ qsRank: null, qsRankBand: null }), 'qsRank').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ qsRank: null, qsRankBand: '1001-1200' }), 'qsRank').valueStatus).toBe('complete')
    expect(fieldOf(baseUniversity({ brand: null, colorSource: '' }), 'brand').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ brand: { primary: '#112233', secondary: null, tint: null, deep: null } }), 'brand').valueStatus).toBe('partial')
    expect(fieldOf(baseUniversity({ colorSource: '' }), 'colorSource').valueStatus).toBe('missing')
    expect(fieldOf(baseUniversity({ intro: '' }), 'intro').valueStatus).toBe('missing')
  })

  it('证据基础校验：仅 http(s) URL、仅真实日历日', () => {
    expect(isHttpUrl('https://www.example.edu.cn/a')).toBe(true)
    expect(isHttpUrl('http://example.edu.cn')).toBe(true)
    expect(isHttpUrl('ftp://example.edu.cn')).toBe(false)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('www.example.edu.cn')).toBe(false)
    expect(isHttpUrl('')).toBe(false)
    expect(isHttpUrl(undefined)).toBe(false)
    expect(isIsoDate('2026-12-23')).toBe(true)
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('2026-1-1')).toBe(false)
    expect(isIsoDate(undefined)).toBe(false)
  })
})

describe('声明校验与降级', () => {
  it('verified：值完整且证据齐全才生效', () => {
    const ok = stateOf({ state: 'verified', ...VALID_EVIDENCE, note: '官方校训页' }, 'motto')
    expect(ok.state).toBe('verified')
    expect(ok.issues).toEqual([])
    expect(ok.sourceUrl).toBe(VALID_EVIDENCE.sourceUrl)
    expect(ok.checkedAt).toBe(VALID_EVIDENCE.checkedAt)
    expect(ok.note).toBe('官方校训页')

    const u = baseUniversity({ fieldStatus: { motto: { state: 'verified', ...VALID_EVIDENCE } } })
    const f = fieldOf(u, 'motto')
    expect(f.state).toBe('verified')
    expect(f.declaredState).toBe('verified')
  })

  it('verified 但值缺失或只有部分值 → 降级 unchecked 并记问题', () => {
    const missing = stateOf({ state: 'verified', ...VALID_EVIDENCE }, 'motto', 'missing')
    expect(missing.state).toBe('unchecked')
    expect(missing.declaredState).toBe('verified')
    expect(missing.issues.map((i) => i.code)).toEqual(['value_missing_for_verified'])

    const partial = stateOf({ state: 'verified', ...VALID_EVIDENCE }, 'brand', 'partial')
    expect(partial.state).toBe('unchecked')
    expect(partial.issues.map((i) => i.code)).toEqual(['value_incomplete_for_verified'])

    const u = baseUniversity({
      brand: { primary: '#112233', secondary: null, tint: null, deep: null },
      fieldStatus: { brand: { state: 'verified', ...VALID_EVIDENCE } },
    })
    const rec = evaluateRecordFieldStatus(u)
    expect(rec.issues).toHaveLength(1)
    expect(rec.issues[0]).toMatchObject({ field: 'brand', code: 'value_incomplete_for_verified' })
    expect(rec.counts).toEqual({ verified: 0, officially_absent: 0, unchecked: 13 })
  })

  it('officially_absent：值为空且证据齐全才生效；有值则矛盾', () => {
    const ok = stateOf({ state: 'officially_absent', ...VALID_EVIDENCE, note: '官方英文站未见刊载' }, 'mottoEn', 'missing')
    expect(ok.state).toBe('officially_absent')
    expect(ok.issues).toEqual([])

    const present = stateOf({ state: 'officially_absent', ...VALID_EVIDENCE }, 'motto', 'complete')
    expect(present.state).toBe('unchecked')
    expect(present.issues.map((i) => i.code)).toEqual(['value_present_for_absent'])

    const partial = stateOf({ state: 'officially_absent', ...VALID_EVIDENCE }, 'brand', 'partial')
    expect(partial.state).toBe('unchecked')
    expect(partial.issues.map((i) => i.code)).toEqual(['value_present_for_absent'])

    const u = baseUniversity({ mottoEn: null, fieldStatus: { mottoEn: { state: 'officially_absent', ...VALID_EVIDENCE } } })
    expect(fieldOf(u, 'mottoEn').state).toBe('officially_absent')
  })

  it('证据 URL 缺失/非法、日期缺失/非法/未来 → 降级 unchecked', () => {
    const noUrl = stateOf({ state: 'verified', checkedAt: '2026-12-23' }, 'motto')
    expect(noUrl.state).toBe('unchecked')
    expect(noUrl.issues.map((i) => i.code)).toEqual(['evidence_url_missing'])

    const badUrl = stateOf({ state: 'verified', sourceUrl: 'ftp://example.edu.cn/x', checkedAt: '2026-12-23' }, 'motto')
    expect(badUrl.state).toBe('unchecked')
    expect(badUrl.issues.map((i) => i.code)).toEqual(['evidence_url_invalid'])

    const noDate = stateOf({ state: 'officially_absent', sourceUrl: VALID_EVIDENCE.sourceUrl }, 'mottoEn', 'missing')
    expect(noDate.state).toBe('unchecked')
    expect(noDate.issues.map((i) => i.code)).toEqual(['evidence_date_missing'])

    const badDate = stateOf({ state: 'verified', sourceUrl: VALID_EVIDENCE.sourceUrl, checkedAt: '2026-02-30' }, 'motto')
    expect(badDate.state).toBe('unchecked')
    expect(badDate.issues.map((i) => i.code)).toEqual(['evidence_date_invalid'])

    const future = stateOf({ state: 'verified', sourceUrl: VALID_EVIDENCE.sourceUrl, checkedAt: '2026-12-26' }, 'motto', 'complete', '2026-12-25')
    expect(future.state).toBe('unchecked')
    expect(future.issues.map((i) => i.code)).toEqual(['evidence_date_in_future'])
    // 不传 asOf 时不做未来日期判断（纯函数保持确定性）
    expect(stateOf({ state: 'verified', sourceUrl: VALID_EVIDENCE.sourceUrl, checkedAt: '2026-12-26' }, 'motto').state).toBe('verified')
  })

  it('未知 state、非对象声明、非字符串 note → 降级 unchecked', () => {
    const badState = stateOf({ state: 'done' as FieldState, ...VALID_EVIDENCE }, 'motto')
    expect(badState.state).toBe('unchecked')
    expect(badState.issues.map((i) => i.code)).toEqual(['unknown_state'])
    expect(badState.declaredState).toBeNull()

    const notObject = stateOf('verified' as unknown as FieldStatusDeclaration, 'motto')
    expect(notObject.state).toBe('unchecked')
    expect(notObject.issues.map((i) => i.code)).toEqual(['declaration_not_object'])

    const badNote = stateOf({ state: 'unchecked', note: 123 as unknown as string }, 'motto')
    expect(badNote.state).toBe('unchecked')
    expect(badNote.issues.map((i) => i.code)).toEqual(['note_not_string'])
  })

  it('unchecked 声明无需证据，值可完整；缺省声明不报问题', () => {
    const explicit = stateOf({ state: 'unchecked' }, 'motto')
    expect(explicit.state).toBe('unchecked')
    expect(explicit.declaredState).toBe('unchecked')
    expect(explicit.issues).toEqual([])

    const defaulted = fieldOf(baseUniversity(), 'motto')
    expect(defaulted.state).toBe('unchecked')
    expect(defaulted.declaredState).toBeNull()
    expect(defaulted.issues).toEqual([])
  })

  it('未知字段键与整条 fieldStatus 非对象都会记入记录级完整性问题', () => {
    const unknown = evaluateRecordFieldStatus(
      baseUniversity({ fieldStatus: { nickname: { state: 'verified', ...VALID_EVIDENCE } } as unknown as University['fieldStatus'] })
    )
    expect(unknown.issues).toHaveLength(1)
    expect(unknown.issues[0]).toMatchObject({ field: 'nickname', code: 'unknown_field' })
    expect(unknown.counts).toEqual({ verified: 0, officially_absent: 0, unchecked: 13 })

    const broken = evaluateRecordFieldStatus(
      baseUniversity({ fieldStatus: null as unknown as University['fieldStatus'] })
    )
    expect(broken.issues).toHaveLength(1)
    expect(broken.issues[0]).toMatchObject({ field: '(record)', code: 'field_status_not_object' })
    expect(broken.counts).toEqual({ verified: 0, officially_absent: 0, unchecked: 13 })
  })
})

describe('真实数据：9 库字段三态声明（校名、所在地、英文校训和优势方向）', () => {
  it('证据表解析到 102 个项目 ID：81 所非空、20 所 null', () => {
    expect(evidenceRows.size).toBe(102)
    expect([...evidenceRows.values()].filter((e) => e.value === null)).toHaveLength(21)
    expect([...evidenceRows.values()].filter((e) => e.value !== null)).toHaveLength(81)
    for (const [id, e] of evidenceRows) {
      expect(isHttpUrl(e.sourceUrl), id).toBe(true)
      expect(e.note.length > 0, id).toBe(true)
    }
  })

  it('315 条记录的 mottoEn 声明与证据表逐条一致（来源 URL、说明、状态）', () => {
    expect(occurrences).toHaveLength(315)
    const seen = new Set<string>()
    for (const { code, u } of occurrences) {
      const e = evidenceRows.get(u.id)
      expect(e, `${code}/${u.id} 应在证据表中`).toBeDefined()
      if (!e) continue
      const actual = u.mottoEn ?? null
      expect(actual, `${code}/${u.id} mottoEn 值应与证据一致`).toBe(e.value)
      const declaration = u.fieldStatus?.mottoEn
      expect(declaration, `${code}/${u.id} 应有 mottoEn 声明`).toBeDefined()
      expect(Object.keys(u.fieldStatus ?? {}).filter(key => !['enName', 'brand', 'ruanke', 'disciplineLevel', 'colorSource', 'intro'].includes(key))).toEqual(hasVerifiedStrengths(code) ? ['mottoEn', 'strengths', 'name', 'location', 'links', 'motto'] : ['mottoEn'])
      expect(declaration?.state, `${code}/${u.id}`).toBe(e.value === null ? 'officially_absent' : 'verified')
      expect(declaration?.sourceUrl, `${code}/${u.id}`).toBe(e.sourceUrl)
      expect(declaration?.checkedAt, `${code}/${u.id}`).toBe(['ecut','sdau'].includes(u.id) ? '2026-12-27' : '2026-12-23')
      expect(declaration?.note, `${code}/${u.id}`).toBe(e.note)
      seen.add(u.id)
    }
    expect(seen.size).toBe(102)
  })

  const officialNames: Record<string, readonly string[]> = {
    "dlut": [
      "Dalian University of Technology",
      "https://en.dlut.edu.cn/"
    ],
    "xidian": [
      "Xidian University",
      "https://en.xidian.edu.cn/About/XDU_Overview.htm"
    ],
    "uestc": [
      "University of Electronic Science and Technology of China",
      "https://en.uestc.edu.cn/"
    ],
    "tsinghua": [
      "Tsinghua University",
      "https://www.tsinghua.edu.cn/en/"
    ],
    "pku": [
      "Peking University",
      "https://english.pku.edu.cn/"
    ]
  }

  const directNameEvidence = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v6-checks/v6-english-name-direct-20261229.json'), 'utf8')) as {
    schools: { id: string; enName: string; sourceUrl: string }[]
    officialContentRechecks: { id: string; enName: string; sourceUrl: string }[]
  }
  for (const { id, enName, sourceUrl } of [...directNameEvidence.schools, ...directNameEvidence.officialContentRechecks]) officialNames[id] = [enName, sourceUrl]

  type RankingEvidence = { libraryCode: string; sourceUrl: string; records: { id: string; rank: number; year: number; percentile: string }[] }
  const rankingEvidence = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v6-checks/v6-p2-ranking-review-20261229.json'), 'utf8')) as {
    electricalRanking: RankingEvidence
    publicRankingExcerpts: RankingEvidence[]
    publisherPdf: {
      batches: RankingEvidence[]
      reconciliation: {
        correctedOrCompleted: { id: string; sourceUrl: string; rank: number; year: number; percentile: string }[]
        officiallyAbsent: { id: string; sourceUrl: string }[]
      }
    }
  }
  const verifiedRankings = new Map([rankingEvidence.electricalRanking, ...rankingEvidence.publicRankingExcerpts, ...rankingEvidence.publisherPdf.batches].flatMap(
    ({ libraryCode, sourceUrl, records }) => records.map(({ id, rank, year, percentile }) =>
      [libraryCode + '/' + id, { sourceUrl, value: { rank, year, percentile } }] as const)
  ))
  const rankingReconciliation = rankingEvidence.publisherPdf.reconciliation
  for (const { id, sourceUrl, rank, year, percentile } of rankingReconciliation.correctedOrCompleted) {
    verifiedRankings.set('0839/' + id, { sourceUrl, value: { rank, year, percentile } })
  }
  const unpublishedRanks = new Map(rankingReconciliation.officiallyAbsent.map(({ id, sourceUrl }) => ['0839/' + id, sourceUrl]))

  // Check the exact reviewed tuple without redistributing full third-party tables.
  const digestRow = (row: unknown) => rankHash('sha256').update(JSON.stringify(row)).digest('hex')
  const boards = JSON.parse(fs.readFileSync(path.join(ROOT,'docs/v6-checks/v6-p2-bcsr-six-20261229.json'),'utf8')) as {
    code:string;sourceUrl:string;count:number;boardHash:string;records:{name:string;id:string;match:string}[]
  }[]
  const reviewedBoards = new Map<string, {sourceUrl: string; value: {year: number}}>()
  for(const {code,sourceUrl,records} of boards){
    for(const {id,match} of records){
      if(match===digestRow(null)) unpublishedRanks.set(code+'/'+id,sourceUrl)
      else reviewedBoards.set(code + '/' + id, { sourceUrl, value: { year: 2025 } })
    }
  }
  it('六库逐校匹配独立证据中校名、名次及档位的摘要',()=>{
    expect(boards.map(b=>b.count)).toEqual([115,100,83,99,147,28])
    for(const {code,records,boardHash} of boards){
      expect(boardHash).toMatch(/^[a-f0-9]{64}$/)
      expect(readSeed(code).universities.map(({id,name,ruanke})=>({id,name,match:digestRow(ruanke?.rank?[name,ruanke.rank,ruanke.percentile]:null)}))).toEqual(records)
    }
  })

  const sources = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v6-checks/v6-p2-color-sources-20261230.json'), 'utf8')) as {rows:{code:string; id:string; state:string}[]}
  const review = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/v6-checks/v6-p2-important-20261229.json'), 'utf8')) as {
    api: string; url: string
    records: {code: string; id: string; name: string; level: string | null; page: number | string}[]
    ranks: {id: string; name: string; rank: number | null}[]
  }
  it('第四轮逐校核对，专业榜单独验证，C 与 C- 保留在库并退出轮换', () => {
    expect(new Set(review.records.map(r => r.code + '/' + r.id)).size).toBe(382)
    expect(review.records.filter(r => r.level)).toHaveLength(320)
    for (const code of new Set(review.records.map(r => r.code))) {
      const entries = readSeed(code).universities
      for (const row of review.records.filter(r => r.code === code)) {
        const u = entries.find(x => x.id === row.id)!
        expect([u.name, u.disciplineLevel]).toEqual([row.name, row.level])
        expect(u.fieldStatus?.disciplineLevel?.sourceUrl).toBe(review.url + '#page=' + String(row.page).split('–')[0])
        if (row.level === 'C' || row.level === 'C-') expect(u.inRotation).toBe(false)
      }
    }
    expect(review.ranks).toHaveLength(35)
    for (const row of review.ranks) {
      const u = readSeed('1401').universities.find(x => x.id === row.id)!
      expect([u.name, u.ruanke?.rank, u.ruanke?.year]).toEqual([row.name, row.rank, 2026])
      expect(u.fieldStatus?.ruanke?.sourceUrl).toBe(review.api)
    }
  })

  it('真实数据评估：0 条完整性问题，校名、所在地、官网、优势方向及中英文校训逐字段匹配', () => {
    const totals: Record<FieldState, number> = { verified: 0, officially_absent: 0, unchecked: 0 }
    for (const { code, u } of occurrences) {
      const rec = evaluateRecordFieldStatus(u, { asOf: '2026-12-30' })
      expect(rec.issues, `${code}/${u.id} 不应有完整性问题`).toEqual([])
      const unpublishedRank = unpublishedRanks.get(code + '/' + u.id)
      const absent = Number(u.mottoEn === null) + Number(u.id === 'pku') + Number(!u.disciplineLevel) + Number(Boolean(unpublishedRank) || (code === '1401' && !u.ruanke?.rank))
      const officialName = officialNames[u.id]
      const ranking = verifiedRankings.get(code + '/' + u.id) ?? reviewedBoards.get(code + '/' + u.id)
      const colorVerified = ['xidian','zju','bjtu','cuc'].includes(u.id) || sources.rows.some(r => r.code===code && r.id===u.id && r.state==='verified')
      const unchecked = 3 + Number(u.id === 'dlut') - Number(colorVerified)
      const expectedCounts = { verified: 13 - absent - unchecked, officially_absent: absent, unchecked }
      expect(rec.counts, `${code}/${u.id}`).toEqual(expectedCounts)
      for (const f of rec.fields) {
        if (f.field === 'motto') {
          expect(f.state).toBe(u.id === 'dlut' ? 'unchecked' : u.id === 'pku' ? 'officially_absent' : 'verified')
        } else if (f.field === 'mottoEn') {
          expect(f.state, `${code}/${u.id}/${f.field}`).toBe(u.mottoEn === null ? 'officially_absent' : 'verified')
        } else if (f.field === 'enName' && officialName) {
          expect(f.state).toBe('verified')
          expect([u.enName, u.fieldStatus?.enName?.sourceUrl]).toEqual(officialName)
        } else if (f.field === 'ruanke' && ranking) {
          expect(f.state).toBe('verified')
          expect(f.sourceUrl).toBe(ranking.sourceUrl)
          expect(u.ruanke).toMatchObject(ranking.value)
        } else if (f.field === 'ruanke' && unpublishedRank) {
          expect(f.state).toBe('officially_absent')
          expect(f.sourceUrl).toBe(unpublishedRank)
          expect(u.ruanke).toMatchObject({ rank: null, percentile: null, year: 2025, notRanked: true })
        } else if (f.field === 'ruanke' && code === '1401') {
          expect(f.state).toBe(u.ruanke?.rank ? 'verified' : 'officially_absent')
        } else if (f.field === 'disciplineLevel' && code !== '1401') {
          expect(f.state).toBe(u.disciplineLevel ? 'verified' : 'officially_absent')
        } else if (f.field === 'disciplineLevel' && code === '1401') {
          expect(f.state).toBe('officially_absent')
          expect(f.sourceUrl).toBe('https://www.moe.gov.cn/srcsite/A22/yjss_xwgl/xwgl_xwsy/202101/t20210113_509633.html')
        } else if (['strengths', 'name', 'location', 'links'].includes(f.field) || (f.field === 'colorSource' && colorVerified) || (f.field === 'intro')) {
          expect(f.state, `${code}/${u.id}/${f.field}`).toBe('verified')
        } else {
          expect(f.state, `${code}/${u.id}/${f.field}`).toBe('unchecked')
        }
      }
      totals.verified += rec.counts.verified
      totals.officially_absent += rec.counts.officially_absent
      totals.unchecked += rec.counts.unchecked
    }
    expect(totals).toEqual({ verified: 3250, officially_absent: 157, unchecked: 688 })
  })

  it('聚合口径：槽位 4095，各层 total 与生效状态之和自洽', () => {
    const evaluations = occurrences.map(({ u }) => evaluateRecordFieldStatus(u, { asOf: '2026-12-30' }))
    const agg = aggregateFieldStatus(evaluations)
    expect(agg.universityCount).toBe(315)
    expect(agg.totalSlots).toBe(4095)
    expect(agg.byState).toEqual({ verified: 3250, officially_absent: 157, unchecked: 688 })
    expect(agg.byTier).toEqual({
      required: { total: 945, verified: 945, officially_absent: 0, unchecked: 0 },
      important: { total: 1575, verified: 1454, officially_absent: 115, unchecked: 6 },
      enhanced: { total: 1575, verified: 851, officially_absent: 42, unchecked: 682 },
    })
    expect(agg.integrityIssueCount).toBe(0)
    expect(agg.recordsWithNoProvenance).toBe(0)
    expect(agg.recordsFullyUnchecked).toBe(0)
    expect(agg.byTier.required.total + agg.byTier.important.total + agg.byTier.enhanced.total).toBe(agg.totalSlots)

    const byField = new Map(agg.byField.map((f) => [f.field, f]))
    expect(byField.get('mottoEn')).toMatchObject({
      total: 315, verified: 273, officially_absent: 42, unchecked: 0, valueComplete: 273, valuePartial: 0, valueMissing: 42,
    })
    expect(byField.get('strengths')).toMatchObject({
      total: 315, verified: 315, officially_absent: 0, unchecked: 0, valueComplete: 315, valuePartial: 0, valueMissing: 0,
    })
    for (const def of TRACKED_FIELDS) {
      const f = byField.get(def.key)
      expect(f, def.key).toBeDefined()
      expect(f?.total, def.key).toBe(315)
      expect((f?.verified ?? 0) + (f?.officially_absent ?? 0) + (f?.unchecked ?? 0), def.key).toBe(315)
      expect((f?.valueComplete ?? 0) + (f?.valuePartial ?? 0) + (f?.valueMissing ?? 0), def.key).toBe(315)
    }
    expect(settledRate({ total: 0, verified: 0, officially_absent: 0 })).toBe(0)
    expect(settledRate({ total: 4095, verified: 1838, officially_absent: 46 })).toBeCloseTo(1884 / 4095, 12)
  })

  it('docs/data-gap-checklist-20261225.json 的汇总与实时重算一致', () => {
    const snapshot = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'data-gap-checklist-20261225.json'), 'utf-8')) as {
      snapshotDate: string
      totals: Record<string, number>
      fieldStatus: {
        schemaVersion: number
        trackedFields: Array<{ key: string; tier: string }>
        totals: {
          universityCount: number
          totalSlots: number
          byState: Record<FieldState, number>
          byTier: Record<string, { total: number; verified: number; officially_absent: number; unchecked: number }>
          byField: Array<Record<string, number | string>>
          recordsWithNoProvenance: number
          recordsFullyUnchecked: number
          integrityIssueCount: number
        }
        issueCount: number
        issues: unknown[]
      }
      rows: Array<{ hasLibrary: boolean; audit: { fieldStatus?: { byState: Record<FieldState, number>; integrityIssueCount: number } } | null }>
    }
    expect(snapshot.snapshotDate).toBe('2026-12-30')
    expect(snapshot.totals.universitiesInExistingLibraries).toBe(442)
    expect(snapshot.totals.unverifiedRecords).toBe(125)
    expect(snapshot.totals.emptyStrengths).toBe(0)
    expect(snapshot.fieldStatus.schemaVersion).toBe(1)
    expect(snapshot.fieldStatus.issueCount).toBe(0)
    expect(snapshot.fieldStatus.issues).toEqual([])
    expect(snapshot.fieldStatus.trackedFields.map((f) => f.key)).toEqual(TRACKED_FIELDS.map((f) => f.key))

    const pilotsByCode = ['0803', '0805', '0809', '0835', '1405'].flatMap(code =>
      readSeed(code).universities.map(u => ({code, u})))
    const rows = [...occurrences, ...pilotsByCode]
    const all = rows.map(({ u }) => u)
    const evaluations = all.map(u => evaluateRecordFieldStatus(u, { asOf: snapshot.snapshotDate }))
    const live = aggregateFieldStatus(evaluations)
    const queue = fs.readFileSync(path.join(ROOT, 'docs', 'v6-unchecked.tsv'), 'utf8').trimEnd().split(/\r?\n/)
    expect(queue.shift()).toBe('tier\tcode\tid\tschool\tfield\tvalueStatus')
    const expected = evaluations.flatMap((record, i) => record.fields.filter(f => f.state === 'unchecked').map(f =>
      [f.tier, rows[i].code,
        all[i].id, all[i].name, f.field, f.valueStatus].join('\t')))
    expect(queue.sort()).toEqual(expected.sort())
    const snap = snapshot.fieldStatus.totals
    expect(snap.universityCount).toBe(live.universityCount)
    expect(snap.totalSlots).toBe(live.totalSlots)
    expect(snap.byState).toEqual(live.byState)
    expect(snap.byTier).toEqual(live.byTier)
    expect(snap.recordsWithNoProvenance).toBe(live.recordsWithNoProvenance)
    expect(snap.recordsFullyUnchecked).toBe(live.recordsFullyUnchecked)
    expect(snap.integrityIssueCount).toBe(live.integrityIssueCount)
    expect(snap.byField.map((f) => ({ ...f }))).toEqual(live.byField.map((f) => ({ ...f })))
  })
})
