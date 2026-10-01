/**
 * xlsx 解析器：SheetJS → 每 sheet 字符串二维数组
 * - sheet_to_json({header:1, raw:false, defval:''}) 取格式化文本
 * - 合并单元格：SheetJS 不展开，垂直合并由 courseTableParser 的"首列为空继承上一非空行"机制处理
 * 纯核心模块，禁止 import electron
 */
import * as XLSX from 'xlsx'
import type { XlsxParseResult } from '../../src/types'

export async function parseXlsx(filePath: string): Promise<XlsxParseResult> {
  const fs = await import('node:fs/promises')
  const buffer = await fs.readFile(filePath)
  const wb = XLSX.read(buffer, { type: 'buffer' })

  const sheets = wb.SheetNames.map((name): { name: string; rows: string[][] } => {
    const ws = wb.Sheets[name]
    if (!ws) return { name, rows: [] }
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false, // 格式化文本（w 值），保证 "08:00" 不变成小数
      defval: '' // 空单元格补空串，保持列对齐
    })
    const rows = raw.map((row) => (row as unknown[]).map((cell) => (cell == null ? '' : String(cell).trim())))
    return { name, rows }
  })

  return { sheets }
}
