/**
 * 材质预览 ↔ 主界面卡片的**一致性**护栏（2026-12-14）
 * ---------------------------------------------------------------
 * 真实缺陷（PR #17 审查发现）：
 *   1. `.mat-preview-card` 的基础样式（含 `background` + `backdrop-filter`）写在
 *      `@media (prefers-reduced-transparency: reduce)` / `html[data-reduce-transparency]` /
 *      `@media (forced-colors: active)` 三小段降级覆盖**之后**，同特异性下后出现者胜
 *      → 系统降级与高对比两条失效，主界面卡片已是实底，预览仍显示毛玻璃。
 *      （应用内开关那条因多一个 `html[...]` 前缀，特异性更高，侥幸未被压掉 —— 三条路径表现不一致。）
 *   2. 预览只写 `blur()`，主界面 `.card` 是 `blur() saturate(1.35)` → 同一档位下
 *      预览偏灰、主界面偏彩，看起来像两种材质。
 *
 * 这组断言锁死「两处声明不许漂移」：不比对行号顺序（顺序会被后续编辑破坏），
 * 而是要求预览直接并入降级选择器、滤镜值与 `.card` 逐字相同。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'

const v3CssRaw = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/v3.css'), 'utf-8')
const appleCssRaw = fs.readFileSync(path.resolve(REPO_ROOT, 'src/theme/apple.css'), 'utf-8')

/** 去掉注释：注释里出现的属性名/选择器会让「按文本抓声明」的断言假红或假绿。 */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '')
}
const v3Css = stripComments(v3CssRaw)
const appleCss = stripComments(appleCssRaw)

/** 取某个 CSS 声明块里第一条指定属性的原始值（不做语法归一，只 trim）。 */
function declOf(block: string, prop: string): string | null {
  for (const part of stripComments(block).split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    if (part.slice(0, i).trim() === prop) return part.slice(i + 1).trim()
  }
  return null
}

/** 取 `.card` 的声明块（v3.css 里唯一一条）。 */
function cardBlock(): string {
  const m = v3Css.match(/\.card\s*\{[^}]*\}/)
  expect(m).not.toBeNull()
  return m![0]
}

/** 取 `.mat-preview-card` 的**基础**声明块（含 backdrop-filter 的那一条）。 */
function previewBlock(): string {
  const all = appleCss.match(/\.mat-preview-card\s*\{[^}]*\}/g) ?? []
  const base = all.find((b) => b.includes('backdrop-filter'))
  expect(base, '未找到 .mat-preview-card 的基础声明块').toBeTruthy()
  return base!
}

describe('材质预览 · 滤镜与主界面卡片一致', () => {
  it('.mat-preview-card 的 backdrop-filter 与 .card 逐字相同（含 saturate）', () => {
    const card = declOf(cardBlock(), 'backdrop-filter')
    const prev = declOf(previewBlock(), 'backdrop-filter')
    expect(card).toBeTruthy()
    expect(prev).toBe(card)
  })

  it('带 -webkit- 前缀的那条也一致（Safari/Electron 双写不许只改一处）', () => {
    expect(declOf(previewBlock(), '-webkit-backdrop-filter')).toBe(
      declOf(cardBlock(), '-webkit-backdrop-filter'),
    )
  })

  it('预览的模糊半径读同一个 --glass-blur（在弹窗作用域内按同一定义补出）', () => {
    const m = appleCss.match(/\.mat-preview\s*\{[^}]*\}/)
    expect(m).not.toBeNull()
    expect(m![0]).toContain('--glass-blur: var(--glass-blur-user')
    expect(declOf(previewBlock(), 'backdrop-filter')).toContain('var(--glass-blur)')
  })
})

describe('材质预览 · 三条无障碍降级与主界面同一条声明', () => {
  it('三条降级规则的 :is() 列表都收进了 .mat-preview-card（共用 !important，不靠顺序）', () => {
    // 三处列表均以 `, .mat-preview-card)` 收尾
    const hits = appleCss.match(/, \.mat-preview-card\)/g) ?? []
    expect(hits.length).toBe(3)
  })

  it('不再存在「单独一段 .mat-preview-card 降级覆盖」（这正是被后置基础样式压掉的那份）', () => {
    // 只允许一条以 `.mat-preview-card {` 开头的规则：基础样式本身。
    // 降级若再单独写，会在修复后重新引入「同特异性 + 顺序依赖」的隐患。
    const ruleStarts = appleCss.match(/\.mat-preview-card\s*\{/g) ?? []
    expect(ruleStarts.length).toBe(1)
  })

  it('降级时预览与卡片同为不透明底：--card 与 Canvas 二选一，且 !important 生效', () => {
    const reduced = appleCss.match(
      /@media \(prefers-reduced-transparency: reduce\)\s*\{[^@]*?:is\([^)]*\.mat-preview-card\)\s*\{([^}]*)\}/,
    )
    expect(reduced, '减少透明效果块未同时覆盖 .mat-preview-card').not.toBeNull()
    expect(reduced![1]).toContain('background: var(--card) !important')
    expect(reduced![1]).toContain('backdrop-filter: none !important')

    const forced = appleCss.match(
      /@media \(forced-colors: active\)\s*\{[^@]*?:is\([^)]*\.mat-preview-card\)\s*\{([^}]*)\}/,
    )
    expect(forced, '高对比块未同时覆盖 .mat-preview-card').not.toBeNull()
    expect(forced![1]).toContain('background: Canvas !important')
    expect(forced![1]).toContain('backdrop-filter: none !important')

    const attr = appleCss.match(
      /html\[data-reduce-transparency\]\s+:is\([^)]*\.mat-preview-card\)\s*\{([^}]*)\}/,
    )
    expect(attr, '应用内开关块未同时覆盖 .mat-preview-card').not.toBeNull()
    expect(attr![1]).toContain('background: var(--card) !important')
  })

  it('JSX 的 data-state 不参与降级判定（只作标注，避免「看着像实底、算出来仍是玻璃」）', () => {
    expect(appleCss).not.toContain('[data-state')
  })
})
