/**
 * 品牌色纯函数（V3 §2.2 / §T01）
 * 铁律：组件层禁止硬编码品牌色，一律消费 resolveBrand 产出的 ResolvedBrand。
 * 唯一允许硬编码的颜色是本文件的 FALLBACK_BRAND（中性兜底蓝 #2e5aac，不绑定任何具体院校）。
 */
import type { BrandTheme, ResolvedBrand } from '../types'

/** 全局回退品牌色：中性兜底蓝（未考证到官方色的院校统一回退到此，不绑定任何具体院校） */
export const FALLBACK_BRAND = '#2e5aac'

/** tint 派生：向白色混合的比例 */
const TINT_MIX_RATIO = 0.88
/** deep 派生：向黑色混合的比例 */
const DEEP_MIX_RATIO = 0.42
/**
 * secondary 派生：同色相加深的比例（明度向下平移量）。
 * 宁可「同色相更深」也不要「色相旋转」——后者在蓝色系上会跑成紫色
 * （如 #005375 → #000575、#0060A8 → #1000A8），与主色并排做渐变时发脏。
 * 由用户 2026-09-30 确认的规则：单色院校的辅助色一律同源派生。
 */
const SECONDARY_DARKEN = 0.18
/** secondary 派生时饱和度微调系数（保留色感，略降以拉开与主色的层次） */
const SECONDARY_SATURATION_SCALE = 0.95
/** secondary 派生时明度下限，避免深色主色派生后接近纯黑 */
const SECONDARY_MIN_LIGHTNESS = 0.12
/** secondary 派生时明度上限，避免提亮后溢出到近白 */
const SECONDARY_MAX_LIGHTNESS = 0.72

/**
 * 明度分流阈值：主色明度低于此值时「往暗走」，否则「往亮走」。
 *
 * 缘由（用户 2026-09-30 确认）：单一「向下加深」策略在深色主色上效果干净
 * （中性兜底蓝 #2e5aac → 派生深蓝是清爽深蓝），但在中调色主色上会压出暗浊的褐/浊色
 * （西电 #AF2125 → #601417 偏褐、上交 #C8161E → #731014 发闷）。
 * 故按主色明度分流：深色主色继续加深，中亮主色改为同源提亮，两者都保持干净。
 */
const SECONDARY_LIGHTNESS_PIVOT = 0.35
/** 中亮主色的提亮量（明度向上平移） */
const SECONDARY_LIGHTEN = 0.16

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

/** 判断是否为合法 hex 颜色（支持 #abc / #aabbcc） */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value.trim())
}

/** 归一化 hex：去空格、补成 6 位小写；非法返回 null */
export function normalizeHex(value: unknown): string | null {
  if (!isHexColor(value)) return null
  let hex = value.trim().toLowerCase()
  if (hex.length === 4) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
  }
  return hex
}

export interface Rgb {
  r: number
  g: number
  b: number
}

/** hex → RGB；非法返回 null */
export function parseHex(value: unknown): Rgb | null {
  const hex = normalizeHex(value)
  if (!hex) return null
  const body = hex.slice(1)
  return {
    r: parseInt(body.slice(0, 2), 16),
    g: parseInt(body.slice(2, 4), 16),
    b: parseInt(body.slice(4, 6), 16)
  }
}

function clamp255(n: number): number {
  const v = Math.round(n)
  if (Number.isNaN(v)) return 0
  return Math.min(255, Math.max(0, v))
}

function toHexChar(n: number): string {
  return clamp255(n).toString(16).padStart(2, '0')
}

/** RGB → hex（小写 6 位） */
export function rgbToHex(rgb: Rgb): string {
  return `#${toHexChar(rgb.r)}${toHexChar(rgb.g)}${toHexChar(rgb.b)}`
}

/**
 * 线性插值混色：ratio 为 b 的权重（0 → 全 a，1 → 全 b）
 * 任一侧非法时回退到另一侧；两侧都非法返回 FALLBACK_BRAND。
 */
