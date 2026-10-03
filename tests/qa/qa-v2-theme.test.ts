/**
 * QA V2 补充测试：主题系统（F21）
 * 与工程师 tests/v2-theme.test.ts 互补：normalizeTheme 逐字段隔离兜底（坏一个字段不影响其他字段）、
 * motto 50 字截断与纯空白回落、大小写敏感白名单、store 白名单 ⊇ GRADIENTS 跨模块一致性、
 * glass.css 两套毛玻璃参数静态校验（架构 v2 §2.3：仅浅/深两套）、themeimg:// URL 编码往返。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_THEME, normalizeTheme } from '../../electron/store'
import { GRADIENTS, getGradient } from '../../src/theme/gradients'
import { themeImageUrl } from '../../src/ipc'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const glassCss = fs.readFileSync(path.resolve(qaRoot, '../../src/theme/glass.css'), 'utf-8')

/** 合法基准主题（各字段均为合法值，用于逐字段注入坏值） */
const BASE = {
  bgType: 'gradient',
  gradientId: 'g3',
  customBgPath: 'C:/t/bg.png',
  customBgDark: true,
  motto: '求是',
  logoPath: 'C:/t/logo.png'
}

describe('QA-V2-theme normalizeTheme 逐字段隔离兜底', () => {
  it('bgType 非法 → 仅 bgType 回落 gradient，其余 5 字段全部保留', () => {
    const t = normalizeTheme({ ...BASE, bgType: 'video' })
    expect(t.bgType).toBe('gradient')
    expect(t.gradientId).toBe('g3')
    expect(t.customBgPath).toBe('C:/t/bg.png')
    expect(t.customBgDark).toBe(true)
    expect(t.motto).toBe('求是')
    expect(t.logoPath).toBe('C:/t/logo.png')
  })

  it('gradientId 非法/超界/大写/空串 → 回落 g1（大小写敏感），其余字段保留', () => {
    expect(normalizeTheme({ ...BASE, gradientId: 'g99' }).gradientId).toBe('g1')
    expect(normalizeTheme({ ...BASE, gradientId: 'G1' }).gradientId).toBe('g1')
    expect(normalizeTheme({ ...BASE, gradientId: '' }).gradientId).toBe('g1')
    expect(normalizeTheme({ ...BASE, gradientId: 'g99' }).motto).toBe('求是')
  })

  it('customBgDark 非布尔（字符串 "true"）→ 回落 false，路径字段保留', () => {
    const t = normalizeTheme({ ...BASE, customBgDark: 'true' })
    expect(t.customBgDark).toBe(false)
    expect(t.customBgPath).toBe('C:/t/bg.png')
  })

  it('motto 纯空白 → 回落「自强不息」；60 字 motto 截断为前 50 字', () => {
    expect(normalizeTheme({ ...BASE, motto: '   ' }).motto).toBe('自强不息')
    const t = normalizeTheme({ ...BASE, motto: '学'.repeat(60) })
    expect(t.motto).toHaveLength(50)
    expect(t.motto).toBe('学'.repeat(50))
  })

  it('路径字段纯空白或非字符串 → 回落 undefined（不保留坏值）', () => {
    expect(normalizeTheme({ ...BASE, customBgPath: '  ' }).customBgPath).toBeUndefined()
    expect(normalizeTheme({ ...BASE, customBgPath: 123 }).customBgPath).toBeUndefined()
    expect(normalizeTheme({ ...BASE, logoPath: '   ' }).logoPath).toBeUndefined()
    expect(normalizeTheme({ ...BASE, logoPath: 123 }).logoPath).toBeUndefined()
  })

  it('bgType 合法值 image 保留（image 与 gradient 二选一）', () => {
    expect(normalizeTheme({ ...BASE, bgType: 'image' }).bgType).toBe('image')
  })
})

describe('QA-V2-theme 跨模块一致性（store 白名单 ↔ gradients）', () => {
  it('normalizeTheme 白名单覆盖全部 6 个渐变 id（合法 id 不被误杀）', () => {
    for (const g of GRADIENTS) {
      expect(normalizeTheme({ gradientId: g.id }).gradientId).toBe(g.id)
    }
  })

  it('dark 标记为严格布尔，恰好 4 浅 2 深（g5/g6 深）', () => {
    for (const g of GRADIENTS) {
      expect(typeof g.dark).toBe('boolean')
    }
    expect(GRADIENTS.filter((g) => g.dark).map((g) => g.id)).toEqual(['g5', 'g6'])
    expect(GRADIENTS.filter((g) => !g.dark)).toHaveLength(4)
  })

  it('DEFAULT_THEME 与渐变 g1 一致（gradientId=g1 且非深色）', () => {
    expect(DEFAULT_THEME.gradientId).toBe('g1')
    expect(getGradient(DEFAULT_THEME.gradientId).dark).toBe(false)
  })
})

describe('QA-V2-theme glass.css 两套毛玻璃参数（静态校验，架构 v2 §2.3）', () => {
  it('glass-light 为半透明白底、glass-dark 为半透明深灰蓝底，blur 统一 14px', () => {
    const light = glassCss.match(/\.glass-light\s*\{[^}]*\}/)![0]
    const dark = glassCss.match(/\.glass-dark\s*\{[^}]*\}/)![0]
    expect(light).toContain('rgba(255, 255, 255, 0.55)')
    expect(dark).toContain('rgba(17, 24, 39, 0.55)')
    expect(light).toContain('--glass-blur: 14px')
    expect(dark).toContain('--glass-blur: 14px')
  })

  it('两套参数均定义完整 4 变量（bg / blur / border / text）', () => {
    for (const cls of ['glass-light', 'glass-dark']) {
      const block = glassCss.match(new RegExp(`\\.${cls}\\s*\\{[^}]*\\}`))![0]
      expect(block).toContain('--glass-bg:')
      expect(block).toContain('--glass-blur:')
      expect(block).toContain('--glass-border:')
      expect(block).toContain('--glass-text:')
    }
  })

  it('.glass-card 只消费 CSS 变量，不硬编码颜色（共享知识 §8.1）', () => {
    const card = glassCss.match(/\.glass-card\s*\{[^}]*\}/)![0]
    expect(card).toContain('var(--glass-bg)')
    expect(card).toContain('blur(var(--glass-blur))')
    expect(card).toContain('var(--glass-border)')
    expect(card).toContain('var(--glass-text)')
  })
})

describe('QA-V2-theme themeimg:// URL 封装（F21 图片协议）', () => {
  it('themeimg://local?path= 编码往返一致（含空格/中文/反斜杠路径）', () => {
    const p = 'C:\\Users\\测试 用户\\theme\\bg 1.png'
    const url = themeImageUrl(p)
    expect(url.startsWith('themeimg://local?path=')).toBe(true)
    const decoded = decodeURIComponent(url.replace('themeimg://local?path=', ''))
    expect(decoded).toBe(p)
  })
})
