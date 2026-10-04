/**
 * V3 T04：UiPrefs → CSS 变量注入 单测
 *
 * 覆盖三部分：
 *  1. 四个纯映射函数的边界与公式（cardAlpha / blurPx / maskDepth / widgetAlpha）；
 *  2. `colorCardToBrand` 固定色卡 → ResolvedBrand 的字段落位（含非法值兜底）；
 *  3. `computeUiPrefsVars` 的**正交性契约**：fixed 接管品牌色、follow 不接管。
 *
 * 另含静态断言：`glass.css` / `v3.css` 必须真的消费新增变量（防「注入变量无人消费」的空转）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UiColorCard, UiPrefs } from '../src/types'
import {
  BLUR_PX_MAX,
  CARD_ALPHA_MAX,
  CARD_ALPHA_MIN,
  DEFAULT_BLUR_PX,
  DEFAULT_CARD_ALPHA,
  DEFAULT_MASK_DEPTH,
  DEFAULT_WIDGET_ALPHA,
  GLASS_ALPHA_MIN,
  MASK_DEPTH_MAX,
  MASK_DEPTH_MIN,
  WIDGET_ALPHA_MAX,
  WIDGET_ALPHA_MIN,
  blurPxToCss,
  cardAlphaToGlassAlpha,
  colorCardToBrand,
  computeUiPrefsVars,
  maskDepthToStrength,
  widgetAlphaToOpacity
} from '../src/theme/uiPrefs'
import { DEFAULT_UI_PREFS, normalizeUiPrefs } from '../electron/uiPrefs'

const here = path.dirname(fileURLToPath(import.meta.url))
const glassCss = fs.readFileSync(path.resolve(here, '../src/theme/glass.css'), 'utf-8')
const v3Css = fs.readFileSync(path.resolve(here, '../src/theme/v3.css'), 'utf-8')
const uiPrefsSrc = fs.readFileSync(path.resolve(here, '../src/theme/uiPrefs.ts'), 'utf-8')

/** 合法基准 UiPrefs（各字段均为合法值） */
const BASE_PREFS: UiPrefs = {
  version: 1,
  colorMode: 'follow',
  fixedColor: null,
  cardAlpha: 92,
  blurPx: 10,
  maskDepth: 78,
  widgetAlpha: 92,
  bgImageEnabled: true,
  customBgPath: null,
  bgAutoCarousel: false,
  bgCarouselSeconds: 60,
  courseAdvanceMinutes: 0,
  cropperPath: null,
  // V4.1 阶段 4：挂件三字段 + 位置记忆（normalizeUiPrefs 总会补全，此处给合法基准值）
  widgetEnabled: true,
  widgetCollapsed: false,
  widgetPos: null,
  widgetSections: { schedule: true, countdown: true, focus: true },
  // V4.1 阶段 4 · 轮盘：默认 25 分钟（normalizeUiPrefs 对老档 / 非法值同样补 25）
  widgetFocusMinutes: 25
}

const TSINGHUA_CARD: UiColorCard = {
  hex: '#660874',
  deep: '#3A0644',
  c2: '#D93379',
  tint: '#F3E6F7',
  name: '清华紫',
  src: '章程附件三 · 已校准'
}

