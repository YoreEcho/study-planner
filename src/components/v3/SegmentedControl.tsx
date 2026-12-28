/**
 * 分段控件（V3 T03 / §5.1）
 * 受控组件：{ value, options, onChange }。
 * 样式完全由 v3.css 的 .seg / .seg > span(.on) 提供，选中态文字色读取 var(--brand)。
 *
 * ★ 键盘可达性（2026-10-06 补）：改用 Roving Tabindex + 方向键。
 *
 *   原实现三个缺陷：
 *   ① 每个选项都写死 tabIndex={0} → Tab 键要按 N 次才能穿过整个控件，
 *      而选项通常只有 2~4 个、且每项都等价，标准做法是**整个控件只占一个 Tab 位**；
 *   ② 只有 Enter/Space，没有 ←→ / Home / End ——
 *      role="tablist" 的 ARIA 规范明确要求方向键在 tab 间移动，
 *      屏幕阅读器用户按方向键时若无响应，会认为控件卡死；
 *   ③ 无 cursor: pointer（样式在 v3.css .seg span，本次一并核对）。
 *
 *   Roving Tabindex 规则：只有**选中项** tabIndex=0，其余为 -1。
 *   这样 Tab 一次即进入控件（落在当前选中项上），方向键在内部循环移动，
 *   且移动即选中 —— 与原生 select / Tabs 的行为一致。
 *
 * ★ 弹性高亮（2026-12-23，学习 DawnUI 07·26 Elastic Tabs）：
 *   选中态白色底改为独立的 .seg-pill，由双边缘弹簧驱动（前沿硬、后沿软），
 *   切换时先拉伸跨过目标再收拢；选项文字与 aria/roving 语义完全不变。
 *   窗口隐藏或失焦时直接吸附，不启动 rAF。
 */
import React from 'react'
import { useElasticHighlight } from '../../lib/useElasticHighlight'

export interface SegOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  value: T
  options: ReadonlyArray<SegOption<T>>
  onChange: (value: T) => void
  className?: string
}

export default function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className
}: SegmentedControlProps<T>): React.ReactElement {
  // 兜底：若传入的 value 不在 options 内（数据不同步），回落到首项，
  // 否则 roving 会把所有 tabIndex 设成 -1 —— 控件将完全无法用键盘进入。
  const safeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  )
  const current = options[safeIndex]

  // 弹性高亮驱动抽到共享 hook，FrontierCard 的按钮版分段复用同一套弹簧
  const { rootRef, pillRef, itemRefs: tabRefs } =
    useElasticHighlight<HTMLDivElement>(safeIndex, options.length)

  const select = (index: number): void => {
    tabRefs.current[index]?.focus({ preventScroll: true })
    onChange(options[index].value)
  }

  /** 方向键在选项间循环移动，并立即选中（原生 Tabs 的行为） */
  const move = (delta: number): void => {
    if (options.length === 0) return
    const next = (safeIndex + delta + options.length) % options.length
    select(next)
  }

  const handleKeyDown = (e: React.KeyboardEvent, index: number): void => {
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault()
        move(1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault()
        move(-1)
        break
      case 'Home':
        e.preventDefault()
        select(0)
        break
      case 'End':
        e.preventDefault()
        select(options.length - 1)
        break
      case 'Enter':
      case ' ':
        // Enter/Space 保留：方向键只移动焦点不会改变选中（此处是移动即选中，
        // 但显式处理仍更稳妥，且 Space 在部分环境不会触发 Arrow 系列）
        e.preventDefault()
        onChange(options[index].value)
        break
      default:
        break
    }
  }

  return (
    <div ref={rootRef} className={`seg${className ? ` ${className}` : ''}`} role="tablist" aria-label="分段切换">
      {/* 弹性白色高亮：aria-hidden，位于选项下方，不参与 Tab 序列 */}
      <div ref={pillRef} className="seg-pill" aria-hidden="true" />
      {options.map((o, i) => {
        const active = i === safeIndex
        return (
          <span
            key={o.value}
            ref={(el) => { tabRefs.current[i] = el }}
            role="tab"
            aria-selected={active}
            // ★ Roving Tabindex：只有当前项可 Tab 进入，其余 -1。
            //   全部写 0 是最常见的错误做法 —— 会让 Tab 序列被 N 个等价项占满。
            tabIndex={active ? 0 : -1}
            className={active ? 'on' : ''}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => handleKeyDown(e, i)}
          >
            {o.label}
          </span>
        )
      })}
      {/* 无 JS 时也能读出当前值（screen reader 会播报 aria-selected，此处补一个可见文本兜底） */}
      <span className="sr-only" aria-live="polite">
        当前：{current ? current.label : ''}
      </span>
    </div>
  )
}
