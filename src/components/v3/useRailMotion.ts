import { useLayoutEffect, useRef, type RefObject } from 'react'
import { RIGHT_CARDS, type RightCardKey } from '../../lib/rightRail'

/** 保留卡片本体和滚动容器。玻璃底板由当前卡绘制，短暂叠放的旧卡只绘制内容。 */
export function useRailMotion(root: RefObject<HTMLDivElement | null>, enabled: boolean, active: RightCardKey) {
  const previous = useRef<RightCardKey | null>(null)
  const wheelDirection = useRef(0)
  const interrupted = useRef(1)

  useLayoutEffect(() => {
    const from = previous.current
    previous.current = enabled ? active : null
    const sign = wheelDirection.current || 1
    wheelDirection.current = 0
    const startOpacity = interrupted.current
    interrupted.current = 1
    if (!enabled || !from || from === active || !root.current || !Element.prototype.animate) return

    const cards = root.current.querySelectorAll<HTMLElement>(':scope > .card')
    const oldCard = cards[RIGHT_CARDS.indexOf(from)]
    const current = cards[RIGHT_CARDS.indexOf(active)]
    const body = current?.querySelector<HTMLElement>('.card-bd')
    const header = current?.querySelector<HTMLElement>('.card-hd')
    if (!oldCard || !current || !body || !header) return

    const animations: Animation[] = []
    // 上一张尚未显现时直接跳过退场，避免快速连按时短暂闪回。
    const exiting = startOpacity > 0.15
    if (exiting) {
      oldCard.dataset.railExit = ''
      const exit = oldCard.animate([
        { opacity: startOpacity, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(' + (-8 * sign) + 'px)' }
      ], { id: 'rail-exit', duration: 62, easing: 'ease-out', fill: 'forwards' })
      exit.onfinish = () => {
        delete oldCard.dataset.railExit
        exit.cancel()
      }
      animations.push(exit)
    }
    const enter = (el: HTMLElement, distance: number, delay: number) => el.animate([
      { opacity: 0, transform: 'translateY(' + (distance * sign) + 'px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { id: 'rail-enter', duration: 178, delay: exiting ? delay : 0, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'backwards' })
    const content = enter(body, 12, 60)
    animations.push(content, enter(header, 7, 54))
    return () => {
      interrupted.current = content.effect?.getComputedTiming().progress ?? 1
      for (const animation of animations) {
        animation.onfinish = null
        animation.cancel()
      }
      delete oldCard.dataset.railExit
    }
  }, [root, enabled, active])

  return wheelDirection
}
