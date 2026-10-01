/**
 * App（V3 T03）：A 版布局 + 换肤 + 布局重构
 * - 移除四态 Tab；改用 leftPane('today'|'timetable')
 * - 结构：titlebar(42) → hero(268, T04 + V3.2 F1 右列格言) → main-body(左右两栏)
 *   · 左栏：分段卡[今日日程/课程表] + TodaySchedulePane/TimetableGrid
 *     （V3.2 F5：原底部「每日格言」卡整卡删除，左栏课表自动占满腾出的高度）
 *   · 右栏：CountdownSection(V3.2 F4 极简数字卡) + 常驻「📡 通信领域前沿方向」(T06：取消分段切换)
 * - 换肤：useLayoutEffect 注入 applyBrandTheme(res.brand)；嵌套 ThemeProvider 用 createAppTheme
 * - 设置 / 计划编辑改为 Dialog 挂载（SettingsView / PlanEditor / EntryDialog）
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
import RefreshIcon from '@mui/icons-material/Refresh'
import SettingsIcon from '@mui/icons-material/Settings'
import EditCalendarIcon from '@mui/icons-material/EditCalendar'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import type {
  CourseEntry,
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
  favAdd,
  favList,
  favRemove,
  ipcErrorMessage,
  onAppActivateEntry,
  onUniUpdated,
  planList,
  settingsGet,
  termGet,
  uiGetPrefs,
  uniToday,
  uniNext,
  uniRefreshImage,
  winClose,
  winMinimize,
  winToggleMaximize
} from './ipc'
import { fieldDirections } from './data/fieldDirections'
import { applyBrandTheme, createAppTheme, DEFAULT_RESOLVED_BRAND } from './theme/brand'
import { applyUiPrefs } from './theme/uiPrefs'
import { todayStr, formatChineseDate } from './lib/dateUtils'
import { selectTodayPlans } from './lib/today'
import { currentTermWeek, termWeekText } from './lib/termWeek'
import { quoteOfDay, pickRandomExcept } from './data/quotes'
import CountdownSection from './components/CountdownSection'
import EntryDialog from './components/EntryDialog'
import PlanEditor from './components/PlanEditor'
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

  // ===== V3 T04：UI 偏好（userData/ui-prefs.json；驱动 --glass-* / --hero-mask-strength / --widget-alpha）=====
  const [uiPrefs, setUiPrefs] = useState<UiPrefs | null>(null)

  // ===== 布局状态 =====
  const [leftPane, setLeftPane] = useState<'today' | 'timetable'>('today')
  const [highlightEntryId, setHighlightEntryId] = useState<string | null>(null)

  // ===== V3.1 T02：窗口最大化状态（自绘标题栏 □ / 还原图标切换） =====
  const isMaximized = useWindowState()

  // ===== Dialog 挂载 =====
  const [entryDialog, setEntryDialog] = useState<EntryDialogState>({ open: false, initial: null })
  const [planEditorOpen, setPlanEditorOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importDocOpen, setImportDocOpen] = useState(false)
  const [importScheduleOpen, setImportScheduleOpen] = useState(false)

  // ===== V3 T05：课表放大浮层（周次状态与主课表共享，点开即定位到当前查看周） =====
  const [timetableZoomOpen, setTimetableZoomOpen] = useState(false)
  const [timetableWeek, setTimetableWeek] = useState(1)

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

  // ===== V3：今日院校 + 学期 =====
  const refreshUni = useCallback(async (): Promise<void> => {
    try {
      const [u, t] = await Promise.all([uniToday(today), termGet()])
      setTodayUni(u)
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

  // 设置页关闭时重新读取 ui-prefs（设置页内改滑杆 → 关窗后主界面实时生效）
  useEffect(() => {
    if (!settingsOpen) void refreshUiPrefs()
  }, [settingsOpen, refreshUiPrefs])

  // ===== 换肤（两个正交维度，互不覆盖）=====
  // ① 品牌色：colorMode==='follow' 时跟随今日院校；'fixed' 时由 applyUiPrefs 用色卡接管。
  useLayoutEffect(() => {
    if (!todayUni) return
    if (uiPrefs?.colorMode === 'fixed') return // fixed 模式品牌色归 applyUiPrefs，避免互相覆盖
    applyBrandTheme(todayUni.brand)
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

  // ===== V3：刷新今日院校图片（跳过 24h 节流强制重下，再重拉 uniToday 换肤） =====
  const handleRefreshImage = useCallback(async (): Promise<void> => {
    if (!todayUni) return
    try {
      await uniRefreshImage(todayUni.university.id)
      await refreshUni()
    } catch (err) {
      setSnackbar({ open: true, message: ipcErrorMessage(err), severity: 'error' })
    }
  }, [todayUni, refreshUni])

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
  const todayPlansCount = useMemo(() => selectTodayPlans(plans, today).length, [plans, today])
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

          {/* 右：切换院校 + 分隔线 + 时间表编辑 + 设置 + ─ □ ✕ */}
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
            <IconButton
              className="tb-btn"
              color="inherit"
              title="时间表编辑"
              onClick={() => setPlanEditorOpen(true)}
            >
              <EditCalendarIcon fontSize="small" />
            </IconButton>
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
          onRefreshImage={handleRefreshImage}
          quoteText={displayQuote.text}
          quoteAuthor={displayQuote.author}
          isFavorite={favIds.includes(displayQuote.id)}
          onToggleFavorite={() => void handleToggleFavorite()}
          onNextQuote={handleNextQuote}
        />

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
                <Box className="hd-right">
                  <button className="btn sm" onClick={openNewEntry}>
                    ＋ 新建计划
                  </button>
                  <button className="btn sm" onClick={() => setImportScheduleOpen(true)}>
                    导入课表
                  </button>
                </Box>
              </Box>
              <Box className="card-bd scroll" sx={{ flex: 1, overflow: 'auto' }}>
                {leftPane === 'today' ? (
                  <TodaySchedulePane
                    plans={plans}
                    todayStr={today}
                    highlightEntryId={highlightEntryId}
                    onEditEntry={openEditEntry}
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
                <Box className="hd-right">
                  <button className="btn sm" onClick={() => setImportDocOpen(true)}>
                    ＋ 添加日子
                  </button>
                </Box>
              </Box>
              <Box className="card-bd">
                <CountdownSection days={days} onRefresh={refreshAll} onSnackbar={showSnackbar} />
              </Box>
            </Box>

            {/* 通信领域前沿方向（T06：常驻展示，取消分段切换） */}
            <Box className="card" sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  📡 通信领域前沿方向
                </Box>
                <Box className="hd-sub">跨校通用 · 内置 6 个方向</Box>
              </Box>
              <Box className="card-bd scroll" sx={{ flex: 1, overflow: 'auto' }}>
                <FieldDirectionCard fields={fieldDirections} />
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

        {/* ===== Dialog 挂载：时间表编辑 ===== */}
        <Dialog open={planEditorOpen} onClose={() => setPlanEditorOpen(false)} maxWidth="lg" fullWidth>
          <DialogTitle>时间表编辑</DialogTitle>
          <DialogContent dividers sx={{ p: 0 }}>
            <PlanEditor
              plans={plans}
              settings={settings}
              pendingEdit={null}
              onConsumePendingEdit={() => undefined}
              onRefresh={refreshAll}
              onSnackbar={showSnackbar}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPlanEditorOpen(false)}>关闭</Button>
          </DialogActions>
        </Dialog>

        {/* ===== Dialog 挂载：设置 ===== */}
        <Dialog open={settingsOpen} onClose={() => setSettingsOpen(false)} maxWidth="md" fullWidth>
          <DialogTitle>设置</DialogTitle>
          <DialogContent dividers sx={{ p: 0 }}>
            <SettingsView settings={settings} onRefresh={refreshAll} onSnackbar={showSnackbar} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setSettingsOpen(false)}>关闭</Button>
          </DialogActions>
        </Dialog>

        {/* ===== 文档导入向导 ===== */}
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
      </Box>
    </ThemeProvider>
  )
}

export default App
