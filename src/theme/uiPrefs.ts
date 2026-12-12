/**
 * UiPrefs → CSS 变量注入（V3 T04 · 规范 §(b) B-4）
 *
 * 职责单一：把 `userData/ui-prefs.json` 的「外观质感」维度写进 :root CSS 变量。
 *
 * 与 `applyBrandTheme` 的**正交性**（硬约束，务必保持）：
 *   - 品牌色（`--brand` / `--brand-2` / `--brand-accent` / `--brand-tint` / `--brand-deep`
 *     + 类型色 + 课表格子派生色）由 `brand.ts` 的 `applyBrandTheme` 负责；
 *   - 外观质感（`--glass-bg-alpha` / `--glass-blur` / `--hero-mask-strength` /
 *     `--widget-alpha`）由本文件负责；
 *   - `colorMode === 'fixed'` 时本文件只用色卡派生色调用 `applyBrandTheme`（**复用同一函数**，
 *     不另写一套变量），`colorMode === 'follow'` 时完全不碰品牌变量，交由 App 的
 *     `applyBrandTheme(todayUni.brand)` 处理。
 *   两者因此永不互相覆盖。
 *
 * ⛔ 变量命名沿用真实工程命名（架构师实测结论）：
 *   `--brand-2` 在本工程的含义是「大面积第二色（渐变伙伴）」，**不是**设计稿里的
 *   「院校辅助色（玫红）」；官方辅助色在本工程叫 `--brand-accent`。本文件一律沿用真实名。
 */
import type { AppearanceMode, ResolvedBrand, UiColorCard, UiPrefs } from '../types'
import { resolveBrand } from '../lib/brand'
import { applyBrandTheme } from './brand'

// ------------------------------------------------------------------ 常量与取值域

/** `cardAlpha`（%）取值域，来自规范 §(b) B-2（settings-preview.html:436-455） */
export const CARD_ALPHA_MIN = 60
export const CARD_ALPHA_MAX = 100
/** `cardAlpha` 映射后的 alpha 下界（100% → 1.0；60% → 0.30） */
export const GLASS_ALPHA_MIN = 0.3

/** `blurPx`（px）取值域 */
export const BLUR_PX_MIN = 0
export const BLUR_PX_MAX = 24

/** `maskDepth`（%）取值域 */
export const MASK_DEPTH_MIN = 40
export const MASK_DEPTH_MAX = 95

/** `widgetAlpha`（%）取值域 */
export const WIDGET_ALPHA_MIN = 50
export const WIDGET_ALPHA_MAX = 100

/** 首帧兜底：与规范 §(b) B-2 默认值一致（UI 未就绪时不留空） */
export const DEFAULT_CARD_ALPHA = 92
export const DEFAULT_BLUR_PX = 10
export const DEFAULT_MASK_DEPTH = 78
export const DEFAULT_WIDGET_ALPHA = 92

/** 兜底 ResolvedBrand（与 brand.ts 的 DEFAULT_RESOLVED_BRAND 同源的纯函数兜底） */
const FALLBACK_RESOLVED_BRAND: ResolvedBrand = resolveBrand(null)

// ------------------------------------------------------------------ 纯函数（可单测）

/** 数值夹取：非法（NaN / Infinity / 非 number）时返回 fallback */
function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * `cardAlpha`（60–100 %）→ `--glass-bg` 的 alpha 分量（0.30–1.00）。
 *
 * 公式：`α = 0.30 + (cardAlpha - 60) / (100 - 60) × (1.00 - 0.30)`
 *   - 60 %  → 0.300
 *   - 92 %  → 0.860（= 0.30 + 0.8 × 0.7）
 *   - 100 % → 1.000
 * 超出 60–100 的输入按边界夹取。
 *
 * @param cardAlpha 卡片不透明度百分比（UiPrefs.cardAlpha）
 * @returns alpha（0.30–1.00，保留 3 位小数）
 */
export function cardAlphaToGlassAlpha(cardAlpha: unknown): number {
  const pct = clampNumber(cardAlpha, CARD_ALPHA_MIN, CARD_ALPHA_MAX, DEFAULT_CARD_ALPHA)
  const ratio = (pct - CARD_ALPHA_MIN) / (CARD_ALPHA_MAX - CARD_ALPHA_MIN)
  const alpha = GLASS_ALPHA_MIN + ratio * (1 - GLASS_ALPHA_MIN)
  return Number(alpha.toFixed(3))
}

/** `blurPx`（0–24）→ CSS 长度字符串，如 `'10px'` */
export function blurPxToCss(blurPx: unknown): string {
  return `${clampNumber(blurPx, BLUR_PX_MIN, BLUR_PX_MAX, DEFAULT_BLUR_PX)}px`
}

/**
 * `maskDepth`（40–95 %）→ `--hero-mask-strength`（0.40–0.95，无量纲系数）。
 *
 * `.hero-mask` 的三段线性渐变乘以此系数得到实际不透明度：深度越高越遮蔽校园图、
 * 校名/校训可读性越强（与设置页 `.tip` 文案语义一致）。
 */
