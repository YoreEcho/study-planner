/**
 * 多专业（V4 P2）纯函数层 —— 主进程与渲染层共用（electron 侧已有 ../src/lib/* 的导入先例）。
 *
 * 设计要点：
 * 1. **档位是派生值，不是数据字段**：tier 只在这里由证据库推导，`University` 类型里没有 tier，
 *    `universities-*.json` 里也不写 tier，避免出现两套口径。
 * 2. **单一数据源**：只读证据库里**已经算好的** `selection.phase1.schools[].tier`，
 *    **不在代码里重算任何名次线**（那才是规格 §5.3 反对的「文档算一次、代码算一次」）。
 * 3. **绝不猜档**：匹配不到一律返回 null，界面显示「未入选」。
 * 4. **五态档位**（2026-10-02 新口径）：core / standard / basic / program101 / extended。
 */
import type {
  Discipline,
  DisciplineCatalog,
  DisciplineRankings,
  DisciplineTier,
  FieldDirection
} from '../types'

/** 默认专业 = 通用未定代码（中性兜底；真实默认专业由 disciplines.json 种子 defaultCode 决定） */
export const DEFAULT_DISCIPLINE_CODE = '0000'

/** 档位全部取值（顺序即展示顺序：核心 → 标准 → 达标 → 101计划 → 扩展） */
export const TIER_ORDER: DisciplineTier[] = ['core', 'standard', 'basic', 'program101', 'extended']

/** 五态档位键（与 TIER_ORDER 同序），用于逐键透传 rankingPolicy.tier 的口径文案 */
const TIER_KEYS: DisciplineTier[] = ['core', 'standard', 'basic', 'program101', 'extended']

export function isDisciplineTier(v: unknown): v is DisciplineTier {
  return v === 'core' || v === 'standard' || v === 'basic' || v === 'program101' || v === 'extended'
}

/**
 * BCMR 评级 → 档位。**A+ → core，A → standard，其它非空评级 → basic，空/null → null**。
 *
 * 名次线放宽到 20 后，0812/0839/0816 会进来一批 BCMR 评为 B+ 的院校（如同济大学、
 * 杭州电子科技大学），它们**有评级但低于 A**，归为 `basic`（达标）而不是 null ——
 * 归 null 会让界面显示「未入选」，看着像数据缺失。
 * 同样刻意不归 `extended`：extended 的定义是「无 BCMR 评级但被 GRAS/BCSR 收录」，
 * 把 B+ 校标成它属于误标。
 * （BCMR 实际上不发 A-，但按「有评级但低于 A」的口径，A- 一并落在 basic，逻辑自洽。）
 */
export function bcmrTierToTier(rating: string | null | undefined): DisciplineTier | null {
  if (typeof rating !== 'string') return null
  const r = rating.trim()
  if (r === '') return null
  if (r === 'A+') return 'core'
  if (r === 'A') return 'standard'
  return 'basic'
}

/**
 * 档位推导（唯一入口）。校名用**精确匹配**（trim 后全等），不做模糊匹配 ——
 * 宁可返回 null（显示「未入选」），也不可错标档位。
 *
 * ① `disciplines[code].selection.phase1.schools[]` 按 school 精确匹配 → 该条 tier
 *   （**最优先**：证据库逐条复算的名单是最终结论；脏值 → 回落 null，绝不猜档）
 * ② `program101` 名单：`appliesTo` 含 code 且 `schools` 含该校 → `program101`
 *   （101 计划只对计算机类学科生效；这批校里有相当一部分没有 BCMR 评级）
 * ③ 回落 `disciplines[code].bcmr.list[]`：A+ → core、A → standard、其它非空评级 → basic
 * ④ 都匹配不到 → null
 *
 * ⚠️ 顺序不可颠倒：① > ② > ③，③ 只是兜底。
 * ⚠️ 证据库的 `selection.phase2` 只有 `{cutoff, counts, deltaFromPhase1}`，**没有 schools**，
 *    所以档位只能走 phase1（阶段一口径；各学科规模以证据库 phase1.cutoff 为准，不在此硬编码）。
 */
