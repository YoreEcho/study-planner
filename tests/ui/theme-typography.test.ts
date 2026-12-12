/**
 * MUI 字号刻度的行为断言（审查 P2-4：统一字号来源）
 * ------------------------------------------------------------
 * 为什么用「构造主题再读对象」而不是断言源码字符串：
 *   字号不一致的后果是**运行期**的字号漂移，而 MUI 会把传入的 fontSize 归一化成
 *   rem 字符串（14 → '14px'）。只有真正 createTheme 一次，才能确认最终生效的值，
 *   而不是确认「源码里写了什么」。
 *
 * 背景（真实缺陷）：`src/main.tsx` 的启动主题写 fontSize:13，但 App 挂载后
 * 生效的是 `createAppTheme()` —— 它只覆盖 fontFamily，fontSize 缺省时 MUI 回落 16。
 * 于是同一屏并存 13 / 16 两套基准，且 tokens.css 的正文基准是 14。
 */
import { describe, expect, it } from 'vitest'
import { APP_TYPOGRAPHY, DEFAULT_RESOLVED_BRAND, createAppTheme } from '../../src/theme/brand'

describe('MUI 字号刻度与 tokens.css 对齐', () => {
  const theme = createAppTheme(DEFAULT_RESOLVED_BRAND)

  it('APP_TYPOGRAPHY 按 --fs 刻度给值（正文 14 / 辅助 12 / 按钮 13 / 下限 11）', () => {
    expect(APP_TYPOGRAPHY.fontSize).toBe(14)
    // 变体一律写 px 字符串：MUI 会把数字按 1rem=16 的比例换算，px 才是「钉死」
    expect(APP_TYPOGRAPHY.body1.fontSize).toBe('14px')
    expect(APP_TYPOGRAPHY.body2.fontSize).toBe('12px')
    expect(APP_TYPOGRAPHY.button.fontSize).toBe('13px')
    expect(APP_TYPOGRAPHY.caption.fontSize).toBe('11px')
  })

  it('createAppTheme 真的把刻度吃进主题（不是只在常量里躺着）', () => {
    expect(theme.typography.fontSize).toBe(14)
    expect(theme.typography.body1.fontSize).toBe('14px')
    expect(theme.typography.body2.fontSize).toBe('12px')
    expect(theme.typography.button.fontSize).toBe('13px')
    expect(theme.typography.caption.fontSize).toBe('11px')
  })

  it('品牌色变化不影响字号（换肤不得改变排版刻度）', () => {
    const tsinghua = createAppTheme({
      primary: '#660874',
      secondary: '#3A0644',
      accent: '#D93379',
      tint: '#F3E6F7',
      deep: '#3A0644',
      isFallback: false
    })
    expect(tsinghua.typography.fontSize).toBe(theme.typography.fontSize)
    expect(tsinghua.typography.body1.fontSize).toBe(theme.typography.body1.fontSize)
    expect(tsinghua.typography.caption.fontSize).toBe(theme.typography.caption.fontSize)
  })
})
