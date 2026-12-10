/**
 * 裁切数学纯函数库（零第三方依赖；不 import 任何 Electron / DOM 全局）。
 *
 * 供两处共用：
 *  - 渲染层：`<script src="lib/cropMath.js">` → `window.CropMath`
 *  - node:test 单测：`import CropMath from '../lib/cropMath.js'`（CJS 默认导出互操作）
 *
 * 约定：裁切框 `crop = { x, y, w, h }` **一律使用源图 natural 坐标（像素）**；
 * 显示层只是投影，不做任何持久化：
 *     disp.x = view.offsetX + src.x * view.zoom
 *     disp.y = view.offsetY + src.y * view.zoom
 */
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) {
    module.exports = api
  } else if (root) {
    root.CropMath = api
  }
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  /** 背景图比例：锚定主应用默认窗口 1180×268（1180/268 = 4.402985…） */
  const PHOTO_RATIO = 1180 / 268
  /** 校徽比例：1:1 */
  const EMBLEM_RATIO = 1

  /** 抹掉浮点噪声，保证 0.45*0.78 这类乘法得到可精确断言的数值 */
  function round6(v) {
    return Math.round(v * 1e6) / 1e6
  }

  /** 源坐标 → 显示坐标 */
  function srcToDisp(p, view) {
    return { x: view.offsetX + p.x * view.zoom, y: view.offsetY + p.y * view.zoom }
  }

  /** 显示坐标 → 源坐标 */
  function dispToSrc(p, view) {
    return { x: (p.x - view.offsetX) / view.zoom, y: (p.y - view.offsetY) / view.zoom }
  }

  /**
   * 把裁切框钳回图内：保证 x>=0 且 y>=0 且 x+w<=natW 且 y+h<=natH，宽高至少 1px。
   * 四边越界都会被钳回（先修尺寸再修位置）。
   */
  function clampCrop(crop, natW, natH) {
    const w = Math.min(Math.max(crop.w, 1), natW)
    const h = Math.min(Math.max(crop.h, 1), natH)
    const x = Math.min(Math.max(crop.x, 0), Math.max(0, natW - w))
    const y = Math.min(Math.max(crop.y, 0), Math.max(0, natH - h))
    return { x, y, w, h }
  }

  /** 判断"这个方向还有没有余量"的浮点容差（anchorSrc 由 c.x + c.w 算出，可能是 natW - 1e-12） */
  const MIN_ROOM = 1e-6
  /** 尺寸下限的浮点保护：保证 w 恒 > 0，从而 w / ratio 恒为有限正数（调用方传 minSrc<=0 时也成立） */
  const MIN_SIZE = 1e-6

  /**
   * 对角固定缩放：`anchorSrc` 为固定角（源坐标），`pointerDisp` 为当前指针（显示坐标）。
   * 返回以 anchor 为固定角、比例锁定 `ratio`（w/h === ratio）的新裁切框。
   * 四象限方向由指针相对 anchor 的符号决定（零余量的一侧会自动反向）；`minSrc` 为最小宽高保护；
   * 结果始终在图内，且 `w/h === ratio` 与「不退化」两条不变式恒成立。
   *
   * ⚠️ 比例锁定的唯一自由度是 w：**只钳制 w 这一个标量，h 一律由 w / ratio 派生**。
   * 绝不可对 w、h 各自 clamp —— 那样在"把角手柄反向拖拽越过 anchor"时会得到
   * w = natW（被独立钳到图宽）而 h 仍按钳制前的大 w 推出，w/h ≠ ratio，
   * 随后 save() 会把这个畸形框拉伸进 2360×536 → 导出图静默变形。
   *
   * ⚠️ 本函数对**任意**输入都保证「四边在图内」，包括 anchorSrc 落在图外：
   * 渲染层的 draw 分支直接把指针源坐标当固定角，用户在图片之外的暗色留白处按下即可传入图外 anchor，
   * 若不当场钳回就会产出越界框（导出静默缺角）。
   */
  function resizeCrop(anchorSrc, pointerDisp, view, ratio, minSrc, natW, natH) {
    const p = dispToSrc(pointerDisp, view)

    // 固定角先钳进图内：在留白处按下的意思是"从最近的图边起拖"，而不是让框跑出图像
    const ax = Math.min(Math.max(anchorSrc.x, 0), natW)
    const ay = Math.min(Math.max(anchorSrc.y, 0), natH)

    // 扩展方向：指针相对固定角。若固定角本身贴在某一图边上，朝该侧的可扩展距离为 0，
    // 而唯一不越界的比例正确解只能是 0 尺寸（导出即整张空白）→ 自动反向，让框长进图内。
    let sx = p.x < ax ? -1 : 1
    let sy = p.y < ay ? -1 : 1
    let maxW = sx > 0 ? Math.max(0, natW - ax) : Math.max(0, ax)
    let maxH = sy > 0 ? Math.max(0, natH - ay) : Math.max(0, ay)
    if (maxW <= MIN_ROOM) {
      sx = -sx
      maxW = sx > 0 ? Math.max(0, natW - ax) : Math.max(0, ax)
    }
    if (maxH <= MIN_ROOM) {
      sy = -sy
      maxH = sy > 0 ? Math.max(0, natH - ay) : Math.max(0, ay)
    }

    // h = w / ratio ⇒ 只要 w ≤ maxW 且 w ≤ maxH·ratio，四边就必然落在图内
    const hi = Math.max(0, Math.min(maxW, maxH * ratio))
    // 最小尺寸保护：余量不足时退让为余量本身（不越界优先）；MIN_SIZE 兜底保证 w > 0
    const lo = Math.min(Math.max(minSrc, MIN_SIZE), hi)

    // 跟住指针（两个方向的需求取大），随后统一钳到 [lo, hi] —— 单一标量，比例不会断
    const need = Math.max(Math.abs(p.x - ax), Math.abs(p.y - ay) * ratio)
    const w = Math.min(Math.max(need, lo), hi)
    const h = w / ratio

    const x = sx > 0 ? ax : ax - w
    const y = sy > 0 ? ay : ay - h
    return { x, y, w, h }
  }

  /** 按比例最大化并居中（打开新图时的初始裁切框） */
  function initialCrop(natW, natH, ratio) {
    let w = natW
    let h = w / ratio
    if (h > natH) {
      h = natH
      w = h * ratio
    }
    return { x: (natW - w) / 2, y: (natH - h) / 2, w, h }
  }

  /**
   * 遮罩各段不透明度（与 src/theme/v3.css 的 .hero-mask calc 逐项一致）：
   *   线性 0%   = 45%  × strength
   *   线性 45%  = 110% × strength
   *   线性 100% = 180% × strength（钳制 1）
   *   径向 0%   = 75%  × strength（78% 12% 处第二色高光）
   * strength=0.78 → { top: 0.351, mid: 0.858, bottom: 1, radial: 0.585 }
   */
  function maskAlphas(strength) {
    const s = Number(strength)
    return {
      top: round6(0.45 * s),
      mid: round6(1.1 * s),
      bottom: round6(Math.min(1, 1.8 * s)),
      radial: round6(0.75 * s)
    }
  }

  // ------------------------------------------------------------ 圆形裁切（形状感知 · 纯函数）
  //
  // 圆形裁切框 = 正方形裁切框的内切圆。源坐标的 `crop` 仍是 1:1 正方形，
  // 导出也仍是 512×512 方形 PNG（不加圆形透明遮罩）。这里只提供"怎么画 / 哪里可抓"的几何。

  /** 命中容差：手柄可点半径（轴向）。与原先 renderer.js 里的局部 TOL=11 一致 */
  const HIT_TOL = 11
  /** 圆形模式下 move 判定的向外容差（让圆环线本身也能点中拖动） */
  const CIRCLE_MOVE_TOL = 2

  /** 矩形手柄，顺序即命中平局优先级，勿改（= 原 handlePoints() 的顺序） */
  const HANDLES_RECT = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
  /** 圆形手柄：恰好是内切圆的四个切点（= 正方形四条边的中点） */
  const HANDLES_CIRCLE = ['n', 'e', 's', 'w']

  /** kind → 形状。fail-safe：只有 'emblem' 是 circle，其余（含 null/undefined/'EMBLEM'/''）一律 rect */
  function shapeOf(kind) {
    return kind === 'emblem' ? 'circle' : 'rect'
  }

  /** 该形状使用的手柄列表 */
  function handlesFor(shape) {
    return shape === 'circle' ? HANDLES_CIRCLE : HANDLES_RECT
  }

  /** 内切圆：圆内切于裁切框 */
  function insetCircle(rect) {
    return { cx: rect.x + rect.w / 2, cy: rect.y + rect.h / 2, r: Math.min(rect.w, rect.h) / 2 }
  }

  /**
   * 点是否在圆内（tol > 0 表示向外扩张）。
   * ⚠️ 必须先判 R > 0：写成 `dx*dx+dy*dy <= (r+tol)*(r+tol)` 时，若 r+tol < 0，
   * 右侧变成正数会把「半径 |r+tol| 内」全判为真（假真缺陷）。r=0,tol=0 也返回 false。
   */
  function insideCircle(p, c, tol = 0) {
    const R = c.r + tol
    if (!(R > 0)) return false
    const dx = p.x - c.cx
    const dy = p.y - c.cy
    return dx * dx + dy * dy <= R * R
  }

  /** 手柄坐标 [[which, x, y], ...]。矩形 8 个、圆形 4 个，坐标与旧 renderer.js 的 handlePoints() 逐个相等 */
  function handlePositions(rect, shape) {
    const { x, y, w, h } = rect
    const cx = x + w / 2
    const cy = y + h / 2
    const coords = {
      nw: [x, y],
      n: [cx, y],
      ne: [x + w, y],
      e: [x + w, cy],
      se: [x + w, y + h],
      s: [cx, y + h],
      sw: [x, y + h],
      w: [x, cy]
    }
    return handlesFor(shape).map((which) => [which, coords[which][0], coords[which][1]])
  }

  /**
   * 手柄可见性门限。圆形下若 半径 <= 2*HIT_TOL（=22px）则返回 []：
   * 相邻手柄距离为 r*√2，命中区是 ±tol 的方块，半径 ≤ 2*tol 时命中区重叠；
   * 且 r ≤ tol 时圆心会落进手柄命中区，导致整个圆盘无法 move。
   * 矩形**不受门限影响**（保持现状，避免回归）。
   */
  function visibleHandles(rect, shape, tol = HIT_TOL) {
    if (shape === 'circle' && Math.min(rect.w, rect.h) / 2 <= 2 * tol) return []
    return handlePositions(rect, shape)
  }

  /**
   * 命中分类。矩形路径必须与旧 renderer.js:441-449 **逐字等价**
   * （8 个手柄按 HANDLES_RECT 顺序、Chebyshev 轴向容差、先到先得；再矩形包含判 move）。
   */
  function classifyHit(p, rect, shape, tol = HIT_TOL) {
    for (const [which, px, py] of visibleHandles(rect, shape, tol)) {
      if (Math.abs(p.x - px) <= tol && Math.abs(p.y - py) <= tol) return { type: 'handle', which }
    }
    if (shape === 'circle') {
      return insideCircle(p, insetCircle(rect), CIRCLE_MOVE_TOL) ? { type: 'move' } : { type: 'draw' }
    }
    const inside =
      p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h
    return inside ? { type: 'move' } : { type: 'draw' }
  }

  return {
    PHOTO_RATIO,
    EMBLEM_RATIO,
    srcToDisp,
    dispToSrc,
    clampCrop,
    resizeCrop,
    initialCrop,
    maskAlphas,
    round6,
    // —— 圆形裁切（形状感知 · 纯函数）——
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
  }
})
