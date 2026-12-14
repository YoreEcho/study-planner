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
import type { UiColorCard, UiPrefs } from '../../src/types'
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
  applyUiPrefs,
  blurPxToCss,
  cardAlphaToGlassAlpha,
  colorCardToBrand,
  computeUiPrefsVars,
  maskDepthToStrength,
  widgetAlphaToOpacity
} from '../../src/theme/uiPrefs'
import { DEFAULT_UI_PREFS, normalizeUiPrefs } from '../../electron/uiPrefs'

import { REPO_ROOT } from '../paths'
const glassCss = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/glass.css'), 'utf-8')
const v3Css = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/v3.css'), 'utf-8')
const uiPrefsSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/uiPrefs.ts'), 'utf-8')

/** 合法基准 UiPrefs（各字段均为合法值） */
const BASE_PREFS: UiPrefs = {
  version: 1,
  colorMode: 'follow',
  fixedColor: null,
  cardAlpha: 92,
  blurPx: 10,
  maskDepth: 78,
  widgetAlpha: 92,
  reduceTransparency: false,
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

/**
 * T04 回归 ·「空壳滑块」防护
 * ---------------------------------------------------------------
 * 真实缺陷：`--glass-bg-alpha` / `--glass-blur` 两个变量的**声明与派生链路
 * 全部齐备**（glass.css 派生正确、JS 注入正确），但全仓**没有任何元素消费它们**
 * ——唯一消费类 `.glass-card` 在src 里零使用；真正渲染卡片的是 `.card`，其底色
 * 是写死的 `var(--card)` = `#FFFFFF`，且不带 backdrop-filter。
 * 结果：「卡片不透明度」「毛玻璃模糊强度」两个滑块拖动零反馈，且**测试全绿**。
 *
 * 这组断言锁死「消费点真实存在」这一层：既有变量链路测试覆盖不到此处。
 */
describe('T04 回归 · 卡片不透明度/ 模糊强度滑块的真实消费点', () => {
  it('.card 消费 --glass-bg（而非写死的 --card / #fff），否则不透明度滑块空转', () => {
    const card = v3Css.match(/\.card\s*\{[^}]*\}/)![0]
    expect(card).toContain('var(--glass-bg)')
    expect(card).not.toContain('var(--card)')
  })

  it('.card 挂 backdrop-filter: blur(var(--glass-blur))，否则模糊强度滑块空转', () => {
    const card = v3Css.match(/\.card\s*\{[^}]*\}/)![0]
    expect(card).toContain('backdrop-filter')
    expect(card).toContain('blur(var(--glass-blur))')
  })

  it('.cd-card 消费 --glass-bg（倒计日卡原为写死 #fff，会盖住外层毛玻璃）', () => {
    const cd = v3Css.match(/\.cd-card\s*\{[^}]*\}/)![0]
    expect(cd).toContain('var(--glass-bg)')
  })

  /**
   * 第二层原因：光有 backdrop-filter 不够 —— 背后若无内容，模糊纯色在数学上
   * 等于原地不动。故必须存在 .body-bg 底衬，且 .main-body 自身背景透明。
   */
  it('.main-body 背景透明 + 存在 .body-bg 底衬（为 blur 提供可模糊内容）', () => {
    expect(v3Css).toContain('.body-bg')
    const mainBody = v3Css.match(/\.main-body\s*\{[^}]*\}/)![0]
    expect(mainBody).toContain('background: transparent')
  })

  it('两栏容器抬到 .body-bg 之上（z-index 分层，否则卡片被底衬遮住）', () => {
    for (const cls of ['.col-left', '.col-right']) {
      const block = v3Css.match(new RegExp(`\\${cls}\\s*\\{[^}]*\\}`))![0]
      expect(block).toContain('z-index: 1')
    }
  })

  it('App.tsx 挂载 BodyBackdrop 且传入背景图（接线到渲染层）', () => {
    const app = fs.readFileSync(path.resolve(REPO_ROOT, 'src/App.tsx'), 'utf-8')
    expect(app).toContain('<BodyBackdrop src={bodyBackdropSrc} />')
    // 背景图来源须复用 hero 的优先级口径，避免两处观感分裂
    expect(app).toContain('customBgPath')
    expect(app).toContain('bgImageEnabled')
    expect(app).toContain('todayUni?.image?.url')
  })
})

