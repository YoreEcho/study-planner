/**
 * V4.30：提醒小窗「按课程时段自动退场」—— 真跑行为测试
 *
 * ★ 背景（用户报的 bug）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   「有时候我上课回来，这节课已经结束了，但是提醒弹窗还在」
 *
 *   根因不是偶发 bug，而是**设计缺失**：提醒小窗从 V4.14 上线至今，
 *   全仓库**没有任何自动退场定时器**，只有三条手动关闭路径
 *   （`reminder:close` 点 × / `reminder:focusEntry` 点课程行 / 多条时的「关闭全部」）。
 *   用户直接去上课没点它，窗口就以 `alwaysOnTop: 'screen-saver'`
 *   挂在右下角直到手动关。
 *
 * ★ 本文件测的是**行为**，不是文本断言 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   ① 退场时刻计算（真跑纯函数）：
 *      advance 行 → 上课时刻失效 / start 行 → 下课时刻失效 /
 *      跨零点 +1440 / endTime 缺失兜底 / 已过期给宽限 / 无日期给 TTL
 *   ② 退场控制器（真跑 + 假时钟 + 假窗口）：
 *      到点裁剪过期行并重绘（静音）/ 全部退场隐藏窗口 /
 *      用户手动关过就不再弹回 / 窗口已销毁即终止
 *   ③ 接线静态断言（补「行为测试证明不了的那一环」）：
 *      主进程注入点、渲染层静音分支、类型字段、**IPC 通道数不变**
 *
 * ★ 为什么控制器能真跑 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   `electron/reminderExpiry.ts` 只 `import type` 引入类型（编译期擦除），
 *   运行时零 electron 依赖 → 单测能用普通假对象替代 BrowserWindow。
 *   （若直接运行时 import electron，会被 alias 到 tests/electron-stub.ts，
 *   那里面的 BrowserWindow 替身没有 isVisible()，根本测不了「手动关过」这条分支。）
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  REMINDER_ADVANCE_GRACE_MS,
  REMINDER_DEFAULT_TTL_MS,
  REMINDER_EXPIRY_GRACE_MS,
  REMINDER_FALLBACK_COURSE_MINUTES,
  aliveReminderRows,
  effectiveExpireAt,
  nextReminderExpiryDelay,
  planReminderExpiry,
  reminderBaseExpireAt
} from '../../src/lib/reminderExpiry'
import {
  ReminderExpiryController,
  type ReminderExpiryDeps,
  type ReminderWindowLike
} from '../../electron/reminderExpiry'
import type { ReminderLine, ReminderPayload } from '../../src/types'

const here = path.dirname(fileURLToPath(import.meta.url))
const mainSrc = fs.readFileSync(path.resolve(here, '../../electron/main.ts'), 'utf-8')
const reminderSrc = fs.readFileSync(path.resolve(here, '../../src/reminder.ts'), 'utf-8')
const typesSrc = fs.readFileSync(path.resolve(here, '../../src/types.ts'), 'utf-8')
const schedulerSrc = fs.readFileSync(path.resolve(here, '../../electron/scheduler.ts'), 'utf-8')
const ipcSrc = fs.readFileSync(path.resolve(here, '../../electron/ipc.ts'), 'utf-8')

// ============================================================
// 零、测试夹具
// ============================================================

/** 固定基准时刻（本地时区）：2026-10-26 10:00:00 */
const BASE = new Date('2026-10-26T10:00:00')
const BASE_MS = BASE.getTime()

