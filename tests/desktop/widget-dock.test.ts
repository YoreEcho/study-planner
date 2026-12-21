import { describe, expect, it } from 'vitest'
import {
  WIDGET_DOCK_HIT_PAD,
  WIDGET_DOCK_RAIL,
  WIDGET_DOCK_RAIL_LONG,
  WIDGET_DOCK_SNAP,
  dockAnchorFromCard,
  dockAnchorFromRect,
  dockPeekRect,
  dockPickSide,
  dockRailRect,
  dockRailSize,
  isPointInDockRect,
  isWidgetDockSide,
  normalizeWidgetDock,
  sameWidgetBounds,
} from '../../src/lib/widgetDock'
import type { WorkArea } from '../../src/lib/widgetBounds'

const AREA: WorkArea = { x: 0, y: 0, width: 1920, height: 1040 }
const ANCHOR = { x: 1400, y: 500, w: 320, h: 420 }

describe('V5.3 widgetDock 纯几何', () => {
  it('归一化四种边，非法值回落 null', () => {
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      expect(isWidgetDockSide(side)).toBe(true)
      expect(normalizeWidgetDock(side)).toBe(side)
    }
    for (const bad of [null, undefined, '', 'center', 42, {}, []]) {
      expect(normalizeWidgetDock(bad)).toBeNull()
    }
  })

  it('rail 尺寸随边切换：左右竖条、上下横条', () => {
    expect(dockRailSize('left')).toEqual({ w: WIDGET_DOCK_RAIL, h: WIDGET_DOCK_RAIL_LONG })
    expect(dockRailSize('right')).toEqual({ w: WIDGET_DOCK_RAIL, h: WIDGET_DOCK_RAIL_LONG })
    expect(dockRailSize('top')).toEqual({ w: WIDGET_DOCK_RAIL_LONG, h: WIDGET_DOCK_RAIL })
    expect(dockRailSize('bottom')).toEqual({ w: WIDGET_DOCK_RAIL_LONG, h: WIDGET_DOCK_RAIL })
  })

  it('四边 rail 贴住工作区对应边，并夹在工作区内', () => {
    expect(dockRailRect(ANCHOR, 'left', AREA, 420)).toEqual({
      x: 0,
      y: 626,
      w: WIDGET_DOCK_RAIL,
      h: WIDGET_DOCK_RAIL_LONG,
    })
    expect(dockRailRect(ANCHOR, 'right', AREA, 420)).toMatchObject({ x: 1878, w: 42, h: 168 })
    expect(dockRailRect(ANCHOR, 'top', AREA, 420)).toMatchObject({ y: 0, w: 168, h: 42 })
    expect(dockRailRect(ANCHOR, 'bottom', AREA, 420)).toMatchObject({ y: 998, w: 168, h: 42 })
    // 锚点在左上角时细条不会被溢出
    expect(dockRailRect({ x: -999, y: -999, w: 320, h: 420 }, 'left', AREA, 420).y).toBe(0)
    expect(dockRailRect({ x: 5000, y: 5000, w: 320, h: 420 }, 'bottom', AREA, 420).x).toBe(1920 - 168)
  })

  it('四边 peek 贴边覆盖并完整落在工作区内', () => {
    expect(dockPeekRect(ANCHOR, 'left', AREA, 420)).toEqual({ x: 0, y: 500, w: 320, h: 420 })
    expect(dockPeekRect(ANCHOR, 'right', AREA, 420)).toEqual({ x: 1600, y: 500, w: 320, h: 420 })
    expect(dockPeekRect(ANCHOR, 'top', AREA, 420)).toEqual({ x: 1400, y: 0, w: 320, h: 420 })
    expect(dockPeekRect(ANCHOR, 'bottom', AREA, 420)).toEqual({ x: 1400, y: 620, w: 320, h: 420 })
    // 超高内容按工作区夹住
    expect(dockPeekRect({ x: 1400, y: 900, w: 320, h: 1200 }, 'bottom', AREA, 1200).y).toBe(0)
    expect(dockPeekRect({ x: 1400, y: 900, w: 320, h: 1200 }, 'bottom', AREA, 1200).h).toBe(1040)
  })

  it('松手贴边判定取最近边，四角取最小距离，过远返回 null', () => {
    expect(dockPickSide({ x: 6, y: 400, w: 320, h: 420 }, AREA)).toBe('left')
    expect(dockPickSide({ x: 1588, y: 400, w: 320, h: 420 }, AREA)).toBe('right')
    expect(dockPickSide({ x: 700, y: 4, w: 320, h: 420 }, AREA)).toBe('top')
    expect(dockPickSide({ x: 700, y: 612, w: 320, h: 420 }, AREA)).toBe('bottom')
    // 左上角离两条边都 1px：按最小距离（去重后仍应返回合法边），不要返回 null
    expect(['left', 'top']).toContain(dockPickSide({ x: 1, y: 1, w: 320, h: 420 }, AREA))
    expect(dockPickSide({ x: 700, y: 400, w: 320, h: 420 }, AREA)).toBeNull()
    expect(
      dockPickSide({ x: WIDGET_DOCK_SNAP + 1, y: 400, w: 320, h: 420 }, AREA)
    ).toBeNull()
  })

  it('从拖动后的 rail 中心反推卡片锚点并夹回工作区', () => {
    const rail = { x: 1878, y: 600, w: 42, h: 168 }
    const anchor = dockAnchorFromRect(rail, AREA, 420)
    expect(anchor).toEqual({ x: 1600, y: 474, w: 320, h: 420 })
    expect(anchor.y + anchor.h / 2).toBeCloseTo(rail.y + rail.h / 2, 5)
    // 贴近右边缘拖动：锚点不应超出工作区
    const farRight = dockAnchorFromRect({ x: 1878, y: -80, w: 42, h: 168 }, AREA, 420)
    expect(farRight.x).toBe(1600)
    expect(farRight.y).toBe(0)
  })

  it('自由卡片锚点校正尺寸并夹回工作区', () => {
    const anchor = dockAnchorFromCard({ x: 1900, y: 1000, w: 94, h: 94 }, AREA, 420)
    expect(anchor).toEqual({ x: 1600, y: 620, w: 320, h: 420 })
  })

  it('命中区域包含容差，且边界外不误判', () => {
    const rect = { x: 1878, y: 500, w: 42, h: 168 }
    expect(isPointInDockRect(1900, 550, rect)).toBe(true)
    expect(isPointInDockRect(1878 - WIDGET_DOCK_HIT_PAD, 500, rect)).toBe(true)
    expect(isPointInDockRect(1878 - WIDGET_DOCK_HIT_PAD - 1, 500, rect)).toBe(false)
    expect(isPointInDockRect(1927, 550, rect)).toBe(false)
  })

  it('sameWidgetBounds 用容差忽略自身 setBounds 回流事件', () => {
    expect(sameWidgetBounds({ x: 10, y: 20, w: 42, h: 168 }, { x: 11, y: 19, w: 42, h: 168 })).toBe(true)
    expect(sameWidgetBounds({ x: 10, y: 20, w: 42, h: 168 }, { x: 14, y: 20, w: 42, h: 168 })).toBe(false)
    expect(sameWidgetBounds({ x: 10, y: 20, w: 42, h: 168 }, { x: 10, y: 20, w: 320, h: 420 })).toBe(false)
  })
})
