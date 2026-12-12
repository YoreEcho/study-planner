/**
 * V4.1 阶段 2~4 · 桌面挂件派生与几何单测
 *
 * 覆盖两块新增纯函数：
 *  - src/lib/widgetBounds.ts：尺寸常量、坐标归一化、workArea 包含判定、位置记忆决策
 *  - src/lib/widgetData.ts：minutesUntilHM（本次唯一新增的纯函数）、pickNextClass、
 *    widgetTermWeekText、pickCountdown、collapsedSummaryText、formatCountdown、focusPercent
 *
 * ★ 重点验证用户决策①的越界回落：换显示器/拔外设后磁盘坐标不能把窗口送出屏幕。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  WIDGET_BARE_H,
  WIDGET_COLLAPSED_H,
  WIDGET_DEFAULT_H,
  WIDGET_DEFAULT_W,
  WIDGET_EDGE_MARGIN,
  WIDGET_FIT_TOLERANCE,
  WIDGET_MAX_H,
  WIDGET_MIN_H,
  WIDGET_MIN_W,
  clampWidgetRect,
  defaultWidgetPosition,
  fittedWidgetHeight,
  heightFits,
  isBoundsInsideWorkArea,
  normalizeWidgetBounds,
  normalizeWidgetHeight,
  reconcileWidgetCollapsed,
  resolveWidgetBounds,
  widgetMaxHeight,
  parseInitialCollapsed,
  resolveCollapsedAutoFit
} from '../../src/lib/widgetBounds'
import {
  FOCUS_MINUTES_DEFAULT,
  FOCUS_MINUTES_MAX,
  FOCUS_MINUTES_MIN,
  FOCUS_MINUTES_STEP,
  focusDurationOptions,
  focusMinutesToClock,
  focusPercent,
  formatCountdown,
  minutesUntilHM,
  pickCollapsedSource,
  pickCountdown,
  pickNextClass,
  snapFocusMinutes,
  widgetTermWeekText
} from '../../src/lib/widgetData'
import { WIDGET_ENTER_MS, WIDGET_EXIT_MS, switchExitDelay } from '../../src/lib/widgetTransition'
import type {
  CourseEntry,
  HolidayDay,
  ImportantDay,
  PlanEntry,
  TermSettings,
  WidgetSections
} from '../../src/types'

/** 常见显示器工作区（本机 1920×1080，任务栏 48px） */
const AREA = { x: 0, y: 0, width: 1920, height: 1032 }

describe('widgetBounds · 视觉稿尺寸常量（:535-537）', () => {
  it('综合态 320×420 / 折叠态 320×94 / 最小 260×180 / 边距 24', () => {
    expect([WIDGET_DEFAULT_W, WIDGET_DEFAULT_H]).toEqual([320, 420])
    // ★ V4.20：折叠态 56 → 74（新增 18px 激励语行）；
    //   V4.23：74 → 82（激励语字号 11px → 22px，行盒 18 → 26px）；
    //   V4.25：82 → 94（改「三带结构」：语境带 28 + 信息带 36 + 激励语 30，
    //     激励语行盒与展开态统一为 30px），理由见
    //     widgetBounds.ts 常量注释与下方「V4.20 激励语」describe：
    //     三带内容实测 28+36+30=94，常量即窗口高）
    expect(WIDGET_COLLAPSED_H).toBe(94)
    expect([WIDGET_MIN_W, WIDGET_MIN_H]).toEqual([260, 180])
    expect(WIDGET_EDGE_MARGIN).toBe(24)
  })

  it('冲突①已消解：最小高度 180 < 四模块所需 ~340，故首屏兜底高度放大到 420', () => {
    expect(WIDGET_DEFAULT_H).toBeGreaterThan(340)
  })

  it('容差为正（严格相等会让 autoFit 每次都重写 bounds）', () => {
    expect(WIDGET_FIT_TOLERANCE).toBeGreaterThan(0)
  })
})

describe('widgetBounds · V4.2 尺寸锁死（用户决策：固定悬浮窗窗口大小）', () => {
  it('宽度常量 320 / 展开态高度上限 490', () => {
    expect(WIDGET_DEFAULT_W).toBe(320)
    expect(WIDGET_MAX_H).toBe(490)
  })

  it('widgetMaxHeight：常规屏取 490', () => {
    // 1080p 屏可用高 1032 - 48 = 984 > 490 → 取业务上限
    expect(widgetMaxHeight(AREA)).toBe(490)
  })

  it('widgetMaxHeight：矮屏自动降档为「可用高 - 48」', () => {
    // 只有可用高低于 538 的屏才会真正降档（538 - 48 = 490）。
    // 常见的 1366×768（可用高约 728）仍取490。
    expect(widgetMaxHeight({ x: 0, y: 0, width: 1366, height: 768 })).toBe(490)
    expect(widgetMaxHeight({ x: 0, y: 0, width: 1280, height: 500 })).toBe(500 - 48)
  })

  it('widgetMaxHeight：极矮屏以不超屏优先，但不低于 BARE_H', () => {
    expect(widgetMaxHeight({ x: 0, y: 0, width: 800, height: 120 })).toBe(WIDGET_BARE_H)
  })

  it('normalizeWidgetHeight：折叠档（含 ±8 容差）→ 94', () => {
    // ★ V4.20：折叠档上界随 WIDGET_COLLAPSED_H 从 64 涨到 82（74+8）
    // ★ V4.23：随 WIDGET_COLLAPSED_H 74 → 82，上界再涨到 90（82+8）
    // ★ V4.25：随 WIDGET_COLLAPSED_H 82 → 94，上界再到 102（94+8）
    expect(normalizeWidgetHeight(94)).toBe(94)
    expect(normalizeWidgetHeight(30)).toBe(94)
    expect(normalizeWidgetHeight(102)).toBe(94)
    // ★ 向后兼容：老用户（V4.20/4.22/4.23/4.24 时期）落盘的旧折叠高 56 / 74 / 82
    //   都 ≤ 新折叠档上界 102，升级后照样被识别为折叠态、归一为 94，
    //   不会被误判成展开态（实现侧记为「可接受收敛」，见 widgetBounds.ts 注释）。
    expect(normalizeWidgetHeight(56)).toBe(94)
    expect(normalizeWidgetHeight(74)).toBe(94)
    expect(normalizeWidgetHeight(82)).toBe(94)
  })

  it('normalizeWidgetHeight：折叠档上界 102 起按展开高处理（V4.25「非法中间地带」消失）', () => {
    // 这段区间在 V4.23 时是「91~100 → 101」的非法中间地带（旧版用户拖过窗口的产物）。
    // ★ V4.25：折叠档上界涨到 94+8=102，已盖过 WIDGET_BARE_H(101) ——
    //   91~102 一律归一为 94，103 以上都是合法展开高（最矮展开态仍是 101），
    //   代码里 `h < WIDGET_BARE_H` 一支实际不可达（保留作兜底）。
    //   旧脏值被收进折叠档后，由 autoFit 按实测内容高纠正，不再卡在中间态。
    expect(normalizeWidgetHeight(91)).toBe(94)
    expect(normalizeWidgetHeight(100)).toBe(94)
    expect(normalizeWidgetHeight(103)).toBe(103)
    expect(normalizeWidgetHeight(112)).toBe(112)
  })

  it('normalizeWidgetHeight：展开档超上限 → 夹到 490（防止顶穿屏幕后拖不回来）', () => {
    expect(normalizeWidgetHeight(600)).toBe(490)
    expect(normalizeWidgetHeight(1200)).toBe(490)
  })

  it('normalizeWidgetHeight：非法值 → 回落首屏兜底 420', () => {
    expect(normalizeWidgetHeight(undefined)).toBe(WIDGET_DEFAULT_H)
    expect(normalizeWidgetHeight(NaN)).toBe(WIDGET_DEFAULT_H)
  })

  it('★ normalizeWidgetBounds：宽度一律回 320（旧值 500 / 260 / 9999 全部丢弃）', () => {
    expect(normalizeWidgetBounds({ x: 10, y: 10, w: 500, h: 400 })).toEqual({
      x: 10,
      y: 10,
      w: 320,
      h: 400
    })
    expect(normalizeWidgetBounds({ x: 0, y: 0, w: 9999, h: 400 })?.w).toBe(320)
  })

  it('★ normalizeWidgetBounds：荒谬旧高度被夹到 490（这就是「巨大白框」的解药）', () => {
    expect(normalizeWidgetBounds({ x: 692, y: 664, w: 320, h: 1200 })?.h).toBe(490)
  })

  it('reconcileWidgetCollapsed：尺寸是权威，flag 只是线索', () => {
    // 落盘 flag=false 但尺寸是折叠档 → 纠正为折叠（旧版反推的脏数据形态）。
    // ★ h:56 是 V4.20 之前的旧折叠高：56 ≤ 94+8 仍落在折叠容差带内，
    //   老用户落盘的脏坐标升级后照样被识别为折叠态（向后兼容由这条钉子）。
    expect(reconcileWidgetCollapsed(false, { x: 0, y: 0, w: 320, h: 56 })).toBe(true)
    // ★ h:74 / 82 是 V4.20~V4.24 时期的旧折叠高，同样仍落在容差带内（向后兼容）
    expect(reconcileWidgetCollapsed(false, { x: 0, y: 0, w: 320, h: 74 })).toBe(true)
    expect(reconcileWidgetCollapsed(false, { x: 0, y: 0, w: 320, h: 82 })).toBe(true)
    // 落盘 flag=true 但尺寸是展开档 → 纠正为展开
    expect(reconcileWidgetCollapsed(true, { x: 0, y: 0, w: 320, h: 490 })).toBe(false)
    expect(reconcileWidgetCollapsed(true, { x: 0, y: 0, w: 320, h: 103 })).toBe(false)
    // ★ V4.25 起折叠档上界 102 盖过 WIDGET_BARE_H(101)：旧展开态最小高 101/102
    //   也落入折叠档 → 判折叠。这是「可接受收敛」—— 用户点「展开」后 autoFit
    //   即按实测内容高恢复正确高度（实现侧注释同此口径）。
    expect(reconcileWidgetCollapsed(true, { x: 0, y: 0, w: 320, h: 101 })).toBe(true)
    expect(reconcileWidgetCollapsed(true, { x: 0, y: 0, w: 320, h: 102 })).toBe(true)
  })

  it('reconcileWidgetCollapsed：无落盘位置时 flag 是唯一线索，原样回落', () => {
    expect(reconcileWidgetCollapsed(true, null)).toBe(true)
    expect(reconcileWidgetCollapsed(false, null)).toBe(false)
    expect(reconcileWidgetCollapsed('yes', null)).toBe(false)
  })
})

