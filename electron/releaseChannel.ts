import { createHash } from 'node:crypto'
import { isNewerVersion, parseLatestRelease, type ParsedRelease } from '../src/lib/appUpdate'
import type { LiveFetch, LiveFetchResponse } from './onlineUpdates'

const base = 'https://github.com/YoreEcho/study-planner/releases'
export const releasePage = base + '/latest'
const stable = /^v(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})\.(?:0|[1-9]\d{0,7})$/
const limit = 800 * 1024 * 1024
const cdn = /^https:\/\/release-assets\.githubusercontent\.com\/github-production-release-asset\/[0-9]+\/[a-f0-9-]+(?:\?[^#\s]+)?$/i

async function bytes(res: LiveFetchResponse, cap: number): Promise<Buffer> {
  const reader = (res.body as ReadableStream<Uint8Array> | undefined)?.getReader?.()
  const tooBig = new Error('发布信息超过大小限制')
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer!())
    if (buf.length > cap) throw tooBig
    return buf
  }
  const parts: Uint8Array[] = []
  let size = 0
  try {
    if (Number(res.headers?.get('content-length')) > cap) throw tooBig
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return Buffer.concat(parts)
      size += chunk.value.length
      if (size > cap) throw tooBig
      parts.push(chunk.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function manual(fetcher: LiveFetch, url: string, signal: AbortSignal, range?: string) {
  const headers = range ? { Range: 'bytes=' + range, 'Accept-Encoding': 'identity' } : undefined
  const res = await fetcher(url, { method: 'GET', redirect: 'manual', signal, ...(headers && { headers }) })
  if ((res as Response).redirected) throw Error('发布地址发生未授权跳转')
  return res
}

export class MissingReleaseAsset extends Error {}

export async function fetchAsset(fetcher: LiveFetch, url: string, signal: AbortSignal, range?: string) {
  let res = await manual(fetcher, url, signal, range)
  if ([301,302,303,307,308].includes(res.status)) {
    const target = res.headers?.get('location')
    await (res.body as ReadableStream | null)?.cancel?.()
    if (!target || !cdn.test(target)) throw Error('附件跳转地址不可信')
    res = await manual(fetcher, target, signal, range)
  }
  if (res.status !== 200 && !(range && res.status === 206)) {
    void (res.body as ReadableStream | null)?.cancel?.().catch(() => {})
    if (res.status >= 300 && res.status < 400) throw Error('拒绝多次附件跳转')
    if (res.status === 404 || res.status === 410) throw new MissingReleaseAsset('附件不可用，HTTP ' + res.status)
    throw Error('下载附件失败，HTTP ' + res.status)
  }
  return res
}

function singleSum(lines: string[], name: string) {
  const matches = lines.filter(line => line.endsWith('  ' + name))
  if (matches.length !== 1) throw Error('发布摘要缺失或重复')
  return matches[0].slice(0, 64).toLowerCase()
}

async function publicRelease(fetcher: LiveFetch, current: string, signal: AbortSignal): Promise<ParsedRelease> {
  const latest = await manual(fetcher, releasePage, signal)
  const htmlUrl = latest.headers?.get('location') ?? ''
  await (latest.body as ReadableStream | null)?.cancel?.()
  const tag = htmlUrl.slice((base + '/tag/').length)
  if (latest.status !== 302 || !stable.test(tag) || htmlUrl !== base + '/tag/' + tag || isNewerVersion(current, tag))
    throw Error('公开发布版本无效或早于当前版本')
  const version = tag.slice(1)
  const name = 'study-planner-setup-' + version + '.exe'
  const dir = base + '/download/' + tag + '/'
  const get = async (file: string) => bytes(await fetchAsset(fetcher, dir + file, signal), 65536)
  const raw = await get('latest.yml')
  const lines = (await get('SHA256SUMS.txt')).toString().trimEnd().split(/\r?\n/)
  if (lines.some(line => !/^[a-f0-9]{64}  [^/\\\r\n]+$/i.test(line)) ||
      singleSum(lines, 'latest.yml') !== createHash('sha256').update(raw).digest('hex'))
    throw Error('发布清单摘要不一致')
  // 只接受本项目 electron-builder 的单安装包格式，不解析任意 YAML。
  const fields = raw.toString().trimEnd().split(/\r?\n/)
  const sha512 = fields[3]?.slice('    sha512: '.length)
  const size = Number(fields[4]?.slice('    size: '.length))
  const publishedAt = fields[7]?.match(/^releaseDate: '(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)'$/)?.[1]
  if (fields.length !== 8 || fields[0] !== 'version: ' + version || fields[1] !== 'files:' ||
      fields[2] !== '  - url: ' + name || !/^[A-Za-z0-9+/]{86}==$/.test(sha512) ||
      fields[3] !== '    sha512: ' + sha512 || fields[4] !== '    size: ' + size ||
      !Number.isSafeInteger(size) || size <= 0 || size > limit || fields[5] !== 'path: ' + name ||
      fields[6] !== 'sha512: ' + sha512 || !publishedAt || !Number.isFinite(Date.parse(publishedAt)))
    throw Error('发布清单与稳定版本不一致')
  return { tag, title: tag, notes: '', htmlUrl, publishedAt,
    asset: { name, size, url: dir + name, digest: 'sha256:' + singleSum(lines, name), sha512 } }
}

export class ReleaseChannel {
  retryAt = 0
  private failures = 0
  async check(res: LiveFetchResponse, fetcher: LiveFetch, current: string, now: number): Promise<ParsedRelease> {
    this.retryAt = 0
    if (res.ok) {
      this.failures = 0
      const raw = JSON.parse((await bytes(res, 1024 * 1024)).toString())
      const release = parseLatestRelease(raw)
      if (!release || !stable.test(release.tag) || raw.draft || raw.prerelease)
        throw Error('Release 响应不是有效稳定版本')
      const { asset, tag } = release
      const page = base + '/tag/' + tag
      if (release.htmlUrl !== page || !asset || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
          asset.size > limit || !['study-planner-setup-', 'StudyPlanner-Setup-'].some(prefix =>
            asset.name === prefix + tag.slice(1) + '.exe') || asset.url !== base + '/download/' + tag + '/' + asset.name)
        release.asset = null
      if (release.asset && Array.isArray(raw.assets)) {
        const exe = release.asset
        const maps = raw.assets.filter((a: { name?: string } | null) => a?.name === exe.name + '.blockmap')
        const map = maps[0]
        if (maps.length === 1 && map.browser_download_url === exe.url + '.blockmap' &&
            Number.isSafeInteger(map.size) && map.size > 0 && map.size <= 1024 * 1024 &&
            typeof map.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(map.digest)) {
          exe.blockmap = { size: map.size, sha256: map.digest.slice(7) }
        }
      }
      release.htmlUrl = page
      return release
    }
    const header = (key: string) => res.headers?.get(key) ?? ''
    const retry = header('retry-after').trim()
    const reset = header('x-ratelimit-reset')
    if (res.status !== 429 && !(res.status === 403 && (header('x-ratelimit-remaining') === '0' ||
        (retry && (/^\d+$/.test(retry) || Number.isFinite(Date.parse(retry)))) ||
        /(?:api |secondary )?rate limit (?:exceeded|reached)|secondary rate limit/i.test((await bytes(res, 16384)).toString()))))
      throw Error('GitHub 返回 HTTP ' + res.status + (res.status === 403 ? '，访问被拒绝' : res.status === 404 ? '，未找到发布信息' : ''))
    await (res.body as ReadableStream | null)?.cancel?.().catch(() => {})
    const after = /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry)
    const deadline = /^\d+$/.test(reset) ? Number(reset) * 1000 : 0
    const backoff = 60000 * 2 ** Math.min(5, this.failures++)
    this.retryAt = Math.min(now + 86400000, Math.max(now + backoff, after || 0, deadline))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      return await publicRelease(fetcher, current, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) throw Error('公开发布信息请求超时')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

