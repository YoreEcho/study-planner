/**
 * V5 在线更新：数据包校验/URL 规范化、Release 解析、主进程缓存与失败回退、
 * 应用更新检查 → 用户触发下载 → 明确确认安装（不自动安装）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OnlineUpdates, APP_RELEASE_API, type LiveFetch, type LiveFetchResponse } from '../../electron/onlineUpdates'
import {
  DEFAULT_FRONTIER_SOURCE_URL,
  DEFAULT_ONLINE_PREFS,
  directionsFromFeed,
  feedFrontierBundle,
  localFrontierBundle,
  normalizeIntervalHours,
  normalizeOnlinePrefs,
  normalizeSourceUrl,
  validateFrontierFeed,
  type FrontierFeed
} from '../../src/lib/frontierFeed'
import {
  isNewerVersion,
  normalizeVersion,
  parseLatestRelease,
  selectInstallerAsset
} from '../../src/lib/appUpdate'
import { FRONTIER_DATASET } from '../../src/data/frontierUpdates'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PUBLIC_FEED = path.join(ROOT, 'public', 'frontier-feed.json')
const FEED = JSON.parse(fs.readFileSync(PUBLIC_FEED, 'utf-8')) as FrontierFeed
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'disciplines.json'), 'utf-8')) as {
  disciplines: Array<{ code: string }>
}
// 与主进程一致：动态可覆盖完整学科目录，而不仅是已有方向库的专业。
const ALLOWED = CATALOG.disciplines.map(({ code }) => code)

const tempDirs: string[] = []
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'study-online-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop() as string
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* Windows 文件占用时忽略，测试目录位于系统临时目录 */
    }
  }
})

function jsonResponse(data: unknown, status = 200): LiveFetchResponse {
  const bytes = Uint8Array.from(Buffer.from(JSON.stringify(data), 'utf-8'))
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(bytes.byteLength) : null) },
    json: async () => data,
    arrayBuffer: async () => bytes.buffer
  }
}

function binaryResponse(bytes: Buffer, status = 200): LiveFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(bytes.byteLength) : null) },
    json: async () => ({}),
    arrayBuffer: async () => Uint8Array.from(bytes).buffer
  }
}

