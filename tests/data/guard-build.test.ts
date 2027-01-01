import { it, expect } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
const req = createRequire(import.meta.url)
const policy = () => req('../../scripts/recovery-policy.cjs')
const config = () => req('yaml').parse(req('node:fs').readFileSync(path.resolve('electron-builder.yml'), 'utf8'))
it('resolves the existing per-user NSIS identity from the pinned builder', () => {
  expect(policy().identity(config())).toEqual({host:'学习计划助手.exe',guid:'819062ef-3fa2-5ca9-b3f5-803d365a1b7e'})
})
it('rejects changes to the installation or helper identity', () => {
  const {identity} = policy()
  for(const patch of [{guid:'different'}, {perMachine:true}, {allowElevation:true}, {deleteAppDataOnUninstall:true}, {artifactName:'other.exe'}]){
    const c = config()
    Object.assign(c.nsis, patch)
    expect(() => identity(c)).toThrow()
  }
  for(const patch of [{appId:'another'}, {productName:'other'}, {executableName:'other'}, {win:{executableName:'other'}}]){
    expect(() => identity({...config(),...patch})).toThrow()
  }
})

