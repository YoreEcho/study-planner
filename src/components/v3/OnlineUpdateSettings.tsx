/**
 * 在线更新设置：前沿数据源位于「数据」，应用更新位于「关于」。
 *
 * 前沿数据源支持自定义 HTTPS 接口、自动更新开关、更新间隔（6/12/24/72 小时）及手动立即检查。
 * 任何拉取/校验失败都只降级提示，不清空已有在线数据、缓存或内置数据。
 * 应用更新仅提供检查/下载/安装入口；真正的安装始终需要二次确认。
 */
import React, { useEffect, useState } from 'react'
import { uniOpenLink } from '../../ipc'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Switch from '@mui/material/Switch'
import {
  DEFAULT_FRONTIER_INTERVAL_HOURS,
  DEFAULT_FRONTIER_SOURCE_URL,
  FRONTIER_INTERVAL_OPTIONS,
  normalizeSourceUrl
} from '../../lib/frontierFeed'
import { useOnlineUpdates } from '../../online/OnlineUpdatesContext'
import { ipcErrorMessage } from '../../ipc'
import { WheelSelectField } from '../WheelPicker'
import AppUpdateDialog from './AppUpdateDialog'

export interface OnlineUpdateSettingsProps {
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
  /** 按页面拆分：数据页只展示前沿数据同步，关于页只展示应用更新。默认全部展示。 */
  section?: 'all' | 'frontier' | 'app'
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '尚未更新'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '尚未更新'
  return new Date(t).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

const SOURCE_LABELS: Record<string, string> = {
  online: '在线数据',
  cache: '本地缓存',
  builtin: '内置数据'
}

const APP_STATUS_TEXT: Record<string, string> = {
  idle: '尚未检查',
  checking: '正在检查…',
  'up-to-date': '已是最新版本',
  available: '发现新版本',
  downloading: '正在下载安装包',
  downloaded: '安装包已下载，等待确认安装',
  error: '检查失败'
}

type Busy = 'url' | 'frontier' | 'auto' | 'interval' | 'check-app' | null

const OnlineUpdateSettings: React.FC<OnlineUpdateSettingsProps> = ({ onSnackbar, section = 'all' }) => {
  const online = useOnlineUpdates()
  const state = online?.state ?? null
  const prefs = state?.prefs ?? null
  const frontier = state?.frontier ?? null
  const appUpdate = state?.appUpdate ?? null
  const showFrontier = section !== 'app'
  const showApp = section !== 'frontier'
  const pane = section === 'app' ? 'about' : 'data'

  const [urlDraft, setUrlDraft] = useState(prefs?.frontierSourceUrl ?? DEFAULT_FRONTIER_SOURCE_URL)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false)

  // 只在偏好里的源地址确实变化时同步输入框；其他状态事件不会打断正在输入的内容。
  const savedUrl = prefs?.frontierSourceUrl ?? DEFAULT_FRONTIER_SOURCE_URL
  useEffect(() => {
    setUrlDraft(savedUrl)
    setUrlError(null)
  }, [savedUrl])

  if (!online || !prefs || !frontier || !appUpdate) {
    return (
      <div className="sec" data-pane={pane}>
        {showFrontier ? (
          <div className="sec-t">
            <span>在线更新</span>
          </div>
        ) : null}
        <div className="online-panel">
          <Alert severity="info">
            {online?.bridgeError ?? '在线更新服务初始化中；离线功能不受影响。'}
          </Alert>
        </div>
      </div>
    )
  }

