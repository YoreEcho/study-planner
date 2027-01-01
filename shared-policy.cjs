const fs=require('node:fs'),path=require('node:path')
function checked(p) {
  if (path.resolve(p)!==p || fs.realpathSync(p)!==p || fs.lstatSync(p).isSymbolicLink()) throw Error('非隔离路径或目录联接')
  return p
}
function profile(root,env,args) {
  const home=checked(env.APPDATA)
  if(path.dirname(home)!==checked(root) || !/^profile-[a-zA-Z0-9]{6}$/.test(path.basename(home)) ||
    [env.LOCALAPPDATA,env.TEMP,env.TMP].some(p=>p!==home)) throw Error('需要独立测试身份')
  const tool=args.includes('--sp-standalone-cropper')
  const dir=path.join(home,tool?'cropper':'study-planner')
  const switches=args.filter(a=>/^--(?:user-data-dir|sp-standalone-cropper|no-sandbox|disable-sandbox|disable-web-security|disable-gpu-sandbox|single-process|utility-cmd-prefix|renderer-cmd-prefix|gpu-launcher|browser-subprocess-path|app)(=|$)/i.test(a))
  if(switches.length!==(tool?2:1)||!switches.includes('--user-data-dir='+dir)) throw Error('非法身份或沙箱参数')
  for(const p of [dir,path.join(home,'study-planner'),path.join(home,'standalone')]){
    if(!fs.existsSync(p))fs.mkdirSync(p,{recursive:true})
    checked(p)
  }
  return {home,dir,tool}
}
function route(explicit,pref,approved){
  const requested=explicit||pref
  if(!requested)return 'shared'
  if(requested!==approved)throw Error('隔离版仅允许本次构建随附的独立工具')
  return 'standalone'
}
function checkStorage(home){
  const app=checked(path.join(home,'study-planner'))
  for(const name of ['data','uni-images']){
    const dir=path.join(app,name)
    if(fs.existsSync(dir))checked(dir)
  }
}
module.exports={profile,route,checked,checkStorage}
