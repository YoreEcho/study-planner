/**
 * OCR 坐标 + 表格边框 → 课表二维网格（V4.3.4）
 *
 * ★★★ 完整因果链（真实 bug，勿删这段注释）★★★
 *   用户的课表截图是**二维表**：
 *     表头行（列）：节次 | 时间 | 星期一 … 星期日
 *     左侧列（行）：第1节 08:00-09:50 …
 *     单元格：工数学分析(A)I / 第01-16周 朱圣芝 / 海淀校区 东区一教 / DQ210（四行）
 *
 *   旧链路把 OCR 当**一维文本行**：
 *     ocrImage 返回 string[]（text.split('\n')）→ 坐标丢失
 *     → parseByExt 对 image 返回 { tables: [] }
 *     → ipc.ts `if (tables.length === 0)` 命中 → 降级 extract()逐行匹配
 *     → ruleEngine 的 P1/P3 **都要求同一行有星期**（matchWeekly: `if (!weekday) return null`）
 *     → 单元格文本里没有星期（星期在表头**列**上）→ 三模式全灭 → **「识别出 0 条」**
 *
 *   `electron/courseTableParser.ts` 早已实现grid 布局解析（表头探测 → 列→星期映射
 *   → 单元格拆解），功能现成，只是图片路径拿不到二维结构。那条代码路径从未被触及。
 *
 * ★ 为什么必须用**边框**而不是 bbox 的 y 聚类（实测三次失败的教训）★★
 *   ① data.lines 粒度太粗：整个视觉行 1 条，bbox.x0 是**全行范围**（x=14..1476）→ 无法定位列
 *   ② data.words 每字有 bbox，但**同一行的字 y 区间乱序重叠**：
 *      「析」y=117..150 而同行「数」y=122..139（差 33px 且互相覆盖）
 *      → 按 y 聚类在 3 行与 32 行之间跳，**无稳定解**
 *   ③ 按「整行」检测水平线：课表横线分段画，要求贯穿整行必然漏（最亮行 ratio 仅 0.15）
 *   → 唯一稳定解：**线 → 区域**（见 gridBorders.ts）。实测垂直线步长 264 像素级规整。
 */
import type { TesseractWord } from './parser/imageParser'
import { decodePngGray, detectBorders, pickMasterRows } from './gridBorders'

/** 网格重建的调参（全部来自实测，见文件头） */
const CFG = {
  /** 表头聚类时「同一列」的 x 间隙（实测同列内字间隙 2~8） */
  headerGapPx: 20,
  /** 星期表头最少字符数：单字（"E"）是 OCR 误认，≥2 字才认 */
  minWeekdayChar: 2,
  /** 词元中心点落在边界 ±此值内算命中（容忍线宽与抗锯齿） */
  edgeTolPx: 6,
  /** 单元格内拼接：x 间隙 > 字高 × 此值 才插空格（中文逐字 OCR 的关键参数） */
  spaceGapRatio: 0.6
} as const

interface Token {
  text: string
  cx: number
  cy: number
  x0: number
  y0: number
  x1: number
  y1: number
}

const WEEKDAY_CHAR_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7
}

/** 「星期一」/「周1」/「礼拜日」→ 1..7；无匹配返回 null */
function parseWeekdayHeader (text: string): number | null {
  const m = /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/.exec(text)
  return m ? WEEKDAY_CHAR_MAP[m[1]!] ?? null : null
}

/** 图片尺寸（不解码整图，快速取宽高） */
export function readImageSize (buf: Buffer): { width: number; height: number } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue }
      const marker = buf[i + 1]!
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      }
      i += 2 + buf.readUInt16BE(i + 2)
    }
  }
  return null
}

/** 重建结果 */
export interface GridResult {
  table: string[][] | null
  spans?: [number,number,number][]
  debug: {
    wordsIn: number
    vLines: number[]
    masterRows: number[]
    /** 表头各列解析结果 */
    headers: { x0: number; x1: number; text: string; weekday: number | null }[]
    headerY: [number, number] | null
    dataRows: number
  }
}

/**
 * 重建课表网格。
 * @param words OCR 词元（含 bbox）
 * @param imgBuf 图片原始字节（边框检测需要像素；非 PNG 返回 null 走回落）
 */
