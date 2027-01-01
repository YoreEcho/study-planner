/**
 * 桌面挂件 V5.3 · 安静的书签卡
 *
 * 视觉：Apple / Liquid Glass 语汇 —— 半透明玻璃、同源校色、克制留白；
 * 数据：沿用既有 IPC 与 widgetData 纯函数，不另造事实。
 *
 * 三个关键行为：
 * 1. 待办主区：距开始/结束 ≤ 60 分钟走逐秒倒计时；> 60 分钟走「N 小时」，
 *    ≥ 24 小时走「N 天」。目标日（考试/倒计日）在 epochs 区展示「还有 N 天」。
 * 2. 专注：环形进度 + 开始/暂停/继续/重置；自然走完自动记入专注日志一次。
 * 3. 停靠：主进程通过 widget:refresh 下发 { dock, peek }；本组件只负责渲染
 *    rail（42px 贴边条）或完整卡片，拖拽/吸附/悬停由主进程负责。
 */
import './widgetV53.css'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import WheelPickerField from './components/WheelPicker'
import { applyUiPrefs, resolveEffectiveBrand } from './theme/uiPrefs'
import { applyBrandTheme } from './theme/brand'
import { applyThemeAttribute, resolveThemeMode } from './lib/themeMode'
import {
  courseList,
  daysCreate,
  daysList,
  focusAdd,
  holidayGet,
  onSystemThemeChanged,
  onUniUpdated,
  onWidgetRefresh,
  planCreate,
  planList,
  termGet,
  themeGetSystem,
  uiGetPrefs,
  uiSetPrefs,
  uniToday,
  widgetAutoFit,
  widgetBeginDrag,
  widgetEndDrag,
  widgetOpenSettings,
  widgetSetCollapsed,
  widgetSetInputMode
} from './ipc'
import { todayStr, isValidHM, isValidDateStr } from './lib/dateUtils'
import { countdownTierLabel, resolveCountdownTier } from './lib/countdownUrgency'
import {
  FOCUS_MINUTES_DEFAULT,
  QUICK_ADD_TYPES,
  focusDurationOptions,
  formatCountdown,
  focusPercent,
  pickCountdown,
  snapFocusMinutes
} from './lib/widgetData'
import {
  formatFuturePlanMeta,
  formatRemaining,
  localDayStartMs,
  nextQuickSlot,
  pickUpcomingPlan
} from './lib/widgetHero'
import { isCourseRow, todayScheduleRows } from './lib/courseSchedule'
import { normalizeWidgetDock, type WidgetDockLayout, type WidgetDockSide } from './lib/widgetDock'
import { deriveWidgetAccent } from './lib/widgetAccent'
import type {
  CourseEntry,
  HolidaySnapshot,
  ImportantDay,
  PlanEntry,
  TermSettings,
  UiPrefs,
  ResolvedBrand
} from './types'

type QuickTypeKey = 'plan' | 'exam' | 'course' | 'day'

interface QuickState {
  typeKey: QuickTypeKey
  title: string
  date: string
  time: string
  error: string
  saving: boolean
}

interface HeroInfo {
  eyebrow: string
  title: string
  lead: string
  value: string
  unit: string
  meta: string
  badge: string
  tone: 'accent' | 'muted' | 'danger'
  /** 是否正在走秒表（≤60 分钟） */
  ticking: boolean
  /** rail 上的一句话摘要 */
  railText: string
}

const DEFAULT_SECTIONS = { schedule: true, countdown: true, focus: true }
const SECTION_DEFAULT = DEFAULT_SECTIONS
const RING_RADIUS = 14.5
const RING_CIRCUM = 2 * Math.PI * RING_RADIUS

function hmToMinutes(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 24 || min > 59) return null
  return h * 60 + min
}

function weekName(d: Date): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] ?? ''
}

