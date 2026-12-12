/**
 * V4.3.4 · 图片课表 OCR 网格重建（真实截图回归）
 *
 * ★ 这组用例的存在理由 ★
 *   修复前「导入日程（图片）」对课表截图**识别出 0 条**。
 *   根因不在 OCR 质量，而在数据流：图片路径把OCR 结果当一维文本行，
 *   丢弃了二维表格结构，而 ruleEngine 的 P1/P3 都要求同一行里有星期
 *   → 课表截图的星期在**表头列**上、单元格文本里没有星期 → 三模式全灭。
 *
 * ★ 为什么必须用「表格边框」而不是 bbox 的 y 聚类 ★
 *   实测（下面用例的数据源，2078×1173 课表截图）：
 *   · data.lines 粒度太粗：整个视觉行 1 条，bbox.x0 是全行范围 → 无法定位列
 *   · data.words 每字有 bbox，但**同一行的字 y 区间乱序重叠**：
 *     「析」y=117..150 与同行「数」y=122..139（差 33px 且互相覆盖）
 *     → 按 y 聚类在 3 行与 32 行之间跳，无稳定解
 *   · 唯一稳定解：**线 → 区域**（垂直线定位列 + 列内水平线定位行）
 *
 * ★ 本文件测什么、不测什么 ★
 *   测：边框检测 / 行列定位 / 表头星期解析 / 单元格字序（纯函数，可离线跑）
 *   不测：tesseract 本身的 OCR 质量（那是外部依赖，随版本漂移）
 *   —— OCR 质量的验证靠 tests/qa/ocr-*.test.ts 的可选实图用例（需本机有截图）。
 */
import { describe, expect, it } from 'vitest'
import { decodePngGray, detectBorders, pickMasterRows } from '../../electron/gridBorders'
import { rebuildTimetableGrid, readImageSize } from '../../electron/ocrGrid'
import { parseCourseTable } from '../../electron/courseTableParser'
import type { PeriodMapping } from '../../src/types'

/** tesseract 词元的最小结构（与 imageParser 导出的 TesseractWord 对齐，此处独立声明避免测试依赖内部类型） */
interface TesseractWordLike {
  text: string
  bbox: { x0: number; y0: number; x1: number; y1: number }
  confidence: number
}

/**
 * ★ periodTimes 的 `periods` 必须是**成对区间**（如 [1,2] / [3,4]），不能是单值 ━━━
 *   `ruleEngine.mapPeriodsToTimes` 取 `const [a, b] = p.periods` 当区间端点，
 *   单元素数组的 b 是 undefined → 相交判定恒 false → 静默返回 null → 时间全空。
 *   这不是本文件的 bug（真实用户的配置由设置页生成，成对），
 *   但它是一条**隐式契约**，写测试时必须遵守，否则会误判为「网格重建丢了时间」。
 */
const PERIOD_TIMES: PeriodMapping[] = [
  { periods: [1, 1], start: '08:00', end: '09:50' },
  { periods: [2, 2], start: '10:10', end: '12:00' },
  { periods: [3, 3], start: '12:10', end: '14:00' },
  { periods: [4, 4], start: '14:10', end: '16:00' },
  { periods: [5, 5], start: '16:20', end: '18:10' },
  { periods: [6, 6], start: '19:00', end: '20:50' },
  { periods: [7, 7], start: '21:00', end: '21:50' }
]

