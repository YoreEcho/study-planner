/**
 * 功能层玻璃强度与「卡片与背景」滑块同源（回归守卫）
 * ============================================================
 * 缺陷（2026-12-13 真实 Chromium 采样发现，chrome-verify.cjs 报告 report.json）：
 *   `.MuiDialog-paper` 与 `.action-bar` 读的是 apple.css `:root` 里写死的
 *   `--lg-fill(-strong)` / `--lg-blur(-strong)` 字面量，于是拖动「卡片不透明度 /
 *   毛玻璃强度」时只有卡片变，弹窗与操作条纹丝不动 —— 设置页承诺的效果没兑现。
 *
 * 修复：四个变量改为由 `--glass-bg-rgb` / `--glass-bg-alpha` / `--glass-blur-user`
 * 派生，保持「弹窗 > 工具栏 > 卡片」的层级比例（0.86 : 0.72、28 : 24 : 14）。
 *
 * ⚠️ 这里只护「接线」：派生表达式存在、层级比例正确、弹窗在 portal 下能解析 rgb。
 *    实际渲染后的 rgba/blur 数值由真实 Chromium 采样复核，见 PR 说明。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../paths'

const appleCss = readFileSync(path.join(REPO_ROOT, 'src', 'theme', 'apple.css'), 'utf8')
const glassCss = readFileSync(path.join(REPO_ROOT, 'src', 'theme', 'glass.css'), 'utf8')

/** 取 apple.css 里包含 `--lg-fill` 的那段 `:root { … }`（Liquid Glass 变量表，非首个 tokens 块） */
function lgVarBlock(): string {
  const anchor = appleCss.indexOf('--lg-fill:')
  expect(anchor, 'apple.css 必须保留 --lg-fill 变量').toBeGreaterThanOrEqual(0)
  const start = appleCss.lastIndexOf(':root {', anchor)
  expect(start, '--lg-fill 必须写在 :root 里').toBeGreaterThanOrEqual(0)
  const end = appleCss.indexOf('}', anchor)
  return appleCss.slice(start, end)
}

describe(':root 的 --lg-* 必须由玻璃变量派生', () => {
  const block = lgVarBlock()

  it('--lg-fill 读 --glass-bg-alpha 基准并乘 0.84（工具栏档）', () => {
    expect(block).toMatch(/--lg-fill:\s*rgba\(var\(--glass-bg-rgb[^;]*var\(--glass-bg-alpha[^;]*0\.84/)
  })

  it('--lg-fill-strong 读 --glass-bg-alpha 本身（弹窗档 = 卡片基准）', () => {
    expect(block).toMatch(/--lg-fill-strong:\s*rgba\(var\(--glass-bg-rgb[^;]*var\(--glass-bg-alpha[^;]*\)\s*\)/)
  })

  it('--lg-blur 乘 1.71、--lg-blur-strong 乘 2（24/14 与 28/14 的近似）', () => {
    expect(block).toMatch(/--lg-blur:\s*calc\(var\(--glass-blur-user[^;]*1\.71/)
    expect(block).toMatch(/--lg-blur-strong:\s*calc\(var\(--glass-blur-user[^;]*2\)/)
  })

  it('不再残留写死的 0.72 / 0.86 / 24px / 28px 字面量', () => {
    expect(block).not.toMatch(/--lg-fill:\s*rgba\(255,\s*255,\s*255,\s*0\.72\)/)
    expect(block).not.toMatch(/--lg-fill-strong:\s*rgba\(255,\s*255,\s*255,\s*0\.86\)/)
    expect(block).not.toMatch(/--lg-blur:\s*24px/)
    expect(block).not.toMatch(/--lg-blur-strong:\s*28px/)
  })
})

describe('portal 场景的 rgb 兜底', () => {
  it('glass.css 把 --glass-bg-rgb 兜底写在 :root（否则 body 下的弹窗解析不出颜色）', () => {
    expect(glassCss).toMatch(/:root\s*\{\s*--glass-bg-rgb:\s*255,\s*255,\s*255;\s*\}/)
  })

  it('派生表达式都带 rgb 兜底值，缺变量时退回浅色而不是透明', () => {
    const block = lgVarBlock()
    expect(block).toContain('var(--glass-bg-rgb, 255, 255, 255)')
    expect(block).toContain('var(--glass-blur-user, 14px)')
  })
})
