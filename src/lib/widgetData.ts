/**
 * 桌面挂件数据派生纯函数（V4.1 阶段 2 · 规格文档第 4 节）
 *
 *铁律：纯模块 —— 不 import electron、不读全局、不写盘（周次 weeksRaw 只现算）。
 *
 * ★ 本模块的职责边界：**只做「已有纯函数的编排 + 一个缺失的小函数」**。
 *   派生计算一律复用 src/lib/ 的既有实现，严禁重写：
 *     - 下一节课程 ← todayScheduleRows()（courseSchedule.ts:107）
 *     - 教学周← currentTermWeek() / termWeekText()（termWeek.ts:42,59）
 *     - 倒计日       ← buildCountdownItems()（countdownUrgency.ts:67）
 *   唯一新增的是 `minutesUntilHM()`：规格要求先查 dateUtils.ts 是否已有分钟差函数，
 *   经逐条核对（hmDiff 只是两个 'HH:mm' 相减、diffDays 只到天粒度）**确认没有**
 *   「从当前时刻到某 'HH:mm' 还差几分钟」这一函数，故在此新写并补单测。
 */
import type {
  CourseEntry,
  HolidayDay,
  ImportantDay,
  PlanEntry,
  TermSettings,
  WidgetSections
} from '../types'
import { todayScheduleRows } from './courseSchedule'
import { currentTermWeek } from './termWeek'
import { buildCountdownItems, type CountdownItem } from './countdownUrgency'
import { hmToMinutes, weekdayName, weekdayOf } from './dateUtils'

/** 挂件要展示的「下一节」信息 */
export interface WidgetNextClass {
  title: string
  /** 'HH:mm - HH:mm' */
  timeRange: string
  location: string
  /** 距开始的分钟数；已开始（<= 0）时为 0 */
  minutesLeft: number
  /** 是否正在进行中（now 落在 start~end 之间） */
  inProgress: boolean
}

/** 挂件渲染所需的全部派生输入 */
export interface WidgetDataInput {
  plans: PlanEntry[]
  courses: CourseEntry[]
  days: ImportantDay[]
  term: TermSettings | null
  holidayDays: Record<string, HolidayDay>
  /** UiPrefs.courseAdvanceMinutes（课程现算的提醒提前量；不影响展示） */
  courseAdvanceMinutes: number
  /** 今天 'YYYY-MM-DD' */
  today: string
  /** 当前 'HH:mm' */
  nowHm: string
}

/**
 * 从某个 'HH:mm' 到当前时刻的分钟差（**新增**，dateUtils.ts 无同款函数）。
 *
 * 语义：`target - now`，单位分钟，可正可负。
 * - 目标已过 → 负数（例：目标 08:00、现在 10:10 → -130）
 * - 跨零点条目（endTime < startTime）→ 自动 +1440 归一到「次日」，与
 *   PlanEntry 中「跨零点条目归属开始日」的约定一致
 * - 任一参数不可解析 → 返回 null（调用方须显式处理，不静默当 0）
 */
export function minutesUntilHM(target: string, now: string): number | null {
  const t = hmToMinutes(target)
  const n = hmToMinutes(now)
  if (t === null || n === null) return null
  let diff = t - n
  if (diff < -1440 + 1) diff += 1440 // 目标已过且跨零点 → 视作次日
  return diff
}

/** 'HH:mm - HH:mm'（视觉稿 :351 的 `10:10 - 12:00` 格式） */
function formatTimeRange(startTime: string, endTime: string): string {
  const s = hmToMinutes(startTime) === null ? '' : startTime
  const e = hmToMinutes(endTime) === null ? '' : endTime
  return `${s} - ${e}`.trim()
}

/**
 * 今日日程行 → 「下一节」。
 *
 * 复用 todayScheduleRows()（已含：计划 + 课程合并、周次过滤、假日停课、去重、按开始时间升序）。
 * 判定「下一节」：取**尚未结束**的第一行；
 *  - 该行开始时间还没到 → minutesLeft 为正（视觉稿「还有 48 分钟」）
 *  - 该行正在进行中 → inProgress=true，minutesLeft 记0（视觉稿计时中态降级为次要信息）
 * 今日已无未结束条目 → null（渲染层走空态）
 */
