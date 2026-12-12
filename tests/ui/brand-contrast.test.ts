/**
 * 品牌色作为小字文本时的对比度护栏（审查 P2-4）
 * ------------------------------------------------------------
 * 审查结论：不能让品牌主色直接承担小字正文色。
 *
 * 真实缺陷（本次实测）：东南绿 #4D7C2C 压在自家 tint #EDF4E6 上只有 **4.41:1**，
 * 低于 WCAG AA 的 4.5:1；而徽章（11px）、设置页导航当前项（13px 700）、
 * `.btn-add`（12px）原本都用 `color: var(--brand)`。差距极小但确实不达标，
 * 且「换院校 → 换品牌色」后无法逐个目测。
 *
 * 修法：新增语义令牌 `--brand-on-tint`（= ResolvedBrand.deep，同源加深色），
 * 只用于 tint 底上的小字；白底仍用 --brand。deep 由 `mixHex(primary, #000, ratio)`
 * 派生，对任意品牌色都应显著高于阈值 —— 本文件对所有内置色板 + 一批典型院校色
 * 逐对算比值，等于把「目测能不能看清」变成可回归的数字。
 *
 * 对比度公式按 WCAG 2.1 独立实现（不 import 生产代码），避免「实现和被测代码
 * 一起写错、测试仍然绿」。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveBrand } from '../../src/lib/brand'
import type { BrandTheme } from '../../src/types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

/** '#rrggbb' → 各通道 0..1 */
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number]
}

/** WCAG 相对亮度 */
function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 对比度（1..21） */
function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** 内置三张色卡（SettingsView 的 BUILTIN_COLOR_CARDS，数据来自院校章程附件三） */
const BUILTIN_CARDS = [
  { name: '默认蓝', primary: '#2e5aac', deep: '#19315F', tint: '#E8EEF9' },
  { name: '清华紫', primary: '#660874', deep: '#3A0644', tint: '#F3E6F7' },
  { name: '东南绿', primary: '#4D7C2C', deep: '#26401A', tint: '#EDF4E6' }
]

/** 代表性院校色：深蓝 / 酒红 / 橙 / 亮绿（最容易被「取主色当文字」坑到的是亮色） */
const SAMPLE_PRIMARIES = ['#2e5aac', '#660874', '#4D7C2C', '#B22222', '#E0852B', '#003690', '#8DBF5A']

describe('品牌色小字对比度：tint 底必须用 --brand-on-tint（deep）', () => {
  it('内置三张色卡：deep 压在自家 tint 上均 ≥ 4.5:1（AA 正文）', () => {
    for (const card of BUILTIN_CARDS) {
      const ratio = contrast(card.deep, card.tint)
      expect(ratio, `${card.name} deep-on-tint`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('记录缺陷本体的数值：东南绿「主色压 tint」不达标（4.41），说明为什么必须换令牌', () => {
    const green = BUILTIN_CARDS[2]
    const brandOnTint = contrast(green.primary, green.tint)
    // 这条断言固定的是「历史事实」：主色直接当小字色在这个色卡上就是不够。
    // 它不随代码变绿而失效 —— 若有人把令牌改回 var(--brand)，下面的 CSS 护栏会红。
    expect(brandOnTint).toBeLessThan(4.5)
    expect(brandOnTint).toBeGreaterThan(4.0)
  })

  it('任意品牌色：resolveBrand 派生的 deep 都满足 AA（换院校不会把文字写花）', () => {
    for (const primary of SAMPLE_PRIMARIES) {
      const brand = resolveBrand({ primary } as BrandTheme)
      const ratio = contrast(brand.deep, brand.tint)
      expect(ratio, `${primary} deep-on-tint`).toBeGreaterThanOrEqual(4.5)
      // deep 在纯白底上同样要够用（如高亮行里的加粗小字）
      expect(contrast(brand.deep, '#ffffff'), `${primary} deep-on-white`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('兜底品牌（无院校色）同样达标', () => {
    const brand = resolveBrand(null)
    expect(contrast(brand.deep, brand.tint)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('CSS 接线：tint 底上的小字必须走语义令牌，而不是 --brand', () => {
  const v3 = readFileSync(join(ROOT, 'src/theme/v3.css'), 'utf8')
  const brand = readFileSync(join(ROOT, 'src/theme/brand.ts'), 'utf8')

  it('applyBrandTheme 注入 --brand-on-tint（= deep）', () => {
    expect(brand).toContain("setProperty('--brand-on-tint', brand.deep)")
  })

  it('单行规则 4 处：徽章 / 设置导航当前项 / 冷静色徽章已换令牌', () => {
    // 这 4 条是「背景 tint + 单行声明」的写法，直接断言整行内容
    const oneLine = [
      '.badge.tint    { background: var(--brand-tint); color: var(--brand-on-tint',
      '.badge[data-tone="tint"]  { background: var(--brand-tint); color: var(--brand-on-tint',
      '.set-nav .nav-item.active {\n  background: var(--brand-tint);\n  color: var(--brand-on-tint',
      '.cd-badge.calm   { background: var(--brand-tint); color: var(--brand-on-tint'
    ]
    for (const needle of oneLine) {
      expect(v3, needle.slice(0, 24)).toContain(needle)
    }
  })

  it('多行规则 3 处：新增按钮 / 皮肤色板 chip / 周导航选中项已换令牌', () => {
    // 直接锚定「tint 底 + 新令牌」的声明组合；比截取规则体更稳（文件里同名选择器
    // 可能出现在 @media 缩进块中，按 '\n}' 截取会跨到下一条规则）
    const pairings = [
      {
        name: '.btn-add',
        needle:
          'border: 1.5px dashed var(--brand);\n  border-radius: var(--r-md);\n  background: var(--brand-tint);\n  color: var(--brand-on-tint, var(--brand-deep));'
      },
      {
        name: '.skin-demo .chip',
        needle:
          'font-weight: 700;\n  background: var(--brand-tint);\n  color: var(--brand-on-tint, var(--brand-deep));'
      },
      {
        name: '.tt-note .wk-nav button.on',
        needle:
          'background: var(--brand-tint);\n  border-color: var(--brand);\n  color: var(--brand-on-tint, var(--brand-deep));'
      }
    ]
    for (const { name, needle } of pairings) {
      expect(v3, `${name} 应使用 --brand-on-tint`).toContain(needle)
    }

    // 全局护栏：任何「tint 底 + 主色小字」的一行式写法都不该再出现
    expect(v3).not.toMatch(/background:\s*var\(--brand-tint\);\s*color:\s*var\(--brand\);/)
  })
})