describe('T04 cardAlphaToGlassAlpha：60–100% → 0.30–1.00', () => {
  it('边界值精确映射（60%→0.30，100%→1.00）', () => {
    expect(cardAlphaToGlassAlpha(60)).toBe(0.3)
    expect(cardAlphaToGlassAlpha(100)).toBe(1)
  })

  it('取值范围被夹取（越界输入不溢出 0.30–1.00）', () => {
    expect(cardAlphaToGlassAlpha(0)).toBe(0.3)
    expect(cardAlphaToGlassAlpha(999)).toBe(1)
    expect(cardAlphaToGlassAlpha(-30)).toBe(0.3)
  })

  it('单调递增：值越大 alpha 越大（抽样校验）', () => {
    const samples = [60, 70, 80, 90, 92, 100].map((v) => cardAlphaToGlassAlpha(v))
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThan(samples[i - 1])
    }
  })

  it('非法输入（NaN / 非 number / undefined）→ 回落到默认 92% 对应值', () => {
    const expected = cardAlphaToGlassAlpha(DEFAULT_CARD_ALPHA)
    expect(cardAlphaToGlassAlpha(Number.NaN)).toBe(expected)
    expect(cardAlphaToGlassAlpha(undefined)).toBe(expected)
    expect(cardAlphaToGlassAlpha('abc')).toBe(expected)
  })

  it('默认 92% → 0.86（0.30 + 0.8×0.7），且结果保留 3 位小数', () => {
    expect(cardAlphaToGlassAlpha(92)).toBe(0.86)
    const v = cardAlphaToGlassAlpha(73)
    expect(Number.isInteger(v * 1000)).toBe(true)
  })

  it('GLASS_ALPHA_MIN 常量与 60% 的映射一致', () => {
    expect(cardAlphaToGlassAlpha(CARD_ALPHA_MIN)).toBe(GLASS_ALPHA_MIN)
    expect(cardAlphaToGlassAlpha(CARD_ALPHA_MAX)).toBe(1)
  })
})

describe('T04 blurPxToCss：0–24 → CSS 长度', () => {
  it('正常值加 px 后缀', () => {
    expect(blurPxToCss(0)).toBe('0px')
    expect(blurPxToCss(10)).toBe('10px')
    expect(blurPxToCss(24)).toBe('24px')
  })

  it('越界夹取', () => {
    expect(blurPxToCss(-5)).toBe('0px')
    expect(blurPxToCss(100)).toBe(`${BLUR_PX_MAX}px`)
  })

  it('非法输入回落到默认 10px', () => {
    expect(blurPxToCss(undefined)).toBe(`${DEFAULT_BLUR_PX}px`)
    expect(blurPxToCss(Number.NaN)).toBe(`${DEFAULT_BLUR_PX}px`)
  })
})

describe('T04 maskDepthToStrength：40–95% → 0.40–0.95', () => {
  it('边界与默认值', () => {
    expect(maskDepthToStrength(40)).toBe(0.4)
    expect(maskDepthToStrength(95)).toBe(0.95)
    expect(maskDepthToStrength(78)).toBe(0.78)
    expect(maskDepthToStrength(DEFAULT_MASK_DEPTH)).toBe(0.78)
  })

  it('越界夹取 + 非法回落', () => {
    expect(maskDepthToStrength(0)).toBe(0.4)
    expect(maskDepthToStrength(200)).toBe(0.95)
    expect(maskDepthToStrength(undefined)).toBe(0.78)
    expect(maskDepthToStrength('x')).toBe(0.78)
  })

  it('常量域一致（MIN/MAX 映射到 0.40/0.95）', () => {
    expect(maskDepthToStrength(MASK_DEPTH_MIN)).toBe(0.4)
    expect(maskDepthToStrength(MASK_DEPTH_MAX)).toBe(0.95)
  })
})

describe('T04 widgetAlphaToOpacity：50–100% → 0.50–1.00', () => {
  it('边界与默认值', () => {
    expect(widgetAlphaToOpacity(50)).toBe(0.5)
    expect(widgetAlphaToOpacity(100)).toBe(1)
    expect(widgetAlphaToOpacity(92)).toBe(0.92)
    expect(widgetAlphaToOpacity(DEFAULT_WIDGET_ALPHA)).toBe(0.92)
  })

  it('越界夹取 + 非法回落', () => {
    expect(widgetAlphaToOpacity(0)).toBe(0.5)
    expect(widgetAlphaToOpacity(300)).toBe(1)
    expect(widgetAlphaToOpacity(undefined)).toBe(0.92)
  })

  it('常量域一致', () => {
    expect(widgetAlphaToOpacity(WIDGET_ALPHA_MIN)).toBe(0.5)
    expect(widgetAlphaToOpacity(WIDGET_ALPHA_MAX)).toBe(1)
  })
})

