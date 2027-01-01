/**
 * PNG 解码 + 表格边框检测（V4.3.4 图片课表识别）
 *
 * ★★ 为什么必须有这一层：tesseract 的 bbox 不足以还原表格结构 ★★
 *   实测（2078×1173 课表截图）：
 *   · `data.lines` 粒度太粗：整个视觉行 1 条，bbox.x0 是全行范围 → 无法定位列
 *   · `data.words` 每字有 bbox，但**同一行的字 y 区间乱序重叠**：
 *     「析」y=117..150 而同行「数」y=122..139（高度差 33px 且互相覆盖）
 *     → 「按 y 聚类成行」从根上不可靠（试过，行数在 3 与 32 之间跳，无稳定解）
 *   · 「按整行检测水平线」也失败：课表横线是分段画的，要求贯穿整行必然漏
 *     （实测最亮行 ratio 仅 0.15）
 *
 *   唯一稳定解：**线 → 区域**。
 *     ① 垂直线检测（贯穿表格全高的竖线）→ 精确列边界
 *        实测得 8 条：x=[87,230,494,758,1022,1286,1550,1814]，步长 264 像素级规整
 *     ② 在每列内部检测水平线 → 行边界（阈值 0.5 时主干线高度一致）
 *     ③ 单元格 = (列区间 × 行区间)，词元按**中心点**归属
 *
 * 依赖：**零第三方库**。自己解 PNG（8-bit RGB/RGBA），
 *   免装 sharp / canvas（Electron 打包体积 +跨平台编译问题）。
 */

/** 解码后的灰度图（0~255，255=白） */
export interface GrayImage {
  width: number
  height: number
  /** 逐行连续存储，gray[y * width + x] */
  gray: Uint8Array
}

/**
 * 解码 8-bit PNG（灰度/RGB/RGBA）→ 灰度图。
 * 零依赖手写：解析 IHDR/IDAT → inflate → 逐扫描线反滤波（PNG 五种 filter）。
 * @returns 失败返回 null（非 PNG / 位深非 8 / 颜色类型不支持）
 */
export function decodePngGray (buf: Buffer): GrayImage | null {
  // PNG 签名
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let colorType = 0
  const idat: Buffer[] = []
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const d = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = d.readUInt32BE(0)
      height = d.readUInt32BE(4)
      depth = d[8]!
      colorType = d[9]!
    } else if (type === 'IDAT') {
      idat.push(d)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + len
  }
  if (depth !== 8 || width <= 0 || height <= 0) return null
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0
  if (ch === 0) return null

  const { inflateSync } = require('node:zlib') as typeof import('node:zlib')
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * ch
  const rgba = new Uint8Array(height * stride)
  let rp = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++]!
    const line = raw.subarray(rp, rp + stride)
    rp += stride
    const base = y * stride
    const prev = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? rgba[base + x - ch]! : 0
      const b = y > 0 ? rgba[prev + x]! : 0
      const c = (x >= ch && y > 0) ? rgba[prev + x - ch]! : 0
      let v = line[x]!
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c)
      }
      rgba[base + x] = v & 0xff
    }
  }

  // 转灰度
  const gray = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < gray.length; i += ch, j++) {
    if (ch === 1) gray[j] = rgba[i]!
    else gray[j] = Math.round((rgba[i]! * 299 + rgba[i + 1]! * 587 + rgba[i + 2]! * 114) / 1000)
  }
  return { width, height, gray }
}

/** 边框检测参数（全部来自课表截图实测，见文件头注释） */
const LINE_CFG = {
  /** 灰度阈值：低于此值算「暗」（线/文字） */
  darkGray: 200,
  /** 垂直线：某 x 上「表格高度」范围内的暗像素占比 ≥ 此值 → 判定为竖线 */
  vRatio: 0.5,
  /** 水平线：某 y 上「该列宽度」范围内的暗像素占比 ≥ 此值 → 判定为横线 */
  hRatio: 0.5,
  /** 竖线检测的纵向范围：从图高 7% 到 98%（避开标题与页脚） */
  vTopRatio: 0.07,
  vBottomRatio: 0.98,
  /** 相邻线合并：间距 ≤ 此像素视为同一条粗线（双线边框会检出两条） */
  mergeGap: 8,
  /** 列/行最小尺寸，低于此值视为噪声 */
  minColWidth: 40,
  minRowHeight: 24
} as const

/** 合并间距 ≤ gap 的相邻值（取中点） */
function mergeNear (vals: number[], gap: number): number[] {
  if (vals.length === 0) return []
  const out = [vals[0]!]
  for (const v of vals.slice(1)) {
    const last = out[out.length - 1]!
    if (v - last <= gap) out[out.length - 1] = Math.round((last + v) / 2)
    else out.push(v)
  }
  return out
}

/** 表格边框检测结果 */
export interface BorderGrid {
  /** 垂直线 x 坐标（升序，至少 2 条） */
  vLines: number[]
  /** 每列的水平线 y（与 vLines 相邻两列对应，下标 0 = vLines[0]..vLines[1]） */
  hLinesPerCol: number[][]
  /** 主行边界（取各列共识，见 pickMasterRows） */
  masterRows: number[]
}

/**
 * 检测课表边框。
 * @param img 灰度图
 */
