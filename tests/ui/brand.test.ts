/**
 * V3 §T01 N27：品牌色四态回退与派生色（§2.2）
 */
import { describe, expect, it } from 'vitest'
import {
  FALLBACK_BRAND,
  deriveSecondary,
  hexToRgba,
  hueDistance,
  hueRotate,
  isHexColor,
  mixHex,
  normalizeHex,
  parseHex,
  resolveBrand
} from '../../src/lib/brand'
import type { BrandTheme } from '../../src/types'

describe('v3-brand 四态回退', () => {
  it('brand 为 null → 主色回退中性兜底蓝（FALLBACK_BRAND），其余色由主色派生，且 isFallback = true', () => {
    const b = resolveBrand(null)
    expect(b.primary).toBe(FALLBACK_BRAND)
    expect(b.isFallback).toBe(true)
    // 派生色保证 hero 渐变 / 徽章底色有层次，且四色均为合法 hex
    expect(isHexColor(b.secondary)).toBe(true)
    expect(isHexColor(b.tint)).toBe(true)
    expect(isHexColor(b.deep)).toBe(true)
    expect(parseHex(b.tint)!.r).toBeGreaterThan(200) // tint 接近白
    expect(parseHex(b.deep)!.b).toBeLessThan(parseHex(b.primary)!.b) // deep 更暗
    expect(b.secondary).not.toBe(b.primary)
  })

  it('brand 为 undefined → 同上（渲染层绝不会拿到 undefined 色值）', () => {
    const b = resolveBrand(undefined)
    expect(b.primary).toBe(FALLBACK_BRAND)
    expect(b.isFallback).toBe(true)
  })

  it('brand 四色全为 null（如电子科技大学 / 西电 / 哈工大）→ 回退 + isFallback', () => {
    const b = resolveBrand({ primary: null, secondary: null, tint: null, deep: null })
    expect(b.primary).toBe(FALLBACK_BRAND)
    expect(b.isFallback).toBe(true)
    expect(isHexColor(b.secondary)).toBe(true)
    expect(isHexColor(b.tint)).toBe(true)
    expect(isHexColor(b.deep)).toBe(true)
  })

  it('brand 四色齐且辅助色同色系（清华紫→玫红 43°）→ secondary 用官方值，accent 同值', () => {
    const b = resolveBrand({ primary: '#660874', secondary: '#D93379', tint: '#F3E6F5', deep: '#3D0446' })
    expect(b).toEqual({
      primary: '#660874',
      // 清华紫 H292 → 玫红 H335，夹角 43° ≤ 60°，不判为撞色，保留官方辅助色
      secondary: '#d93379',
      accent: '#d93379',
      tint: '#f3e6f5',
      deep: '#3d0446',
      isFallback: false
    })
  })

  it('辅助色与主色撞色（北交蓝→砖红 150°）→ secondary 改同源派生，accent 保留官方红', () => {
    const b = resolveBrand({ primary: '#003690', secondary: '#E03B22', tint: '#E0E7F2', deep: '#001F54' })
    // accent 保留官方砖红原值（供小面积点缀）
    expect(b.accent).toBe('#e03b22')
    // secondary 不再是砖红，而是主色同源加深 —— 渐变不再红蓝对撞
    expect(b.secondary).not.toBe('#e03b22')
    expect(b.secondary).toBe(deriveSecondary('#003690'))
    // 派生出的 secondary 必须与主色同色相（夹角 0，容差 2°）
    const d = hueDistance(b.primary, b.secondary)
    expect(d).not.toBeNull()
    expect(d!).toBeLessThanOrEqual(2)
  })

  it('缺项用 primary 派生（仅给 primary）', () => {
    const b = resolveBrand({ primary: '#003399', secondary: null, tint: null, deep: null })
    expect(b.isFallback).toBe(false)
    expect(b.primary).toBe('#003399')
    expect(b.secondary).not.toBe('#003399')
    expect(b.tint).not.toBe('#003399')
    expect(b.deep).not.toBe('#003399')
    // 无官方辅助色时 accent 与 secondary 同为派生值
    expect(b.accent).toBe(b.secondary)
    // tint 应接近白色、deep 应明显更暗（#003399 的 R 通道为 0，故比较 B 通道）
    expect(parseHex(b.tint)!.r).toBeGreaterThan(200)
    expect(parseHex(b.deep)!.b).toBeLessThan(parseHex(b.primary)!.b)
  })

  it('primary 非法但其余色合法 → 仍整体回退（主色缺失即视为无官方配色）', () => {
    const b = resolveBrand({ primary: 'not-a-color', secondary: '#D93379', tint: '#F3E6F5', deep: '#3D0446' })
    expect(b.primary).toBe(FALLBACK_BRAND)
    expect(b.isFallback).toBe(true)
  })

  it('任何输入下四色+点缀色均为非空合法 hex（渲染层不可能渲染出黑/白/undefined）', () => {
    const samples: (BrandTheme | null | undefined)[] = [
      null,
      undefined,
      { primary: null, secondary: null, tint: null, deep: null },
      { primary: '#4D7C2C', secondary: null, tint: null, deep: null },
      { primary: '#C8161E', secondary: '#003B71', tint: '#FBE9EA', deep: '#7E0E13' }
    ]
    for (const s of samples) {
      const b = resolveBrand(s)
      for (const key of ['primary', 'secondary', 'accent', 'tint', 'deep'] as const) {
        expect(typeof b[key]).toBe('string')
        expect(isHexColor(b[key])).toBe(true)
      }
    }
  })

  it('西电官方双色（红#AF2125 主 + 蓝#004182 辅，夹角 148°）→ 蓝不再进渐变', () => {
    const b = resolveBrand({ primary: '#AF2125', secondary: '#004182', tint: null, deep: null })
    // 官方蓝保留在 accent（徽标、色点等小面积场景仍能看到官方双色）
    expect(b.accent).toBe('#004182')
    // 大面积第二色改为主色同源红，Hero 渐变不再是红蓝对撞
    expect(b.secondary).not.toBe('#004182')
    expect(hueDistance(b.primary, b.secondary)!).toBeLessThanOrEqual(2)
  })

  it('同源派生按主色明度分流：深色往暗走，中亮色往亮走', () => {
    // 深色主色（北交蓝 L≈0.28 < 0.35）→ 明度下移，得清爽深色
    const dark = deriveSecondary('#003690')
    expect(parseHex(dark)!.b).toBeLessThan(parseHex('#003690')!.b)
    // 中亮主色（西电红 L≈0.41 ≥ 0.35）→ 明度上移，避免压成暗浊褐红
    const bright = deriveSecondary('#AF2125')
    const lumOf = (h: string): number => {
      const c = parseHex(h)!
      return (c.r + c.g + c.b) / 3
    }
    expect(lumOf(bright)).toBeGreaterThan(lumOf('#AF2125'))
    // 两种分流都必须保持同色相（不得引入异色相偏移）
    for (const base of ['#003690', '#AF2125', '#C8161E', '#003F88', '#0060ED']) {
      const d = hueDistance(base, deriveSecondary(base))
      expect(d).not.toBeNull()
      expect(d!).toBeLessThanOrEqual(2)
    }
  })
})

