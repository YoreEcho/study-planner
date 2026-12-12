/**
 * 导入解析的资源边界（纯核心模块，禁止 import electron）
 *
 * ── 为什么需要这一层 ──────────────────────────────────────────────────────
 * docx / xlsx / pdf / 图片 OCR 都是「用户主动选择」的复杂输入格式，但**主动选择
 * 不等于文件可控**：教务系统导出的 xlsx 可能是几千行的全量成绩册，扫描件 PDF
 * 可能是几百页的整本手册，截图可能是 8000px 长的长图。这类输入一旦原样送进
 * 解析器，后果不是「报错」而是**主进程卡死或内存被吃满** —— 表现为主窗口
 * 长时间无响应，用户既看不到进度也不知道该等还是该杀进程。
 *
 * ── 设计取舍：超限必须**报错**，不截断 ────────────────────────────────────
 * 截断（例如只取前 3000 行）看起来「更友好」，但对课表解析是**静默数据丢失**：
 * 用户会得到一份少了几门课的课表，而且没有任何提示说它不完整。宁可明确拒绝并
 * 告诉用户上限是多少、该怎么办（拆分文件 / 裁小截图），也不要给一份看起来正常
 * 但其实残缺的结果。
 *
 * ── 数值怎么定的（不是随手取整）──────────────────────────────────────────
 * · 40 MB：本仓库实测最小的教务导出 xlsx 约 12 KB、常见培养方案 docx < 2 MB、
 *   含大量图片的 docx 约 10~20 MB。40 MB 足以覆盖正常课表/方案，又能挡住
 *   「误选整个学期的资料压缩包解出来的巨型文件」。
 * · 12 个工作表：教务课表导出普遍 1~3 个 sheet（课表 + 说明 + 教师名单），
 *   12 已非常宽松；再多的表一定是别的业务表，解析它们只会拖慢并产出噪声。
 * · 每表 3000 行：一学期课表的结构化行数在几十行量级，3000 行足够容纳
 *   「列表式逐条时间安排」，又能挡住整册成绩单。
 * · 200 页 PDF：课表/培养方案通常 < 20 页。
 * · 20000 行文本：与 200 页 PDF 的量级匹配，防止逐行规则匹配阶段退化。
 * · 90 秒 OCR：本机 1080p 课表截图实测 3~8 秒；90 秒是「明显卡住」的判定线，
 *   超过即中止并提示裁小图片，而不是让用户对着进度条等未知长度的时间。
 */

import fs from 'node:fs'

/** 单个导入文件的字节上限（40 MB） */
export const MAX_IMPORT_FILE_BYTES = 40 * 1024 * 1024
/** xlsx 允许的最大工作表数 */
export const MAX_XLSX_SHEETS = 12
/** 单个工作表允许的最大行数 */
export const MAX_XLSX_ROWS_PER_SHEET = 3000
/** PDF 允许的最大页数 */
export const MAX_PDF_PAGES = 200
/** 单次解析允许的最大文本行数（docx 段落 / xlsx 行拼接等） */
export const MAX_TEXT_LINES = 20000
/** 单张图片 OCR 识别的超时（毫秒） */
export const OCR_RECOGNIZE_TIMEOUT_MS = 90_000

/** 人类可读的字节数（用于错误文案；不追求精度，只求用户能判断量级） */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '未知大小'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : mb.toFixed(0)} MB`
}

/** 文件名（错误文案只暴露文件名，不暴露用户完整路径） */
export function baseName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath
}

/**
 * 文件体积校验（**纯函数**，便于单测直接构造边界值）。
 * @param bytes 实际字节数
 * @param label 展示用的文件名
 * @throws Error 超限时抛出可读错误
 */
export function checkImportFileSize(bytes: number, label: string): void {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new Error(`无法读取「${label}」的体积，已中止导入`)
  }
  if (bytes > MAX_IMPORT_FILE_BYTES) {
    throw new Error(
      `「${label}」体积 ${formatBytes(bytes)}，超过单文件上限 ${formatBytes(MAX_IMPORT_FILE_BYTES)}。` +
        `请拆分文件后重试（例如只导出需要的学期 / 只保留课表工作表）。`
    )
  }
}

/**
 * 读盘前先校验体积。**必须在解析之前调用** —— 解析器一旦把整个文件读进内存，
 * 再校验就已经晚了（xlsx / pdf / docx 都是 `readFile` 全量载入）。
 *
 * ★ 文件读不到时**直接放过，不在这里抛**：体积闸的职责是给「真实存在的大文件」设上限，
 *   而不是抢在解析器前面报告「文件不存在」。两条理由：
 *   · 各解析器自带的错误更具体（图片会说「图片文件不存在」，docx 会给 ENOENT 路径），
 *     由体积闸先抛会把这些可读错误统一变成「无法读取体积」，反而更难排查；
 *   · 上层（`parseByExt`）还有扩展名校验、OCR 配置校验等**不依赖磁盘**的前置检查，
 *     它们必须先于任何 IO 生效。
 */
export function assertImportFileSize(filePath: string): void {
  let size: number
  try {
    size = fs.statSync(filePath).size
  } catch {
    // 文件不存在 / 无权限 → 交给后续解析器报它自己的错
    return
  }
  checkImportFileSize(size, baseName(filePath))
}

/** 工作表数量校验 */
export function assertSheetCount(count: number): void {
  if (count > MAX_XLSX_SHEETS) {
    throw new Error(
      `该表格含 ${count} 个工作表，超过上限 ${MAX_XLSX_SHEETS} 个。` +
        `请只保留课表相关的工作表后另存再导入。`
    )
  }
}

/** 单个工作表行数校验（在 sheet_to_json 之前用 `!ref` 判，避免先展开整表再报错） */
export function assertSheetRows(sheetName: string, rowCount: number): void {
  if (rowCount > MAX_XLSX_ROWS_PER_SHEET) {
    throw new Error(
      `工作表「${sheetName}」有 ${rowCount} 行，超过单表上限 ${MAX_XLSX_ROWS_PER_SHEET} 行。` +
        `请删除无关行（如整册成绩、历史记录）后重试。`
    )
  }
}

/** PDF 页数校验 */
export function assertPdfPages(pages: number): void {
  if (pages > MAX_PDF_PAGES) {
    throw new Error(
      `该 PDF 共 ${pages} 页，超过上限 ${MAX_PDF_PAGES} 页。` +
        `请只导出课表所在页面后再导入。`
    )
  }
}

/** 文本行数校验（docx 段落等） */
export function assertTextLines(lineCount: number): void {
  if (lineCount > MAX_TEXT_LINES) {
    throw new Error(
      `解析出 ${lineCount} 行文本，超过上限 ${MAX_TEXT_LINES} 行。` +
        `该文件可能不是课表/培养方案，请确认后改用对应格式。`
    )
  }
}
