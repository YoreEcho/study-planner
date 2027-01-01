import { setImmediate as yieldTurn } from 'node:timers/promises'
import { decodePngGray, detectBorders, pickMasterRows, type GrayImage, type BorderGrid } from '../gridBorders'
import { readImageSize, rebuildTimetableGrid } from '../ocrGrid'
import type { TesseractWord } from './imageParser'

export const GRID_REVIEW = '表格线影响识别，已重新识别。请逐项核对星期、时间和教室，无法确认星期的列不会导入。'

/** Only the private grayscale buffer is modified. Never write the user's file. */
export async function prepareGridRetry(
  img: GrayImage, grid: BorderGrid, cancelled: () => boolean
) {
  const { width, height, gray } = img
  const { vLines, hLinesPerCol } = grid
  if (cancelled() || vLines.length < 5 || vLines.length > 32 ||
      pickMasterRows(grid).length < 3) return
  // Border detection returns each stroke's leading edge. Whiten a narrow strip
  // only along detected lines, respecting per-column breaks for merged cells.
  for (const x of vLines) {
    for (let y = 0; y < height; y++) gray.fill(255, y * width + x, y * width + Math.min(width, x + 4))
  }
  hLinesPerCol.forEach((ys, i) => {
    for (const top of ys) {
      for (let y = top; y < Math.min(top + 4, height); y++) {
        gray.fill(255, y * width + vLines[i]!, y * width + vLines[i + 1]!)
      }
    }
  })
  // PGM is supported by the existing offline OCR worker. No PNG re-encoding,
  // temp paths, new libraries or round-trip through the renderer.
  // Preserve small glyphs in dense weekly grids. Keep the retry under 8 MP.
  const pitch = width / (vLines.length - 1)
  const ratio = height < 600 || pitch > 300 ? 1 : pitch < 180 ? 2 : 1.5
  if (ratio > 1 && width * height * ratio * ratio <= 8_000_000) {
    const w = Math.floor(width * ratio), h = Math.floor(height * ratio)
    const header = Buffer.from('P5\n' + w + ' ' + h + '\n255\n')
    const buffer = Buffer.alloc(header.length + w * h)
    header.copy(buffer)
    for (let y = 0; y < h; y++) {
      if (y % 64 === 0) {
        await yieldTurn()
        if (cancelled()) return
      }
      const v = y / ratio, t = Math.floor(v), dy = v - t
      const i = t * width, j = Math.min(height - 1, t + 1) * width
      for (let x = 0; x < w; x++) {
        const u = x / ratio, k = Math.floor(u), dx = u - k, l = Math.min(width - 1, k + 1)
        buffer[header.length + y * w + x] = Math.round(
          (1 - dy) * (gray[i+k]! * (1-dx) + gray[i+l]! * dx) +
          dy * (gray[j+k]! * (1-dx) + gray[j+l]! * dx))
      }
    }
    const scaled = (xs: number[]) => xs.map(x => Math.round(x * ratio))
    return { buffer, grid: { vLines: scaled(vLines), hLinesPerCol: hLinesPerCol.map(scaled), masterRows: [] } }
  }
  const scale = Math.max(1, width / 2600, height / 2400)
  const w = Math.floor(width / scale), h = Math.floor(height / scale)
  const header = Buffer.from('P5\n' + w + ' ' + h + '\n255\n')
  const buffer = Buffer.alloc(header.length + w * h)
  header.copy(buffer)
  if (scale === 1) buffer.set(gray, header.length)
  else {
    for (let y = 0; y < h; y++) {
      if (y % 64 === 0) {
        await yieldTurn()
        if (cancelled()) return
      }
      const start = Math.floor(y * scale), end = Math.floor((y + 1) * scale)
      for (let x = 0; x < w; x++) {
        const left = Math.floor(x * scale), right = Math.floor((x + 1) * scale)
        let sum = 0
        for (let row = start; row < end; row++) {
          for (let col = left; col < right; col++) sum += gray[row * width + col]!
        }
        buffer[header.length + y * w + x] = Math.round(sum / ((right - left) * (end - start)))
      }
    }
  }
  const scaled = (values: number[]) => values.map(v => Math.floor(v / scale))
  return { buffer, grid: { vLines: scaled(vLines), hLinesPerCol: hLinesPerCol.map(scaled), masterRows: [] } }
}


/** Normalize only the private grid buffer when the background dominates. */
export function normalizeGridInk({ gray }: GrayImage): void {
  const hist = new Uint32Array(256)
  for (const n of gray) hist[n] = hist[n]! + 1
  let bg = 0
  for (let i = 1; i < 256; i++) if (hist[i]! > hist[bg]!) bg = i
  if (hist[bg]! < gray.length / 2) return
  const dark = bg < 96
  let ink = dark ? 255 : 0
  let count = 0
  while (ink !== bg) {
    count += hist[ink]!
    if (count >= gray.length * 0.01) break
    ink += dark ? -1 : 1
  }
  const range = Math.abs(bg - ink)
  if (range < 20 || (!dark && range >= 100)) return
  const lut = new Uint8ClampedArray(256)
  for (let i = 0; i < 256; i++) lut[i] = 255 * (i - ink) / (bg - ink)
  for (let i = 0; i < gray.length; i++) gray[i] = lut[gray[i]!]!
}

export async function recognizeGrid(
  source: Buffer, words: TesseractWord[], cancelled: () => boolean,
  recognize: (image: Buffer) => Promise<TesseractWord[]>
): Promise<{ table?: string[][]; spans?: [number,number,number][]; gridReview?: string }> {
  const size = readImageSize(source)
  if (!size || cancelled()) return {}
  if (size.width * size.height > 8_000_000) {
    // Keep the original single-pass behavior on very large inputs.
    return { table: rebuildTimetableGrid(words, source).table ?? undefined }
  }
  const img = decodePngGray(source)
  if (!img) return {}
  normalizeGridInk(img)
  const grid = detectBorders(img)
  if (!grid) return {}
  const first = rebuildTimetableGrid(words, source, grid)
  if (first.table) return { table: first.table, spans: first.spans }
  const retry = await prepareGridRetry(img, grid, cancelled)
  if (!retry || cancelled()) return {}
  const tokens = await recognize(retry.buffer)
  if (cancelled()) return {}
  const result = rebuildTimetableGrid(tokens, source, retry.grid)
  const days = result.debug.headers.map(h => h.weekday).filter(day => day != null)
  if (!result.table || result.table.length < 2 || days.length < 3 || new Set(days).size !== days.length) return {}
  return { table: result.table, spans: result.spans, gridReview: GRID_REVIEW }
}