export function rebuildTimetableGrid (words: TesseractWord[], imgBuf: Buffer, detected?: import('./gridBorders').BorderGrid): GridResult {
  const toks: Token[] = words
    .filter((w) => w.text.trim() !== '' && Number.isFinite(w.bbox?.x0))
    .map((w) => ({
      text: w.text.trim(),
      cx: (w.bbox.x0 + w.bbox.x1) / 2,
      cy: (w.bbox.y0 + w.bbox.y1) / 2,
      x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1
    }))
  const base: GridResult['debug'] = {
    wordsIn: toks.length, vLines: [], masterRows: [], headers: [], headerY: null, dataRows: 0
  }
  if (toks.length === 0) return { table: null, debug: base }

  // ① 边框 → 行列边界
  const img = detected ? null : decodePngGray(imgBuf)
  const borders = detected ?? (img && detectBorders(img))
  if (!borders) return { table: null, debug: base }
  const { vLines } = borders
  const masterRows = pickMasterRows(borders)
  if (masterRows.length < 2) return { table: null, debug: { ...base, vLines, masterRows } }
  const colCount = vLines.length - 1

  // ② 定位表头行：masterRows 划出的区间里，找「含≥3 个可解析星期列」的那一条
  //★ 聚类必须在**单个列区间内**做，不能全局按 x 聚 ━━━━━━━━━━━━━━━
  //   实测踩坑：全局聚类时，表头文字「星期一」的相邻列里也有「星」「期」等字
  //   （实测「星期一」x=330..394，而 x=362 的「期」属于它自己、x=1914 的「星」属于星期日），
  //   一旦间隙阈值放宽就把**邻列的字并进同一簇**，
  //   得到「星分朱析期(A)圣一芝1」这种跨列乱串 → 星期表头解析全部失败（headerY=null）。
  //   列区间来自边框检测（步长 264 像素级可靠），直接按列切片最稳。
  //
  //★★ 还要在区间内**按 y 二次切分** ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //   实测：masterRows 的第一个区间是 y=0..187，里面同时有
  //     「北京交通大学课程表」（y≈19..50，标题）
  //     「节次 时间 星期一 … 星期日」（y≈82..103，真正的表头）
  //     以及第 1 节课的文字（y≈117..230，溢出了本区间）
  //   不二次切分的话，标题字会被拼进「节次」列、且星期列的文本被拉长。
  //   判据：一个候选行区间内，把词元按 y 聚成子行，**逐个子行**尝试解析星期表头。
  let headerRowIdx = -1
  let headerInfo: { x0: number; x1: number; text: string; weekday: number | null }[] = []
  let headerY: [number, number] = [0, 0]

  /** 在一个 y 区间内，按列切片解析表头；返回各列信息 */
  const parseHeaderInBand = (band: Token[]): { x0: number; x1: number; text: string; weekday: number | null }[] => {
    const info: { x0: number; x1: number; text: string; weekday: number | null }[] = []
    for (let ci = 0; ci < colCount; ci++) {
      const a = vLines[ci]!
      const b = vLines[ci + 1]!
      const cell = band.filter((t) => t.cx >= a && t.cx < b)
      if (cell.length === 0) continue
      const byX = [...cell].sort((p, q) => p.x0 - q.x0)
      const groups: Token[][] = []
      let cur: Token[] = []
      let curX1 = -1
      for (const t of byX) {
        if (cur.length > 0 && t.x0 - curX1 > CFG.headerGapPx) { groups.push(cur); cur = [] }
        cur.push(t)
        curX1 = Math.max(curX1, t.x1)
      }
      if (cur.length > 0) groups.push(cur)
      groups.sort((p, q) => (q[q.length - 1]!.x1 - q[0]!.x0) - (p[p.length - 1]!.x1 - p[0]!.x0))
      const g = groups[0]!
      const text = g.map((x) => x.text).join('')
      const chars = [...text.replace(/\s+/g, '')]
      info.push({
        x0: g[0]!.x0,
        x1: Math.max(...g.map((x) => x.x1)),
        text,
        weekday: chars.length >= CFG.minWeekdayChar ? parseWeekdayHeader(text) : null
      })
    }
    return info
  }

  /** 把一个 y 区间内的词元按 y 聚成子行 */
  const subRowsOf = (band: Token[], tol: number): Token[][] => {
    const byY = [...band].sort((a, b) => a.cy - b.cy)
    const groups: Token[][] = []
    for (const t of byY) {
      const last = groups[groups.length - 1]
      if (last && t.cy - last[last.length - 1]!.cy <= tol) last.push(t)
      else groups.push([t])
    }
    return groups
  }

  /**
   * ★★ 子行容差必须是**绝对像素**，不能用区间高度的分数 ━━━━━━━━━━━━━━━
   *   实测踩坑（两次）：
   *   ① 用「区间高 / 4」= 46px → 表头行（y=78..103）与第1 节课（y=117..）
   *      之间的间距恰好 < 46px，两者被并进同一子行，
   *      列文本混成「工第科01-16数学周星分朱析期(A)圣一芝1」→ 星期表头解析必然失败。
   *   ② 改小后表头三个字内部「星」「期」「一」的**中心差**也会被容差切开
   *      （实测星 y=82..102、期 y=82..103、一 y=91..94，中心差 8~10px，
   *        而 OCR 给的 bbox 高度不一，中心差可达 15px）。
   *   → 结论：容差取**字高量级**（约 0.6 × 中文字高 ≈ 18px）：
   *      能切开「表头行 vs 课程行」（相差 39px+），又能容下同一行内的字高抖动（≤15px）。
   *   这个值与 fontSize 无关，用图片高度按比例估计：课表行高约 130px 时取 18~20px。
   */
  const subTol = Math.max(10, Math.min(24, Math.round((masterRows[1]! - masterRows[0]!) * 0.14)))

  /**
   * 调试轨迹：设`OCR_GRID_DEBUG=1` 打开。
   *
   * ★ 为什么保留它：表头探测是本模块最容易「静默失败」的一环——
   *   探测不到就 return table:null，调用方**静默回落**到逐行匹配，
   *   用户看到的是「识别出 0 条」而不是任何报错。
   *   实测排查这个问题时，这条轨迹是唯一能看出「哪一步偏了」的手段
   *   （当时就是靠它发现子行把标题和表头并到了一起）。
   *   生产环境不设该变量，零开销。
   */
  const __dbg: string[] = []
  for (let r = 0; r + 1 < masterRows.length && headerRowIdx < 0; r++) {
    const y0 = masterRows[r]!
    const y1 = masterRows[r + 1]!
    const band = toks.filter((t) => t.cy >= y0 && t.cy < y1)
    if (band.length === 0) continue
    const subs = subRowsOf(band, subTol)
    for (let si = 0; si < subs.length; si++) {
      const sub = subs[si]!
      const info = parseHeaderInBand(sub)
      const wdCount = info.filter((c) => c.weekday != null).length
      const ys = sub.map((t) => t.y0)
      const ye = sub.map((t) => t.y1)
      __dbg.push(
        `r=${r} 子行${si} n=${sub.length}` +
        ` y范围=${Math.min(...ys)}..${Math.max(...ye)} 星期列=${wdCount}` +
        ` 列文本=${JSON.stringify(info.map((c) => c.text))}`
      )
      if (wdCount >= 3) {
        headerRowIdx = r
        headerInfo = info
        headerY = [Math.min(...ys), Math.max(...ye)]
        break
      }
    }
  }
  if (process.env.OCR_GRID_DEBUG === '1' && __dbg.length > 0) {
    console.log('[ocrGrid] 表头探测轨迹:\n  ' + __dbg.join('\n  '))
  }
  if (headerRowIdx < 0) return { table: null, debug: { ...base, vLines, masterRows } }

  // ③ 列 → 星期：表头文字中心落在哪一列，该列就是那个星期
  const colWeekday = new Array<number | null>(colCount).fill(null)
  for (const c of headerInfo) {
    if (c.weekday == null) continue
    const cx = (c.x0 + c.x1) / 2
    for (let ci = 0; ci < colCount; ci++) {
      if (cx >= vLines[ci]! - CFG.edgeTolPx && cx < vLines[ci + 1]!) { colWeekday[ci] = c.weekday; break }
    }
  }
  if (colWeekday.filter((w) => w != null).length < 3) {
    return { table: null, debug: { ...base, vLines, masterRows, headers: headerInfo, headerY } }
  }

  /**
   * ④ 逐行填单元格：词元按**中心点**归到 (列, 行区间)
   * ★★★ 表头行与数据行必须**列数一致且等长** ━━━━━━━━━━━━━━━━━━━━━━━━━
   *   实测踩坑：表头行原本用 `headerInfo.filter(有内容)` 输出，
   *   而数据行是 `cells.map()` （等长，含空串占位）——
   *   两者列数不同 → 下游 courseTableParser.parseGrid 的
   *   `periodCol = min(星期列索引) - 1` 算错 → **所有条目时间都为空**。
   *   表格数据的行列对齐是硬约束，空单元格必须用 '' 占位而不是被裁掉。
   */
  const headerRow: string[] = new Array(colCount).fill('')
  for (const c of headerInfo) {
    const cx = (c.x0 + c.x1) / 2
    for (let ci = 0; ci < colCount; ci++) {
      if (cx >= vLines[ci]! - CFG.edgeTolPx && cx < vLines[ci + 1]!) { headerRow[ci] = c.text; break }
    }
  }
  const table: string[][] = [headerRow]
  const boundaries: number[] = []
  for (let r = 0; r + 1 < masterRows.length; r++) {
    if (r === headerRowIdx) continue
    const y0 = masterRows[r]!
    const y1 = masterRows[r + 1]!
    if (y0 < headerY[1] - 1) continue
    const cells: Token[][] = new Array(colCount).fill(null).map(() => [])
    for (const t of toks) {
      if (t.cy < y0 || t.cy >= y1) continue
      for (let ci = 0; ci < colCount; ci++) {
        if (t.cx >= vLines[ci]! - CFG.edgeTolPx && t.cx < vLines[ci + 1]! + CFG.edgeTolPx) {
          cells[ci]!.push(t)
          break
        }
      }
    }
    /**
     * ★★★ 单元格文本拼接：同一格内**保留换行**，同行内按 x 间隙决定空格 ━━━
     *   实测踩坑（两次，都是「能识别但内容乱」）：
     *   ① 用空格 join 全部字 → 「程 序 言 设 计」，而 courseTableParser.splitCell
     *      要求「课程名\n教师\n地点」这种**多行**结构（它按 /\n；;，,|\s{2,}/ 分段），
     *      空格连接让分段逻辑失效 → 全部退化为「(未识别课程名)」。
     *   ② 改成按 x 间隙插空格后仍乱 → 因为 tesseract 的 word 内部就带空格
     *      （"区 区"、"一教"），字级间隙判断治不了词内空格。
     *   → 正确做法：**行的分界用 \n（保留单元格内的多行结构），
     *      行的内部按 x 间隙决定是否补空格**。
     *      课程名那几行本来在截图里就是竖排的（工数学分析(A)I / 第01-16周朱圣芝 /
     *      海淀校区东区一教 / DQ210），用 \n 连起来正好匹配 splitCell 的预期。
     */
    const joinCell = (c: Token[]): string => {
      if (c.length === 0) return ''
      /**
       * ★★★ 字序必须按 **x**（同行）或 **y**（跨行）决定，不能直接按 y0 全局排序 ━━
       *   实测踩坑：直接 `sort(y0)` 得到「区 区一教浙东 东海 校」，
       *   而正确顺序是「海淀校区 东区一教」——
       *   因为 OCR 给的 bbox 高度**不一致且互相覆盖**
       *   （实测「析」y=117..150 与同行「数」y=122..139，高度差 33px），
       *   按 y0 排会把某些字插到别的字中间。
       *   正确做法：**先按 y 聚成文本行（容差按字高量级），行内按 x 排**。
       *   这与 detectHeaderCols 里的子行切分是同一套逻辑。
       */
      const charH = c.reduce((s, t) => s + (t.y1 - t.y0), 0) / c.length
      const tol = Math.max(6, Math.round(charH * 0.6))
      const byY = [...c].sort((a, b) => a.cy - b.cy)
      const textLines: Token[][] = []
      for (const t of byY) {
        const last = textLines[textLines.length - 1]
        if (last && t.cy - last[last.length - 1]!.cy <= tol) last.push(t)
        else textLines.push([t])
      }
      // 行内按 x 排，**紧邻的字不插空格**（中文逐字）
      return textLines
        .map((ln) => {
          const byX = [...ln].sort((a, b) => a.x0 - b.x0)
          let s = ''
          let prev: Token | null = null
          for (const t of byX) {
            if (prev) {
              const gap = t.x0 - prev.x1
              const h = Math.max(1, prev.y1 - prev.y0)
              if (gap > h * CFG.spaceGapRatio) s += ' '
            }
            s += t.text.replace(/\s+/g, '')
            prev = t
          }
          return s
        })
        .join('\n') // ★ 单元格内多行用 \n —— splitCell 靠它分段
        .trim()
    }
    const line = cells.map(joinCell)
    if (line.every((c) => c === '')) continue
    // ★ 宽度归一：cells 已是等长，但保留显式补齐以防后续改动破坏对齐
    while (line.length < colCount) line.push('')
    boundaries.push(y0)
    table.push(line.slice(0, colCount))
  }

  // A possible two-row merge needs both outer borders, the middle rule
  // present in all adjacent columns and a completely empty continuation.
  const spans: [number,number,number][] = []
  const has = (col:number, y:number) => borders.hLinesPerCol[col]?.some(n=>Math.abs(n-y)<=3)
  for (let i=0;i+1<boundaries.length;i++) {
    const top = boundaries[i]!, middle = boundaries[i+1]!
    const idx = masterRows.indexOf(top)
    if (masterRows[idx+1] !== middle) continue
    const bottom = masterRows[idx+2]!
    for (let col=1;col<colCount;col++) {
      if (!colWeekday[col] || !table[i+1]?.[col] || table[i+2]?.[col]) continue
      if (has(col,top) && has(col,bottom) && !has(col,middle) && has(col-1,middle) &&
          (col === colCount-1 || has(col+1,middle))) spans.push([i+1,col,2])
    }
  }
  return {
    table,
    ...(spans.length ? {spans} : {}),
    debug: {
      wordsIn: toks.length,
      vLines,
      masterRows,
      headers: headerInfo,
      headerY,
      dataRows: table.length - 1
    }
  }
}
