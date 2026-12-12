/**
 * V4.29：setCollapsed「写盘时序反转」根治 —— 真跑行为测试
 *
 * ★ 背景（bug 本体）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   折叠态 flag 只由 setCollapsed 一个地方写；而 normalizeUiPrefs 的归一化链
 *   会用**归一化后的 widgetPos.h** 去反推 flag（reconcileWidgetCollapsed，
 *   设计上是「尺寸是权威，flag 只是线索」）。于是 flag 与高度若**不同步**落盘，
 *   用户意图会被尺寸反转：
 *     折叠意图 + 旧高度(展开档 441) → 落盘 flag=false（反转成展开）
 *     展开意图 + 旧高度(折叠档 94)  → 落盘 flag=true （反转成折叠）
 *   旧代码之所以「看起来正常」，纯粹是因为紧接着的 persistWidgetBounds 又写了
 *   一次带新高度的 widgetPos 把 flag 纠正回来 —— 依赖两次写盘的时序巧合。
 *
 * ★ 本文件测的是**行为**（真跑 normalizeUiPrefs / reconcileWidgetCollapsed），
 *   不是文本断言：
 *   ① 单次写盘后意图不被反转（折叠 / 展开两个方向）
 *   ② 回归对照：旧写法（只改 flag、不带新高度）确实会反转（证明断言非空跑）
 *   ③ collapsedWriteHeight / collapsedWriteSnapshot 的边界语义
 *   ④ 落盘高度在归一化后仍能稳定复现同一意图（幂等）
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeUiPrefs } from '../../electron/uiPrefs'
import {
  WIDGET_BARE_H,
  WIDGET_COLLAPSED_H,
  WIDGET_DEFAULT_W,
  WIDGET_EXPANDED_MIN_H,
  WIDGET_MAX_H,
  collapsedWriteHeight,
  collapsedWriteSnapshot,
  normalizeWidgetHeight,
  reconcileWidgetCollapsed
} from '../../src/lib/widgetBounds'

const here = path.dirname(fileURLToPath(import.meta.url))
const mainSrc = fs.readFileSync(path.resolve(here, '../../electron/main.ts'), 'utf-8')

/** 构造一份「其他字段都正常」的 prefs，只关心折叠态与位置 */
function basePrefs(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    colorMode: 'follow',
    fixedColor: null,
    cardAlpha: 20,
    blurPx: 10,
    maskDepth: 40,
    widgetAlpha: 100,
    bgImageEnabled: false,
    customBgPath: null,
    bgAutoCarousel: false,
    bgCarouselSeconds: 15,
    courseAdvanceMinutes: 10,
    cropperPath: null,
    school: '',
    schoolGuideDone: false,
    widgetEnabled: true,
    widgetCollapsed: false,
    widgetPos: { x: 100, y: 200, w: WIDGET_DEFAULT_W, h: 441 },
    widgetSections: ['header', 'body', 'motto'],
    widgetFocusMinutes: 25,
    ...over
  }
}