  const run = async (
    kind: Exclude<Busy, null>,
    action: () => Promise<void>
  ): Promise<void> => {
    if (busy) return
    setBusy(kind)
    try {
      await action()
    } catch (err) {
      onSnackbar(err instanceof Error ? err.message : ipcErrorMessage(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  const frontierResultMessage = (error: string | null): void => {
    if (error) onSnackbar(`前沿数据更新失败：${error}`, 'error')
    else onSnackbar('前沿数据已更新', 'success')
  }

  const saveUrlAndCheck = (normalizedUrl: string, okText: string): void => {
    void run('url', async () => {
      await online.setPrefs({ frontierSourceUrl: normalizedUrl })
      const next = await online.checkFrontier()
      const err = next.frontier.status.error
      if (err) onSnackbar(`数据源已保存，但检查失败：${err}`, 'error')
      else onSnackbar(`${okText}，前沿数据已更新`, 'success')
    })
  }

  const handleSaveUrl = (): void => {
    let normalized: string
    try {
      normalized = normalizeSourceUrl(urlDraft)
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : '数据源地址无效')
      return
    }
    setUrlError(null)
    saveUrlAndCheck(normalized, '数据源已保存')
  }

  const handleRestoreDefault = (): void => {
    setUrlError(null)
    saveUrlAndCheck(DEFAULT_FRONTIER_SOURCE_URL, '已恢复默认数据源')
  }

  const handleCheckFrontier = (): void => {
    void run('frontier', async () => {
      const next = await online.checkFrontier()
      frontierResultMessage(next.frontier.status.error)
    })
  }

  const handleAutoToggle = (checked: boolean): void => {
    void run('auto', async () => {
      await online.setPrefs({ frontierAutoUpdate: checked })
      if (checked) {
        const next = await online.checkFrontier()
        frontierResultMessage(next.frontier.status.error)
      } else {
        onSnackbar('已暂停自动更新', 'info')
      }
    })
  }

  const handleIntervalChange = (value: string): void => {
    const hours = Number(value)
    if (hours === prefs.frontierIntervalHours) return
    void run('interval', async () => {
      await online.setPrefs({ frontierIntervalHours: hours })
      onSnackbar(`前沿数据更新频率已设为每 ${hours} 小时`, 'success')
    })
  }

  const handleCheckApp = (): void => {
    void run('check-app', async () => {
      const next = await online.checkAppUpdate()
      const au = next.appUpdate
      if (au.status === 'available') {
        onSnackbar(`发现新版本 v${au.latestVersion ?? ''}`, 'success')
        setUpdateDialogOpen(true)
      } else if (au.status === 'downloaded') {
        setUpdateDialogOpen(true)
      } else if (au.status === 'up-to-date') {
        onSnackbar('当前已是最新版本', 'success')
      } else if (au.status === 'error') {
        onSnackbar(`检查更新失败：${au.error ?? '未知错误'}`, 'error')
      }
    })
  }

  const sourceLabel = SOURCE_LABELS[frontier.status.dataSource] ?? '内置数据'
  const sourceBadgeClass =
    frontier.status.dataSource === 'online'
      ? 'online-badge online'
      : frontier.status.dataSource === 'cache'
        ? 'online-badge cache'
        : 'online-badge builtin'
  const fallbackName =
    frontier.status.dataSource === 'cache'
      ? '本地缓存'
      : frontier.status.dataSource === 'online'
        ? '上次在线数据'
        : '内置数据'
  const intervalOptions = FRONTIER_INTERVAL_OPTIONS.map((h) => ({
    value: String(h),
    label: `${h} 小时`
  }))
  const dirtyUrl = urlDraft.trim() !== prefs.frontierSourceUrl
  const appStatusText =
    appUpdate.status === 'available'
      ? `发现新版本 v${appUpdate.latestVersion ?? ''}`
      : appUpdate.status === 'downloading'
        ? `正在下载安装包${typeof appUpdate.downloadProgress === 'number' ? ` ${appUpdate.downloadProgress}%` : ''}`
        : appUpdate.status === 'downloaded'
          ? `v${appUpdate.latestVersion ?? ''} 安装包已下载`
          : APP_STATUS_TEXT[appUpdate.status] ?? '尚未检查'
  const canOpenUpdate =
    Boolean(appUpdate.latestVersion) && appUpdate.status !== 'idle' && appUpdate.status !== 'up-to-date'

  return (
    <>
      <div className="sec" data-pane={pane}>
        {showFrontier ? (
          <div className="sec-t">
            <span>在线更新</span>
          </div>
        ) : null}
        <div className="online-panel">
          {showFrontier ? (
            <div className="online-block">
            <div className="online-hd">
              <span className="online-hd-title">前沿数据</span>
              <span className={sourceBadgeClass}>{sourceLabel}</span>
              {frontier.status.refreshing ? <span className="online-refreshing">检查中…</span> : null}
            </div>
            <div className="set-row">
              <span className="lb">
                <span className="t">自动更新</span>
              </span>
              <span className="ctl">
                <Switch
                  size="small"
                  checked={prefs.frontierAutoUpdate}
                  onChange={(e) => handleAutoToggle(e.target.checked)}
                  disabled={Boolean(busy)}
                  slotProps={{ input: { 'aria-label': '自动更新前沿数据' } }}
                />
              </span>
            </div>
            <div className="set-row">
              <span className="lb">
                <span className="t">更新频率</span>
                <span className="d">自动更新开启时生效</span>
              </span>
              <span className="ctl">
                <WheelSelectField
                  value={String(prefs.frontierIntervalHours ?? DEFAULT_FRONTIER_INTERVAL_HOURS)}
                  options={intervalOptions}
                  onChange={handleIntervalChange}
                  ariaLabel="前沿数据更新频率"
                  title="选择前沿数据更新频率"
                  style={{ width: 118 }}
                />
              </span>
            </div>
            <div className="online-url-row">
              <span className="online-url-label">数据源地址</span>
              <div className="online-url-controls">
                <input
                  className="inp online-url-input"
                  type="url"
                  value={urlDraft}
                  spellCheck={false}
                  placeholder="https://…/frontier-feed.json"
                  aria-label="前沿数据源地址"
                  aria-invalid={Boolean(urlError)}
                  onChange={(e) => {
                    setUrlDraft(e.target.value)
                    setUrlError(null)
                  }}
                />
                <Button
                  size="small"
                  variant="outlined"
                  disabled={Boolean(busy) || !dirtyUrl}
                  onClick={handleSaveUrl}
                >
                  {busy === 'url' ? '检查中…' : '保存并检查'}
                </Button>
              </div>
              {urlError ? <div className="online-inline-error">{urlError}</div> : null}
            </div>
            <div className="online-foot">
              <div className="online-meta">
                最近成功：{formatWhen(frontier.status.lastSuccessAt)}
                {frontier.status.edition ? ` · 数据日期 ${frontier.status.edition.slice(0, 10)}` : ''}
              </div>
              <div className="online-btns">
                <Button
                  size="small"
                  variant="contained"
                  disabled={Boolean(busy) || frontier.status.refreshing}
                  onClick={handleCheckFrontier}
                >
                  {frontier.status.refreshing || busy === 'frontier' ? '检查中…' : '立即检查'}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={Boolean(busy) || prefs.frontierSourceUrl === DEFAULT_FRONTIER_SOURCE_URL}
                  onClick={handleRestoreDefault}
                >
                  恢复默认源
                </Button>
              </div>
            </div>
            {frontier.status.error ? (
              <div className="online-warning" role="status">
                更新失败：{frontier.status.error}。已回退并继续使用{fallbackName}。
              </div>
            ) : null}
            </div>
          ) : null}

          {showApp ? (
            <div className="online-block">
            <div className="online-hd">
              <span className="online-hd-title">应用更新</span>
              <span className="online-badge builtin">当前 v{appUpdate.currentVersion}</span>
            </div>
            <div className="online-app-row">
              <span className="online-app-status">{appStatusText}</span>
              <div className="online-btns">
                <Button
                  size="small"
                  variant="outlined"
                  disabled={Boolean(busy) || appUpdate.status === 'checking' || appUpdate.status === 'downloading'}
                  onClick={handleCheckApp}
                >
                  {busy === 'check-app' || appUpdate.status === 'checking' ? '检查中…' : '检查更新'}
                </Button>
                {canOpenUpdate ? (
                  <Button size="small" variant="contained" onClick={() => setUpdateDialogOpen(true)}>
                    查看更新
                  </Button>
                ) : null}
              </div>
            </div>
            {appUpdate.retryAt ? (
              <div className="online-warning" role="status">
                GitHub 接口限流。{appUpdate.status === 'error' ? '公开附件也无法验证。' : '已使用公开发布附件。'}
                可于 {new Date(appUpdate.retryAt).toLocaleString()} 后重试。
              </div>
            ) : null}
            {(appUpdate.error || appUpdate.retryAt) && appUpdate.releaseUrl ? (
              <Button size="small" onClick={() => void uniOpenLink(appUpdate.releaseUrl!)}>打开官方发布页</Button>
            ) : null}
            {appUpdate.error ? (
              <div className="online-warning" role="status">更新失败：{appUpdate.error}</div>
            ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {showApp ? (
        <AppUpdateDialog
          open={updateDialogOpen}
          onClose={() => setUpdateDialogOpen(false)}
          onSnackbar={onSnackbar}
        />
      ) : null}
    </>
  )
}

export default OnlineUpdateSettings