/**
 * Bug（2026-10-04，用户报「右栏前沿方向卡片太小」）：
 * 右栏是 flex column，依次放「倒计时卡」+「前沿方向卡」。
 * 倒计时卡原为 `flex:'0 0 auto'`（不可收缩）+ 卡内 5 条 × 101px ≈ 693px，
 * 在 760px 高窗口下把右栏 709px 占满 → 前沿方向卡被压成 **1px**，
 * 6 个方向只能看到第 1 条。
 *
 * 该缺陷的隐蔽之处：卡片「存在」且「有内容」，DOM 层面完全正常，
 * 只有量高度才能发现 —— 所以此处对 flex 契约做静态断言。
 */
describe('右栏高度分配（倒计时卡不得挤扁前沿方向卡）', () => {
  const app = fs.readFileSync(path.resolve(REPO_ROOT, 'src/App.tsx'), 'utf-8')

  it('倒计时卡可收缩且限高（不再是 flex:0 0 auto 的刚性 auto 高度）', () => {
    // 定位倒计时卡：右栏内第一个 .card
    const cdCard = app.match(/<Box\s+className="card"\s+sx=\{\{[^}]*\}\}\s*>\s*<Box className="card-hd">\s*<Box component="h3"[^>]*>\s*⏳/)
    expect(cdCard).not.toBeNull()
    const sx = cdCard![0]
    // ★ 断言由 `flex:'0 1 auto'` + `maxHeight` 改为 `flex:'1 1 0'` + `minHeight`（2026-10-06）。
    //   改动原因：46% 是「按右栏总高」而非「按剩余空间」，
    //   在 640 最小窗口下 46%×285=131 与前沿卡 min-height:150 相加 = 293 > 285，必然溢出 8px。
    //   flex-basis:0 的纯分配才是正解：两卡严格等分，谁也不挤谁。
    //   ⚠️ 判据从「有没有 maxHeight」改成「flex 是否为可分配的 1」——
    //   maxHeight 与 flex-basis 是两套互斥的限高思路，前者与下限打架、后者不打架。
    expect(sx).toContain("flex: '1 1 0'") // 可分配剩余空间
    expect(sx).not.toContain("flex: '0 0 auto'") // 不得刚性占位
    expect(sx).not.toContain('maxHeight') // 不得再与 min-height 下限打架
    // ★ 2026-10-06 实机取证后再次修正：下限不能写死数字。
    //   scripts/shot-ui.cjs 在最小窗（1024×640）量到右栏溢出 97px、
    //   两卡停在 120/132 ——正是各自写死的下限，flex-shrink 突破不了 min-height。
    //   必须用 clamp 让下限随视口收缩。
    expect(sx).toContain('clamp(52px, 7vh, 120px)') // 下限随视口收缩，非固定值
    expect(sx).not.toMatch(/minHeight:\s*120\b(?!\s*')/) // 不得再写死 120
  })

  it('倒计时卡内部可滚动（限高后内容不外溢）', () => {
    const cdBody = app.match(/<Box className="card-bd scroll" sx=\{\{ flex: 1, minHeight: 0, overflow: 'auto' \}\}>[\s\S]{0,200}?CountdownSection/)
    expect(cdBody).not.toBeNull()
  })

  it('倒计时容器自身可滚动（.cd-wrap 需能承载内部滚动）', () => {
    const wrap = v3Css.match(/\.cd-wrap\s*\{[^}]*\}/)![0]
    // 限高只是兜底；真正的溢出处理依赖卡内 .card-bd 的 overflow:auto
    expect(wrap).toContain('display: flex')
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

describe('固定浅色（产品决策）与内容层材质真实生效', () => {
  const appleCss = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/apple.css'), 'utf-8')
  const appleWidgetCss = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/apple-widget.css'), 'utf-8')
  const typesSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/types.ts'), 'utf-8')
  const electronPrefsSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'electron/uiPrefs.ts'), 'utf-8')
  const widgetSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/widget.tsx'), 'utf-8')

  it('主窗口与挂件 CSS 不再含系统深色媒体查询、data-theme 或外观分段控件', () => {
    for (const css of [appleCss, appleWidgetCss]) {
      expect(css).not.toContain('prefers-color-scheme: dark')
      expect(css).not.toContain('data-theme')
      expect(css).not.toContain('appearance-seg')
    }
  })

  it('类型与偏好层不再有 AppearanceMode / appearance 字段', () => {
    expect(typesSrc).not.toContain('AppearanceMode')
    expect(electronPrefsSrc).not.toContain('appearance')
    expect(uiPrefsSrc).not.toContain('applyAppearance')
    expect(widgetSrc).not.toContain('applyAppearance')
  })

  it('内容层不得被 apple.css 钉成实底（否则卡片透明度/模糊滑块空转）', () => {
    // 反向护栏：审查 P1-1 的回归点就是这两条声明（旧测试曾把它们当成「固定浅色」的证据锁定）
    expect(appleCss).not.toMatch(/\.card,\s*\.cd-card \{[^}]*background: var\(--card\)/)
    expect(appleCss).not.toMatch(/\.card,\s*\.cd-card \{[^}]*backdrop-filter: none/)
    // 滑块链路必须由 v3.css / glass.css 承担，apple.css 只负责覆盖层外观
    expect(v3Css).toMatch(/\.card \{[^}]*var\(--glass-bg\)/)
    // color-scheme: light 是产品决策（固定浅色），不是「跟随系统」
    expect(appleCss).toContain('color-scheme: light')
  })
})

describe('无障碍降级：系统偏好 / 应用内开关 / 高对比度', () => {
  const appleCss = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/apple.css'), 'utf-8')
  const appleWidgetCss = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/apple-widget.css'), 'utf-8')
  const mainSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/main.tsx'), 'utf-8')
  const settingsSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/components/SettingsView.tsx'), 'utf-8')

  it('reduceTransparency 默认 false，老档缺字段补 false，非布尔值不得渗入', () => {
    expect(DEFAULT_UI_PREFS.reduceTransparency).toBe(false)
    expect(normalizeUiPrefs({}).reduceTransparency).toBe(false)
    expect(normalizeUiPrefs(undefined).reduceTransparency).toBe(false)
    expect(normalizeUiPrefs({ reduceTransparency: true }).reduceTransparency).toBe(true)
    expect(normalizeUiPrefs({ reduceTransparency: 'yes' as unknown as boolean }).reduceTransparency).toBe(false)
    expect(normalizeUiPrefs({ reduceTransparency: 1 as unknown as boolean }).reduceTransparency).toBe(false)
  })

  it('applyUiPrefs 把开关写成 <html data-reduce-transparency>（CSS 只判属性存在）', () => {
    // 接线：设置 → 属性 → CSS，任一环断了降级都不生效
    expect(uiPrefsSrc).toContain("root.toggleAttribute('data-reduce-transparency'")
    expect(uiPrefsSrc).toContain('prefs?.reduceTransparency === true')
  })

  it('三条降级路径都覆盖卡片与挂件，不是只给标题栏降级', () => {
    const media = appleCss.match(/@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?\n\}/)![0]
    expect(media).toContain('.card')
    expect(media).toContain('.cd-card')
    const attr = appleCss.match(/html\[data-reduce-transparency\] :is\([^)]*\) \{[\s\S]*?\n\}/)![0]
    expect(attr).toContain('.card')
    expect(attr).toContain('backdrop-filter: none !important')
    expect(appleCss).toContain('@media (forced-colors: active)')
    expect(appleWidgetCss).toContain('html[data-reduce-transparency] .wg-root')
  })

  it('设置页提供应用内出口，透明类滑块在开关打开时被禁用（不留空转控件）', () => {
    expect(settingsSrc).toContain('减少透明效果')
    expect(settingsSrc).toContain('reduceTransparency')
    expect(settingsSrc).toMatch(/transparency: true/)
    expect(settingsSrc).toContain('blockedByReduce')
  })

  it('MUI 字号刻度只有一处来源：启动主题与 createAppTheme 共用 APP_TYPOGRAPHY', () => {
    const brandSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/brand.ts'), 'utf-8')
    // 真实行为断言在 tests/ui/theme-typography.test.ts（构造主题读 typography）；
    // 这里只守接线：启动主题必须 import 同一份刻度，不能再各写一套 fontSize。
    expect(mainSrc).toContain("import { APP_TYPOGRAPHY } from './theme/brand'")
    expect(mainSrc).toContain('...APP_TYPOGRAPHY')
    expect(mainSrc).not.toMatch(/fontSize:\s*1[36]/)
    expect(brandSrc).toContain('typography: APP_TYPOGRAPHY')
  })

  it('导航项是原生 button（语义 + 键盘内建），不再是 div role=button', () => {
    const nav = settingsSrc.match(/data-pane-nav[\s\S]*?<div className="nav-foot"/)![0]
    expect(nav).toContain('<button')
    expect(nav).toContain('type="button"')
    expect(nav).not.toContain('role="button"')
    expect(nav).not.toContain('tabIndex')
  })
})

