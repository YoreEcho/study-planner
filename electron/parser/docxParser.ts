import { addSpan } from './rowSpans'
/**
 * docx 解析器：mammoth → 纯文本行 + 表格二维数组（正则解析 <table>）
 * 纯核心模块，禁止 import electron
 */
import type { DocxParseResult } from '../../src/types'

/** 从 mammoth HTML 输出中提取全部表格为 string[][][]（每表 → 行 → 单元格） */
export function extractTablesFromHtml(html: string): string[][][] {
  const tables: string[][][] = []
  const tableRe = /<table[^>]*>([\s\S]*?)<\/table>/gi
  let tableMatch: RegExpExecArray | null
  while ((tableMatch = tableRe.exec(html)) !== null) {
    const tableHtml = tableMatch[1]
    const rows: string[][] = []
    const occupied = new Map<number, number>()
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi
    let rowMatch: RegExpExecArray | null
    while ((rowMatch = rowRe.exec(tableHtml)) !== null) {
      const rowHtml = rowMatch[1]
      const cells: string[] = []
      const cellRe = /<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi
      let cellMatch: RegExpExecArray | null
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        const cellText = decodeHtml(cellMatch[1])
        const tag = cellMatch[0].split('>',1)[0]!
        const span = Number(/rowspan=["'](\d+)["']/i.exec(tag)?.[1] ?? 1)
        const width = Number(/colspan=["'](\d+)["']/i.exec(tag)?.[1] ?? 1)
        if (width > 256 || span > 256 || width < 1 || span < 1 || cells.length > 1024) throw Error('表格合并范围异常')
        while ((occupied.get(cells.length) ?? 0) > rows.length) cells.push('')
        if (width === 1) addSpan(cells,cells.length,span)
        for (let k=0; k<width; k++) {
          if (span > 1) occupied.set(cells.length,rows.length+span)
          cells.push(k === 0 ? cellText.trim() : '')
        }
      }
      if (cells.length > 0) rows.push(cells)
    }
    if (rows.length > 0) tables.push(rows)
  }
  return tables
}

/** 简易 HTML 实体解码 + 标签剥离 + <br>/<p> 换行展开 */
function decodeHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

/** 解析 .docx：纯文本行（段落）+ 表格 */
export async function parseDocx(filePath: string): Promise<DocxParseResult> {
  const buffer = await import('node:fs/promises').then((fs) => fs.readFile(filePath))

  const { default: mammoth } = await import('mammoth')
  // 1) HTML（含表格）——用于表格提取
  const htmlResult = await mammoth.convertToHtml({ buffer })
  const tables = extractTablesFromHtml(htmlResult.value)

  // 2) 纯文本（段落级 textLines）
  const textResult = await mammoth.extractRawText({ buffer })
  const textLines = textResult.value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  return { textLines, tables }
}
