/**
 * 用 Electron 的 shell.writeShortcutLink 创建桌面 / 开始菜单快捷方式。
 *
 * ★ 为什么不用 IShellLink（COM）★
 *   实测：本机沙箱会把 IShellLink 的 IPersistFile::Save 静默拦掉
 *   （GetCurFile 返回空、.lnk 文件根本没生成、无任何报错）。
 *   → 改用 Chromium 内置的 shell.writeShortcutLink（纯 Chromium 实现，不经 COM）。
 *
 * 用法：<C盘>/sp-electron-dist/electron.exe scripts/_make-shortcuts-electron.cjs
 */
const { app, shell } = require('electron')
const fs = require('fs')
const path = require('path')

const NAME = '学习计划助手'
const INSTALL_DIR = 'C:\\Users\\32573\\AppData\\Local\\Programs\\study-planner'
const EXE = path.join(INSTALL_DIR, NAME + '.exe')

const USER_PROFILE = 'C:\\Users\\32573'
const APPDATA = path.join(USER_PROFILE, 'AppData', 'Roaming')
const DESKTOP = path.join(USER_PROFILE, 'Desktop')

if (!fs.existsSync(EXE)) {
  console.error('主程序不存在：' + EXE)
  app.exit(1)
}

const targets = [
  path.join(APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', NAME + '.lnk'),
  path.join(DESKTOP, NAME + '.lnk')
]

let failed = 0
app.whenReady().then(() => {
  for (const t of targets) {
    try {
      fs.mkdirSync(path.dirname(t), { recursive: true })
      shell.writeShortcutLink(t, {
        target: EXE,
        cwd: INSTALL_DIR,
        icon: EXE,
        iconIndex: 0,
        description: NAME
      })
      const ok = fs.existsSync(t)
      console.log((ok ? 'PASS' : 'FAIL') + '  ' + t + (ok ? '  (' + fs.statSync(t).size + ' bytes)' : ''))
      if (!ok) failed++
    } catch (e) {
      console.log('FAIL  ' + t + '  ' + (e && e.message))
      failed++
    }
  }
  console.log(failed === 0 ? '\n[shortcuts] ✅ 全部创建成功' : '\n[shortcuts] ❌ ' + failed + ' 项失败')
  app.exit(failed === 0 ? 0 : 2)
})
