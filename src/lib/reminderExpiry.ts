/**
 * 提醒小窗自动退场（V4.30）—— 退场时刻计算
 * =============================================================
 * ★ 为什么要有这个文件 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   用户报：「有时候我上课回来，这节课已经结束了，但是提醒弹窗还在」。
 *
 *   根因不是偶发 bug，而是**设计缺失**：提醒小窗从 V4.14 上线至今，
 *   全仓库**没有任何自动退场定时器**，只有三条手动关闭路径
 *   （`reminder:close` 点 × / `reminder:focusEntry` 点课程行 / 多条时的「关闭全部」）。
 *   一旦用户直接去上课没点它，窗口就以 `alwaysOnTop: 'screen-saver'`
 *   挂在屏幕右下角直到手动关。
 *
 *   本文件提供**业务语义**（一条提醒什么时候该退场），
 *   主进程只负责「到点做动作」（移除该行 / 隐藏窗口）。
 *
 * ★ 退场语义（按行粒度，不是按窗粒度）━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   advance 行（课前提醒，如「10 分钟后开始」）
 *     → 上课开始时刻即失效（那时它已经在说谎）
 *   start 行（上课提醒，如「现在开始」）
 *     → 下课时刻即失效（★ 这正是用户报的那个 bug：
 *       课都上完了，弹窗还写着「现在开始」挂在右下角）
 *
 *   同一分钟可能合并多门课（`groupSlotsByMinute`），各行退场时刻不同
 *   → 必须**逐行退场**：到点移除该行并重绘，剩余行继续显示；
 *     全部行退场后才隐藏窗口。若按「整窗最后一行」退场，
 *     会出现「第一节课结束了弹窗还在」——用户抱怨的那半截仍在。
 *
 * ★ 零依赖硬约束 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   本文件被 `electron/main.ts`（主进程）与 `electron/scheduler.ts`
 *   同时 import，因此**禁止**出现任何 electron / node / DOM 引用，
 *   保持纯函数，便于 vitest 直接单测（沿用 reminderLayout.ts 的同一约定）。
 */
import type { ReminderLine } from '../types'
import { hmToMinutes } from './dateUtils'

/**
 * 宽限展示时长（ms）：提醒行在投递时已经「过期」（如短计划结束时刻已到、
 * 或调度 tick 延迟跨过退场时刻），但仍给用户看一眼的机会，而不是刚弹出就消失。
 */
export const REMINDER_EXPIRY_GRACE_MS = 5 * 60 * 1000

/**
 * 兜底课时长（分钟）：`endTime` 缺失/非法时用它推算下课时刻。
 * 取 120 分钟 = 两节大课，是课表的常见上限。
 */
export const REMINDER_FALLBACK_COURSE_MINUTES = 120

/**
 * advance（课前）行的额外宽限（ms）。
 *
 * ★ 为什么需要它 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   课前提醒在「上课时刻」就该失效，但调度器的 start 槽是在**上课那一分钟**
 *   才投递的（tick 每 20s，最长可能晚 20s）。若 advance 行精确到点即退场，
 *   会出现：14:00:00 课前提醒退场 → 窗口消失 → 14:00:20 「现在开始」又弹出来
 *   → **窗口闪没再闪回**（用户会以为程序抽风）。
 *
 *   给 60s 宽限后，start 槽几乎必然先接管（同一次投递会重置定时器），
 *   课前提醒的退场只在「start 槽没来」（应用被挂起 / 课程取消）时才真正生效。
 */
export const REMINDER_ADVANCE_GRACE_MS = 60 * 1000

/**
 * 无课程日期时的兜底存活时长（ms）。
 * 用于 payload 缺少 `courseDate` 的异常情形：宁可按固定时长退场，也不要永挂。
 */
export const REMINDER_DEFAULT_TTL_MS = 30 * 60 * 1000

/**
 * 某日某「当日分钟数」的绝对时间戳（本地时区，ms）。
 *
 * 与 `electron/scheduler.ts` 的 `new Date(\`${dateStr}T${minute}:00\`)` 同源，
 * 避免两处时区口径分叉。
 */
function dayMinuteTs(dateStr: string, minutes: number): number {
  const base = new Date(`${dateStr}T00:00:00`).getTime()
  if (Number.isNaN(base)) return 0
  return base + minutes * 60_000
}

