import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { LiveFetch } from './onlineUpdates'
import { fetchAsset, ReleaseChannel } from './releaseChannel'
import type { DeltaBase } from './verifiedDelta'

export type TrustedBase = { file: string; sha256: string; version: string; delta?: DeltaBase }

// Only the fixed official repository can attest the cached previous installer.
// The cache is input, never a source of trust. Missing metadata leaves full download available.
export async function trustedBase(dir: string, version: string, fetcher: LiveFetch, outer: AbortSignal,
  channel: ReleaseChannel): Promise<TrustedBase | undefined> {
  if (!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version) || channel.retryAt > Date.now()) return
  const name = 'study-planner-setup-' + version + '.exe'
  const file = path.resolve(dir, name)
  const signal = AbortSignal.any([outer, AbortSignal.timeout(30000)])
  try {
    const info = await fs.lstat(file)
    if (!info.isFile() || info.nlink !== 1 || info.size <= 0 || info.size > 800*1024*1024 || await fs.realpath(file) !== file) return
    const tag = 'v' + version
    const res = await fetcher('https://api.github.com/repos/YoreEcho/study-planner/releases/tags/' + tag,
      { method: 'GET', redirect: 'error', signal, headers: { Accept: 'application/vnd.github+json' } })
    if ((res as Response).redirected || res.status !== 200) {
      if (res.status === 403 || res.status === 429) {
        await channel.check(res, async () => { throw Error('No latest fallback for exact tag') }, version, Date.now()).catch(() => {})
      } else void (res.body as ReadableStream | undefined)?.cancel?.().catch(() => {})
      return
    }
    const release = await new ReleaseChannel().check(res, fetcher, version, Date.now())
    const a = release.asset
    if (release.tag !== tag || !a || a.name !== name || a.size !== info.size || !a.digest || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return
    const digest = createHash('sha256')
    const h = await fs.open(file, 'r')
    try {
      const current = await h.stat()
      if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size) return
      for await (const chunk of h.createReadStream({ signal, end: info.size - 1, autoClose: false })) digest.update(chunk)
    } finally { await h.close() }
    const sha256 = digest.digest('hex')
    if ('sha256:' + sha256 !== a.digest) return
    const result: TrustedBase = {file, version, sha256}
    if (!a.blockmap) return result
    const map = a.blockmap
    const index = file + '.blockmap'
    try {
      if (!await fs.lstat(index).catch(() => null)) {
        const response = await fetchAsset(fetcher, a.url + '.blockmap', signal)
        const reader = (response.body as ReadableStream<Uint8Array>)?.getReader?.()
        if (!reader) return result
        const buf = Buffer.alloc(map.size)
        let len = 0
        try {
          for (;;) {
            signal.throwIfAborted()
            const chunk = await reader.read()
            if (chunk.done) break
            if (len + chunk.value.length > map.size) return result
            buf.set(chunk.value, len)
            len += chunk.value.length
          }
        } finally { void reader.cancel().catch(() => {}) }
        if (len !== map.size || createHash('sha256').update(buf).digest('hex') !== map.sha256) return result
        await fs.writeFile(index, buf, {flag:'wx'})
      }
      // tryDelta independently rechecks both files before using any blocks.
      result.delta = {version, size: a.size, sha256, mapSha256: map.sha256}
    } catch { outer.throwIfAborted() }
    return result
  } catch { outer.throwIfAborted(); return }
}
