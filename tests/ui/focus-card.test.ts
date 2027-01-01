/**
 * V4.16 主界面「专注时长」卡单元测试
 * ============================================================
 * 改动横跨三处：数据层（focus:add / focus:list / focus-days.json）、
 * 挂件接线（widget.tsx 专注 session 落盘、防双记）、
 * 主界面（FocusSection 组件 + focusStats 纯函数 + .fc-* 样式 + App 右栏插卡）。
 *
 * ★ 为什么是「纯函数真跑 + 源码正则静态断言 + IPC 三侧」三层 ━━━━━━━━━━━━━━━
 *   vitest 环境是 `environment: 'node'`（见 vite.config.ts），仓库未装 jsdom /
 *   happy-dom，`document` 在测试里不存在 → 组件级 DOM 行为测不了。
 *   故采取与 tests/ui/reminder-card.test.ts 同一套策略：
 *     ① focusStats 纯函数（序列/几何/格式化）→ 真跑，断言数值与边界；
 *     ② 渲染层与接线的**显式契约**（import、守卫、clamp、viewBox 常量）→ 静态断言；
 *     ③ IPC 三侧（preload 白名单 / main handler / store / 渲染层封装）→ 静态断言。
 *
 * ★ 防回归的关键不变量（都在下面钉住）：
 *   I1 几何唯一来源：组件 viewBox 数字必须来自 FOCUS_CHART_W/H 常量，禁字面量；
 *   I2 防双记：自然走完判据 focusPrevLeft > 0 + 重置守卫 focusLeft > 0；
 *   I3 全零不除零：maxScale=1，所有几何仍是有限数；
 *   I4 IPC 冻结契约不动：INVOKE_CHANNELS 恒 25 / EVENT_CHANNELS 恒 3，
 *       focus:* 只进 V3_INVOKE_CHANNELS（47 → 49）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FOCUS_CHART_H,
  FOCUS_CHART_W,
  FOCUS_MONTH_COUNT,
  FOCUS_WEEK_DAYS,
  averageSeconds,
  buildMonthSeries,
  buildWeekSeries,
  dayKeysEndingAt,
  focusChartGeometry,
  focusMinutesText,
  formatFocusMinutes,
  monthKeysEndingAt,
  toFocusMinutes,
  totalFocusSeconds
} from '../../src/lib/focusStats'
import type { FocusDayLog } from '../../src/types'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf-8')

/** 剥掉注释，避免断言命中注释里的同名字符串（qa-v413 已验证过这个坑） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

const focusSectionSrc = stripComments(read('src/components/v3/FocusSection.tsx'))
const widgetSrc = stripComments(read('src/widget.tsx'))
const appSrc = stripComments(read('src/App.tsx'))
const v3Css = stripComments(read('src/theme/v3.css'))
const preloadSrc = read('electron/preload.ts')
const mainSrc = stripComments(read('electron/ipc.ts'))
const storeSrc = stripComments(read('electron/store.ts'))
const rendererSrc = stripComments(read('src/ipc.ts'))

// ============================================================
// 一、focusStats 纯函数：常量 / 序列 / 统计 / 几何
// ============================================================
describe('focusStats 常量口径', () => {
  it('周 7 天 / 月 6 个 / 图 300×100', () => {
    expect(FOCUS_WEEK_DAYS).toBe(7)
    expect(FOCUS_MONTH_COUNT).toBe(6)
    expect(FOCUS_CHART_W).toBe(300)
    expect(FOCUS_CHART_H).toBe(100)
  })

  it('★ 零运行时 import（可测性前提；只允许 import type）', () => {
    const code = stripComments(read('src/lib/focusStats.ts'))
    expect(code).not.toMatch(/\bfrom\s+['"]electron['"]/)
    expect(code).not.toMatch(/\bfrom\s+['"]node:/)
    expect(code, 'focusStats 只允许 import type（FocusDayLog）').not.toMatch(/^\s*import(?!\s+type)\s/m)
  })
})

describe('dayKeysEndingAt：本地日期倒数（new Date(y,m-1,d) 防 UTC 偏移）', () => {
  it('普通一周：2026-10-18 n=7 末位=当天、首位=7 天前', () => {
    const keys = dayKeysEndingAt('2026-10-18', 7)
    expect(keys).toHaveLength(7)
    expect(keys[6]).toBe('2026-10-18')
    expect(keys[0]).toBe('2026-10-12')
  })

  it('★ 跨月：2026-01-01 n=7 回跨到 2025-12-26', () => {
    expect(dayKeysEndingAt('2026-01-01', 7)).toEqual([
      '2025-12-26',
      '2025-12-27',
      '2025-12-28',
      '2025-12-29',
      '2025-12-30',
      '2025-12-31',
      '2026-01-01'
    ])
  })

  it('★ 跨年：2026-01-01 n=1 只剩当天', () => {
    expect(dayKeysEndingAt('2026-01-01', 1)).toEqual(['2026-01-01'])
  })

  it('闰年 2/29 不被跳过（本地 Date 自然进位）', () => {
    expect(dayKeysEndingAt('2024-03-01', 2)).toEqual(['2024-02-29', '2024-03-01'])
  })
})

describe('monthKeysEndingAt：本地月份倒数', () => {
  it('★ 跨年：2026-01-15 n=6 → 2025-08 … 2026-01', () => {
    expect(monthKeysEndingAt('2026-01-15', 6)).toEqual([
      '2025-08',
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01'
    ])
  })

  it('普通：2026-10-18 n=6 末位=本月、首位=5 月', () => {
    const keys = monthKeysEndingAt('2026-10-18', 6)
    expect(keys).toHaveLength(6)
    expect(keys[5]).toBe('2026-10')
    expect(keys[0]).toBe('2026-05')
  })
})

describe('buildWeekSeries：周视图序列', () => {
  const log: FocusDayLog = { '2026-10-18': 1500, '2026-10-17': 600 }
  const pts = buildWeekSeries(log, '2026-10-18')

  it('长度 7 且末位是今天（label=今日 + highlight）', () => {
    expect(pts).toHaveLength(7)
    const last = pts[6]!
    expect(last.key).toBe('2026-10-18')
    expect(last.label).toBe('今日')
    expect(last.highlight).toBe(true)
    expect(last.seconds).toBe(1500)
  })

  it('非今天 label 为 M-D（10-17 / 10-12）且不高亮', () => {
    expect(pts[5]!.label).toBe('10-17')
    expect(pts[5]!.highlight).toBe(false)
    expect(pts[5]!.seconds).toBe(600)
    expect(pts[0]!.label).toBe('10-12')
  })

  it('零值日期 seconds=0 但仍在序列里（保留 x 轴标签、不画柱）', () => {
    expect(pts[0]!.seconds).toBe(0)
    expect(pts[0]!.highlight).toBe(false)
  })
})

describe('buildMonthSeries：月视图序列（月度累加）', () => {
  const log: FocusDayLog = {
    '2026-08-10': 1200,
    '2026-08-31': 300,
    '2026-09-20': 1800,
    '2026-10-05': 300
  }
  const pts = buildMonthSeries(log, '2026-10-18')

  it('长度 6 且末位是本月（label=本月 + highlight）', () => {
    expect(pts).toHaveLength(6)
    const last = pts[5]!
    expect(last.key).toBe('2026-10')
    expect(last.label).toBe('本月')
    expect(last.highlight).toBe(true)
    expect(last.seconds).toBe(300)
  })

  it('★ 月度累加：同月多条相加（8 月 1200+300=1500）、跨月不相混', () => {
    expect(pts[4]!.key).toBe('2026-09')
    expect(pts[4]!.label).toBe('9月')
    expect(pts[4]!.seconds).toBe(1800)
    expect(pts[3]!.key).toBe('2026-08')
    expect(pts[3]!.label).toBe('8月')
    expect(pts[3]!.seconds).toBe(1500)
  })

  it('无记录的自然月 seconds=0', () => {
    expect(pts[0]!.key).toBe('2026-05')
    expect(pts[0]!.seconds).toBe(0)
  })
})

describe('averageSeconds / totalFocusSeconds', () => {
  it('空数组平均为 0', () => {
    expect(averageSeconds([])).toBe(0)
  })

  it('算术平均', () => {
    expect(averageSeconds([60, 120])).toBe(90)
    expect(averageSeconds([0, 0, 0])).toBe(0)
  })

  it('全表总秒数 / 空表 0', () => {
    expect(totalFocusSeconds({ '2026-10-18': 1500, '2026-10-17': 600 })).toBe(2100)
    expect(totalFocusSeconds({})).toBe(0)
  })

  it('脏值（NaN / 负数 / 非数字）不计入', () => {
    const dirty = { a: NaN, b: -5, c: 60, d: 'x' } as unknown as FocusDayLog
    expect(totalFocusSeconds(dirty)).toBe(60)
  })
})

describe('toFocusMinutes / formatFocusMinutes', () => {
  it('四舍五入到整数分钟', () => {
    expect(toFocusMinutes(0)).toBe(0)
    expect(toFocusMinutes(90)).toBe(2)
    expect(toFocusMinutes(3661)).toBe(61)
  })

  it('展示文本：0 秒「0 分钟」不动；0<秒<60 开区间「＜1 分钟」；≥60 不变', () => {
    expect(formatFocusMinutes(0)).toBe('0 分钟') // 真 0 秒：准确，不动
    expect(formatFocusMinutes(1)).toBe('＜1 分钟') // 开区间下沿（>0）
    expect(formatFocusMinutes(30)).toBe('＜1 分钟')
    expect(formatFocusMinutes(59.9)).toBe('＜1 分钟') // 开区间上沿（<60）
    expect(formatFocusMinutes(45 * 60)).toBe('45 分钟')
    expect(formatFocusMinutes(3661)).toBe('61 分钟')
  })

  it('focusMinutesText（无后缀，图表内数值）：同一开区间口径「＜1」', () => {
    expect(focusMinutesText(0)).toBe('0') // 真 0 秒
    expect(focusMinutesText(1)).toBe('＜1')
    expect(focusMinutesText(59.9)).toBe('＜1')
    expect(focusMinutesText(45 * 60)).toBe('45')
    expect(focusMinutesText(3661)).toBe('61')
  })
})

describe('focusChartGeometry：SVG 几何（纯数字）', () => {
  const pts = buildWeekSeries({ '2026-10-18': 3600 }, '2026-10-18')
  const geo = focusChartGeometry(pts)

  it('7 点 → 7 个 slot / 7 根柱', () => {
    expect(geo.bars).toHaveLength(7)
  })

  it('plot 边界与内边距一致（左右 6 / 上 14 / 下 16）', () => {
    expect(geo.plotLeft).toBe(6)
    expect(geo.plotRight).toBe(FOCUS_CHART_W - 6)
    expect(geo.plotTop).toBe(14)
    expect(geo.plotBottom).toBe(FOCUS_CHART_H - 16)
  })

  it('零值柱 h=0（组件据此不画柱、不标数值）', () => {
    for (let i = 0; i < 6; i++) {
      expect(geo.bars[i]!.h).toBe(0)
      expect(geo.bars[i]!.y).toBe(geo.plotBottom)
    }
  })

  it('★ maxScale 含 1.15 余量：最高柱 3600/4140×70 ≈ 60.87 < 绘图区 70', () => {
    // maxScale = 3600 × 1.15 = 4140；plotH = 100 - 14 - 16 = 70
    expect(geo.bars[6]!.h).toBeCloseTo(60.8696, 3)
    expect(geo.bars[6]!.y).toBeCloseTo(23.1304, 3)
    expect(geo.bars[6]!.y).toBeGreaterThan(geo.plotTop)
  })

  it('★ 平均线 y 在绘图区内（avg=3600/7 → 84 - 8.696 ≈ 75.304）', () => {
    expect(geo.avgSeconds).toBeCloseTo(3600 / 7, 6)
    expect(geo.avgLineY).toBeCloseTo(75.3043, 3)
    expect(geo.avgLineY).toBeGreaterThan(geo.plotTop)
    expect(geo.avgLineY).toBeLessThan(geo.plotBottom)
  })

  it('柱在 slot 内居中（x + w/2 = slot 中心；barW = min(slotW/2, 22)）', () => {
    const slotW = (FOCUS_CHART_W - 12) / 7
    const barW = Math.min(slotW * 0.5, 22)
    const b = geo.bars[6]!
    expect(b.w).toBeCloseTo(barW, 6)
    expect(b.x + b.w / 2).toBeCloseTo(6 + 6 * slotW + slotW / 2, 6)
  })

  it('★ I3 全零时 maxScale=1 不除零（所有几何仍是有限数）', () => {
    const zeroGeo = focusChartGeometry(buildWeekSeries({}, '2026-10-18'))
    expect(zeroGeo.avgSeconds).toBe(0)
    expect(zeroGeo.avgLineY).toBe(zeroGeo.plotBottom)
    expect(Number.isFinite(zeroGeo.avgLineY)).toBe(true)
    for (const b of zeroGeo.bars) {
      expect(b.h).toBe(0)
      expect(Number.isFinite(b.x)).toBe(true)
      expect(Number.isFinite(b.y)).toBe(true)
    }
  })

  it('月视图几何同样成立（6 slot）', () => {
    const mGeo = focusChartGeometry(buildMonthSeries({ '2026-10-05': 1800 }, '2026-10-18'))
    expect(mGeo.bars).toHaveLength(6)
    expect(mGeo.bars[5]!.h).toBeGreaterThan(0)
    expect(mGeo.avgLineY).toBeGreaterThan(mGeo.plotTop)
    expect(mGeo.avgLineY).toBeLessThan(mGeo.plotBottom)
  })
})

// ============================================================
// 二、源码正则静态断言（组件 / 挂件 / App / CSS 的显式契约）
// ============================================================
describe('源码静态断言：FocusSection 组件', () => {
  it('★ I1 必须 import SegmentedControl，且 FOCUS_CHART_W/H 来自 ../../lib/focusStats', () => {
    expect(focusSectionSrc).toMatch(/import\s+SegmentedControl\s+from\s+'\.\/SegmentedControl'/)
    expect(focusSectionSrc).toMatch(
      /import\s*\{[^}]*FOCUS_CHART_W[^}]*\}\s*from\s*'\.\.\/\.\.\/lib\/focusStats'/
    )
    expect(focusSectionSrc).toMatch(
      /import\s*\{[^}]*FOCUS_CHART_H[^}]*\}\s*from\s*'\.\.\/\.\.\/lib\/focusStats'/
    )
  })

  it('★ I1 viewBox 数字必须来自常量/变量，组件禁出现字面量 300/100', () => {
    // V4.17 E1：viewBox 高从常量 FOCUS_CHART_H 改为动态变量 chartH（单卡态按
    // 盒子实测高填充，策略 B；非 fill 时 chartH 恒等于 FOCUS_CHART_H，几何不变）。
    // 禁字面量的纪律原样保留，只是把「必须来自常量」放宽为「必须来自变量」。
    expect(focusSectionSrc).toMatch(/viewBox=\{`0 0 \$\{FOCUS_CHART_W\} \$\{chartH\}`\}/)
    expect(focusSectionSrc, 'viewBox 不得写死 300').not.toMatch(/viewBox[^\n]*\b300\b/)
    expect(focusSectionSrc, 'viewBox 不得写死 100').not.toMatch(/viewBox[^\n]*\b100\b/)
  })

  it('分段选项文案定稿（最近一周 / 按月查看），周视图为默认', () => {
    expect(focusSectionSrc).toContain("label: '最近一周'")
    expect(focusSectionSrc).toContain("label: '按月查看'")
    expect(focusSectionSrc).toMatch(/useState<'week' \| 'month'>\('week'\)/)
  })

  it('空态文案与统计位标签（当日学习 / 当月学习 / 总时长）', () => {
    expect(focusSectionSrc).toContain('还没有专注记录')
    expect(focusSectionSrc).toContain('在桌面挂件里开始一次专注，这里就会出现统计')
    expect(focusSectionSrc).toContain("view === 'week' ? '当日学习' : '当月学习'")
    expect(focusSectionSrc).toContain('总时长')
  })

  it('组合图画在同一个 SVG（网格线/柱/平均线/轴标签四类元素齐全）', () => {
    expect(focusSectionSrc).toContain('className="fc-grid"')
    expect(focusSectionSrc).toContain('className={`fc-bar${p.highlight')
    expect(focusSectionSrc).toContain('className="fc-avg"')
    expect(focusSectionSrc).toContain('className={`fc-x${p.highlight')
    // 平均线右端标签「均 N」
    expect(focusSectionSrc).toContain('均 {focusMinutesText(geo.avgSeconds)}')
  })
})

describe('源码静态断言：widget.tsx 挂件接线（防双记）', () => {
  it('必须 import 并调用 focusAdd（两处终点：自然走完 + 重置）', () => {
    expect(widgetSrc).toMatch(/import\s*\{[^}]*focusAdd[^}]*\}\s*from\s*'\.\/ipc'/)
    expect(widgetSrc).toContain('void focusAdd(focusTotalSec)')
    expect(widgetSrc).toContain('void focusAdd(elapsed)')
  })

  it('★ I2 自然走完判据：focusPrevActive && !focusActive && focusPrevLeft > 0 && focusLeft === 0', () => {
    expect(widgetSrc).toMatch(
      /focusPrevActive\.current && !focusActive && focusPrevLeft\.current > 0 && focusLeft === 0/
    )
  })

  it('★ I2 重置守卫含 focusLeft > 0（走完后再点重置只是清显示，不得双记）', () => {
    expect(widgetSrc).toMatch(/\(focusActive \|\| focusLeft > 0\) && elapsed > 0/)
  })

  it('记录失败静默 catch（IPC 失败不能影响计时器）', () => {
    expect(widgetSrc.match(/void focusAdd\([^)]*\)\.catch\(\(\) => \{\}\)/g) ?? []).toHaveLength(2)
  })
})

describe('源码静态断言：App.tsx 右栏插卡', () => {
  it('右栏顶部含 FocusSection（⏱ 专注时长 在 ⏳ 倒计日 之前）', () => {
    const atFocus = appSrc.indexOf('⏱ 专注时长')
    const atCountdown = appSrc.indexOf('⏳ 倒计日')
    expect(atFocus, '专注卡应存在').toBeGreaterThan(-1)
    expect(atCountdown, '倒计日卡应存在').toBeGreaterThan(-1)
    expect(atFocus, '专注卡必须在倒计日卡之前（右栏顶部）').toBeLessThan(atCountdown)
    // V4.17 E1：新增 fill={railMode}（单卡态图表动态填充；窄窗三卡态 fill=false 行为不变）
    expect(appSrc).toContain('<FocusSection log={focusLog} today={today} fill={railMode} />')
  })

  it('focus 卡 flex 2.3 1 0 + minHeight 用 clamp；V5.10 rail 态倒计日铺满、非 rail 态自适应', () => {
    expect(appSrc).toMatch(/flex: '2\.3 1 0'/)
    expect(appSrc).toMatch(/minHeight: 'clamp\(96px, 12vh, 168px\)'/)
    // V5.10：rail 态倒计日 `1 1 0` 铺满剩余高度、非 rail 态 `0 1 auto` 内容自适应；
    // 前沿卡仍为 `1 1 0` 占余量；倒计日的 rail 态写在三元表达式里，不额外形成该字面量。
    expect(appSrc).toContain("flex: railMode ? '1 1 0' : '0 1 auto'")
    expect(appSrc.match(/flex: '1 1 0'/g) ?? []).toHaveLength(1)
  })

  it('refreshAll 拉第 5 组数据 focusList 并 setFocusLog', () => {
    expect(appSrc).toContain('focusList()')
    expect(appSrc).toContain('setFocusLog(f)')
  })
})

describe('源码静态断言：v3.css .fc-* 段走语义令牌', () => {
  it('柱/平均线/网格/高亮轴标签用 var(--brand)/var(--warn)/var(--line-2)', () => {
    expect(v3Css).toMatch(/\.fc-bar\s*\{\s*fill: var\(--brand\)/)
    expect(v3Css).toMatch(/\.fc-bar\.on\s*\{\s*fill-opacity: \.9/)
    expect(v3Css).toMatch(/\.fc-avg\s*\{\s*stroke: var\(--warn\)/)
    expect(v3Css).toMatch(/\.fc-grid\s*\{\s*stroke: var\(--line-2\)/)
    expect(v3Css).toMatch(/\.fc-x\.on\s*\{\s*fill: var\(--warn\)/)
  })

  it('★ .fc-* 段（含其后全部内容）无裸 hex —— 语义色只在 :root', () => {
    const fcSeg = v3Css.slice(v3Css.indexOf('.fc-wrap'))
    expect(fcSeg, '应从 .fc-wrap 开始切').toContain('.fc-wrap')
    expect(fcSeg).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })

  it('字号一律走令牌（无裸 px font-size）', () => {
    const fcSeg = v3Css.slice(v3Css.indexOf('.fc-wrap'))
    expect(fcSeg).not.toMatch(/font-size:\s*\d+(\.\d+)?px/)
  })
})

// ============================================================
// 三、IPC 三侧：preload 白名单 / main handler / store / 渲染层封装
// ============================================================
describe('IPC 三侧：focus:* 通道', () => {
  /** 复刻 qa-v4-ipc-disc 的 extractPreloadList（先行注释剥离 + 抓引号） */
  function extractPreloadList(varName: string): string[] {
    const m = preloadSrc.match(new RegExp(`const ${varName} = \\[([^\\]]*)\\]`))
    expect(m, `preload.ts 应包含 ${varName} 数组`).toBeTruthy()
    const body = m![1]!.replace(/\/\/[^\n]*/g, '')
    return Array.from(body.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
  }

  it('★ I4 V3_INVOKE_CHANNELS 含 focus:add / focus:list（现 63 项），冻结契约不动', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    expect(v3).toContain('focus:add')
    expect(v3).toContain('focus:list')
    // 49 → 51：V4.18 第 2 期新增软科三榜同步 ranking:sync / ranking:status
    // 51 → 52：V4.27 打赏新增 app:consumeInstallDonateFlag
    // 59 → 61：V5.8 新增 widget:beginDrag / widget:endDrag 自定义挂件拖动
    // 62 → 63：增加 win:isVisible
    expect(v3).toHaveLength(63)
    // 冻结契约一个字符都不能动
    expect(extractPreloadList('INVOKE_CHANNELS')).toHaveLength(25)
    expect(extractPreloadList('EVENT_CHANNELS')).toHaveLength(3)
    // focus:* 不得混进冻结数组
    expect(extractPreloadList('INVOKE_CHANNELS')).not.toContain('focus:add')
  })

  it('main 侧两个 handler 存在，且 focus:add 函数体（900 字符内）含 sendDataUpdated()', () => {
    expect(mainSrc).toContain("handle('focus:add'")
    expect(mainSrc).toContain("handle('focus:list'")
    const at = mainSrc.indexOf("handle('focus:add'")
    expect(at, 'focus:add handler 应存在').toBeGreaterThan(-1)
    const seg = mainSrc.slice(at, at + 900)
    expect(seg, 'focus:add 落盘后必须广播 data:updated（主界面图表跟着刷新）').toContain(
      'sendDataUpdated()'
    )
  })

  it('★ focus handler 远离 course:delete（course:* 反向 900 字符窗口不得被牵连）', () => {
    const atCourse = mainSrc.indexOf("handle('course:delete'")
    const atFocus = mainSrc.indexOf("handle('focus:add'")
    expect(atCourse).toBeGreaterThan(-1)
    expect(atFocus, 'focus:add 必须在 course:delete 之后').toBeGreaterThan(atCourse)
    const seg = mainSrc.slice(atCourse, atCourse + 900)
    expect(seg, 'course:* 之后 900 字符内不得出现 sendDataUpdated()').not.toContain(
      'sendDataUpdated()'
    )
  })

  it('store 侧含 addFocusSeconds / readFocusLog / writeFocusLog，文件 focus-days.json', () => {
    expect(storeSrc).toContain('addFocusSeconds(dateKey: string, seconds: number): FocusDayLog')
    expect(storeSrc).toContain('readFocusLog(): FocusDayLog')
    expect(storeSrc).toContain('writeFocusLog(log: FocusDayLog): void')
    expect(storeSrc).toContain('focus-days.json')
  })

  it('渲染层 src/ipc.ts 含两个封装', () => {
    expect(rendererSrc).toMatch(
      /export const focusAdd = \(seconds: number\): Promise<number> =>\s*invokeTyped<number>\('focus:add'/
    )
    expect(rendererSrc).toMatch(
      /export const focusList = \(\): Promise<FocusDayLog> =>\s*invokeTyped<FocusDayLog>\('focus:list'/
    )
  })
})
