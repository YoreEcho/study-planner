/**
 * 深色自适应配色（V5.5 方案 A）
 *
 * 浅色主题保持原有院校方案；深色不再把院校色整片铺在标题栏/Hero/卡片上，
 * 而是以中性深石墨为底、用当前院校主色轻微染色（6%–8%），院校色只出现在
 * 强调元素（选中、焦点、图标、细线、小面积光晕）上。
 *
 * 所有强调色都会保色相提亮到可读对比度：
 *   - 对卡片底（raised）≥ 4.8:1（用作图标、文本、实心填充）
 *   - 对染色底（tint）≥ 4.6:1（用作 tint 上的小字 --brand-on-tint）
 *
 * 本模块只计算并返回颜色；把值写进 CSS 变量与 MUI 主题由 brand.ts 完成。
 */
import type { ResolvedBrand } from '../types'
import {
  FALLBACK_BRAND,
  contrastRatio,
  hslToHex,
  mixHex,
  parseHex,
  rgbToHsl
} from '../lib/brand'

/** 深色底的中性基色（带一点点蓝调的石墨黑，不是纯黑） */
export const DARK_BASE = '#090D14'
/** 深色主文字 / 次级文字 / 弱文字（在 default surface/raised 上均 ≥ 4.5:1） */
export const DARK_INK = '#EEF2F8'
export const DARK_INK_2 = '#C9D2DF'
export const DARK_MUTED = '#97A3B6'
/** 亮强调色实心填充上的深色字（对比不足时退回白色，见 readableInk） */
export const DARK_ON_ACCENT_INK = '#081018'
export const DARK_ON_ACCENT_LIGHT = '#FFFFFF'
/** 深色下考试语义色（不随院校换肤，保持可见的暖橙） */
export const DARK_WARN_COLOR = '#F2B56B'

const ACCENT_MIN_CONTRAST = 4.8
const ON_TINT_MIN_CONTRAST = 4.6
const MAX_ACCENT_LIGHTNESS = 0.68
const MAX_SATURATION = 0.6
const TINT_MIX = 0.17

export interface DarkPalette {
  /** 主界面/设置表面（由主色轻染） */
  bg: string
  /** 卡片底（比 bg 抬一层） */
  surface: string
  /** 抬升面/表头/次级按钮 */
  raised: string
  /** 输入框/网格凹槽 */
  inset: string
  /** 标题栏玻璃底（几乎中性、只带极轻主色） */
  titlebar: string
  /** Hero 顶/底遮罩深色 */
  deep: string
  /** 供 `--dm-glass-rgb` 使用的 "r, g, b" */
  glassRgb: string
  glassStrongRgb: string
  accent: string
  accent2: string
  accentAlt: string
  onAccent: string
  onAccent2: string
  onAccentAlt: string
  tint: string
  tint2: string
  tintAlt: string
  onTint: string
  onTint2: string
  onTintAlt: string
  line: string
  lineSoft: string
  lineInset: string
  lineStrong: string
  hover: string
}

function safeHex(value: unknown): string {
  return (parseHex(value) ? String(value) : FALLBACK_BRAND).toUpperCase()
}

function rgbString(hex: string): string {
  const rgb = parseHex(hex) ?? { r: 0, g: 0, b: 0 }
  return `${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}`
}

function hslToSafeHex(h: number, s: number, l: number): string {
  return hslToHex(h, s, l)
}

/**
 * 把一个强调色保色相提亮到对给定背景达到 minContrast。
 * 饱和度过高先压到 0.60，避免深底上的荧光感；只抬亮度、不转色相。
 */
