/**
 * App（V3 T03）：A 版布局 + 换肤 + 布局重构
 * - 移除四态 Tab；改用 leftPane('today'|'timetable')
 * - 结构：titlebar(42) → hero(268, T04 + V3.2 F1 右列格言) → main-body(左右两栏)
 *   · 左栏：分段卡[今日日程/课程表] + TodaySchedulePane/TimetableGrid
 *     （V3.2 F5：原底部「每日格言」卡整卡删除，左栏课表自动占满腾出的高度）
 *   · 右栏：CountdownSection(V3.2 F4 极简数字卡) + 常驻「📡 通信领域前沿方向」(T06：取消分段切换)
 * - 换肤：useLayoutEffect 注入 applyBrandTheme(res.brand)；嵌套 ThemeProvider 用 createAppTheme
 * - 设置 / 条目编辑改为 Dialog 挂载（SettingsView / EntryDialog）
 * - 保留 app:activateEntry：触发时切到今日并高亮条目
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ThemeProvider } from '@mui/material/styles'
import Box from '@mui/material/Box'
import Dialog from '@mui/material/Dialog'
import DialogTitle from '@mui/material/DialogTitle'
import DialogContent from '@mui/material/DialogContent'
import DialogActions from '@mui/material/DialogActions'
import Snackbar from '@mui/material/Snackbar'
import Alert from '@mui/material/Alert'
import IconButton from '@mui/material/IconButton'
import Button from '@mui/material/Button'
import Select from '@mui/material/Select'
import MenuItem from '@mui/material/MenuItem'
import RefreshIcon from '@mui/icons-material/Refresh'
import SettingsIcon from '@mui/icons-material/Settings'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import type {
  CourseEntry,
  Discipline,
  FieldDirection,
  HolidaySnapshot,
  ImportantDay,
  PlanEntry,
  PeriodMapping,
  Settings,
  TermSettings,
  TodayUniversity,
  UiPrefs
} from './types'
import {
  courseList,
  daysList,
  discGet,
  favAdd,
  favList,
  favRemove,
  holidayGet,
  ipcErrorMessage,
  onAppActivateEntry,
  onOpenHome,
  onOpenSettings,
  onUniUpdated,
  widgetNotifyRefresh,
  planList,
  settingsGet,
  termGet,
  uiGetPrefs,
  uiSetPrefs,
  uniListAllNames,
  uniNext,
  uniNextBackground,
  winClose,
  winMinimize,
  winToggleMaximize
} from './ipc'
/**
 * V4：前沿方向的专业无关兜底 —— 仅在首帧（`disc:get` 返回前）避免右栏空白。
 * 取到的 `snap.fieldDirections` 为空时**不回退到这里**：内置 6 条是通信方向，
 * 在测绘 / 信息安全专业下显示属于错误数据。
 */
import { fieldDirections as fallbackFieldDirections } from './data/fieldDirections'
import { applyBrandTheme, createAppTheme, DEFAULT_RESOLVED_BRAND } from './theme/brand'
import { applyUiPrefs } from './theme/uiPrefs'
import { todayStr, formatChineseDate } from './lib/dateUtils'
import { selectTodayPlans } from './lib/today'
import { currentTermWeek, termWeekText } from './lib/termWeek'
import { buildSchoolOptions } from './lib/schoolOptions'
import { quoteOfDay, pickRandomExcept } from './data/quotes'
import CountdownSection from './components/CountdownSection'
import EntryDialog from './components/EntryDialog'
import SettingsView from './components/SettingsView'
import ImportWizard from './components/ImportWizard'
import { ScheduleImportWizard } from './components/ScheduleImport'
import SegmentedControl from './components/v3/SegmentedControl'
import TodaySchedulePane from './components/v3/TodaySchedulePane'
import TimetableGrid from './components/v3/TimetableGrid'
import TimetableZoomDialog from './components/v3/TimetableZoomDialog'
import UniversityHeroCard from './components/v3/UniversityHeroCard'
import FieldDirectionCard from './components/v3/FieldDirectionCard'
import WindowControls from './components/v3/WindowControls'
import { useWindowState } from './hooks/useWindowState'

/**
 * 节次-时间映射首帧兜底（V3.2 终审 A：作息 7 大节）
 * 与 electron/store.ts DEFAULT_PERIOD_TIMES 完全一致；存量 settings.periodTimes
 * 不是 7 段时由 normalizeSettings 做一次性值迁移（字段集不变，只改值）。
 */