describe('T04 colorCardToBrand：固定色卡 → ResolvedBrand', () => {
  it('四色原样落位（不走撞色裁决，用户选择必须生效）', () => {
    const b = colorCardToBrand(TSINGHUA_CARD)
    expect(b.primary).toBe('#660874')
    expect(b.deep).toBe('#3a0644')
    expect(b.tint).toBe('#f3e6f7')
    expect(b.secondary).toBe('#d93379') // c2 → 大面积第二色（--brand-2）
    expect(b.accent).toBe('#d93379') // 色卡只给一个第二色，官方辅助位复用
    expect(b.isFallback).toBe(false)
  })

  it('card 为 null → 回落兜底品牌（非空，isFallback=true）', () => {
    const b = colorCardToBrand(null)
    expect(b.isFallback).toBe(true)
    expect(b.primary).toBeTruthy()
    expect(b.secondary).toBeTruthy()
    expect(b.tint).toBeTruthy()
    expect(b.deep).toBeTruthy()
  })

  it('色卡含非法字段时该槽位回落派生值，但 primary 仍按合法输入保留', () => {
    const bad: UiColorCard = { hex: '#003690', deep: 'not-a-color', c2: '', tint: '#E7EDF9', name: 'x' }
    const b = colorCardToBrand(bad)
    expect(b.primary).toBe('#003690')
    expect(b.tint).toBe('#e7edf9')
    expect(b.deep).toMatch(/^#[0-9a-f]{6}$/) // 回落派生，非空非非法
    expect(b.secondary).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('primary 非法 → isFallback=true，四色仍非空', () => {
    const b = colorCardToBrand({ hex: 'nope', deep: '#000000', c2: '#111111', tint: '#222222', name: 'x' })
    expect(b.isFallback).toBe(true)
    for (const c of [b.primary, b.secondary, b.accent, b.tint, b.deep]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/)
    }
  })
})

describe('T04 computeUiPrefsVars：正交性契约（核心）', () => {
  it('follow 模式：fixedBrand 必须为 null（不接管品牌色，交给 applyBrandTheme）', () => {
    const vars = computeUiPrefsVars({ ...BASE_PREFS, colorMode: 'follow' })
    expect(vars.fixedBrand).toBeNull()
  })

  it('fixed 模式：fixedBrand 非空，且 primary 等于所选色卡 hex', () => {
    const vars = computeUiPrefsVars({
      ...BASE_PREFS,
      colorMode: 'fixed',
      fixedColor: TSINGHUA_CARD
    })
    expect(vars.fixedBrand).not.toBeNull()
    expect(vars.fixedBrand!.primary).toBe('#660874')
  })

  it('fixed 模式但 fixedColor 为 null：仍接管（用兜底品牌），不得留空', () => {
    const vars = computeUiPrefsVars({ ...BASE_PREFS, colorMode: 'fixed', fixedColor: null })
    expect(vars.fixedBrand).not.toBeNull()
    expect(vars.fixedBrand!.isFallback).toBe(true)
  })

  it('质感四变量与 prefs 逐字段对应（默认 92/10/78/92）', () => {
    const vars = computeUiPrefsVars({
      ...BASE_PREFS,
      cardAlpha: 92,
      blurPx: 10,
      maskDepth: 78,
      widgetAlpha: 92
    })
    expect(vars.glassBgAlpha).toBe(0.86)
    expect(vars.glassBlur).toBe('10px')
    expect(vars.heroMaskStrength).toBe(0.78)
    expect(vars.widgetAlpha).toBe(0.92)
  })

  it('prefs 为 null → 全量走规范默认值，且不接管品牌色', () => {
    const vars = computeUiPrefsVars(null)
    expect(vars.glassBgAlpha).toBe(cardAlphaToGlassAlpha(DEFAULT_CARD_ALPHA))
    expect(vars.glassBlur).toBe(`${DEFAULT_BLUR_PX}px`)
    expect(vars.heroMaskStrength).toBe(maskDepthToStrength(DEFAULT_MASK_DEPTH))
    expect(vars.widgetAlpha).toBe(widgetAlphaToOpacity(DEFAULT_WIDGET_ALPHA))
    expect(vars.fixedBrand).toBeNull()
  })

  it('质感变量与 colorMode 无关（切模式不改变质感值）', () => {
    const follow = computeUiPrefsVars({ ...BASE_PREFS, colorMode: 'follow' })
    const fixed = computeUiPrefsVars({ ...BASE_PREFS, colorMode: 'fixed', fixedColor: TSINGHUA_CARD })
    expect(fixed.glassBgAlpha).toBe(follow.glassBgAlpha)
    expect(fixed.glassBlur).toBe(follow.glassBlur)
    expect(fixed.heroMaskStrength).toBe(follow.heroMaskStrength)
    expect(fixed.widgetAlpha).toBe(follow.widgetAlpha)
  })
})

describe('T04 CSS 消费点静态校验（防注入变量无人消费）', () => {
  it('glass.css 消费 --glass-bg-alpha 与 --glass-bg-rgb 派生 --glass-bg', () => {
    expect(glassCss).toContain('--glass-bg-alpha')
    expect(glassCss).toContain('--glass-bg-rgb')
    expect(glassCss).toContain('rgba(var(--glass-bg-rgb), var(--glass-bg-alpha, 0.55))')
  })

  it('glass.css 保留两套基准 --glass-bg 原值（qa-v2-theme 逐字断言不回归）', () => {
    const light = glassCss.match(/\.glass-light\s*\{[^}]*\}/)![0]
    const dark = glassCss.match(/\.glass-dark\s*\{[^}]*\}/)![0]
    expect(light).toContain('rgba(255, 255, 255, 0.55)')
    expect(dark).toContain('rgba(17, 24, 39, 0.55)')
  })

  it('v3.css 的 .hero-mask 消费 --hero-mask-strength（滑块可改变遮罩）', () => {
    const mask = v3Css.match(/\.hero-mask\s*\{[^}]*\}/)![0]
    expect(mask).toContain('var(--hero-mask-strength)')
  })

  it('v3.css 声明 --hero-mask-strength / --widget-alpha 首帧兜底', () => {
    expect(v3Css).toContain('--hero-mask-strength:')
    expect(v3Css).toContain('--widget-alpha:')
  })

  it('v3.css 的 .v3-widget 消费 --widget-alpha', () => {
    const widget = v3Css.match(/\.v3-widget\s*\{[^}]*\}/)![0]
    expect(widget).toContain('var(--widget-alpha')
  })

  it('.hero-mask 保留两段渐变结构（色相/色源未被破坏）', () => {
    const mask = v3Css.match(/\.hero-mask\s*\{[^}]*\}/)![0]
    expect(mask).toContain('linear-gradient(180deg')
    expect(mask).toContain('radial-gradient')
    expect(mask).toContain('--brand-deep')
    expect(mask).toContain('--brand-2')
  })
})

