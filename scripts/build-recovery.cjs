// Explicit Windows review build. Never overwrite the default or portable entry.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createHash } = require('node:crypto')
const { identity } = require('./recovery-policy.cjs')
const { parse } = require('yaml')
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Windows x64 required')
process.chdir(path.resolve(__dirname, '..'))
const config = parse(fs.readFileSync('electron-builder.yml','utf8'))
const {host, guid} = identity(config)
const dir = fs.mkdtempSync(path.resolve('recovery-build-'))
const src = fs.readFileSync('build/UpdateGuard.cs','utf8')
  .replaceAll('__HOST__', host.slice(0,-4)).replaceAll('__GUID__', guid)
const cs = path.join(dir,'UpdateGuard.cs')
const exe = path.join(dir,'UpdateGuard.exe')
fs.writeFileSync(cs, '\ufeff' + src, {flag:'wx'})
const compiler = path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
cp.execFileSync(compiler, ['/nologo','/target:exe','/optimize+', '/out:'+exe, cs], {windowsHide:true,stdio:'inherit'})
const bytes = fs.readFileSync(exe)
const sha256 = createHash('sha256').update(bytes).digest('hex')
require('esbuild').buildSync({
  entryPoints:['electron/main.ts'], platform:'node', packages:'external',
  bundle:true, format:'cjs', outfile:path.join(dir,'main.js'),
  define:{__SHARED_TEST__:'false',__RECOVERY_HELPER__:JSON.stringify({host,sha256,bytes:bytes.toString('base64')})}
})
config.files.push('!dist-electron/main.js',{from:path.basename(dir),to:'dist-electron',filter:['main.js']})
config.directories.output = 'release-recovery'
const file = path.join(dir,'pack.json')
fs.writeFileSync(file,JSON.stringify(config,null,2))
console.log(JSON.stringify({host,guid,sha256,file}))
if (process.argv[2] === '--package') {
  cp.execFileSync(process.execPath, [require.resolve('electron-builder/out/cli/cli.js'),'--config',file,'--win','nsis','--x64','--publish','never'],{windowsHide:true,stdio:'inherit'})
}