export function maskDepthToStrength(maskDepth: unknown): number {
  const pct = clampNumber(maskDepth, MASK_DEPTH_MIN, MASK_DEPTH_MAX, DEFAULT_MASK_DEPTH)
  return Number((pct / 100).toFixed(3))
}

/** `widgetAlpha`（50–100 %）→ `--widget-alpha`（0.50–1.00，无量纲 opacity 系数） */
export function widgetAlphaToOpacity(widgetAlpha: unknown): number {
  const pct = clampNumber(widgetAlpha, WIDGET_ALPHA_MIN, WIDGET_ALPHA_MAX, DEFAULT_WIDGET_ALPHA)
  return Number((pct / 100).toFixed(3))
}

/**
 * 固定色卡 → `ResolvedBrand`（`colorMode === 'fixed'` 用）。
 *
 * 映射（严格按 `UiColorCard` 字段语义）：
 *   - `primary`   ← `card.hex`
 *   - `deep`      ← `card.deep`
 *   - `tint`      ← `card.tint`
 *   - `secondary` ← `card.c2`（大面积第二色 / 渐变伙伴 —— 与 `--brand-2` 语义对齐）
 *   - `accent`    ← `card.c2`（色卡只给一个第二色，官方辅助位复用同一值）
 *
 * **不走 `resolveBrand` 的撞色裁决**：固定色卡是用户显式选择的完整四色方案，
 * 必须原样呈现，不得被「撞色→改同源派生」改写（否则用户选的色不生效）。
 * 四色任一非法时该槽位回落到 `resolveBrand(card.hex)` 的对应派生值，保证非空。
 *
 * @param card 固定色卡；null → 回落全局兜底品牌（中性兜底蓝系）
 */
export function colorCardToBrand(card: UiColorCard | null): ResolvedBrand {
  if (!card) return FALLBACK_RESOLVED_BRAND
  // 落盘数据可能被手工编辑成非法值，故一律按 unknown 读出再校验（类型声明为 string 不可信）
  const rawHex = card.hex as unknown
  const rawDeep = card.deep as unknown
  const rawC2 = card.c2 as unknown
  const rawTint = card.tint as unknown
  const derived = resolveBrand({
    primary: typeof rawHex === 'string' ? rawHex : null,
    secondary: null,
    tint: null,
    deep: null
  })
  return {
    primary: derived.primary,
    secondary: pickValid(typeof rawC2 === 'string' ? rawC2 : null, derived.secondary),
    accent: pickValid(typeof rawC2 === 'string' ? rawC2 : null, derived.accent),
    tint: pickValid(typeof rawTint === 'string' ? rawTint : null, derived.tint),
    deep: pickValid(typeof rawDeep === 'string' ? rawDeep : null, derived.deep),
    isFallback: derived.isFallback
  }
}

/** 取第一个合法 hex；均非法时返回 fallback（fallback 由调用方保证为合法 hex） */
function pickValid(candidate: string | null | undefined, fallback: string): string {
  const value = typeof candidate === 'string' ? candidate : null
  const normalised = resolveBrand({ primary: value, secondary: null, tint: null, deep: null })
  // resolveBrand 会把非法 primary 标记为 isFallback → 说明 candidate 非法
  return normalised.isFallback ? fallback : normalised.primary
}

/**
 * 计算 `applyUiPrefs` 要写入的整套变量（纯函数，无 DOM 依赖，便于单测）。
 *
 * 返回值中的品牌色**仅在 `colorMode === 'fixed'` 时非空**；`'follow'` 时为 `null`，
 * 表示「本函数不接管品牌变量」（保证与 `applyBrandTheme(todayUni.brand)` 正交）。
 */
export interface UiPrefsVars {
  /** `--glass-bg-alpha`：`.glass-light` / `.glass-dark` 消费以派生 `--glass-bg` */
  glassBgAlpha: number
  /** `--glass-blur`：毛玻璃模糊强度（如 `'10px'`） */
  glassBlur: string
  /** `--hero-mask-strength`：hero 遮罩深度系数（0.40–0.95） */
  heroMaskStrength: number
  /** `--widget-alpha`：挂件根容器 opacity（0.50–1.00） */
  widgetAlpha: number
  /** `colorMode === 'fixed'` 时的品牌色；`'follow'` 时为 null（不接管） */
  fixedBrand: ResolvedBrand | null
}

/**
 * UiPrefs → 变量表（纯函数）。
 *
 * @param prefs UI 偏好；null 时全部使用规范默认值（且不接管品牌色）
 */
