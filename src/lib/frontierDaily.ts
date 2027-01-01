/**
 * 每日前沿动态自动入库的纯函数（无 Node / Electron 依赖，可在测试与脚本中复用）。
 *
 * 自动源只负责“近期动态”元数据（论文标题 + 原文摘要节选 + 原文链接），
 * 不翻译、不补写摘要、不保存全文；稳定“前沿方向”仍由仓库内整理的数据维护。
 */
import type { FrontierUpdate } from '../types'
import {
  isRealDateStr,
  SUMMARY_MAX_CHARS,
  TITLE_MAX_CHARS
} from './frontierUpdates'

export interface ArxivEntry {
  /** 去掉版本号后的稳定 arXiv 标识（可含旧式斜杠分类前缀） */
  arxivId: string
  title: string
  abstract: string
  categories: string[]
  /** YYYY-MM-DD（取 arXiv 的 published UTC 日期） */
  publishedAt: string
}

export interface DailySourceConfig {
  version: number
  provider: string
  endpoint: string
  userAgent: string
  request: {
    timeoutMs: number
    maxAttempts: number
    requestGapMs: number
    pageSize: number
    maxResponseBytes: number
  }
  perDisciplineLimit: number
  retentionDays: number
  maxAgeDays: number
  disciplines: Record<string, { enabled: boolean; query: string; note?: string }>
}

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…'
}

/** 单遍解码 XML 实体，避免 `&amp;lt;` 被重复解码为 `<`。 */
export function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X'
      const cp = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return whole
      try {
        return String.fromCodePoint(cp)
      } catch {
        return whole
      }
    }
    return XML_ENTITIES[body] ?? whole
  })
}

