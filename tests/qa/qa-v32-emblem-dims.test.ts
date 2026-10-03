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
  resolveEmblemRatio,
  resolveMeasuredRatio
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

/* =================================================================================
 * QA-J · DEFECT-3（onLoad 与 useEffect 抢先后手）加固复验
 *
 * 原始缺陷：校徽 ratio 单存 + effect 里 setEmblemRatio(null) 复位。内存缓存命中时
 * 图片 load 可能早于 React 的 passive effect，导致真实 ratio 被后手清空、
 * 此后 src 不变则 load 不再来 → 裁切档永久退化成 contain（「校徽第二次出现」这条
 * 最高频路径正是要修的那个 bug 原样复发）。
 *
 * 加固方案（A）：ratio 与所属 src 配对存储，判定改派生，reset effect 删除。
 * 以下用例不复用实现方的断言，专门覆盖竞态本身那条路径。
 * ================================================================================= */
describe('QA-J · resolveMeasuredRatio · 竞态加固后的派生语义', () => {
  const SRC_A = 'themeimg://local?path=C%3A%5Ccache%5C-wide.png' // ustc 5.2222 横版
  const SRC_B = 'themeimg://local?path=C%3A%5Ccache%5C-square.png' // bit 0.9993 近正方形

  it('从未测得（metrics 为 null）→ null → contain 安全渲染', () => {
    expect(resolveMeasuredRatio(null, SRC_A)).toBeNull()
  })

  it('当前无校徽地址（空串）→ null，不沿用上一次的比值', () => {
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 5.2222 }, '')).toBeNull()
  })

  it('src 一致 → 采用已测得比值（这条是免疫 effect 抢先后手的关键）', () => {
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 5.2222 }, SRC_A)).toBe(5.2222)
    expect(resolveMeasuredRatio({ src: SRC_B, ratio: 0.9993 }, SRC_B)).toBe(0.9993)
  })

  it('src 不一致（换院校 / 换图）→ null → 立即退回 contain 等新图 load', () => {
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 5.2222 }, SRC_B)).toBeNull()
    expect(resolveMeasuredRatio({ src: SRC_B, ratio: 0.9993 }, SRC_A)).toBeNull()
  })

  it('★ 温暖缓存往返 A→B→A：回到 A 时直接复用旧比值，无需再等一次 load', () => {
    // 这正是原缺陷的失效路径：旧实现回到 A 时 ratio 已被 effect 清成 null 且 load 不再来
    const measuredOnce = { src: SRC_A, ratio: 5.2222 } // A 首次加载写入，此后一直留在 state 里
    expect(resolveMeasuredRatio(measuredOnce, SRC_B)).toBeNull() // 切到 B，A 的比值失效
    const measuredB = { src: SRC_B, ratio: 0.9993 }
    expect(resolveMeasuredRatio(measuredB, SRC_A)).toBeNull() // 再切回 A，B 的比值同样失效
    // 回到 A —— A 的比值一直在 state 里没被任何人清掉
    expect(resolveMeasuredRatio(measuredOnce, SRC_A)).toBe(5.2222)
    expect(emblemFitClass(resolveMeasuredRatio(measuredOnce, SRC_A))).toBe('emblem-fit-left')
  })

  it('同一 src 重复 load（缓存命中二次触发）结果恒定，幂等', () => {
    const m = { src: SRC_A, ratio: 5.2222 }
    expect(resolveMeasuredRatio(m, SRC_A)).toBe(resolveMeasuredRatio(m, SRC_A))
  })

  it('配对比值为脏数据（0 / NaN / 负数 / Infinity）→ 回落 1（contain）而非 null', () => {
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 0 }, SRC_A)).toBe(1)
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: Number.NaN }, SRC_A)).toBe(1)
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: -2 }, SRC_A)).toBe(1)
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: Number.POSITIVE_INFINITY }, SRC_A)).toBe(1)
    for (const r of [0, Number.NaN, -2, Number.POSITIVE_INFINITY]) {
      expect(emblemFitClass(resolveMeasuredRatio({ src: SRC_A, ratio: r }, SRC_A))).toBe('')
    }
  })

  it('src 区分大小写与前后空白（不得模糊匹配导致张冠李戴）', () => {
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 5.2222 }, SRC_A.toUpperCase())).toBeNull()
    expect(resolveMeasuredRatio({ src: SRC_A, ratio: 5.2222 }, ` ${SRC_A}`)).toBeNull()
  })
})

/* =================================================================================
 * QA-K · 消费点的结构护栏
 *
 * A 方案的成立前提是三处 src 字符串**严格同源**：<img src={X}>、onLoad 里存的 src: X、
 * resolveMeasuredRatio(metrics, Y) 的 Y。任何一处被改写（比如改成 e.currentTarget.src），
 * 配对就永远对不上 → 永久 contain，而且现象与原缺陷一模一样，极难排查。这里用源码文本把它锁死。
 *
 * 注：设置页的 34px 校徽预览盘（第二个消费点）已在「设置界面重排版」中整区移除，
 * 现全应用仅剩 UniversityHeroCard 一处消费点，相关护栏随之收敛为单点校验。
 * ================================================================================= */
