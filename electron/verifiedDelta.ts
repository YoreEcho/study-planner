import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import type { ReleaseAsset } from '../src/lib/appUpdate'
import type { LiveFetch } from './onlineUpdates'
import { fetchAsset, MissingReleaseAsset } from './releaseChannel'

// Supplied only by a trusted main-process build. Never read pins from the download directory.
export interface DeltaBase {
  version: string
  size: number
  sha256: string
  mapSha256: string
}

const unzip = promisify(gunzip)
const mapLimit = 1024 * 1024
const chunkLimit = 4 * mapLimit
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
function invalid(): never { throw new Error('增量数据校验失败') }

async function parseMap(raw: Buffer, pin: string, size: number) {
  if (!raw.length || raw.length > mapLimit || hash(raw) !== pin) invalid()
  const map = JSON.parse((await unzip(raw, { maxOutputLength: chunkLimit })).toString())
  const file = map?.files?.[0]
  if (map?.version !== '2' || !Array.isArray(map.files) || map.files.length !== 1 ||
      file?.offset !== 0 || file.name !== 'file' || !Array.isArray(file.sizes) ||
      !Array.isArray(file.checksums) || !file.sizes.length || file.sizes.length > 100000 ||
      file.sizes.length !== file.checksums.length) invalid()
  let offset = 0
  const blocks: { key: string; length: number; position: number }[] = []
  for (const [i, length] of file.sizes.entries()) {
    const checksum = file.checksums[i]
    if (!Number.isSafeInteger(length) || length <= 0 || length > mapLimit ||
        typeof checksum !== 'string' || !/^[A-Za-z0-9+/]{24}$/.test(checksum)) invalid()
    blocks.push({ key: checksum + ':' + length, length, position: offset })
    offset += length
  }
  if (offset !== size) invalid()
  return blocks
}

type Blocks = Awaited<ReturnType<typeof parseMap>>
function plan(previous: Blocks, target: Blocks) {
  const local = new Map(previous.map(b => [b.key, b.position]))
  const jobs: { reuse: boolean; position: number; length: number }[] = []
  for (const block of target) {
    const saved = local.get(block.key)
    const position = saved ?? block.position
    const reuse = saved !== undefined
    const last = jobs[jobs.length - 1]
    if (last && last.reuse === reuse && last.position + last.length === position &&
        last.length + block.length <= chunkLimit) last.length += block.length
    else jobs.push({ reuse, position, length: block.length })
  }
  return jobs
}

async function remote(fetcher: LiveFetch, url: string, length: number, signal: AbortSignal,
                      range?: { start: number; total: number }) {
  const span = range && range.start + '-' + (range.start + length - 1)
  const res = await fetchAsset(fetcher, url, signal, span)
  const reader = (res.body as ReadableStream<Uint8Array> | null)?.getReader?.()
  if (!reader) invalid()
  try {
    if (range && res.status === 200) return null
    if (range && (res.status !== 206 || res.headers?.get('content-range') !== 'bytes ' + span + '/' + range.total)) invalid()
    if (res.headers?.get('content-length') !== String(length) || res.headers.get('content-encoding')) invalid()
    const bytes = Buffer.alloc(length)
    let count = 0
    for (;;) {
      signal.throwIfAborted()
      const chunk = await reader.read()
      if (chunk.done) break
      if (count + chunk.value.length > length) invalid()
      bytes.set(chunk.value, count)
      count += chunk.value.length
    }
    if (count !== length) invalid()
    return bytes
  } finally { void reader.cancel().catch(() => {}) }
}

async function localFile(file: string, max: number) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > max || stat.nlink !== 1 || await fs.realpath(file) !== file) invalid()
  const handle = await fs.open(file, 'r')
  try {
    const current = await handle.stat()
    if (current.ino !== stat.ino || current.dev !== stat.dev || current.size !== stat.size) invalid()
    return handle
  } catch (e) { await handle.close(); throw e }
}

// False selects the standard full download. Every successful path still runs verifyInstaller.
export async function tryDelta(base: DeltaBase | undefined, version: string, asset: ReleaseAsset,
  part: string, fetcher: LiveFetch, signal: AbortSignal, progress: (percent: number) => void): Promise<boolean> {
  const target = asset.blockmap
  if (!base || !target || !Number.isSafeInteger(target.size) || target.size <= 0 || target.size > mapLimit ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 800 * mapLimit || version !== base.version || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version) ||
      !Number.isSafeInteger(base.size) || base.size <= 0 || base.size > 800 * mapLimit) return false
  const pathOld = path.join(path.dirname(part), 'study-planner-setup-' + version + '.exe')
  const old = await localFile(pathOld, base.size).catch(() => null)
  if (!old) return false
  try {
    const previous = await (async () => {
      const index = await localFile(pathOld + '.blockmap', mapLimit)
      try {
        const size = (await index.stat()).size
        if (size <= 0 || size > mapLimit) invalid()
        const buf = Buffer.alloc(size)
        if ((await index.read(buf, 0, buf.length, 0)).bytesRead !== buf.length) invalid()
        return await parseMap(buf, base.mapSha256, base.size)
      } finally { await index.close() }
    })().catch(() => null)
    signal.throwIfAborted()
    if (!previous) return false
    const digest = createHash('sha256')
    for await (const chunk of old.createReadStream({ start: 0, end: base.size - 1, autoClose: false, signal })) digest.update(chunk)
    signal.throwIfAborted()
    if ((await old.stat()).size !== base.size || digest.digest('hex') !== base.sha256) return false
    let raw: Buffer | null
    try {
      raw = await remote(fetcher, asset.url + '.blockmap', target.size, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof MissingReleaseAsset) return false
      throw error
    }
    if (!raw) invalid()
    const jobs = plan(previous, await parseMap(raw, target.sha256, asset.size))
    const requests = jobs.filter(j => !j.reuse)
    if (requests.length > 64 || requests.length === jobs.length) return false
    signal.throwIfAborted()
    const output = await fs.open(part, 'wx')
    let written = 0
    try {
      for (const job of jobs) {
        signal.throwIfAborted()
        const data = job.reuse ? Buffer.alloc(job.length) :
          await remote(fetcher, asset.url, job.length, signal, { start: job.position, total: asset.size })
        if (!data) return false
        if (job.reuse && (await old.read(data, 0, data.length, job.position)).bytesRead !== data.length) invalid()
        await output.writeFile(data)
        written += data.length
        progress(Math.min(99, Math.floor(100 * written / asset.size)))
      }
      if (written !== asset.size) invalid()
      return true
    } finally {
      await output.close()
      if (written !== asset.size) await fs.rm(part, { force: true })
    }
  } finally { await old.close() }
}