describe('applyUiPrefs 的 DOM 副作用（document 桩，不引 jsdom）', () => {
  it('写入四个 CSS 变量，并按开关增删 data-reduce-transparency', () => {
    const vars = new Map<string, string>()
    const attrs = new Set<string>()
    const fakeRoot = {
      style: { setProperty: (k: string, v: string) => void vars.set(k, v) },
      toggleAttribute: (name: string, force?: boolean) => {
        if (force) attrs.add(name)
        else attrs.delete(name)
        return attrs.has(name)
      }
    }
    const g = globalThis as { document?: unknown }
    const prev = g.document
    g.document = { documentElement: fakeRoot }
    try {
      applyUiPrefs({
        ...BASE_PREFS,
        cardAlpha: 90,
        blurPx: 12,
        maskDepth: 70,
        widgetAlpha: 60,
        reduceTransparency: true
      })
      expect(vars.get('--glass-bg-alpha')).toBe(String(cardAlphaToGlassAlpha(90)))
      expect(vars.get('--glass-blur-user')).toBe('12px')
      expect(vars.get('--hero-mask-strength')).toBe(String(maskDepthToStrength(70)))
      expect(vars.get('--widget-alpha')).toBe(String(widgetAlphaToOpacity(60)))
      expect(attrs.has('data-reduce-transparency')).toBe(true)

      applyUiPrefs({ ...BASE_PREFS, reduceTransparency: false })
      // 关掉时必须彻底移除属性，而不是留下 ="false"（CSS 判存在，会误降级）
      expect(attrs.has('data-reduce-transparency')).toBe(false)
    } finally {
      g.document = prev
    }
  })
})

