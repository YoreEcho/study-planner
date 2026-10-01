/**
 * 倒计日紧急度分档（V3.2 F4 · 纯函数，便于单测）
 *
 * 终审决策：倒计日卡片**去掉进度条**，改用颜色三重编码表达紧急程度
 * （左侧色条 + 数字色 + 徽章）。中文语境下红色 = 紧急 / 警示，故红色表紧急正确。
 */
import type { ImportantDay } from '../types'
import { countdownTarget, diffDays, todayStr } from './dateUtils'

/** 紧急度档位 */
export type CountdownTier = 'past' | 'today' | 'urgent' | 'warn' | 'calm'

/** 紧急（红）上界：remain ≤ 7 天 */
export const URGENT_MAX_DAYS = 7
/** 临近（橙）上界：8 ≤ remain ≤ 30 天 */
export const WARN_MAX_DAYS = 30

/**
 * 剩余天数 → 档位
 * | remain      | 档位     | 语义                     |
 * |-------------|----------|--------------------------|
 * | < 0         | past     | 已过期（灰显 + 「已过」）|
 * | = 0         | today    | 就是今天（品牌渐变实底） |
 * | 1 ~ 7       | urgent   | 紧急（红 #D93025）       |
 * | 8 ~ 30      | warn     | 临近（橙 #B9770E）       |
 * | > 30        | calm     | 充裕（品牌色）           |
 */
export function resolveCountdownTier(remain: number): CountdownTier {
  const n = Number(remain)
  if (!Number.isFinite(n)) return 'past'
  if (n < 0) return 'past'
  if (n === 0) return 'today'
  if (n <= URGENT_MAX_DAYS) return 'urgent'
  if (n <= WARN_MAX_DAYS) return 'warn'
  return 'calm'
}

/** 档位 → 徽章文案（today 不渲染徽章，卡片整块品牌实底已足够表意） */
export function countdownTierLabel(tier: CountdownTier): string {
  switch (tier) {
    case 'past':
      return '已过'
    case 'urgent':
      return '紧急'
    case 'warn':
      return '临近'
    case 'calm':
      return '充裕'
    default:
      return '今天'
  }
}

export interface CountdownItem {
  day: ImportantDay
  /** 倒计目标日（年度重复已滚动到未来最近周年日） */
  target: string
  /** 剩余天数；负数 = 已过期 */
  remain: number
  tier: CountdownTier
}

/**
 * 倒计日列表：计算目标日 / 剩余天数 / 档位，并排序。
 * 排序：今天置顶 → 未来按剩余天数升序 → 已过期排最后。
 */
export function buildCountdownItems(days: ImportantDay[], today: string = todayStr(), limit = 5): CountdownItem[] {
  const items: CountdownItem[] = []
  for (const day of days) {
    const target = countdownTarget(day, today)
    if (!target) continue
    const remain = diffDays(target, today)
    if (!Number.isFinite(remain)) continue
    items.push({ day, target, remain, tier: resolveCountdownTier(remain) })
  }
  items.sort((a, b) => rankOf(a.remain) - rankOf(b.remain))
  return items.slice(0, limit)
}

/** 排序权重：今天最小（-1）→ 未来按天数 → 已过（极大值）垫底 */
function rankOf(remain: number): number {
  return remain === 0 ? -1 : remain < 0 ? 1e9 : remain
}