describe('前沿数据包纯函数', () => {
  it('默认公开源与公开数据包可被同一套 schema 校验', () => {
    expect(DEFAULT_FRONTIER_SOURCE_URL).toMatch(/^https:\/\//)
    const checked = validateFrontierFeed(FEED, ALLOWED)
    expect(checked.errors).toEqual([])
    expect(checked.ok).toBe(true)
    expect(ALLOWED.length).toBeGreaterThanOrEqual(9)
  })

  it('接受学科目录中已有、尚未配置前沿方向的专业动态', () => {
    const code = '0714'
    const directions = { ...FEED.directions }
    delete directions[code]
    expect(FEED.updates.items.length).toBeGreaterThan(0)
    const next: FrontierFeed = {
      ...FEED,
      directions,
      updates: {
        ...FEED.updates,
        items: FEED.updates.items.map((item, index) =>
          index === 0 ? { ...item, disciplineCodes: [code], crossDiscipline: false } : item
        )
      }
    }
    const checked = validateFrontierFeed(next, ALLOWED)
    expect(checked.errors).toEqual([])
    expect(checked.ok).toBe(true)
  })

  it('公开数据包与各专业库/最新动态批次保持一致（发布产物防漂移）', () => {
    for (const d of CATALOG.disciplines) {
      const libPath = path.join(ROOT, 'public', `universities-${d.code}.json`)
      if (!fs.existsSync(libPath)) continue
      const lib = JSON.parse(fs.readFileSync(libPath, 'utf-8'))
      expect(FEED.directions[d.code]).toEqual(lib.fieldDirections)
    }
    const batches = fs
      .readdirSync(path.join(ROOT, 'src', 'data', 'frontier-updates'))
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
    const latest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'src', 'data', 'frontier-updates', batches[batches.length - 1]), 'utf-8')
    )
    expect(FEED.updates).toEqual(latest)
  })

  it('数据源仅接受无凭据的 HTTPS；损坏偏好回退默认值', () => {
    expect(normalizeSourceUrl('https://example.com/feed.json#x')).toBe('https://example.com/feed.json')
    expect(() => normalizeSourceUrl('http://example.com/feed.json')).toThrow('HTTPS')
    expect(() => normalizeSourceUrl('https://user:pass@example.com/feed.json')).toThrow('账号或密码')
    expect(() => normalizeSourceUrl('not a url')).toThrow('有效')
    expect(() => normalizeIntervalHours(7)).toThrow()
    expect(normalizeIntervalHours(12)).toBe(12)
    expect(
      normalizeOnlinePrefs({ frontierSourceUrl: 'http://bad', frontierIntervalHours: 7, frontierAutoUpdate: 'x' })
    ).toEqual(DEFAULT_ONLINE_PREFS)
  })

  it('内置最新离线批次与发行数据一致，不能一直停在首批三条', async () => {
    const { loadOfflineUpdates } = await import('../../src/data/frontierUpdates')
    expect(await loadOfflineUpdates()).toEqual(FEED.updates)
  })

  it('空方向列表不覆盖当前专业的本地方向', () => {
    expect(directionsFromFeed({ ...FEED, directions: { '0810': [] } }, '0810')).toBeNull()
  })

  it('其他专业发布新批次不能抹掉当前专业的离线条目或刷新其日期', () => {
    const local = localFrontierBundle(FRONTIER_DATASET)
    const other = { ...FEED.updates.items[0], disciplineCodes: ['0811'], publishedAt: '2026-12-28' }
    const partial = { ...FEED, updates: { ...FEED.updates, items: [other] } }
    expect(feedFrontierBundle(partial, local, '0810')).toBe(local)
    expect(feedFrontierBundle(partial, local, '0811').updates).toEqual([other])
  })

  it('本专业最新发布日期独立于其他专业和整个批次，未来条目不计入', async () => {
    const { disciplineFreshness } = await import('../../src/lib/frontierUpdates')
    const dates = ['2026-12-31', '2026-12-01', '2026-11-29']
    const items = dates.map(publishedAt => ({ ...FEED.updates.items[0], publishedAt }))
    expect(disciplineFreshness(items, '2026-12-15')).toEqual({ latest: '2026-12-01', days: 14, stale: false })
    expect(disciplineFreshness(items, '2026-12-16')).toEqual({ latest: '2026-12-01', days: 15, stale: true })
    expect(disciplineFreshness([], '2026-12-16')).toEqual({ latest: null, days: null, stale: true })
  })

  it('数据包优先，本专业缺省时调用方回退内置快照', () => {
    expect(directionsFromFeed(FEED, '0810')).toEqual(FEED.directions['0810'])
    expect(directionsFromFeed(FEED, '不存在')).toBeNull()
    expect(directionsFromFeed(null, '0810')).toBeNull()
    const fallback = localFrontierBundle(FRONTIER_DATASET)
    expect(feedFrontierBundle(null, fallback)).toEqual(fallback)
    const bundle = feedFrontierBundle(FEED, fallback)
    expect(bundle.updates).toEqual(FEED.updates.items)
    expect(bundle.edition).toBe(FEED.updates.edition)
  })
})

