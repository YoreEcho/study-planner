/**
 * 院校图片下载 / 缓存（V3 §2.3 / §T02 N17）
 * 三级回退：① 联网下载白名单 URL ② 本地缓存命中 ③ null（渲染层走纯色渐变 + 校训）
 * 安全基线：host 必须落在白名单内（防 SSRF）+ 8s 超时 + 8MB 上限 + content-type 必须 image/*
 * 零新增依赖：联网用 Electron 内置 net.fetch，超时用 AbortController，文件名哈希用 node:crypto
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { net } from 'electron'
import type { PhotoWhitelistItem, University, UniversityImage, UniversityState } from '../src/types'
import { getSeedPath, type StoreService } from './store'

/** 单次下载超时（毫秒） */
const FETCH_TIMEOUT_MS = 8000
/** 单张图片体积上限（字节） */
const MAX_BYTES = 8 * 1024 * 1024
/** 图片缓存 URL（CSP 只放行 themeimg:，禁止渲染层直接 https） */
function themeImgUrl(absPath: string): string {
  return `themeimg://local?path=${encodeURIComponent(absPath)}`
}

/** 读取图片白名单（public/university-photos.json，随 dist 分发，首批为空数组） */
export function readPhotoWhitelist(): PhotoWhitelistItem[] {
  try {
    const p = getSeedPath('university-photos.json')
    if (!fs.existsSync(p)) return []
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8')) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (it): it is PhotoWhitelistItem =>
        !!it &&
        typeof it === 'object' &&
        typeof (it as PhotoWhitelistItem).universityId === 'string' &&
        Array.isArray((it as PhotoWhitelistItem).sources)
    )
  } catch {
    return []
  }
}