export function tierOf(
  rankings: DisciplineRankings | null | undefined,
  code: string,
  schoolName: string | null | undefined
): DisciplineTier | null {
  if (!rankings || !Array.isArray(rankings.disciplines)) return null
  const name = typeof schoolName === 'string' ? schoolName.trim() : ''
  if (name === '' || typeof code !== 'string') return null

  const d = rankings.disciplines.find((x) => x && x.code === code)

  // ① 证据库逐条复算名单（最终结论）
  const schools = d?.selection?.phase1?.schools
  if (Array.isArray(schools)) {
    for (const s of schools) {
      if (s && typeof s.school === 'string' && s.school.trim() === name) {
        return isDisciplineTier(s.tier) ? s.tier : null
      }
    }
  }

  // ② 101 计划（只对 appliesTo 里的学科生效）
  const p101 = rankings.program101
  if (p101 && typeof p101 === 'object') {
    const appliesTo = Array.isArray(p101.appliesTo)
      ? p101.appliesTo.filter((x): x is string => typeof x === 'string')
      : []
    if (appliesTo.includes(code) && Array.isArray(p101.schools)) {
      for (const s of p101.schools) {
        if (typeof s === 'string' && s.trim() === name) return 'program101'
      }
    }
  }

  if (!d) return null

  // ③ BCMR 兜底
  const list = d.bcmr?.list
  if (Array.isArray(list)) {
    for (const e of list) {
      if (e && typeof e.school === 'string' && e.school.trim() === name) {
        return bcmrTierToTier(e.tier)
      }
    }
  }

  return null
}

/**
 * 档位完整文案（tooltip 用）。
 *
 * ★ V4.32：**单一数据源** —— 优先逐字取自 `catalog.rankingPolicy.tier`（专业目录里的
 *   权威口径文案），只有目录缺失时才回落到下面的内置兜底。
 *   此前这里硬编码了 5 条与 `rankingPolicy.tier` 平行的文案 —— 两处会各自漂移
 *   （目录改了、代码没改 → tooltip 与设置页口径说明不一致）。
 *
 * @param t   档位
 * @param catalog 专业目录；提供时逐字取权威文案，缺失该键则回落内置兜底
 */
/**
 * 档位文案的**内置兜底**（专业目录缺失时用）。
 *
 * ★ V4.32：这份兜底与 `public/disciplines.json` 的 `rankingPolicy.tier` 是
 *   **同一份文案的第二个副本** —— 架构师指出 P1-7 若只改目录侧，兜底会静默分叉
 *   （实测已发生：目录侧 basic 改成「该评级可来自名次线外」，兜底侧仍是旧文案）。
 *   ⇒ 兜底必须**逐字等于**目录值。`tests/qa/qa-v4-multi-discipline-library.test.ts`
 *     有一条断言逐字比对二者 ⇒ 目录改了而兜底没改，测试立刻变红。
 *
 * ⚠️ extended / basic 的措辞刻意用「名次线内」而非「无 BCMR 评级」——
 *   后者在「存储形态为截断态」时可能是假的（实测反例：0812 重庆邮电大学
 *   BCMR rank=45 grade=A，因超出名次线未被收录，说它「无 BCMR 评级」不成立）。
 */
export const TIER_FALLBACK_TEXT: Record<DisciplineTier, string> = {
  core: 'BCMR2026 评级 = A+',
  standard: 'BCMR2026 评级 = A',
  basic: '有 BCMR2026 评级但低于 A（本轮实测为 B+）；该评级可来自名次线外，本专业按名次线入围',
  program101: '入选教育部计算机领域『101 计划』33 所试点高校（仅 0812 生效）',
  extended: '名次线内无 BCMR 评级，但被 GRAS/BCSR 收录（学科强、本科专业榜未进入本轮收录范围）'
}

export function tierText(t: DisciplineTier, catalog?: DisciplineCatalog | null): string {
  const rule = catalog ? tierRuleText(catalog)[t] : ''
  if (rule) return rule
  return TIER_FALLBACK_TEXT[t] ?? TIER_FALLBACK_TEXT.extended
}

/** 档位短名（表格列用） */
export function tierShort(t: DisciplineTier): string {
  if (t === 'core') return '核心'
  if (t === 'standard') return '标准'
  if (t === 'basic') return '达标'
  if (t === 'program101') return '101计划'
  return '扩展'
}

/** 档位缺失（未入选）时的展示文案 —— 绝不用「扩展档」顶替 */
export function tierMissingText(): string {
  return '未入选'
}

// ==================== 目录归一化（种子读取兜底） ====================

function isDisciplineLike(v: unknown): v is Discipline {
  if (!v || typeof v !== 'object') return false
  const d = v as Partial<Discipline>
  return typeof d.code === 'string' && d.code !== '' && typeof d.name === 'string' && typeof d.library === 'string'
}