export function pickNextClass(input: WidgetDataInput): WidgetNextClass | null {
  const rows = todayScheduleRows(
    input.plans,
    input.courses,
    input.today,
    input.term,
    input.courseAdvanceMinutes,
    input.holidayDays
  )
  if (rows.length === 0) return null

  const nowMin = hmToMinutes(input.nowHm)
  // nowHm 不可解析（理论上不会，见 dateUtils 的 pad2 契约）→ 无法判定时间，
  // 直接回落「今日无未结束条目」，由渲染层走空态，绝不猜。
  if (nowMin === null) return null

  // 找出第一条「结束时间还没到」的行。跨零点条目 endTime<startTime 时结束点需 +1440。
  for (const row of rows) {
    const startMin = hmToMinutes(row.startTime)
    const endMin = hmToMinutes(row.endTime)
    if (startMin === null || endMin === null) continue
    const effectiveEnd = endMin < startMin ? endMin + 1440 : endMin
    if (nowMin >= effectiveEnd) continue

    const startsInFuture = startMin > nowMin
    return {
      title: row.title,
      timeRange: formatTimeRange(row.startTime, row.endTime),
      location: row.location ?? '',
      minutesLeft: startsInFuture ? startMin - nowMin : 0,
      inProgress: !startsInFuture
    }
  }
  return null
}

/**
 * 头部教学周文案：「第 N 教学周 · 周X」（视觉稿 :338的 `第 7 教学周 · 周一`）。
 *
 * 复用 currentTermWeek() 取周次；周次**只在渲染层现算，绝不写回数据文件**（项目铁律）。
 * - phase='in'   → `第 N 教学周 · 周X`
 * - phase='before' → 距开学天数（复用 diffDays 语义，文案 `距开学 N 天`）
 * - phase='after'  → `学期已结束`
 */
