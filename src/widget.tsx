/**
 * 桌面挂件渲染层（V4.1 阶段 2~4）
 *
 * 与阶段 1 的区别：阶段 1 只有一个色块验证透明可行性；本文件是完整的四模块业务 UI
 * （下一节 / 倒计日 / 专注计时 / 底栏）+ 四种状态（折叠 / 计时中 / 快捷添加 / 空态）。
 *
 * ★ 视觉基准：悬浮窗UI视觉稿_study-planner.html，数值逐项照抄，不自行发挥。
 *   样式在 src/widget.css；本文件只负责结构与数据。
 *
 * ★ 派生计算全部复用 src/lib/ 纯函数（见 src/lib/widgetData.ts），本文件不重写任何业务逻辑：
 *   todayScheduleRows / currentTermWeek / buildCountdownItems / hmDiff / hmToMinutes。
 *
 * 两个必须守住的约定：
 * 1. 根容器挂 `.v3-widget`（src/theme/v3.css:221-223 的既有契约，消费 `--widget-alpha`）。
 * 2. `--widget-alpha` 由本页面自己注入 —— 挂件是独立 BrowserWindow + 独立文档，
 *    拿不到主界面的注入，复用同一个 applyUiPrefs() 自己写一遍（阶段 1 已验证可行）。
 */
import './theme/tokens.css'
import './theme/v3.css'
import './widget.css'
// Apple 适配层（最后加载）：挂件独立文档拿不到主窗口的 apple.css，
// 深浅色令牌 + Liquid Glass 由这一份独立覆盖；只改颜色，不碰被 QA 锁定的几何。
import './theme/apple-widget.css'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { applyAppearance, applyUiPrefs } from './theme/uiPrefs'
// V4.26：首帧折叠态取自 query（主进程建窗时传），消除「首帧展开态误报」竞态
import { parseInitialCollapsed } from './lib/widgetBounds'
import {
  applyBrandTheme,
  DEFAULT_RESOLVED_BRAND
} from './theme/brand'
import {
  courseList,
  daysList,
  holidayGet,
  onWidgetRefresh,
  onUniUpdated,
  planCreate,
  planList,
  termGet,
  uiGetPrefs,
  uiSetPrefs,
  uniToday,
  widgetAutoFit,
  widgetOpenSettings,
  widgetSetCollapsed,
  widgetSetInputMode,
  daysCreate,
  focusAdd
} from './ipc'
import { nowHM, todayStr, isValidHM, isValidDateStr } from './lib/dateUtils'
import {
  FOCUS_MINUTES_DEFAULT,
  focusDurationOptions,
  focusPercent,
  formatCountdown,
  pickCollapsedSource,
  pickCountdown,
  pickNextClass,
  snapFocusMinutes,
  QUICK_ADD_TYPES,
  widgetTermWeekText,
  type WidgetNextClass
} from './lib/widgetData'
import { switchExitDelay } from './lib/widgetTransition'
import type { CountdownItem } from './lib/countdownUrgency'
import type { WidgetSections } from './types'

/**
 * 轮盘几何 —— **常驻三行式（V4.3.3）**。
 *
 * ★★★ 为什么从「浮层迷你」改成「常驻三行」━━━━━━━━━━━━━━━━━━━━━━━━━
 *   上一版（V4.3.2）用position:absolute 浮层盖住数字，容器高度恒为 28px，
 *   探针量到 .tm 的**元素盒**两态完全相同，于是判定「位置不变」。
 *   ★★ 但那是**量错了对象** —— 用户看到的是文字**墨迹**，不是元素盒：
 *     浮层盖住「25:00」并显示「25」，内容本身被替换，观感上位置必然变。
 *   「点开 → 收起」这组状态本身就与「位置不变」互相矛盾：
 *   要么一直是轮盘（常驻），要么一直是数字（不点）。用户选了前者。
 *   教训：验证「可见内容位置」必须量墨迹盒（Range.measureText），
 *        元素盒不动 ≠ 用户看到的东西不动。
 *
 * ★ band 停留位必须与 CSS 的 `.wg-wheel-band { top }` 一致 ━━━━━━━━━━━━━
 *   这里是 (VIS_H - ROW_H)/2 = 22，CSS 里是手写值 22px —— 同一事实的两份字面量。
 */
const WHEEL_ROW_H = 28
/**
 * ★★★ V4.4 常驻三行：可视高从 72 改为 **84 = WHEEL_ROW_H * 3** ━━━━━━━━━━━━━
 *   72px 是**装不下三行**的：行高写死 28px，三行需要 84px，差 12px。
 *   离屏探针实测（真实挂件窗口，Range 量文字墨迹盒而非元素盒）：
 *     上邻行 "20" 墨迹 −5 → 21px  → **顶部被窗口裁掉 5px**
 *     下邻行 "30" 墨迹 51 → 77px  → **底部被窗口裁掉 5px**
 *   表现为「20」「30」各缺一头，看着像渲染出错而不是「还有更多档位」。
 *
 *   ★ 为什么不能靠调阈值绕开 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *     隔离带（40px）必须完整落在渐隐的透明区里，否则带沿被削；
 *     而渐隐要用不透明段盖住邻行的切口（0–21px / 51–72px），
 *     两者在 72px 高度下**数学上互斥** —— 不存在既保住色带又盖住切口的阈值。
 *     只有把可视高提到「装得下三行」两个条件才同时成立。
 *
 *   ★ 高度代价：72 → 84（+12px）。窗口 contentH 原本 490 = WIDGET_MAX_H(490)，零余量。
 *     按 widget.css 末尾 V4.3.3 段的预留指引（「先从这里继续回收」）从
 *     `.wg-ft` 的上下padding 各 6px 回收，详见该文件的 V4.4 段。
 */
const WHEEL_VIS_H = 84
/**
 * band/选中行的停留位 = (84-28)/2 = 28。
 * ★ 不再写死像素 —— CSS 的 `.wg-wheel-band` 用的是 `top:50% + translateY(-50%)`
 *   （相对选中行自身），本值只用于 list 的 translateY，两者同源于 WHEEL_VIS_H。
 */
const WHEEL_VIS_TOP = (WHEEL_VIS_H - WHEEL_ROW_H) / 2

/**
 * 专注时长滚轮选择器（V4.3：迷你态，直接嵌在专注模块里）。
 *
 * 三种交互都能选中：鼠标滚轮（一格一行）、按住上下拖、直接点某一行。
 *
 * ★★ `-webkit-app-region: no-drag` 必须在 CSS 里显式声明（见 .wg-wheel）━━━━━━━━
 *    本组件所在的窗口是无边框的，可拖动区域靠 drag 声明而来；
 *    轮盘若继承了 drag，按住拖动时拖动的是**整个窗口**而不是滚数值
 *    （表现：数值纹丝不动、挂件跟着鼠标跑）。这是同一冲突在 expanded 态的第三处。
 *
 * ★ 不再有 `mini` 开关 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   原设计有「整屏弹层」与「迷你嵌入」两种形态，V4.3 删掉了整屏版（用户决策），
 *   只剩迷你一种 —— 留一个恒为 true 的 prop 就是死抽象，不如直接把尺寸写死在常量里。
 */
