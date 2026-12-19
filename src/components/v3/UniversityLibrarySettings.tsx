/**
 * 设置页 · 院校库表格（V3 T05 / §6.6）
 * - MUI Table(size="small") 渲染全部 20 所院校，列规则严格按设计文档 §6.6
 * - 行操作「设为当前」→ 档位菜单（1 日 / 3 日 / 一周 / 一月 / 永久）→ onPin
 * - 当前已 pin 的行显示「已锁定 · 到期 {expiresOn}」+「取消锁定」→ onUnpin
 * - 顶部「导入院校库 JSON」→ onImport；「打开数据目录」→ appOpenUserDataFolder
 * - qsRefreshDue 为真时顶部显示可关闭的 Alert(severity="info") 提示条（V4.18 起改显真实
 *   lastLibraryUpdatedAt，不再硬编码日期；文案见下方「文案铁律变更」注释）
 * - V4.18 第 2 期新增「同步院校数据」按钮 → 主进程 ranking:sync（联网核对软科三榜）
 * - QS 列四种形态（number / band / 不参与 / —）均不得渲染出 undefined
 *
 * 铁律：组件层不硬编码品牌色；配色列消费 resolveBrand 派生值，回退色用 lib/brand 的 FALLBACK_BRAND。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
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
import Switch from '@mui/material/Switch'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import FileDownloadIcon from '@mui/icons-material/FileDownload'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import ImageIcon from '@mui/icons-material/Image'
import RefreshIcon from '@mui/icons-material/Refresh'
import SyncIcon from '@mui/icons-material/Sync'
import LockIcon from '@mui/icons-material/Lock'
import AddIcon from '@mui/icons-material/Add'
import CloseIcon from '@mui/icons-material/Close'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import type {
  DisciplineTier,
  NewUniversityInput,
  PinDuration,
  RankingSyncResult,
  RankingSyncStatus,
  University,
  UniversityBrandOverrides,
  UniversityCustomImages
} from '../../types'
import { appOpenUniImagesFolder, appOpenUserDataFolder, rankingStatus, uniReloadImages } from '../../ipc'
import { FALLBACK_BRAND, resolveBrand } from '../../lib/brand'
import { tierMissingText, tierShort, tierText } from '../../lib/discipline'
import { buildIdCandidate } from '../../lib/universityId'
import { universityAbbr } from '../../data/universityAbbr'

interface UniversityLibrarySettingsProps {
  /** 全 20 所院校（含 inRotation=false） */
  universities: University[]
  /**
   * ★ V4.32：软科名次口径（决定「软科」列头文案）。
   * - `'bcsr'` → 列头「软科 2025」（BCSR2025 学科榜）
   * - `'bcmr'` → 列头「软科专业榜 2026」（BCMR2026 专业榜，榜不同、不可横向比较）
   *
   * ⚠️ 缺省 = `'bcsr'`（与既有四专业一致）。旧库/未加载时按 bcsr 显示。
   */
  ruankeSource?: 'bcsr' | 'bcmr'
  /** 当前被 pin 的院校 id（来自 uniToday）；无 pin 时为 null */
  pinnedId: string | null
  /** pin 到期日（'YYYY-MM-DD'），forever 时为 null */
  pinExpiresOn: string | null
  /** QS / 软科数据是否可能过期（来自 uniToday.qsRefreshDue） */
  qsRefreshDue: boolean
  /**
   * V4.18 第 2 期：院校数据上次更新日期（'YYYY-MM-DD'，来自 university-state 的
   * lastLibraryUpdatedAt）；从未更新过为 null。提示条据此显示真实日期 ——
   * 原实现里硬编码的「上次更新 2026-09-30」与任何字段都无关联，已删除。
   */
  lastLibraryUpdatedAt: string | null
  /**
   * 榜单证据库版本取证（来自 uniToday，2026-12 新增）。
   *
   * 三者含义**各不相同**，UI 上不得混用：
   *   · `libraryDataVersion`    —— 数据文件的内容版本（如 '2026.10-r3'）
   *   · `libraryDataUpdatedAt`  —— 该文件内容的定稿日（榜单发布 + 人工核对后的日期）
   *   · `libraryLastSyncedAt`   —— **应用**本机最近一次成功联网核对该文件的时间戳
   * 全部可选：读不到时整行不渲染，而不是显示「未知」占位 —— 占位会被误读成「数据坏了」。
   */
  libraryDataVersion?: string | null
  libraryDataUpdatedAt?: string | null
  libraryLastSyncedAt?: string | null
  /**
   * V4.18 第 2 期：「同步院校数据」按钮 → 主进程 ranking:sync（联网核对三榜）。
   *
   * V4.19 两步确认：
   *   - `onSyncRankings(false)` = 第一次点击，只取回 diff 清单（有名单变动时被守卫拦住，
   *     `blockedByDiff=true`、`wrote=false`），由本组件展示核对清单；
   *   - `onSyncRankings(true)` = 用户在清单上点「确认写入」，守卫才放行落盘。
   *
   * 组件层**不自己决定要不要写** —— 写不写由主进程守卫与用户的显式确认共同决定。
   */
  onSyncRankings: (confirmed?: boolean) => Promise<RankingSyncResult>
  /** V3 增量：手填配色覆盖层（universityId → { primary, secondary }） */
  brandOverrides: UniversityBrandOverrides
  /**
   * V4：院校 id → 当前专业档位（discGet().tierByUniversity）。
   * 可选：不传时「档位」列全部按「未入选」显示。值为 null 同样表示未入选（绝不猜档）。
   */
  tierMap?: Record<string, DisciplineTier | null>
  /**
   * ★ V4.32：档位完整文案（tooltip 用），逐字取自专业目录 `rankingPolicy.tier`。
   * 由 SettingsView 用 `tierRuleText(catalog)` 算好后传入 —— **单一数据源**，
   * 避免此处另写一份与目录漂移的平行文案。
   * 缺省 / 缺某键 → `tierText` 回落到内置兜底文案。
   */
  tierTexts?: Partial<Record<DisciplineTier, string>>
  /** 「设为当前」→ 主进程 uniPin */
  onPin: (universityId: string, duration: PinDuration) => Promise<void>
  /** 「取消锁定」→ 主进程 uniUnpin */
  onUnpin: () => Promise<void>
  /** 「导入院校库 JSON」→ 主进程 uniImportFile 后刷新 */
  onImport: () => Promise<void>
  /**
   * V3.4：新增一所院校 → 主进程 uni:addUniversity（写当前专业的用户库）。
   * 返回最终落库的条目（id 可能被自动加过 -2 后缀，故必须回显而不是前端猜）。
   */
  onAddUniversity: (input: NewUniversityInput) => Promise<University>
  /** V4.1：切换某所院校是否参与每日轮换池 → 主进程 uni:setRotation */
  onSetRotation: (universityId: string, inRotation: boolean) => Promise<void>
  /** V4.1：删除某所院校（仅用户自建 / 导入的可删）→ 主进程 uni:removeUniversity */
  onRemoveUniversity: (universityId: string) => Promise<void>
  /** 手填配色保存（primary / secondary 为 #RRGGBB 或 null） */
  onSetBrandOverride: (universityId: string, primary: string | null, secondary: string | null) => Promise<void>
  /** 清除该校手填配色（回落到官方库值） */
  onClearBrandOverride: (universityId: string) => Promise<void>
  /**
   * ⚠️ 交互口径（2026-10-06 用户拍板）：院校名**不弹详情**，恢复为纯文本。
   *   曾短暂做成 `.uls-uni-name` 按钮入口，当晚与 hero 入口一并否决后撤回。
   *   至此 **UniversityDetailDialog 已无任何入口，组件随之删除**（不留死代码）。
   *   护栏 qa-v414-detail-dialogs.test.ts 断言此处必须是纯文本 Box，勿再加按钮。
   */
}

