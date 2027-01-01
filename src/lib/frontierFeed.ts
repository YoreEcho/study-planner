/**
 * 在线前沿数据包（v1）——主进程拉取校验、渲染层读取共用。
 *
 * 数据包同时携带「各专业前沿方向」与「近期动态」：
 *   { schemaVersion: 1, generatedAt, directions: { [disciplineCode]: FieldDirection[] }, updates }
 * `updates` 沿用现有 FrontierUpdateDataset 校验器；方向只接受本机学科目录里存在的代码。
 * 不存正文/HTML，只存标题、摘要与可回源的外链。
 */
import type { FieldDirection, FrontierUpdate, FrontierUpdateDataset } from '../types'
import { belongsToDiscipline, validateFrontierDataset, formatFrontierIssues } from './frontierUpdates'

export const FRONTIER_FEED_SCHEMA_VERSION = 1
export const FRONTIER_INTERVAL_OPTIONS = [6, 12, 24, 72] as const
export const DEFAULT_FRONTIER_INTERVAL_HOURS = 24
/** 仓库内随版本发布的公开数据包；用户可在设置中替换为任意兼容的 HTTPS 接口。 */
export const DEFAULT_FRONTIER_SOURCE_URL =
  'https://raw.githubusercontent.com/YoreEcho/study-planner/main/public/frontier-feed.json'

export interface FrontierFeed {
  schemaVersion: 1
  generatedAt: string
  directions: Record<string, FieldDirection[]>
  updates: FrontierUpdateDataset
}

export interface OnlinePrefs {
  version: 1
  frontierSourceUrl: string
  frontierAutoUpdate: boolean
  frontierIntervalHours: number
}

export const DEFAULT_ONLINE_PREFS: OnlinePrefs = {
  version: 1,
  frontierSourceUrl: DEFAULT_FRONTIER_SOURCE_URL,
  frontierAutoUpdate: true,
  frontierIntervalHours: DEFAULT_FRONTIER_INTERVAL_HOURS
}

export interface FrontierServiceStatus {
  lastCheckedAt: string | null
  lastSuccessAt: string | null
  refreshing: boolean
  error: string | null
  /** 当前实际使用：online=内存最新，cache=上次成功缓存，builtin=内置静态快照 */
  dataSource: 'online' | 'cache' | 'builtin'
  edition: string | null
}

export interface FrontierOnlineState {
  feed: FrontierFeed | null
  status: FrontierServiceStatus
}

export type AppUpdateStatus = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error'

export interface AppUpdateState {
  canRecover?: boolean
  retryAt?: number
  status: AppUpdateStatus
  currentVersion: string
  latestVersion: string | null
  releaseTitle: string | null
  releaseNotes: string | null
  releaseUrl: string | null
  publishedAt: string | null
  assetName: string | null
  assetSize: number | null
  /** 下载后已有可安装文件；安装前仍需用户在界面明确确认 */
  canInstall: boolean
  downloadProgress: number | null
  checkedAt: string | null
  error: string | null
}

export interface OnlineState {
  prefs: OnlinePrefs
  frontier: FrontierOnlineState
  appUpdate: AppUpdateState
}

/** 仅接受 HTTPS、无内嵌凭据、长度受限的 URL；返回规范化字符串。 */
export function normalizeSourceUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('前沿数据源地址必须是文本')
  const text = raw.trim()
  if (text.length === 0) throw new Error('前沿数据源地址不能为空')
  if (text.length > 2048) throw new Error('前沿数据源地址过长（上限 2048 字符）')
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('前沿数据源地址不是有效的 URL')
  }
  if (url.protocol !== 'https:') throw new Error('前沿数据源仅支持 HTTPS')
  if (url.username || url.password) throw new Error('前沿数据源地址不能包含账号或密码')
  if (url.hash) url.hash = ''
  return url.toString()
}

export function normalizeIntervalHours(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || !(FRONTIER_INTERVAL_OPTIONS as readonly number[]).includes(n)) {
    throw new Error(`更新间隔只能是 ${FRONTIER_INTERVAL_OPTIONS.join(' / ')} 小时`)
  }
  return n
}

export function normalizeOnlinePrefs(input: unknown): OnlinePrefs {
  const base = { ...DEFAULT_ONLINE_PREFS }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return base
  const c = input as Partial<OnlinePrefs>
  let url = base.frontierSourceUrl
  try {
    url = normalizeSourceUrl(c.frontierSourceUrl ?? base.frontierSourceUrl)
  } catch {
    /* 损坏的旧设置回退默认公开源 */
  }
  let interval: number = base.frontierIntervalHours
  try {
    interval = normalizeIntervalHours(c.frontierIntervalHours ?? base.frontierIntervalHours)
  } catch {
    /* 回退默认间隔 */
  }
  return {
    version: 1,
    frontierSourceUrl: url,
    frontierAutoUpdate: typeof c.frontierAutoUpdate === 'boolean' ? c.frontierAutoUpdate : base.frontierAutoUpdate,
    frontierIntervalHours: interval
  }
}

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

