/**
 * 设置页 · 院校库表格（V3 T05 / §6.6）
 * - MUI Table(size="small") 渲染全部 20 所院校，列规则严格按设计文档 §6.6
 * - 行操作「设为当前」→ 档位菜单（1 日 / 3 日 / 一周 / 一月 / 永久）→ onPin
 * - 当前已 pin 的行显示「已锁定 · 到期 {expiresOn}」+「取消锁定」→ onUnpin
 * - 顶部「导入院校库 JSON」→ onImport；「打开数据目录」→ appOpenUserDataFolder
 * - qsRefreshDue 为真时顶部显示 Alert(severity="info") 提示条（§2.6 文案）
 * - QS 列四种形态（number / band / 不参与 / —）均不得渲染出 undefined
 *
 * 铁律：组件层不硬编码品牌色；配色列消费 resolveBrand 派生值，回退色用 lib/brand 的 FALLBACK_BRAND。
 */
import React, { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Paper from '@mui/material/Paper'
import Alert from '@mui/material/Alert'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import IconButton from '@mui/material/IconButton'
import TextField from '@mui/material/TextField'
import FileDownloadIcon from '@mui/icons-material/FileDownload'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import LockIcon from '@mui/icons-material/Lock'
import CloseIcon from '@mui/icons-material/Close'
import type { PinDuration, University, UniversityBrandOverrides } from '../../types'
import { appOpenUserDataFolder } from '../../ipc'
import { FALLBACK_BRAND, resolveBrand } from '../../lib/brand'

interface UniversityLibrarySettingsProps {
  /** 全 20 所院校（含 inRotation=false） */
  universities: University[]
  /** 当前被 pin 的院校 id（来自 uniToday）；无 pin 时为 null */
  pinnedId: string | null
  /** pin 到期日（'YYYY-MM-DD'），forever 时为 null */
  pinExpiresOn: string | null
  /** QS / 软科数据是否可能过期（来自 uniToday.qsRefreshDue） */
  qsRefreshDue: boolean
  /** V3 增量：手填配色覆盖层（universityId → { primary, secondary }） */
  brandOverrides: UniversityBrandOverrides
  /** 「设为当前」→ 主进程 uniPin */
  onPin: (universityId: string, duration: PinDuration) => Promise<void>
  /** 「取消锁定」→ 主进程 uniUnpin */
  onUnpin: () => Promise<void>
  /** 「导入院校库 JSON」→ 主进程 uniImportFile 后刷新 */
  onImport: () => Promise<void>
  /** 手填配色保存（primary / secondary 为 #RRGGBB 或 null） */
  onSetBrandOverride: (universityId: string, primary: string | null, secondary: string | null) => Promise<void>
  /** 清除该校手填配色（回落到官方库值） */
  onClearBrandOverride: (universityId: string) => Promise<void>
}

/** 合法手填色号：#RRGGBB（严格 6 位，与主进程校验一致） */
const BRAND_HEX_RE = /^#[0-9a-fA-F]{6}$/

/** 取色器默认值：中性灰占位（组件层不得硬编码任何院校品牌色，此处仅为无值时的 UI 占位） */
const PICKER_PLACEHOLDER = '#888888'

/** 单个字段（主色 / 辅色）的就地编辑控件 */
const BrandFieldEditor: React.FC<{
  label: string
  /** 手填值（覆盖层）；未手填为 null */
  override: string | null
  /** 库内官方值（含 resolveBrand 回退后的派生值），用于回显与清除后回落 */
  fallbackValue: string
  busy: boolean
  disabled: boolean
  onCommit: (value: string | null) => Promise<void>
}> = ({ label, override, fallbackValue, busy, disabled, onCommit }) => {
  // 展示值：有手填用色号本身，无手填展示实际生效色（派生值可能为 3 位缩写，取色器兜底归一化）
  const displayValue = override ?? fallbackValue
  const [draft, setDraft] = useState<string>(displayValue)
  const [error, setError] = useState<string>('')

  // 外部值变化（保存成功 / 清除 / 导入库）→ 同步草稿
  useEffect(() => {
    setDraft(displayValue)
    setError('')
  }, [displayValue])

  const pickerValue = BRAND_HEX_RE.test(draft)
    ? draft
    : BRAND_HEX_RE.test(displayValue)
      ? displayValue
      : PICKER_PLACEHOLDER

  /** 提交草稿：合法则上抛；非法则回滚并给出局部提示 */
  const commit = async (): Promise<void> => {
    const value = draft.trim()
    if (value === '') {
      setError('')
      setDraft(displayValue)
      return
    }
    if (!BRAND_HEX_RE.test(value)) {
      setError('需 #RRGGBB')
      setDraft(displayValue)
      return
    }
    setError('')
    if (value.toLowerCase() === (override ?? '').toLowerCase()) return
    await onCommit(value.toLowerCase())
  }

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.25 }}>
      <Typography variant="caption" sx={{ width: 26, color: 'var(--muted)', flex: '0 0 auto' }}>
        {label}
      </Typography>
      <Box
        component="input"
        type="color"
        value={pickerValue}
        disabled={disabled || busy}
        aria-label={`${label}取色器`}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => void onCommit(e.target.value.toLowerCase())}
        sx={{
          width: 22,
          height: 22,
          p: 0,
          border: '1px solid rgba(0,0,0,0.15)',
          borderRadius: '4px',
          background: 'transparent',
          cursor: disabled || busy ? 'not-allowed' : 'pointer',
          flex: '0 0 auto'
        }}
      />
      <TextField
        size="small"
        variant="outlined"
        value={draft}
        disabled={disabled}
        error={error !== ''}
        helperText={error}
        placeholder="#RRGGBB"
        aria-label={`${label}色号`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void commit()
          }
        }}
        inputProps={{ style: { fontFamily: 'monospace', fontSize: 11 } }}
        sx={{
          width: 96,
          flex: '0 0 auto',
          '& .MuiInputBase-root': { height: 24 },
          '& .MuiInputBase-input': { py: 0.25, px: 0.5 },
          '& .MuiFormHelperText-root': { mx: 0, mt: 0.25, fontSize: 10, lineHeight: 1.2 }
        }}
      />
      <Tooltip title={override ? '清除手填，回落到官方色' : '暂无手填色'}>
        <span>
          <IconButton
            size="small"
            disabled={override === null || busy}
            aria-label={`清除${label}手填`}
            onClick={() => {
              setError('')
              void onCommit(null)
            }}
            sx={{ p: 0.25 }}
          >
            <CloseIcon sx={{ fontSize: 13 }} />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  )
}

