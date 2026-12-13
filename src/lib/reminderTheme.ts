/**
 * 提醒小窗主题（纯函数 + 一段 CSS 文本）
 * ============================================================
 * 背景：`src/reminder.ts` 原先直接把颜色写死在行内样式里（#2e5aac 品牌蓝、
 * #188038「地点绿」），于是
 *   ① 换品牌色卡后提醒窗不跟随，仍是默认蓝；
 *   ② 系统开「减少透明效果」/高对比时，提醒窗没有任何降级路径；
 *   ③ 品牌色被换成浅色（如浅绿）时，左栏蓝底白字会掉到不可读。
 *
 * 做法：把颜色全部收敛成一组 CSS 自定义属性（--rm-*），由本文件按
 * `ResolvedBrand` 生成；降级（reduced-transparency / contrast / forced-colors）
 * 也只在自定义属性上改值，**不动布局尺寸**——提醒窗高度由
 * `src/lib/reminderLayout.ts` 的算式与主进程 setContentSize 强绑定，
 * 任何影响行高的改动都会让窗口与内容错位（见 reminder-card.test.ts 的不变量 I1–I4）。
 *
 * 判定规则（可测）：
 *   · 左栏实心块：主色与白字对比 ≥ 4.5 时用主色，否则退 deep（浅品牌色的兜底）；
 *   · 左栏浅色小字：在混白 62% 的候选里取 ≥ 3 的，否则直接白字；
 *   · 白底上的品牌小字（「即将开始」、相对时间）：用 deep 系候选里对比 ≥ 4.5 的那个；
 *   · 「地点」不再用语义绿 #188038：它承载的是位置文本，不是状态语义，
 *     改中性 --rm-ink-2，避免把「绿=成功」的错误含义带进提醒。
 */
import type { ResolvedBrand } from '../types'
import { contrastRatio, isHexColor, mixHex, normalizeHex, pickContrasting } from './brand'

/** 白底小字的最低对比度（WCAG AA 正文；11–12px 字号按正文处理） */
const MIN_TEXT_CONTRAST = 4.5
/** 品牌色块内浅色小字的最低对比度（装饰性副标，按 AA 大字号放宽） */
const MIN_LEAD_CONTRAST = 3

export interface ReminderTheme {
  /** 卡片底色（实底；提醒窗不做玻璃，避免与透明媒体的降级路径纠缠） */
  card: string
  /** 卡片描边 */
  border: string
  /** 卡片投影；降级时置 none */
  shadow: string
  /** 主文字（课程名） */
  ink: string
  /** 次级文字（地点、聚合栏时间、底部「关闭全部」） */
  ink2: string
  /** 单条形态左栏实心块底色 */
  block: string
  /** 实心块上的大字 */
  blockFg: string
  /** 实心块上的小字（相对时间） */
  blockLead: string
  /** 白底上的品牌小字（聚合栏「即将开始」、右侧相对时间） */
  accent: string
  /** 多条形态左栏浅色底 */
  tint: string
  /** 浅色栏描边 / 列表分隔线 */
  tintLine: string
  /** 行 hover 底色；降级时改为不透明浅底 */
  hover: string
  /** 关闭 × 的文字色 */
  close: string
}

/** 非品牌的中性色：这三处与品牌无关，不随色卡变化 */
const NEUTRAL_INK = '#1a1a1a'
const NEUTRAL_INK_2 = '#5f6368'
const NEUTRAL_BORDER = 'rgba(0,0,0,0.16)'
const NEUTRAL_SHADOW = '0 8px 32px rgba(0,0,0,0.28)'

