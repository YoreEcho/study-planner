/**
 * 提醒小窗主题（src/lib/reminderTheme.ts）
 * ============================================================
 * 缺陷来源（2026-12-12 审查 / 2026-12-13 修复）：
 *   `src/reminder.ts` 原先把 #2e5aac 与 #188038 写死在行内样式里 ——
 *   换品牌色卡不跟随，系统开「减少透明效果」/高对比时也没有任何降级路径。
 *
 * 本文件验三件事，且刻意分开证据层级：
 *   ① 纯函数：深/浅品牌色下左栏白字、白底品牌小字的对比度必须达标
 *      （用独立实现的 WCAG 公式，不引用被测模块自己的 contrastRatio）；
 *   ② CSS 文本：三条降级路径（系统透明偏好 / 应用内开关 / 强制色）都落在变量上；
 *   ③ 静态守卫：reminder.ts 不得再出现写死的品牌色与旧 hover 底色。
 *
 * ⚠️ 这里不断言「看起来好看」：像素与实机观感属人工验收，见 PR 说明。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveBrand } from '../../src/lib/brand'
import {
  applyReminderTheme,
  buildReminderTheme,
  REMINDER_THEME_VARS,
  reminderThemeCss
} from '../../src/lib/reminderTheme'
import type { ResolvedBrand } from '../../src/types'
import { REPO_ROOT } from '../paths'

// ===== 独立实现的对比度（与 src/lib/brand.ts 无耦合，防「同源同错」）=====
function lum(hex: string): number {
  const body = hex.replace('#', '')
  const ch = [0, 2, 4].map((i) => parseInt(body.slice(i, i + 2), 16) / 255)
  const lin = ch.map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}
function ratio(a: string, b: string): number {
  const la = lum(a)
  const lb = lum(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const DARK_PRIMARY = '#2e5aac' // 默认蓝：白字可读
const LIGHT_PRIMARY = '#8DBF5A' // 浅绿：白字 1.84:1，必须退 deep

function brandOf(primary: string): ResolvedBrand {
  return resolveBrand({ primary, secondary: null, tint: null, deep: null })
}

describe('buildReminderTheme：品牌色跟随与可读性', () => {
  it('默认品牌：左栏用主色（白字 6.6:1 达标），不额外压深', () => {
    const theme = buildReminderTheme(brandOf(DARK_PRIMARY))
    expect(theme.block).toBe('#2e5aac')
    expect(theme.blockFg).toBe('#ffffff')
    expect(ratio(theme.block, theme.blockFg)).toBeGreaterThanOrEqual(4.5)
  })

  it('★ 浅品牌色（#8DBF5A）：左栏必须退到 deep，否则白字掉到 1.84:1', () => {
    const brand = brandOf(LIGHT_PRIMARY)
    const theme = buildReminderTheme(brand)
    expect(ratio(brand.primary, '#ffffff')).toBeLessThan(4.5) // 前提成立
    expect(theme.block).not.toBe(brand.primary)
    expect(theme.block).toBe(brand.deep)
    expect(ratio(theme.block, theme.blockFg)).toBeGreaterThanOrEqual(4.5)
  })

  it('七组真实色卡：白底品牌小字与左栏白字都达标', () => {
    const primaries = ['#2e5aac', '#660874', '#4D7C2C', '#B22222', '#E0852B', '#003690', '#8DBF5A']
    for (const primary of primaries) {
      const theme = buildReminderTheme(brandOf(primary))
      expect(
        ratio(theme.accent, theme.card),
        `accent ${theme.accent} on card ${theme.card} (primary ${primary})`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        ratio(theme.block, theme.blockFg),
        `block ${theme.block} with ${theme.blockFg} (primary ${primary})`
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        ratio(theme.blockLead, theme.block),
        `lead ${theme.blockLead} on block ${theme.block} (primary ${primary})`
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('tint 跟品牌走；「地点」不再使用语义绿 #188038', () => {
    const brand = brandOf('#660874')
    const theme = buildReminderTheme(brand)
    expect(theme.tint).toBe(brand.tint)
    expect(theme.ink2).not.toBe('#188038')
    expect(reminderThemeCss(theme)).not.toContain('#188038')
  })

  it('brand 为空时全部回退默认蓝，不产生空值', () => {
    const theme = buildReminderTheme(resolveBrand(null))
    for (const value of Object.values(theme)) expect(typeof value).toBe('string')
    expect(theme.block).toBe('#2e5aac')
    expect(reminderThemeCss(theme)).toContain('--rm-card:#ffffff')
  })
})

describe('reminderThemeCss：三条降级路径都落在变量上', () => {
  const css = reminderThemeCss(buildReminderTheme(brandOf(DARK_PRIMARY)))

  it('13 个变量齐全，且写在 :root', () => {
    expect(REMINDER_THEME_VARS).toHaveLength(13)
    for (const [, name] of REMINDER_THEME_VARS) {
      expect(css, name).toContain(`${name}:`)
    }
    expect(css.startsWith(':root{')).toBe(true)
  })

  it('① 系统 prefers-reduced-transparency → 去投影 + 不透明 hover', () => {
    const block = css.split('@media (prefers-reduced-transparency: reduce)')[1] ?? ''
    expect(block).toContain('--rm-shadow:none')
    expect(block).toContain('--rm-hover:')
  })

  it('② 应用内开关 html[data-reduce-transparency] → 同样的实底', () => {
    expect(css).toContain('html[data-reduce-transparency]{--rm-shadow:none')
  })

  it('③ forced-colors → 系统色接管（Highlight/CanvasText）', () => {
    expect(css).toContain('@media (forced-colors: active)')
    expect(css).toContain('--rm-block:Highlight')
    expect(css).toContain('--rm-block-fg:HighlightText')
    expect(css).toContain('--rm-border:CanvasText')
  })

  it('高对比：描边加深、文字压到近黑', () => {
    const block = css.split('@media (prefers-contrast: more)')[1] ?? ''
    expect(block).toContain('--rm-ink:#000000')
    expect(block).toContain('--rm-border:rgba(0,0,0,0.5)')
  })
})

describe('applyReminderTheme：属性开关语义与主窗口一致', () => {
  function stubTarget(): {
    root: { setAttribute(n: string, v: string): void; removeAttribute(n: string): void }
    style: { textContent: string | null }
    calls: string[]
    attrs: Record<string, string>
  } {
    const attrs: Record<string, string> = {}
    const calls: string[] = []
    return {
      calls,
      attrs,
      root: {
        setAttribute(n: string, v: string) {
          calls.push(`set:${n}=${v}`)
          attrs[n] = v
        },
        removeAttribute(n: string) {
          calls.push(`remove:${n}`)
          delete attrs[n]
        }
      },
      style: { textContent: null }
    }
  }

  it('reduce=true 时写入空串属性（不是 "true"）', () => {
    const t = stubTarget()
    applyReminderTheme(t, buildReminderTheme(brandOf(DARK_PRIMARY)), true)
    expect(t.attrs['data-reduce-transparency']).toBe('')
    expect(t.style.textContent).toContain('--rm-card:')
  })

  it('reduce=false 时移除属性（而不是设成 false）', () => {
    const t = stubTarget()
    applyReminderTheme(t, buildReminderTheme(brandOf(DARK_PRIMARY)), true)
    applyReminderTheme(t, buildReminderTheme(brandOf(DARK_PRIMARY)), false)
    expect(t.calls).toContain('remove:data-reduce-transparency')
    expect(t.attrs['data-reduce-transparency']).toBeUndefined()
  })
})

describe('静态守卫：reminder.ts 不再写死颜色', () => {
  const src = readFileSync(path.join(REPO_ROOT, 'src', 'reminder.ts'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')

  it('旧品牌蓝 / 地点绿 / 旧 hover 底色 / 旧浅栏底色全部消失', () => {
    for (const literal of ['#2e5aac', '#188038', '#f5f8ff', '#eef2f9', '#dde4ef', '#c6d4ee']) {
      expect(code, literal).not.toContain(literal)
    }
  })

  it('改为引用 --rm-* 变量，且每次弹出都重新同步主题', () => {
    for (const name of ['--rm-card', '--rm-block', '--rm-block-fg', '--rm-ink', '--rm-hover']) {
      expect(code, name).toContain(`var(${name})`)
    }
    expect(code).toContain('await syncTheme()')
    expect(code).toContain('uniToday(todayStr())')
    expect(code).toContain('uiGetPrefs()')
  })
})