export function normalizeDiscipline(raw: unknown): Discipline | null {
  if (!isDisciplineLike(raw)) return null
  const d = raw as Discipline
  const grasSubject = typeof d.grasSubject === 'string' ? d.grasSubject : null
  const normalized: Discipline = {
    code: d.code,
    name: d.name,
    majorName: typeof d.majorName === 'string' ? d.majorName : d.name,
    majorCode: typeof d.majorCode === 'string' ? d.majorCode : '',
    category: typeof d.category === 'string' ? d.category : '',
    library: d.library,
    grasSubject,
    grasSubjectAvailable: d.grasSubjectAvailable === true,
    order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : 999,
    enabled: d.enabled !== false,
    isDefault: d.isDefault === true,
    note: typeof d.note === 'string' ? d.note : undefined
  }
  if (d.pilot === true) normalized.pilot = true
  if (d.ruankeSource === 'bcsr' || d.ruankeSource === 'bcmr') normalized.ruankeSource = d.ruankeSource
  if (d.bPlusExempt === true) normalized.bPlusExempt = true
  if (typeof d.bPlusExemptReason === 'string') normalized.bPlusExemptReason = d.bPlusExemptReason
  return normalized
}

/**
 * 目录归一化。脏数据逐条剔除；**一条都不剩时回落内置最小目录**（只含 0810），
 * 保证 `disc:list` 永不抛错、应用在没有种子文件时也能正常跑。
 */
export function normalizeDisciplineCatalog(raw: unknown): DisciplineCatalog {
  const fallback = (): DisciplineCatalog => ({
    schemaVersion: 0,
    version: 'builtin-fallback',
    updatedAt: '',
    defaultCode: DEFAULT_DISCIPLINE_CODE,
    rankingPolicy: {
      primary: [],
      crossCheck: [],
      statement: '专业目录缺失或格式非法，已回落内置最小目录（仅当前专业）。',
      evidenceFile: '',
      selection: '',
      tier: { core: '', standard: '', basic: '', program101: '', extended: '' },
      conflictHandling: ''
    },
    disciplines: [
      {
        code: DEFAULT_DISCIPLINE_CODE,
        name: '通用学科（待选择）',
        majorName: '—',
        majorCode: '',
        category: '',
        library: `universities-${DEFAULT_DISCIPLINE_CODE}.json`,
        grasSubject: null,
        grasSubjectAvailable: false,
        order: 1,
        enabled: true,
        isDefault: true,
        note: '内置最小目录兜底项（专业目录缺失或损坏时回落）。'
      }
    ],
    uiCopy: {
      switchTitle: '切换专业',
      switchHint: '',
      missingGras: ''
    }
  })

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback()
  const obj = raw as Partial<DisciplineCatalog> & { disciplines?: unknown }
  const list = Array.isArray(obj.disciplines) ? obj.disciplines : []
  const disciplines = list
    .map(normalizeDiscipline)
    .filter((d): d is Discipline => d !== null)
    .sort((a, b) => a.order - b.order)

  if (disciplines.length === 0) return fallback()

  const rp = obj.rankingPolicy
  const ui = obj.uiCopy
  const defaultCode =
    typeof obj.defaultCode === 'string' && obj.defaultCode !== ''
      ? obj.defaultCode
      : (disciplines.find((d) => d.isDefault)?.code ?? disciplines[0]!.code)

  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 0,
    version: typeof obj.version === 'string' ? obj.version : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    defaultCode,
    rankingPolicy: {
      primary: Array.isArray(rp?.primary) ? rp!.primary.filter((x): x is string => typeof x === 'string') : [],
      crossCheck: Array.isArray(rp?.crossCheck)
        ? rp!.crossCheck.filter((x): x is string => typeof x === 'string')
        : [],
      statement: typeof rp?.statement === 'string' ? rp!.statement : '',
      evidenceFile: typeof rp?.evidenceFile === 'string' ? rp!.evidenceFile : '',
      selection: typeof rp?.selection === 'string' ? rp!.selection : '',
      // 五态档位口径逐键透传（disciplines.json 里 tier 已是五键），缺键回落空串
      tier: ((): Record<string, string> => {
        const src = rp?.tier
        const out: Record<string, string> = {}
        for (const k of TIER_KEYS) out[k] = typeof src?.[k] === 'string' ? (src![k] as string) : ''
        return out
      })(),
      conflictHandling: typeof rp?.conflictHandling === 'string' ? rp!.conflictHandling : ''
    },
    disciplines,
    uiCopy: {
      switchTitle: typeof ui?.switchTitle === 'string' ? ui!.switchTitle : '切换专业',
      switchHint: typeof ui?.switchHint === 'string' ? ui!.switchHint : '',
      missingGras: typeof ui?.missingGras === 'string' ? ui!.missingGras : ''
    }
  }
}

