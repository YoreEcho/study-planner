/**
 * WindowControls（V3 T02）：自绘窗口控制按钮 ─ □ ✕
 * - 主进程已设 frame: false，原生标题栏隐藏，故需自绘三键
 * - 关闭键**必须**走 winClose（→ 主进程 mainWindow.close() → 托盘常驻逻辑），
 *   绝不等价于退出应用（禁止 quit / destroy）
 * - 拖拽区：按钮整体加 .wc.no-drag + -webkit-app-region: no-drag（见 theme/v3.css）
 * props 契约见规范 §(c) C-1。
 */
import React from 'react'
import { winClose, winMinimize, winToggleMaximize, ipcErrorMessage } from '../../ipc'

export interface WindowControlsProps {
  /** 当前是否最大化（由主进程事件同步，见 useWindowState） */
  isMaximized: boolean
  /** 最小化：调 win.minimize() */
  onMinimize: () => void
  /** 最大化 / 还原切换：调 win.toggleMaximize() */
  onToggleMaximize: () => void
  /** 关闭：**必须**调 win.close()（走 close→tray 逻辑），禁止 destroy / quit */
  onClose: () => void
}

/** 最小化图标 ─ */
const MinimizeGlyph: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <line x1="0.5" y1="5" x2="9.5" y2="5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
  </svg>
)

/** 最大化图标 □（单线方框） */
const MaximizeGlyph: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <rect x="0.6" y="0.6" width="8.8" height="8.8" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.1" />
  </svg>
)

/** 还原图标 ❐（双叠方框，最大化态下显示） */
const RestoreGlyph: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <rect x="0.6" y="2.4" width="7" height="7" rx="1.1" fill="none" stroke="currentColor" strokeWidth="1.1" />
    <path d="M2.6 2.4 V1.6 A1 1 0 0 1 3.6 0.6 H8.4 A1 1 0 0 1 9.4 1.6 V6.4 A1 1 0 0 1 8.4 7.4 H7.6"
      fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
  </svg>
)

/** 关闭图标 ✕ */
const CloseGlyph: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <line x1="0.9" y1="0.9" x2="9.1" y2="9.1" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    <line x1="9.1" y1="0.9" x2="0.9" y2="9.1" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
  </svg>
)

/**
 * 自绘窗口控制组：最小化 / 最大化-还原 / 关闭。
 * 三个按钮均 no-drag，避免被父级 .v3-titlebar 的 drag 区吞掉点击。
 */
const WindowControls: React.FC<WindowControlsProps> = ({
  isMaximized,
  onMinimize,
  onToggleMaximize,
  onClose
}) => {
  return (
    <div className="wc no-drag" role="group" aria-label="窗口控制">
      <button
        type="button"
        className="wc-btn"
        title="最小化"
        aria-label="最小化"
        onClick={onMinimize}
      >
        <MinimizeGlyph />
      </button>
      <button
        type="button"
        className="wc-btn"
        title={isMaximized ? '还原' : '最大化'}
        aria-label={isMaximized ? '还原' : '最大化'}
        onClick={onToggleMaximize}
      >
        {isMaximized ? <RestoreGlyph /> : <MaximizeGlyph />}
      </button>
      <button
        type="button"
        className="wc-btn wc-close"
        title="关闭"
        aria-label="关闭"
        onClick={onClose}
      >
        <CloseGlyph />
      </button>
    </div>
  )
}

export default WindowControls

/** 便捷动作组：直接封装 IPC，供不关心状态的调用方（保持 window.api 单点入口）
 *  注意：这里是模块顶层（非组件环境），没有 snackbar 可用，
 *  故按 reminder.ts / widget.tsx 的既有风格落到 console.error；
 *  若在主窗口 App.tsx 内使用，请直接用带 .catch 的包装回调。 */
export const windowActions = {
  minimize: (): void => {
    void winMinimize().catch((err) => console.error(ipcErrorMessage(err)))
  },
  toggleMaximize: (): void => {
    void winToggleMaximize().catch((err) => console.error(ipcErrorMessage(err)))
  },
  close: (): void => {
    void winClose().catch((err) => console.error(ipcErrorMessage(err)))
  }
}