export function widgetTermWeekText(term: TermSettings | null, today: string): string {
  if (!term) return '未设置学期'
  const info = currentTermWeek(term.startDate, today, term.weeks)
  const weekday = weekdayName(weekdayOf(today))
  if (info.phase === 'in' && info.week != null) return `第 ${info.week} 教学周 · ${weekday}`
  if (info.phase === 'after') return '学期已结束'
  // before：距开学天数（现算，不落盘）
  const diff = Math.round(
    (new Date(`${term.startDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000
  )
  return Number.isFinite(diff) ? `距开学 ${diff} 天` : '尚未开学'
}

/**
 * 倒计日：复用 buildCountdownItems() 取**最近一条未来/今天**的条目。
 *
 * ★ 语义变更（历史）：buildCountdownItems 早年把已过条目排最后再 slice，所以
 *   「第一条若已过期」曾等价于「全部过期」。现在 buildCountdownItems 已在入口
 *   过滤 remain < 0，items 里不可能有已过条目 → 第一条必然是今天或未来。
 *   于是 `if (first.remain < 0) return null` 变成不可达分支，**保留作防御**：
 *   它与 buildCountdownItems 里的过滤是同一判据的两处实现，万一将来其中一处
 *   被改动（例如给 buildCountdownItems 加「含已过」的参数），这里仍能兜住，
 *   不会把一条已过期目送到挂件上渲染成「还有 -3 天」。
 *
 * 全部已过期（或全部非法日期）时 items 为空 → first 为 undefined → 返回 null
 * （不渲染该模块）。
 */
export function pickCountdown(days: ImportantDay[], today: string): CountdownItem | null {
  const items = buildCountdownItems(days, today, 5)
  const first = items[0]
  if (!first) return null
  // 防御性保留：buildCountdownItems 已过滤 remain < 0，正常不可达（见上方 docstring）
  if (first.remain < 0) return null
  return first
}

/**
 * 专注计时：剩余秒数 → 'MM:SS'（视觉稿 :383 的 `25:00`）。
 * 超过 1 小时仍按分钟累加（99:59 上限式对齐，不做小时分段 —— 稿子未要求）。
 */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const totalMinutes = Math.floor(s / 60)
  const rest = s % 60
  // minutesToHM 会把 ≥60 分钟卷回小时数，故此处只取商、余自行拼接
  return `${String(totalMinutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

/** 专注计时：已过秒数 → 环形进度百分比（0~100，视觉稿 :380 的 `0%` / :444 的 `30%`） */
export function focusPercent(elapsedSec: number, totalSec: number): number {
  if (totalSec <= 0) return 0
  const pct = (elapsedSec / totalSec) * 100
  if (!Number.isFinite(pct)) return 0
  return Math.max(0, Math.min(100, Math.round(pct)))
}

/** 快捷添加的四种类型胶囊（视觉稿 :478-481）→ 落库的type 取值 */
export const QUICK_ADD_TYPES = [
  { key: 'plan', label: '计划', entryType: 'custom' },
  { key: 'course', label: '课程', entryType: 'course' },
  { key: 'exam', label: '考试', entryType: 'exam' },
  { key: 'day', label: '日子', entryType: 'custom' }
] as const

/* =============================================================
 * 专注时长（轮盘选择器）取值契约 —— 视觉稿第 2 节
 * ---------------------------------------------------------------
 * 范围 5–120 分钟、步长 5，共 24 档；默认 25（番茄钟经典值，也是硬编码时代的取值）。
 *
 * ⚠️ 同名实现在 electron/uiPrefs.ts 另有一份（snapFocusMinutes5），用于**落盘**
 *    归一化。两份公式必须保持一致 —— 那边 electron 侧不便依赖本渲染层模块，
 *    故按项目既有惯例（snapAdvance5 同理）各留一份，并在注释里互指。
 *    改公式时两处都要改，否则会出现「界面显示 45、落盘被夹成别的数」。
 * ============================================================= */
/** 专注时长下限（分钟） */
export const FOCUS_MINUTES_MIN = 5
/** 专注时长上限（分钟） */
export const FOCUS_MINUTES_MAX = 120
/** 步长（分钟） */
export const FOCUS_MINUTES_STEP = 5
/** 缺省时长（分钟） */
export const FOCUS_MINUTES_DEFAULT = 25

/** 轮盘全部可选值：[5, 10, …, 120]，共 24 档 */
export function focusDurationOptions(): number[] {
  const out: number[] = []
  for (let v = FOCUS_MINUTES_MIN; v <= FOCUS_MINUTES_MAX; v += FOCUS_MINUTES_STEP) out.push(v)
  return out
}

/**
 * 专注时长归一化：先夹到 [5, 120]，再 snap 到 5 的倍数。
 *
 * 为什么 NaN 必须显式挡掉：Math.max(5, NaN) 得 NaN，Math.round(NaN) 仍是 NaN，
 * 一旦漏到 UI 就会渲染出 `NaN:00`，且乘以 60 后环形进度会算出 NaN% 让 SVG 整体不描边。
 *
 * @param v 原始值（可能来自磁盘 / IPC，类型不可信）
 * @param fallback 非法输入时的回落值
 */
export function snapFocusMinutes(v: unknown, fallback: number = FOCUS_MINUTES_DEFAULT): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  const clamped = Math.min(FOCUS_MINUTES_MAX, Math.max(FOCUS_MINUTES_MIN, v))
  return Math.round(clamped / FOCUS_MINUTES_STEP) * FOCUS_MINUTES_STEP
}

/** 分钟 → 'MM:00'（视觉稿 :617 的 `45:00` 选中大数字） */
export function focusMinutesToClock(minutes: number): string {
  if (!Number.isFinite(minutes)) return '25:00'
  const m = Math.max(0, Math.round(minutes))
  return `${String(m).padStart(2, '0')}:00`
}

/* =============================================================
 * 折叠态三级降级链 —— 视觉稿第 1 节
 * ============================================================= */

/** 折叠态当前显示的信息来源 */
export type CollapsedSource =
  /** ① 今日日程（有未结束的下一节） */
  | 'schedule'
  /** ② 倒计日（今日无日程，但有未来的重要日子） */
  | 'countdown'
  /** ③ 专注计时（既无日程也无倒计日 —— 恒有值，绝对兜底） */
  | 'focus'
  /** 三模块都被用户关掉了，没有任何东西可显示 */
  | 'none'

/**
 * 折叠态该显示什么 —— 三级降级链的唯一决策点。
 *
 * 优先级：① 今日日程 → ② 倒计日 → ③ 专注计时。
 *
 * ★★ 每一级都必须同时满足「模块开着」**和**「有有效数据」两个条件 ━━━━━━━━━━━━━
 *    只判数据不判开关：用户明明在设置里关掉了「倒计日」，折叠态却还在显示倒计日 ——
 *    与 WidgetSections 的契约（types.ts「关闭的模块**整块不渲染**」）自相矛盾。
 *    只判开关不判数据：开了「下一节」但今天没课，折叠态会渲染出没有内容的空壳。
 *
 * 'none' 只在三模块全关时可达（focus 恒有值，只要它开着就永不降级到 none）。
 *
 * @param sections 用户勾选的模块开关
 * @param hasNext 今日是否还有未结束的日程
 * @param hasCountdown 是否有未来的重要日子
 */
export function pickCollapsedSource(
  sections: WidgetSections,
  hasNext: boolean,
  hasCountdown: boolean
): CollapsedSource {
  if (sections.schedule && hasNext) return 'schedule'
  if (sections.countdown && hasCountdown) return 'countdown'
  if (sections.focus) return 'focus'
  return 'none'
}