function formatDateLabel(nowMs: number): string {
  const d = new Date(nowMs)
  return `${weekName(d)} · ${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

function formatClock(nowMs: number): string {
  const d = new Date(nowMs)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function Icon({ children }: { children: ReactNode }): JSX.Element {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true" className="w53-svg">
      {children}
    </svg>
  )
}

function PlayIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M6.3 4.2 13 9l-6.7 4.8z" fill="currentColor" stroke="none" />
    </Icon>
  )
}

function PauseIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M6.4 4.2v9.6M11.6 4.2v9.6" />
    </Icon>
  )
}

function ClockIcon(): JSX.Element {
  return (
    <Icon>
      <circle cx="9" cy="9" r="6.2" />
      <path d="M9 5.2V9l2.5 1.5" />
    </Icon>
  )
}

function PinIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M9 15.2s4.4-4.5 4.4-8A4.4 4.4 0 0 0 9 2.8a4.4 4.4 0 0 0-4.4 4.4c0 3.5 4.4 8 4.4 8Z" />
      <circle cx="9" cy="7.2" r="1.5" />
    </Icon>
  )
}

function BookIcon(): JSX.Element {
  return (
    <Icon>
      <path d="M3.2 4.2h11.6v9.6H3.2zM5.8 4.2v9.6M8.4 7h4.2M8.4 9.6h3" />
    </Icon>
  )
}

function App(): JSX.Element | null {
  const [prefs, setPrefs] = useState<UiPrefs | null>(null)
  const [plans, setPlans] = useState<PlanEntry[]>([])
  const [courses, setCourses] = useState<CourseEntry[]>([])
  const [days, setDays] = useState<ImportantDay[]>([])
  const [term, setTerm] = useState<TermSettings | null>(null)
  const [holiday, setHoliday] = useState<HolidaySnapshot | null>(null)
  const [brandPrimary, setBrandPrimary] = useState('#003690')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [today, setToday] = useState(() => todayStr())
  const [dock, setDock] = useState<WidgetDockSide | null>(null)
  const [peek, setPeek] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [systemDark, setSystemDark] = useState<boolean>(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const isDark = resolveThemeMode(prefs?.themeMode, systemDark) === 'dark'
  const [quick, setQuick] = useState<QuickState | null>(null)
  const [durationOpen, setDurationOpen] = useState(false)

  // 专注：left 秒，total 秒来自分钟档；active=正在走秒
  const [focusMinutes, setFocusMinutes] = useState(FOCUS_MINUTES_DEFAULT)
  const [focusTotalSec, setFocusTotalSec] = useState(FOCUS_MINUTES_DEFAULT * 60)
  const [focusLeft, setFocusLeft] = useState(FOCUS_MINUTES_DEFAULT * 60)
  const [focusActive, setFocusActive] = useState(false)

  const focusInitedRef = useRef(false)
  const lastBrandRef = useRef<ResolvedBrand | null>(null)
  const layoutSeenRef = useRef(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const quickTitleRef = useRef<HTMLInputElement>(null)
  const holdRef = useRef(false)
  const focusRef = useRef({ total: focusTotalSec, left: focusLeft, active: focusActive })
  focusRef.current = { total: focusTotalSec, left: focusLeft, active: focusActive }

  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    dragging: boolean
    el: HTMLElement
  } | null>(null)

  // V5.8：整张卡片都可作为拖动面（避开交互控件）；用指针手势 + 主进程逐帧 setPosition，
  // 不再依赖透明无焦点窗上偶发失效的 -webkit-app-region。
  const startPointerDrag = (e: React.PointerEvent<HTMLDivElement>, allowRoleButton: boolean): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (!allowRoleButton) {
      if (target.closest('button, input, textarea, select, a, label, [role="button"], [role="slider"], [role="dialog"], .w53-quick, .w53-dur-pop, .wheel-field')) return
    }
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false, el: e.currentTarget }
  }
  const movePointerDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    if (!d.dragging) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return
      d.dragging = true
      try {
        d.el.setPointerCapture(e.pointerId)
      } catch {
        /* 指针已释放 */
      }
      void widgetBeginDrag().catch(() => undefined)
    }
  }
  const endPointerDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    if (d.dragging) {
      try {
        d.el.releasePointerCapture(e.pointerId)
      } catch {
        /* 已释放 */
      }
      void widgetEndDrag().catch(() => undefined)
    }
    dragRef.current = null
  }


  const load = useCallback(async (): Promise<void> => {
    try {
      const [p, pl, co, dy, tm, ho] = await Promise.all([
        uiGetPrefs(),
        planList(),
        courseList(),
        daysList(),
        termGet(),
        holidayGet()
      ])
      setPrefs(p)
      setPlans(pl)
      setCourses(co)
      setDays(dy)
      setTerm(tm)
      setHoliday(ho)
      const dayStr = todayStr()
      setToday(dayStr)
      setNowMs(Date.now())

      applyUiPrefs(p)
      let todayBrand = null
      try {
        const t = await uniToday(dayStr)
        todayBrand = t?.brand ?? null
      } catch {
        todayBrand = null
      }
      // 与主界面同一来源：follow=今日院校（含单日覆盖/置顶解析），fixed=固定色卡。
      const effectiveBrand = resolveEffectiveBrand(todayBrand, p)
      lastBrandRef.current = effectiveBrand
      applyBrandTheme(
        effectiveBrand,
        resolveThemeMode(p.themeMode, window.matchMedia('(prefers-color-scheme: dark)').matches)
      )
      setBrandPrimary(effectiveBrand.primary)

      const dockSide = normalizeWidgetDock(p.widgetDock)
      if (!layoutSeenRef.current) {
        setDock(dockSide)
        setPeek(false)
        if (!dockSide) setCollapsed(p.widgetCollapsed === true)
      }
      if (!focusInitedRef.current) {
        focusInitedRef.current = true
        const mins = snapFocusMinutes(p.widgetFocusMinutes, FOCUS_MINUTES_DEFAULT)
        setFocusMinutes(mins)
        setFocusTotalSec(mins * 60)
        setFocusLeft(mins * 60)
      }
    } catch (err) {
      console.error('[widgetV53] load failed:', err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void load()
    const offRefresh = onWidgetRefresh((layout?: WidgetDockLayout) => {
      // 无 payload 的通知（主题、透明度等偏好变更）只重拉数据，不能抹掉当前贴边状态
      if (layout) {
        layoutSeenRef.current = true
        setDock(layout.dock)
        setPeek(layout.peek === true)
      }
      void load()
    })
    const offUni = onUniUpdated(() => {
      void load()
    })
    return () => {
      offRefresh()
      offUni()
    }
  }, [load])

  // 系统外观信号 + 手动主题偏好：只有 themeMode === 'system' 时才跟随系统
  useEffect(() => {
    let alive = true
    let mq: MediaQueryList | null = null
    const onChange = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    if (typeof window.matchMedia === 'function') {
      mq = window.matchMedia('(prefers-color-scheme: dark)')
      mq.addEventListener('change', onChange)
    }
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
  useEffect(() => {
    applyThemeAttribute(document.documentElement, isDark ? 'dark' : 'light')
    if (lastBrandRef.current) applyBrandTheme(lastBrandRef.current, isDark ? 'dark' : 'light')
  }, [isDark])

  // 只有日程倒计时需要秒级刷新。隐藏后停钟，重新显示时立即校准。
  const needsSeconds = plans.length > 0 || courses.length > 0
  useEffect(() => {
    let timer: number | undefined
    const tick = (): void => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const now = Date.now()
      setNowMs(now)
      if (todayStr() !== today) void load()
      const interval = needsSeconds ? 1000 : 60_000
      timer = window.setTimeout(tick, interval - now % interval)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [load, today, needsSeconds])

  // 专注秒表
  useEffect(() => {
    if (!focusActive) return
    const id = window.setInterval(() => {
      setFocusLeft((prev) => Math.max(0, prev - 1))
    }, 1000)
    return () => window.clearInterval(id)
  }, [focusActive])

  // 到点记录一次本次专注
  useEffect(() => {
    if (!focusActive || focusLeft > 0) return
    setFocusActive(false)
    setDurationOpen(false)
    void focusAdd(focusTotalSec).catch(() => undefined)
  }, [focusActive, focusLeft, focusTotalSec])

  // 内容高度回调主进程（停靠 rail 时由主进程控制）
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    let raf = 0
    let height = 0
    let reportedHeight = 0
    const ro = new ResizeObserver(([entry]) => {
      height = Math.ceil(entry.borderBoxSize[0].blockSize)
      if (raf || height === reportedHeight) return
      raf = window.requestAnimationFrame(() => {
        raf = 0
        if (height <= 0 || height === reportedHeight) return
        reportedHeight = height
        void widgetAutoFit(height, holdRef.current ? true : undefined).catch(() => undefined)
      })
    })
    ro.observe(el, { box: 'border-box' })
    return () => {
      ro.disconnect()
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [dock, peek, collapsed, prefs !== null]) // ResizeObserver handles content and theme changes.

  // 快捷添加打开时临时放开键盘输入并保持停靠悬停态
  useEffect(() => {
    if (!quick) return
    void widgetSetInputMode(true).catch(() => undefined)
    const hold = (): void => {
      holdRef.current = true
      void widgetAutoFit(undefined, true).catch(() => undefined)
    }
    hold()
    return () => {
      holdRef.current = false
      void widgetSetInputMode(false).catch(() => undefined)
      void widgetAutoFit(undefined, false).catch(() => undefined)
    }
  }, [quick !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!quick) return
    const t = window.setTimeout(() => quickTitleRef.current?.focus(), 40)
    return () => window.clearTimeout(t)
  }, [quick])

  const accent = useMemo(() => deriveWidgetAccent(brandPrimary, isDark), [brandPrimary, isDark])
  const rootStyle = useMemo(
    () =>
      ({
        '--w-accent': accent.accent,
        '--w-accent-soft': accent.soft,
        '--w-on-accent': accent.onAccent
      }) as CSSProperties,
    [accent]
  )

  const sections = prefs?.widgetSections ?? SECTION_DEFAULT
  const side = normalizeWidgetDock(dock)
  const isRail = Boolean(side && !peek)

  // ===== 派生数据（今日计划 / 下一节课程 / 目标日） =====
  const derived = useMemo(() => {
    const now = new Date(nowMs)
    const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
    const holidayDays = holiday?.days ?? {}
    const rows = todayScheduleRows(plans, courses, today, term, prefs?.courseAdvanceMinutes ?? 10, holidayDays)
    const dayStart = new Date(nowMs)
    dayStart.setHours(0, 0, 0, 0)
    const base = dayStart.getTime()

    const activeRows = rows
      .map((row) => {
        const startMin = hmToMinutes(row.startTime)
        const endMin = hmToMinutes(row.endTime)
        if (startMin === null || endMin === null) return null
        const effectiveEnd = endMin < startMin ? endMin + 1440 : endMin
        if (nowMin >= effectiveEnd) return null
        const startsFuture = startMin > nowMin
        const targetMin = startsFuture ? startMin : effectiveEnd
        // targetMin 已按「开始日 00:00 起的分钟数」计：跨零点时 endMin<startMin 已 +1440，
        // 直接加分钟即可；不能再加一天，否则跨零点任务还剩多久会被算成多 24 小时。
        const targetMs = base + targetMin * 60_000
        return { row, startsFuture, effectiveEnd, targetMs }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    const planRow = activeRows.find((x) => !isCourseRow(x.row)) ?? null
    const courseRow = activeRows.find((x) => isCourseRow(x.row)) ?? null
    const countdown = pickCountdown(days, today)
    const upcoming = pickUpcomingPlan(plans, today, nowMs)

    const heroFromRow = (entry: { row: PlanEntry; startsFuture: boolean; targetMs: number }): HeroInfo => {
      const seconds = Math.max(0, Math.floor((entry.targetMs - nowMs) / 1000))
      const rem = formatRemaining(seconds, entry.startsFuture ? '还有' : '还剩')
      const tone: HeroInfo['tone'] = entry.startsFuture
        ? seconds <= 3600
          ? 'accent'
          : seconds < 86_400
            ? 'muted'
            : 'muted'
        : 'accent'
      return {
        eyebrow: isCourseRow(entry.row) ? '下一节课' : '下一件要做的',
        title: entry.row.title,
        lead: rem.lead,
        value: rem.value,
        unit: rem.unit,
        ticking: rem.ticking,
        meta: entry.startsFuture ? `今天 ${entry.row.startTime} 开始` : `${entry.row.endTime} 结束`,
        badge: entry.startsFuture
          ? seconds <= 600
            ? '马上开始'
            : seconds <= 3600
              ? '很快'
              : seconds < 86_400
                ? '稍后'
                : '待办'
          : '进行中',
        tone,
        railText: entry.startsFuture
          ? `${entry.row.title} · ${entry.row.startTime}`
          : `${entry.row.title} · 进行中`
      }
    }

    const heroFromUpcoming = (entry: NonNullable<typeof upcoming>): HeroInfo => {
      const seconds = Math.max(0, Math.floor((entry.targetMs - nowMs) / 1000))
      const rem = formatRemaining(seconds, '还有')
      return {
        eyebrow: '下一件要做的',
        title: entry.plan.title,
        lead: rem.lead,
        value: rem.value,
        unit: rem.unit,
        ticking: rem.ticking,
        meta: formatFuturePlanMeta(entry.date, today, entry.startTime),
        badge:
          seconds <= 600 ? '马上开始' : seconds <= 3600 ? '很快' : seconds < 86_400 ? '稍后' : '待办',
        tone: seconds <= 3600 ? 'accent' : 'muted',
        railText: `${entry.plan.title} · ${entry.startTime}`
      }
    }

    let hero: HeroInfo | null = null
    let heroKind: 'plan' | 'upcoming' | 'countdown' | 'course' | null = null
    const countdownStartMs = countdown ? localDayStartMs(countdown.target) : NaN
    const upcomingBeforeCountdown =
      upcoming !== null &&
      (countdown === null || !Number.isFinite(countdownStartMs) || upcoming.targetMs < countdownStartMs)

    if (planRow) {
      hero = heroFromRow(planRow)
      heroKind = 'plan'
    } else if (upcomingBeforeCountdown && upcoming) {
      hero = heroFromUpcoming(upcoming)
      heroKind = 'upcoming'
    } else if (countdown) {
      heroKind = 'countdown'
      const remain = countdown.remain
      const valueText = remain <= 0 ? '今天' : String(remain)
      const tier = resolveCountdownTier(remain, countdown.kind)
      hero = {
        eyebrow: '倒计日',
        title: countdown.day.name,
        lead: remain <= 0 ? '' : '还有',
        value: valueText,
        unit: remain <= 0 ? '' : '天',
        meta: `目标日 ${countdown.target}`,
        badge: countdown.kind === 'event' ? '日子' : countdownTierLabel(tier),
        // V5.7：只有任务在 3 天内（紧急）用红色；日子一律 muted（蓝灰），不红不黄
        tone: countdown.kind === 'event' ? 'muted' : tier === 'urgent' ? 'danger' : 'accent',
        ticking: false,
        railText: remain <= 0 ? `${countdown.day.name} · 今天` : `${countdown.day.name} · 还有 ${remain} 天`
      }
    } else if (upcoming) {
      hero = heroFromUpcoming(upcoming)
      heroKind = 'upcoming'
    } else if (courseRow) {
      hero = heroFromRow(courseRow)
      heroKind = 'course'
    }

    const nextClass =
      sections.schedule && courseRow && heroKind !== 'course'
        ? {
            title: courseRow.row.title,
            timeRange: `${courseRow.row.startTime} - ${courseRow.row.endTime}`,
            location: courseRow.row.location ?? '',
            inProgress: !courseRow.startsFuture
          }
        : null

    // 目标日模块：主区已经是倒计日时不再重复
    const epoch = sections.countdown && countdown && heroKind !== 'countdown' ? countdown : null

    return { hero, heroKind, nextClass, epoch }
  }, [plans, courses, days, term, holiday, prefs, today, nowMs, sections.countdown, sections.schedule])

  const focusStarted = focusLeft < focusTotalSec || focusActive
  const focusComplete = focusLeft <= 0 && !focusActive
  const focusPct = focusPercent(focusTotalSec - focusLeft, focusTotalSec)
  const focusLabel = focusActive ? '专注中' : focusComplete ? '已完成' : focusStarted ? '已暂停' : '专注'

  const toggleFocus = useCallback((): void => {
    if (focusActive) {
      setFocusActive(false)
      return
    }
    if (focusLeft <= 0) setFocusLeft(focusTotalSec)
    setFocusActive(true)
  }, [focusActive, focusLeft, focusTotalSec])

  const resetFocus = useCallback((): void => {
    const { total, left } = focusRef.current
    const elapsed = total - left
    if (left > 0 && elapsed > 0) void focusAdd(elapsed).catch(() => undefined)
    setFocusActive(false)
    setFocusLeft(total)
  }, [])

  const pickDuration = useCallback(
    (mins: number): void => {
      if (focusStarted) return
      setFocusMinutes(mins)
      setFocusTotalSec(mins * 60)
      setFocusLeft(mins * 60)
      setDurationOpen(false)
      // 落盘（widgetFocusMinutes 由 uiPrefs 规范化）：下次打开挂件/应用仍沿用所选时长
      void uiSetPrefs({ widgetFocusMinutes: mins }).catch(() => undefined)
    },
    [focusStarted]
  )

  const openQuick = useCallback((): void => {
    setDurationOpen(false)
    const slot = nextQuickSlot(Date.now())
    setQuick({
      typeKey: 'plan',
      title: '',
      date: slot.date,
      time: slot.time,
      error: '',
      saving: false
    })
  }, [])

  const submitQuick = useCallback(async (): Promise<void> => {
    if (!quick || quick.saving) return
    const title = quick.title.trim()
    if (!title) {
      setQuick((p) => (p ? { ...p, error: '先写一个标题' } : p))
      return
    }
    if (!isValidDateStr(quick.date)) {
      setQuick((p) => (p ? { ...p, error: '日期格式应为 YYYY-MM-DD' } : p))
      return
    }
    if (quick.typeKey !== 'day' && !isValidHM(quick.time)) {
      setQuick((p) => (p ? { ...p, error: '时间格式应为 HH:mm' } : p))
      return
    }
    setQuick((p) => (p ? { ...p, saving: true, error: '' } : p))
    try {
      if (quick.typeKey === 'day') {
        await daysCreate({ name: title, date: quick.date, repeatYearly: false })
      } else {
        const meta = QUICK_ADD_TYPES.find((t) => t.key === quick.typeKey)
        const start = quick.time
        const endTotal = (Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) + 60) % 1440
        const end = `${String(Math.floor(endTotal / 60)).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`
        await planCreate({
          title,
          type: meta?.entryType ?? 'custom',
          repeat: 'once',
          specificDate: quick.date,
          startTime: start,
          endTime: end,
          location: '',
          source: 'manual',
          remind: { enabled: false, advanceMinutes: 10 }
        })
      }
      setQuick(null)
      void load()
    } catch (err) {
      setQuick((p) => (p ? { ...p, saving: false, error: err instanceof Error ? err.message : String(err) } : p))
    }
  }, [quick, load])

  const collapseCard = useCallback((): void => {
    setCollapsed(true)
    void widgetSetCollapsed(true).catch(() => undefined)
  }, [])

  const expandCard = useCallback((): void => {
    setCollapsed(false)
    void widgetSetCollapsed(false).catch(() => undefined)
  }, [])

  if (!prefs) return null

  // ===== rail：贴边窄条 =====
  if (isRail) {
    const focusRail = focusStarted && (focusActive || focusLeft < focusTotalSec) ? `专注 ${formatCountdown(focusLeft)}` : null
    const railText = focusRail ?? derived.hero?.railText ?? '今天没有安排'
    return (
      <div
        className={`w53-rail w53-rail--${side}${isDark ? ' is-dark' : ''}`}
        style={rootStyle}
        role="button"
        tabIndex={0}
        aria-label={`展开挂件：${railText}`}
        onPointerDown={(e) => startPointerDrag(e, true)}
        onPointerMove={movePointerDrag}
        onPointerUp={endPointerDrag}
        onPointerCancel={endPointerDrag}
        onPointerLeave={() => {
          if (dragRef.current && !dragRef.current.dragging) dragRef.current = null
        }}
        onFocus={() => {
          holdRef.current = true
          void widgetAutoFit(undefined, true).catch(() => undefined)
        }}
        onBlur={() => {
          holdRef.current = false
          void widgetAutoFit(undefined, false).catch(() => undefined)
        }}
      >
        <span className="w53-rail-bookmark" aria-hidden="true" />
        <span className="w53-rail-dot" aria-hidden="true" />
        <span className="w53-rail-text">{railText}</span>
      </div>
    )
  }

  // 预先保留两态布局，只有当前状态参与交互和窗口贴合。
  const collapsedCard = (() => {
    const hero = derived.hero
    const colStart = derived.nextClass ? derived.nextClass.timeRange.split(' - ')[0] : null
    const colFocusAria = focusActive
      ? '暂停专注'
      : focusComplete
        ? '再来一轮专注'
        : focusStarted
          ? '继续专注'
          : '开始专注'
    const colRing = focusStarted ? (
      <span className="w53-col-ring">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle className="w53-ring-track" cx="12" cy="12" r="9" />
          <circle
            className="w53-ring-value"
            cx="12"
            cy="12"
            r="9"
            strokeDasharray={2 * Math.PI * 9}
            strokeDashoffset={2 * Math.PI * 9 * (1 - focusPct / 100)}
          />
        </svg>
        <span className="w53-col-ring-icon">
          {focusActive ? (
            <PauseIcon />
          ) : focusComplete ? (
            <Icon>
              <path d="m4.6 9.2 2.8 2.8 6-6" />
            </Icon>
          ) : (
            <PlayIcon />
          )}
        </span>
      </span>
    ) : (
      <span className="w53-col-ring is-idle">
        <span className="w53-col-ring-icon">
          <PlayIcon />
        </span>
      </span>
    )
    return (
      <div
        ref={collapsed ? rootRef : null}
        className={`w53 w53-collapsed${isDark ? ' is-dark' : ''}`}
        style={rootStyle}
        inert={!collapsed}
        data-widget-inactive={collapsed ? undefined : ''}
      >
        <span className="w53-bookmark" aria-hidden="true" />
        <div className="w53-col-top">
          <div className="w53-col-label">{hero?.eyebrow ?? '今日'}</div>
          <div className="w53-col-title">{hero?.title ?? '今天没有安排，慢慢来也很好'}</div>
          <button type="button" className="w53-col-expand" aria-label="展开挂件" onClick={expandCard}>
            <Icon>
              <path d="M4.5 6.7 9 11.2l4.5-4.5" />
            </Icon>
          </button>
        </div>
        <div className="w53-col-bottom">
          {hero ? (
            <div className="w53-col-count">
              {hero.lead ? <span>{hero.lead}</span> : null}
              <strong>{hero.value}</strong>
              {hero.unit ? <span>{hero.unit}</span> : null}
            </div>
          ) : (
            <span className="w53-col-muted">留一点空白</span>
          )}
          <div className="w53-col-chips">
            {colStart ? (
              <span className="w53-chip">
                <ClockIcon />
                {colStart}
              </span>
            ) : derived.epoch ? (
              <span className="w53-chip">{derived.epoch.remain <= 0 ? '今天' : `${derived.epoch.remain} 天`}</span>
            ) : null}
            {sections.focus ? (
              <button
                type="button"
                className="w53-col-focus"
                aria-label={colFocusAria}
                title={colFocusAria}
                onClick={toggleFocus}
              >
                {colRing}
                <span className="w53-col-focus-time">
                  {focusStarted ? formatCountdown(focusLeft) : `${focusMinutes} 分钟`}
                </span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    )
  })()

  // ===== 展开态 =====
  const hero = derived.hero
  const heroIsTick = hero?.ticking === true
  const expandedCard = (
    <div
      ref={collapsed ? null : rootRef}
      className={`w53${isDark ? ' is-dark' : ''}`}
      style={rootStyle}
      inert={collapsed}
      data-widget-inactive={collapsed ? '' : undefined}
    >
      <div
        className="w53-card"
        onPointerDown={(e) => startPointerDrag(e, false)}
        onPointerMove={movePointerDrag}
        onPointerUp={endPointerDrag}
        onPointerCancel={endPointerDrag}
        onPointerLeave={() => {
          if (dragRef.current && !dragRef.current.dragging) dragRef.current = null
        }}
      >
        <span className="w53-bookmark" aria-hidden="true" />
        <div className="w53-top">
          <div className="w53-date">
            <span className="w53-today-dot" aria-hidden="true" />
            {formatDateLabel(nowMs)}
            <span className="w53-clock">{formatClock(nowMs)}</span>
          </div>
          <div className="w53-top-actions">
            <button type="button" className="w53-icon-btn" aria-label="打开设置" title="打开设置" onClick={() => void widgetOpenSettings('settings', 'widget').catch(() => undefined)}>
              <Icon>
                <circle cx="9" cy="9" r="2.3" />
                <path d="M9 2.8v1.5M9 13.7v1.5M2.8 9h1.5M13.7 9h1.5M4.6 4.6l1.1 1.1M12.3 12.3l1.1 1.1M13.4 4.6l-1.1 1.1M5.7 12.3l-1.1 1.1" />
              </Icon>
            </button>
            <button type="button" className="w53-icon-btn" aria-label="收起挂件" title="收起挂件" onClick={collapseCard}>
              <Icon>
                <path d="M4.2 10.8 9 6.2l4.8 4.6" />
              </Icon>
            </button>
          </div>
        </div>

        {quick ? (
          <div className="w53-quick" onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setQuick(null)
            }
          }}>
            <div className="w53-quick-head">
              <span>快捷添加</span>
              <button type="button" className="w53-quick-close" aria-label="关闭快捷添加" onClick={() => setQuick(null)}>
                ×
              </button>
            </div>
            <div className="w53-quick-types" role="tablist" aria-label="添加类型">
              {QUICK_ADD_TYPES.filter((t) => t.key === 'plan' || t.key === 'exam' || t.key === 'course' || t.key === 'day').map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={quick.typeKey === t.key}
                  className={`w53-chip-btn${quick.typeKey === t.key ? ' is-selected' : ''}`}
                  onClick={() => setQuick((p) => (p ? { ...p, typeKey: t.key as QuickTypeKey, error: '' } : p))}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <label className="w53-field">
              <span>标题</span>
              <input
                ref={quickTitleRef}
                className="w53-input"
                value={quick.title}
                maxLength={40}
                placeholder={quick.typeKey === 'exam' ? '例如：期末考试' : quick.typeKey === 'day' ? '例如：目标日' : '想做什么？'}
                onChange={(e) => setQuick((p) => (p ? { ...p, title: e.target.value, error: '' } : p))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submitQuick()
                }}
              />
            </label>
            <div className="w53-field-row">
              <div className="w53-field">
                <span>日期</span>
                <WheelPickerField
                  mode="date"
                  value={quick.date}
                  onChange={(v) => setQuick((p) => (p ? { ...p, date: v, error: '' } : p))}
                  ariaLabel="选择日期"
                  bare
                />
              </div>
              {quick.typeKey !== 'day' ? (
                <div className="w53-field">
                  <span>时间</span>
                  <WheelPickerField
                    mode="time"
                    value={quick.time}
                    onChange={(v) => setQuick((p) => (p ? { ...p, time: v, error: '' } : p))}
                    ariaLabel="选择时间"
                    bare
                  />
                </div>
              ) : null}
            </div>
            {quick.error ? <div className="w53-quick-error" role="alert">{quick.error}</div> : null}
            <div className="w53-quick-foot">
              <button type="button" className="w53-btn w53-btn--ghost" onClick={() => setQuick(null)}>
                取消
              </button>
              <button type="button" className="w53-btn w53-btn--primary" disabled={quick.saving} onClick={() => void submitQuick()}>
                {quick.saving ? '保存中…' : '添加'}
              </button>
            </div>
          </div>
        ) : (
          <>
            {hero ? (
              <section className={`w53-hero${hero.tone === 'accent' ? ' is-accent' : ''}`} aria-label={hero.eyebrow}>
                <div className="w53-hero-top">
                  <span className="w53-eyebrow">{hero.eyebrow}</span>
                  <span className={`w53-badge${hero.tone === 'muted' ? ' is-muted' : ''}${hero.tone === 'danger' ? ' is-danger' : ''}`}>
                    {hero.badge}
                  </span>
                </div>
                <h2 className="w53-hero-title">{hero.title}</h2>
                <div className={`w53-hero-count${hero.tone === 'accent' ? ' is-accent' : ''}${hero.tone === 'danger' ? ' is-danger' : ''}`}>
                  {hero.lead ? <span className="w53-count-lead">{hero.lead}</span> : null}
                  <span className={`w53-count-num${heroIsTick ? ' is-ticking' : ''}`}>{hero.value}</span>
                  {hero.unit ? <span className="w53-count-unit">{hero.unit}</span> : null}
                </div>
                <div className="w53-hero-meta">
                  <ClockIcon />
                  <span>{hero.meta}</span>
                </div>
              </section>
            ) : (
              <section className="w53-hero w53-hero--empty" aria-label="今日空态">
                <div className="w53-empty-mark" aria-hidden="true">
                  <Icon>
                    <path d="m4.6 9.2 2.8 2.8 6-6" />
                  </Icon>
                </div>
                <h2 className="w53-empty-title">今天没有安排</h2>
                <p className="w53-empty-copy">慢慢来，也很好。可以先列一件想做的事。</p>
              </section>
            )}

            {derived.nextClass ? (
              <>
                <div className="w53-rule" aria-hidden="true" />
                <div className="w53-next-class">
                  <span className="w53-class-mark" aria-hidden="true">
                    <BookIcon />
                  </span>
                  <div className="w53-class-copy">
                    <div className="w53-class-label">{derived.nextClass.inProgress ? '正在上课' : '下一节'}</div>
                    <div className="w53-class-line">
                      <span className="w53-class-name">{derived.nextClass.title}</span>
                      <span className="w53-class-time">{derived.nextClass.timeRange}</span>
                      {derived.nextClass.location ? <span className="w53-class-place">· {derived.nextClass.location}</span> : null}
                    </div>
                  </div>
                </div>
              </>
            ) : null}

            {sections.focus || sections.countdown ? (
              <>
                <div className="w53-rule" aria-hidden="true" />
                <div className={`w53-modules${!derived.epoch ? ' is-single' : ''}`}>
                  {sections.focus ? (
                    <div className="w53-focus">
                      <button
                        type="button"
                        className={`w53-ring${!focusStarted ? ' is-idle' : ''}`}
                        aria-label={focusActive ? '暂停专注' : focusComplete ? '再来一轮专注' : focusStarted ? '继续专注' : '开始专注'}
                        title={focusActive ? '暂停专注' : focusStarted ? '继续专注' : '开始专注'}
                        onClick={toggleFocus}
                      >
                        {focusStarted ? (
                          <svg viewBox="0 0 34 34" aria-hidden="true">
                            <circle className="w53-ring-track" cx="17" cy="17" r={RING_RADIUS} />
                            <circle
                              className="w53-ring-value"
                              cx="17"
                              cy="17"
                              r={RING_RADIUS}
                              strokeDasharray={RING_CIRCUM}
                              strokeDashoffset={RING_CIRCUM * (1 - focusPct / 100)}
                            />
                          </svg>
                        ) : null}
                        <span className="w53-ring-icon">
                          {focusActive ? <PauseIcon /> : focusComplete ? <Icon><path d="m4.6 9.2 2.8 2.8 6-6" /></Icon> : <PlayIcon />}
                        </span>
                      </button>
                      <div className="w53-focus-copy">
                        <div className="w53-module-label">{focusLabel}</div>
                        {focusStarted ? (
                          <div className="w53-focus-value">
                            <span>{formatCountdown(focusLeft)}</span>
                            <span className="w53-focus-total">/ {formatCountdown(focusTotalSec)}</span>
                            {focusLeft > 0 ? (
                              <button type="button" className="w53-focus-reset" aria-label="重置专注" title="重置专注" onClick={resetFocus}>
                                <Icon>
                                  <path d="M4.2 9a4.8 4.8 0 1 0 1.4-3.4M4.2 3.8v2.8h2.8" />
                                </Icon>
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="w53-focus-value w53-focus-value--btn"
                            aria-expanded={durationOpen}
                            aria-label="选择专注时长"
                            onClick={() => setDurationOpen((v) => !v)}
                          >
                            <span>{focusMinutes} 分钟</span>
                            <span className="w53-focus-hint">· 点按开始</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ) : null}
                  {derived.epoch ? (
                    <div className="w53-epoch">
                      <div className="w53-module-label">{derived.epoch.day.name}</div>
                      {derived.epoch.remain <= 0 ? (
                        <div className="w53-epoch-count">
                          <span className="w53-epoch-today">今天</span>
                        </div>
                      ) : (
                        <div className="w53-epoch-count">
                          <span>还有</span>
                          <strong>{derived.epoch.remain}</strong>
                          <span className="w53-epoch-unit">天</span>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
                {durationOpen && sections.focus && !focusStarted ? (
                  <div className="w53-dur-pop" role="dialog" aria-label="专注时长">
                    {focusDurationOptions().map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`w53-chip-btn${m === focusMinutes ? ' is-selected' : ''}`}
                        onClick={() => pickDuration(m)}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        )}

        {!quick ? (
          <>
            <div className="w53-motto-rule" aria-hidden="true" />
            <div className="w53-motto">为了没有泪水的明天</div>
            <div className="w53-foot">
              <button type="button" className="w53-foot-btn" onClick={openQuick}>
                <Icon>
                  <path d="M9 3.8v10.4M3.8 9h10.4" />
                </Icon>
                快捷添加
              </button>
              <button type="button" className="w53-foot-btn w53-foot-btn--main" onClick={() => void widgetOpenSettings('main').catch(() => undefined)}>
                <PinIcon />
                主界面
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
  return <>{collapsedCard}{expandedCard}</>
}

applyUiPrefs(null)
const el = document.getElementById('app')
if (el) createRoot(el).render(<App />)
