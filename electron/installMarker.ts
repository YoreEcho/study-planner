/**
 * 安装完成标记（V4.27 打赏弹窗的触发源）
 *
 * 链路：NSIS 安装器（build/installer.nsh 的 customInstall 宏）每次安装结束时在
 * $INSTDIR 落一个 `.fresh-install` 标记 → 应用启动后渲染层经
 * `app:consumeInstallDonateFlag` 调 consumeInstallDonateFlag() → 读到即删并返回
 * true → App.tsx 弹打赏对话框。
 *
 * ★ 用户决策（2026-10-22）：**每次安装（含覆盖升级）都弹** —— 所以安装器无条件
 *   写标记，这里不做「仅全新安装」的区分。
 * ★ 标记放 **exe 所在目录**（perMachine:false → 装在用户目录，无需管理员可写），
 *   而不是 userData：userData 跨升级存活，语义会从「这次安装完成」漂移成「存在过安装」。
 *   消费即删，也不会残留。
 * ★ dev 态恒 false：开发时 exe 在 node_modules/electron/dist，不该弹。
 *
 * ★★ 本文件**零 electron 导入**（只有 node:fs / node:path）：exePath 与 isPackaged
 *   一律由调用方（electron/ipc.ts）显式传入 —— 否则 vitest 在 node 环境导入本模块时
 *   会连带加载 electron（plain node 下 electron 包导出的是二进制路径字符串，
 *   具名导入 app 直接失败），纯函数就没法用真实文件系统测了。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 标记文件名（安装器与主进程两侧共用同一个常量语义；NSIS 侧字面量见 installer.nsh） */
export const INSTALL_MARKER_NAME = '.fresh-install'

/** 纯函数：exe 路径 → 标记文件完整路径（单测用） */
export function installMarkerPath(exePath: string): string {
  return path.join(path.dirname(exePath), INSTALL_MARKER_NAME)
}

/**
 * 读取并删除安装完成标记。返回 true = 本次启动应弹打赏窗。
 *
 * @param exePath 主进程 exe 完整路径（ipc.ts 传 app.getPath('exe')）
 * @param isPackaged 是否打包态（ipc.ts 传 app.isPackaged；dev 传 false 恒返回 false）
 */
export function consumeInstallDonateFlag(exePath: string, isPackaged: boolean): boolean {
  if (!isPackaged) return false
  const p = installMarkerPath(exePath)
  try {
    // 先读后删：读不到（未安装过/已消费）→ 不弹
    fs.accessSync(p, fs.constants.F_OK)
  } catch {
    return false
  }
  try {
    fs.unlinkSync(p)
  } catch {
    // 删不掉（被占用等）也照常弹；残留只会在下次安装后多弹一次，无害
  }
  return true
}
