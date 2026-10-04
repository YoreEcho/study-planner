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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { applyUiPrefs } from './theme/uiPrefs'
import {
  courseList,
  daysList,
  holidayGet,
  onWidgetRefresh,
  planCreate,
  planList,
  termGet,
  uiGetPrefs,
  uiSetPrefs,
  widgetAutoFit,
  widgetOpenSettings,
  widgetSetCollapsed,
  widgetSetInputMode,
  daysCreate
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
import type { CountdownItem } from './lib/countdownUrgency'
import type { WidgetSections } from './types'

/** 环形周长：2πr，r=27 → 169.6（稿子 :378 的 stroke-dasharray，逐项照抄） */
const RING_CIRCUMFERENCE = 169.6
/**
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
 * ★★★ V4.3.3 常驻三行：可视高必须是**字面量 72**，不能写 `WHEEL_ROW_H * 3` ━━━
 *   72px 里装的是「**完整 2 行 + 上下各露 22px**」，不是 3 个整行（那是 84px）。
 *   写 `* 3` 会得到 VIS_H=84、VIS_TOP=28，而 CSS 的 `.wg-wheel-band{top:22px}` 不动
 *   → 选中行比底衬低 6px，数字浮在底衬边缘。
 *   离屏探针实测（bandTop 300 − wheelTop 278 = 22）就是这个 22 的来源。
 *   ★ 后果是**探针抓不到**：band 与数字仍然重叠、只是没对齐，纯几何断言全绿。
 *     所以必须靠下面这条静态护栏把两个数字钉在一起。
 */
const WHEEL_VIS_H = 72
/** band 停留位 =(72-28)/2 = 22，与 CSS `.wg-wheel-band { top: 22px }` 同一事实 */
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
      <div className="wg-wheel-band" />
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
            {v}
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
  const [collapsed, setCollapsed] = useState(false)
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

  /** 本轮专注的总秒数 —— 由用户选定的分钟数换算，不再是硬编码 25 分钟 */
  const focusTotalSec = focusMinutes * 60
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
    void widgetSetInputMode(true)
    // 等窗口 focus 真正到手再聚焦输入框，否则首帧 focus 会落空
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 60)
    return () => {
      window.clearTimeout(timer)
      void widgetSetInputMode(false)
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
      // 内容自然高 = 各子块高度之和（.wg-hd + .wg-bd + .wg-ft）
      const natural = children.reduce((sum, el) => sum + el.getBoundingClientRect().height, 0)
      const h = Math.ceil(natural)
      // 折叠态由 setCollapsed 固定 56，不参与贴合；这里只在高度真的变了时才上报，
      // 避免与主进程来回写 bounds（虽然主进程有容差，但少一次 IPC 更干净）
      if (h > 0 && (force || Math.abs(h - last) > 1)) {
        last = h
        void widgetAutoFit(h)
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

  const toggleCollapsed = useCallback((next: boolean): void => {
    setCollapsed(next)
    void widgetSetCollapsed(next)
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

  // 「专注中」时把日程区降为次要：视觉稿 :456-458 的极简单行样式
  const scheduleBlock = useMemo(() => {
    if (focusActive) {
      // 稿子 :456-458：日程区降为次要 —— 无底色、无内边距，只剩一行小字
      const startHm = next ? next.timeRange.split(' - ')[0] : ''
      return (
        <div className="m">
          下一节 {startHm} · {next?.title ?? '今日暂无安排'}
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
  }, [focusActive, next])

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
          num: String(Math.max(0, c.remain)),
          unit: '天'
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

  // ---------- 折叠态（稿子 :236-266 方案 B 统一骨架）----------
  if (collapsed) {
    return (
      <div className={`wg-root wg-cb${collapsedView.mode}`} ref={rootRef} style={{ opacity: alpha }}>
        <div className="wg-collapsed">
          {/* 双行结构：上行交代语境、下行给焦点。名字再长也由 CSS ellipsis 兜住（min-width:0） */}
          <div className="wg-cd-stack">
            <span className="up">{collapsedView.up}</span>
            <span className="dn">
              {collapsedView.name !== '' && <span className="nm">{collapsedView.name}</span>}
              {collapsedView.num !== '' && <span className="n">{collapsedView.num}</span>}
              {collapsedView.unit !== '' && <span className="u">{collapsedView.unit}</span>}
            </span>
          </div>
          <button type="button" className="wg-exp" onClick={() => toggleCollapsed(false)}>
            展开 ▴
          </button>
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
  // 与常驻态共用同一套骨架，只把焦点切给计时器：环形转绿 + 日程降为次要 + 按钮变「暂停/结束」
  // ★ 选择态要把「怎么确定」写在标签上：确认入口是进度环（变✓），没有独立按钮，
  //   不说清楚的话用户会以为轮盘转完就自动生效，然后困惑为什么不生效。
  const focusLabel = focusActive ? '专注中' : picking ? '待确认 · 点✓保存' : '专注时长 · 滚轮可调'
  const elapsed = focusTotalSec - focusLeft
  const pct = focusPercent(elapsed, focusTotalSec)
  const dashOffset = RING_CIRCUMFERENCE * (1 - pct / 100)

  return (
    <div className="wg-root" ref={rootRef} style={{ opacity: alpha }}>
      {/* 头部：教学周 + 三个 22px 图标按钮 */}
      <div className="wg-hd">
        <span className="wk">{weekText}</span>
        <span className="sp" />
        <button type="button" className="wg-icobtn" title="折叠" onClick={() => toggleCollapsed(true)}>
          ▾
        </button>
        <button type="button" className="wg-icobtn" title="设置" onClick={() => void widgetOpenSettings()}>
          ⚙
        </button>
        <button type="button" className="wg-icobtn" title="关闭" onClick={() => toggleCollapsed(true)}>
          ✕
        </button>
      </div>

      <div className="wg-bd">
        {/* 模块1：下一节（勾选关闭则整块不渲染）*/}
        {sections.schedule && scheduleBlock}

        {sections.schedule && sections.countdown && <div className="wg-divider" />}

        {/* 模块2：倒计日 */}
        {sections.countdown &&
          (countdown ? (
            <div className="wg-day">
              <span className="n">{countdown.day.name}</span>
              <span className="d">
                还有 <b>{Math.max(0, countdown.remain)}</b> 天
              </span>
            </div>
          ) : (
            <div className="wg-day">
              <span className="n">暂无倒计日</span>
              <span className="d">—</span>
            </div>
          ))}

        {sections.focus && sections.schedule && <div className="wg-divider" />}

        {/* 模块3：专注计时 */}
        {sections.focus && (
          <div>
            <div className="wg-label">{focusLabel}</div>
            <div className="wg-focus">
              {/*
                ★ V4.3.3：进度环是「确定」按钮 —— picking 现在表示**有未落盘的改动**
                  （草稿值 ≠ 生效值），而不是「选择态开着」。
                  轮盘常驻后没有独立的确认按钮（那会多占一行 28px，撞 490 上限），
                  复用进度环最省高度。落盘的另一条路径是「点空白处」，见 FocusWheel。
                ★ 必须显式 no-drag：.wg-hd 是 drag 区，但 .wg-ring 在 .wg-bd 里，
                  理论上是安全的；仍写明是为了不依赖「当前祖先链恰好没有 drag」这种巧合。
              */}
              <div
                className={`wg-ring${picking ? ' picking' : ''}`}
                role={picking ? 'button' : undefined}
                title={picking ? '确定时长' : undefined}
                onClick={picking ? () => void commitPicking() : undefined}
              >
                {picking ? (
                  // 选择态下环心显示 ✓ 而不是 0%：此时环已经不是进度指示器了
                  <div className="txt ok">✓</div>
                ) : (
                  <>
                    <svg width="64" height="64" viewBox="0 0 64 64">
                      <circle className="rbg" cx="32" cy="32" r="27" />
                      <circle
                        className={`rf${focusActive ? ' running' : ''}`}
                        cx="32"
                        cy="32"
                        r="27"
                        strokeDasharray={RING_CIRCUMFERENCE}
                        strokeDashoffset={dashOffset}
                      />
                    </svg>
                    <div className="txt" style={focusActive ? { color: 'var(--ok)' } : undefined}>
                      {pct}%
                    </div>
                  </>
                )}
              </div>
              <div className={`wg-focus-mid${focusActive ? ' timing' : ''}`}>
                {/*
                  ★★ V4.3.3 轮盘**常驻**，倒计时数字只在计时中出现 ━━━━━━━━━━━━━
                    上一版是「点数字→ 浮层轮盘盖住数字」，用户反馈「位置还是改变了」。
                    根因（复盘）：浮层保住了 .tm 的**元素盒**，但用户看到的是**墨迹** ——
                    「25:00」被「25」替换本身就是内容变化，观感上位置必然变。
                    「点开/收起」与「位置不变」本质上互斥，所以现在：
                      - 未计时：卡片里**一直是轮盘**（不用点），改时长靠滚轮/拖动
                      - 计时中：轮盘换成倒计时数字（此时改时长会冲掉进度，故不给入口）
                */}
                {focusActive ? (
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
            </div>
            <div className="wg-focus-btns">
              {/*
                ★ 选择态下主按钮**变成确认按钮**，而不是「先落盘再开始」━━━━━━
                  试过「点开始专注 = commit + start」，但 commit 是异步的：
                  写盘回来后 setFocusMinutes 触发归零 effect（.wg-focus 上方那条），
                  会把刚 setFocusActive(true) 起来的计时又打回 false ——
                  表现为「点开始，计时闪一下就没了」。竞态，不是 UI 问题。
                */}
              {picking ? (
                <button type="button" className="wg-btn primary" onClick={() => void commitPicking()}>
                  确定时长
                </button>
              ) : (
                <button
                  type="button"
                  className="wg-btn primary"
                  onClick={() => setFocusActive((v) => !v)}
                >
                  {focusActive ? '暂停' : focusLeft < focusTotalSec ? '继续' : '开始专注'}
                </button>
              )}
              <button
                type="button"
                className="wg-btn"
                onClick={() => {
                  setFocusActive(false)
                  setFocusLeft(focusTotalSec)
                }}
              >
                {focusActive ? '结束' : '重置'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 底栏 */}
      <div className="wg-ft">
        <button type="button" className="wg-ft quick" onClick={openQuickAdd}>
          ＋ 快捷添加
        </button>
        {/*
          ★ 必须传 'main'：不带参会走默认的 'settings'，点「主界面」被丢进设置页
            —— 用户反馈「主界面打开是设置界面，不是主界面」。头部 ⚙ 才是 settings。
        */}
        <button type="button" className="wg-ft open" onClick={() => void widgetOpenSettings('main')}>
          主界面
        </button>
      </div>
    </div>
  )
}

/** 挂载并把 --widget-alpha 默认值先注上，避免首帧闪一次不透明 */
applyUiPrefs(null)

const el = document.getElementById('app')
if (el) {
  createRoot(el).render(<App />)
}