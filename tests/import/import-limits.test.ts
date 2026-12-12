/**
 * 导入解析资源边界（electron/parser/limits.ts + 各解析器接线）
 *
 * 对应 2026-12 静态审查第 3 条：docx / pdf / xlsx / 图片都是复杂输入，
 * 「用户主动选择」不等于「文件可控」，必须在解析前设上限，超限**报错而不是截断」。
 *
 * 本文件只测**边界与接线**，不测解析正确性（那由 parserFixtures / courseTableParser 覆盖）。
 * 故意不联网、不依赖 OCR 运行时。
 */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_PDF_PAGES,
  MAX_TEXT_LINES,
  MAX_XLSX_ROWS_PER_SHEET,
  MAX_XLSX_SHEETS,
  assertImportFileSize,
  assertPdfPages,
  assertSheetCount,
  assertSheetRows,
  assertTextLines,
  checkImportFileSize,
  formatBytes
} from '../../electron/parser/limits'
import { parseByExt } from '../../electron/parser'

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-import-limits-'))
afterAll(() => {
  fs.rmSync(WORK, { recursive: true, force: true })
})

/** 造一个指定大小的稀疏文件（用 truncate 语义，不真写 40 MB 数据） */
function makeSizedFile(name: string, bytes: number): string {
  const p = path.join(WORK, name)
  const fd = fs.openSync(p, 'w')
  fs.ftruncateSync(fd, bytes)
  fs.closeSync(fd)
  return p
}

describe('formatBytes · 错误文案里的量级必须让人看懂', () => {
  it('B / KB / MB 三档都正常', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(MAX_IMPORT_FILE_BYTES)).toBe('40 MB')
  })

  it('非法输入不抛错（文案位置不该产生二次异常）', () => {
    expect(formatBytes(Number.NaN)).toBe('未知大小')
    expect(formatBytes(-1)).toBe('未知大小')
  })
})

describe('单文件体积闸', () => {
  it('恰好等于上限 → 放行（边界取 > 而非 >=）', () => {
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES, 'a.xlsx')).not.toThrow()
  })

  it('超 1 字节 → 抛可读错误，含实际体积与上限', () => {
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES + 1, 'a.xlsx')).toThrow(/超过单文件上限/)
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES + 1, 'a.xlsx')).toThrow(/a\.xlsx/)
    expect(() => checkImportFileSize(MAX_IMPORT_FILE_BYTES + 1, 'a.xlsx')).toThrow(/40 MB/)
  })

  it('assertImportFileSize 读真实文件大小（不信任调用方传值）', () => {
    const ok = makeSizedFile('ok.xlsx', 1024)
    expect(() => assertImportFileSize(ok)).not.toThrow()
    const tooBig = makeSizedFile('too-big.xlsx', MAX_IMPORT_FILE_BYTES + 1)
    expect(() => assertImportFileSize(tooBig)).toThrow(/超过单文件上限/)
    // 错误文案只暴露文件名，不暴露用户完整路径（避免报错截图泄露本机目录结构）
    let message = ''
    try {
      assertImportFileSize(tooBig)
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }
    expect(message).toContain('too-big.xlsx')
    expect(message).not.toContain(WORK)
  })
})

describe('parseByExt · 体积闸必须在任何解析器读盘之前', () => {
  it('★ 超大 .docx 直接以「体积超限」失败，而不是先被 mammoth 读进内存再报格式错', async () => {
    const p = makeSizedFile('huge.docx', MAX_IMPORT_FILE_BYTES + 1)
    await expect(parseByExt(p)).rejects.toThrow(/超过单文件上限/)
  })

  it('文件不存在时仍然抛 ENOENT（不把「不存在」伪装成「超限」）', async () => {
    await expect(parseByExt(path.join(WORK, 'nope.docx'))).rejects.toThrow(/ENOENT/)
  })
})

describe('xlsx / csv 结构闸', () => {
  it('工作表数量：12 放行 / 13 拒绝，错误里带实际个数', () => {
    expect(() => assertSheetCount(MAX_XLSX_SHEETS)).not.toThrow()
    expect(() => assertSheetCount(MAX_XLSX_SHEETS + 1)).toThrow(/13 个工作表/)
    expect(() => assertSheetCount(MAX_XLSX_SHEETS + 1)).toThrow(/超过上限 12 个/)
  })

  it('单表行数：错误里带工作表名与行数', () => {
    expect(() => assertSheetRows('课表', MAX_XLSX_ROWS_PER_SHEET)).not.toThrow()
    expect(() => assertSheetRows('课表', MAX_XLSX_ROWS_PER_SHEET + 1)).toThrow(/工作表「课表」有 3001 行/)
  })

  it('★ 真实 xlsx：13 个工作表被拒（在展开任何 sheet 之前就判）', async () => {
    const wb = XLSX.utils.book_new()
    for (let i = 0; i < 13; i++) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), `S${i}`)
    }
    const p = path.join(WORK, 'many-sheets.xlsx')
    XLSX.writeFile(wb, p)
    await expect(parseByExt(p)).rejects.toThrow(/超过上限 12 个/)
  })

  it('★ 真实 xlsx：单表 3001 行被拒，且提示用户删行而不是悄悄截断', async () => {
    const rows = Array.from({ length: MAX_XLSX_ROWS_PER_SHEET + 1 }, (_v, i) => [`row${i}`])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '课表')
    const p = path.join(WORK, 'many-rows.xlsx')
    XLSX.writeFile(wb, p)
    await expect(parseByExt(p)).rejects.toThrow(/超过单表上限 3000 行/)
  })

  it('★ 真实 csv：同样走行数闸（csv 与 xlsx 是同一类二维输入）', async () => {
    const lines = Array.from({ length: MAX_XLSX_ROWS_PER_SHEET + 1 }, (_v, i) => `row${i},x`).join('\n')
    const p = path.join(WORK, 'many-rows.csv')
    fs.writeFileSync(p, lines, 'utf-8')
    await expect(parseByExt(p)).rejects.toThrow(/超过单表上限 3000 行/)
  })
})

describe('PDF / 文本文本行数闸', () => {
  it('页数：200 放行 / 201 拒绝', () => {
    expect(() => assertPdfPages(MAX_PDF_PAGES)).not.toThrow()
    expect(() => assertPdfPages(MAX_PDF_PAGES + 1)).toThrow(/共 201 页/)
  })

  it('文本行数：20000 放行 / 20001 拒绝', () => {
    expect(() => assertTextLines(MAX_TEXT_LINES)).not.toThrow()
    expect(() => assertTextLines(MAX_TEXT_LINES + 1)).toThrow(/超过上限 20000 行/)
  })
})
