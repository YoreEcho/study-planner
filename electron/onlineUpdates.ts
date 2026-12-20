/**
 * 在线服务（主进程唯一出网口之一）：前沿数据包同步 + 应用 Release 检查/下载/安装确认。
 *
 * 安全与离线性：
 *  - 所有请求只在主进程发起（注入 fetchImpl 便于测试）；HTTPS + 超时 + 响应大小上限；
 *  - 前沿数据包必须先通过 validateFrontierFeed 才替换内存/缓存；失败保留上次成功数据，
 *    从未成功时渲染层回退内置静态快照（离线完全可用）；
 *  - 应用更新只选取 setup exe；下载到单独目录并校验大小/可选 SHA-256；
 *    是否下载、是否安装都由渲染层用户点击确认，安装调用前不会自动执行。
 */
import { app, net } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import type { FieldDirection } from '../src/types'
import {
  DEFAULT_ONLINE_PREFS,
  FRONTIER_FEED_SCHEMA_VERSION,
  normalizeIntervalHours,
  normalizeOnlinePrefs,
  normalizeSourceUrl,
  validateFrontierFeed,
  type AppUpdateState,
  type FrontierFeed,
  type OnlinePrefs,
  type OnlineState
} from '../src/lib/frontierFeed'
import { isNewerVersion, parseLatestRelease, type ParsedRelease, type ReleaseAsset } from '../src/lib/appUpdate'

const APP_RELEASE_API = 'https://api.github.com/repos/YoreEcho/study-planner/releases/latest'
const FRONTIER_TIMEOUT_MS = 20_000
const APP_CHECK_TIMEOUT_MS = 15_000
const FRONTIER_MAX_BYTES = 4 * 1024 * 1024
const APP_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
const MIN_TIMER_MS = 60_000
const STARTUP_DELAY_MS = 2_000

export interface LiveFetchResponse {
  ok: boolean
  status: number
  headers?: { get(name: string): string | null }
  json(): Promise<unknown>
  arrayBuffer?(): Promise<ArrayBuffer>
  body?: unknown
}
export type LiveFetch = (url: string, init?: Record<string, unknown>) => Promise<LiveFetchResponse>

export interface OnlineUpdatesOptions {
  userDataDir: string
  allowedCodes?: readonly string[]
  appVersion?: string
  fetchImpl?: LiveFetch
  now?: () => Date
  spawnImpl?: (file: string, args: string[], opts: Record<string, unknown>) => { unref?: () => void }
  quitImpl?: () => void
  notify?: (state: OnlineState) => void
}

function errText(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return '请求超时'
    return err.message
  }
  return String(err)
}