describe('GitHub Release 解析（应用更新）', () => {
  const release = {
    tag_name: 'v5.1.0',
    name: '学习计划助手 v5.1.0',
    body: '更新说明',
    html_url: 'https://github.com/YoreEcho/study-planner/releases/tag/v5.1.0',
    published_at: '2026-12-20T00:00:00Z',
    assets: [
      { name: 'study-planner-5.1.0-win-x64-portable.zip', size: 10, browser_download_url: 'https://github.com/x/p.zip' },
      {
        name: 'StudyPlanner-Setup-5.1.0.exe',
        size: 123456,
        browser_download_url: 'https://github.com/x/StudyPlanner-Setup-5.1.0.exe',
        digest: 'sha256:abcd'
      }
    ]
  }

  it('语义版本比较只认严格更新的版本', () => {
    expect(normalizeVersion('v5.1.0')).toEqual([5, 1, 0])
    expect(normalizeVersion('bad')).toBeNull()
    expect(isNewerVersion('v5.1.0', '5.0.0')).toBe(true)
    expect(isNewerVersion('5.0.0', '5.0.0')).toBe(false)
    expect(isNewerVersion('4.9.9', '5.0.0')).toBe(false)
    expect(isNewerVersion('v5.1.0-beta.1', '5.0.0')).toBe(true)
  })

  it('只选 https 的 setup exe，不选便携 zip；非法/非 HTTPS 拒绝', () => {
    const asset = selectInstallerAsset(release.assets)
    expect(asset?.name).toBe('StudyPlanner-Setup-5.1.0.exe')
    expect(asset?.digest).toBe('sha256:abcd')
    expect(
      selectInstallerAsset([{ name: 'foo-Setup.exe', browser_download_url: 'http://github.com/a.exe' }])
    ).toBeNull()
    expect(selectInstallerAsset([{ name: 'portable.zip', browser_download_url: 'https://github.com/a.zip' }])).toBeNull()
  })

  it('解析 Release 元数据并截断正文；非法 tag/https 返回 null', () => {
    const parsed = parseLatestRelease(release)
    expect(parsed?.tag).toBe('v5.1.0')
    expect(parsed?.title).toBe('学习计划助手 v5.1.0')
    expect(parsed?.asset?.size).toBe(123456)
    expect(parseLatestRelease({ ...release, tag_name: 'foo' })).toBeNull()
    expect(parseLatestRelease({ ...release, html_url: 'http://github.com/x' })).toBeNull()
    expect(parseLatestRelease({ ...release, body: 'x'.repeat(7000) })?.notes.length).toBe(6000)
  })
})

