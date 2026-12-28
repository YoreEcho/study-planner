/**
 * 弹性动效（学习 DawnUI 07·26 Elastic Tabs / 07·30 Elastic Switch）回归：
 *   ① src/lib/spring.ts 的二阶弹簧积分、双边缘拉伸与越界阻尼；
 *   ② SegmentedControl 的 .seg-pill 弹性高亮与 失焦吸附；
 *   ③ tokens.css / v3.css 的弹簧曲线与徽章错峰入场。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'
import {
  ElasticHighlight,
  SPRING_LEAD,
  SPRING_SNAP,
  SPRING_TRAIL,
  Spring,
  rubber
} from '../../src/lib/spring'

const read = (rel: string): string =>
  fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')

describe('弹性动画内核', () => {
  it('Spring 在合理步数内收敛到目标，且不产生 NaN', () => {
    const s = new Spring(0, SPRING_SNAP)
    s.set(100)
    for (let i = 0; i < 200; i++) s.step(0.016)
    expect(Number.isFinite(s.x)).toBe(true)
    expect(s.x).toBeCloseTo(100, 1)
    expect(s.rest).toBe(true)
  })

  it('大 dt 拆成 ≤4ms 子步，与细分帧结果基本一致（掉帧不发散）', () => {
    const a = new Spring(0, SPRING_LEAD)
    const b = new Spring(0, SPRING_LEAD)
    a.set(80)
    b.set(80)
    a.step(0.04)
    for (let i = 0; i < 4; i++) b.step(0.01)
    // 子步时长分别 4ms 与 3.33ms（均 ≤4ms），半隐式欧拉有微小数值差但不发散
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.5)
    expect(Math.abs(a.v - b.v)).toBeLessThan(4)
  })

  it('双边缘高亮向右切换时前沿先到、后沿随后，宽度先拉伸再收拢', () => {
    const h = new ElasticHighlight(0, 50)
    h.setTarget(100, 150)
    let maxWidth = 50
    for (let i = 0; i < 6; i++) {
      maxWidth = Math.max(maxWidth, h.step(0.016).width)
    }
    expect(maxWidth).toBeGreaterThan(50)
    for (let i = 0; i < 200; i++) h.step(0.016)
    const end = h.step(0.016)
    expect(end.left).toBeCloseTo(100, 1)
    expect(end.width).toBeCloseTo(50, 1)
    expect(end.settled).toBe(true)
  })

  it('snap 直接就位（失焦路径）', () => {
    const h = new ElasticHighlight(0, 50)
    expect(h.snap(100, 150)).toEqual({ left: 100, width: 50, settled: true })
  })

  it('rubber 在端点内恒等、端点外渐进衰减', () => {
    expect(rubber(5, 0, 10)).toBe(5)
    expect(rubber(-10, 0, 10)).toBeLessThan(0)
    expect(rubber(-100, 0, 10)).toBeGreaterThan(-100)
    expect(rubber(-100, 0, 10)).toBeGreaterThan(rubber(-1000, 0, 10))
    expect(SPRING_LEAD.k).toBeGreaterThan(SPRING_TRAIL.k)
  })
})

describe('分段控件弹性高亮与徽章入场 CSS 落地', () => {
  const seg = read('src/components/v3/SegmentedControl.tsx')
  const v3 = read('src/theme/v3.css')
  const tokens = read('src/theme/tokens.css')
  const hero = read('src/components/v3/UniversityHeroCard.tsx')
  const apple = read('src/theme/apple.css')
  const wheel = read('src/theme/wheel-picker.css')
  const modes = read('src/theme/modes.css')
  const frontier = read('src/components/v3/FrontierCard.tsx')
  const hook = read('src/lib/useElasticHighlight.ts')

  it('SegmentedControl 使用双边缘弹簧与 .seg-pill，并保留 roving tabindex', () => {
    expect(seg).toMatch(/useElasticHighlight<HTMLDivElement>/)
    expect(hook).toMatch(/import \{ ElasticHighlight \} from '\.\/spring'/)
    expect(seg).toMatch(/className="seg-pill"/)
    expect(hook).not.toContain('prefers-reduced-motion')
    expect(hook).toContain('!document.hasFocus()')
    expect(hook).toMatch(/document\.hidden/)
    expect(seg).toMatch(/tabIndex=\{active \? 0 : -1\}/)
  })

  it('CSS 动效令牌不受系统动画开关影响', () => {
    expect(tokens).toMatch(/--ease-spring:\s*cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/)
    expect(v3).toMatch(/\.seg\s*\{[^}]*position:\s*relative/)
    expect(v3).toMatch(/\.seg-pill\s*\{/)
    expect(v3).toMatch(/@keyframes badge-spring-in/)
    for (const css of [v3, tokens, apple, wheel]) expect(css).not.toContain('prefers-reduced-motion')
    expect(hero).toMatch(/'--i':\s*i/)
  })

  it('设置页开关、弹窗与优势学科也消费弹性曲线', () => {
    expect(apple).toMatch(/\.MuiSwitch-switchBase\s*\{[^}]*transition:\s*transform 260ms var\(--ease-spring/)
    expect(apple).toMatch(/\.MuiSwitch-switchBase:active \.MuiSwitch-thumb\s*\{\s*width:\s*28px;/)
    expect(wheel).toMatch(/animation:\s*wheel-dialog-in 0\.24s var\(--ease-spring/)
    expect(v3).toMatch(/@keyframes chip-spring-in/)
    expect(v3).toMatch(/\.hero-strengths \.chip\s*\{[^}]*animation-delay:\s*calc\(var\(--i, 0\) \* 35ms\)/)
  })

  it('深色主题的分段高亮由 --seg-pill-bg 驱动，选中项不再画静态白底（避免白底白字）', () => {
    expect(v3).toMatch(/\.seg-pill\s*\{[^}]*background:\s*var\(--seg-pill-bg, #fff\)/)
    expect(modes).toMatch(/--seg-pill-bg:\s*rgba\(255, 255, 255, 0\.14\)/)
    expect(apple).not.toMatch(/\.seg > span\.on\s*\{[^}]*background:\s*#ffffff/)
    expect(apple).not.toMatch(/\.seg > span\.on\s*\{[^}]*box-shadow:/)
    expect(modes).not.toMatch(/html\[data-theme="dark"\] \.seg > span\.on\s*\{[^}]*background:/)
  })

  it('读屏兜底文本不占分段控件宽度，标题字数切换不推挤控件且留有间距', () => {
    expect(v3).toMatch(/\.seg > span\.sr-only\s*\{[^}]*position:\s*absolute/)
    expect(v3).toMatch(/\.seg > span\.sr-only\s*\{[^}]*padding:\s*0/)
    expect(v3).toMatch(/\.card\.sched \.card-hd h3\s*\{[^}]*min-width:\s*4\.25em/)
    expect(v3).toMatch(/\.card-hd \.seg\s*\{[^}]*margin-left:\s*var\(--sp-2\)/)
  })

  it('前沿卡按钮版分段也复用双边缘弹性高亮，不画静态选中底', () => {
    expect(hook).toMatch(/export function useElasticHighlight/)
    expect(frontier).toMatch(/useElasticHighlight<HTMLDivElement>/)
    expect(frontier).toMatch(/className="seg-pill"/)
    expect(v3).toMatch(/\.fr-seg > button\s*\{[^}]*position:\s*relative/)
    expect(v3).toMatch(/\.fr-seg > button\.on\s*\{[^}]*background:\s*transparent/)
  })
})