export function computeUiPrefsVars(prefs: UiPrefs | null | undefined): UiPrefsVars {
  const p = prefs ?? null
  const colorMode = p?.colorMode === 'fixed' ? 'fixed' : 'follow'
  return {
    glassBgAlpha: cardAlphaToGlassAlpha(p?.cardAlpha ?? DEFAULT_CARD_ALPHA),
    glassBlur: blurPxToCss(p?.blurPx ?? DEFAULT_BLUR_PX),
    heroMaskStrength: maskDepthToStrength(p?.maskDepth ?? DEFAULT_MASK_DEPTH),
    widgetAlpha: widgetAlphaToOpacity(p?.widgetAlpha ?? DEFAULT_WIDGET_ALPHA),
    fixedBrand: colorMode === 'fixed' ? colorCardToBrand(p?.fixedColor ?? null) : null
  }
}

// ------------------------------------------------------------------ 注入（副作用）

/**
 * 把 UiPrefs 注入为全局 CSS 变量（写在 `document.documentElement`）。
 *
 * 写入的变量（全部写在 `document.documentElement`，即 `<html>`）：
 *   - `--glass-bg-alpha`     （新，供 `glass.css` 作用域派生 `--glass-bg`）
 *   - `--glass-blur-user`    （新，供 `glass.css` 作用域派生 `--glass-blur`）
 *   - `--hero-mask-strength` （新）
 *   - `--widget-alpha`       （新）
 * 且当 `colorMode === 'fixed'` 时，额外调用 `applyBrandTheme(色卡派生品牌)` 覆盖品牌变量；
 * `'follow'` 时**完全不碰品牌变量**（正交性）。
 *
 * ⚠️ 为何写 `-user` 后缀而不是直接写成品变量（继承陷阱，T04 回归修复）：
 *   主界面根节点 `<Box className="glass-light">`（src/App.tsx:305）**自身直接声明**了
 *   `--glass-blur` / `--glass-bg`。CSS 规定「元素直接声明的值 > 从祖先继承的值」，
 *   故写在 `<html>` 上的行内 `--glass-blur` 只是**继承值**，会被 `.glass-light` 上的
 *   直接声明击败（Chromium 实测：写 24px 后实测仍为 14px）。
 *   改为写「用户输入变量」`--glass-blur-user` / `--glass-bg-alpha`（这两个变量
 *   `glass.css` 里的作用域类**没有直接声明**），再由作用域类写成
 *   `--glass-blur: var(--glass-blur-user, 14px)` 派生 → 继承值畅通，滑杆生效。
 *   品牌变量（`--brand*`）不在此列：它们在 `v3.css` 里只声明于 `:root`，而 `:root`
 *   与 JS 写入的 `<html>` 是**同一元素**，行内样式同元素胜出 → 实测可覆写，无陷阱。
 *
 * 幂等：重复调用同值不产生额外副作用，可在 `useLayoutEffect` 中随 prefs 变化安全重入。
 *
 * @param prefs UI 偏好（null → 用默认值注入，品牌色不接管）
 */
export function applyUiPrefs(prefs: UiPrefs | null | undefined): void {
  const vars = computeUiPrefsVars(prefs)
  const root = document.documentElement
  root.style.setProperty('--glass-bg-alpha', String(vars.glassBgAlpha))
  root.style.setProperty('--glass-blur-user', vars.glassBlur)
  root.style.setProperty('--hero-mask-strength', String(vars.heroMaskStrength))
  root.style.setProperty('--widget-alpha', String(vars.widgetAlpha))

  if (vars.fixedBrand) {
    // fixed 模式：品牌变量交由 applyBrandTheme 统一写入（复用同一实现，避免两套逻辑漂移）
    applyBrandTheme(vars.fixedBrand)
  }
}

// ------------------------------------------------------------------ 外观模式（深浅色覆盖）

/** 从偏好里安全读出外观模式；老配置 / 脏数据缺字段时一律 'system' */
export function resolveAppearance(prefs: UiPrefs | null | undefined): AppearanceMode {
  const a = prefs?.appearance
  return a === 'light' || a === 'dark' ? a : 'system'
}

/**
 * 把外观模式写成 `document.documentElement.dataset.theme`，驱动 apple.css 的深浅色变量。
 *
 * 三态语义：
 *   - 'system' → 删除 data-theme，让 `@media (prefers-color-scheme: dark)` 生效（HIG 默认）；
 *   - 'light'  → `data-theme="light"`，apple.css 的 `:not([data-theme='light'])` 守卫关闭深色块；
 *   - 'dark'   → `data-theme="dark"`，需要在 apple.css 增加显式深色选择器（本轮补上）。
 *
 * 为什么用 data-theme 属性而不是直接写样式：apple.css 的深色变量写在 `:root`，
 * 与 JS 写入的是同一个 `<html>` 元素；用属性选择器切换整组变量，避免 JS 逐条覆写十几个变量。
 * 幂等：同值重复写入不产生副作用。
 */
export function applyAppearance(prefs: UiPrefs | null | undefined): void {
  const mode = resolveAppearance(prefs)
  const root = document.documentElement
  if (mode === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', mode)
  }
}
