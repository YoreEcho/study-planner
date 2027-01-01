/**
 * 在线更新的渲染层共享状态。
 *
 * 所有网络与文件操作都在主进程 `OnlineUpdates` 中完成；这里只订阅状态并转发动作。
 * Provider 出错时保留上次状态，不阻塞任何离线功能；各组件可用 `state === null`
 * 判断当前是否处在没有桌面桥接的测试/降级环境。
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { OnlinePrefs, OnlineState } from '../lib/frontierFeed'
import {
  ipcErrorMessage,
  onOnlineUpdated,
  onlineCancelAppUpdate,
  onlineCheckAppUpdate,
  onlineCheckFrontier,
  onlineDownloadAppUpdate,
  onlineGetState,
  onlineInstallAppUpdate,
  onlineSetPrefs
} from '../ipc'

export interface OnlineUpdatesContextValue {
  state: OnlineState | null
  bridgeError: string | null
  setPrefs: (prefs: Partial<OnlinePrefs>) => Promise<OnlineState>
  checkFrontier: () => Promise<OnlineState>
  checkAppUpdate: () => Promise<OnlineState>
  downloadAppUpdate: () => Promise<OnlineState>
  cancelAppUpdate: () => Promise<OnlineState>
  installAppUpdate: () => Promise<OnlineState>
}

const OnlineUpdatesContext = createContext<OnlineUpdatesContextValue | null>(null)

export const OnlineUpdatesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<OnlineState | null>(null)
  const [bridgeError, setBridgeError] = useState<string | null>(null)
  const stateRef = useRef<OnlineState | null>(null)

  const applyState = useCallback((next: OnlineState): void => {
    stateRef.current = next
    setState(next)
    setBridgeError(null)
  }, [])

  useEffect(() => {
    let alive = true
    const off = onOnlineUpdated((next) => {
      if (alive) applyState(next)
    })
    void Promise.resolve()
      .then(() => onlineGetState())
      .then((next) => {
        if (!alive) return
        // 事件可能比首次 getState 更早带着更新状态到达，不用较旧快照覆盖它。
        if (!stateRef.current) applyState(next)
      })
      .catch((err) => {
        if (alive) setBridgeError(ipcErrorMessage(err))
      })
    return () => {
      alive = false
      off()
    }
  }, [applyState])

  const run = useCallback(
    async (fn: () => Promise<OnlineState>): Promise<OnlineState> => {
      try {
        const next = await Promise.resolve().then(fn)
        applyState(next)
        return next
      } catch (err) {
        const text = ipcErrorMessage(err)
        setBridgeError(text)
        // 主进程在内部失败时通常仍返回状态对象；只有真正的 IPC/桥接错误会走这里。
        throw new Error(text)
      }
    },
    [applyState]
  )

  const value = useMemo<OnlineUpdatesContextValue>(
    () => ({
      state,
      bridgeError,
      setPrefs: (prefs) => run(() => onlineSetPrefs(prefs)),
      checkFrontier: () => run(() => onlineCheckFrontier()),
      checkAppUpdate: () => run(() => onlineCheckAppUpdate()),
      downloadAppUpdate: () => run(() => onlineDownloadAppUpdate()),
      cancelAppUpdate: () => run(() => onlineCancelAppUpdate()),
      installAppUpdate: () => run(() => onlineInstallAppUpdate())
    }),
    [state, bridgeError, run]
  )

  return <OnlineUpdatesContext.Provider value={value}>{children}</OnlineUpdatesContext.Provider>
}

/** 在 Provider 之外返回 null，供纯组件测试与降级渲染安全使用。 */
export function useOnlineUpdates(): OnlineUpdatesContextValue | null {
  return useContext(OnlineUpdatesContext)
}
