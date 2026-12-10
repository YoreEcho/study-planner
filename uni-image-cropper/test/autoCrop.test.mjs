/**
 * lib/autoCrop.js 单元测试（node:test，零第三方依赖）
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import AutoCrop from '../lib/autoCrop.js'

const { thresholdMask, boundsOf, denoise, autoCrop, alphaFromImage } = AutoCrop

/** 造一个 width*height 的全 0 alpha */
function zeros(w, h) {
  return new Uint8Array(w * h)
}

/** 在 alpha 中画一个实心矩形（含边界），值 fillVal */
function fillRect(alpha, w, x0, y0, x1, y1, fillVal) {
  const v = fillVal == null ? 255 : fillVal
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) alpha[y * w + x] = v
  }
}

// ---------------------------------------------------------------- thresholdMask

test('thresholdMask：默认阈值 16，alpha>=16 判前景，输出 0/1', () => {
  const alpha = new Uint8Array([0, 15, 16, 100, 255])
  assert.deepEqual(Array.from(thresholdMask(alpha, 5, 1)), [0, 0, 1, 1, 1])
  assert.deepEqual(Array.from(thresholdMask(alpha, 5, 1, 16)), [0, 0, 1, 1, 1])
})

test('thresholdMask：自定义阈值 + 短数组越界读安全（缺省视为 0）', () => {
  const alpha = new Uint8Array([0, 50, 100, 200])
  assert.deepEqual(Array.from(thresholdMask(alpha, 4, 1, 100)), [0, 0, 1, 1])
  // 传入长度不足的 alpha：越界读为 undefined → 0
  assert.deepEqual(Array.from(thresholdMask(new Uint8Array([200]), 3, 1)), [1, 0, 0])
})

// ---------------------------------------------------------------- boundsOf

test('boundsOf：单连通块返回闭区间包围盒与面积', () => {
  const m = new Uint8Array(16)
  fillRect(m, 4, 1, 1, 2, 2, 1)
  assert.deepEqual(boundsOf(m, 4, 4), { x0: 1, y0: 1, x1: 2, y1: 2, area: 4 })
})

test('boundsOf：斜对角两块合并为整块包围盒', () => {
  const m = new Uint8Array(25)
  m[0 * 5 + 0] = 1 // (0,0)
  m[4 * 5 + 4] = 1 // (4,4)
  assert.deepEqual(boundsOf(m, 5, 5), { x0: 0, y0: 0, x1: 4, y1: 4, area: 2 })
})

test('boundsOf：全空掩膜返回 null', () => {
  assert.equal(boundsOf(zeros(4, 4), 4, 4), null)
})

// ---------------------------------------------------------------- denoise

test('denoise：小于 minArea 的孤立噪点被整块抹除，大连通块保留', () => {
  const w = 5
  const h = 5
  const m = new Uint8Array(w * h)
  m[0] = 1 // 面积 1 的噪点
  fillRect(m, w, 2, 2, 4, 4, 1) // 3×3 = 9 的块
  const out = denoise(m, w, h, { minArea: 4 })
  assert.equal(out[0], 0, '噪点应被抹除')
  assert.equal(out[2 * w + 2], 1, '大连通块应保留')
  assert.equal(out[4 * w + 4], 1)
})

test('denoise：4 连通 vs 8 连通（两个对角像素）', () => {
  const w = 2
  const h = 2
  const m = new Uint8Array([1, 0, 0, 1]) // (0,0) 与 (1,1) 对角
  // 4 连通：两个孤立点各面积 1 < 2 → 全部抹除
  assert.deepEqual(Array.from(denoise(m, w, h, { minArea: 2, connectivity: 4 })), [0, 0, 0, 0])
  // 8 连通：对角相邻合并为一个面积 2 的块 → 保留
  assert.deepEqual(Array.from(denoise(m, w, h, { minArea: 2, connectivity: 8 })), [1, 0, 0, 1])
})

test('denoise：不修改入参', () => {
  const m = new Uint8Array([1, 0, 0, 0])
  const before = Array.from(m)
  denoise(m, 2, 2, { minArea: 4 })
  assert.deepEqual(Array.from(m), before)
})

// ---------------------------------------------------------------- autoCrop

test('autoCrop：单方块无外扩 → 精确 1:1 框住该块', () => {
  const w = 100
  const h = 100
  const alpha = zeros(w, h)
  fillRect(alpha, w, 40, 40, 49, 49) // 10×10
  const c = autoCrop(alpha, w, h, { paddingRatio: 0, minSizeRatio: 0 })
  assert.deepEqual(c, { x: 40, y: 40, w: 10, h: 10 })
})

