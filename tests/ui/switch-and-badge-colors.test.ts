/**
 * V6.2 深色主题两处配色回归（2026-12-23 用户实机反馈）：
 *   ① 设置页开关「无论开关都是黑的」——MUI v9 把 .MuiSwitch-track 移出
 *      .MuiSwitch-switchBase，作为兄弟节点渲染；旧的后代选择器
 *      .MuiSwitch-switchBase.Mui-checked .MuiSwitch-track 永不命中，
 *      开/关两态轨道同为灰色。改为相邻兄弟选择器 + .MuiSwitch-track。
 *   ② 主界面「软科第 N · 前 X%」实心徽章显示辅助红（浙大创新红提亮 #dc7478）
 *      而非院校主蓝：tone=solid 改用 --brand，深色字色改用 --dm-on-accent。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'
import { contrastRatio } from '../../src/lib/brand'

const read = (rel: string): string =>
  fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')
const apple = read('src/theme/apple.css')
const modes = read('src/theme/modes.css')
const v3 = read('src/theme/v3.css')

describe('V6.2 设置页开关两态可区分（MUI v9 DOM 结构）', () => {
  it('浅色与深色选中态都用相邻兄弟选择器命中 .MuiSwitch-track', () => {
    expect(apple).toMatch(
      /\.MuiSwitch-switchBase\.Mui-checked \+ \.MuiSwitch-track\s*\{\s*background:\s*var\(--brand\);/
    )
    expect(modes).toMatch(
      /html\[data-theme="dark"\] \.settings-dialog \.MuiSwitch-sizeSmall \.MuiSwitch-switchBase\.Mui-checked \+ \.MuiSwitch-track\s*\{\s*background:\s*var\(--brand\);/
    )
  })

  it('不再残留永不命中的后代选择器 .Mui-checked .MuiSwitch-track', () => {
    const selectorLines = (src: string) =>
      src.split('\n').filter((l) => /^\s*(\.|html\[)/.test(l))
    expect(selectorLines(apple).join('\n')).not.toMatch(/\.Mui-checked\s+\.MuiSwitch-track/)
    expect(selectorLines(modes).join('\n')).not.toMatch(/\.Mui-checked\s+\.MuiSwitch-track/)
  })
})

describe('V6.2 设置页开关不再露出 MUI 悬停/水波底（实测「暗角」）', () => {
  const switchBlock = (selector: string): string => {
    const start = apple.indexOf(selector)
    expect(start).toBeGreaterThanOrEqual(0)
    const end = apple.indexOf('}', start)
    return apple.slice(start, end + 1)
  }

  it('switchBase 去掉 Material 悬停/按压底色并隐藏水波', () => {
    const base = switchBlock('.settings-dialog .MuiSwitch-sizeSmall .MuiSwitch-switchBase {')
    expect(base).toMatch(/background-color:\s*transparent !important;/)
    expect(apple).toMatch(
      /\.settings-dialog \.MuiSwitch-sizeSmall \.MuiTouchRipple-root\s*\{\s*display:\s*none !important;\s*\}/
    )
  })

  it('选中态只移动 thumb，不整体平移 switchBase（避免悬停底越过轨道右缘 16px）', () => {
    expect(apple).toMatch(
      /\.settings-dialog \.MuiSwitch-sizeSmall \.MuiSwitch-switchBase\.Mui-checked\s*\{\s*transform:\s*none;\s*\}/
    )
    expect(apple).not.toMatch(
      /\.MuiSwitch-switchBase\.Mui-checked\s*\{\s*transform:\s*translateX(?:\(16px\)|16px);/
    )
    expect(apple).toMatch(
      /\.MuiSwitch-switchBase\.Mui-checked \.MuiSwitch-thumb\s*\{\s*margin-left:\s*18px;\s*\}/
    )
    expect(apple).toMatch(
      /\.MuiSwitch-switchBase\.Mui-checked:active \.MuiSwitch-thumb\s*\{\s*margin-left:\s*14px;\s*\}/
    )
  })
})

describe('V6.2 实心徽章跟随院校主色', () => {
  it('.badge.solid 与 .badge[data-tone="solid"] 均用 --brand 而非 --brand-accent', () => {
    expect(v3).toMatch(/\.badge\.solid\s*\{\s*background:\s*var\(--brand\);\s*color:\s*#fff;\s*\}/)
    expect(v3).toMatch(/\.badge\[data-tone="solid"\]\s*\{\s*background:\s*var\(--brand\);\s*color:\s*#fff;\s*\}/)
    expect(v3).not.toMatch(/\.badge(\[data-tone="solid"\])?\s*\{\s*background:\s*var\(--brand-accent\)/)
  })

  it('深色实心徽章文字用 --dm-on-accent（对应 --brand 的对比色）', () => {
    expect(modes).toMatch(
      /html\[data-theme="dark"\] \.badge\.solid,\s*\nhtml\[data-theme="dark"\] \.badge\[data-tone="solid"\] \{ color: var\(--dm-on-accent, #081018\); \}/
    )
    // 浙大深色调色板：蓝 #5C94D6 底 + 深墨 #081018 字，对比度应 ≥ 4.5:1
    expect(contrastRatio('#5C94D6', '#081018')).toBeGreaterThanOrEqual(4.5)
  })
})
