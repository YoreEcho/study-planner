/**
 * 设置页（V3 T03 · §(a) A-4 全量重写）
 *
 * 结构严格对齐设计稿 docs/v3-preview/settings-preview.html：
 *   左侧导航（208px，`.set-nav`）+ 右侧三页签（激活态用 `.page.active`）+ 底部 `.statusbar`。
 *   三个页签：外观（skin）/ 院校库（lib）/ 常规（gen）。
 *
 * 数据契约（硬约束 C1）：新增 UI 偏好一律经 `ui:getPrefs` / `ui:setPrefs` 落
 *   `userData/ui-prefs.json`，**绝不写入 settings.json**；`Settings` 仍为恰好 6 字段。
 *
 * 职责边界（T03/T04 分工）：
 *   - 本组件负责：设置项 UI + 读写 ui-prefs.json + `.skin-demo` 的**局部**预览（demo 块内联 --brand*）。
 *   - 不负责：全局 CSS 变量注入（`--glass-bg` / `--glass-blur` / `--hero-mask-strength` /
 *     `--widget-alpha` / `applyBrandTheme` 的 fixed 模式）—— 归 T04。
 *
 * 保留功能（不得丢失）：手填配色覆盖层、开机自启、院校库、学期设置、格言收藏、数据备份/打开目录。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import TextField from '@mui/material/TextField'
import Button from '@mui/material/Button'
import Switch from '@mui/material/Switch'
import Divider from '@mui/material/Divider'
import Chip from '@mui/material/Chip'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import AddIcon from '@mui/icons-material/Add'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined'
import type {
  ColorMode,
  PeriodMapping,
  PinDuration,
  Quote,
  QuoteTopic,
  Settings,
  SoundId,
  TermSettings,
  UiColorCard,
  UiPrefs,
  University,
  UniversityBrandOverrides
} from '../types'
import { isValidHM, todayStr } from '../lib/dateUtils'
import type { EmblemMetrics } from '../lib/emblemFit'
import { emblemFitClass, resolveEmblemRatio, resolveMeasuredRatio } from '../lib/emblemFit'
import { quotes } from '../data/quotes'
import { resolveBrand } from '../lib/brand'
import {
  appGetAutoLaunch,
  appImportImage,
  appOpenUserDataFolder,
  appSetAutoLaunch,
  favList,
  favRemove,
  ipcErrorMessage,
  settingsSet,
  termGet,
  themeImageUrl,
  uiGetPrefs,
  uiSetPrefs,
  uniClearBrandOverride,
  uniGetBrandOverrides,
  uniImportFile,
  uniList,
  uniPin,
  uniSetBrandOverride,
  uniToday,
  uniUnpin
} from '../ipc'
import UniversityLibrarySettings from './v3/UniversityLibrarySettings'
import TermSettingsPanel from './v3/TermSettingsPanel'

interface SettingsViewProps {
  settings: Settings | null
  onRefresh: () => Promise<void>
  onSnackbar: (msg: string, severity?: 'success' | 'error' | 'info') => void
}

/** 页签标识 */
type SettingsTab = 'skin' | 'lib' | 'gen'

/** 应用版本（导航底部 / 状态栏展示） */
const APP_VERSION_LABEL = '学习计划助手 v3.0-preview'
const APP_VERSION_SHORT = 'v3.0-preview'
/** 院校数据版本（与院校库文件版本一致） */
const UNI_DATA_VERSION = '2026.09'

const SOUND_OPTIONS: { value: SoundId; label: string }[] = [
  { value: 'ding', label: '叮咚（清脆）' },
  { value: 'bell', label: '铃声（柔和）' },
  { value: 'chime', label: '钟声（低沉）' }
]

const ADVANCE_OPTIONS: number[] = [0, 5, 10, 15, 20, 30, 45, 60]

const TOPIC_LABEL: Record<QuoteTopic, string> = {
  study: '学习',
  time: '时间',
  persist: '坚持',
  method: '方法',
  life: '人生'
}

/** 「固定色（可读性保底）」内置色卡：北交大蓝 / 清华紫 / 东南绿（来自设计稿 settings-preview.html:409-426） */
const BUILTIN_COLOR_CARDS: UiColorCard[] = [
  { hex: '#003690', deep: '#001B48', c2: '#2A6BD0', tint: '#E7EDF9', name: '北交大蓝', src: '用户提供 · 已校准' },
  { hex: '#660874', deep: '#3A0644', c2: '#D93379', tint: '#F3E6F7', name: '清华紫', src: '章程附件三 · 已校准' },
  { hex: '#4D7C2C', deep: '#26401A', c2: '#8DBF5A', tint: '#EDF4E6', name: '东南绿', src: '校标标准色 · 已校准' }
]

/** 四个滑块的 UI 元数据（min/max/默认/step/单位，逐条来自 §(b) B-2，未自造） */
interface SliderMeta {
  key: 'cardAlpha' | 'blurPx' | 'maskDepth' | 'widgetAlpha'
  label: string
  min: number
  max: number
  step: number
  /** 值格式化：unit 为 '%' 时输出 `92%`；'px' 时输出 `10 px` */
  unit: '%' | 'px'
}

const SLIDER_META: SliderMeta[] = [
  { key: 'cardAlpha', label: '卡片不透明度', min: 60, max: 100, step: 1, unit: '%' },
  { key: 'blurPx', label: '毛玻璃模糊强度', min: 0, max: 24, step: 1, unit: 'px' },
  { key: 'maskDepth', label: '背景图遮罩深度', min: 40, max: 95, step: 1, unit: '%' },
  { key: 'widgetAlpha', label: '挂件透明度', min: 50, max: 100, step: 1, unit: '%' }
]

/** 滑块值 → 显示文本（'92%' / '10 px'，与设计稿 .vl 输出逐字一致） */
function formatSliderValue(value: number, unit: '%' | 'px'): string {
  return unit === '%' ? `${value}%` : `${value} px`
}

/** 学科评估 → .lvl 修饰类名（A+ / A / A- / B+ / B / B- / 未参评） */
function levelClass(level: string | null): string {
  if (level === null) return 'lvl none'
  const key = level.trim().toUpperCase()
  if (key === 'A+') return 'lvl a-plus'
  if (key === 'A') return 'lvl a'
  if (key === 'A-') return 'lvl a-min'
  if (key === 'B+') return 'lvl b-plus'
  if (key === 'B') return 'lvl b'
  if (key === 'B-') return 'lvl b-min'
  return 'lvl b-plus'
}

/** 学科评估展示文本 */
function levelText(level: string | null): string {
  return level ?? '未参评'
}

/** 当前院校锁定条 / 表格「轮换」列的档位 chips */
const PIN_DURATION_CHIPS: { value: PinDuration; label: string }[] = [
  { value: '1d', label: '1 日' },
  { value: '3d', label: '3 日' },
  { value: '1w', label: '一周' },
  { value: '1m', label: '一月' },
  { value: 'forever', label: '永久' }
]