test('autoCrop：默认外扩 + 取 max(w,h) 成 1:1 且居中', () => {
  // 20×10 的横条 → 外扩 8% 后 w≈23.2、h≈11.6 → side 取 max → 23（四舍五入）
  const w = 100
  const h = 100
  const alpha = zeros(w, h)
  fillRect(alpha, w, 40, 45, 59, 54) // 20×10，中心 (49.5, 49.5)
  const c = autoCrop(alpha, w, h, { paddingRatio: 0.08, minSizeRatio: 0 })
  assert.equal(c.w, c.h)
  assert.ok(c.w >= 20, `side 应 >= 原始宽：${c.w}`)
  // 中心应接近原块中心
  assert.ok(Math.abs(c.x + c.w / 2 - 49.5) <= 1, `中心 x 漂移：${c.x + c.w / 2}`)
  assert.ok(Math.abs(c.y + c.h / 2 - 49.5) <= 1, `中心 y 漂移：${c.y + c.h / 2}`)
})

test('autoCrop：空掩膜 → 整图最大居中 1:1 正方形', () => {
  const c = autoCrop(zeros(100, 80), 100, 80, {})
  assert.deepEqual(c, { x: 10, y: 0, w: 80, h: 80 })
})

test('autoCrop：默认 padding=0 下圆形校徽精确内切（占比 100%）', () => {
  const w = 200
  const h = 200
  const alpha = zeros(w, h)
  // 画直径 120 的圆盘（圆心 (99.5,99.5)，半径 60）—— 模拟北航式圆形校徽
  const r = 60
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 99.5
      const dy = y - 99.5
      if (dx * dx + dy * dy <= r * r) alpha[y * w + x] = 255
    }
  }
  const c = autoCrop(alpha, w, h, { minSizeRatio: 0 })
  // 圆形前景 bbox = 120×120；默认外扩 0% → side = 120；校徽直径占内切圆 120/120 = 100%
  assert.equal(c.w, c.h)
  assert.ok(c.w >= 120, `side 不得切掉校徽：${c.w}`)
  assert.ok(c.w <= 121, `side 不应再外扩留白：${c.w}（期望 =120）`)
})

test('autoCrop：越界外扩被钳回图内（贴角 + 大 padding）', () => {
  const w = 10
  const h = 10
  const alpha = zeros(w, h)
  fillRect(alpha, w, 0, 0, 1, 1) // 左上角 2×2
  const c = autoCrop(alpha, w, h, { paddingRatio: 10, minSizeRatio: 0 })
  assert.deepEqual(c, { x: 0, y: 0, w: 10, h: 10 })
})

test('autoCrop：极小前景触发最小尺寸保护（默认 0.2）', () => {
  const w = 100
  const h = 100
  const alpha = zeros(w, h)
  // 8×8 = 64 像素：恰好 >= 默认 minArea 64，能通过去噪；边长 8 < minSide 20 → 触发最小尺寸保护
  fillRect(alpha, w, 46, 46, 53, 53)
  const c = autoCrop(alpha, w, h, { paddingRatio: 0 })
  // minSide = round(100*0.2) = 20，中心 (49.5,49.5) → (40,40) 起 20×20
  assert.deepEqual(c, { x: 40, y: 40, w: 20, h: 20 })
})

test('autoCrop：斜对角噪点默认被去噪后视为「无前景」→ 退回整图居中框', () => {
  const w = 50
  const h = 50
  const alpha = zeros(w, h)
  alpha[0] = 255 // (0,0) 面积 1 噪点
  alpha[49 * w + 49] = 255 // (49,49) 面积 1 噪点（4 连通下互不相连）
  const c = autoCrop(alpha, w, h, { paddingRatio: 0 })
  assert.deepEqual(c, { x: 0, y: 0, w: 50, h: 50 })
})

test('autoCrop：非 1:1 图也能返回合法的 1:1 框（竖图）', () => {
  const w = 60
  const h = 200
  const alpha = zeros(w, h)
  fillRect(alpha, w, 10, 80, 49, 119) // 40×40 方块，中心 (29.5, 99.5)
  const c = autoCrop(alpha, w, h, { paddingRatio: 0, minSizeRatio: 0 })
  assert.equal(c.w, c.h)
  assert.equal(c.w, 40)
  assert.equal(c.x, 10)
  assert.equal(c.y, 80)
  assert.ok(c.y + c.h <= h)
})

test('autoCrop：非法尺寸（0/负）返回 0×0 空框且不抛', () => {
  assert.deepEqual(autoCrop(zeros(0, 0), 0, 0, {}), { x: 0, y: 0, w: 0, h: 0 })
  assert.deepEqual(autoCrop(zeros(1, 1), -1, 3, {}), { x: 0, y: 0, w: 0, h: 0 })
})

