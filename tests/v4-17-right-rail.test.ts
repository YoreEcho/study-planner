/**
 * V4.17 右栏「单卡视图 + 迷你头条」（E1）单元测试
 * ============================================================
 * 改动横跨五处：App.tsx（activeCard/railMode/三卡 display/滚轮 effect/头条值）、
 * 新组件 RightRail.tsx、FocusSection.tsx（fill prop + ResizeObserver 动态 chartH）、
 * focusStats.ts（chartH 入参 + RAIL_CHART_* 常量）、v3.css（.rail-strip 段 +
 * .fc-wrap.fill 填充规则）。
 *
 * ★ 为什么是「纯函数真跑 + 源码正则静态断言」两层 ━━━━━━━━━━━━━━━━━━━━━━━━━
 *   与 tests/v4-16-focus-card.test.ts 同一套策略：vitest 是 node 环境
 *   （vite.config.ts，无 jsdom/happy-dom），组件级 DOM 行为测不了。
 *     ① focusStats 纯函数（chartH 入参的几何）→ 真跑，断言数值与边界；
 *     ② 渲染层与接线的**显式契约**（import、display 条件、ref 模式、
 *        clamp 调用、CSS 段位）→ 静态断言。
 *   真实排版（滚轮切换、图表填充、头条 44px）由 scripts/probe-focus-card.cjs
 *   headless Edge 四档实测兜底 —— 静态断言管「代码这么写」，探针管「真的如此」。
 *
 * ★ 防回归的关键不变量（都在下面钉住）：
 *   I1 单卡/降级模式由同一处 matchMedia 断点驱动，与 v3.css 的 860/600 对齐；
 *   I2 三卡 flex/minHeight 字面量一个字母不动（活跃卡靠原 flex 值即填满）；
 *   I3 滚轮高频取值全走 ref（widget.tsx:161-196 同帧丢事件教训）；
 *   I4 .rail-strip 段必须在 .fc-wrap 之前（v4-16 裸 hex/px 扫描不假红）；
 *   I5 组件内禁字面量几何：viewBox 高来自 chartH 变量，clamp 上下限来自常量。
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
} from '../src/lib/focusStats'

const ROOT = path.resolve(__dirname, '..')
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
const v3Css = stripComments(read('src/theme/v3.css'))

// ============================================================
// 一、focusStats 纯函数：chartH 入参 + RAIL_CHART_* 常量
// ============================================================
describe('focusStats：chartH 入参与 rail clamp 常量', () => {
  it('RAIL_CHART_MIN_H=100 / RAIL_CHART_MAX_H=260（单卡态图表高夹取区间）', () => {
    expect(RAIL_CHART_MIN_H).toBe(100)
    expect(RAIL_CHART_MAX_H).toBe(260)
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
    expect(appSrc).toContain("window.matchMedia('(min-width: 861px) and (min-height: 601px)')")
    // change 监听 + 清理（跨断点时切模式，不是每次 resize 都 setState）
    expect(appSrc).toMatch(/mq\.addEventListener\('change', onChange\)/)
    expect(appSrc).toMatch(/mq\.removeEventListener\('change', onChange\)/)
  })

  it('右栏容器类名随 railMode 切换（.rail 仅模式标记）', () => {
    expect(appSrc).toContain("className={railMode ? 'col-right rail' : 'col-right'}")
    expect(appSrc).toContain('ref={rightColRef}')
  })

  it('★ I2 三卡 display 条件各在（活跃卡才显示），flex/minHeight 字面量原样保留', () => {
    expect(appSrc).toContain("display: railMode && activeCard !== 'focus' ? 'none' : 'flex'")
    expect(appSrc).toContain("display: railMode && activeCard !== 'countdown' ? 'none' : 'flex'")
    expect(appSrc).toContain("display: railMode && activeCard !== 'field' ? 'none' : 'flex'")
    // 分配字面量一个字母不动：2.3 恰好 1 次、1 1 0 恰好 2 次（与 v4-16 同口径）
    expect(appSrc.match(/flex: '2\.3 1 0'/g) ?? []).toHaveLength(1)
    expect(appSrc.match(/flex: '1 1 0'/g) ?? []).toHaveLength(2)
    expect(appSrc).toMatch(/minHeight: 'clamp\(96px, 12vh, 168px\)'/)
    expect(appSrc).toMatch(/minHeight: 'clamp\(52px, 7vh, 120px\)'/)
    expect(appSrc).toMatch(/minHeight: 'clamp\(64px, 9vh, 132px\)'/)
  })

  it('专注卡接 fill prop；import 并渲染 RightRail', () => {
    expect(appSrc).toContain('<FocusSection log={focusLog} today={today} fill={railMode} />')
    expect(appSrc).toMatch(/import\s+RightRail\s+from\s+'\.\/components\/v3\/RightRail'/)
    expect(appSrc).toContain('<RightRail items={railItems} onPick={setActiveCard} />')
    expect(appSrc).toMatch(/\{railMode && <RightRail/)
  })

  it('★ I3 滚轮 effect：passive:false + 三份 ref 镜像 + 40px 累积 + 350ms 冷却 + 循环切换', () => {
    expect(appSrc).toContain("{ passive: false }")
    expect(appSrc).toContain('activeCardRef.current = activeCard')
    expect(appSrc).toContain('railModeRef.current = railMode')
    expect(appSrc).toContain('wheelAccumRef')
    expect(appSrc).toContain('lastSwitchRef')
    // 阈值常量（不在处理器里写魔法数字）
    expect(appSrc).toMatch(/WHEEL_SWITCH_ACCUM = 40/)
    expect(appSrc).toMatch(/WHEEL_SWITCH_COOLDOWN_MS = 350/)
    // 边界放行判据：活跃卡 body 可同向滚动则不拦截
    expect(appSrc).toMatch(/body\.scrollHeight > body\.clientHeight/)
    expect(appSrc).toMatch(/body\.scrollTop \+ body\.clientHeight < body\.scrollHeight/)
    expect(appSrc).toMatch(/body\.scrollTop > 0\.5/)
    // 循环切换：(i + dir + len) % len
    expect(appSrc).toMatch(/\(i \+ dir \+ RIGHT_CARDS\.length\) % RIGHT_CARDS\.length/)
    // 监听挂右栏容器，清理移除
    expect(appSrc).toMatch(/el\.addEventListener\('wheel', onWheel, \{ passive: false \}\)/)
    expect(appSrc).toMatch(/el\.removeEventListener\('wheel', onWheel\)/)
  })

  it('滚轮按活跃 key 取对应卡的 .card-bd（display:none 的卡也有 body，不能取错）', () => {
    expect(appSrc).toMatch(/RIGHT_CARDS\.indexOf\(active\)/)
    expect(appSrc).toMatch(/querySelectorAll<HTMLElement>\(':scope > \.card'\)/)
    expect(appSrc).toMatch(/querySelector<HTMLElement>\('\.card-bd'\)/)
    expect(appSrc).toContain("const RIGHT_CARDS = ['focus', 'countdown', 'field'] as const")
  })
})

// ============================================================
// 三、源码静态断言：头条值映射（与各卡内容同源）
// ============================================================
describe('源码静态断言：railItems 头条值口径', () => {
  it('倒计日条与卡片同源：buildCountdownItems(days, today, 5)[0]，分档阈值走导出常量', () => {
    expect(appSrc).toContain('buildCountdownItems(days, today, 5)[0]')
    expect(appSrc).toContain("value: '就是今天'")
    expect(appSrc).toContain("value: '未添加'")
    expect(appSrc).toContain('URGENT_MAX_DAYS')
    expect(appSrc).toContain('WARN_MAX_DAYS')
    // tone：≤7 danger / ≤30 warn / >30 brand / 今天 brand / 空 muted
    expect(appSrc).toMatch(/next\.remain <= URGENT_MAX_DAYS \? 'danger' : next\.remain <= WARN_MAX_DAYS \? 'warn' : 'brand'/)
  })

  it('专注条：今日分钟 + 暂无记录兜底；前沿条：N 个方向', () => {
    expect(appSrc).toContain('value: focusTotal === 0 ? \'暂无记录\' : `今日 ${toFocusMinutes(focusLog[today] ?? 0)} 分钟`')
    expect(appSrc).toContain("tone: focusTotal === 0 ? 'muted' : 'brand'")
    expect(appSrc).toContain('value: `${fieldDirections.length} 个方向`')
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
    expect(focusStatsSrc).toMatch(/RAIL_CHART_MAX_H\s*=\s*260/)
    // 几何函数内部 FOCUS_CHART_H 只应出现在默认参处（内部一律用入参 chartH）
    const body = focusStatsSrc.slice(focusStatsSrc.indexOf('export function focusChartGeometry'))
    expect(body.match(/FOCUS_CHART_H/g) ?? []).toHaveLength(1)
  })
})