function FocusWheel(props: {
  values: number[]
  index: number
  onIndexChange: (index: number) => void
  /** 点轮盘外部（空白处）时确认并落盘。V4.3.3 常驻态的落盘时机之一。 */
  onCommit?: () => void
}): JSX.Element {
  const { values, index, onIndexChange, onCommit } = props
  const [dragging, setDragging] = useState(false)
  /** 拖拽起点：按下那一刻的鼠标 Y 与选中下标，拖动过程中按位移换算增量 */
  const dragRef = useRef<{ startY: number; startIdx: number } | null>(null)
  /** 轮盘容器（滚轮事件的挂载点：必须含 .wg-wheel 本体，滚到边缘也仍有事件） */
  const wrapRef = useRef<HTMLDivElement | null>(null)
  /** onCommit 的 ref 镜像：mousedown 的全局监听只挂一次，不能闭包旧值 */
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  /**
   * ★★ 点空白处确认（V4.3.3）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   *   监听 window 的 mousedown 而不是给外层加 onClick：
   *   - 监听 window 能覆盖「点在挂件的其他模块上」，符合「点空白处」的直觉；
   *   - mousedown 比 click 早，能在本次按下里就判定「点在轮盘外」，
   *     避免 click 阶段的冒泡顺序把结果搞反。
   *   判据用 `el.contains(e.target)`：点在轮盘**内部**（含 band / 行）不算确认，
   *   否则用户想点某一行却先把草稿落了盘。
   */
  useEffect(() => {
    if (!onCommit) return
    const onDown = (e: MouseEvent): void => {
      const el = wrapRef.current
      // target 可能是 null（点在窗口外），contains 直接返回 false → 视作空白处
      if (el && e.target instanceof Node && el.contains(e.target)) return
      commitRef.current?.()
    }
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('mousedown', onDown)
    }
  }, [onCommit])
  /**
   * 最新选中下标的镜像 —— 高频事件的取值必须走这里。
   *
   * ★★ 为什么不能直接读闭包里的 index ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   *    滚轮事件可以**在同一帧内同步到达多个**（用户快速连续滚），而 React 的
   *    setState 是异步批处理的：effect 要等下一次渲染才重挂载监听器。于是第 2、3 个
   *    wheel 事件命中的仍是**挂着旧 index 的那个闭包**，三次都算出同一个
   *    clamp(index + 1)，结果只前进一格 —— 用户滚三下只动一格。
   *    用 ref 读最新值并在处理器里同步写回，才等价于 function updater 的效果。
   */
  const idxRef = useRef(index)
  idxRef.current = index

  const clamp = useCallback(
    (i: number): number => Math.max(0, Math.min(values.length - 1, i)),
    [values.length]
  )

  // 滚轮：React 的 onWheel 是 passive（无法 preventDefault，且窗口内容会跟着滚），
  // 故用原生 addEventListener(..., { passive: false }) 挂载。
  // ★ 依赖数组刻意**不含 index**：监听器只挂一次，取值一律走 idxRef，见上方说明。
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const dir = e.deltaY > 0 ? 1 : -1
      const next = clamp(idxRef.current + dir)
      idxRef.current = next
      onIndexChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [clamp, onIndexChange])

  // 拖拽：监听 window 而非容器 —— 鼠标移出轮盘范围仍要继续滚
  useEffect(() => {
    if (!dragging) return
    const onMove = (e: MouseEvent): void => {
      const st = dragRef.current
      if (!st) return
      onIndexChange(clamp(st.startIdx + Math.round((st.startY - e.clientY) / WHEEL_ROW_H)))
    }
    const onUp = (): void => {
      setDragging(false)
      dragRef.current = null
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging, clamp, onIndexChange])

  return (
    <div
      className={`wg-wheel${dragging ? ' dragging' : ''}`}
      ref={wrapRef}
      onMouseDown={(e) => {
        dragRef.current = { startY: e.clientY, startIdx: index }
        setDragging(true)
        // 阻止默认选中行为，否则拖到一定距离会变成框选文本
        e.preventDefault()
      }}
    >
      <div
        className={`wg-wheel-list${dragging ? ' dragging' : ''}`}
        style={{ transform: `translateY(${WHEEL_VIS_TOP - index * WHEEL_ROW_H}px)` }}
      >
        {values.map((v, i) => (
          <div
            key={v}
            className={`wg-wheel-row${i === index ? ' sel' : ''}`}
            onClick={() => onIndexChange(i)}
          >
            {/* 隔离带作为**选中行自己的子元素**，而不是 list 的独立 sibling ━━
                三轮失败教训（均为离屏探针实测，不是推理）：
                  ① 作为 list 的 sibling → list 的 transform 创建层叠上下文，
                     band 压不住 sel 行的 z-index:3（hitTest="wg-wheel-band"，
                     蓝条把自己的数字盖住，截图表现为「空蓝条」）。
                  ② 作为 list 的 sibling 但 top:0 → band 永远落在 list 内容第 0 行，
                     而选中行是第 `index` 行（25 分钟 = index 4），
                     实测 bandVsSelTop = -107px，band 飞到列表上方。
                  ③ 作为 .sel 的子元素、铺满整行（left:0;right:0）→ band 成了行内
                     最宽的盒子，**把同行的数字一起盖住**（截图仍是空蓝条）。
                  ④ 修正（本版）：band 保持铺满整行形成完整色带，
                     数字用 <b> 包裹并以 z-index:1 浮在 band 之上。
                   —— band 既隔离上下邻行，又不遮挡自身数字。 */}
            {i === index ? <span className="wg-wheel-band" /> : null}
            <b className="wg-wheel-num">{v}</b>
          </div>
        ))}
      </div>
      <div className="wg-wheel-fade" />
    </div>
  )
}

/** 拉取到的全部数据 */
interface WidgetData {
  next: WidgetNextClass | null
  countdown: CountdownItem | null
  weekText: string
  sections: WidgetSections
  loading: boolean
  /** 专注中时，倒计日模块降为次要（稿子 :457） */
  focusRunning: boolean
}

const DEFAULT_SECTIONS: WidgetSections = { schedule: true, countdown: true, focus: true }

/** 快捷添加的表单态 */
interface QuickAddForm {
  open: boolean
  title: string
  typeKey: (typeof QUICK_ADD_TYPES)[number]['key']
  date: string
  time: string
  error: string
}

