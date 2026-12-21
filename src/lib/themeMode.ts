import type { ThemeMode } from '../types'

export type ResolvedTheme = 'light' | 'dark'

/** 非法/缺失值回落到默认浅色；不抛错（ui-prefs 可被手工编辑） */
export function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === 'dark' || raw === 'system' || raw === 'light' ? raw : 'light'
}

/** 把偏好与系统信号合成为实际生效的明暗 */
export function resolveThemeMode(mode: ThemeMode | undefined | null, systemDark: boolean): ResolvedTheme {
  const normalized = normalizeThemeMode(mode)
  if (normalized === 'system') return systemDark ? 'dark' : 'light'
  return normalized
}

/** 标题栏一键开关：按当前实际外观切到相反值（若原本是 system，也退出跟随） */
export function nextThemeMode(mode: ThemeMode | undefined | null, systemDark: boolean): ResolvedTheme {
  return resolveThemeMode(mode, systemDark) === 'dark' ? 'light' : 'dark'
}

/** 把解析结果写到 <html>；CSS 通过 html[data-theme='dark'] 排版，并告知 Chromium 表单与滚动条 */
export function applyThemeAttribute(root: HTMLElement, resolved: ResolvedTheme): void {
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
}
