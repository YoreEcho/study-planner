/**
 * 统一日期 / 时间滚轮选择器。
 *
 * - 触发器是普通按钮（不是 input[type=date/time]），点击后弹出带遮罩的居中窗口
 * - 年 / 月 / 日 或 时 / 分 多列滚轮；支持鼠标滚轮、拖拽（轻微惯性后吸附最近项）、键盘 ↑↓ PgUp PgDn Home End
 * - 只有点击「确定」才把草稿通过 onChange 交给表单；「取消」/ Esc / 点击遮罩不改值
 * - 通过 portal 挂到 document.body，供主窗口、设置页、MUI Dialog、小尺寸桌面挂件共用
 */
import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'
import { todayStr } from '../lib/dateUtils'
import {
  WHEEL_CENTER_INDEX,
  WHEEL_ITEM_HEIGHT,
  WHEEL_VIEW_HEIGHT,
  clampDateParts,
  formatDateParts,
  formatTimeParts,
  getDateColumnOptions,
  pad2,
  parseDateBound,
  parseDateValue,
  parseTimeValue,
  rangeNumbers,
  setDatePart,
  setTimePart,
  toWheelOptions,
  wheelIndexFromOffset,
  wheelOffsetForIndex,
  wheelTargetIndexFromFling,
  type DateParts,
  type TimeParts,
  type WheelOption
} from '../lib/wheelPicker'
import '../theme/wheel-picker.css'

export type WheelPickerMode = 'date' | 'time'

export interface WheelSelectOption {
  value: string
  label: string
}

export interface WheelPickerFieldProps {
  mode: WheelPickerMode
  value: string
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  className?: string
  style?: CSSProperties
  min?: string
  max?: string
  disabled?: boolean
  /** 是否在弹窗底部提供「清空」：原先允许留空的字段必须保留此能力 */
  allowClear?: boolean
  fallbackValue?: string
  /** 若提供 label，则渲染成带浮动标签的描边框（用于替代表单里的 MUI TextField） */
  label?: string
  helperText?: string
  error?: boolean
  /** 通透模式：不画边框/背景（用于将来自定义外框时保留） */
  bare?: boolean
}

interface WheelColumnProps {
  options: WheelOption[]
  value: number
  onChange: (value: number) => void
  label: string
  width: number
  autoFocus?: boolean
}

const WHEEL_BOUND_EDGE = 0.32