/** 前沿方向归一化：脏数据逐条剔除，缺失 → [] */
export function normalizeFieldDirections(raw: unknown): FieldDirection[] {
  if (!Array.isArray(raw)) return []
  const out: FieldDirection[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const f = item as Partial<FieldDirection>
    if (typeof f.id !== 'string' || f.id === '') continue
    if (typeof f.name !== 'string' || f.name === '') continue
    if (typeof f.url !== 'string' || f.url === '') continue
    out.push({
      id: f.id,
      index: typeof f.index === 'number' && Number.isFinite(f.index) ? f.index : out.length + 1,
      name: f.name,
      desc: typeof f.desc === 'string' ? f.desc : '',
      sourceLabel: typeof f.sourceLabel === 'string' ? f.sourceLabel : '',
      url: f.url
    })
  }
  return out
}

// ==================== 查询与文案 ====================

/** 可用专业（enabled），按 order 升序 */
export function enabledDisciplines(catalog: DisciplineCatalog | null | undefined): Discipline[] {
  if (!catalog || !Array.isArray(catalog.disciplines)) return []
  return catalog.disciplines.filter((d) => d.enabled === true)
}

export function findDiscipline(
  catalog: DisciplineCatalog | null | undefined,
  code: string
): Discipline | null {
  if (!catalog || !Array.isArray(catalog.disciplines)) return null
  return catalog.disciplines.find((d) => d.code === code) ?? null
}

// ==================== 展示、数据就绪度与检索（V5.2） ====================

/**
 * 界面上优先展示本科/常用专业名，没有时回落到一级学科名。
 * 0810 的 majorName 是「通信工程」，因此显示为 `(0810)通信工程`（与产品约定一致）。
 */
export function disciplineShortName(d: Pick<Discipline, 'name' | 'majorName'> | null | undefined): string {
  if (!d) return ''
  const major = typeof d.majorName === 'string' ? d.majorName.trim() : ''
  return major && major !== '—' ? major : d.name
}

/** 产品统一的专业标签：`(0810)通信工程`。缺少 code 时返回空串。 */
export function disciplineLabel(d: Pick<Discipline, 'code' | 'name' | 'majorName'> | null | undefined): string {
  if (!d || !d.code) return ''
  return `(${d.code})${disciplineShortName(d)}`
}

/**
 * 是否已配置院校/排名证据。旧 9 个专业显式声明 ruankeSource；
 * V5.2 目录中新收录的专业只有名称与代码，ruankeSource 缺省，不应把自己的“待补充”
 * 说成「不在榜单之列」，也不应参与需要证据的排名口径展示。
 */
export function isDisciplineDataReady(d: Pick<Discipline, 'ruankeSource'> | null | undefined): boolean {
  return d?.ruankeSource === 'bcsr' || d?.ruankeSource === 'bcmr'
}

export interface HighlightSegment {
  text: string
  match: boolean
}

export interface DisciplineSearchResult {
  discipline: Discipline
  /** `(code)majorName`，代码与常用专业名 */
  label: string
  labelSegments: HighlightSegment[]
  /** `name · category`，保留一级学科名与门类，两个名字都可被检索 */
  secondary: string
  secondarySegments: HighlightSegment[]
  score: number
}

interface IndexedText {
  chars: string[]
  lower: string[]
}

function indexText(text: string): IndexedText {
  const chars = Array.from(text)
  return { chars, lower: chars.map((c) => c.toLowerCase()) }
}

