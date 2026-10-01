/**
 * V3.2 · 校徽裁切适配 · QA 独立复核（Edward）
 *
 * 与 tests/v3-2-emblem-fit.test.ts 的关系：那份是**实现方**写的纯函数契约，
 * 本份是**验证方**独立取证的「真实像素 → 裁切档」快照，两者不共用数据，互为交叉验证。
 *
 * 数据来源（非推测、非复用实现方数字，全部由本人逐字节解析图片头测得）：
 *   1. D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\.workbuddy\tmp-imgs\*-emblem.png|svg  → 16 张
 *      PNG 取 IHDR(16..24)，SVG 取 viewBox（两张 SVG 均无 width/height 属性，
 *      浏览器 naturalWidth/Height 即 viewBox 尺寸，见本文件末尾的静态断言）
 *   2. %APPDATA%\study-planner\uni-cache\{bjtu,sjtu}\emblem-*.png                     → 2 张（只读，未启动应用）
 *   合计 18 张，覆盖院校库全部已入库校徽。
 *
 * 硬约束 C3：宽高比属渲染层派生值，本文件用静态断言锁死 emblemFit.ts 的纯净性
 * （无 import、无 fs / IPC 副作用），确保它不可能把比值写回任何数据文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EMBLEM_TALL_RATIO,
  EMBLEM_WIDE_RATIO,
  emblemFitClass,
  resolveEmblemFitMode,
  resolveEmblemRatio
} from '../../src/lib/emblemFit'

/** 真实测得：横版组合标识（左圆徽 + 右校名），判定应全为 .emblem-fit-left */
const WIDE_MEASURED: { id: string; w: number; h: number; src: string }[] = [
  { id: 'ustc', w: 470, h: 90, src: 'ustc-emblem.svg(viewBox)' }, // 5.2222
  { id: 'beihang', w: 316, h: 68, src: 'beihang-emblem.png(IHDR)' }, // 4.6471
  { id: 'hit', w: 2914, h: 678, src: 'hit-emblem.png(IHDR)' }, // 4.2979
  { id: 'hust', w: 400, h: 94, src: 'hust-emblem.png(IHDR)' }, // 4.2553
  { id: 'uestc', w: 280, h: 66, src: 'uestc-emblem.png(IHDR)' }, // 4.2424
  { id: 'njupt', w: 362, h: 93, src: 'njupt-emblem.png(IHDR)' }, // 3.8925
  { id: 'bupt', w: 341, h: 91, src: 'bupt-emblem.png(IHDR)' }, // 3.7473
  { id: 'xidian', w: 345, h: 93, src: 'xidian-emblem.png(IHDR)' }, // 3.7097
  { id: 'sysu', w: 500, h: 144, src: 'sysu-emblem.png(IHDR)' }, // 3.4722
  { id: 'tju', w: 924, h: 288, src: 'tju-emblem.png(IHDR)' }, // 3.2083
  { id: 'nudt', w: 954, h: 300, src: 'nudt-emblem.png(IHDR)' }, // 3.1800
  { id: 'whu', w: 2334, h: 734, src: 'whu-emblem.png(IHDR)' }, // 3.1798
  { id: 'seu', w: 273, h: 88, src: 'seu-emblem.png(IHDR)' } // 3.1023
]

/** 真实测得：近正方形徽章，判定应保持 contain（空串） */
const SQUARE_MEASURED: { id: string; w: number; h: number; src: string }[] = [
  { id: 'bit', w: 288, h: 288.2, src: 'bit-emblem.svg(viewBox "0 0 288 288.2")' }, // 0.9993
  { id: 'bjtu', w: 500, h: 500, src: 'uni-cache/bjtu(已下载)' }, // 1.0000
  { id: 'pku', w: 360, h: 360, src: 'pku-emblem.png(IHDR)' }, // 1.0000
  { id: 'sjtu', w: 240, h: 240, src: 'uni-cache/sjtu(已下载)' }, // 1.0000
  { id: 'ucas', w: 256, h: 270, src: 'ucas-emblem.png(IHDR)' } // 0.9481
]

const ALL_MEASURED = [...WIDE_MEASURED, ...SQUARE_MEASURED]

