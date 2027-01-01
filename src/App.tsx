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
import { visibilityInterval } from './lib/visibilityInterval'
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
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import SystemUpdateAltIcon from '@mui/icons-material/SystemUpdateAlt'
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined'
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined'
import AddIcon from '@mui/icons-material/Add'
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined'
import DocumentIcon from '@mui/icons-material/DescriptionOutlined'
import type {
  CourseEntry,
  Discipline,
  FieldDirection,
  FocusDayLog,
  HolidaySnapshot,
  ImportantDay,
  PeriodMapping,
  PlanEntry,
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
  focusList,
  holidayGet,
  ipcErrorMessage,
  onAppActivateEntry,
  onDataUpdated,
  onOpenHome,
  onOpenSettings,
  onSystemThemeChanged,
  onUniUpdated,
  themeGetSystem,
  widgetNotifyRefresh,
  planList,
  settingsGet,
  termGet,
  uiGetPrefs,
  uiSetPrefs,
  uniListAllNames,
  uniNext,
  uniNextBackground,
  winIsVisible,
  onWindowVisibilityChanged,
  themeImageUrl,
  winClose,
  winMinimize,
  winToggleMaximize,
  appConsumeInstallDonateFlag
} from './ipc'
/**
 * V4：前沿方向的专业无关兜底 —— 仅在首帧（`disc:get` 返回前）避免右栏空白。
 * 取到的 `snap.fieldDirections` 为空时**不回退到这里**：内置 6 条是通信方向，
 * 在测绘 / 信息安全专业下显示属于错误数据。
 */
import { fieldDirections as fallbackFieldDirections } from './data/fieldDirections'
import { applyBrandTheme, createAppTheme } from './theme/brand'
import { applyUiPrefs, resolveEffectiveBrand } from './theme/uiPrefs'
import { applyThemeAttribute, nextThemeMode, resolveThemeMode } from './lib/themeMode'
import { disciplineLabel } from './lib/discipline'
import { todayStr, formatChineseDate } from './lib/dateUtils'
import { todayScheduleRows, countTodayRows } from './lib/courseSchedule'
import { currentTermWeek, termWeekText } from './lib/termWeek'
import { buildSchoolOptions } from './lib/schoolOptions'
import { quoteOfDay, pickRandomExcept } from './data/quotes'
import { buildCountdownItems } from './lib/countdownUrgency'
import {
  disciplineFreshness,
  countNewSinceViewed,
  formatFrontierRailValue,
  pickUpdatesForDiscipline
} from './lib/frontierUpdates'
// 离线内置批次：在线数据包缺失/校验失败时的回退基线
import { FRONTIER_DATASET, loadOfflineUpdates } from './data/frontierUpdates'
import { directionsFromFeed, feedFrontierBundle, localFrontierBundle } from './lib/frontierFeed'
import { formatFocusMinutes, totalFocusSeconds } from './lib/focusStats'
import {
  RIGHT_CARDS,
  bodyScrollAllows,
  nextRailIndex,
  edgeStep
} from './lib/rightRail'
import type { RightCardKey } from './lib/rightRail'
import CountdownSection from './components/CountdownSection'
import EntryDialog from './components/EntryDialog'
import DonateDialog from './components/DonateDialog'

import { WheelSelectField } from './components/WheelPicker'
import ImportWizard from './components/ImportWizard'
import { ScheduleImportWizard } from './components/ScheduleImport'
import SegmentedControl from './components/v3/SegmentedControl'
import TodaySchedulePane from './components/v3/TodaySchedulePane'
import TimetableGrid from './components/v3/TimetableGrid'
import TimetableZoomDialog from './components/v3/TimetableZoomDialog'
import UniversityHeroCard from './components/v3/UniversityHeroCard'
import BodyBackdrop from './components/v3/BodyBackdrop'
// 2026-12-14：右栏「前沿方向」卡并入「近期动态」，由 FrontierCard 内部再分层
// （方向视图仍复用 FieldDirectionCard，护栏 qa-v414-detail-dialogs 不动）
import FrontierCard from './components/v3/FrontierCard'
import AppUpdateDialog from './components/v3/AppUpdateDialog'
import { resetCardScrollToTop } from './lib/scrollReset'
import type { FrontierView } from './components/v3/FrontierCard'
import FocusSection from './components/v3/FocusSection'
import { useRailMotion } from './components/v3/useRailMotion'
import RightRail from './components/v3/RightRail'
import type { RailItem, RailTone } from './components/v3/RightRail'
import WindowControls from './components/v3/WindowControls'
import { useWindowState } from './hooks/useWindowState'
import { useOnlineUpdates } from './online/OnlineUpdatesContext'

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

/**
 * 右栏三卡的固定顺序与滚轮阈值：已移至 src/lib/rightRail.ts（纯函数层，
 * 单测覆盖），此处仅 import 使用。顺序口径见该文件 docstring。
 */

/**
 * 左栏副标题的计数文案（纯展示，不参与任何数据推导）。
 * 口径 = 面板实际渲染的行：课程按「节」、计划按「项」，两者都不为空时并列，
 * 避免出现「今日 0 项」却仍列着一条课程行的矛盾。
 */
function todayCountText(courseCount: number, planCount: number): string {
  if (courseCount === 0 && planCount === 0) return '今天没有安排'
  const parts: string[] = []
  if (courseCount > 0) parts.push(`${courseCount} 节课程`)
  if (planCount > 0) parts.push(`${planCount} 项计划`)
  return parts.join(' · ')
}

type SettingsComponent = typeof import('./components/SettingsView').default

// 让弹窗先完成挂载和焦点管理，模块返回时只更新内容区。重新打开可重试。
function SettingsContent(props: React.ComponentProps<SettingsComponent>) {
  const [View, setView] = useState<SettingsComponent | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void import('./components/SettingsView')
      .then(module => {
        if (active) React.startTransition(() => setView(() => module.default))
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])
  if (View) return <View {...props} />
  return (
    <div className="settings-loading" role={failed ? 'alert' : 'status'}>
      {failed ? '设置加载失败，请关闭后重新打开。' : '正在加载设置…'}
    </div>
  )
}

