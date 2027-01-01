/**
 * 近期动态（frontier updates）· schema v1 校验器
 * ============================================================================
 * 用途：把「一份近期动态数据集」校验成「可以用 / 不能用」，**纯函数、零依赖**。
 *   · 渲染层、主进程、CI 脚本共用同一份规则（单一真值源，不各写一套）；
 *   · 只 import 类型，不 import node / electron ⇒ 可被 vitest 直接测，
 *     也可被 `scripts/validate-frontier-updates.mjs` 经 esbuild 加载。
 *
 * ★★ 为什么校验要写在 src/lib 而不是脚本里 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   校验规则一旦只活在 CI 脚本里，客户端就会**再写一遍**（典型分叉点：
 *   脚本允许 200 字，客户端按 400 字渲染，于是线上出现脚本认为合法的超长摘要）。
 *   所以规则与常量只在这里定义一次，脚本与测试都调它。
 *
 * ★★ 为什么 `disciplineCodes` 必须是数组（这条不是风格问题）━━━━━━━━━━━━━
 *   现库中「具身智能」同时是 0811（控制）与 0812（计算机）的方向，
 *   「AI 安全」同属 0812 与 0839（网安）。若字段是单值：
 *     · 要么同一条内容复制成两行 ⇒ `id` 重复，去重与收藏全部失效；
 *     · 要么只挂一个专业 ⇒ 另一个专业永远看不到该内容。
 *   两者都是**数据损坏**而非显示瑕疵，所以在 schema 层就断掉。
 *
 * ★ 校验只证明「格式与规则合规」，不能代替来源授权核实与编辑审核。
 */

import type {
  FrontierUpdate,
  FrontierUpdateDataset
} from '../types'

/**
 * 把类型从本模块再导出一次，让调用方**只 import 一个模块**就能拿到
 * 「类型 + 常量 + 校验器」。否则每个使用点都要同时写
 * `import type {...} from './types'` 与 `import {...} from './lib/frontierUpdates'`，
 * 漏掉类型那半句时 TS 不会报错（值仍然可用），久而久之就分叉成两套口径。
 */
export type { FrontierUpdate, FrontierUpdateDataset }

// ============================================================================
// 常量（客户端、脚本、测试共用；改这里等于改唯一口径）
// ============================================================================

/** 本校验器支持的结构版本。数据集里的 `schemaVersion` 不等于它即拒绝 */
export const FRONTIER_SCHEMA_VERSION = 1

/** 摘要上限（真实字符数，中文按 1 个计）。超过即失败 —— 不截断、不静默容忍 */
export const SUMMARY_MAX_CHARS = 200

/** 标题上限 */
export const TITLE_MAX_CHARS = 80

/** 来源名称上限（超出会把卡片撑破，且来源名本就不该是一句话） */
export const SOURCE_NAME_MAX_CHARS = 40

/** 使用说明上限 */
export const LICENSE_NOTE_MAX_CHARS = 120

/** 内容类型闭集 */
export const FRONTIER_CONTENT_TYPES = ['paper', 'policy', 'report', 'news'] as const

/** 摘要性质闭集：source = 来源原文摘要；editorial = 编辑概述 */
export const FRONTIER_SUMMARY_KINDS = ['source', 'editorial'] as const

/**
 * 允许出现的**顶层**字段。
 * Codex 复审发现：schema 顶层写了 `additionalProperties:false`，但 TS 校验器
 * 只检查了已知字段、没拒绝未知字段 —— 给数据集加个 `fullText` 仍会 exit 0。
 * 这就是「schema 说一套、CLI 做一套」：校验器是客户端与 CI 的单一真值源，
 * 它必须与 schema 同步封死，否则版权边界（不存全文）只在 JSON Schema 里有意义。
 */
export const FRONTIER_DATASET_KEYS = [
  'schemaVersion',
  'edition',
  'generatedAt',
  'items'
] as const

/** 允许出现的条目字段（`additionalProperties: false` 的白名单形态） */
export const FRONTIER_ITEM_KEYS = [
  'id',
  'disciplineCodes',
  'crossDiscipline',
  'title',
  'summary',
  'summaryKind',
  'publishedAt',
  'sourceName',
  'sourceUrl',
  'contentType',
  'licenseNote'
] as const

