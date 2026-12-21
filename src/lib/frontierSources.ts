/**
 * 多数据源前沿动态：源配置校验、OpenAlex/Crossref 元数据解析、查询构造与统一选稿。
 *
 * 纯函数模块（无 Node / Electron 依赖），供 GitHub Actions 脚本与单元测试共用。
 * 只保存标题、摘要节选、发布日期与外链，不下载全文、不编造摘要。
 */
import type { FrontierUpdate } from '../types'
import {
  calendarDaysBetween,
  decodeXmlEntities,
  fitText,
  parseArxivAtom,
  type ArxivEntry
} from './frontierDaily'
import {
  isRealDateStr,
  LICENSE_NOTE_MAX_CHARS,
  SOURCE_NAME_MAX_CHARS,
  SUMMARY_MAX_CHARS,
  TITLE_MAX_CHARS
} from './frontierUpdates'

export const FRONTIER_PROVIDERS = ['arxiv', 'openalex', 'crossref', 'pubmed', 'semantic', 'ieee'] as const
export type FrontierProvider = (typeof FRONTIER_PROVIDERS)[number]

export interface FrontierSourceRequestConfig {
  timeoutMs: number
  maxAttempts: number
  requestGapMs: number
  pageSize: number
  maxResponseBytes: number
}

export interface FrontierSourceConfig {
  provider: FrontierProvider
  endpoint: string
  request: FrontierSourceRequestConfig
  perDisciplineLimit: number
  sourceName?: string
  licenseNote?: string
  note?: string
}

export interface FrontierDisciplineSourceConfig {
  enabled: boolean
  query: string
  /** 本地标题关键词过滤（Crossref 等模糊检索源用来压掉无关结果） */
  include?: string[]
  note?: string
}

export interface FrontierSourcesConfigV2 {
  version: 2
  userAgent: string
  retentionDays: number
  maxAgeDays: number
  sources: Record<string, FrontierSourceConfig>
  disciplines: Record<string, { note?: string; sources: Record<string, FrontierDisciplineSourceConfig> }>
}

export interface FrontierValidation {
  ok: boolean
  errors: string[]
}

/** 统一后的元数据条目（与 provider 无关）；摘要为来源给出的原文摘要。 */
export interface FrontierEntry {
  provider: FrontierProvider
  /** DOI（规范化小写）或 provider 内部的稳定 ID */
  doi: string | null
  externalId: string
  title: string
  abstract: string
  publishedAt: string
  url: string
}

const PROVIDER_SOURCE_NAME: Record<FrontierProvider, string> = {
  arxiv: 'arXiv',
  openalex: 'OpenAlex',
  crossref: 'Crossref',
  pubmed: 'PubMed',
  semantic: 'Semantic Scholar',
  ieee: 'IEEE Xplore'
}

