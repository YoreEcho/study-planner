import { expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { APP_RELEASE_API, OnlineUpdates } from '../../electron/onlineUpdates'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { afterEach } from 'vitest'

const base = 'https://github.com/YoreEcho/study-planner/releases'
const file = 'study-planner-setup-6.0.1.exe'
const dir = base + '/download/v6.0.1/'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const sha = createHash('sha512').update('abc').digest('base64')
const manifest = `version: 6.0.1
files:
  - url: ${file}
    sha512: ${sha}
    size: 3
path: ${file}
sha512: ${sha}
releaseDate: '2026-12-28T18:41:26.556Z'
`
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
function fixture(status = 429, headers: Record<string,string> = {}, body = '', yml = manifest, sums?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rate-test-'))
  dirs.push(root)
  let now = 1000000
  const fetchImpl = vi.fn(async (url: string): Promise<Response> => {
    if (url === APP_RELEASE_API) return new Response(body, { status, headers })
    if (url === base + '/latest') return Response.redirect(base + '/tag/v6.0.1')
    if (url === dir + 'latest.yml') return new Response(yml)
    if (url === dir + 'SHA256SUMS.txt') return new Response(sums ?? hash(yml) + '  latest.yml\n' + hash('abc') + '  ' + file)
    if (url === dir + file) return new Response('abc')
    throw Error('unexpected')
  })
  const s = new OnlineUpdates({ userDataDir: root, appVersion: '6.0.0', now: () => new Date(now), fetchImpl })
  return { s, fetchImpl, advance: (ms: number) => { now += ms } }
}

it.each([[403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1120' }, ''],
  [429, { 'retry-after': '120' }, ''], [403, {}, 'API rate limit exceeded']] as const)('限流 %s 绑定同一 tag、合并请求并复用结果', async (status, headers, body) => {
  const { s, fetchImpl, advance } = fixture(status, headers, body)
  await Promise.all([s.checkAppUpdate(), s.checkAppUpdate()])
  expect(s.getState().appUpdate).toMatchObject({status: 'available', assetName: file, assetSize: 3})
  expect(fetchImpl).toHaveBeenCalledTimes(4)
  advance(59000)
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(4)
  advance(62000)
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(8)
  expect((await s.downloadAppUpdate()).appUpdate.canInstall).toBe(true)
})
it.each([403,404,500])('普通 HTTP %i 不走附件通道', async code => {
  const { s, fetchImpl } = fixture(code)
  expect((await s.checkAppUpdate()).appUpdate.error).toContain(String(code))
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})
it.each([manifest.replace('size: 3','size: -1'), manifest.replace('6.0.1','6.0.2'), manifest + 'path: evil.exe',
  manifest.replace(file,'../' + file),manifest.replace(sha,'x'), 'a'.repeat(70000)])('拒绝损坏清单 %#', async yml => {
  const { s } = fixture(429, {}, '', yml)
  expect((await s.checkAppUpdate()).appUpdate).toMatchObject({assetName:null,canInstall:false,releaseUrl:base+'/latest'})
})
it.each(['', hash('x')+'  latest.yml\n'+hash('abc')+'  '+file, hash(manifest)+'  latest.yml'])('缺失或冲突摘要 %#',async sums=>{
  const { s } = fixture(429, {}, '', manifest, sums)
  await s.checkAppUpdate()
  await expect(s.downloadAppUpdate()).rejects.toThrow()
})
it.each(['https://evil.invalid/tag/v6.0.1',base+'/tag/v6.0.1-beta', base+'/tag/v6.0.1?x',base+'/tag/v5.0.0'])('拒绝跳转 %s',async location=>{
  const {s,fetchImpl}=fixture()
  fetchImpl.mockResolvedValueOnce(new Response('',{status:429})).mockResolvedValueOnce(Response.redirect(location))
  expect((await s.checkAppUpdate()).appUpdate.status).toBe('error')
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(2)
})


it('限流后公开附件通道离线，禁止安装并遵守服务器等待时间', async () => {
  const { s, fetchImpl, advance } = fixture()
  fetchImpl.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '300' } }))
    .mockRejectedValueOnce(Error('offline'))
  expect((await s.checkAppUpdate()).appUpdate).toMatchObject({ status: 'error', retryAt: 1300000, error: 'offline' })
  advance(299999)
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(2)
  await expect(s.installAppUpdate()).rejects.toThrow()
})

it.each(['https://evil.invalid/file', dir + '../v6.0.2/' + file, 'http://release-assets.githubusercontent.com/file'])('阻断异常安装包跳转 %s', async url => {
  const { s, fetchImpl } = fixture()
  await s.checkAppUpdate()
  fetchImpl.mockResolvedValueOnce(Response.redirect(url))
  expect((await s.downloadAppUpdate()).appUpdate).toMatchObject({ assetName: null, canInstall: false })
  expect(fetchImpl).toHaveBeenCalledTimes(5)
})

it('清单 SHA-512 与安装包不一致，即使 SHA-256 正确也拒绝', async () => {
  const yml = manifest.replaceAll(sha, createHash('sha512').update('xyz').digest('base64'))
  const { s } = fixture(429, {}, '', yml)
  await s.checkAppUpdate()
  expect((await s.downloadAppUpdate()).appUpdate).toMatchObject({assetName:null,canInstall:false})
})

it('REST 成功但安装包跨版本，只允许访问发布页', async () => {
  const { s, fetchImpl } = fixture()
  fetchImpl.mockResolvedValueOnce(Response.json({tag_name:'v6.0.1',html_url:base+'/tag/v6.0.1',
    assets:[{name:file,size:3,browser_download_url:base+'/download/v6.0.2/'+file,digest:'sha256:'+hash('abc')}]}))
  expect((await s.checkAppUpdate()).appUpdate).toMatchObject({status:'available',assetName:null})
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})

it('正常 API 的有效结果短时复用，不请求备用通道', async () => {
  const { s, fetchImpl, advance } = fixture()
  fetchImpl.mockImplementation(async () => Response.json({tag_name:'v6.0.1', html_url:base+'/tag/v6.0.1',
    assets:[{name:file, size:3, browser_download_url:dir+file, digest:'sha256:'+hash('abc')}]}))
  expect((await s.checkAppUpdate()).appUpdate.assetName).toBe(file)
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  advance(61000)
  await s.checkAppUpdate()
  expect(fetchImpl).toHaveBeenCalledTimes(2)
})

it('REST 拒绝标记预发布的正式格式 tag', async () => {
  const { s, fetchImpl } = fixture()
  fetchImpl.mockResolvedValueOnce(Response.json({tag_name:'v6.0.1', prerelease:true, html_url:base+'/tag/v6.0.1'}))
  expect((await s.checkAppUpdate()).appUpdate.status).toBe('error')
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})