describe('widgetBounds · normalizeWidgetBounds 非法值回落', () => {
  it('非对象 / null / 数组 → null', () => {
    expect(normalizeWidgetBounds(null)).toBeNull()
    expect(normalizeWidgetBounds(undefined)).toBeNull()
    expect(normalizeWidgetBounds(42)).toBeNull()
    expect(normalizeWidgetBounds([1, 2])).toBeNull()
    expect(normalizeWidgetBounds('320,420')).toBeNull()
  })

  it('任一坐标非有限数（NaN / Infinity / 字符串 / 缺失）→ 整体 null', () => {
    expect(normalizeWidgetBounds({ x: NaN, y: 0, w: 320, h: 420 })).toBeNull()
    expect(normalizeWidgetBounds({ x: 0, y: Infinity, w: 320, h: 420 })).toBeNull()
    expect(normalizeWidgetBounds({ x: 0, y: 0, w: '320', h: 420 })).toBeNull()
    expect(normalizeWidgetBounds({ x: 0, y: 0, w: 320 })).toBeNull()
  })

  it('负坐标 → null（屏幕坐标不可能为负，出现即数据被改坏）', () => {
    expect(normalizeWidgetBounds({ x: -1, y: 0, w: 320, h: 420 })).toBeNull()
    expect(normalizeWidgetBounds({ x: 0, y: -5, w: 320, h: 420 })).toBeNull()
  })

  it('尺寸过小 → 夹到下限而非丢弃（用户拖到边缘略小可恢复）', () => {
    // ★ V4.2：宽度已锁死 320，w=100 这种旧值不再被夹到 WIDGET_MIN_W(260)，
    //   而是直接回320（宽度是常量，见normalizeWidgetBounds 的注释）。
    //   h=100：V4.23 时落在 91~100 的非法中间地带 → 归到最矮展开态
    //   WIDGET_BARE_H(101)；★ V4.25 折叠档上界涨到 102、盖过 101 → 100 落入
    //   折叠档，归 WIDGET_COLLAPSED_H(94)。
    //   h 的下限仍是 WIDGET_COLLAPSED_H(94) 而**不是** WIDGET_MIN_H(180)：
    //   折叠态本来就只有 94 高，若按 180 夹会让落盘的折叠坐标每次都被撑成 180。
    expect(normalizeWidgetBounds({ x: 0, y: 0, w: 100, h: 100 })).toEqual({
      x: 0,
      y: 0,
      w: WIDGET_DEFAULT_W,
      h: WIDGET_COLLAPSED_H
    })
    // h 低于折叠态下限时才夹到 94
    expect(normalizeWidgetBounds({ x: 0, y: 0, w: 320, h: 10 })).toEqual({
      x: 0,
      y: 0,
      w: 320,
      h: WIDGET_COLLAPSED_H
    })
  })

  it('★ 折叠态的 94px 高必须原样保留（回归：曾被错误夹成 180）', () => {
    expect(normalizeWidgetBounds({ x: 692, y: 664, w: 320, h: 94 })).toEqual({
      x: 692,
      y: 664,
      w: 320,
      h: 94
    })
  })

  it('合法值 → 取整后原样返回', () => {
    expect(normalizeWidgetBounds({ x: 100.4, y: 200.6, w: 320, h: 420 })).toEqual({
      x: 100,
      y: 201,
      w: 320,
      h: 420
    })
  })
})

describe('widgetBounds · isBoundsInsideWorkArea（换显示器 / 拔外设的守卫）', () => {
  it('完整落在工作区内 → true（含贴边）', () => {
    expect(isBoundsInsideWorkArea({ x: 0, y: 0, w: 320, h: 420 }, AREA)).toBe(true)
    expect(
      isBoundsInsideWorkArea({ x: AREA.width - 320, y: AREA.height - 420, w: 320, h: 420 }, AREA)
    ).toBe(true)
  })

  it('任一边越界 → false', () => {
    // 右侧越界（曾接外接屏，拔掉后坐标 2560 落到主屏之外）
    expect(isBoundsInsideWorkArea({ x: 2560, y: 100, w: 320, h: 420 }, AREA)).toBe(false)
    // 底部越界
    expect(isBoundsInsideWorkArea({ x: 100, y: 1200, w: 320, h: 420 }, AREA)).toBe(false)
    // 负坐标（曾把窗口拖到左上方副屏）
    expect(isBoundsInsideWorkArea({ x: -300, y: 0, w: 320, h: 420 }, AREA)).toBe(false)
    // 高度超出（换了个矮屏）
    expect(isBoundsInsideWorkArea({ x: 0, y: 800, w: 320, h: 600 }, AREA)).toBe(false)
  })
})

describe('widgetBounds · clampWidgetRect（V4.6 拖出屏幕自愈）', () => {
  it('已在工作区内 → 原样返回（含贴边）', () => {
    expect(clampWidgetRect({ x: 100, y: 100, w: 320, h: 56 }, AREA)).toEqual({
      x: 100, y: 100, w: 320, h: 56
    })
    // 右缘 / 下缘恰好贴边：闭区间内，不得挪动
    expect(
      clampWidgetRect({ x: AREA.width - 320, y: AREA.height - 420, w: 320, h: 420 }, AREA)
    ).toEqual({ x: AREA.width - 320, y: AREA.height - 420, w: 320, h: 420 })
  })

  it('★ 右侧越界 → x 左夹到贴右缘（用户实拍「右边显示不全」的场景）', () => {
    const c = clampWidgetRect({ x: 1700, y: 100, w: 320, h: 434 }, AREA)
    expect(c.x).toBe(AREA.width - 320)
    expect(c.x + c.w).toBeLessThanOrEqual(AREA.width)
    expect(c.y).toBe(100)
  })

  it('左侧 / 顶部越界 → 夹到工作区左 / 上沿', () => {
    expect(clampWidgetRect({ x: -80, y: -10, w: 320, h: 56 }, AREA)).toEqual({
      x: 0, y: 0, w: 320, h: 56
    })
  })

  it('底部越界 → y 上夹到贴下缘', () => {
    const c = clampWidgetRect({ x: 100, y: AREA.height - 20, w: 320, h: 56 }, AREA)
    expect(c.y).toBe(AREA.height - 56)
    expect(c.y + c.h).toBeLessThanOrEqual(AREA.height)
  })

  it('横纵同时越界 → 双向都夹（互不干扰）', () => {
    const c = clampWidgetRect({ x: 99999, y: -50, w: 320, h: 420 }, AREA)
    expect(c.x).toBe(AREA.width - 320)
    expect(c.y).toBe(0)
  })

  it('★ 本机真实脏数据回归：ui-prefs.json 存过 x=1412 / y=1032（屏 1707×1019）', () => {
    // 实测：2560×1600 物理 @150% → DIP 工作区 1707×1019；
    // 落盘右缘 1412+320=1732 已越屏 25px，y=1032 更超出可用高 1019。
    const area15 = { x: 0, y: 0, width: 1707, height: 1019 }
    const c = clampWidgetRect({ x: 1412, y: 1032, w: 320, h: 434 }, area15)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.y).toBeGreaterThanOrEqual(0)
    expect(c.x + c.w).toBeLessThanOrEqual(1707)
    expect(c.y + c.h).toBeLessThanOrEqual(1019)
  })

  it('窗口比工作区还大（理论不可达，宽度锁死 320）→ 贴住工作区左上角', () => {
    const small = { x: 0, y: 0, width: 200, height: 100 }
    expect(clampWidgetRect({ x: 50, y: 50, w: 320, h: 420 }, small)).toEqual({
      x: 0, y: 0, w: 200, h: 100
    })
  })
})

describe('widgetBounds · defaultWidgetPosition（稿子 :325右下角距边 24）', () => {
  it('落在工作区右下角内侧 24px', () => {
    expect(defaultWidgetPosition(AREA, 320, 420)).toEqual({
      x: 1920 - 320 - 24,
      y: 1032 - 420 - 24
    })
  })

  it('窗口比工作区还大 → 退化为贴左上角，保证可见', () => {
    const small = { x: 0, y: 0, width: 200, height: 150 }
    expect(defaultWidgetPosition(small, 320, 420)).toEqual({ x: 0, y: 0 })
  })
})

describe('widgetBounds · resolveWidgetBounds（位置记忆唯一决策点）', () => {
  it('有合法且在屏内的持久化坐标 → 恢复用户位置', () => {
    const saved = { x: 700, y: 300, w: 320, h: 420 }
    expect(resolveWidgetBounds(saved, AREA, false)).toEqual(saved)
  })

  it('★ 越界坐标 → 回落默认位置（用户决策① 的核心要求）', () => {
    const outOfScreen = { x: 2560, y: 100, w: 320, h: 420 }
    const r = resolveWidgetBounds(outOfScreen, AREA, false)
    expect(r.x).toBe(1920 - 320 - 24)
    expect(r.y).toBe(1032 - 420 - 24)
  })

  it('无持久化值（首次启动）→ 默认位置', () => {
    const r = resolveWidgetBounds(null, AREA, false)
    expect([r.w, r.h]).toEqual([320, 420])
    expect(r.x).toBe(AREA.width - 320 - 24)
  })

  it('折叠态 → 高度 94 且宽度回到 320（位置沿用，底边不动由 main.ts 处理）', () => {
    const r = resolveWidgetBounds({ x: 700, y: 300, w: 400, h: 420 }, AREA, true)
    expect([r.w, r.h]).toEqual([320, 94])
    expect([r.x, r.y]).toEqual([700, 300])
  })

  it('折叠态的旧坐标因高度变小而重新落入屏内时，仍应恢复', () => {
    // 高520 的旧值在 1032 高的屏内；折叠成 94 后同样在屏内
    const r = resolveWidgetBounds({ x: 100, y: 500, w: 320, h: 520 }, AREA, true)
    expect([r.x, r.y]).toEqual([100, 500])
  })

  it('★ 展开态宽度恒 320、高度不再采信落盘值（V4.2 锁死尺寸）', () => {
    const r = resolveWidgetBounds({ x: 10, y: 10, w: 500, h: 600 }, AREA, false)
    // 宽度：resizable:false 之后用户拖不出别的宽度，落盘 w 只作历史记录
    expect(r.w).toBe(WIDGET_DEFAULT_W)
    // 高度：不再「优先沿用落盘值」。那是「展开后显示不全」的直接成因 ——
    // 落盘 600 而内容只有 ~465，底部 135px 全是空白；反过来若落盘 200 就裁切。
    // 现在高度只由实测内容高决定，本例没给contentH → 回落 420 首屏兜底。
    expect(r.h).toBe(WIDGET_DEFAULT_H)
  })

  it('★ 展开态高度 = 实测内容高（不设 contentH 时才回落 420）', () => {
    const r = resolveWidgetBounds({ x: 10, y: 10, w: 320, h: 0 }, AREA, false, 466)
    expect(r.h).toBe(466)
  })

  it('★ 展开态高度按 zoom 换算并夹到 490（CSS px → 窗口 DIP）', () => {
    // 150% 缩放下 300 CSS px → 450 DIP
    expect(resolveWidgetBounds(null, AREA, false, 300, 1.5).h).toBe(450)
    // 内容极高时夹到 WIDGET_MAX_H，不顶穿屏幕
    expect(resolveWidgetBounds(null, AREA, false, 600, 1).h).toBe(WIDGET_MAX_H)
    // 矮屏（可用高 500）进一步降档到 452
    expect(resolveWidgetBounds(null, { x: 0, y: 0, width: 1280, height: 500 }, false, 600, 1).h).toBe(452)
  })

  it('实测高也没给 → 回落 420 首屏兜底（保证窗口一定可见）', () => {
    const r = resolveWidgetBounds(null, AREA, false)
    expect(r.h).toBe(WIDGET_DEFAULT_H)
  })
})

describe('widgetBounds · fittedWidgetHeight（N1 根治：高度来自实测，不来自插值）', () => {
  it('实测内容高 × zoom = 目标窗口高（zoom 1.0 直通）', () => {
    expect(fittedWidgetHeight(460, 1, 1019)).toBe(460)
  })

  it('★ zoom 1.5 时窗口高必须是实测 CSS 高 × 1.5（否则内容被裁 1/3）', () => {
    //实测：四模块全开内容自然高约 460 CSS px；zoom 1.5 下窗口需 690 DIP 才装得下
    expect(fittedWidgetHeight(460, 1.5, 1019)).toBe(690)
  })

  it('非法实测值（0 / NaN /负数）→ 回落 420 兜底，绝不返回 0 或 NaN', () => {
    expect(fittedWidgetHeight(0, 1, 1019)).toBe(WIDGET_DEFAULT_H)
    expect(fittedWidgetHeight(Number.NaN, 1, 1019)).toBe(WIDGET_DEFAULT_H)
    expect(fittedWidgetHeight(-5, 1, 1019)).toBe(WIDGET_DEFAULT_H)
  })

  it('内容比屏幕还高 → 夹到上限（绝不产生永远滚不到底的窗口）', () => {
    expect(fittedWidgetHeight(5000, 1, 1019)).toBe(1019)
  })

  it('过小的实测值夹到 WIDGET_BARE_H（不留一条缝）', () => {
    expect(fittedWidgetHeight(10, 1, 1019)).toBe(WIDGET_BARE_H)
  })

  it('小数实测高被取整（setBounds 不接受小数，见实机探针）', () => {
    expect(fittedWidgetHeight(313.667, 1, 1019)).toBe(314)
  })
})

