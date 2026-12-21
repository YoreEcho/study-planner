import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import CheckIcon from '@mui/icons-material/Check'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import SearchIcon from '@mui/icons-material/Search'
import type { DisciplineCatalog } from '../types'
import '../theme/wheel-picker.css'
import {
  disciplineLabel,
  enabledDisciplines,
  searchDisciplines,
  type DisciplineSearchResult,
  type HighlightSegment
} from '../lib/discipline'

interface DisciplinePickerProps {
  catalog: DisciplineCatalog | null
  value: string
  disabled?: boolean
  onSelect: (code: string) => Promise<void> | void
}

function Segments({ segments }: { segments: HighlightSegment[] }): React.ReactElement {
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark className="dp-mark" key={i}>
            {seg.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </>
  )
}

/**
 * V5.2 专业选择器：触发按钮 + 居中检索弹窗。
 * - 展开后为独立弹窗（与日期选择器的遮罩/卡片/按钮风格一致），但**不使用滚轮**；
 * - 支持代码/名称/一级学科名、空格分词与子序列模糊匹配，结果即时高亮；
 * - 草稿选择：点选或方向键高亮只改草稿，点「确定」/ Enter 才真正切换，「取消」、Esc、点遮罩不改值；
 * - 键盘可完成全部操作，关闭后焦点回到触发器；弹窗内 Tab 循环不逃出。
 */