describe('T04 回归 · 继承陷阱防护（作用域内不得直接声明成品变量）', () => {
  /**
   * Bug（Chromium 实测）：`.glass-light` 自身直接声明 `--glass-blur: 14px`，
   * 而 JS 把 `--glass-blur` 写在 `<html>`（仅继承值）→ 被直接声明击败，滑杆无效。
   * 修法：作用域内改为派生 `var(--glass-blur-user, 14px)`，JS 改写 `--glass-blur-user`。
   */
  it('glass.css 的 .glass-light/.glass-dark 用 var(--glass-blur-user, ...) 派生，而非写死成品值', () => {
    // 作用域类可能有多条同名规则（基准块 + 派生块），需检查「存在派生声明」
    const lightBlocks = glassCss.match(/\.glass-light\s*\{[^}]*\}/g) || []
    const darkBlocks = glassCss.match(/\.glass-dark\s*\{[^}]*\}/g) || []
    expect(lightBlocks.some((b) => b.includes('--glass-blur: var(--glass-blur-user, 14px)'))).toBe(true)
    expect(darkBlocks.some((b) => b.includes('--glass-blur: var(--glass-blur-user, 14px)'))).toBe(true)
  })

  it('glass.css 中「直接声明成品值的 --glass-blur」只允许出现在两个历史基准块里', () => {
    // 去掉注释后再统计，避免注释里的示例文本被误算
    const noComments = glassCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const literalDecls = noComments.match(/--glass-blur:\s*\d+px/g) || []
    expect(literalDecls).toHaveLength(2)
  })

  it('uiPrefs 注入的是 --glass-blur-user（用户输入变量），不是 --glass-blur', () => {
    const src = uiPrefsSrc
    expect(src).toContain("setProperty('--glass-blur-user'")
    expect(src).not.toContain("setProperty('--glass-blur'")
  })

  it('uiPrefs 写的 4 个变量名与 CSS 消费点完全对应', () => {
    for (const v of ['--glass-bg-alpha', '--glass-blur-user', '--hero-mask-strength', '--widget-alpha']) {
      expect(uiPrefsSrc).toContain(`setProperty('${v}'`)
    }
  })

  it('品牌变量未被误改为 -user 形态（--brand* 无继承陷阱：:root 与 <html> 同元素）', () => {
    const src = uiPrefsSrc
    expect(src).not.toContain("setProperty('--brand-user'")
    expect(src).not.toContain("setProperty('--brand-2-user'")
  })

  it('.glass-light/.glass-dark 不得直接声明 --glass-bg-alpha（否则继承陷阱复现）', () => {
    // --glass-bg-alpha 只应出现在规则体内作为 var() 消费，不应作为声明出现在作用域块里
    const lightBlocks = glassCss.match(/\.glass-light\s*\{[^}]*\}/g) || []
    const darkBlocks = glassCss.match(/\.glass-dark\s*\{[^}]*\}/g) || []
    for (const b of [...lightBlocks, ...darkBlocks]) {
      expect(b).not.toMatch(/--glass-bg-alpha:\s*[\d.]+/)
    }
  })

  it('.hero-mask / .v3-widget 只消费变量、不直接声明成品变量（无继承陷阱）', () => {
    const mask = v3Css.match(/\.hero-mask\s*\{[^}]*\}/)![0]
    expect(mask).not.toMatch(/--hero-mask-strength:\s*[\d.]+/)
    const widget = v3Css.match(/\.v3-widget\s*\{[^}]*\}/)![0]
    expect(widget).not.toMatch(/--widget-alpha:\s*[\d.]+/)
  })
})

