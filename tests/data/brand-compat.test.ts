import { expect, it } from 'vitest'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const req = createRequire(import.meta.url)
const read = (file:string) => fs.readFileSync(file,'utf8')
it('keeps the installed Windows target and update identity when the brand changes',()=>{
 const c=req('yaml').parse(read('electron-builder.yml'))
 expect(c.productName).toBe('循光序')
 expect(c.nsis.shortcutName).toBe(c.productName)
 expect(c.executableName).toBe('学习计划助手')
 expect(c.appId).toBe('com.foreecho.studyplanner')
 expect(JSON.parse(read('package.json')).name).toBe('study-planner')
 expect(c.nsis.artifactName).toBe('study-planner-setup-${version}.${ext}')
 expect(c.nsis.deleteAppDataOnUninstall).toBe(false)
 expect(c.nsis.createDesktopShortcut && c.nsis.createStartMenuShortcut).toBe(true)
})
it('shows the same brand in the title, tray, welcome, about and donation dialog',()=>{
 for(const [file,text] of Object.entries({'index.html':'<title>循光序</title>','preview.html':'循光序 · 浏览器预览','electron/main.ts':'循光序 · 提醒引擎运行中','src/App.tsx':'欢迎使用循光序','src/components/SettingsView.tsx':'循光序 v','src/components/DonateDialog.tsx':'感谢安装 循光序'}))
   expect(read(file).includes(text),file).toBe(true)
})