function readJsonFile(file: string): unknown {
  try {
    if (!fs.existsSync(file)) return null
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
  } catch {
    return null
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf-8')
  await fsp.rename(tmp, file)
}

function initialAppState(currentVersion: string): AppUpdateState {
  return {
    status: 'idle',
    currentVersion,
    latestVersion: null,
    releaseTitle: null,
    releaseNotes: null,
    releaseUrl: null,
    publishedAt: null,
    assetName: null,
    assetSize: null,
    canInstall: false,
    downloadProgress: null,
    checkedAt: null,
    error: null
  }
}

export class OnlineUpdates {
  private readonly dataDir: string
  private readonly updatesDir: string
  private readonly prefsFile: string
  private readonly cacheFile: string
  private readonly metaFile: string
  private readonly allowedCodes: readonly string[]
  private readonly appVersion: string
  private readonly fetchImpl: LiveFetch
  private readonly now: () => Date
  private readonly notify?: (state: OnlineState) => void
  private spawnImpl?: OnlineUpdatesOptions['spawnImpl']
  private quitImpl?: OnlineUpdatesOptions['quitImpl']

  private prefs: OnlinePrefs
  private feed: FrontierFeed | null = null
  private frontierMeta: { lastCheckedAt: string | null; lastSuccessAt: string | null } = {
    lastCheckedAt: null,
    lastSuccessAt: null
  }
  private frontierRefreshing = false
  private frontierError: string | null = null
  private dataSource: 'online' | 'cache' | 'builtin' = 'builtin'
  private appUpdate: AppUpdateState
  private downloadedPath: string | null = null
  private activeAsset: ReleaseAsset | null = null

  private frontierInFlight: Promise<void> | null = null
  private appInFlight: Promise<void> | null = null
  private downloadInFlight: Promise<void> | null = null
  private frontierTimer: ReturnType<typeof setTimeout> | null = null
  private appTimer: ReturnType<typeof setInterval> | null = null
  private started = false
  private stopped = false

  constructor(options: OnlineUpdatesOptions) {
    this.dataDir = path.join(options.userDataDir, 'data')
    this.updatesDir = path.join(options.userDataDir, 'updates')
    this.prefsFile = path.join(this.dataDir, 'online-prefs.json')
    this.cacheFile = path.join(this.dataDir, 'frontier-feed-cache.json')
    this.metaFile = path.join(this.dataDir, 'frontier-sync-meta.json')
    this.allowedCodes = [...(options.allowedCodes ?? ['0810'])]
    this.appVersion = options.appVersion ?? app.getVersion()
    this.fetchImpl = options.fetchImpl ?? ((url, init) => net.fetch(url, init as never) as unknown as Promise<LiveFetchResponse>)
    this.now = options.now ?? (() => new Date())
    this.notify = options.notify
    this.spawnImpl = options.spawnImpl
    this.quitImpl = options.quitImpl
    this.appUpdate = initialAppState(this.appVersion)
    this.prefs = normalizeOnlinePrefs(readJsonFile(this.prefsFile))

    const cached = readJsonFile(this.cacheFile)
    const loaded = validateFrontierFeed(cached, this.allowedCodes)
    if (loaded.ok && loaded.value) {
      this.feed = loaded.value
      this.dataSource = 'cache'
    }
    const meta = readJsonFile(this.metaFile)
    if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
      const m = meta as Record<string, unknown>
      this.frontierMeta = {
        lastCheckedAt: typeof m.lastCheckedAt === 'string' ? m.lastCheckedAt : null,
        lastSuccessAt: typeof m.lastSuccessAt === 'string' ? m.lastSuccessAt : null
      }
    }
  }

  /** 主进程注册完窗口后注入下载/安装动作的回调，便于复用 app.quit 与测试注入。 */
  setRuntimeHooks(hooks: Pick<OnlineUpdatesOptions, 'spawnImpl' | 'quitImpl'>): void {
    if (hooks.spawnImpl) this.spawnImpl = hooks.spawnImpl
    if (hooks.quitImpl) this.quitImpl = hooks.quitImpl
  }

  getState(): OnlineState {
    return {
      prefs: { ...this.prefs },
      frontier: {
        feed: this.feed,
        status: {
          lastCheckedAt: this.frontierMeta.lastCheckedAt,
          lastSuccessAt: this.frontierMeta.lastSuccessAt,
          refreshing: this.frontierRefreshing,
          error: this.frontierError,
          dataSource: this.dataSource,
          edition: this.feed?.updates.edition ?? null
        }
      },
      appUpdate: { ...this.appUpdate }
    }
  }

  private emit(): void {
    try {
      this.notify?.(this.getState())
    } catch {
      /* 通知失败不影响主流程 */
    }
  }

  /** 超时覆盖「读取响应体」全过程；仅拿到响应头就解除定时器会让慢速 JSON 响应无限挂起。 */
  private async request<T = LiveFetchResponse>(
    url: string,
    init: Record<string, unknown>,
    timeoutMs: number,
    consume?: (res: LiveFetchResponse) => Promise<T>
  ): Promise<T | LiveFetchResponse> {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await this.fetchImpl(url, { ...init, signal: ctrl.signal, redirect: 'follow' })
      if (consume) return await consume(res)
      return res
    } finally {
      clearTimeout(timer)
    }
  }

  private async readJsonResponse(res: LiveFetchResponse, maxBytes: number): Promise<unknown> {
    const buf = Buffer.from(await res.arrayBuffer!())
    if (buf.byteLength > maxBytes) throw new Error('响应内容超过安全上限')
    try {
      return JSON.parse(buf.toString('utf-8')) as unknown
    } catch {
      throw new Error('响应不是有效的 JSON')
    }
  }

  async setPrefs(patch: unknown): Promise<OnlineState> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('参数必须为对象')
    const p = patch as Record<string, unknown>
    const next: OnlinePrefs = { ...this.prefs }
    let urlChanged = false
    if ('frontierSourceUrl' in p) {
      const url = normalizeSourceUrl(p.frontierSourceUrl)
      urlChanged = url !== this.prefs.frontierSourceUrl
      next.frontierSourceUrl = url
    }
    if ('frontierIntervalHours' in p) next.frontierIntervalHours = normalizeIntervalHours(p.frontierIntervalHours)
    if ('frontierAutoUpdate' in p) {
      if (typeof p.frontierAutoUpdate !== 'boolean') throw new Error('自动更新开关必须是布尔值')
      next.frontierAutoUpdate = p.frontierAutoUpdate
    }
    this.prefs = { ...next }
    await writeJsonAtomic(this.prefsFile, this.prefs)

    if (urlChanged) {
      // 不同源的旧数据不能继续冒充新源数据：回到内置快照；缓存同步清掉。
      this.feed = null
      this.dataSource = 'builtin'
      this.frontierError = null
      this.frontierMeta = { lastCheckedAt: null, lastSuccessAt: null }
      try {
        await fsp.rm(this.cacheFile, { force: true })
      } catch {
        /* 缓存清理失败不影响设置保存 */
      }
      await this.persistMeta()
    }
    this.scheduleFrontier()
    this.emit()
    return this.getState()
  }

  private async persistMeta(): Promise<void> {
    try {
      await writeJsonAtomic(this.metaFile, this.frontierMeta)
    } catch {
      /* 元数据写入失败不阻塞主流程 */
    }
  }

  /** 启动后台调度：开启前沿自动更新时，每次启动都检查一次；应用版本检查同样从启动延迟后开始。 */
  start(): void {
    if (this.started) return
    this.started = true
    this.stopped = false
    const kick = setTimeout(() => {
      if (this.stopped) return
      void this.checkAppUpdate()
      this.checkFrontierIfDue(true)
    }, STARTUP_DELAY_MS)
    kick.unref?.()
    this.appTimer = setInterval(() => {
      if (!this.stopped) void this.checkAppUpdate()
    }, APP_CHECK_INTERVAL_MS)
    this.appTimer.unref?.()
    this.scheduleFrontier()
  }

  stop(): void {
    this.stopped = true
    this.started = false
    if (this.frontierTimer) clearTimeout(this.frontierTimer)
    this.frontierTimer = null
    if (this.appTimer) clearInterval(this.appTimer)
    this.appTimer = null
  }

  private scheduleFrontier(delayOverride?: number): void {
    if (this.frontierTimer) clearTimeout(this.frontierTimer)
    this.frontierTimer = null
    if (this.stopped || !this.started || !this.prefs.frontierAutoUpdate) return
    const intervalMs = this.prefs.frontierIntervalHours * 3_600_000
    const last = this.frontierMeta.lastCheckedAt ? Date.parse(this.frontierMeta.lastCheckedAt) : NaN
    const remaining = Number.isFinite(last) ? intervalMs - (this.now().getTime() - last) : 0
    const delay = delayOverride ?? Math.max(MIN_TIMER_MS, remaining)
    this.frontierTimer = setTimeout(() => {
      this.frontierTimer = null
      if (this.stopped) return
      void this.checkFrontier().finally(() => this.scheduleFrontier())
    }, delay)
    this.frontierTimer.unref?.()
  }

  private checkFrontierIfDue(force = false): boolean {
    if (this.stopped || !this.prefs.frontierAutoUpdate || this.frontierInFlight) return false
    const last = this.frontierMeta.lastCheckedAt ? Date.parse(this.frontierMeta.lastCheckedAt) : NaN
    if (!force && Number.isFinite(last) && this.now().getTime() - last < this.prefs.frontierIntervalHours * 3_600_000) return false
    // 启动时若已到更新点，检查结束后按「刚刚检查过」重排定时器，避免旧的 60s 下限定时器再次触发重复请求。
    void this.checkFrontier().finally(() => this.scheduleFrontier())
    return true
  }

  async checkFrontier(): Promise<OnlineState> {
    if (this.frontierInFlight) {
      await this.frontierInFlight
      return this.getState()
    }
    this.frontierInFlight = (async () => {
      this.frontierRefreshing = true
      this.frontierError = null
      this.frontierMeta = { ...this.frontierMeta, lastCheckedAt: this.now().toISOString() }
      this.emit()
      try {
        const raw = await this.request(
          this.prefs.frontierSourceUrl,
          { method: 'GET', headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } },
          FRONTIER_TIMEOUT_MS,
          async (res) => {
            if (!res.ok) throw new Error(`数据源返回 HTTP ${res.status}`)
            const len = Number(res.headers?.get('content-length') ?? NaN)
            if (Number.isFinite(len) && len > FRONTIER_MAX_BYTES) throw new Error('响应内容超过安全上限')
            if (typeof res.arrayBuffer === 'function') return this.readJsonResponse(res, FRONTIER_MAX_BYTES)
            return res.json()
          }
        )
        const checked = validateFrontierFeed(raw, this.allowedCodes)
        if (!checked.ok || !checked.value) {
          const detail = checked.errors.slice(0, 3).join('；')
          throw new Error(detail ? `数据包校验失败：${detail}` : '数据包校验失败')
        }
        this.feed = checked.value
        this.dataSource = 'online'
        this.frontierError = null
        this.frontierMeta = { ...this.frontierMeta, lastSuccessAt: this.now().toISOString() }
        await writeJsonAtomic(this.cacheFile, this.feed)
      } catch (err) {
        this.frontierError = errText(err)
        // 失败降级：保留上次成功数据（内存或磁盘缓存）；从未成功过则回退内置快照。
        this.dataSource = this.feed ? 'cache' : 'builtin'
      } finally {
        this.frontierRefreshing = false
        await this.persistMeta()
        this.emit()
      }
    })()
    try {
      await this.frontierInFlight
    } finally {
      this.frontierInFlight = null
    }
    return this.getState()
  }

  async checkAppUpdate(): Promise<OnlineState> {
    if (this.appInFlight) {
      await this.appInFlight
      return this.getState()
    }
    this.appInFlight = (async () => {
      const checkedAt = this.now().toISOString()
      if (this.appUpdate.status === 'downloading' || this.appUpdate.status === 'downloaded') return
      this.appUpdate = { ...this.appUpdate, status: 'checking', error: null, checkedAt }
      this.emit()
      try {
        const raw = await this.request(
          APP_RELEASE_API,
          {
            method: 'GET',
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `study-planner/${this.appVersion}`,
              'X-GitHub-Api-Version': '2022-11-28'
            }
          },
          APP_CHECK_TIMEOUT_MS,
          async (res) => {
            if (!res.ok) throw new Error(`GitHub 返回 HTTP ${res.status}`)
            return this.readJsonResponse(res, 1024 * 1024)
          }
        )
        const release = parseLatestRelease(raw)
        if (!release) throw new Error('Release 响应格式无效')
        if (!isNewerVersion(release.tag, this.appVersion)) {
          this.activeAsset = null
          this.appUpdate = {
            ...initialAppState(this.appVersion),
            status: 'up-to-date',
            latestVersion: release.tag.replace(/^v/, ''),
            checkedAt
          }
          this.emit()
          return
        }
        this.activeAsset = release.asset
        this.appUpdate = {
          ...initialAppState(this.appVersion),
          status: 'available',
          latestVersion: release.tag.replace(/^v/, ''),
          releaseTitle: release.title,
          releaseNotes: release.notes,
          releaseUrl: release.htmlUrl,
          publishedAt: release.publishedAt,
          assetName: release.asset?.name ?? null,
          assetSize: release.asset?.size || null,
          checkedAt
        }
        this.emit()
      } catch (err) {
        this.appUpdate = {
          ...initialAppState(this.appVersion),
          status: 'error',
          checkedAt,
          error: errText(err)
        }
        this.emit()
      }
    })()
    try {
      await this.appInFlight
    } finally {
      this.appInFlight = null
    }
    return this.getState()
  }

  async downloadAppUpdate(): Promise<OnlineState> {
    if (this.downloadInFlight) {
      await this.downloadInFlight
      return this.getState()
    }
    const asset = this.activeAsset
    if (this.appUpdate.status !== 'available' || !asset) {
      if (this.appUpdate.status !== 'downloaded') throw new Error('当前没有可下载的新版本安装包')
      return this.getState()
    }
    this.downloadInFlight = (async () => {
      this.appUpdate = { ...this.appUpdate, status: 'downloading', downloadProgress: 0, error: null }
      this.emit()
      const filename = path.basename(asset.name)
      const target = path.join(this.updatesDir, filename)
      const part = `${target}.part`
      try {
        await fsp.mkdir(this.updatesDir, { recursive: true })
        await fsp.rm(part, { force: true })
        const res = await this.request(asset.url, { method: 'GET' }, 15 * 60_000)
        if (!res.ok) throw new Error(`下载安装包失败：HTTP ${res.status}`)
        const contentLength = Number(res.headers?.get('content-length') ?? NaN)
        if (Number.isFinite(contentLength) && contentLength > 800 * 1024 * 1024) {
          throw new Error('安装包超过 800MB 安全上限')
        }
        const hash = asset.digest?.startsWith('sha256:') ? crypto.createHash('sha256') : null
        let received = 0
        let lastPercent = -1
        const fh = await fsp.open(part, 'w')
        try {
          const body = res.body as { getReader?: () => { read(): Promise<{ done: boolean; value?: Uint8Array }> } }
          if (body && typeof body.getReader === 'function') {
            const reader = body.getReader()
            for (;;) {
              const chunk = await reader.read()
              if (chunk.done) break
              if (!chunk.value) continue
              received += chunk.value.byteLength
              if (received > 800 * 1024 * 1024) throw new Error('安装包超过 800MB 安全上限')
              await fh.write(Buffer.from(chunk.value))
              hash?.update(chunk.value)
              const total = asset.size || (Number.isFinite(contentLength) ? contentLength : 0)
              if (total > 0) {
                const percent = Math.min(99, Math.floor((received / total) * 100))
                if (percent !== lastPercent) {
                  lastPercent = percent
                  this.appUpdate = { ...this.appUpdate, downloadProgress: percent }
                  this.emit()
                }
              }
            }
          } else if (typeof res.arrayBuffer === 'function') {
            const buf = Buffer.from(await res.arrayBuffer())
            received = buf.byteLength
            await fh.write(buf)
            hash?.update(buf)
          } else {
            throw new Error('下载响应没有可读内容')
          }
        } finally {
          await fh.close()
        }
        if (received === 0) throw new Error('下载的安装包为空')
        if (asset.size > 0 && received !== asset.size) {
          throw new Error(`安装包大小校验失败（应为 ${asset.size} 字节，实际 ${received} 字节）`)
        }
        if (hash && asset.digest) {
          const actual = `sha256:${hash.digest('hex')}`
          if (actual.toLowerCase() !== asset.digest.toLowerCase()) throw new Error('安装包 SHA-256 校验失败')
        }
        await fsp.rename(part, target)
        this.downloadedPath = target
        this.appUpdate = { ...this.appUpdate, status: 'downloaded', canInstall: true, downloadProgress: 100 }
        this.emit()
      } catch (err) {
        try {
          await fsp.rm(part, { force: true })
        } catch {
          /* 忽略清理失败 */
        }
        // 保留下载入口与已选安装包：临时断网/校验失败后，用户可以直接重试下载。
        this.appUpdate = {
          ...this.appUpdate,
          status: 'available',
          canInstall: false,
          error: errText(err),
          downloadProgress: null
        }
        this.emit()
      }
    })()
    try {
      await this.downloadInFlight
    } finally {
      this.downloadInFlight = null
    }
    return this.getState()
  }

  /** 调用方必须已经获得用户明确确认；本方法只启动安装器，不静默更新。 */
  async installAppUpdate(): Promise<OnlineState> {
    if (this.appUpdate.status !== 'downloaded' || !this.downloadedPath) {
      throw new Error('请先下载更新安装包')
    }
    if (!fs.existsSync(this.downloadedPath)) {
      this.downloadedPath = null
      this.appUpdate = {
        ...this.appUpdate,
        status: 'error',
        canInstall: false,
        error: '已下载的安装包不存在，请重新下载'
      }
      this.emit()
      throw new Error('已下载的安装包不存在，请重新下载')
    }
    const spawnImpl = this.spawnImpl ?? ((file: string, args: string[], opts: Record<string, unknown>) => spawn(file, args, opts))
    const child = spawnImpl(this.downloadedPath, [], { detached: true, stdio: 'ignore' })
    child.unref?.()
    const quit = this.quitImpl ?? (() => app.quit())
    setTimeout(quit, 250).unref?.()
    return this.getState()
  }
}

export { APP_RELEASE_API, FRONTIER_FEED_SCHEMA_VERSION, DEFAULT_ONLINE_PREFS }
export type { OnlinePrefs, FrontierFeed, OnlineState, AppUpdateState, FieldDirection, ParsedRelease }
