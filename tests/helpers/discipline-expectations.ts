/**
 * 多专业（V4.32）测试用「专业目录 / 证据库」派生 helper
 * ------------------------------------------------------------
 * 背景（缺陷 E）：
 *   2026-10-31 之前，测试把「四个专业 + 具体名次/规模」写死在断言里
 *   （`toEqual(['0810','0812','0839','0816'])`、`toHaveLength(10)`、`合计 202 所`）。
 *   每新增一个专业，这些断言就会集体变红 —— 它们测的是**当时的目录快照**，
 *   而不是**数据契约本身**。
 *
 * 本 helper 的职责：把「当前有几个专业、各专业多少所、多少个 URL」这类
 * **会随专业增减而变的事实**，统一改成从 `public/disciplines.json`
 * 与 `public/discipline-rankings.json` 现场推导。
 *
 * ★ 严格区分两类断言（这是缺陷 E 的核心原则）：
 *   - **派生值**（清单 / 规模 / URL 数 / cutoff 列表）→ 从数据推导，
 *     以后加减专业不会再红。
 *   - **不变量**（tier 必须五态合法、每个专业必须有 library 文件、
 *     phase1 名单数必须等于库内院校数、三榜字段名契约…）→ 写成硬断言，
 *     永远是护栏，不会因为推导而失效。
 *
 * 本文件**只读** public/ 下的种子文件，不写盘。
 */
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'

/** 仓库根统一来自 tests/paths.ts（不再手数 .. 层数） */
export { REPO_ROOT }
/** public/ 种子目录 */
export const PUBLIC_DIR = path.join(REPO_ROOT, 'public')

/** 档位五态（与 src/types.ts 的 DisciplineTier 同值） */
export const TIER_VALUES = ['core', 'standard', 'basic', 'program101', 'extended'] as const

/* ────────────────────────── 目录（disciplines.json） ────────────────────────── */

export interface CatalogDiscipline {
  code: string
  name: string
  majorName?: string
  majorCode?: string
  category?: string
  library: string
  enabled: boolean
  order: number
  isDefault: boolean
  grasSubject: string | null
  grasSubjectAvailable: boolean
  /**
   * ★ V4.32：是否豁免「有 BCMR 评级者须 ≥ B+」门槛。
   * 豁免**必须显式声明在目录里**（不能只活在测试代码中）——
   * 否则「规则与实现脱节」的病根只是从代码挪到了测试，且无人能查。
   */
  bPlusExempt?: boolean
  /**
   * ★ 阶段二首批（QA 追加）：软科名次口径声明。
   * 目录是**唯一真值源** —— 库内 `displayRules.ruankeSource` 必须与它一致。
   * 缺省视为 `'bcsr'`（与既有四专业一致，向后兼容旧目录）。
   */
  ruankeSource?: string
  /** 目录备注（P1-1 要求写明三榜口径 / 名次线 / 实到所数 / 剔除数） */
  note?: string
}

/** 读取 `public/disciplines.json` 的原始形状（只声明本 helper 真正用到的字段） */
export function readCatalogRaw(): {
  defaultCode: string
  disciplines: CatalogDiscipline[]
} {
  const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'disciplines.json'), 'utf-8')) as {
    defaultCode?: string
    disciplines?: CatalogDiscipline[]
  }
  return {
    defaultCode: typeof raw.defaultCode === 'string' ? raw.defaultCode : '',
    disciplines: Array.isArray(raw.disciplines) ? raw.disciplines : []
  }
}

/**
 * **全部**专业码（按目录里的 order 升序，含未启用的）。
 * 断言「目录里有哪几个专业」时用它 —— 目录是专业清单的唯一真值来源。
 */
export function allDisciplineCodes(): string[] {
  return readCatalogRaw()
    .disciplines.slice()
    .sort((a, b) => a.order - b.order)
    .map((d) => d.code)
}

/** **已启用**的专业码（界面上能切换到的那批）。 */
export function enabledDisciplineCodes(): string[] {
  return readCatalogRaw()
    .disciplines.filter((d) => d.enabled !== false)
    .sort((a, b) => a.order - b.order)
    .map((d) => d.code)
}

/**
 * ★ V4.32：声明豁免「有 BCMR 评级者须 ≥ B+」门槛的专业码。
 *
 * 豁免的唯一真值来源是**专业目录**（`public/disciplines.json` 的
 * `disciplines[].bPlusExempt`）—— **不硬编码在测试里**。
 * 理由：豁免若只活在测试代码中，「规则与实现脱节」的病根就只是从代码
 * 挪到了测试，且无人能查（这正是本轮实际发生过的）。
 */
export function bPlusExemptDisciplineCodes(): string[] {
  return readCatalogRaw()
    .disciplines.filter((d) => d.bPlusExempt === true)
    .sort((a, b) => a.order - b.order)
    .map((d) => d.code)
}

/** 目录条目（按 order 升序） */
function catalogDisciplines(): CatalogDiscipline[] {
  return readCatalogRaw().disciplines.slice().sort((a, b) => a.order - b.order)
}

/* ────────────────────────── 证据库（discipline-rankings.json） ────────────────────────── */

export interface EvidenceSchool {
  school: string
  by: string[]
  gras: number | null
  bcmr: number | null
  bcsr: number | null
  tier: string
}

export interface EvidenceDiscipline {
  code: string
  selection: {
    phase1Cutoff: number
    phase1: { cutoff: number; counts: Record<string, number>; schools: EvidenceSchool[] }
  }
  bcmr?: { list?: Array<{ rank: number; school: string }> }
  bcsr?: { list?: Array<{ rank: number; school: string }> }
  gras?: { chinaMainlandOrder?: Array<{ order: number; school: string }> }
}