function App(): JSX.Element {
  const [data, setData] = useState<WidgetData>({
    next: null,
    countdown: null,
    weekText: '',
    sections: DEFAULT_SECTIONS,
    loading: true,
    focusRunning: false
  })
  /**
   * ★★ V4.26：首帧折叠态必须**同步**取自建窗时主进程传来的 query ━━━━━━━━━━━━
   *   原来是 `useState(false)`，真实偏好要等下面 load() 的异步 Promise.all
   *   回来才 setCollapsed(prefs.widgetCollapsed)；而高度 effect 是挂载即同步
   *   report() 的 —— 于是「磁盘说折叠、首帧却是展开态」的窗口期会先上报一次
   *   展开态高度（约 440），主进程折叠分支把它当成折叠内容高把窗口撑高，
   *   等数据到位切回折叠态再报 94 时又缩不回来 → 实机「窗口卡在高高度、
   *   内容只有顶部折叠态、下方大片空白」（V4.26 修复的正是这个）。
   *   ⚠️ typeof location 守卫：单测跑在 node 环境，没有 location。
   */
  const [collapsed, setCollapsed] = useState(() =>
    parseInitialCollapsed(typeof location === 'undefined' ? null : location.search)
  )
  /**
   * V4.24 过渡相位：非 null 表示「正在退场，目标态是它」。
   * 只活在旧树上 —— 计时器到点即清空并翻转 collapsed，
   * 新树改挂 wg-enter-* 入场 class（见 toggleCollapsed 与 widget.css）。
   */
  const [exiting, setExiting] = useState<'collapsed' | 'expanded' | null>(null)
  const [alpha, setAlpha] = useState(0.92)
  const [quick, setQuick] = useState<QuickAddForm>({
    open: false,
    title: '',
    typeKey: 'plan',
    date: '',
    time: '',
    error: ''
  })

  // 专注计时：时长本体持久化（ui-prefs.json 的 widgetFocusMinutes），
  // 剩余秒数是本地状态 —— 挂件关掉再开不要求续着走（规格第4 节「不需要持久化」）。
  const [focusMinutes, setFocusMinutes] = useState(FOCUS_MINUTES_DEFAULT)
  const [focusLeft, setFocusLeft] = useState(FOCUS_MINUTES_DEFAULT * 60)
  const [focusActive, setFocusActive] = useState(false)
  /**
   * 时长选择态（V4.3）：**就地替换**倒计时数字的那一行，不再整屏弹出。
   * 空闲 → 点数字 → 轮盘；轮盘 → 点进度环 → 落盘并收回。
   */
  /**
   * ★ V4.3.3：picking 语义从「选择态开着」改为「**有未落盘的改动**」。
   *   轮盘常驻，没有「进入/退出选择态」；它现在只用来决定进度环是否显示 ✓。
   *   仍然保留 state 而非纯派生（commitPicking 需要显式清零来退出草稿态）。
   */
  const [picking, setPicking] = useState(false)
  /** 轮盘里正在预览的分钟数（点进度环收回时才落盘） */
  const [pickingMinutes, setPickingMinutes] = useState(FOCUS_MINUTES_DEFAULT)
  const inputRef = useRef<HTMLInputElement | null>(null)
  /** 根容器：用于实测内容自然高度（N1） */
  const rootRef = useRef<HTMLDivElement | null>(null)
  /**
   * V4.24 折叠/展开过渡的退场计时器句柄。
   * 非 null = 退场动画播放中（此时旧树仍挂载、窗口仍是旧高度）。
   * 兼作「过渡中」判据：再次点击时清掉它立即切目标（打断语义）。
   */
  const switchTimerRef = useRef<number | null>(null)
  /**
   * quick.open 的镜像（供过渡计时器读最新值）。
   * 退场的 120ms 里用户可能改点「快捷添加」—— 到点时若它已打开，
   * 放弃这次折叠，避免把刚弹出的草稿态吞掉（toggleCollapsed 内判据）。
   */
  const quickOpenRef = useRef(quick.open)
  useEffect(() => {
    quickOpenRef.current = quick.open
  }, [quick.open])
  /** 卸载时收掉过渡计时器：窗口关闭不该再触发一次 setState / IPC */
  useEffect(
    () => () => {
      if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current)
    },
    []
  )

  /** 本轮专注的总秒数 —— 由用户选定的分钟数换算，不再是硬编码 25 分钟 */
  const focusTotalSec = focusMinutes * 60

  // ★ V4.16：专注 session 落盘（2026-10-18 定稿语义）
  //   一次 session = 点「开始专注」→ 自然走完或点「重置」。
  //   只在两个终点记录：① 重置（记已专注秒数，含暂停期间的累积）；
  //   ② 倒计时归零自然走完（记 focusTotalSec）。
  //   ⚠️ 「走完后再点重置」和「走完后再点继续」都不得重复记录 —— 前者靠
  //      focusLeft > 0 || focusActive 守卫，后者靠 focusPrevLeft > 0 判据。
  //   ⚠️ 改时长档位会冲掉当前进度且不记录（既有行为，见上方 effect）。
  //   ⚠️ 记录失败必须静默 catch：IPC 失败不能影响计时器。
  const focusPrevActive = useRef(false)
  const focusPrevLeft = useRef(focusTotalSec)
  useEffect(() => {
    const completed =
      focusPrevActive.current && !focusActive && focusPrevLeft.current > 0 && focusLeft === 0
    focusPrevActive.current = focusActive
    focusPrevLeft.current = focusLeft
    if (completed && focusTotalSec > 0) {
      void focusAdd(focusTotalSec).catch(() => {})
    }
  }, [focusActive, focusLeft, focusTotalSec])
  /** 轮盘全部可选值 [5,10,…,120]：纯派生且固定，故只算一次 */
  const wheelValues = useMemo(() => focusDurationOptions(), [])

  /**
   * 时长改变（用户在轮盘点了「确定」，或首帧读到持久化值）→ 计时归零、停止运行。
   *
   * ★ 依赖数组只放 focusMinutes 是关键：30 秒一次的数据刷新也会调 setFocusMinutes，
   *   但只要值没变（数字按值比较）本 effect 不触发，就不会把已经跑掉的进度冲回满格。
   */
  useEffect(() => {
    setFocusLeft(focusMinutes * 60)
    setFocusActive(false)
  }, [focusMinutes])

  /**
   * 拉取全部数据。派生全部走 src/lib/widgetData.ts（内含对既有纯函数的编排）。
   * 周次weeksRaw 只在这里现算，**绝不写回数据文件**（项目铁律）。
   */
  const load = useCallback(async (): Promise<void> => {
    try {
      const today = todayStr()
      const now = nowHM()
      // 并行拉取；任一失败不阻断整体渲染（挂件是「信息窗」，不该因一条通道挂掉而全白）
      const [prefs, plans, courses, days, term, holiday] = await Promise.all([
        uiGetPrefs(),
        planList(),
        courseList(),
        daysList(),
        termGet(),
        holidayGet()
      ])

      // --widget-alpha 注入（.v3-widget 消费）；顺带拿到用户勾选的模块
      applyUiPrefs(prefs)
      // 深浅色：挂件是独立文档，无法继承主窗口的 data-theme，须自己写一份
      applyAppearance(prefs)
      setAlpha(prefs.widgetAlpha / 100)
      setCollapsed(prefs.widgetCollapsed)
      // 老档没有 widgetFocusMinutes → undefined → snapFocusMinutes 补 25，不会算出 NaN:00
      setFocusMinutes(snapFocusMinutes(prefs.widgetFocusMinutes))

      const next = pickNextClass({
        plans,
        courses,
        days: [],
        term,
        holidayDays: holiday.days,
        courseAdvanceMinutes: prefs.courseAdvanceMinutes,
        today,
        nowHm: now
      })

      // ★★ V4.10：注入当前院校品牌色（用户实拍「倒计时颜色要和当前院校一致」）━━━━
      //   此前挂件是**唯一不换肤的窗口**：它是独立 BrowserWindow + 独立文档，
      //   拿不到主界面的 applyBrandTheme，而 widget.tsx 只调了 applyUiPrefs
      //   （那份只管--widget-alpha / --glass-* / fixed 模式色卡，不管 follow 院校）。
      //   后果：主界面跟着院校变，挂件恒定中性蓝 + 计时绿，两边不同色。
      //
      //   ★ 为什么单独 try/catch 而不是塞进上面的 Promise.all：
      //   Promise.all 任一失败会整体抛 → 走catch → 整个挂件空态（现有约定
      //   「挂件是信息窗，不该因一条通道挂掉而全白」）。院校色只影响观感，
      //   失败时退回 DEFAULT_RESOLVED_BRAND 即可，绝不能拖累数据。
      //   ★ 与 applyUiPrefs 的正交性（uiPrefs.ts 顶部的硬约束）：
      //     colorMode==='fixed' 时 applyUiPrefs 自己会调 applyBrandTheme(色卡) 接管品牌变量，
      //     此时若再注入院校色就**互相覆盖**。判据与 App.tsx:262 完全同源：
      //     fixed → 跳过院校注入（色卡优先）；follow → 注入院校色。
      //     顺序上本段在 applyUiPrefs(prefs) 之后，恰好是「fixed 先落、院校不抢」。
      try {
        if (prefs.colorMode !== 'fixed') {
          const t = await uniToday(today)
          applyBrandTheme(t?.brand ?? DEFAULT_RESOLVED_BRAND)
        }
        // fixed模式：applyUiPrefs(prefs) 已在上面写入色卡品牌，这里**什么都不做**。
        // 不显式回落是有意的 —— 一旦在这里写默认色就会把色卡顶掉（正是要避免的互相覆盖）。
      } catch {
        // 院校库待录入 / 通道异常：显式落默认品牌色，不沿用上一帧的院校色
        applyBrandTheme(DEFAULT_RESOLVED_BRAND)
      }

      setData({
        next,
        countdown: pickCountdown(days, today),
        weekText: widgetTermWeekText(term, today),
        sections: prefs.widgetSections ?? DEFAULT_SECTIONS,
        loading: false,
        focusRunning: false
      })
    } catch (err) {
      // 拉取失败：保持空态，不弹错（挂件常驻在桌面上，弹错会打扰）
      console.error('[widget] load failed:', err instanceof Error ? err.message : String(err))
      setData((prev) => ({ ...prev, loading: false }))
    }
  }, [])

  // 首屏 + 订阅主界面的 widget:refresh（阶段 3：事件驱动，无轮询）
  useEffect(() => {
    void load()
    return onWidgetRefresh(() => {
      void load()
    })
  }, [load])

  // ★★ V4.10：订阅院校变更 → 立即重新注入品牌色 ━━━━━━━━━━━━━━━━━━━━━━━━━
  //   widget:refresh 只在设置页改动时发，**院校切换走的是 uni:updated**
  //   （主界面 App.tsx:274正是订阅它来换肤）。挂件不订阅的话，
  //   点「院校」按钮切学校后挂件要等下一次 30 秒兜底刷新才换色 ——
  //   表现为「主界面已经变了，挂件还是上一个学校的颜色」。
  //   直接复用 load()：它内部会重新取 todayUni 并注入，不另开一条数据链。
  useEffect(() => onUniUpdated(() => {
    void load()
  }), [load])

  // 「还有 N 分钟」每30 秒自刷新一次（仅重算派生，不重新拉数据 —— 零 IPC 开销）
  useEffect(() => {
    if (collapsed) return
    const timer = window.setInterval(() => {
      void load()
    }, 30_000)
    return () => {
      window.clearInterval(timer)
    }
  }, [collapsed, load])

  // 专注计时 tick：运行中每秒递减
  useEffect(() => {
    if (!focusActive) return
    const timer = window.setInterval(() => {
      setFocusLeft((prev) => {
        if (prev <= 1) {
          setFocusActive(false)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => {
      window.clearInterval(timer)
    }
  }, [focusActive])

  // ★ 冲突②：展开快捷添加时必须让窗口可获焦，否则 <input> 打不出字。
  //   收起后立刻调 widgetSetInputMode(false) 复原「不抢焦点」。
  useEffect(() => {
    if (!quick.open) return
    void widgetSetInputMode(true).catch((err) => {
      console.error('[widget] set input mode failed:', err instanceof Error ? err.message : String(err))
    })
    // 等窗口 focus 真正到手再聚焦输入框，否则首帧 focus 会落空
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 60)
    return () => {
      window.clearTimeout(timer)
      void widgetSetInputMode(false).catch((err) => {
        console.error('[widget] reset input mode failed:', err instanceof Error ? err.message : String(err))
      })
    }
  }, [quick.open])

  // 计时中：把「日程降为次要」的标志同步进data 供渲染层使用
  useEffect(() => {
    setData((prev) => (prev.focusRunning === focusActive ? prev : { ...prev, focusRunning: focusActive }))
  }, [focusActive])

  /**
   * ★★ N1 根治：实测内容自然高度并上报，由主进程 setContentSize 贴合窗口。
   *
   * 为什么必须实测而不是按模块数算：
   *   旧实现让主进程用「模块数线性插值」估算高度，把视觉稿的建议尺寸 420
   *   当成了实测内容高。而四模块全开时内容自然高度 > 420，超出部分被
   *   `.wg-bd` 裁掉并与底栏重叠 →「开始专注/重置」按钮不可见不可点。
   *   只有「量出来」的高度才是真相。
   *
   * 为什么测「子元素高度之和」而不是根容器盒高：
   *   .wg-root 是 min-height:100%，盒高会被窗口高度反向影响 ——
   *   直接测它会形成「窗口越大→报越大→窗口越大」的正反馈，窗口只涨不落。
   *   子元素之和才是真正与窗口无关的内容高度。
   *
   * 用 ResizeObserver 而非 useEffect：[data.sections] 这类依赖无法覆盖
   *   「内容变化但依赖没变」的场景（如倒计时文案变长、课程名换行、
   *   折叠态切换、快捷添加展开），而那正是 N1 触发「按钮看不见」的真实路径。
   *
   * ★★ V4.2 补 window resize 监听 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
   *   ResizeObserver 只观察 root 的**子元素**（子元素之和才是与窗口无关的
   *   内容高度，见上）。但「窗口被外部改小」时子元素高度不变 → 不回调 →
   *   autoFit 不被调用 → .wg-bd{overflow:hidden} 把超出部分静默裁掉，
   *   且不会自愈。实测的「展开后显示不全」就是这条路径。
   *   V4.2 已在主进程锁死尺寸（resizable:false），但 setCollapsed / resetPos
   *   等程序性改尺寸仍会走这条路，监听必须留着当兜底。
   */
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    let last = -1
    /**
     * @param force 无条件上报，跳过「高度没变就不发」的守卫。
     *   ★ 窗口自身被改小时**内容高度恰好没变**，此时守卫会挡掉这次上报，
     *   autoFit 永远不被调用 → 裁切不会自愈（探针场景 5 实测复现）。
     *   所以 resize 事件必须走 force，而 ResizeObserver 走普通路径。
     */
    const report = (force = false): void => {
      const children = Array.from(root.children) as HTMLElement[]
      // 内容自然高 = 各子块高度之和（.wg-hd + .wg-bd + [.wg-motto] + .wg-ft；
      // V4.20 起展开态多一个激励语条带，折叠态只有一个 .wg-collapsed）
      const natural = children.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0)
      const h = Math.ceil(natural)
      // 折叠态窗口高的**常态**仍由 WIDGET_COLLAPSED_H（94，V4.25 起三带
      // 28+36+30）经 setCollapsed 决定，不参与常规贴合。但主进程 autoFit 对折叠态**已不是直接
      // return**（V4.21 起）：它做一道「折叠档内双向贴合」的自愈兜底 ——
      // ★ V4.26 修正：V4.21 的「只增不减」会让被撑高的窗口永远缩不回，
      //   现在 contentH ≤102（折叠档）时矮了撑高、高了缩回，>102 则直接拒绝
      //   （那只能是未与磁盘同步的首帧展开骨架，撑它就制造白框）。
      //   所以这里照常上报 contentH 是有意为之 —— 渲染层不报，主进程就没有材料自愈。
      // ★ V4.26：首帧折叠态已由 query 与磁盘同步，这里报出的就是真实形态的高度。
      // 这里只在高度真的变了时才上报，避免与主进程来回写 bounds
      // （虽然主进程有容差，但少一次 IPC 更干净）
      if (h > 0 && (force || Math.abs(h - last) > 1)) {
        last = h
        void widgetAutoFit(h).catch((err) => {
          console.error('[widget] auto fit failed:', err instanceof Error ? err.message : String(err))
        })
      }
    }
    // ⚠️ 窗口自身尺寸变化时**强制**上报：子元素没变，但窗口变小就意味着内容被裁了，
    // 而「内容高度没变」正好会被上面的守卫挡掉 —— 这是修了两轮才发现的那一层。
    const onWindowResize = (): void => report(true)
    window.addEventListener('resize', onWindowResize)
    report()
    const ro = new ResizeObserver(() => report(false))
    for (const child of Array.from(root.children)) ro.observe(child)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', onWindowResize)
    }
  }, [collapsed, quick.open, picking, data.loading, data.sections, data.next, data.countdown, focusMinutes, focusActive])

  /**
   * ★★ V4.24：折叠/展开切换改为「退场 → 改窗口高 → 入场」两拍子 ━━━━━━━━━━━━━━━
   *
   *  根因（用户反馈「切换生硬、缺乏过渡」）：窗口高由主进程 setContentSize
   *  **一次性**设定（resizable:false，CSS 动不了窗口），旧实现是
   *  setCollapsed + IPC 同帧完成 —— 82px ↔ 469px 一帧跳完，渲染层任何
   *  动画都盖不住窗口本身的瞬移。
   *
   *  现在的三段式（总时长 120ms + 200ms = 320ms）：
   *    ① setExiting('collapsed'|'expanded')：旧树根元素打上退场 class，
   *       旧内容播 120ms 退场动画（淡出 + 位移，见 widget.css 的 @keyframes）；
   *    ② 计时器到点：setExiting(null) + setCollapsed(next) + widgetSetCollapsed(next)
   *       —— 窗口瞬移发生在「旧内容已淡出、新内容未入场」的空窗里，硬切被遮住；
   *    ③ 新树挂载即播 200ms 入场动画（淡入 + 归位 + 图标翻转）。
   *  退场与入场的位移方向一致（折叠：整体下沉；展开：整体上浮），
   *  眼睛会把②的瞬时裁剪桥接成连续运动。
   *
   *  ⚠️ 绝不在动画期间改任何 width/height/margin/padding —— autoFit 的
   *  report() 用 getBoundingClientRect().height 量子元素高之和，且
   *  56 + 26 = 82 的恒等式（WIDGET_COLLAPSED_H）不容破坏。opacity/translateY
   *  不影响布局盒高，这是本设计能安全跑在挂件里的前提。
   *
   *  ⚠️ 打断语义：退场的 120ms 内再次点击（含键盘回车/空格）不排队、不吞点击 ——
   *  清掉旧计时器立即切到新目标，旧退场动画随 class 移除当场取消。
   */
  const toggleCollapsed = useCallback((next: boolean): void => {
    // 过渡进行中的再次点击：打断旧计时器，立即切到新目标
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current)
      switchTimerRef.current = null
      setExiting(null)
      setCollapsed(next)
      void widgetSetCollapsed(next).catch((err) => {
        console.error('[widget] set collapsed failed:', err instanceof Error ? err.message : String(err))
      })
      return
    }
    // 减少动效：动画被全局规则压没，延迟必须同步归零（见 switchExitDelay 注释）
    const delay = switchExitDelay(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    if (delay === 0) {
      setCollapsed(next)
      void widgetSetCollapsed(next).catch((err) => {
        console.error('[widget] set collapsed failed:', err instanceof Error ? err.message : String(err))
      })
      return
    }
    setExiting(next ? 'collapsed' : 'expanded')
    switchTimerRef.current = window.setTimeout(() => {
      switchTimerRef.current = null
      // 退场期间用户改去了快捷添加：放弃这次折叠，别把刚打开的草稿吞掉
      // （quick.open 仍为 true，展开回来时快捷添加会带着草稿重新出现）
      if (quickOpenRef.current) {
        setExiting(null)
        return
      }
      setExiting(null)
      setCollapsed(next)
      void widgetSetCollapsed(next).catch((err) => {
        console.error('[widget] set collapsed failed:', err instanceof Error ? err.message : String(err))
      })
    }, delay)
  }, [])

  /**
   * 落盘并退出草稿态：草稿值 → 归一化 → 落 ui-prefs.json（硬约束 C1：不进 Settings）。
   *
   * ★ V4.3.3 轮盘常驻：不再有「进入选择态」这一步，滚轮/拖动直接改草稿值。
   *   picking 的语义从「选择态开着」变成「有未落盘的改动」—— 供进度环显示 ✓ 提示。
   *
   * ★ 为什么落盘时机是「点 ✓ 或点空白处」而不是「滚完立刻」━━━━━━━━━━━━━━
   *   滚轮/拖动是高频事件（一次连滚可达十几格），每格写一次盘既无必要也会
   *   把 IPC 打满。草稿值与生效值不等时，进度环显示 ✓ 提示「待确认」。
   *
   * ⚠️ 写成功后用**服务端返回的归一化值** setState，而不是本地 pickingMinutes：
   *    落盘可能被主进程 clamp/snap（如手工编辑过旧档），只有回读值才是对齐的真相。
   */
  const commitPicking = useCallback(async (): Promise<void> => {
    // 值没变过就不写盘：否则「点空白处」会把一次无意义的 IPC 打到磁盘
    if (pickingMinutes === focusMinutes) {
      setPicking(false)
      return
    }
    try {
      const res = await uiSetPrefs({ widgetFocusMinutes: pickingMinutes })
      setFocusMinutes(snapFocusMinutes(res.widgetFocusMinutes))
    } catch (err) {
      // 写盘失败不当场崩界面：草稿态保留，用户可再次点 ✓ 重试
      console.error('[widget] save focus minutes failed:', err instanceof Error ? err.message : String(err))
    } finally {
      setPicking(false)
    }
  }, [pickingMinutes, focusMinutes])

  const openQuickAdd = useCallback((): void => {
    setQuick({
      open: true,
      title: '',
      typeKey: 'plan',
      date: todayStr(),
      time: nowHM(),
      error: ''
    })
  }, [])

  /** 快捷添加保存：按类型胶囊分派到 plan:create / days:create */
  const saveQuickAdd = useCallback(async (): Promise<void> => {
    const title = quick.title.trim()
    if (title === '') {
      setQuick((p) => ({ ...p, error: '请先填写标题' }))
      return
    }
    if (quick.typeKey !== 'day' && !isValidHM(quick.time)) {
      setQuick((p) => ({ ...p, error: '时间格式应为 HH:mm' }))
      return
    }
    if (!isValidDateStr(quick.date)) {
      setQuick((p) => ({ ...p, error: '日期格式应为 YYYY-MM-DD' }))
      return
    }
    try {
      if (quick.typeKey === 'day') {
        await daysCreate({ name: title, date: quick.date, repeatYearly: false })
      } else {
        const meta = QUICK_ADD_TYPES.find((t) => t.key === quick.typeKey)
        const start = quick.time
        // 结束时间缺省：默认 +1 小时（跨零点由minutesToHM自然卷绕）
        const endH = Number(start.slice(0, 2))
        const endM = Number(start.slice(3, 5))
        const endTotal = (endH * 60 + endM + 60) % 1440
        const end = `${String(Math.floor(endTotal / 60)).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`
        await planCreate({
          title,
          type: meta?.entryType ?? 'custom',
          // 单次条目：挂在选定日期上，避免误当每周重复
          repeat: 'once',
          specificDate: quick.date,
          startTime: start,
          endTime: end,
          location: '',
          source: 'manual',
          remind: { enabled: false, advanceMinutes: 10 }
        })
      }
      setQuick((p) => ({ ...p, open: false, error: '' }))
      void load()
    } catch (err) {
      setQuick((p) => ({ ...p, error: err instanceof Error ? err.message : String(err) }))
    }
  }, [quick, load])

  const { next, countdown, weekText, sections } = data

  /** 已开始（计时中 / 暂停过）：细进度条、日程区降级判据、focusLabel、倒计时渲染共用这一个判据。
   *  ★ V4.9：必须声明在 scheduleBlock / focusLabel / JSX **之前** —— const 有 TDZ，
   *    写在用到它的表达式之后是 ReferenceError 硬错误（运行时白屏，tsc抓不到）。
   *    V4.8 已在文件后段声明过一次，本次因scheduleBlock 提前用到而上移至此。 */
  const started = focusLeft < focusTotalSec

  /** 专注已开始（含暂停）—— 日程区是否降级用它，而不是裸 focusActive。
   *  裸 focusActive 会让「暂停」把日程区弹回完整卡片，与 V4.8 修掉的
   *  「暂停=结束」是同一类分叉点错误。 */
  const focusDegrade = focusActive || started

  // 「专注中」时把日程区降为次要：视觉稿 :456-458 的极简单行样式
  const scheduleBlock = useMemo(() => {
    // ★★ V4.9 修复：「开始专注后整个日程区变样」（用户实拍并要求「不改变」）━━━━
    //   CDP 实测（真实挂件窗口，量 getBoundingClientRect）：
    //     空闲   .wg-empty 空态卡  h=102px
    //     运行中 降级单行.m       飘在 92px 恒高盒正中 → 视觉上「日程区整块塌了」
    //   截图表现为：原本的图标 + 「今日暂无安排」+ 引导语整块消失，
    //   换成一行居中的小字「下一节 · 今日暂无安排」，周围一大片空白。
    //
    //   两个独立缺陷，必须分别修：
    //   ① **空态时根本不该降级**。今天没安排，「下一节」这个句式本身就不成立
    //   （旧代码拼出「下一节  · 今日暂无安排」，中间那个空档就是它）。
    //      空态卡已经是一块完整、自洽的视觉单元，语义上也更准确。
    //      → 空态直接原样返回 .wg-empty，focusActive 变化对它零影响。
    //   ② **有课时才降级**，且降级前后高度必须能对上恒高盒。
    //      .wg-sched 是 height:92px 恒高盒（护栏qa-widget-height-budget 钉死），
    //      空态卡实测 102px > 92px —— 这 10px 差是「卡片态装不下」的既有欠账，
    //      本轮不动它（动了要重算整个高度预算）；只要空态走原样渲染就不会被触发。
    //   ★ 判据用 `(focusActive || started)` 而非裸 focusActive —— 与 V4.8「暂停」
    //     的修法同源。裸 focusActive 会让「暂停」把日程区弹回完整卡片，
    //     而暂停只是同一段专注的延续，布局不该跟着变（用户要求「不改变」）。
    if (focusDegrade && next) {
      // 稿子 :456-458：日程区降为次要 —— 无底色、无内边距，只剩一行小字
      const startHm = next.timeRange.split(' - ')[0]
      return (
        <div className="m">
          下一节 {startHm} · {next.title}
        </div>
      )
    }
    // 空态（稿子 :508-512）：今日无安排时**占据「下一节」模块的位置**，
    // 不显示空白卡片，直接给「＋ 添加」引导，避免挂件显得空荡。
    if (!next) {
      return (
        <div className="wg-empty">
          <div className="ic">◔</div>
          <div className="t">今日暂无安排</div>
          <div className="s">点下方按钮快速添加一条</div>
        </div>
      )
    }
    return (
      <div className="wg-next">
        <div className="t">{next.title}</div>
        <div className="m">
          {next.timeRange}
          {next.location ? ` · ${next.location}` : ''}
        </div>
        <div className="wg-cd-row">
          {next.inProgress ? (
            <>
              <span className="wg-cd-pre">状态</span>
              <span className="wg-cd-num" style={{ color: 'var(--ok)' }}>
                进行中
              </span>
            </>
          ) : (
            <>
              <span className="wg-cd-pre">还有</span>
              {/* 焦点数字 28px/700（稿子 :538） */}
              <span className="wg-cd-num">{next.minutesLeft}</span>
              <span className="wg-cd-unit">分钟</span>
            </>
          )}
        </div>
      </div>
    )
  }, [focusDegrade, next])

  /**
   * 折叠态内容 —— **三级降级链**：今日日程 → 倒计日 → 专注计时。
   *
   * ★★ 降级必须同时跳过「被用户关掉的模块」━━━━━━━━━━━━━━━━━━━━━━━━━━
   *    只判数据：用户在设置里勾掉了「倒计日」，折叠态却还在显示倒计日 —— 与
   *    WidgetSections 的契约（types.ts「关闭的模块**整块不渲染**」）直接冲突。
   *    只判开关：开了「下一节」但今天没课，会渲染出一个没有内容的空壳行。
   *    所以判定下沉到纯函数 pickCollapsedSource()，两个条件一起看。
   *
   * ★★ 视觉结构统一为方案 B 骨架（稿子 :236-266）━━━━━━━━━━━━━━━━━━━━━━━
   *    三种来源共用同一套壳，只换左侧竖条的**颜色**和文案：
   *      上行 up  11px 灰标签 —— 交代语境（时间地点 / 今日无课 / 专注中）
   *      下行 dn  主名 nm 16px/700 深色 + 焦点数字 n 28px 品牌色 + 单位 u
   *    「突出倒计日」不能靠放大底色实现，而是靠**给它一个独立的焦点层**（用户反馈②）。
   */
  const collapsedView = useMemo(() => {
    const source = pickCollapsedSource(sections, next !== null, countdown !== null)
    switch (source) {
      case 'schedule': {
        // 此处 next 必非空：pickCollapsedSource 走到本分支要求 hasNext === true
        const n = next as WidgetNextClass
        return {
          mode: '',
          // 用户反馈：「下一节」措辞别扭（下一"节"是课，而倒计日分支又用
          // 「今日无课」，同一上行两种口径混着说）。改为中性的「接下来」，
          // 不限定是课还是日程，与下方主名（课程名）解耦。
          up: n.inProgress
            ? `正在进行 · ${n.timeRange}`
            : `接下来 · ${n.timeRange}${n.location ? ` · ${n.location}` : ''}`,
          name: n.title,
          // 已在进行中就没有「还有几分钟」可言，数字位留空，只留主名
          num: n.inProgress ? '' : String(n.minutesLeft),
          unit: n.inProgress ? '' : '分钟'
        }
      }
      case 'countdown': {
        const c = countdown as CountdownItem
        return {
          mode: '',
          up: '今日无课 · 距离',
          name: c.day.name,
          // ★ remain === 0 → 数字位显示「就是今天」、单位位留空（用户：「倒计时0天时，
          //   修改为今日」）。「就是今天」是四个汉字而非数字，.n 位虽按 --fs-2xl(28px)
          //   排版，但该位 flex:none + 无定宽，容器又靠 .nm 的 min-width:0/ellipsis
          //   吸收富余宽度，故不会溢出（实测见交付报告）。判据用原值 c.remain。
          //   remain > 0 的分支逐字保持原样。
          num: c.remain === 0 ? '就是今天' : String(Math.max(0, c.remain)),
          unit: c.remain === 0 ? '' : '天'
        }
      }
      case 'focus':
        return {
          // ③ 竖条改绿区分来源（沿用 --ok，不新增色值；稿子 :247-248）
          mode: ' mode-ok',
          up: focusActive ? '专注中 · 剩余' : '今日无课 · 专注计时',
          name: '',
          // 运行中显示真实剩余（MM:SS），空闲显示选定总时长（MM:00）
          num: formatCountdown(focusActive ? focusLeft : focusTotalSec),
          unit: ''
        }
      default:
        // 三模块全关时才可达：竖条转中性灰（沿用 --line-2），并给出去向提示
        return {
          mode: ' mode-off',
          up: '桌面挂件',
          name: '模块已全部隐藏',
          num: '',
          unit: ''
        }
    }
  }, [sections, next, countdown, focusActive, focusLeft, focusTotalSec])

  /**
   * V4.24 过渡相位 class（挂在根元素上，CSS 用 `> *` 选中直接子块播动画）。
   *  · 常态：wg-enter-collapsed / wg-enter-expanded —— 新树挂载即播入场；
   *  · 退场中：wg-exit-to-<目标态> —— 旧树在切换前的 120ms 里播退场。
   * 根 div 在两态之间是**同一个 DOM 节点**（React 按位置+类型调和，只换 class
   * 与子节点），所以入场动画必须挂在会被替换的子节点上（`> *`），
   * 挂在根元素上不会因「节点未重挂」而重放。
   */
  const phaseCls =
    exiting === null
      ? collapsed
        ? ' wg-enter-collapsed'
        : ' wg-enter-expanded'
      : ` wg-exit-to-${exiting}`

  // ---------- 折叠态（稿子 :236-266 方案 B 统一骨架）----------
  if (collapsed) {
    return (
      <div
        className={`wg-root wg-cb${collapsedView.mode}${phaseCls}`}
        ref={rootRef}
        style={{ opacity: alpha }}
      >
        <div className="wg-collapsed">
          {/* ★ V4.25：.wg-collapsed 从「纵向两行」改为「三带」—— 语境带 / 信息带 /
              激励语带，28 + 36 + 30 = 94 与 WIDGET_COLLAPSED_H 严格相等（见 widget.css）。
              语境带必须是横向行容器：.up 居左、.wg-exp 居右两端对齐，
              语境标签交代「这是哪来的倒计时」，按钮 28px 命中区与带高相等。 */}
          <div className="wg-ctx-band">
            <span className="up">{collapsedView.up}</span>
            {/* ★ V4.24：展开入口从「11px 裸文字」扩为真按钮热区 ━━━━━━━━━━━━━
                · .wg-caret 单独包字形：inline 元素吃不到 transform，包成 span 才能
                  旋转；折叠态静态 rotate(180deg)（▾ 翻成 ▴，与旧版「展开 ▴」同形），
                  展开态不转（▾）—— 同一个字形靠角度差编码状态，且给入场/退场
                  的旋转 keyframes 一个连续载体（两棵互斥树之间 transition 桥不了
                  未挂载元素，旋转动画只能由 keyframes 承载）。
                · 热区：min-height 走 --hit-min(28px) + 左右 --sp-2 内距，
                  原 11px 无内距文字热区约 40×14，低于令牌的桌面端最小可点击目标。
                · title/aria-label：键盘与读屏可命名（原生 button 已支持回车/空格）。 */}
            <button
              type="button"
              className="wg-exp"
              title="展开挂件"
              aria-label="展开挂件"
              onClick={() => toggleCollapsed(false)}
            >
              展开<span className="wg-caret" aria-hidden="true">▾</span>
            </button>
          </div>
          {/* 信息带：名称 + 焦点数字 + 单位同一 baseline 行。名字再长也由 CSS ellipsis
              兜住（min-width:0）；remain===0 时数字位显示「就是今天」、单位位留空
              （判据见 collapsedView 的 countdown 分支）。 */}
          <div className="wg-info-band">
            {collapsedView.name !== '' && <span className="nm">{collapsedView.name}</span>}
            {collapsedView.num !== '' && <span className="n">{collapsedView.num}</span>}
            {collapsedView.unit !== '' && <span className="u">{collapsedView.unit}</span>}
          </div>
          {/* 激励语带上沿：3px 全宽渐变分隔线（样式见 .wg-motto-rule）。
              ★ V4.25.3：本处（折叠态）保持 height:0 零布局高度 —— 折叠态 94px
              是硬常量（28+36+30 恒等式 + check-build-geometry 双防线），
              呼吸带只加在展开态（.wg-bd + .wg-motto-rule）。 */}
          <div className="wg-motto-rule" />
          {/* 第三带：激励语艺术字（样式见 .wg-motto）。
              ★ 硬编码、刻意不做成可配置 —— Settings 恒 6 字段契约（C1）钉死字段数，
                用户也没要求可配置；要改文案只改这一处字面量。
              ★ data-text 必须与文本内容一致：.wg-motto::before 以 attr(data-text)
                复现同一层文字，画「流光彩墨」四层中的垂直光照叠层（V4.25）。 */}
          <div className="wg-motto" data-text="为了没有泪水的明天">为了没有泪水的明天</div>
        </div>
      </div>
    )
  }

  // ---------- 快捷添加态（稿子 :466-494）----------
  if (quick.open) {
    return (
      <div className="wg-root" ref={rootRef} style={{ opacity: alpha }}>
        <div className="wg-hd">
          <span className="wk">快捷添加</span>
          <span className="sp" />
          <button
            type="button"
            className="wg-icobtn"
            title="关闭"
            onClick={() => setQuick((p) => ({ ...p, open: false }))}
          >
            ✕
          </button>
        </div>
        <div className="wg-bd">
          <div className="wg-add-box">
            <input
              ref={inputRef}
              className="wg-add-inp"
              placeholder="例如：周三 14:00 复习线性代数"
              value={quick.title}
              onChange={(e) => setQuick((p) => ({ ...p, title: e.target.value }))}
            />
            <div className="wg-chips">
              {QUICK_ADD_TYPES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`wg-chip${quick.typeKey === t.key ? ' on' : ''}`}
                  onClick={() => setQuick((p) => ({ ...p, typeKey: t.key }))}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="wg-add-meta">
              <input
                value={quick.date}
                placeholder="YYYY-MM-DD"
                aria-label="日期"
                onChange={(e) => setQuick((p) => ({ ...p, date: e.target.value }))}
              />
              <input
                value={quick.time}
                placeholder="HH:mm"
                aria-label="时间"
                onChange={(e) => setQuick((p) => ({ ...p, time: e.target.value }))}
              />
            </div>
            {quick.error !== '' && <div className="wg-add-err">{quick.error}</div>}
          </div>
        </div>
        {/* V4.20：激励语条带 —— 快捷添加也属于「展开态」家族，与常驻展开态同款同位置。
            放在主体与底栏之间：激励语是内容不是 chrome，不该压在功能按钮下面。
            ★ V4.25：data-text 与文本一致（::before 光照叠层依赖，同常驻展开态）。 */}
        <div className="wg-motto-rule" />
        <div className="wg-motto" data-text="为了没有泪水的明天">为了没有泪水的明天</div>
        <div className="wg-ft">
          <button type="button" className="wg-ft quick" onClick={() => void saveQuickAdd()}>
            保存
          </button>
          <button type="button" className="wg-ft open" onClick={() => setQuick((p) => ({ ...p, open: false }))}>
            取消
          </button>
        </div>
      </div>
    )
  }

  // ---------- 计时中（稿子 :426-461）----------
  // 与常驻态共用同一套骨架，只把焦点切给计时器：进度条转绿 + 日程降为次要 + 按钮变「暂停/结束」
  // ★ started / focusDegrade 已在上方（scheduleBlock 之前）声明，此处直接复用，
  //   避免同一事实有两份声明（V4.8 曾因TDZ 把声明写在使用点之后，运行时白屏）。
  const elapsed = focusTotalSec - focusLeft
  const pct = focusPercent(elapsed, focusTotalSec)
  // ★ 选择态要把「怎么确定」写在标签上：V4.5 环已移除，确认入口只剩主按钮
  //   （picking 时主按钮就是「确定时长」）+ 点空白处落盘，所以标签不能再写「点✓保存」。
  //
  // ★★ V4.8：新增「已暂停」态。原表达式在暂停（focusActive=false 且 picking=false）时
  //   会落到 '专注时长 · 滚轮可调' —— 但那一刻屏幕上**根本没有轮盘**
  //   （V4.8 已让暂停态继续显示冻住的倒计时），标签在撒谎。
  //   判据与渲染条件同源，保证「有进度 ⇒ 显示剩余时间 + 说已暂停」，两者不会各说各话。
  const focusLabel =
    focusActive ? '专注中' : started ? '已暂停' : picking ? '待确认 · 点确定保存' : '专注时长 · 滚轮可调'

  return (
    <div className={`wg-root${phaseCls}`} ref={rootRef} style={{ opacity: alpha }}>
      {/* 头部：教学周 + 两个 22px 图标按钮
        ★ V4.6：原第三个「✕ 关闭」按钮已应用户要求移除 —— 它与「▾ 折叠」
          调用的是同一个 toggleCollapsed(true)，纯冗余；折叠入口保留在 ▾。 */}
      <div className="wg-hd">
        <span className="wk">{weekText}</span>
        <span className="sp" />
        {/* ★ V4.24：字形包进 .wg-caret（理由同折叠态按钮：旋转需要块级载体）；
            展开态静态不转（▾），与折叠态的 rotate(180deg) 互为状态信号。
            aria-label 补可访问名（title 作兜底）；读屏不重复念字形故 aria-hidden。 */}
        <button
          type="button"
          className="wg-icobtn"
          title="折叠"
          aria-label="折叠挂件"
          onClick={() => toggleCollapsed(true)}
        >
          <span className="wg-caret" aria-hidden="true">▾</span>
        </button>
        {/*
          ★★ V4.11：直达设置页的「桌面挂件」分区 ━━━━━━━━━━━━━━━━━━━━━
            用户实拍要求「点设置按钮跳到设置界面的桌面挂件相关的」。
            section='widget' → 主进程把它放进 app:openSettings 的 payload →
            App.tsx 透传给 SettingsView 的 focusSection → 落在常规页并
            scrollIntoView(#sec-widget)。
            ★ 底栏「主界面」是 (target='main')，语义相反，**绝不能**也传 section。
          */}
        <button
          type="button"
          className="wg-icobtn"
          title="设置"
          onClick={() => {
            void widgetOpenSettings('settings', 'widget').catch((err) => {
              console.error('[widget] open settings failed:', err instanceof Error ? err.message : String(err))
            })
          }}
        >
          ⚙
        </button>
      </div>

      <div className="wg-bd">
        {/*
          ★ 模块1：下一节（勾选关闭则整块不渲染）
          ★★ V4.5-D：套恒高盒 —— 这是「开始计时后卡片变矮」的**真正元凶**。

          上一轮只给专注模块做了恒高盒（.wg-focus 84px），以为解决了。
          实测发现仍差 67px，根因是**日程模块在计时中会整体降级**：
            空闲   → .wg-next 卡片（底色 + 12px×2 内边距 + .wg-cd-row 倒计时行 28px 数字）
            计时中 → 一行 14px 小字（<div className="m">，无底色无内边距）
          这一处落差 67px，比专注模块那 45px 还大。
          —— 我上一次的自查失误：探针骨架里**根本没渲染 .wg-next 的倒计时行**，
          于是亲手把真凶排除在测量之外。教训：**审计脚本的骨架必须逐行对照真实 JSX**，
          手写简化版会把真正的问题藏起来。

          恒高盒取「.wg-next 卡片」的实测高度（两态取大值），降级态在盒内居中。
        */}
        {sections.schedule && <div className="wg-sched">{scheduleBlock}</div>}

        {/* 模块2：倒计日
            ★ 无倒计日时**整个模块不渲染**（原先渲染「暂无倒计日 —」占一整行）：
              ① 那是纯信息量为零的占位，左一个 4px 竖条 + 右一个破折号；
              ② 同屏上方已有「今日暂无安排 / 点下方按钮快速添加一条」空态说明，
                 连续两个空态互相抢注意力，实拍里这块的视觉重量甚至盖过文字本身；
              ③ 分隔线也必须跟着消失，否则会留下两条无上下文的孤立横线。
            这个模块同时也是唯一**没有恒高盒**的模块（.wg-sched / .wg-focus 都有），
            是V4.5-D 同根因的尚未触发版 —— 改为「无数据不渲染」后该风险一并消失。 */}
        {sections.countdown &&
          countdown && (
            <div className="wg-day">
              <span className="n">{countdown.day.name}</span>
              {/* ★ remain === 0 → 「就是今天」（用户：「倒计时0天时，修改为今日」）
                  中文「还有 0 天」不成句。判据用**夹取前的原值** countdown.remain ——
                  Math.max(0, ·) 只是防御性夹取，语义上的「是否今天」应判原值；
                  且 pickCountdown 已保证 remain >= 0（widgetData.ts:156）。
                  ★「就是今天」包在<b> 里而非纯文本：挂件窗口高由内容 autoFit 贴合，
                  实测（headless Edge / Blink，320px 窗口）纯文本态 .wg-day 盒高
                  39px、remain>0 基线 41px —— 模块矮 2px 等于整个窗口矮 2px，
                  正是 V4.5-C 注释里「卡片忽然塌下去」那条同根因。
                  包<b> 后盒高回到与 remain>0 一致，且命中 .wg-day .d b 规则
                  （本轮已从 --fs-lg/16px 提到 --fs-xl/20px），不新增任何 CSS。
                  remain > 0 的分支逐字保持原样。 */}
              <span className="d">
                {countdown.remain === 0 ? (
                  <b>就是今天</b>
                ) : (
                  <>
                    还有 <b>{Math.max(0, countdown.remain)}</b> 天
                  </>
                )}
              </span>
            </div>
          )}

        {/* 模块3：专注计时 */}
        {sections.focus && (
          <div>
            <div className="wg-label">{focusLabel}</div>
            {/*
              ★★ V4.5：进度环整块移除（用户实拍「去掉」）—— 环在空闲态只剩一圈弧、
                无任何文字，却占掉 56px 宽，是卡片里第二处视觉噪音。
                连带职能一并移交，不留坏功能：
                  ① 「确定」入口 → 主按钮（picking 时已是「确定时长」）+ 点空白处落盘
                     （FocusWheel 的 window mousedown），标签同步改为「点确定保存」，
                     不再指向已被删掉的 ✓。
                  ② 计时进度 → 下方 3px 细进度条（.wg-focus-track，仅 started 时出现，
                     空闲态不渲染，高度归还给卡片）。
            */}
            <div className="wg-focus">
              {/*
                ★★ timing 类判据必须是 focusDegrade（= focusActive || started），**不能是裸 focusActive**
                  —— 这是 V4.8 → V4.11 同一处连续踩坑的根：
                    V4.8 已把倒计时渲染条件改成「focusActive ‖ started」（暂停态继续显示冻住的
                    剩余时间），但这个类的判据当时**没跟着改**。结果暂停时数字还在屏幕上，
                    却因为 timing 类掉了而退回 `.wg-focus-mid .tm{color:var(--text)}` ——
                    用户实拍「暂停后数字又变成黑色」。
                  判据错位（本该「已开始」却写成「在运行」）在这一轮已出现**四次**：
                    ① 倒计时渲染条件（V4.8）② 日程区降级（V4.9）③ timing 类（本轮）
                  所以这里只允许出现 focusDegrade，不允许再写 focusActive。
                */}
              <div className={`wg-focus-mid${focusDegrade ? ' timing' : ''}`}>
                {/*
                  ★★ 轮盘**常驻**，倒计时数字只在计时中出现 ━━━━━━━━━━━━━
                    上一版是「点数字→ 浮层轮盘盖住数字」，用户反馈「位置还是改变了」。
                    根因（复盘）：浮层保住了 .tm 的**元素盒**，但用户看到的是**墨迹** ——
                    「25:00」被「25」替换本身就是内容变化，观感上位置必然变。
                    「点开/收起」与「位置不变」本质上互斥，所以现在：
                      - 未计时：卡片里**一直是轮盘**（不用点），改时长靠滚轮/拖动
                      - 计时中：轮盘换成倒计时数字（此时改时长会冲掉进度，故不给入口）

                  ★★ V4.5-C：外层 .wg-focus 恒高 84px（=轮盘可视高），数字在其中垂直居中 ━━
                    高度差实测：轮盘 84px → .tm 单行 28px，净差 45px；
                    挂件窗口是内容自动贴合（autoFit 求和子元素高度 → setContentSize），
                    所以模块矮 45px = 整个窗口矮 45px。恒高后 autoFit 值不变，窗口纹丝不动。
                */}
                {/*
                  ★★ V4.8 修复：「点暂停却变成结束」━━━━━━━━━━━━━━━━━━━━━━
                    用户实拍「点暂停却是结束」。真机复现（CDP，每秒采样）拿到铁证：
                      运行中tm="24:56" 按钮=["暂停","结束"]
                      点暂停  tm=null    按钮=["继续","重置"]   ← 轮盘回来了
                      再等8 秒 仍是 tm=null / ["继续","重置"]
                    内部状态其实**完全正确**：focusLeft 仍是 24:56，
                    「继续」按钮也确实能接着跑（探针点它，tm 立刻回到 24:56）。
                    坏的是**渲染条件**：`focusActive ? 倒计时 : 轮盘`，
                    暂停把 focusActive 打成 false → 立刻回退到轮盘，
                    而轮盘显示的是**满档「25」**（pickingMinutes 的初值）。
                    于是用户看到「25:00 满格 + 按钮变「重置」」——
                    视觉上就是一个被重置/结束的计时器，而实际上进度还在。
                    ★ 这也解释了为什么「继续」是对的：数据没丢，丢的是呈现。
                    修法：渲染条件从 focusActive 改成「focusActive || 已开始」，
                    即用下面已有的 `started`（focusLeft < focusTotalSec）。
                    这样暂停态显示的是**冻住的剩余时间**（24:56），
                    与「运行中」同一个元素、同一字号、同一居中位置 —— 视觉连续。
                    结束/重置会把 focusLeft 拨回满档，started 随之变 false，
                    轮盘才回来 —— 那才是「回到空闲态」的正确时机。
                */}
                {focusActive || started ? (
                  <div className="tm">{formatCountdown(focusLeft)}</div>
                ) : (
                  <FocusWheel
                    values={wheelValues}
                    // indexOf 找不到（理论上不会发生，pickingMinutes 已归一化）→ 兜到第 0 档而不是 -1
                    index={Math.max(0, wheelValues.indexOf(pickingMinutes))}
                    onIndexChange={(i) => {
                      setPickingMinutes(wheelValues[i] ?? FOCUS_MINUTES_DEFAULT)
                      setPicking(true)
                    }}
                    onCommit={() => void commitPicking()}
                  />
                )}
              </div>
              {/*
                ★ 进度条**搬进恒高盒内**并绝对定位贴底 —— 这是「严格零高度差」的关键。
                  放在盒外时它是 3px + 8px 上边距 = 11px 的额外高度，
                  即使轮盘→数字被恒高盒抵消，总高仍会差 11px（方案稿标的第二层问题）。
                  绝对定位后它不再参与流式高度，两态总高完全相等。
                */}
              {started ? (
                <div className="wg-focus-track" aria-hidden="true">
                  {/* ★ 判据是 focusActive 而非 focusDegrade —— 与上方 focusDegrade 的用法相反，
                      这不是笔误，是两个变量问的是两个不同问题：
                        focusDegrade（= focusActive ‖ started）回答「这段专注还算不算在占用日程区」
                          → 暂停时日程仍该降级（V4.8 的修复意图）；
                        focusActive 回答「计时器此刻有没有在走」
                          → 暂停时必须为false，否则进度条会以满格品牌色显示，
                            视觉上等同于「还在跑」，与数字语义冲突。
                      原代码用 focusDegrade 判.progress，导致 .pause 这个类名**永远不可达**
                      （暂停时 focusDegrade 仍为 true）—— CSS 里没人写 .pause 不是忘了写，
                      而是写了也永远不会命中。此处改回 focusActive 后，
                      widget.css 里补的 .pause 规则才真正生效，两态才区分得开。 */}
                  <i style={{ width: `${pct}%` }} className={focusActive ? 'run' : 'pause'} />
                </div>
              ) : null}
            </div>
            <div className="wg-focus-btns">
              {/*
                ★★★ V4.11 按钮区重做（用户实拍要求）━━━━━━━━━━━━━━━━━━━━
                  原布局：空闲态也是「开始专注(2份宽) + 重置(1份宽)」两个按钮。
                  用户要求：
                    ① 去除重置
                    ② 开始专注按钮宽度铺满
                    ③ 点开始后出现「暂停、重置」两个**大小相同**的按钮，
                       颜色随当前院校
                  已与用户确认的语义（2026-10-06）：
                    - 空闲态（!focusDegrade）：只有「开始专注」铺满整行
                    - 运行/暂停态（focusDegrade）：「暂停 | 重置」两个等宽按钮
                    - 重置 = 停止并把剩余时间拨回满档（下方实现即是）
                  ★ 判据用 focusDegrade 而非 focusActive —— 暂停时也要能重置，
                    否则又回到 V4.8/V4.9/V4.11 连续三次的「判据错位」坑。
                  ★ picking 优先级最高：正在选时长时只显示「确定时长」，
                    此时不该出现暂停/重置（时长都没定）。
                */}
              {picking ? (
                <button type="button" className="wg-btn primary" onClick={() => void commitPicking()}>
                  确定时长
                </button>
              ) : !focusDegrade ? (
                /* 空闲态：单按钮铺满整行（.wg-btn 的 flex:1 在此即「铺满」，
                   因为容器里只有它一个 flex item）。无重置 —— 没什么可重置的。 */
                <button
                  type="button"
                  className="wg-btn primary"
                  onClick={() => setFocusActive(true)}
                >
                  开始专注
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="wg-btn primary"
                    onClick={() => setFocusActive((v) => !v)}
                  >
                    {focusActive ? '暂停' : '继续'}
                  </button>
                  <button
                    type="button"
                    className="wg-btn bordered"
                    onClick={() => {
                      const elapsed = focusTotalSec - focusLeft
                      // 已走完（停着且剩余 0）时点重置只是清显示，不得把同一 session 再记一遍
                      if ((focusActive || focusLeft > 0) && elapsed > 0) {
                        void focusAdd(elapsed).catch(() => {})
                      }
                      setFocusActive(false)
                      setFocusLeft(focusTotalSec)
                    }}
                  >
                    重置
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 激励语上沿：3px 全宽渐变分隔线（V4.25，样式见 .wg-motto-rule）。
          ★ V4.25.3：展开态由 `.wg-bd + .wg-motto-rule` 给出 6px 呼吸带 ——
          分隔线与激励语之间留出 4.9px（改前仅 1.9px，几乎贴着字）。
          6px 计入 report() 求和 → 窗口自动长高，不会裁切。 */}
      <div className="wg-motto-rule" />

      {/* V4.20：激励语艺术字条带 —— 放在主体（.wg-bd）与底栏（.wg-ft）之间。
          ① 激励语是内容不是 chrome，不该压在功能按钮下面；
          ② .wg-root 是 column flex，新增子元素自动参与 ResizeObserver 实测高度
             （autoFit 上报 → 主进程 setContentSize 贴合），窗口自动长高，
             不需要改主进程；探针 scripts/probe-widget-motto.cjs 实测总高不超
             WIDGET_MAX_H(490)、底栏仍在最底。
          ★ V4.25：data-text 与文本一致 —— .wg-motto::before 以 attr(data-text)
            复现同一层文字画垂直光照叠层（艺术字四层之③，视觉稿风险⑥）。 */}
      <div className="wg-motto" data-text="为了没有泪水的明天">为了没有泪水的明天</div>

      {/* 底栏 */}
      <div className="wg-ft">
        <button type="button" className="wg-ft quick" onClick={openQuickAdd}>
          ＋ 快捷添加
        </button>
        {/*
          ★ 必须传 'main'：不带参会走默认的 'settings'，点「主界面」被丢进设置页
            —— 用户反馈「主界面打开是设置界面，不是主界面」。头部 ⚙ 才是 settings。
        */}
        <button
          type="button"
          className="wg-ft open"
          onClick={() => {
            void widgetOpenSettings('main').catch((err) => {
              console.error('[widget] open main window failed:', err instanceof Error ? err.message : String(err))
            })
          }}
        >
          主界面
        </button>
      </div>
    </div>
  )
}

/** 挂载并把 --widget-alpha 默认值先注上，避免首帧闪一次不透明 */
applyUiPrefs(null)
applyAppearance(null)

const el = document.getElementById('app')
if (el) {
  createRoot(el).render(<App />)
}