describe('OnlineUpdates 前沿同步：缓存、离线与失败回退', () => {
  it('在线成功后写入缓存；断网检查失败保留上次成功数据并标记本地缓存', async () => {
    const dir = tempDir()
    let networkOk = true
    let calls = 0
    const fetchImpl: LiveFetch = async (url) => {
      calls += 1
      expect(url).toBe('https://example.test/feed.json')
      if (!networkOk) throw new Error('network down')
      return jsonResponse(FEED)
    }
    let now = new Date('2026-12-20T01:00:00.000Z')
    const service = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl,
      now: () => now
    })
    await service.setPrefs({
      frontierSourceUrl: 'https://example.test/feed.json',
      frontierIntervalHours: 12,
      frontierAutoUpdate: true
    })
    let state = await service.checkFrontier()
    expect(state.frontier.status.dataSource).toBe('online')
    expect(state.frontier.status.error).toBeNull()
    expect(state.frontier.status.lastSuccessAt).toBe(now.toISOString())
    expect(state.frontier.feed?.updates.edition).toBe(FEED.updates.edition)
    expect(state.frontier.status.edition).toBe(FEED.updates.edition)

    const firstSuccess = state.frontier.status.lastSuccessAt
    networkOk = false
    now = new Date('2026-12-20T02:00:00.000Z')
    state = await service.checkFrontier()
    expect(state.frontier.status.error).toContain('network down')
    expect(state.frontier.status.dataSource).toBe('cache')
    expect(state.frontier.status.lastSuccessAt).toBe(firstSuccess)
    expect(state.frontier.status.lastCheckedAt).toBe(now.toISOString())
    expect(state.frontier.feed).toEqual(FEED)
    expect(calls).toBe(2)

    // 重启后：无网络也直接读磁盘缓存；偏好与缓存都还在
    const restartFetch: LiveFetch = async () => {
      throw new Error('should not fetch on construction')
    }
    const restarted = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl: restartFetch
    })
    const offline = restarted.getState()
    expect(offline.prefs.frontierSourceUrl).toBe('https://example.test/feed.json')
    expect(offline.prefs.frontierIntervalHours).toBe(12)
    expect(offline.frontier.status.dataSource).toBe('cache')
    expect(offline.frontier.feed).toEqual(FEED)
  })

  it('非法数据包被拒绝且不污染已有缓存；更换数据源回退内置并清缓存', async () => {
    const dir = tempDir()
    let mode: 'ok' | 'invalid' = 'ok'
    const fetchImpl: LiveFetch = async () => {
      if (mode === 'invalid') return jsonResponse({ schemaVersion: 99, bad: true })
      return jsonResponse(FEED)
    }
    const service = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl,
      now: () => new Date('2026-12-20T03:00:00.000Z')
    })
    await service.setPrefs({ frontierSourceUrl: 'https://a.test/feed.json' })
    await service.checkFrontier()
    expect(service.getState().frontier.feed).toEqual(FEED)

    mode = 'invalid'
    const afterBad = await service.checkFrontier()
    expect(afterBad.frontier.status.error).toBeTruthy()
    expect(afterBad.frontier.status.dataSource).toBe('cache')
    expect(afterBad.frontier.feed).toEqual(FEED)

    const switched = await service.setPrefs({ frontierSourceUrl: 'https://b.test/feed.json' })
    expect(switched.frontier.feed).toBeNull()
    expect(switched.frontier.status.dataSource).toBe('builtin')
    expect(switched.frontier.status.error).toBeNull()
    expect(fs.existsSync(path.join(dir, 'data', 'frontier-feed-cache.json'))).toBe(false)
  })

  it('每次启动都检查一次前沿数据，即使上次检查时间仍在更新间隔内', async () => {
    vi.useFakeTimers()
    try {
      const dir = tempDir()
      let frontierCalls = 0
      const fetchImpl: LiveFetch = async (url) => {
        if (url === APP_RELEASE_API) return jsonResponse({ message: 'not needed in this test' }, 500)
        frontierCalls += 1
        return jsonResponse(FEED)
      }
      let now = new Date('2026-12-20T01:00:00.000Z')
      const first = new OnlineUpdates({
        userDataDir: dir,
        allowedCodes: ALLOWED,
        appVersion: '5.0.0',
        fetchImpl,
        now: () => now
      })
      await first.setPrefs({ frontierSourceUrl: 'https://example.test/feed.json', frontierIntervalHours: 24 })
      await first.checkFrontier()
      expect(frontierCalls).toBe(1)

      // 10 分钟后重启：上次检查时间仍在 24 小时间隔内，但启动仍应重新拉取一次。
      now = new Date('2026-12-20T01:10:00.000Z')
      const restarted = new OnlineUpdates({
        userDataDir: dir,
        allowedCodes: ALLOWED,
        appVersion: '5.0.0',
        fetchImpl,
        now: () => now
      })
      restarted.start()
      await vi.advanceTimersByTimeAsync(2_000)
      const state = restarted.getState()
      restarted.stop()
      expect(frontierCalls).toBe(2)
      expect(state.frontier.status.dataSource).toBe('online')
      expect(state.frontier.status.error).toBeNull()
      expect(state.frontier.status.lastCheckedAt).toBe(now.toISOString())
    } finally {
      vi.useRealTimers()
    }
  })

  it('从未成功且离线时回退内置数据，错误可见', async () => {
    const dir = tempDir()
    const failing: LiveFetch = async () => {
      throw new Error('offline')
    }
    const service = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl: failing
    })
    const state = await service.checkFrontier()
    expect(state.frontier.feed).toBeNull()
    expect(state.frontier.status.dataSource).toBe('builtin')
    expect(state.frontier.status.error).toBe('offline')
  })

  it('超时预算覆盖响应体读取：慢速响应超时后回退内置，不会一直停留在刷新中', async () => {
    vi.useFakeTimers()
    try {
      const slow: LiveFetch = async (_url, init) => {
        const signal = init?.signal as AbortSignal
        return {
          ok: true,
          status: 200,
          headers: { get: () => String(Buffer.byteLength(JSON.stringify(FEED))) },
          json: async () => FEED,
          arrayBuffer: () =>
            new Promise<ArrayBuffer>((_resolve, reject) => {
              const abort = () => {
                const err = new Error('aborted')
                err.name = 'AbortError'
                reject(err)
              }
              if (signal.aborted) abort()
              else signal.addEventListener('abort', abort, { once: true })
            })
        }
      }
      const service = new OnlineUpdates({
        userDataDir: tempDir(),
        allowedCodes: ALLOWED,
        appVersion: '5.0.0',
        fetchImpl: slow
      })
      const pending = service.checkFrontier()
      await vi.advanceTimersByTimeAsync(20_000)
      const state = await pending
      expect(state.frontier.status.refreshing).toBe(false)
      expect(state.frontier.status.error).toBe('请求超时')
      expect(state.frontier.status.dataSource).toBe('builtin')
    } finally {
      vi.useRealTimers()
    }
  })

  it('偏好写入磁盘且拒绝非法参数', async () => {
    const dir = tempDir()
    const service = new OnlineUpdates({ userDataDir: dir, allowedCodes: ALLOWED, appVersion: '5.0.0' })
    await expect(service.setPrefs({ frontierSourceUrl: 'http://insecure.test/feed' })).rejects.toThrow()
    await expect(service.setPrefs({ frontierIntervalHours: 5 })).rejects.toThrow()
    await expect(service.setPrefs({ frontierAutoUpdate: 'yes' })).rejects.toThrow()
    const state = await service.setPrefs({ frontierAutoUpdate: false, frontierIntervalHours: 72 })
    expect(state.prefs.frontierAutoUpdate).toBe(false)
    expect(state.prefs.frontierIntervalHours).toBe(72)
  })
})