test('autoCrop：属性测试 5000 例 —— 整数坐标 / 1:1 / 恒在图内 / 边长>=1', () => {
  let seed = 20261003
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let i = 0; i < 5000; i++) {
    const width = 1 + Math.floor(rnd() * 300)
    const height = 1 + Math.floor(rnd() * 300)
    const alpha = new Uint8Array(width * height)
    // 随机画 0~3 个前景块（含可能连成一片 / 全是噪点 / 全空）
    const blocks = Math.floor(rnd() * 4)
    for (let k = 0; k < blocks; k++) {
      const bx = Math.floor(rnd() * width)
      const by = Math.floor(rnd() * height)
      const bw = 1 + Math.floor(rnd() * Math.max(1, width - bx))
      const bh = 1 + Math.floor(rnd() * Math.max(1, height - by))
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) alpha[y * width + x] = 255
      }
    }
    const opts = {
      paddingRatio: rnd() * 0.4,
      minSizeRatio: rnd() * 0.5,
      denoise: rnd() < 0.5,
      minArea: 1 + Math.floor(rnd() * 200),
      connectivity: rnd() < 0.5 ? 4 : 8
    }
    const c = autoCrop(alpha, width, height, opts)
    for (const k of ['x', 'y', 'w', 'h']) {
      assert.ok(Number.isInteger(c[k]), `第 ${i} 例 ${k} 非整数：${JSON.stringify(c)}`)
    }
    assert.equal(c.w, c.h, `第 ${i} 例非 1:1：${JSON.stringify(c)}`)
    assert.ok(c.w >= 1, `第 ${i} 例边长 < 1：${JSON.stringify(c)}`)
    assert.ok(c.x >= 0 && c.y >= 0, `第 ${i} 例左上越界：${JSON.stringify(c)}`)
    assert.ok(c.x + c.w <= width, `第 ${i} 例右侧越界：${JSON.stringify(c)}`)
    assert.ok(c.y + c.h <= height, `第 ${i} 例下侧越界：${JSON.stringify(c)}`)
  }
})

// ---------------------------------------------------------------- alphaFromImage

/** 造一张 width*height 的纯色不透明 RGBA */
function solidRgba(w, h, r, g, b, a) {
  const out = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = r
    out[i * 4 + 1] = g
    out[i * 4 + 2] = b
    out[i * 4 + 3] = a
  }
  return out
}

/** 在 RGBA 里画一个实心矩形 */
function fillRectRgba(rgba, w, x0, y0, x1, y1, r, g, b, a) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * w + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = a
    }
  }
}

test('alphaFromImage：透明 PNG 直接返回原 alpha 通道', () => {
  const w = 4
  const h = 4
  // 全透明背景（alpha=0）+ 中心不透明红盘（alpha=255）
  const rgba = solidRgba(w, h, 255, 255, 255, 0)
  fillRectRgba(rgba, w, 1, 1, 2, 2, 200, 30, 30, 255)
  const mask = alphaFromImage(rgba, w, h, {})
  assert.equal(mask[1 * w + 1], 255)
  assert.equal(mask[2 * w + 2], 255)
  assert.equal(mask[0], 0)
  assert.equal(mask[3 * w + 3], 0)
})

test('alphaFromImage：白底 + 中心彩色块 → 背景色检测区分前景/背景', () => {
  const w = 10
  const h = 10
  const rgba = solidRgba(w, h, 255, 255, 255, 255) // 全白不透明
  fillRectRgba(rgba, w, 3, 3, 6, 6, 30, 60, 150, 255) // 中心蓝色块
  const mask = alphaFromImage(rgba, w, h, {})
  assert.equal(mask[5 * w + 5], 255) // 中心前景
  assert.equal(mask[0 * w + 0], 0) // 四角背景（白）
  assert.equal(mask[0 * w + 9], 0)
  assert.equal(mask[9 * w + 9], 0)
})

test('alphaFromImage：纯色无前景图 → 全背景掩膜', () => {
  const w = 8
  const h = 8
  const rgba = solidRgba(w, h, 240, 240, 240, 255)
  const mask = alphaFromImage(rgba, w, h, {})
  for (let i = 0; i < w * h; i++) assert.equal(mask[i], 0)
})

test('alphaFromImage：短数组 / 非法尺寸兜底返回全 0 且不抛', () => {
  assert.deepEqual(Array.from(alphaFromImage(new Uint8Array(4), 3, 3, {})), Array(9).fill(0))
  assert.deepEqual(Array.from(alphaFromImage(new Uint8Array(0), 0, 0, {})), [])
})
