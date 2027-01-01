/**
 * V4.17 右栏「单卡视图 + 迷你头条」（E1）单元测试
 * ============================================================
 * 改动横跨六处：App.tsx（activeCard/railMode/三卡 display/滚轮 effect/头条值）、
 * 新组件 RightRail.tsx、FocusSection.tsx（fill prop + ResizeObserver 动态 chartH）、
 * focusStats.ts（chartH 入参 + RAIL_CHART_* 常量）、src/lib/rightRail.ts（滚轮
 * 切换纯函数层，V4.17 修复轮从 App.tsx 抽出）、v3.css（.rail-strip 段 +
 * .fc-wrap.fill 填充规则）。
 *
 * ★ 为什么是「纯函数真跑 + 源码正则静态断言」两层 ━━━━━━━━━━━━━━━━━━━━━━━━━
 *   与 tests/ui/focus-card.test.ts 同一套策略：vitest 是 node 环境
 *   （vite.config.ts，无 jsdom/happy-dom），组件级 DOM 行为测不了。
 *     ① focusStats 纯函数（chartH 入参的几何）→ 真跑，断言数值与边界；
 *     ② 渲染层与接线的**显式契约**（import、display 条件、ref 模式、
 *        clamp 调用、CSS 段位）→ 静态断言。
 *   真实排版（滚轮切换、图表填充、头条 44px）由 scripts/probe-focus-card.cjs
 *   headless Edge 六档实测兜底 —— 静态断言管「代码这么写」，探针管「真的如此」。
 *
 * ★ 防回归的关键不变量（都在下面钉住）：
 *   I1 单卡/降级模式由 matchMedia 断点驱动（两处调用同值计数断言），与
 *      v3.css 的 860/600 对齐；
 *   I2 三卡 flex/minHeight 字面量一个字母不动（活跃卡靠原 flex 值即填满）；
 *   I3 滚轮高频取值全走 ref（widget.tsx:161-196 同帧丢事件教训）；
 *   I4 .rail-strip 段必须在 .fc-wrap 之前（v4-16 裸 hex/px 扫描不假红）；
 *   I5 组件内禁字面量几何：viewBox 高来自 chartH 变量，clamp 上下限来自常量；
 *   I6 探针 VIEWPORTS 每档 mode 与断点规则逐档一致（NC-5 教训：矩阵标错
 *      会静默通过 —— 探针照样输出「全部判据通过 ✓」）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FOCUS_CHART_H,
  RAIL_CHART_MAX_H,
  RAIL_CHART_MIN_H,
  buildWeekSeries,
  focusChartGeometry
} from '../../src/lib/focusStats'
// V4.17 修复轮：滚轮判据纯函数层（真跑单测见第八节）
import {
  RIGHT_CARDS,
  WHEEL_SWITCH_ACCUM,
  WHEEL_SWITCH_COOLDOWN_MS,
  bodyScrollAllows,
  nextRailIndex,
  edgeStep,
  shouldSwitch,
  wheelAccumStep
} from '../../src/lib/rightRail'
// tone 一致性核实（第九节）：分档阈值唯一来源
import { URGENT_MAX_DAYS, WARN_MAX_DAYS, resolveCountdownTier } from '../../src/lib/countdownUrgency'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf-8')

/** 剥掉注释，避免断言命中注释里的同名字符串（与 v4-16 同款，qa-v413 已验证过这个坑） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

const appSrc = stripComments(read('src/App.tsx'))
const railSrc = stripComments(read('src/components/v3/RightRail.tsx'))
const focusSectionSrc = stripComments(read('src/components/v3/FocusSection.tsx'))
const focusStatsSrc = stripComments(read('src/lib/focusStats.ts'))
const railLibSrc = stripComments(read('src/lib/rightRail.ts'))
const v3Css = stripComments(read('src/theme/v3.css'))

// ============================================================
// 一、focusStats 纯函数：chartH 入参 + RAIL_CHART_* 常量
// ============================================================
describe('focusStats：chartH 入参与 rail clamp 常量', () => {
  it('RAIL_CHART_MIN_H=100 / RAIL_CHART_MAX_H=400（单卡态图表高夹取区间）', () => {
    expect(RAIL_CHART_MIN_H).toBe(100)
    expect(RAIL_CHART_MAX_H).toBe(400)
    expect(RAIL_CHART_MIN_H).toBe(FOCUS_CHART_H) // 下限即非 fill 态基准高
  })

  it('★ 默认入参 = FOCUS_CHART_H：不传 chartH 时几何与 V4.16 逐位相同', () => {
    const pts = buildWeekSeries({ '2026-10-18': 3600 }, '2026-10-18')
    const def = focusChartGeometry(pts)
    const explicit = focusChartGeometry(pts, FOCUS_CHART_H)
    expect(def.plotBottom).toBe(FOCUS_CHART_H - 16)
    expect(def).toEqual(explicit)
  })

  it('★ 传入 chartH 时 plot 边界随之伸缩（x 轴基线仍是 chartH-4，勿动 -4）', () => {
    const pts = buildWeekSeries({ '2026-10-18': 3600 }, '2026-10-18')
    const geo = focusChartGeometry(pts, 200)
    expect(geo.plotTop).toBe(14)
    expect(geo.plotBottom).toBe(200 - 16)
    // 绘图区变高 → 同数据的柱更高（maxScale 不变，plotH 84 vs 70）
    expect(geo.bars[6]!.h).toBeCloseTo((3600 / 4140) * (200 - 14 - 16), 6)
    // 平均线仍在绘图区内
    expect(geo.avgLineY).toBeGreaterThan(geo.plotTop)
    expect(geo.avgLineY).toBeLessThan(geo.plotBottom)
  })

  it('chartH 全区间（clamp 上下限）几何均为有限数（不 NaN/不溢出）', () => {
    const pts = buildWeekSeries({ '2026-10-18': 3600 }, '2026-10-18')
    for (const h of [RAIL_CHART_MIN_H, 130, RAIL_CHART_MAX_H]) {
      const geo = focusChartGeometry(pts, h)
      expect(Number.isFinite(geo.plotBottom)).toBe(true)
      for (const b of geo.bars) {
        expect(Number.isFinite(b.x)).toBe(true)
        expect(Number.isFinite(b.h)).toBe(true)
        expect(b.y).toBeLessThanOrEqual(geo.plotBottom + 1e-9)
      }
    }
  })
})

// ============================================================
// 二、源码静态断言：App.tsx 单卡视图接线
// ============================================================
describe('源码静态断言：App.tsx railMode 与三卡 display', () => {
  it('★ I1 activeCard 默认 countdown；matchMedia 断点 861/601 与 CSS 的 860/600 对齐', () => {
    expect(appSrc).toMatch(/useState<RightCardKey>\('countdown'\)/)
    // ★ 断点必须**两处同值**：useState 初始值（App.tsx:177-179）+ useEffect
    //   的 change 监听（App.tsx:201）。旧断言是 toContain —— QA 阴性对照实证：
    //   只把 :201 的 601 改成 641，单测依然全绿（另一处仍命中），单点漂移
    //   静默通过。改计数断言：两处都必须逐字命中，改任一处的红。
    expect(appSrc.match(/min-width: 861px/g) ?? []).toHaveLength(2)
    expect(appSrc.match(/min-height: 601px/g) ?? []).toHaveLength(2)
    // change 监听 + 清理（跨断点时切模式，不是每次 resize 都 setState）
    expect(appSrc).toMatch(/mq\.addEventListener\('change', onChange\)/)
    expect(appSrc).toMatch(/mq\.removeEventListener\('change', onChange\)/)
  })

  it('右栏容器类名随 railMode 切换', () => {
    expect(appSrc).toContain("className={railMode ? 'col-right rail' : 'col-right'}")
    expect(appSrc).toContain('ref={rightColRef}')
  })

  it('★ I2 三卡共用一格，非活跃卡不可交互（活跃卡才显示）；V5.10 rail 态倒计日铺满、非 rail 态自适应', () => {
    expect(appSrc).toContain('inert: railMode && RIGHT_CARDS[index] !== activeCard')
    expect(v3Css).toContain('.col-right.rail > .card[inert] { visibility: hidden; }')
    expect(v3Css).toContain('grid-template-rows: minmax(0, 1fr) 44px 44px')
    // V5.10：专注卡 2.3 1 0；rail 模式倒计日 `1 1 0` 铺满右栏剩余高度（内部网格均分，
    // 超出仍由 .card-bd 滚动），窄屏非 rail 保留 `0 1 auto` 自适应；前沿卡仍为 1 1 0。
    expect(appSrc.match(/flex: '2\.3 1 0'/g) ?? []).toHaveLength(1)
    expect(appSrc.match(/flex: '1 1 0'/g) ?? []).toHaveLength(1)
    expect(appSrc).toContain("flex: railMode ? '1 1 0' : '0 1 auto'")
    expect(appSrc).toMatch(/minHeight: 'clamp\(96px, 12vh, 168px\)'/)
    expect(appSrc).toMatch(/minHeight: 'clamp\(44px, 6vh, 80px\)'/)
    expect(appSrc).toMatch(/minHeight: 'clamp\(64px, 9vh, 132px\)'/)
  })

  it('专注卡接 fill prop；import 并渲染 RightRail', () => {
    expect(appSrc).toContain('<FocusSection log={focusLog} today={today} fill={railMode} />')
    expect(appSrc).toMatch(/import\s+RightRail\s+from\s+'\.\/components\/v3\/RightRail'/)
    expect(appSrc).toContain('<RightRail items={railItems} onPick={setActiveCard} />')
    expect(appSrc).toMatch(/\{railMode && <RightRail/)
  })

  it('★ I3 滚轮 effect：passive:false + 三份 ref 镜像 + 80px 累积 + 500ms 冷却 + 循环切换', () => {
    expect(appSrc).toContain("{ passive: false }")
    expect(appSrc).toContain('activeCardRef.current = activeCard')
    expect(appSrc).toContain('railModeRef.current = railMode')
    expect(appSrc).toContain('wheelAccumRef')
    expect(appSrc).toContain('lastSwitchRef')
    // 阈值常量已随纯函数化搬去 rightRail.ts（不在处理器里写魔法数字，纪律原样）
    expect(railLibSrc).toMatch(/WHEEL_SWITCH_ACCUM = 80/)
    expect(railLibSrc).toMatch(/WHEEL_SWITCH_COOLDOWN_MS = 500/)
    // 边界放行判据：App.tsx 调纯函数、参数逐个对；容差算术本身在函数层（第八节真跑）
    expect(appSrc).toContain('bodyScrollAllows(body.scrollTop, body.clientHeight, body.scrollHeight, dir)')
    expect(railLibSrc).toMatch(/scrollHeight <= clientHeight \+ 0\.5/)
    expect(railLibSrc).toMatch(/scrollTop \+ clientHeight < scrollHeight - 0\.5/)
    expect(railLibSrc).toMatch(/scrollTop > 0\.5/)
    // 循环切换：App.tsx 传 (idx, dir, len)，算式在纯函数层
    expect(appSrc).toContain('nextRailIndex(idx, dir, RIGHT_CARDS.length)')
    expect(railLibSrc).toMatch(/\(current \+ dir \+ len\) % len/)
    // 监听挂右栏容器，清理移除
    expect(appSrc).toMatch(/el\.addEventListener\('wheel', onWheel, \{ passive: false \}\)/)
    expect(appSrc).toMatch(/el\.removeEventListener\('wheel', onWheel\)/)
  })

  it('滚轮按活跃 key 取对应卡的 .card-bd（display:none 的卡也有 body，不能取错）', () => {
    expect(appSrc).toMatch(/RIGHT_CARDS\.indexOf\(active\)/)
    expect(appSrc).toMatch(/querySelectorAll<HTMLElement>\(':scope > \.card'\)/)
    expect(appSrc).toMatch(/querySelector<HTMLElement>\('\.card-bd'\)/)
    // RIGHT_CARDS 定义已搬去 rightRail.ts（导出数组，顺序 focus→countdown→field 不变）
    expect(railLibSrc).toContain("export const RIGHT_CARDS: readonly RightCardKey[] = ['focus', 'countdown', 'field']")
    // 导入侧：App.tsx 从纯函数层拿 RIGHT_CARDS 与类型（不再本地定义）
    expect(appSrc).toMatch(/import\s*\{[^}]*RIGHT_CARDS[^}]*\}\s*from\s+'\.\/lib\/rightRail'/)
    expect(appSrc).toMatch(/import type \{ RightCardKey \} from '\.\/lib\/rightRail'/)
  })
})

// ============================================================
// 三、源码静态断言：头条值映射（与各卡内容同源）
// ============================================================
describe('源码静态断言：railItems 头条值口径', () => {
  it('倒计日条与卡片同源：buildCountdownItems(days, today, 5)[0]；V5.7 用条目 tier/kind 而非阈值字面量', () => {
    expect(appSrc).toContain('buildCountdownItems(days, today, 5)[0]')
    expect(appSrc).toContain("value: '今天'")
    expect(appSrc).toContain("value: '未添加'")
    // tone：生活日子 brand（与普通卡同色不红黄）；任务 urgent danger / warn warn / 其余 brand
    expect(appSrc).toContain("next.kind === 'event'")
    expect(appSrc).toContain("next.tier === 'urgent'")
    expect(appSrc).toContain("next.tier === 'warn'")
  })

  it('专注条：今日分钟 + 暂无记录兜底；前沿条：方向数 + 近 7 天新增', () => {
    expect(appSrc).toContain('value: focusTotal === 0 ? \'暂无记录\' : `今日 ${formatFocusMinutes(focusLog[today] ?? 0)}`')
    expect(appSrc).toContain("tone: focusTotal === 0 ? 'muted' : 'brand'")
    // 2026-12-14：前沿头条从「N 个方向」（只有常量）改为「N 个 · M 新」，
    // 常量由 formatFrontierRailValue 拼装 —— 只报方向数等于永不提示有更新。
    // V5 在线数据包优先，缺省回退内置方向
    expect(appSrc).toContain('value: formatFrontierRailValue(displayFieldDirections.length, fieldRecentCount)')
    // 顺序 = 固定 canonical 去掉活跃者
    expect(appSrc).toContain('items.filter((it) => it.key !== activeCard)')
  })
})

// ============================================================
// 四、源码静态断言：RightRail.tsx 组件契约
// ============================================================
describe('源码静态断言：RightRail 组件', () => {
  it('真实 <button> + aria-label + 四段结构（dot/title/value/chev）', () => {
    expect(railSrc).toMatch(/<button[\s\S]{0,200}type="button"/)
    expect(railSrc).toContain('className="rail-strip"')
    expect(railSrc).toContain("aria-label={'切换到' + item.title + '卡'}")
    expect(railSrc).toContain('onClick={() => onPick(item.key)}')
    expect(railSrc).toContain("className={'rs-dot ' + item.tone}")
    expect(railSrc).toContain('className="rs-title"')
    expect(railSrc).toContain("className={'rs-value ' + item.tone}")
    expect(railSrc).toContain('className="rs-chev"')
    expect(railSrc).toContain('›') // 右端 chev 字符
  })

  it('props 类型：ReadonlyArray<RailItem> + onPick(key)', () => {
    expect(railSrc).toContain('items: ReadonlyArray<RailItem>')
    expect(railSrc).toContain('onPick: (key: RailCardKey) => void')
    expect(railSrc).toContain("export type RailCardKey = 'focus' | 'countdown' | 'field'")
    expect(railSrc).toContain("export type RailTone = 'brand' | 'danger' | 'warn' | 'muted'")
  })
})

// ============================================================
// 五、源码静态断言：FocusSection fill 态（策略 B）
// ============================================================
describe('源码静态断言：FocusSection 动态图表高', () => {
  it('★ I5 fill prop + fc-chart-box 包裹 + ResizeObserver + clamp 调用', () => {
    expect(focusSectionSrc).toMatch(/fill\?: boolean/)
    expect(focusSectionSrc).toContain('fill = false')
    expect(focusSectionSrc).toContain('className="fc-chart-box"')
    expect(focusSectionSrc).toContain('ref={boxRef}')
    expect(focusSectionSrc).toContain('new ResizeObserver(measure)')
    expect(focusSectionSrc).toContain('ro.observe(box)')
    expect(focusSectionSrc).toContain('ro.disconnect()')
    // 公式：chartH = clamp(round(h * FOCUS_CHART_W / w), MIN, MAX)，w/h 为 0 保持默认
    expect(focusSectionSrc).toMatch(/Math\.round\(\(h \* FOCUS_CHART_W\) \/ w\)/)
    expect(focusSectionSrc).toContain('clampChartH(')
    expect(focusSectionSrc).toContain('RAIL_CHART_MIN_H')
    expect(focusSectionSrc).toContain('RAIL_CHART_MAX_H')
    expect(focusSectionSrc).toMatch(/if \(w === 0 \|\| h === 0\) return/)
  })

  it('viewBox 高走 chartH 变量（禁字面量）；x 轴基线 chartH-4；fc-wrap 带 fill 类', () => {
    expect(focusSectionSrc).toMatch(/viewBox=\{`0 0 \$\{FOCUS_CHART_W\} \$\{chartH\}`\}/)
    expect(focusSectionSrc, 'viewBox 不得写死 300').not.toMatch(/viewBox[^\n]*\b300\b/)
    expect(focusSectionSrc, 'viewBox 不得写死 100').not.toMatch(/viewBox[^\n]*\b100\b/)
    expect(focusSectionSrc).toContain('y={chartH - 4}')
    expect(focusSectionSrc).toContain("className={'fc-wrap' + (fill ? ' fill' : '')}")
    // 几何入参传 chartH
    expect(focusSectionSrc).toContain('focusChartGeometry(points, chartH)')
  })
})

// ============================================================
// 六、源码静态断言：v3.css 段位与填充规则
// ============================================================
describe('源码静态断言：v3.css rail 段与 fill 规则', () => {
  it('★ I4 .rail-strip 首次出现必须早于 .fc-wrap（v4-16 扫描切片在其后）', () => {
    const atRail = v3Css.indexOf('.rail-strip')
    const atFc = v3Css.indexOf('.fc-wrap')
    expect(atRail, 'v3.css 应含 .rail-strip').toBeGreaterThan(-1)
    expect(atFc, 'v3.css 应含 .fc-wrap').toBeGreaterThan(-1)
    expect(atRail, '.rail-strip 必须早于 .fc-wrap').toBeLessThan(atFc)
  })

  it('.rail-strip 关键规则（44px / 令牌化 / hover / focus-visible outline）', () => {
    expect(v3Css).toMatch(/\.rail-strip\s*\{[^}]*flex: 0 0 44px/)
    expect(v3Css).toMatch(/\.rail-strip\s*\{[^}]*height: 44px/)
    expect(v3Css).toMatch(/\.rail-strip\s*\{[^}]*border-radius: var\(--r-lg\)/)
    expect(v3Css).toMatch(/\.rail-strip:hover\s*\{\s*background: var\(--hover-wash\)/)
    expect(v3Css).toMatch(/\.rail-strip:focus-visible\s*\{[^}]*outline: 2px solid var\(--brand\)/)
    // 四 tone 圆点 + 数字色（warn 圆点 --warn-edge / 数字 --warn-fg）
    expect(v3Css).toMatch(/\.rs-dot\.brand\s*\{\s*background: var\(--brand\)/)
    expect(v3Css).toMatch(/\.rs-dot\.danger\s*\{\s*background: var\(--danger\)/)
    expect(v3Css).toMatch(/\.rs-dot\.warn\s*\{\s*background: var\(--warn-edge\)/)
    expect(v3Css).toMatch(/\.rs-dot\.muted\s*\{\s*background: var\(--muted\)/)
    expect(v3Css).toMatch(/\.rs-value\.warn\s*\{\s*color: var\(--warn-fg\)/)
    expect(v3Css).toMatch(/\.rs-value\s*\{[^}]*margin-left: auto/)
  })

  it('策略 B 填充规则（fill 态盒子拿剩余高 + svg height:100%）', () => {
    expect(v3Css).toMatch(/\.fc-wrap\.fill \.fc-chart-box\s*\{\s*flex: 1;\s*min-height: 0;\s*display: flex;/)
    expect(v3Css).toMatch(/\.fc-wrap\.fill \.fc-chart\s*\{\s*height: 100%;/)
  })

  it('rail 段自身也无裸 hex / 无裸 px font-size（令牌纪律不因新段破例）', () => {
    const railSeg = v3Css.slice(v3Css.indexOf('.rail-strip'), v3Css.indexOf('.fc-wrap'))
    expect(railSeg).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(railSeg).not.toMatch(/font-size:\s*\d+(\.\d+)?px/)
  })
})

// ============================================================
// 七、focusStats 源码：chartH 默认参数字面量 + 两个导出常量
// ============================================================
describe('源码静态断言：focusStats 入参默认值', () => {
  it('默认参数字面量 chartH: number = FOCUS_CHART_H；两个 clamp 常量已导出', () => {
    expect(focusStatsSrc).toMatch(/chartH:\s*number\s*=\s*FOCUS_CHART_H/)
    expect(focusStatsSrc).toMatch(/RAIL_CHART_MIN_H\s*=\s*100/)
    expect(focusStatsSrc).toMatch(/RAIL_CHART_MAX_H\s*=\s*400/)
    // 几何函数内部 FOCUS_CHART_H 只应出现在默认参处（内部一律用入参 chartH）
    const body = focusStatsSrc.slice(focusStatsSrc.indexOf('export function focusChartGeometry'))
    expect(body.match(/FOCUS_CHART_H/g) ?? []).toHaveLength(1)
  })
})

// ============================================================
// 八、rightRail.ts 纯函数：滚轮判据真跑（V4.17 修复轮新增）
//     —— 抽函数前这些算术只有正则护栏（管「这么写」不管「算得对」），
//        现在四个判据全部运行时覆盖，边界值逐个钉死。
// ============================================================
describe('rightRail：RIGHT_CARDS 与阈值常量', () => {
  it('顺序 focus→countdown→field（与三卡 DOM 顺序同源）；阈值 80px / 500ms', () => {
    expect(RIGHT_CARDS).toEqual(['focus', 'countdown', 'field'])
    expect(WHEEL_SWITCH_ACCUM).toBe(80)
    expect(WHEEL_SWITCH_COOLDOWN_MS).toBe(500)
  })
})

describe('rightRail：nextRailIndex 循环边界', () => {
  it('dir=1 到尾回 0；dir=-1 到头回 len-1（两端循环）', () => {
    expect(nextRailIndex(2, 1, 3)).toBe(0)
    expect(nextRailIndex(0, -1, 3)).toBe(2)
    expect(nextRailIndex(0, 1, 3)).toBe(1)
    expect(nextRailIndex(1, -1, 3)).toBe(0)
  })

  it('len=1 时任何方向恒当前；len<=0 原样返回 current（完备性兜底，防被当死代码删后漂移）', () => {
    expect(nextRailIndex(0, 1, 1)).toBe(0)
    expect(nextRailIndex(0, -1, 1)).toBe(0)
    expect(nextRailIndex(0, 1, 0)).toBe(0)
    expect(nextRailIndex(7, -1, 0)).toBe(7)
    expect(nextRailIndex(7, 1, -3)).toBe(7)
  })

  it('★ 与 App.tsx 原内联算式 (i + dir + len) % len 逐值等价（多 len 全组合）', () => {
    for (const len of [1, 2, 3, 5]) {
      for (const cur of [0, 1, len - 1]) {
        for (const dir of [1, -1] as const) {
          expect(nextRailIndex(cur, dir, len)).toBe((cur + dir + len) % len)
        }
      }
    }
  })
})

describe('rightRail：bodyScrollAllows 边界放行', () => {
  it('内容不溢出（scrollHeight==clientHeight）两个方向均 false（无滚动空间，放行切卡）', () => {
    expect(bodyScrollAllows(0, 200, 200, 1)).toBe(false)
    expect(bodyScrollAllows(0, 200, 200, -1)).toBe(false)
  })

  it('贴底（scrollTop+clientHeight==scrollHeight）：dir=1 false、dir=-1 true', () => {
    expect(bodyScrollAllows(100, 200, 300, 1)).toBe(false)
    expect(bodyScrollAllows(100, 200, 300, -1)).toBe(true)
  })

  it('0.5px 容差边界：须严格大于 0.5 才放行（剩 0.6 可滚 / 剩 0.4 到底）', () => {
    // 下滚剩余量 = scrollHeight − (scrollTop + clientHeight)
    expect(bodyScrollAllows(0, 200, 200.6, 1)).toBe(true)
    expect(bodyScrollAllows(0, 200, 200.4, 1)).toBe(false)
    // 上滚看 scrollTop
    expect(bodyScrollAllows(0.6, 200, 300, -1)).toBe(true)
    expect(bodyScrollAllows(0.4, 200, 300, -1)).toBe(false)
  })

  it('scrollTop=0 时 dir=-1 false（顶无可滚）', () => {
    expect(bodyScrollAllows(0, 200, 300, -1)).toBe(false)
  })

  it('★ 与原内联判据逐字等价：亚像素溢出（≤0.5px）时整体 false，不进滚动分支', () => {
    // 原代码外层 `scrollHeight > clientHeight + 0.5` 不过 → 直接 preventDefault 切卡。
    // 若把外层退化成「scrollHeight <= clientHeight」才 false，下面两例会误放行 —— 钉死。
    expect(bodyScrollAllows(0, 200, 200.4, -1)).toBe(false)
    expect(bodyScrollAllows(0.6, 200, 200.4, -1)).toBe(false)
  })
})

describe('rightRail：wheelAccumStep 同向累积 / 换向重置', () => {
  it('同向累加 |delta|；换向重置为 { dir, acc: |delta| }；负 delta 取绝对值', () => {
    expect(wheelAccumStep({ dir: 1, acc: 10 }, 1, 5)).toEqual({ dir: 1, acc: 15 })
    expect(wheelAccumStep({ dir: 1, acc: 10 }, 1, -5)).toEqual({ dir: 1, acc: 15 })
    expect(wheelAccumStep({ dir: 1, acc: 10 }, -1, 5)).toEqual({ dir: -1, acc: 5 })
    expect(wheelAccumStep({ dir: 1, acc: 10 }, -1, -5)).toEqual({ dir: -1, acc: 5 })
  })

  it('首帧（dir=0 空状态）任何方向都从 |delta| 起算', () => {
    expect(wheelAccumStep({ dir: 0, acc: 0 }, 1, 12)).toEqual({ dir: 1, acc: 12 })
    expect(wheelAccumStep({ dir: 0, acc: 0 }, -1, -12)).toEqual({ dir: -1, acc: 12 })
  })

  it('不 mutate 传入的旧状态（纯函数；App.tsx 侧自行决定何时写回 ref）', () => {
    const prev = { dir: 1, acc: 10 }
    wheelAccumStep(prev, -1, 5)
    expect(prev).toEqual({ dir: 1, acc: 10 })
  })
})

describe('rightRail：shouldSwitch 累积阈值与冷却', () => {
  it('累积恰好 80 触发、79 不触发（>= 非严格）', () => {
    expect(shouldSwitch(80, 1000, 0)).toBe(true)
    expect(shouldSwitch(79, 1000, 0)).toBe(false)
  })

  it('冷却边界：恰好 500ms 不触发、501ms 触发（> 严格）', () => {
    expect(shouldSwitch(80, 500, 0)).toBe(false)
    expect(shouldSwitch(80, 501, 0)).toBe(true)
  })

  it('累积够但冷却内不触发；冷却过了但累积不够也不触发（两个条件 AND）', () => {
    expect(shouldSwitch(200, 200, 0)).toBe(false)
    expect(shouldSwitch(10, 100000, 0)).toBe(false)
  })
})

// ============================================================
// 九、tone 一致性：头条倒计日 tone 阈值与 countdownUrgency 分档同源
//     —— App.tsx railItems 的 tone 映射直接 import URGENT_MAX_DAYS /
//        WARN_MAX_DAYS（第三节静态护栏已钉「用常量而非字面量」），此处真跑
//        分档边界，证明两处口径不会各自漂移。
// ============================================================
describe('tone 一致性：头条 tone 阈值与 countdownUrgency 分档', () => {
  it('V5.7 分档边界：任务 ≤3 urgent / 4–7 warn / >7 calm；生活日子始终 event', () => {
    expect(URGENT_MAX_DAYS).toBe(3)
    expect(WARN_MAX_DAYS).toBe(7)
    expect(resolveCountdownTier(0)).toBe('today') // → tone brand（「今天」）
    expect(resolveCountdownTier(3)).toBe('urgent') // → tone danger
    expect(resolveCountdownTier(4)).toBe('warn') // → tone warn
    expect(resolveCountdownTier(7)).toBe('warn') // → tone warn
    expect(resolveCountdownTier(8)).toBe('calm') // → tone brand
    // 生活日子（生日/寒假等）不红不黄：档位仍是 event，展示 color 走 brand
    expect(resolveCountdownTier(0, 'event')).toBe('event')
    expect(resolveCountdownTier(1, 'event')).toBe('event')
    expect(resolveCountdownTier(100, 'event')).toBe('event')
    // past 档到不了头条：buildCountdownItems 已滤掉 remain<0（该文件 docstring 钉死）
    expect(resolveCountdownTier(-1)).toBe('past')
  })
})

// ============================================================
// 十、探针视口矩阵机械化核对：VIEWPORTS 每档 mode ⟺ App.tsx 断点规则
//     —— QA 阴性对照 NC-5：把探针里 1024×640 的 mode 改回 'degrade'，
//        探针照样输出「全部判据通过 ✓」——矩阵定性此前只靠注释与人工，
//        没有任何机械化护栏（上一轮「分档标错」bug 正是这样静默通过复验）。
//        本节把「mode 标对没有」变成单测：解析探针 VIEWPORTS 逐档
//        {w,h,mode}，与 App.tsx 断点规则逐档比对。
// ============================================================
describe('探针视口矩阵：VIEWPORTS mode 与断点规则逐档一致', () => {
  it('★ I6 mode==="rail" 当且仅当 w≥861 且 h≥601（否则 degrade）；两类档各至少一档', () => {
    // 断点从 App.tsx 提取（不写死数字）—— 源头漂了这里先红
    const wHits = appSrc.match(/min-width: (\d+)px/g)
    const hHits = appSrc.match(/min-height: (\d+)px/g)
    expect(wHits, 'App.tsx 应含 min-width 断点（两处）').not.toBeNull()
    expect(hHits, 'App.tsx 应含 min-height 断点（两处）').not.toBeNull()
    expect(wHits).toHaveLength(2)
    expect(hHits).toHaveLength(2)
    const minW = Number(/(\d+)/.exec(wHits![0])![1])
    const minH = Number(/(\d+)/.exec(hHits![0])![1])
    expect(minW, 'JS min-width 断点 = CSS max-width 860 + 1').toBe(861)
    expect(minH, 'JS min-height 断点 = CSS max-height 600 + 1').toBe(601)

    // 解析探针 VIEWPORTS：切出数组字面量块（块上方 doc 注释天然被排除，
    // 块内注释由 stripComments 容忍）；解析失败必须明确报错，不静默跳过。
    const probeSrc = read('scripts/probe-focus-card.cjs')
    const at = probeSrc.indexOf('const VIEWPORTS = [')
    expect(at, '探针应定义 const VIEWPORTS = [').toBeGreaterThan(-1)
    const closeAt = probeSrc.indexOf(']', at)
    expect(closeAt, 'VIEWPORTS 数组应能闭合（找到 ] ）').toBeGreaterThan(-1)
    const block = stripComments(probeSrc.slice(at, closeAt))
    const parsed = [
      ...block.matchAll(/\{\s*w:\s*(\d+)\s*,\s*h:\s*(\d+)\s*,[^}]*?mode:\s*'(rail|degrade)'\s*\}/g)
    ].map((m) => ({ w: Number(m[1]), h: Number(m[2]), mode: m[3] as 'rail' | 'degrade' }))
    // 块内每个 { 都必须被解析成一档 —— 漏解析（格式漂移）即红，不静默跳过
    const braces = (block.match(/\{/g) ?? []).length
    expect(
      parsed.length,
      `VIEWPORTS 解析失败：块内 ${braces} 个 { 只解析出 ${parsed.length} 档 —— 矩阵格式是否变了？`
    ).toBe(braces)
    expect(parsed.length, '矩阵不应为空').toBeGreaterThan(0)

    // 逐档断言：mode==='rail' ⟺ w≥minW 且 h≥minH（与 App.tsx 判定同源）
    for (const vp of parsed) {
      const want = vp.w >= minW && vp.h >= minH ? 'rail' : 'degrade'
      expect(vp.mode, `${vp.w}×${vp.h} 标了 ${vp.mode}，按断点规则应为 ${want}`).toBe(want)
    }
    // 矩阵必须同时覆盖两类档（纯 rail 或纯降级的矩阵没有回归价值）
    expect(parsed.filter((v) => v.mode === 'rail').length, '矩阵至少 1 档 rail').toBeGreaterThan(0)
    expect(parsed.filter((v) => v.mode === 'degrade').length, '矩阵至少 1 档 degrade').toBeGreaterThan(0)
  })
})

describe('右栏边界手势', () => {
  const first = edgeStep(null, 1, 500, 1000, 0)
  it('单次大滚动及持续惯性只反馈一次', () => {
    expect(first.action).toBe('bounce')
    let st = first.state
    for (let t = 1010; t <= 2210; t += 40) {
      const result = edgeStep(st, 1, 150, t, 0)
      expect(result.action).toBe('wait')
      st = result.state
    }
  })
  it('停顿后同向累积达到阈值才切换', () => {
    const a = edgeStep(null, 1, 40, 1000, 0)
    expect(edgeStep(a.state, 1, 100, 1099, 0).action).toBe('wait')
    expect(edgeStep(a.state, 1, 40, 1100, 0).action).toBe('switch')
    const b = edgeStep(a.state, 1, 39, 1100, 0)
    expect(b.action).toBe('wait')
    expect(edgeStep(b.state, 1, 1, 1110, 0).action).toBe('switch')
    expect(edgeStep(first.state, 1, 100, 1250, 0).action).toBe('switch')
  })
  it('反向、超时、冷却期间的惯性不借用上次手势', () => {
    expect(edgeStep(first.state, -1, 500, 1250, 0).action).toBe('bounce')
    expect(edgeStep(first.state, 1, 500, 3500, 0).action).toBe('bounce')
    const tail = edgeStep(null, 1, 500, 1490, 1000)
    expect(tail.action).toBe('wait')
    expect(edgeStep(tail.state, 1, 500, 1510, 1000).action).toBe('wait')
  })
})
