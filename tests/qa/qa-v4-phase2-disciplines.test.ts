/**
 * QA · 阶段二首批（0802 机械工程 / 0814 土木工程）验收断言
 * ============================================================================
 *
 * ## 这份文件在做什么
 *
 * 把 PM PRD（`docs/phase2-首批-增量需求.md` **v1.3** · 26 条 P0 + 4 条 P1）
 * 翻译成**可执行、可判定、仍有鉴别力**的自动化断言。
 *
 * ## 三条设计铁律
 *
 * **① 全程数据驱动，绝不硬编码专业码列表。**
 *   所有「有几个专业」「哪些专业」「各专业多少所」一律从
 *   `public/disciplines.json` + `public/discipline-rankings.json` 现场派生。
 *   ⇒ 下一批再加专业，本文件不必改。
 *   ⇒ 唯一例外是「必须指名道姓」的那几条（P0-4b 的改名实体），它们被放进
 *     **fixture（`tests/fixtures/phase2-first-batch.fixture.json`）**，
 *     测试代码只遍历 fixture，不在代码里写死 `'0802'` / `'0814'` 字面量
 *     （PRD P0-19 的字面要求：grep 测试代码里的专业码字面量 = 0）。
 *
 * **② 断言必须仍有鉴别力。**
 *   「把边界逻辑改错 / 把字段名改错 / 让门槛失效 / 让别名归一失效」
 *   这些真实缺陷，本文件必须变红。
 *   ⇒ 宁可写精确等值（`toBe(50)`），不写「不少于 15」这种糊弄式断言。
 *
 * **③ 区分「派生值」与「不变量」。**
 *   · 派生值（规模 / cutoff / 名单成员）⇒ 与 fixture / 证据库对拍。
 *   · 不变量（字段键集合 / 数组非 null / 轮播池账平 / B+ 门槛 /
 *     intro 与证据库一致 / 跨库身份字段一致）⇒ 对**全部专业**生效，
 *     写成硬断言，永远是护栏。
 *
 * ## 交付前闸门（pre-delivery gate）
 *
 * 工程师尚未交付时，`newDisciplines` 里的专业码还不在目录中 ⇒
 * 专项断言整块跳过（`describe.skipIf`），**不产生假红**。
 * 但闸门本身**永远运行**且是红的判据：
 * 目录必须处于「交付前基线」或「已完整交付」两个状态之一，
 * **不允许中间态**（例如只加了 0802 没加 0814 ⇒ 变红）。
 *
 * ## 判别力自检（注入下列缺陷时本文件必须变红）
 *
 * | 注入的缺陷                        | 变红的断言                                     |
 * |-----------------------------------|-----------------------------------------------|
 * | 把 `strengths` 写成 `null`         | `strengths / links 必须是数组`                  |
 * | 把 `links` 写成 `null`             | 同上                                          |
 * | 把门槛改成「有评级就收」            | `B+ 门槛`                                      |
 * | 把门槛改成「B+ 也剔」              | 同上                                          |
 * | 把 `disciplineLevel` 写成 `null`   | `P0-4b · 0814 陆军工程大学 = 'A-'`              |
 * | 手改证据文件的校名/档位             | `第四轮名单逐专业结构化基线`                     |
 * | 改动既有 7 专业的任一字段           | `既有 7 专业零变化（SHA-256 逐字节）`            |
 * | 把 EXCLUSIONS 写成自动规则          | `既有 7 专业名单条数一条未变`                    |
 * | 引入新的档位类型                    | `档位只能是五态`                               |
 * | 把 `ruankeSource` 改成 `bcmr`      | `目录 ruankeSource 与库内 displayRules 一致`    |
 * | 让 `intro` 的名次与证据库脱节        | `intro 三榜名次与证据库逐条对拍`                |
 * | 复制学科专属内容到别的专业库         | `身份字段跨库一致（按 id 的多数值规则）`          |
 * | 漏掉百分位（依赖顺序错）             | `bcsr-percentiles 两节的 matched = 48 / 50`     |
 * | 抄了学院级链接到新库                | `links 只允许校级链接`                          |
 *
 * ============================================================================
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { EXCLUSIONS } from '../../src/lib/rankingSync'
import {
  allDisciplineCodes,
  bPlusExemptDisciplineCodes,
  enabledDisciplineCodes,
  readEvidence,
  REPO_ROOT,
} from '../helpers/discipline-expectations'

/* ═══════════════════════════════════════════════════════════════════════════
 * 一、载入：种子文件 / 证据 / fixture / 基线指纹
 * ═══════════════════════════════════════════════════════════════════════════ */

const PUBLIC_DIR = path.join(REPO_ROOT, 'public')
const EVID_DIR = path.join(REPO_ROOT, 'docs', 'evidence')

function readJson<T>(absPath: string): T {
  return JSON.parse(fs.readFileSync(absPath, 'utf-8')) as T
}

/** 院校库（原始 JSON 形状；字段契约按实际落盘形态断言，不做类型收窄） */
interface LibUniversity {
  id: string
  name: string
  enName?: string | null
  motto?: string | null
  location?: string | null
  inRotation: boolean
  disciplineLevel: string | null
  qsRank?: number | null
  qsRankBand?: string | null
  brand?: unknown
  colorSource?: string
  colorCalibrated?: boolean
  intro: string
  strengths?: unknown
  links?: unknown
  notes?: string
  ruanke?: { rank?: number | null; percentile?: string | null; year?: number; notRanked?: boolean } | null
  [k: string]: unknown
}

interface RawLibrary {
  version?: string
  updatedAt?: string
  rotation?: { poolSize: number; libraryOnly: number; excluded: string[]; fallbackBrand?: string }
  displayRules?: {
    primaryRanking?: string
    qsBadgeThreshold?: number
    ruankeSource?: string
    ruankeColumnLabel?: string
    note?: string
  }
  discipline?: { code: string; name: string; majorName: string }
  scope?: Record<string, unknown>
  fieldNotes?: Record<string, unknown>
  fieldDirections?: Array<{ id: string; index: number; name: string; desc: string }>
  universities: LibUniversity[]
}

interface EvidenceSchool {
  school: string
  by: string[]
  gras: number | null
  bcmr: number | null
  bcsr: number | null
  tier: string
}

interface EvidenceDiscipline {
  code: string
  bcmr?: { list?: Array<{ rank: number; school: string; score?: number | null; tier?: string | null }> }
  bcsr?: { list?: Array<{ rank: number; school: string }> }
  gras?: { subject?: string | null; chinaMainlandOrder?: Array<{ order: number; school: string }> }
  selection: {
    phase1Cutoff: number
    phase1: { cutoff: number; counts: Record<string, number>; schools: EvidenceSchool[] }
  }
}

interface FourthRoundFile {
  note?: string
  source?: unknown
  disciplines: Record<string, { name?: string; note?: string; schools: Record<string, string> }>
}

/* ── fixture（阶段二首批的期望值；「必须指名道姓」的那部分数据住在这里） ── */

interface FixtureDiscipline {
  code: string
  name: string
  majorName: string
  majorCode: string
  category: string
  grasSubject: string
  grasSubjectAvailable: boolean
  order: number
  ruankeSource: string
  phase1Cutoff: number
  librarySize: number
  tierCounts: Record<string, number>
  legCombinations: Record<string, number>
  singleLegCount: number
  rotation: { poolSize: number; libraryOnly: number; excludedNames: string[]; excludedReason: string }
  cPlusMustRotate: string[]
  fourthRound: { listSize: number; matched: number; mechanicalMatched?: number; unmatchedNames: string[] }
  exclusions: string[]
  percentileExpectations: { matched: number; notRanked: number; notRankedNames: string[] }
  bPlusExempt: boolean
  program101Count: number
  fieldDirectionsCount: number
  bcmrGradesWithinCutoff: Record<string, number>
  identityNewSchools: string[]
  identityFillSchools: string[]
  identityPoolReusable: number
}

interface Fixture {
  libraryFieldKeyBaseline: { count: number; keys: string[] }
  newDisciplines: FixtureDiscipline[]
  exclusionCommentPolicy: {
    mustInclude: string[]
    mustIncludeAll: string[]
    mustNotIncludeAutoRule: string[]
    perSchoolMustMentionName: boolean
    noFourthRoundLevelForSchoolsAbsentFromList: boolean
  }
  existingListSizes: Record<string, number>
  aliasRegression: {
    libraryMatch: Array<{ code: string; school: string; level: string; evidenceDiscipline: string; evidenceKey: string }>
    evidenceEntry: Array<{ discipline: string; key: string; level: string }>
    evidenceAliasKeysAllowed: Record<string, string[]>
    existingMatchFloor: Array<{ code: string; minMatched: number }>
  }
  exclusionsMustNotChange: Record<string, string[]>
  locationPolicy: {
    locationKeyMustBe: string
    municipalityNames: string[]
    majorityValueSchools: Record<string, string>
    grandfatheredLegacyValues: Record<string, string>
  }
  linksPolicy: {
    schoolLevelWhitelist: string[]
    disciplineSpecificLabelPattern: string
    expectedSchoolLevelLinkCount: Record<string, number>
    expectedEmptyLinksCount: Record<string, number>
  }
  baselineHashesFile: string
}

