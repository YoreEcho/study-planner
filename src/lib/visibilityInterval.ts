/** Run only when the native window and document are both visible.
 * Showing the window starts a fresh period. Missed rotations are never replayed.
 */
export function visibilityInterval(
  page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>,
  readVisible: () => Promise<boolean>,
  subscribe: (listener: (visible: boolean) => void) => () => void,
  period: number,
  tick: () => void
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  let receivedEvent = false
  let visible = false

  function sync(): void {
    if (disposed || !visible || page.hidden) {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
    } else if (timer === undefined) {
      timer = setInterval(() => {
        if (!disposed && visible && !page.hidden) tick()
      }, period)
    }
  }

  const off = subscribe(value => {
    receivedEvent = true
    visible = value
    sync()
  })
  page.addEventListener('visibilitychange', sync)
  // Subscribe first. A newer hide/show event wins over a late startup response.
  void readVisible().then(value => {
    if (disposed || receivedEvent) return
    visible = value
    sync()
  }).catch(() => { /* Remain paused until a native visibility event. */ })

  return () => {
    disposed = true
    off()
    page.removeEventListener('visibilitychange', sync)
    sync()
  }
}
