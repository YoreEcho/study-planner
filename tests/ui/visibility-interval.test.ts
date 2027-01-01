import { afterEach, expect, it, vi } from 'vitest'
import { visibilityInterval } from '../../src/lib/visibilityInterval'

afterEach(() => { vi.useRealTimers() })

function setup() {
  vi.useFakeTimers()
  const page = Object.assign(new EventTarget(), {hidden:false})
  const tick = vi.fn()
  const off = vi.fn()
  let signal!: (v:boolean) => void
  let resolve!: (v:boolean) => void
  const stop = visibilityInterval(page, () => new Promise<boolean>(r => {resolve=r}),
    fn => { signal=fn; return off }, 1000, tick)
  const hide = (v:boolean) => {
    page.hidden=v
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return {stop, tick, off, signal, resolve, hide}
}

it('defers hidden startup and resumes with one full period, including repeated shows', async () => {
  const {stop,tick,off,signal,resolve,hide}=setup()
  resolve(false)
  await vi.advanceTimersByTimeAsync(3000)
  expect(vi.getTimerCount()).toBe(0)
  signal(true)
  vi.advanceTimersByTime(800)
  signal(true)
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(200)
  expect(tick).toHaveBeenCalledTimes(1)
  hide(true)
  expect(vi.getTimerCount()).toBe(0)
  signal(false)
  hide(false)
  vi.advanceTimersByTime(3000)
  signal(true)
  vi.advanceTimersByTime(999)
  expect(tick).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(tick).toHaveBeenCalledTimes(2)
  stop()
  expect(off).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('a late visibility query cannot restart after native hide or disposal', async () => {
  for (const dispose of [false,true]) {
    const {stop,tick,signal,resolve}=setup()
    if (dispose) stop()
    else signal(false)
    resolve(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(tick).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    if (!dispose) stop()
  }
})
