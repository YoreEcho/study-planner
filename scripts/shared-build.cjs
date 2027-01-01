const fs=require('node:fs'),path=require('node:path')
const yaml=require('js-yaml')
const root=path.resolve(__dirname,'..')
function config(mode='dual'){
  const c=yaml.load(fs.readFileSync(path.join(root,'electron-builder.yml'),'utf8'))
  if(mode==='dual')return c
  if(mode!=='shared-test')throw Error('Unknown mode')
  if(!['tessdata','uni-image-cropper'].every(name=>c.extraResources.some(r=>r.to===name)))throw Error('Missing resource')
  c.appId='com.foreecho.studyplanner.isolatedtest'
  c.productName='StudyPlannerIsolatedTest'
  c.directories.output='experimental-output'
  c.win.target=['dir']
  delete c.publish
  delete c.win.publish
  delete c.nsis
  c.npmRebuild=false
  c.extraMetadata={main:'shared-entry.cjs'}
  c.files.push('!dist-electron/main.js','shared-entry.cjs','shared-policy.cjs','shared-launch.cjs','shared-build/main.js','shared-cropper/**','kit.cjs','kit.json')
  return c
}
async function build(){
  if(process.argv.length!==3 || process.argv[2]!=='shared-test'||process.cwd()!==root)throw Error('Expected shared-test only')
  const c=config('shared-test')
  if(!process.env.npm_execpath)throw Error('Use npm run dist:shared-test')
  for(const task of ['build','gen:ico','dist:cropper']){
    require('node:child_process').execFileSync(process.execPath,[process.env.npm_execpath,'run',task],{stdio:'inherit'})
  }
  const fallback='release-cropper/win-unpacked'
  const kit=await require('./kit-inventory.cjs').inventory(path.join(root,fallback))
  c.extraMetadata.standaloneHashes=Object.fromEntries(['院校图片裁切工具.exe','resources/app.asar'].map(f=>[f,kit[f].sha256]))
  fs.writeFileSync(path.join(root,'kit.json'),JSON.stringify(kit,null,2))
  await require('esbuild').build({entryPoints:['electron/main.ts'],platform:'node',bundle:true,format:'cjs',packages:'external',outfile:'shared-build/main.js',define:{__SHARED_TEST__:'true'}})
  const {build,Platform,Arch}=require('electron-builder')
  // Pass a separate config file so builder does not merge the default extraResources twice.
  const file=path.join(root,'shared-build','candidate.json')
  fs.writeFileSync(file,JSON.stringify(c,null,2))
  await build({config:file,targets:Platform.WINDOWS.createTarget('dir',Arch.x64),publish:'never'})
  await require('../kit.cjs').verify(path.join(root,c.directories.output,'win-unpacked/resources/uni-image-cropper'),kit)
}
module.exports={config}
if(require.main===module)build().catch(e=>{console.error(e);process.exitCode=1})