/**
 * 计算一条提醒行的**基础退场时刻**（绝对时间戳，ms）。
 *
 * @param courseDate 该课程归属日 'YYYY-MM-DD'（周次日期，跨零点条目归属开始日）；
 *                   缺省时返回 0（调用方按兜底 TTL 处理）
 * @param kind 行类型：'advance' 课前 / 'start' 上课
 * @param startTime 课程开始 'HH:mm'
 * @param endTime 课程结束 'HH:mm'（可缺省；跨零点时 endTime < startTime）
 * @returns 退场时刻；**0 表示无法推算**（调用方按「立即进入宽限」处理）
 */
export function reminderBaseExpireAt(
  courseDate: string | undefined,
  kind: 'advance' | 'start',
  startTime?: string,
  endTime?: string
): number {
  if (!courseDate) return 0
  const s = hmToMinutes(startTime ?? '')
  if (s === null) return 0

  // advance 行：上课开始即失效（「10 分钟后开始」到点就成了谎话）
  if (kind === 'advance') return dayMinuteTs(courseDate, s) + REMINDER_ADVANCE_GRACE_MS

  // start 行：下课即失效（用户报的那个 bug 的正解）
  const e = hmToMinutes(endTime ?? '')
  if (e === null) return dayMinuteTs(courseDate, s + REMINDER_FALLBACK_COURSE_MINUTES)
  // 跨零点：endTime < startTime → 结束时刻属次日
  const endMin = e < s ? e + 1440 : e
  return dayMinuteTs(courseDate, endMin)
}

/**
 * 一行提醒在「本次投递时刻」的**实际退场时刻**。
 *
 * 区分两种情形：
 *   - 行本来就还有效（基础退场时刻在投递之后）→ 按基础退场时刻
 *   - 行投递时就已经过期（如课程早已结束、或投递延迟跨过退场时刻）
 *     → 给一个宽限窗口，让用户仍能看到这条提醒，而不是刚弹出来就没了
 *
 * @param baseExpireAt 基础退场时刻（0 = 未知/不可推算）
 * @param deliveredAt 本次投递时刻（ms）
 */
export function effectiveExpireAt(baseExpireAt: number, deliveredAt: number): number {
  if (baseExpireAt <= 0) return deliveredAt + REMINDER_DEFAULT_TTL_MS
  if (baseExpireAt <= deliveredAt) return deliveredAt + REMINDER_EXPIRY_GRACE_MS
  return baseExpireAt
}

/** 参与调度的行 + 其实际退场时刻 */
export interface ReminderExpiryRow {
  line: ReminderLine
  expireAt: number
}

/**
 * 纯函数：给定 payload 的行与投递时刻，算出每行的实际退场时刻。
 *
 * 每行的课程归属日取自 `line.courseDate`（由 scheduler 在 buildLine 时填入）。
 *
 * @param lines payload 的行
 * @param deliveredAt 本次投递时刻（ms）
 */
export function planReminderExpiry(
  lines: ReminderLine[],
  deliveredAt: number
): ReminderExpiryRow[] {
  return (lines ?? []).map((line) => {
    const base = reminderBaseExpireAt(line.courseDate, line.kind, line.startTime, line.endTime)
    return { line, expireAt: effectiveExpireAt(base, deliveredAt) }
  })
}

/**
 * 纯函数：到点后哪些行还该留在窗口里（退场时刻尚未到达者）。
 */
export function aliveReminderRows(
  rows: ReminderExpiryRow[],
  now: number
): ReminderExpiryRow[] {
  return rows.filter((r) => r.expireAt > now)
}

/**
 * 纯函数：下一批需要动作的时刻；无存活行则返回 null（应隐藏窗口）。
 *
 * @returns 距今多少毫秒后需要再次动作；null = 全部退场完毕
 */
export function nextReminderExpiryDelay(rows: ReminderExpiryRow[], now: number): number | null {
  const alive = aliveReminderRows(rows, now)
  if (alive.length === 0) return null
  let soonest = Number.POSITIVE_INFINITY
  for (const r of alive) {
    if (r.expireAt < soonest) soonest = r.expireAt
  }
  return Math.max(0, soonest - now)
}