/** 从 URL 取 host；非法 URL 返回 null */
function hostOf(url: string): string | null {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/** 扩展名推断：优先 URL 路径后缀，其次 content-type；兜底 .jpg */
function guessExt(url: string, contentType: string | null): string {
  const fromUrl = path.extname(new URL(url).pathname).toLowerCase()
  if (/^\.(jpe?g|png|webp|gif|bmp|svg)$/.test(fromUrl)) return fromUrl === '.jpeg' ? '.jpg' : fromUrl
  const mime = (contentType ?? '').toLowerCase()
  if (mime.includes('png')) return '.png'
  if (mime.includes('webp')) return '.webp'
  if (mime.includes('gif')) return '.gif'
  if (mime.includes('svg')) return '.svg'
  if (mime.includes('bmp')) return '.bmp'
  return '.jpg'
}

interface DownloadedImage {
  bytes: Buffer
  contentType: string | null
}

/** 单源下载：超时 / 类型 / 体积任一不满足即返回 null */
async function downloadSource(url: string, allowedHosts: Set<string>): Promise<DownloadedImage | null> {
  const host = hostOf(url)
  if (!host || !allowedHosts.has(host)) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = (await net.fetch(url, { signal: controller.signal, redirect: 'follow' })) as Response
    if (!res || typeof res.status !== 'number' || res.status < 200 || res.status >= 300) return null
    const contentType = typeof res.headers?.get === 'function' ? res.headers.get('content-type') : null
    if (contentType && !contentType.toLowerCase().startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return null
    return { bytes: buf, contentType }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** 原子写图片：先写 .tmp 再 rename */
function writeImageAtomic(absPath: string, bytes: Buffer): void {
  const tmp = `${absPath}.tmp`
  fs.writeFileSync(tmp, bytes)
  fs.renameSync(tmp, absPath)
}

/** 缓存索引命中：条目存在且文件在盘上 */
function findCacheEntry(
  state: UniversityState,
  universityId: string,
  kind: 'photo' | 'emblem'
): { entry: (typeof state.photos)[number] } | null {
  const entry = state.photos.find((p) => p.universityId === universityId && p.kind === kind)
  if (!entry) return null
  if (!fs.existsSync(entry.absPath)) return null
  return { entry }
}

/** 是否已过 24h 节流窗口（force=true 时强制跳过） */
function isThrottled(state: UniversityState, universityId: string, today: string): boolean {
  const last = state.lastPhotoAttemptOn[universityId]
  if (!last) return false
  // 字符串日期比较，规避时区问题（R6）
  return last >= today
}

export interface EnsureImageOptions {
  /** 本地日期 'YYYY-MM-DD'，用于 24h 节流；缺省用今天 */
  today?: string
  /** true = 跳过 24h 节流强制重下 */
  force?: boolean
}

/**
 * 取得院校图片（三级回退）。任何异常一律静默返回 null，绝不抛错。
 * 白名单为空（首批）时直接返回 null → 渲染层走纯色渐变 + 校训。
 */
export async function ensureImage(
  store: StoreService,
  uni: University,
  kind: 'photo' | 'emblem',
  opts: EnsureImageOptions = {}
): Promise<UniversityImage | null> {
  try {
    const today = opts.today ?? new Date().toISOString().slice(0, 10)
    const state = store.readUniversityState()

    // ② 缓存命中
    const cached = findCacheEntry(state, uni.id, kind)
    if (cached) {
      return {
        url: themeImgUrl(cached.entry.absPath),
        attribution: cached.entry.attribution,
        license: cached.entry.license,
        fromCache: true
      }
    }

    // 节流保护（同一院校每天最多联网尝试一次；refreshImage 可强制跳过）
    if (!opts.force && isThrottled(state, uni.id, today)) return null

    // ① 白名单下载
    const whitelist = readPhotoWhitelist()
    const item = whitelist.find((w) => w.universityId === uni.id && w.kind === kind)
    const sources = item?.sources ?? []
    const allowedHosts = new Set(
      whitelist
        .flatMap((w) => w.sources.map((s) => hostOf(s.url)))
        .filter((h): h is string => typeof h === 'string' && h !== '')
    )
    if (sources.length === 0 || allowedHosts.size === 0) {
      store.writeUniversityState({ ...state, lastPhotoAttemptOn: { ...state.lastPhotoAttemptOn, [uni.id]: today } })
      return null
    }

    const cacheDir = store.ensureUniCacheDir()
    const uniDir = path.join(cacheDir, uni.id)
    if (!fs.existsSync(uniDir)) fs.mkdirSync(uniDir, { recursive: true })

    for (const source of sources) {
      const downloaded = await downloadSource(source.url, allowedHosts)
      if (!downloaded) continue
      const ext = guessExt(source.url, downloaded.contentType)
      const fileName = `${kind}-${crypto.createHash('sha1').update(source.url).digest('hex').slice(0, 8)}${ext}`
      const absPath = path.join(uniDir, fileName)
      writeImageAtomic(absPath, downloaded.bytes)

      const beforeWrite = store.readUniversityState()
      const nextState: UniversityState = {
        ...beforeWrite,
        photos: [
          ...beforeWrite.photos.filter((p) => !(p.universityId === uni.id && p.kind === kind)),
          {
            universityId: uni.id,
            kind,
            fileName,
            absPath,
            sourceUrl: source.url,
            attribution: source.attribution ?? '',
            license: source.license ?? '',
            bytes: downloaded.bytes.byteLength,
            savedAt: new Date().toISOString()
          }
        ],
        lastPhotoAttemptOn: { ...beforeWrite.lastPhotoAttemptOn, [uni.id]: today }
      }
      store.writeUniversityState(nextState)

      return {
        url: themeImgUrl(absPath),
        attribution: source.attribution ?? '',
        license: source.license ?? '',
        fromCache: false
      }
    }

    // 全部源失败：记录尝试日期，24h 内不再联网
    const latest = store.readUniversityState()
    store.writeUniversityState({ ...latest, lastPhotoAttemptOn: { ...latest.lastPhotoAttemptOn, [uni.id]: today } })
    return null
  } catch {
    return null
  }
}

/** 清空某院校的图片缓存索引（供设置页「清除缓存」用；不删目录，仅摘索引） */
export function dropImageCache(store: StoreService, universityId: string): UniversityState {
  const state = store.readUniversityState()
  const next: UniversityState = {
    ...state,
    photos: state.photos.filter((p) => p.universityId !== universityId),
    lastPhotoAttemptOn: { ...state.lastPhotoAttemptOn, [universityId]: '' }
  }
  delete next.lastPhotoAttemptOn[universityId]
  store.writeUniversityState(next)
  return next
}