describe('widgetBounds · heightFits（N2：容差比较，杜绝每次都重写 bounds）', () => {
  it('差值在容差内 → 视为已贴合，不再重写', () => {
    expect(heightFits(420, 420)).toBe(true)
    expect(heightFits(420, 421)).toBe(true)
    expect(heightFits(421, 420)).toBe(true)
  })

  it('★ 严格相等会永远不成立 → 旧代码 `cur === target` 每次都重写并落盘', () => {
    // 回归：target 常是小数经 zoom 换算/取整而来，与回读值差 1~2px
    expect(heightFits(420, 421)).toBe(true)
    expect(heightFits(313, 314)).toBe(true)
  })

  it('差值超出容差 → 判定未贴合，必须重写', () => {
    expect(heightFits(420, 423)).toBe(false)
    expect(heightFits(420, 300)).toBe(false)
  })

  it('非法值一律视为「未贴合」，宁可多改一次也不能卡住', () => {
    expect(heightFits(Number.NaN, 420)).toBe(false)
    expect(heightFits(420, Number.NaN)).toBe(false)
  })
})

describe('V4.26 · parseInitialCollapsed（首帧折叠态取自 query，消除启动竞态）', () => {
  it('collapsed=1 / true → 首帧折叠', () => {
    expect(parseInitialCollapsed('?collapsed=1')).toBe(true)
    expect(parseInitialCollapsed('collapsed=1')).toBe(true)
    expect(parseInitialCollapsed('?collapsed=true')).toBe(true)
    expect(parseInitialCollapsed('?a=1&collapsed=1')).toBe(true)
  })

  it('collapsed=0 / 缺省 / 空 / null → 首帧展开', () => {
    expect(parseInitialCollapsed('?collapsed=0')).toBe(false)
    expect(parseInitialCollapsed('?foo=1')).toBe(false)
    expect(parseInitialCollapsed('')).toBe(false)
    expect(parseInitialCollapsed(null)).toBe(false)
    expect(parseInitialCollapsed(undefined)).toBe(false)
  })

  it('★ 健壮性：大小写与空白不影响判定（主进程只会传 1/0，但别让脏参数炸掉首帧）', () => {
    expect(parseInitialCollapsed('?collapsed=TRUE')).toBe(true)
    expect(parseInitialCollapsed('?collapsed=%201%20')).toBe(true)
    expect(parseInitialCollapsed('?collapsed=yes')).toBe(false)
  })
})

describe('V4.26 · resolveCollapsedAutoFit（折叠档双向贴合 + 拒绝超档上报）', () => {
  it('★ 本次故障的核心：已撑高的窗口必须能缩回 94', () => {
    // 实机现象：窗口被首帧展开态误报撑到 440，之后真实折叠内容报 94 却缩不回
    const r = resolveCollapsedAutoFit(94, 440, 1)
    expect(r.apply, '94 属折叠档，且当前 440 ≠ 94 → 必须贴合（缩回）').toBe(true)
    expect(r.target).toBe(WIDGET_COLLAPSED_H)
  })

  it('★ 拒绝超折叠档上报：那只能是未与磁盘同步的首帧展开骨架', () => {
    // 磁盘说折叠时，渲染层折叠 DOM 不可能 >102（28+36+30=94 恒等式）
    expect(resolveCollapsedAutoFit(440, 440, 1).apply).toBe(false)
    expect(resolveCollapsedAutoFit(447, 94, 1).apply).toBe(false)
    expect(resolveCollapsedAutoFit(103, 94, 1).apply).toBe(false)
  })

  it('V4.21 原始自愈不得被破坏：窗口比内容矮时仍要撑高', () => {
    // 旧事故：主进程常量 56 开窗、内容 94 → 内容被 overflow:hidden 静默裁掉
    const r = resolveCollapsedAutoFit(94, 56, 1)
    expect(r.apply).toBe(true)
    expect(r.target).toBe(94)
  })

  it('已贴合 → 不重写 bounds（避免「贴合 → 落盘 → 再贴合」回环）', () => {
    expect(resolveCollapsedAutoFit(94, 94, 1).apply).toBe(false)
    // 容差内同样视为贴合
    expect(resolveCollapsedAutoFit(94, 94 + WIDGET_FIT_TOLERANCE, 1).apply).toBe(false)
  })

  it('折叠档上界 = WIDGET_COLLAPSED_H + 8（与 reconcileWidgetCollapsed 同口径）', () => {
    // 102 仍在折叠档内 → 与当前 94 差 8（超容差）→ 应当贴合
    const inBand = resolveCollapsedAutoFit(WIDGET_COLLAPSED_H + 8, 94, 1)
    expect(inBand.apply, '102 属折叠档，应参与贴合').toBe(true)
    expect(inBand.target).toBe(102)
    // 103 越过上界 → 一律拒绝（判为「未同步的首帧展开骨架」）
    expect(resolveCollapsedAutoFit(WIDGET_COLLAPSED_H + 9, 94, 1).apply).toBe(false)
  })

  it('zoom≠1：档位判断用 zoom 之前的 CSS px，换算只影响 target', () => {
    // 旧代码拿 round(contentH*zoom) 与 +8 阈值比 → 1.5 倍缩放下 94*1.5=141 > 102 会误判超档
    const r = resolveCollapsedAutoFit(94, 200, 1.5)
    expect(r.apply, '94 CSS px 属折叠档，不因 zoom 被误判').toBe(true)
    expect(r.target).toBe(141)
  })

  it('非法实测值 → 拒绝贴合（宁可不动，也不能把窗口写成 0/NaN）', () => {
    expect(resolveCollapsedAutoFit(0, 440, 1).apply).toBe(false)
    expect(resolveCollapsedAutoFit(Number.NaN, 440, 1).apply).toBe(false)
    expect(resolveCollapsedAutoFit(-94, 440, 1).apply).toBe(false)
  })

  it('★ 启动竞态回归序列：首帧误报 440 不动，数据到位报 94 后缩回', () => {
    // 模拟旧实现下的两次上报（修复后首帧本就是 94，但兜底必须扛住这个序列）
    let curH = 94
    const first = resolveCollapsedAutoFit(440, curH, 1)
    expect(first.apply, '首帧展开态误报 → 必须拒绝，不许撑高').toBe(false)
    const second = resolveCollapsedAutoFit(94, curH, 1)
    expect(second.apply, '已贴合（94=94）→ 不重写').toBe(false)

    // 若窗口已经被旧版本撑高过（升级场景），第二次上报必须把它拉回 94
    curH = 440
    const heal = resolveCollapsedAutoFit(94, curH, 1)
    expect(heal.apply, '被旧版本撑高的窗口必须在下次上报时缩回').toBe(true)
    expect(heal.target).toBe(94)
  })
})

describe('widgetData · minutesUntilHM（本次唯一新增纯函数）', () => {
  it('未来 → 正分钟差（视觉稿 :354 的 48）', () => {
    expect(minutesUntilHM('10:10', '09:22')).toBe(48)
  })

  it('已过 → 负数', () => {
    expect(minutesUntilHM('08:00', '10:10')).toBe(-130)
  })

  it('同一时刻 → 0', () => {
    expect(minutesUntilHM('09:00', '09:00')).toBe(0)
  })

  it('跨零点：目标已过但未满 24 小时 → 视作次日（+1440）', () => {
    // 目标 23:30、现在 01:00 → 差 1350 分钟（约 22.5 小时）
    expect(minutesUntilHM('23:30', '01:00')).toBe(1350)
  })

  it('非法输入 → null（调用方须显式处理，不静默当 0）', () => {
    expect(minutesUntilHM('abc', '09:00')).toBeNull()
    expect(minutesUntilHM('09:00', '')).toBeNull()
    expect(minutesUntilHM('25:00', '09:00')).toBeNull()
    expect(minutesUntilHM('09:70', '09:00')).toBeNull()
  })
})

/** 构造一个最小可用的计划条目 */
function plan(over: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: 'p1',
    title: '高等数学 A（二）',
    type: 'course',
    repeat: 'once',
    specificDate: '2026-10-05',
    startTime: '10:10',
    endTime: '12:00',
    location: '思源楼 302',
    source: 'manual',
    remind: { enabled: false, advanceMinutes: 10 },
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...over
  }
}

const TERM: TermSettings = { startDate: '2026-09-07', weeks: 18, updatedAt: '2026-09-01T00:00:00.000Z' }

describe('widgetData · pickNextClass（复用 todayScheduleRows）', () => {
  const base = {
    courses: [] as CourseEntry[],
    days: [] as ImportantDay[],
    term: TERM,
    holidayDays: {} as Record<string, HolidayDay>,
    courseAdvanceMinutes: 10,
    today: '2026-10-05'
  }

  it('取尚未开始的第一条，给出正分钟差', () => {
    const r = pickNextClass({ ...base, plans: [plan()], nowHm: '09:22' })
    expect(r).not.toBeNull()
    expect(r?.title).toBe('高等数学 A（二）')
    expect(r?.minutesLeft).toBe(48)
    expect(r?.inProgress).toBe(false)
    expect(r?.timeRange).toBe('10:10 - 12:00')
    expect(r?.location).toBe('思源楼 302')
  })

  it('正在进行中 → inProgress=true 且 minutesLeft=0', () => {
    const r = pickNextClass({ ...base, plans: [plan()], nowHm: '11:00' })
    expect(r?.inProgress).toBe(true)
    expect(r?.minutesLeft).toBe(0)
  })

  it('今日已全部结束 → null（渲染层走空态）', () => {
    const r = pickNextClass({ ...base, plans: [plan()], nowHm: '13:00' })
    expect(r).toBeNull()
  })

  it('今日无安排 → null', () => {
    expect(pickNextClass({ ...base, plans: [], nowHm: '09:00' })).toBeNull()
  })

  it('多条时取开始时间最早的一条（todayScheduleRows 已升序）', () => {
    const early = plan({ id: 'a', title: '早课', startTime: '08:00', endTime: '09:00' })
    const late = plan({ id: 'b', title: '晚课', startTime: '15:00', endTime: '16:00' })
    const r = pickNextClass({ ...base, plans: [late, early], nowHm: '07:00' })
    expect(r?.title).toBe('早课')
  })

  it('nowHm 不可解析 → null（不猜）', () => {
    expect(pickNextClass({ ...base, plans: [plan()], nowHm: 'bad' })).toBeNull()
  })
})

describe('widgetData · widgetTermWeekText（复用 currentTermWeek，周次不落盘）', () => {
  it('学期内 → 「第 N 教学周 · 周X」（稿子 :338）', () => {
    // 2026-09-07 是第 1 周周一 → 2026-10-05 为第 5 周，周一
    expect(widgetTermWeekText(TERM, '2026-10-05')).toBe('第 5 教学周 · 周一')
  })

  it('学期前 → 距开学天数', () => {
    expect(widgetTermWeekText(TERM, '2026-08-31')).toBe('距开学 7 天')
  })

  it('学期最后一天仍是学期内（边界：2026-09-07 + 18*7-1 = 2027-01-10）', () => {
    expect(widgetTermWeekText(TERM, '2027-01-10')).toBe('第 18 教学周 · 周日')
  })

  it('学期后 → 学期已结束', () => {
    expect(widgetTermWeekText(TERM, '2027-01-11')).toBe('学期已结束')
  })

  it('未设置学期 → 明确降级文案，不抛错', () => {
    expect(widgetTermWeekText(null, '2026-10-05')).toBe('未设置学期')
  })
})

describe('widgetData · pickCountdown（复用 buildCountdownItems）', () => {
  const day = (over: Partial<ImportantDay> = {}): ImportantDay => ({
    id: 'd1',
    name: '期末考试',
    date: '2026-10-28',
    repeatYearly: false,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...over
  })

  it('取最近一条未来条目（稿子 :363-366）', () => {
    const r = pickCountdown([day({ id: 'a', name: '四级考试', date: '2026-10-10' }), day()], '2026-10-05')
    expect(r?.day.name).toBe('四级考试')
    expect(r?.remain).toBe(5)
  })

  it('全部已过期 → null（不渲染该模块，而不是显示负数天）', () => {
    expect(pickCountdown([day({ date: '2026-09-01' })], '2026-10-05')).toBeNull()
  })

  it('无条目 → null', () => {
    expect(pickCountdown([], '2026-10-05')).toBeNull()
  })
})