function cleanText(raw: string): string {
  const cdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  return decodeXmlEntities(cdata.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function tagText(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return m ? cleanText(m[1]) : ''
}

/** 将 arXiv 的 abs 链接/标识规范为去掉 vN 的稳定 base id。 */
export function normalizeArxivId(raw: string): string | null {
  let value = raw.trim()
  const abs = value.match(/arxiv\.org\/abs\/([^\s?#]+)\/?$/i)
  if (abs) value = abs[1]
  value = value.replace(/[?#].*$/, '').replace(/\/+$/, '')
  value = value.replace(/v\d+$/i, '')
  if (!value || value.length > 80 || !/^[A-Za-z0-9._/-]+$/.test(value)) return null
  return value
}

/** 解析 arXiv Atom 响应中的 entry；无效或字段不全的单条会被跳过。 */
export function parseArxivAtom(xml: string): ArxivEntry[] {
  if (!/<feed\b/i.test(xml)) throw new Error('响应不是有效的 Atom feed')
  const out: ArxivEntry[] = []
  for (const m of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const block = m[1]
    const arxivId = normalizeArxivId(tagText(block, 'id'))
    const title = tagText(block, 'title')
    const abstract = tagText(block, 'summary')
    const publishedRaw = tagText(block, 'published')
    const publishedAt = publishedRaw.slice(0, 10)
    if (!arxivId || !title || !abstract || !isRealDateStr(publishedAt)) continue
    const categories = [...new Set(
      [...block.matchAll(/<category\b[^>]*\bterm="([^"]+)"/gi)].map((x) => decodeXmlEntities(x[1]).trim()).filter(Boolean)
    )]
    out.push({ arxivId, title, abstract, categories, publishedAt })
  }
  return out
}

/** 按 Unicode 码点截断到上限；发生截断时用省略号占最后一位。 */
export function fitText(raw: string, maxChars: number): string {
  const chars = [...raw.trim()]
  if (maxChars <= 0) return ''
  if (chars.length <= maxChars) return chars.join('')
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`
}

/** 按天计算的日历日差（to - from）；任一不是真实日期时返回 null。 */
export function calendarDaysBetween(from: string, to: string): number | null {
  if (!isRealDateStr(from) || !isRealDateStr(to)) return null
  const [fy, fm, fd] = from.split('-').map(Number)
  const [ty, tm, td] = to.split('-').map(Number)
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
}

/** 某一时刻在指定时区的日历日 YYYY-MM-DD（默认与用户主要时区 Asia/Shanghai 对齐）。 */
export function editionDateInTimeZone(now: Date, timeZone = 'Asia/Shanghai'): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now)
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  const value = `${get('year')}-${get('month')}-${get('day')}`
  if (!isRealDateStr(value)) throw new Error('无法计算批次日期')
  return value
}

function isEligibleForIngest(entry: ArxivEntry, edition: string, maxAgeDays: number): boolean {
  const age = calendarDaysBetween(entry.publishedAt, edition)
  return age !== null && age >= 0 && age <= maxAgeDays
}

function updateFromEntry(entry: ArxivEntry, disciplineCodes: string[]): FrontierUpdate {
  const codes = [...new Set(disciplineCodes)].sort()
  return {
    id: `arxiv-${entry.arxivId.replace(/\//g, '-')}`,
    disciplineCodes: codes,
    crossDiscipline: codes.length > 1,
    title: fitText(entry.title, TITLE_MAX_CHARS),
    summary: fitText(entry.abstract, SUMMARY_MAX_CHARS),
    summaryKind: 'source',
    publishedAt: entry.publishedAt,
    sourceName: 'arXiv',
    sourceUrl: `https://arxiv.org/abs/${entry.arxivId}`,
    contentType: 'paper',
    licenseNote: 'arXiv 元数据节选，原文版权归原作者'
  }
}

export interface ArxivSelectionOptions {
  allowedCodes: readonly string[]
  perDisciplineLimit: number
  edition: string
  maxAgeDays: number
}

/**
 * 每个专业各自取最新 N 条（同一论文在不同专业查询中只保留一份，合并 disciplineCodes）。
 * 只输出实际被某个专业选中的专业代码，避免一条论文凭“未被选中”的查询结果挂上多余专业。
 */
export function selectArxivUpdates(
  entriesByCode: Readonly<Record<string, readonly ArxivEntry[]>>,
  options: ArxivSelectionOptions
): FrontierUpdate[] {
  const allowed = new Set(options.allowedCodes)
  const selected = new Map<string, { entry: ArxivEntry; codes: Set<string> }>()
  const limit = Math.max(0, Math.floor(options.perDisciplineLimit))
  if (limit === 0) return []

  for (const [code, entries] of Object.entries(entriesByCode)) {
    if (!allowed.has(code)) continue
    // arXiv 的 sortBy=submittedDate 顺序本身就是“最新提交优先”。同一天内的多条论文
    // 必须保持 API 返回顺序；若按 arxivId 再排序，会变成取当天编号最小（更早提交）
    // 的几篇，反而漏掉最新的论文。因此同日比较稳定保留原始下标。
    const sorted = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => isEligibleForIngest(entry, options.edition, options.maxAgeDays))
      .sort((a, b) =>
        a.entry.publishedAt === b.entry.publishedAt
          ? a.index - b.index
          : b.entry.publishedAt.localeCompare(a.entry.publishedAt)
      )
      .map(({ entry }) => entry)
    const perCode = new Map<string, ArxivEntry>()
    for (const entry of sorted) {
      if (perCode.has(entry.arxivId)) continue
      perCode.set(entry.arxivId, entry)
      if (perCode.size >= limit) break
    }
    for (const [arxivId, entry] of perCode) {
      const existing = selected.get(arxivId)
      if (existing) existing.codes.add(code)
      else selected.set(arxivId, { entry, codes: new Set([code]) })
    }
  }

  return [...selected.values()]
    .map(({ entry, codes }) => updateFromEntry(entry, [...codes]))
    .sort((a, b) =>
      a.publishedAt === b.publishedAt
        ? a.id.localeCompare(b.id)
        : b.publishedAt.localeCompare(a.publishedAt)
    )
}

export interface RollingMergeOptions {
  edition: string
  retentionDays: number
  /** 仅包含确实发起请求且所有来源均失败的专业。 */
  failedCodes?: ReadonlySet<string>
}

export interface RollingMergeResult {
  items: FrontierUpdate[]
  /** incoming 中此前批次从未出现过的 id（用于“无新内容不发布新批次”） */
  addedIds: string[]
  droppedIds: string[]
}

/** 合并上一批次仍在保留窗口内的条目与本次抓取结果；重复 id 以本次元数据为准。 */
export function mergeRollingUpdates(
  previousItems: readonly FrontierUpdate[],
  incomingItems: readonly FrontierUpdate[],
  options: RollingMergeOptions
): RollingMergeResult {
  const previousById = new Map(previousItems.map((it) => [it.id, it]))
  const merged = new Map<string, FrontierUpdate>()
  const droppedIds: string[] = []

  for (const item of previousItems) {
    const age = calendarDaysBetween(item.publishedAt, options.edition)
    if (age !== null && age >= 0 && age <= options.retentionDays) {
      merged.set(item.id, item)
      continue
    }
    // 正常过期的跨专业条目仅保留断供专业的归属。原发布日期不变，让客户端提示陈旧。
    const retained = item.disciplineCodes.filter(code => options.failedCodes?.has(code))
    if (age !== null && age > options.retentionDays && retained.length > 0) {
      merged.set(item.id, { ...item, disciplineCodes: retained, crossDiscipline: retained.length > 1 })
    } else droppedIds.push(item.id)
  }

  const addedIds: string[] = []
  const seenIncoming = new Set<string>()
  for (const item of incomingItems) {
    if (!previousById.has(item.id) && !seenIncoming.has(item.id)) addedIds.push(item.id)
    seenIncoming.add(item.id)
    const retained = merged.get(item.id)?.disciplineCodes.filter(
      code => options.failedCodes?.has(code) && !item.disciplineCodes.includes(code)
    )
    merged.set(item.id, retained?.length
      ? { ...item, disciplineCodes: [...item.disciplineCodes, ...retained], crossDiscipline: true }
      : item)
  }

  const items = [...merged.values()].sort((a, b) =>
    a.publishedAt === b.publishedAt
      ? a.id.localeCompare(b.id)
      : b.publishedAt.localeCompare(a.publishedAt)
  )
  return { items, addedIds, droppedIds }
}
