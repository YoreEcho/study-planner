/**
 * 滚轮日期 / 时间选择器 —— 源码契约护栏。
 * 原生日期 / 时间控件全部替换为统一滚轮选择器，原有调用点必须保留。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../paths'

const ROOT = REPO_ROOT
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function collectSrc(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, name.name)
    if (name.isDirectory()) collectSrc(full, acc)
    else if (/\.(ts|tsx)$/.test(name.name)) acc.push(full)
  }
  return acc
}

describe('滚轮日期 / 时间选择器契约', () => {
  it('src 中不再出现原生日期/时间 input 或 MUI 原生日期选择器', () => {
    for (const file of collectSrc(resolve(ROOT, 'src'))) {
      const code = stripComments(readFileSync(file, 'utf8'))
      expect(code, `${file} 不应再使用 input[type=date/time]`).not.toMatch(
        /type\s*=\s*["'](?:date|time|datetime-local|month|week)["']/
      )
      expect(code, `${file} 不应再使用 MUI 的 type="date/time"`).not.toMatch(
        /type\s*:\s*["'](?:date|time|datetime-local)["']/
      )
    }
  })

  it('src 中不再保留原生下拉框或 MUI Select / TextField select', () => {
    for (const file of collectSrc(resolve(ROOT, 'src'))) {
      const code = stripComments(readFileSync(file, 'utf8'))
      expect(code, `${file} 不应再使用原生 <select>`).not.toMatch(/<select\b/)
      expect(code, `${file} 不应再使用原生 <option>`).not.toMatch(/<option\b/)
      expect(code, `${file} 不应再引入 MUI Select`).not.toMatch(
        /from\s+['"]@mui\/material\/Select['"]/
      )
      expect(code, `${file} 不应再使用 TextField select`).not.toMatch(/<TextField\b[^>]*\bselect\b[^>]*>/)
    }
  })

  const callSites: Array<[string, RegExp]> = [
    ['src/components/v3/TermSettingsPanel.tsx', /<WheelPickerField[\s\S]*?mode="date"/],
    ['src/components/CountdownSection.tsx', /<WheelPickerField[\s\S]*?mode="date"/],
    [
      'src/components/EntryDialog.tsx',
      /<WheelPickerField[\s\S]*?mode="date"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"/
    ],
    [
      'src/components/ImportWizard.tsx',
      /<WheelPickerField[\s\S]*?mode="date"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"/
    ],
    ['src/components/ScheduleImport.tsx', /<WheelPickerField[\s\S]*?mode="time"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"/],
    [
      'src/components/SettingsView.tsx',
      /<WheelPickerField[\s\S]*?mode="date"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"/
    ],
    ['src/widget.tsx', /<WheelPickerField[\s\S]*?mode="date"[\s\S]*?<WheelPickerField[\s\S]*?mode="time"/]
  ]
  it('全部调用点已接入 WheelPickerField（日期/时间）', () => {
    for (const [file, pattern] of callSites) {
      expect(stripComments(read(file)), file).toMatch(pattern)
    }
  })

  const selectSites: Array<[string, RegExp]> = [
    ['src/App.tsx', /<WheelSelectField[\s\S]*?ariaLabel="就读学校"/],
    ['src/components/v3/TermSettingsPanel.tsx', /<WheelSelectField[\s\S]*?ariaLabel="学期周数"/],
    [
      'src/components/EntryDialog.tsx',
      /<WheelSelectField[\s\S]*?label="星期"[\s\S]*?<WheelSelectField[\s\S]*?label="类型"/
    ],
    [
      'src/components/ImportWizard.tsx',
      /<WheelSelectField[\s\S]*?label="星期"[\s\S]*?<WheelSelectField[\s\S]*?label="类型"/
    ],
    ['src/components/ScheduleImport.tsx', /<WheelSelectField[\s\S]*?title="选择星期"/]
  ]
  it('专业改为可搜索选择器，院校、学期、提醒与编辑表单等保持统一的滚轮下拉', () => {
    for (const [file, pattern] of selectSites) {
      expect(stripComments(read(file)), file).toMatch(pattern)
    }
    const settings = stripComments(read('src/components/SettingsView.tsx'))
    // V5.2：当前专业使用支持代码/名称模糊检索的 DisciplinePicker（居中弹窗内检索，不使用滚轮）；
    // 所在学校 / 提醒提前量 / 课程提醒提前量 / 提醒声音 / 节假日性质 / 调休生效星期仍走滚轮。
    expect(settings.match(/<SettingWheelSelect\b/g)?.length).toBe(6)
    expect(settings).toContain('<DisciplinePicker')
    expect(settings).toContain('<WheelSelectField')
  })

  it('滚轮下拉复用同一套滚轮弹窗与确认/取消交互', () => {
    const code = stripComments(read('src/components/WheelPicker.tsx'))
    expect(code).toContain('const WheelSelectDialog')
    expect(code).toContain('className="wheel-dialog wheel-dialog--select"')
    expect(code).toContain('onConfirm(selected.value)')
    expect(code).toContain('onCancel={closePicker}')
    expect(code).toContain('export const WheelSelectField')
  })

  it('可留空的导入字段保留“清空”能力', () => {
    expect(stripComments(read('src/components/ScheduleImport.tsx')).match(/allowClear/g)?.length).toBeGreaterThanOrEqual(2)
    expect(stripComments(read('src/components/ImportWizard.tsx')).match(/allowClear/g)?.length).toBeGreaterThanOrEqual(3)
  })

  it('支持滚轮、拖拽与键盘交互', () => {
    const code = stripComments(read('src/components/WheelPicker.tsx'))
    expect(code).toContain("addEventListener('wheel', onWheel, { passive: false })")
    expect(code).toContain('onPointerDown={onPointerDown}')
    expect(code).toContain('onPointerMove={onPointerMove}')
    expect(code).toContain('wheelTargetIndexFromFling')
    expect(code).toMatch(/ArrowUp[\s\S]*ArrowDown[\s\S]*PageUp[\s\S]*PageDown[\s\S]*Home[\s\S]*End/)
  })
})
