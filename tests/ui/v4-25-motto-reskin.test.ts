/**
 * V4.25.2 院校色同步 · applyBrandTheme 注入行为（真实运行时验证）
 * ------------------------------------------------------------
 * 背景：用户实机反馈挂件的「分隔线颜色未与院校色同步」。
 *
 *   根因不在 CSS 层，而在**令牌与注入层脱节**：
 *   --grad-motto 原是 v3.css 里写死的 hex，而挂件整体早已随院校变
 *   （widget.tsx → applyBrandTheme 注入 --brand / --brand-deep / …），
 *   于是只有这条分隔线与激励语艺术字锁在中性深蓝，与挂件其余部分割裂。
 *
 * 本文件测的是**真实注入函数**，不是源码文本：
 *   ① 真实院校色 → 四个派生令牌（高光点 / 描边 / 柔光 / 光照）被正确注入；
 *   ② fallback（未定院校）→ 四个令牌被**移除**，回到 v3.css 首帧默认值；
 *   ③ 先真实院校、再 fallback → 上一个院校的派生色**不得残留**。
 *
 * ③ 是最阴的一条：若 fallback 分支只做「不写」而不 removeProperty，
 *   inline style 上的旧值会一直挂着 —— 表现为「换回默认后颜色还是不对」，
 *   且只有真实换过色的人才会遇到，纯静态审查必然漏掉。
 *
 * ⚠️ 测试环境是 node（无 DOM），故造一个最小 document 替身：
 *    applyBrandTheme 只使用 document.documentElement.style 的
 *    setProperty / removeProperty 两个方法，替身只需覆盖这两个。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { applyBrandTheme, DEFAULT_RESOLVED_BRAND } from '../../src/theme/brand'
import type { ResolvedBrand } from '../../src/types'

/** 最小 document 替身：只实现 applyBrandTheme 真正用到的两个方法 */
interface FakeStyle {
  props: Record<string, string>
  setProperty(k: string, v: string): void
  removeProperty(k: string): void
}

function installFakeDocument(): FakeStyle {
  const style: FakeStyle = {
    props: {},
    setProperty(k: string, v: string): void {
      this.props[k] = v
    },
    removeProperty(k: string): void {
      delete this.props[k]
    }
  }
  ;(globalThis as unknown as { document: unknown }).document = { documentElement: { style } }
  return style
}

/** 红色院校样例（与探针 scripts/probe-widget-motto.cjs 的注入值同源，便于交叉比对） */
const RED_BRAND: ResolvedBrand = {
  primary: '#C0392B',
  secondary: '#7B241C',
  accent: '#E85C4A',
  tint: '#FBEAE7',
  deep: '#7B241C',
  isFallback: false
}

const MOTTO_VARS = ['--motto-hl', '--motto-stroke', '--motto-glow', '--motto-hl-soft'] as const

describe('V4.25.2 院校色同步 · applyBrandTheme 注入', () => {
  let style: FakeStyle

  beforeEach(() => {
    style = installFakeDocument()
  })

  afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document
  })

  it('真实院校色：四个派生令牌被注入，且色值确由院校主色/深色派生', () => {
    applyBrandTheme(RED_BRAND)
    // 高光点 = 院校主色提亮 42%（同色相提亮，保持艺术字高光性质）
    //   #C0392B(192,57,43) 与白按 0.42 混合 → rgb(218, 140, 132) = #da8c84（rgbToHex 输出小写）
    expect(style.props['--motto-hl']).toBe('#da8c84')
    // 描边层 = 院校深色 28%
    expect(style.props['--motto-stroke']).toBe('rgba(123, 36, 28, 0.28)')
    // 柔光层 = 院校主色 18%
    expect(style.props['--motto-glow']).toBe('rgba(192, 57, 43, 0.18)')
    // 光照层 = 高光色 42%
    expect(style.props['--motto-hl-soft']).toBe('rgba(218, 140, 132, 0.42)')
  })

  it('★ fallback（未定院校）：四个令牌被移除，回到 v3.css 首帧默认值', () => {
    applyBrandTheme(DEFAULT_RESOLVED_BRAND)
    for (const v of MOTTO_VARS) {
      expect(style.props[v], `${v} 在 fallback 时应被移除而非写入`).toBeUndefined()
    }
  })

  it('★ 换回默认后不得残留上一个院校的派生色', () => {
    // 先真实院校
    applyBrandTheme(RED_BRAND)
    expect(style.props['--motto-hl']).toBe('#da8c84')
    // 再切回默认（用户改了院校设置、或院校库被清空）
    applyBrandTheme(DEFAULT_RESOLVED_BRAND)
    for (const v of MOTTO_VARS) {
      expect(style.props[v], `${v} 残留了上一个院校的派生色`).toBeUndefined()
    }
    // 品牌主变量本身也要跟着回落到兜底蓝
    expect(style.props['--brand']).toBe('#2e5aac')
  })

  it('原有品牌令牌注入不受影响（本次改动不得回归 V3 换肤）', () => {
    applyBrandTheme(RED_BRAND)
    expect(style.props['--brand']).toBe('#C0392B')
    expect(style.props['--brand-2']).toBe('#7B241C')
    expect(style.props['--brand-deep']).toBe('#7B241C')
    expect(style.props['--brand-tint']).toBe('#FBEAE7')
    expect(style.props['--brand-accent']).toBe('#E85C4A')
    // 三色规则（§5.5）
    expect(style.props['--type-course']).toBe('#C0392B')
    expect(style.props['--type-task']).toBe('#7B241C')
    // 课表格子 B/C 档派生色
    expect(style.props['--slot-b-bg']).toBe('rgba(192, 57, 43, 0.12)')
    expect(style.props['--slot-c-bg']).toBe('rgba(123, 36, 28, 0.1)')
  })
})