function validateDirections(input: unknown, allowedCodes: readonly string[]): string[] {
  const errors: string[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['directions 必须是对象']
  const allowed = new Set(allowedCodes)
  for (const [code, list] of Object.entries(input as Record<string, unknown>)) {
    if (!allowed.has(code)) {
      errors.push(`directions.${code}: 专业代码不在本机学科目录中`)
      continue
    }
    if (!Array.isArray(list)) {
      errors.push(`directions.${code}: 必须是数组`)
      continue
    }
    const ids = new Set<string>()
    list.forEach((raw, i) => {
      const p = `directions.${code}[${i}]`
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        errors.push(`${p}: 必须是对象`)
        return
      }
      const d = raw as Record<string, unknown>
      if (!isNonEmptyString(d.id)) errors.push(`${p}.id: 不能为空`)
      else if (ids.has(d.id)) errors.push(`${p}.id: 重复的 ${d.id}`)
      else ids.add(d.id)
      if (typeof d.index !== 'number' || !Number.isInteger(d.index) || d.index < 1) {
        errors.push(`${p}.index: 必须是正整数`)
      }
      for (const key of ['name', 'desc', 'sourceLabel'] as const) {
        if (!isNonEmptyString(d[key])) errors.push(`${p}.${key}: 不能为空`)
      }
      if (typeof d.url !== 'string' || d.url.length > 500) {
        errors.push(`${p}.url: 必须是有效的 HTTP(S) 链接`)
      } else {
        try {
          const u = new URL(d.url)
          // 前沿方向里的 url 只是“延伸阅读”外链（由系统浏览器打开），不是下载源。
          // 归档数据里存在高校官网的 http 链接；远程数据包本身仍必须来自 HTTPS 接口。
          if (u.protocol !== 'https:' && u.protocol !== 'http:') {
            errors.push(`${p}.url: 必须是有效的 HTTP(S) 链接`)
          }
        } catch {
          errors.push(`${p}.url: 不是有效链接`)
        }
      }
    })
  }
  if (errors.length === 0 && Object.keys(input as Record<string, unknown>).length === 0) {
    errors.push('directions 至少需要一个专业的方向列表')
  }
  return errors
}

export interface FrontierFeedValidation {
  ok: boolean
  errors: string[]
  value?: FrontierFeed
}

export function validateFrontierFeed(input: unknown, allowedCodes: readonly string[]): FrontierFeedValidation {
  const errors: string[] = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['数据包必须是 JSON 对象'] }
  const f = input as Record<string, unknown>
  if (f.schemaVersion !== FRONTIER_FEED_SCHEMA_VERSION) errors.push('schemaVersion 必须为 1')
  if (typeof f.generatedAt !== 'string' || Number.isNaN(Date.parse(f.generatedAt))) {
    errors.push('generatedAt 必须是 ISO 时间')
  }
  errors.push(...validateDirections(f.directions, allowedCodes))
  const updateResult = validateFrontierDataset(f.updates, new Set(allowedCodes))
  if (!updateResult.ok) {
    const errs = updateResult.issues.filter((x) => x.severity === 'error')
    errors.push(...errs.slice(0, 8).map((x) => `updates.${x.path}: ${x.message}`))
    if (errs.length === 0) errors.push(...formatFrontierIssues(updateResult.issues).split('\n').slice(0, 4))
  }
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, errors: [], value: f as unknown as FrontierFeed }
}

/** 按当前在线数据包取本专业方向；没有该专业时返回 null，让调用方回退本地快照。 */
export function directionsFromFeed(feed: FrontierFeed | null, code: string): FieldDirection[] | null {
  const list = feed?.directions?.[code]
  return Array.isArray(list) && list.length > 0 ? list : null
}

export interface FrontierUpdateBundle {
  updates: FrontierUpdate[]
  edition: string
}

export function localFrontierBundle(data: FrontierUpdateDataset): FrontierUpdateBundle {
  return { updates: data.items, edition: data.edition }
}

/** 部分专业缺报时只回退该专业，不能让其他专业的新批次清掉已有数据。 */
export function feedFrontierBundle(
  feed: FrontierFeed | null,
  fallback: FrontierUpdateBundle,
  code?: string
): FrontierUpdateBundle {
  if (!feed || (code && !feed.updates.items.some(item => belongsToDiscipline(item, code)))) return fallback
  return { updates: feed.updates.items, edition: feed.updates.edition }
}