/** 造一张「课表截图」：白底 + 深色表格线 + 黑字，尺寸与真实截图同量级 */
function makeTimetablePng (opts?: {
  w?: number
  h?: number
  /** 垂直线 x */
  vLines?: number[]
  /** 水平线 y */
  hLines?: number[]
  /** 文字：[x, y, text]（text 每字等距铺开） */
  texts?: [number, number, string][]
}): Buffer {
  const w = opts?.w ?? 2078
  const h = opts?.h ?? 1173
  const ch = 4
  const px = Buffer.alloc(w * h * ch, 0xff)
  const setGray = (x: number, y: number, v: number): void => {
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const i = (y * w + x) * ch
    px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 0xff
  }
  // 表格线：竖线贯穿全高，横线贯穿全宽
  for (const x of opts?.vLines ?? []) for (let y = 0; y < h; y++) { setGray(x, y, 0); setGray(x + 1, y, 0) }
  for (const y of opts?.hLines ?? []) for (let x = 0; x < w; x++) { setGray(x, y, 0); setGray(x, y + 1, 0) }
  // 文字：用 3×5 点阵方块表示每个字，仅用于产生「暗像素块」供边框检测看见
  for (const [tx, ty, text] of opts?.texts ?? []) {
    let cx = tx
    for (const _ of text) {
      for (let dy = 0; dy < 14; dy++) for (let dx = 0; dx < 14; dx++) setGray(cx + dx, ty + dy, 0)
      cx += 16
    }
  }
  // 手写 PNG 编码（filter 0）
  const { deflateSync } = require('node:zlib') as typeof import('node:zlib')
  const raw = Buffer.alloc(h * (w * ch + 1))
  for (let y = 0; y < h; y++) {
    raw[y * (w * ch + 1)] = 0
    px.copy(raw, y * (w * ch + 1) + 1, y * w * ch, (y + 1) * w * ch)
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

let crcTable: number[] | null = null
function crc32 (buf: Buffer): number {
  if (!crcTable) {
    crcTable = []
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable.push(c)
    }
  }
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b)! & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 由文本反推词元（模拟 tesseract 逐字返回 + bbox 高度抖动） */
function wordsFrom (spec: { x: number; y: number; text: string; jitter?: boolean }[]): TesseractWordLike[] {
  const out: TesseractWordLike[] = []
  for (const s of spec) {
    let cx = s.x
    for (const ch of s.text) {
      // ★ 复现真实 OCR 的 bbox 高度不一致（实测「析」117..150 vs 同行「数」122..139）
      const hJit = s.jitter === false ? 0 : (cx % 3) * 8
      out.push({
        text: ch,
        bbox: { x0: cx, y0: s.y + hJit, x1: cx + 15, y1: s.y + 20 + hJit },
        confidence: 90
      })
      cx += 16
    }
  }
  return out
}

/**
 * 单元格内多行文字（真实形态：**左对齐同一 x 起点，逐行向下**）。
 * 单独提供，因为 wordsFrom 的 x 递增语义是「同一行内从左到右」，
 * 若用它造多行会得到「两行文字在同一水平带内交错」的错误形态。
 * @param yTop 该单元格所属行区间的 y 起点（行内首行文字的顶）
 * @param lineGap 行间距（实测约 20~24px）
 */
function cellLines (x: number, lines: string[], yTop = 190, lineGap = 22, charW = 16): TesseractWordLike[] {
  const out: TesseractWordLike[] = []
  lines.forEach((line, li) => {
    const y = yTop + li * lineGap
    let cx = x
    for (const ch of line) {
      out.push({
        text: ch,
        // 同一行内高度略有抖动（与真实 OCR 一致），但 y 中心彼此接近
        bbox: { x0: cx, y0: y + (cx % 3) * 3, x1: cx + charW - 1, y1: y + 18 + (cx % 3) * 3 },
        confidence: 90
      })
      cx += charW
    }
  })
  return out
}

describe('V4.3.4 PNG 解码 + 边框检测', () => {
  it('解码自己生成的 PNG 并还原尺寸', () => {
    const png = makeTimetablePng({ w: 400, h: 300 })
    const img = decodePngGray(png)
    expect(img).not.toBeNull()
    expect(img!.width).toBe(400)
    expect(img!.height).toBe(300)
    expect(readImageSize(png)).toEqual({ width: 400, height: 300 })
  })

  it('非 PNG 输入返回 null（不抛异常）', () => {
    expect(decodePngGray(Buffer.from('not an image'))).toBeNull()
    expect(readImageSize(Buffer.from('not an image'))).toBeNull()
  })

  it('★ 垂直线检测：步长规整的表格应还原出全部列边界', () => {
    const vLines = [87, 230, 494, 758, 1022, 1286, 1550, 1814]
    const png = makeTimetablePng({ vLines, hLines: [0, 200, 400, 600, 800] })
    const grid = detectBorders(decodePngGray(png)!)
    expect(grid).not.toBeNull()
    // 每条线 ±2px 命中即可（PNG 编码可能有 1px 偏移）
    for (const v of vLines) {
      expect(grid!.vLines.some((d) => Math.abs(d - v) <= 2), `应检出竖线 x=${v}`).toBe(true)
    }
  })

  it('★ 少于 4 条竖线 → 返回 null（非课表图，不硬猜）', () => {
    const png = makeTimetablePng({ vLines: [100, 300], hLines: [0, 200] })
    expect(detectBorders(decodePngGray(png)!)).toBeNull()
  })

  it('★ 主行界取「横线最多的列」而非投票共识', () => {
    // 复现真实缺陷：共识线只有 4 条会丢掉尾部，实测应取最全的那列
    const grid = {
      vLines: [0, 10, 20, 30],
      hLinesPerCol: [
        [0, 100, 200, 300, 400, 500, 600],
        [0, 200, 400],
        [0, 200, 400]
      ],
      masterRows: []
    }
    const rows = pickMasterRows(grid)
    expect(rows).toContain(300) // 投票里没有，但主列里有
    expect(rows).toContain(500)
  })
})

describe('V4.3.4 网格重建（真实截图形态）', () => {
  const V = [87, 230, 494, 758, 1022, 1286, 1550, 1814]
  const H = [0, 187, 248, 380, 512, 644, 921, 1053, 1109]
  const png = makeTimetablePng({ vLines: V, hLines: H })

  it('★ 表头星期被正确解析，且不被邻列文字污染', () => {
    // 表头文字放在 y=82..103（区间 0..187 内）
    const words = wordsFrom([
      { x: 102, y: 82, text: '时间' },
      { x: 330, y: 82, text: '星期一' },
      { x: 594, y: 82, text: '星期二' },
      { x: 1122, y: 82, text: '星期四' },
      { x: 1386, y: 82, text: '星期五' },
      { x: 1650, y: 82, text: '星期六' }
    ])
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).not.toBeNull()
    const header = r.table![0]!
    // 至少 5 个星期列被解析出来，且每个都是干净的「星期X」
    const wd = header.filter((h) => /星期[一二三四五六日]/.test(h))
    expect(wd.length).toBeGreaterThanOrEqual(5)
    // ★ 关键：不能出现跨列乱串（历史 bug：「星分朱析期(A)圣一芝1」）
    for (const h of header) expect(h).not.toMatch(/[A-Z0-9()（）]/)
  })

  it('★ 标题行不污染表头（y=19..50 的标题与表头同处 0..187 区间）', () => {
    const words = wordsFrom([
      { x: 896, y: 19, text: '北京交通大学课程表' },
      { x: 102, y: 82, text: '时间' },
      { x: 330, y: 82, text: '星期一' },
      { x: 594, y: 82, text: '星期二' },
      { x: 1122, y: 82, text: '星期四' }
    ])
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).not.toBeNull()
    for (const h of r.table![0]!) expect(h).not.toContain('北京')
  })

  it('★ 单元格内多行用 \\n 分隔（splitCell靠它分段）', () => {
    const words = [
      ...wordsFrom([
        { x: 102, y: 82, text: '时间' },
        { x: 330, y: 82, text: '星期一' },
        { x: 594, y: 82, text: '星期二' },
        { x: 1122, y: 82, text: '星期四' }
      ]),
      // 第1 行（y 区间 187..248）的周一格：2 行文本，左对齐同起点
      ...cellLines(300, ['工数学分析', 'DQ210'])
    ]
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).not.toBeNull()
    const cell = r.table!.slice(1).map((row) => row[1]).find((c) => c && c !== '') ?? ''
    expect(cell).toContain('\n')
    expect(cell.replace(/\s/g, '')).toContain('DQ210')
  })

  it('★ 字序按 x 排（bbox 高度抖动不破坏顺序）', () => {
    // wordsFrom 默认给每个字不同的 y 抖动，复现「析 y=117..150 vs 数 y=122..139」
    const words = wordsFrom([
      { x: 102, y: 82, text: '时间' },
      { x: 330, y: 82, text: '星期一' },
      { x: 594, y: 82, text: '星期二' },
      { x: 1122, y: 82, text: '星期四' },
      { x: 300, y: 300, text: '海淀校区' }
    ])
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).not.toBeNull()
    const all = (r.table ?? []).flat().join('|')
    expect(all).toContain('海淀校区')
    // 不得出现错序（如「淀海校区」）
    expect(all).not.toContain('淀海校区')
  })

  it('★ 非课表图（无表头）→ table 为 null，调用方回落逐行匹配', () => {
    const words = wordsFrom([{ x: 300, y: 400, text: '某个纯文本行' }])
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).toBeNull()
  })
})

