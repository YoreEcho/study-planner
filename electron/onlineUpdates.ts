/**
 * 在线服务（主进程唯一出网口之一）：前沿数据包同步 + 应用 Release 检查/下载/安装确认。
 *
 * 安全与离线性：
 *  - 所有请求只在主进程发起（注入 fetchImpl 便于测试）；HTTPS + 超时 + 响应大小上限；
 *  - 前沿数据包必须先通过 validateFrontierFeed 才替换内存/缓存；失败保留上次成功数据，
 *    从未成功时渲染层回退内置静态快照（离线完全可用）；
 *  - 应用更新只选取 setup exe；下载到单独目录并校验大小和 SHA-256；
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
import { handoff, supportsRecovery } from './updateGuard'
import { trustedBase, type TrustedBase } from './trustedBase'
import { tryDelta, type DeltaBase } from './verifiedDelta'
import { ReleaseChannel, releasePage, fetchAsset } from './releaseChannel'
import { isNewerVersion, type ParsedRelease, type ReleaseAsset } from '../src/lib/appUpdate'

const MAX_INSTALLER_BYTES = 800 * 1024 * 1024

// 只使用刚从 Release 读取的摘要。缓存文件和本地元数据均不构成校验依据。
async function verifyInstaller(file: string, asset: ReleaseAsset, signal?: AbortSignal): Promise<void> {
  const stat = await fsp.lstat(file)
  if (!stat.isFile() || !stat.size || stat.size > MAX_INSTALLER_BYTES || (asset.size && stat.size !== asset.size)) {
    throw new Error('安装包大小校验失败')
  }
  const hash = crypto.createHash('sha256')
  const secondary = asset.sha512 ? crypto.createHash('sha512') : null
  for await (const chunk of fs.createReadStream(file, { end: stat.size - 1, signal })) {
    hash.update(chunk)
    secondary?.update(chunk)
  }
  if (secondary && secondary.digest('base64') !== asset.sha512) throw new Error('安装包 SHA-512 校验失败')
  if ('sha256:' + hash.digest('hex') !== asset.digest?.toLowerCase()) {
    throw new Error('安装包 SHA-256 校验失败')
  }
}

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
  deltaBase?: DeltaBase
  fetchImpl?: LiveFetch
  now?: () => Date
  spawnImpl?: (file: string, args: string[], opts: Record<string, unknown>) => { unref?: () => void; once?: NodeJS.EventEmitter['once'] }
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
  private verifiedPrevious?: TrustedBase
  private readonly deltaBase?: DeltaBase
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
  private readonly channel = new ReleaseChannel()
  private activeAsset: ReleaseAsset | null = null

  private frontierInFlight: Promise<void> | null = null
  private appInFlight: Promise<void> | null = null
  private downloadController: AbortController | null = null
  private installing = false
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
    this.deltaBase = options.deltaBase && { ...options.deltaBase }
    this.appVersion = options.appVersion ?? app.getVersion()
    this.fetchImpl = options.fetchImpl ?? ((url, init) =>
      // Electron net.fetch 在 manual 模式直接拒绝重定向，无法检查 Location。
      init?.redirect === 'manual' ? globalThis.fetch(url, init) : net.fetch(url, init as never))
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
      const res = await this.fetchImpl(url, { ...init, signal: ctrl.signal, redirect: url === APP_RELEASE_API ? 'error' : 'follow' })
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
    this.downloadController?.abort()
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
    // 退避期间复用当前已验证结果，避免重复弹窗和网络请求。
    const now = this.now().getTime()
    if (now < this.channel.retryAt) return this.getState()
    const age = now - Date.parse(this.appUpdate.checkedAt ?? '')
    if (!this.appUpdate.error && !this.appUpdate.retryAt && age >= 0 && age < 60000 &&
        (this.appUpdate.status === 'up-to-date' || (this.appUpdate.status === 'available' && this.activeAsset))) {
      return this.getState()
    }
    this.channel.retryAt = 0
    this.appInFlight = (async () => {
      const checkedAt = this.now().toISOString()
      if (this.appUpdate.status === 'downloading' || this.appUpdate.status === 'downloaded') return
      this.appUpdate = { ...this.appUpdate, status: 'checking', retryAt: undefined, error: null, checkedAt }
      this.emit()
      try {
        const release = await this.request(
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
          res => this.channel.check(res, this.fetchImpl, this.appVersion, this.now().getTime())
        )
        if (!('tag' in release)) throw new Error('Release 响应格式无效')
        const retryAt = this.channel.retryAt || undefined
        if (!isNewerVersion(release.tag, this.appVersion)) {
          this.activeAsset = null
          this.appUpdate = {
            ...initialAppState(this.appVersion),
            status: 'up-to-date',
            retryAt,
            releaseUrl: release.htmlUrl,
            latestVersion: release.tag.replace(/^v/, ''),
            checkedAt
          }
          this.emit()
          return
        }
        const asset = release.asset && /^sha256:[0-9a-f]{64}$/i.test(release.asset.digest ?? '') ? release.asset : null
        this.verifiedPrevious = undefined
        this.activeAsset = asset
        this.downloadedPath = null
        if (asset) {
          const target = path.join(this.updatesDir, asset.name)
          try {
            await verifyInstaller(target, asset)
            this.downloadedPath = target
          } catch {
            // 缓存缺失、损坏或同名旧文件均回到可下载状态。
          }
        }
        this.appUpdate = {
          ...initialAppState(this.appVersion),
          status: this.downloadedPath ? 'downloaded' : 'available',
          canInstall: Boolean(this.downloadedPath),
          downloadProgress: this.downloadedPath ? 100 : null,
          latestVersion: release.tag.replace(/^v/, ''),
          retryAt,
          releaseTitle: release.title,
          releaseNotes: release.notes,
          releaseUrl: release.htmlUrl,
          publishedAt: release.publishedAt,
          assetName: asset?.name ?? null,
          assetSize: asset?.size || null,
          checkedAt
        }
        this.emit()
      } catch (err) {
        this.activeAsset = null
        this.downloadedPath = null
        this.appUpdate = {
          ...initialAppState(this.appVersion),
          status: 'error',
          checkedAt,
          releaseUrl: releasePage,
          retryAt: this.channel.retryAt || undefined,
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
    const controller = new AbortController()
    this.downloadController = controller
    const { signal } = controller
    this.downloadInFlight = (async () => {
      this.appUpdate = { ...this.appUpdate, status: 'downloading', downloadProgress: 0, error: null }
      this.emit()
      const filename = path.basename(asset.name)
      const target = path.join(this.updatesDir, filename)
      const part = target + '.part'
      let pendingBody: ReadableStream<Uint8Array> | ReadableStreamDefaultReader<Uint8Array> | undefined
      const timeout = setTimeout(() => controller.abort(new Error('下载安装包超时')), 15 * 60_000)
      try {
        await fsp.mkdir(this.updatesDir, { recursive: true })
        await fsp.rm(part, { force: true })
        signal.throwIfAborted()
        if (asset.size > MAX_INSTALLER_BYTES) throw new Error('安装包超过 800MB 安全上限')
        if (supportsRecovery()) {
          this.verifiedPrevious = await trustedBase(this.updatesDir, this.appVersion, this.fetchImpl, signal, this.channel)
          signal.throwIfAborted()
        }
        const reused = await tryDelta(this.verifiedPrevious?.delta ?? this.deltaBase, this.appVersion, asset, part, this.fetchImpl, signal, percent => {
          if (percent === this.appUpdate.downloadProgress) return
          this.appUpdate = { ...this.appUpdate, downloadProgress: percent }
          this.emit()
        })
        if (!reused) {
          signal.throwIfAborted()
          const res = await fetchAsset(this.fetchImpl, asset.url, signal)
          const body = res.body as ReadableStream<Uint8Array> | undefined
          pendingBody = body
          if (!res.ok) throw new Error(`下载安装包失败：HTTP ${res.status}`)
          const contentLength = Number(res.headers?.get('content-length') ?? NaN)
          if (Number.isFinite(contentLength) && contentLength > MAX_INSTALLER_BYTES) {
            throw new Error('安装包超过 800MB 安全上限')
          }
          if (Number.isFinite(contentLength) && contentLength !== asset.size) throw new Error('安装包大小校验失败')
          let received = 0
          let lastPercent = -1
          const fh = await fsp.open(part, 'wx')
          try {
            if (body && typeof body.getReader === 'function') {
              const reader = body.getReader()
              pendingBody = reader
              for (;;) {
                signal.throwIfAborted()
                const chunk = await reader.read()
                if (chunk.done) break
                if (!chunk.value) continue
                received += chunk.value.byteLength
                if (received > asset.size) throw new Error('安装包大小校验失败')
                await fh.writeFile(chunk.value)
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
              if (received > MAX_INSTALLER_BYTES) throw new Error('安装包超过 800MB 安全上限')
              if (received !== asset.size) throw new Error('安装包大小校验失败')
              await fh.writeFile(buf)
            } else {
              throw new Error('下载响应没有可读内容')
            }
            pendingBody = undefined
          } finally {
            await fh.close()
          }
        }
        signal.throwIfAborted()
        await verifyInstaller(part, asset, signal)
        signal.throwIfAborted()
        await fsp.rename(part, target)
        this.downloadedPath = target
        this.appUpdate = { ...this.appUpdate, status: 'downloaded', canInstall: true, downloadProgress: 100, canRecover: !!this.verifiedPrevious && /^study-planner-setup-[0-9.]+\.exe$/.test(asset.name) }
        this.emit()
      } catch (err) {
        const error = signal.aborted
          ? (signal.reason?.name === 'AbortError' ? null : errText(signal.reason))
          : errText(err)
        controller.abort()
        // 头部拒绝时取消响应体，开始读取后则通过持锁的 reader 取消。
        // 不等待底层网络关闭，以免清理半包和重试被拖住。
        void pendingBody?.cancel?.().catch(() => {})
        try {
          await fsp.rm(part, { force: true })
        } catch {
          /* 忽略清理失败 */
        }
        // 网络中断和取消允许重试。元数据或文件完整性异常则撤销下载资格。
        const rejected = Boolean(error && /校验失败|跳转|安全上限/.test(error))
        if (rejected) this.activeAsset = null
        this.appUpdate = {
          ...this.appUpdate,
          status: 'available',
          assetName: rejected ? null : asset.name,
          assetSize: rejected ? null : asset.size,
          canInstall: false,
          error,
          downloadProgress: null
        }
        this.emit()
      } finally {
        clearTimeout(timeout)
        this.downloadController = null
      }
    })()
    try {
      await this.downloadInFlight
    } finally {
      this.downloadInFlight = null
    }
    return this.getState()
  }

  async cancelAppUpdate(): Promise<OnlineState> {
    this.downloadController?.abort()
    await this.downloadInFlight
    return this.getState()
  }

  /** 调用方必须已经获得用户明确确认；本方法只启动安装器，不静默更新。 */
  async installAppUpdate(): Promise<OnlineState> {
    if (this.installing) throw new Error('正在启动安装器')
    if (this.appUpdate.status !== 'downloaded' || !this.downloadedPath || !this.activeAsset) {
      throw new Error('请先下载更新安装包')
    }
    this.installing = true
    try {
      await verifyInstaller(this.downloadedPath, this.activeAsset)
    } catch {
      this.installing = false
      this.downloadedPath = null
      this.activeAsset = null
      const error = '安装包不存在或校验失败，请从官方发布页核对'
      this.appUpdate = { ...this.appUpdate, status: 'available', assetName: null, assetSize: null, canInstall: false, downloadProgress: null, error }
      this.emit()
      throw new Error(error)
    }
    try {
      if (this.appUpdate.canRecover && this.verifiedPrevious) {
        await handoff(this.updatesDir, this.verifiedPrevious, this.activeAsset)
        setTimeout(this.quitImpl ?? (() => app.quit()), 250).unref?.()
        return this.getState()
      }
      const spawnImpl = this.spawnImpl ?? spawn
      const child = spawnImpl(this.downloadedPath, [], { detached: true, stdio: 'ignore' })
      // Windows 可能异步报告启动失败。只有收到 spawn 事件才能退出。
      if (child.once) {
        await new Promise<void>((resolve, reject) => {
          child.once!('error', reject)
          child.once!('spawn', resolve)
        })
      }
      child.unref?.()
      const quit = this.quitImpl ?? (() => app.quit())
      setTimeout(quit, 250).unref?.()
      return this.getState()
    } catch (err) {
      this.installing = false
      throw err
    }
  }
}

export { APP_RELEASE_API, FRONTIER_FEED_SCHEMA_VERSION, DEFAULT_ONLINE_PREFS }
export type { OnlinePrefs, FrontierFeed, OnlineState, AppUpdateState, FieldDirection, ParsedRelease }