const PROVIDER_LICENSE_NOTE: Record<FrontierProvider, string> = {
  arxiv: 'arXiv 元数据节选，原文版权归原作者',
  openalex: 'OpenAlex 元数据与原文摘要节选，原文版权归原作者',
  crossref: 'Crossref 元数据与原文摘要节选，原文版权归原作者',
  pubmed: 'PubMed 元数据与原文摘要节选，原文版权归原作者',
  semantic: 'Semantic Scholar 元数据与原文摘要节选，原文版权归原作者',
  ieee: 'IEEE Xplore 元数据与原文摘要节选，原文版权归原作者'
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function cleanText(raw: unknown): string {
  return decodeXmlEntities(String(raw ?? '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

function isHttpsUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/[^\s]+$/i.test(value)
}

/** 校验 v2 多源配置；失败时返回所有错误，便于 CI 直接打印。 */
export function validateFrontierSourcesConfig(config: unknown, allowedCodes: readonly string[]): FrontierValidation {
  const errors: string[] = []
  if (!isPlainObject(config)) return { ok: false, errors: ['配置必须是 JSON 对象'] }
  if (config.version !== 2) errors.push('配置 version 必须为 2')
  if (!nonEmptyText(config.userAgent)) errors.push('配置 userAgent 不能为空')
  if (!numberIn(config.retentionDays, 1, 365)) errors.push('retentionDays 必须是 1–365 的数字')
  if (!numberIn(config.maxAgeDays, 1, 365)) errors.push('maxAgeDays 必须是 1–365 的数字')
  if (numberIn(config.maxAgeDays, 1, 365) && numberIn(config.retentionDays, 1, 365) && config.maxAgeDays > config.retentionDays) {
    errors.push('maxAgeDays 不能大于 retentionDays')
  }
  if (!isPlainObject(config.sources) || Object.keys(config.sources).length === 0) {
    errors.push('配置 sources 必须是非空对象')
  }
  const sources = isPlainObject(config.sources) ? config.sources : {}
  const sourceIds = Object.keys(sources)
  for (const sourceId of sourceIds) {
    const raw = sources[sourceId]
    if (!isPlainObject(raw)) {
      errors.push(`sources.${sourceId} 必须是对象`)
      continue
    }
    if (!FRONTIER_PROVIDERS.includes(raw.provider as FrontierProvider)) {
      errors.push(`sources.${sourceId}.provider 必须是 ${FRONTIER_PROVIDERS.join('/')} 之一`)
    }
    try {
      const endpoint = new URL(String(raw.endpoint ?? ''))
      if (endpoint.protocol !== 'https:') errors.push(`sources.${sourceId}.endpoint 必须使用 HTTPS`)
    } catch {
      errors.push(`sources.${sourceId}.endpoint 不是有效 URL`)
    }
    const req = raw.request
    if (!isPlainObject(req)) {
      errors.push(`sources.${sourceId}.request 必须是对象`)
    } else {
      if (!numberIn(req.timeoutMs, 1000, 120000)) errors.push(`sources.${sourceId}.request.timeoutMs 必须是 1000–120000 的数字`)
      if (!numberIn(req.maxAttempts, 1, 5)) errors.push(`sources.${sourceId}.request.maxAttempts 必须是 1–5 的数字`)
      if (!numberIn(req.requestGapMs, 0, 60000)) errors.push(`sources.${sourceId}.request.requestGapMs 必须是 0–60000 的数字`)
      if (!numberIn(req.pageSize, 1, 200)) errors.push(`sources.${sourceId}.request.pageSize 必须是 1–200 的数字`)
      if (!numberIn(req.maxResponseBytes, 1024, 20 * 1024 * 1024)) errors.push(`sources.${sourceId}.request.maxResponseBytes 超出范围`)
      if (raw.provider === 'arxiv' && numberIn(req.requestGapMs, 0, 60000) && req.requestGapMs < 3000) {
        errors.push(`sources.${sourceId}.request.requestGapMs 不低于 3000（arXiv API 礼仪要求）`)
      }
      if (numberIn(raw.perDisciplineLimit, 1, 20) && numberIn(req.pageSize, 1, 200) && raw.perDisciplineLimit > req.pageSize) {
        errors.push(`sources.${sourceId}.perDisciplineLimit 不能大于 request.pageSize`)
      }
    }
    if (!numberIn(raw.perDisciplineLimit, 1, 20)) errors.push(`sources.${sourceId}.perDisciplineLimit 必须是 1–20 的数字`)
    if (raw.sourceName !== undefined && (!nonEmptyText(raw.sourceName) || [...raw.sourceName.trim()].length > SOURCE_NAME_MAX_CHARS)) {
      errors.push(`sources.${sourceId}.sourceName 非法`)
    }
    if (raw.licenseNote !== undefined && (!nonEmptyText(raw.licenseNote) || [...raw.licenseNote.trim()].length > LICENSE_NOTE_MAX_CHARS)) {
      errors.push(`sources.${sourceId}.licenseNote 非法`)
    }
  }

  if (!isPlainObject(config.disciplines)) {
    errors.push('配置 disciplines 必须是对象')
    return { ok: errors.length === 0, errors }
  }
  const disciplines = config.disciplines
  for (const code of Object.keys(disciplines)) {
    if (!allowedCodes.includes(code)) errors.push(`配置含未知专业代码 ${code}`)
  }
  for (const code of allowedCodes) {
    if (!(code in disciplines)) errors.push(`配置缺少专业 ${code}`)
  }
  let enabledPairs = 0
  const enabledSources = new Set<string>()
  for (const [code, rawDiscipline] of Object.entries(disciplines)) {
    if (!isPlainObject(rawDiscipline)) {
      errors.push(`disciplines.${code} 必须是对象`)
      continue
    }
    if (!isPlainObject(rawDiscipline.sources)) {
      errors.push(`disciplines.${code}.sources 必须是对象`)
      continue
    }
    for (const [sourceId, rawSource] of Object.entries(rawDiscipline.sources)) {
      const def = sources[sourceId]
      if (!def) {
        errors.push(`disciplines.${code}.sources.${sourceId} 引用了未定义的来源`)
        continue
      }
      if (!isPlainObject(rawSource)) {
        errors.push(`disciplines.${code}.sources.${sourceId} 必须是对象`)
        continue
      }
      if (typeof rawSource.enabled !== 'boolean') {
        errors.push(`disciplines.${code}.sources.${sourceId}.enabled 必须是布尔值`)
        continue
      }
      if (rawSource.enabled) {
        enabledPairs += 1
        enabledSources.add(sourceId)
        if (!nonEmptyText(rawSource.query)) errors.push(`disciplines.${code}.sources.${sourceId}.query 不能为空`)
        if ((def as Record<string, unknown>).provider === 'crossref' && (!Array.isArray(rawSource.include) || rawSource.include.length === 0 || rawSource.include.some((x) => !nonEmptyText(x)))) {
          errors.push(`disciplines.${code}.sources.${sourceId}.include 必须是非空字符串数组（用于过滤 Crossref 模糊检索噪声）`)
        }
        if (rawSource.include !== undefined && (!Array.isArray(rawSource.include) || rawSource.include.some((x) => !nonEmptyText(x)))) {
          errors.push(`disciplines.${code}.sources.${sourceId}.include 必须是非空字符串数组`)
        }
      } else if (rawSource.note !== undefined && !nonEmptyText(rawSource.note)) {
        errors.push(`disciplines.${code}.sources.${sourceId}.note 非法`)
      }
    }
  }
  if (enabledPairs === 0) errors.push('没有任何启用的专业数据源')
  for (const sourceId of sourceIds) {
    if (!enabledSources.has(sourceId)) errors.push(`sources.${sourceId} 未在任何专业启用`)
  }
  return { ok: errors.length === 0, errors }
}

function normalizeDoi(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let value = raw.trim()
  value = value.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
  if (!/^10\.\d{4,9}\/\S+$/i.test(value)) return null
  return value.toLowerCase()
}

/** 规范化摘要中的倒排索引（OpenAlex abstract_inverted_index）。 */
export function abstractFromInvertedIndex(index: unknown): string {
  if (!isPlainObject(index)) return ''
  const positions = new Map<number, string>()
  let max = -1
  let count = 0
  for (const [word, rawPositions] of Object.entries(index)) {
    if (!Array.isArray(rawPositions)) continue
    for (const p of rawPositions) {
      if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > 5000) continue
      positions.set(p, word)
      if (p > max) max = p
      count += 1
      if (count > 12000) return ''
    }
  }
  if (max < 0) return ''
  const words: string[] = new Array(max + 1).fill('')
  for (const [p, word] of positions) words[p] = word
  return cleanText(words.filter(Boolean).join(' '))
}

/** 解析 OpenAlex works JSON。 */
export function parseOpenAlexWorks(payload: unknown): FrontierEntry[] {
  const data = typeof payload === 'string' ? JSON.parse(payload) as unknown : payload
  if (!isPlainObject(data) || !Array.isArray(data.results)) {
    throw new Error('响应不是有效的 OpenAlex works JSON')
  }
  const entries: FrontierEntry[] = []
  for (const raw of data.results) {
    if (!isPlainObject(raw)) continue
    const title = cleanText(raw.title ?? raw.display_name)
    const abstract = abstractFromInvertedIndex(raw.abstract_inverted_index)
    const publishedAt = raw.publication_date
    if (!title || !abstract || !isRealDateStr(publishedAt)) continue
    const doi = normalizeDoi(raw.doi)
    let url: string | null = null
    if (doi) url = `https://doi.org/${doi}`
    else if (isHttpsUrl(raw.id)) url = raw.id
    else {
      const primary = isPlainObject(raw.primary_location) ? raw.primary_location : null
      if (primary && isHttpsUrl(primary.landing_page_url)) url = primary.landing_page_url
    }
    if (!url) continue
    const openAlexId = typeof raw.id === 'string' ? raw.id.replace(/^https?:\/\/openalex\.org\//i, '').replace(/[^A-Za-z0-9._-]/g, '') : ''
    const externalId = doi ?? (openAlexId || `item-${publishedAt}`)
    entries.push({ provider: 'openalex', doi, externalId, title, abstract, publishedAt, url })
  }
  return entries
}

function crossrefPublishedAt(raw: Record<string, unknown>): string | null {
  for (const key of ['published-online', 'published', 'published-print', 'issued']) {
    const block = raw[key]
    if (!isPlainObject(block) || !Array.isArray(block['date-parts'])) continue
    const parts = block['date-parts'][0]
    if (!Array.isArray(parts) || parts.length < 3) continue
    const [y, m, d] = parts.map(Number)
    if (![y, m, d].every(Number.isInteger)) continue
    const value = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    if (isRealDateStr(value)) return value
  }
  return null
}

/** 解析 Crossref works JSON。 */
export function parseCrossrefWorks(payload: unknown): FrontierEntry[] {
  const data = typeof payload === 'string' ? JSON.parse(payload) as unknown : payload
  const message = isPlainObject(data) && isPlainObject(data.message) ? data.message : null
  if (!message || !Array.isArray(message.items)) {
    throw new Error('响应不是有效的 Crossref works JSON')
  }
  const entries: FrontierEntry[] = []
  for (const raw of message.items) {
    if (!isPlainObject(raw)) continue
    const doi = normalizeDoi(raw.DOI)
    if (!doi) continue
    const rawTitle = Array.isArray(raw.title) ? raw.title.find((x) => typeof x === 'string') : raw.title
    const title = cleanText(rawTitle)
    const abstract = cleanText(raw.abstract)
    const publishedAt = crossrefPublishedAt(raw)
    if (!title || !abstract || !publishedAt) continue
    const url = isHttpsUrl(raw.URL) ? raw.URL : `https://doi.org/${doi}`
    entries.push({ provider: 'crossref', doi, externalId: doi, title, abstract, publishedAt, url })
  }
  return entries
}

/** 把既有 arXiv Atom 解析结果适配为统一的 FrontierEntry。 */
export function frontierEntriesFromArxiv(entries: readonly ArxivEntry[]): FrontierEntry[] {
  return entries.map((e) => ({
    provider: 'arxiv' as const,
    doi: null,
    externalId: e.arxivId,
    title: e.title,
    abstract: e.abstract,
    publishedAt: e.publishedAt,
    url: `https://arxiv.org/abs/${e.arxivId}`
  }))
}

/** 解析 PubMed esearch JSON，只取数字 PMID；格式不对直接报错，由脚本跳过该来源。 */
export function parsePubMedSearchIds(payload: unknown): string[] {
  const data = typeof payload === 'string' ? JSON.parse(payload) as unknown : payload
  const result = isPlainObject(data) && isPlainObject(data.esearchresult) ? data.esearchresult : null
  if (!result || !Array.isArray(result.idlist)) {
    throw new Error('响应不是有效的 PubMed esearch JSON')
  }
  return result.idlist.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id))
}

/** 由 PubMed esearch 的 PMID 列表拼接 efetch XML 地址（端点配置为 eutils 目录）。 */
export function buildPubMedFetchUrl(endpoint: string, ids: readonly string[]): string {
  const valid = ids.filter((id) => /^\d+$/.test(id))
  if (valid.length === 0) throw new Error('PubMed efetch 至少需要一个 PMID')
  const url = new URL(endpoint)
  if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`
  const fetchUrl = new URL('efetch.fcgi', url)
  fetchUrl.searchParams.set('db', 'pubmed')
  fetchUrl.searchParams.set('id', valid.join(','))
  fetchUrl.searchParams.set('retmode', 'xml')
  return fetchUrl.toString()
}

const EN_MONTH: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
}

function isoDate(y: number, m: number, d: number): string | null {
  if (![y, m, d].every(Number.isInteger)) return null
  const value = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return isRealDateStr(value) ? value : null
}

function pubMedDate(raw: Record<string, unknown> | string): string | null {
  const block = typeof raw === 'string' ? raw : String(raw.rawDate ?? '')
  const year = block.match(/<Year[^>]*>(\d{4})<\/Year>/i)
  const month = block.match(/<Month[^>]*>([A-Za-z0-9]+)<\/Month>/i)
  const day = block.match(/<Day[^>]*>(\d{1,2})<\/Day>/i)
  if (!year || !month || !day) return null
  const m = /^\d+$/.test(month[1]) ? Number(month[1]) : EN_MONTH[month[1].slice(0, 3).toLowerCase()]
  return isoDate(Number(year[1]), m, Number(day[1]))
}

/** 解析 PubMed efetch XML（PubmedArticleSet）。无摘要、无完整发布日期的记录不入库。 */
export function parsePubMedArticles(xml: string): FrontierEntry[] {
  if (!/<PubmedArticleSet|<PubmedArticle\b/i.test(xml)) {
    throw new Error('响应不是有效的 PubMed efetch XML')
  }
  const entries: FrontierEntry[] = []
  const blocks = xml.match(/<PubmedArticle\b[\s\S]*?<\/PubmedArticle>/gi) ?? []
  for (const block of blocks) {
    const pmidMatch = block.match(/<PMID[^>]*>(\d+)<\/PMID>/i)
    const titleMatch = block.match(/<ArticleTitle[^>]*>([\s\S]*?)<\/ArticleTitle>/i)
    const title = cleanText(titleMatch?.[1] ?? '')
    const abstractParts = [...block.matchAll(/<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/gi)]
      .map((m) => cleanText(m[1]))
      .filter(Boolean)
    const abstract = abstractParts.join(' ').trim()
    if (!pmidMatch || !title || !abstract) continue

    let publishedAt: string | null = null
    const articleDate = block.match(/<ArticleDate\b[^>]*>([\s\S]*?)<\/ArticleDate>/i)
    if (articleDate) publishedAt = pubMedDate(articleDate[0])
    if (!publishedAt) {
      const journalDate = block.match(/<JournalIssue\b[^>]*>[\s\S]*?<PubDate\b[^>]*>([\s\S]*?)<\/PubDate>/i)
      if (journalDate) publishedAt = pubMedDate(journalDate[1])
    }
    if (!publishedAt) continue

    let doi: string | null = null
    for (const m of block.matchAll(/<(?:ArticleId|ELocationID)\b([^>]*)>([^<]+)<\/(?:ArticleId|ELocationID)>/gi)) {
      if (/\b(?:IdType|EIdType)\s*=\s*["']doi["']/i.test(m[1])) {
        doi = normalizeDoi(m[2])
        if (doi) break
      }
    }
    const pmid = pmidMatch[1]
    const url = doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
    entries.push({ provider: 'pubmed', doi, externalId: pmid, title, abstract, publishedAt, url })
  }
  return entries
}

/** 解析 Semantic Scholar Graph API paper/search JSON。 */
export function parseSemanticScholarPapers(payload: unknown): FrontierEntry[] {
  const data = typeof payload === 'string' ? JSON.parse(payload) as unknown : payload
  if (!isPlainObject(data) || !Array.isArray(data.data)) {
    throw new Error('响应不是有效的 Semantic Scholar JSON')
  }
  const entries: FrontierEntry[] = []
  for (const raw of data.data) {
    if (!isPlainObject(raw)) continue
    const title = cleanText(raw.title)
    const abstract = cleanText(raw.abstract)
    const publishedAt = raw.publicationDate
    if (!title || !abstract || !isRealDateStr(publishedAt)) continue
    const ids = isPlainObject(raw.externalIds) ? raw.externalIds : null
    const doi = normalizeDoi(ids?.DOI)
    const paperId = typeof raw.paperId === 'string' ? raw.paperId : ''
    let url: string | null = null
    if (doi) url = `https://doi.org/${doi}`
    else if (isHttpsUrl(raw.url)) url = raw.url
    else if (paperId) url = `https://www.semanticscholar.org/paper/${encodeURIComponent(paperId)}`
    if (!url) continue
    entries.push({
      provider: 'semantic',
      doi,
      externalId: doi ?? (paperId || `item-${publishedAt}`),
      title,
      abstract,
      publishedAt,
      url
    })
  }
  return entries
}

