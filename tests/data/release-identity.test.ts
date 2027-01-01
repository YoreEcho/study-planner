import { expect, it } from 'vitest'
import fs from 'node:fs'
import {createRequire} from 'node:module'
const req=createRequire(import.meta.url)
const pkg=JSON.parse(fs.readFileSync('package.json','utf8'))
it('keeps the application and lockfile release numbers aligned',()=>{
 const lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'))
 expect([pkg.version,lock.version,lock.packages[''].version]).toEqual(['6.0.0','6.0.0','6.0.0'])
})
it('uses explicit launcher targets and leaves Windows protection intact',()=>{
 const launch=req('../../scripts/launchers.cjs')
 const setup=launch.installerBat(pkg.version)
 const portable=launch.portableBat()
 expect(setup).toContain('study-planner-setup-6.0.0.exe')
 expect(portable).toContain('0x5b66')
 for(const s of [setup,portable]){
   expect(s).not.toMatch(/Unblock-File|Bypass|\*\.exe|\$\{VERSION\}|[^\x00-\x7f]|(?<!\r)\n/i)
 }
 expect(()=>launch.installerBat('6.0.0&exit')).toThrow()
})
