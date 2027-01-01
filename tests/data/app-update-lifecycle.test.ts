import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { APP_RELEASE_API, OnlineUpdates, type LiveFetch } from '../../electron/onlineUpdates'

const bytes = Buffer.from('test-only')
const name = 'study-planner-setup-6.1.0.exe'
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fixture(hash = digest) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-update-'))
  dirs.push(dir)
  const target = path.join(dir, 'updates', name)
  const release = {
    tag_name: 'v6.1.0',
    html_url: 'https://github.com/YoreEcho/study-planner/releases/tag/v6.1.0',
    assets: [{ name, size: bytes.length, digest: hash, browser_download_url: 'https://github.com/YoreEcho/study-planner/releases/download/v6.1.0/' + name }]
  }
  const download = vi.fn<LiveFetch>(async () => new Response(bytes))
  const fetchImpl: LiveFetch = async (url, init) =>
    url === APP_RELEASE_API ? Response.json(release) : download(url, init)
  const quit = vi.fn()
  const spawn = vi.fn(() => Object.assign(new EventEmitter(), { unref: vi.fn() }))
  const create = () => new OnlineUpdates({
    userDataDir: dir, appVersion: '6.0.0', fetchImpl, spawnImpl: spawn, quitImpl: quit
  })
  return { create, target, spawn, download, quit }
}

it('取消正在读取的响应体，清除半包，同一版本可重试', async () => {
  const { create, target, download } = fixture()
  const service = create()
  await service.checkAppUpdate()
  download.mockImplementationOnce(async (_, init) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 2))
      const signal = init!.signal as AbortSignal
      signal.addEventListener('abort', () => controller.error(new Error('aborted')))
    }
  })))
  const pending = service.downloadAppUpdate()
  await vi.waitFor(() => expect(service.getState().appUpdate.downloadProgress).toBeGreaterThan(0))
  await service.cancelAppUpdate()
  expect((await pending).appUpdate).toMatchObject({ status: 'available', error: null, canInstall: false })
  expect(fs.existsSync(target + '.part')).toBe(false)
  expect(fs.existsSync(target)).toBe(false)
  expect((await service.downloadAppUpdate()).appUpdate.status).toBe('downloaded')
})

it('仅按最新发布摘要恢复缓存，安装前拦截同大小篡改', async () => {
  const { create, download, target, spawn } = fixture()
  const first = create()
  await first.checkAppUpdate()
  await first.downloadAppUpdate()
  const next = create()
  expect((await next.checkAppUpdate()).appUpdate.status).toBe('downloaded')
  expect(download).toHaveBeenCalledTimes(1)
  fs.writeFileSync(target, Buffer.alloc(bytes.length))
  await expect(next.installAppUpdate()).rejects.toThrow('校验')
  expect(spawn).not.toHaveBeenCalled()
  expect(next.getState().appUpdate).toMatchObject({ status: 'available', canInstall: false })
  expect((await create().checkAppUpdate()).appUpdate.status).toBe('available')
})

it.each(['', 'sha256:abcd', 'sha256:' + '0'.repeat(64)])('摘要不可用或不匹配时拒绝安装 %s', async hash => {
  const { create, target } = fixture(hash)
  const service = create()
  await service.checkAppUpdate()
  if (service.getState().appUpdate.assetName) await service.downloadAppUpdate()
  expect(service.getState().appUpdate.canInstall).toBe(false)
  expect(fs.existsSync(target)).toBe(false)
})

it('安装器启动报错时保留已验证文件与当前应用，允许再次确认', async () => {
  const { create, spawn, quit } = fixture()
  const service = create()
  await service.checkAppUpdate()
  await service.downloadAppUpdate()
  spawn.mockImplementationOnce(() => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
    queueMicrotask(() => child.emit('error', new Error('spawn error')))
    return child
  })
  await expect(service.installAppUpdate()).rejects.toThrow('spawn error')
  expect(service.getState().appUpdate.canInstall).toBe(true)
  expect(quit).not.toHaveBeenCalled()
})


it('收到响应头后仍受 15 分钟超时约束，超时可重试', async () => {
  const { create, target, download } = fixture()
  const service = create()
  await service.checkAppUpdate()
  let reading!: () => void
  const started = new Promise<void>(resolve => { reading = resolve })
  download.mockImplementationOnce(async (_, init) => new Response(new ReadableStream({
    start(controller) {
      const signal = init!.signal as AbortSignal
      signal.addEventListener('abort', () => controller.error(new Error('aborted')))
    },
    pull() { reading() }
  }, { highWaterMark: 0 })))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const pending = service.downloadAppUpdate()
    await started
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    const { appUpdate } = await pending
    expect(appUpdate.status).toBe('available')
    expect(appUpdate.error).toContain('超时')
    expect(fs.existsSync(target + '.part')).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

it('并发确认只启动一次，收到 spawn 事件后才安排退出', async () => {
  const { create, spawn, quit } = fixture()
  const service = create()
  await service.checkAppUpdate()
  await service.downloadAppUpdate()
  const pending = service.installAppUpdate()
  await expect(service.installAppUpdate()).rejects.toThrow('正在启动')
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
  expect(quit).not.toHaveBeenCalled()
  vi.useFakeTimers()
  try {
    spawn.mock.results[0].value.emit('spawn')
    await pending
    await vi.advanceTimersByTimeAsync(250)
    expect(quit).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it.each(['header','stream'])('大小不符时立即停止接收响应，撤销安装资格并清理半包 %s', async mode => {
  const { create, target, download, spawn } = fixture()
  const cancelled = vi.fn()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(Buffer.alloc(bytes.length + 1)) },
    cancel: cancelled
  })
  download.mockResolvedValueOnce(new Response(stream, {
    headers: mode === 'header' ? { 'content-length': String(bytes.length + 1) } : {}
  }))
  const service = create()
  await service.checkAppUpdate()
  const state = (await service.downloadAppUpdate()).appUpdate
  expect(state).toMatchObject({ status: 'available', assetName: null, canInstall: false })
  expect(fs.existsSync(target + '.part')).toBe(false)
  expect(fs.existsSync(target)).toBe(false)
  await expect(service.installAppUpdate()).rejects.toThrow()
  expect(spawn).not.toHaveBeenCalled()
  expect(cancelled).toHaveBeenCalledTimes(1)
})