function ieeePublishedAt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const dayFirst = text.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/)
  if (dayFirst) return isoDate(Number(dayFirst[3]), EN_MONTH[dayFirst[2].slice(0, 3).toLowerCase()], Number(dayFirst[1]))
  const monthFirst = text.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/)
  if (monthFirst) return isoDate(Number(monthFirst[3]), EN_MONTH[monthFirst[1].slice(0, 3).toLowerCase()], Number(monthFirst[2]))
  return null
}

/** 解析 IEEE Xplore Metadata API 返回的 articles。 */
export function parseIeeeArticles(payload: unknown): FrontierEntry[] {
  const data = typeof payload === 'string' ? JSON.parse(payload) as unknown : payload
  if (!isPlainObject(data) || !Array.isArray(data.articles)) {
    throw new Error('响应不是有效的 IEEE Xplore JSON')
  }
  const entries: FrontierEntry[] = []
  for (const raw of data.articles) {
    if (!isPlainObject(raw)) continue
    const title = cleanText(raw.title ?? raw.article_title)
    const abstract = cleanText(raw.abstract)
    const publishedAt = ieeePublishedAt(raw.publication_date ?? raw.publicationDate)
    if (!title || !abstract || !publishedAt) continue
    const doi = normalizeDoi(raw.doi)
    const articleNumber = raw.article_number ?? raw.articleNumber
    const id = typeof articleNumber === 'string' || typeof articleNumber === 'number' ? String(articleNumber) : ''
    let url: string | null = null
    if (doi) url = `https://doi.org/${doi}`
    else if (isHttpsUrl(raw.doi_url)) url = raw.doi_url
    else if (isHttpsUrl(raw.html_url)) url = raw.html_url
    else if (id) url = `https://ieeexplore.ieee.org/document/${id}`
    if (!url) continue
    entries.push({
      provider: 'ieee',
      doi,
      externalId: doi ?? (id || `item-${publishedAt}`),
      title,
      abstract,
      publishedAt,
      url
    })
  }
  return entries
}