describe('V3.3 UiPrefs · courseAdvanceMinutes 默认值与归一化（越界钳制 + snap5）', () => {
  it('DEFAULT_UI_PREFS.courseAdvanceMinutes = 10（默认提前 10 分钟，符合上课前提醒直觉）', () => {
    expect(DEFAULT_UI_PREFS.courseAdvanceMinutes).toBe(10)
  })

  it('缺失 / 非对象 / 空对象 → 回落默认 10', () => {
    expect(normalizeUiPrefs(undefined).courseAdvanceMinutes).toBe(10)
    expect(normalizeUiPrefs(null).courseAdvanceMinutes).toBe(10)
    expect(normalizeUiPrefs('nope').courseAdvanceMinutes).toBe(10)
    expect(normalizeUiPrefs({}).courseAdvanceMinutes).toBe(10)
  })

  it('越界先钳制到 [0,120] 再 snap 到 5 的倍数', () => {
    expect(normalizeUiPrefs({ courseAdvanceMinutes: -10 }).courseAdvanceMinutes).toBe(0)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: 999 }).courseAdvanceMinutes).toBe(120)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: 117 }).courseAdvanceMinutes).toBe(115)
  })

  it('snap5：13 → 15、62 → 60、1 → 0', () => {
    expect(normalizeUiPrefs({ courseAdvanceMinutes: 13 }).courseAdvanceMinutes).toBe(15)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: 62 }).courseAdvanceMinutes).toBe(60)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: 1 }).courseAdvanceMinutes).toBe(0)
  })

  it('非有限数 / 非 number → 回落默认 10', () => {
    expect(normalizeUiPrefs({ courseAdvanceMinutes: Number.NaN }).courseAdvanceMinutes).toBe(10)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: Number.POSITIVE_INFINITY }).courseAdvanceMinutes).toBe(10)
    expect(normalizeUiPrefs({ courseAdvanceMinutes: '15' as unknown as number }).courseAdvanceMinutes).toBe(10)
  })

  it('归一化口径与 scheduler.clampAdvance 一致（同样 clamp [0,120] + snap5）', () => {
    for (const x of [-30, 0, 7, 13, 62, 117, 120, 999]) {
      const expected = Math.round(Math.min(120, Math.max(0, x)) / 5) * 5
      expect(normalizeUiPrefs({ courseAdvanceMinutes: x }).courseAdvanceMinutes).toBe(expected)
    }
  })
})
