// Backport electron-builder PR 9769 (a356198) on the pinned Windows build dependency.
const fs=require('node:fs'), crypto=require('node:crypto'), path=require('node:path')
const file=path.resolve(__dirname,'../node_modules/app-builder-lib/templates/nsis/multiUser.nsh')
const hash=s=>crypto.createHash('sha256').update(s).digest('hex')
const text=fs.readFileSync(file,'utf8')
if(hash(text)!=='448e79f0619e7c72a0393d229000a11d4d4b706743dd84086c1ce7c9e9a1c5f5'){
 if(process.argv.includes('--check')||fs.realpathSync(file)!==file||fs.statSync(file).nlink!==1||hash(text)!=='afa9046492317e72e79e022cdb1f42edba4687ea605300bfc01c002f3106201c') throw Error('Unverified NSIS multiUser template')
 const fixed=text.replace(/      System::Store S[\s\S]*?      System::Store L/,()=>"      Push $1\n      Push $2\n      # UserProgramFiles is the per-user install root and can be a non-default location\n      StrCpy $2 0\n      System::Call 'SHELL32::SHGetKnownFolderPath(g \"${FOLDERID_UserProgramFiles}\", i ${KF_FLAG_CREATE}, p 0, *p .r2)i.r1'\n      ${If} $1 == 0\n        System::Call 'KERNEL32::lstrcpynW(w .r0, p r2, i ${NSIS_MAX_STRLEN})p'\n      ${endif}\n      # SHGetKnownFolderPath may return allocated memory even on failure\n      ${If} $2 != 0\n        System::Call 'OLE32::CoTaskMemFree(p r2)'\n      ${endif}\n      Pop $2\n      Pop $1")
 if(hash(fixed)!=='448e79f0619e7c72a0393d229000a11d4d4b706743dd84086c1ce7c9e9a1c5f5')throw Error('Patch mismatch')
 fs.writeFileSync(file,fixed)
}
console.log(hash(fs.readFileSync(file)))
