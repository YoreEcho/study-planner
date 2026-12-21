/**
 * V5.5 浅色对比回归（来自 deep-light 审计的真实命中，排除图片/渐变背景误报）。
 * 回归点：
 *  - --warn-fg 原 #B9770E 在灰底 #EBEBED 上仅 3.09:1，白底 3.68:1，警告徽章 3.4:1；
 *  - 浅色课表周次裸色 #C87A12 在 pastel 课程格上仅 2.83–2.99:1；
 *  - 表头日期/时间列文字 --muted 在叠加后的 #D0D0D3 上仅 3.31:1；
 *  - 今日日程高亮行（品牌 tint 底）的次级文字 --muted 在蓝/紫 tint 上约 4.2:1；
 *  - 院校库「缺少图片」提示裸色 #a3702a 仅 3.84:1；
 *  - 图源 credit 0.92 白字约 4.14:1，底色加实到 0.64/0.72 并改纯白。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'
import { contrastRatio } from '../../src/lib/brand'

const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')
const v3 = read('src/theme/v3.css')
const apple = read('src/theme/apple.css')

describe('浅色警告/课表/次级文字对比度', () => {
  it('--warn-fg 从 #B9770E 加深为 #965600，并在已知浅色底上均达 4.5:1', () => {
    expect(v3).toMatch(/--warn-fg:\s*#965600;/i)
    const lightBgs = [
      '#ffffff', '#ebebed', '#fef5e7', '#fbefe3', '#f7f2ec',
      '#e8eaf0', '#f3e8f8', '#fdeaf2', '#edf2fa'
    ]
    for (const bg of lightBgs) {
      expect(contrastRatio('#965600', bg), `warn on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
    // 原值在这些底上不达 AA，防止回退
    expect(contrastRatio('#B9770E', '#ffffff')).toBeLessThan(4.5)
    expect(contrastRatio('#B9770E', '#ebebed')).toBeLessThan(4.5)
  })

  it('警告徽章与缺图提示改用 --warn-fg，不再裸写旧色', () => {
    expect(v3).toMatch(/\.badge\.warn\s*\{[^}]*color:\s*var\(--warn-fg\)/)
    expect(apple).toMatch(/\.settings-dialog #page-lib \.uni-missing\s*\{[^}]*color:\s*var\(--warn-fg\)/)
    expect(v3).not.toContain('#C87A12')
  })

  it('课表表头日期与时间列走 V5.10 中性令牌（--tt-date / --tt-time-sub）', () => {
    expect(v3).toMatch(/\.tt-wrap \.tt-head-cell \.dt\s*\{[^}]*color:\s*var\(--tt-date\)/)
    expect(v3).toMatch(/\.tt-wrap \.tt-time-cell \.pt\s*\{[^}]*color:\s*var\(--tt-time-sub\)/)
    // 原 --muted 在 #D0D0D3 上仅 3.31:1；--ink-2 为 7.1:1
    expect(contrastRatio('#6e6e73', '#d0d0d3')).toBeLessThan(4.5)
    expect(contrastRatio('#3c3c43', '#d0d0d3')).toBeGreaterThanOrEqual(4.5)
    // V5.10 实际值：日期 #474E5C on #ECECEA、时间 #4B5261 on #F0F0EE 均过 AA
    expect(contrastRatio('#474E5C', '#ECECEA')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#4B5261', '#F0F0EE')).toBeGreaterThanOrEqual(4.5)
  })

  it('今日日程 tint 高亮行的次级文字改为 --ink-2，侧栏次级标签与计数同步加深', () => {
    expect(v3).toMatch(/\.sched-row\.now \.sched-title \.sub,[\s\S]*?\.sched-row\.hl \.sched-ops\s*\{[^}]*color:\s*var\(--ink-2\)/)
    expect(apple).toMatch(/\.settings-dialog \.set-nav \.grp,[\s\S]*?\.nav-item:not\(\.active\) \.cnt\s*\{[^}]*color:\s*var\(--ink-2\)/)
    expect(apple).toMatch(/\.settings-dialog \.set-nav \.nav-foot\s*\{[^}]*color:\s*var\(--ink-2\)/)
    expect(v3).toMatch(/\.rs-chev\s*\{[^}]*color:\s*var\(--ink-2\)/)
  })

  it('图源 credit 加深底色并改用纯白，避免 0.92 透明度落在浅图上不足', () => {
    expect(v3).toMatch(/\.credit\s*\{[^}]*background:\s*rgba\(20, 10, 26, 0\.64\)/)
    expect(v3).toMatch(/\.credit\s*\{[^}]*color:\s*#fff/)
    expect(v3).toMatch(/\.credit\.dark\s*\{[^}]*background:\s*rgba\(31, 36, 48, 0\.72\)/)
  })
})