/** 读取证据库（只声明本 helper 真正用到的字段） */
export function readEvidence(): {
  disciplines: EvidenceDiscipline[]
  program101?: unknown
} {
  const raw = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'discipline-rankings.json'), 'utf-8')
  ) as { disciplines?: EvidenceDiscipline[]; program101?: unknown }
  return { disciplines: Array.isArray(raw.disciplines) ? raw.disciplines : [], program101: raw.program101 }
}

/** 证据库里的专业码（按证据库自身顺序） */
export function evidenceCodes(): string[] {
  return readEvidence().disciplines.map((d) => d.code)
}

/** 各专业 phase1 名单长度（与 evidenceCodes 同序） */
export function evidenceSchoolCounts(): number[] {
  return readEvidence().disciplines.map((d) => d.selection.phase1.schools.length)
}

/** 证据库 phase1 名单总数 */
export function evidenceTotalSchools(): number {
  return readEvidence().disciplines.reduce((sum, d) => sum + d.selection.phase1.schools.length, 0)
}

/** 各专业 phase1Cutoff（与 evidenceCodes 同序） */
export function evidenceCutoffs(): number[] {
  return readEvidence().disciplines.map((d) => d.selection.phase1Cutoff)
}

/* ────────────────────────── 院校库（universities-<code>.json） ────────────────────────── */

export interface RawUniversity {
  id: string
  name: string
  inRotation: boolean
  strengths?: unknown
  links?: unknown
  ruanke?: { rank?: number | null; percentile?: string | null; year?: number } | null
}

export interface RawLibrary {
  version: string
  updatedAt: string
  libRevision?: string
  discipline?: { code: string; name: string; majorName: string }
  rotation?: { poolSize: number; libraryOnly: number; excluded: string[]; fallbackBrand: string }
  universities: RawUniversity[]
}

/** 读取某专业的院校库 */
export function readLibrary(code: string): RawLibrary {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, `universities-${code}.json`), 'utf-8')
  ) as RawLibrary
}

/* ────────────────────────── 端点数派生 ────────────────────────── */

/**
 * 「一次完整同步会请求多少个 URL」——从 `RANKING_ENDPOINTS` 现场推导。
 *
 * 口径：**每个端点位的非空 URL 各算一条**（bcmr / bcsr / gras 三个槽位）。
 * 1401 无 BCSR 学科榜、0839/0816/0808/1401 无 GRAS 学科 ⇒ 对应槽位为空串，不计数。
 */
export function countEndpointUrls(endpoints: ReadonlyArray<{ bcmrUrl: string; bcsrUrl: string; grasUrl: string }>): number {
  return endpoints.reduce(
    (sum, ep) => sum + (ep.bcmrUrl !== '' ? 1 : 0) + (ep.bcsrUrl !== '' ? 1 : 0) + (ep.grasUrl !== '' ? 1 : 0),
    0
  )
}

/**
 * 「哪些专业有某榜的端点」——用于把「N 个专业报此错」改成动态推导。
 * @param slot 'bcmr' | 'bcsr' | 'gras'
 */
export function endpointCodesWithSlot(
  endpoints: ReadonlyArray<{ code: string; bcmrUrl: string; bcsrUrl: string; grasUrl: string }>,
  slot: 'bcmr' | 'bcsr' | 'gras'
): string[] {
  const key = `${slot}Url` as const
  return endpoints.filter((ep) => ep[key] !== '').map((ep) => ep.code)
}

/* ────────────────────────── 常用不变量 ────────────────────────── */

/**
 * 每个专业的 phase1 名单数必须等于其院校库的院校数。
 * 这是「证据库与院校库成对落地」这条硬约束的可执行形式 ——
 * 新增专业时若只落了一边，这个不变量会立刻变红。
 */
export function assertPhase1MatchesLibrary(): void {
  const ev = readEvidence()
  for (const d of ev.disciplines) {
    const lib = readLibrary(d.code)
    if (lib.universities.length !== d.selection.phase1.schools.length) {
      throw new Error(
        `${d.code}：phase1 名单 ${d.selection.phase1.schools.length} 所 ≠ 院校库 ${lib.universities.length} 所`
      )
    }
  }
}

/**
 * V5.2：目录覆盖全部 56 个一级学科，但只有已有证据的专业才应落地真实院校库。
 * 返回「已就绪」专业码（证据库里有条目），供数据契约断言使用；空库专业不造假。
 */
export function readyDisciplineCodes(): string[] {
  return readEvidence().disciplines.map((d) => d.code)
}

/** 每个已有证据的专业在 public/ 下必须有真实的 library 文件，且院校数 > 0 */
export function assertEveryDisciplineHasLibrary(): void {
  const catalogByCode = new Map(catalogDisciplines().map((d) => [d.code, d]))
  for (const ev of readEvidence().disciplines) {
    const d = catalogByCode.get(ev.code)
    if (!d) throw new Error(`${ev.code}：证据库专业不在目录中`)
    if (!d.enabled) throw new Error(`${ev.code}：已有证据的专业被禁用`)
    const p = path.join(PUBLIC_DIR, d.library)
    if (!fs.existsSync(p)) throw new Error(`${ev.code}：缺少院校库文件 ${d.library}`)
    const lib = readLibrary(ev.code)
    if (lib.universities.length === 0) throw new Error(`${ev.code}：院校库为空`)
  }
}
