/**
 * useWindowState（V3 T02）：最大化状态同步 hook
 * - 首帧对齐：挂载时查询主进程真实状态（winIsMaximized）
 * - 持续同步：订阅 M→R 事件 win:maximizedChanged（onWindowMaximizedChanged）
 * - 卸载清理：effect 返回 off()，避免监听泄漏
 * 全部经 src/ipc.ts 类型化封装，保持项目风格一致（不裸调 window.api）。
 */
import { useEffect, useState } from 'react'
import { onWindowMaximizedChanged, winIsMaximized } from '../ipc'

/**
 * 订阅并追踪主窗口最大化状态。
 * @returns isMaximized 当前窗口是否处于最大化（首帧默认 false，随后与主进程对齐）
 */
export function useWindowState(): boolean {
  const [isMaximized, setIsMaximized] = useState<boolean>(false)

  useEffect(() => {
    let alive = true

    // 首帧对齐：查询主进程真实最大化状态
    winIsMaximized()
      .then((value) => {
        if (alive) setIsMaximized(value)
      })
      .catch(() => {
        /* 状态查询失败不打断标题栏渲染，保持默认 false */
      })

    // 持续同步：最大化 / 还原事件（主进程 maximize / unmaximize → 发送）
    const off = onWindowMaximizedChanged((value) => {
      if (alive) setIsMaximized(value)
    })

    return () => {
      alive = false
      off()
    }
  }, [])

  return isMaximized
}

export default useWindowState
