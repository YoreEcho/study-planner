/**
 * 提醒小窗自动退场控制器（V4.30）
 * =============================================================
 * ★ 解决的问题 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   用户报：「有时候我上课回来，这节课已经结束了，但是提醒弹窗还在」。
 *
 *   根因是**设计缺失**（不是偶发 bug）：提醒小窗从 V4.14 上线至今，
 *   全仓库没有任何自动退场定时器，只有三条手动关闭路径
 *   （点 × / 点课程行 / 多条时的「关闭全部」）。用户直接去上课没点它，
 *   窗口就以 `alwaysOnTop: 'screen-saver'` 挂在右下角直到手动关。
 *
 * ★ 退场语义（按行粒度）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   advance 行（课前，如「10 分钟后开始」）→ 上课开始时刻失效
 *   start   行（上课，如「现在开始」）    → 下课时刻失效
 *   同一分钟可能合并多门课，各行退场时刻不同 → **逐行退场**：
 *   到点移除该行并重绘（不播声），剩余行继续显示；全部退场才隐藏窗口。
 *
 * ★ 为什么单独成文件 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   窗口生命周期逻辑若塞进 `electron/main.ts`（已 1100+ 行），
 *   就只能靠「读源码 + 文本断言」来测 —— 而文本断言证明不了
 *   「到点真的会退场」。这里把**决策**抽成纯函数（src/lib/reminderExpiry.ts），
 *   把**动作**抽成本控制器并用依赖注入（窗口由 main.ts 注入），
 *   于是 vitest 可以在 node 环境真跑整个退场流程。
 *
 * ★ 为什么用依赖注入而不是直接 import electron ━━━━━━━━━━━━━━━
 *   本文件只用 `import type` 引入类型（编译期擦除），
 *   运行时零 electron 依赖 → 单测里能用普通假对象替代 BrowserWindow。
 */
import type { ReminderPayload } from '../src/types'
import {
  aliveReminderRows,
  nextReminderExpiryDelay,
  planReminderExpiry,
  type ReminderExpiryRow
} from '../src/lib/reminderExpiry'

/**
 * 提醒窗的最小结构面（真实 `BrowserWindow` 天然满足）。
 * 只声明本控制器真正用到的方法 → 单测可用普通对象替身。
 */
export interface ReminderWindowLike {
  isDestroyed(): boolean
  /** 窗口当前是否可见（用户手动关过 → false） */
  isVisible(): boolean
}

export interface ReminderExpiryDeps {
  /** 取当前提醒窗（未创建 / 已销毁 → null） */
  getWindow: () => ReminderWindowLike | null
  /** 隐藏窗口（全部行退场时调用） */
  hideWindow: (win: ReminderWindowLike) => void
  /** 按剩余行数调整窗口高度（窗口 resizable:false，只有主进程能改尺寸） */
  resizeWindow: (win: ReminderWindowLike, lineCount: number) => void
  /** 重新定位到右下角（高度变了 → 坐标要重算） */
  repositionWindow: (win: ReminderWindowLike) => void
  /** 把裁剪后的 payload 推给渲染层重绘 */
  sendPayload: (win: ReminderWindowLike, payload: ReminderPayload) => void
}

export class ReminderExpiryController {
  private timer: ReturnType<typeof setTimeout> | null = null
  private rows: ReminderExpiryRow[] = []
  private payload: ReminderPayload | null = null

  constructor(private readonly deps: ReminderExpiryDeps) {}

  /**
   * 投递一批新提醒 → 重置退场计划。
   *
   * ★ 每次新投递都会**清掉旧定时器**：同一分钟合并 / 连续多次提醒
   *   不会互相干扰（旧计划的到点动作不会误伤新内容）。
   */
  arm(payload: ReminderPayload): void {
    this.clearTimer()
    this.payload = payload
    this.rows = planReminderExpiry(payload.lines, Date.now())
    // 空 payload（无行）→ 没有任何可退场的行 → 直接收起窗口，绝不留一扇空窗
    if (this.rows.length === 0) {
      const win = this.deps.getWindow()
      if (win && !win.isDestroyed() && win.isVisible()) this.deps.hideWindow(win)
      this.payload = null
      return
    }
    this.armTimer()
  }

  /** 撤销一切退场动作（应用退出 / 手动关闭后调用） */
  clear(): void {
    this.clearTimer()
    this.rows = []
    this.payload = null
  }

  /** 当前是否还有待退场的行（诊断 / 测试用） */
  get pending(): boolean {
    return this.rows.length > 0
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** 排下一次动作的定时器（对齐到最近的退场时刻） */
  private armTimer(): void {
    const delay = nextReminderExpiryDelay(this.rows, Date.now())
    if (delay === null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.onExpire()
    }, delay)
  }

  /**
   * 到点：移除已过期行 → 有剩余则重绘（不播声）→ 无剩余则隐藏窗口。
   */
  private onExpire(): void {
    const win = this.deps.getWindow()
    if (!win || win.isDestroyed()) {
      this.clear()
      return
    }
    // ★ 用户手动关过 → 窗口不可见 → 停止自动退场，绝不把它「弹回来」
    if (!win.isVisible()) {
      this.clear()
      return
    }

    const now = Date.now()
    const alive = aliveReminderRows(this.rows, now)
    if (alive.length === 0) {
      // 全部退场 → 收起窗口（这正是用户报的那个 bug 的正解）
      this.deps.hideWindow(win)
      this.clear()
      return
    }

    // 仍有存活行 → 剪掉过期行并重绘（noSound：剪枝不该「叮」一声）
    this.rows = alive
    const lines = alive.map((r) => r.line)
    const base = this.payload
    const next: ReminderPayload = {
      id: base?.id ?? '',
      firedAt: base?.firedAt ?? new Date().toISOString(),
      lines,
      noSound: true
    }
    this.payload = next
    // 顺序不能反：先定尺寸 → 再定位 → 最后推给渲染层
    this.deps.resizeWindow(win, lines.length)
    this.deps.repositionWindow(win)
    this.deps.sendPayload(win, next)
    this.armTimer()
  }
}
