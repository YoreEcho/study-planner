/**
 * csv 解析器：纯文本逗号分隔 → 与 xlsx 同构的 sheets（单表 Sheet1）
 * - 支持标准 CSV：双引号包裹字段、"" 转义、CRLF/LF 换行
 * - 与 xlsxParser 输出一致（sheet_to_json header:1），courseTableParser / RuleEngine 复用同一套下游逻辑
 * 纯核心模块，禁止 import electron
 */
import type { XlsxParseResult } from '../../src/types'
import { assertSheetRows } from './limits'

export async function parseCsv(filePath: string): Promise<XlsxParseResult> {
  const fs = await import('node:fs/promises')
  const bytes = await fs.readFile(filePath)
  let content: string
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch {
    try { content = new TextDecoder('gbk', { fatal: true }).decode(bytes) }
    catch { throw new Error('CSV 编码无法识别，请另存为 UTF-8 后重试') }
  }
  const rows = parseCsvRows(content)
  // 与 xlsx 同一条行数闸：csv 是纯文本，展开后同样是二维数组，量级控制一致
  assertSheetRows('Sheet1', rows.length)
  return { sheets: [{ name: 'Sheet1', rows }] }
}

/** 逐字符状态机解析 CSV（正确处理引号包裹与内部逗号） */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0
  const n = text.length
  while (i < n) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === ',') {
      row.push(field)
      field = ''
      i += 1
      continue
    }
    if (ch === '\r') {
      i += 1
      continue
    }
    if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i += 1
      continue
    }
    field += ch
    i += 1
  }
  // 收尾：末尾字段或最后一行无换行
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}
