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

export const WHEEL_SWITCH_ACCUM = 80
export const WHEEL_SWITCH_COOLDOWN_MS = 500
const PAUSE_MS = 100
const EXPIRE_MS = 1200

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

export function shouldSwitch(acc: number, now: number, lastSwitch: number): boolean {
  return acc >= WHEEL_SWITCH_ACCUM && now - lastSwitch > WHEEL_SWITCH_COOLDOWN_MS
}

interface EdgeState extends WheelAccum {
  at: number
  phase: 'blocked' | 'first' | 'second'
}

// 按相邻事件间隔区分手势。冷却期间开始的惯性必须先结束，不能跨过冷却直接切卡。
export function edgeStep(
  prev: EdgeState | null, dir: WheelDir, pixels: number, now: number, lastSwitch: number
): { state: EdgeState; action: 'bounce' | 'wait' | 'switch' } {
  const gap = prev ? now - prev.at : Infinity
  if (now - lastSwitch <= WHEEL_SWITCH_COOLDOWN_MS ||
      (prev?.phase === 'blocked' && gap < PAUSE_MS)) {
    return { state: { at: now, dir, acc: 0, phase: 'blocked' }, action: 'wait' }
  }
  const fresh = !prev || prev.phase === 'blocked' || prev.dir !== dir || gap > EXPIRE_MS
  const second = !fresh && (prev.phase === 'second' || gap >= PAUSE_MS)
  const step = wheelAccumStep(fresh ? { dir, acc: 0 } : prev, dir, pixels)
  // 首次最多贡献半个阈值，避免停顿后微小的触控板尾波触发。
  const acc = second ? step.acc : Math.min(step.acc, WHEEL_SWITCH_ACCUM / 2)
  if (second && shouldSwitch(acc, now, lastSwitch)) {
    return { state: { at: now, dir, acc: 0, phase: 'blocked' }, action: 'switch' }
  }
  return {
    state: { at: now, dir, acc, phase: second ? 'second' : 'first' },
    action: fresh ? 'bounce' : 'wait'
  }
}