describe('widgetData · 文案与进度', () => {
  it('formatCountdown：25:00 / 24:13 / 归零不出现负数', () => {
    expect(formatCountdown(25 * 60)).toBe('25:00')
    expect(formatCountdown(24 * 60 + 13)).toBe('24:13')
    expect(formatCountdown(0)).toBe('00:00')
    expect(formatCountdown(-5)).toBe('00:00')
  })

  it('focusPercent：0% / 30% / 100%，越界夹取', () => {
    expect(focusPercent(0, 1500)).toBe(0)
    expect(focusPercent(450, 1500)).toBe(30)
    expect(focusPercent(1500, 1500)).toBe(100)
    expect(focusPercent(9999, 1500)).toBe(100)
    expect(focusPercent(10, 0)).toBe(0)
  })
})

describe('widgetData · 专注时长轮盘取值（视觉稿第 2 节：5–120 / 步长 5）', () => {
  it('options：24 档，首尾为 5 与 120，公差恒为步长', () => {
    const vals = focusDurationOptions()
    expect(vals).toHaveLength(24)
    expect(vals[0]).toBe(FOCUS_MINUTES_MIN)
    expect(vals[vals.length - 1]).toBe(FOCUS_MINUTES_MAX)
    for (let i = 1; i < vals.length; i++) {
      expect(vals[i] - vals[i - 1]).toBe(FOCUS_MINUTES_STEP)
    }
    // 默认值必须在可选值里，否则轮盘打开会 indexOf 为 -1（渲染层兜到第 0 档）
    expect(vals).toContain(FOCUS_MINUTES_DEFAULT)
  })

  it('snapFocusMinutes：夹边界并 snap 到 5 的倍数', () => {
    expect(snapFocusMinutes(45)).toBe(45)
    expect(snapFocusMinutes(23)).toBe(25) // 四舍五入到最近的 5 倍数
    expect(snapFocusMinutes(22)).toBe(20)
    expect(snapFocusMinutes(0)).toBe(FOCUS_MINUTES_MIN) // 低于下限 → 夹到 5
    expect(snapFocusMinutes(-30)).toBe(FOCUS_MINUTES_MIN)
    expect(snapFocusMinutes(999)).toBe(FOCUS_MINUTES_MAX)
    expect(snapFocusMinutes(120)).toBe(120)
  })

  it('snapFocusMinutes：脏数据一律回落，绝不返回 NaN（否则 UI 会渲染 NaN:00）', () => {
    expect(snapFocusMinutes(undefined)).toBe(FOCUS_MINUTES_DEFAULT)
    expect(snapFocusMinutes(null)).toBe(FOCUS_MINUTES_DEFAULT)
    expect(snapFocusMinutes(NaN)).toBe(FOCUS_MINUTES_DEFAULT)
    expect(snapFocusMinutes(Infinity)).toBe(FOCUS_MINUTES_DEFAULT)
    expect(snapFocusMinutes('45')).toBe(FOCUS_MINUTES_DEFAULT)
    expect(snapFocusMinutes({})).toBe(FOCUS_MINUTES_DEFAULT)
    // fallback 可指定（主进程那里的默认值来源不同）
    expect(snapFocusMinutes(NaN, 30)).toBe(30)
  })

  it('focusMinutesToClock：补零到两位，非法输入不炸', () => {
    expect(focusMinutesToClock(25)).toBe('25:00')
    expect(focusMinutesToClock(5)).toBe('05:00')
    expect(focusMinutesToClock(120)).toBe('120:00')
    expect(focusMinutesToClock(NaN)).toBe('25:00')
  })
})

describe('widgetData · pickCollapsedSource（折叠态三级降级链）', () => {
  /** 三模块默认全开，按需覆盖 */
  const sec = (over: Partial<WidgetSections> = {}): WidgetSections => ({
    schedule: true,
    countdown: true,
    focus: true,
    ...over
  })

  it('① 有今日日程 → schedule（优先级最高）', () => {
    expect(pickCollapsedSource(sec(), true, true)).toBe('schedule')
    expect(pickCollapsedSource(sec(), true, false)).toBe('schedule')
  })

  it('② 无日程但有倒计日 → countdown', () => {
    expect(pickCollapsedSource(sec(), false, true)).toBe('countdown')
  })

  it('③ 既无日程也无倒计日 → focus（专注计时恒有值，绝对兜底）', () => {
    expect(pickCollapsedSource(sec(), false, false)).toBe('focus')
  })

  it('★ 降级必须跳过「被用户关掉的模块」，不能只看有没有数据', () => {
    // 关掉「下一节」：即便今天有课，也不能显示课程 —— 显示 countdown 才对
    expect(pickCollapsedSource(sec({ schedule: false }), true, true)).toBe('countdown')
    // 关掉「倒计日」：即便有倒计日，也不能显示它 —— 显示 focus 才对
    expect(pickCollapsedSource(sec({ countdown: false }), false, true)).toBe('focus')
    // 只留「下一节」但今天没课 → 不是空壳，而是继续往下降级
    expect(pickCollapsedSource(sec({ countdown: false, focus: false }), false, true)).toBe('none')
    // 只留 focus → 无论数据如何都是 focus
    expect(pickCollapsedSource(sec({ schedule: false, countdown: false }), true, true)).toBe('focus')
  })

  it('三模块全关 → none（此时才允许折叠态不显示任何业务信息）', () => {
    expect(pickCollapsedSource(sec({ schedule: false, countdown: false, focus: false }), true, true)).toBe('none')
    // 关掉 focus 且其余两路无数据 → 同样 none
    expect(pickCollapsedSource(sec({ focus: false }), false, false)).toBe('none')
  })
})

/* ══════════════════════ V4.20 · 激励语「为了没有泪水的明天」 ══════════════════════ */

/**
 * 取某个 CSS 选择器的规则体（第一个花括号对内的声明）。
 * 先剥掉注释再匹配：规则之间只可能隔着空白，(?:^|\}) 前缀保证查 .wg-motto
 * 不会误配后代选择器 .wg-collapsed .wg-motto（后者前面不是规则边界）。
 */
function cssRule(css: string, selector: string): string {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const esc = selector
    .trim()
    .split(/\s+/)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+')
  const m = bare.match(new RegExp('(?:^|\\})\\s*' + esc + '\\s*\\{([^}]*)\\}'))
  expect(m, `widget.css 里找不到规则：${selector}`).not.toBeNull()
  return m![1]!
}

/**
 * margin-left 断言：令牌写法（var(--sp-4)）与字面量（16px）都认。
 * V4.25 激励语「左缘对齐」只约束**最终值**（展开 16 / 折叠 20），
 * 实现有权按令牌纪律选任一种写法，故两种都放行。
 */
function expectMarginLeft(rule: string, px: number, token: string): void {
  const m = rule.match(/margin-left:\s*([^;}]+)/)
  expect(m, '规则应声明 margin-left（V4.25 左缘对齐）').toBeTruthy()
  expect([token, `${px}px`], `margin-left 应为 ${token}（${px}px）`).toContain(m![1]!.trim())
}

/**
 * 挂件新增一句硬编码激励语（用户原话：「我想在小组件上加一句激励的话」），
 * 展开态与折叠态都要有。V4.25 起折叠态从「纵向两行」改为「三带结构」，
 * 激励语艺术字升级为「流光彩墨 · 凸版」四层（渐变 + 描边 + ::before 叠层 +
 * 双层 text-shadow），两态统一 30px 盒高、字号对调（折叠 18 / 展开 22）。
 *
 * 渲染层（widget.tsx）依赖 React/浏览器环境，而本项目**刻意没装** jsdom /
 * @testing-library（离线桌面应用，测试全在 Node 环境跑）——故沿用项目既有的
 * **QA 静态源码断言** 口径（见 tests/p2-1-modules.test.ts 的 useWindowState）：
 * 断言源码确实具备需求点名的每一件事，而不是跑不起来却假装绿的渲染测试。
 * 几何（单行不换行、无裁切、无重叠、三带总高 94）由 scripts/probe-widget-motto.cjs
 * 用 headless Edge + CDP 实测，见该脚本的 PASS/FAIL 断言。
 */