/**
 * **禁止**出现的条目字段。
 * 版权边界：只存「摘要 + 外链」，不存全文。schema 用 `additionalProperties: false`
 * 已经能拦住任意未知字段，但单独列出是为了给出可执行的错误文案
 * （"禁止存储全文"比"未知字段 content"对编辑更有指导性）。
 */
export const FRONTIER_FORBIDDEN_KEYS = ['content', 'fullText', 'body', 'html', 'markdown'] as const

// ============================================================================
// 结果类型
// ============================================================================

export type FrontierIssueSeverity = 'error' | 'warn'

export interface FrontierIssue {
  severity: FrontierIssueSeverity
  /** 出错位置，如 `items[2].disciplineCodes[0]`；顶层用 `$` */
  path: string
  message: string
}

export interface FrontierValidationResult {
  /** 仅当没有任何 error 时为 true；warn 不影响 */
  ok: boolean
  errorCount: number
  warnCount: number
  issues: FrontierIssue[]
}

// ============================================================================
// 基础判定
// ============================================================================

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 真实字符数：用码点数而不是 `String.length`。
 * 中文两者一致，emoji（代理对）用 `.length` 会算成 2，导致"看起来没超但校验说超"。
 */
function charLength(s: string): number {
  return [...s].length
}

/**
 * 'YYYY-MM-DD' 且**真实存在**。
 * ★ 不能只用正则：`2026-02-31` 能过正则、过 `Date.parse`（会被滚到 3 月 3 日），
 *   于是编辑器填错日期时既不报错、又静默变成另一天。这里用 UTC 反查逐字段比对。
 */
