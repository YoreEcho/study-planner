/**
 * 应用更新对话框：检查 → 下载 → 用户明确确认后启动安装程序。
 *
 * 不自动安装、不静默退出；关闭对话框不会丢状态（下载由主进程继续，标题栏入口可再次打开）。
 */
import React, { useEffect, useState } from 'react'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Alert from '@mui/material/Alert'
import LinearProgress from '@mui/material/LinearProgress'
import CloseIcon from '@mui/icons-material/Close'
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt'
import { useOnlineUpdates } from '../../online/OnlineUpdatesContext'
import type { OnlineState } from '../../lib/frontierFeed'
import { ipcErrorMessage, uniOpenLink } from '../../ipc'

export interface AppUpdateDialogProps {
  open: boolean
  onClose: () => void
  onSnackbar?: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

type BusyKind = 'check' | 'download' | 'install' | null

export function formatBytes(n: number | null | undefined): string {
  if (!n || n <= 0) return ''
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  return new Date(t).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

const AppUpdateDialog: React.FC<AppUpdateDialogProps> = ({ open, onClose, onSnackbar }) => {
  const online = useOnlineUpdates()
  const update = online?.state?.appUpdate ?? null
  const [busy, setBusy] = useState<BusyKind>(null)
  const [cancelling, setCancelling] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setConfirming(false)
      setLocalError(null)
    }
  }, [open])

  // 状态在外部变化（例如安装包丢失、重新检查）后，不可停留在过期确认页。
  useEffect(() => {
    if (confirming && update?.status !== 'downloaded') setConfirming(false)
  }, [confirming, update?.status])

  if (!update) {
    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth className="app-update-dialog">
        <DialogTitle>应用更新</DialogTitle>
        <DialogContent>
          <Alert severity={online?.bridgeError ? 'warning' : 'info'}>
            {online?.bridgeError ?? '正在读取更新状态…'}
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>关闭</Button>
        </DialogActions>
      </Dialog>
    )
  }

  const status = update.status
  const actionMessage = (next: OnlineState, kind: BusyKind): string | null => {
    if (!kind) return null
    const au = next.appUpdate
    if (kind === 'check') {
      if (au.status === 'available') return `发现新版本 v${au.latestVersion ?? ''}`
      if (au.status === 'up-to-date') return '已是最新版本'
      if (au.status === 'error') return au.error ? `检查更新失败：${au.error}` : '检查更新失败'
    }
    if (kind === 'download') {
      if (au.status === 'downloaded') return `v${au.latestVersion ?? ''} 安装包下载完成`
      if (au.error) return `下载未完成：${au.error}`
    }
    return null
  }

  const runAction = async (kind: Exclude<BusyKind, null>, fn: () => Promise<OnlineState>): Promise<void> => {
    if (!online || busy) return
    setBusy(kind)
    setLocalError(null)
    try {
      const next = await fn()
      const message = actionMessage(next, kind)
      if (message) onSnackbar?.(message, next.appUpdate.error ? 'error' : 'success')
    } catch (err) {
      const message = err instanceof Error ? err.message : ipcErrorMessage(err)
      setLocalError(message)
      onSnackbar?.(message, 'error')
    } finally {
      setBusy(null)
    }
  }

  const handleCheck = (): void => {
    if (!online) return
    void runAction('check', () => online.checkAppUpdate())
  }
  const handleDownload = (): void => {
    if (!online) return
    void runAction('download', () => online.downloadAppUpdate())
  }
  const handleCancel = async (): Promise<void> => {
    if (!online || cancelling) return
    setCancelling(true)
    try {
      const next = await online.cancelAppUpdate()
      if (next.appUpdate.status === 'available' && !next.appUpdate.error) onSnackbar?.('已取消下载', 'info')
    } catch (err) {
      setLocalError(ipcErrorMessage(err))
    } finally {
      setCancelling(false)
    }
  }
  const handleInstall = (): void => {
    setConfirming(true)
  }
  const confirmInstall = (): void => {
    if (!online) return
    void runAction('install', () => online.installAppUpdate())
  }

  const progress = update.downloadProgress
  const hasAsset = Boolean(update.assetName)
  const latestLabel = update.latestVersion ? `v${update.latestVersion}` : '新版本'
  const errorText = localError ?? (status === 'error' || status === 'available' ? update.error : null)

  const title = confirming ? '确认安装更新' : '应用更新'
  const header = (
    <DialogTitle className="au-title">
      <span className="au-title-main">
        <SystemUpdateAltIcon sx={{ fontSize: 20 }} /> {title}
      </span>
      <IconButton size="small" aria-label="关闭更新窗口" title="关闭" onClick={onClose} disabled={busy === 'install'}>
        <CloseIcon fontSize="small" />
      </IconButton>
    </DialogTitle>
  )

  if (confirming) {
    return (
      <Dialog open={open} onClose={busy === 'install' ? undefined : onClose} maxWidth="sm" fullWidth className="app-update-dialog">
        {header}
        <DialogContent dividers>
          <div className="au-confirm-text">
            即将退出应用并启动 <strong>{latestLabel}</strong> 的安装程序。
            <br />
            请先保存课程、计划和设置。确认后应用将关闭，系统安装程序将接手安装。
          </div>
          <Alert severity="warning" className="au-alert">
            安装包已通过 SHA-256 校验。应用尚未验证发布者的数字签名。如无法确认来源，请取消安装。
            {update.canRecover ? '确认后将覆盖安装并启动新版。若新版在启动检查完成前异常退出，将尝试恢复已校验的当前版本。' : '本次更新不提供自动回退。'}
          </Alert>
          {errorText ? <Alert severity="error" className="au-alert">{errorText}</Alert> : null}
        </DialogContent>
        <DialogActions className="au-actions">
          <Button variant="outlined" onClick={() => setConfirming(false)} disabled={busy === 'install'}>
            取消
          </Button>
          <Button variant="contained" onClick={confirmInstall} disabled={busy === 'install' || !online}>
            {busy === 'install' ? '正在启动安装程序…' : '确认安装并退出'}
          </Button>
        </DialogActions>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth className="app-update-dialog">
      {header}
      <DialogContent dividers className="au-content">
        <div className="au-version-row">
          <span>当前版本 <strong>v{update.currentVersion}</strong></span>
          {status === 'available' || status === 'downloading' || status === 'downloaded' ? (
            <span>最新版本 <strong>{latestLabel}</strong></span>
          ) : null}
        </div>

        {update.retryAt ? <div className="au-status">GitHub 接口限流，可于 {new Date(update.retryAt).toLocaleString()} 后重试。</div> : null}
        {status === 'idle' ? <div className="au-status">尚未检查更新。可手动检查 GitHub Release，也可继续离线使用。</div> : null}
        {status === 'checking' || busy === 'check' ? (
          <div className="au-status"><LinearProgress className="au-indeterminate" /> 正在检查 GitHub Release…</div>
        ) : null}
        {status === 'up-to-date' ? <div className="au-status au-ok">已是最新版本（v{update.currentVersion}）。</div> : null}
        {status === 'error' ? (
          <Alert severity="warning" className="au-alert">
            检查更新失败{update.error ? `：${update.error}` : ''}。当前版本仍可正常离线使用。
          </Alert>
        ) : null}

        {(status === 'available' || status === 'downloading' || status === 'downloaded') && (
          <div className="au-release">
            <div className="au-release-title">{update.releaseTitle || latestLabel}</div>
            <div className="au-meta">
              {update.publishedAt ? `发布于 ${shortDate(update.publishedAt)}` : ''}
              {update.assetName ? ` · ${update.assetName}${update.assetSize ? ` (${formatBytes(update.assetSize)})` : ''}` : ''}
            </div>
            {update.releaseNotes ? <pre className="au-notes">{update.releaseNotes.trim().slice(0, 2400)}</pre> : null}
          </div>
        )}

        {status === 'available' && !hasAsset ? (
          <Alert severity="info" className="au-alert">
            未找到带有效 SHA-256 摘要的 Windows 安装包。可打开发布页查看详情。
          </Alert>
        ) : null}
        {status === 'available' && hasAsset ? (
          <div className="au-status">确认后下载安装包；下载完成仍会再次询问，不会自动安装或重启。</div>
        ) : null}
        {status === 'downloading' || busy === 'download' ? (
          <div className="au-progress">
            <div className="au-progress-label">正在下载安装包… {typeof progress === 'number' ? `${progress}%` : ''}</div>
            <LinearProgress variant={typeof progress === 'number' ? 'determinate' : 'indeterminate'} value={progress ?? 0} />
            <div className="au-status">下载在后台进行，关闭此窗口不会中断。</div>
          </div>
        ) : null}
        {status === 'downloaded' ? (
          <div className="au-status au-ok">安装包已通过 SHA-256 校验。再次确认后才会启动安装程序。</div>
        ) : null}

        {errorText && status !== 'error' ? <Alert severity="warning" className="au-alert">{errorText}</Alert> : null}
        {localError && status === 'error' && localError !== update.error ? (
          <Alert severity="error" className="au-alert">{localError}</Alert>
        ) : null}
      </DialogContent>
      <DialogActions className="au-actions">
        {(status === 'available' || status === 'error') && update.releaseUrl ? (
          <Button onClick={() => void uniOpenLink(update.releaseUrl as string)}>打开发布页</Button>
        ) : null}
        <span className="au-spacer" />
        <Button variant="outlined" onClick={onClose} disabled={busy === 'install'}>
          {status === 'downloading' || busy === 'download' ? '后台继续' : '关闭'}
        </Button>
        {status === 'downloaded' ? (
          <Button variant="contained" onClick={handleInstall} disabled={!online || !update.canInstall || Boolean(busy)}>
            安装更新
          </Button>
        ) : status === 'downloading' ? (
          <Button onClick={() => void handleCancel()} disabled={!online || cancelling}>
            {cancelling ? '正在取消…' : '取消下载'}
          </Button>
        ) : status === 'available' ? (
          <Button variant="contained" onClick={handleDownload} disabled={!online || !hasAsset || Boolean(busy)}>
            {busy === 'download' ? '下载中…' : update.error ? '重试下载' : '下载更新'}
          </Button>
        ) : (
          <Button variant="contained" onClick={handleCheck} disabled={!online || status === 'checking' || Boolean(busy)}>
            {busy === 'check' || status === 'checking' ? '检查中…' : '检查更新'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}

export default AppUpdateDialog