describe('QA-K · 消费点结构护栏（src 必须同源 + 不得再有 reset effect）', () => {
  const heroPath = path.resolve(__dirname, '../../src/components/v3/UniversityHeroCard.tsx')
  const setPath = path.resolve(__dirname, '../../src/components/SettingsView.tsx')
  const hero = fs.readFileSync(heroPath, 'utf8')
  const set = fs.readFileSync(setPath, 'utf8')
  /** 压平空白，避免格式调整造成假红 */
  const flat = (s: string) => s.replace(/\s+/g, ' ')

  it('全 src/ 目录内已无旧的「单存 ratio」state 复位写法', () => {
    for (const rel of ['src/lib/emblemFit.ts', 'src/components/v3/UniversityHeroCard.tsx', 'src/components/SettingsView.tsx']) {
      const t = fs.readFileSync(path.resolve(__dirname, '../../', rel), 'utf8')
      expect(t.includes('setEmblemRatio'), `${rel} 仍存在 setEmblemRatio`).toBe(false)
    }
  })

  /** 从 setEmblemMetrics({ ... src: <expr>, ... }) 里抽出实际存入的 src 表达式 */
  const extractStoredSrc = (t: string): string | null => {
    const m = /setEmblemMetrics\(\{[\s\S]{0,400}?\bsrc:\s*([\s\S]*?),\s*\n?\s*ratio:/.exec(t)
    return m ? m[1].replace(/\s+/g, ' ').trim() : null
  }

  it('UniversityHeroCard：onLoad 存入的 src 必须是渲染绑定值本身', () => {
    const expr = extractStoredSrc(hero)
    expect(expr, '未找到 onLoad 里存入的 src 表达式').toBeTruthy()
    // 不得取 DOM 解析后的地址：一旦发生任何 URL 序列化归一化，存储的 src 就会与
    // 比对用的 emblemSrc 不等，配对永远失配 → 永久 contain（与原缺陷现象完全一致）
    expect(expr, `实际存入的是 ${expr}`).not.toMatch(/currentTarget/)
    expect(expr).toBe('today.emblem!.url')
  })

  it('UniversityHeroCard：渲染 src / 比对 src / 派生调用三者同源', () => {
    expect(flat(hero)).toContain("const emblemSrc = today?.emblem?.url ?? ''")
    expect(flat(hero)).toContain('resolveMeasuredRatio(emblemMetrics, emblemSrc)')
    expect(flat(hero)).toContain('src={today.emblem!.url}')
  })

  it('UniversityHeroCard：ratio 只能在 <img onLoad> 里写入（恰好 1 处 setEmblemMetrics）', () => {
    const writes = (hero.match(/setEmblemMetrics\(/g) ?? []).length
    expect(writes, 'UniversityHeroCard 的 setEmblemMetrics 调用数应为 1').toBe(1)
    // 写入点必须紧跟在 onLoad 之后（不允许出现在 useEffect 里）
    const at = hero.indexOf('setEmblemMetrics(')
    const nearestOnLoad = hero.lastIndexOf('onLoad', at)
    const nearestEffect = hero.lastIndexOf('useEffect', at)
    expect(nearestOnLoad, 'UniversityHeroCard 写入点前应能找到 onLoad').toBeGreaterThan(-1)
    expect(nearestOnLoad, 'UniversityHeroCard 写入点不应落在 useEffect 之后').toBeGreaterThan(nearestEffect)
  })

  it('两个组件的 effect 中已不再复位比值（只保留失败态复位）', () => {
    const heroEffect = hero.slice(hero.indexOf('useEffect(() => {'), hero.indexOf('}, [today?.university.id'))
    expect(heroEffect).toContain('setImgFailed(false)')
    expect(heroEffect).toContain('setEmblemFailed(false)')
    expect(heroEffect).not.toContain('EmblemMetrics')
    expect(heroEffect).not.toContain('emblemRatio')
    // SettingsView 侧：旧的 logoPath reset effect 已整个删除（依赖数组不复存在）
    expect(set).not.toContain('}, [theme?.logoPath])')
  })

  it('真实 18 张校徽在「配对派生」语义下仍全部判定正确（端到端串一遍）', () => {
    for (const s of ALL_MEASURED) {
      const src = `themeimg://local?path=${encodeURIComponent(s.id)}`
      const ratio = resolveEmblemRatio(s.w, s.h)
      const metrics = { src, ratio }
      const derived = resolveMeasuredRatio(metrics, src)
      expect(derived, `${s.id} 同源派生应命中`).not.toBeNull()
      expect(emblemFitClass(derived)).toBe(emblemFitClass(ratio))
    }
  })

  it('themeimg:// 地址经 URL 序列化后必须与原始字符串完全一致', () => {
    // 这条是「若将来改成存 DOM 解析地址（img.src / img.currentSrc）」时的体检项。
    // 浏览器取 img.src 返回的是 URL **序列化**结果而非原始属性，一旦对自定义 scheme
    // 发生归一化（补斜杠、大小写折叠等），存储的 src 与比对用的 emblemSrc 就不等，
    // 配对永久失配 → 裁切档退化成 contain。真实地址形态取自 university-state.json。
    const realUrls = [
      'themeimg://local?path=C%3A%5CUsers%5C32573%5CAppData%5CRoaming%5Cstudy-planner%5Cuni-cache%5Cbjtu%5Cemblem-15cb087a.png',
      'themeimg://local?path=C%3A%5CUsers%5C32573%5CAppData%5CRoaming%5Cstudy-planner%5Cuni-cache%5Csjtu%5Cemblem-e858eeaa.png',
      'themeimg://local?path=C%3A%5CUsers%5C32573%5CAppData%5CRoaming%5Cstudy-planner%5Cdata%5Ctheme%5Clogo-1790711266182.png'
    ]
    for (const u of realUrls) {
      expect(new URL(u).href, `themeimg 地址序列化后发生变化：${u}`).toBe(u)
    }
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