describe('UiPrefs.frontierLastViewedByCode：按专业隔离的已读基线（R1 + 二次复审）', () => {
  it('缺省 / 非法容器 → 空映射（当作从未查看，本专业全部算新）', () => {
    expect(normalizeUiPrefs({}).frontierLastViewedByCode).toEqual({})
    expect(normalizeUiPrefs(null).frontierLastViewedByCode).toEqual({})
    expect(normalizeUiPrefs({ frontierLastViewedByCode: null }).frontierLastViewedByCode).toEqual({})
    expect(normalizeUiPrefs({ frontierLastViewedByCode: [] }).frontierLastViewedByCode).toEqual({})
    expect(normalizeUiPrefs({ frontierLastViewedByCode: 123 }).frontierLastViewedByCode).toEqual({})
  })

  it('合法 ISO 时间戳按 code 原样保留（不能改写成别的时刻）', () => {
    const stamp = '2026-12-14T09:31:00.000Z'
    expect(normalizeUiPrefs({ frontierLastViewedByCode: { '0810': stamp } }).frontierLastViewedByCode).toEqual({
      '0810': stamp
    })
  })

  it('★ 多专业互不影响：一个专业的脏值不污染另一个专业', () => {
    const good = '2026-12-14T09:31:00.000Z'
    const out = normalizeUiPrefs({
      frontierLastViewedByCode: {
        '0810': good,
        '0812': 'not-a-date', // 非法时间戳 → 只丢 0812
        '0839': 123, // 非字符串 → 只丢 0839
        '__proto__': good, // 原型污染键 → 丢弃
        'abc': good, // 非 4 位数字 code → 丢弃
        '0000': good // 默认专业代码合法
      }
    }).frontierLastViewedByCode!
    expect(out).toEqual({ '0810': good, '0000': good })
    // 用 hasOwnProperty 判定：'in' 会查原型链，普通 {} 天然继承 __proto__，
    // 不能用它证明「没被写入」。真正的污染是自有属性，这里必须为 false。
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(false)
  })

  it('默认值就是空映射（首次启动必须能看到「N 新」，不能一上来就标记已读）', () => {
    expect(DEFAULT_UI_PREFS.frontierLastViewedByCode).toEqual({})
  })

  it('旧全局字段 frontierLastViewedAt 不再被读入（避免旧档把新结构串味）', () => {
    const out = normalizeUiPrefs({ frontierLastViewedAt: '2026-12-14T09:31:00.000Z' })
    expect(out.frontierLastViewedByCode).toEqual({})
    expect('frontierLastViewedAt' in out).toBe(false)
  })
})