describe('QA · 真实像素快照（18 张入库校徽，逐字节解析图像头测得）', () => {
  it('样本总量 18 张：13 横版 + 5 近正方形', () => {
    expect(ALL_MEASURED).toHaveLength(18)
    expect(WIDE_MEASURED).toHaveLength(13)
    expect(SQUARE_MEASURED).toHaveLength(5)
  })

  for (const s of WIDE_MEASURED) {
    it(`${s.id} ${s.w}×${s.h}（${s.src}）→ wide → .emblem-fit-left`, () => {
      const ratio = resolveEmblemRatio(s.w, s.h)
      expect(resolveEmblemFitMode(ratio)).toBe('wide')
      expect(emblemFitClass(ratio)).toBe('emblem-fit-left')
    })
  }

  for (const s of SQUARE_MEASURED) {
    it(`${s.id} ${s.w}×${s.h}（${s.src}）→ contain → 无附加裁切类`, () => {
      const ratio = resolveEmblemRatio(s.w, s.h)
      expect(resolveEmblemFitMode(ratio)).toBe('contain')
      expect(emblemFitClass(ratio)).toBe('')
    })
  }

  it('真实数据集里不存在 tall 档：.emblem-fit-top 当前为未触发分支（仅防御性保留）', () => {
    const tall = ALL_MEASURED.filter((s) => resolveEmblemFitMode(resolveEmblemRatio(s.w, s.h)) === 'tall')
    expect(tall).toEqual([])
  })
})

describe('QA · 交叉验证实现方已写死的 8 个像素常数', () => {
  /** 实现方 tests/v3-2-emblem-fit.test.ts 里写死的实测值，逐条与本人独立测量结果比对 */
  const ENGINEER_CLAIMS: { id: string; w: number; h: number }[] = [
    { id: 'ustc', w: 470, h: 90 },
    { id: 'hit', w: 2914, h: 678 },
    { id: 'njupt', w: 362, h: 93 },
    { id: 'sysu', w: 500, h: 144 },
    { id: 'seu', w: 273, h: 88 },
    { id: 'bit', w: 288, h: 288 },
    { id: 'pku', w: 360, h: 360 },
    { id: 'ucas', w: 256, h: 270 }
  ]

  for (const c of ENGINEER_CLAIMS) {
    it(`${c.id} 实现方写死的 ${c.w}×${c.h} 与本人实测一致`, () => {
      const mine = ALL_MEASURED.find((s) => s.id === c.id)
      expect(mine, `未找到 ${c.id} 的独立测量记录`).toBeTruthy()
      // bit 的 viewBox 高为 288.2，实现方取整为 288，允许 0.5px 误差
      expect(Math.abs(mine!.w - c.w)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(mine!.h - c.h)).toBeLessThanOrEqual(0.5)
    })
  }
})

describe('QA · 阈值稳定裕度（脏数据/轻微缩放不得误翻档）', () => {
  it('18 张真实校徽的比值距 1.6 / 0.7 两个阈值均 > 0.2，不会因取整抖动翻档', () => {
    for (const s of ALL_MEASURED) {
      const r = resolveEmblemRatio(s.w, s.h)
      expect(Math.abs(r - EMBLEM_WIDE_RATIO), `${s.id} 距 1.6 过近`).toBeGreaterThan(0.2)
      expect(Math.abs(r - EMBLEM_TALL_RATIO), `${s.id} 距 0.7 过近`).toBeGreaterThan(0.2)
    }
  })

  it('最窄横版 seu 3.1023 与最宽横版 ustc 5.2222 之间无阈值，全段稳定为 left 档', () => {
    for (const r of [3.1023, 3.5, 4.0, 4.5, 5.0, 5.2222]) {
      expect(emblemFitClass(r)).toBe('emblem-fit-left')
    }
  })

  it('「左起 h×h 正方形」裁切假设的适用边界：真实横版图可见宽度占比 >= 15%', () => {
    // cover + left center 只露出原图最左侧 h×h 的正方形，即原图宽度的 1/ratio 比例。
    // 占比越小说明被裁掉的越多；真实数据里最小为 ustc 1/5.2222 ≈ 19.2%，仍在圆徽构图内。
    // 该断言用于挡住「panorama 级超宽图（如 20000×100 → 只露 0.5%）被误判为可裁切」的回归。
    for (const s of WIDE_MEASURED) {
      const visible = 1 / resolveEmblemRatio(s.w, s.h)
      expect(visible, `${s.id} 可见宽度占比过小，圆徽构图假设失效`).toBeGreaterThanOrEqual(0.15)
    }
  })
})