/**
 * 表格总列数 —— 分组标题行要横跨整表。
 * ⚠️ 改表格列时**必须**同步改这里，否则分组标题只盖住前 N 列，右边露出空白。
 * 计数依据下方 <TableHead>：院校 / 学科评估 / 档位 / 软科 2025 / QS 2027 / 配色 / 轮换 / 自定义图 / 操作 = 9。
 */
const TABLE_COLSPAN = 9

/** 合法手填色号：#RRGGBB（严格 6 位，与主进程校验一致） */
const BRAND_HEX_RE = /^#[0-9a-fA-F]{6}$/

/** 取色器默认值：中性灰占位（组件层不得硬编码任何院校品牌色，此处仅为无值时的 UI 占位） */
const PICKER_PLACEHOLDER = '#888888'

/** V3.3 说明文字与文件名提示的等宽样式 */
const CODE_SX = {
  fontFamily: 'monospace',
  px: 0.4,
  py: '1px',
  mx: 0.25,
  borderRadius: '3px',
  bgcolor: 'action.hover'
}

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
        slotProps={{ htmlInput: { style: { fontFamily: 'monospace', fontSize: 11 } } }}
        sx={{
          width: 96,
          flex: '0 0 auto',
          '& .MuiInputBase-root': { height: 24 },
          '& .MuiInputBase-input': { py: 0.25, px: 0.5 },
          // ★ 原 fontSize:10 低于 --fs-micro(11px) 硬下限 → 统一提到 11。
          //   10px 在Windows 100% DPI 下已属可读性边缘，125%缩放虽放大但 100% 下中文会糊。
          '& .MuiFormHelperText-root': { mx: 0, mt: 0.25, fontSize: 11, lineHeight: 1.2 }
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

/** 渲染序列里的一项：分组标题，或一所院校（判别联合，替代提取 Row 组件） */
type RotationRowItem =
  | {
      kind: 'group'
      key: string
      title: string
      count: number
      note: string
      barColor: string
      hint?: string
    }
  | { kind: 'row'; key: string; uni: University }

/**
 * V4.1：分组标题行（「每日轮换池」/「未加入轮换」）。
 *
 * 语义：这是**纯视觉分组辅助**，不是一所院校。它活在 <tbody> 里，读屏软件会当成
 * 一行数据念出来（"每日轮换池 29 所" 后面紧跟真正的院校行，反而更乱）。
 * 故整行 role="presentation" + 单元格 aria-hidden，让辅助技术直接跳过。
 * 分组信息本身不丢：每行「轮换」列的开关已有 `aria-label={`${uni.name} 参与每日轮换`}`，
 * 读屏用户逐行听开关状态即可知道分组。
 */
const GroupTitleRow: React.FC<{
  /** 组名，如「每日轮换池」 */
  title: string
  /** 该组院校数（已筛选后的数量） */
  count: number
  /** 组说明，如「每日自动轮换」 */
  note: string
  /** 竖条颜色：轮换组用品牌色，非轮换组用 --line 弱化 */
  barColor: string
  /** 右侧灰字补充说明；为空则不渲染（避免空元素占位） */
  hint?: string
}> = ({ title, count, note, barColor, hint }) => (
  <TableRow
    role="presentation"
    sx={{ '& td': { py: 0.5, borderBottom: '1px solid var(--line-2)', bgcolor: 'transparent' } }}
  >
    <TableCell colSpan={TABLE_COLSPAN} aria-hidden="true" sx={{ py: 0.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box sx={{ width: 3, height: 14, borderRadius: '2px', flex: 'none', bgcolor: barColor }} />
        <Box sx={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)' }}>{title}</Box>
        <Box sx={{ fontSize: 11, color: 'var(--muted)' }}>
          {count} 所 · {note}
        </Box>
        {hint !== undefined && (
          <Box sx={{ ml: 'auto', fontSize: 11, color: 'var(--muted)' }}>{hint}</Box>
        )}
      </Box>
    </TableCell>
  </TableRow>
)

const UniversityLibrarySettings: React.FC<UniversityLibrarySettingsProps> = ({
  universities,
  ruankeSource = 'bcsr',
  pinnedId,
  pinExpiresOn,
  qsRefreshDue,
  lastLibraryUpdatedAt,
  libraryDataVersion,
  libraryDataUpdatedAt,
  libraryLastSyncedAt,
  onSyncRankings,
  brandOverrides,
  tierMap,
  tierTexts,
  onPin,
  onUnpin,
  onImport,
  onAddUniversity,
  onSetRotation,
  onRemoveUniversity,
  onSetBrandOverride,
  onClearBrandOverride
}) => {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [menuUniId, setMenuUniId] = useState<string>('')
  const [busyId, setBusyId] = useState<string | null>(null)
  /** V3.3：用户自定义图片命中情况（universityId → 命中的文件名，null = 用户未提供） */
  const [customImages, setCustomImages] = useState<UniversityCustomImages>({})
  const [imagesBusy, setImagesBusy] = useState(false)

  // ===== V3.4：新增院校折叠表单 =====
  const [addOpen, setAddOpen] = useState<boolean>(false)
  const [addName, setAddName] = useState<string>('')
  const [addEnName, setAddEnName] = useState<string>('')
  const [addId, setAddId] = useState<string>('')
  const [addLocation, setAddLocation] = useState<string>('')
  const [addBusy, setAddBusy] = useState<boolean>(false)
  const [addErr, setAddErr] = useState<string>('')
  /** V4.1：新增时是否直接加入每日轮换池。★ 默认 false —— 加一所院校不该悄悄改变既有轮换结果 */
  const [addInRotation, setAddInRotation] = useState<boolean>(false)

  // ===== V4.1：轮换开关 + 删除院校 =====
  /** 删除确认框的目标院校；null = 关闭 */
  const [delTarget, setDelTarget] = useState<University | null>(null)

  // ===== V4.18 第 2 期：软科三榜同步 =====
  /** 同步进行中（按钮置灰 + 文案切「同步中…」，防连点） */
  const [syncBusy, setSyncBusy] = useState<boolean>(false)
  /** 过期提示条是否被用户关掉（本次会话内不再弹出） */
  const [dueDismissed, setDueDismissed] = useState<boolean>(false)
  /** 上次同步结果的一句话（ranking:status 的 last；空 = 本次会话还没同步过） */
  const [lastSyncNote, setLastSyncNote] = useState<string>('')
  /**
   * V4.19：待用户确认的 diff 清单。
   * 非 null = 第一次同步发现了名单变动、被主进程守卫拦住（blockedByDiff），
   * 这里摆出逐专业清单，等用户点「确认写入」才以 confirmed=true 再发一次。
   * null = 没有待确认的变更。
   */
  const [pendingDiff, setPendingDiff] = useState<RankingSyncResult | null>(null)

  useEffect(() => {
    let alive = true
    void rankingStatus()
      .then((st: RankingSyncStatus) => {
        // 内存态：重启后 last 为 null，此时不显示任何同步记录（不留假数据）
        if (!alive || !st.last) return
        const at = st.last.finishedAt.slice(0, 16).replace('T', ' ')
        setLastSyncNote(st.last.ok ? `上次同步 ${at}：${st.last.message}` : `上次同步 ${at} 失败：${st.last.message}`)
      })
      .catch(() => {
        /* 状态查询失败不影响设置页主体 */
      })
    return () => {
      alive = false
    }
  }, [])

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

  // ---------------------------------------------------------------- V3.4：新增院校

  /** 折叠/展开表单：收起时清掉错误，避免下次打开还挂着上一条红字 */
  const toggleAddForm = (): void => {
    setAddOpen((v) => {
      if (v) setAddErr('')
      return !v
    })
  }

  /** id 实时预览：手填优先，否则按英文名自动生成（与主进程同一纯函数，口径必然一致） */
  const addIdPreview = useMemo(() => {
    const manual = addId.trim()
    if (manual !== '') return manual
    if (addEnName.trim() === '') return '（需填英文名或手填 id）'
    return buildIdCandidate({ enName: addEnName })
  }, [addName, addEnName, addId])

  const handleSubmitAdd = async (): Promise<void> => {
    if (addBusy) return
    if (addName.trim() === '') {
      setAddErr('请填写院校中文名')
      return
    }
    if (addEnName.trim() === '' && addId.trim() === '') {
      setAddErr('请填写英文名（用于自动生成 id），或直接手填 id')
      return
    }
    setAddBusy(true)
    setAddErr('')
    try {
      await onAddUniversity({
        name: addName.trim(),
        enName: addEnName.trim() === '' ? undefined : addEnName.trim(),
        id: addId.trim() === '' ? undefined : addId.trim(),
        location: addLocation.trim() === '' ? undefined : addLocation.trim(),
        inRotation: addInRotation
      })
      // 成功后收起并清空：id 可能是主进程去重后加过 -2 的，必须靠返回值才准确
      setAddOpen(false)
      setAddName('')
      setAddEnName('')
      setAddId('')
      setAddLocation('')
      setAddInRotation(false)
    } catch (err) {
      // 主进程抛的已是中文可读错误；这里就地显示，不弹 snackbar 打断表单填写
      setAddErr(err instanceof Error ? err.message : String(err))
    } finally {
      setAddBusy(false)
    }
  }

  // ---------------------------------------------------------------- V4.1：轮换开关与删除

  /**
   * 切换「是否参与每日轮换池」。
   * 语义：关闭 = 仅库内 —— 仍可手动「设为当前」，只是不再进入每日自动轮换。
   * 错误已在 SettingsView 侧弹 snackbar，这里只需保证 busyId 复位。
   */
  const handleToggleRotation = async (universityId: string, next: boolean): Promise<void> => {
    if (busyId !== null) return
    setBusyId(`rot:${universityId}`)
    try {
      await onSetRotation(universityId, next)
    } finally {
      setBusyId(null)
    }
  }

  /** 打开确认框（真正的删除在用户点「确认删除」后才发生） */
  const handleAskRemove = (university: University): void => {
    setDelTarget(university)
  }

  const handleConfirmRemove = async (): Promise<void> => {
    const target = delTarget
    if (!target) return
    setBusyId(`del:${target.id}`)
    try {
      await onRemoveUniversity(target.id)
      setDelTarget(null)
    } catch {
      // 错误已由 SettingsView 弹 snackbar；保持确认框打开，让用户能直接重试或取消
    } finally {
      setBusyId(null)
    }
  }

  /**
   * V3.3：重新扫描用户自定义图片目录。
   * 该调用同时让主进程广播 uni:updated，主界面 hero 卡片据此自动换肤 ——
   * 因此用户放完图片后无需重启应用，点一次按钮即生效。
   */
  const reloadCustomImages = async (): Promise<void> => {
    setImagesBusy(true)
    try {
      setCustomImages(await uniReloadImages())
    } catch {
      /* 扫描失败不打断设置页 */
    } finally {
      setImagesBusy(false)
    }
  }

  /** 挂载时读一次自定义图片状态，使表格上的「已自定义」标记与磁盘一致 */
  useEffect(() => {
    void reloadCustomImages()
  }, [])

  const handleOpenUniImages = async (): Promise<void> => {
    try {
      await appOpenUniImagesFolder()
    } catch {
      /* 打开目录失败不打断设置页 */
    }
  }

  const isPinned = (id: string): boolean => pinnedId === id

  /** V4.1：待删院校已上传的图片文件名（确认框里逐条列出，让用户知道删完还剩什么在磁盘上） */
  const delImageFiles = useMemo<string[]>(() => {
    const imgs = delTarget ? customImages[delTarget.id] : undefined
    if (!imgs) return []
    return [imgs.emblem, ...imgs.photos].filter((f): f is string => typeof f === 'string' && f !== '')
  }, [delTarget, customImages])

  /** V4.1：删除进行中（确认框按钮置灰，防连点） */
  const delBusy = delTarget !== null && busyId === `del:${delTarget.id}`

  /** 档位列：有档位 → 短名（tooltip 显示完整口径）；null / 缺 key → 「未入选」（绝不用扩展档顶替） */
  const renderTier = (universityId: string): React.ReactNode => {
    const t = tierMap?.[universityId] ?? null
    if (t) {
      return (
        <Tooltip title={tierTexts?.[t] ?? tierText(t)}>
          <span>{tierShort(t)}</span>
        </Tooltip>
      )
    }
    return <span style={{ color: 'var(--muted)' }}>{tierMissingText()}</span>
  }

  /**
   * V4.1：把 `universities` 摊平成「分组标题 + 院校行」交错的渲染序列。
   *
   * 为什么摊平而不是「两个 map + 提取 Row 组件」：
   *   院校行那段 JSX 有 200+ 行、内部引用了 tierMap / customImages / brandOverrides /
   *   busyId 等一大堆闭包变量。提取成独立组件要手工搬十几条 props，搬错一处就是
   *   静默的渲染异常。摊平后**院校行的 JSX 一个字符都不用改**，只在 map 回调开头
   *   多加一个「这一项是标题就 return 标题」的分支 —— 破坏面最小。
   *
   * ★ 刻意**不在这里排序**：`universities` 已在 SettingsView.tsx 的
   *   visibleUniversities 里按 `inRotation` 排好序（轮换在前），本组件只做**切分**。
   * ★ 按**筛选后**的结果切分（prop 本身就是筛选后的列表），所以搜索某一所时
   *   计数天然是筛选后的数量，不会出现「每日轮换池 · 0 所」的空标题。
   * ★ 空组整组不渲染（连标题一起省掉）。
   */
  const rotationRows = useMemo<RotationRowItem[]>(() => {
    const rot: University[] = []
    const off: University[] = []
    for (const u of universities) {
      if (u.inRotation === true) rot.push(u)
      else off.push(u)
    }
    const items: RotationRowItem[] = []
    if (rot.length > 0) {
      items.push({
        kind: 'group',
        key: '__group_rot__',
        title: '每日轮换池',
        count: rot.length,
        note: '每日自动轮换',
        barColor: 'var(--brand)',
        hint: '置顶显示'
      })
    }
    for (const u of rot) items.push({ kind: 'row', key: u.id, uni: u })
    if (off.length > 0) {
      items.push({
        kind: 'group',
        key: '__group_off__',
        title: '未加入轮换',
        count: off.length,
        note: '仍可手动设为当前',
        barColor: 'var(--line)'
      })
    }
    for (const u of off) items.push({ kind: 'row', key: u.id, uni: u })
    return items
  }, [universities])

  /**
   * V4.19 第一步：点「同步院校数据」。
   *
   * 只发 `confirmed=false`：
   *   - 若有名单变动 → 主进程守卫拦住（blockedByDiff=true、wrote=false），
   *     把 diff 清单存进 pendingDiff，等用户核对；
   *   - 若零差异 → 主进程直接落盘（wrote=true），无需确认，清空待确认面板。
   */
  const handleSyncClick = useCallback(async (): Promise<void> => {
    try {
      const r = await onSyncRankings(false)
      setPendingDiff(r.blockedByDiff ? r : null)
    } catch {
      // 错误已由上层弹 snackbar；这里不重复处理，但也不能让 pendingDiff 残留旧清单
      setPendingDiff(null)
    }
  }, [onSyncRankings])

  /**
   * V4.19 第二步：用户在 diff 清单上点「确认写入」。
   *
   * 这一步才发 `confirmed=true`，主进程守卫放行 → 写入 userData 覆盖层（种子文件不动）。
   */
  const handleConfirmWrite = useCallback(async (): Promise<void> => {
    setSyncBusy(true)
    try {
      const r = await onSyncRankings(true)
      // 写成功才清面板；失败时保留清单让用户能看到发生了什么
      if (r.ok && r.wrote) setPendingDiff(null)
    } catch {
      setPendingDiff(null)
    } finally {
      setSyncBusy(false)
    }
  }, [onSyncRankings])

  return (
    <Card variant="outlined" sx={{ mt: 2 }}>
      <CardContent>
        {qsRefreshDue && !dueDismissed && (
          <Alert
            severity="info"
            sx={{ mb: 1.5 }}
            onClose={() => setDueDismissed(true)}
          >
            院校数据可能已过期{lastLibraryUpdatedAt ? `（上次更新 ${lastLibraryUpdatedAt}）` : ''}，
            可点「同步院校数据」联网核对，或直接导入最新院校库 JSON
          </Alert>
        )}

        <Box sx={{ display: 'flex', gap: 1, mb: 1.5, flexWrap: 'wrap' }}>
          <Button size="small" variant="outlined" startIcon={<FileDownloadIcon />} onClick={() => void onImport()}>
            导入院校库 JSON
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<SyncIcon />}
            disabled={syncBusy}
            onClick={() => {
              setSyncBusy(true)
              void handleSyncClick().finally(() => setSyncBusy(false))
            }}
          >
            {syncBusy ? '同步中…' : '同步院校数据'}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={addOpen ? <CloseIcon /> : <AddIcon />}
            onClick={toggleAddForm}
          >
            新增院校
          </Button>
          <Button size="small" variant="outlined" startIcon={<FolderOpenIcon />} onClick={() => void handleOpenFolder()}>
            打开数据目录
          </Button>
          <Button size="small" variant="outlined" startIcon={<ImageIcon />} onClick={() => void handleOpenUniImages()}>
            自定义图片目录
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<RefreshIcon />}
            disabled={imagesBusy}
            onClick={() => void reloadCustomImages()}
          >
            重新读取图片
          </Button>
        </Box>

        {/* ---------- 数据来源取证：版本 / 榜单定稿日 / 本机上次同步 ----------
            三者含义不同，分两段显示：
              · 左侧 = 数据文件自己的版本与定稿日（与「本机做过什么」无关）
              · 右侧 = 本机上次成功联网核对的时间（ISO → 截到分钟）
            缺失项直接不渲染，不写「未知」占位（占位会被读成数据损坏）。 */}
        {(libraryDataVersion || libraryDataUpdatedAt || libraryLastSyncedAt) && (
          <Typography
            variant="caption"
            component="div"
            color="text.secondary"
            sx={{ mb: 1.5, display: 'flex', flexWrap: 'wrap', gap: 1.5 }}
          >
            {libraryDataVersion ? <span>数据版本 {libraryDataVersion}</span> : null}
            {libraryDataUpdatedAt ? <span>榜单定稿 {libraryDataUpdatedAt}</span> : null}
            {libraryLastSyncedAt ? (
              <span>本机上次同步 {libraryLastSyncedAt.replace('T', ' ').slice(0, 16)}</span>
            ) : (
              <span>本机尚未联网核对过</span>
            )}
          </Typography>
        )}

        {/* ---------- V4.19：两步确认写入 · diff 核对清单 ---------- */}
        {pendingDiff && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            onClose={() => setPendingDiff(null)}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 600, mb: 0.5 }}>
              核对到名单变动，确认后才写入
            </Typography>
            <Typography variant="caption" component="div" sx={{ display: 'block', mb: 1 }}>
              {pendingDiff.added ?? 0} 所新增 / {pendingDiff.removed ?? 0} 所移除 /{' '}
              {pendingDiff.tierChanged ?? 0} 项档位变化。写入位置是「用户数据目录」，
              应用内置的种子名单文件不会被改动。
            </Typography>
            {pendingDiff.details
              .filter((d) => d.added.length + d.removed.length + d.tierChanged.length > 0)
              .map((d) => (
                <Box key={d.code} sx={{ mb: 0.75, fontSize: 12 }}>
                  <Typography variant="caption" component="div" sx={{ fontWeight: 600 }}>
                    {d.name}（{d.code}）
                  </Typography>
                  {d.added.length > 0 && (
                    <Typography variant="caption" component="div" sx={{ color: 'var(--muted)' }}>
                      新增：{d.added.join('、')}
                    </Typography>
                  )}
                  {d.removed.length > 0 && (
                    <Typography variant="caption" component="div" sx={{ color: 'var(--muted)' }}>
                      移除：{d.removed.join('、')}
                    </Typography>
                  )}
                  {d.tierChanged.length > 0 && (
                    <Typography variant="caption" component="div" sx={{ color: 'var(--muted)' }}>
                      档位变化：{d.tierChanged.join('；')}
                    </Typography>
                  )}
                </Box>
              ))}
            <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
              <Button size="small" variant="contained" disabled={syncBusy} onClick={() => void handleConfirmWrite()}>
                {syncBusy ? '写入中…' : '确认写入'}
              </Button>
              <Button size="small" variant="text" disabled={syncBusy} onClick={() => setPendingDiff(null)}>
                放弃本次变更
              </Button>
            </Box>
          </Alert>
        )}

        {/*
          ★ 文案铁律变更（2026-10-19 用户明确同意，旧铁律自此废止）：
            旧约束「不得出现更新节奏 / 每月1号 / 自动更新」字样 —— 废止；
            新文案 = 「本地优先 · 数据可离线可用 · 联网仅用于更新院校数据」。
          联网入口只有一个：上面的「同步院校数据」（主进程 net.fetch，域名白名单 +
          仅 https + 失败静默降级保留原文件）；不自动同步、不后台轮询。
        */}
        <Box sx={{ mb: 1.5, fontSize: 12, color: 'var(--muted)' }}>
          本地优先 · 数据可离线可用 · 联网仅用于更新院校数据
          {lastSyncNote !== '' ? `　·　${lastSyncNote}` : ''}
        </Box>

        {/* ---------- V3.4：新增院校（折叠表单） ---------- */}
        {addOpen && (
          <Box
            sx={{
              mb: 1.5,
              p: 1.5,
              border: '1px solid var(--line)',
              borderRadius: '10px',
              bgcolor: 'var(--bg-2)'
            }}
          >
            <Box
              sx={{
                display: 'grid',
                gap: 1.2,
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1fr 1fr 1fr' }
              }}
            >
              <TextField
                size="small"
                label="院校中文名"
                required
                value={addName}
                disabled={addBusy}
                onChange={(e) => setAddName(e.target.value)}
              />
              <TextField
                size="small"
                label="英文名"
                value={addEnName}
                disabled={addBusy}
                helperText="用于自动生成 id"
                onChange={(e) => setAddEnName(e.target.value)}
              />
              <TextField
                size="small"
                label="所在地"
                value={addLocation}
                disabled={addBusy}
                onChange={(e) => setAddLocation(e.target.value)}
              />
              <TextField
                size="small"
                label="院校 id"
                value={addId}
                disabled={addBusy}
                helperText={`图片文件名会用它：${addIdPreview}-photo-1.jpg`}
                onChange={(e) => setAddId(e.target.value)}
              />
            </Box>

            {addErr !== '' && (
              <Alert severity="error" sx={{ mt: 1.2, py: 0.3 }}>
                {addErr}
              </Alert>
            )}

            <Box sx={{ display: 'flex', gap: 1, mt: 1.2, alignItems: 'center', flexWrap: 'wrap' }}>
              <Button
                size="small"
                variant="contained"
                disabled={addBusy}
                onClick={() => {
                  void handleSubmitAdd().catch(() => undefined)
                }}
              >
                {addBusy ? '正在添加…' : '添加到院校库'}
              </Button>
              <Button size="small" variant="text" disabled={addBusy} onClick={toggleAddForm}>
                取消
              </Button>
            </Box>

            {/* V4.1：新增时直接决定是否进轮换池（默认不勾，避免悄悄改变既有每日轮换结果） */}
            <Box sx={{ mt: 0.5 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={addInRotation}
                    disabled={addBusy}
                    onChange={(e) => setAddInRotation(e.target.checked)}
                  />
                }
                label={
                  <Typography variant="caption">
                    参与每日轮换（加入循环库）
                    <Box component="span" sx={{ color: 'var(--muted)' }}>
                      {'  ·  勾选后该院校立即进入每日自动轮换池，每日轮换结果会随之变化'}
                    </Box>
                  </Typography>
                }
              />
            </Box>

            <Typography variant="caption" sx={{ color: 'var(--muted)', display: 'block' }}>
              不勾选则仅在库内，随时可在下方表格用「轮换」列的开关打开；加完后也可在表格「设为当前」单独使用。
              保存后图片裁切工具刷新即可看到它。
            </Typography>
          </Box>
        )}

        <Alert severity="info" sx={{ mb: 1.5, py: 0.5 }}>
          <Typography variant="caption" component="div" sx={{ lineHeight: 1.7 }}>
            校徽与背景图<b>全部只取你上传的图，绝不联网下载</b>。把图片放进「自定义图片目录」：校徽按
            <Box component="span" sx={CODE_SX}>
              {'<院校 id>-emblem.<扩展名>'}
            </Box>
            命名（单张）；背景图支持同一院校<b>多张</b>，按
            <Box component="span" sx={CODE_SX}>
              {'<院校 id>-photo-1.<扩展名>'}
            </Box>
            、
            <Box component="span" sx={CODE_SX}>
              {'<院校 id>-photo-2.<扩展名>'}
            </Box>
            … 递增命名（按数字升序），例如
            <Box component="span" sx={CODE_SX}>
              bjtu-photo-1.jpg
            </Box>
            、
            <Box component="span" sx={CODE_SX}>
              bjtu-photo-2.jpg
            </Box>
            。支持 png / jpg / jpeg / webp / gif / bmp / svg。放好后点「重新读取图片」立即生效，无需重启；
            多张背景可用 hero 卡片右上角的<b>「刷新背景」</b>逐张切换（或在下方开启<b>自动轮播</b>）。
            只上传 1 张时切换无变化（属预期）。下表「自定义图」列即显示各校校徽与背景张数。
          </Typography>
        </Alert>

        {/* 固定列宽 + 容器内部横向滚动：9 列表格在窄窗口下不能被压到每列只剩
            一个字宽（「学科评估 / 档位 / 软科」被竖排折行、整行挤成一团）。
            minWidth 取 9 列宽度之和，容器保留 MUI TableContainer 自己的
            overflow:auto，固定表头与 460px 滚动裁剪才生效。 */}
        <TableContainer
          component={Paper}
          variant="outlined"
          sx={{ maxHeight: 460, '& .MuiTableCell-root': { padding: '8px' } }}
        >
          <Table size="small" stickyHeader sx={{ minWidth: 1052, tableLayout: 'fixed' }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700, width: 180 }}>院校</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 76 }}>学科评估</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 56 }}>档位</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 96 }}>
                  {ruankeSource === 'bcmr' ? '软科专业榜 2026' : '软科 2025'}
                </TableCell>
                <TableCell sx={{ fontWeight: 700, width: 84 }}>QS 2027</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 220 }}>配色</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 60 }}>轮换</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 136 }}>自定义图</TableCell>
                <TableCell sx={{ fontWeight: 700, width: 144 }}>操作</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {/*
               * 「每日轮换池置顶」分组渲染。
               *
               * rotationRows 已把「分组标题 + 院校行」摊平成一个交错序列
               * （见上方 useMemo 的注释：为什么不提取 Row 组件）。
               * 这里只有一个 map —— 院校行那 200+ 行 JSX 原样保留在回调里。
               */}
              {rotationRows.map((item) => {
                if (item.kind === 'group') {
                  return (
                    <GroupTitleRow
                      key={item.key}
                      title={item.title}
                      count={item.count}
                      note={item.note}
                      barColor={item.barColor}
                      {...(item.hint !== undefined ? { hint: item.hint } : {})}
                    />
                  )
                }
                const uni = item.uni
                const rb = resolveBrand(uni.brand)
                const override = brandOverrides[uni.id]
                const hasOverride = !!override && (override.primary !== null || override.secondary !== null)
                const brandBusy = busyId === `brand:${uni.id}`
                const pinned = isPinned(uni.id)
                /** 该校用户上传的背景图张数（多背景：`<id>-photo-1.<ext>` / `-2.<ext>` …） */
                const photoCount = customImages[uni.id]?.photos?.length ?? 0
                /**
                 * 2026-10-03 轮播门槛：第四轮学科评估 C / C- 档的院校不可开启轮换开关。
                 * 与主进程 electron/store.ts 的 isBelowRotationGate 同一口径
                 * （C+ 及以上不受影响；null = 未参评，不设限）。
                 */
                const gateBlocked = uni.disciplineLevel === 'C' || uni.disciplineLevel === 'C-'
                return (
                  <TableRow
                    key={item.key}
                    hover
                    sx={{
                      /**
                       * 视觉突出信号①：左竖条。
                       * ★ 用 inset box-shadow 而**不是** border-left ——
                       *   border-left 会给这一行多 3px 宽度，导致「有竖条的行比没竖条的行宽」，
                       *   同一张表里列对不齐、整张表看着向左偏。inset 阴影不占布局宽度。
                       * 轮换池用品牌色，非轮换组用 --line 弱化（仍保留分组边界感）。
                       */
                      boxShadow: uni.inRotation === true
                        ? 'inset 3px 0 0 var(--brand)'
                        : 'inset 3px 0 0 var(--line)',
                      /**
                       * 视觉突出信号②：轮换行底色 #f2f6fc。
                       * 比 --brand-tint(#E8EEF9) 更淡 —— 轮换池动辄 29 行，
                       * 用 tint 会在长表里显出一条很重的色带。
                       * 只给轮换行上色，非轮换行保持纸白，两组对比靠「色带 + 竖条」叠加。
                       */
                      bgcolor: uni.inRotation === true ? '#f2f6fc' : 'transparent',
                      // hover 保持与常态一致的深浅关系（否则悬停时色带会闪一下消失）
                      '&:hover': { bgcolor: uni.inRotation === true ? '#e8eef9' : 'action.hover' }
                    }}
                  >
                    {/* 院校：中文名 + 英文简称 + 校训 + 自定义图文件名（4 行视觉层级） */}
                    <TableCell>
                      {/* ⚠️ 院校名是**纯文本**，不可点击（2026-10-06 用户拍板）。
                          曾短暂做成 `.uls-uni-name` 按钮入口（弹院校详情弹层），当晚被否决后撤回；
                          随入口一并删除的还有 UniversityDetailDialog 组件本身（不留死代码）。
                          护栏 qa-v414-detail-dialogs.test.ts 断言此处必须是 Box，勿再加按钮。 */}
                      <Box sx={{ fontWeight: 600, fontSize: 13 }}>{uni.name}</Box>
                      {/* 英文简称：按id 查表（见 data/universityAbbr.ts，不写回数据文件），等宽字体单列一行
                          ★ 10.5 → 11：10.5 是 10 与 11 之间的「不存在的字号」，
                            既不在 --fs阶梯上，也会因小数舍入在部分 DPI 下退化成 10。
                            letterSpacing 0.6 保留 —— 它承担英文缩写与中文对齐的补偿作用，
                            不能靠放大字号替代（会挤破 96px 的固定列宽）。 */}
                      <Box sx={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--muted)', letterSpacing: 0.6 }}>
                        {universityAbbr(uni.id)}
                      </Box>
                      {/* 校训：motto 可为 null（北京大学即为 null），必须防护 */}
                      {uni.motto && (
                        <Box sx={{ fontFamily: 'var(--font-serif)', fontSize: 11, color: 'var(--muted)' }}>
                          {uni.motto}
                        </Box>
                      )}
                      {/* V3.3：该校自定义图片应使用的文件名；用户已提供时以品牌色高亮实际文件名 */}
                      <Box sx={{ mt: 0.25, fontFamily: 'monospace', fontSize: 11, color: 'var(--muted)' }}>
                        <Box
                          component="span"
                          title={customImages[uni.id]?.emblem ? '已使用自定义校徽' : '未提供自定义校徽'}
                          sx={customImages[uni.id]?.emblem ? { color: 'var(--brand)', fontWeight: 700 } : undefined}
                        >
                          {customImages[uni.id]?.emblem ?? `${uni.id}-emblem.png`}
                        </Box>
                        <Box component="span" sx={{ mx: 0.25 }}>
                          ·
                        </Box>
                        <Box
                          component="span"
                          title={photoCount > 0 ? `已使用自定义背景图 ${photoCount} 张` : '未提供自定义背景图'}
                          sx={photoCount > 0 ? { color: 'var(--brand)', fontWeight: 700 } : undefined}
                        >
                          {photoCount > 1 ? `${uni.id}-photo-1..${photoCount}` : photoCount === 1 ? `${uni.id}-photo-1` : `${uni.id}-photo-1.jpg`}
                        </Box>
                      </Box>
                    </TableCell>

                    {/* 学科评估：null → 灰字「未参评」 */}
                    <TableCell>
                      {uni.disciplineLevel ? (
                        uni.disciplineLevel
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>未参评</span>
                      )}
                    </TableCell>

                    {/* 档位（V4：派生值，取自 discGet().tierByUniversity；未入选绝不猜档） */}
                    <TableCell>{renderTier(uni.id)}</TableCell>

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
                                  // ★ 原 10 → 11（--fs-micro硬下限）。
                                  //   这是「已手工覆盖官方色」徽标，属于需要被看清的状态标记，
                                  //   比校训更不该缩到 11px 以下。
                                  fontSize: 11,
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
                            <Tooltip
                              title={
                                rb.isFallback
                                  ? '该校未收录官方配色，暂用默认兜底蓝回退（计入「待校准」）'
                                  : uni.colorCalibrated
                                    ? '配色已按官方视觉规范校准（计入「官方配色 已校准」）'
                                    : '官方仅公布 CMYK 或推算值，未获 HEX 校准（计入「待校准」）'
                              }
                            >
                              <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'var(--muted)' }}>
                                {rb.isFallback ? `${FALLBACK_BRAND}（回退）` : uni.colorCalibrated ? '官方色' : '近似色'}
                              </Typography>
                            </Tooltip>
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

                    {/* 轮换（术语统一：院校轮换，勿与图片轮播混淆）—— V4.1 起可直接开关 */}
                    <TableCell>
                      <Tooltip
                        title={
                          gateBlocked
                            ? `${uni.name} 第四轮学科评估为 ${uni.disciplineLevel} 档，低于每日轮播门槛，不参与自动轮换；仍可手动「设为当前」`
                            : uni.inRotation
                              ? '已参与每日自动轮换。关闭后仅在库内，仍可手动「设为当前」'
                              : '仅在库内，不参与每日自动轮换。打开后按日期加入每日轮换'
                        }
                      >
                        <span>
                          <Switch
                            size="small"
                            checked={uni.inRotation === true}
                            // 2026-10-03 轮播门槛：第四轮学科评估 C / C- 档的院校不可开启。
                            // 主进程 setUniversityRotation 也会拦一道，这里先禁用让原因更直观。
                            disabled={busyId !== null || gateBlocked}
                            onChange={(e) => {
                              void handleToggleRotation(uni.id, e.target.checked)
                            }}
                            slotProps={{ input: { 'aria-label': `${uni.name} 参与每日轮换` } }}
                          />
                        </span>
                      </Tooltip>
                    </TableCell>

                    {/* 自定义图：校徽（单张）+ 背景（张数，支持多张轮播） */}
                    <TableCell>
                      <Box sx={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                        <Box
                          component="span"
                          title={customImages[uni.id]?.emblem ? '已使用自定义校徽' : '未提供自定义校徽'}
                          sx={
                            customImages[uni.id]?.emblem
                              ? { color: 'var(--brand)', fontWeight: 700 }
                              : { color: 'var(--muted)' }
                          }
                        >
                          校徽 {customImages[uni.id]?.emblem ? '✓' : '✗'}
                        </Box>
                        <Box component="span" sx={{ mx: 0.4, color: 'var(--muted)' }}>
                          ·
                        </Box>
                        <Box
                          component="span"
                          title={
                            photoCount > 1
                              ? `已上传 ${photoCount} 张背景，可点 hero 卡片「刷新背景」逐张切换`
                              : photoCount === 1
                                ? '仅 1 张背景，刷新背景不会变化'
                                : '未提供自定义背景图'
                          }
                          sx={
                            photoCount > 0
                              ? { color: 'var(--brand)', fontWeight: 700 }
                              : { color: 'var(--muted)' }
                          }
                        >
                          背景 {photoCount} 张
                        </Box>
                      </Box>
                    </TableCell>

                    {/* 操作 */}
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                        {pinned ? (
                          <>
                            <Typography
                              variant="caption"
                              sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}
                            >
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
                          </>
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
                        {/* V4.1：内置种子院校不渲染删除按钮（少一个解释成本） */}
                        {uni.deletable === true && (
                          <Button
                            size="small"
                            color="error"
                            startIcon={<DeleteOutlineIcon sx={{ fontSize: 15 }} />}
                            disabled={busyId !== null}
                            onClick={() => handleAskRemove(uni)}
                          >
                            删除
                          </Button>
                        )}
                      </Box>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>

      {/* V4.1：删除确认框 —— 明确告知「只删条目、图片文件保留」 */}
      <Dialog open={Boolean(delTarget)} onClose={() => setDelTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontSize: 16, fontWeight: 700 }}>
          删除院校「{delTarget?.name ?? ''}」？
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1 }}>
            即将从院校库移除
            <b>{delTarget?.name}</b>（id: {delTarget?.id}）。
            <b>只删除院校条目</b>，内置院校不受影响。
          </Typography>

          {delImageFiles.length > 0 && (
            <Alert severity="warning" sx={{ mb: 1, py: 0.3 }}>
              <Typography variant="caption" component="div" sx={{ lineHeight: 1.7 }}>
                以下图片文件<b>仍保留在磁盘</b>（不进回收站、不删除）：
                <br />
                {delImageFiles.map((f) => (
                  <Box key={f} component="span" sx={CODE_SX}>
                    {f}
                    <br />
                  </Box>
                ))}
                如需彻底清理，请点上方「自定义图片目录」手动删除。
              </Typography>
            </Alert>
          )}

          <Typography variant="caption" sx={{ color: 'var(--muted)' }}>
            删除后该院校不再参与每日轮换，图片裁切工具刷新后也不再列出它。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setDelTarget(null)} disabled={delBusy}>
            取消
          </Button>
          <Button size="small" color="error" variant="contained" disabled={delBusy} onClick={() => void handleConfirmRemove()}>
            {delBusy ? '正在删除…' : '确认删除'}
          </Button>
        </DialogActions>
      </Dialog>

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