describe('OnlineUpdates 应用更新：检查 → 下载校验 → 明确确认安装', () => {
  const installer = Buffer.from('fake-installer-bytes-for-update-test', 'utf-8')
  const digest = `sha256:${crypto.createHash('sha256').update(installer).digest('hex')}`
  const assetUrl = 'https://github.com/YoreEcho/study-planner/releases/download/v5.1.0/StudyPlanner-Setup-5.1.0.exe'
  const release = {
    tag_name: 'v5.1.0',
    name: '学习计划助手 v5.1.0',
    body: '## 更新说明\n- 自动联网更新',
    html_url: 'https://github.com/YoreEcho/study-planner/releases/tag/v5.1.0',
    published_at: '2026-12-20T00:00:00Z',
    assets: [{ name: 'StudyPlanner-Setup-5.1.0.exe', size: installer.byteLength, browser_download_url: assetUrl, digest }]
  }

  it('发现新版本；下载失败可重试；下载校验完成后不自动启动安装器，只有显式调用才启动', async () => {
    const dir = tempDir()
    let downloadOk = false
    let releaseTag = 'v5.1.0'
    const fetchImpl: LiveFetch = async (url) => {
      if (url === APP_RELEASE_API) return jsonResponse({ ...release, tag_name: releaseTag })
      if (url === assetUrl) {
        if (!downloadOk) return { ...jsonResponse({}, 503), arrayBuffer: async () => Uint8Array.from([]).buffer }
        return binaryResponse(installer)
      }
      throw new Error(`unexpected url: ${url}`)
    }
    const spawned: Array<{ file: string; args: string[]; opts: Record<string, unknown> }> = []
    let quitCalls = 0
    const service = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl,
      now: () => new Date('2026-12-20T04:00:00.000Z'),
      spawnImpl: (file, args, opts) => {
        spawned.push({ file, args, opts })
        return { unref: () => undefined }
      },
      quitImpl: () => {
        quitCalls += 1
      }
    })
    let state = await service.checkAppUpdate()
    expect(state.appUpdate.status).toBe('available')
    expect(state.appUpdate.latestVersion).toBe('5.1.0')
    expect(state.appUpdate.assetName).toBe('StudyPlanner-Setup-5.1.0.exe')
    expect(state.appUpdate.canInstall).toBe(false)
    expect(state.appUpdate.releaseNotes).toContain('自动联网更新')
    expect(spawned).toHaveLength(0)

    // 第一次下载失败：保留可重试状态与 activeAsset
    state = await service.downloadAppUpdate()
    expect(state.appUpdate.status).toBe('available')
    expect(state.appUpdate.error).toContain('HTTP 503')
    expect(state.appUpdate.canInstall).toBe(false)
    expect(spawned).toHaveLength(0)

    // 重试成功：大小与 SHA-256 校验通过，但仅变为 downloaded，不自动安装
    downloadOk = true
    state = await service.downloadAppUpdate()
    expect(state.appUpdate.status).toBe('downloaded')
    expect(state.appUpdate.canInstall).toBe(true)
    expect(state.appUpdate.downloadProgress).toBe(100)
    expect(spawned).toHaveLength(0)
    expect(quitCalls).toBe(0)
    const downloadedFiles = fs
      .readdirSync(path.join(dir, 'updates'), { recursive: true })
      .map((x) => String(x))
      .filter((x) => x.endsWith('Setup-5.1.0.exe'))
    expect(downloadedFiles.length).toBe(1)

    // 再次定时检查不会覆盖已下载状态
    releaseTag = 'v5.1.0'
    state = await service.checkAppUpdate()
    expect(state.appUpdate.status).toBe('downloaded')
    expect(state.appUpdate.canInstall).toBe(true)

    // 只有调用方明确调用安装才启动安装器并请求退出
    await service.installAppUpdate()
    expect(spawned).toHaveLength(1)
    expect(spawned[0].file.endsWith('StudyPlanner-Setup-5.1.0.exe')).toBe(true)
    expect(fs.existsSync(spawned[0].file)).toBe(true)
    expect(spawned[0].args).toEqual([])
    expect(spawned[0].opts.detached).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 320))
    expect(quitCalls).toBe(1)
  })

  it('已是最新版本时保持 up-to-date；无安装包的新版本不可自动下载', async () => {
    const dir = tempDir()
    const fetchImpl: LiveFetch = async (url) => {
      if (url === APP_RELEASE_API) {
        return jsonResponse({ ...release, tag_name: 'v5.0.0', assets: [{ name: 'portable.zip', browser_download_url: 'https://github.com/x/p.zip' }] })
      }
      throw new Error('unexpected')
    }
    const service = new OnlineUpdates({ userDataDir: dir, allowedCodes: ALLOWED, appVersion: '5.0.0', fetchImpl })
    let state = await service.checkAppUpdate()
    expect(state.appUpdate.status).toBe('up-to-date')
    expect(state.appUpdate.latestVersion).toBe('5.0.0')
    await expect(service.downloadAppUpdate()).rejects.toThrow('没有可下载')

    const newerNoAsset = await new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl: async (url) => {
        if (url === APP_RELEASE_API) return jsonResponse({ ...release, assets: [] })
        throw new Error('unexpected')
      }
    }).checkAppUpdate()
    expect(newerNoAsset.appUpdate.status).toBe('available')
    expect(newerNoAsset.appUpdate.assetName).toBeNull()
    expect(newerNoAsset.appUpdate.canInstall).toBe(false)
  })

  it('检查失败（离线/DNS/HTTP）不阻塞离线使用；仍保留当前版本', async () => {
    const dir = tempDir()
    const service = new OnlineUpdates({
      userDataDir: dir,
      allowedCodes: ALLOWED,
      appVersion: '5.0.0',
      fetchImpl: async () => {
        throw new Error('getaddrinfo ENOTFOUND api.github.com')
      }
    })
    const state = await service.checkAppUpdate()
    expect(state.appUpdate.status).toBe('error')
    expect(state.appUpdate.currentVersion).toBe('5.0.0')
    expect(state.appUpdate.error).toContain('ENOTFOUND')
    expect(state.appUpdate.canInstall).toBe(false)
  })
})
