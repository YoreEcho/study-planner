/**
 * 桌面挂件 · 折叠/展开切换的过渡参数（V4.24）
 * ---------------------------------------------------------------
 * 为什么渲染层需要自己持有一份「时长常量」：
 *   切换是两拍子 —— ① 旧树播退场动画（时长 = WIDGET_EXIT_MS）
 *   ② 计时器到点后 setCollapsed + widgetSetCollapsed（主进程 setContentSize 改窗口高）
 *   ③ 新树播入场动画（时长 = WIDGET_ENTER_MS，CSS 侧直接取 --dur-base）。
 *   第 ② 步的 setTimeout 延迟必须与 CSS 退场时长**数值相等**：内容已经淡完了
 *   窗口还没动（或反之）就会看到「空窗一闪」，两边各写各的必然漂移。
 *
 * ★ 与 src/theme/tokens.css 的 --dur-fast / --dur-base 是同一事实的两份字面量
 *   （CSS 消费令牌、本文件供 setTimeout 消费）。tests/desktop/widget.test.ts 的
 *   V4.24 用例把两边钉在一起：改一边会红，不许静默漂移。
 *
 * ★★ 窗口高本身做不了动画 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   挂件是独立 BrowserWindow，高度由主进程 electron/main.ts 的 setCollapsed →
 *   applyWidgetRect → setContentSize **一次性设定**，且 resizable:false。
 *   CSS 没有能力对窗口高度做过渡（window.resizeTo 瞬时且被拒）。
 *   ⇒ 过渡全部发生在**内容层**（opacity + translateY + 图标旋转），
 *     用「退场 → 瞬时改高 → 入场」的三段式把硬切桥接成连续运动。
 *     详见 widget.css 的「折叠/展开过渡」段与 widget.tsx 的 toggleCollapsed。
 */

/** 退场时长（ms）≡ tokens.css 的 --dur-fast：旧内容淡出+位移，短促果敢 */
export const WIDGET_EXIT_MS = 120

/** 入场时长（ms）≡ tokens.css 的 --dur-base：新内容淡入+归位，柔和平稳 */
export const WIDGET_ENTER_MS = 200

/**
 * 退场阶段实际要等待的毫秒数。
 *
 * ★ 减少动效（prefers-reduced-motion: reduce）下必须归零：
 *   tokens.css 的全局规则会把 animation-duration 压到 0.01ms，退场动画等于
 *   「瞬间完成」—— 此时若还按 120ms 延迟切换，用户体感是「点了没反应、
 *   卡一下才换」，比没有动画更糟。故这里与 CSS 降级保持同一判断：
 *   动画没了，延迟也归零。
 */
export function switchExitDelay(reduceMotion: boolean): number {
  return reduceMotion ? 0 : WIDGET_EXIT_MS
}
