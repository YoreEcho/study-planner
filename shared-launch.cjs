const fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const {route,checked,checkStorage}=require('./shared-policy.cjs')
const failed=error=>({ok:false,path:null,source:'none',started:false,alreadyRunning:false,error})
const success=(dir,source,notice)=>({ok:true,path:dir,source,started:true,alreadyRunning:false,notice})
function start(exe,args,marker){
  const env={...process.env}
  for(const key of ['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','ELECTRON_NO_ASAR','ELECTRON_DISABLE_SANDBOX'])delete env[key]
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,[...args,'--host-resolver-rules=MAP * ~NOTFOUND'],{env,detached:true,stdio:'ignore'})
    let timer,finished=false
    function finish(error){
      if(finished)return
      finished=true
      clearInterval(timer)
      child.removeListener('exit',exit)
      child.unref()
      if(error)reject(error)
      else resolve()
    }
    function exit(code){
      finish(marker && fs.existsSync(marker)?null:Error('裁切器就绪前退出 '+code))
    }
    child.once('error',finish)
    if(!marker){child.once('spawn',()=>finish());return}
    child.once('exit',exit)
    const until=Date.now()+15000
    timer=setInterval(()=>{
      if(fs.existsSync(marker))finish()
      else if(Date.now()>until){
        clearInterval(timer)
        if(!child.kill())finish(Error('裁切器启动超时'))
      }
    },100)
  })
}
async function validateStandalone(dir){
  route(dir,null,path.join(process.resourcesPath,'uni-image-cropper'))
  return require('./kit.cjs').verify(dir,require('./kit.json'),require('original-fs'))
}
exports.validateStandalone=validateStandalone
let pending
async function launch(dir,pref,remember){
  const home=checked(process.env.APPDATA)
  const standalone=path.join(process.resourcesPath,'uni-image-cropper')
  const shared=path.join(__dirname,'shared-cropper')
  let notice
  try{
    if(route(dir,pref,standalone)==='shared'){
      const token=randomUUID()
      try{
        checkStorage(home)
        await start(process.execPath,['--sp-standalone-cropper','--sp-ready='+token,'--user-data-dir='+path.join(home,'cropper')],path.join(home,token))
        return success(shared,'bundled')
      } catch(e){
        console.warn('[cropper]',e.message)
        notice='共享裁切器启动失败，已切换到独立裁切器'
      }
    }
    const exe=await validateStandalone(standalone)
    checkStorage(home)
    await start(exe,['--user-data-dir='+checked(path.join(home,'standalone'))])
    if(dir)remember(dir)
    return success(standalone,notice?'sibling':'pref',notice)
  }catch(e){return failed((notice?'共享与独立裁切器均启动失败，':'')+e.message)}
}
exports.launch=(...args)=>pending??=launch(...args).finally(()=>{pending=undefined})