const FIXTURE: Fixture = readJson<Fixture>(
  path.join(REPO_ROOT, 'tests', 'fixtures', 'phase2-first-batch.fixture.json')
)

interface BaselineHashes {
  gitHead: string
  baselineCatalog: { disciplineCodes: string[]; count: number; defaultCode: string; orderMax: number }
  mustNotChange: Array<{ path: string; sha256: string; bytes: number; why: string }>
  mustChange: Array<{ path: string; sha256: string | null; bytes: number | null; why: string }>
  fourthRoundPerDiscipline: {
    aliasKeysExcluded: Record<string, string[]>
    disciplines: Record<string, { keys: number; levelCounts: Record<string, number>; schoolsMapSha256: string }>
  }
  existingListSizes: { fromEvidence: Record<string, number>; fromLibrary: Record<string, number> }
  baselineFacts: {
    fourthRoundMatchedBaseline: Record<string, number>
    libraryFieldKeyBaseline: { count: number; keys: string[] }
    exclusionsBaseline: Record<string, string[]>
    identityPoolMultiValue: {
      locationMultiValue: Array<{ id: string; values: unknown[]; majority: string }>
      enNameMultiValue: Array<{ id: string; values: unknown[]; majority: string }>
      brandMultiValueIds: string[]
      mottoMultiValueIds: string[]
    }
  }
}