function highlightTokens(text: string, tokens: string[]): HighlightSegment[] {
  const { chars, lower } = indexText(text)
  const marked = new Array<boolean>(chars.length).fill(false)
  let score = 0

  for (const token of tokens) {
    const tokenChars = Array.from(token.toLowerCase())
    if (tokenChars.length === 0) continue
    const lowerText = lower.join('')
    // 连续命中的权重高；这里记每处连续命中（重复 token 不重复计分，只在首次出现时加分）
    let from = 0
    let foundContiguous = false
    while (true) {
      const idx = lowerText.indexOf(token, from)
      if (idx < 0) break
      for (let k = idx; k < idx + token.length; k++) marked[k] = true
      foundContiguous = true
      from = idx + Math.max(1, token.length)
    }
    if (foundContiguous) {
      score = Math.max(score, 40)
      continue
    }
    // 子序列模糊匹配：如「计科」命中「计算机科学与技术」，「信通」命中「信息与通信工程」
    let p = 0
    const positions: number[] = []
    for (let i = 0; i < lower.length && p < tokenChars.length; i++) {
      if (lower[i] === tokenChars[p]) {
        positions.push(i)
        p++
      }
    }
    if (p === tokenChars.length) {
      for (const pos of positions) marked[pos] = true
      score = Math.max(score, 12)
    }
  }

  const segments: HighlightSegment[] = []
  for (let i = 0; i < chars.length; i++) {
    const match = marked[i] === true
    const last = segments[segments.length - 1]
    if (last && last.match === match) last.text += chars[i]
    else segments.push({ text: chars[i]!, match })
  }
  return score ? segments : [{ text, match: false }]
}

function tokenMatchesText(text: string, token: string): boolean {
  const lower = text.toLowerCase()
  if (lower.includes(token)) return true
  const tokenChars = Array.from(token)
  let p = 0
  for (const ch of lower) {
    if (p < tokenChars.length && ch === tokenChars[p]) p++
  }
  return p === tokenChars.length
}

/**
 * 专业检索：按代码、代码前缀、专业名、一级学科名、门类匹配；支持空格分词与
 * 子序列模糊匹配（例如 `计科`、`信通`）。结果按相关度排序；同分时按专业代码升序。
 */
export function searchDisciplines(
  catalog: DisciplineCatalog | null | undefined,
  query: string,
  limit = 60
): DisciplineSearchResult[] {
  const enabled = enabledDisciplines(catalog)
  const q = typeof query === 'string' ? query.trim().toLowerCase() : ''
  const tokens = q.split(/\s+/).filter(Boolean)
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : enabled.length

  if (tokens.length === 0) {
    // 空查询是选择器的默认长列表：按专业代码升序（0701 → 1406），而不是沿用
    // 目录文件里“旧 9 项在前、后补 47 项在后”的写入顺序。
    const byCode = [...enabled].sort(
      (a, b) => a.code.localeCompare(b.code, 'en') || a.order - b.order
    )
    return byCode.slice(0, cap).map((d) => {
      const label = disciplineLabel(d)
      const secondary = [d.name, ...(d.category ? [d.category] : [])].join(' · ')
      return {
        discipline: d,
        label,
        labelSegments: [{ text: label, match: false }],
        secondary,
        secondarySegments: [{ text: secondary, match: false }],
        score: 0
      }
    })
  }

  const hits: DisciplineSearchResult[] = []
  for (const d of enabled) {
    const label = disciplineLabel(d)
    const secondary = [d.name, ...(d.category ? [d.category] : [])].join(' · ')
    const labelSeg = highlightTokens(label, tokens)
    const secondarySeg = highlightTokens(secondary, tokens)

    // 每个 token 都必须在 label 或 secondary 中命中
    let allMatched = true
    let score = 0
    for (const token of tokens) {
      if (!tokenMatchesText(label, token) && !tokenMatchesText(secondary, token)) {
        allMatched = false
        break
      }
      const code = d.code.toLowerCase()
      if (code === token) score += 1000
      else if (code.startsWith(token)) score += 300
      else if ((d.majorName ?? '').toLowerCase() === token || d.name.toLowerCase() === token) score += 220
      else if ((d.majorName ?? '').toLowerCase().includes(token) || d.name.toLowerCase().includes(token))
        score += 120
      else if (label.toLowerCase().includes(token) || secondary.toLowerCase().includes(token)) score += 80
      else {
        // 纯子序列模糊命中
        score += 20
      }
    }
    if (!allMatched || score <= 0) continue
    hits.push({ discipline: d, label, labelSegments: labelSeg, secondary, secondarySegments: secondarySeg, score })
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      a.discipline.code.localeCompare(b.discipline.code, 'en') ||
      a.discipline.order - b.discipline.order
  )
  return hits.slice(0, cap)
}

