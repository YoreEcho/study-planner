import { afterEach, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { OnlineUpdates, APP_RELEASE_API, type LiveFetch } from '../../electron/onlineUpdates'

const roots: string[] = []
afterEach(() => { for (const d of roots.splice(0)) fs.rmSync(d,{recursive:true,force:true}) })
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const map = (tail: string) => gzipSync(JSON.stringify({version:'2',files:[{name:'file', offset:0, sizes:[6,3],checksums:['A'.repeat(24),tail.repeat(24)]}]}))
async function run(mode: string) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'delta-')))
  roots.push(home)
  const dir = path.join(home,'updates')
  fs.mkdirSync(dir)
  const old = Buffer.from('sharedold'), next = Buffer.from('sharednew')
  const name = 'study-planner-setup-6.1.0.exe', prev = path.join(dir,'study-planner-setup-6.0.0.exe')
  fs.writeFileSync(prev,mode==='badBase' ? 'sharedBAD' : old)
  fs.writeFileSync(prev+'.blockmap',map('B'))
  const root = 'https://github.com/YoreEcho/study-planner/releases'
  const url = root+'/download/v6.1.0/'+name
  const asset = {name,size:9,digest:'sha256:'+sha(next),browser_download_url:url}
  const block = {name:name+'.blockmap',size:map('C').length,digest:'sha256:'+sha(map('C')),browser_download_url:url+'.blockmap'}
  if (mode==='missing') block.digest=''
  if (mode==='cross') block.browser_download_url = block.browser_download_url.replace('v6.1.0','v6.2.0')
  const calls: string[] = []
  const fetchImpl: LiveFetch = async (u, init) => {
    if (u===APP_RELEASE_API) return Response.json({tag_name:'v6.1.0',html_url:root+'/tag/v6.1.0',assets:mode==='duplicate'?[asset,block,block]:[asset,block]})
    if (u===url+'.blockmap') { calls.push('map'); if(mode==='gone') return new Response(null,{status:404}); if(mode==='replace') fs.writeFileSync(prev,'ALTERED!!'); return new Response(map(mode==='badMap'?'X':'C'),{headers:{'Content-Length':String(block.size)}}) }
    expect(u).toBe(url)
    const range = new Headers(init?.headers as HeadersInit).get('range')
    calls.push(range || 'full')
    if (!range || mode==='unsupported') return new Response(next)
    if (mode==='short') return new Response('xx',{status:206,headers:{'Content-Range':'bytes 6-8/9','Content-Length':'3'}})
    if (mode==='redirect') return new Response(null,{status:302,headers:{location:'https://example.org/asset'}})
    if (mode==='cancel') {
      service.cancelAppUpdate()
      throw new Error('cancel')
    }
    return new Response(mode==='corrupt'?'xxx':'new',{status:206,headers:{
      'Content-Range':mode==='badRange'?'bytes 0-2/9':'bytes 6-8/9','Content-Length':'3'
    }})
  }
  const service = new OnlineUpdates({userDataDir:home,spawnImpl(){throw Error('unexpected launch')},appVersion:'6.0.0',fetchImpl,
    deltaBase:mode==='noPins'?undefined:{version:mode==='wrongVersion'?'5.0.0':'6.0.0',size:9,sha256:sha(old),mapSha256:sha(map(mode==='badLocalMap'?'A':'B'))}})
  await service.checkAppUpdate()
  const [a,b] = await Promise.all([service.downloadAppUpdate(),service.downloadAppUpdate()])
  expect(a.appUpdate).toEqual(b.appUpdate)
  const state=a.appUpdate
  const target = path.join(dir,name)
  expect(fs.existsSync(target+'.part')).toBe(false)
  if (state.canInstall) expect(fs.readFileSync(target)).toEqual(next)
  else expect(fs.existsSync(target)).toBe(false)
  if(mode==='tamper'){
    expect(state.canInstall).toBe(true)
    fs.writeFileSync(target,'sharedBAD')
    await expect(service.installAppUpdate()).rejects.toThrow(/校验失败/)
    expect(service.getState().appUpdate.canInstall).toBe(false)
  }
  return {calls,ready:state.canInstall}
}
it('reuses only verified blocks',async()=>expect(await run('ok')).toEqual({calls:['map','bytes=6-8'],ready:true}))
for (const mode of ['duplicate','badBase','cross','missing','noPins','wrongVersion','badLocalMap']) it('only full on '+mode,async()=>expect(await run(mode)).toEqual({calls:['full'],ready:true}))
it('uses full when range unsupported',async()=>expect(await run('unsupported')).toEqual({calls:['map','bytes=6-8','full'],ready:true}))
for (const mode of ['replace','badMap','corrupt','badRange','redirect','short','cancel']) it('refuses '+mode,async()=>{
  const r=await run(mode)
  expect(r.ready).toBe(false)
  expect(r.calls).toEqual(mode==='badMap'?['map']:['map','bytes=6-8'])
})

it('missing remote index falls back to full',async()=>expect(await run('gone')).toEqual({calls:['map','full'],ready:true}))
it('rejects post-download tampering before launch',async()=>{await run('tamper')})