/** 锁定期档位选项（顺序与 §6.6 一致） */
const DURATION_OPTIONS: { value: PinDuration; label: string }[] = [
  { value: '1d', label: '1 日' },
  { value: '3d', label: '3 日' },
  { value: '1w', label: '一周' },
  { value: '1m', label: '一月' },
  { value: 'forever', label: '永久' }
]

/** 软科 2025 列渲染（§6.6）：未上榜 / 名次 · 百分位 / — ；绝不渲染 undefined */
function renderRuanke(uni: University): React.ReactNode {
  const rk = uni.ruanke
  if (!rk) return '—'
  if (rk.notRanked) return <span style={{ color: 'var(--muted)' }}>未上榜</span>
  if (rk.rank != null) {
    const text = `第 ${rk.rank} 名 · ${rk.percentile ?? ''}`
    if (rk.percentileInferred) {
      return (
        <Tooltip title="百分位段为推算值待复核">
          <span style={{ borderBottom: '1px dotted var(--muted)', cursor: 'help' }}>
            {text} *
          </span>
        </Tooltip>
      )
    }
    return text
  }
  return '—'
}

/** QS 2027 列渲染（§6.6，不做 300 过滤）：#{rank} / {band} / 不参与 / — ；绝不渲染 undefined */
function renderQs(uni: University): React.ReactNode {
  const rank = uni.qsRank
  const band = uni.qsRankBand
  if (rank != null) return `#${rank}`
  if (band != null) return band
  // 两字段均缺失（malformed JSON）视为缺数据
  if (uni.qsRank === undefined && uni.qsRankBand === undefined) return '—'
  return '不参与'
}