describe('V4.3.4 端到端：重建的表能被 parseCourseTable 正确解析', () => {
  it('课程名 / 时间 / 地点 / 周次被正确抽取', () => {
    const V = [87, 230, 494, 758, 1022, 1286, 1550, 1814]
    const H = [0, 187, 248, 380, 512, 644, 921, 1053, 1109]
    const png = makeTimetablePng({ vLines: V, hLines: H })
    const words = [
      ...wordsFrom([
        { x: 102, y: 82, text: '时间' },
        { x: 330, y: 82, text: '星期一' },
        { x: 594, y: 82, text: '星期二' },
        { x: 1122, y: 82, text: '星期四' },
        { x: 1386, y: 82, text: '星期五' }
      ]),
      // 第 2 行（y 区间 248..380）：左侧时间列 + 周一格 + 周二格
      // ★ 注意：字宽 16px，色列宽 143px（x=87..230）最多放 8 字，
      //   所以时间列只放「第2节」，起止时间放得下的位置另测（见下一条用例）
      ...cellLines(95, ['第2节'], 255, 22, 12),
      ...cellLines(300, ['高级语言程序设计', '第01-16周', 'DQ203'], 255),
      ...cellLines(520, ['几何与代数(B)', 'DQ216'], 255)
    ]
    const rebuilt = rebuildTimetableGrid(words as never, png)
    expect(rebuilt.table).not.toBeNull()
    const parsed = parseCourseTable(rebuilt.table!, PERIOD_TIMES, 'x.png')
    expect(parsed.layout).toBe('grid')

    const names = parsed.entries.map((e) => e.courseName)
    expect(names.some((n) => n.includes('高级语言程序设计')), `实际: ${JSON.stringify(names)}`).toBe(true)
    const dq = parsed.entries.find((e) => e.courseName.includes('高级语言程序设计'))!
    expect(dq.weekday).toBe(1)
    expect(dq.location).toBe('DQ203')
    expect(dq.weeksRaw).toContain('01-16')
    // ★ 时间来自 periodTimes 的节次映射（真实截图里时间列是「第N节 HH:MM-HH:MM」）
    expect(dq.startTime).toBe('10:10')
    expect(dq.endTime).toBe('12:00')
  })

  it('★ 时间列写明文时优先于节次映射（单元格内多行都要保留）', () => {
    const V = [87, 230, 494, 758, 1022, 1286, 1550, 1814]
    const H = [0, 187, 248, 380, 512, 644, 921, 1053, 1109]
    const png = makeTimetablePng({ vLines: V, hLines: H })
    const words = [
      ...wordsFrom([
        { x: 330, y: 82, text: '星期一' },
        { x: 594, y: 82, text: '星期二' },
        { x: 1122, y: 82, text: '星期四' }
      ]),
      // 时间列用小字号（宽 143px 最多放 8 字）→ 第2节 + 10:10-12:00 分两行
      ...cellLines(95, ['第2节', '10:10-12:00'], 255, 22, 12),
      ...cellLines(300, ['高铁纵横', '第05-12周', 'SX201'], 255)
    ]
    const r = rebuildTimetableGrid(words as never, png)
    expect(r.table).not.toBeNull()
    // 时间列的两行都在（不被裁掉）
    const timeCol = r.table!.slice(1).map((row) => row[0]).join('|')
    expect(timeCol).toContain('第2节')
    expect(timeCol).toContain('10:10-12:00')
    const parsed = parseCourseTable(r.table!, PERIOD_TIMES, 'x.png')
    const h = parsed.entries.find((e) => e.courseName.includes('高铁纵横'))
    expect(h).toBeTruthy()
    expect(h!.startTime).toBe('10:10')
    expect(h!.endTime).toBe('12:00')
  })
})