/** 由 `ResolvedBrand` 生成提醒窗配色（纯函数，无 DOM、无 IPC） */
export function buildReminderTheme(brand: ResolvedBrand): ReminderTheme {
  const primary = normalizeHex(brand.primary) ?? '#2e5aac'
  const deep = normalizeHex(brand.deep) ?? mixHex(primary, '#000000', 0.42)
  const tint = normalizeHex(brand.tint) ?? mixHex(primary, '#FFFFFF', 0.88)

  // 1) 左栏实心块：保证白字可读
  const block = contrastRatio(primary, '#ffffff') >= MIN_TEXT_CONTRAST ? primary : deep
  // 2) 左栏小字：混白后仍要能看清
  const leadCandidate = mixHex(block, '#ffffff', 0.62)
  const blockLead =
    contrastRatio(leadCandidate, block) >= MIN_LEAD_CONTRAST ? leadCandidate : '#ffffff'
  // 3) 白底品牌小字：deep 不够时继续压深，最后兜底近黑
  const accent = pickContrasting(
    [deep, mixHex(deep, '#000000', 0.25), '#111111'],
    '#ffffff',
    MIN_TEXT_CONTRAST
  )

  const tintLine = mixHex(tint, '#000000', 0.08)
  const hover = mixHex(tint, '#ffffff', 0.45)

  return {
    card: '#ffffff',
    border: NEUTRAL_BORDER,
    shadow: NEUTRAL_SHADOW,
    ink: NEUTRAL_INK,
    ink2: NEUTRAL_INK_2,
    block,
    blockFg: '#ffffff',
    blockLead,
    accent: isHexColor(accent) ? accent : deep,
    tint,
    tintLine,
    hover,
    close: '#8a8a8a'
  }
}

/** 主题 → CSS 变量名（单一映射表，渲染层与测试都从这里取） */
export const REMINDER_THEME_VARS: ReadonlyArray<[keyof ReminderTheme, string]> = [
  ['card', '--rm-card'],
  ['border', '--rm-border'],
  ['shadow', '--rm-shadow'],
  ['ink', '--rm-ink'],
  ['ink2', '--rm-ink-2'],
  ['block', '--rm-block'],
  ['blockFg', '--rm-block-fg'],
  ['blockLead', '--rm-block-lead'],
  ['accent', '--rm-accent'],
  ['tint', '--rm-tint'],
  ['tintLine', '--rm-tint-line'],
  ['hover', '--rm-hover'],
  ['close', '--rm-close']
]

/**
 * 生成提醒窗样式表。
 * 降级三条路径与主窗口同构：系统透明偏好 / 应用内开关 / 高对比与强制色。
 * ⚠️ 只改颜色变量，不碰 padding / height / font-size（窗口高度是算出来的）。
 */
export function reminderThemeCss(theme: ReminderTheme): string {
  const root = REMINDER_THEME_VARS.map(([key, name]) => `${name}:${theme[key]};`).join('')
  // 降级用的实底 hover：tint 混到近白，去掉半透明叠加
  const solidHover = mixHex(theme.tint, '#ffffff', 0.85)
  return [
    `:root{${root}}`,
    // ① 系统级「减少透明效果」：去掉投影与半透明 hover
    `@media (prefers-reduced-transparency: reduce){:root{--rm-shadow:none;--rm-hover:${solidHover};}}`,
    // ② 应用内开关（设置 → 外观 → 减少透明效果）：属性挂在 <html>
    `html[data-reduce-transparency]{--rm-shadow:none;--rm-hover:${solidHover};}`,
    // ③ 高对比：加粗描边、正文压到近黑
    `@media (prefers-contrast: more){:root{--rm-border:rgba(0,0,0,0.5);--rm-ink:#000000;--rm-ink-2:#333333;}}`,
    // ④ Windows 强制色：交给系统配色，保住边框与焦点
    `@media (forced-colors: active){:root{--rm-card:Canvas;--rm-ink:CanvasText;--rm-ink-2:CanvasText;--rm-block:Highlight;--rm-block-fg:HighlightText;--rm-block-lead:HighlightText;--rm-accent:LinkText;--rm-tint:Canvas;--rm-tint-line:CanvasText;--rm-hover:Canvas;--rm-shadow:none;--rm-border:CanvasText;}}`
  ].join('\n')
}

/** 应用主题需要的最小 DOM 契约（便于在 node 环境用桩测试） */
export interface ReminderThemeTarget {
  root: {
    setAttribute(name: string, value: string): void
    removeAttribute(name: string): void
  }
  style: { textContent: string | null }
}

/**
 * 把主题写进 `:root` 变量并同步「减少透明效果」属性。
 * reduce=true 时属性存在（空串），false 时**移除属性**而不是设成 'false'——
 * 与主窗口 `src/theme/uiPrefs.ts` 的 toggleAttribute 语义保持一致。
 */
export function applyReminderTheme(
  target: ReminderThemeTarget,
  theme: ReminderTheme,
  reduceTransparency: boolean
): void {
  target.style.textContent = reminderThemeCss(theme)
  if (reduceTransparency) target.root.setAttribute('data-reduce-transparency', '')
  else target.root.removeAttribute('data-reduce-transparency')
}