const UniversityLibrarySettings: React.FC<UniversityLibrarySettingsProps> = ({
  universities,
  pinnedId,
  pinExpiresOn,
  qsRefreshDue,
  brandOverrides,
  onPin,
  onUnpin,
  onImport,
  onSetBrandOverride,
  onClearBrandOverride
}) => {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [menuUniId, setMenuUniId] = useState<string>('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const openDurationMenu = (event: React.MouseEvent<HTMLElement>, universityId: string): void => {
    setMenuUniId(universityId)
    setMenuAnchor(event.currentTarget)
  }

  const closeDurationMenu = (): void => {
    setMenuAnchor(null)
    setMenuUniId('')
  }

  const handlePickDuration = async (duration: PinDuration): Promise<void> => {
    const id = menuUniId
    closeDurationMenu()
    if (!id) return
    setBusyId(id)
    try {
      await onPin(id, duration)
    } finally {
      setBusyId(null)
    }
  }

  const handleUnpin = async (): Promise<void> => {
    setBusyId('__unpin__')
    try {
      await onUnpin()
    } finally {
      setBusyId(null)
    }
  }

  /**
   * 手填配色提交：value === null → 清除该字段手填值（回落到官方色）；
   * value 为 #RRGGBB → 写入覆盖层。另一字段传当前覆盖值，保证不误清。
   */
  const handleCommitBrand = async (
    universityId: string,
    field: 'primary' | 'secondary',
    value: string | null
  ): Promise<void> => {
    const current = brandOverrides[universityId] ?? { primary: null, secondary: null }
    const nextPrimary = field === 'primary' ? value : current.primary
    const nextSecondary = field === 'secondary' ? value : current.secondary
    setBusyId(`brand:${universityId}`)
    try {
      // 两个字段都无手填值 → 直接清除整条覆盖（避免留下空条目）
      if (nextPrimary === null && nextSecondary === null) {
        await onClearBrandOverride(universityId)
      } else {
        await onSetBrandOverride(universityId, nextPrimary, nextSecondary)
      }
    } finally {
      setBusyId(null)
    }
  }

  const handleClearBrand = async (universityId: string): Promise<void> => {
    setBusyId(`brand:${universityId}`)
    try {
      await onClearBrandOverride(universityId)
    } finally {
      setBusyId(null)
    }
  }

  const handleOpenFolder = async (): Promise<void> => {
    try {
      await appOpenUserDataFolder()
    } catch {
      /* 打开数据目录失败不打断设置页 */
    }
  }

  const isPinned = (id: string): boolean => pinnedId === id

  return (
    <Card variant="outlined" sx={{ mt: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 0.5, fontWeight: 700 }}>
          院校库
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          轮换池与院校信息；可将任意院校「设为当前」锁定显示，或导入最新院校库 JSON 更新数据
        </Typography>

        {qsRefreshDue && (
          <Alert severity="info" sx={{ mb: 1.5 }}>
            QS / 软科数据可能已过期（上次更新 2026-09-30），建议导入最新院校库 JSON
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 1, mb: 1.5, flexWrap: 'wrap' }}>
          <Button size="small" variant="outlined" startIcon={<FileDownloadIcon />} onClick={() => void onImport()}>
            导入院校库 JSON
          </Button>
          <Button size="small" variant="outlined" startIcon={<FolderOpenIcon />} onClick={() => void handleOpenFolder()}>
            打开数据目录
          </Button>
        </Box>

        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 460 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700 }}>院校</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>学科评估</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>软科 2025</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>QS 2027</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>配色</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>轮播</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>操作</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {universities.map((uni) => {
                const rb = resolveBrand(uni.brand)
                const override = brandOverrides[uni.id]
                const hasOverride = !!override && (override.primary !== null || override.secondary !== null)
                const brandBusy = busyId === `brand:${uni.id}`
                const pinned = isPinned(uni.id)
                return (
                  <TableRow key={uni.id} hover>
                    {/* 院校：中文名 + 英文名 */}
                    <TableCell>
                      <Box sx={{ fontWeight: 600, fontSize: 13 }}>{uni.name}</Box>
                      {uni.enName && (
                        <Box sx={{ fontSize: 11, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: 0.3 }}>
                          {uni.enName}
                        </Box>
                      )}
                    </TableCell>

                    {/* 学科评估：null → 灰字「未参评」 */}
                    <TableCell>
                      {uni.disciplineLevel ? (
                        uni.disciplineLevel
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>未参评</span>
                      )}
                    </TableCell>

                    {/* 软科 2025 */}
                    <TableCell>{renderRuanke(uni)}</TableCell>

                    {/* QS 2027（四分支全覆盖，无 undefined） */}
                    <TableCell>{renderQs(uni)}</TableCell>

                    {/* 配色：可就地手填主色 / 辅色；无 brand → resolveBrand 回退色 */}
                    <TableCell>
                      <Box sx={{ minWidth: 190 }}>
                        <BrandFieldEditor
                          label="主色"
                          override={override?.primary ?? null}
                          fallbackValue={rb.primary}
                          busy={brandBusy}
                          disabled={false}
                          onCommit={(value) => handleCommitBrand(uni.id, 'primary', value)}
                        />
                        <BrandFieldEditor
                          label="辅色"
                          override={override?.secondary ?? null}
                          fallbackValue={rb.secondary}
                          busy={brandBusy}
                          disabled={false}
                          onCommit={(value) => handleCommitBrand(uni.id, 'secondary', value)}
                        />
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.5, flexWrap: 'wrap' }}>
                          {hasOverride ? (
                            <Tooltip title="已手工覆盖官方色">
                              <Box
                                component="span"
                                sx={{
                                  fontSize: 10,
                                  px: 0.5,
                                  py: '1px',
                                  borderRadius: '3px',
                                  color: 'var(--brand)',
                                  border: '1px solid var(--brand)',
                                  lineHeight: 1.4,
                                  flex: '0 0 auto'
                                }}
                              >
                                手填
                              </Box>
                            </Tooltip>
                          ) : (
                            <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
                              {rb.isFallback ? `${FALLBACK_BRAND}（回退）` : '官方色'}
                            </Typography>
                          )}
                          {hasOverride && (
                            <Tooltip title="清除全部手填，回落到官方色">
                              <span>
                                <Button
                                  size="small"
                                  color="inherit"
                                  disabled={brandBusy}
                                  onClick={() => void handleClearBrand(uni.id)}
                                  sx={{ minWidth: 0, p: 0, fontSize: 11, textTransform: 'none' }}
                                >
                                  清除手填
                                </Button>
                              </span>
                            </Tooltip>
                          )}
                        </Box>
                      </Box>
                    </TableCell>

                    {/* 轮播 */}
                    <TableCell>
                      {uni.inRotation ? (
                        <span style={{ color: 'var(--brand)' }}>参与</span>
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>仅库内</span>
                      )}
                    </TableCell>

                    {/* 操作 */}
                    <TableCell>
                      {pinned ? (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <Typography variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                            <LockIcon sx={{ fontSize: 13 }} />
                            {pinExpiresOn ? `已锁定 · 到期 ${pinExpiresOn}` : '已锁定 · 永久'}
                          </Typography>
                          <Button
                            size="small"
                            color="inherit"
                            disabled={busyId === '__unpin__'}
                            onClick={() => void handleUnpin()}
                          >
                            取消锁定
                          </Button>
                        </Box>
                      ) : (
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={busyId === uni.id}
                          onClick={(e) => openDurationMenu(e, uni.id)}
                        >
                          设为当前
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>

      {/* 档位选择菜单 */}
      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeDurationMenu}>
        {DURATION_OPTIONS.map((opt) => (
          <MenuItem key={opt.value} onClick={() => void handlePickDuration(opt.value)}>
            {opt.label}
          </MenuItem>
        ))}
      </Menu>
    </Card>
  )
}

export default UniversityLibrarySettings
