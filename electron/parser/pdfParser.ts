import { pdfGrid } from './textTable'
/**
 * pdf 解析器：pdfjs-dist v3 legacy CJS build → 按 y 坐标聚合的 textLines
 * 纯核心模块，禁止 import electron
 * 兼容说明：动态 import + default 互操作，同时适配 esbuild CJS 打包（→ require）与 vitest ESM（→ CJS 命名空间）
 */
import type { PdfParseResult } from '../../src/types'
import { assertPdfPages } from './limits'

interface TextItem {
  str: string
  transform: number[] // [a,b,c,d,e,f]，e=x, f=y
  width: number
  hasEOL?: boolean
}

/** pdfjs Document 代理的最小接口 */
interface PDFDocumentProxy {
  numPages: number
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>
}

interface PdfjsLib {
  getDocument: (opts: { data: Uint8Array }) => { promise: Promise<PDFDocumentProxy> }
}

/**
 * 按页读取文本层，行内按 y 坐标聚合（同一行 y 差 < 3pt），行间按 y 降序输出
 * 无文本层（扫描件）→ textLines 为空数组，由上层给出提示
 */
export async function parsePdf(filePath: string): Promise<PdfParseResult & { grid?: string[][] }> {
  const fs = await import('node:fs/promises')
  const data = new Uint8Array(await fs.readFile(filePath))

  // pdfjs-dist v3 legacy CJS 入口（esbuild CJS 打包下 import() → require；vitest 下为命名空间 + default）
  const mod = (await import('pdfjs-dist/legacy/build/pdf.js')) as Record<string, unknown> & { default?: PdfjsLib }
  const pdfjs: PdfjsLib = (mod.getDocument ? mod : (mod.default as PdfjsLib)) as PdfjsLib
  if (!pdfjs || typeof pdfjs.getDocument !== 'function') {
    throw new Error('pdfjs-dist 加载失败（无法获取 getDocument）')
  }

  const doc = await pdfjs.getDocument({ data }).promise
  // ★ 页数闸在逐页循环之前：pdfjs 的 getTextContent 是逐页真解析，
  //   300 页扫描件会在这一步把主进程按在地上摩擦好几分钟。
  assertPdfPages(doc.numPages)
  let grid: string[][] | undefined
  const textLines: string[] = []

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum)
    const content = await page.getTextContent()
    const items = (content.items as TextItem[]).filter((it) => it.str && it.str.trim().length > 0)

    // 聚合：按 (页, y) 分桶
    const buckets = new Map<number, { x: number; s: string }[]>()
    for (const it of items) {
      const y = Math.round(it.transform[5]) // f = y
      // 找到 3pt 内的已有桶（同一行）
      let targetKey: number | null = null
      for (const key of buckets.keys()) {
        if (Math.abs(key - y) < 3) {
          targetKey = key
          break
        }
      }
      const key = targetKey ?? y
      const arr = buckets.get(key) ?? []
      arr.push({ x: it.transform[4], s: it.str })
      buckets.set(key, arr)
    }

    // 行内按 x 升序拼接；行间按 y 降序（上→下）
    const ys = Array.from(buckets.keys()).sort((a, b) => b - a)
    for (const y of ys) {
      const segs = (buckets.get(y) ?? []).sort((a, b) => a.x - b.x)
      const line = segs.map((seg) => seg.s).join(' ').replace(/\s+/g, ' ').trim()
      if (line) textLines.push(line)
    }
    if (doc.numPages === 1) grid = pdfGrid(ys.map(y => buckets.get(y)!))
  }

  return grid ? { textLines, grid } : { textLines }
}