/** 「.search」内的原生输入控件（避免 MUI TextField 自带边框与设计稿冲突） */
const NativeTextInput: React.FC<{
  value: string
  placeholder: string
  onChange: (value: string) => void
  ariaLabel: string
}> = ({ value, placeholder, onChange, ariaLabel }) => (
  <input
    type="text"
    value={value}
    placeholder={placeholder}
    aria-label={ariaLabel}
    onChange={(e) => onChange(e.target.value)}
  />
)

/** 「.search」/「.inp」用的原生 select（保证与设计稿一致的 28px 高度与圆角） */
const NativeSelect: React.FC<{
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  ariaLabel: string
  disabled?: boolean
}> = ({ value, onChange, options, ariaLabel, disabled = false }) => (
  <select
    className="sel"
    value={value}
    disabled={disabled}
    aria-label={ariaLabel}
    onChange={(e) => onChange(e.target.value)}
  >
    {options.map((o) => (
      <option key={o.value} value={o.value}>
        {o.label}
      </option>
    ))}
  </select>
)

const SettingsView: React.FC<SettingsViewProps> = ({ settings, onRefresh, onSnackbar }) => {
  // ===== 当前页签 =====
  const [tab, setTab] = useState<SettingsTab>('skin')

  // ===== 提醒 / 节次（settings.json，6 字段内）=====
  const [advance, setAdvance] = useState<number>(10)
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true)
  const [soundId, setSoundId] = useState<SoundId>('ding')
  const [trayEnabled, setTrayEnabled] = useState<boolean>(true)
  const [periodTimes, setPeriodTimes] = useState<PeriodMapping[]>([])
  const [periodError, setPeriodError] = useState<string>('')

  // ===== V2 外观 / 收藏 =====
  const [mottoDraft, setMottoDraft] = useState<string>('知行')
  const [favorites, setFavorites] = useState<Quote[]>([])
  /**
   * 校徽「src → 真实宽高比」配对（设置页 34px 预览用；纯渲染层派生，不落盘）。
   * 与 hero 卡片同构：配对存 src 而非「单存 ratio + effect 里 reset」，
   * 避免缓存命中时 onLoad 早于 passive effect、真实比值被后手清空而永久退化成 contain。
   */
  const [emblemMetrics, setEmblemMetrics] = useState<EmblemMetrics | null>(null)

  // ===== V3 院校库 + 学期 =====
  const [universities, setUniversities] = useState<University[]>([])
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  const [pinExpiresOn, setPinExpiresOn] = useState<string | null>(null)
  const [qsRefreshDue, setQsRefreshDue] = useState<boolean>(false)
  const [termSettings, setTermSettings] = useState<TermSettings | null>(null)
  const [todayUniversity, setTodayUniversity] = useState<University | null>(null)

  // ===== V3 第二批：开机自启（系统级）=====
  const [autoLaunch, setAutoLaunch] = useState<boolean>(false)

  // ===== V3 增量：手填院校配色覆盖层 =====
  const [brandOverrides, setBrandOverrides] = useState<UniversityBrandOverrides>({})

  // ===== V3 新增：ui-prefs.json（C1：独立文件）=====
  const [uiPrefs, setUiPrefs] = useState<UiPrefs | null>(null)

  // 用户手选的固定色卡（本地维护候选集；当前生效值在 uiPrefs.fixedColor）
  const [colorCards, setColorCards] = useState<UiColorCard[]>(BUILTIN_COLOR_CARDS)

  // ===== 院校库页签的本地筛选态 =====
  const [libQuery, setLibQuery] = useState<string>('')
  const [libFilter, setLibFilter] = useState<string>('all')
  /** 锁定条上待应用的档位（点「设为当前」后生效，或直接点档位即锁定当前院校） */
  const [pinDuration, setPinDuration] = useState<PinDuration>('1d')

  /** 用于避免重复写入 ui-prefs（同一值不重复落盘） */
  const lastPrefsRef = useRef<UiPrefs | null>(null)

  // ---------------------------------------------------------------- 数据加载

  useEffect(() => {
    if (settings) {
      setAdvance(settings.remindAdvanceMinutes)
      setSoundEnabled(settings.soundEnabled)
      setSoundId(settings.soundId)
      setTrayEnabled(settings.trayEnabled)
      setPeriodTimes(settings.periodTimes.map((p) => ({ ...p })))
      setMottoDraft(settings.theme.motto)
    }
  }, [settings])

  // ===== V3 ui-prefs 读取 =====
  const loadUiPrefs = useCallback(async (): Promise<void> => {
    try {
      const prefs = await uiGetPrefs()
      setUiPrefs(prefs)
      lastPrefsRef.current = prefs
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadUiPrefs()
  }, [loadUiPrefs])

  // ===== V2 格言收藏 =====
  const loadFavorites = useCallback(async (): Promise<void> => {
    try {
      const ids = await favList()
      setFavorites(ids.map((id) => quotes.find((q) => q.id === id)).filter((q): q is Quote => Boolean(q)))
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadFavorites()
  }, [loadFavorites])

  // ===== V3 院校库 + 学期 + 今日院校 =====
  const refreshUniLibrary = useCallback(async (): Promise<void> => {
    try {
      const [list, today, term] = await Promise.all([uniList(), uniToday(todayStr()), termGet()])
      setUniversities(list)
      setTodayUniversity(today.university)
      // V3.2 DEFECT-1 裁决后：当日手动切换（dayPick）会盖过 pin 的展示，
      // 但 pin 本身仍在 —— 这里用 pinnedUniversityId 如实回显锁定，避免误以为锁定丢了。
      const pinnedId = today.pinnedUniversityId ?? (today.isPinned ? today.university.id : null)
      setPinnedId(pinnedId)
      // 到期日取「真实 pin」的 pinnedExpiresOn（与 isPinned 解耦），
      // 避免 dayPick 盖住 pin 的当天到期日被置空 → 页面误显示「永久锁定」。
      setPinExpiresOn(pinnedId ? today.pinnedExpiresOn ?? today.pinExpiresOn : null)
      setQsRefreshDue(today.qsRefreshDue)
      setTermSettings(term)
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void refreshUniLibrary()
  }, [refreshUniLibrary])

  // ===== V3 第二批：开机自启 =====
  const loadAutoLaunch = useCallback(async (): Promise<void> => {
    try {
      setAutoLaunch(await appGetAutoLaunch())
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadAutoLaunch()
  }, [loadAutoLaunch])

  // ===== V3 增量：手填院校配色 =====
  const loadBrandOverrides = useCallback(async (): Promise<void> => {
    try {
      setBrandOverrides(await uniGetBrandOverrides())
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar])

  useEffect(() => {
    void loadBrandOverrides()
  }, [loadBrandOverrides])

  // ---------------------------------------------------------------- ui-prefs 写入

  /**
   * 局部更新 ui-prefs.json：先乐观更新本地态，再落盘，失败时回滚并提示。
   * @param patch 待写入字段（Partial<UiPrefs>）
   */
  const saveUiPrefs = useCallback(
    async (patch: Partial<UiPrefs>): Promise<void> => {
      const previous = lastPrefsRef.current ?? uiPrefs
      if (previous) {
        const optimistic: UiPrefs = { ...previous, ...patch }
        setUiPrefs(optimistic)
        lastPrefsRef.current = optimistic
      }
      try {
        const saved = await uiSetPrefs(patch)
        setUiPrefs(saved)
        lastPrefsRef.current = saved
      } catch (err) {
        if (previous) {
          setUiPrefs(previous)
          lastPrefsRef.current = previous
        }
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, uiPrefs]
  )

  // ---------------------------------------------------------------- 保留功能：手填配色

  /** 手填配色保存：IPC 返回最新全量 → 覆盖本地 state → 刷新院校列表并触发换肤 */
  const handleSetBrandOverride = useCallback(
    async (universityId: string, primary: string | null, secondary: string | null): Promise<void> => {
      try {
        const next = await uniSetBrandOverride(universityId, primary, secondary)
        setBrandOverrides(next)
        await refreshUniLibrary()
        onSnackbar('院校配色已保存', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  /** 清除手填配色：回落官方色，并重新拉取院校列表触发换肤 */
  const handleClearBrandOverride = useCallback(
    async (universityId: string): Promise<void> => {
      try {
        const next = await uniClearBrandOverride(universityId)
        setBrandOverrides(next)
        await refreshUniLibrary()
        onSnackbar('已清除手填配色，回落到官方色', 'info')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  const handleToggleAutoLaunch = useCallback(
    async (next: boolean): Promise<void> => {
      try {
        const actual = await appSetAutoLaunch(next)
        setAutoLaunch(actual)
        onSnackbar(actual ? '已开启开机自启' : '已关闭开机自启', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar]
  )

  // ---------------------------------------------------------------- 院校库操作

  const handlePin = useCallback(
    async (universityId: string, duration: PinDuration): Promise<void> => {
      try {
        await uniPin(universityId, duration)
        await refreshUniLibrary()
        onSnackbar('已设为当前院校', 'success')
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onSnackbar, refreshUniLibrary]
  )

  const handleUnpin = useCallback(async (): Promise<void> => {
    try {
      await uniUnpin()
      await refreshUniLibrary()
      onSnackbar('已取消锁定，恢复每日轮换', 'info')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar, refreshUniLibrary])

  const handleUniImport = useCallback(async (): Promise<void> => {
    try {
      const r = await uniImportFile()
      if (r.canceled) return
      await refreshUniLibrary()
      onSnackbar(`已导入院校库（共 ${r.count} 所）`, 'success')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }, [onSnackbar, refreshUniLibrary])

  const handleRemoveFavorite = async (quoteId: number): Promise<void> => {
    try {
      await favRemove(quoteId)
      await loadFavorites()
      onSnackbar('已取消收藏', 'info')
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- 提醒设置（settings.json）

  /** 保存提醒类设置（即时生效：调度器每 tick 读 settings） */
  const saveReminderSettings = useCallback(
    async (patch: Partial<Settings>): Promise<void> => {
      try {
        await settingsSet(patch)
        onSnackbar('设置已保存（即时生效，无需重启）', 'success')
        await onRefresh()
      } catch (err) {
        onSnackbar(ipcErrorMessage(err), 'error')
      }
    },
    [onRefresh, onSnackbar]
  )

  const handleAdvanceChange = async (value: number): Promise<void> => {
    setAdvance(value)
    await saveReminderSettings({ remindAdvanceMinutes: value })
  }

  const handleSoundEnabled = async (value: boolean): Promise<void> => {
    setSoundEnabled(value)
    await saveReminderSettings({ soundEnabled: value })
  }

  const handleSoundId = async (value: SoundId): Promise<void> => {
    setSoundId(value)
    await saveReminderSettings({ soundId: value })
  }

  const handleTrayEnabled = async (value: boolean): Promise<void> => {
    setTrayEnabled(value)
    await saveReminderSettings({ trayEnabled: value })
    if (value) {
      onSnackbar('托盘已开启（关闭窗口将最小化到托盘；重启应用后完全生效）', 'info')
    } else {
      onSnackbar('托盘已关闭（关闭窗口将直接退出应用；重启应用后完全生效）', 'info')
    }
  }

  /** 试听（渲染层直接播 wav） */
  const previewSound = (id: SoundId): void => {
    const a = new Audio(`./sounds/${id}.wav`)
    a.volume = 0.8
    void a.play().catch(() => onSnackbar('试听失败（音频文件缺失或被浏览器策略拦截）', 'error'))
  }

  // ---------------------------------------------------------------- 节次映射编辑（保留）

  const updatePeriod = (idx: number, field: 'start' | 'end' | 'p1' | 'p2', value: string): void => {
    setPeriodTimes((ps) =>
      ps.map((p, i) => {
        if (i !== idx) return p
        if (field === 'start') return { ...p, start: value }
        if (field === 'end') return { ...p, end: value }
        const num = Math.max(1, Math.min(30, Number(value) || 1))
        if (field === 'p1') return { ...p, periods: [num, Math.max(num, p.periods[1])] }
        return { ...p, periods: [p.periods[0], Math.max(p.periods[0], num)] }
      })
    )
  }

  const addPeriodRow = (): void => {
    const maxPeriod = periodTimes.reduce((m, p) => Math.max(m, p.periods[1]), 0)
    const next = maxPeriod + 1
    setPeriodTimes((ps) => [...ps, { periods: [next, next + 1], start: '21:00', end: '22:50' }])
  }

  const removePeriodRow = (idx: number): void => {
    setPeriodTimes((ps) => ps.filter((_, i) => i !== idx))
  }

  const validatePeriods = (): boolean => {
    if (periodTimes.length === 0) {
      setPeriodError('至少保留一行节次映射')
      return false
    }
    for (const p of periodTimes) {
      if (!isValidHM(p.start) || !isValidHM(p.end)) {
        setPeriodError('存在非法时间（须为 HH:mm）')
        return false
      }
      if (p.periods[1] < p.periods[0]) {
        setPeriodError('节次区间结束不能小于起始')
        return false
      }
    }
    // 区间重叠检查
    const sorted = [...periodTimes].sort((a, b) => a.periods[0] - b.periods[0])
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].periods[0] <= sorted[i - 1].periods[1]) {
        setPeriodError('节次区间存在重叠，请检查')
        return false
      }
    }
    setPeriodError('')
    return true
  }

  const savePeriodTimes = async (): Promise<void> => {
    if (!validatePeriods()) return
    try {
      await settingsSet({ periodTimes })
      onSnackbar('节次映射已保存（课表导入与节次型解析将使用新映射）', 'success')
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleOpenFolder = async (): Promise<void> => {
    try {
      await appOpenUserDataFolder()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- V2 外观（theme 整传）

  const theme = settings?.theme ?? null

  /** 当前预览校徽地址；与 emblemMetrics.src 不一致即视为「尚未测得」（换图后自动失效回 contain） */
  const emblemSrc = theme?.logoPath ? themeImageUrl(theme.logoPath) : ''
  /** 派生宽高比：未测得 / 已换图 → null → 按 contain 安全渲染 */
  const emblemRatio = resolveMeasuredRatio(emblemMetrics, emblemSrc)
  /** 34px 预览盘的附加裁切类：横版 → .emblem-fit-left / 竖版 → .emblem-fit-top / 近正方形 → 空串 */
  const emblemFitCls = emblemFitClass(emblemRatio)

  const saveTheme = async (patch: Partial<NonNullable<Settings['theme']>>): Promise<void> => {
    if (!theme) return
    try {
      await settingsSet({ theme: { ...theme, ...patch } })
      onSnackbar('外观设置已保存（即时生效）', 'success')
      await onRefresh()
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleImportImage = async (kind: 'bg' | 'logo'): Promise<void> => {
    try {
      const r = await appImportImage(kind)
      if (r.canceled) return
      if (r.error || !r.savedPath) {
        onSnackbar(r.error ?? '图片导入失败', 'error')
        return
      }
      if (kind === 'bg') {
        await saveTheme({ bgType: 'image', customBgPath: r.savedPath })
      } else {
        await saveTheme({ logoPath: r.savedPath })
      }
    } catch (err) {
      onSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ---------------------------------------------------------------- 外观页：配色方案

  /** 当前生效的预览配色（follow → 今日院校派生色；fixed → 手选色卡） */
  const skinPreview = useMemo(() => {
    const card = uiPrefs?.fixedColor ?? null
    if (uiPrefs?.colorMode === 'fixed' && card) {
      return { hex: card.hex, deep: card.deep, c2: card.c2, tint: card.tint }
    }
    const rb = resolveBrand(todayUniversity?.brand ?? null)
    // secondary 对应设计稿的「辅助色」位置（大面积第二色），accent 为官方辅助色
    return { hex: rb.primary, deep: rb.deep, c2: rb.secondary, tint: rb.tint, accent: rb.accent }
  }, [uiPrefs?.colorMode, uiPrefs?.fixedColor, todayUniversity])

  const todayName = todayUniversity?.name ?? '—'
  const todayMotto = todayUniversity?.motto ?? '自强不息，厚德载物'
  const todayEnName = todayUniversity?.enName ?? ''

  /** 切换配色模式 */
  const handlePickColorMode = async (mode: ColorMode): Promise<void> => {
    // 切到 fixed 且尚无选中色卡时，默认选中第一张内置卡（北交大蓝），保证注入值非空
    const patch: Partial<UiPrefs> = { colorMode: mode }
    if (mode === 'fixed' && !uiPrefs?.fixedColor && colorCards.length > 0) {
      patch.fixedColor = colorCards[0]
    }
    await saveUiPrefs(patch)
  }

  /** 选中某张固定色卡 */
  const handlePickColorCard = async (card: UiColorCard): Promise<void> => {
    await saveUiPrefs({ colorMode: 'fixed', fixedColor: card })
  }

  /** 「＋ 添加当前院校标准色」：把今日院校派生色落成一张新色卡并选中 */
  const handleAddCurrentColor = async (): Promise<void> => {
    if (!todayUniversity) {
      onSnackbar('今日院校尚未就绪', 'info')
      return
    }
    const rb = resolveBrand(todayUniversity.brand)
    const card: UiColorCard = {
      hex: rb.primary,
      deep: rb.deep,
      c2: rb.secondary,
      tint: rb.tint,
      name: `${todayUniversity.name}（当前）`,
      src: '已加入固定色'
    }
    setColorCards((prev) => (prev.some((c) => c.hex === card.hex) ? prev : [...prev, card]))
    await saveUiPrefs({ colorMode: 'fixed', fixedColor: card })
  }

  /** 清空自定义背景图（恢复默认：沿用今日院校校园图） */
  const handleResetBgImage = async (): Promise<void> => {
    await saveUiPrefs({ customBgPath: null })
  }

  // ---------------------------------------------------------------- 院校库页：筛选

  /** 每所院校是否「配色已校准」（决定 fchip 的官方配色 / 待校准 计数） */
  const officialCount = useMemo(
    () => universities.filter((u) => u.colorCalibrated && u.brand !== null).length,
    [universities]
  )
  const pendingCount = universities.length - officialCount

  /** 按学科评估分档计数（A+ / A / A- / B+ / 未参评） */
  const levelCounts = useMemo(() => {
    const acc: Record<string, number> = { 'A+': 0, 'A': 0, 'A-': 0, 'B+': 0, 未参评: 0 }
    for (const u of universities) {
      const key = u.disciplineLevel ?? '未参评'
      if (key in acc) acc[key] += 1
    }
    return acc
  }, [universities])

  const regionCount = useMemo(
    () => universities.filter((u) => (u.location ?? '').includes('北京')).length,
    [universities]
  )
  const rotationCount = useMemo(() => universities.filter((u) => u.inRotation).length, [universities])

  /** 筛选 chips 定义 */
  const filterChips = useMemo(
    () => [
      { key: 'all', label: '全部', count: universities.length },
      { key: 'level:A+', label: 'A+', count: levelCounts['A+'] ?? 0 },
      { key: 'level:A', label: 'A', count: levelCounts['A'] ?? 0 },
      { key: 'level:A-', label: 'A-', count: levelCounts['A-'] ?? 0 },
      { key: 'level:B+', label: 'B+', count: levelCounts['B+'] ?? 0 },
      { key: 'level:未参评', label: '未参评', count: levelCounts['未参评'] ?? 0 },
      { key: 'vi:official', label: '官方配色 已校准', count: officialCount },
      { key: 'vi:pending', label: '待校准', count: pendingCount },
      { key: 'region:beijing', label: '北京', count: regionCount },
      { key: 'rot:1', label: '当日轮换', count: rotationCount }
    ],
    [levelCounts, officialCount, pendingCount, regionCount, rotationCount, universities.length]
  )

  /** 当前筛选条件下的院校列表 */
  const visibleUniversities = useMemo(() => {
    const kw = libQuery.trim().toLowerCase()
    return universities.filter((u) => {
      let okFilter = true
      if (libFilter !== 'all') {
        const [field, value] = libFilter.split(':')
        if (field === 'level') {
          okFilter = (u.disciplineLevel ?? '未参评') === value
        } else if (field === 'vi') {
          const calibrated = u.colorCalibrated && u.brand !== null
          okFilter = value === 'official' ? calibrated : !calibrated
        } else if (field === 'region') {
          okFilter = (u.location ?? '').toLowerCase().includes(value.toLowerCase())
        } else if (field === 'rot') {
          okFilter = u.inRotation === (value === '1')
        }
      }
      const okKw =
        kw === '' ||
        u.name.toLowerCase().includes(kw) ||
        u.enName.toLowerCase().includes(kw) ||
        u.id.toLowerCase().includes(kw)
      return okFilter && okKw
    })
  }, [libFilter, libQuery, universities])

  // ---------------------------------------------------------------- 渲染

  if (!settings) {
    return (
      <Box sx={{ p: 4 }}>
        <Typography color="text.secondary">设置加载中…</Typography>
      </Box>
    )
  }

  /** 左侧导航项定义（V3 新增 3 项可切换；已有功能灰显） */
  const navItems: { key: SettingsTab; icon: string; label: string; count?: number }[] = [
    { key: 'skin', icon: '🎨', label: '外观' },
    { key: 'lib', icon: '🎓', label: '院校库', count: universities.length },
    { key: 'gen', icon: '🧩', label: '常规' }
  ]
  const mutedNav: { icon: string; label: string }[] = [
    { icon: '⏰', label: '提醒' },
    { icon: '🗂', label: '数据备份' },
    { icon: '💬', label: '格言收藏' },
    { icon: 'ℹ', label: '关于' }
  ]

  return (
    <div className="v3-settings">
      <div className="set-body">
        {/* ===================== 左侧导航 ===================== */}
        <nav className="set-nav">
          <div className="grp">V3 新增</div>
          {navItems.map((item) => (
            <div
              key={item.key}
              className={`nav-item${tab === item.key ? ' active' : ''}`}
              role="button"
              tabIndex={0}
              data-tab={item.key}
              onClick={() => setTab(item.key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setTab(item.key)
                }
              }}
            >
              <span className="ic">{item.icon}</span>
              {item.label}
              {item.count !== undefined && <span className="cnt">{item.count}</span>}
            </div>
          ))}

          <div className="grp">已有功能</div>
          {mutedNav.map((item) => (
            <div key={item.label} className="nav-item muted">
              <span className="ic">{item.icon}</span>
              {item.label}
            </div>
          ))}

          <div className="nav-foot">
            学习计划助手 {APP_VERSION_SHORT}
            <br />
            纯本地离线运行 · 数据存于本机
            <br />
            院校数据版本 {UNI_DATA_VERSION}
          </div>
        </nav>

        {/* ===================== 右侧内容 ===================== */}
        <div className="content">
          {/* ========================= 外观 ========================= */}
          <div className={`page${tab === 'skin' ? ' active' : ''}`} id="page-skin">
            <div className="page-hd">
              <h2>外观</h2>
              <p>主题配色随「今日院校」自动换肤；需要稳定可读性时可一键锁定固定色。</p>
            </div>

            {/* ---------- 主题配色 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>主题配色</span>
                <span className="sp" />
                <span className="sub">当前今日院校：{todayName}</span>
              </div>

              {/* 跟随今日院校 */}
              <div
                className={`opt${uiPrefs?.colorMode !== 'fixed' ? ' sel' : ''}`}
                id="opt-follow"
                role="radio"
                aria-checked={uiPrefs?.colorMode !== 'fixed'}
                tabIndex={0}
                onClick={() => void handlePickColorMode('follow')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void handlePickColorMode('follow')
                  }
                }}
              >
                <span className="radio" />
                <div className="body">
                  <div className="tt">
                    {uiPrefs?.colorMode !== 'fixed' ? '⦿' : '○'} 跟随今日院校标准色
                  </div>
                  <div className="ds">
                    每天 00:00 轮换院校时，界面主色、强调色、挂件与倒计日数字同步切换。当前：
                    <b>
                      {todayName} 主色 {skinPreview.hex}
                    </b>
                    {skinPreview.accent ? (
                      <>
                        {' '}
                        + 辅助 <b>{skinPreview.accent}</b>。
                      </>
                    ) : null}
                  </div>
                  {/* 局部预览：内联 --brand* 只作用于本 demo 块（全局注入归 T04） */}
                  <div
                    className="skin-demo"
                    style={
                      {
                        '--brand': skinPreview.hex,
                        '--brand-deep': skinPreview.deep,
                        '--brand-2': skinPreview.c2,
                        '--brand-tint': skinPreview.tint
                      } as React.CSSProperties
                    }
                  >
                    <div className="l">
                      <div className="n">{todayName}</div>
                      <div className="m">{todayMotto}</div>
                      <div className="en">{todayEnName}</div>
                    </div>
                    <div className="r">
                      <div className="row">
                        <span className="chip">学科评估 {levelText(todayUniversity?.disciplineLevel ?? null)}</span>
                        {todayUniversity?.ruanke && !todayUniversity.ruanke.notRanked && todayUniversity.ruanke.rank != null && (
                          <span className="chip">
                            软科第 {todayUniversity.ruanke.rank} · {todayUniversity.ruanke.percentile ?? '—'}
                          </span>
                        )}
                        {todayUniversity?.qsRank != null && <span className="chip">QS #{todayUniversity.qsRank}</span>}
                      </div>
                      <div className="row" style={{ color: 'var(--ink-2)' }}>
                        倒计日数字：
                        <b style={{ color: 'var(--brand)' }}>90 天</b>
                        <span style={{ color: 'var(--brand-2)' }}>链接色 ↗</span>
                      </div>
                      <div className="row" style={{ color: 'var(--muted)', fontSize: 11.5 }}>
                        卡片浅底用 tint 色，保证深色主色下文字仍可读
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 固定色 */}
              <div
                className={`opt${uiPrefs?.colorMode === 'fixed' ? ' sel' : ''}`}
                id="opt-fixed"
                role="radio"
                aria-checked={uiPrefs?.colorMode === 'fixed'}
                tabIndex={0}
                onClick={() => void handlePickColorMode('fixed')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void handlePickColorMode('fixed')
                  }
                }}
              >
                <span className="radio" />
                <div className="body">
                  <div className="tt">{uiPrefs?.colorMode === 'fixed' ? '⦿' : '○'} 固定色（可读性保底）</div>
                  <div className="ds">
                    锁定后不再随院校轮换变化。适合某些院校深色在浅色界面上偏暗、或需要统一视觉的场景。
                  </div>
                  <div className="swatches">
                    {colorCards.map((card) => (
                      <div
                        key={`${card.hex}-${card.name}`}
                        className={`sw-card${
                          uiPrefs?.colorMode === 'fixed' && uiPrefs?.fixedColor?.hex === card.hex ? ' sel' : ''
                        }`}
                        role="button"
                        tabIndex={0}
                        data-hex={card.hex}
                        onClick={() => void handlePickColorCard(card)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            void handlePickColorCard(card)
                          }
                        }}
                      >
                        <div className="bar">
                          <i style={{ background: card.hex }} />
                          <i style={{ background: card.c2 }} />
                        </div>
                        <div className="nm">{card.name}</div>
                        <div className="hex">{card.hex}</div>
                        {card.src && <div className="src">{card.src}</div>}
                      </div>
                    ))}
                    <button className="btn-add" type="button" onClick={() => void handleAddCurrentColor()}>
                      ＋ 添加当前院校标准色
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* ---------- 卡片与背景 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>卡片与背景</span>
              </div>
              <div className="panel">
                {SLIDER_META.map((meta) => {
                  const value = uiPrefs ? uiPrefs[meta.key] : (undefined as unknown as number)
                  return (
                    <div className="slider-row" key={meta.key}>
                      <span className="lb">{meta.label}</span>
                      <input
                        type="range"
                        min={meta.min}
                        max={meta.max}
                        step={meta.step}
                        value={value ?? meta.min}
                        aria-label={meta.label}
                        onChange={(e) => void saveUiPrefs({ [meta.key]: Number(e.target.value) } as Partial<UiPrefs>)}
                      />
                      <span className="vl">{formatSliderValue(value ?? meta.min, meta.unit)}</span>
                    </div>
                  )
                })}
              </div>
              <div className="tip">
                <b>说明：</b>背景之上所有卡片采用半透明 + 毛玻璃，遮罩深度越高则校名/校训可读性越强，但校园图细节越弱。
              </div>
            </div>

            {/* ---------- 背景图 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>背景图</span>
              </div>
              <div className="panel">
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">使用今日院校校园图作为背景图</span>
                    <span className="d">图片在首次显示时联网下载并保存在本机；断网时改用「纯色 + 校训」。</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      checked={uiPrefs?.bgImageEnabled ?? true}
                      onChange={(e) => void saveUiPrefs({ bgImageEnabled: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="hr" />
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">自定义背景图</span>
                    <span className="d">
                      {uiPrefs?.customBgPath
                        ? `当前：${uiPrefs.customBgPath}`
                        : '当前：未设置（沿用今日院校校园图）'}
                    </span>
                  </span>
                  <span className="ctl">
                    <Button size="small" variant="outlined" onClick={() => void handleImportImage('bg')}>
                      上传本地图片…
                    </Button>
                    <Button
                      size="small"
                      variant="text"
                      disabled={!uiPrefs?.customBgPath}
                      onClick={() => void handleResetBgImage()}
                    >
                      恢复默认
                    </Button>
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 沿用 V2 的主题背景 / 校训 / 校徽（保留原功能，不外迁） ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>幻灯片背景与校徽</span>
                <span className="sp" />
                <span className="sub">沿用 V2 主题设置（存于 settings.json）</span>
              </div>
              <div className="panel">
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">背景类型</span>
                    <span className="d">内置渐变 / 自定义图片；卡片统一毛玻璃，深色背景自动切换深色玻璃。</span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant={theme?.bgType === 'gradient' ? 'contained' : 'outlined'}
                      onClick={() => void saveTheme({ bgType: 'gradient' })}
                    >
                      内置渐变
                    </Button>
                    <Button
                      size="small"
                      variant={theme?.bgType === 'image' ? 'contained' : 'outlined'}
                      disabled={!theme?.customBgPath}
                      onClick={() => void saveTheme({ bgType: 'image' })}
                    >
                      自定义图片
                    </Button>
                  </span>
                </div>
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">自定义图片用深色卡片</span>
                    <span className="d">仅在已上传自定义背景图时生效。</span>
                  </span>
                  <span className="ctl">
                    <Switch
                      size="small"
                      disabled={!theme?.customBgPath}
                      checked={theme?.customBgDark ?? false}
                      onChange={(e) => void saveTheme({ customBgDark: e.target.checked })}
                    />
                  </span>
                </div>
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">校训（今日视图展示）</span>
                    <span className="d">校徽不内置（版权限制），请自备图片；图片复制进 userData/theme/。</span>
                  </span>
                  <span className="ctl">
                    <TextField
                      size="small"
                      value={mottoDraft}
                      onChange={(e) => setMottoDraft(e.target.value)}
                      inputProps={{ maxLength: 50 }}
                      sx={{ width: 180 }}
                    />
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => void saveTheme({ motto: mottoDraft.trim() || '知行' })}
                    >
                      保存校训
                    </Button>
                    {theme?.logoPath && (
                      /* 与 hero 校徽同一套底盘（34px 等比缩小版）：白底盘 + 同一套自适应裁切。
                         横版组合徽 → .emblem-fit-left 裁出左侧圆徽区块；近正方形 → contain 全图可见。 */
                      <span className="emblem-plate sm" title="当前校徽">
                        <Box
                          component="img"
                          className={emblemFitCls ? `emblem-plate-img ${emblemFitCls}` : 'emblem-plate-img'}
                          src={emblemSrc}
                          alt="校徽"
                          onLoad={(e) =>
                            setEmblemMetrics({
                              // 与 hero 同口径：存入渲染绑定值本身（= 比对用的 emblemSrc），
                              // 不用 DOM 解析地址，避免自定义 scheme 序列化差异导致配对恒失配
                              src: emblemSrc,
                              ratio: resolveEmblemRatio(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                            })
                          }
                        />
                      </span>
                    )}
                    <Button size="small" variant="outlined" onClick={() => void handleImportImage('logo')}>
                      上传校徽
                    </Button>
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* ========================= 院校库 ========================= */}
          <div className={`page${tab === 'lib' ? ' active' : ''}`} id="page-lib">
            <div className="page-hd">
              <h2>院校库</h2>
              <p>
                本地院校数据文件可自行编辑/导入；每月 1 号联网刷新一次。带「待校准」角标的配色需对照学校官网核对。
              </p>
            </div>

            {/* 当前院校 / 锁定状态条 */}
            <div className="pin-bar" id="pin-bar">
              <span className="pb-label">当前院校</span>
              <span className="pb-name" id="pb-name">
                {pinnedId ? (universities.find((u) => u.id === pinnedId)?.name ?? todayName) : todayName}
              </span>
              <span className="pb-mode" id="pb-mode">
                {pinnedId
                  ? pinExpiresOn
                    ? `锁定至 ${pinExpiresOn}`
                    : '永久锁定'
                  : '每日轮换中'}
              </span>
              <span className="pb-sp" />
              <span className="pb-dur" id="pb-dur">
                {PIN_DURATION_CHIPS.map((chip) => (
                  <span
                    key={chip.value}
                    className={`dchip${pinDuration === chip.value ? ' on' : ''}`}
                    data-d={chip.value}
                    role="button"
                    tabIndex={0}
                    onClick={() => setPinDuration(chip.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setPinDuration(chip.value)
                      }
                    }}
                  >
                    {chip.label}
                  </span>
                ))}
              </span>
              <Button size="small" variant="outlined" id="btn-unpin" onClick={() => void handleUnpin()}>
                恢复每日轮换
              </Button>
            </div>

            {/* 搜索 + 筛选 */}
            <div className="lib-bar">
              <label className="search">
                🔍
                <NativeTextInput
                  value={libQuery}
                  placeholder="搜索校名…"
                  ariaLabel="搜索校名"
                  onChange={setLibQuery}
                />
              </label>
              {filterChips.map((chip) => (
                <span
                  key={chip.key}
                  className={`fchip${libFilter === chip.key ? ' on' : ''}`}
                  data-f={chip.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setLibFilter(chip.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setLibFilter(chip.key)
                    }
                  }}
                >
                  {chip.label}
                  <span className="n">{chip.count}</span>
                </span>
              ))}
            </div>

            {/* 表格 */}
            <div className="panel flush">
              <div className="lib-scroll">
                <table className="lib" id="lib-table">
                  <thead>
                    <tr>
                      <th style={{ width: 196 }}>学校 / 校训</th>
                      <th style={{ width: 72 }}>学科评估</th>
                      <th style={{ width: 98 }}>软科 2025</th>
                      <th style={{ width: 62 }}>QS</th>
                      <th style={{ width: 150 }}>主色 / 辅色</th>
                      <th style={{ width: 112 }}>配色状态</th>
                      <th style={{ width: 64 }}>轮换</th>
                      <th style={{ width: 168 }}>设为当前 / 操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleUniversities.map((uni) => {
                      const rb = resolveBrand(uni.brand)
                      const override = brandOverrides[uni.id]
                      const hasOverride =
                        !!override && (override.primary !== null || override.secondary !== null)
                      const primaryShown = override?.primary ?? rb.primary
                      const secondaryShown = override?.secondary ?? rb.accent
                      const pinned = pinnedId === uni.id
                      return (
                        <tr
                          key={uni.id}
                          className={pinned ? 'pinned' : undefined}
                          data-level={uni.disciplineLevel ?? '未参评'}
                          data-rot={uni.inRotation ? '1' : '0'}
                        >
                          {/* 学校 / 校训 */}
                          <td>
                            <div className="s-cn">{uni.name}</div>
                            <div className="s-en">{uni.enName}</div>
                            {uni.motto && <div className="s-mt">{uni.motto}</div>}
                          </td>
                          {/* 学科评估 */}
                          <td>
                            <span className={levelClass(uni.disciplineLevel)}>{levelText(uni.disciplineLevel)}</span>
                          </td>
                          {/* 软科 2025 */}
                          <td className={uni.ruanke && !uni.ruanke.notRanked && uni.ruanke.rank != null ? 'rk' : 'rk na'}>
                            {uni.ruanke && !uni.ruanke.notRanked && uni.ruanke.rank != null ? (
                              <>
                                {uni.ruanke.rank}
                                <span className="pct">
                                  {uni.ruanke.percentile ?? ''}
                                  {uni.ruanke.percentileInferred ? ' *' : ''}
                                </span>
                              </>
                            ) : (
                              <>
                                —
                                <span className="pct">{uni.ruanke?.notRanked ? '未上榜' : '待补'}</span>
                              </>
                            )}
                          </td>
                          {/* QS */}
                          <td className={uni.qsRank != null ? 'qs' : 'qs na'}>
                            {uni.qsRank != null
                              ? `#${uni.qsRank}`
                              : uni.qsRankBand != null
                                ? uni.qsRankBand
                                : uni.qsRank === undefined && uni.qsRankBand === undefined
                                  ? '—'
                                  : '不参与'}
                          </td>
                          {/* 主色 / 辅色（纵向双行） */}
                          <td>
                            <div className="sw-col">
                              <span className={`sw${uni.brand === null && !hasOverride ? ' na' : ''}`}>
                                <i style={{ background: primaryShown }} />
                                <code>{primaryShown}</code>
                              </span>
                              <span className={`sw${uni.brand === null && !hasOverride ? ' na' : ''}`}>
                                <i style={{ background: secondaryShown }} />
                                <code>{secondaryShown}</code>
                              </span>
                            </div>
                          </td>
                          {/* 配色状态 */}
                          <td>
                            {hasOverride ? (
                              <span className="badge tint">手填覆盖</span>
                            ) : uni.colorCalibrated && uni.brand !== null ? (
                              <span className="badge ok">官方配色</span>
                            ) : (
                              <span className="badge warn">待校准</span>
                            )}
                            {uni.colorSource && <div className="vi-src">{uni.colorSource}</div>}
                          </td>
                          {/* 轮换 */}
                          <td className={uni.inRotation ? 'rot-on' : 'rot-off'}>
                            {uni.inRotation ? '✔' : '○'}
                          </td>
                          {/* 操作 */}
                          <td className="ops">
                            <span
                              className="op-pin"
                              role="button"
                              tabIndex={0}
                              onClick={() => void handlePin(uni.id, pinDuration)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  void handlePin(uni.id, pinDuration)
                                }
                              }}
                            >
                              {pinned ? '已锁定' : '设为当前'}
                            </span>
                            <span>{pinned ? '取消' : '加入'}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lib-foot">
              <span>
                数据版本 {UNI_DATA_VERSION} · 共 <b>{universities.length}</b> 所（当前显示{' '}
                <b>{visibleUniversities.length}</b> 所）
              </span>
              <span className="sp" />
              <Button size="small" variant="outlined" onClick={() => void handleUniImport()}>
                导入院校数据文件…
              </Button>
            </div>

            {/* 学期设置（保留，并入院校库页） */}
            <div className="set-embed" style={{ marginTop: 12 }}>
              <TermSettingsPanel defaultTerm={termSettings} onSnackbar={onSnackbar} onSave={onRefresh} />
            </div>

            {/* 手填配色覆盖层（保留原组件：可选颜色/清除回退官方色的细分编辑区） */}
            <div className="set-embed">
              <UniversityLibrarySettings
                universities={universities}
                pinnedId={pinnedId}
                pinExpiresOn={pinExpiresOn}
                qsRefreshDue={qsRefreshDue}
                brandOverrides={brandOverrides}
                onPin={handlePin}
                onUnpin={handleUnpin}
                onImport={handleUniImport}
                onSetBrandOverride={handleSetBrandOverride}
                onClearBrandOverride={handleClearBrandOverride}
              />
            </div>

            <div className="tip">
              <b>数据说明：</b>学科评估为第四轮（信息与通信工程学科）结果；软科名次为 2025 中国最好学科排名，带 * 的百分位段为推算值待复核。QS
              为世界大学排名，<b>仅在全球前 300 名内时</b>才在主界面显示标签，设置页此处展示完整数据。
              标注「待校准」的主色为临时值，实施时需逐校对照学校官网的视觉规范后回填。
            </div>
          </div>

          {/* ========================= 常规 ========================= */}
          <div className={`page${tab === 'gen' ? ' active' : ''}`} id="page-gen">
            <div className="page-hd">
              <h2>常规</h2>
              <p>启动与常驻、院校数据更新节奏、提醒节奏与合规署名。</p>
            </div>

            {/* ---------- 启动与常驻 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>启动与常驻</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">开机自动启动</span>
                    <span className="d">随 Windows 启动并最小化到系统托盘，保证提醒与桌面挂件常驻。</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={autoLaunch} onChange={(e) => void handleToggleAutoLaunch(e.target.checked)} />
                    {autoLaunch && <span style={{ fontSize: 12, color: 'var(--brand)', fontWeight: 700 }}>已开启</span>}
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">关闭窗口时最小化到托盘</span>
                    <span className="d">
                      关闭主窗口不退出进程；托盘右键可「打开主界面 / 打开桌面挂件 / 暂停提醒 1 小时 / 设置 / 退出」。
                    </span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={trayEnabled} onChange={(e) => void handleTrayEnabled(e.target.checked)} />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">提醒声音</span>
                    <span className="d">内置提示音，完全离线；下方可开关与试听。</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={soundEnabled} onChange={(e) => void handleSoundEnabled(e.target.checked)} />
                    <NativeSelect
                      value={soundId}
                      ariaLabel="提醒声音"
                      options={SOUND_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      onChange={(v) => void handleSoundId(v as SoundId)}
                    />
                    <Tooltip title="试听">
                      <IconButton size="small" onClick={() => previewSound(soundId)} sx={{ p: 0.25 }}>
                        <PlayArrowIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Tooltip>
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 院校数据更新 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>院校数据更新</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">每月自动更新院校数据</span>
                    <span className="d">
                      每月 1 号（或本地数据超过 30 天）联网刷新院校信息与图片；失败时沿用本地缓存，断网不影响其他功能。
                    </span>
                  </span>
                  <span className="ctl">
                    <span className="badge tint">每月 1 号</span>
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">数据版本</span>
                    <span className="d">
                      当前院校数据版本 {UNI_DATA_VERSION}
                      {qsRefreshDue ? '　（QS / 软科可能已过期，建议导入最新院校库 JSON）' : '　（数据有效）'}
                    </span>
                  </span>
                  <span className="ctl">
                    <Button size="small" variant="outlined" onClick={() => void handleUniImport()}>
                      立即更新
                    </Button>
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">每日轮换规则</span>
                    <span className="d">
                      按当天日期自动算出序号，同一天必定是同一所院校；参与轮换的院校可在院校库调整。
                    </span>
                  </span>
                  <span className="ctl">
                    <span className="badge tint">今日：{todayName}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 提醒 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>提醒</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">提醒提前量</span>
                    <span className="d">全局默认值，单条计划可单独覆盖。</span>
                  </span>
                  <span className="ctl">
                    <NativeSelect
                      value={String(advance)}
                      ariaLabel="提醒提前量"
                      options={ADVANCE_OPTIONS.map((n) => ({
                        value: String(n),
                        label: n === 0 ? '不提前（仅开始时）' : `${n} 分钟`
                      }))}
                      onChange={(v) => void handleAdvanceChange(Number(v))}
                    />
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">提醒声音开关</span>
                    <span className="d">关闭后仅弹窗不发声。</span>
                  </span>
                  <span className="ctl">
                    <Switch size="small" checked={soundEnabled} onChange={(e) => void handleSoundEnabled(e.target.checked)} />
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 节次映射（保留原功能） ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>节次-时间映射</span>
                <span className="sp" />
                <span className="sub">课表导入与「第X节」型解析按此补全起止时间</span>
              </div>
              <div className="panel">
                <table className="lib">
                  <thead>
                    <tr>
                      <th style={{ width: 88 }}>起始节</th>
                      <th style={{ width: 88 }}>结束节</th>
                      <th style={{ width: 130 }}>开始时间</th>
                      <th style={{ width: 130 }}>结束时间</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodTimes.map((p, idx) => (
                      <tr key={idx}>
                        <td>
                          <input
                            className="inp"
                            value={p.periods[0]}
                            aria-label={`第 ${idx + 1} 行起始节`}
                            onChange={(e) => updatePeriod(idx, 'p1', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="inp"
                            value={p.periods[1]}
                            aria-label={`第 ${idx + 1} 行结束节`}
                            onChange={(e) => updatePeriod(idx, 'p2', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="inp"
                            style={{ width: 80 }}
                            value={p.start}
                            placeholder="HH:mm"
                            aria-label={`第 ${idx + 1} 行开始时间`}
                            onChange={(e) => updatePeriod(idx, 'start', e.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="inp"
                            style={{ width: 80 }}
                            value={p.end}
                            placeholder="HH:mm"
                            aria-label={`第 ${idx + 1} 行结束时间`}
                            onChange={(e) => updatePeriod(idx, 'end', e.target.value)}
                          />
                        </td>
                        <td>
                          <IconButton size="small" onClick={() => removePeriodRow(idx)} disabled={periodTimes.length <= 1}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {periodError && (
                  <Typography variant="caption" color="error" sx={{ mt: 1, display: 'block' }}>
                    {periodError}
                  </Typography>
                )}

                <Box sx={{ mt: 1.5, display: 'flex', gap: 1 }}>
                  <Button size="small" startIcon={<AddIcon />} onClick={addPeriodRow}>
                    增加一行
                  </Button>
                  <Button size="small" variant="contained" onClick={() => void savePeriodTimes()}>
                    保存节次映射
                  </Button>
                </Box>
              </div>
            </div>

            {/* ---------- 图片署名与合规 ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>图片署名与合规</span>
              </div>
              <div className="panel">
                <div className="set-row">
                  <span className="lb">
                    <span className="t">图片来源署名（常开）</span>
                    <span className="d">
                      校园图与校徽在首次显示时联网下载、保存在本机自用；界面每张图角落显示「图源：{todayName}官网」，不随安装包分发第三方素材。
                    </span>
                  </span>
                  <span className="ctl">
                    <span className="switch on locked" style={{ opacity: 0.6 }} />
                    <span className="badge gray">不可关闭</span>
                  </span>
                </div>
                <div className="set-row">
                  <span className="lb">
                    <span className="t">外链打开方式</span>
                    <span className="d">研究方向与官网链接会在系统默认浏览器中打开。</span>
                  </span>
                  <span className="ctl">
                    <span className="badge gray">系统默认浏览器</span>
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 数据（保留） ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>数据</span>
              </div>
              <div className="panel">
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">存储位置</span>
                    <span className="d">
                      应用 userData 目录（plans / courses / important-days / settings / reminder-log / favorites /
                      ui-prefs 等 JSON，人类可读）。
                    </span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<FolderOpenIcon />}
                      onClick={() => void handleOpenFolder()}
                    >
                      打开
                    </Button>
                  </span>
                </div>
                <div className="set-row tight">
                  <span className="lb">
                    <span className="t">数据备份 / 恢复</span>
                    <span className="d">
                      数据 100% 存储于本机，直接复制 userData 目录即可完成备份或在另一台机器恢复。
                    </span>
                  </span>
                  <span className="ctl">
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DriveFileMoveOutlinedIcon />}
                      onClick={() => void handleOpenFolder()}
                    >
                      打开数据目录
                    </Button>
                  </span>
                </div>
              </div>
            </div>

            {/* ---------- 格言收藏（保留） ---------- */}
            <div className="sec">
              <div className="sec-t">
                <span>格言收藏</span>
              </div>
              <div className="panel">
                {favorites.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    暂无收藏；在今日视图点击格言卡的 ⭐ 即可收藏
                  </Typography>
                ) : (
                  <List dense disablePadding sx={{ maxHeight: 260, overflow: 'auto' }}>
                    {favorites.map((q) => (
                      <ListItem
                        key={q.id}
                        divider
                        secondaryAction={
                          <Tooltip title="取消收藏">
                            <IconButton edge="end" size="small" onClick={() => void handleRemoveFavorite(q.id)}>
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        }
                      >
                        <Box sx={{ flex: 1, minWidth: 0, pr: 5 }}>
                          <Typography variant="body2">「{q.text}」</Typography>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
                            {q.author && (
                              <Typography variant="caption" color="text.secondary">
                                —— {q.author}
                              </Typography>
                            )}
                            {q.topic && <Chip size="small" label={TOPIC_LABEL[q.topic]} variant="outlined" />}
                          </Box>
                        </Box>
                      </ListItem>
                    ))}
                  </List>
                )}
              </div>
            </div>

            <Divider sx={{ my: 1.5 }} />

            <div className="tip">
              <b>提示：</b>本页为 v3 预览稿；「提醒 / 数据备份 / 格言收藏 / 关于」沿用既有实现，导航中灰显未展开。
            </div>
          </div>
        </div>
      </div>

      {/* ===================== 底部状态栏 ===================== */}
      <div className="statusbar">
        <span className="dot" />
        <span>设置已自动保存至本地</span>
        <span className="sb-right">
          {APP_VERSION_LABEL} · 纯本地离线运行
        </span>
      </div>
    </div>
  )
}

export default SettingsView