export function isRealDateStr(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** ISO 8601 时间戳（允许带毫秒与时区）；用 `Date.parse` 判可解析即可 */
function isIsoTimestamp(s: unknown): s is string {
  return typeof s === 'string' && s.length >= 10 && !Number.isNaN(Date.parse(s))
}

/** 非空且不超过上限的字符串（先 trim 再判空，纯空白不算内容） */
function isNonEmptyText(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && charLength(v.trim()) <= max
}

// ============================================================================
// 主校验
// ============================================================================

/**
 * 校验一份近期动态数据集。
 *
 * @param input       任意 JSON 解析结果（不需要先 cast）
 * @param allowedCodes 合法专业代码集合（来自 `public/disciplines.json` 的 `code`）
 * @returns 结构化结果；`ok === false` 时调用方**必须**放弃写入/渲染该数据集
 */
export function validateFrontierDataset(
  input: unknown,
  allowedCodes: ReadonlySet<string> | readonly string[]
): FrontierValidationResult {
  const issues: FrontierIssue[] = []
  const codeSet = allowedCodes instanceof Set ? allowedCodes : new Set(allowedCodes)

  const err = (path: string, message: string): void => {
    issues.push({ severity: 'error', path, message })
  }
  const warn = (path: string, message: string): void => {
    issues.push({ severity: 'warn', path, message })
  }

  // ---- 顶层 ----
  if (!isPlainObject(input)) {
    err('$', '数据集必须是 JSON 对象')
    return finish(issues)
  }

  // 顶层字段白名单：与 schema 的 `additionalProperties:false` 对齐。
  // 禁止字段（全文类）优先报，文案更有指导性；再从「未知字段」里排除，避免一键两报。
  for (const k of FRONTIER_FORBIDDEN_KEYS) {
    if (k in input) {
      err(`$.${k}`, `禁止字段 ${k}：数据集顶层只描述批次元信息，不存全文（版权边界）`)
    }
  }
  for (const k of Object.keys(input)) {
    if ((FRONTIER_DATASET_KEYS as readonly string[]).includes(k)) continue
    if ((FRONTIER_FORBIDDEN_KEYS as readonly string[]).includes(k)) continue
    err(`$.${k}`, `未知顶层字段 ${k}（schema v1 不接受额外字段，防止把新结构塞进旧版本）`)
  }

  if (input.schemaVersion !== FRONTIER_SCHEMA_VERSION) {
    // 高版本必须明确拒绝：旧客户端按旧结构读写会抹掉新字段
    err(
      '$.schemaVersion',
      `不支持的结构版本 ${JSON.stringify(input.schemaVersion)}；本版本只接受 ${FRONTIER_SCHEMA_VERSION}`
    )
  }

  if (!isRealDateStr(input.edition)) {
    err('$.edition', `批次发布日必须是真实存在的 'YYYY-MM-DD'，实际为 ${JSON.stringify(input.edition)}`)
  }
  const edition = isRealDateStr(input.edition) ? input.edition : null

  if (!isIsoTimestamp(input.generatedAt)) {
    err('$.generatedAt', `生成时间必须是 ISO 8601 时间戳，实际为 ${JSON.stringify(input.generatedAt)}`)
  }

  if (!Array.isArray(input.items)) {
    err('$.items', 'items 必须是数组')
    return finish(issues)
  }
  if (input.items.length === 0) {
    // 空批次不是错误（可能"这周确实没有可发布内容"），但必须让发布者看见
    warn('$.items', '数据集没有任何条目；发布会产出一个空列表')
  }

  // ---- 逐条 ----
  const seenIds = new Map<string, number>()

  input.items.forEach((raw, i) => {
    const at = `items[${i}]`
    if (!isPlainObject(raw)) {
      err(at, '条目必须是 JSON 对象')
      return
    }

    // 禁用字段优先报（文案更有指导性），再从"未知字段"里排除掉，避免同一个键报两次
    for (const k of FRONTIER_FORBIDDEN_KEYS) {
      if (k in raw) {
        err(
          `${at}.${k}`,
          `禁止字段 ${k}：只存「摘要 + 外链」，不存论文/文章全文（版权边界）`
        )
      }
    }
    for (const k of Object.keys(raw)) {
      if ((FRONTIER_ITEM_KEYS as readonly string[]).includes(k)) continue
      if ((FRONTIER_FORBIDDEN_KEYS as readonly string[]).includes(k)) continue
      err(`${at}.${k}`, `未知字段 ${k}（schema v1 不接受额外字段，防止把新结构塞进旧版本）`)
    }

    // id：全局唯一
    if (!isNonEmptyText(raw.id, 120) || /\s/.test(String(raw.id))) {
      err(`${at}.id`, `id 必须是非空、不含空白的字符串，实际为 ${JSON.stringify(raw.id)}`)
    } else {
      const id = String(raw.id)
      const first = seenIds.get(id)
      if (first === undefined) {
        seenIds.set(id, i)
      } else {
        err(
          `${at}.id`,
          `id 重复（首见于 items[${first}]）：跨学科条目必须复用同一个 id 并挂多个专业代码，不得复制成多条`
        )
      }
    }

    // disciplineCodes：非空数组、去重、都存在
    if (!Array.isArray(raw.disciplineCodes) || raw.disciplineCodes.length === 0) {
      err(`${at}.disciplineCodes`, 'disciplineCodes 必须是至少含 1 个专业代码的数组')
    } else {
      const seen = new Set<string>()
      raw.disciplineCodes.forEach((c, j) => {
        const cp = `${at}.disciplineCodes[${j}]`
        if (typeof c !== 'string' || c.trim() === '') {
          err(cp, `专业代码必须是非空字符串，实际为 ${JSON.stringify(c)}`)
          return
        }
        if (seen.has(c)) {
          err(cp, `专业代码 ${c} 重复出现`)
        }
        seen.add(c)
        if (!codeSet.has(c)) {
          err(cp, `未知专业代码 ${c}（不在 public/disciplines.json 的 code 集合中）`)
        }
      })
    }

    // crossDiscipline：可选布尔；多代码但未标注时只提醒（语义上已跨学科）
    if (raw.crossDiscipline !== undefined && typeof raw.crossDiscipline !== 'boolean') {
      err(`${at}.crossDiscipline`, 'crossDiscipline 若存在必须是布尔值')
    } else if (
      Array.isArray(raw.disciplineCodes) &&
      raw.disciplineCodes.length > 1 &&
      raw.crossDiscipline !== true
    ) {
      warn(`${at}.crossDiscipline`, '挂了多个专业代码但未显式标注 crossDiscipline: true（UI 徽标不会显示）')
    }

    if (!isNonEmptyText(raw.title, TITLE_MAX_CHARS)) {
      err(`${at}.title`, `title 必须非空且不超过 ${TITLE_MAX_CHARS} 个字符`)
    }

    if (!isNonEmptyText(raw.summary, SUMMARY_MAX_CHARS)) {
      err(`${at}.summary`, `summary 必须非空且不超过 ${SUMMARY_MAX_CHARS} 个字符`)
    }

    if (!(FRONTIER_SUMMARY_KINDS as readonly unknown[]).includes(raw.summaryKind)) {
      err(
        `${at}.summaryKind`,
        `summaryKind 必须是 ${FRONTIER_SUMMARY_KINDS.join(' / ')}，实际为 ${JSON.stringify(raw.summaryKind)}`
      )
    }

    // publishedAt：真实日期，且不得晚于批次发布日（"未来新闻"几乎必然是填错）
    if (!isRealDateStr(raw.publishedAt)) {
      err(`${at}.publishedAt`, `发布日期必须是真实存在的 'YYYY-MM-DD'，实际为 ${JSON.stringify(raw.publishedAt)}`)
    } else if (edition && raw.publishedAt > edition) {
      err(`${at}.publishedAt`, `发布日期 ${raw.publishedAt} 晚于批次发布日 ${edition}`)
    }

    if (!isNonEmptyText(raw.sourceName, SOURCE_NAME_MAX_CHARS)) {
      err(`${at}.sourceName`, `sourceName 必须非空且不超过 ${SOURCE_NAME_MAX_CHARS} 个字符`)
    }

    // sourceUrl：只接受 https。远端数据里出现 http 明文即拒绝（内容可被中间人替换）
    if (typeof raw.sourceUrl !== 'string' || !/^https:\/\/[^\s]+$/i.test(raw.sourceUrl)) {
      err(`${at}.sourceUrl`, `sourceUrl 必须是 https:// 开头的完整链接，实际为 ${JSON.stringify(raw.sourceUrl)}`)
    }

    if (!(FRONTIER_CONTENT_TYPES as readonly unknown[]).includes(raw.contentType)) {
      err(
        `${at}.contentType`,
        `contentType 必须是 ${FRONTIER_CONTENT_TYPES.join(' / ')}，实际为 ${JSON.stringify(raw.contentType)}`
      )
    }

    if (raw.licenseNote !== undefined && !isNonEmptyText(raw.licenseNote, LICENSE_NOTE_MAX_CHARS)) {
      err(
        `${at}.licenseNote`,
        `licenseNote 若存在必须非空且不超过 ${LICENSE_NOTE_MAX_CHARS} 个字符（缺失就整个字段不写，不要写空串）`
      )
    }
  })

  return finish(issues)
}

function finish(issues: FrontierIssue[]): FrontierValidationResult {
  const errorCount = issues.filter((x) => x.severity === 'error').length
  const warnCount = issues.length - errorCount
  return { ok: errorCount === 0, errorCount, warnCount, issues }
}

// ============================================================================
// 便于调用方使用的小工具
// ============================================================================

/**
 * 把校验结果格式化成人类可读的多行文本（CLI 与日志共用）。
 * 无问题返回空串，调用方据此决定是否打印。
 */
export function formatFrontierIssues(issues: readonly FrontierIssue[]): string {
  return issues
    .map((x) => `${x.severity === 'error' ? 'ERROR' : 'WARN '} ${x.path}  ${x.message}`)
    .join('\n')
}

/** 判断某条动态是否归属于给定专业（跨学科条目会在多个专业下命中，但仍是同一条） */
export function belongsToDiscipline(item: FrontierUpdate, code: string): boolean {
  return item.disciplineCodes.includes(code)
}

/**
 * 数据集当前的「内容新鲜度」。
 * @param lastSuccessfulUpdateAt 上次成功更新时间（ISO 或 'YYYY-MM-DD'）
 * @param staleAfterDays 超过多少天算陈旧
 * @param now 便于测试注入
 * @returns `stale` 为 true 时界面**必须**显式提示，不得渲染成"最新"
 */
export function computeFreshness(
  lastSuccessfulUpdateAt: string | undefined,
  staleAfterDays: number,
  now: Date = new Date()
): { days: number | null; stale: boolean } {
  if (!lastSuccessfulUpdateAt) return { days: null, stale: true }
  const t = Date.parse(lastSuccessfulUpdateAt)
  if (Number.isNaN(t)) return { days: null, stale: true }
  // 按自然日差算，避免"23:59 与 00:01 只差 2 分钟却跨了一天"这类边界争议
  const dayMs = 24 * 60 * 60 * 1000
  const days = Math.max(0, Math.floor((now.getTime() - t) / dayMs))
  return { days, stale: days > staleAfterDays }
}

/** 类型断言辅助：仅供调用方在 validate 通过后收窄，不做运行期检查 */
export function asFrontierDataset(input: unknown): FrontierUpdateDataset {
  return input as FrontierUpdateDataset
}

// ============================================================================
// 视图派生（纯函数；App / 组件 / 单测共用同一份口径，不各写一套）
// ============================================================================

/**
 * 取某专业可见的动态，按发布日期降序（同日按 `id` 稳定排序）。
 *
 * ★ 跨学科条目在多个专业下都会命中，但**还是同一条**（同一个 `id`、同一份渲染），
 *   不是为每个专业复制一条 —— 这正是 `disciplineCodes: string[]` 的落点。
 * ★ 排序必须给同日条目一个确定次序（按 `id`）：否则 `sort` 的等价类次序
 *   依赖输入顺序，换批次、换专业过滤后同一屏的条目会跳动。
 */
export function pickUpdatesForDiscipline(
  items: readonly FrontierUpdate[],
  code: string
): FrontierUpdate[] {
  return items
    .filter((it) => belongsToDiscipline(it, code))
    .slice()
    .sort((a, b) =>
      a.publishedAt === b.publishedAt
        ? a.id.localeCompare(b.id)
        : b.publishedAt.localeCompare(a.publishedAt)
    )
}

/**
 * 「N 新」= 发布日期**晚于上次查看日**的条目数（Codex 复审 R1：恢复用户拍板口径）。
 *
 * ★ 不是「近 7 天」。上一版用无状态时间窗，看过之后仍显示「N 新」，
 *   其含义与用户拍板的「上次查看时间」不一致 —— 复审判为阻塞。
 * ★ 不是逐条已读标记。每个专业存一个时间戳（ui-prefs.json 的
 *   `frontierLastViewedByCode[code]`），切回动态视图时只写当前专业的键；
 *   条目 publishedAt 的**日期**晚于该专业基线日才算新。调用方负责按专业取值，
 *   本函数保持单值入参（纯函数、不感知存储结构）。
 *
 * @param lastViewedAt ISO 时间戳；null / undefined / 非法 = 从未查看 → 全部算新
 * @param now 便于测试注入；上界排除「晚于今天」的脏日期（校验器允许 ≤ edition，
 *            但 edition 本身可能是未来批次，界面不该把未来条目算成新）
 */
export function countNewSinceViewed(
  items: readonly FrontierUpdate[],
  lastViewedAt: string | null | undefined,
  now: Date = new Date()
): number {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10)
  const from =
    typeof lastViewedAt === 'string' && !Number.isNaN(Date.parse(lastViewedAt))
      ? lastViewedAt.slice(0, 10) // ISO 8601 的日期段，'YYYY-MM-DD...'
      : null
  if (from === null) return items.filter((it) => it.publishedAt <= to).length
  // 严格晚于基线日：同一天发布的条目在「今天看过」后不再算新。
  return items.filter((it) => it.publishedAt > from && it.publishedAt <= to).length
}

