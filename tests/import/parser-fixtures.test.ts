/**
 * 解析器 fixtures 冒烟测试（T06 验收：docx/xlsx/pdf 最小样例分别解析出 lines/tables）
 * fixtures 由 scripts/gen-fixtures.mjs 生成（postinstall 自动执行）
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { parseByExt } from '../../electron/parser'
import { parseCourseTable } from '../../electron/courseTableParser'
import { extract } from '../../electron/ruleEngine'
import type { PeriodMapping } from '../../src/types'
import { testsPath } from '../paths'

// ★ 2026-12-12：用例迁入 tests/import/ 后此处曾少写一级，指向不存在的 tests/import/fixtures，
//   而下方每个用例都有 `if (!existsSync) return`，于是 docx/xlsx/pdf 六个冒烟用例**静默全部跳过**、
//   测试仍然全绿 —— 这是本轮迁移里唯一的「假绿」，靠肉眼没人能发现。
//   故目录级缺失直接抛错（单文件缺失仍按原逻辑跳过），把「路径指错」变成可读失败。
const FIXTURES = testsPath('fixtures')
if (!fs.existsSync(FIXTURES)) {
  throw new Error(`解析夹具目录不存在：${FIXTURES}（应运行 npm run gen:fixtures 生成）`)
}

const PERIOD_TIMES: PeriodMapping[] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:00', end: '11:50' },
  { periods: [5, 6], start: '14:00', end: '15:50' },
  { periods: [7, 8], start: '16:00', end: '17:50' },
  { periods: [9, 10], start: '19:00', end: '20:50' }
]

function fixturePath(name: string): string {
  return path.join(FIXTURES, name)
}

describe('docx 解析（mammoth）', () => {
  it('解析出 textLines 与 tables（含课表表格）', async () => {
    const p = fixturePath('sample-doc.docx')
    if (!fs.existsSync(p)) return // fixtures 未生成时跳过
    const content = await parseByExt(p)
    expect(content.kind).toBe('docx')
    expect(content.textLines.length).toBeGreaterThan(0)
    expect(content.textLines.some((l) => l.includes('培养方案'))).toBe(true)
    expect(content.tables.length).toBeGreaterThanOrEqual(2)
    expect(content.tables[0][0]).toContain('节次')
  })

  it('docx 表格可被 CourseTableParser 结构化解析', async () => {
    const p = fixturePath('sample-doc.docx')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    const result = parseCourseTable(content.tables[0], PERIOD_TIMES, 'sample-doc.docx')
    expect(result.layout).toBe('grid')
    expect(result.entries.length).toBeGreaterThanOrEqual(5)
    expect(result.entries.some((e) => e.courseName.includes('高等数学'))).toBe(true)
  })

  it('docx 段落行经 RuleEngine 提取出日期型条目', async () => {
    const p = fixturePath('sample-doc.docx')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    const result = extract(content.textLines, PERIOD_TIMES, 'sample-doc.docx', '2026-09-29')
    expect(result.items.some((i) => i.kind === 'once' && i.specificDate === '2026-09-30')).toBe(true)
    expect(result.items.some((i) => i.kind === 'once' && i.specificDate === '2026-10-15')).toBe(true)
  })
})

describe('xlsx 解析（SheetJS）', () => {
  it('教务网格 sheet → 字符串二维数组', async () => {
    const p = fixturePath('sample-grid.xlsx')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    expect(content.kind).toBe('xlsx')
    expect(content.sheets.length).toBeGreaterThanOrEqual(2)
    expect(content.sheets[0].rows[0][0]).toContain('节次')

    const result = parseCourseTable(content.sheets[0].rows, PERIOD_TIMES, 'sample-grid.xlsx')
    expect(result.layout).toBe('grid')
    expect(result.entries.length).toBeGreaterThanOrEqual(5)
    const math = result.entries.find((e) => e.courseName === '高等数学' && e.weekday === 1)
    expect(math?.startTime).toBe('08:00')
    expect(math?.location).toBe('思源302')
    expect(math?.teacher).toBe('张老师')
  })

  it('列表模板 sheet → list 布局解析', async () => {
    const p = fixturePath('sample-grid.xlsx')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    const listSheet = content.sheets.find((s) => s.name.includes('列表'))
    if (!listSheet) return
    const result = parseCourseTable(listSheet.rows, PERIOD_TIMES, 'sample-grid.xlsx')
    expect(result.layout).toBe('list')
    expect(result.entries.length).toBeGreaterThanOrEqual(4)
    expect(result.entries.some((e) => e.courseName === '程序设计基础' && e.startTime === '19:00')).toBe(true)
  })

  it('文本安排 xlsx → RuleEngine 逐行提取', async () => {
    const p = fixturePath('sample-text.xlsx')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    const result = extract(content.textLines, PERIOD_TIMES, 'sample-text.xlsx', '2026-09-29')
    expect(result.items.length).toBeGreaterThanOrEqual(4)
    expect(result.items.some((i) => i.kind === 'weekly' && i.weekday === 1)).toBe(true)
    expect(result.items.some((i) => i.kind === 'once' && i.specificDate === '2026-10-15')).toBe(true)
  })
})

describe('pdf 解析（pdfjs-dist legacy）', () => {
  it('文本层聚合为 textLines 并可提取日期型条目', async () => {
    const p = fixturePath('sample-text.pdf')
    if (!fs.existsSync(p)) return
    const content = await parseByExt(p)
    expect(content.kind).toBe('pdf')
    expect(content.textLines.length).toBeGreaterThan(0)
    expect(content.textLines.some((l) => l.includes('Midterm'))).toBe(true)

    const result = extract(content.textLines, PERIOD_TIMES, 'sample-text.pdf', '2026-09-29')
    expect(result.items.some((i) => i.kind === 'once' && i.specificDate === '2026-10-15')).toBe(true)
    expect(result.items.some((i) => i.kind === 'once' && i.specificDate === '2026-12-19')).toBe(true)
  })
})