describe('V4.29 · setCollapsed 写盘：意图与尺寸必须同一次落盘', () => {
  it('① 折叠意图：单次写盘后 flag 仍为 true（旧写法会反转成 false）', () => {
    const snap = collapsedWriteSnapshot(true, 100, 200, WIDGET_COLLAPSED_H)
    const after = normalizeUiPrefs({ ...basePrefs(), ...snap })
    expect(after.widgetCollapsed).toBe(true)
    expect(after.widgetPos?.h).toBe(WIDGET_COLLAPSED_H)
  })

  it('① 展开意图：单次写盘后 flag 仍为 false（旧写法会反转成 true）', () => {
    const h = collapsedWriteHeight(false, 441)
    const snap = collapsedWriteSnapshot(false, 100, 200, h)
    const after = normalizeUiPrefs({ ...basePrefs({ widgetCollapsed: true }), ...snap })
    expect(after.widgetCollapsed).toBe(false)
    expect(after.widgetPos?.h).toBe(h)
  })

  it('② 回归对照：旧写法（只改 flag、不带新高度）确实会反转意图', () => {
    // 折叠意图 + 旧的展开档高度 → flag 被反推成 false
    const legacyCollapse = normalizeUiPrefs(basePrefs({ widgetCollapsed: true }))
    expect(legacyCollapse.widgetCollapsed).toBe(false)
    // 展开意图 + 旧的折叠档高度 → flag 被反推成 true
    const legacyExpand = normalizeUiPrefs(
      basePrefs({
        widgetCollapsed: false,
        widgetPos: { x: 100, y: 200, w: WIDGET_DEFAULT_W, h: WIDGET_COLLAPSED_H }
      })
    )
    expect(legacyExpand.widgetCollapsed).toBe(true)
  })

  it('③ collapsedWriteHeight：折叠恒为 94；展开下界 103、上界 490', () => {
    expect(collapsedWriteHeight(true, 441)).toBe(WIDGET_COLLAPSED_H)
    expect(collapsedWriteHeight(true, 0)).toBe(WIDGET_COLLAPSED_H)
    // 展开：低于 103 一律抬到 103（否则归一化会判回折叠态）
    expect(collapsedWriteHeight(false, 101)).toBe(WIDGET_EXPANDED_MIN_H)
    expect(collapsedWriteHeight(false, 102)).toBe(WIDGET_EXPANDED_MIN_H)
    expect(collapsedWriteHeight(false, 103)).toBe(103)
    expect(collapsedWriteHeight(false, 441)).toBe(441)
    // 非法实测值 → 回落 420（再夹到 [103,490]）
    expect(collapsedWriteHeight(false, Number.NaN)).toBe(420)
    // 上界：不超过 490
    expect(collapsedWriteHeight(false, 900)).toBe(WIDGET_MAX_H)
    // 屏幕上限更小时以「不超屏」为上限（但不低于 103）
    expect(collapsedWriteHeight(false, 441, 200)).toBe(200)
    expect(collapsedWriteHeight(false, 120, 200)).toBe(120)
  })

  it('③ collapsedWriteSnapshot：flag 与高度打包在同一对象里', () => {
    const s = collapsedWriteSnapshot(true, 100.4, 200.6, WIDGET_COLLAPSED_H)
    expect(s.widgetCollapsed).toBe(true)
    expect(s.widgetPos).toEqual({ x: 100, y: 201, w: WIDGET_DEFAULT_W, h: WIDGET_COLLAPSED_H })
  })

  it('④ 幂等：反复归一化同一份快照，flag 与高度都不漂移', () => {
    for (const collapsed of [true, false]) {
      const h = collapsedWriteHeight(collapsed, collapsed ? 441 : 441)
      const snap = collapsedWriteSnapshot(collapsed, 100, 200, h)
      let cur: unknown = { ...basePrefs(), ...snap }
      for (let i = 0; i < 5; i++) cur = normalizeUiPrefs(cur)
      const after = cur as ReturnType<typeof normalizeUiPrefs>
      expect(after.widgetCollapsed).toBe(collapsed)
      expect(after.widgetPos?.h).toBe(h)
    }
  })

  it('④ 归一化后高度仍能复现同一意图（尺寸依旧是权威，flag 不与之矛盾）', () => {
    // 展开态：任意 ≥103 的高度归一化后都必须判为展开
    for (const h of [WIDGET_EXPANDED_MIN_H, 150, 441, WIDGET_MAX_H]) {
      expect(normalizeWidgetHeight(h)).toBeGreaterThanOrEqual(WIDGET_EXPANDED_MIN_H)
      expect(reconcileWidgetCollapsed(false, { x: 0, y: 0, w: WIDGET_DEFAULT_W, h })).toBe(false)
    }
    // 折叠态：≤102 一律判为折叠
    expect(normalizeWidgetHeight(WIDGET_COLLAPSED_H)).toBe(WIDGET_COLLAPSED_H)
    expect(reconcileWidgetCollapsed(true, { x: 0, y: 0, w: WIDGET_DEFAULT_W, h: WIDGET_COLLAPSED_H })).toBe(true)
    // WIDGET_BARE_H(101) 落在折叠档（≤102）—— 展开态绝不能用这个高度
    expect(normalizeWidgetHeight(WIDGET_BARE_H)).toBe(WIDGET_COLLAPSED_H)
  })
})

describe('V4.29 · main.ts 接线护栏', () => {
  const scStart = mainSrc.indexOf('setCollapsed: (collapsed: boolean) => {')
  const scEnd = mainSrc.indexOf('setInputMode: (enabled: boolean) => {', scStart)
  const scBody = mainSrc.slice(scStart, scEnd > scStart ? scEnd : scStart + 1200)

  it('setCollapsed 必须用 collapsedWriteSnapshot 打包写盘', () => {
    expect(scStart).toBeGreaterThan(-1)
    expect(scBody).toContain('collapsedWriteSnapshot(')
  })

  it('setCollapsed 的展开高度必须过 collapsedWriteHeight（保证 ≥103 不被反转）', () => {
    expect(scBody).toContain('collapsedWriteHeight(')
  })

  it('★ 不得再出现「只写 flag 不带新高度」的旧写法', () => {
    // 剥掉注释后再断言：注释里可以写历史说明
    const code = scBody.replace(/\/\/[^\n]*/g, '')
    expect(code).not.toMatch(/writeUiPrefs\(\s*\{\s*\.\.\.prefs,\s*widgetCollapsed:\s*collapsed\s*\}\s*\)/)
  })

  it('★ persistWidgetBounds 依然不得写 widgetCollapsed（flag 唯一写者不变）', () => {
    const pStart = mainSrc.indexOf('function persistWidgetBounds(')
    const pEnd = mainSrc.indexOf('function ensureWidgetWindow(', pStart)
    const pBody = mainSrc.slice(pStart, pEnd > pStart ? pEnd : pStart + 900)
    expect(pBody).not.toContain('widgetCollapsed')
  })
})
