import { addSpan } from './rowSpans'
/**
 * xlsx 解析器：SheetJS → 每 sheet 字符串二维数组
 * - sheet_to_json({header:1, raw:false, defval:''}) 取格式化文本
 * - 合并单元格：SheetJS 不展开，垂直合并由 courseTableParser 的"首列为空继承上一非空行"机制处理
 * 纯核心模块，禁止 import electron
 */
import type { XlsxParseResult } from '../../src/types'
import { assertSheetCount, assertSheetRows } from './limits'

export async function parseXlsx(filePath: string): Promise<XlsxParseResult> {
  const fs = await import('node:fs/promises')
  const buffer = await fs.readFile(filePath)
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buffer, { type: 'buffer' })

  // ★ 表数闸在展开任何工作表**之前**：SheetNames 是元数据，代价为零；
  //   一旦开始 sheet_to_json，多余的宽表就已经被展开成内存里的二维数组了。
  assertSheetCount(wb.SheetNames.length)

  const sheets = wb.SheetNames.map((name): { name: string; rows: string[][] } => {
    const ws = wb.Sheets[name]
    if (!ws) return { name, rows: [] }
    // ★ 行数闸用 `!ref` 先判：ref 只是 Excel 的「已用区域」字符串（如 "A1:H3000"），
    //   解码得到末行号即行数上界，不需要展开整表。超限直接抛，不静默截断 ——
    //   截断会让用户拿到一份「少了几门课但看起来正常」的课表。
    const ref = ws['!ref']
    if (ref) {
      const range = XLSX.utils.decode_range(ref)
      assertSheetRows(name, range.e.r + 1)
    }
    const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false, // 格式化文本（w 值），保证 "08:00" 不变成小数
      defval: '' // 空单元格补空串，保持列对齐
    })
    const rows = raw.map((row) => (row as unknown[]).map((cell) => (cell == null ? '' : String(cell).trim())))
    // 兜底：`!ref` 缺失或失真时（第三方工具产出的 xlsx 可能没有 ref），按实际行数再判一次
    assertSheetRows(name, rows.length)
    const origin = ref ? XLSX.utils.decode_range(ref).s : { r: 0, c: 0 }
    for (const {s, e} of ws['!merges'] ?? []) {
      const row = rows[s.r - origin.r]
      if (row && s.c === e.c && e.r - origin.r < rows.length) {
        addSpan(row, s.c - origin.c, e.r - s.r + 1)
      }
    }
    return { name, rows }
  })

  return { sheets }
}
