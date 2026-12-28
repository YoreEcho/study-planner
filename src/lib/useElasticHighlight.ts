/**
 * 双边缘弹性高亮驱动（DawnUI 07·26 Elastic Tabs 思路）
 *
 * 供 .seg 家族共用：SegmentedControl（span 版）与 FrontierCard（button 版）。
 * 高亮块由独立的 .seg-pill 承载，前沿先跃、后沿跟随；rAF/ResizeObserver
 * 只改 DOM 样式，不触发 React 重渲染，失焦时直接吸附。
 */
import { useCallback, useLayoutEffect, useRef } from 'react'
import { ElasticHighlight } from './spring'

export function useElasticHighlight<T extends HTMLElement>(
  activeIndex: number,
  itemCount: number
): {
  rootRef: React.RefObject<T | null>
  pillRef: React.RefObject<HTMLDivElement | null>
  itemRefs: React.MutableRefObject<Array<HTMLElement | null>>
} {
  const rootRef = useRef<T>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLElement | null>>([])
  const highlightRef = useRef<ElasticHighlight | null>(null)
  const rafRef = useRef(0)

  const animate = useCallback((): void => {
    const pill = pillRef.current
    const item = itemRefs.current[activeIndex]
    if (!pill || !item || item.offsetWidth === 0) return // 容器隐藏，等 ResizeObserver

    const left = item.offsetLeft
    const right = left + item.offsetWidth
    const first = !highlightRef.current
    const hl = highlightRef.current ?? new ElasticHighlight(left, right)
    highlightRef.current = hl
    if (first) hl.snap(left, right)
    else hl.setTarget(left, right)

    const apply = (e: { left: number; width: number }): void => {
      pill.style.transform = `translateX(${e.left.toFixed(2)}px)`
      pill.style.width = `${e.width.toFixed(2)}px`
    }

    cancelAnimationFrame(rafRef.current)
    rafRef.current = 0
    // 首帧 / 窗口隐藏（Chromium 冻结 rAF）/ 减弱动效：直接就位，避免高亮与选中项错位
    if (first || document.hidden || !document.hasFocus()) {
      apply(hl.snap(left, right))
      return
    }

    let last = 0
    const tick = (now: number): void => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016
      last = now
      const state = hl.step(dt)
      apply(state)
      if (!state.settled) rafRef.current = requestAnimationFrame(tick)
      else rafRef.current = 0
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [activeIndex, itemCount])

  useLayoutEffect(() => {
    animate()
    const settle = (): void => {
      if (rafRef.current) animate()
    }
    window.addEventListener('blur', settle)
    document.addEventListener('visibilitychange', settle)
    const item = itemRefs.current[activeIndex]
    // 位于暂未显示的面板内的分段控件首帧 offsetWidth=0；面板显示后补一次就位
    const ro =
      item && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (item.offsetWidth > 0) animate()
          })
        : null
    if (item && ro) ro.observe(item)
    return () => {
      window.removeEventListener('blur', settle)
      document.removeEventListener('visibilitychange', settle)
      ro?.disconnect()
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
  }, [animate])

  return { rootRef, pillRef, itemRefs }
}