// 仅在右栏内部切换。父级传入的三个子树按 RIGHT_CARDS 排列，切换不会重绘日程和课表。
type RailPanel = React.ReactElement<{ inert?: boolean }>
function RailViewport({ railMode, items, children }: {
  railMode: boolean
  items: RailItem[]
  children: [RailPanel, RailPanel, RailPanel]
}) {
  const [activeCard, setActiveCard] = useState<RightCardKey>('countdown')
  /** 右栏容器：滚轮事件的挂载点（必须含三张卡本体，滚到卡内滚动边缘也仍有事件） */
  const rightColRef = useRef<HTMLDivElement | null>(null)
  const railDirection = useRailMotion(rightColRef, railMode, activeCard)
  /**
   * ★★ 高频事件的取值必须走 ref（widget.tsx:161-196 同款教训）━━━━━━━━━━━━━
   *   wheel 事件可在同一帧内同步到达多个（快速连续滚），而 setState 是异步
   *   批处理的：直接读闭包里的 activeCard / railMode，第 2、3 个事件命中的
   *   仍是旧值的监听器（effect 依赖数组刻意不含它们，只挂一次），连续滚动
   *   会丢切换。故三份 ref 镜像，处理器里同步读写。
   */
  const activeCardRef = useRef(activeCard)
  activeCardRef.current = activeCard
  const railModeRef = useRef(railMode)
  railModeRef.current = railMode
  const wheelAccumRef = useRef<ReturnType<typeof edgeStep>['state'] | null>(null)
  const lastSwitchRef = useRef(-Infinity)
  const bounceRef = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    wheelAccumRef.current = null
    bounceRef.current?.cancel()
  }, [activeCard, railMode])

  // 原生非 passive 监听器仅在到达边界时拦截滚动。
  useEffect(() => {
    const el = rightColRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!railModeRef.current || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const dir = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0
      if (dir === 0) return
      const active = activeCardRef.current
      const idx = RIGHT_CARDS.indexOf(active)
      const card = el.querySelectorAll<HTMLElement>(':scope > .card')[idx]
      const body = card?.querySelector<HTMLElement>('.card-bd') ?? null
      if (!body) return
      const now = performance.now()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? body.clientHeight : 1
      const pixels = Math.abs(e.deltaY) * unit
      if (bodyScrollAllows(body.scrollTop, body.clientHeight, body.scrollHeight, dir)) {
        // 最后一格可能刚好到边，无后续惯性事件。仅记录触边，保留原生列表滚动。
        const remaining = dir > 0 ? body.scrollHeight - body.clientHeight - body.scrollTop : body.scrollTop
        wheelAccumRef.current = null
        if (pixels < remaining || !(e.target instanceof Node) || !body.contains(e.target)) return
      } else {
        e.preventDefault()
      }
      const result = edgeStep(wheelAccumRef.current, dir, pixels, now, lastSwitchRef.current)
      wheelAccumRef.current = result.state
      if (result.action === 'bounce') {
        bounceRef.current?.cancel()
        bounceRef.current = body.animate?.([
          { translate: '0 0' },
          { translate: '0 ' + (-10 * dir) + 'px', offset: 0.35 },
          { translate: '0 0' }
        ], { id: 'rail-bounce', duration: 250, easing: 'ease-out' })
      } else if (result.action === 'switch') {
        lastSwitchRef.current = now
        const next = RIGHT_CARDS[nextRailIndex(idx, dir, RIGHT_CARDS.length)]
        railDirection.current = dir
        activeCardRef.current = next
        setActiveCard(next)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [])

  const railItems = items.filter((it) => it.key !== activeCard)
  return (
    <Box className={railMode ? 'col-right rail' : 'col-right'} ref={rightColRef}>
      {children.map((panel, index) => React.cloneElement(panel, {
        key: RIGHT_CARDS[index],
        inert: railMode && RIGHT_CARDS[index] !== activeCard
      }))}
      {railMode && <RightRail items={railItems} onPick={setActiveCard} />}
    </Box>
  )
}

const App: React.FC = () => {
  // 在线更新服务（主进程推送状态）：仅用于前沿数据展示与应用更新提示，离线时保持原有回退。
  const onlineUpdates = useOnlineUpdates()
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
  /** 前沿卡当前视图；默认「动态」—— 会过期的那一个，才需要默认被看见 */
  const [fieldView, setFieldView] = useState<FrontierView>('updates')
  /**
   * Codex 复审 R10：两视图共用同一个 `.card-bd.scroll` 容器。方向视图 6 条会
   * 溢出 226–260px，滚到底切回动态时 scrollTop 保留，短列表从中段开始甚至
   * 看起来空白。视图变化后同步把容器滚回顶部（useLayoutEffect 在 paint 前跑，
   * 不会闪一帧旧位置）。
   */
  const frontierScrollRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    resetCardScrollToTop(frontierScrollRef.current)
  }, [fieldView])

  // ===== V3 T04：UI 偏好（userData/ui-prefs.json；驱动 --glass-* / --hero-mask-strength / --widget-alpha）=====
  const [uiPrefs, setUiPrefs] = useState<UiPrefs | null>(null)
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  )
  /**
   * 当前专业代码。首帧 `currentDiscipline` 为 null 时按 0810 兜底 —— 与
   * `fallbackFieldDirections`（同为 0810 的 6 条方向）同一时刻、同一份兜底口径。
   *
   * ★ 定义位置（Codex 二次复审）：必须放在 handleFrontierViewChange **之前**且
   *   作为其依赖。原实现把 fieldCode 定义在 778 行、回调依赖数组为 []，于是回调
   *   永远闭包捕获首帧的 '0810'：看过 A 专业再切 B，B 的基线仍写进 0810，
   *   而 B 自己的键永不存在 → B 的动态要么全算新、要么被 A 的基线误清。
   */
  const fieldCode = currentDiscipline?.code ?? '0810'
  /**
   * 切回动态视图 = 「**本专业**已看过本批」。只写当前专业的基线（按 code 隔离）。
   * ★ 只在**用户主动切回**时写：首次启动默认就是 updates，若一启动就写 today，
   *   首屏永远看不到「N 新」，等于没实现。反复切换会覆盖为最近一次（本就该如此）。
   * ★ 合并而非替换：uiSetPrefs 是浅合并，若整字段替换会抹掉其他专业的基线，
   *   正是 Codex 二次复审指出的「切专业误清未读」。
   * ★ 写完同步更新本地 uiPrefs，让 fieldRecentCount 当次重算、不等重启。
   * ★ 写盘失败不阻塞交互：下次启动基线仍是旧值，最坏是多提示一次（安全侧），
   *   但不能让未捕获的 rejection 冒到控制台。
   */
  const handleFrontierViewChange = useCallback(
    (next: FrontierView) => {
      setFieldView(next)
      if (next !== 'updates') return
      const stamp = new Date().toISOString()
      setUiPrefs((prev) =>
        prev
          ? {
              ...prev,
              frontierLastViewedByCode: {
                ...(prev.frontierLastViewedByCode ?? {}),
                [fieldCode]: stamp
              }
            }
          : prev
      )
      void uiSetPrefs({
        frontierLastViewedByCode: { ...(uiPrefs?.frontierLastViewedByCode ?? {}), [fieldCode]: stamp }
      }).catch(() => {
        // 只读偏好写失败不影响阅读；保留 optimistic 的本地值，下次启动从磁盘重读。
      })
    },
    [fieldCode, uiPrefs]
  )

  // ===== V4：节假日快照（holiday:get；驱动课表停课列课程灰显 / 今日状态条 / 兜底提示）=====
  const [holiday, setHoliday] = useState<HolidaySnapshot | null>(null)

  // ===== 布局状态 =====
  const [leftPane, setLeftPane] = useState<'today' | 'timetable'>('today')
  const [highlightEntryId, setHighlightEntryId] = useState<string | null>(null)

  // ===== V4.17 E1：右栏「单卡视图 + 迷你头条」（宽 >860px 且高 >600px）=====
  /**
   * 单卡视图：右栏改为「一张全高活跃卡 + 两条 44px 迷你头条」，滚轮在卡边界
   * 切换（wheel effect 见下方）；窄/矮窗降级回三卡同屏。
   * 断点与 v3.css 的 @media ④(max-width:860px)/②(max-height:600px) 对齐：
   *   CSS 写 max-，JS 写 min- 且各 +1（861/601），边界值两边口径一致。
   * activeCard 默认倒计日（2026-10-18 用户拍板），不持久化（每窗重新开始）。
   */
  /** 标题栏「添加」按钮的递增信号：由 CountdownSection 接收并打开新增表单。 */
  const [countdownAddRequest, setCountdownAddRequest] = useState(0)
  const [railMode, setRailMode] = useState(
    window.matchMedia('(min-width: 861px) and (min-height: 601px)').matches
  )

  // 窗口跨越 860/600 断点时切换模式（缩小降级 / 放大还原）；matchMedia 的 change
  // 比 window resize 更省：只在真正跨断点时回调，拖窗口过程中不反复 setState。
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 861px) and (min-height: 601px)')
    const onChange = (e: MediaQueryListEvent): void => setRailMode(e.matches)
    mq.addEventListener('change', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
    }
  }, [])

  // ===== V4.27 打赏：安装完成后首启弹一次 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // NSIS 每次安装（含覆盖升级，用户决策 2026-10-22）结束都在安装目录落
  // .fresh-install 标记；这里启动时消费一次（主进程读后即删），命中则弹窗。
  // 设置 → 常规 → 支持作者 的卡片是第二个入口，随时可再打开同一个对话框。
  // catch 吞掉：标记消费失败不该影响应用启动。
  const [donate, setDonate] = useState<{ open: boolean; fromInstall: boolean }>({
    open: false,
    fromInstall: false
  })
  useEffect(() => {
    appConsumeInstallDonateFlag()
      .then((hit) => {
        if (hit) setDonate({ open: true, fromInstall: true })
      })
      .catch(() => {})
  }, [])

  // ===== V3.1 T02：窗口最大化状态（自绘标题栏 □ / 还原图标切换） =====
  const isMaximized = useWindowState()

  // ===== Dialog 挂载 =====
  const [entryDialog, setEntryDialog] = useState<EntryDialogState>({ open: false, initial: null })
  const [settingsOpen, setSettingsOpen] = useState(false)
  // ★ V4.11：设置页要滚动到的分区锚点（'widget' = 桌面挂件分区；null = 只开页不滚动）
  const [{ section: settingsSection, id: settingsRequestId }, setSettingsRequest] =
    useState<{ section: 'widget' | null; id: number }>({ section: null, id: 0 })
  const openSettings = useCallback((section: 'widget' | null) => {
    setSettingsRequest(previous => ({ section, id: previous.id + 1 }))
    setSettingsOpen(true)
  }, [])
  const [imageForImport, setImageForImport] = useState('')
  const [importDocOpen, setImportDocOpen] = useState(false)
  const [importScheduleOpen, setImportScheduleOpen] = useState(false)

  // ===== V3 T05：课表放大浮层（周次状态与主课表共享，点开即定位到当前查看周） =====
  const [timetableZoomOpen, setTimetableZoomOpen] = useState(false)

  // ===== V4.14 P1（需求 R1）：点击查看 =====
  /**
   * ⚠️ 交互口径（2026-10-06 用户拍板，当晚两轮回调后的最终版）：
   *   ① **方向卡点击 = 直接跳浏览器**（`uniOpenLink(f.url)`），不弹应用内详情；
   *      `FieldDirectionDetailDialog` 已删除。
   *   ② **hero 院校名 = 纯文本**，不弹详情（hero 本身已展示简介/优势学科/官方入口）。
   *   ③ **设置页院校库表格行 = 纯文本**，不开弹层（用户第二轮指示删除）。
   *   ⇒ 至此 `UniversityDetailDialog` 已无任何入口，组件随之删除（不留死代码）。
   *   护栏 `tests/qa/qa-v414-detail-dialogs.test.ts` 钉死上述三条，改回去会被抓。
   */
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

  // ===== V4.16：专注时长全表（挂件计时 session 落盘，键 'YYYY-MM-DD' → 秒）=====
  const [focusLog, setFocusLog] = useState<FocusDayLog>({})

  // ===== 数据刷新（计划/课程/日子/设置） =====
  const refreshAll = useCallback(async (): Promise<void> => {
    try {
      const [p, c, d, s, f] = await Promise.all([planList(), courseList(), daysList(), settingsGet(), focusList()])
      setPlans(p)
      setCourses(c)
      setDays(d)
      setSettings(s)
      setFocusLog(f)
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

  // ===== V5.4：明暗主题（与院校配色正交） =====
  // 设置里的 themeMode 与系统信号合成为实际生效值；未设置时默认浅色，保持旧观感。
  useEffect(() => {
    let alive = true
    let mq: MediaQueryList | null = null
    const onChange = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    if (typeof window.matchMedia === 'function') {
      mq = window.matchMedia('(prefers-color-scheme: dark)')
      setSystemDark(mq.matches)
      mq.addEventListener('change', onChange)
    }
    // 以主进程 nativeTheme 为唯一可信的系统信号；matchMedia 保留作兼容兜底。
    void themeGetSystem()
      .then((dark) => { if (alive) setSystemDark(dark) })
      .catch(() => undefined)
    const off = onSystemThemeChanged((dark) => { if (alive) setSystemDark(dark) })
    return () => {
      alive = false
      off()
      mq?.removeEventListener('change', onChange)
    }
  }, [])
  const resolvedTheme = useMemo(
    () => resolveThemeMode(uiPrefs?.themeMode, systemDark),
    [uiPrefs?.themeMode, systemDark]
  )
  useLayoutEffect(() => {
    applyThemeAttribute(document.documentElement, resolvedTheme)
  }, [resolvedTheme])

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
  // 品牌色只有一个来源：resolveEffectiveBrand（follow=今日院校，fixed=色卡）。
  // CSS 变量与 MUI 主题都消费同一个 themeBrand；否则 fixed 模式下 CSS 按钮会用固定色，
  // 而 MUI 的保存按钮/开关仍用单日院校色（用户 2026-12-21 反馈的错配）。
  const themeBrand = useMemo(
    () => resolveEffectiveBrand(todayUni?.brand, uiPrefs),
    [todayUni, uiPrefs?.colorMode, uiPrefs?.fixedColor]
  )

  // ① CSS 变量：始终写入与主题相同的品牌色（fixed 时即固定色卡，follow 时为今日院校）。
  useLayoutEffect(() => {
    // todayUni 为 null 且 follow = 该专业院校库待录入 → themeBrand 已回落默认品牌色，不沿用上一个专业
    applyBrandTheme(themeBrand, resolvedTheme)
  }, [themeBrand, resolvedTheme])

  // ② 外观质感 + （fixed 时）品牌色：uiPrefs 变更即注入 CSS 变量（首帧由 v3.css 兜底）
  useLayoutEffect(() => {
    applyUiPrefs(uiPrefs, resolvedTheme)
  }, [uiPrefs, resolvedTheme])

  // ===== M→R：院校变更（pin/取消/导入/换图）→ 重新拉取并换肤 =====
  useEffect(() => {
    const off = onUniUpdated(() => {
      void refreshUni()
    })
    return off
  }, [refreshUni])

  // ===== V4.14 M→R：数据变更（挂件快捷添加等写入侧）→ 重拉 =====
  // ★ 补上「挂件→主」这一侧：主→挂件早就通了（下方 notifyWidget 那个 effect），
  //   但反方向缺失 —— 挂件快捷添加落盘后主窗口 state 是旧的，直到重载才同步。
  //   注意只重拉**数据**（refreshAll），不碰 refreshUni：院校与这是两条独立的链。
  //
  // ★ 已核实的级联（无害，故不额外加防重入）：
  //   refreshAll → setPlans/setDays 新数组引用 → 下方 useEffect([plans,courses,days])
  //   → notifyWidget() → 挂件多一次 load()。挂件自己写完本就已 load() 一次，
  //   本次只是从一次变两次；load() 里的 focusRunning:false 会被其同步 effect
  //   立刻按 focusActive 纠正，不会打断专注计时。
  useEffect(() => {
    const off = onDataUpdated(() => {
      void refreshAll()
    })
    return off
  }, [refreshAll])

  // ===== 应用更新：自动检查发现新版本/已下载时提示一次；不静默安装 =====
  const [appUpdateDialogOpen, setAppUpdateDialogOpen] = useState(false)
  const promptedUpdateVersionRef = useRef<string | null>(null)
  const appUpdateState = onlineUpdates?.state?.appUpdate ?? null
  useEffect(() => {
    if (!appUpdateState?.latestVersion) return
    if (appUpdateState.status !== 'available' && appUpdateState.status !== 'downloaded') return
    // 设置页打开时由「在线更新」区展示状态，不叠两个弹窗；关闭设置后若仍未处理，再提示一次。
    if (settingsOpen) return
    if (promptedUpdateVersionRef.current === appUpdateState.latestVersion) return
    promptedUpdateVersionRef.current = appUpdateState.latestVersion
    setAppUpdateDialogOpen(true)
  }, [appUpdateState?.status, appUpdateState?.latestVersion, settingsOpen])

  // ===== V4.1 阶段 4：挂件「设置」按钮 → 唤起本窗口并打开设置页 =====
  // ★ V4.11：带 section —— 挂件 ⚙ 要求直达「常规」页的「桌面挂件」分区。
  //   section 是「一次性意图」而非持久状态：每次收到事件都覆盖，
  //   用户随后自己切页不会被下一次无关的 openSettings 拽回去。
  useEffect(() => {
    return onOpenSettings((payload) => {
      openSettings(payload?.section === 'widget' ? 'widget' : null)
    })
  }, [openSettings])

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

  // 标题栏一键开关：按当前实际外观切到相反值；若原本是“跟随系统”，点击后固定为所选外观。
  const handleToggleTheme = useCallback((): void => {
    const next = nextThemeMode(uiPrefs?.themeMode, systemDark)
    setUiPrefs((prev) => (prev ? { ...prev, themeMode: next } : prev))
    void uiSetPrefs({ themeMode: next })
      .then((saved) => {
        setUiPrefs(saved)
        return widgetNotifyRefresh()
      })
      .catch((err) => {
        showSnackbar(`切换深浅色失败：${ipcErrorMessage(err)}`, 'error')
        void refreshUiPrefs()
      })
  }, [uiPrefs?.themeMode, systemDark, showSnackbar, refreshUiPrefs])

  /**
   * 全局兜底：把「未被调用点 catch」的 rejection 变成用户可见的 snackbar。
   *
   * 背景：`src/ipc.ts` 的 invokeTyped 契约是「不 catch，错误一律由各调用点自行 catch
   * 后再交给全局 snackbar 展示」（见 src/ipc.ts 头注释）。绝大多数调用点都照做了；
   * 但仍存在无法就地 catch 的形态 —— 例如：
   *   - 组件体内 `void uniOpenLink(f.url)` 这类被护栏测试钉死的调用形态；
   *   - 把 Promise 函数直接当 React 事件回调传（Promise 被丢弃）；
   *   - 模块顶层（非组件环境）发起的 IPC。
   * 这些场景一旦主进程抛错，会变成 unhandled rejection，界面完全无反馈。
   * 这里统一兜底，复用**同一个** snackbar（不新建第二套 toast 组件）。
   */
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent): void => {
      // 阻止默认的 console 报错噪音，统一走 snackbar
      event.preventDefault()
      showSnackbar(`操作失败：${ipcErrorMessage(event.reason)}`, 'error')
    }
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    return () => {
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
    }
  }, [showSnackbar])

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

  // ===== V3 T04：主体区毛玻璃底衬的图片来源 =====
  //优先级与 hero 通栏（UniversityHeroCard.tsx:163-166）逐字一致，避免两处观感分裂：
  //   自定义背景图（不受 bgImageEnabled 约束） > 今日院校校园图（需开关开启） > 无图
  // 空串而非 null：BodyBackdrop 以 src === '' 判定「无图」。
  const bodyBackdropSrc = useMemo((): string => {
    const custom = uiPrefs?.customBgPath ?? null
    if (custom) return themeImageUrl(custom)
    const uniImg = (uiPrefs?.bgImageEnabled ?? true) ? todayUni?.image?.url ?? null : null
    return uniImg ?? ''
  }, [uiPrefs?.customBgPath, uiPrefs?.bgImageEnabled, todayUni?.image?.url])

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
    return visibilityInterval(document, winIsVisible, onWindowVisibilityChanged, seconds * 1000, () => {
      const id = currentUniIdRef.current
      if (!id) return
      // 自动轮播为「无感」切换：不弹 snackbar，避免每隔几十秒打断用户
      void uniNextBackground(id)
        .then(() => refreshUni())
        .catch(() => {
          /* 自动轮播失败静默，绝不打断当前使用 */
        })
    })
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
  /**
   * 副标题计数必须与面板实际渲染的行同源（todayScheduleRows 同时含今日计划与今日当周课程）。
   * 旧实现只数 selectTodayPlans，导致「今日 0 项」下面还挂着一条课程行 —— 自相矛盾。
   */
  const todayRows = useMemo(
    () =>
      todayScheduleRows(
        plans,
        courses,
        today,
        term,
        uiPrefs?.courseAdvanceMinutes ?? 10,
        holidayDays
      ),
    [plans, courses, today, term, uiPrefs?.courseAdvanceMinutes, holidayDays]
  )
  const todayCourseCount = useMemo(() => countTodayRows(todayRows).course, [todayRows])
  const todayPlanCount = todayRows.length - todayCourseCount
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
      ? `${formatChineseDate(today)} · ${todayCountText(todayCourseCount, todayPlanCount)}`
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

  // ===== V5.2：右栏「前沿方向」的专业化文案（统一显示「(代码)专业名」） =====
  const onlineFeed = onlineUpdates?.state?.frontier.feed ?? null
  const onlineFrontierStatus = onlineUpdates?.state?.frontier.status ?? null
  const fieldDisciplineName = currentDiscipline ? disciplineLabel(currentDiscipline) : '(0810)通信工程'
  const fieldTitle = `${fieldDisciplineName}领域前沿方向`
  const providedDirections = directionsFromFeed(onlineFeed, fieldCode)
  const displayFieldDirections = providedDirections ?? fieldDirections
  const [offlineData, setOfflineData] = useState(FRONTIER_DATASET)
  const localBundle = useMemo(() => localFrontierBundle(offlineData), [offlineData])
  const fieldBundle = useMemo(
    () => feedFrontierBundle(onlineFeed, localBundle, fieldCode),
    [onlineFeed, localBundle, fieldCode]
  )
  const needsOffline = fieldBundle === localBundle && offlineData === FRONTIER_DATASET
  useEffect(() => {
    if (!needsOffline || !currentDiscipline) return
    let active = true
    void loadOfflineUpdates().then(data => {
      if (active) setOfflineData(data)
    }).catch(() => { /* 分块不可用时保留最小快照与真实发布日期 */ })
    return () => { active = false }
  }, [needsOffline, currentDiscipline])
  const feedLabel = onlineFrontierStatus?.dataSource === 'online' ? '在线数据' : '本地缓存'
  const fieldSourceLabel = providedDirections ? feedLabel : '内置数据'
  const fieldNote = useMemo(
    () => `${fieldDisciplineName}跨校通用方向 · ${fieldSourceLabel}`,
    [fieldDisciplineName, fieldSourceLabel]
  )

  // ===== 2026-12-14：前沿卡 = 方向 + 近期动态（在线数据包优先，离线/失败回退内置批次）=====
  /**
   * 本专业可见的动态。`fieldCode` 已在上方（handleFrontierViewChange 之前）定义，
   * 与已读基线的写入共用同一个专业口径 —— 读和写必须认同一个 code，否则基线串味。
   */
  const fieldUpdates = useMemo(
    () => pickUpdatesForDiscipline(fieldBundle.updates, fieldCode),
    [fieldBundle, fieldCode]
  )
  /**
   * 折叠头条「6 个 · N 新」的 N：发布日期晚于**本专业**上次查看日的条目数。
   * 基线按专业代码取（重启 / 重装后仍在），切回动态视图时由 handleFrontierViewChange
   * 只写当前专业的键；其他专业键缺失 → 全部算新，不会被跨专业误清。
   */
  const fieldRecentCount = useMemo(
    () => countNewSinceViewed(fieldUpdates, uiPrefs?.frontierLastViewedByCode?.[fieldCode]),
    [fieldUpdates, fieldCode, uiPrefs?.frontierLastViewedByCode, today]
  )
  const fieldFreshness = useMemo(
    () => disciplineFreshness(fieldUpdates, today),
    [fieldUpdates, today]
  )

  // ===== V4.17 E1：右栏迷你头条（rail 模式；顺序固定「专注→倒计日→前沿」去掉活跃者）=====
  /**
   * 头条值口径（与各卡内容同源，不另造数据）：
   *   · 专注：今日分钟（formatFocusMinutes(log[today])，0<秒<60 → 「＜1 分钟」）；
   *     全表 0 → 「暂无记录」muted
   *   · 倒计日：buildCountdownItems(days, today, 5)[0]（与 CountdownSection 同一函数）
   *     → 「N 天后」，tone 随紧急度：今天「今天」brand / ≤7 danger /
   *       ≤30 warn / >30 brand；无条目「未添加」muted
   *   · 前沿：「N 个 · M 新」brand（N=方向数，M=近 7 天新增；M=0 时只显示「N 个」）。
   */
  const railItems = useMemo((): RailItem[] => {
    const items: RailItem[] = []
    const focusTotal = totalFocusSeconds(focusLog)
    items.push({
      key: 'focus',
      title: '专注时长',
      value: focusTotal === 0 ? '暂无记录' : `今日 ${formatFocusMinutes(focusLog[today] ?? 0)}`,
      tone: focusTotal === 0 ? 'muted' : 'brand'
    })
    const next = buildCountdownItems(days, today, 5)[0]
    if (!next) {
      items.push({ key: 'countdown', title: '倒计日', value: '未添加', tone: 'muted' })
    } else if (next.remain === 0) {
      items.push({
        key: 'countdown',
        title: '倒计日',
        value: '今天',
        tone: 'brand'
      })
    } else {
      // V5.8：档位由 lib 统一给出（任务 3 天内紧急 / 7 天内临近）；日子与普通卡同色（brand），仍不红不黄
      const tone: RailTone =
        next.kind === 'event'
          ? 'brand'
          : next.tier === 'urgent'
            ? 'danger'
            : next.tier === 'warn'
              ? 'warn'
              : 'brand'
      items.push({
        key: 'countdown',
        title: '倒计日',
        value: `${next.remain} 天后`,
        tone
      })
    }
    items.push({
      key: 'field',
      title: '前沿方向',
      // 常量（方向数）+ 增量（近 7 天新增）：只报方向数等于永远不提示「有更新」，
      // 折成 44px 头条后那一位数字就成了装饰（2026-12-14 拍板，格式见 lib）
      value: formatFrontierRailValue(displayFieldDirections.length, fieldRecentCount),
      tone: 'brand'
    })
    return items
  }, [days, today, focusLog, displayFieldDirections.length, fieldRecentCount])

  // ===== MUI 主题 =====
  // 与 CSS 变量共用 themeBrand：follow 跟随今日院校，fixed 跟随固定色卡（含色卡为 null 的兜底）。
  const appTheme = useMemo(
    () => createAppTheme(themeBrand, resolvedTheme),
    [themeBrand, resolvedTheme]
  )

  return (
    <ThemeProvider theme={appTheme}>
      <Box
        className={resolvedTheme === 'dark' ? 'glass-dark' : 'glass-light'}
        data-app-theme={resolvedTheme}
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
            {appUpdateState &&
            appUpdateState.latestVersion &&
            (appUpdateState.status === 'available' ||
              appUpdateState.status === 'downloading' ||
              appUpdateState.status === 'downloaded') ? (
              <button
                type="button"
                className="tb-btn wide tb-update"
                title={`应用更新：v${appUpdateState.latestVersion}`}
                onClick={() => setAppUpdateDialogOpen(true)}
              >
                <SystemUpdateAltIcon sx={{ fontSize: 14 }} />
                {appUpdateState.status === 'downloading'
                  ? `下载 ${appUpdateState.downloadProgress ?? 0}%`
                  : appUpdateState.status === 'downloaded'
                    ? '安装更新'
                    : `更新 v${appUpdateState.latestVersion}`}
              </button>
            ) : null}
            <IconButton
              className="tb-btn tb-theme-toggle"
              color="inherit"
              title={resolvedTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              aria-label={resolvedTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              onClick={handleToggleTheme}
            >
              {resolvedTheme === 'dark' ? (
                <LightModeOutlinedIcon fontSize="small" />
              ) : (
                <DarkModeOutlinedIcon fontSize="small" />
              )}
            </IconButton>
            <IconButton className="tb-btn settings-trigger" color="inherit" title="设置" onClick={() => React.startTransition(() => openSettings(null))}>
              <SettingsIcon fontSize="small" />
            </IconButton>
            <WindowControls
              isMaximized={isMaximized}
              onMinimize={() => {
                void winMinimize().catch((err) => {
                  showSnackbar(ipcErrorMessage(err), 'error')
                })
              }}
              onToggleMaximize={() => {
                void winToggleMaximize().catch((err) => {
                  showSnackbar(ipcErrorMessage(err), 'error')
                })
              }}
              onClose={() => {
                void winClose().catch((err) => {
                  showSnackbar(ipcErrorMessage(err), 'error')
                })
              }}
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
            <AddIcon />新建计划
          </button>
          <button className="btn" onClick={() => setImportScheduleOpen(true)}>
            <CalendarIcon />导入课表
          </button>
          <button className="btn" onClick={() => setImportDocOpen(true)}>
            <DocumentIcon />导入日程…
          </button>
        </Box>

        {/* ===== 主体两栏 ===== */}
        <Box className="main-body">
          {/*毛玻璃底衬：卡片背后必须有可模糊的内容，否则「模糊强度」滑块无任何可见反馈 */}
          <BodyBackdrop src={bodyBackdropSrc} />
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
                    onNewEntry={openNewEntry}
                    onImportSchedule={() => setImportScheduleOpen(true)}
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
                    onImportCourse={() => setImportScheduleOpen(true)}
                    holidayDays={holidayDays}
                  />
                )}
              </Box>
            </Box>
            {/* V3.2 F5：左栏「每日格言」卡整卡删除；
                格言保留在 ① 标题栏胶囊 ② hero 右列（收藏 / 换一条入口随格言转移） */}
          </Box>

          {/* ---------- 右栏 ---------- */}
          {/* V4.17 E1：rail 模式（宽>860 且高>600）改为「一张全高活跃卡 + 两条迷你头条」，
              .rail 类仅作模式标记（探针/测试据它区分骨架）；窄/矮窗降级回三卡同屏。 */}
          <RailViewport railMode={railMode} items={railItems}>
            {/* V4.16：专注时长卡（挂件计时 session 落盘 → 周/月统计图）。
                ★ 三卡分配策略：专注 2.3 / 倒计日 1 / 前沿 1，flex-basis 均为 0
                  （「先按 0 起点按比例瓜分剩余空间」）。专注卡占比最高是因为
                  它的图表 + 统计位是**不可内部滚动**的整块内容，而另两卡是
                  滚动列表（card-bd overflow:auto），压缩它们不丢信息。
                ★ minHeight 用 clamp 的原因同倒计日卡：矮窗下三卡下限之和不得超出
                  右栏可用高度 —— min-height 在 flex 容器里是刚性下限，flex-shrink
                  突破不了（2026-10-06 实机取证：两卡写死 120/132 时右栏溢出 97px）。
                ★ 2026-10-18 headless Edge 四档实测（scripts/probe-focus-card.cjs）：
                  右栏溢出四档全部 0px，三卡均处 flex 分配区、无一被下限顶住；
                  专注卡内容实测 233px（卡头 37 + 卡身 196）——flex 取 1.8 时
                  640/760/860 三档卡内滚动 63/41/31px（统计位被切出可视区），
                  提到 2.3 后 760/860/1080 三档装入（余量约 10/33/127px），
                  640 档滚动收窄至 40px；≤600px 时右栏整栏滚动（v3.css media），本就接受。 */}
            <Box
              className="card"
              sx={{
                flex: '2.3 1 0',
                minHeight: 'clamp(96px, 12vh, 168px)',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  ⏱ 专注时长
                </Box>
                <Box className="hd-sub">挂件专注 · 自动记录</Box>
              </Box>
              <Box className="card-bd scroll" sx={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
                <FocusSection log={focusLog} today={today} fill={railMode} />
              </Box>
            </Box>

            {/* V5.7：倒计日主卡不再截断/收起，不设条数上限；
                V5.10：用户反馈右栏倒计日卡片与底部头条之间露出大块背景，
                rail 模式下改为 flex: 1 1 0 撑满右栏剩余高度（条目仍由 card-bd 滚动），
                窄屏/非 rail 模式保持 0 1 auto 按内容自适应，不强制拉高成空卡。 */}
            <Box
              className="card"
              sx={{
                flex: railMode ? '1 1 0' : '0 1 auto',
                // 下限随视口收缩；保持标题栏可见，正文超出时在 card-bd 滚动。
                minHeight: 'clamp(44px, 6vh, 80px)',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  ⏳ 倒计日
                </Box>
                <button
                  type="button"
                  className="cd-head-add"
                  aria-label="添加重要日子"
                  title="添加重要日子"
                  onClick={() => setCountdownAddRequest((n) => n + 1)}
                >
                  <AddIcon aria-hidden="true" />
                  添加
                </button>
              </Box>
              <Box
                className="card-bd scroll cd-body"
                sx={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}
              >
                <CountdownSection
                  days={days}
                  onRefresh={refreshAll}
                  onSnackbar={showSnackbar}
                  addRequest={countdownAddRequest}
                />
              </Box>
            </Box>

            {/* V4：{专业名}领域前沿方向（T06 布局保持：常驻展示，取消分段切换）
                ★ 与倒计时卡对称改为 flex:1 1 0 + clamp 下限（修正见下方 @media）。 */}
            {/* ★★★ 2026-10-06 实机取证后修正 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
                原写死 minHeight: 132，配套倒计时卡 minHeight: 120。
                静态推算以为「120+132+gap 12=264 < 主体285」够用，
                但实机截图量到（scripts/shot-ui.cjs，最小窗 1024×640）：
                  右栏 clientHeight=377 / scrollHeight=474 → **溢出 97px**；
                  两卡实际停在 120 / 132 —— 正是各自的下限，谁也降不下去。
                根因：**min-height 在 flex 容器里是刚性下限，flex-shrink 不能突破**。
                「flex:1 1 0 + 小 min-height」并不等于「可任意压缩」，
                容器高度低于两者下限之和时必然溢出 —— 我此前把这一点想当然了。
                正解：下限必须**随视口高度一同收缩**，即改用 clamp：
                  clamp(72px, 9vh, 132px) → 640 高时= 57.6→被下限 72 顶住，
                  1080 高时 = 97px，仍高于 72，两档都留出可读空间。
                配合 CSS 侧 @media (max-height:720px) 把下限进一步压到 56/64px。
                ⚠️ 这次的教训比修复本身更重要：此前「overflowY=0」的结论来自
                  **骨架类名写错**的截图（.hero-card，项目里不存在），
                  hero 只占63px 才让溢出被掩盖。实机取证的骨架必须逐字对齐真实组件。 */}
            <Box
              className="card"
              sx={{
                flex: '1 1 0',
                minHeight: 'clamp(64px, 9vh, 132px)',
                display: 'flex',
                flexDirection: 'column'
              }}
            >
              <Box className="card-hd">
                <Box component="h3" sx={{ mr: 1 }}>
                  📡 {fieldTitle}
                </Box>
                {/* 计数随视图切换：动态=条数、方向=个数。
                    原副标题「跨校通用 · 内置 6 个方向」与分段标签的计数重复，
                    删掉才腾得出列表高度（278px 里每一行都算过账） */}
                <Box className="hd-right">
                  {fieldView === 'updates'
                    ? `${fieldUpdates.length} 条`
                    : `${displayFieldDirections.length} 个`}
                </Box>
              </Box>
              <Box ref={frontierScrollRef} className="card-bd scroll" sx={{ flex: 1, overflow: 'auto' }}>
                {/* 空态口径下沉到 FrontierCard：方向为空时**不回退**内置 6 条
                    （那是通信方向，跨专业显示属错误数据）；动态为空时显示「本期暂无更新」。 */}
                <FrontierCard
                  directions={displayFieldDirections}
                  directionNote={fieldNote}
                  updates={fieldUpdates}
                  view={fieldView}
                  onViewChange={handleFrontierViewChange}
                  freshness={fieldFreshness}
                  updateSource={fieldBundle === localBundle ? '内置数据' : feedLabel}
                />
              </Box>
            </Box>

          </RailViewport>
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

        {/* ===== Dialog 挂载：打赏（V4.27，安装首启 + 设置页入口共用） ===== */}
        <DonateDialog
          open={donate.open}
          fromInstall={donate.fromInstall}
          onClose={() => setDonate((d) => ({ ...d, open: false }))}
        />

        {/* ===== Dialog 挂载：设置 ===== */}
        <Dialog
          open={settingsOpen}
          aria-labelledby="settings-title"
          transitionDuration={{ enter: 160, exit: 120 }}
          onClose={() => setSettingsOpen(false)}
          maxWidth="xl"
          fullWidth
          slots={{ paper: 'div' }}
          slotProps={{ paper: { className: 'settings-dialog' } }}
        >
          {/* 工具栏（macOS 设置窗口形态）：13px 窗口名 + 右侧「关闭」；
              原先底部 DialogActions 的蓝字按钮浮在半透明纸上，是「不好看」的主要来源之一。 */}
          <div className="set-toolbar">
            <span className="tt" id="settings-title">设置</span>
            <span className="sp" />
            <button type="button" className="set-close" onClick={() => setSettingsOpen(false)}>
              关闭
            </button>
          </div>
          {/* 设置面板独占滚动，外框只提供高度约束。 */}
          <div className="settings-body">
            <SettingsContent
              settings={settings}
              onRefresh={refreshAll}
              onSnackbar={showSnackbar}
              initialTab={settingsSection === 'widget' ? 'widget' : 'general'}
              focusSection={settingsSection}
              requestId={settingsRequestId}
              resolvedTheme={resolvedTheme}
              // 设置页内改「卡片不透明度 / 毛玻璃模糊强度」→ 立刻回传，无需关窗即生效
              onUiPrefsSaved={setUiPrefs}
            />
          </div>
        </Dialog>

        {/* ===== 应用更新提示 / 下载 / 确认安装 ===== */}
        <AppUpdateDialog
          open={appUpdateDialogOpen}
          onClose={() => setAppUpdateDialogOpen(false)}
          onSnackbar={showSnackbar}
        />

        {/* ===== 导入日程向导 ===== */}
        {settings && (
          <ImportWizard
            open={importDocOpen}
            initialImage={imageForImport}
            existingPlans={plans}
            onClose={() => { setImageForImport(''); setImportDocOpen(false) }}
            onImported={() => {
              setImageForImport('')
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
            onImage={(path) => {
              setImageForImport(path)
              setImportScheduleOpen(false)
              setImportDocOpen(true)
            }}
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
              欢迎使用循光序。请选择你的院校，应用会据此套用该校专属的校级假日与配色；
              暂不选择则仅展示国家统一节假日，你可以在设置页随时更改。
            </Box>
            <WheelSelectField
              value={guideSelectedSchool}
              options={[
                { value: '', label: '— 暂不选择 —' },
                ...schoolGuideOptions.map((n) => ({ value: n, label: n }))
              ]}
              onChange={setGuideSelectedSchool}
              ariaLabel="就读学校"
              title="选择就读学校"
              style={{ width: '100%' }}
            />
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