describe('V4.20 · 挂件激励语「为了没有泪水的明天」（静态源码断言）', () => {
  const MOTTO = '为了没有泪水的明天'
  /**
   * 激励语元素（三处 JSX 同款）：className + data-text + 同一句硬编码文本。
   * ★ 属性顺序不敏感 —— data-text 是 V4.25 ::before 叠层的数据源，与 className
   *   同为必需属性，但书写顺序不该成为测试的耦合点。
   * ★ data-text 必须与文本一致：::before 的 content:attr(data-text) 靠它复现
   *   同一层文字（视觉稿风险⑥）。
   */
  // 源串与两个编译产物分离：计数用 g 标志的 matchAll，位置断言用 search
  // （String.match 带 g 返回数组、无 .index —— V4.25 踩过：混用导致位置断言恒 -1）
  const MOTTO_EL_PAT =
    '<div\\s+(?:className="wg-motto"\\s+data-text="为了没有泪水的明天"|data-text="为了没有泪水的明天"\\s+className="wg-motto")\\s*>为了没有泪水的明天</div>'
  const MOTTO_EL_RE = new RegExp(MOTTO_EL_PAT, 'g')
  const MOTTO_DATA_ATTR = 'data-text="为了没有泪水的明天"'
  const countMottoEl = (src: string): number => [...src.matchAll(MOTTO_EL_RE)].length
  const mottoElIndex = (src: string): number => src.search(new RegExp(MOTTO_EL_PAT))
  const widgetTsx = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'widget.tsx'),
    'utf-8'
  )
  const widgetCss = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'widget.css'),
    'utf-8'
  )
  /** v3.css：--grad-motto 令牌的定义处（V4.25 激励语渐变改引该令牌） */
  const v3Css = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'theme', 'v3.css'),
    'utf-8'
  )
  /** brand.ts：院校色注入层（V4.25.2 艺术字派生色的唯一产地） */
  const brandTs = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'theme', 'brand.ts'),
    'utf-8'
  )
  const boundsSrc = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'lib', 'widgetBounds.ts'),
    'utf-8'
  )
  /** 剥注释后的 CSS：断言「旧类已删除」用（注释里提旧类名是合法的历史记述） */
  const widgetCssBare = widgetCss.replace(/\/\*[\s\S]*?\*\//g, '')
  /** 折叠态分支 = `if (collapsed) {` 到「快捷添加态」注释之间 */
  const collapsedBranch = widgetTsx.slice(
    widgetTsx.indexOf('if (collapsed) {'),
    widgetTsx.indexOf('// ---------- 快捷添加态')
  )
  /** 快捷添加态分支（属展开态家族）= 「快捷添加态」到「计时中」注释之间 */
  const quickAddBranch = widgetTsx.slice(
    widgetTsx.indexOf('// ---------- 快捷添加态'),
    widgetTsx.indexOf('// ---------- 计时中')
  )
  /** 常驻展开态（含计时中）分支 = 「计时中」注释到文件尾 */
  const persistentBranch = widgetTsx.slice(widgetTsx.indexOf('// ---------- 计时中'))

  it('★ 文案铁律：恰好 9 个汉字，无标点 / 无引号 / 无省略号', () => {
    expect(MOTTO).toBe('为了没有泪水的明天')
    expect(MOTTO).toHaveLength(9)
    expect(MOTTO).toMatch(/^[\u4e00-\u9fa5]{9}$/)
  })

  it('★ 两个状态都渲染：折叠态 1 处 + 展开态家族 2 处，且硬编码不做成配置', () => {
    expect(countMottoEl(collapsedBranch), '折叠态应有 1 处激励语').toBe(1)
    expect(countMottoEl(quickAddBranch), '快捷添加态应有 1 处激励语').toBe(1)
    expect(countMottoEl(persistentBranch), '常驻展开态应有 1 处激励语').toBe(1)
    // 全文恰好三处，不多不少（防复制粘贴式扩散）
    expect(countMottoEl(widgetTsx), '全文恰好三处激励语元素').toBe(3)
    // ★ V4.25：三处都必须带 data-text（::before 叠层的数据源，见艺术字四层断言）
    expect(widgetTsx.split(MOTTO_DATA_ATTR).length - 1, 'data-text 应恰有三处').toBe(3)
    // 三个渲染点都是字面量文本，不是从设置/配置读的变量
    // （刻意不做可配置：Settings 恒 6 字段契约 C1 钉死字段数）
    expect(widgetTsx).not.toMatch(/className="wg-motto">\{/)
  })

  it('★ WIDGET_COLLAPSED_H = 94：三带实测 28 + 36 + 30，常量与 CSS 严格相等', () => {
    // V4.25 重设计（视觉稿改进点①②③）：折叠态从「两行（56 + 26）」改为三带 ——
    //   语境带 .wg-ctx-band 28px：左 .up 语境标签、右 button.wg-exp 两端对齐
    //     （展开按钮从信息行迁出，不再与 28px 焦点数字抢焦点）；
    //   信息带 .wg-info-band 36px：.nm / .n / .u 同一 baseline 行（28px 数字
    //     上下各 4px 呼吸）；
    //   激励语 .wg-motto 30px：两态统一盒高（旧折叠态 26px 的切换位移重排消除）。
    // 旧 .wg-collapsed-top / .wg-cd-stack 整组删除；激励语上沿还有一根
    // .wg-motto-rule 零布局高度渐变分隔线（height:0 + ::before 绘线）。
    // 折叠态窗口高的**常态**由本常量经 setCollapsed →
    // setContentSize 决定（autoFit 的折叠态分支只在「窗口已矮于内容」时兜底撑高，
    // V4.21 新增）；只改 CSS 不改常量 → 激励语带会被 .wg-root 的 overflow:hidden
    // 静默裁掉。实测依据见 probe-widget-motto.cjs。
    expect(WIDGET_COLLAPSED_H).toBe(94)
    const ctxH = Number(cssRule(widgetCss, '.wg-ctx-band').match(/height:\s*(\d+)px/)![1])
    const infoH = Number(cssRule(widgetCss, '.wg-info-band').match(/height:\s*(\d+)px/)![1])
    // 正则带前边界，避免匹配到 line-height（基类规则里两者都是 30px，但判据
    // 必须钉的是独立的 height 声明，否则行高写错也照样绿）
    const mottoH = Number(cssRule(widgetCss, '.wg-motto').match(/(?:^|[\s;{])height:\s*(\d+)px/)![1])
    expect(ctxH).toBe(28)
    expect(infoH).toBe(36)
    expect(mottoH).toBe(30)
    // ★ 这条恒等式是「CSS 与常量不许脱钩」的核心护栏：两边不同步就红
    expect(ctxH + infoH + mottoH).toBe(WIDGET_COLLAPSED_H)
    // 激励语分隔线：零布局高度（不占 94px 的一分一毫）
    const rule = cssRule(widgetCss, '.wg-motto-rule')
    expect(rule).toMatch(/height:\s*0/)
    const ruleBefore = cssRule(widgetCss, '.wg-motto-rule::before')
    // V4.25.1：渐改用 --grad-motto 五段流光（旧深→主→深两端明度太近，
    //   1px 上不可见）；线高 3px（用户实测反馈 1px 太细）；线中心压边界
    expect(ruleBefore).toMatch(/background:\s*var\(--grad-motto\)/)
    expect(ruleBefore).toMatch(/height:\s*3px/)
    expect(ruleBefore).toMatch(/top:\s*50%/)
    expect(ruleBefore).toMatch(/transform:\s*translateY\(-50%\)/)
    // 旧两行结构已随三带化删除（注释里提旧类名合法，故用剥注释版判断）
    expect(widgetCssBare, '旧行容器 .wg-collapsed-top 应已删除').not.toMatch(/\.wg-collapsed-top\s*\{/)
    expect(widgetCssBare, '旧堆叠结构 .wg-cd-stack 应已删除').not.toMatch(/\.wg-cd-stack\s*\{/)
    // 常量注释里写明了原因（可维护性：后人想改回 82 会先看到为什么是 94）
    expect(boundsSrc).toContain('WIDGET_COLLAPSED_H = 94')
    expect(boundsSrc).toContain('为了没有泪水的明天')
  })

  it('★ 折叠态三带结构：height:auto + 纵向；语境带两端对齐 / 信息带基线对齐', () => {
    const collapsed = cssRule(widgetCss, '.wg-collapsed')
    expect(collapsed).toMatch(/height:\s*auto/)
    expect(collapsed).toMatch(/flex-direction:\s*column/)
    // 语境带：28px 定高横向行容器 —— 左标签右按钮两端对齐（改进点①：
    // 展开按钮迁出信息行，不再与 28px 焦点数字抢焦点）
    const ctx = cssRule(widgetCss, '.wg-ctx-band')
    expect(ctx).toMatch(/height:\s*28px/)
    expect(ctx).toMatch(/display:\s*flex/)
    expect(ctx).toMatch(/justify-content:\s*space-between/)
    expect(ctx).toMatch(/align-items:\s*center/)
    // 语境标签：12px/500 muted（改进点①：旧 11px 无字重像脚注）
    const up = cssRule(widgetCss, '.wg-ctx-band .up')
    expect(up).toMatch(/font-size:\s*var\(--fs-sm\)/)
    expect(up).toMatch(/font-weight:\s*500/)
    // 信息带：36px 定高，名称 / 数字 / 单位同一 baseline 行（改进点②③：
    // 与展开态 .wg-cd-row 同一视觉签名）
    const info = cssRule(widgetCss, '.wg-info-band')
    expect(info).toMatch(/height:\s*36px/)
    expect(info).toMatch(/display:\s*flex/)
    expect(info).toMatch(/align-items:\s*baseline/)
  })

  it('★ 艺术字四层：楷体栈 + 流光彩墨渐变 + 同色系描边 + ::before 垂直光照 + 双层落影', () => {
    const motto = cssRule(widgetCss, '.wg-motto')
    // 零联网硬约束：CSP 未声明 font-src → 禁 web font，只能系统字体栈
    expect(motto).toMatch(/font-family:\s*"KaiTi"/)
    expect(motto).toContain('"STKaiti"')
    expect(motto).toContain('"Kaiti SC"')
    expect(motto).toContain('"楷体"')
    // ★ V4.25 楷体栈补强：补行楷回退 STXingkai / Xingkai SC（设计稿：楷体缺失时
    //   退行书而非黑体），放在 Kaiti SC / 楷体 之后、PingFang SC 之前
    expect(motto).toContain('"STXingkai"')
    expect(motto).toContain('"Xingkai SC"')
    // ① 渐变填充：V4.25 起改引 v3.css 的 --grad-motto ——
    //   ★ V4.25.4 起为三段单向（深 0% → 主 50% → 高光 100%）：
    //     旧五段对称脉冲的近黑端占 72% 跨度、高光仅 12%，9 字里只有中间 1 字沾光，
    //     实机读作「黑紫实心字」，用户据此否掉；改为从左到右一路过渡、不回折。
    //     右端 #7BA3DC 是同色相提亮停靠点，不是新色相（设计稿风险⑥：刻度外值仅此一类）
    expect(motto).toMatch(/background:\s*var\(--grad-motto\)/)
    // ★ V4.25.2：--grad-motto 本身已改为 var() 引用院校色令牌（详见下方专项断言）
    expect(v3Css).toMatch(
      /--grad-motto:\s*linear-gradient\(\s*100deg\s*,\s*var\(--brand-deep\)\s+0%\s*,\s*var\(--brand\)\s+50%\s*,\s*var\(--motto-hl\)\s+100%\s*\)/
    )
    // 反向钉：不得回退成五段对称脉冲（五个停靠点 / 52% 高光）
    expect(v3Css).not.toMatch(/--grad-motto:[^;]*\s+(?:40%|52%|64%)\s*,/)
    expect(motto).toMatch(/-webkit-background-clip:\s*text/)
    expect(motto).toMatch(/background-clip:\s*text/)
    expect(motto).toMatch(/-webkit-text-fill-color:\s*transparent/)
    // ② 同色系细描边（定形）：0.5px，颜色走 --motto-stroke（V4.25.2 院校色派生）
    expect(motto).toMatch(/-webkit-text-stroke:\s*0\.5px\s+var\(--motto-stroke\)/)
    // ④ text-shadow 双层：纸面落影（中性）+ 品牌色柔光晕（--motto-glow）
    //   （background-clip:text 下阴影从字后渗出，两层透明度分别钉死）
    expect(motto).toMatch(
      /text-shadow:\s*0\s+1px\s+1px\s+rgba\(31,\s*36,\s*48,\s*\.12\)\s*,\s*0\s+0\s+10px\s+var\(--motto-glow\)/
    )
    // ③ ::before 垂直光照叠层：复制同一层文字，底部提亮（体积光）。
    //   依赖 markup 带 data-text（content:attr(data-text)），三处 JSX 已断言。
    const before = cssRule(widgetCss, '.wg-motto::before')
    expect(before).toMatch(/content:\s*attr\(data-text\)/)
    expect(before).toMatch(/background:\s*linear-gradient\(180deg/)
    expect(before).toMatch(/var\(--motto-hl-soft\)/)
    expect(before).toMatch(/-webkit-background-clip:\s*text/)
    expect(before).toMatch(/background-clip:\s*text/)
    // 叠层同样透明填充（否则是一层实体文字压上来，不是「光照」）
    expect(before).toMatch(/-webkit-text-fill-color:\s*(?:transparent|rgba\(0,\s*0,\s*0,\s*0\))/)
    // 回退顺序（不能反）：color 必须写在 -webkit-text-fill-color 之前，
    // 否则旧引擎把文字染成透明直接看不见
    const colorIdx = motto.search(/(?:^|\n)\s*color:\s*/)
    const fillIdx = motto.indexOf('-webkit-text-fill-color')
    expect(colorIdx).toBeGreaterThanOrEqual(0)
    expect(colorIdx).toBeLessThan(fillIdx)
    expect(motto).toMatch(/color:\s*var\(--brand-deep\)/)
    // 顺序的理由写成注释（后人不会手滑调换）
    expect(widgetCss).toContain('先写 color 回退')
  })

  it('★ V4.25.2 院校色同步：分隔线与激励语艺术字四层随院校换肤联动', () => {
    // 用户实机反馈「颜色未与院校色同步」。根因：--grad-motto 是写死的 hex，
    // 而挂件整体早已随院校变（widget.tsx → applyBrandTheme），
    // 于是只有这条分隔线与艺术字锁在中性深蓝，与挂件其余部分割裂。
    //
    // 本组断言把「同步」拆成三段钉死 —— 缺任何一段都会退化回「不随院校色」：
    //   ① 令牌层：--grad-motto 引用院校色变量（左端深 → 主 → 右端高光，单向）
    //   ② 注入层：applyBrandTheme 按院校色派生高光点与三层辅色并注入
    //   ③ 消费层：widget.css 只消费令牌，不再写死院校相关色值
    //   ④ fallback 必须 removeProperty —— 否则换回默认后残留上一个院校的色

    // ① 令牌层（V4.25.4 三段单向：深 0% → 主 50% → 高光 100%）
    expect(v3Css).toMatch(
      /--grad-motto:\s*linear-gradient\(\s*100deg\s*,\s*var\(--brand-deep\)\s+0%\s*,\s*var\(--brand\)\s+50%\s*,\s*var\(--motto-hl\)\s+100%\s*\)/
    )
    // ①b 四个辅色令牌的默认值 = V4.25.1 的写死值（fallback 状态下外观零变化）
    expect(v3Css).toMatch(/--motto-hl:\s*#7BA3DC/)
    expect(v3Css).toMatch(/--motto-stroke:\s*rgba\(25,\s*49,\s*95,\s*\.28\)/)
    expect(v3Css).toMatch(/--motto-glow:\s*rgba\(46,\s*90,\s*172,\s*\.18\)/)
    expect(v3Css).toMatch(/--motto-hl-soft:\s*rgba\(123,\s*163,\s*220,\s*\.42\)/)

    // ② 注入层：四个变量都要有 setProperty，且高光点由院校主色派生
    expect(brandTs).toMatch(/setProperty\('--motto-hl'/)
    expect(brandTs).toMatch(/setProperty\('--motto-stroke'/)
    expect(brandTs).toMatch(/setProperty\('--motto-glow'/)
    expect(brandTs).toMatch(/setProperty\('--motto-hl-soft'/)
    // 高光点必须是「院校主色提亮」而不是写死色 —— 否则主色变了高光不变，
    // 渐变中段会与两端脱节
    expect(brandTs).toMatch(/mixHex\(brand\.primary,\s*'#FFFFFF',\s*0\.42\)/)

    // ③ 消费层：widget.css 里这三处写死色值必须消失
    const widgetCssBare2 = widgetCss.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(widgetCssBare2).not.toMatch(/rgba\(25,\s*49,\s*95,\s*\.28\)/)
    expect(widgetCssBare2).not.toMatch(/rgba\(46,\s*90,\s*172,\s*\.18\)/)
    expect(widgetCssBare2).not.toMatch(/rgba\(123,\s*163,\s*220,\s*\.42\)/)

    // ④ fallback 必须 removeProperty（换回默认院校时不能残留上一个院校的派生色）
    expect(brandTs).toMatch(/removeProperty\('--motto-hl'/)
    expect(brandTs).toMatch(/removeProperty\('--motto-stroke'/)
    expect(brandTs).toMatch(/removeProperty\('--motto-glow'/)
    expect(brandTs).toMatch(/removeProperty\('--motto-hl-soft'\)/)

    // ⑤ 分隔线本体消费的是同一个令牌 —— 与艺术字同源，不会各走各的
    expect(cssRule(widgetCss, '.wg-motto-rule::before')).toMatch(/background:\s*var\(--grad-motto\)/)
  })

  it('★ V4.25.3 展开态呼吸带：分隔线与激励语拉开间距，折叠态 94px 恒等式不受影响', () => {
    // 用户实机反馈「展开态激励语与分割线距离有点近」。
    // 根因是结构性的：展开态字号 22px 而行盒与折叠态统一 30px，
    // 文字在行盒内的上余量只剩约 3.4px；分隔线原本压在 .wg-bd 与 .wg-motto
    // 的边界上（3px 线上下各切一半），于是「线底 → 字顶」只剩 1.9px。
    // 折叠态因字号 18px，余量 5.5px，间距 4px，本来就宽裕。
    //
    // 修法：给展开态的分隔线一条 6px 高的独立带，线画在带中央 →
    // 间距 6/2 + 3.4 − 1.5 = 4.9px（探针实测 5.5px），两态就此拉平。

    // ① 基类仍是零布局高度 —— 折叠态用
    expect(cssRule(widgetCss, '.wg-motto-rule')).toMatch(/height:\s*0/)
    // ② 展开态由相邻兄弟选择器给出 6px 呼吸带
    const breath = cssRule(widgetCss, '.wg-bd + .wg-motto-rule')
    expect(breath).toMatch(/height:\s*6px/)
    // ③ ★ 折叠态的 rule 前面是 .wg-info-band，折叠态**根本没有 .wg-bd**，
    //    故 `.wg-bd +` 永不命中它 —— 94px 恒等式（28+36+30）分毫不受影响。
    //    这条断言是「呼吸带不得误伤折叠态」的唯一机械保障：
    //    哪天有人把折叠态也加上 .wg-bd 或改用别的选择器，这里立刻红。
    //    ⚠️ 必须匹配 className 属性而不是裸 'wg-bd' 字样 —— 注释里提到
    //    「呼吸带只加在展开态（.wg-bd + .wg-motto-rule）」是合法叙述，
    //    按裸字样匹配会把注释当成结构（曾据此误判一次）。
    expect(
      collapsedBranch,
      '折叠态分支不应出现 className="wg-bd"，否则会误命中呼吸带选择器'
    ).not.toContain('className="wg-bd"')
    // ④ 折叠态恒等式仍然成立（28 + 36 + 0 + 30 = 94）
    const ctxH = Number(cssRule(widgetCss, '.wg-ctx-band').match(/height:\s*(\d+)px/)![1])
    const infoH = Number(cssRule(widgetCss, '.wg-info-band').match(/height:\s*(\d+)px/)![1])
    const mottoH = Number(cssRule(widgetCss, '.wg-motto').match(/(?:^|[\s;{])height:\s*(\d+)px/)![1])
    expect(ctxH + infoH + mottoH).toBe(WIDGET_COLLAPSED_H)
    // ⑤ 呼吸带必须用 height 而非 margin：挂件高度口径 report() 只算
    //    getBoundingClientRect().height（border-box），**不含 margin** ——
    //    用 margin 会导致内容变高而上报值不变 → 被 .wg-root 的 overflow:hidden
    //    静默裁掉（V4.21 事故模式：折叠态激励语整条不见）。
    expect(breath, '呼吸带不得用 margin（不进 report() 求和，会导致裁切）').not.toMatch(/margin/)
  })

  it('★ 单行兜底：nowrap + fit-content + ellipsis，且无横向 padding（不平移渐变）', () => {
    const motto = cssRule(widgetCss, '.wg-motto')
    expect(motto).toMatch(/white-space:\s*nowrap/)
    expect(motto).toMatch(/width:\s*fit-content/)
    expect(motto).toMatch(/max-width:\s*100%/)
    expect(motto).toMatch(/text-overflow:\s*ellipsis/)
    // background-clip:text 下横向 padding 会把渐变相对文字平移，一个都不能有
    expect(motto).not.toMatch(/padding:/)
    // ★ V4.25 左缘对齐：展开态 16px（--sp-4，与卡片 / 开始专注按钮左缘同线），
    //   折叠态 20px（--sp-5，见下方 .wg-collapsed .wg-motto）—— 两态各自形成
    //   完整左侧竖线。align-self 必须从 center 改回 flex-start：居中的话
    //   fit-content 盒子虽仍在左缘，但「左缘竖线」的语义依赖起点对齐。
    expectMarginLeft(motto, 16, 'var(--sp-4)')
    expect(motto).toMatch(/align-self:\s*flex-start/)
  })

  it('字号字距分档：展开 22px / 3px / 30px，折叠 18px / 3px / 30px', () => {
    // V4.21：展开态激励语放大（原 15px / 2px / 26px）—— 用户实机反馈「展开态字号偏小」。
    // V4.23：折叠态激励语放大（原 11px / 1px / 18px）—— 用户实机反馈
    //   「折叠态这几个字还是太小」。
    // ★ V4.25：两态字号**对调**（折叠态常驻取轻 18px / 展开态临时取扬 22px）、
    //   字距统一 3px（艺术字疏朗气息，≈0.14em），且**盒高两态统一 30px** ——
    //   旧折叠态 26px 与展开态 30px 不同高，切换时该带位移重排（改进点④），
    //   本轮消除；三带总高 28 + 36 + 30 = 94。
    const motto = cssRule(widgetCss, '.wg-motto')
    expect(motto).toMatch(/font-size:\s*22px/)
    expect(motto).toMatch(/letter-spacing:\s*3px/)
    expect(motto).toMatch(/line-height:\s*30px/)
    const cm = cssRule(widgetCss, '.wg-collapsed .wg-motto')
    expect(cm).toMatch(/font-size:\s*18px/)
    expect(cm).toMatch(/letter-spacing:\s*3px/)
    expect(cm).toMatch(/line-height:\s*30px/)
    // ★ 左缘对齐（V4.25）：折叠态 20px（--sp-5，与语境带标签 / 信息带名称左缘同线）
    expectMarginLeft(cm, 20, 'var(--sp-5)')
    // ★ 盒高由基类的 height:30px 提供（两态同盒高是改进点④的落点）——
    //   恒等式测试已钉死基类 30px；折叠态覆盖规则只改字号 / 字距 / 左缘，
    //   不再单独声明高度（旧 V4.23「折叠态盒高必须与行高一致（26px）」的
    //   担忧随之消失：盒高只有一个来源，改不坏）。
  })

  it('★ 折叠态激励语不得被悄悄改回小字（18px 档，V4.25 对调，勿改回 22px）', () => {
    // ★ 这条断言存在的理由：V4.25 把两态字号**对调**（折叠态常驻取轻 18px /
    //   展开态临时取扬 22px）。改回去（某次「统一字号 / 常驻就该醒目」的重构）
    //   不会有任何报错 —— 探针虽会红，但探针量的是**构建产物**、不随源码改动
    //   自动跑；这条单测钉住**源码**，两者合起来才不留死角。
    //   判据写成对 CSS 规则体的正则匹配（沿用 cssRule 辅助函数：先剥注释再匹配，
    //   规则边界用 (?:^|\}) 前缀，避免误配后代选择器 .wg-collapsed .wg-motto）。
    const cm = cssRule(widgetCss, '.wg-collapsed .wg-motto')
    expect(cm, '折叠态激励语字号必须是 18px（V4.25 对调：常驻取轻）').toMatch(
      /font-size:\s*18px/
    )
    expect(cm, '折叠态激励语字距必须是 3px（两态统一，勿改回 2px）').toMatch(
      /letter-spacing:\s*3px/
    )
    // ★ 层级护栏（V4.25 再次反转，命题不变）：V4.23 起是「折叠 22 > 展开 18」，
    //   V4.25 对调为「折叠 18 < 展开 22」—— 这不是 bug，而是「折叠态常驻取轻、
    //   展开态临时取扬」这一诉求的直接结果。护栏不要求方向，只钉住**两者不相等**：
    //   若某次「统一字号」把两者拉成同一个值，折叠/展开就完全失去区分，这条挡住它。
    const base = cssRule(widgetCss, '.wg-motto')
    const cSize = Number(cm.match(/font-size:\s*(\d+(?:\.\d+)?)px/)![1])
    const bSize = Number(base.match(/font-size:\s*(\d+(?:\.\d+)?)px/)![1])
    expect(cSize, '折叠态与展开态的激励语字号必须不同（V4.25 起 18px vs 22px）').not.toBe(bSize)
    // 展开态基类字号仍必须钉住 22px（V4.25 对调后展开态取扬）
    expect(bSize, '展开态激励语字号必须为 22px（V4.25 对调：临时取扬）').toBe(22)
  })

  it('★ 展开态激励语不得被悄悄改回小字（基类 22px / 行高 30px）', () => {
    // ★ 这条断言存在的理由：V4.21 之前的 15px 档在 320px 挂件里偏小，
    //   用户实机反馈「展开态激励语字号偏小」后才放大（15 → 18 → V4.25 22px）。
    //   改回去（某次「统一字号」的重构）却不会有任何报错 —— 探针虽会红，
    //   但探针量的是**构建产物**、不随源码改动自动跑；这条单测钉住**源码**，
    //   两者合起来才不留死角。
    //   判据写成对 CSS 规则体的正则匹配（沿用 cssRule 辅助函数：先剥注释再匹配，
    //   规则边界用 (?:^|\}) 前缀，避免误配后代选择器 .wg-collapsed .wg-motto）。
    const motto = cssRule(widgetCss, '.wg-motto')
    expect(motto, '.wg-motto 基类字号必须是 22px（V4.25 对调放大，勿改回 18px）').toMatch(
      /font-size:\s*22px/
    )
    expect(motto, '.wg-motto 基类行高必须是 30px（两态同盒高，勿改回 26px）').toMatch(
      /line-height:\s*30px/
    )
    // 行高 = 盒高：文字在条带里垂直居中，且高度确定（autoFit 要的就是确定值）
    // ★ 正则必须带前边界：/height:\s*30px/ 会连 `line-height: 30px` 一起匹配上，
    //   那这条断言就变成了「行高对就行」的空断言 —— 盒高写错也照样绿。
    //   故用 (?:^|[\s;{]) 锚住属性名前的空白/分号/花括号，确保匹配的是独立的 height 声明。
    expect(motto, '.wg-motto 盒高必须与行高一致（30px）').toMatch(
      /(?:^|[\s;{])height:\s*30px/
    )
  })

  it('展开态位置：激励语夹在 .wg-bd 与 .wg-ft 之间（内容，不压按钮）', () => {
    const branches: Array<[string, string]> = [
      ['快捷添加态', quickAddBranch],
      ['常驻展开态', persistentBranch]
    ]
    for (const [name, branch] of branches) {
      const bd = branch.indexOf('<div className="wg-bd">')
      const motto = mottoElIndex(branch)
      const ft = branch.indexOf('<div className="wg-ft">')
      expect(bd, `${name} 应有 .wg-bd`).toBeGreaterThan(-1)
      expect(motto, `${name} 应有激励语`).toBeGreaterThan(bd)
      expect(motto).toBeLessThan(ft)
      // ★ V4.25：激励语上沿一根渐变分隔线与其余部分分隔；
      //   V4.25.3 起展开态那条线带 6px 呼吸带（折叠态仍零布局高度）
      expect(branch.indexOf('className="wg-motto-rule"'), `${name} 应有 .wg-motto-rule`)
        .toBeGreaterThan(bd)
      expect(branch.indexOf('className="wg-motto-rule"')).toBeLessThan(motto)
    }
  })

  it('不破坏两态控件：.wg-info-band 新带语义 + .wg-exp 与「展开 + caret」原样保留', () => {
    // .wg-cd-stack 随三带化删除（V4.25）：信息骨架的 flex 语义搬进 .wg-info-band
    //   （一行 baseline：名称可压缩 ellipsis，数字与单位 flex:none 不收缩）。
    const info = cssRule(widgetCss, '.wg-info-band')
    expect(info).toMatch(/display:\s*flex/)
    expect(info).toMatch(/align-items:\s*baseline/)
    expect(cssRule(widgetCss, '.wg-collapsed .n')).toMatch(/flex:\s*none/)
    expect(cssRule(widgetCss, '.wg-collapsed .nm')).toMatch(/flex:\s*0 1 auto/)
    // 展开按钮：折叠态唯一下钻入口，指针 / 热区规格不动（V4.24）
    expect(cssRule(widgetCss, '.wg-collapsed .wg-exp')).toMatch(/cursor:\s*pointer/)
    // 折叠态三带 JSX（V4.25）：语境带（.up + 按钮）/ 信息带（.nm + .n + .u）/ 分隔线 / 激励语
    expect(collapsedBranch).toContain('className="wg-ctx-band"')
    expect(collapsedBranch).toContain('className="wg-info-band"')
    expect(collapsedBranch).toContain('className="up"')
    expect(collapsedBranch).toContain('className="nm"')
    expect(collapsedBranch).toContain('className="n"')
    expect(collapsedBranch).toContain('className="u"')
    expect(collapsedBranch).toContain('className="wg-exp"')
    // ★ V4.24：「展开 ▴」→「展开 + .wg-caret(▾)」：字形移入可旋转载体
    //   （inline 元素吃不到 transform），折叠态静态 rotate(180deg) 后与旧版同形。
    //   文案「展开」与类名 wg-exp 保留，故上面两条旧断言不动。
    expect(collapsedBranch).toContain('展开<span className="wg-caret"')
    expect(collapsedBranch).toContain('▾</span>')
  })

  it('探针脚本就位：scripts/probe-widget-motto.cjs（几何实测 PASS/FAIL 由它断言）', () => {
    const probe = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      'scripts',
      'probe-widget-motto.cjs'
    )
    expect(fs.existsSync(probe)).toBe(true)
  })
})

/* ══════════════════════ V4.24 · 折叠/展开过渡 + 两态控件（静态源码断言） ══════════════════════ */

/**
 * 背景（用户原话：「切换生硬、缺乏过渡」）：
 *   挂件是独立 BrowserWindow，窗口高由主进程 setContentSize 一次性设定
 *   （resizable:false）—— CSS 动不了窗口，94px ↔ 约 467px 过去是一帧跳完。
 *   V4.24 的做法：内容层三段式（旧树退场 120ms → 窗口瞬移 → 新树入场 200ms），
 *   动画只碰 opacity / transform / 图标旋转，绝不碰布局几何。
 *
 * 沿用项目既有口径：渲染层依赖 React/浏览器环境，而本项目**刻意没装** jsdom /
 * @testing-library（离线桌面应用，测试全在 Node 环境跑）—— 故这里仍是
 * **QA 静态源码断言**：断言源码确实具备需求点名的每一件事。
 * 纯逻辑部分（时长常量、reduced-motion 归零）走真实函数调用；
 * 几何与动画链路（keyframes 命中、reduced-motion 下 animation-duration 被压没）
 * 由 scripts/probe-widget-motto.cjs 用 headless Edge + CDP 实测。
 */
describe('V4.24 · 折叠/展开过渡与两态控件（静态源码断言）', () => {
  const widgetTsx = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'widget.tsx'),
    'utf-8'
  )
  const widgetCss = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'widget.css'),
    'utf-8'
  )
  const tokensCss = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'theme', 'tokens.css'),
    'utf-8'
  )
  /** 折叠态分支 = `if (collapsed) {` 到「快捷添加态」注释之间 */
  const collapsedBranch = widgetTsx.slice(
    widgetTsx.indexOf('if (collapsed) {'),
    widgetTsx.indexOf('// ---------- 快捷添加态')
  )
  /** 常驻展开态分支 = 「计时中」注释到文件尾 */
  const persistentBranch = widgetTsx.slice(widgetTsx.indexOf('// ---------- 计时中'))

  it('★ 时长常量与 tokens.css 是同一事实的两份字面量（改一边必须同步另一边）', () => {
    // setTimeout 消费 TS 常量、CSS 动画消费令牌 —— 两边漂移的后果是
    // 「内容淡完了窗口还没动」或「窗口动了内容还在淡」（空窗一闪）。
    const fast = Number(tokensCss.match(/--dur-fast:\s*(\d+)ms/)![1])
    const base = Number(tokensCss.match(/--dur-base:\s*(\d+)ms/)![1])
    expect(WIDGET_EXIT_MS).toBe(fast)
    expect(WIDGET_ENTER_MS).toBe(base)
  })

  it('★ switchExitDelay：减少动效下延迟归零（动画被压没时不许留输入迟滞）', () => {
    // tokens.css 全局规则把 animation-duration 压到 0.01ms，此时若还按 120ms
    // 延迟切换，用户体感是「点了没反应、卡一下才换」—— 比没有动画更糟。
    expect(switchExitDelay(false)).toBe(WIDGET_EXIT_MS)
    expect(switchExitDelay(true)).toBe(0)
  })

  it('★ 两态控件：.wg-caret 载体 + 可访问名 + 静态角度差 180°', () => {
    // 字形包进 .wg-caret：inline 元素吃不到 transform，包成 span 才能旋转
    expect(collapsedBranch).toContain('className="wg-caret"')
    expect(persistentBranch).toContain('className="wg-caret"')
    // 可访问名（原生 button 已支持回车/空格触发，这里补命名）
    expect(collapsedBranch).toContain('title="展开挂件"')
    expect(collapsedBranch).toContain('aria-label="展开挂件"')
    expect(persistentBranch).toContain('title="折叠"')
    expect(persistentBranch).toContain('aria-label="折叠挂件"')
    // 静态角度差即状态信号：折叠态 rotate(180deg)（▾→▴），展开态不转（▾）
    expect(cssRule(widgetCss, '.wg-caret')).toMatch(/display:\s*inline-block/)
    expect(cssRule(widgetCss, '.wg-collapsed .wg-caret')).toMatch(/transform:\s*rotate\(180deg\)/)
  })

  it('★ 过渡三相：退场 class + 计时器延迟切换 + 打断语义 + 快捷添加守护', () => {
    // ① 相位 class（根元素挂，CSS 用 `> *` 选中直接子块播动画）
    expect(widgetTsx).toContain("' wg-enter-collapsed'")
    expect(widgetTsx).toContain("' wg-enter-expanded'")
    expect(widgetTsx).toContain('` wg-exit-to-${exiting}`')
    // ② 退场播完才真正切换（setExiting → setTimeout → setCollapsed + IPC）
    expect(widgetTsx).toContain('switchExitDelay(')
    expect(widgetTsx).toContain('switchTimerRef.current = window.setTimeout(')
    expect(widgetTsx).toContain('setExiting(next ?')
    // ③ 打断语义：过渡中再次点击不排队不吞点击，立即切到新目标
    expect(widgetTsx).toContain('window.clearTimeout(switchTimerRef.current)')
    // ④ 退场期间用户改点「快捷添加」→ 放弃这次折叠，别吞掉草稿态
    expect(widgetTsx).toContain('quickOpenRef.current')
  })

  it('★ 动画只碰 opacity/transform：四段内容关键帧严禁布局属性', () => {
    // 这是整套设计的安全前提：autoFit 的 report() 用
    // getBoundingClientRect().height 量子元素高之和，且 28 + 36 + 30 = 94
    // 恒等式不容破坏 —— 动画一旦碰 height/margin/padding，量到的就是动画
    // 中间值，N1 裁切事故会以全新形态复活。
    // ★ 正则必须吃到**整个**关键帧体（from + to 两块）：`[^}]*` 会在第一块
    //   花括号处截断，只校验 from 不校验 to，等于给 to 块开后门。
    for (const name of [
      'wg-enter-collapsed',
      'wg-enter-expanded',
      'wg-exit-to-collapsed',
      'wg-exit-to-expanded'
    ]) {
      const body = widgetCss.match(new RegExp(`@keyframes\\s+${name}\\s*\\{([\\s\\S]*?)\\n\\}`))![1]
      expect(body, `${name} 关键帧必须存在`).toBeTruthy()
      expect(body, `${name} 只能动 opacity/transform`).toMatch(/opacity:/)
      expect(body, `${name} 只能动 opacity/transform`).toMatch(/transform:/)
      expect(body, `${name} 不得动画布局属性`).not.toMatch(
        /(?:^|[\s;{])(?:width|height|margin|padding|top|left|right|bottom)\s*:/
      )
    }
  })

  it('★ 关键帧接线：入场 --dur-base / 退场 --dur-fast + forwards，缓动走 --ease', () => {
    expect(cssRule(widgetCss, '.wg-enter-collapsed > *')).toMatch(
      /animation:\s*wg-enter-collapsed\s+var\(--dur-base\)\s+var\(--ease\)/
    )
    expect(cssRule(widgetCss, '.wg-enter-expanded > *')).toMatch(
      /animation:\s*wg-enter-expanded\s+var\(--dur-base\)\s+var\(--ease\)/
    )
    // 退场带 forwards：钉在末帧，防止计时器与动画结束时差一帧的回闪
    expect(cssRule(widgetCss, '.wg-exit-to-collapsed > *')).toMatch(
      /animation:\s*wg-exit-to-collapsed\s+var\(--dur-fast\)\s+var\(--ease\)\s+forwards/
    )
    expect(cssRule(widgetCss, '.wg-exit-to-expanded > *')).toMatch(
      /animation:\s*wg-exit-to-expanded\s+var\(--dur-fast\)\s+var\(--ease\)\s+forwards/
    )
  })

  it('★ 图标翻转关键帧：to 帧必须等于该态静态 transform', () => {
    // reduced-motion 下动画被压没时元素停在 to 帧 —— 折叠态必须停 180°、
    // 展开态必须停 0°，否则「降级」会把图标停成反向，状态标识直接反了。
    // ★ 同样要防花括号截断：非贪婪吃到关键帧收尾括号为止。
    expect(widgetCss).toMatch(/@keyframes\s+wg-caret-to-up\s*\{[\s\S]*?rotate\(180deg\)/)
    expect(widgetCss).toMatch(/@keyframes\s+wg-caret-to-down\s*\{[\s\S]*?rotate\(0deg\)/)
    // 入场/退场共用同一组关键帧（角度连续），且退场带 forwards
    expect(cssRule(widgetCss, '.wg-enter-collapsed .wg-caret')).toMatch(/animation:\s*wg-caret-to-up/)
    expect(cssRule(widgetCss, '.wg-exit-to-collapsed .wg-caret')).toMatch(/forwards/)
    expect(cssRule(widgetCss, '.wg-enter-expanded .wg-caret')).toMatch(/animation:\s*wg-caret-to-down/)
    expect(cssRule(widgetCss, '.wg-exit-to-expanded .wg-caret')).toMatch(/forwards/)
  })

  it('★ 热区达标：.wg-exp min-height 走 --hit-min，.wg-icobtn 用伪元素伸到 28px', () => {
    // 原 .wg-exp 是 11px 裸文字（约 40×14 热区），低于令牌的桌面端最小可点击目标
    const exp = cssRule(widgetCss, '.wg-collapsed .wg-exp')
    expect(exp).toMatch(/min-height:\s*var\(--hit-min\)/)
    expect(exp).toMatch(/display:\s*inline-flex/)
    // 视觉尺寸不变、只伸命中区：22×22 → 28×28（inset:-3px）
    const ico = cssRule(widgetCss, '.wg-icobtn')
    expect(ico).toMatch(/position:\s*relative/)
    expect(widgetCss).toMatch(/\.wg-icobtn::after\s*\{[^}]*inset:\s*-3px/)
  })

  it('★ 减少动效链路：tokens.css 全局降级命中挂件文档（widget.tsx 显式引入）', () => {
    // 挂件是独立文档，全局 :focus-visible / reduced-motion 能不能命中
    // 取决于 import 链 —— widget.tsx 必须显式引入 tokens.css（三连 import 之一）
    expect(widgetTsx).toContain("import './theme/tokens.css'")
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)')
    expect(tokensCss).toMatch(/animation-duration:\s*0\.01ms\s*!important/)
    expect(tokensCss).toMatch(/transition-duration:\s*0\.01ms\s*!important/)
  })

  it('★ 探针同步：probe-widget-motto.cjs 验新关键帧与 reduced-motion 实测', () => {
    // 静态断言钉源码、探针量产物 —— 探针若没同步，构建产物里的动画/降级
    // 就是无人验证的状态（V4.23 的教训：探针不随源码自动跑）。
    const probe = fs.readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'probe-widget-motto.cjs'),
      'utf-8'
    )
    expect(probe).toContain('wg-caret')
    expect(probe).toContain('wg-enter-collapsed')
    expect(probe).toContain('prefers-reduced-motion')
    // ★ V4.25 追加：三带骨架与 data-text 也必须落在探针里 —— 探针的折叠态
    //   骨架若还是旧两行结构，量到的 94 恒等式就是假数据。
    expect(probe).toContain('wg-ctx-band')
    expect(probe).toContain('wg-info-band')
    expect(probe).toContain('wg-motto-rule')
    expect(probe).toContain('data-text')
  })
})

/* ══════════════════════ V4.21 · 注释防漂移（autoFit 折叠态自愈） ══════════════════════ */

/**
 * 把一个源文件切成「注释块」序列。
 *
 * ★ 为什么按块切而不是整篇正则：一段注释常把一句话拆成多行
 *   （V4.21 之前 widgetBounds.ts 那句失真描述就跨了两行：
 *   「…autoFit 对 widgetCollapsed」与「直接 return」分属两行）。
 *   整篇单行正则会漏掉跨行的那句；按块收集后压成一行再断句才抓得住。
 *   连续的 // 行注释合并成一块，块注释（/** … *\/ 与 JSX {/* … *\/}）各自成块。
 */
function commentChunks(src: string): string[] {
  const chunks: string[] = []
  let buf: string[] = []
  let inBlock = false
  const flush = (): void => {
    if (buf.length > 0) {
      chunks.push(buf.join('\n'))
      buf = []
    }
  }
  for (const line of src.split(/\r?\n/)) {
    const t = line.trim()
    if (inBlock) {
      buf.push(line)
      if (t.includes('*/')) {
        inBlock = false
        flush()
      }
      continue
    }
    if (t.includes('/*')) {
      flush()
      buf.push(line)
      if (!t.includes('*/')) inBlock = true
      else flush()
      continue
    }
    if (t.startsWith('//')) {
      buf.push(line)
      continue
    }
    flush()
  }
  flush()
  return chunks
}

/** 否定词：出现在「直接 return」之前即表示该句在**否认**这层机制（合法的反例表述） */
const NEGATION_TOKENS = ['不再', '不是', '并非', '不会', '不能', '不该', '未曾', '没有', '没被']

/**
 * 找出「注释声称 autoFit 对折叠态直接 return」这类失真表述。
 *
 * 判据（三条同时成立才算命中，故极窄）：
 *  1. 句中含「直接 return」；
 *  2. 同一句里出现折叠态主体（widgetCollapsed / 折叠）；
 *  3. 「直接 return」前 8 字窗口内**没有**否定词（否则那是「不再直接 return」这类反例）。
 *
 * 为什么要第 3 条：V4.21 之后正确的新表述恰恰是「不再是无条件 return」这类
 * 否定句式；若只做 1+2，新写的正确注释会被自己这条断言判红（假红）。
 */
function findStaleAutoFitClaims(src: string): string[] {
  const out: string[] = []
  for (const chunk of commentChunks(src)) {
    const flat = chunk.replace(/\s+/g, ' ')
    for (const piece of flat.split(/[。；]/)) {
      const sentence = piece.trim()
      if (sentence.length === 0) continue
      const re = /直接\s*return/g
      let m: RegExpExecArray | null
      while ((m = re.exec(sentence)) !== null) {
        const win = sentence.slice(Math.max(0, m.index - 8), m.index)
        if (NEGATION_TOKENS.some((n) => win.includes(n))) continue
        if (/widgetCollapsed|折叠/.test(sentence)) {
          out.push(sentence)
          break
        }
      }
    }
  }
  return out
}

/**
 * 注释即契约：V4.21 给 autoFit 加了折叠态自愈分支后，两处旧注释立刻失真；
 * 本断言防止同类漂移复发。
 *
 * 背景：commit a619701 给 electron/main.ts 的 widgetOps.autoFit 加了折叠态自愈分支
 * ——折叠态下若渲染层上报的 contentH 大于当前窗口内容高，就把窗口撑到 contentH
 * （只增不减），然后才 return。于是「主进程 autoFit 对 widgetCollapsed 直接 return」
 * 这句描述从「事实」变成了「失真」：后人会据此以为折叠态根本不上报/不参与 autoFit，
 * 进而把渲染层那次上报删掉，把自愈通道掐断。
 *
 * ★ 为什么不用宽泛的 /直接 return/ 全文否定：
 *   展开态分支等合法场景可能合理出现类似措辞。断言只针对**这两处文件**里的
 *   **特定旧句式**（同句同时含「直接 return」与折叠态主体），宁可窄而准，
 *   不要宽而脆 —— 宽了会误伤合法表述，让这条护栏自己变成噪声。
 */
describe('V4.21 · 注释防漂移：不再声称「autoFit 对折叠态直接 return」', () => {
  const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')
  const TARGETS: Array<[string, string]> = [
    ['src/widget.tsx', path.join(SRC_ROOT, 'widget.tsx')],
    ['src/lib/widgetBounds.ts', path.join(SRC_ROOT, 'lib', 'widgetBounds.ts')]
  ]

  for (const [label, file] of TARGETS) {
    it(`${label}：注释里不得出现「autoFit 对折叠态直接 return」的失真描述`, () => {
      const claims = findStaleAutoFitClaims(fs.readFileSync(file, 'utf-8'))
      expect(
        claims,
        `${label} 仍把「折叠态 autoFit 直接 return」写成事实：` +
          `\n${claims.map((c) => `  · ${c}`).join('\n')}` +
          `\n  V4.21 起 autoFit 对折叠态有一道「窗口矮于内容就撑高（只增不减）」的自愈兜底，` +
          `\n  注释须改成「不再是直接 return / 有自愈兜底」这类现状描述。`
      ).toEqual([])
    })
  }

  it('判据自检：注入 V4.21 之前的旧句式必须被抓到（防断言自身失效）', () => {
    // ★ 这条自检是本护栏的「有效性证明」：若 findStaleAutoFitClaims 因任何
    //   改动而恒返回空，上面两条断言会永远绿 —— 那就是一条空断言。
    //   故这里用 V4.21 之前的**原句**做阳性对照，必须命中。
    const OLD_WORDING = [
      '// 折叠态由 setCollapsed 固定 WIDGET_COLLAPSED_H（74，V4.20 起含激励语行），',
      '// 不参与贴合；主进程 autoFit 对 widgetCollapsed 也直接 return，双保险。'
    ].join('\n')
    expect(findStaleAutoFitClaims(OLD_WORDING).length).toBeGreaterThan(0)

    // 反向对照：V4.21 之后的**正确**新句式（否定式）不得被判红，
    // 否则这条护栏会把刚改对的注释判成漂移。
    // ★ 数字要与 src/widget.tsx 里的现行注释保持一致（V4.25 起为 94）——
    //   这条样本是「当前正确写法」的镜像，数字一漂就失去对照意义。
    const NEW_WORDING = [
      '// 折叠态窗口高的**常态**仍由 WIDGET_COLLAPSED_H（94）经 setCollapsed 决定，',
      '// 不参与常规贴合。但主进程 autoFit 对折叠态**已不是直接 return**（V4.21）：',
      '// 它先做一道「窗口比内容矮就撑高、只增不减」的自愈兜底。'
    ].join('\n')
    expect(findStaleAutoFitClaims(NEW_WORDING)).toEqual([])
  })
})
/**
 * ★★ V4.26 · 启动竞态修复的接线护栏 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *
 * 实机故障：挂件启动时窗口卡在高高度、内容只有顶部折叠态、下方大片空白。
 * 成因是「渲染层首帧 collapsed=false」与「主进程折叠分支只增不减」的竞态：
 *   首帧按展开态上报 ~440 → 主进程认为折叠内容变高把窗口撑开
 *   → 数据到位后切回折叠态上报 94 → 94 < curH 不触发 → 永远缩不回。
 *
 * 纯函数的行为由上面的单测覆盖；这里钉的是**接线**：
 * 主进程必须传 query、折叠分支必须走 resolveCollapsedAutoFit、
 * 渲染层初始态必须来自 parseInitialCollapsed。任何一处退化都会让竞态复活，
 * 而竞态在离屏探针里量不到（探针不起主进程）—— 只能靠源码护栏。
 */
describe('V4.26 · 启动竞态修复接线：query 传参 + 折叠档双向贴合', () => {
  const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')
  const REPO_ROOT = path.resolve(SRC_ROOT, '..')
  const mainTs = fs.readFileSync(path.join(REPO_ROOT, 'electron', 'main.ts'), 'utf-8')
  const widgetTsx = fs.readFileSync(path.join(SRC_ROOT, 'widget.tsx'), 'utf-8')

  it('主进程建窗时必须把磁盘折叠态用 query 传给挂件页（prod + dev 两条路径）', () => {
    // prod：loadFile 走 query 选项
    expect(mainTs, 'loadFile 必须传 query.collapsed').toContain('query: { collapsed: collapsedQuery }')
    // dev：loadURL 同样要拼上 collapsed
    expect(mainTs, 'dev 分支的 loadURL 也须带 collapsed').toContain('widget.html?collapsed=')
    // 取值必须来自磁盘偏好，不能写死常量
    expect(mainTs).toContain('collapsedQuery = readUiPrefs().widgetCollapsed')
  })

  it('★ 折叠分支必须走 resolveCollapsedAutoFit（不得退回「只增不减」）', () => {
    expect(mainTs).toContain('resolveCollapsedAutoFit(')
    // 反向钉：旧实现的核心判据 `if (target > curH)` 不得再出现 ——
    // 它正是「只增不减」的成因（窗口被撑高后再也缩不回）
    expect(
      mainTs.includes('if (target > curH)'),
      '折叠分支不得再出现只增不减的 `if (target > curH)` 判据'
    ).toBe(false)
  })

  it('渲染层首帧折叠态必须来自 parseInitialCollapsed（不得再硬编码 useState(false)）', () => {
    expect(widgetTsx).toContain('parseInitialCollapsed')
    // ⚠️ 只钉「collapsed 这一处初始化」：文件里别处出现 useState(false) 是合法的。
    //   用 indexOf + 定长切片而非正则：初始化体里本身含括号，正则一碰就碎。
    const marker = 'const [collapsed, setCollapsed] = useState('
    const at = widgetTsx.indexOf(marker)
    expect(at, '未找到 collapsed 的 useState 初始化').toBeGreaterThanOrEqual(0)
    const initSnippet = widgetTsx.slice(at, at + 220)
    expect(initSnippet, 'collapsed 初始态必须来自 parseInitialCollapsed').toContain('parseInitialCollapsed')
    // 必须带 location 守卫：单测跑在 node 环境，没有 location
    expect(initSnippet, '必须带 typeof location 守卫').toContain('typeof location')
    // 反向钉：不得退回硬编码展开
    expect(initSnippet.startsWith(marker + 'false')).toBe(false)
  })
})