describe('v3-brand 颜色纯函数', () => {
  it('isHexColor / normalizeHex：支持 3 位与 6 位，拒绝非法值', () => {
    expect(isHexColor('#abc')).toBe(true)
    expect(isHexColor('#aabbcc')).toBe(true)
    expect(isHexColor('#ABCDEF')).toBe(true)
    expect(isHexColor('660874')).toBe(false)
    expect(isHexColor('#12345')).toBe(false)
    expect(isHexColor(null)).toBe(false)
    expect(normalizeHex('#ABC')).toBe('#aabbcc')
    expect(normalizeHex(' #660874 ')).toBe('#660874')
    expect(normalizeHex('bad')).toBeNull()
  })

  it('parseHex 正确解析 RGB', () => {
    expect(parseHex('#660874')).toEqual({ r: 0x66, g: 0x08, b: 0x74 })
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255 })
    expect(parseHex('nope')).toBeNull()
  })

  it('mixHex：ratio 为 b 的权重，两端与中间值正确', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff')
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080')
  })

  it('mixHex 单侧非法时回退到另一侧；两侧非法回退中性兜底蓝（FALLBACK_BRAND）', () => {
    expect(mixHex('bad', '#ffffff', 1)).toBe('#ffffff')
    expect(mixHex('#000000', 'bad', 0)).toBe('#000000')
    expect(mixHex('bad', 'bad', 0.5)).toBe(FALLBACK_BRAND)
  })

  it('hexToRgba：alpha 越界自动夹紧', () => {
    expect(hexToRgba('#660874', 0.18)).toBe('rgba(102, 8, 116, 0.18)')
    expect(hexToRgba('#000000', 0)).toBe('rgba(0, 0, 0, 0)')
    expect(hexToRgba('#ffffff', 5)).toBe('rgba(255, 255, 255, 1)')
    expect(hexToRgba('bad')).toBe('rgba(46, 90, 172, 1)')
  })

  it('hueRotate：旋转 360° 回到原色，旋转 40° 色相改变', () => {
    expect(hueRotate('#660874', 360)).toBe('#660874')
    expect(hueRotate('#660874', 0)).toBe('#660874')
    const rotated = hueRotate('#660874', 40)
    expect(isHexColor(rotated)).toBe(true)
    expect(rotated).not.toBe('#660874')
    expect(hueRotate('bad', 40)).toBe(FALLBACK_BRAND)
  })
})