/** '2026-10-26' 00:00 本地时刻的毫秒数（与 dayMinuteTs 同源口径） */
function dayBase(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00`).getTime()
}

/** 某日某 'HH:mm' 的绝对毫秒（与 reminderExpiry 的 dayMinuteTs 同口径） */
function tsOf(dateStr: string, hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return dayBase(dateStr) + (h * 60 + m) * 60_000
}

/** 构造一条提醒行 */
function line(over: Partial<ReminderLine> = {}): ReminderLine {
  return {
    entryId: 'e1',
    title: '高等数学',
    timeText: '10:00-11:00（现在开始）',
    kind: 'start',
    startTime: '10:00',
    endTime: '11:00',
    leadText: '现在',
    courseDate: '2026-10-26',
    ...over
  }
}

function payloadOf(lines: ReminderLine[]): ReminderPayload {
  return { id: 'p1', firedAt: new Date(BASE_MS).toISOString(), lines }
}

/** 假窗口：只实现控制器用到的两个方法 */
class FakeWindow implements ReminderWindowLike {
  destroyed = false
  visible = true
  isDestroyed(): boolean {
    return this.destroyed
  }
  isVisible(): boolean {
    return this.visible
  }
}

/** 假依赖：记录全部动作 */
function fakeDeps(win: ReminderWindowLike | null) {
  const calls: {
    hidden: number
    resized: number[]
    repositioned: number
    sent: ReminderPayload[]
  } = { hidden: 0, resized: [], repositioned: 0, sent: [] }
  const deps: ReminderExpiryDeps = {
    getWindow: () => win,
    hideWindow: () => {
      calls.hidden += 1
    },
    resizeWindow: (_w, n) => {
      calls.resized.push(n)
    },
    repositionWindow: () => {
      calls.repositioned += 1
    },
    sendPayload: (_w, p) => {
      calls.sent.push(p)
    }
  }
  return { deps, calls }
}

afterEach(() => {
  vi.useRealTimers()
})

// ============================================================
// 一、退场时刻计算（纯函数真跑）
// ============================================================
describe('退场时刻计算', () => {
  it('★ advance 行（课前）→ 上课开始时刻失效（+advance 宽限）', () => {
    const at = reminderBaseExpireAt('2026-10-26', 'advance', '10:00', '11:00')
    expect(at).toBe(tsOf('2026-10-26', '10:00') + REMINDER_ADVANCE_GRACE_MS)
  })

  it('★ start 行（上课）→ 下课时刻失效（这正是用户报的 bug 的正解）', () => {
    const at = reminderBaseExpireAt('2026-10-26', 'start', '10:00', '11:00')
    expect(at).toBe(tsOf('2026-10-26', '11:00'))
  })

  it('★ 跨零点（endTime < startTime）→ 下课时刻属次日（+1440 分钟）', () => {
    const at = reminderBaseExpireAt('2026-10-26', 'start', '23:00', '01:00')
    // 下课 01:00 属次日 → 当日分钟数 60 + 1440 = 1500
    expect(at).toBe(tsOf('2026-10-26', '01:00') + 1440 * 60_000)
    expect(new Date(at).getDate()).toBe(27)
    expect(new Date(at).getHours()).toBe(1)
  })

  it('★ endTime 缺失/非法 → 按 start + 兜底课时长推算', () => {
    const at = reminderBaseExpireAt('2026-10-26', 'start', '10:00', undefined)
    expect(at).toBe(tsOf('2026-10-26', '10:00') + REMINDER_FALLBACK_COURSE_MINUTES * 60_000)
    const bad = reminderBaseExpireAt('2026-10-26', 'start', '10:00', 'xx:yy')
    expect(bad).toBe(at)
  })

  it('★ courseDate 或 startTime 缺失 → 无法推算（返回 0）', () => {
    expect(reminderBaseExpireAt(undefined, 'start', '10:00', '11:00')).toBe(0)
    expect(reminderBaseExpireAt('2026-10-26', 'start', undefined, '11:00')).toBe(0)
    expect(reminderBaseExpireAt('2026-10-26', 'start', 'bad', '11:00')).toBe(0)
  })

  it('★ 行投递时已过期（补发的「错过的提醒」）→ 给宽限窗口，而不是瞬间消失', () => {
    const base = reminderBaseExpireAt('2026-10-26', 'start', '10:00', '11:00')
    // 投递时刻已晚于退场时刻
    expect(effectiveExpireAt(base, BASE_MS + 2 * 3600_000)).toBe(
      BASE_MS + 2 * 3600_000 + REMINDER_EXPIRY_GRACE_MS
    )
  })

  it('★ 退场时刻未知（无 courseDate）→ 按固定 TTL 兜底，绝不永挂', () => {
    expect(effectiveExpireAt(0, BASE_MS)).toBe(BASE_MS + REMINDER_DEFAULT_TTL_MS)
  })

  it('★ 行还没过期 → 退场时刻就是基础退场时刻（不缩也不扩）', () => {
    const base = reminderBaseExpireAt('2026-10-26', 'start', '10:00', '11:00')
    expect(effectiveExpireAt(base, BASE_MS)).toBe(base)
  })

  it('★ planReminderExpiry / aliveReminderRows / nextReminderExpiryDelay 三者口径一致', () => {
    const rows = planReminderExpiry(
      [
        line({ kind: 'start', startTime: '10:00', endTime: '11:00' }),
        line({ entryId: 'e2', kind: 'start', startTime: '12:00', endTime: '13:00' })
      ],
      BASE_MS
    )
    expect(rows).toHaveLength(2)
    // 10:00 那行在 11:00 失效，12:00 那行在 13:00 失效
    expect(rows[0].expireAt).toBe(tsOf('2026-10-26', '11:00'))
    expect(rows[1].expireAt).toBe(tsOf('2026-10-26', '13:00'))
    // 11:00 那一刻：第一行已死，第二行还活着
    const at11 = tsOf('2026-10-26', '11:00')
    expect(aliveReminderRows(rows, at11).map((r) => r.line.entryId)).toEqual(['e2'])
    // 下一次动作 = 第二行的退场时刻（还有 2 小时）
    expect(nextReminderExpiryDelay(rows, at11)).toBe(2 * 3600_000)
    // 全部退场后无下一次动作
    expect(nextReminderExpiryDelay(rows, tsOf('2026-10-26', '14:00'))).toBeNull()
  })
})

// ============================================================
// 二、退场控制器（真跑 + 假时钟 + 假窗口）
// ============================================================
describe('退场控制器', () => {
  it('★ 到点仍有存活行 → 裁剪过期行并重绘，且静音（noSound=true）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(
      payloadOf([
        line({ entryId: 'a', kind: 'start', startTime: '10:00', endTime: '11:00' }),
        line({ entryId: 'b', kind: 'start', startTime: '12:00', endTime: '13:00' })
      ])
    )

    // 推进到 11:00 → a 行退场，b 行还在
    vi.advanceTimersByTime(60 * 60_000)

    expect(calls.hidden, '还有存活行时不得隐藏窗口').toBe(0)
    expect(calls.resized, '应按剩余行数调整窗口高度').toEqual([1])
    expect(calls.repositioned, '高度变了要重新定位').toBe(1)
    expect(calls.sent).toHaveLength(1)
    expect(calls.sent[0].lines.map((l) => l.entryId)).toEqual(['b'])
    expect(calls.sent[0].noSound, '裁剪重绘不是新提醒 → 必须静音').toBe(true)

    // 再推进到 13:00 → 全部退场 → 隐藏窗口
    vi.advanceTimersByTime(2 * 60 * 60_000)
    expect(calls.hidden, '全部退场后必须隐藏窗口（用户 bug 的正解）').toBe(1)
  })

  it('★ 只有一行且到点 → 直接隐藏窗口（不再重绘）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    vi.advanceTimersByTime(60 * 60_000)

    expect(calls.hidden).toBe(1)
    expect(calls.sent).toHaveLength(0)
  })

  it('★ 用户手动关过（窗口不可见）→ 停止自动退场，绝不把窗口弹回来', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    win.visible = false // 用户点了 ×

    vi.advanceTimersByTime(60 * 60_000)

    expect(calls.hidden, '窗口已不可见，不该再 hide').toBe(0)
    expect(calls.sent, '不该再推 payload（否则等于弹回来）').toHaveLength(0)
    expect(ctrl.pending, '应终止退场计划').toBe(false)
  })

  it('★ 窗口已销毁 → 终止退场计划，不做任何动作', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    win.destroyed = true

    vi.advanceTimersByTime(60 * 60_000)

    expect(calls.hidden).toBe(0)
    expect(calls.sent).toHaveLength(0)
    expect(ctrl.pending).toBe(false)
  })

  it('★ 重复投递 → 旧计划被清掉，不会误伤新内容', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ entryId: 'old', kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    // 立刻重新投递一批（新的行退场更晚）
    ctrl.arm(payloadOf([line({ entryId: 'new', kind: 'start', startTime: '12:00', endTime: '13:00' })]))

    // 11:00 那一刻：旧计划若还在会误隐藏窗口；新计划不应动作
    vi.advanceTimersByTime(60 * 60_000)
    expect(calls.hidden, '旧计划的到点动作必须已被清掉').toBe(0)
    expect(calls.sent).toHaveLength(0)

    // 13:00 新计划才动作
    vi.advanceTimersByTime(2 * 60 * 60_000)
    expect(calls.hidden).toBe(1)
  })

  it('★ 空 payload（无行）→ 立即收起窗口，绝不留一扇空窗', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([]))
    expect(calls.hidden).toBe(1)
    expect(ctrl.pending).toBe(false)
  })

  it('★ clear() → 撤销一切退场动作（应用退出用）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    ctrl.clear()
    vi.advanceTimersByTime(2 * 60 * 60_000)

    expect(calls.hidden).toBe(0)
    expect(calls.sent).toHaveLength(0)
    expect(ctrl.pending).toBe(false)
  })

  it('★ 无 courseDate 的行 → 按 TTL 兜底退场（不会永挂）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE)
    const win = new FakeWindow()
    const { deps, calls } = fakeDeps(win)
    const ctrl = new ReminderExpiryController(deps)

    ctrl.arm(payloadOf([line({ courseDate: undefined, kind: 'start', startTime: '10:00', endTime: '11:00' })]))
    vi.advanceTimersByTime(REMINDER_DEFAULT_TTL_MS + 1000)

    expect(calls.hidden, '缺 courseDate 也必须退场').toBe(1)
  })
})

// ============================================================
// 三、接线（静态断言：补行为测试证明不了的那一环）
// ============================================================
describe('接线', () => {
  it('★ 主进程：showReminder 注入点必须 arm 退场计划', () => {
    const at = mainSrc.indexOf('showReminder: (payload: ReminderPayload)')
    expect(at, '应能找到 showReminder 注入点').toBeGreaterThan(-1)
    const body = mainSrc.slice(at, at + 900)
    expect(body, '投递后必须登记退场计划').toContain('reminderExpiry.arm(payload)')
    // 既有顺序护栏仍在：先定尺寸 → 再定位 → 再 send
    const iSize = body.indexOf('setContentSize(REMINDER_WIDTH, reminderHeightFor(payload.lines.length))')
    const iPos = body.indexOf('showReminderWindowAtBottomRight(reminderWindow)')
    const iSend = body.indexOf('sendReminderShow(reminderWindow, payload)')
    expect(iSize).toBeGreaterThan(-1)
    expect(iSize).toBeLessThan(iPos)
    expect(iPos).toBeLessThan(iSend)
  })

  it('★ 主进程：退场控制器必须注入窗口操作（隐藏 / 改尺寸 / 定位 / 推送）', () => {
    expect(mainSrc, '必须实例化 ReminderExpiryController').toContain('new ReminderExpiryController(')
    expect(mainSrc, '隐藏窗口').toContain('hideWindow')
    expect(mainSrc, '按剩余行数改尺寸').toContain('reminderHeightFor(lineCount)')
    expect(mainSrc, '重新定位').toContain('repositionWindow')
    expect(mainSrc, '推 payload').toContain('sendPayload')
    // 退场时也必须按内容区量尺寸（与挂件的 getBounds 坑同类）
    expect(mainSrc).toContain('setContentSize(REMINDER_WIDTH, reminderHeightFor(lineCount))')
  })

  it('★ 主进程：退出时必须撤销退场定时器', () => {
    const at = mainSrc.indexOf("app.on('before-quit'")
    expect(at).toBeGreaterThan(-1)
    const body = mainSrc.slice(at, at + 400)
    expect(body, '退出前要 clear 掉定时器').toContain('reminderExpiry.clear()')
  })

  it('★ 渲染层：noSound 的重绘不得播声', () => {
    expect(reminderSrc, '必须处理 noSound').toContain('payload.noSound')
    const at = reminderSrc.indexOf('onReminderShow((payload) =>')
    expect(at).toBeGreaterThan(-1)
    const body = reminderSrc.slice(at, at + 300)
    expect(body, '静音判断必须在 playSound 之前 return').toMatch(
      /noSound[\s\S]{0,120}return[\s\S]{0,80}playSound/
    )
  })

  it('★ 类型层：courseDate 与 noSound 必须是 optional（不破坏既有构造点）', () => {
    expect(typesSrc).toMatch(/courseDate\?:\s*string/)
    expect(typesSrc).toMatch(/noSound\?:\s*boolean/)
  })

  it('★ scheduler：buildLine 必须填 courseDate（否则退场时刻无从推算）', () => {
    expect(schedulerSrc).toMatch(/courseDate/)
    expect(schedulerSrc, 'buildLine 必须接收 courseDate 参数').toMatch(
      /function buildLine\([\s\S]{0,200}courseDate:\s*string/
    )
  })

  it('★★ 本次改动不得新增任何 IPC 通道（通道数是冻结契约）', () => {
    // reminder:* 通道集合必须与 V4.14 以来完全一致：
    //   close（渲染→主）/ focusEntry（渲染→主）/ show（主→渲染事件）
    const remChannels = [...ipcSrc.matchAll(/'(reminder:[a-zA-Z]+)'/g)].map((m) => m[1])
    expect(new Set(remChannels)).toEqual(new Set(['reminder:close', 'reminder:focusEntry', 'reminder:show']))
    // 渲染层不得自造通道（只能经 preload 白名单走）
    expect(reminderSrc).not.toMatch(/'reminder:[a-zA-Z]+'/)
    // 主进程也不得新造通道（reminder:show 由 ipc.ts 的 sendReminderShow 统一发）
    const mainChannels = [...mainSrc.matchAll(/'(reminder:[a-zA-Z]+)'/g)].map((m) => m[1])
    expect(mainChannels).toEqual([])
  })
})
