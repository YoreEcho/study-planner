/**
 * V5.3 桌面挂件四边停靠的几何与判定（纯函数，不依赖 Electron）。
 *
 * 坐标语义：
 *   - `widgetPos` 永远描述 320×展开高的**自由卡片**位置，哪怕此刻处于贴边
 *     状态（此时它只是沿边滑动的锚点，防止收起/换边时跳回旧位置）；
 *   - 贴边后的真实窗口矩形由 dockRailRect / dockPeekRect 现算，绝不写回
 *     widgetPos.h，也不会污染 widgetCollapsed（旧折叠档仍由 94 世界管理）。
 */
import { clampWidgetRect, type WidgetBounds, type WorkArea } from './widgetBounds'

export type WidgetDockSide = 'top' | 'right' | 'bottom' | 'left'

export interface WidgetDockLayout {
  dock: WidgetDockSide | null
  peek: boolean
}

/** 贴边时收起的「书签细条」厚度 */
export const WIDGET_DOCK_RAIL = 42
/** 书签细条的长边 */
export const WIDGET_DOCK_RAIL_LONG = 168
/** 松手时距工作区边缘多少 px 以内视为“贴边” */
export const WIDGET_DOCK_SNAP = 18
/** 指针进入细条后展开 peek 的延迟（防误触） */
export const WIDGET_DOCK_HOVER_MS = 140
/** 指针离开 peek 后收起的延迟（给移动到关闭按钮的缓冲） */
export const WIDGET_DOCK_LEAVE_MS = 560
/** 鼠标命中细条/展开卡的容差 */
export const WIDGET_DOCK_HIT_PAD = 6

const SIDES: readonly WidgetDockSide[] = ['top', 'right', 'bottom', 'left']

export function isWidgetDockSide(value: unknown): value is WidgetDockSide {
  return typeof value === 'string' && (SIDES as readonly string[]).includes(value)
}

export function normalizeWidgetDock(value: unknown): WidgetDockSide | null {
  return isWidgetDockSide(value) ? value : null
}

