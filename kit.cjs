const path=require('node:path'),crypto=require('node:crypto')
async function verify(dir,files,disk=require('node:fs')){
 const fail=()=>{throw Error('独立裁切器文件或路径校验失败，请恢复完整工具包')}
 if(!path.isAbsolute(dir)||path.resolve(dir)!==dir)fail()
 const snapshots=new Map()
 const stamp=file=>{
  const s=disk.lstatSync(file,{bigint:true})
  return [s.dev,s.ino,s.nlink,s.size,s.mtimeNs,s.ctimeNs].join('/')
 }
 const expected=new Set(Object.keys(files))
 if(!expected.has('院校图片裁切工具.exe')||!expected.has('resources/app.asar'))fail()
 async function walk(folder){
  if(disk.realpathSync(folder)!==folder||!disk.lstatSync(folder).isDirectory())fail()
  snapshots.set(folder,stamp(folder))
  for(const entry of disk.readdirSync(folder)){
   const file=path.join(folder,entry),name=path.relative(dir,file).split(path.sep).join('/')
   const stat=disk.lstatSync(file)
   if(stat.isSymbolicLink()||disk.realpathSync(file)!==file)fail()
   if(stat.isDirectory()){
    if(!Object.keys(files).some(key=>key.startsWith(name+'/')))fail()
    await walk(file);continue
   }
   if(!stat.isFile()||stat.nlink!==1||!expected.delete(name)||stat.size!==files[name].size)fail()
   snapshots.set(file,stamp(file))
   const hash=crypto.createHash('sha256')
   for await(const chunk of disk.createReadStream(file))hash.update(chunk)
   if(hash.digest('hex')!==files[name].sha256)fail()
  }
 }
 if(!disk.existsSync(dir))throw Error('本机缺少独立裁切器，无法回退。请先恢复完整工具包。')
 await walk(dir)
 if(expected.size)fail()
 for(const [file,initial] of snapshots)if(disk.realpathSync(file)!==file||stamp(file)!==initial)fail()
 return path.join(dir,'院校图片裁切工具.exe')
}
module.exports={verify}
