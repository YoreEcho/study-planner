/**
 * V5.5 方案 A：深色自适应配色（纯函数 + 注入行为）
 * 学术契约：深色大面积保持中性深石墨、只轻染主色；院校色作强调时必须可读。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  contrastRatio,
  parseHex,
  resolveBrand,
  rgbToHsl
} from '../../src/lib/brand'
import { applyBrandTheme, createAppTheme } from '../../src/theme/brand'
import {
  DARK_WARN_COLOR,
  deriveDarkPalette,
  readableAccent
} from '../../src/theme/darkPalette'
import type { ResolvedBrand } from '../../src/types'

const BRANDS: Array<{ label: string; brand: ResolvedBrand }> = [
  { label: '默认蓝', brand: resolveBrand(null) },
  { label: '清华紫', brand: resolveBrand({ primary: '#660874', secondary: '#D93379', tint: null, deep: null }) },
  { label: '东南绿', brand: resolveBrand({ primary: '#4D7C2C', secondary: null, tint: null, deep: null }) },
  { label: '亮青极值', brand: resolveBrand({ primary: '#00E6CC', secondary: '#00B8D9', tint: null, deep: null }) },
  { label: '深海军蓝', brand: resolveBrand({ primary: '#003F88', secondary: null, tint: null, deep: null }) },
  { label: '低饱和紫', brand: resolveBrand({ primary: '#5E4B8B', secondary: null, tint: null, deep: null }) },
  { label: '正红', brand: resolveBrand({ primary: '#C8161E', secondary: null, tint: null, deep: null }) },
  { label: '粉色', brand: resolveBrand({ primary: '#E91E63', secondary: null, tint: null, deep: null }) }
]

function hue(hex: string): number {
  return rgbToHsl(parseHex(hex)!).h
}

function circularHueDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

describe('deriveDarkPalette 深色自适应', () => {
  for (const { label, brand } of BRANDS) {
    it(`${label}：底色保持中性深石墨，卡片抬层正确`, () => {
      const p = deriveDarkPalette(brand)
      expect(contrastRatio(p.bg, '#000000')).toBeGreaterThan(1.03)
      expect(contrastRatio(p.surface, p.bg)).toBeGreaterThan(1.05)
      expect(contrastRatio(p.raised, p.surface)).toBeGreaterThan(1.05)
      // 底色不能变成大片院校色：用 RGB 通道差（近似色度）衡量，
      // 不用 HSL 饱和度——近黑底色即使很中性，HSL 饱和度也会显得很高。
      const bgRgb = parseHex(p.bg)!
      const spread = (Math.max(bgRgb.r, bgRgb.g, bgRgb.b) - Math.min(bgRgb.r, bgRgb.g, bgRgb.b)) / 255
      expect(spread).toBeLessThanOrEqual(0.12)
    })

    it(`${label}：强调色与染色小字都满足对比度，且保留色相`, () => {
      const p = deriveDarkPalette(brand)
      expect(contrastRatio(p.accent, p.raised)).toBeGreaterThanOrEqual(4.8)
      expect(contrastRatio(p.accent2, p.raised)).toBeGreaterThanOrEqual(4.8)
      expect(contrastRatio(p.accentAlt, p.raised)).toBeGreaterThanOrEqual(4.8)
      expect(contrastRatio(p.onTint, p.tint)).toBeGreaterThanOrEqual(4.6)
      expect(contrastRatio(p.onTint2, p.tint2)).toBeGreaterThanOrEqual(4.6)
      expect(contrastRatio(p.onTintAlt, p.tintAlt)).toBeGreaterThanOrEqual(4.6)
      expect(contrastRatio(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(p.onAccent2, p.accent2)).toBeGreaterThanOrEqual(4.5)

      const primary = parseHex(brand.primary)!
      const rawHsl = rgbToHsl(primary)
      if (rawHsl.s > 0.08) {
        const diff = circularHueDiff(hue(p.accent), rawHsl.h)
        // 低饱和/近灰输入在整数 hex 舍入下允许一定误差；高饱和输入必须保色相
        expect(diff).toBeLessThan(rawHsl.s > 0.25 ? 12 : 25)
      }
      // 深色强调色对极暗院校也要提亮到可读，而不是继续压暗
      if (contrastRatio(brand.primary, p.raised) < 4.8) {
        expect(contrastRatio(p.accent, p.raised)).toBeGreaterThan(contrastRatio(brand.primary, p.raised))
      }
    })

    it(`${label}：text tokens 在 background/surface 上可读`, () => {
      const p = deriveDarkPalette(brand)
      expect(contrastRatio('#EEF2F8', p.bg)).toBeGreaterThanOrEqual(7)
      expect(contrastRatio('#C9D2DF', p.bg)).toBeGreaterThanOrEqual(7)
      expect(contrastRatio('#97A3B6', p.raised)).toBeGreaterThanOrEqual(4.5)
    })
  }

  it('亮青极端色被限饱和并提亮，保留青绿色相而不是变成灰', () => {
    const brand = resolveBrand({ primary: '#00E6CC', secondary: null, tint: null, deep: null })
    const p = deriveDarkPalette(brand)
    const accentHsl = rgbToHsl(parseHex(p.accent)!)
    expect(accentHsl.s).toBeLessThanOrEqual(0.65)
    expect(accentHsl.s).toBeGreaterThan(0.3)
    expect(circularHueDiff(accentHsl.h, 171)).toBeLessThan(12)
  })

  it('正红不会变成荧光粉：保色相、靠提亮与压饱和达到可读', () => {
    const brand = resolveBrand({ primary: '#C8161E', secondary: null, tint: null, deep: null })
    const p = deriveDarkPalette(brand)
    const accentHsl = rgbToHsl(parseHex(p.accent)!)
    expect(circularHueDiff(accentHsl.h, 357.5)).toBeLessThan(15)
    expect(accentHsl.s).toBeLessThanOrEqual(0.65)
    expect(contrastRatio(p.accent, p.raised)).toBeGreaterThanOrEqual(4.8)
  })

  it('readableAccent 可在任意深色背景上把强调色提亮到目标对比度', () => {
    const out = readableAccent('#660874', '#222833', 4.8)
    expect(contrastRatio(out, '#222833')).toBeGreaterThanOrEqual(4.8)
  })
})

describe('createAppTheme 深色与 CSS 变量同源', () => {
  it('MUI 深色调色板消费 deriveDarkPalette（不是旧的独立硬编码）', () => {
    const brand = resolveBrand({ primary: '#660874', secondary: '#D93379', tint: null, deep: null })
    const p = deriveDarkPalette(brand)
    const theme = createAppTheme(brand, 'dark')
    expect(theme.palette.mode).toBe('dark')
    expect(theme.palette.primary.main).toBe(p.accent)
    expect(theme.palette.primary.contrastText).toBe(p.onAccent)
    expect(theme.palette.secondary.main).toBe(p.accent2)
    expect(theme.palette.background.default).toBe(p.bg)
    expect(theme.palette.background.paper).toBe(p.surface)
  })

  it('浅色 createAppTheme 行为不变（primary 仍是原主色、白字）', () => {
    const brand = resolveBrand({ primary: '#4D7C2C', secondary: null, tint: null, deep: null })
    const theme = createAppTheme(brand, 'light')
    expect(theme.palette.mode).toBe('light')
    expect(theme.palette.primary.main).toBe(brand.primary)
    expect(theme.palette.primary.contrastText).toBe('#FFFFFF')
  })
})

describe('applyBrandTheme 深色注入', () => {
  let props: Record<string, string>

  beforeEach(() => {
    props = {}
    ;(globalThis as unknown as { document: unknown }).document = {
      documentElement: {
        style: {
          setProperty(k: string, v: string) {
            props[k] = v
          },
          removeProperty(k: string) {
            delete props[k]
          }
        }
      }
    }
  })

  afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document
  })

  it('写入 dm 令牌、自适应 brand、motto 与考试色，不写旧的蓝底硬编码', () => {
    const brand = resolveBrand({ primary: '#660874', secondary: '#D93379', tint: null, deep: null })
    const p = deriveDarkPalette(brand)
    applyBrandTheme(brand, 'dark')
    expect(props['--dm-bg']).toBe(p.bg)
    expect(props['--dm-surface']).toBe(p.surface)
    expect(props['--dm-titlebar']).toBe(p.titlebar)
    expect(props['--brand']).toBe(p.accent)
    expect(props['--brand-2']).toBe(p.accent2)
    expect(props['--brand-accent']).toBe(p.accentAlt)
    expect(props['--brand-tint']).toBe(p.tint)
    expect(props['--brand-on-tint']).toBe(p.onTint)
    expect(props['--type-exam']).toBe(DARK_WARN_COLOR)
    expect(props['--slot-b-bg']).toBe(p.tint2)
    expect(props['--slot-c-fg']).toBe(p.onTintAlt)
    expect(props['--motto-hl']).toBeTruthy()
  })

  it('重新切回浅色会写回原有浅色令牌（不会被深色 dm 值覆盖）', () => {
    const brand = resolveBrand({ primary: '#4D7C2C', secondary: null, tint: null, deep: null })
    applyBrandTheme(brand, 'dark')
    applyBrandTheme(brand, 'light')
    expect(props['--brand']).toBe(brand.primary)
    expect(props['--brand-tint']).toBe(brand.tint)
    expect(props['--brand-on-tint']).toBe(brand.deep)
    expect(props['--type-exam']).toBe('#E0852B')
  })
})
