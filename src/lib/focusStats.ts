/**
 * 专注时长统计纯函数库（V4.16 主界面「专注时长」卡）
 * ============================================================
 * 职责：把 userData/data/focus-days.json 的稀疏表（键 'YYYY-MM-DD' → 秒）
 * 换算成图表可直接映射的序列与 SVG 几何。主界面 FocusSection 只做映射，
 * 主进程完全不碰本文件 —— 所有数值逻辑集中在此，便于单测。
 *
 * ⚠️ 零运行时 import：主进程与渲染层都不 import 它（主进程只经 store/ipc 落盘，
 *    渲染层经 FocusSection 用），保持纯洁净是可测性前提。
 *    下面唯一一条 import 是 `import type`（tsc 擦除，无运行时依赖）。
 *
 * 日期运算一律用 new Date(y, m-1, d) 本地构造，不用 UTC 时间戳换算 ——
 * 否则东八区会把「昨天 23:30」算成前一天，周视图跨月/跨年全错位。
 */
import type { FocusDayLog } from '../types'

/** 周视图天数：近 7 天（含今天） */
export const FOCUS_WEEK_DAYS = 7
/** 月视图月数：近 6 个自然月（含本月） */
export const FOCUS_MONTH_COUNT = 6
/** 图表 viewBox 宽（组件禁出现字面量，一律引用本常量） */
export const FOCUS_CHART_W = 300
/** 图表 viewBox 高 */
export const FOCUS_CHART_H = 100
/**
 * rail 单卡态（V4.17 E1 策略 B）图表 viewBox 高的 clamp 上下限。
 * FocusSection 的 fill prop 按盒子实测 {w,h} 反推 chartH 后夹在本区间：
 * 下限 100 = 非 fill 态的基准高（矮卡也不低于它），上限 400 防无限拉长。
 *
 * ★ V4.17 修复轮：上限 260 → 400。260 把 1920×1080（实测 raw=376）这个
 *   主流分辨率就咬住了 —— svg（340×260）在 340×426 的盒里 xMidYMid 居中，
 *   上下各留 ~66px 带（探针实测留带 65.7px），图表明明有空间却填不满。
 *   上限本该只在极端大屏咬合；400 覆盖 1080p 的 376 并留 ~6% headroom，
 *   2560×1440 档实测 raw 是否咬合见 scripts/probe-focus-card.cjs 汇总表。
 */
export const RAIL_CHART_MIN_H = 100
export const RAIL_CHART_MAX_H = 400

/** 单个数据点：一天（周视图）或一个自然月（月视图） */
export interface FocusPoint {
  key: string // 'YYYY-MM-DD'（周）或 'YYYY-MM'（月）
  label: string // 'M-D' / '今日'（周）或 'M月' / '本月'（月）
  seconds: number // 累计秒数
  highlight: boolean // 今天 / 本月高亮（柱 fill-opacity .9 + 轴标签 --warn）
}

/** SVG 几何（纯数字；组件只做映射，不在此处算任何值） */
export interface FocusChartGeometry {
  /** 每根柱的盒子；零值 h=0（组件据此跳过渲染，不画 0 高度的柱） */
  bars: { x: number; y: number; w: number; h: number }[]
  /** 平均折线的 y（7 日平均 / 近 6 月平均） */
  avgLineY: number
  /** 平均秒数（供折线右端「均 N」标签取整） */
  avgSeconds: number
  plotTop: number
  plotBottom: number
  plotLeft: number
  plotRight: number
}

/** 补零：1 → '01'（与 dateUtils.pad2 同规则，但本文件零 import，自含一份） */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/**
 * 以 todayKey 结尾的 n 个日期键（本地日期运算）。
 * 跨月/跨年正确：todayKey='2026-01-01', n=7 → ['2025-12-26', …, '2026-01-01']。
 */
export function dayKeysEndingAt(todayKey: string, n: number): string[] {
  const [y, m, d] = todayKey.split('-').map(Number)
  const keys: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    // setDate 会自然跨月/跨年（含闰年），无需自己算进位
    const dt = new Date(y, m - 1, d - i)
    keys.push(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`)
  }
  return keys
}

/**
 * 以 todayKey 所在月结尾的 n 个月键 'YYYY-MM'（跨年正确）。
 * todayKey='2026-01-15', n=6 → ['2025-08', …, '2026-01']。
 */
export function monthKeysEndingAt(todayKey: string, n: number): string[] {
  const [y, m] = todayKey.split('-').map(Number)
  const keys: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(y, m - 1 - i, 1)
    keys.push(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`)
  }
  return keys
}

/** 周视图序列：近 7 天每日分钟数；今天 label='今日' 且 highlight=true，其余 'M-D' */
export function buildWeekSeries(log: FocusDayLog, todayKey: string): FocusPoint[] {
  return dayKeysEndingAt(todayKey, FOCUS_WEEK_DAYS).map((key) => ({
    key,
    label: key === todayKey ? '今日' : `${Number(key.slice(5, 7))}-${Number(key.slice(8, 10))}`,
    seconds: log[key] ?? 0,
    highlight: key === todayKey
  }))
}

