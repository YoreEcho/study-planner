const { _electron }=require('playwright'),fs=require('fs'),path=require('path'),os=require('os')
async function one(cwd,id,rate) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sp-rail-'))
 const app=await _electron.launch({cwd,args:['.','--user-data-dir='+root,'--host-resolver-rules=MAP * ~NOTFOUND'],env:{...process.env,TMP:root,TEMP:root,APPDATA:root,LOCALAPPDATA:root}})
 try{
 const p=await app.firstWindow()
 await p.getByText('暂不设置',{exact:true}).click()
 await p.setViewportSize({width:1080,height:730})
 const rail=p.locator('.col-right.rail')
 await rail.waitFor()
 await p.waitForTimeout(500)
 const cdp=await p.context().newCDPSession(p)
 await cdp.send('Emulation.setCPUThrottlingRate',{rate})
 const result=await rail.evaluate(async el=>{
 const tasks=[],frames=[],changes=[]
 const obs=new PerformanceObserver(l=>tasks.push(...l.getEntries().map(e=>e.duration)))
 obs.observe({entryTypes:['longtask']})
 const tick=()=>new Promise(r=>requestAnimationFrame(t=>{frames.push(t);r(t)}))
 await tick()
 for(const slot of [1,0,0,1,0,0,1,0,0]){
 const btn=el.querySelectorAll('.rail-strip')[slot],name=btn.getAttribute('aria-label')
 const start=performance.now()
 btn.click()
 await tick()
 const time=performance.now()-start
 const rect=el.querySelector('.rail-strip').getBoundingClientRect()
 changes.push({name,time,strip:rect.y})
 while(performance.now()-start<350)await tick()
 }
 tasks.push(...obs.takeRecords().map(e=>e.duration));obs.disconnect()
 const gaps=frames.slice(1).map((t,i)=>t-frames[i])
 return {tasks,changes,frames:gaps.length,maxGap:Math.max(...gaps),p95:gaps.sort((a,b)=>a-b)[Math.floor(gaps.length*.95)],overflow:el.scrollHeight-el.clientHeight}
 })
 console.log(id,rate,result.tasks,result.maxGap,result.p95,result.overflow)
 fs.writeFileSync(path.join(out,id+rate+'.json'),JSON.stringify(result))

 } finally {
   await app.close()
   fs.rmSync(root, {recursive:true,force:true})
 }
}
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-results-'))
console.log(out)
;(async () => {
  for (let run = 1; run <= 3; run++) {
    for (const rate of [1, 4]) await one(process.cwd(), 'run-' + run + '-cpu-', rate)
  }
})().catch(e => {console.error(e);process.exitCode=1})
