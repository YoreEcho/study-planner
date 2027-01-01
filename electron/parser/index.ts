import { addSpan } from './rowSpans'
import { courseLines } from './textTable'
/**
 * ParserRouter：按扩展名路由到 docx / xlsx / pdf / image 解析器
 * 统一产出"文本行 + 表格二维数组"，交给 RuleEngine 或 CourseTableParser
 * 纯核心模块，禁止 import electron
 * V2：jpg/jpeg/png → imageParser（tesseract OCR，只出文本行；langPath 等经 ocrOpts 注入）
 */
import type { DocxParseResult, OcrProgressEvent, XlsxParseResult } from '../../src/types'
import { parseDocx } from './docxParser'
import { parseXlsx } from './xlsxParser'
import { parseCsv } from './csvParser'
import { parsePdf } from './pdfParser'
import { assertImportFileSize, assertTextLines } from './limits'
import type { OcrRuntimeOptions } from './imageParser'

export interface ParsedContent {
  gridReview?: string
  textLines: string[] // 全部文本行（docx 段落 / xlsx 行拼接 / pdf 聚合行 / OCR 文本行）
  tables: string[][][] // 全部表格（docx <table> / xlsx sheets 展开；**image 由 OCR 坐标重建**）
  sheets: { name: string; rows: string[][] }[] // xlsx 原始 sheet 结构（课表 grid 解析用）
  kind: 'docx' | 'xlsx' | 'pdf' | 'image'
}

/** 图片 OCR 可选参数（透传 imageParser；非图片格式忽略） */
export type OcrRouteOptions = OcrRuntimeOptions & {
  /** OCR 过程进度回调（含 stage 映射，供上层发 ocr:progress 事件） */
  onOcrProgress?: (event: OcrProgressEvent) => void
  /** 任务 id（取消语义；透传给进度事件） */
  taskId?: string
}

/** 按扩展名分派解析 */
export async function parseByExt(filePath: string, ocrOpts?: OcrRouteOptions): Promise<ParsedContent> {
  const ext = filePath.toLowerCase().split('.').pop() ?? ''

  // ★★ 体积闸必须在**任何解析器读盘之前**：xlsx / pdf / docx 三路都是 readFile 全量载入，
  //    一旦让超大文件进了解析器，再拦就已经把内存吃掉了（见 limits.ts 的设计取舍）。
  //    放在此处而不是各解析器内部，是为了「所有格式一条线，新增格式忘不了」。
  assertImportFileSize(filePath)

  if (ext === 'docx') {
    const r: DocxParseResult = await parseDocx(filePath)
    assertTextLines(r.textLines.length)
    return { textLines: r.textLines, tables: r.tables.length ? r.tables : courseLines(r.textLines), sheets: [], kind: 'docx' }
  }
  if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'csv') {
    const r: XlsxParseResult = ext === 'csv' ? await parseCsv(filePath) : await parseXlsx(filePath)
    // xlsx/csv：每 sheet 每行单元格以空格拼接为 line（RuleEngine 用）
    const textLines: string[] = []
    for (const sheet of r.sheets) {
      for (const row of sheet.rows) {
        const line = row.join(' ').replace(/\s+/g, ' ').trim()
        if (line) textLines.push(line)
      }
    }
    return { textLines, tables: r.sheets.map((s) => s.rows), sheets: r.sheets, kind: 'xlsx' }
  }
  if (ext === 'pdf') {
    const r = await parsePdf(filePath)
    return { textLines: r.textLines, tables: r.grid ? [r.grid] : courseLines(r.textLines), sheets: [], kind: 'pdf' }
  }
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
    if (!ocrOpts || !ocrOpts.langPath) {
      throw new Error('图片解析缺少 OCR 配置（langPath），请通过导入向导重新发起')
    }
    // 动态 import：非OCR 路径（含全部既有单测）不加载 tesseract.js
    const { ocrImage } = await import('./imageParser')
    const ocr = await ocrImage(filePath, {
      langPath: ocrOpts.langPath,
      workerPath: ocrOpts.workerPath,
      corePath: ocrOpts.corePath,
      onProgress: (stage, progress, message) =>
        ocrOpts.onOcrProgress?.({ taskId: ocrOpts.taskId ?? '', stage, progress, message })
    })

    // ★★ V4.3.4：图片路径必须把**坐标**还原成二维表 ★★
    //旧实现恒返回 { tables: [], sheets: [] }，导致 ipc.ts 的
    // `if (tables.length === 0)` 命中→ 降级 ruleEngine 逐行匹配，
    // 而课表截图的星期在**表头列**上、单元格文本里没有星期 → 三模式全灭 → 0 条。
    // 现改为：用词元 bbox 重建网格，喂给早已存在的 parseCourseTable。
    // 重建失败（非课表截图 / OCR 无 words）时才回落到 textLines。
    for (const [row,col,height] of ocr.spans ?? []) {
      const top = ocr.table?.[row]
      if (top) addSpan(top,col,height)
    }
    const tables = ocr.table ? [ocr.table] : []
    return { textLines: ocr.textLines, tables, sheets: [], kind: 'image', gridReview: ocr.gridReview }
  }

  throw new Error(`不支持的文件类型 .${ext}（仅支持 .docx / .xlsx / .xls / .xlsm / .csv / .pdf / .jpg / .png）`)
}