describe('QA · 硬约束 C3：裁切判定必须是纯函数，不得写回任何数据', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../../src/lib/emblemFit.ts'), 'utf8')

  it('emblemFit.ts 零 import（无 fs / electron / IPC 依赖）', () => {
    const imports = src.match(/^\s*import\s.+$/gm) ?? []
    expect(imports).toEqual([])
  })

  it('emblemFit.ts 不含任何副作用关键字（write / fs / ipc / localStorage / fetch）', () => {
    for (const kw of ['require(', 'node:fs', 'readFileSync', 'writeFileSync', 'ipcRenderer', 'localStorage', 'fetch(']) {
      expect(src.includes(kw), `emblemFit.ts 出现副作用关键字 ${kw}`).toBe(false)
    }
  })

  it('重复调用同一输入结果恒定（幂等，可安全用于渲染期派生）', () => {
    const a = emblemFitClass(resolveEmblemRatio(470, 90))
    const b = emblemFitClass(resolveEmblemRatio(470, 90))
    expect(a).toBe('emblem-fit-left')
    expect(b).toBe(a)
  })
})

describe('QA · CSS 覆盖顺序（同优先级靠声明顺序取胜）', () => {
  const cssPath = path.resolve(__dirname, '../../src/theme/v3.css')
  const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : ''

  it('v3.css 存在且含两条定向裁切规则', () => {
    expect(css).not.toBe('')
    expect(css).toContain('.emblem-plate .emblem-fit-left')
    expect(css).toContain('.emblem-plate .emblem-fit-top')
  })

  it('contain 基准规则必须**先于**两档 cover 规则声明，否则覆盖失效', () => {
    const baseIdx = css.indexOf('object-fit: contain')
    const leftIdx = css.indexOf('.emblem-plate .emblem-fit-left')
    const topIdx = css.indexOf('.emblem-plate .emblem-fit-top')
    expect(baseIdx).toBeGreaterThan(-1)
    expect(leftIdx).toBeGreaterThan(baseIdx)
    expect(topIdx).toBeGreaterThan(baseIdx)
  })

  it('两档 cover 规则必须同时给出 object-position，缺一即裁错方向', () => {
    const leftBlock = css.slice(css.indexOf('.emblem-plate .emblem-fit-left'), css.indexOf('.emblem-plate .emblem-fit-top'))
    expect(leftBlock).toContain('object-fit: cover')
    expect(leftBlock).toContain('object-position: left center')
    const topBlock = css.slice(css.indexOf('.emblem-plate .emblem-fit-top'))
    expect(topBlock.slice(0, 200)).toContain('object-fit: cover')
    expect(topBlock.slice(0, 200)).toContain('object-position: center top')
  })
})

describe('QA · SVG 内在尺寸取值口径（naturalWidth 的来源）', () => {
  const imgsDir = path.resolve(__dirname, '../../../.workbuddy/tmp-imgs')
  const readSvgTag = (f: string): string | null => {
    const p = path.join(imgsDir, f)
    if (!fs.existsSync(p)) return null
    const m = /<svg\b[^>]*>/i.exec(fs.readFileSync(p, 'utf8'))
    return m ? m[0] : null
  }

  it('两张 SVG 校徽均无 width/height 属性 → 浏览器取 viewBox 作为 naturalWidth/Height', () => {
    for (const f of ['bit-emblem.svg', 'ustc-emblem.svg']) {
      const tag = readSvgTag(f)
      if (tag === null) continue // 素材目录不在仓库内时跳过，不编造结论
      expect(/\swidth\s*=\s*["']/i.test(tag)).toBe(false)
      expect(/\sheight\s*=\s*["']/i.test(tag)).toBe(false)
      expect(/\sviewBox\s*=\s*["']/i.test(tag)).toBe(true)
    }
  })

  it('bit 288×288.2 的比值 0.9993 落在 contain 区间（取整为 288 不改变判定）', () => {
    expect(emblemFitClass(resolveEmblemRatio(288, 288.2))).toBe('')
    expect(emblemFitClass(resolveEmblemRatio(288, 288))).toBe('')
  })
})
