import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import type { TrustedBase } from './trustedBase'
import type { ReleaseAsset } from '../src/lib/appUpdate'

// Replaced by the isolated Windows build only. No runtime flag, renderer or downloaded helper.
declare const __RECOVERY_HELPER__: { sha256: string; bytes: string; host: string }
export function supportsRecovery(): boolean {
  return process.platform === 'win32' && typeof __RECOVERY_HELPER__ !== 'undefined' &&
    path.basename(process.execPath) === __RECOVERY_HELPER__.host
}

export async function handoff(dir: string, base: TrustedBase, asset: ReleaseAsset) {
  const next = /^study-planner-setup-(\d+\.\d+\.\d+)\.exe$/.exec(asset.name)?.[1]
  if (!supportsRecovery() || !next || !asset.digest || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      path.join(dir, 'study-planner-setup-' + base.version + '.exe') !== base.file ||
      await fs.realpath(dir) !== dir) throw Error('无法确认安装目录或恢复包')
  const txn = path.join(dir, 'txn-' + randomBytes(16).toString('hex'))
  await fs.mkdir(txn)
  const guard = path.join(txn,'UpdateGuard.exe')
  const bytes = Buffer.from(__RECOVERY_HELPER__.bytes, 'base64')
  await fs.writeFile(guard, bytes, {flag:'wx'})
  if (await fs.realpath(guard) !== guard ||
      createHash('sha256').update(await fs.readFile(guard)).digest('hex') !== __RECOVERY_HELPER__.sha256)
    throw Error('更新组件校验失败')
  await new Promise<void>((resolve, reject) => {
    const child = spawn(guard, [String(process.pid)], {cwd:txn, detached:true, windowsHide:true, stdio:['pipe','pipe','ignore']})
    let done = false
    const fail = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.stdin.destroy()
      child.stdout.destroy()
      reject(Error('更新组件未确认安装身份和完整性，应用已保留'))
    }
    const timer = setTimeout(fail, 45000)
    child.once('error',fail)
    child.once('exit',fail)
    child.stdin.on('error',fail)
    child.stdout.on('error',fail)
    let line = ''
    child.stdout.on('data',chunk => {
      line += chunk.toString('ascii')
      if (done || !line.includes('\n')) return
      if (line.trim() !== 'READY') return fail()
      child.stdin.end('COMMIT\n', () => {
        if (done) return
        done = true
        clearTimeout(timer)
        child.stdout.destroy()
        child.unref()
        resolve()
      })
    })
    child.stdin.write([base.version,next,base.sha256,asset.digest!.slice(7),''].join('\n'))
  })
}

export async function acknowledgeStartup(home: string, version: string, win: BrowserWindow) {
  const id = process.env.STUDY_UPDATE_TX
  delete process.env.STUDY_UPDATE_TX
  if (!id || !/^txn-[a-f0-9]{32}$/.test(id) || !/^\d+\.\d+\.\d+$/.test(version) || !supportsRecovery()) return
  const txn = path.join(home,'updates',id)
  if (await fs.realpath(txn) !== txn) return
  for (let i=0; i<60 && !win.isDestroyed(); i++) {
    if (!win.webContents.isLoading() && win.webContents.getURL().startsWith('file:') &&
        await win.webContents.executeJavaScript("Boolean(document.querySelector('button.settings-trigger'))")) {
      await fs.writeFile(path.join(txn,'health-'+version),String(process.pid), {flag:'wx'})
      return
    }
    await new Promise(resolve=>setTimeout(resolve,500))
  }
}