export function mixHex(a: unknown, b: unknown, ratio: number): string {
  const ca = parseHex(a)
  const cb = parseHex(b)
  if (!ca && !cb) return FALLBACK_BRAND
  if (!ca) return rgbToHex(cb!)
  if (!cb) return rgbToHex(ca)
  const t = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0.5
  return rgbToHex({
    r: Math.round(ca.r * (1 - t) + cb.r * t),
    g: Math.round(ca.g * (1 - t) + cb.g * t),
    b: Math.round(ca.b * (1 - t) + cb.b * t)
  })
}

/** hex + alpha → CSS rgba() 字符串；非法按回退色输出 */
export function hexToRgba(hex: unknown, alpha = 1): string {
  const c = parseHex(hex) ?? parseHex(FALLBACK_BRAND)!
  const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(a.toFixed(3))})`
}

export interface Hsl {
  h: number
  s: number
  l: number
}

/** RGB → HSL（h: 0-360，s/l: 0-1） */
export function rgbToHsl(rgb: Rgb): Hsl {
  const r = clamp255(rgb.r) / 255
  const g = clamp255(rgb.g) / 255
  const b = clamp255(rgb.b) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / d + 2) * 60
  else h = ((r - g) / d + 4) * 60
  return { h, s, l }
}

/** HSL → hex（h 任意角度，内部归一化到 0-360） */
export function hslToHex(h: number, s: number, l: number): string {
  const hh = (((h % 360) + 360) % 360) / 360
  const ss = Math.min(1, Math.max(0, s))
  const ll = Math.min(1, Math.max(0, l))
  if (ss === 0) return rgbToHex({ r: ll * 255, g: ll * 255, b: ll * 255 })
  const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss
  const p = 2 * ll - q
  const hue2rgb = (t: number): number => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  return rgbToHex({
    r: hue2rgb(hh + 1 / 3) * 255,
    g: hue2rgb(hh) * 255,
    b: hue2rgb(hh - 1 / 3) * 255
  })
}

/** 色相旋转（保持饱和度与亮度）；deg 可为负 */
export function hueRotate(hex: unknown, deg: number): string {
  const rgb = parseHex(hex)
  if (!rgb) return FALLBACK_BRAND
  const hsl = rgbToHsl(rgb)
  return hslToHex(hsl.h + (Number.isFinite(deg) ? deg : 0), hsl.s, hsl.l)
}

/**
 * 同源第二色派生：色相不变，明度按主色深浅分流调整 + 饱和度微降。
 *
 * 分流规则（用户 2026-09-30 确认）：
 *   - 主色明度 < 0.35（深色主色，如中性兜底蓝 #2e5aac L=0.28）→ 明度**下移** 0.18 → 清爽深蓝
 *   - 主色明度 ≥ 0.35（中亮主色，如西电红 #AF2125 L=0.41）→ 明度**上移** 0.16 → 干净的亮红
 * 单一「向下加深」会让中调色主色压出暗浊的褐/浊色（西电 → #601417 偏褐），故分流处理。
 *
 * 单色院校（官方无第二标准色）与撞色院校（官方辅色不可用于大面积）都用它生成 secondary。
 */
export function deriveSecondary(hex: unknown): string {
  const rgb = parseHex(hex)
  if (!rgb) return FALLBACK_BRAND
  const hsl = rgbToHsl(rgb)
  const rawL = hsl.l < SECONDARY_LIGHTNESS_PIVOT ? hsl.l - SECONDARY_DARKEN : hsl.l + SECONDARY_LIGHTEN
  const l = Math.min(SECONDARY_MAX_LIGHTNESS, Math.max(SECONDARY_MIN_LIGHTNESS, rawL))
  const s = Math.min(1, Math.max(0, hsl.s * SECONDARY_SATURATION_SCALE))
  return hslToHex(hsl.h, s, l)
}

/**
 * 两色的色相环夹角（0-180°）。任一非法返回 null。
 * 用于判定「官方辅助色」是否与主色撞色。
 */
export function hueDistance(a: unknown, b: unknown): number | null {
  const ca = parseHex(a)
  const cb = parseHex(b)
  if (!ca || !cb) return null
  const ha = rgbToHsl(ca).h
  const hb = rgbToHsl(cb).h
  const d = Math.abs(ha - hb) % 360
  return d > 180 ? 360 - d : d
}

/**
 * 撞色阈值（度）。超过此值视为「异色相辅助色」。
 * 依据：北交大蓝 #003690(H218) → 砖红 #E03B22(H8) 夹角 150°，
 * 用于全宽渐变时主观感受为「红蓝对撞、发脏」；
 * 而同色系（电科 #0060ED→#043C8E 夹角 0°、清华 #660874→#D93379 夹角 43°）
 * 并排观感协调。故取 60° 为界：>60° 判为撞色，不参与大面积渐变。
 */
const HUE_CLASH_THRESHOLD = 60

/**
 * 品牌色解析（§2.2）。**关键设计：区分「辅助色」与「点缀色」**
 *
 * 官方VI里的「辅助色」在设计规范中的用法是**小面积点缀**（色点、徽标、1px 下划线、进度条），
 * 而非与主色等比并排做整块渐变。把官方辅助色直接当作渐变的 50% 停靠点，
 * 会在红蓝系院校上产生强烈的撞色感（用户 2026-09-30 反馈「北交蓝+红看着很奇怪」）。
 *
 * 因此拆成两个角色：
 *   - `accent`    ：保留官方辅助色原值，只用于小面积点缀（badge、色点、motto 竖条、hover 描边）
 *   - `secondary` ：用于大面积渐变/整块底色的第二色。
 *                   若官方辅助色与主色同色系（夹角 ≤ 60°，如清华紫→玫红 43°）→ 直接用官方值；
 *                   若撞色（夹角 > 60°，如北交蓝→砖红 150°）→ 弃用官方辅助色，
 *                   改由主色同源加深派生，保证渐变干净。
 *
 * 四态回退：
 *   1. brand 四色齐 → primary/accent 用官方值，secondary 按撞色规则裁决
 *   2. brand 缺项 → 用 primary 派生（tint 混白 0.88，deep 混黑 0.42）
 *   3. brand === null 或 primary 非法 → 全部回退 FALLBACK_BRAND（#2e5aac，isFallback = true）
 * 返回的 ResolvedBrand 四色必非空，渲染层可直接使用，绝不会渲染出 undefined。
 */
export function resolveBrand(brand: BrandTheme | null | undefined): ResolvedBrand {
  const rawPrimary = normalizeHex(brand?.primary)
  const isFallback = rawPrimary === null
  const primary = rawPrimary ?? FALLBACK_BRAND

  const rawSecondary = normalizeHex(brand?.secondary)
  const derived = deriveSecondary(primary)

  // accent：官方辅助色原值（无则回退到派生色，保证非空）
  const accent = rawSecondary ?? derived

  // secondary：大面积用色。官方辅助色撞色时改同源派生
  const clashDist = rawSecondary ? hueDistance(primary, rawSecondary) : null
  const secondary = rawSecondary && clashDist !== null && clashDist > HUE_CLASH_THRESHOLD ? derived : accent

  const tint = normalizeHex(brand?.tint) ?? mixHex(primary, '#FFFFFF', TINT_MIX_RATIO)
  const deep = normalizeHex(brand?.deep) ?? mixHex(primary, '#000000', DEEP_MIX_RATIO)

  return { primary, secondary, accent, tint, deep, isFallback }
}

/**
 * WCAG 2.1 相对亮度（sRGB 先线性化再加权）。
 * 非法颜色返回 0（黑），调用方一律与 contrastRatio 一起用，不单独当颜色使用。
 */
export function relativeLuminance(hex: unknown): number {
  const c = parseHex(hex)
  if (!c) return 0
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** WCAG 2.1 对比度（1–21，越大越清晰）。只用于判定，不参与配色生成 */
export function contrastRatio(a: unknown, b: unknown): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2))
}

/**
 * 从候选前景色里挑第一个达到 `min` 对比度的；都不达标时取对比度最高的那个。
 * 用于「品牌色深浅不定，但小字必须可读」的场景（如提醒窗左栏浅色小字）。
 */
export function pickContrasting(candidates: unknown[], bg: unknown, min: number): string {
  const valid = candidates.filter(isHexColor)
  if (valid.length === 0) return FALLBACK_BRAND
  let best = valid[0]
  let bestRatio = -1
  for (const c of valid) {
    const r = contrastRatio(c, bg)
    if (r >= min) return c
    if (r > bestRatio) {
      bestRatio = r
      best = c
    }
  }
  return best
}
