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
 * 把院校品牌色注入到 document.documentElement 的 CSS 变量。
 * 设置的变量：4 品牌 + 1 点缀 + 3 类型色 + 2 组课表格子派生色。
 *
 * --brand-2 与 --brand-accent 的分工：
 *   --brand-2      = 大面积第二色（渐变伙伴），撞色院校此处为同源深色
 *   --brand-accent = 官方辅助色原值，仅用于小面积点缀
 */
export function applyBrandTheme(brand: ResolvedBrand): void {
  const root = document.documentElement
  root.style.setProperty('--brand', brand.primary)
  root.style.setProperty('--brand-2', brand.secondary)
  root.style.setProperty('--brand-accent', brand.accent)
  root.style.setProperty('--brand-tint', brand.tint)
  root.style.setProperty('--brand-deep', brand.deep)

  // 三色规则（§5.5）：课程=品牌主色，任务=辅助色，考试=警告色（不随换肤）
  root.style.setProperty('--type-course', brand.primary)
  root.style.setProperty('--type-task', brand.secondary)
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
export function createAppTheme(brand: ResolvedBrand): Theme {
  return createTheme({
    palette: {
      primary: { main: brand.primary },
      secondary: { main: brand.secondary },
      background: { default: '#f6f8fc' }
    },
    typography: {
      fontFamily:
        '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", -apple-system, "Segoe UI", sans-serif'
    }
  })
}
