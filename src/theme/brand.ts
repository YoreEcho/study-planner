/**
 * 换肤注入（V3 §2.2 / T03）
 * 双通道：① CSS 变量（覆盖 90% 视觉）  ② MUI 动态主题
 *
 * 铁律：组件层禁止硬编码品牌色，一律消费 resolveBrand 产出的 ResolvedBrand。
 * 唯一允许硬编码的颜色是本文件用到的 FALLBACK_BRAND（中性兜底蓝 #2e5aac）
 * 与语义警告色 WARN_COLOR（#E0852B，考试类不随换肤）。
 */
import { createTheme, type Theme } from '@mui/material/styles'
import type { ResolvedBrand } from '../types'
import { FALLBACK_BRAND, hexToRgba, mixHex } from '../lib/brand'
import type { ResolvedTheme } from '../lib/themeMode'
import {
  DARK_INK,
  DARK_INK_2,
  DARK_WARN_COLOR,
  deriveDarkPalette
} from './darkPalette'

/** 警告色（考试类，不随换肤，保证警示语义） */
export const WARN_COLOR = '#E0852B'

/** 首帧兜底品牌（与 v3.css :root 默认值一致，避免 JS 注入前空白；中性兜底蓝系） */
export const DEFAULT_RESOLVED_BRAND: ResolvedBrand = {
  primary: FALLBACK_BRAND,
  secondary: '#19315F',
  accent: '#19315F',
  tint: '#E8EEF9',
  deep: '#19315F',
  isFallback: true
}

/**
 * MUI 字号刻度的**唯一来源**（审查 P2-4）
 *
 * 背景：`src/main.tsx` 的启动主题写 fontSize:13（那是 --fs-base「紧凑表格单元」的尺寸），
 * 而 App 挂载后真正生效的是 `createAppTheme()` —— 它只覆盖了 fontFamily，没给 fontSize，
 * 于是 MUI 回落到默认 16px。结果同一屏里存在 13 / 16 两套基准，而 tokens.css 的正文本体
 * 是 --fs-md 14px。两处主题各自为政，改哪一处都可能只改到「首帧」或「运行期」之一。
 *
 * 现在把刻度集中在这里，`createAppTheme()` 与 `src/main.tsx` 的启动主题都引用它：
 *   body1   = 14px  （--fs-md 正文基准）
 *   body2   = 12px  （--fs-sm 辅助说明）
 *   button  = 13px  （--fs-base，MUI 默认 0.875rem 会随 fontSize 漂移，这里钉死）
 *   caption = 11px  （--fs-micro 下限）
 */
export const APP_TYPOGRAPHY = {
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  fontSize: 14,
  body1: { fontSize: '14px' },
  body2: { fontSize: '12px' },
  button: { fontSize: '13px' },
  caption: { fontSize: '11px' }
} as const

/**
 * 把院校品牌色注入到 document.documentElement 的 CSS 变量。
 * 设置的变量：4 品牌 + 1 点缀 + 3 类型色 + 2 组课表格子派生色。
 *
 * --brand-2 与 --brand-accent 的分工：
 *   --brand-2      = 大面积第二色（渐变伙伴），撞色院校此处为同源深色
 *   --brand-accent = 官方辅助色原值，仅用于小面积点缀
 */
