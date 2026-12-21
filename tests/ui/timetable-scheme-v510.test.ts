/**
 * V5.10 深浅课表统一「方案 A」+ 右栏倒计日铺满（用户 2026-12-21 反馈）。
 *
 * 浅色基础令牌与外观规则落在 v3.css 的 V5.10 段；深色由 modes.css 的 V5.9 段
 * （加载顺序在 v3.css 之后且选择器带 html[data-theme="dark"]）覆盖同名 --tt-* 变量。
 * 这里的对比度数值取自两套令牌的最终实际色，作为真实 Electron 探针的静态护栏。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'
import { contrastRatio } from '../../src/lib/brand'

const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')
const v3 = read('src/theme/v3.css')
const modes = read('src/theme/modes.css')
const app = read('src/App.tsx')
const start = v3.indexOf('V5.10 深浅统一')
const end = v3.indexOf('.rail-strip', start)
const scheme = v3.slice(start, end)
const token = (name: string): string => {
  const m = scheme.match(new RegExp(`${name}:\\s*([^;]+);`))
  expect(m, `v3.css V5.10 段应声明 ${name}`).not.toBeNull()
  return m![1]!.trim()
}

describe('课表 V5.10 浅色方案 A（纸感中性 + 品牌色点睛）', () => {
  it('V5.10 区块存在且位于 .rail-strip / .fc-wrap 之前（不破坏既有源码切片护栏）', () => {
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(v3.indexOf('.fc-wrap')).toBeGreaterThan(end)
  })

  it('基础令牌是中性纸灰 / 墨灰，不再按课程类型染紫粉蓝底', () => {
    expect(token('--tt-cell')).toBe('#F7F7F5')
    expect(token('--tt-head')).toBe('#ECECEA')
    expect(token('--tt-time')).toBe('#F0F0EE')
    expect(token('--tt-slot')).toBe('#FEFEFC')
    expect(token('--tt-name')).toBe('#171B24')
    expect(token('--tt-meta')).toBe('#3F4654')
    const slotRule = scheme.match(/\.tt-wrap \.tt-grid \.slot\s*\{[^}]*\}/)?.[0] ?? ''
    expect(slotRule).toContain('background: var(--tt-slot)')
    expect(slotRule).toContain('border-left: 3px solid var(--brand)')
    expect(scheme).toMatch(
      /\.tt-wrap \.tt-grid \.slot\.a,\s*\.tt-wrap \.tt-grid \.slot\.b,\s*\.tt-wrap \.tt-grid \.slot\.c\s*\{[^}]*background:\s*var\(--tt-slot\)[^}]*border-left-color:\s*var\(--brand\)/
    )
  })

  it('周次/教师/地点全部中性墨灰，旧的 --warn-fg 周次规则被更具体选择器覆盖', () => {
    expect(scheme).toMatch(/\.tt-wrap \.tt-grid \.slot \.s-wkt \.wk\s*\{[^}]*color:\s*var\(--tt-meta\)/)
    expect(scheme).toMatch(/\.tt-wrap \.tt-grid \.slot \.s-wkt \.tc\s*\{[^}]*color:\s*var\(--tt-teacher\)/)
    expect(scheme).toMatch(/\.tt-wrap \.tt-grid \.slot \.s-loc\s*\{[^}]*color:\s*var\(--tt-loc\)/)
    expect(scheme).not.toContain('--warn-fg')
    // 旧低对比规则（.tt-grid .slot .s-wkt .wk { color: var(--warn-fg) }）仍在文件里作为历史回退，
    // 但层级更低；若 V5.10 段被误删，此断言与真实探针都会红。
    expect(v3).toMatch(/\.tt-grid \.slot \.s-wkt \.wk\s*\{[^}]*color:\s*var\(--warn-fg\)/)
  })

  it('今天列：表头品牌轻染 16% + 2px 下划条 + 白底深字胶囊，整列淡染 5%', () => {
    expect(token('--tt-today-head')).toBe('color-mix(in srgb, var(--brand) 16%, #ECECEA)')
    expect(token('--tt-today-cell')).toBe('color-mix(in srgb, var(--brand) 5%, #F7F7F5)')
    expect(scheme).toContain('.tt-wrap .tt-head-cell.today::after')
    expect(scheme).toMatch(/height:\s*2px;\s*background:\s*var\(--brand\)/)
    expect(scheme).toContain('background: var(--tt-today-head);')
    expect(scheme).toContain('background: var(--tt-today-cell);')
  })

  it('浅色令牌在对应底色上的对比度均过 AA（正文 ≥ 4.5:1，课程名 ≥ 7:1）', () => {
    expect(contrastRatio(token('--tt-name'), token('--tt-slot'))).toBeGreaterThanOrEqual(7)
    expect(contrastRatio(token('--tt-meta'), token('--tt-slot'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-teacher'), token('--tt-slot'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-loc'), token('--tt-slot'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-head-text'), token('--tt-head'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-date'), token('--tt-head'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-time-title'), token('--tt-time'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-time-sub'), token('--tt-time'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-off-name'), token('--tt-off'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-off-meta'), token('--tt-off'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-today-text'), '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(token('--tt-today-date'), '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
  })

  it('深色仍由 modes.css 的 V5.9 段覆盖同名令牌，两套主题共用同一组外观选择器', () => {
    expect(modes).toMatch(/html\[data-theme="dark"\] \.tt-wrap\s*\{[^}]*--tt-slot:\s*#252832/)
    expect(modes).toMatch(/html\[data-theme="dark"\] \.tt-wrap\s*\{[^}]*--tt-name:\s*#F4F5F9/)
    expect(modes).toMatch(/html\[data-theme="dark"\] \.tt-wrap\s*\{[^}]*--tt-today-head:\s*color-mix\(in srgb, var\(--brand\) 24%, #20232B\)/)
    expect(DARK_TOKEN('--tt-name')).toBe('#F4F5F9')
    expect(DARK_TOKEN('--tt-slot')).toBe('#252832')
  })

  it('图例只显示一条中性「课程（统一中性卡）」，隐藏旧三类图例', () => {
    expect(scheme).toContain('.tt-zoom-dialog .tt-zoom-legend .lg:not(.lg-all) { display: none; }')
    expect(scheme).toContain('.tt-zoom-dialog .tt-zoom-legend .lg-all { display: inline-flex; }')
    expect(scheme).toContain('.tt-zoom-dialog .tt-zoom-legend i.all { background: var(--brand); }')
  })

  it('放大浮层行高按内容撑开（修复 66px 行把课程卡底部文字裁切），超出由浮层滚动', () => {
    expect(scheme).toContain('.tt-zoom-dialog .tt-wrap .tt-zoom-grid { flex: 1 0 auto; }')
    expect(scheme).toContain('.tt-zoom-dialog .tt-wrap .tt-zoom-grid .slot-stack { flex: 0 0 auto; }')
  })
})

function DARK_TOKEN(name: string): string {
  const block = modes.slice(modes.indexOf('html[data-theme="dark"] .tt-wrap'))
  const m = block.match(new RegExp(`${name}:\\s*([^;]+);`))
  return m?.[1]?.trim() ?? ''
}

describe('V5.10 右栏倒计日铺满剩余高度（不露背景空白）', () => {
  it('App：rail 态 flex 1 1 0 铺满、非 rail 态保持内容自适应，正文可滚动', () => {
    expect(app).toContain("flex: railMode ? '1 1 0' : '0 1 auto'")
    const card = app.match(/<Box\s+className="card"\s+sx=\{\{[^}]*railMode \? '1 1 0' : '0 1 auto'[\s\S]*?⏳/)
    expect(card).not.toBeNull()
    const cdBody = app.match(/<Box\s+className="card-bd scroll cd-body"\s+sx=\{\{\s*flex: '1 1 auto', minHeight: 0, overflow: 'auto'\s*\}\}\s*>\s*<CountdownSection/)
    expect(cdBody).not.toBeNull()
  })

  it('CSS：外卡铺满、内部小卡统一固定紧凑高度（默认 116px / rail 80px），管理入口吸底', () => {
    const cdWrap = v3.match(/\.cd-wrap\s*\{[^}]*\}/)?.[0] ?? ''
    expect(cdWrap).toContain('display: grid')
    expect(cdWrap).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))')
    expect(cdWrap).toContain('grid-auto-rows: 116px')
    expect(cdWrap).toContain('flex: 0 0 auto')
    expect(cdWrap).toContain('align-content: start')
    expect(cdWrap).not.toMatch(/grid-auto-rows:\s*[^;]*1fr/) // 行高不得再被 1fr 拉伸
    expect(v3).toMatch(/\.col-right\.rail \.cd-wrap\s*\{[^}]*grid-auto-rows:\s*80px/)
    expect(v3).not.toMatch(/\.col-right\.rail \.cd-wrap\s*\{[^}]*1fr\)/)
    expect(v3).toMatch(/\.col-right\.rail \.cd-wrap\s*\{[^}]*gap:\s*6px/)
    expect(v3).toMatch(/\.col-right\.rail \.cd-card-title\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(v3).toMatch(/\.col-right\.rail \.cd-card\s*\{[^}]*padding:\s*7px 10px 6px/)
    expect(v3).toMatch(/\.col-right\.rail \.cd-card-n\.is-today\s*\{[^}]*font-size:\s*calc\(var\(--fs-2xl\) \* 0\.86\)/)
    // 管理入口吸在外卡底部（条目少时多余空间留在外层玻璃卡内，而非拉伸小卡）
    const viewAll = v3.match(/\.cd-view-all\s*\{[^}]*\}/)?.[0] ?? ''
    expect(viewAll).toContain('margin-top: auto')
  })
})