/** 单列滚轮：拖拽时直接更新偏移（无 transition），松手后按投影速度吸附到最近项。 */
const WheelColumn: React.FC<WheelColumnProps> = ({ options, value, onChange, label, width, autoFocus }) => {
  const colRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [offset, setOffsetState] = useState(0)
  const [dragging, setDragging] = useState(false)

  const offsetRef = useRef(0)
  const draggingRef = useRef(false)
  const optionsRef = useRef(options)
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  optionsRef.current = options
  valueRef.current = value
  onChangeRef.current = onChange

  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  )
  const selectedIndexRef = useRef(selectedIndex)
  selectedIndexRef.current = selectedIndex
  const targetIndexRef = useRef(selectedIndex)

  const setOffset = (next: number): void => {
    offsetRef.current = next
    setOffsetState(next)
  }

  const emitIndex = (rawIndex: number): void => {
    const opts = optionsRef.current
    if (opts.length === 0) return
    const index = Math.max(0, Math.min(opts.length - 1, Math.round(rawIndex)))
    targetIndexRef.current = index
    setOffset(wheelOffsetForIndex(index))
    const nextValue = opts[index].value
    if (nextValue !== valueRef.current) onChangeRef.current(nextValue)
  }

  const stepBy = (delta: number): void => {
    const count = optionsRef.current.length
    if (count === 0) return
    const base = Math.max(0, Math.min(count - 1, targetIndexRef.current))
    const next = Math.max(0, Math.min(count - 1, base + delta))
    if (next !== base) emitIndex(next)
  }

  const stepByRef = useRef(stepBy)
  stepByRef.current = stepBy

  // 父组件传入的已确认值变化 / 边界夹紧 / 候选列表变化后，轨道对齐到当前值。
  // 不加依赖数组：React 在每次提交后都会调用它；拖拽期间跳过，避免和指针抢夺位置。
  useLayoutEffect(() => {
    if (draggingRef.current) return
    const opts = optionsRef.current
    const idx = Math.max(
      0,
      opts.findIndex((o) => o.value === value)
    )
    targetIndexRef.current = idx
    const target = wheelOffsetForIndex(idx)
    if (Math.abs(offsetRef.current - target) > 0.01) {
      offsetRef.current = target
      setOffsetState(target)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })

  // 鼠标滚轮用原生非 passive 监听，才能 preventDefault 阻止外层滚动；
  // React 的 onWheel 在部分环境是 passive，无法可靠阻止页面跟着滚。
  useEffect(() => {
    const el = colRef.current
    if (!el) return
    let accum = 0
    let resetTimer: number | null = null
    const clearAccum = (): void => {
      accum = 0
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer)
        resetTimer = null
      }
    }
    const onWheel = (ev: WheelEvent): void => {
      if (ev.ctrlKey) return
      ev.preventDefault()
      ev.stopPropagation()
      const dy =
        ev.deltaMode === 1
          ? ev.deltaY * WHEEL_ITEM_HEIGHT
          : ev.deltaMode === 2
            ? ev.deltaY * WHEEL_VIEW_HEIGHT
            : ev.deltaY
      if (!Number.isFinite(dy) || dy === 0) return
      // 鼠标一格通常 |dy| ≥ 60～120：直接走一步；触控板的小步事件在 24px 阈值内累积后再走一步。
      if (Math.abs(dy) >= 48) {
        clearAccum()
        stepByRef.current(Math.sign(dy))
        return
      }
      accum += dy
      if (Math.abs(accum) >= 24) {
        stepByRef.current(Math.sign(accum))
        accum = 0
      }
      if (resetTimer !== null) window.clearTimeout(resetTimer)
      resetTimer = window.setTimeout(() => {
        accum = 0
        resetTimer = null
      }, 140)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (resetTimer !== null) window.clearTimeout(resetTimer)
    }
  }, [])

  useEffect(() => {
    if (autoFocus) colRef.current?.focus({ preventScroll: true })
  }, [autoFocus])

  const dragRef = useRef<{
    pointerId: number
    startY: number
    startOffset: number
    lastY: number
    lastT: number
    velocity: number
    moved: boolean
  } | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (optionsRef.current.length === 0) return
    const el = colRef.current
    const track = trackRef.current
    if (!el || !track) return
    e.preventDefault()
    e.stopPropagation()
    el.focus({ preventScroll: true })

    // 若上一次吸附动画还在进行，接住当前视觉位置，避免起点跳变。
    let startOffset = offsetRef.current
    try {
      const matrix = window.getComputedStyle(track).transform
      if (matrix && matrix !== 'none') {
        const m = new DOMMatrixReadOnly(matrix)
        if (Number.isFinite(m.m42)) startOffset = m.m42
      }
    } catch {
      /* getComputedStyle 不可用时退回 state 里的目标偏移 */
    }
    draggingRef.current = true
    setDragging(true)
    setOffset(startOffset)
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startOffset,
      lastY: e.clientY,
      lastT: performance.now(),
      velocity: 0,
      moved: false
    }
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* 某些环境不支持 pointer capture；仍可依靠普通 pointermove 工作 */
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const opts = optionsRef.current
    if (opts.length === 0) return
    const now = performance.now()
    const dy = e.clientY - drag.startY
    if (!drag.moved && Math.abs(dy) > 3) drag.moved = true
    const dt = Math.max(1, now - drag.lastT)
    const instVelocity = (e.clientY - drag.lastY) / dt
    drag.velocity = drag.velocity * 0.62 + instVelocity * 0.38
    drag.lastY = e.clientY
    drag.lastT = now

    const minOffset = wheelOffsetForIndex(opts.length - 1)
    const maxOffset = wheelOffsetForIndex(0)
    let next = drag.startOffset + dy
    // 越界橡皮筋：拉过头的部分只跟手 32%，松手后自动弹回边界。
    if (next > maxOffset) next = maxOffset + (next - maxOffset) * WHEEL_BOUND_EDGE
    else if (next < minOffset) next = minOffset + (next - minOffset) * WHEEL_BOUND_EDGE
    setOffset(next)
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, canceled: boolean): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    draggingRef.current = false
    setDragging(false)
    const el = colRef.current
    try {
      el?.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    const opts = optionsRef.current
    if (!el || opts.length === 0) return

    let targetIndex: number
    if (canceled) {
      targetIndex = wheelIndexFromOffset(offsetRef.current, opts.length)
    } else if (!drag.moved) {
      // 没有拖动，视为点击了某一行：按手指/鼠标落点所在的行选中。
      const rect = el.getBoundingClientRect()
      const localY = e.clientY - rect.top
      const clicked = Math.round((localY - WHEEL_ITEM_HEIGHT / 2 - drag.startOffset) / WHEEL_ITEM_HEIGHT)
      targetIndex = Math.max(0, Math.min(opts.length - 1, clicked))
    } else {
      const stale = performance.now() - drag.lastT > 80
      const velocity = stale ? 0 : drag.velocity
      targetIndex = wheelTargetIndexFromFling(offsetRef.current, velocity, opts.length)
    }
    emitIndex(targetIndex)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const count = optionsRef.current.length
    if (count === 0) return
    if (e.key === 'ArrowUp') stepBy(-1)
    else if (e.key === 'ArrowDown') stepBy(1)
    else if (e.key === 'PageUp') stepBy(-5)
    else if (e.key === 'PageDown') stepBy(5)
    else if (e.key === 'Home') emitIndex(0)
    else if (e.key === 'End') emitIndex(count - 1)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const activeIndex = Math.max(
    0,
    Math.min(
      options.length - 1,
      Math.round(WHEEL_CENTER_INDEX - offset / WHEEL_ITEM_HEIGHT)
    )
  )

  return (
    <div
      ref={colRef}
      className={`wheel-col${dragging ? ' is-dragging' : ''}`}
      style={{ width }}
      role="listbox"
      aria-label={label}
      aria-activedescendant={`wheel-${label}-${activeIndex}-${options[activeIndex]?.value ?? ''}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finishDrag(e, false)}
      onPointerCancel={(e) => finishDrag(e, true)}
    >
      <div
        ref={trackRef}
        className="wheel-col-track"
        style={{ transform: `translate3d(0, ${offset}px, 0)` }}
        aria-hidden="false"
      >
        {options.map((opt, index) => (
          <div
            key={opt.value}
            id={`wheel-${label}-${index}-${opt.value}`}
            className={`wheel-item${index === activeIndex ? ' is-active' : ''}`}
            role="option"
            aria-selected={index === activeIndex}
            draggable={false}
          >
            {opt.label}
          </div>
        ))}
      </div>
    </div>
  )
}

interface WheelDialogProps {
  mode: WheelPickerMode
  value: string
  min?: string
  max?: string
  fallbackValue?: string
  allowClear?: boolean
  onConfirm: (value: string) => void
  onClear: () => void
  onCancel: () => void
}

const WheelDialog: React.FC<WheelDialogProps> = ({
  mode,
  value,
  min,
  max,
  fallbackValue,
  allowClear,
  onConfirm,
  onClear,
  onCancel
}) => {
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const minParts = parseDateBound(min)
  const maxParts = parseDateBound(max)

  const [dateParts, setDateParts] = useState<DateParts>(() => {
    const fallback = parseDateBound(fallbackValue) ?? parseDateBound(todayStr()) ?? { year: 2026, month: 9, day: 7 }
    return clampDateParts(parseDateValue(value, fallback), minParts, maxParts)
  })
  const [timeParts, setTimeParts] = useState<TimeParts>(() => {
    const fallback = parseTimeValue(fallbackValue, { hour: 8, minute: 0 })
    return parseTimeValue(value, fallback)
  })

  // 遮罩上非滚轮区域的滚轮事件也 preventDefault，避免底下的设置页跟着滚动。
  useEffect(() => {
    const el = overlayRef.current
    if (!el) return
    const stop = (ev: WheelEvent): void => {
      const target = ev.target as Element | null
      if (!target || !target.closest('.wheel-col')) ev.preventDefault()
    }
    el.addEventListener('wheel', stop, { passive: false })
    return () => el.removeEventListener('wheel', stop)
  }, [])

  const preview = mode === 'date' ? formatDateParts(dateParts) : formatTimeParts(timeParts)

  const confirm = (): void => {
    if (mode === 'date') {
      onConfirm(formatDateParts(clampDateParts(dateParts, minParts, maxParts)))
    } else {
      onConfirm(formatTimeParts(timeParts))
    }
  }

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) onCancel()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }

  const dateYearOptions = getDateColumnOptions(dateParts, 'year', minParts, maxParts)
  const dateMonthOptions = getDateColumnOptions(dateParts, 'month', minParts, maxParts)
  const dateDayOptions = getDateColumnOptions(dateParts, 'day', minParts, maxParts)
  const timeHourOptions = rangeNumbers(0, 23)
  const timeMinuteOptions = rangeNumbers(0, 59)

  const dateColumns = [
    {
      key: 'year' as const,
      label: '年',
      width: 84,
      options: toWheelOptions(dateYearOptions),
      value: dateParts.year,
      onChange: (v: number) => setDateParts((prev) => setDatePart(prev, 'year', v, minParts, maxParts))
    },
    {
      key: 'month' as const,
      label: '月',
      width: 56,
      options: toWheelOptions(dateMonthOptions, pad2),
      value: dateParts.month,
      onChange: (v: number) => setDateParts((prev) => setDatePart(prev, 'month', v, minParts, maxParts))
    },
    {
      key: 'day' as const,
      label: '日',
      width: 56,
      options: toWheelOptions(dateDayOptions, pad2),
      value: dateParts.day,
      onChange: (v: number) => setDateParts((prev) => setDatePart(prev, 'day', v, minParts, maxParts))
    }
  ]
  const timeColumns = [
    {
      key: 'hour' as const,
      label: '时',
      width: 64,
      options: toWheelOptions(timeHourOptions, pad2),
      value: timeParts.hour,
      onChange: (v: number) => setTimeParts((prev) => setTimePart(prev, 'hour', v))
    },
    {
      key: 'minute' as const,
      label: '分',
      width: 64,
      options: toWheelOptions(timeMinuteOptions, pad2),
      value: timeParts.minute,
      onChange: (v: number) => setTimeParts((prev) => setTimePart(prev, 'minute', v))
    }
  ]
  const columns = mode === 'date' ? dateColumns : timeColumns

  return (
    <div
      ref={overlayRef}
      className="wheel-overlay"
      onMouseDown={handleOverlayMouseDown}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        className="wheel-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="wheel-dialog-head">
          <span id={titleId} className="wheel-dialog-title">
            {mode === 'date' ? '选择日期' : '选择时间'}
          </span>
          <span className="wheel-dialog-preview" aria-live="polite">
            {preview}
          </span>
        </div>
        <div className="wheel-dialog-units" aria-hidden="true">
          {columns.map((c) => (
            <span key={c.key} style={{ width: c.width }}>
              {c.label}
            </span>
          ))}
        </div>
        <div className="wheel-cols">
          {columns.map((c, index) => (
            <WheelColumn
              key={c.key}
              options={c.options}
              value={c.value}
              onChange={c.onChange}
              label={c.label}
              width={c.width}
              autoFocus={index === 0}
            />
          ))}
        </div>
        <div className="wheel-actions">
          {allowClear ? (
            <button type="button" className="wheel-btn wheel-btn-clear" onClick={onClear}>
              清空
            </button>
          ) : null}
          <button type="button" className="wheel-btn wheel-btn-cancel" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="wheel-btn wheel-btn-primary" onClick={confirm}>
            确定
          </button>
        </div>
      </div>
    </div>
  )
}

/** 估算单列文字宽度，让长专业名等选项能完整显示在统一滚轮弹窗中 */
function estimateWheelTextWidth(text: string, fontSize: number): number {
  let width = 0
  for (const ch of text) {
    width += /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/.test(ch)
      ? fontSize
      : fontSize * 0.58
  }
  return Math.ceil(width)
}

interface WheelSelectDialogProps {
  title: string
  value: string
  options: WheelSelectOption[]
  onConfirm: (value: string) => void
  onCancel: () => void
}

/** 单选滚轮：与日期/时间共用同一套弹窗、滚轮、遮罩与按钮样式。 */
const WheelSelectDialog: React.FC<WheelSelectDialogProps> = ({ title, value, options, onConfirm, onCancel }) => {
  const overlayRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const valueIndex = options.findIndex((o) => o.value === value)
  const [draftIndex, setDraftIndex] = useState(valueIndex >= 0 ? valueIndex : 0)
  const selected = options[draftIndex]

  useEffect(() => {
    const el = overlayRef.current
    if (!el) return
    const stop = (ev: WheelEvent): void => {
      const target = ev.target as Element | null
      if (!target || !target.closest('.wheel-col')) ev.preventDefault()
    }
    el.addEventListener('wheel', stop, { passive: false })
    return () => el.removeEventListener('wheel', stop)
  }, [])

  const handleOverlayMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (e.target === e.currentTarget) onCancel()
  }
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }

  const optionWidth = Math.min(
    360,
    Math.max(128, ...options.map((o) => estimateWheelTextWidth(o.label, 16) + 48))
  )
  const previewLabel = selected?.label ?? ''
  // 标题与右侧结果徽标都是粗体，且头部还有 2px 内边距；预留一点余量，避免较长标题折行。
  const headerWidth = estimateWheelTextWidth(title, 14) + 18 + estimateWheelTextWidth(previewLabel, 13) + 16 + 36 + 14
  const dialogWidth = Math.min(400, Math.max(174, optionWidth + 36, headerWidth))
  const wheelOptions = options.map((o, index) => ({ value: index, label: o.label }))

  return (
    <div
      ref={overlayRef}
      className="wheel-overlay"
      onMouseDown={handleOverlayMouseDown}
      onKeyDown={handleKeyDown}
    >
      <div
        className="wheel-dialog wheel-dialog--select"
        style={{ width: dialogWidth }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="wheel-dialog-head">
          <span id={titleId} className="wheel-dialog-title">
            {title}
          </span>
          <span className="wheel-dialog-preview" aria-live="polite">
            {previewLabel}
          </span>
        </div>
        <div className="wheel-cols">
          <WheelColumn
            options={wheelOptions}
            value={draftIndex}
            onChange={setDraftIndex}
            label={title}
            width={optionWidth}
            autoFocus
          />
        </div>
        <div className="wheel-actions">
          <button type="button" className="wheel-btn wheel-btn-cancel" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="wheel-btn wheel-btn-primary"
            disabled={!selected}
            onClick={() => {
              if (selected) onConfirm(selected.value)
            }}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  )
}

export interface WheelSelectFieldProps {
  value: string
  options: WheelSelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  className?: string
  style?: CSSProperties
  disabled?: boolean
  /** 标题；缺省用「选择 + ariaLabel/label」 */
  title?: string
  /** 若提供 label，则渲染成带浮动标签的描边框（与日期/时间字段一致） */
  label?: string
  helperText?: string
  error?: boolean
}

/** 单选字段：点击后弹出与日期/时间选择器一致的滚轮弹窗，只保留确认后的值。 */
export const WheelSelectField: React.FC<WheelSelectFieldProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder,
  className,
  style,
  disabled = false,
  title,
  label,
  helperText,
  error = false
}) => {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selected = options.find((o) => o.value === value)
  const empty = !selected
  const shown = empty ? placeholder || (value !== '' ? value : '请选择') : selected.label
  const dialogTitle = title || `选择${ariaLabel || label || ''}`

  const openPicker = (): void => {
    if (disabled || options.length === 0) return
    setOpen(true)
  }
  const closePicker = (): void => {
    setOpen(false)
    window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }
  const confirm = (next: string): void => {
    onChange(next)
    closePicker()
  }

  const baseClass = [
    'wheel-field',
    className || '',
    label ? 'wheel-field--labeled' : '',
    open ? 'is-open' : ''
  ]
    .filter(Boolean)
    .join(' ')

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={baseClass}
      style={label ? undefined : style}
      disabled={disabled || options.length === 0}
      aria-label={ariaLabel || label || '选择'}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={openPicker}
    >
      <span className={`wheel-field-text${empty ? ' is-empty' : ''}`}>{shown}</span>
      <svg className="wheel-field-icon" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )

  const portal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <WheelSelectDialog
            title={dialogTitle}
            value={value}
            options={options}
            onConfirm={confirm}
            onCancel={closePicker}
          />,
          document.body
        )
      : null

  if (!label) {
    return (
      <>
        {trigger}
        {portal}
      </>
    )
  }

  return (
    <>
      <div className="wheel-labeled-wrap" style={style}>
        <div
          className={[
            'wheel-labeled',
            error ? 'has-error' : '',
            disabled ? 'is-disabled' : '',
            open ? 'is-open' : ''
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <span className="wheel-labeled-text">{label}</span>
          {trigger}
        </div>
        {helperText ? <div className={`wheel-helper${error ? ' has-error' : ''}`}>{helperText}</div> : null}
      </div>
      {portal}
    </>
  )
}

export const WheelPickerField: React.FC<WheelPickerFieldProps> = ({
  mode,
  value,
  onChange,
  ariaLabel,
  placeholder,
  className,
  style,
  min,
  max,
  disabled = false,
  allowClear = false,
  fallbackValue,
  label,
  helperText,
  error = false,
  bare = false
}) => {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const portalRef = useRef<HTMLDivElement>(null)

  const openPicker = (): void => {
    if (disabled) return
    setOpen(true)
  }

  const closePicker = (): void => {
    setOpen(false)
    // 关闭后把焦点还给触发器，键盘用户不会丢位置。等 portal 卸载前先捕获。
    window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }

  const confirm = (next: string): void => {
    onChange(next)
    closePicker()
  }
  const clear = (): void => {
    onChange('')
    closePicker()
  }

  const empty = !value || value.trim() === ''
  const shown = empty ? placeholder || (mode === 'date' ? '选择日期' : '选择时间') : value
  const baseClass = ['wheel-field', className || '', bare ? 'is-bare' : '', label ? 'wheel-field--labeled' : '', open ? 'is-open' : '']
    .filter(Boolean)
    .join(' ')

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={baseClass}
      style={label ? undefined : style}
      disabled={disabled}
      aria-label={ariaLabel || label || (mode === 'date' ? '选择日期' : '选择时间')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={openPicker}
    >
      <span className={`wheel-field-text${empty ? ' is-empty' : ''}`}>{shown}</span>
      <svg className="wheel-field-icon" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )

  const portal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div ref={portalRef}>
            <WheelDialog
              mode={mode}
              value={value}
              min={min}
              max={max}
              fallbackValue={fallbackValue}
              allowClear={allowClear}
              onConfirm={confirm}
              onClear={clear}
              onCancel={closePicker}
            />
          </div>,
          document.body
        )
      : null

  if (!label) {
    return (
      <>
        {trigger}
        {portal}
      </>
    )
  }

  const showHelper = Boolean(helperText)
  return (
    <>
      <div className="wheel-labeled-wrap" style={style}>
        <div
          className={[
            'wheel-labeled',
            error ? 'has-error' : '',
            disabled ? 'is-disabled' : '',
            open ? 'is-open' : '',
            bare ? 'is-bare' : ''
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <span className="wheel-labeled-text">{label}</span>
          {trigger}
        </div>
        {showHelper ? <div className={`wheel-helper${error ? ' has-error' : ''}`}>{helperText}</div> : null}
      </div>
      {portal}
    </>
  )
}

export default WheelPickerField
