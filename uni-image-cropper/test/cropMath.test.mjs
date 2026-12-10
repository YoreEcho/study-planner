/**
 * lib/cropMath.js 单元测试（node:test，零第三方依赖）
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import CropMath from '../lib/cropMath.js'

const {
  PHOTO_RATIO,
  EMBLEM_RATIO,
  srcToDisp,
  dispToSrc,
  clampCrop,
  resizeCrop,
  initialCrop,
  maskAlphas,
  // —— 圆形裁切 ——
  HIT_TOL,
  CIRCLE_MOVE_TOL,
  HANDLES_RECT,
  HANDLES_CIRCLE,
  shapeOf,
  handlesFor,
  insetCircle,
  insideCircle,
  handlePositions,
  visibleHandles,
  classifyHit
} = CropMath

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps

// ---------------------------------------------------------------- 常量

test('PHOTO_RATIO 精确等于 1180/268，EMBLEM_RATIO 等于 1', () => {
  assert.equal(PHOTO_RATIO, 1180 / 268)
  assert.equal(EMBLEM_RATIO, 1)
  // 输出尺寸 2360×536 与该比例一致
  assert.ok(near(2360 / 536, PHOTO_RATIO, 1e-12))
})

// ---------------------------------------------------------------- 遮罩数值（与 v3.css calc 一致）

test('maskAlphas(0.78) 精确等于 {top:0.351, mid:0.858, bottom:1, radial:0.585}', () => {
  assert.deepEqual(maskAlphas(0.78), { top: 0.351, mid: 0.858, bottom: 1, radial: 0.585 })
})

test('maskAlphas 逐项等于 CSS calc 展开值，且 bottom 钳制到 1', () => {
  for (const s of [0.4, 0.5, 0.78, 0.86, 0.95]) {
    const got = maskAlphas(s)
    assert.ok(near(got.top, 0.45 * s, 1e-6), `top@${s}`)
    assert.ok(near(got.mid, 1.1 * s, 1e-6), `mid@${s}`)
    assert.ok(near(got.bottom, Math.min(1, 1.8 * s), 1e-6), `bottom@${s}`)
    assert.ok(near(got.radial, 0.75 * s, 1e-6), `radial@${s}`)
  }
  // 0.78 时 180%×0.78=1.404 应被钳到 1（底部完全不可见）
  assert.equal(maskAlphas(0.78).bottom, 1)
  // 45% 高度处遮盖 85.8% → 仅约 14% 可见
  assert.ok(near(1 - maskAlphas(0.78).mid, 0.142, 1e-6))
})

// ---------------------------------------------------------------- 坐标往返

test('srcToDisp / dispToSrc 往返一致', () => {
  const view = { zoom: 2.5, offsetX: 37.5, offsetY: -11.25 }
  const pts = [
    { x: 0, y: 0 },
    { x: 123.5, y: 678.25 },
    { x: -40, y: 900 }
  ]
  for (const p of pts) {
    const back = dispToSrc(srcToDisp(p, view), view)
    assert.ok(near(back.x, p.x, 1e-9), `x ${p.x}`)
    assert.ok(near(back.y, p.y, 1e-9), `y ${p.y}`)
  }
})

test('srcToDisp / dispToSrc 在 zoom=1 且 offset=0 时为恒等变换', () => {
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  assert.deepEqual(srcToDisp({ x: 7, y: 9 }, view), { x: 7, y: 9 })
  assert.deepEqual(dispToSrc({ x: 7, y: 9 }, view), { x: 7, y: 9 })
})

// ---------------------------------------------------------------- clampCrop 四边越界

test('clampCrop：四边越界全部钳回，且恒满足 x+w<=natW / y+h<=natH', () => {
  const natW = 1000
  const natH = 800

  // 左上越界
  assert.deepEqual(clampCrop({ x: -50, y: -30, w: 200, h: 100 }, natW, natH), {
    x: 0,
    y: 0,
    w: 200,
    h: 100
  })
  // 右下越界
  assert.deepEqual(clampCrop({ x: 950, y: 750, w: 200, h: 100 }, natW, natH), {
    x: 800,
    y: 700,
    w: 200,
    h: 100
  })
  // 尺寸超过整图
  assert.deepEqual(clampCrop({ x: -10, y: -10, w: 5000, h: 5000 }, natW, natH), {
    x: 0,
    y: 0,
    w: natW,
    h: natH
  })
  // 单边越界（宽度超右边界）
  const c = clampCrop({ x: 900, y: 100, w: 300, h: 50 }, natW, natH)
  assert.ok(c.x + c.w <= natW)
  assert.equal(c.x, 700)
})

test('clampCrop：对任意随机框都保持不越界', () => {
  const natW = 640
  const natH = 360
  for (let i = 0; i < 200; i++) {
    const crop = {
      x: (Math.random() - 0.5) * 2000,
      y: (Math.random() - 0.5) * 2000,
      w: Math.random() * 3000 + 1,
      h: Math.random() * 3000 + 1
    }
    const out = clampCrop(crop, natW, natH)
    assert.ok(out.x >= 0 && out.y >= 0, 'origin in bounds')
    assert.ok(out.x + out.w <= natW + 1e-9, 'right in bounds')
    assert.ok(out.y + out.h <= natH + 1e-9, 'bottom in bounds')
    assert.ok(out.w >= 1 && out.h >= 1, 'min size')
  }
})

// ---------------------------------------------------------------- resizeCrop 四象限 + 比例锁定

test('resizeCrop：四象限方向正确且 w/h === ratio', () => {
  const natW = 400
  const natH = 400
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  const ratio = 1
  const minSrc = 10
  const anchor = { x: 200, y: 200 }

  // 右下：指针在 anchor 右下 → 框占据 [200,200]-[250,250]
  let c = resizeCrop(anchor, { x: 250, y: 250 }, view, ratio, minSrc, natW, natH)
  assert.deepEqual(c, { x: 200, y: 200, w: 50, h: 50 })

  // 左上：指针在 anchor 左上 → 框占据 [150,150]-[200,200]
  c = resizeCrop(anchor, { x: 150, y: 150 }, view, ratio, minSrc, natW, natH)
  assert.deepEqual(c, { x: 150, y: 150, w: 50, h: 50 })

  // 左下
  c = resizeCrop(anchor, { x: 150, y: 250 }, view, ratio, minSrc, natW, natH)
  assert.deepEqual(c, { x: 150, y: 200, w: 50, h: 50 })

  // 右上
  c = resizeCrop(anchor, { x: 250, y: 150 }, view, ratio, minSrc, natW, natH)
  assert.deepEqual(c, { x: 200, y: 150, w: 50, h: 50 })
})

test('resizeCrop：竖版比例（PHOTO_RATIO）锁比例 + 四象限方向正确', () => {
  const natW = 4000
  const natH = 3000
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  const anchor = { x: 2000, y: 1500 }
  const minSrc = 20

  for (const ptr of [
    { x: 2600, y: 1600 },
    { x: 1400, y: 1400 },
    { x: 1400, y: 1600 },
    { x: 2600, y: 1400 }
  ]) {
    const c = resizeCrop(anchor, ptr, view, PHOTO_RATIO, minSrc, natW, natH)
    assert.ok(near(c.w / c.h, PHOTO_RATIO, 1e-9), `ratio preserved for ptr ${ptr.x},${ptr.y}`)
    // 方向：框必须落在指针所在的象限一侧
    if (ptr.x > anchor.x) assert.ok(near(c.x, anchor.x), 'extends right')
    else assert.ok(near(c.x + c.w, anchor.x), 'extends left')
    if (ptr.y > anchor.y) assert.ok(near(c.y, anchor.y), 'extends down')
    else assert.ok(near(c.y + c.h, anchor.y), 'extends up')
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= natW && c.y + c.h <= natH, 'in bounds')
  }
})

test('resizeCrop：最小尺寸保护生效（指针贴近 anchor 时不塌陷）', () => {
  const natW = 1000
  const natH = 1000
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  const c = resizeCrop({ x: 500, y: 500 }, { x: 501, y: 500 }, view, 1, 64, natW, natH)
  assert.ok(c.w >= 64 - 1e-9, `w=${c.w} should be >= minSrc`)
  assert.ok(c.h >= 64 - 1e-9, `h=${c.h} should be >= minSrc`)
  assert.ok(near(c.w / c.h, 1, 1e-9))
})

test('resizeCrop：缩放到图边时不越界（anchor 贴角）', () => {
  const natW = 300
  const natH = 200
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  const c = resizeCrop({ x: 0, y: 0 }, { x: 9999, y: 9999 }, view, PHOTO_RATIO, 10, natW, natH)
  assert.ok(c.x + c.w <= natW + 1e-9)
  assert.ok(c.y + c.h <= natH + 1e-9)
  assert.ok(near(c.w / c.h, PHOTO_RATIO, 1e-9))
})

test('resizeCrop：把角手柄反向拖拽越过 anchor 时仍锁比例（回归：曾得到 w/h=2.755）', () => {
  const natW = 4000
  const natH = 3000
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }
  const minSrc = Math.max(8, Math.round(Math.min(natW, natH) * 0.02)) // 60
  // 固定角恰好贴在右图边（x === natW）→ 朝右扩展的余量为 0
  const anchor = { x: 4000, y: 1954.24 }
  // 指针被拖到图外右下（越过 anchor）
  const c = resizeCrop(anchor, { x: 5788.2, y: 3406 }, view, PHOTO_RATIO, minSrc, natW, natH)

  assert.ok(c.w > 0 && c.h > 0, `不得退化为空框（w=${c.w}, h=${c.h}）`)
  assert.ok(near(c.w / c.h, PHOTO_RATIO, 1e-9), `比例被破坏：w/h=${c.w / c.h}，期望 ${PHOTO_RATIO}`)
  assert.ok(c.x >= -1e-9 && c.y >= -1e-9, 'origin in bounds')
  assert.ok(c.x + c.w <= natW + 1e-9, 'right in bounds')
  assert.ok(c.y + c.h <= natH + 1e-9, 'bottom in bounds')
  // 零余量的那一侧必须自动反向，让框长进图内
  assert.ok(c.x + c.w <= natW + 1e-9)
})

test('resizeCrop：属性测试 32000 例 —— 恒锁比例、恒在图内、永不退化', () => {
  // 确定性 LCG，失败时可用同一 seed 复现
  let seed = 20261001
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const view = { zoom: 1, offsetX: 0, offsetY: 0 }

  for (let i = 0; i < 32000; i++) {
    const natW = 200 + Math.floor(rnd() * 5000)
    const natH = 200 + Math.floor(rnd() * 5000)
    const ratio = i % 2 === 0 ? PHOTO_RATIO : EMBLEM_RATIO
    const minSrc = Math.max(8, Math.round(Math.min(natW, natH) * 0.02))

    // 造一个合法裁切框，再取它的某个角当固定角（模拟真实拖拽起点，含贴边情形）
    const seedBox = initialCrop(natW, natH, ratio)
    const w0 = seedBox.w * (0.05 + rnd() * 0.95)
    const h0 = w0 / ratio
    const c0 = {
      x: seedBox.x + rnd() * Math.max(0, seedBox.w - w0),
      y: seedBox.y + rnd() * Math.max(0, seedBox.h - h0),
      w: w0,
      h: h0
    }
    const corners = [
      { x: c0.x, y: c0.y },
      { x: c0.x + c0.w, y: c0.y },
      { x: c0.x, y: c0.y + c0.h },
      { x: c0.x + c0.w, y: c0.y + c0.h }
    ]
    const anchor = corners[Math.floor(rnd() * 4)] // 可能正好等于 natW / natH
    // 指针可能落在图内，也可能远远落在图外（含越过 anchor 的反向拖拽）
    const ptr = { x: (rnd() - 0.3) * natW * 2, y: (rnd() - 0.3) * natH * 2 }

    const c = resizeCrop(anchor, ptr, view, ratio, minSrc, natW, natH)
    assert.ok(c.w > 0 && c.h > 0, `第 ${i} 例退化为空框：${JSON.stringify(c)}`)
    assert.ok(
      near(c.w / c.h, ratio, 1e-9),
      `第 ${i} 例比例断裂：w/h=${c.w / c.h} ≠ ${ratio}（nat ${natW}×${natH}，anchor ${anchor.x},${anchor.y}）`
    )
    assert.ok(c.x >= -1e-9 && c.y >= -1e-9, `第 ${i} 例左上越界：${JSON.stringify(c)}`)
    assert.ok(c.x + c.w <= natW + 1e-9, `第 ${i} 例右侧越界：${JSON.stringify(c)}`)
    assert.ok(c.y + c.h <= natH + 1e-9, `第 ${i} 例下侧越界：${JSON.stringify(c)}`)
  }
})

test('resizeCrop：固定角落在图外时先钳进图内，绝不产出越界框（回归 E-3）', () => {
  const natW = 4000
  const natH = 3000
  const minSrc = 60
  const IDENT = { zoom: 1, offsetX: 0, offsetY: 0 }

  // 渲染层 draw 分支会把「图片之外的暗色留白处」按下的指针源坐标直接当固定角 →
  // 修复前会得到 { x:-90, y:-90, w:4090, h:928.9 }（x、y 均为负）
  const cases = [
    { anchor: { x: -90, y: -90 }, ptr: { x: 2000, y: 2000 } },
    { anchor: { x: -11200, y: -7700 }, ptr: { x: 0, y: 500 } },
    { anchor: { x: 4100, y: 3100 }, ptr: { x: 2000, y: 1500 } },
    { anchor: { x: -5000, y: 8000 }, ptr: { x: 3900, y: -4000 } },
    { anchor: { x: 99999, y: 99999 }, ptr: { x: -99999, y: -99999 } }
  ]
  for (const { anchor, ptr } of cases) {
    const c = resizeCrop(anchor, ptr, IDENT, PHOTO_RATIO, minSrc, natW, natH)
    assert.ok(c.w > 0 && c.h > 0, `退化：${JSON.stringify(c)}`)
    assert.ok(near(c.w / c.h, PHOTO_RATIO, 1e-9), `比例断裂：${c.w / c.h}`)
    assert.ok(c.x >= -1e-9 && c.y >= -1e-9, `左上越界：${JSON.stringify(c)} (anchor ${anchor.x},${anchor.y})`)
    assert.ok(c.x + c.w <= natW + 1e-9, `右侧越界：${JSON.stringify(c)}`)
    assert.ok(c.y + c.h <= natH + 1e-9, `下侧越界：${JSON.stringify(c)}`)
  }

  // 固定角在图外时，语义 = 钳到最近的图边（而不是拒绝或跑到图外）
  const nearEdge = resizeCrop({ x: -90, y: -90 }, { x: 2000, y: 2000 }, IDENT, PHOTO_RATIO, minSrc, natW, natH)
  assert.ok(near(nearEdge.x, 0) && near(nearEdge.y, 0), '应吸附到左上角 (0,0)')
})

test('resizeCrop：加强属性测试 40000 例 —— 非恒等 view / 图外固定角 / minSrc=0 / 极端 ratio', () => {
  let seed = 771013
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const IDENT = { zoom: 1, offsetX: 0, offsetY: 0 }
  const ratios = [PHOTO_RATIO, EMBLEM_RATIO, 1e-6, 1e6, 1.7, 0.25, 16]

  for (let i = 0; i < 40000; i++) {
    const natW = 1 + Math.floor(rnd() * 5000) // 含 1×1、2×3 这种极小图
    const natH = 1 + Math.floor(rnd() * 5000)
    const ratio = ratios[i % ratios.length]
    const minSrc = i % 7 === 0 ? 0 : Math.max(8, Math.round(Math.min(natW, natH) * 0.02))
    // 固定角与指针都可以落在图外（画布留白处起拖 / 拖到图外）
    const anchor = { x: (rnd() - 0.35) * natW * 1.8, y: (rnd() - 0.35) * natH * 1.8 }
    const ptrSrc = { x: (rnd() - 0.35) * natW * 1.8, y: (rnd() - 0.35) * natH * 1.8 }
    const view = { zoom: 0.05 + rnd() * 8, offsetX: (rnd() - 0.5) * 400, offsetY: (rnd() - 0.5) * 400 }

    // 指针按同一 view 换算 → 结果必须与 view 完全无关
    const viaView = resizeCrop(anchor, srcToDisp(ptrSrc, view), view, ratio, minSrc, natW, natH)
    const c = resizeCrop(anchor, ptrSrc, IDENT, ratio, minSrc, natW, natH)

    for (const k of ['x', 'y', 'w', 'h']) {
      const tol = 1e-6 * Math.max(1, Math.abs(c[k]))
      assert.ok(
        Math.abs(viaView[k] - c[k]) <= tol,
        `第 ${i} 例 view 不变性被破坏（字段 ${k}）：${viaView[k]} vs ${c[k]}`
      )
    }
    assert.ok(c.w > 0 && c.h > 0, `第 ${i} 例退化：${JSON.stringify(c)}（minSrc=${minSrc}，ratio=${ratio}）`)
    assert.ok(
      near(c.w / c.h, ratio, 1e-6),
      `第 ${i} 例比例断裂：w/h=${c.w / c.h} ≠ ${ratio}（nat ${natW}×${natH}，minSrc=${minSrc}）`
    )
    assert.ok(c.x >= -1e-9 && c.y >= -1e-9, `第 ${i} 例左上越界：${JSON.stringify(c)}`)
    assert.ok(
      c.x + c.w <= natW + 1e-9,
      `第 ${i} 例右侧越界：${JSON.stringify(c)}（nat ${natW}×${natH}，anchor ${anchor.x},${anchor.y}）`
    )
    assert.ok(c.y + c.h <= natH + 1e-9, `第 ${i} 例下侧越界：${JSON.stringify(c)}（nat ${natW}×${natH}）`)
  }
})

// ---------------------------------------------------------------- initialCrop

test('initialCrop：比例正确且最大化居中', () => {
  // 宽图裁成 1:1 → 取高度，左右居中
  let c = initialCrop(2000, 1000, EMBLEM_RATIO)
  assert.ok(near(c.w / c.h, 1, 1e-9))
  assert.equal(c.w, 1000)
  assert.equal(c.h, 1000)
  assert.ok(near(c.x, 500))
  assert.ok(near(c.y, 0))

  // 竖图裁成 4.403:1 → 取宽度，上下居中
  c = initialCrop(1000, 2000, PHOTO_RATIO)
  assert.ok(near(c.w / c.h, PHOTO_RATIO, 1e-9))
  assert.equal(c.w, 1000)
  assert.ok(near(c.h, 1000 / PHOTO_RATIO))
  assert.ok(near(c.x, 0))
  assert.ok(near(c.y, (2000 - 1000 / PHOTO_RATIO) / 2))

  // 恰好同比例 → 铺满
  c = initialCrop(2360, 536, PHOTO_RATIO)
  assert.ok(near(c.x, 0))
  assert.ok(near(c.y, 0))
  assert.ok(near(c.w, 2360))
  assert.ok(near(c.h, 536))

  // 结果永远在图内
  for (const [nw, nh, r] of [
    [3, 4000, PHOTO_RATIO],
    [4000, 3, EMBLEM_RATIO],
    [37, 91, 1.7]
  ]) {
    const k = initialCrop(nw, nh, r)
    assert.ok(k.x >= 0 && k.y >= 0, 'in bounds origin')
    assert.ok(k.x + k.w <= nw + 1e-9 && k.y + k.h <= nh + 1e-9, 'in bounds extent')
  }
})

// ================================================================ 圆形裁切（形状感知）

test('shapeOf：只有 emblem 是 circle，其余一律 rect（fail-safe）', () => {
  assert.equal(shapeOf('emblem'), 'circle')
  for (const k of ['photo', undefined, null, '', 'EMBLEM', 'circle']) {
    assert.equal(shapeOf(k), 'rect', `shapeOf(${String(k)}) 应为 rect`)
  }
})

test('insetCircle：内切圆取小边，退化 rect 不抛且 r<=0', () => {
  assert.deepEqual(insetCircle({ x: 0, y: 0, w: 10, h: 10 }), { cx: 5, cy: 5, r: 5 })
  assert.deepEqual(insetCircle({ x: 0, y: 0, w: 20, h: 10 }), { cx: 10, cy: 5, r: 5 }) // r 取小边 h/2

  const c = insetCircle({ x: 0, y: 0, w: 0, h: 0 })
  assert.ok(c.r <= 0, `r 应 <= 0，实为 ${c.r}`)
  assert.ok(!Number.isNaN(c.r) && !Number.isNaN(c.cx) && !Number.isNaN(c.cy), '不得为 NaN')
})

test('insideCircle：圆心/圆周为真，出圆为假，tol 扩张，R<=0 或 NaN 恒假', () => {
  const c = { cx: 100, cy: 50, r: 30 }
  assert.equal(insideCircle({ x: 100, y: 50 }, c), true, '圆心')
  assert.equal(insideCircle({ x: 130, y: 50 }, c), true, '恰在圆周（含等号）')
  assert.equal(insideCircle({ x: 130 + 1e-9, y: 50 }, c), false, '刚出圆周')
  assert.equal(insideCircle({ x: 130.5, y: 50 }, c, 1), true, 'tol=1 向外扩张')
  // 假真缺陷回归：R = 0 + (-5) < 0，绝不能把 |R| 半径内全判为真
  assert.equal(insideCircle({ x: 0, y: 0 }, { cx: 0, cy: 0, r: 0 }, -5), false)
  assert.equal(insideCircle({ x: 0, y: 0 }, { cx: NaN, cy: 0, r: NaN }), false, 'r=NaN')
})

test('handlePositions：矩形 8 项顺序与坐标 = 旧 handlePoints()，圆形 4 项 = 四边中点', () => {
  const rect = { x: 10, y: 20, w: 200, h: 100 }
  const gotRect = handlePositions(rect, 'rect')
  assert.deepEqual(gotRect.map((h) => h[0]), HANDLES_RECT, '顺序应等于 HANDLES_RECT')
  assert.deepEqual(gotRect, [
    ['nw', 10, 20],
    ['n', 110, 20],
    ['ne', 210, 20],
    ['e', 210, 70],
    ['se', 210, 120],
    ['s', 110, 120],
    ['sw', 10, 120],
    ['w', 10, 70]
  ])

  const gotCircle = handlePositions(rect, 'circle')
  assert.deepEqual(gotCircle.map((h) => h[0]), HANDLES_CIRCLE)
  assert.deepEqual(gotCircle, [
    ['n', 110, 20],
    ['e', 210, 70],
    ['s', 110, 120],
    ['w', 10, 70]
  ])
})

test('visibleHandles：圆形门限 r<=2*tol → []，矩形不受门限影响', () => {
  assert.equal(visibleHandles({ x: 0, y: 0, w: 200, h: 200 }, 'circle').length, 4, 'R=100')
  assert.deepEqual(visibleHandles({ x: 0, y: 0, w: 44, h: 44 }, 'circle'), [], 'R=22 恰好门限')
  assert.deepEqual(visibleHandles({ x: 0, y: 0, w: 0.8, h: 0.8 }, 'circle'), [], 'R=0.4')
  assert.equal(visibleHandles({ x: 0, y: 0, w: 0.8, h: 0.8 }, 'rect').length, 8, '矩形 R=0.4 仍 8 项')
})

test('classifyHit：圆形 move / 切点手柄 / 方框角 / 图外 / 小圆盘 / 退化 rect', () => {
  const rect = { x: 100, y: 100, w: 200, h: 200 } // R=100 > 2*tol → 4 个手柄可见
  const circle = insetCircle(rect) // cx=200, cy=200, r=100

  assert.deepEqual(classifyHit({ x: circle.cx, y: circle.cy }, rect, 'circle'), { type: 'move' }, '圆心')
  // n 切点 (cx, y)，探针在其下 3px（≤ tol）→ 命中 n
  assert.deepEqual(classifyHit({ x: circle.cx, y: rect.y + 3 }, rect, 'circle'), {
    type: 'handle',
    which: 'n'
  })
  // 外接方框角 (x,y)：距圆心 100√2，且不在任何手柄命中区 → draw
  assert.deepEqual(classifyHit({ x: rect.x, y: rect.y }, rect, 'circle'), { type: 'draw' })
  assert.deepEqual(classifyHit({ x: -9999, y: -9999 }, rect, 'circle'), { type: 'draw' }, '远在图外')

  // 小圆盘 R=8（<=2*tol）：手柄全部隐藏，但圆心必须仍可 move
  const small = { x: 0, y: 0, w: 16, h: 16 }
  assert.deepEqual(visibleHandles(small, 'circle'), [], '小圆盘无手柄')
  assert.deepEqual(classifyHit({ x: 8, y: 8 }, small, 'circle'), { type: 'move' }, '小圆盘圆心可 move')

  // 退化 rect（r=0）：无手柄；探针在 tol 之外 → draw；永不返回 handle
  const degen = { x: 0, y: 0, w: 0, h: 0 }
  assert.deepEqual(classifyHit({ x: 3, y: 4 }, degen, 'circle'), { type: 'draw' })
  assert.notEqual(classifyHit({ x: 0, y: 0 }, degen, 'circle').type, 'handle')
})

test('classifyHit 矩形路径：与旧 renderer.js hitTest 逐字等价（含 20000 例随机采样）', () => {
  // 旧 renderer.js:441-449 的逐字参照实现（handlePoints 顺序 = HANDLES_RECT）
  const oldHandlePoints = (r) => {
    const cx = r.x + r.w / 2
    const cy = r.y + r.h / 2
    return [
      ['nw', r.x, r.y],
      ['n', cx, r.y],
      ['ne', r.x + r.w, r.y],
      ['e', r.x + r.w, cy],
      ['se', r.x + r.w, r.y + r.h],
      ['s', cx, r.y + r.h],
      ['sw', r.x, r.y + r.h],
      ['w', r.x, cy]
    ]
  }
  const oldHitTest = (p, r) => {
    const TOL = 11
    for (const [which, px, py] of oldHandlePoints(r)) {
      if (Math.abs(p.x - px) <= TOL && Math.abs(p.y - py) <= TOL) return { type: 'handle', which }
    }
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { type: 'move' }
    return { type: 'draw' }
  }

  // 定点
  const r = { x: 40, y: 60, w: 220, h: 140 }
  assert.deepEqual(classifyHit({ x: 40, y: 60 }, r, 'rect'), { type: 'handle', which: 'nw' })
  assert.deepEqual(classifyHit({ x: 150, y: 130 }, r, 'rect'), { type: 'move' })
  assert.deepEqual(classifyHit({ x: 0, y: 0 }, r, 'rect'), { type: 'draw' })

  // 随机采样逐位对比
  let seed = 424242
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let i = 0; i < 20000; i++) {
    const rr = {
      x: (rnd() - 0.5) * 600,
      y: (rnd() - 0.5) * 600,
      w: rnd() * 500, // 含极小/零尺寸
      h: rnd() * 500
    }
    const p = { x: (rnd() - 0.5) * 800, y: (rnd() - 0.5) * 800 }
    assert.deepEqual(classifyHit(p, rr, 'rect'), oldHitTest(p, rr), `第 ${i} 例不等价：${JSON.stringify({ p, rr })}`)
  }
})

test('classifyHit 属性测试 20000 例：三态合法、handle 属该形状、move 落在对应区域内', () => {
  let seed = 20261002
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let i = 0; i < 20000; i++) {
    const shape = rnd() < 0.5 ? 'circle' : 'rect'
    const rect = {
      x: (rnd() - 0.5) * 2000,
      y: (rnd() - 0.5) * 2000,
      w: rnd() * 2000,
      h: rnd() * 2000
    }
    const p = { x: (rnd() - 0.5) * 3000, y: (rnd() - 0.5) * 3000 }
    const hit = classifyHit(p, rect, shape)
    assert.ok(['handle', 'move', 'draw'].includes(hit.type), `第 ${i} 例非法 type：${hit.type}`)
    if (hit.type === 'handle') {
      assert.ok(handlesFor(shape).includes(hit.which), `第 ${i} 例 which=${hit.which} 不属于 ${shape}`)
    }
    if (hit.type === 'move') {
      if (shape === 'circle') {
        assert.ok(insideCircle(p, insetCircle(rect), CIRCLE_MOVE_TOL), `第 ${i} 例 circle move 不在圆内`)
      } else {
        assert.ok(
          p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h,
          `第 ${i} 例 rect move 不在框内`
        )
      }
    }
  }
})

test('emblem 不变式：ratio=1 下 w===h 精确相等，内切圆半径 === w/2', () => {
  let seed = 991001
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const IDENT = { zoom: 1, offsetX: 0, offsetY: 0 }
  for (let i = 0; i < 5000; i++) {
    const natW = 1 + Math.floor(rnd() * 5000)
    const natH = 1 + Math.floor(rnd() * 5000)
    const minSrc = Math.max(8, Math.round(Math.min(natW, natH) * 0.02))
    const anchor = { x: (rnd() - 0.35) * natW * 1.8, y: (rnd() - 0.35) * natH * 1.8 }
    const ptr = { x: (rnd() - 0.35) * natW * 1.8, y: (rnd() - 0.35) * natH * 1.8 }
    const crop = resizeCrop(anchor, ptr, IDENT, EMBLEM_RATIO, minSrc, natW, natH)
    assert.equal(crop.w, crop.h, `第 ${i} 例 w!==h（须精确相等）：${crop.w} vs ${crop.h}`)
    const c = insetCircle(crop)
    assert.equal(c.r, crop.w / 2, `第 ${i} 例 r !== w/2`)
    assert.equal(c.r, crop.h / 2, `第 ${i} 例 r !== h/2`)
  }
})

test('常量：HIT_TOL=11 与旧 renderer.js 局部 TOL 一致，CIRCLE_MOVE_TOL=2', () => {
  assert.equal(HIT_TOL, 11)
  assert.equal(CIRCLE_MOVE_TOL, 2)
  assert.deepEqual(HANDLES_RECT, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'])
  assert.deepEqual(HANDLES_CIRCLE, ['n', 'e', 's', 'w'])
})