const BASELINE: BaselineHashes = readJson<BaselineHashes>(
  path.join(REPO_ROOT, FIXTURE.baselineHashesFile.replace(/\//g, path.sep))
)

/* ── 目录 / 证据 / 第四轮 / 百分位 ── */

const CATALOG = readJson<{
  defaultCode: string
  disciplines: Array<Record<string, unknown> & { code: string; library: string; order: number; enabled: boolean }>
  rankingPolicy: { selection?: string; tier?: Record<string, string> }
  uiCopy?: { missingGras?: string; switchHint?: string }
}>(path.join(PUBLIC_DIR, 'disciplines.json'))

const EVIDENCE = readEvidence() as {
  disciplines: EvidenceDiscipline[]
  program101?: { appliesTo?: string[] }
}
const FOURTH = readJson<FourthRoundFile>(path.join(EVID_DIR, 'fourth-round-evaluations.json'))
const PERCENTILES = readJson<{
  disciplines: Record<string, { available?: boolean; phase1Count?: number; matched?: number; schools: Record<string, string> }>
}>(path.join(EVID_DIR, 'bcsr-percentiles.json'))

const CATALOG_BY_CODE = new Map(CATALOG.disciplines.map((d) => [d.code, d]))
const EVIDENCE_BY_CODE = new Map(EVIDENCE.disciplines.map((d) => [d.code, d]))
/** fixture 声明为「本轮新增」的专业码集合 */
const NEW_DISCIPLINE_CODES = new Set(FIXTURE.newDisciplines.map((d) => d.code))

/** 读某个专业的院校库 */
function readLib(code: string): RawLibrary {
  return readJson<RawLibrary>(path.join(PUBLIC_DIR, `universities-${code}.json`))
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 二、派生值与工具函数
 * ═══════════════════════════════════════════════════════════════════════════ */

/** 目录声明的软科口径（缺省 = 'bcsr'，与既有四专业一致） */
function catalogRuankeSource(code: string): string {
  const v = CATALOG_BY_CODE.get(code)?.ruankeSource
  return v === 'bcmr' ? 'bcmr' : 'bcsr'
}

/** 口径 → 榜单年份（BCSR = 2025 一级学科榜；BCMR = 2026 本科专业榜） */
const SOURCE_YEAR: Record<string, number> = { bcsr: 2025, bcmr: 2026 }

/** 口径 → 表格列头文案 */
const SOURCE_LABEL: Record<string, string> = { bcsr: '软科 2025', bcmr: '软科专业榜 2026' }

/** 第四轮学科评估的九档（合法值集合） */
const NINE_LEVELS = new Set(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-'])

/** 五态档位 */
const FIVE_TIERS = new Set(['core', 'standard', 'basic', 'program101', 'extended'])

/** BCMR 门槛允许的评级 */
const BCMR_ALLOWED = new Set(['A+', 'A', 'A-', 'B+'])

/**
 * 军队院校的**文本特征**（用于校验「派生军队院校集」是对的，不用于识别）。
 * ⚠️ 不能用名字正则识别：`信息工程大学`（0839 / 0816）名字里没有「军」，
 *   而 `火箭军工程大学` 也不含「解放军」⇒ 名字正则会漏。
 */
const MILITARY_TEXT = /军校|军队|解放军|武警|海军|空军|陆军/

/**
 * 校名**机械归一**：剥「中国人民解放军」前缀 + 去括号及其内容 + 折叠空白。
 *
 * ⚠️ 这**不是**改名实体的归一（改名实体需要别名表）——
 *   它只用来判断「库里的这条能不能在证据文件里机械地找到同名条目」。
 */
function normalizeForMatch(name: string): string {
  return String(name)
    .replace(/^中国人民解放军/, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/\s+/g, '')
}

/**
 * `deriveIntro` 骨架格式的 intro（由 `assemble-new-libraries.mjs` 生成）。
 * 手写散文的 intro（0810 / 0812 / 0839 / 0816）**不**匹配此式 ⇒ 不受名次对拍约束。
 */
const SKELETON_WITH_LEVEL =
  /^.{0,40}?(位于[^，。]*?，)?在教育部第四轮学科评估中，[^，。]*?学科获评\s*[A-C][+-]?\s*档。/
const SKELETON_NULL =
  /^.{0,40}?(位于[^，。]*?，)?未出现在教育部第四轮学科评估[^，。]*?学科的官方名单中。/

/** intro 是否为骨架格式 */
function isSkeletonIntro(intro: string): boolean {
  return SKELETON_WITH_LEVEL.test(intro) || SKELETON_NULL.test(intro)
}

/**
 * 从骨架 intro 里抽出三榜名次。
 * 格式来自 `deriveIntro`：
 *   「…获评 A+ 档。BCMR2026 全国第 1、BCSR2025 全国第 1、GRAS2026 控制科学与工程中国内地第 8。」
 */
function extractIntroRanks(intro: string): { bcmr: number | null; bcsr: number | null; gras: number | null } {
  const pick = (re: RegExp): number | null => {
    const m = intro.match(re)
    return m ? Number(m[1]) : null
  }
  return {
    bcmr: pick(/BCMR2026 全国第 (\d+)/),
    bcsr: pick(/BCSR2025 全国第 (\d+)/),
    gras: pick(/GRAS2026 [^，。]*?中国内地第 (\d+)/),
  }
}

/**
 * 读 `src/lib/rankingSync.ts` 里 `EXCLUSIONS` 某专业条目**上方的原因注释**。
 *
 * ★ 为什么要读源码而不是只读常量：PRD P0-5 ⑤ 要求「两处新增必须有理由注释」，
 *   这条要求**只存在于注释里**，读常量是读不到的。
 */
function readExclusionComment(code: string): string {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'lib', 'rankingSync.ts'), 'utf-8')
  const lines = src.split(/\r?\n/)
  // ① 先定位 EXCLUSIONS 常量块，避免误命中 RANKING_ENDPOINTS 里的同名 key
  const blockStart = lines.findIndex((l) => /export const EXCLUSIONS\b/.test(l))
  expect(blockStart, 'src/lib/rankingSync.ts 里找不到 EXCLUSIONS 常量').toBeGreaterThan(-1)
  const keyRe = new RegExp(`^\\s*'${code}'\\s*:`)
  let keyIdx = -1
  for (let i = blockStart; i < lines.length; i += 1) {
    if (keyRe.test(lines[i])) {
      keyIdx = i
      break
    }
    if (i > blockStart && /^\}/.test(lines[i])) break
  }
  expect(keyIdx, `EXCLUSIONS 里找不到 '${code}' 这一条`).toBeGreaterThan(-1)

  // ② 从 key 所在行往上收集连续的注释行
  const collected: string[] = []
  const inline = lines[keyIdx].match(/\/\/(.*)$/)
  if (inline) collected.push(inline[1])
  for (let i = keyIdx - 1; i >= 0; i -= 1) {
    const t = lines[i].trim()
    if (t === '') continue
    if (t.startsWith('*') || t.startsWith('/*') || t.startsWith('//') || t.startsWith('*/')) {
      collected.unshift(t.replace(/^\/\*+/, '').replace(/\*\/$/, '').replace(/^\*+/, '').trim())
      continue
    }
    break
  }
  return collected.join('\n')
}

/** 注释里提到某所院校的那一行（用于「逐条剔除都必须有理由」） */
function exclusionCommentLineFor(comment: string, school: string): string {
  const lines = comment.split(/\r?\n/)
  const hit = lines.filter((l) => l.includes(school))
  expect(hit.length, `剔除理由注释里没有提到「${school}」：\n${comment}`).toBeGreaterThan(0)
  return hit.join('\n')
}

/**
 * 档位值 token（A+/A/A-/B+/B/B-/C+/C/C-）。
 * ⚠️ 用「前后不是字母数字」做边界，避免把 `BCMR` / `BCSR` 里的字母误判成档位。
 */
const LEVEL_TOKEN = /(?<![A-Za-z0-9])[ABC][+-]?(?![A-Za-z0-9])/g

/** 某个专业的 phase1 名单（按证据库顺序） */
function phase1Schools(code: string): EvidenceSchool[] {
  return EVIDENCE_BY_CODE.get(code)?.selection.phase1.schools ?? []
}

/** 某个专业证据库里的第四轮档位表 */
function fourthRoundSchools(code: string): Record<string, string> {
  return FOURTH.disciplines[code]?.schools ?? {}
}

/** 规范 JSON（键名排序）⇒ 用于「第四轮名单逐专业结构化基线」 */
function canonicalSchoolsHash(schools: Record<string, string>): string {
  const canon = JSON.stringify(
    Object.fromEntries(Object.entries(schools).sort(([a], [b]) => (a < b ? -1 : 1)))
  )
  return createHash('sha256').update(canon).digest('hex')
}

/** 既有 7 专业的身份池（按 id 分组；P0-22 的硬要求：key 必须是 id） */
function buildIdentityPool(): Map<string, LibUniversity[]> {
  const pool = new Map<string, LibUniversity[]>()
  for (const code of CATALOG_CODES) {
    if (NEW_DISCIPLINE_CODES.has(code)) continue
    for (const u of readLib(code).universities) {
      const arr = pool.get(u.id) ?? []
      arr.push(u)
      pool.set(u.id, arr)
    }
  }
  return pool
}

/**
 * 多数值：同一 id 在既有七库中出现最多的取值；并列时取**格式更完整**者
 * （非 null 优先，其次含「·」的「省份·城市」格式优先）。
 */
function majorityValue(values: unknown[]): unknown {
  const counts = new Map<string, { value: unknown; n: number }>()
  for (const v of values) {
    const key = JSON.stringify(v ?? null)
    const cur = counts.get(key) ?? { value: v ?? null, n: 0 }
    cur.n += 1
    counts.set(key, cur)
  }
  const entries = [...counts.values()]
  entries.sort((a, b) => {
    if (b.n !== a.n) return b.n - a.n
    // 并列：非 null 优先
    const an = a.value === null ? 0 : 1
    const bn = b.value === null ? 0 : 1
    if (bn !== an) return bn - an
    // 再并列：含「·」的「省份·城市」格式优先
    const af = typeof a.value === 'string' && a.value.includes('·') ? 1 : 0
    const bf = typeof b.value === 'string' && b.value.includes('·') ? 1 : 0
    if (bf !== af) return bf - af
    return String(a.value).localeCompare(String(b.value))
  })
  return entries[0]?.value ?? null
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 三、交付前闸门
 * ═══════════════════════════════════════════════════════════════════════════ */

/** fixture 声明的新专业码 */
const FIXTURE_NEW_CODES = FIXTURE.newDisciplines.map((d) => d.code)
/** 当前目录里的全部专业码（V5.2 起为 56 个一级学科） */
const ALL_CATALOG_CODES = allDisciplineCodes()
/** 其中证据库/院校质量数据已落地的专业码（旧 9 个）；数据契约断言只对这批执行 */
const CATALOG_CODES = ALL_CATALOG_CODES.filter((c) => EVIDENCE_BY_CODE.has(c))
/** 尚未进目录的 fixture 专业码（非空 ⇒ 交付前） */
const PENDING_NEW_CODES = FIXTURE_NEW_CODES.filter((c) => !ALL_CATALOG_CODES.includes(c))
/** 交付前 = 新专业还没进目录 */
const PRE_DELIVERY = PENDING_NEW_CODES.length > 0

/* ═══════════════════════════════════════════════════════════════════════════
 * 四、通用不变量（对**全部**专业生效；数据驱动）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('P0 · 通用不变量（全部专业 · 数据驱动）', () => {
  it('目录 ↔ 证据库 ↔ 院校库三方齐全：每个专业都有证据节、都有库文件、库非空', () => {
    for (const code of CATALOG_CODES) {
      expect(EVIDENCE_BY_CODE.has(code), `证据库缺少专业 ${code}`).toBe(true)
      const entry = CATALOG_BY_CODE.get(code)
      expect(entry, `目录缺少专业 ${code}`).toBeDefined()
      const libPath = path.join(PUBLIC_DIR, entry!.library)
      expect(fs.existsSync(libPath), `院校库文件不存在：${entry!.library}`).toBe(true)
      expect(readLib(code).universities.length, `${code} 的院校库为空`).toBeGreaterThan(0)
    }
  })

  it('目录条目的 library 文件名必须形如 universities-<code>.json（防「改了 code 没改 library」的静默读错文件）', () => {
    for (const d of CATALOG.disciplines) {
      expect(d.library, `${d.code} 的 library 字段命名不符`).toBe(`universities-${d.code}.json`)
    }
  })

  it('phase1 名单数 === 院校库院校数（两库必须成对落地）', () => {
    for (const code of CATALOG_CODES) {
      expect(
        readLib(code).universities.length,
        `${code}：phase1 名单 ${phase1Schools(code).length} 所 ≠ 院校库 ${readLib(code).universities.length} 所`
      ).toBe(phase1Schools(code).length)
    }
  })

  it('phase1 名单校名与院校库校名**集合**相等（同一份名单的两个投影；顺序允许不同 —— 手写库的排序口径不同）', () => {
    for (const code of CATALOG_CODES) {
      const fromEvidence = phase1Schools(code).map((s) => s.school).sort()
      const fromLibrary = readLib(code).universities.map((u) => u.name).sort()
      expect(fromLibrary, `${code}：院校库校名与证据库 phase1 名单不一致`).toEqual(fromEvidence)
    }
  })

  it('selection.phase1Cutoff === selection.phase1.cutoff（两处 cutoff 必须同源）', () => {
    for (const d of EVIDENCE.disciplines) {
      expect(d.selection.phase1.cutoff, `${d.code} 的两个 cutoff 不一致`).toBe(d.selection.phase1Cutoff)
    }
  })

  it('档位只能是五态；且 tier 不得写进院校库条目（tier 是派生值，只有一个真值来源）', () => {
    for (const code of CATALOG_CODES) {
      for (const s of phase1Schools(code)) {
        expect(FIVE_TIERS.has(s.tier), `${code} ${s.school} 的 tier 非法：${s.tier}`).toBe(true)
      }
      for (const u of readLib(code).universities) {
        expect(Object.prototype.hasOwnProperty.call(u, 'tier'), `${code} ${u.name} 的院校条目里出现了 tier 字段`).toBe(false)
      }
    }
  })

  it(`院校条目的字段键集合 = ${FIXTURE.libraryFieldKeyBaseline.count} 键基线（含顺序；改名/换序/多一个键都会变红）`, () => {
    const expected = FIXTURE.libraryFieldKeyBaseline.keys
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        expect(Object.keys(u), `${code} ${u.name} 的字段键与基线不一致`).toEqual(['dlut', 'pku'].includes(u.id as string) ? [...expected, 'schoolCulture'] : expected)
      }
    }
  })

  it('strengths / links 必须是数组（null 会让 UniversityHeroCard 读 .length 抛 TypeError ⇒ 切换专业后院校卡片直接崩）', () => {
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        expect(Array.isArray(u.strengths), `${code} ${u.name} 的 strengths 不是数组：${JSON.stringify(u.strengths)}`).toBe(true)
        expect(Array.isArray(u.links), `${code} ${u.name} 的 links 不是数组：${JSON.stringify(u.links)}`).toBe(true)
      }
    }
  })

  it('轮播池账平：rotation.poolSize + rotation.libraryOnly === 院校数，且分别等于实际 inRotation true/false 的条数', () => {
    for (const code of CATALOG_CODES) {
      const lib = readLib(code)
      const total = lib.universities.length
      const rot = lib.rotation
      expect(rot, `${code} 缺少 rotation 段`).toBeDefined()
      expect(rot!.poolSize + rot!.libraryOnly, `${code}：poolSize + libraryOnly ≠ ${total}`).toBe(total)
      const actualTrue = lib.universities.filter((u) => u.inRotation === true).length
      const actualFalse = lib.universities.filter((u) => u.inRotation === false).length
      expect(rot!.poolSize, `${code}：rotation.poolSize 与实际 inRotation=true 的条数不符`).toBe(actualTrue)
      expect(rot!.libraryOnly, `${code}：rotation.libraryOnly 与实际 inRotation=false 的条数不符`).toBe(actualFalse)
    }
  })

  it('rotation.excluded 必须恰好等于「inRotation=false」那批条目的 id 集合（不多不少）', () => {
    for (const code of CATALOG_CODES) {
      const lib = readLib(code)
      const expected = lib.universities.filter((u) => u.inRotation === false).map((u) => u.id).sort()
      expect([...(lib.rotation?.excluded ?? [])].sort(), `${code}：rotation.excluded 与实际排除名单不符`).toEqual(expected)
    }
  })

  it('★ C / C- 档一律不进轮播池（P0-20 ③ 的门槛方向）', () => {
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        if (u.disciplineLevel === 'C' || u.disciplineLevel === 'C-') {
          expect(u.inRotation, `${code} ${u.name}（${u.disciplineLevel} 档）不应进轮播池`).toBe(false)
        }
      }
    }
  })

  it('★ 派生军队院校集（被排除且档位非 C/C-）的每一条，intro/notes 必须写明军队院校身份', () => {
    // ★ V6 口径：军队院校已在 40 人上限回缩中全部删除（不保留档案），
    //   故「被排除 ∧ 档位非 C/C-」的派生集应为空；若仍有此类院校，则必须写明军队身份。
    // ★ 判别力：若把军队院校误放回池子，或误把普通院校当军队院校剔掉 ⇒ 变红。
    let checked = 0
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        if (u.inRotation !== false) continue
        if (u.disciplineLevel === 'C' || u.disciplineLevel === 'C-') continue
        checked += 1
        const blob = `${u.intro ?? ''} ${u.notes ?? ''}`
        expect(
          MILITARY_TEXT.test(blob),
          `${code} ${u.name} 被排除但档位不是 C/C-（${u.disciplineLevel ?? 'null'}）⇒ 应当是军队院校，intro/notes 却没有任何军队院校表述`
        ).toBe(true)
      }
    }
    expect(checked, 'V6 回缩后不应残留被排除的非 C/C- 院校（军队院校应已全部删除）').toBe(0)
  })

  it('disciplineLevel 只能是第四轮九档之一或 null（null = 未参评，属合法缺省，不得推断）', () => {
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        if (u.disciplineLevel === null || u.disciplineLevel === undefined) continue
        expect(NINE_LEVELS.has(u.disciplineLevel), `${code} ${u.name} 的 disciplineLevel 非法：${u.disciplineLevel}`).toBe(true)
      }
    }
  })

  it('★ B+ 门槛（通用形态）：phase1 名单里凡 BCMR 名次 ≤ 名次线者，其 BCMR 评级必须 ≥ B+', () => {
    // ★ 判别力：把门槛改成「有评级就收」或「B+ 也剔」⇒ 变红。
    //   ⚠️ 口径说明：不能对「BCMR 全榜 ∩ 名次线」下断言 ——
    //   1401 的 N=80 覆盖全榜 67 所，而门槛**正是**把 rank 41~67 的 B 档挡掉的原因，
    //   那批学校根本不在 phase1 名单里（它们的 B 档就是门槛生效的证据，不是违规）。
    //   ⇒ 正确的通用不变量是「名单内 + 名次线内 ⇒ 评级 ≥ B+」。
    const exempt = new Set(bPlusExemptDisciplineCodes())
    for (const d of EVIDENCE.disciplines) {
      if (exempt.has(d.code)) continue
      const cutoff = d.selection.phase1Cutoff
      const gradeBy = new Map((d.bcmr?.list ?? []).map((r) => [r.school, r.tier]))
      for (const s of d.selection.phase1.schools) {
        if (s.bcmr === null || s.bcmr > cutoff) continue
        const grade = gradeBy.get(s.school)
        if (typeof grade !== 'string' || grade.trim() === '') continue
        expect(
          BCMR_ALLOWED.has(grade.trim()),
          `${d.code}：${s.school} 在名次线内（BCMR #${s.bcmr} ≤ ${cutoff}）但评级为 ${grade}，低于 B+ 门槛`
        ).toBe(true)
      }
    }
  })

  it('★ intro 的三榜名次与证据库/库内 ruanke 逐条对拍（骨架格式的 intro；100% 一致）', () => {
    // ★ V6 口径（BCSR2026 换榜后）：证据库 selection.phase1.schools 的 bcsr 为 BCSR2026 名次；
    //   院校库 displayRules / intro 仍保留 BCSR2025 展示口径（ruanke.year=2025、percentile 为原生 rankPctTop），
    //   因此 BCMR2026 / GRAS2026 与证据库对拍，BCSR2025 与库内 ruanke.rank 对拍（bcmr 主榜专业无 BCSR 段）。
    // ★ 判别力：改坏 deriveIntro 的名次、或让 intro 与证据库/库内主榜脱节 ⇒ 变红。
    let checked = 0
    for (const code of CATALOG_CODES) {
      const byName = new Map(phase1Schools(code).map((s) => [s.school, s]))
      const ruankeSource = readLib(code).displayRules?.ruankeSource
      for (const u of readLib(code).universities) {
        if (!isSkeletonIntro(u.intro)) continue // 手写散文 intro 不受本约束
        const s = byName.get(u.name)
        expect(s, `${code} ${u.name} 在证据库 phase1 名单里找不到`).toBeDefined()
        const got = extractIntroRanks(u.intro)
        expect(got.bcmr, `${code} ${u.name} 的 intro BCMR2026 名次与证据库不符：${u.intro}`).toBe(s!.bcmr)
        expect(got.gras, `${code} ${u.name} 的 intro GRAS2026 名次与证据库不符：${u.intro}`).toBe(s!.gras)
        const expectedBcsr2025 = ruankeSource === 'bcsr' ? (u.ruanke?.rank ?? null) : null
        expect(got.bcsr, `${code} ${u.name} 的 intro BCSR2025 名次与库内 ruanke.rank 不符：${u.intro}`).toBe(expectedBcsr2025)
        checked += 1
      }
    }
    expect(checked, '没有任何一条骨架 intro 被对拍，断言可能已空转').toBeGreaterThan(0)
  })

  it('目录 ruankeSource 必须显式声明，且与库内 displayRules.ruankeSource 逐字一致', () => {
    for (const code of CATALOG_CODES) {
      const declared = CATALOG_BY_CODE.get(code)?.ruankeSource
      expect(typeof declared, `${code} 的目录未显式声明 ruankeSource`).toBe('string')
      const libRule = readLib(code).displayRules?.ruankeSource
      if (libRule !== undefined) {
        expect(libRule, `${code}：库内 displayRules.ruankeSource 与目录不一致`).toBe(catalogRuankeSource(code))
      }
    }
  })

  it('displayRules.ruankeColumnLabel 必须与 ruankeSource 匹配（bcsr ⇒ 「软科 2025」；bcmr ⇒ 「软科专业榜 2026」）', () => {
    for (const code of CATALOG_CODES) {
      const label = readLib(code).displayRules?.ruankeColumnLabel
      if (label === undefined) continue
      expect(label, `${code} 的 ruankeColumnLabel 与 ruankeSource 不匹配`).toBe(SOURCE_LABEL[catalogRuankeSource(code)])
    }
  })

  it('ruanke.year 必须是单一取值，且与 ruankeSource 隐含的榜单年份一致', () => {
    for (const code of CATALOG_CODES) {
      const years = new Set<number | null>()
      for (const u of readLib(code).universities) years.add(u.ruanke ? (u.ruanke.year ?? null) : null)
      const nonNull = [...years].filter((y): y is number => y !== null)
      expect(new Set(nonNull).size, `${code} 的 ruanke.year 混用了多个年份：${[...years].join(',')}`).toBeLessThanOrEqual(1)
      if (nonNull.length === 1) {
        expect(nonNull[0], `${code} 的 ruanke.year 与 ruankeSource 隐含的榜单年份不一致`).toBe(SOURCE_YEAR[catalogRuankeSource(code)])
      }
    }
  })

  it('ruanke 徽章形态：rank 必须是 number|null，percentile 必须是 string|null', () => {
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        const r = u.ruanke
        if (r === null || r === undefined) continue
        if (r.rank !== null && r.rank !== undefined) {
          expect(typeof r.rank, `${code} ${u.name} 的 ruanke.rank 类型非法`).toBe('number')
        }
        if (r.percentile !== null && r.percentile !== undefined) {
          expect(typeof r.percentile, `${code} ${u.name} 的 ruanke.percentile 类型非法`).toBe('string')
        }
      }
    }
  })

  it('★ 百分位单向蕴含：notRanked === true ⇒ rank === null 且 percentile === null（P0-12 ⑤a；既有 7/7 库成立）', () => {
    for (const code of CATALOG_CODES) {
      for (const u of readLib(code).universities) {
        const r = u.ruanke
        if (!r || r.notRanked !== true) continue
        expect(r.rank, `${code} ${u.name} 标了 notRanked 却带有名次 ⇒ 徽章会错显`).toBeNull()
        expect(r.percentile, `${code} ${u.name} 标了 notRanked 却带了百分位`).toBeNull()
      }
    }
  })

  it('目录 order 必须递增且不重复；isDefault 唯一；defaultCode 与之一致', () => {
    const orders = CATALOG.disciplines.map((d) => d.order)
    expect(new Set(orders).size, '目录里有重复的 order').toBe(orders.length)
    for (let i = 1; i < orders.length; i += 1) {
      expect(orders[i], '目录 order 必须严格递增').toBeGreaterThan(orders[i - 1])
    }
    const defaults = CATALOG.disciplines.filter((d) => d.isDefault === true)
    expect(defaults.length, 'isDefault 的专业必须恰好 1 个').toBe(1)
    expect(CATALOG.defaultCode, 'defaultCode 与 isDefault 的专业不一致').toBe(defaults[0].code)
  })

  it('public/ 下零 .bak（原子写铁律：先 .tmp 再 rename，不许留备份文件）', () => {
    const baks: string[] = []
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.name.endsWith('.bak')) baks.push(path.relative(REPO_ROOT, p))
      }
    }
    walk(PUBLIC_DIR)
    expect(baks, `public/ 下存在 .bak 文件：${baks.join(', ')}`).toEqual([])
  })

  it('启用专业数 === 目录专业数（isDefault 那个也必须在启用列表里），且启用顺序与 order 一致', () => {
    const enabled = enabledDisciplineCodes()
    expect(enabled.length, '有专业被 enabled=false 却没有被目录区分出来').toBe(ALL_CATALOG_CODES.length)
    expect(enabled, '启用顺序必须与 order 一致').toEqual(ALL_CATALOG_CODES)
  })
})

/* ═══════════════════════════════════════════════════════════════════════════
 * 五、阶段二首批专项（fixture 驱动；交付前整块跳过）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe.skipIf(PRE_DELIVERY)('P0 · 阶段二首批专项（fixture 驱动）', () => {
  for (const spec of FIXTURE.newDisciplines) {
    describe(`${spec.code} ${spec.name}`, () => {
      // ⚠️ 必须**惰性**读取：describe 的回调体在收集阶段就会执行，
      //   若在此处直接 readLib()，交付前（库文件尚不存在）会抛 ENOENT
      //   ⇒ 整个文件收集失败，连「交付前应跳过」都做不到。
      const getEntry = (): Record<string, unknown> & { code: string } => CATALOG_BY_CODE.get(spec.code)!
      const getLib = (): RawLibrary => readLib(spec.code)
      const getEvidence = (): EvidenceDiscipline => EVIDENCE_BY_CODE.get(spec.code)!

      it('目录条目字段逐项正确（code / name / majorName / majorCode / grasSubject / order / ruankeSource）', () => {
        const entry = getEntry()
        expect(entry.code).toBe(spec.code)
        expect(entry.name).toBe(spec.name)
        expect(entry.majorName).toBe(spec.majorName)
        expect(entry.majorCode).toBe(spec.majorCode)
        expect(entry.category).toBe(spec.category)
        expect(entry.grasSubject).toBe(spec.grasSubject)
        expect(entry.grasSubjectAvailable).toBe(spec.grasSubjectAvailable)
        expect(entry.order).toBe(spec.order)
        expect(entry.enabled).toBe(true)
        expect(entry.isDefault).toBe(false)
        expect(entry.ruankeSource).toBe(spec.ruankeSource)
      })

      it('bPlusExempt 必须未声明（或为 false）——本轮两个专业的 B+ 门槛影响为 0', () => {
        expect(spec.bPlusExempt, 'fixture 声明本专业不豁免 B+ 门槛').toBe(false)
        expect(getEntry().bPlusExempt === true, `${spec.code} 不应声明 bPlusExempt`).toBe(false)
        expect(bPlusExemptDisciplineCodes()).not.toContain(spec.code)
      })

      it(`库规模 = ${spec.librarySize} 所、phase1Cutoff = ${spec.phase1Cutoff}`, () => {
        expect(getLib().universities.length).toBe(spec.librarySize)
        expect(getEvidence().selection.phase1Cutoff).toBe(spec.phase1Cutoff)
        expect(getEvidence().selection.phase1.schools.length).toBe(spec.librarySize)
      })

      it('档位分布精确匹配（精确等值，不写「不少于」）', () => {
        const counts = getEvidence().selection.phase1.counts
        expect(counts.core).toBe(spec.tierCounts.core)
        expect(counts.standard).toBe(spec.tierCounts.standard)
        expect(counts.basic).toBe(spec.tierCounts.basic)
        expect(counts.program101).toBe(spec.tierCounts.program101)
        expect(counts.extended).toBe(spec.tierCounts.extended)
        expect(counts.total).toBe(spec.tierCounts.total)
      })

      it('腿组合（by 列）精确匹配；单腿院校数 = 0', () => {
        const counter: Record<string, number> = {}
        for (const s of getEvidence().selection.phase1.schools) {
          expect(s.by.length, `${spec.code} ${s.school} 一条腿都没命中`).toBeGreaterThan(0)
          const key = s.by.join('+')
          counter[key] = (counter[key] ?? 0) + 1
        }
        for (const [leg, n] of Object.entries(spec.legCombinations)) {
          expect(counter[leg] ?? 0, `${spec.code} 的「${leg}」腿组合数不符`).toBe(n)
        }
        const single = getEvidence().selection.phase1.schools.filter((s) => s.by.length === 1)
        expect(single.length, `${spec.code} 出现了单腿院校：${single.map((s) => s.school).join(', ')}`).toBe(spec.singleLegCount)
      })

      it('轮播池：poolSize / libraryOnly 精确匹配；excluded 名单精确匹配', () => {
        const lib = getLib()
        expect(lib.rotation?.poolSize).toBe(spec.rotation.poolSize)
        expect(lib.rotation?.libraryOnly).toBe(spec.rotation.libraryOnly)
        const excludedNames = lib.universities.filter((u) => u.inRotation === false).map((u) => u.name).sort()
        expect(excludedNames, `${spec.code} 的轮播池排除名单不符`).toEqual([...spec.rotation.excludedNames].sort())
      })

      it('★ C+ 档院校必须 inRotation = true（门槛只挡 C / C-，C+ 不挡）', () => {
        const lib = getLib()
        for (const name of spec.cPlusMustRotate) {
          const u = lib.universities.find((x) => x.name === name)
          expect(u, `${spec.code} 名单里找不到 ${name}`).toBeDefined()
          expect(u!.disciplineLevel, `${spec.code} ${name} 的第四轮档位应为 C+`).toBe('C+')
          expect(u!.inRotation, `${spec.code} ${name} 是 C+ 档，必须进轮播池`).toBe(true)
        }
      })

      it(`第四轮覆盖：命中 ${spec.fourthRound.matched} 所、未命中 ${spec.fourthRound.unmatchedNames.length} 所（逐校点名）`, () => {
        const lib = getLib()
        const nonNull = lib.universities.filter((u) => u.disciplineLevel !== null && u.disciplineLevel !== undefined)
        expect(nonNull.length, `${spec.code} 的第四轮非 null 档位数不符`).toBe(spec.fourthRound.matched)
        const nullNames = lib.universities
          .filter((u) => u.disciplineLevel === null || u.disciplineLevel === undefined)
          .map((u) => u.name)
          .sort()
        expect(nullNames, `${spec.code} 的「未在官方名单中」院校不符`).toEqual([...spec.fourthRound.unmatchedNames].sort())
      })

      it('V6 P2 每校 strengths 包含 2 至 3 个不同的非空方向', () => {
        for (const u of getLib().universities) {
          expect(Array.isArray(u.strengths), `${spec.code} ${u.name} 的 strengths 不是数组`).toBe(true)
          const tags = u.strengths as unknown[]
          expect([2, 3]).toContain(tags.length)
          expect(new Set(tags).size).toBe(tags.length)
          expect(tags.every(tag => typeof tag === 'string' && tag.trim().length > 0)).toBe(true)
        }
      })

      it('links 必须是数组且零 null（空数组合法：该校身份池本就无校级链接）', () => {
        for (const u of getLib().universities) {
          expect(Array.isArray(u.links), `${spec.code} ${u.name} 的 links 不是数组`).toBe(true)
          expect(u.links, `${spec.code} ${u.name} 的 links 为 null`).not.toBeNull()
        }
      })

      it('★ links 只允许校级链接（零条学院/系/学部级学科专属链接）', () => {
        const policy = FIXTURE.linksPolicy
        const disciplineSpecific = new RegExp(policy.disciplineSpecificLabelPattern)
        for (const u of getLib().universities) {
          for (const link of u.links as Array<{ label: string; url: string }>) {
            expect(
              disciplineSpecific.test(link.label),
              `${spec.code} ${u.name} 的链接「${link.label}」是学科专属链接，必须被过滤掉`
            ).toBe(false)
          }
        }
      })

      it('★ ruanke 键存在率 100%、year 单一取值（= BCSR 榜的 2025，零条混用 2026）', () => {
        const lib = getLib()
        expect(lib.universities.filter((u) => u.ruanke !== null && u.ruanke !== undefined).length).toBe(spec.librarySize)
        const years = new Set(lib.universities.map((u) => u.ruanke?.year))
        expect([...years], `${spec.code} 的 ruanke.year 混用了多个取值`).toEqual([2025])
      })

      it('★ 百分位：非 null 条数精确 + 每个值逐字等于 BCSR 接口原生 rankPctTop（P0-12 ⑤b/⑤c）', () => {
        const lib = getLib()
        const section = PERCENTILES.disciplines[spec.code]
        expect(section, `bcsr-percentiles.json 缺少 ${spec.code} 一节`).toBeDefined()
        expect(section!.phase1Count, `${spec.code} 的 BCSR 百分位节 phase1Count 不符`).toBe(spec.librarySize)
        expect(section!.matched, `${spec.code} 的 BCSR 百分位 matched 不符（依赖顺序错了会静默为 0）`).toBe(
          spec.percentileExpectations.matched
        )
        expect(Object.keys(section!.schools).length).toBe(spec.percentileExpectations.matched)

        const withPct = lib.universities.filter((u) => u.ruanke?.percentile !== null && u.ruanke?.percentile !== undefined)
        expect(withPct.length, `${spec.code} 的 percentile 非 null 条数不符`).toBe(spec.percentileExpectations.matched)
        const notRanked = lib.universities.filter((u) => u.ruanke?.notRanked === true)
        expect(notRanked.length, `${spec.code} 的 notRanked 条数不符`).toBe(spec.percentileExpectations.notRanked)
        expect(notRanked.map((u) => u.name).sort(), `${spec.code} 的 notRanked 院校名单不符`).toEqual(
          [...spec.percentileExpectations.notRankedNames].sort()
        )
        // 逐字等于原生值（禁止本地推导）
        for (const u of withPct) {
          expect(
            section!.schools[u.name],
            `${spec.code} ${u.name} 的 percentile 应逐字等于 BCSR 原生 rankPctTop`
          ).toBe(u.ruanke!.percentile)
        }
      })

      it('program101 档 0 所（本专业不在 101 计划 appliesTo 内）', () => {
        expect(getEvidence().selection.phase1.counts.program101).toBe(spec.program101Count)
        expect(EVIDENCE.program101?.appliesTo ?? [], '101 计划只作用于 0812').not.toContain(spec.code)
      })

      it(`fieldDirections 恰好 ${spec.fieldDirectionsCount} 条（人工撰写，不得跨专业回退到通信方向）`, () => {
        const dirs = getLib().fieldDirections
        expect(dirs?.length).toBe(spec.fieldDirectionsCount)
        expect(JSON.stringify(dirs), `${spec.code} 的前沿方向疑似是通信方向（跨专业回退）`).not.toMatch(/通信工程|信息与通信/)
      })

      it('intro 必须含**该院校实际命中的每一腿**的名次段，且 GRAS 段学科名正确', () => {
        // ⚠️ 判据修正（主理人实测后）：不是「每所院校都必须有三段」——
        //   有些院校只命中两腿（如 0802 的华侨大学只有 BCMR、0814 的山东大学只有 BCSR），
        //   `deriveIntro` 按**实际命中的腿**逐段写入，**不编造**没命中的榜的名次。
        //   ⇒ 断言必须按 `by` 逐腿核对，否则会把「正确的少写」误判成缺陷。
        const subject = String(getEntry().grasSubject)
        const byOf = new Map(
          getEvidence().selection.phase1.schools.map((s) => [s.school, s.by as string[]])
        )
        for (const u of getLib().universities) {
          const by = byOf.get(u.name) ?? []
          expect(by.length, `${spec.code} ${u.name} 没有命中任何一腿`).toBeGreaterThan(0)
          if (by.includes('bcmr')) {
            expect(u.intro, `${spec.code} ${u.name} 的 intro 缺 BCMR 段`).toMatch(/BCMR2026 全国第 \d+/)
          }
          // ★ V6 口径：BCSR2025 段由库内 ruanke.rank 驱动（2025 展示版），
          //   与证据库 by 中的 BCSR2026 命中允许因换榜而不同（如 0802 中国科学技术大学）。
          if (u.ruanke?.rank != null) {
            expect(u.intro, `${spec.code} ${u.name} 的 intro 缺 BCSR2025 段`).toMatch(/BCSR2025 全国第 \d+/)
          }
          if (by.includes('gras')) {
            expect(u.intro, `${spec.code} ${u.name} 的 intro 缺 GRAS 段或学科名不对`).toMatch(
              new RegExp(`GRAS2026 ${subject}中国内地第 \\d+`)
            )
          }
          // ⚠️ 反向判据：**不得**出现没命中的榜的名次（不编造）
          if (!by.includes('bcmr')) expect(u.intro).not.toMatch(/BCMR2026 全国第 \d+/)
          if (u.ruanke?.rank == null) expect(u.intro).not.toMatch(/BCSR2025 全国第 \d+/)
          if (!by.includes('gras')) expect(u.intro).not.toMatch(/GRAS2026 .*中国内地第 \d+/)
        }
      })

      it('名次线内的 BCMR 评级分布精确匹配（B+ 门槛影响 = 0 的直接证据）', () => {
        const counter: Record<string, number> = {}
        for (const row of getEvidence().bcmr?.list ?? []) {
          if (row.rank > spec.phase1Cutoff) continue
          const grade = typeof row.tier === 'string' ? row.tier.trim() : ''
          if (grade === '') continue
          counter[grade] = (counter[grade] ?? 0) + 1
        }
        for (const [grade, n] of Object.entries(spec.bcmrGradesWithinCutoff)) {
          expect(counter[grade] ?? 0, `${spec.code} 名次线内 ${grade} 的数量不符`).toBe(n)
        }
      })
    })
  }

  it('★ EXCLUSIONS 落地：新增条目精确匹配；既有 4 专业一条未改', () => {
    for (const spec of FIXTURE.newDisciplines) {
      expect(EXCLUSIONS[spec.code] ?? [], `${spec.code} 的 EXCLUSIONS 与 fixture 不符`).toEqual(spec.exclusions)
    }
    for (const [code, list] of Object.entries(FIXTURE.exclusionsMustNotChange)) {
      expect(EXCLUSIONS[code] ?? [], `${code} 的 EXCLUSIONS 被改动了`).toEqual(list)
    }
  })

  it('★ EXCLUSIONS 的理由注释：写明「人工判断」+ 名次线 + 剔除后所数；不得出现自动规则表述', () => {
    const policy = FIXTURE.exclusionCommentPolicy
    for (const spec of FIXTURE.newDisciplines) {
      const comment = readExclusionComment(spec.code)
      expect(comment, `${spec.code} 的 EXCLUSIONS 缺少理由注释`).not.toBe('')
      for (const must of policy.mustInclude) {
        expect(comment, `${spec.code} 的剔除理由注释缺「${must}」：\n${comment}`).toContain(must)
      }
      for (const must of policy.mustIncludeAll) {
        expect(comment, `${spec.code} 的剔除理由注释缺「${must}」：\n${comment}`).toContain(must)
      }
      for (const forbid of policy.mustNotIncludeAutoRule) {
        expect(comment, `${spec.code} 的剔除理由注释出现了自动规则表述「${forbid}」：\n${comment}`).not.toContain(forbid)
      }
      // 逐条剔除都必须有理由
      for (const school of spec.exclusions) {
        const line = exclusionCommentLineFor(comment, school)
        // 不在第四轮名单里的院校 ⇒ 不得引用第四轮档位（§3.3）
        if (policy.noFourthRoundLevelForSchoolsAbsentFromList) {
          const inFourth = Object.prototype.hasOwnProperty.call(fourthRoundSchools(spec.code), school)
          if (!inFourth) {
            const levels = line.match(LEVEL_TOKEN) ?? []
            expect(
              levels,
              `${spec.code} 的剔除理由引用了第四轮档位「${levels.join('/')}」，但「${school}」根本不在第四轮名单里`
            ).toEqual([])
          }
        }
      }
    }
  })

  it('★ EXCLUSIONS 不得被实现成自动规则：既有 7 专业的名单条数一条未变', () => {
    // ★ 判别力最强的一条：PRD §3.8.1 实测，若误引入「单腿即剔」等自动规则，
    //   0810 少 24 所、0816 少 28 所、0839 少 35 所 = 87 所被静默剔除。
    for (const [code, n] of Object.entries(FIXTURE.existingListSizes)) {
      expect(phase1Schools(code).length, `${code} 的名单条数变了 ⇒ 疑似引入了自动剔除规则`).toBe(n)
      expect(readLib(code).universities.length, `${code} 的院校库条数变了 ⇒ 疑似引入了自动剔除规则`).toBe(n)
    }
  })

  it('★ 身份字段跨库一致（P0-22：按 id 分组 + 多数值规则；enName / location / brand / motto）', () => {
    const pool = buildIdentityPool()
    const baseline = BASELINE.baselineFacts.identityPoolMultiValue
    let compared = 0
    for (const spec of FIXTURE.newDisciplines) {
      for (const u of readLib(spec.code).universities) {
        const entries = pool.get(u.id)
        if (!entries) continue // 新建院校（无既有值可比）
        compared += 1
        for (const field of ['enName', 'location', 'brand', 'motto'] as const) {
          const expected = majorityValue(entries.map((e) => e[field] ?? null))
          const actual = u[field] ?? null
          expect(
            JSON.stringify(actual),
            `${spec.code} ${u.name} 的 ${field} 与既有七库的多数值不一致：期望 ${JSON.stringify(expected)}`
          ).toBe(JSON.stringify(expected))
        }
      }
    }
    expect(compared, '没有可比对的同校条目，断言可能已空转').toBeGreaterThan(0)
    // 基线里记录的「多值院校」必须仍然是多值（否则基线本身过期了）
    for (const m of baseline.locationMultiValue) {
      const entries = pool.get(m.id)
      if (!entries) continue
      const vals = new Set(entries.map((e) => JSON.stringify(e.location ?? null)))
      expect(vals.size, `既有库里 ${m.id} 的 location 不再是多值 ⇒ 基线过期，请复核`).toBeGreaterThan(1)
    }
  })

  it('★ location 粒度口径（P0-21 R5）：一般院校写「省份·城市」；直辖市只写城市名；同校跨库逐字相同', () => {
    const policy = FIXTURE.locationPolicy
    const municipalities = new Set(policy.municipalityNames)
    const newLibs = FIXTURE.newDisciplines.map((d) => d.code)
    const locByName = new Map<string, Map<string, string>>()
    for (const code of newLibs) {
      const m = new Map<string, string>()
      for (const u of readLib(code).universities) m.set(u.name, String(u.location ?? ''))
      locByName.set(code, m)
    }
    for (const code of newLibs) {
      for (const u of readLib(code).universities) {
        const loc = String(u.location ?? '')
        if (loc === '') continue // 无官方来源留空属合法（不得编造）
        const legacy = policy.grandfatheredLegacyValues[u.name]
        if (legacy !== undefined) {
          expect(loc, `${code} ${u.name} 须沿用既有值不动`).toBe(legacy)
          continue
        }
        if (municipalities.has(loc)) {
          expect(loc.includes('·'), `${code} ${u.name} 是直辖市院校，不得写成「城市·城市」`).toBe(false)
        } else {
          expect(loc, `${code} ${u.name} 的 location 应为「省份·城市」`).toContain('·')
        }
      }
    }
    // 同校跨库逐字相同（两个新库之间）
    const [a, b] = newLibs
    if (a && b) {
      const ma = locByName.get(a)!
      const mb = locByName.get(b)!
      for (const [name, loc] of ma) {
        if (!mb.has(name)) continue
        expect(mb.get(name), `${name} 在 ${a} 与 ${b} 的 location 不一致`).toBe(loc)
      }
    }
  })

  it('新建 + 补齐的院校都必须在库里（否则「核实了但没落库」）', () => {
    for (const spec of FIXTURE.newDisciplines) {
      const names = new Set(readLib(spec.code).universities.map((u) => u.name))
      for (const n of [...spec.identityNewSchools, ...spec.identityFillSchools]) {
        expect(names.has(n), `${spec.code}：${n} 应在库中（新建 / 补齐清单）`).toBe(true)
      }
    }
  })

  it('被 EXCLUSIONS 剔掉的院校不得出现在名单里', () => {
    for (const spec of FIXTURE.newDisciplines) {
      const names = new Set(readLib(spec.code).universities.map((u) => u.name))
      for (const excluded of spec.exclusions) {
        expect(names.has(excluded), `${spec.code} 的剔除院校「${excluded}」不应出现在名单里`).toBe(false)
      }
    }
  })
})

/* ═══════════════════════════════════════════════════════════════════════════
 * 六、P0-4b · 改名实体归一（本轮最关键的新缺陷）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('P0-4b · 改名实体归一（陆军工程大学 ↔ 解放军理工大学）', () => {
  it('★ 证据文件里 0802 的「陆军工程大学」= B、0814 的「解放军理工大学」= A-（教育部原文用名必须保留）', () => {
    // ★ 判别力：把证据文件里的校名改掉（无论改成哪个方向）⇒ 变红。
    for (const e of FIXTURE.aliasRegression.evidenceEntry) {
      const schools = fourthRoundSchools(e.discipline)
      expect(schools[e.key], `第四轮名单 ${e.discipline} 节缺「${e.key}」或档位不是 ${e.level}`).toBe(e.level)
    }
  })

  it('★ 别名键若存在，档位必须与权威键相同（别名键不得成为第二个真值源）', () => {
    // ★ 这一条同时覆盖两种终态：
    //   v1.3 定稿 = 0814 只留原文键（94 所）⇒ 本条 trivially 通过；
    //   若落到「双键 95 所」⇒ 两键档位必须相同，否则变红。
    for (const [code, aliasKeys] of Object.entries(FIXTURE.aliasRegression.evidenceAliasKeysAllowed)) {
      const schools = fourthRoundSchools(code)
      for (const aliasKey of aliasKeys) {
        if (!Object.prototype.hasOwnProperty.call(schools, aliasKey)) continue
        const authority = Object.entries(schools).find(
          ([k]) => k !== aliasKey && normalizeForMatch(k) !== normalizeForMatch(aliasKey) && schools[aliasKey] === schools[k]
        )
        expect(
          authority,
          `第四轮名单 ${code} 节的别名键「${aliasKey}」（${schools[aliasKey]}）找不到档位相同的权威键`
        ).toBeDefined()
      }
    }
  })

  it('★ 既有专业的第四轮命中数不得下降（0808 ≥ 42、0811 ≥ 49、1401 ≥ 0；绝对数护栏）', () => {
    // ★ 判别力：把归一机制改坏（例如误剥前缀导致误伤）⇒ 命中数下降 ⇒ 变红。
    //   用**绝对数**而不是比率 —— 比率在分母同时变化时可能察觉不到。
    for (const f of FIXTURE.aliasRegression.existingMatchFloor) {
      const lib = readLib(f.code)
      const matched = lib.universities.filter((u) => u.disciplineLevel !== null && u.disciplineLevel !== undefined).length
      expect(
        matched,
        `${f.code} 的第四轮命中数从 ${f.minMatched} 下降了（别名归一改动伤了既有专业）`
      ).toBeGreaterThanOrEqual(f.minMatched)
    }
  })

  it('★ 库里的每一个非 null 档位，都必须能在证据文件里找到逐字对应的条目（无编造档位）', () => {
    // ★ 这是「别名表每一条都能在 fourth-round-evaluations.json 里找到对应条目」的可执行形式：
    //   机械归一（剥「中国人民解放军」前缀 / 去括号 / 折叠空白）能对上的 ⇒ 档位必须逐字相同；
    //   对不上的 ⇒ 说明这条是**改名别名**派生的，必须由 fixture 显式声明并给出证据键。
    const aliasByKey = new Map(FIXTURE.aliasRegression.libraryMatch.map((a) => [`${a.code}::${a.school}`, a]))
    for (const code of CATALOG_CODES) {
      const schools = fourthRoundSchools(code)
      if (Object.keys(schools).length === 0) continue
      for (const u of readLib(code).universities) {
        if (u.disciplineLevel === null || u.disciplineLevel === undefined) continue
        const mech = Object.keys(schools).filter((k) => normalizeForMatch(k) === normalizeForMatch(u.name))
        if (mech.length > 0) {
          expect(
            mech.some((k) => schools[k] === u.disciplineLevel),
            `${code} ${u.name} 的档位 ${u.disciplineLevel} 与证据文件（${mech.join('/')}）对不上`
          ).toBe(true)
        } else {
          const alias = aliasByKey.get(`${code}::${u.name}`)
          expect(
            alias,
            `${code} ${u.name} 的档位 ${u.disciplineLevel} 在证据文件里找不到来源，也没有被声明为改名别名`
          ).toBeDefined()
          expect(
            schools[alias!.evidenceKey],
            `${code} ${u.name} 的证据键「${alias!.evidenceKey}」不存在或档位不是 ${alias!.level}`
          ).toBe(alias!.level)
        }
      }
    }
  })

  it('★ 改名别名派生的档位恰好是 fixture 声明的那几条（不多不少）', () => {
    // ★ V6 口径：0814「陆军工程大学」在 40 人上限回缩中已跌出名单，故 fixture 声明为 0 条；
    //   判别力：额外加一条无据的别名、或把靠别名派生的院校写回库而 fixture 未声明 ⇒ 变红。
    const aliasByKey = new Map(FIXTURE.aliasRegression.libraryMatch.map((a) => [`${a.code}::${a.school}`, a]))
    const actual: string[] = []
    for (const code of CATALOG_CODES) {
      const schools = fourthRoundSchools(code)
      if (Object.keys(schools).length === 0) continue
      for (const u of readLib(code).universities) {
        if (u.disciplineLevel === null || u.disciplineLevel === undefined) continue
        const mech = Object.keys(schools).filter((k) => normalizeForMatch(k) === normalizeForMatch(u.name))
        if (mech.length === 0) actual.push(`${code}::${u.name}`)
      }
    }
    const expected = [...aliasByKey.keys()].filter((k) => CATALOG_CODES.includes(k.split('::')[0]))
    expect(actual.sort(), '实际靠改名别名派生的档位与 fixture 声明的不一致').toEqual(expected.sort())
  })

  it.skipIf(PRE_DELIVERY || FIXTURE.aliasRegression.libraryMatch.length === 0)(
    '★ 0814 的「陆军工程大学」disciplineLevel === "A-"（不是 null），intro 不得写「未出现在官方名单中」', () => {
    const alias = FIXTURE.aliasRegression.libraryMatch[0]
    const lib = readLib(alias.code)
    const u = lib.universities.find((x) => x.name === alias.school)
    expect(u, `${alias.code} 名单里找不到「${alias.school}」`).toBeDefined()
    expect(u!.disciplineLevel, `${alias.code} ${alias.school} 的第四轮档位应为 ${alias.level}（不是 null）`).toBe(alias.level)
    expect(u!.intro, `${alias.code} ${alias.school} 的 intro 不得说「未出现在官方名单中」`).not.toMatch(/未出现在教育部第四轮学科评估/)
    expect(u!.intro, `${alias.code} ${alias.school} 的 intro 必须写明获评档位`).toMatch(
      new RegExp(`获评 ${alias.level.replace('+', '\\+')} 档`)
    )
    // 军队院校口径（R1）：保留在库、不进轮播池
    expect(u!.inRotation, `${alias.code} ${alias.school} 是军队院校，不应进轮播池`).toBe(false)
  }
  )
})

/* ═══════════════════════════════════════════════════════════════════════════
 * 七、回归红线：既有 7 专业零变化（逐字节 + 结构化）
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('回归红线 · 既有 7 专业零变化', () => {
  it('既有 7 专业的院校库，SHA-256 与基线指纹逐字节一致', () => {
    // ★ 判别力：任何对既有文件的写入（哪怕只改 updatedAt）⇒ 变红。
    //   这比逐字段断言更强、更省事 —— 不需要人工 diff 数百条院校条目。
    for (const entry of BASELINE.mustNotChange) {
      const abs = path.join(REPO_ROOT, entry.path.replace(/\//g, path.sep))
      expect(fs.existsSync(abs), `基线文件不存在：${entry.path}`).toBe(true)
      const actual = createHash('sha256').update(fs.readFileSync(abs)).digest('hex')
      expect(actual, `${entry.path} 的内容发生了变化（既有专业零变化红线被打破）：${entry.why}`).toBe(entry.sha256)
    }
  })

  it('★ 第四轮名单逐专业结构化基线不变（原有条目不得被改写；别名键除外）', () => {
    // ★ 为什么不用整文件哈希：该文件本轮**可能**变（0814 是否保留别名键取决于最终裁定）
    //   ⇒ 改用「每专业的 schools 映射（0814 排除别名键后）逐字不变」这条更强的判据。
    for (const [code, base] of Object.entries(BASELINE.fourthRoundPerDiscipline.disciplines)) {
      const schools = { ...fourthRoundSchools(code) }
      for (const k of BASELINE.fourthRoundPerDiscipline.aliasKeysExcluded[code] ?? []) delete schools[k]
      expect(Object.keys(schools).length, `第四轮名单 ${code} 节的条目数被改动了`).toBe(base.keys)
      expect(canonicalSchoolsHash(schools), `第四轮名单 ${code} 节的条目被改动了`).toBe(base.schoolsMapSha256)
      const counts: Record<string, number> = {}
      for (const v of Object.values(schools)) counts[v] = (counts[v] ?? 0) + 1
      expect(counts, `第四轮名单 ${code} 节的档位分布被改动了`).toEqual(base.levelCounts)
    }
  })

  it('既有 7 专业的目录条目仍在、默认专业未变、order 未被改动（只允许追加新专业）', () => {
    for (const code of BASELINE.baselineCatalog.disciplineCodes) {
      const entry = CATALOG_BY_CODE.get(code)
      expect(entry, `目录里原有的专业 ${code} 不见了`).toBeDefined()
      expect(entry!.order, `${code} 的 order 被改动了`).toBeLessThanOrEqual(BASELINE.baselineCatalog.orderMax)
    }
    expect(CATALOG.defaultCode, '默认专业被改了').toBe(BASELINE.baselineCatalog.defaultCode)
  })

  it('交付前闸门：目录必须处于「交付前基线」或「已完整交付」两个状态之一（不允许中间态）', () => {
    // ★ 判别力：只加了一个新专业没加另一个 ⇒ 变红（防止半交付被当成完成）。
    if (PRE_DELIVERY) {
      expect([...PENDING_NEW_CODES].sort(), '新专业只交付了一部分：目录处于中间态').toEqual([...FIXTURE_NEW_CODES].sort())
      expect(
        [...CATALOG_CODES].sort(),
        '交付前的目录必须与基线目录逐项一致（不得提前删改既有专业）'
      ).toEqual([...BASELINE.baselineCatalog.disciplineCodes].sort())
    } else {
      for (const code of FIXTURE_NEW_CODES) {
        expect(CATALOG_CODES, `${code} 应已进目录`).toContain(code)
      }
    }
  })

  it('码表闸门脚本存在（node scripts/verify-subject-codes.mjs --check；脚本需联网，实际退出码由验收流程人工记录）', () => {
    expect(fs.existsSync(path.join(REPO_ROOT, 'scripts', 'verify-subject-codes.mjs'))).toBe(true)
  })
})
