/**
 * V5.2 专业选择器弹窗护栏。
 * 用户要求：点选专业弹居中弹窗，但「不要滚轮式」——必须是搜索 + 列表，不能借用滚轮列。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../paths'

const read = (rel: string): string => readFileSync(resolve(REPO_ROOT, rel), 'utf8')

describe('V5.2 专业选择器为居中弹窗（非滚轮）', () => {
  it('通过 portal 渲染模态弹窗，并复用日期选择器的弹窗外壳', () => {
    const code = read('src/components/DisciplinePicker.tsx')
    expect(code).toContain("import { createPortal } from 'react-dom'")
    expect(code).toContain('createPortal(')
    expect(code).toContain('document.body')
    expect(code).toContain('className="wheel-overlay dp-overlay"')
    expect(code).toContain('className="wheel-dialog dp-dialog"')
    expect(code).toContain('role="dialog"')
    expect(code).toContain('aria-modal="true"')
    expect(code).toContain('wheel-btn wheel-btn-cancel')
    expect(code).toContain('wheel-btn wheel-btn-primary')
  })

  it('弹窗内容是搜索框与列表，出现方向键操作提示而不是滚轮列', () => {
    const code = read('src/components/DisciplinePicker.tsx')
    expect(code).toContain('role="combobox"')
    expect(code).toContain('role="listbox"')
    expect(code).toContain('role="option"')
    expect(code).toContain('className="dp-search"')
    expect(code).toContain('className="dp-list"')
    expect(code).toContain('↑↓ 选择 · Enter 确认 · Esc 取消')
    expect(code).not.toMatch(/wheel-col|WheelColumn|from ['"]\.\/WheelPicker['"]/)
  })

  it('取消只关闭不改值，确定才调用 onSelect；遮罩层阻止列表外滚轮滚动', () => {
    const code = read('src/components/DisciplinePicker.tsx')
    // 草稿状态：点击选项只 setDraft，不直接切换
    expect(code).toContain('onClick={() => setDraft(discipline.code)}')
    // 确认路径才调用父级切换
    expect(code).toContain('await onSelect(code)')
    expect(code).toContain('closeWithoutApplying')
    expect(code).toContain("target.closest('.dp-list')")
    expect(code).toContain('event.preventDefault()')
    // 关闭后焦点回到触发按钮
    expect(code).toContain('triggerRef.current?.focus')
  })

  it('弹窗样式为居中卡片 + 可滚动列表，不再有旧的内联面板', () => {
    const css = read('src/theme/v3.css')
    expect(css).toContain('.dp-dialog')
    expect(css).toContain('width: min(480px, 100%)')
    expect(css).toContain('.dp-actions')
    expect(css).toContain('.dp-hint')
    expect(css).not.toContain('.dp-panel')
    expect(css).not.toContain('dp-panel-in')
  })

  it('打开即聚焦搜索框，且键盘快捷键不依赖焦点位置', () => {
    const code = read('src/components/DisciplinePicker.tsx')
    expect(code).toContain('ref={attachInput}')
    expect(code).toContain('autoFocus')
    expect(code).toContain('useLayoutEffect')
    expect(code).toContain("window.addEventListener('keydown', handleShortcut, true)")
    expect(code).toContain("event.key === 'Escape'")
    expect(code).toContain("event.key === 'ArrowDown'")
    expect(code).toContain("event.key === 'ArrowUp'")
    expect(code).toContain("event.key === 'Enter'")
    expect(code).toContain('event.isComposing')
    // 点选专业不得把焦点从搜索框抢到列表按钮上
    expect(code).toContain('onMouseDown={(event) => event.preventDefault()}')
    // 初始高亮按实际展示的代码顺序定位，不能拿目录写入顺序的下标直接索引排序后的列表
    expect(code).toContain("const initialResults = searchDisciplines(catalog, '', 100)")
    expect(code).toContain('initialResults.findIndex')
  })

  it('列表不再绘制高亮底框/描边，仅保留当前勾选与无框文字提示', () => {
    const css = read('src/theme/v3.css')
    expect(css).not.toContain('color-mix(in srgb, var(--brand) 8%, transparent)')
    expect(css).not.toMatch(/\.dp-option\.is-active,\s*\n\.dp-option:hover/)
    expect(css).toContain('.dp-option.is-active .dp-option-label')
    expect(css).toContain('color: var(--brand)')
    // focus-visible 也不应画 2px 描边
    expect(css).not.toContain('outline: 2px solid color-mix(in srgb, var(--brand) 55%, transparent)')
  })

  it('搜索框聚焦只保留浅灰描边，不画品牌色描边或蓝色焦点环', () => {
    const css = read('src/theme/v3.css')
    const search = css.match(/\.dp-search\s*\{[^}]*\}/)?.[0] ?? ''
    const focus = css.match(/\.dp-search:focus-within\s*\{[^}]*\}/)?.[0] ?? ''
    const inputFocus = css.match(/\.dp-search input:focus-visible\s*\{[^}]*\}/)?.[0] ?? ''
    expect(search).toContain('border: 1px solid var(--line-2)')
    expect(focus).toContain('border-color: var(--line)')
    expect(focus).toContain('box-shadow: none')
    expect(focus).not.toContain('var(--brand)')
    expect(inputFocus).toContain('outline: none')
    expect(inputFocus).toContain('box-shadow: none')
  })
})
