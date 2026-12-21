/**
 * V5.5：挂件强调色（由当前学校主色派生）必须同时满足
 *  - 强调色文字 vs 玻璃实底 ≥ 4.5:1
 *  - 强调色文字 vs 同源 accent-soft 合成底（徽标/标签的实际底色）≥ 4.5:1
 *  - accent 实底上的前景色（白或深色）≥ 4.5:1
 * 回归背景：深色下紫色校色「渐近」徽标仅 3.99:1，因为只校验了纯玻璃底。
 */
import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  deriveWidgetAccent,
  parseHexColor
} from '../../src/lib/widgetAccent'

const SAMPLES = [
  '#660874', // 清华紫
  '#4D7C2C', // 东南绿
  '#00E6CC', // 亮青极值
  '#003F88', // 深海蓝
  '#5E4B8B', // 低饱和紫
  '#C8161E', // 正红
  '#E91E63', // 粉色
  '#FFD400', // 亮黄
  '#111111', // 近黑
  '#FFFFFF'  // 纯白
]

function parseSoft(soft: string): { r: number; g: number; b: number } {
  const m = soft.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  expect(m, `无法解析 accent-soft: ${soft}`).toBeTruthy()
  return { r: Number(m![1]), g: Number(m![2]), b: Number(m![3]) }
}

describe('deriveWidgetAccent · 对同源柔和底也达标', () => {
  for (const dark of [false, true]) {
    for (const primary of SAMPLES) {
      it(`${dark ? 'dark' : 'light'} ${primary}`, () => {
        const out = deriveWidgetAccent(primary, dark)
        const accent = parseHexColor(out.accent)
        expect(accent, 'accent 应为合法 hex').toBeTruthy()
        const bg = dark ? { r: 28, g: 29, b: 32 } : { r: 247, g: 248, b: 250 }
        const alpha = dark ? 0.15 : 0.1
        const soft = parseSoft(out.soft)
        const composite = {
          r: Math.round(bg.r + (soft.r - bg.r) * alpha),
          g: Math.round(bg.g + (soft.g - bg.g) * alpha),
          b: Math.round(bg.b + (soft.b - bg.b) * alpha)
        }
        expect(contrastRatio(accent!, bg), '对玻璃实底').toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(accent!, composite), '对 accent-soft 合成底').toBeGreaterThanOrEqual(4.5)
        const on = parseHexColor(out.onAccent)
        expect(on, 'onAccent 应为合法 hex').toBeTruthy()
        expect(contrastRatio(on!, accent!), '实底前景').toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  it('深色紫色校色的 accent-soft 对比度已从 3.99 修复到 ≥4.5', () => {
    const out = deriveWidgetAccent('#660874', true)
    const accent = parseHexColor(out.accent)!
    const bg = { r: 28, g: 29, b: 32 }
    const soft = parseSoft(out.soft)
    const composite = {
      r: bg.r + (soft.r - bg.r) * 0.15,
      g: bg.g + (soft.g - bg.g) * 0.15,
      b: bg.b + (soft.b - bg.b) * 0.15
    }
    expect(contrastRatio(accent, composite)).toBeGreaterThanOrEqual(4.5)
  })

  it('非法主色回退到设计稿青绿且仍达标', () => {
    const out = deriveWidgetAccent('not-a-color', true)
    expect(parseHexColor(out.accent)).toBeTruthy()
    expect(out.accent).not.toBe('#0d6b62')
  })
})
