/**
 * 分段控件（V3 T03 / §5.1）
 * 受控组件：{ value, options, onChange }。
 * 样式完全由 v3.css 的 .seg / .seg > span(.on) 提供，选中态文字色读取 var(--brand)。
 */
import React from 'react'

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
  return (
    <div className={`seg${className ? ` ${className}` : ''}`} role="tablist" aria-label="分段切换">
      {options.map((o) => {
        const active = o.value === value
        return (
          <span
            key={o.value}
            role="tab"
            aria-selected={active}
            tabIndex={0}
            className={active ? 'on' : ''}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onChange(o.value)
              }
            }}
          >
            {o.label}
          </span>
        )
      })}
    </div>
  )
}
