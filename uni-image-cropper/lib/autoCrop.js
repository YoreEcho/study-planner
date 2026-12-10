/**
 * 校徽自动框选纯函数库（零第三方依赖；不 import 任何 Electron / DOM 全局）。
 *
 * 供两处共用：
 *  - 渲染层：`<script src="lib/autoCrop.js">` → `window.AutoCrop`
 *  - node:test 单测：`import AutoCrop from '../lib/autoCrop.js'`（CJS 默认导出互操作）
 *
 * 输入统一为 alpha 掩膜 `Uint8Array`（长度 `width*height`，取值 0..255）。
 * 之所以不用 ImageData：ImageData 是 DOM 类型，无法 `node --test`；抽成裸字节数组后
 * 纯函数与渲染层完全解耦，符合「零依赖可单测」的硬约定。
 *
 * 约定：`autoCrop` 返回的 `crop = { x, y, w, h }` 与 cropMath.js 完全同口径 ——
 * 一律是**源图 natural 坐标**、整数、1:1 正方形、四边恒在图内。
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = api
  } else if (root) {
    root.AutoCrop = api
  }
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  /** 默认阈值：alpha >= 16 判为前景（低于此值的半透明反锯齿像素视为背景） */
  const DEFAULT_THRESHOLD = 16
  /** 默认连通域最小面积：小于此值的 4 连通小噪点整块抹除 */
  const DEFAULT_MIN_AREA = 64
  /** 默认连通性：4 邻域（上下左右），8 邻域可用 opts.connectivity=8 */
  const DEFAULT_CONNECTIVITY = 4
  /** 默认外扩比例：0 = 不外扩，包围盒精确内切 1:1 正方形（阈值层已保留主体边缘，无需额外留白） */
  const DEFAULT_PADDING_RATIO = 0
  /** 默认最小尺寸比例：正方形边长至少为 min(width,height) 的 20% */
  const DEFAULT_MIN_SIZE_RATIO = 0.2

  const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const DIRS8 = DIRS4.concat([[1, 1], [1, -1], [-1, 1], [-1, -1]])

  /** 数值钳制（与 cropMath.js 的 clamp 语义一致，独立实现不跨库依赖） */
  function clamp(v, lo, hi) {
    return Math.min(Math.max(v, lo), hi)
  }

  /**
   * 阈值二值化：alpha >= threshold → 1，否则 0。
   * @param {Uint8Array} alpha 长度 width*height，取值 0..255
   * @param {number} width
   * @param {number} height
   * @param {number} [threshold]
   * @returns {Uint8Array} 0/1 二值掩膜（长度 width*height）
   */
  function thresholdMask(alpha, width, height, threshold) {
    const t = threshold == null ? DEFAULT_THRESHOLD : threshold
    const out = new Uint8Array(width * height)
    const n = width * height
    for (let i = 0; i < n; i++) {
      // alpha 可能由调用方误传短数组：越界读为 undefined，undefined >= t 恒 false → 0
      out[i] = alpha[i] >= t ? 1 : 0
    }
    return out
  }

  /**
   * 求前景包围盒（含边界的闭区间 [x0,x1]×[y0,y1]，area = 前景像素数）。
   * @param {Uint8Array} mask 0/1 二值掩膜
   * @param {number} width
   * @param {number} height
   * @returns {{x0:number,y0:number,x1:number,y1:number,area:number}|null} 无任何前景返回 null
   */
  function boundsOf(mask, width, height) {
    let x0 = width
    let y0 = height
    let x1 = -1
    let y1 = -1
    let area = 0
    for (let y = 0; y < height; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        if (mask[row + x]) {
          area++
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
      }
    }
    if (area === 0) return null
    return { x0, y0, x1, y1, area }
  }

  /**
   * 去小噪点：连通域面积 < minArea 的前景整块抹除。
   * 显式栈 flood fill（非递归，大图不会爆栈）；返回新掩膜，不修改入参。
   * @param {Uint8Array} mask 0/1 二值掩膜
   * @param {number} width
   * @param {number} height
   * @param {{minArea?:number, connectivity?:number}} [opts]
   * @returns {Uint8Array} 0/1 二值掩膜（长度 width*height）
   */
  function denoise(mask, width, height, opts) {
    const o = opts || {}
    const minArea = o.minArea == null ? DEFAULT_MIN_AREA : o.minArea
    const connectivity = o.connectivity == null ? DEFAULT_CONNECTIVITY : o.connectivity
    const dirs = connectivity === 8 ? DIRS8 : DIRS4
    const n = width * height
    const out = new Uint8Array(n)
    const visited = new Uint8Array(n)

    for (let start = 0; start < n; start++) {
      if (!mask[start] || visited[start]) continue

      const stack = [start]
      const comp = []
      visited[start] = 1
      while (stack.length) {
        const idx = stack.pop()
        comp.push(idx)
        const x = idx % width
        const y = (idx - x) / width
        for (let d = 0; d < dirs.length; d++) {
          const nx = x + dirs[d][0]
          const ny = y + dirs[d][1]
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue
          const ni = ny * width + nx
          if (!mask[ni] || visited[ni]) continue
          visited[ni] = 1
          stack.push(ni)
        }
      }
      if (comp.length >= minArea) {
        for (let i = 0; i < comp.length; i++) out[comp[i]] = 1
      }
    }
    return out
  }

  /**
   * 自动框选：alpha 掩膜 → 去噪 → 包围盒 → 外扩 → 1:1 外接正方形 → 钳回图内 + 最小尺寸保护。
   *
   * 返回 natural 坐标的整数 1:1 正方形 { x, y, w, h }，恒满足：
   *   - x、y、w、h 均为整数，w === h
   *   - x >= 0 && y >= 0 && x + w <= width && y + h <= height
   *
   * @param {Uint8Array} alpha 长度 width*height，取值 0..255
   * @param {number} width
   * @param {number} height
   * @param {{
   *   threshold?:number, denoise?:boolean, minArea?:number, connectivity?:number,
   *   paddingRatio?:number, minSizeRatio?:number
   * }} [opts]
   * @returns {{x:number,y:number,w:number,h:number}}
   */
  function autoCrop(alpha, width, height, opts) {
    if (!(width >= 1) || !(height >= 1)) return { x: 0, y: 0, w: 0, h: 0 }

    const o = opts || {}
    const threshold = o.threshold == null ? DEFAULT_THRESHOLD : o.threshold
    const paddingRatio = o.paddingRatio == null ? DEFAULT_PADDING_RATIO : o.paddingRatio
    const minSizeRatio = o.minSizeRatio == null ? DEFAULT_MIN_SIZE_RATIO : o.minSizeRatio
    const doDenoise = o.denoise !== false
    const minArea = o.minArea == null ? DEFAULT_MIN_AREA : o.minArea
    const connectivity = o.connectivity == null ? DEFAULT_CONNECTIVITY : o.connectivity

    let mask = thresholdMask(alpha, width, height, threshold)
    if (doDenoise) mask = denoise(mask, width, height, { minArea, connectivity })
    const b = boundsOf(mask, width, height)

    // 目标中心点（natural 坐标，用浮点保留 0.5 像素的居中精度）
    let cx
    let cy
    let side

    if (!b) {
      // 无任何前景：退回「整图最大居中 1:1 正方形」
      cx = (width - 1) / 2
      cy = (height - 1) / 2
      side = Math.min(width, height)
    } else {
      const bw = b.x1 - b.x0 + 1
      const bh = b.y1 - b.y0 + 1
      const padX = bw * paddingRatio
      const padY = bh * paddingRatio
      cx = (b.x0 + b.x1) / 2
      cy = (b.y0 + b.y1) / 2
      // 外扩后取 max(w,h) 成 1:1 外接正方形
      side = Math.max(bw + 2 * padX, bh + 2 * padY)
    }

    // 最小尺寸保护：边长至少 minSizeRatio * min(width,height)
    const minSide = Math.round(Math.min(width, height) * minSizeRatio)
    if (side < minSide) side = minSide

    // 收口：整数化 + 钳到图内（side 不得大于图的最小边）
    side = Math.round(clamp(side, 1, Math.min(width, height)))
    let x = Math.round(cx - side / 2)
    let y = Math.round(cy - side / 2)
    x = clamp(x, 0, width - side)
    y = clamp(y, 0, height - side)

    return { x, y, w: side, h: side }
  }

  /**
   * 从 RGBA 像素数据直接生成 alpha 掩膜（供「自动框选」在**无 AI 抠图**时快速用，毫秒级）。
   *
   * 两种来源，按优先级：
   *   1) 原图自带透明背景（存在明显 alpha<250 的像素）→ 直接用原 alpha 通道（PNG 透明图）；
   *   2) 否则（JPG 白底 / 纯色底）→ 采样四角 + 四边中点的背景色取中位数，
   *      再对每个像素求与背景色的 RGB 欧氏距离，距离 >= 阈值判为前景。
   *
   * 输出长度 width*height、取值 0/255 的掩膜（与 thresholdMask 口径一致，可直接喂 autoCrop）。
   * 纯函数、零依赖、可 node --test。启发式对「主体居中、四周留白」的校徽图效果最好。
   *
   * @param {Uint8Array} rgba 长度 width*height*4 的 RGBA 像素
   * @param {number} width
   * @param {number} height
   * @param {{bgSampleSize?:number, bgDistanceThreshold?:number, transparentRatio?:number}} [opts]
   * @returns {Uint8Array} 0/255 掩膜（长度 width*height）
   */
  function alphaFromImage(rgba, width, height, opts) {
    const o = opts || {}
    const bgSampleSize = o.bgSampleSize == null ? 8 : o.bgSampleSize
    const bgDistanceThreshold = o.bgDistanceThreshold == null ? 40 : o.bgDistanceThreshold
    const transparentRatio = o.transparentRatio == null ? 0.001 : o.transparentRatio

    const n = width * height
    if (!(n >= 1) || rgba.length < n * 4) return new Uint8Array(Math.max(0, n))

    // 1) 原图自带透明背景 → 直接用 alpha 通道（比背景色检测更准）
    let transparent = 0
    for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] < 250) transparent++
    if (transparent > n * transparentRatio) {
      const out = new Uint8Array(n)
      for (let i = 0; i < n; i++) out[i] = rgba[i * 4 + 3]
      return out
    }

    // 2) 采样背景色：四角 + 四边中点各取 bgSampleSize×bgSampleSize 小块，颜色按亮度和排序取中位数
    const pts = [
      [0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1],
      [Math.floor(width / 2), 0], [Math.floor(width / 2), height - 1],
      [0, Math.floor(height / 2)], [width - 1, Math.floor(height / 2)]
    ]
    const half = Math.floor(bgSampleSize / 2)
    const samples = []
    for (let p = 0; p < pts.length; p++) {
      const px = pts[p][0]
      const py = pts[p][1]
      for (let dy = 0; dy < bgSampleSize; dy++) {
        for (let dx = 0; dx < bgSampleSize; dx++) {
          const x = clamp(px - half + dx, 0, width - 1)
          const y = clamp(py - half + dy, 0, height - 1)
          const idx = (y * width + x) * 4
          samples.push([rgba[idx], rgba[idx + 1], rgba[idx + 2]])
        }
      }
    }
    samples.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]))
    const mid = samples[Math.floor(samples.length / 2)]
    const bgR = mid[0]
    const bgG = mid[1]
    const bgB = mid[2]

    // 3) 与背景色的 RGB 欧氏距离 → 0/255 掩膜
    const out = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      const dr = rgba[i * 4] - bgR
      const dg = rgba[i * 4 + 1] - bgG
      const db = rgba[i * 4 + 2] - bgB
      const dist = Math.sqrt(dr * dr + dg * dg + db * db)
      out[i] = dist >= bgDistanceThreshold ? 255 : 0
    }
    return out
  }

  return {
    DEFAULT_THRESHOLD,
    DEFAULT_MIN_AREA,
    DEFAULT_CONNECTIVITY,
    DEFAULT_PADDING_RATIO,
    DEFAULT_MIN_SIZE_RATIO,
    thresholdMask,
    boundsOf,
    denoise,
    autoCrop,
    alphaFromImage
  }
})
