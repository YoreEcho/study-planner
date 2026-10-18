/**
 * 提醒小窗布局常量（V4.14 方案 C：时间轴卡片）
 *
 * ★ 为什么单独抽一个文件 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   - 高度由**主进程**算（窗口 `resizable:false`，渲染层 `window.resizeTo()` 会被 Electron 静默忽略）
 *   - 行高由**渲染层**画（`src/reminder.ts`）
 *   两侧共用同一份常量，任何一侧改动行高都不会让「算出来的高度」与「实际渲染高度」错位。
 *
 * ★ 零依赖硬约束 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   本文件被 `electron/main.ts`（主进程）与 `src/reminder.ts`（渲染进程）同时 import，
 *   因此**禁止**出现任何 electron / node / DOM 引用，保持纯函数，便于 vitest 直接单测。
 */

/** 提醒小窗固定宽度（px）。内容超出时靠 ellipsis 截断，不拉伸窗口。 */
export const REMINDER_WIDTH = 420

/** 每条课程行高（px）。渲染层每行容器显式设这个高度，主进程按它算窗口高度。 */
export const REMINDER_ROW_H = 56

/**
 * 卡片上下留白 + 上下边框合计（px）。
 * 渲染层实现：卡片 `margin: 10px 10px 9px 10px`（合计 19px）+ `border: 1px`上下（2px）= 21px。
 * 底边距取 9px 是为了与本常量精确对齐（视觉上9px 与 10px 无差别），避免算出 21 而实际占 22 导致底部被裁 1px。
 */
export const REMINDER_CARD_PAD = 21

/** 「关闭全部」行高（px）。仅 `lines.length > 1` 时计入总高。 */
export const REMINDER_FOOTER_H = 28

/** 窗口最小高度（px）：单条时21 + 56 = 77 → 抬到 80，避免卡片贴边。 */
export const REMINDER_MIN_H = 80

// ===== 左栏（品牌蓝块）内部排版=====
/**
 * ★ 左栏的三个字号/间距也必须住在这里，而不能散在 reminder.ts 里写成字面量。
 *
 * 为什么：左栏是「定高容器里居中放两行文字」，其内容总高
 *   2×上下padding + 大字号 + 行间距 + 小字号
 * 必须 ≤ `REMINDER_ROW_H`，否则超出部分被卡片 `overflow:hidden` 裁掉
 * （表现：底部「10 分钟后」的「分钟后」三个字被切掉，且**没有任何测试会红**）。
 * 本轮就踩过一次：视觉稿给的是 padding 12px，合计 62px > 56px。
 * 故padding 由 `REMINDER_ROW_H` **反推**，而不是手调：
 * 改字号时 padding 自动重算，这个坑在结构上不可能再复发。
 */
/** 左栏大字字号（px）—— 开始时间 'HH:MM' */
export const REMINDER_BIG_FONT = 21
/** 左栏小字字号（px）—— 相对时间文案 */
export const REMINDER_LEAD_FONT = 11
/** 大字与小字的行间距（px） */
export const REMINDER_LEAD_GAP = 6
/**
 * 左栏上下内边距（px）：由 `REMINDER_ROW_H` 反推，使
 * `2×REMINDER_LEFT_PAD_Y + BIG_FONT + LEAD_GAP + LEAD_FONT === REMINDER_ROW_H` 恒成立。
 * 下限 0：字号被调得过大时宁可内容居中溢出（可被 QA 的几何实测发现），也不要算出负padding。
 */
export const REMINDER_LEFT_PAD_Y = Math.max(
  0,
  Math.floor((REMINDER_ROW_H - REMINDER_BIG_FONT - REMINDER_LEAD_GAP - REMINDER_LEAD_FONT) / 2)
)

/**
 * 按提醒条数计算提醒小窗所需高度（px）。
 *
 * @param lineCount `payload.lines.length`；0/负数按 1 处理（不渲染空窗）
 * @returns 窗口内容区高度，可直接喂给 `BrowserWindow.setContentSize()`
 */
export function reminderHeightFor(lineCount: number): number {
  const rows = Math.max(1, Math.floor(lineCount) || 1)
  const footer = rows > 1 ? REMINDER_FOOTER_H : 0
  return Math.max(REMINDER_MIN_H, REMINDER_CARD_PAD + rows * REMINDER_ROW_H + footer)
}