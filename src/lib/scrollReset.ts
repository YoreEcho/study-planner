/**
 * 视图切换时把共用的滚动容器归零（Codex 复审 R10）。
 *
 * 前沿卡的「动态 / 方向」两个视图共用同一个 `.card-bd.scroll` 容器。
 * 方向视图 6 条会溢出 226–260px，用户滚到底后切回动态（3 条，不需要滚动），
 * 若保留 scrollTop，短列表会从中段开始显示、看起来像空白列表。
 *
 * 单独放一个零依赖纯函数，是为了能脱离 DOM 做回归测试（vitest 环境无 jsdom）。
 */
export function resetCardScrollToTop(el: { scrollTop: number } | null): void {
  if (el) el.scrollTop = 0
}