/** code 非法 / 未启用 → 回落 defaultCode → 回落首条；全部不可用 → null */
export function resolveDiscipline(
  catalog: DisciplineCatalog | null | undefined,
  code?: string | null
): Discipline | null {
  if (!catalog || !Array.isArray(catalog.disciplines) || catalog.disciplines.length === 0) return null
  if (typeof code === 'string' && code !== '') {
    const hit = findDiscipline(catalog, code)
    if (hit && hit.enabled === true) return hit
  }
  const def = typeof catalog.defaultCode === 'string' ? findDiscipline(catalog, catalog.defaultCode) : null
  if (def && def.enabled === true) return def
  return catalog.disciplines.find((d) => d.enabled === true) ?? null
}

/** 口径文案（逐字取自 rankingPolicy，不另造词） */
export function selectionText(catalog: DisciplineCatalog | null | undefined): string {
  return catalog?.rankingPolicy?.selection ?? ''
}
export function policyStatement(catalog: DisciplineCatalog | null | undefined): string {
  return catalog?.rankingPolicy?.statement ?? ''
}
/** tierRuleText 的返回：五个档位键齐全，口径文案缺失时回落空串（调用方按空串自行跳过渲染） */
export type TierRuleMap = Record<DisciplineTier, string>

/**
 * 口径文案（逐字取自 rankingPolicy.tier，返回五键；basic / program101 为 2026-10-02 新增口径）。
 * catalog 缺失 / tier 缺键 → 对应键回落空串，绝不另造词。
 */
export function tierRuleText(catalog: DisciplineCatalog | null | undefined): TierRuleMap {
  const t = catalog?.rankingPolicy?.tier
  const out = {} as TierRuleMap
  for (const k of TIER_KEYS) out[k] = typeof t?.[k] === 'string' ? (t![k] as string) : ''
  return out
}

/**
 * GRAS 缺项的最近邻说明。**只作文字提示，绝不并入任何名次或国内序。**
 * 0839 网络空间安全、0816 测绘科学与技术都不在 GRAS 的 57 个学科之列（已核实，非数据缺失）。
 *
 * ★ 覆盖范围（2026-10-31 新增三专业后补全）：
 *   - `0808` 电气工程：GRAS 57 学科无对应学科，最近邻 AS0202「电力电子工程」（子方向，口径不等同）。
 *   - `1401` 集成电路科学与工程：GRAS 57 学科无相关学科（连近似学科都没有），
 *     且 BCSR 2025 未发布交叉学科门类榜单 ⇒ 国际化口径无对应学科可借用，
 *     只能声明「无交叉校验腿」（与 0839 的既有处理一致，不借用邻接学科冒充）。
 *
 * ⚠️ 拼接口径：`grasNotice()` 会把本表的值接在 `catalog.uiCopy.missingGras` 之后，
 *    所以这里的文案**不重复**「不在 57 个学科之列」这层意思（那层由 base 负责），
 *    只补「最近邻是谁 / 为何不并入」这一层，读起来才不啰嗦。
 */
export const GRAS_MISSING_NOTE: Record<string, string> = {
  '0816': '国际化口径最接近的是「遥感技术」（2026 全球第 1 = 武汉大学），两者并非同一学科，故不并入国内序。',
  '0808':
    '国际化口径最接近的是「电力电子工程」（AS0202），但电力电子只是电气工程的子方向，与一级学科口径不等同，故不并入国内序。',
  '1401':
    '国际化口径无对应学科可借用，本专业名单与档位全部来自 BCMR2026 专业榜，无交叉校验腿，可信度低于三榜齐备的专业。'
}

/**
 * @deprecated 旧名别名（V4.32 起语义已放宽，见 `GRAS_MISSING_NOTE`）。
 * 保留是为了不破坏外部引用；新代码请用 `GRAS_MISSING_NOTE`。
 */
export const GRAS_NEAREST_NEIGHBOR = GRAS_MISSING_NOTE

/**
 * GRAS 缺项提示文案；无需提示时返回 null。
 * 判定：`grasSubjectAvailable === false`。覆盖 0839 / 0816 / 0808 / 1401 四个专业。
 */
export function grasNotice(
  d: Discipline | null | undefined,
  catalog: DisciplineCatalog | null | undefined
): string | null {
  if (!d || d.grasSubjectAvailable !== false) return null
  // 新收录专业尚未配置证据：不把「资料待补充」误写成「不在排名之列」。
  if (!isDisciplineDataReady(d)) return null
  const base = catalog?.uiCopy?.missingGras ?? ''
  const near = GRAS_MISSING_NOTE[d.code]
  const text = base && near ? `${base}${near}` : base || near || null
  return text && text.length > 0 ? text : null
}