const DEFAULT_PERIODS: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:10', end: '12:00' },
  { periods: [5, 6], start: '12:10', end: '14:00' },
  { periods: [7, 8], start: '14:10', end: '16:00' },
  { periods: [9, 10], start: '16:20', end: '18:10' },
  { periods: [11, 12], start: '19:00', end: '20:50' },
  { periods: [13, 14], start: '21:00', end: '21:50' }
]

interface EntryDialogState {
  open: boolean
  initial: PlanEntry | null
}

const App: React.FC = () => {
  // ===== 既有全局数据（计划/课程/日子/设置） =====
  const [plans, setPlans] = useState<PlanEntry[]>([])
  const [courses, setCourses] = useState<CourseEntry[]>([])
  const [days, setDays] = useState<ImportantDay[]>([])
  const [settings, setSettings] = useState<Settings | null>(null)

  // ===== V3：今日院校 + 学期 =====
  const [todayUni, setTodayUni] = useState<TodayUniversity | null>(null)
  const [term, setTerm] = useState<TermSettings | null>(null)

  // ===== V4：当前专业 + 本专业前沿方向 =====
  /** 当前专业（discGet → snap.current）；切到尚无院校库的专业时该值仍非空 */
  const [currentDiscipline, setCurrentDiscipline] = useState<Discipline | null>(null)
  /** 本专业前沿方向；首帧兜底用内置 6 条（0810），避免启动瞬间空白 */
  const [fieldDirections, setFieldDirections] = useState<FieldDirection[]>(fallbackFieldDirections)

  // ===== V3 T04：UI 偏好（userData/ui-prefs.json；驱动 --glass-* / --hero-mask-strength / --widget-alpha）=====
  const [uiPrefs, setUiPrefs] = useState<UiPrefs | null>(null)

  // ===== V4：节假日快照（holiday:get；驱动课表停课列课程灰显 / 今日状态条 / 兜底提示）=====
  const [holiday, setHoliday] = useState<HolidaySnapshot | null>(null)

  // ===== 布局状态 =====
  const [leftPane, setLeftPane] = useState<'today' | 'timetable'>('today')
  const [highlightEntryId, setHighlightEntryId] = useState<string | null>(null)

  // ===== V3.1 T02：窗口最大化状态（自绘标题栏 □ / 还原图标切换） =====
  const isMaximized = useWindowState()

  // ===== Dialog 挂载 =====
  const [entryDialog, setEntryDialog] = useState<EntryDialogState>({ open: false, initial: null })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importDocOpen, setImportDocOpen] = useState(false)
  const [importScheduleOpen, setImportScheduleOpen] = useState(false)

  // ===== V3 T05：课表放大浮层（周次状态与主课表共享，点开即定位到当前查看周） =====
  const [timetableZoomOpen, setTimetableZoomOpen] = useState(false)
  const [timetableWeek, setTimetableWeek] = useState(1)

  // ===== P1-⑦：首次启动院校引导（school 为空且尚未处理引导时弹出） =====
  const [schoolGuideOpen, setSchoolGuideOpen] = useState(false)
  const [schoolGuideOptions, setSchoolGuideOptions] = useState<string[]>([])
  const [guideSelectedSchool, setGuideSelectedSchool] = useState('')
  const schoolGuideShownRef = useRef(false)

  const [snackbar, setSnackbar] = useState<{ open: boolean; message: string; severity: 'success' | 'error' | 'info' }>({
    open: false,
    message: '',
    severity: 'info'
  })

  const today = todayStr()

  // ===== 数据刷新（计划/课程/日子/设置） =====
  const refreshAll = useCallback(async (): Promise<void> => {
    try {
      const [p, c, d, s] = await Promise.all([planList(), courseList(), daysList(), settingsGet()])
      setPlans(p)
      setCourses(c)
      setDays(d)
      setSettings(s)
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [])

  // ===== V3：今日院校 + 学期（V4：改走 discGet，空库时 today 为 null 属正常降级）=====
  const refreshUni = useCallback(async (): Promise<void> => {
    try {
      const [snap, t] = await Promise.all([discGet(today), termGet()])
      setCurrentDiscipline(snap.current)
      setTodayUni(snap.today)
      setFieldDirections(snap.fieldDirections)
      setTerm(t)
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [today])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  useEffect(() => {
    void refreshUni()
  }, [refreshUni])

  // ===== V3 T04：读取 UI 偏好（滑杆 / 配色模式）=====
  const refreshUiPrefs = useCallback(async (): Promise<void> => {
    try {
      setUiPrefs(await uiGetPrefs())
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [])

  useEffect(() => {
    void refreshUiPrefs()
  }, [refreshUiPrefs])

  // ===== P1-⑦：首次启动院校引导 — 仅当尚未选择院校且未处理过引导时弹一次 =====
  // 选项来源与专业解耦：四专业院校库并集 ∪ 校级假日已知院校（见 lib/schoolOptions）。
  // ★ 引导同样必须能选到「不在任何专业库、但有校级假日差异」的院校，
  //   否则该专业的用户在这里也选不到自己学校，校历差异就永久失效了。
  // ★ 用 uniListAllNames 而非 uniList：需求要求「新用户选学校包含四专业所有学校」，
  //   而 uniList 只给当前专业（0810），新用户看不到测绘 / 网安等专业的好学校。
  useEffect(() => {
    if (schoolGuideShownRef.current) return
    if (uiPrefs && !uiPrefs.school && !uiPrefs.schoolGuideDone) {
      schoolGuideShownRef.current = true
      void Promise.all([uniListAllNames(), holidayGet()])
        .then(([names, snap]) => {
          setSchoolGuideOptions(buildSchoolOptions(names, undefined, snap.schoolLayerSchool))
        })
        .catch(() => {
          /* 院校库 / 节假日读取失败不打断启动，引导仍可手动在设置页完成 */
        })
      setSchoolGuideOpen(true)
    }
  }, [uiPrefs])

  // ===== V4：读取节假日快照（首次加载 + 设置页关闭时重读）=====
  const refreshHoliday = useCallback(async (): Promise<void> => {
    try {
      setHoliday(await holidayGet())
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [])

  useEffect(() => {
    void refreshHoliday()
  }, [refreshHoliday])

  // 设置页关闭时重新读取 ui-prefs 与节假日（设置页内改滑杆 / 单日覆盖 → 关窗后主界面实时生效）
  useEffect(() => {
    if (!settingsOpen) {
      void refreshUiPrefs()
      void refreshHoliday()
    }
  }, [settingsOpen, refreshUiPrefs, refreshHoliday])

  // ===== 换肤（两个正交维度，互不覆盖）=====
  // ① 品牌色：colorMode==='follow' 时跟随今日院校；'fixed' 时由 applyUiPrefs 用色卡接管。
  useLayoutEffect(() => {
    if (uiPrefs?.colorMode === 'fixed') return // fixed 模式品牌色归 applyUiPrefs，避免互相覆盖
    // todayUni 为 null = 该专业院校库待录入 → 显式落默认品牌色，不沿用上一个专业的品牌色
    applyBrandTheme(todayUni ? todayUni.brand : DEFAULT_RESOLVED_BRAND)
  }, [todayUni, uiPrefs?.colorMode])

  // ② 外观质感 + （fixed 时）品牌色：uiPrefs 变更即注入 CSS 变量（首帧由 v3.css 兜底）
  useLayoutEffect(() => {
    applyUiPrefs(uiPrefs)
  }, [uiPrefs])

  // ===== M→R：院校变更（pin/取消/导入/换图）→ 重新拉取并换肤 =====
  useEffect(() => {
    const off = onUniUpdated(() => {
      void refreshUni()
    })
    return off
  }, [refreshUni])

  // ===== V4.1 阶段 4：挂件「设置」按钮 → 唤起本窗口并打开设置页 =====
  useEffect(() => {
    return onOpenSettings(() => {
      setSettingsOpen(true)
    })
  }, [])

  // ===== V4.3：挂件底栏「主界面」→ 唤起本窗口并回到今日主页 =====
  // ★ 关键是**关掉设置页**：用户从设置页里点挂件的「主界面」，
  //   若只 setLeftPane('today') 而不动 settingsOpen，界面会毫无反应
  //   （设置页盖在主页之上，leftPane 变了但看不见）。
  useEffect(() => {
    return onOpenHome(() => {
      setSettingsOpen(false)
      setLeftPane('today')
    })
  }, [])

  // ===== V4.1 阶段 3：数据变更后广播 widget:refresh 让挂件重拉=====
  // 课程/计划变更无任何 M→R 广播，故以「数据重拉后顺带通知」的方式接入：
  // plans / courses 任一变化都会重拉，挂件随之刷新。事件驱动，平时零开销。
  const notifyWidget = useCallback(() => {
    void widgetNotifyRefresh().catch(() => {
      // 挂件未创建时通道仍合法（ensureWidgetWindow(false) 不会懒建），失败可安全忽略
    })
  }, [])
  useEffect(() => {
    notifyWidget()
  }, [plans, courses, days, notifyWidget])

  // ===== 保留 app:activateEntry：切到今日并高亮条目 =====
  useEffect(() => {
    const off = onAppActivateEntry((entryId: string) => {
      setLeftPane('today')
      setHighlightEntryId(entryId)
      window.setTimeout(() => setHighlightEntryId((cur) => (cur === entryId ? null : cur)), 5000)
    })
    return off
  }, [])

  const showSnackbar = useCallback(
    (message: string, severity: 'success' | 'error' | 'info' = 'info'): void => {
      setSnackbar({ open: true, message, severity })
    },
    []
  )

  // ===== 每日格言（左栏卡片） =====
  const defaultQuote = useMemo(() => quoteOfDay(today), [today])
  const [overrideQuote, setOverrideQuote] = useState<ReturnType<typeof quoteOfDay> | null>(null)
  const [favIds, setFavIds] = useState<number[]>([])
  const displayQuote = overrideQuote ?? defaultQuote

  useEffect(() => {
    let alive = true
    favList()
      .then((ids) => {
        if (alive) setFavIds(ids)
      })
      .catch(() => {
        /* 收藏加载失败不打断今日视图 */
      })
    return () => {
      alive = false
    }
  }, [])

  // 跨日回到当日默认
  useEffect(() => {
    setOverrideQuote(null)
  }, [today])

  const handleToggleFavorite = async (): Promise<void> => {
    try {
      if (favIds.includes(displayQuote.id)) {
        const next = await favRemove(displayQuote.id)
        setFavIds(next)
        showSnackbar('已取消收藏', 'info')
      } else {
        const next = await favAdd(displayQuote.id)
        setFavIds(next)
        showSnackbar('已收藏，可在「设置 → 格言收藏」查看', 'success')
      }
    } catch (err) {
      showSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleNextQuote = (): void => {
    setOverrideQuote(pickRandomExcept(displayQuote.id))
  }

  // ===== 同校多背景：手动「刷新背景」（切到用户上传的下一张；不联网） =====
  const handleNextBackground = useCallback(async (): Promise<void> => {
    if (!todayUni) return
    try {
      const { index, count } = await uniNextBackground(todayUni.university.id)
      await refreshUni()
      if (count > 1) {
        setSnackbar({
          open: true,
          message: `已切换到第 ${index + 1} / ${count} 张背景`,
          severity: 'success'
        })
      }
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [todayUni, refreshUni])

  /**
   * 同校多背景：自动轮播（设置页「自动轮播背景」开关 + 间隔）。
   * 用 ref 持有当前院校 id，避免把 todayUni 塞进 deps 导致定时器被频繁重建。
   */
  const currentUniIdRef = useRef<string>('')
  useEffect(() => {
    currentUniIdRef.current = todayUni?.university.id ?? ''
  }, [todayUni])

  useEffect(() => {
    if (!uiPrefs?.bgAutoCarousel) return
    const seconds = uiPrefs.bgCarouselSeconds
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return
    const timer = setInterval((): void => {
      const id = currentUniIdRef.current
      if (!id) return
      // 自动轮播为「无感」切换：不弹 snackbar，避免每隔几十秒打断用户
      void uniNextBackground(id)
        .then(() => refreshUni())
        .catch(() => {
          /* 自动轮播失败静默，绝不打断当前使用 */
        })
    }, seconds * 1000)
    return () => clearInterval(timer)
  }, [uiPrefs?.bgAutoCarousel, uiPrefs?.bgCarouselSeconds, refreshUni])

  // ===== V3.2 C：切换到轮换池下一所院校（当日保持、不写锁定；次日恢复确定性轮换） =====
  const handleNextUniversity = useCallback(async (): Promise<void> => {
    try {
      const next = await uniNext()
      setTodayUni(next)
      setSnackbar({ open: true, message: `已切换到 ${next.university.name}`, severity: 'success' })
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [])

  // ===== 左栏标题文案 =====
  const holidayDays = useMemo(() => holiday?.days ?? {}, [holiday])
  const todayPlansCount = useMemo(() => selectTodayPlans(plans, today, holidayDays).length, [
    plans,
    today,
    holidayDays
  ])
  const termInfo = term ? currentTermWeek(term.startDate, today, term.weeks) : null

  /** 当前教学周（null = 未开学 / 已结束 → 课表默认停在第 1 周） */
  const currentWeekNumber = termInfo && termInfo.phase === 'in' && termInfo.week != null ? termInfo.week : null

  // 首次拿到学期设置时，把课表周次定位到当前教学周（之后由用户自由翻周，不再被覆盖）
  const weekInitedRef = useRef(false)
  useEffect(() => {
    if (weekInitedRef.current || !term) return
    weekInitedRef.current = true
    if (currentWeekNumber != null) setTimetableWeek(currentWeekNumber)
  }, [term, currentWeekNumber])

  // ===== V3 T05：打开课表放大浮层（沿用主课表当前查看周） =====
  const openTimetableZoom = useCallback((): void => {
    setTimetableZoomOpen(true)
  }, [])

  /** 学期周数上限（浮层周次选择器范围）；未设置学期时回退 18 */
  const termMaxWeeks = termInfo ? termInfo.totalWeeks : 18
  const leftSubtitle =
    leftPane === 'today'
      ? `${formatChineseDate(today)} · 今日 ${todayPlansCount} 项`
      : termInfo
        ? termWeekText(termInfo, today)
        : '课程表'

  const openNewEntry = (): void => setEntryDialog({ open: true, initial: null })
  const openEditEntry = (entry: PlanEntry): void => setEntryDialog({ open: true, initial: entry })

  // ===== P1-⑦：首次启动院校引导处理 =====
  const handleSchoolGuideConfirm = async (): Promise<void> => {
    const selected = guideSelectedSchool.trim()
    if (!selected) return
    try {
      await uiSetPrefs({ school: selected, schoolGuideDone: true })
      setSchoolGuideOpen(false)
      await refreshUiPrefs()
      await refreshUni()
      await refreshHoliday()
    } catch (err) {
      showSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  const handleSchoolGuideSkip = async (): Promise<void> => {
    try {
      await uiSetPrefs({ schoolGuideDone: true })
      setSchoolGuideOpen(false)
      await refreshUiPrefs()
    } catch (err) {
      showSnackbar(ipcErrorMessage(err), 'error')
    }
  }

  // ===== V4：右栏「前沿方向」的专业化文案（专业名取自 disciplines.json 的 disciplines[].name） =====
  const fieldDisciplineName = currentDiscipline?.name ?? '信息与通信工程'
  const fieldTitle = `${fieldDisciplineName}领域前沿方向`
  const fieldNote = useMemo(
    () => `以上为${fieldDisciplineName}跨校通用前沿方向，不随今日院校轮换。`,
    [fieldDisciplineName]
  )

  // ===== 跟随院校品牌的 MUI 主题 =====
  const appTheme = useMemo(
    () => createAppTheme(todayUni ? todayUni.brand : DEFAULT_RESOLVED_BRAND),
    [todayUni]
  )

  return (
    <ThemeProvider theme={appTheme}>
      <Box
        className="glass-light"
        sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', background: 'var(--bg)' }}
      >
        {/* ===== 标题栏（v3.1：整条左侧为每日格言，右侧功能入口 + 自绘窗口控制） ===== */}
        <Box className="v3-titlebar">
          {/* 左：每日格言（复用 displayQuote 状态；「换一条」与左栏格言卡同步） */}
          <Box className="tb-motto" title="每日格言 · 离线内置 300+ 条 · 按日期确定性轮换">
            <Box component="span" className="qm">
              ❝
            </Box>
            <Box component="span" className="qt">
              {displayQuote.text}
            </Box>
            <Box component="span" className="qa">
              —— {displayQuote.author}
            </Box>
            <button type="button" className="qswap" title="换一条格言" onClick={handleNextQuote}>
              <RefreshIcon sx={{ fontSize: 12 }} />换一条
            </button>
          </Box>

          {/* 右：切换院校 + 分隔线 + 设置 + ─ □ ✕ */}
          <Box className="tb-right">
            <button
              type="button"
              className="tb-btn wide"
              title="切换院校 · 立即切到轮换池中的下一所（当日保持，次日恢复轮换）"
              onClick={() => void handleNextUniversity()}
            >
              <SwapHorizIcon sx={{ fontSize: 14 }} />切换院校
            </button>
            <Box component="span" className="tb-sep" />
            <IconButton className="tb-btn" color="inherit" title="设置" onClick={() => setSettingsOpen(true)}>
              <SettingsIcon fontSize="small" />
            </IconButton>
            <WindowControls
              isMaximized={isMaximized}
              onMinimize={winMinimize}
              onToggleMaximize={winToggleMaximize}
              onClose={winClose}
            />
          </Box>
        </Box>

        {/* ===== hero（今日院校通栏；V3.2 F1 右列 = 格言独立区，收藏/换一条入口在此） ===== */}
        <UniversityHeroCard
          today={todayUni}
          bgEnabled={uiPrefs?.bgImageEnabled ?? true}
          customBgPath={uiPrefs?.customBgPath ?? null}
          onNextBackground={() => void handleNextBackground()}
          quoteText={displayQuote.text}
          quoteAuthor={displayQuote.author}
          isFavorite={favIds.includes(displayQuote.id)}
          onToggleFavorite={() => void handleToggleFavorite()}
          onNextQuote={handleNextQuote}
        />

        {/* ===== 方案 B：统一操作条（集中所有创建/导入入口；左栏头只留分段切换） ===== */}
        <Box className="action-bar">
          <button className="btn primary" onClick={openNewEntry}>
            ＋ 新建计划
          </button>
          <button className="btn" onClick={() => setImportScheduleOpen(true)}>
            导入课表
          </button>
          <button className="btn" onClick={() => setImportDocOpen(true)}>
            导入日程…
          </button>
        </Box>

        {/* ===== 主体两栏 ===== */}
        <Box className="main-body">
          {/* ---------- 左栏 ---------- */}
          <Box className="col-left">
            <Box className="card sched" sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  {leftPane === 'today' ? '今日日程' : '课程表'}
                </Box>
                <SegmentedControl
                  value={leftPane}
                  options={[
                    { value: 'today', label: '今日' },
                    { value: 'timetable', label: '课程表' }
                  ]}
                  onChange={setLeftPane}
                />
                <Box className="hd-sub">{leftSubtitle}</Box>
              </Box>
              <Box className="card-bd scroll" sx={{ flex: 1, overflow: 'auto' }}>
                {leftPane === 'today' ? (
                  <TodaySchedulePane
                    plans={plans}
                    courses={courses}
                    todayStr={today}
                    term={term}
                    courseAdvanceMinutes={uiPrefs?.courseAdvanceMinutes ?? 10}
                    highlightEntryId={highlightEntryId}
                    onEditEntry={openEditEntry}
                    onOpenCourse={() => setLeftPane('timetable')}
                    holidayDays={holidayDays}
                  />
                ) : (
                  <TimetableGrid
                    courses={courses}
                    periodTimes={settings?.periodTimes ?? DEFAULT_PERIODS}
                    term={term}
                    todayStr={today}
                    week={timetableWeek}
                    onWeekChange={setTimetableWeek}
                    onClick={openTimetableZoom}
                    holidayDays={holidayDays}
                  />
                )}
              </Box>
            </Box>
            {/* V3.2 F5：左栏「每日格言」卡整卡删除；
                格言保留在 ① 标题栏胶囊 ② hero 右列（收藏 / 换一条入口随格言转移） */}
          </Box>

          {/* ---------- 右栏 ---------- */}
          <Box className="col-right">
            <Box className="card" sx={{ flex: '0 0 auto' }}>
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  ⏳ 倒计日
                </Box>
              </Box>
              <Box className="card-bd">
                <CountdownSection days={days} onRefresh={refreshAll} onSnackbar={showSnackbar} />
              </Box>
            </Box>

            {/* V4：兜底年份提示（该年放假安排未发布 → 仅按公历固定假日兜底显示） */}
            {holiday && holiday.fallbackYears.length > 0 ? (
              <Box className="holiday-note">
                <b>{holiday.fallbackYears.join('、')} 年放假安排未发布</b>
                <span>
                  已按兜底规则显示：仅含公历固定假日（1 月 1 日、5 月 1-2 日、10 月 1-3 日），不含调休；正式安排发布后可在设置页「节假日与校历」手动调整。
                </span>
              </Box>
            ) : null}

            {/* V4：{专业名}领域前沿方向（T06 布局保持：常驻展示，取消分段切换） */}
            <Box className="card" sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  📡 {fieldTitle}
                </Box>
                <Box className="hd-sub">跨校通用 · 内置 {fieldDirections.length} 个方向</Box>
              </Box>
              <Box className="card-bd scroll" sx={{ flex: 1, overflow: 'auto' }}>
                {fieldDirections.length > 0 ? (
                  <FieldDirectionCard fields={fieldDirections} note={fieldNote} />
                ) : (
                  // 该专业尚无前沿方向数据：显示空态，**不回退**内置 6 条（那是通信方向，跨专业显示属错误数据）
                  <Box sx={{ color: 'var(--muted)', fontSize: 12.5, py: 1 }}>本专业前沿方向待录入</Box>
                )}
              </Box>
            </Box>
          </Box>
        </Box>

        {/* ===== Dialog 挂载：课表放大浮层（V3 T05） ===== */}
        <TimetableZoomDialog
          open={timetableZoomOpen}
          onClose={() => setTimetableZoomOpen(false)}
          week={timetableWeek}
          onWeekChange={setTimetableWeek}
          maxWeek={termMaxWeeks}
          courses={courses}
          periodTimes={settings?.periodTimes ?? DEFAULT_PERIODS}
          todayStr={today}
          term={term}
          holidayDays={holidayDays}
        />

        {/* ===== Dialog 挂载：条目新增/编辑 ===== */}
        <EntryDialog
          open={entryDialog.open}
          initial={entryDialog.initial}
          settings={settings}
          onClose={() => setEntryDialog({ open: false, initial: null })}
          onSaved={refreshAll}
          onSnackbar={showSnackbar}
        />

        {/* ===== Dialog 挂载：设置 ===== */}
        <Dialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          maxWidth="xl"
          fullWidth
          PaperProps={{ sx: { height: '88vh' } }}
        >
          <DialogTitle>设置</DialogTitle>
          <DialogContent dividers sx={{ p: 0 }}>
            <SettingsView settings={settings} onRefresh={refreshAll} onSnackbar={showSnackbar} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setSettingsOpen(false)}>关闭</Button>
          </DialogActions>
        </Dialog>

        {/* ===== 导入日程向导 ===== */}
        {settings && (
          <ImportWizard
            open={importDocOpen}
            existingPlans={plans}
            onClose={() => setImportDocOpen(false)}
            onImported={() => {
              setImportDocOpen(false)
              void refreshAll()
            }}
            onSnackbar={showSnackbar}
          />
        )}

        {/* ===== 课表导入向导 ===== */}
        {settings && (
          <ScheduleImportWizard
            open={importScheduleOpen}
            existingPlans={plans}
            settings={settings}
            onClose={() => setImportScheduleOpen(false)}
            onImported={() => {
              setImportScheduleOpen(false)
              void refreshAll()
            }}
            onSnackbar={showSnackbar}
          />
        )}

        <Snackbar
          open={snackbar.open}
          autoHideDuration={4000}
          onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        >
          <Alert
            severity={snackbar.severity}
            variant="filled"
            onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
            sx={{ maxWidth: 560 }}
          >
            {snackbar.message}
          </Alert>
        </Snackbar>

        {/* ===== P1-⑦：首次启动院校引导弹窗 ===== */}
        <Dialog open={schoolGuideOpen} onClose={handleSchoolGuideSkip} maxWidth="xs" fullWidth>
          <DialogTitle>选择你的就读院校</DialogTitle>
          <DialogContent dividers>
            <Box sx={{ fontSize: 13, color: 'var(--muted)', mb: 2, lineHeight: 1.6 }}>
              欢迎使用学习计划助手。请选择你的院校，应用会据此套用该校专属的校级假日与配色；
              暂不选择则仅展示国家统一节假日，你可以在设置页随时更改。
            </Box>
            <Select
              value={guideSelectedSchool}
              onChange={(e) => setGuideSelectedSchool(String(e.target.value))}
              displayEmpty
              fullWidth
              size="small"
            >
              <MenuItem value="">— 暂不选择 —</MenuItem>
              {schoolGuideOptions.map((n) => (
                <MenuItem key={n} value={n}>
                  {n}
                </MenuItem>
              ))}
            </Select>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleSchoolGuideSkip}>暂不设置</Button>
            <Button onClick={() => void handleSchoolGuideConfirm()} variant="contained" disabled={!guideSelectedSchool}>
              确定
            </Button>
          </DialogActions>
        </Dialog>
      </Box>
    </ThemeProvider>
  )
}

export default App