export function detectBorders (img: GrayImage): BorderGrid | null {
  const { width, height, gray } = img
  if (width < 100 || height < 100) return null
  const at = (x: number, y: number): number => gray[y * width + x]!
  const yTop = Math.floor(height * LINE_CFG.vTopRatio)
  const yBottom = Math.floor(height * LINE_CFG.vBottomRatio)

  // ① 垂直线
  const colRatio = new Array<number>(width).fill(0)
  for (let x = 0; x < width; x++) {
    let c = 0
    for (let y = yTop; y < yBottom; y++) if (at(x, y) < LINE_CFG.darkGray) c++
    colRatio[x] = c / (yBottom - yTop)
  }
  const vRaw: number[] = []
  let inV = false
  for (let x = 0; x < width; x++) {
    if (colRatio[x]! >= LINE_CFG.vRatio) { if (!inV) { vRaw.push(x); inV = true } } else inV = false
  }
  const vLines = mergeNear(vRaw, LINE_CFG.mergeGap)
  // 课表至少有 节次+时间 两列 + N 个星期列 → 至少 4 条竖线（3 列）
  if (vLines.length < 4) return null

  // ② 每列内部检测水平线
  const hLinesPerCol: number[][] = []
  for (let ci = 0; ci + 1 < vLines.length; ci++) {
    const xa = vLines[ci]! + 4
    const xb = vLines[ci + 1]! - 4
    if (xb - xa < LINE_CFG.minColWidth) { hLinesPerCol.push([]); continue }
    const need = Math.floor((xb - xa) * LINE_CFG.hRatio)
    const ys: number[] = []
    let inH = false
    for (let y = 0; y < height; y++) {
      // Dense glyphs can cover half the row without forming a ruling.
      let c = 0, run = 0, longest = 0
      for (let x = xa; x < xb; x++) {
        if (at(x, y) < LINE_CFG.darkGray) {
          c++
          run++
          if (run > longest) longest = run
        } else run = 0
      }
      if (c >= need && longest >= need / 2) { if (!inH) { ys.push(y); inH = true } } else inH = false
    }
    hLinesPerCol.push(mergeNear(ys, LINE_CFG.mergeGap))
  }

  return { vLines, hLinesPerCol, masterRows: [] }
}

/**
 * 选主行边界。
 *
 * 实测问题：各列的水平线**不一致** —— 空列附近可能缺线（该列那段没内容，
 * 横线画到相邻单元格边就停），导致按列取行会得到不同的行数。
 * 实测数据（阈值 0.5）：
 *   列0 → [0,187,248,380,512,644,921,1053,1109]  ← 最完整（左侧节次/时间列，每行都有标签）
 *   列3 → [0,248,380,512]                        ← 最少（整列只有几门课，其余格是空的）
 *
 * ★ 曾经的错误策略：只取「≥半数列检出」的共识线作为主行界。
 *   实测共识线只有 [0,252,384,516] —— 4 条，**尾部全丢**（516 之后没有下一条共识线，
 *   「间隔过大就补」的补救也失效，因为没有「下一条核心线」作区间上界）。
 *   后果：7 个节次行只认出 3 个，表头行也定位不到（headerY=null）。
 *
 * 现在的策略：**以「信息量最多的列」为主，投票只用于剔除噪声**。
 *   理由：课表的**左侧节次/时间列每行都有内容**，所以它的横线最完整；
 *   而星期列的空格不画横线（实测列3 只有 4 条）→ 少数列天然缺线。
 *   1. 选横线条数最多的列作**主列**（实测恒为列0）
 *   2. 主列的线全部采纳
 *   3. 若某条共识线在主列里没有对应（±容差），说明主列可能漏了 → 把它并进来
 *   4. 合并去重
 */
export function pickMasterRows (grid: BorderGrid, maxRowGapPx = 260): number[] {
  const { vLines, hLinesPerCol } = grid
  const colCount = vLines.length - 1
  if (colCount < 1 || hLinesPerCol.length === 0) return []

  // ① 投票（仅用于后续剔除噪声，不作为主行界来源）
  const votes = new Map<number, number>()
  for (const arr of hLinesPerCol) {
    for (const y of arr) {
      let hit = false
      for (const [k, v] of votes) if (Math.abs(k - y) <= LINE_CFG.mergeGap) { votes.set(k, v + 1); hit = true; break }
      if (!hit) votes.set(y, 1)
    }
  }
  const minVotes = Math.ceil(colCount / 2)
  const consensus = [...votes.entries()].filter(([, c]) => c >= minVotes).map(([y]) => y).sort((a, b) => a - b)

  // ② 选主列：横线条数最多者（实测恒为左侧节次/时间列，因其每行都有内容）
  let main = 0
  for (let i = 1; i < hLinesPerCol.length; i++) {
    if ((hLinesPerCol[i]?.length ?? 0) > (hLinesPerCol[main]?.length ?? 0)) main = i
  }
  const mainRows = hLinesPerCol[main] ?? []
  if (mainRows.length < 2) return consensus

  // ③ 共识线在主列里找不到对应 → 说明主列可能漏检，并进来
  const out = [...mainRows]
  for (const y of consensus) {
    const near = out.some((m) => Math.abs(m - y) <= LINE_CFG.mergeGap)
    // 同时要求它不与已有行界过近（避免制造 4px 高的伪行）
    if (!near && !out.some((m) => Math.abs(m - y) < LINE_CFG.minRowHeight)) out.push(y)
  }

  // ④ 剔除伪行：删除与相邻行界间距 < minRowHeight 的（双线边框会检出两条）
  const merged = mergeNear(out.sort((a, b) => a - b), LINE_CFG.mergeGap)
  const cleaned: number[] = []
  for (const y of merged) {
    const last = cleaned[cleaned.length - 1]
    if (last != null && y - last < LINE_CFG.minRowHeight) {
      // 保留跨度更大的那个（双线取中间）
      cleaned[cleaned.length - 1] = Math.round((last + y) / 2)
      continue
    }
    cleaned.push(y)
  }
  void maxRowGapPx
  return cleaned
}