/** 月视图序列：近 6 个自然月汇总；本月 label='本月' 且 highlight=true，其余 'M月' */
export function buildMonthSeries(log: FocusDayLog, todayKey: string): FocusPoint[] {
  const thisMonth = todayKey.slice(0, 7)
  return monthKeysEndingAt(todayKey, FOCUS_MONTH_COUNT).map((mk) => {
    // 该月所有日期键累加（稀疏表：只遍历表内存在的日期，不做 31 次查表）
    let seconds = 0
    for (const [k, v] of Object.entries(log)) {
      if (k.slice(0, 7) !== mk) continue
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue
      seconds += v
    }
    return {
      key: mk,
      label: mk === thisMonth ? '本月' : `${Number(mk.slice(5, 7))}月`,
      seconds,
      highlight: mk === thisMonth
    }
  })
}

/** 算术平均；空数组 → 0（调用方全是可视序列，不会空，但兜底不可少） */
export function averageSeconds(values: readonly number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

/** 全表总秒数（脏值跳过：非有限数 / 负数不计入） */
export function totalFocusSeconds(log: FocusDayLog): number {
  let total = 0
  for (const v of Object.values(log)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue
    total += v
  }
  return total
}

/** 秒 → 分钟（四舍五入；UI 只展示整数分钟） */
export function toFocusMinutes(seconds: number): number {
  return Math.round(seconds / 60)
}

/**
 * 展示用分钟文本（带「分钟」后缀）：'45 分钟' / '0 分钟' / '＜1 分钟'
 *
 * ★ 0<秒<60 开区间显示「＜1 分钟」（全角 ＜，与中文文案风格一致）：
 *   有记录但不足 1 分钟时四舍五入成「0 分钟」，会让用户以为没专注
 *   （V4.17 用户决断）。seconds===0 仍显示「0 分钟」（准确，不动）；
 *   seconds>=60 行为完全不变。分钟换算唯一来源仍是 toFocusMinutes。
 */
export function formatFocusMinutes(seconds: number): string {
  if (seconds > 0 && seconds < 60) return '＜1 分钟'
  return `${toFocusMinutes(seconds)} 分钟`
}

/**
 * 图表内数值用分钟文本（无「分钟」后缀，柱顶数值/均值/统计数字直接渲染）：
 * '45' / '0' / '＜1' —— 与 formatFocusMinutes 同一开区间口径，
 * 只是不重复「分钟」二字（这些位置的单位由相邻 UI 元素或语境给出）。
 */
export function focusMinutesText(seconds: number): string {
  if (seconds > 0 && seconds < 60) return '＜1'
  return String(toFocusMinutes(seconds))
}

/* 图表内边距：左右各 6、上 14（留给柱顶数值）、下 16（留给 x 标签） */
const PAD_LEFT = 6
const PAD_RIGHT = 6
const PAD_TOP = 14
const PAD_BOTTOM = 16

/**
 * 由数据点算 SVG 几何（纯数字，零副作用）。
 * - slotW = (CHART_W - 12) / n；柱宽 barW = min(slotW * 0.5, 22)，柱在 slot 内居中；
 * - y 上限 maxScale = max(maxValue, avg) * 1.15（留 15% 余量防柱顶贴边），
 *   全 0 时 maxScale = 1 防除零；
 * - 零值点 h = 0（组件据此不画柱、不标数值，仅保留 x 轴标签）。
 *
 * chartH 入参 = viewBox 高。默认 FOCUS_CHART_H（窄窗三卡态原行为逐字不变）；
 * rail 单卡态由 FocusSection（fill prop）按盒子实测宽高比动态传入（策略 B），
 * 内部所有原 FOCUS_CHART_H 引用一律改入参 —— 但 x 轴标签基线仍是 chartH - 4
 * （2026-10-18 探针结论：-2 时 11px 字降部会超出 viewBox 底边被裁）。
 */
export function focusChartGeometry(
  points: readonly FocusPoint[],
  chartH: number = FOCUS_CHART_H
): FocusChartGeometry {
  const plotLeft = PAD_LEFT
  const plotRight = FOCUS_CHART_W - PAD_RIGHT
  const plotTop = PAD_TOP
  const plotBottom = chartH - PAD_BOTTOM
  const plotH = plotBottom - plotTop
  // n=0 时 slotW 会 Infinity，兜底按 1 个 slot（bars 仍为空数组，组件不渲染）
  const n = Math.max(1, points.length)
  const slotW = (FOCUS_CHART_W - PAD_LEFT - PAD_RIGHT) / n
  const barW = Math.min(slotW * 0.5, 22)
  let maxValue = 0
  for (const p of points) {
    if (p.seconds > maxValue) maxValue = p.seconds
  }
  const avgSeconds = averageSeconds(points.map((p) => p.seconds))
  const peak = Math.max(maxValue, avgSeconds)
  const maxScale = peak > 0 ? peak * 1.15 : 1
  const bars = points.map((p, i) => {
    const h = p.seconds > 0 ? (p.seconds / maxScale) * plotH : 0
    const x = plotLeft + i * slotW + (slotW - barW) / 2
    return { x, y: plotBottom - h, w: barW, h }
  })
  const avgLineY = plotBottom - (avgSeconds / maxScale) * plotH
  return { bars, avgLineY, avgSeconds, plotTop, plotBottom, plotLeft, plotRight }
}
