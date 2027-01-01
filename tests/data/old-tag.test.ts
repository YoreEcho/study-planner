import { it,expect } from 'vitest'
import { mkdtempSync,writeFileSync,realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { trustedBase } from '../../electron/trustedBase'
import { ReleaseChannel } from '../../electron/releaseChannel'
import { supportsRecovery } from '../../electron/updateGuard'

const sha=(v:string)=>createHash('sha256').update(v).digest('hex')
const name='study-planner-setup-5.13.1.exe',repo='https://github.com/YoreEcho/study-planner/releases'
const url=repo+'/download/v5.13.1/'+name
async function run(mode:string){
 const home=realpathSync.native(mkdtempSync(join(tmpdir(),'verified-')))
 writeFileSync(join(home,name),mode==='tamper'?'bad':'old')
 const a={name,size:3,browser_download_url:url,digest:'sha256:'+sha('old')}
 const map={name:name+'.blockmap',size:3,browser_download_url:url+'.blockmap',digest:'sha256:'+sha('idx')}
 if(mode==='missing') a.digest=''
 if(mode==='foreign') a.browser_download_url='https://example.com/'+name
 if(mode==='cross') map.browser_download_url=url.replace('v5.13.1','v6.0.0')+'.blockmap'
 const channel=new ReleaseChannel(),ctrl=new AbortController(),calls:string[]=[]
 const result=await trustedBase(home,'5.13.1',async(u,o)=>{
   calls.push(u)
   if(u===url+'.blockmap')return new Response(mode==='corrupt'?'BAD':'idx')
   if(mode==='abort'){ctrl.abort();throw Error('abort')}
   if(mode==='throttle')return new Response('',{status:429,headers:{'retry-after':'600'}})
   if(o?.redirect!=='error')throw Error('untrusted redirect')
   return Response.json({tag_name:mode==='wrong'?'v5.13.2':'v5.13.1',prerelease:mode==='pre',html_url:repo+'/tag/v5.13.1',assets:[a,map]})
 },ctrl.signal,channel)
 expect(calls[0]).toBe('https://api.github.com/repos/YoreEcho/study-planner/releases/tags/v5.13.1')
 if(mode==='throttle')expect(channel.retryAt).toBeGreaterThan(Date.now())
 return result
}
it('only accepts both digests from the installed stable tag',async()=>{
 expect((await run('ok'))?.delta?.mapSha256).toBe(sha('idx'))
 expect(supportsRecovery()).toBe(false)
})
for(const m of ['wrong','tamper','foreign','missing','pre','throttle'])it('no automatic rollback '+m,async()=>expect(await run(m)).toBeUndefined())
for(const m of ['cross','corrupt'])it('only full recovery '+m,async()=>expect((await run(m))?.delta).toBeUndefined())
it('cancellation is not a fallback',async()=>{await expect(run('abort')).rejects.toThrow()})
