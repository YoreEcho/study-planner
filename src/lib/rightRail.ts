/**
 * 右栏「单卡视图」滚轮切换的纯函数层（V4.17 E1）
 * ============================================================
 * 为什么从 App.tsx 抽出来：滚轮 handler 是**高频事件 + 多分支算术**（边界
 * 放行 / 累积 / 冷却 / 循环下标），原先只有源码正则护栏、没有运行时覆盖 —
 * 正则能证明「代码这么写」，证明不了「算术是对的」。抽成纯函数后：
 *   · 每个判据都能在 vitest（node 环境，无 DOM）里真跑真断言；
 *   · App.tsx 的 effect 只做「取 DOM → 调纯函数 → 写 ref/setState」的接线，
 *     行为与抽函数前逐字等价（见下方每个函数的「等价对照」注释）。
 *
 * ★ 本文件禁止 import 任何 DOM/React 类型 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   保持纯 node 可测；调用方（App.tsx）负责把 HTMLElement 的 scrollTop 等
 *   数值传进来。
 */

/** 右栏三卡的键（与 App.tsx activeCard / 三张卡的 DOM 顺序一致） */
export type RightCardKey = 'focus' | 'countdown' | 'field'

/**
 * 右栏三卡的固定顺序（focus → countdown → field）。
 * 滚轮切换与「取活跃卡 body」都靠这个下标，不是魔法数字：
 *   · DOM 顺序即本数组顺序（v4-16 护栏钉死「⏱ 专注时长」在「⏳ 倒计日」前）；
 *   · 迷你头条 items 的顺序 = 本数组去掉活跃者；
 *   · 滚轮 dir>0 取下一个、dir<0 取上一个，两端循环。
 */
export const RIGHT_CARDS: readonly RightCardKey[] = ['focus', 'countdown', 'field']

/** 滚轮切换阈值：同向 |deltaY| 累积 ≥ 40px 触发；切换后 350ms 内不再触发（防一 flick 连跳） */
export const WHEEL_SWITCH_ACCUM = 40
export const WHEEL_SWITCH_COOLDOWN_MS = 350

/** 滚轮方向（deltaY 符号归一化）：1 = 下/右，-1 = 上/左，0 = 无竖直分量 */
export type WheelDir = 1 | -1

/** 同向累积状态（App.tsx 里以 useRef 持有，本函数只读旧值、返回新值，不 mutate） */
export interface WheelAccum {
  dir: number
  acc: number
}

/**
 * 循环下标：三卡（及任意 len）滚轮切换的「下一个」。
 *
 * 等价对照（App.tsx 原内联算式）：
 *   RIGHT_CARDS[(i + dir + RIGHT_CARDS.length) % RIGHT_CARDS.length]
 * 即本函数 `(current + dir + len) % len`，先 +len 保证 dir=-1 时非负。
 * len<=0 时原算式会算出 NaN 下标（越界读 undefined），此处按「无卡可切」
 * 原样返回 current —— 调用方 RIGHT_CARDS 恒长度 3，该分支只是纯函数的
 * 完备性兜底（单测钉死，防止将来被当成死代码删掉后行为漂移）。
 */
export function nextRailIndex(current: number, dir: WheelDir, len: number): number {
  if (len <= 0) return current
  return (current + dir + len) % len
}

/**
 * 活跃卡 .card-bd 同向是否还有可滚空间（有 → 放行滚动、不切卡）。
 *
 * 等价对照（App.tsx 原内联判据，逐字一致）：
 *   if (body.scrollHeight > body.clientHeight + 0.5) {
 *     const canDown = body.scrollTop + body.clientHeight < body.scrollHeight - 0.5
 *     const canUp = body.scrollTop > 0.5
 *     if (dir > 0 ? canDown : canUp) return   // 放行
 *   }
 * 两条 0.5px 容差防亚像素抖动把「明明到底了」算成「还能滚」：
 *   · 内容不溢出（含 ≤0.5px 的亚像素溢出）→ false（无滚动空间，应放行切卡）；
 *   · dir>0：剩余可滚距离 > 0.5px 才 true；
 *   · dir<0：scrollTop > 0.5px 才 true。
 */
export function bodyScrollAllows(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  dir: WheelDir
): boolean {
  if (scrollHeight <= clientHeight + 0.5) return false
  return dir > 0 ? scrollTop + clientHeight < scrollHeight - 0.5 : scrollTop > 0.5
}

/**
 * 同向累积、换向重置：把一次 wheel 的 |deltaY| 并进累积状态。
 *
 * 等价对照（App.tsx 原内联算式）：
 *   if (st.dir !== dir) { st.dir = dir; st.acc = 0 }
 *   st.acc += Math.abs(e.deltaY)
 * 即：同向 → { dir, acc: prev.acc + |delta| }；换向 → { dir, acc: |delta| }。
 * delta 取绝对值（向上滚 deltaY 为负，累积的是「滚了多少」不是「滚向哪」 —
 * 方向已在换向重置时记进 dir）。
 */
export function wheelAccumStep(prev: WheelAccum, dir: WheelDir, delta: number): WheelAccum {
  const d = Math.abs(delta)
  return prev.dir === dir ? { dir, acc: prev.acc + d } : { dir, acc: d }
}

/**
 * 是否满足切换条件：累积够且过了冷却期。
 *
 * 等价对照（App.tsx 原内联判据）：
 *   st.acc >= WHEEL_SWITCH_ACCUM && now - lastSwitchRef.current > WHEEL_SWITCH_COOLDOWN_MS
 * 注意两侧都是**严格/非严格混用**：累积 ≥40（含 40），冷却 >350ms（不含 350，
 * 恰好 350ms 不触发）—— 单测把 39/40、350/351 四个边界全钉死。
 */
export function shouldSwitch(acc: number, now: number, lastSwitch: number): boolean {
  return acc >= WHEEL_SWITCH_ACCUM && now - lastSwitch > WHEEL_SWITCH_COOLDOWN_MS
}