export function readableAccent(
  hex: string,
  background: string,
  minContrast = ACCENT_MIN_CONTRAST,
  minLightness = 0.5,
  maxLightness = MAX_ACCENT_LIGHTNESS
): string {
  const rgb = parseHex(safeHex(hex)) ?? parseHex(FALLBACK_BRAND)!
  const hsl = rgbToHsl(rgb)
  const s = Math.min(MAX_SATURATION, Math.max(0, hsl.s))
  let l = Math.min(maxLightness, Math.max(minLightness, hsl.l))
  let out = hslToSafeHex(hsl.h, s, l)
  let guard = 0
  while (contrastRatio(out, background) < minContrast && l < 0.96 && guard < 80) {
    l = Math.min(0.96, Math.round((l + 0.01) * 100) / 100)
    out = hslToSafeHex(hsl.h, s, l)
    guard += 1
  }
  return out
}

function onColor(background: string): string {
  const ink = contrastRatio(DARK_ON_ACCENT_INK, background)
  const light = contrastRatio(DARK_ON_ACCENT_LIGHT, background)
  return ink >= light ? DARK_ON_ACCENT_INK : DARK_ON_ACCENT_LIGHT
}

/**
 * 计算深色调色板。输入是 resolveBrand() 的原始 ResolvedBrand；
 * 本函数是纯函数，供 CSS 注入、MUI 主题与测试共用同一套值。
 */
export function deriveDarkPalette(brand: ResolvedBrand): DarkPalette {
  const rawPrimary = safeHex(brand.primary)
  const rawSecondary = safeHex(brand.secondary)
  const rawAccent = safeHex(brand.accent)

  // 1) 中性深石墨底，只用主色轻染 7.5%，不是“更暗的学校蓝/紫”
  const bg = mixHex(DARK_BASE, rawPrimary, 0.075)
  const surface = mixHex(bg, '#FFFFFF', 0.055)
  const raised = mixHex(bg, '#FFFFFF', 0.09)
  const inset = mixHex(bg, '#05080D', 0.32)
  const titlebar = mixHex(bg, rawPrimary, 0.075)
  const deep = mixHex(bg, rawPrimary, 0.14)

  // 2) 强调色：保色相、限饱和、自动可读
  const accent = readableAccent(rawPrimary, raised, ACCENT_MIN_CONTRAST)
  const accent2 = readableAccent(rawSecondary, raised, ACCENT_MIN_CONTRAST, 0.5, MAX_ACCENT_LIGHTNESS)
  const accentAlt = readableAccent(rawAccent, raised, ACCENT_MIN_CONTRAST, 0.5, MAX_ACCENT_LIGHTNESS)

  const tint = mixHex(surface, accent, TINT_MIX)
  const tint2 = mixHex(surface, accent2, TINT_MIX)
  const tintAlt = mixHex(surface, accentAlt, TINT_MIX)
  const onTint = readableAccent(accent, tint, ON_TINT_MIN_CONTRAST, 0.55, 0.96)
  const onTint2 = readableAccent(accent2, tint2, ON_TINT_MIN_CONTRAST, 0.55, 0.96)
  const onTintAlt = readableAccent(accentAlt, tintAlt, ON_TINT_MIN_CONTRAST, 0.55, 0.96)

  // 3) 中性线/悬停层次（随 bg 一起轻微带色，避免死灰）
  const line = mixHex(bg, '#FFFFFF', 0.145)
  const lineSoft = mixHex(bg, '#FFFFFF', 0.09)
  const lineInset = mixHex(bg, '#000000', 0.15)
  const lineStrong = mixHex(bg, '#FFFFFF', 0.22)
  const hover = mixHex(surface, '#FFFFFF', 0.04)

  return {
    bg,
    surface,
    raised,
    inset,
    titlebar,
    deep,
    glassRgb: rgbString(surface),
    glassStrongRgb: rgbString(raised),
    accent,
    accent2,
    accentAlt,
    onAccent: onColor(accent),
    onAccent2: onColor(accent2),
    onAccentAlt: onColor(accentAlt),
    tint,
    tint2,
    tintAlt,
    onTint,
    onTint2,
    onTintAlt,
    line,
    lineSoft,
    lineInset,
    lineStrong,
    hover
  }
}
