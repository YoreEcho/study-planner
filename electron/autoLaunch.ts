/**
 * 开机自启（V3 第二批）
 * 独立成模块，避免 ipc.ts 为了取这两个函数而 import main.ts（后者有注册协议、
 * requestSingleInstanceLock、whenReady 等顶层副作用，被单测引入会误触发）。
 *
 * 设计：状态以「操作系统实际设置」为准，不写入 settings.json
 *      —— 规避 tests/qa/storeConflict 对 Settings 全对象严格相等的冻结断言。
 */
import { app } from 'electron'

/** 读取当前开机自启状态（以操作系统实际设置为准） */
export function getAutoLaunch(): boolean {
  try {
    return app.getLoginItemSettings().openAtLogin
  } catch {
    return false
  }
}

/**
 * 设置开机自启。
 * - dev（未打包）下不写系统登录项，避免把 electron.exe 路径写进注册表；仅返回期望值
 * - prod 下写系统登录项，附 --hidden 让启动时直接进托盘
 */
export function setAutoLaunch(enabled: boolean): boolean {
  try {
    if (!app.isPackaged) return enabled
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: enabled,
      args: ['--hidden']
    })
    return app.getLoginItemSettings().openAtLogin
  } catch (err) {
    console.error('[autoLaunch] setAutoLaunch failed:', err instanceof Error ? err.message : String(err))
    return getAutoLaunch()
  }
}
