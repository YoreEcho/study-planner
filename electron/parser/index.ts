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
import type { OcrRuntimeOptions } from './imageParser'

export interface ParsedContent {
  textLines: string[] // 全部文本行（docx 段落 / xlsx 行拼接 / pdf 聚合行 / OCR 文本行）
  tables: string[][][] // 全部表格（docx <table> / xlsx sheets 展开为表；pdf/image 为空）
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

  if (ext === 'docx') {
    const r: DocxParseResult = await parseDocx(filePath)
    return { textLines: r.textLines, tables: r.tables, sheets: [], kind: 'docx' }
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
    return { textLines: r.textLines, tables: [], sheets: [], kind: 'pdf' }
  }
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
    if (!ocrOpts || !ocrOpts.langPath) {
      throw new Error('图片解析缺少 OCR 配置（langPath），请通过导入向导重新发起')
    }
    // 动态 import：非 OCR 路径（含全部既有单测）不加载 tesseract.js
    const { ocrImage } = await import('./imageParser')
    const textLines = await ocrImage(filePath, {
      langPath: ocrOpts.langPath,
      workerPath: ocrOpts.workerPath,
      corePath: ocrOpts.corePath,
      onProgress: (stage, progress, message) =>
        ocrOpts.onOcrProgress?.({ taskId: ocrOpts.taskId ?? '', stage, progress, message })
    })
    return { textLines, tables: [], sheets: [], kind: 'image' }
  }

  throw new Error(`不支持的文件类型 .${ext}（仅支持 .docx / .xlsx / .xls / .xlsm / .csv / .pdf / .jpg / .png）`)
}
