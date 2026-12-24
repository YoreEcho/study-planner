/**
 * 弹性动画内核（学习自 DawnUI 07·26 Elastic Tabs / 07·30 Elastic Switch 的弹簧思路）
 *
 * 与常见的「固定时长 cubic-bezier」不同，这里用二阶弹簧积分：
 *   a = -k * (x - to) - d * v
 *   v += a * dt;  x += v * dt
 * 每帧拆成 ≤4ms 子步（半隐式欧拉），因此掉帧时不会发散，且速度连续 ——
 * 中途改目标不会「重新起跑」，而是自然继承当前动能。
 *
 * 双边缘拉伸：前沿弹簧更硬（k=520, d=38），后沿更软（k=150, d=21），
 * 于是高亮块先跨过目标、再收拢到新位置，比整块平移更有「被手指带着走」的手感。
 *
 * 参考：DawnUI MCP（mcp.csuyincs.dpdns.org），PolyForm-Noncommercial-1.0.0，
 * Copyright 2026 清晨方白晓 (Fang Baixiao in the morning)。本文件为独立实现；
 * 若后续用于商业分发，请先确认该参考来源的授权边界。
 */

export interface SpringPreset {
  readonly k: number
  readonly d: number
}

/** 前沿：快速跃向目标，阻尼偏高以免过冲失控 */
export const SPRING_LEAD: SpringPreset = { k: 520, d: 38 }
/** 后沿：慢半拍跟上，制造拉伸 */
export const SPRING_TRAIL: SpringPreset = { k: 150, d: 21 }
/** 轻弹：用于一般位移/缩放 */
export const SPRING_SOFT: SpringPreset = { k: 110, d: 19 }
/** 干脆：用于快速吸附 */
export const SPRING_SNAP: SpringPreset = { k: 420, d: 34 }

/** 半隐式欧拉弹簧，单位：秒 / 像素 */
export class Spring {
  k: number
  d: number
  v = 0
  x: number
  to: number

  constructor(initial: number, preset: SpringPreset = SPRING_SOFT) {
    this.x = this.to = initial
    this.k = preset.k
    this.d = preset.d
  }

  set(to: number): this {
    this.to = to
    return this
  }

  snap(to: number): this {
    this.x = this.to = to
    this.v = 0
    return this
  }

  step(dt: number): number {
    const safe = Math.min(Math.max(dt, 0), 0.1)
    const steps = Math.max(1, Math.ceil(safe / 0.004))
    const h = safe / steps
    for (let i = 0; i < steps; i++) {
      const a = -this.k * (this.x - this.to) - this.d * this.v
      this.v += a * h
      this.x += this.v * h
    }
    return this.x
  }

  get rest(): boolean {
    return Math.abs(this.x - this.to) < 0.002 && Math.abs(this.v) < 0.002
  }
}

/** 越界渐进阻尼（拖动手势超过端点时仍有「拉不动但跟手」的反馈） */
export function rubber(value: number, min: number, max: number, a = 0.35): number {
  if (value < min) return min - ((min - value) * a) / (1 + (min - value) * 0.02)
  if (value > max) return max + ((value - max) * a) / (1 + (value - max) * 0.02)
  return value
}

export interface ElasticEdges {
  left: number
  width: number
  settled: boolean
}

/** 双边缘弹性高亮：前沿先跃过去，后沿随后跟上，宽度自然拉伸再收拢 */
export class ElasticHighlight {
  private readonly left: Spring
  private readonly right: Spring

  constructor(left: number, right: number) {
    this.left = new Spring(left, SPRING_TRAIL)
    this.right = new Spring(right, SPRING_LEAD)
  }

  setTarget(left: number, right: number): void {
    const movingRight = left >= this.left.to
    const lead = movingRight ? SPRING_LEAD : SPRING_TRAIL
    const trail = movingRight ? SPRING_TRAIL : SPRING_LEAD
    this.left.k = trail.k
    this.left.d = trail.d
    this.right.k = lead.k
    this.right.d = lead.d
    this.left.set(left)
    this.right.set(right)
  }

  snap(left: number, right: number): ElasticEdges {
    this.left.snap(left)
    this.right.snap(right)
    return { left: this.left.x, width: Math.max(0, this.right.x - this.left.x), settled: true }
  }

  step(dt: number): ElasticEdges {
    this.left.step(dt)
    this.right.step(dt)
    return {
      left: this.left.x,
      width: Math.max(0, this.right.x - this.left.x),
      settled: this.left.rest && this.right.rest
    }
  }
}