export function applyBrandTheme(brand: ResolvedBrand, mode: ResolvedTheme = 'light'): void {
  const root = document.documentElement
  const dark = mode === 'dark'

  // —— V5.5 方案 A：深色自适应 ——
  // 深色不再是“黑底 + 整片学校色”，而是中性深石墨被主色轻染；院校色只作强调。
  // 浅色路径（下方）逐字保留原有派生规则，不随深色改动。
  if (dark) {
    const p = deriveDarkPalette(brand)
    root.style.setProperty('--dm-bg', p.bg)
    root.style.setProperty('--dm-surface', p.surface)
    root.style.setProperty('--dm-raised', p.raised)
    root.style.setProperty('--dm-inset', p.inset)
    root.style.setProperty('--dm-titlebar', p.titlebar)
    root.style.setProperty('--dm-deep', p.deep)
    root.style.setProperty('--dm-glass-rgb', p.glassRgb)
    root.style.setProperty('--dm-glass-strong-rgb', p.glassStrongRgb)
    root.style.setProperty('--dm-line', p.line)
    root.style.setProperty('--dm-line-soft', p.lineSoft)
    root.style.setProperty('--dm-line-inset', p.lineInset)
    root.style.setProperty('--dm-line-strong', p.lineStrong)
    root.style.setProperty('--dm-hover', p.hover)
    root.style.setProperty('--dm-on-accent', p.onAccent)
    root.style.setProperty('--dm-on-accent-2', p.onAccent2)
    root.style.setProperty('--dm-on-accent-alt', p.onAccentAlt)

    root.style.setProperty('--brand', p.accent)
    root.style.setProperty('--brand-2', p.accent2)
    root.style.setProperty('--brand-accent', p.accentAlt)
    root.style.setProperty('--brand-tint', p.tint)
    root.style.setProperty('--brand-deep', p.deep)
    root.style.setProperty('--brand-on-tint', p.onTint)
    root.style.setProperty('--brand-2-on-tint', p.onTint2)
    root.style.setProperty('--brand-accent-on-tint', p.onTintAlt)

    root.style.setProperty('--type-course', p.accent)
    root.style.setProperty('--type-task', p.accent2)
    root.style.setProperty('--type-exam', DARK_WARN_COLOR)

    root.style.setProperty('--slot-b-bg', p.tint2)
    root.style.setProperty('--slot-b-fg', p.onTint2)
    root.style.setProperty('--slot-c-bg', p.tintAlt)
    root.style.setProperty('--slot-c-fg', p.onTintAlt)

    if (brand.isFallback) {
      root.style.removeProperty('--motto-hl')
      root.style.removeProperty('--motto-stroke')
      root.style.removeProperty('--motto-glow')
      root.style.removeProperty('--motto-hl-soft')
    } else {
      const hl = mixHex(p.accent, '#FFFFFF', 0.32)
      root.style.setProperty('--motto-hl', hl)
      root.style.setProperty('--motto-stroke', hexToRgba(p.deep, 0.5))
      root.style.setProperty('--motto-glow', hexToRgba(p.accent, 0.28))
      root.style.setProperty('--motto-hl-soft', hexToRgba(hl, 0.42))
    }
    return
  }

  // —— 浅色：原有院校色派生逐字保留 ——
  const primary = brand.primary
  const secondary = brand.secondary
  const accent = brand.accent
  const tint = brand.tint
  const deep = brand.deep
  root.style.setProperty('--brand', primary)
  root.style.setProperty('--brand-2', secondary)
  root.style.setProperty('--brand-accent', accent)
  root.style.setProperty('--brand-tint', tint)
  root.style.setProperty('--brand-deep', deep)
  // 语义色：品牌色作为**小字文本**、且底色是 --brand-tint 时的前景色（审查 P2-4）。
  // 为什么不能直接用 --brand：品牌主色是按「大面积/图形」选的，拿来写 11–13px 正文
  // 时对比度不达标（实测东南绿 #4D7C2C 压在自家 tint #EDF4E6 上只有 4.41:1 < 4.5）。
  // deep 是同源加深色，天然满足；品牌主色本身仍用于边框、描边、图标、实心块。
  // 命名带 on-tint：只允许用在 tint 底上，白底仍用 --brand（不受本令牌影响）。
  root.style.setProperty('--brand-on-tint', brand.deep)

  // 三色规则（§5.5）：课程=品牌主色，任务=辅助色，考试=警告色（不随换肤）
  root.style.setProperty('--type-course', primary)
  root.style.setProperty('--type-task', secondary)
  root.style.setProperty('--type-exam', WARN_COLOR)

  // 课表格子 B/C 档派生色（B 跟随主色，C 跟随辅助色）
  root.style.setProperty('--slot-b-bg', hexToRgba(brand.primary, 0.12))
  root.style.setProperty('--slot-b-fg', mixHex(brand.primary, '#000000', 0.3))
  root.style.setProperty('--slot-c-bg', hexToRgba(brand.secondary, 0.1))
  root.style.setProperty('--slot-c-fg', mixHex(brand.secondary, '#000000', 0.3))

  // —— V4.25.2：激励语艺术字四层的院校色派生（挂件 .wg-motto / .wg-motto-rule）——
  //   --grad-motto 定义在 v3.css 的 :root，且已改为 var() 引用院校色令牌，
  //   因此主色与深色两端**自动跟随**；但高光停靠点与三层辅色是半透明/派生色，
  //   无法用 var() 直接表达，须在此处算好后注入。
  //     --motto-hl       高光停靠点  = 院校主色提亮 42%（保持「同色相提亮」的性质）
  //     --motto-stroke   描边层      = 院校深色 28%
  //     --motto-glow     柔光层      = 院校主色 18%
  //     --motto-hl-soft  光照层      = 高光色 42%
  //   ⚠️ fallback（未定院校 / 中性兜底蓝）时必须 **removeProperty** 而非写入：
  //     否则从真实院校切回默认时，上一个院校的派生色会残留在 inline style 上，
  //     覆盖 v3.css 的首帧默认值 —— 这正是「换回默认后颜色还是不对」的典型成因。
  if (brand.isFallback) {
    root.style.removeProperty('--motto-hl')
    root.style.removeProperty('--motto-stroke')
    root.style.removeProperty('--motto-glow')
    root.style.removeProperty('--motto-hl-soft')
  } else {
    const hl = mixHex(brand.primary, '#FFFFFF', 0.42)
    root.style.setProperty('--motto-hl', hl)
    root.style.setProperty('--motto-stroke', hexToRgba(brand.deep, 0.28))
    root.style.setProperty('--motto-glow', hexToRgba(brand.primary, 0.18))
    root.style.setProperty('--motto-hl-soft', hexToRgba(hl, 0.42))
  }
}

/** 生成跟随院校品牌的 MUI 主题（primary=品牌主色，secondary=辅助色） */
export function createAppTheme(brand: ResolvedBrand, mode: ResolvedTheme = 'light'): Theme {
  const dark = mode === 'dark'
  if (dark) {
    const p = deriveDarkPalette(brand)
    return createTheme({
      palette: {
        mode: 'dark',
        primary: { main: p.accent, contrastText: p.onAccent },
        secondary: { main: p.accent2, contrastText: p.onAccent2 },
        background: { default: p.bg, paper: p.surface },
        text: { primary: DARK_INK, secondary: DARK_INK_2 },
        divider: p.line
      },
      typography: APP_TYPOGRAPHY
    })
  }
  return createTheme({
    palette: {
      mode: 'light',
      primary: { main: brand.primary, contrastText: '#FFFFFF' },
      secondary: { main: brand.secondary, contrastText: '#FFFFFF' },
      background: { default: '#f6f8fc', paper: '#FFFFFF' }
    },
    typography: APP_TYPOGRAPHY
  })
}