/** 贴边细条的真实窗口尺寸（宽高随边切换） */
export function dockRailSize(side: WidgetDockSide): { w: number; h: number } {
  return side === 'left' || side === 'right'
    ? { w: WIDGET_DOCK_RAIL, h: WIDGET_DOCK_RAIL_LONG }
    : { w: WIDGET_DOCK_RAIL_LONG, h: WIDGET_DOCK_RAIL }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function maxRailLong(area: WorkArea): { longW: number; longH: number } {
  return {
    longW: Math.min(WIDGET_DOCK_RAIL_LONG, Math.max(0, area.width)),
    longH: Math.min(WIDGET_DOCK_RAIL_LONG, Math.max(0, area.height)),
  }
}

/** 贴边收起态（rail）：细条沿边排列，并在平行方向跟随卡片锚点居中 */
export function dockRailRect(
  anchor: WidgetBounds,
  side: WidgetDockSide,
  area: WorkArea,
  cardHeight: number
): WidgetBounds {
  const { longW, longH } = maxRailLong(area)
  const cardW = Math.min(320, Math.max(0, area.width))
  const cardH = Math.max(0, Math.min(cardHeight, area.height))
  if (side === 'left' || side === 'right') {
    const h = longH
    const y = clamp(
      Math.round(anchor.y + (cardH - h) / 2),
      area.y,
      area.y + Math.max(0, area.height - h)
    )
    const x = side === 'left' ? area.x : area.x + area.width - WIDGET_DOCK_RAIL
    return { x: Math.round(x), y, w: WIDGET_DOCK_RAIL, h }
  }
  const w = longW
  const x = clamp(
    Math.round(anchor.x + (cardW - w) / 2),
    area.x,
    area.x + Math.max(0, area.width - w)
  )
  const y = side === 'top' ? area.y : area.y + area.height - WIDGET_DOCK_RAIL
  return { x, y: Math.round(y), w, h: WIDGET_DOCK_RAIL }
}

/** 悬停展开态（peek）：320×内容高，贴对应边并覆盖在细条之上 */
export function dockPeekRect(
  anchor: WidgetBounds,
  side: WidgetDockSide,
  area: WorkArea,
  cardHeight: number
): WidgetBounds {
  const w = Math.min(320, Math.max(0, area.width))
  const h = Math.max(0, Math.min(Math.round(cardHeight), area.height))
  if (side === 'left' || side === 'right') {
    const y = clamp(anchor.y, area.y, area.y + Math.max(0, area.height - h))
    const x = side === 'left' ? area.x : area.x + area.width - w
    return { x: Math.round(x), y: Math.round(y), w, h }
  }
  const x = clamp(anchor.x, area.x, area.x + Math.max(0, area.width - w))
  const y = side === 'top' ? area.y : area.y + area.height - h
  return { x: Math.round(x), y: Math.round(y), w, h }
}

/**
 * 松手/移动结束后的贴边判定：离最近的边 ≤ threshold 才吸附，四角取最近边。
 * 返回 null 表示离四边都远 → 自由卡片。
 */
export function dockPickSide(
  rect: WidgetBounds,
  area: WorkArea,
  threshold: number = WIDGET_DOCK_SNAP
): WidgetDockSide | null {
  const distances: Array<{ side: WidgetDockSide; d: number }> = [
    { side: 'left', d: rect.x - area.x },
    { side: 'right', d: area.x + area.width - (rect.x + rect.w) },
    { side: 'top', d: rect.y - area.y },
    { side: 'bottom', d: area.y + area.height - (rect.y + rect.h) },
  ]
  let best = distances[0]
  for (const item of distances) {
    if (item.d < best.d) best = item
  }
  return best.d <= threshold ? best.side : null
}

/**
 * 从用户拖到的任意小矩形（可能是 320 卡，也可能是 42 细条）反推逻辑卡片锚点：
 * 以拖动后矩形的中心对齐 320×内容高 卡片并夹回工作区。
 */
export function dockAnchorFromRect(
  rect: WidgetBounds,
  area: WorkArea,
  cardHeight: number
): WidgetBounds {
  const w = Math.min(320, Math.max(0, area.width))
  const h = Math.max(0, Math.min(Math.round(cardHeight), area.height))
  const rectCenterX = rect.x + rect.w / 2
  const rectCenterY = rect.y + rect.h / 2
  const x = clamp(Math.round(rectCenterX - w / 2), area.x, area.x + Math.max(0, area.width - w))
  const y = clamp(Math.round(rectCenterY - h / 2), area.y, area.y + Math.max(0, area.height - h))
  return { x, y, w, h }
}

/** 把自由矩形夹回工作区后作为锚点（停靠时保持贴边侧的可见落点） */
export function dockAnchorFromCard(
  rect: WidgetBounds,
  area: WorkArea,
  cardHeight: number
): WidgetBounds {
  const w = Math.min(320, Math.max(0, area.width))
  const h = Math.max(0, Math.min(Math.round(cardHeight), area.height))
  const clamped = clampWidgetRect({ ...rect, w, h }, area)
  return { ...clamped, w, h }
}

/** 指针是否位于展开态/细条的命中区域（带少量容差） */
export function isPointInDockRect(
  x: number,
  y: number,
  rect: WidgetBounds,
  pad: number = WIDGET_DOCK_HIT_PAD
): boolean {
  return (
    x >= rect.x - pad &&
    x <= rect.x + rect.w + pad &&
    y >= rect.y - pad &&
    y <= rect.y + rect.h + pad
  )
}

/** 判断两个窗口矩形是否几乎一致（用于忽略程序自身 setBounds 触发的 moved） */
export function sameWidgetBounds(a: WidgetBounds, b: WidgetBounds, tolerance: number = 2): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.w - b.w) <= tolerance &&
    Math.abs(a.h - b.h) <= tolerance
  )
}