/**
 * 超过多少天没有新批次 → 界面必须显式提示陈旧（文档 §十：`staleAfterDays = 14`）。
 * 与「近 7 天算新」是**两个不同的阈值**，不要合并：周更改为双周更时，
 * 「新」的窗口应跟着发布节奏走，而「陈旧」的容忍度取决于读者多久会觉得不可信。
 */
export const FRONTIER_STALE_DAYS = 14

/** 当前专业的最新有效发布日期。用相同格式的本地日期计算自然日差，避免时区漂移。 */
export function disciplineFreshness(items: readonly FrontierUpdate[], today: string) {
  let latest: string | null = null
  for (const { publishedAt } of items) {
    if (publishedAt <= today && (!latest || publishedAt > latest)) latest = publishedAt
  }
  return { latest, ...computeFreshness(latest ?? undefined, FRONTIER_STALE_DAYS, new Date(today)) }
}

/** 折叠头条（44px）的值：常量（方向数）+ 增量（近 N 天新增）。
 * 0 新时只留常量 ——「6 个 · 0 新」是噪声，且会让头条每次多读一段、
 * 在 336px 宽下挤掉标题。
 */
export function formatFrontierRailValue(directionCount: number, recentCount: number): string {
  const base = `${directionCount} 个`
  return recentCount > 0 ? `${base} · ${recentCount} 新` : base
}
