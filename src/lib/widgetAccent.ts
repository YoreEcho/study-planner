/**
 * 挂件强调色：由当前学校主色派生，并保证作为小字/图标/描边时对玻璃卡片有足够对比度。
 *
 * 纯函数：不依赖 DOM/CSS，便于单测复核。挂件背景是固定的浅/深玻璃底，
 * 因此以设计稿的近似实底 (#f7f8fa / #1c1d20) 计算 WCAG 对比度。
 */

export interface WidgetAccent {
  /** 可读的强调色（hex） */
  accent: string
  /** 同源柔和底色 rgba() */
  soft: string
  /** 强调色实底上的前景色（白或深色） */
  onAccent: string
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n))
}

export function parseHexColor(input: string): { r: number; g: number; b: number } | null {
  const m = input.trim().match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
  if (!m) return null
  const s = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16)
  }
}

export function toHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

/** sRGB 相对亮度（WCAG 2.x） */
export function relativeLuminance(rgb: { r: number; g: number; b: number }): number {
  const f = (v: number): number => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * f(rgb.r) + 0.7152 * f(rgb.g) + 0.0722 * f(rgb.b)
}

export function contrastRatio(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

function mixWith(target: number, source: number, t: number): number {
  return source + (target - source) * clamp01(t)
}

/**
 * 派生可读强调色。
 * - dark=true：向白色混合，以适应深色玻璃底 #1c1d20；
 * - dark=false：向黑色混合，以适应浅色玻璃底 #f7f8fa。
 * 逐级增加混合比例直到达到目标对比度（默认 4.5:1，正文使用）。
 * V5.5：同时校验强调色对其同源柔和底（accent 以 10%/15% 叠在玻璃底上）的对比度——
 * 徽标/标签的「强调色文字 + accent-soft 底」在小字号下也必须达到 4.5:1，
 * 仅对纯玻璃底达标会在深色下出现 3.99:1 的边缘情况。
 * 非法/缺失主色回退到设计稿的青绿 #0d6b62。
 */
export function deriveWidgetAccent(primary: string, dark: boolean, minContrast = 4.5): WidgetAccent {
  const parsed = parseHexColor(primary) ?? { r: 13, g: 107, b: 98 }
  const bg = dark ? { r: 28, g: 29, b: 32 } : { r: 247, g: 248, b: 250 }
  const target = dark ? 255 : 0
  let chosen = parsed
  const softAlpha = dark ? 0.15 : 0.1
  for (let t = 0; t <= 1.0001; t += 0.01) {
    const mixed = {
      r: mixWith(target, parsed.r, t),
      g: mixWith(target, parsed.g, t),
      b: mixWith(target, parsed.b, t)
    }
    chosen = mixed
    const softBg = {
      r: mixWith(bg.r, mixed.r, softAlpha),
      g: mixWith(bg.g, mixed.g, softAlpha),
      b: mixWith(bg.b, mixed.b, softAlpha)
    }
    if (contrastRatio(mixed, bg) >= minContrast && contrastRatio(mixed, softBg) >= minContrast) break
  }
  const accent = toHex(chosen.r, chosen.g, chosen.b)
  const white = { r: 255, g: 255, b: 255 }
  const darkInk = { r: 13, g: 36, b: 33 }
  const onAccent =
    contrastRatio(chosen, white) >= contrastRatio(chosen, darkInk)
      ? '#ffffff'
      : toHex(darkInk.r, darkInk.g, darkInk.b)
  return {
    accent,
    soft: `rgba(${Math.round(chosen.r)}, ${Math.round(chosen.g)}, ${Math.round(chosen.b)}, ${softAlpha})`,
    onAccent
  }
}
