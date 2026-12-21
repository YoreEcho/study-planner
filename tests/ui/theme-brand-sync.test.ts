import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { UiColorCard, UiPrefs } from '../../src/types'
import { resolveBrand } from '../../src/lib/brand'
import { createAppTheme } from '../../src/theme/brand'
import { resolveEffectiveBrand } from '../../src/theme/uiPrefs'
import { REPO_ROOT } from '../paths'

const TSINGHUA_CARD: UiColorCard = {
  hex: '#660874',
  deep: '#3A0644',
  c2: '#D93379',
  tint: '#F3E6F7',
  name: '清华紫',
  src: '章程附件三 · 已校准'
}

function prefs(overrides: Partial<UiPrefs> = {}): UiPrefs {
  return {
    version: 1,
    themeMode: 'light',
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
    widgetEnabled: true,
    widgetCollapsed: false,
    widgetPos: null,
    widgetSections: { schedule: true, countdown: true, focus: true },
    widgetFocusMinutes: 25,
    ...overrides
  }
}

describe('resolveEffectiveBrand：CSS 与 MUI 主题共用同一品牌来源', () => {
  const todayBrand = resolveBrand({ primary: '#4D7C2C', secondary: null, tint: null, deep: null })

  it('follow：使用今日（含单日覆盖）院校品牌', () => {
    const brand = resolveEffectiveBrand(todayBrand, prefs({ colorMode: 'follow', fixedColor: TSINGHUA_CARD }))
    expect(brand.primary).toBe(todayBrand.primary)
  })

  it('fixed：只认固定色卡，不被今日/单日院校品牌污染', () => {
    const brand = resolveEffectiveBrand(todayBrand, prefs({ colorMode: 'fixed', fixedColor: TSINGHUA_CARD }))
    expect(brand.primary).toBe(TSINGHUA_CARD.hex)
    expect(brand.deep.toLowerCase()).toBe(TSINGHUA_CARD.deep.toLowerCase())
    expect(brand.primary).not.toBe(todayBrand.primary)
  })

  it('fixed 但色卡为 null：回落到兜底品牌而不是今日院校色（与 applyUiPrefs 一致）', () => {
    const brand = resolveEffectiveBrand(todayBrand, prefs({ colorMode: 'fixed', fixedColor: null }))
    expect(brand.primary).toBe(resolveBrand(null).primary)
    expect(brand.primary).not.toBe(todayBrand.primary)
  })

  it('follow 且无院校：回落到兜底品牌', () => {
    expect(resolveEffectiveBrand(null, prefs({ colorMode: 'follow' })).primary).toBe(resolveBrand(null).primary)
  })

  it('MUI 主题 primary 与生效品牌一致（fixed 时保存按钮/开关同色）', () => {
    const fixed = resolveEffectiveBrand(todayBrand, prefs({ colorMode: 'fixed', fixedColor: TSINGHUA_CARD }))
    const follow = resolveEffectiveBrand(todayBrand, prefs({ colorMode: 'follow' }))
    expect(createAppTheme(fixed).palette.primary.main).toBe(fixed.primary)
    expect(createAppTheme(follow).palette.primary.main).toBe(todayBrand.primary)
  })
})

describe('App 主题接线回归：fixed/follow 不得再分叉', () => {
  const appSrc = fs.readFileSync(path.resolve(REPO_ROOT, 'src/App.tsx'), 'utf-8')

  it('App 的 CSS 品牌与 MUI ThemeProvider 都消费 resolveEffectiveBrand 的 themeBrand', () => {
    expect(appSrc).toMatch(/resolveEffectiveBrand\(todayUni\?\.brand, uiPrefs\)/)
    expect(appSrc).toMatch(/applyBrandTheme\(themeBrand,\s*resolvedTheme\)/)
    expect(appSrc).toMatch(/createAppTheme\(themeBrand,\s*resolvedTheme\)/)
    expect(appSrc).not.toMatch(/createAppTheme\(\s*todayUni\s*\?/)
  })

  it('themeBrand 依赖 colorMode 与 fixedColor（切换固定色后立即重算）', () => {
    expect(appSrc).toMatch(/\[todayUni,\s*uiPrefs\?\.colorMode,\s*uiPrefs\?\.fixedColor\]/)
    expect(appSrc).toMatch(/\[themeBrand,\s*resolvedTheme\]/)
  })
})