export const DisciplinePicker: React.FC<DisciplinePickerProps> = ({
  catalog,
  value,
  disabled = false,
  onSelect
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState(value)
  const [activeIndex, setActiveIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const uid = useId().replace(/:/g, '')
  const titleId = `dp-title-${uid}`
  const hintId = `dp-hint-${uid}`
  const listId = `dp-list-${uid}`

  const enabled = useMemo(() => enabledDisciplines(catalog), [catalog])
  const current = useMemo(() => enabled.find((d) => d.code === value) ?? null, [enabled, value])
  const currentLabel = current ? disciplineLabel(current) : '选择专业'
  const draftDiscipline = useMemo(
    () => enabled.find((d) => d.code === draft) ?? current,
    [enabled, draft, current]
  )
  const draftLabel = draftDiscipline ? disciplineLabel(draftDiscipline) : '选择专业'
  const results = useMemo(() => searchDisciplines(catalog, query, 100), [catalog, query])
  const safeIndex = results.length === 0 ? -1 : Math.min(activeIndex, results.length - 1)
  const activeId = safeIndex >= 0 ? `dp-option-${results[safeIndex]!.discipline.code}` : undefined

  /** 挂载即聚焦；ref 回调先同步聚焦一次，rAF 再补一次以覆盖首帧后的焦点竞争。 */
  const attachInput = useCallback((node: HTMLInputElement | null): void => {
    inputRef.current = node
    if (!node) return
    node.focus({ preventScroll: true })
    window.requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el || !el.isConnected) return
      const active = document.activeElement
      if (active === el) return
      if (
        active === null ||
        active === document.body ||
        active === triggerRef.current ||
        !dialogRef.current?.contains(active)
      ) {
        el.focus({ preventScroll: true })
      }
    })
  }, [])

  // 打开时重置为“当前专业”草稿，关闭时不保留上次查询或未确认的选择。
  useEffect(() => {
    if (!open) return
    // 初始高亮必须按“弹窗实际展示的顺序”（代码升序）定位，而不是目录文件的写入顺序。
    const initialResults = searchDisciplines(catalog, '', 100)
    const idx = initialResults.findIndex((r) => r.discipline.code === value)
    setDraft(value)
    setQuery('')
    setActiveIndex(idx >= 0 ? idx : 0)
    // 只在打开瞬间取初值；打开期间目录/输入变化不应重置草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 绘制前同步聚焦，并在下一帧/80ms 内只在焦点仍停在弹窗外时兜底补一次，不抢用户后续点击。
  useLayoutEffect(() => {
    if (!open) return
    const ensureInputFocus = (): void => {
      const el = inputRef.current
      if (!el || !el.isConnected) return
      const active = document.activeElement
      if (active === el) return
      if (
        active === null ||
        active === document.body ||
        active === triggerRef.current ||
        !dialogRef.current?.contains(active)
      ) {
        el.focus({ preventScroll: true })
      }
    }
    ensureInputFocus()
    const raf = window.requestAnimationFrame(ensureInputFocus)
    const timer = window.setTimeout(ensureInputFocus, 80)
    return () => {
      window.cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [open])

  useEffect(() => {
    if (!open || safeIndex < 0) return
    document.getElementById(activeId ?? '')?.scrollIntoView({ block: 'nearest' })
  }, [open, safeIndex, activeId])

  // 弹窗打开时，遮罩区域的滚轮不滚动底下的设置页；仅列表自身可滚动。
  useEffect(() => {
    if (!open) return
    const el = overlayRef.current
    if (!el) return
    const onWheel = (ev: WheelEvent): void => {
      const target = ev.target as Element | null
      if (!target || !target.closest('.dp-list')) ev.preventDefault()
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open])

  const restoreFocus = (): void => {
    window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }

  const closeWithoutApplying = (): void => {
    if (busy) return
    setOpen(false)
    restoreFocus()
  }

  const confirmCode = async (code: string): Promise<void> => {
    if (busy || !code) return
    if (code === value) {
      setOpen(false)
      restoreFocus()
      return
    }
    setBusy(true)
    try {
      await onSelect(code)
      setDraft(code)
      setOpen(false)
      restoreFocus()
    } catch {
      // 父组件已负责 snackbar 提示；失败时保留弹窗，用户可重试或取消。
    } finally {
      setBusy(false)
    }
  }

  /**
   * 键盘快捷键挂在 window 捕获阶段：即使焦点被鼠标点到弹窗空白/别处，↑↓/Enter/Esc 仍生效。
   * 中文输入法合成期间不拦截，避免把确认候选词的 Enter 当成提交。
   */
  useEffect(() => {
    if (!open) return
    const handleShortcut = (event: KeyboardEvent): void => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeWithoutApplying()
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        if (results.length === 0) return
        setActiveIndex((i) =>
          event.key === 'ArrowDown'
            ? Math.min(i + 1, results.length - 1)
            : Math.max(i - 1, 0)
        )
        return
      }
      if (event.key === 'Enter') {
        const target = event.target as HTMLElement | null
        // 取消/确定按钮保留原生 Enter 激活语义；其余位置一律确认当前高亮项。
        if (target?.closest('.wheel-btn')) return
        event.preventDefault()
        event.stopPropagation()
        const hit = results[safeIndex]
        if (hit) void confirmCode(hit.discipline.code)
      }
    }
    window.addEventListener('keydown', handleShortcut, true)
    return () => window.removeEventListener('keydown', handleShortcut, true)
  })

  const onOverlayKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeWithoutApplying()
      return
    }
    if (event.key !== 'Tab') return
    const root = dialogRef.current
    if (!root) return
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.getClientRects().length > 0)
    if (focusable.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const onOverlayMouseDown = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.target === event.currentTarget) closeWithoutApplying()
  }

  /** 点击标题/留白不把搜索框的焦点丢掉；点击按钮与输入框保持各自动作。 */
  const onDialogMouseDown = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement
    if (target.closest('input, button')) return
    event.preventDefault()
    inputRef.current?.focus({ preventScroll: true })
  }

  const renderOption = (result: DisciplineSearchResult, index: number): React.ReactElement => {
    const { discipline } = result
    const selected = discipline.code === draft
    return (
      <button
        key={discipline.code}
        id={`dp-option-${discipline.code}`}
        type="button"
        role="option"
        aria-selected={selected}
        tabIndex={-1}
        className={`dp-option${index === safeIndex ? ' is-active' : ''}${selected ? ' is-current' : ''}`}
        disabled={busy}
        onMouseEnter={() => setActiveIndex(index)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setDraft(discipline.code)}
        onDoubleClick={() => void confirmCode(discipline.code)}
      >
        <span className="dp-option-main">
          <span className="dp-option-label">
            <Segments segments={result.labelSegments} />
          </span>
          <span className="dp-option-sub">
            <Segments segments={result.secondarySegments} />
          </span>
        </span>
        <span className="dp-option-check" aria-hidden="true">
          {selected ? <CheckIcon sx={{ fontSize: 18 }} /> : null}
        </span>
      </button>
    )
  }

  const modal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={overlayRef}
            className="wheel-overlay dp-overlay"
            onMouseDown={onOverlayMouseDown}
            onKeyDown={onOverlayKeyDown}
          >
            <div
              ref={dialogRef}
              className="wheel-dialog dp-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              aria-describedby={hintId}
              onMouseDown={onDialogMouseDown}
            >
              <div className="wheel-dialog-head">
                <span id={titleId} className="wheel-dialog-title">
                  选择专业
                </span>
                <span className="wheel-dialog-preview" aria-live="polite" title={draftLabel}>
                  {draftLabel}
                </span>
              </div>
              <div className="dp-search">
                <SearchIcon className="dp-search-icon" sx={{ fontSize: 18 }} />
                <input
                  ref={attachInput}
                  type="text"
                  autoFocus
                  role="combobox"
                  aria-label="搜索专业名称或代码"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={activeId}
                  aria-autocomplete="list"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="搜索专业名称或代码"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setActiveIndex(0)
                  }}
                />
                <span className="dp-count" aria-live="polite">
                  {query.trim() ? `找到 ${results.length} 个` : `共 ${results.length} 个`}
                </span>
              </div>
              {results.length > 0 ? (
                <div className="dp-list" id={listId} role="listbox" aria-label="可切换专业">
                  {results.map(renderOption)}
                </div>
              ) : (
                <div className="dp-empty">没有找到匹配的专业。试试输入代码（如 0810）或更短的关键词。</div>
              )}
              <div className="wheel-actions dp-actions">
                <span id={hintId} className="dp-hint">
                  ↑↓ 选择 · Enter 确认 · Esc 取消
                </span>
                <button
                  type="button"
                  className="wheel-btn wheel-btn-cancel"
                  disabled={busy}
                  onClick={closeWithoutApplying}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="wheel-btn wheel-btn-primary"
                  disabled={busy || !draftDiscipline}
                  onClick={() => void confirmCode(draft)}
                >
                  {busy ? '切换中…' : '确定'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null

  return (
    <div className={`discipline-picker${open ? ' is-open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className="dp-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`当前专业：${currentLabel}。点击搜索或切换专业`}
        onClick={() => setOpen(true)}
      >
        <span className="dp-current">{currentLabel}</span>
        <ExpandMoreIcon className="dp-chevron" sx={{ fontSize: 18 }} />
      </button>
      {modal}
    </div>
  )
}

export default DisciplinePicker
