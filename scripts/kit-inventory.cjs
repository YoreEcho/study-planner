const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {verify}=require('../kit.cjs')
async function inventory(dir){
 const files=Object.create(null)
 async function visit(folder){
  if(fs.realpathSync(folder)!==folder)throw Error('Unexpected redirected directory')
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   const file=path.join(folder,entry.name)
   if(entry.isDirectory()){await visit(file);continue}
   const s=fs.lstatSync(file)
   if(!entry.isFile()||s.nlink!==1||fs.realpathSync(file)!==file)throw Error('Unsafe standalone file')
   const hash=crypto.createHash('sha256')
   for await(const chunk of fs.createReadStream(file))hash.update(chunk)
   files[path.relative(dir,file).split(path.sep).join('/')]={size:s.size,sha256:hash.digest('hex')}
  }
 }
 await visit(dir)
 await verify(dir,files)
 return files
}
module.exports={inventory}