/** 从数据源原始响应文本解析条目。 */
export function parseFrontierSourceResponse(provider: FrontierProvider, text: string): FrontierEntry[] {
  if (provider === 'arxiv') return frontierEntriesFromArxiv(parseArxivAtom(text))
  if (provider === 'openalex') return parseOpenAlexWorks(text)
  if (provider === 'crossref') return parseCrossrefWorks(text)
  if (provider === 'semantic') return parseSemanticScholarPapers(text)
  if (provider === 'ieee') return parseIeeeArticles(text)
  return parsePubMedArticles(text)
}

/** 标题关键词过滤（不区分大小写）；include 为空时全部保留。 */
export function matchesIncludeTitle(title: string, include: readonly string[] | undefined): boolean {
  if (!include || include.length === 0) return true
  const lower = title.toLowerCase()
  return include.some((term) => lower.includes(term.trim().toLowerCase()))
}

export function filterEntriesByInclude(entries: readonly FrontierEntry[], include: readonly string[] | undefined): FrontierEntry[] {
  if (!include || include.length === 0) return [...entries]
  return entries.filter((e) => matchesIncludeTitle(e.title, include))
}

export interface FrontierSourceUrlOptions {
  edition: string
  maxAgeDays: number
  pageSize: number
  /** 仅用于 IEEE Xplore Meta API；必须来自环境变量，绝不写入配置。 */
  apiKey?: string
}

function subtractDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() - Math.max(0, Math.floor(days)))
  return dt.toISOString().slice(0, 10)
}

/** 为三个 provider 构造每日更新查询 URL（所有时间窗截至 edition 当日）。 */
export function buildFrontierSourceUrl(
  provider: FrontierProvider,
  endpoint: string,
  query: string,
  options: FrontierSourceUrlOptions
): string {
  if (!isRealDateStr(options.edition)) throw new Error('edition 必须是真实日期 YYYY-MM-DD')
  const url = new URL(endpoint)
  const fromDate = subtractDays(options.edition, options.maxAgeDays)
  if (provider === 'arxiv') {
    url.searchParams.set('search_query', query)
    url.searchParams.set('start', '0')
    url.searchParams.set('max_results', String(options.pageSize))
    url.searchParams.set('sortBy', 'submittedDate')
    url.searchParams.set('sortOrder', 'descending')
    return url.toString()
  }
  if (provider === 'pubmed') {
    if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`
    const searchUrl = new URL('esearch.fcgi', url)
    searchUrl.searchParams.set('db', 'pubmed')
    searchUrl.searchParams.set('term', query)
    searchUrl.searchParams.set('retmax', String(options.pageSize))
    searchUrl.searchParams.set('retmode', 'json')
    searchUrl.searchParams.set('sort', 'pub_date')
    searchUrl.searchParams.set('datetype', 'pdat')
    searchUrl.searchParams.set('mindate', fromDate.replace(/-/g, '/'))
    searchUrl.searchParams.set('maxdate', options.edition.replace(/-/g, '/'))
    return searchUrl.toString()
  }
  if (provider === 'semantic') {
    url.searchParams.set('query', query)
    url.searchParams.set('limit', String(options.pageSize))
    url.searchParams.set('fields', 'paperId,title,abstract,publicationDate,externalIds,url')
    url.searchParams.set('year', `${fromDate.slice(0, 4)}-${options.edition.slice(0, 4)}`)
    return url.toString()
  }
  if (provider === 'ieee') {
    if (typeof options.apiKey !== 'string' || options.apiKey.trim() === '') {
      throw new Error('IEEE Xplore 来源需要 IEEE_API_KEY 环境变量')
    }
    url.searchParams.set('apikey', options.apiKey.trim())
    url.searchParams.set('querytext', query)
    url.searchParams.set('start_record', '1')
    url.searchParams.set('max_records', String(options.pageSize))
    url.searchParams.set('sort_field', 'publication_date')
    url.searchParams.set('sort_order', 'desc')
    url.searchParams.set('start_year', fromDate.slice(0, 4))
    url.searchParams.set('end_year', options.edition.slice(0, 4))
    return url.toString()
  }
  if (provider === 'openalex') {
    const filter = [
      query,
      'type:article',
      'primary_location.source.type:journal',
      'has_abstract:true',
      'is_retracted:false',
      `from_publication_date:${fromDate}`,
      `to_publication_date:${options.edition}`
    ].join(',')
    url.searchParams.set('filter', filter)
    url.searchParams.set('sort', 'publication_date:desc')
    url.searchParams.set('per-page', String(options.pageSize))
    url.searchParams.set('select', 'id,doi,title,display_name,publication_date,abstract_inverted_index,primary_location')
    return url.toString()
  }
  url.searchParams.set('query.title', query)
  url.searchParams.set('filter', `from-pub-date:${fromDate},until-pub-date:${options.edition},type:journal-article,has-abstract:true`)
  url.searchParams.set('sort', 'published')
  url.searchParams.set('order', 'desc')
  url.searchParams.set('rows', String(options.pageSize))
  url.searchParams.set('select', 'DOI,title,abstract,published-online,published-print,published,issued,URL')
  return url.toString()
}

export interface FrontierSourceSelection {
  sourceId: string
  provider: FrontierProvider
  perDisciplineLimit: number
  entriesByCode: Readonly<Record<string, readonly FrontierEntry[]>>
}

export interface FrontierSelectionOptions {
  allowedCodes: readonly string[]
  edition: string
  maxAgeDays: number
}

function fnv1aHex(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 稳定条目 id：有 DOI 时跨 OpenAlex/Crossref 共用同一个 DOI id；arXiv 保持旧格式。 */
export function makeFrontierEntryId(entry: FrontierEntry): string {
  if (entry.doi) {
    const slug = entry.doi.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 96).replace(/-+$/g, '')
    return `doi-${slug || 'item'}-${fnv1aHex(entry.doi.toLowerCase())}`
  }
  if (entry.provider === 'arxiv') return `arxiv-${entry.externalId.replace(/\//g, '-')}`
  const safe = entry.externalId.replace(/[^A-Za-z0-9._-]/g, '-')
  return `${entry.provider}-${safe || fnv1aHex(entry.title + entry.publishedAt)}`
}

function dedupeKey(entry: FrontierEntry): string {
  if (entry.doi) return `doi:${entry.doi}`
  return `${entry.provider}:${entry.externalId}`
}

function normalizeTitleForMatch(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** 备用：按归一化标题 + 日期去重（用于极小概率的缺 DOI/ID 情况）。 */
function titleKey(entry: FrontierEntry): string {
  return `${normalizeTitleForMatch(entry.title)}|${entry.publishedAt}`
}

function buildUpdate(entry: FrontierEntry, disciplineCodes: string[]): FrontierUpdate {
  const codes = [...new Set(disciplineCodes)].sort()
  const provider = entry.provider
  const sourceName = PROVIDER_SOURCE_NAME[provider]
  const licenseNote = PROVIDER_LICENSE_NOTE[provider]
  return {
    id: makeFrontierEntryId(entry),
    disciplineCodes: codes,
    crossDiscipline: codes.length > 1,
    title: fitText(entry.title, TITLE_MAX_CHARS),
    summary: fitText(entry.abstract, SUMMARY_MAX_CHARS),
    summaryKind: 'source',
    publishedAt: entry.publishedAt,
    sourceName,
    sourceUrl: entry.url,
    contentType: 'paper',
    licenseNote
  }
}

/**
 * 多来源统一选稿：
 * - 每个来源在每个专业内独立取最新 N 条（保持源返回顺序以打破同日平局）；
 * - 同一 DOI 跨来源/跨专业只保留一条，合并 disciplineCodes；优先保留配置顺序靠前来源的元数据；
 * - 只输出实际入选的专业代码；按发布日期倒序、再 id 升序稳定排序。
 */
export function selectFrontierUpdates(
  sources: readonly FrontierSourceSelection[],
  options: FrontierSelectionOptions
): FrontierUpdate[] {
  const allowed = new Set(options.allowedCodes)
  const selected = new Map<string, { entry: FrontierEntry; codes: Set<string> }>()
  const titleIndex = new Map<string, string>()
  for (const source of sources) {
    const limit = Math.max(0, Math.floor(source.perDisciplineLimit))
    if (limit === 0) continue
    for (const [code, entries] of Object.entries(source.entriesByCode)) {
      if (!allowed.has(code)) continue
      const sorted = entries
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => {
          const age = calendarDaysBetween(entry.publishedAt, options.edition)
          return age !== null && age >= 0 && age <= options.maxAgeDays
        })
        .sort((a, b) =>
          a.entry.publishedAt === b.entry.publishedAt
            ? a.index - b.index
            : b.entry.publishedAt.localeCompare(a.entry.publishedAt)
        )
        .map(({ entry }) => entry)
      const perCode = new Map<string, FrontierEntry>()
      for (const entry of sorted) {
        const key = dedupeKey(entry)
        if (perCode.has(key)) continue
        perCode.set(key, entry)
        if (perCode.size >= limit) break
      }
      for (const [key, entry] of perCode) {
        let targetKey = key
        if (!entry.doi) {
          const tKey = titleKey(entry)
          const existingKey = titleIndex.get(tKey)
          if (existingKey) targetKey = existingKey
        }
        const existing = selected.get(targetKey)
        if (existing) existing.codes.add(code)
        else selected.set(targetKey, { entry, codes: new Set([code]) })
        titleIndex.set(titleKey(entry), targetKey)
      }
    }
  }
  return [...selected.values()]
    .map(({ entry, codes }) => buildUpdate(entry, [...codes]))
    .sort((a, b) =>
      a.publishedAt === b.publishedAt
        ? a.id.localeCompare(b.id)
        : b.publishedAt.localeCompare(a.publishedAt)
    )
}
