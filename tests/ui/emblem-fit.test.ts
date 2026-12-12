/**
 * V3.2 · 横版校徽自适应裁切（src/lib/emblemFit.ts）纯函数契约
 *
 * 背景：18 张入库校徽里 13 张是「左圆徽 + 右校名」的横版组合标识，contain 塞进
 * 82px（内容盒 74px，V3.3 由 62px 提升）圆形底盘后圆徽被压成小横条；本测试固化「按真实宽高比
 * 分流 cover-left / cover-top / contain」三档的阈值与脏数据兜底行为。
 * 素材的真实像素快照由 QA 独立测量并固化在 tests/qa/qa-v32-emblem-dims.test.ts，
 * 本文件只锁定阈值语义、脏数据兜底与「src 配对派生」契约。
 *
 * 硬约束 C3：宽高比属渲染层派生值，本文件同时确认这些函数**不写回任何数据**
 * （无 IPC / 无 fs 副作用，纯输入输出）。
 */
import { describe, expect, it } from 'vitest'
import {
  EMBLEM_FIT_CLASS,
  EMBLEM_TALL_RATIO,
  EMBLEM_WIDE_RATIO,
  emblemFitClass,
  emblemFitClassOf,
  resolveEmblemFitMode,
  resolveEmblemRatio,
  resolveMeasuredRatio
} from '../../src/lib/emblemFit'

/** 实测收录：横版组合标识（左圆徽 + 右校名） */
const WIDE_SAMPLES: { id: string; w: number; h: number }[] = [
  { id: 'ustc', w: 470, h: 90 }, // ≈ 5.22
  { id: 'hit', w: 2914, h: 678 }, // ≈ 4.30
  { id: 'njupt', w: 362, h: 93 }, // ≈ 3.89
  { id: 'sysu', w: 500, h: 144 }, // ≈ 3.47
  { id: 'seu', w: 273, h: 88 } // ≈ 3.10
]

/** 实测收录：近正方形徽章（contain 恰好完整可见） */
const SQUARE_SAMPLES: { id: string; w: number; h: number }[] = [
  { id: 'bit', w: 288, h: 288 }, // 1.00
  { id: 'pku', w: 360, h: 360 }, // 1.00
  { id: 'ucas', w: 256, h: 270 } // ≈ 0.95
]

describe('resolveEmblemRatio · 真实宽高比', () => {
  it('按 naturalWidth / naturalHeight 计算比值', () => {
    expect(resolveEmblemRatio(470, 90)).toBeCloseTo(5.2222, 4)
    expect(resolveEmblemRatio(288, 288)).toBe(1)
    expect(resolveEmblemRatio(256, 270)).toBeCloseTo(0.9481, 4)
  })

  it('高为 0 时不除零、回落到 1（contain 安全档）', () => {
    expect(resolveEmblemRatio(640, 0)).toBe(1)
    expect(resolveEmblemRatio(0, 480)).toBe(1)
    expect(resolveEmblemRatio(0, 0)).toBe(1)
  })

  it('脏数据（undefined / NaN / Infinity / 负数）一律回落到 1', () => {
    expect(resolveEmblemRatio(undefined, undefined)).toBe(1)
    expect(resolveEmblemRatio(Number.NaN, 100)).toBe(1)
    expect(resolveEmblemRatio(100, Number.NaN)).toBe(1)
    expect(resolveEmblemRatio(Number.POSITIVE_INFINITY, 100)).toBe(1)
    expect(resolveEmblemRatio(-10, 20)).toBe(1)
    expect(resolveEmblemRatio(20, -10)).toBe(1)
  })
})

describe('resolveEmblemFitMode · 三档分流', () => {
  it(`ratio > ${EMBLEM_WIDE_RATIO} → wide（cover + 左对齐）`, () => {
    expect(resolveEmblemFitMode(5.22)).toBe('wide')
    expect(resolveEmblemFitMode(3.1)).toBe('wide')
    expect(resolveEmblemFitMode(1.61)).toBe('wide')
  })

  it(`ratio < ${EMBLEM_TALL_RATIO} → tall（cover + 顶对齐）`, () => {
    expect(resolveEmblemFitMode(0.5)).toBe('tall')
    expect(resolveEmblemFitMode(0.2)).toBe('tall')
    expect(resolveEmblemFitMode(0.69)).toBe('tall')
  })

  it('中间区间 → contain（全图完整可见）', () => {
    expect(resolveEmblemFitMode(1)).toBe('contain')
    expect(resolveEmblemFitMode(0.95)).toBe('contain')
    expect(resolveEmblemFitMode(1.2)).toBe('contain')
  })

  it('阈值本身取严格比较：恰好落在 1.6 / 0.7 仍为 contain', () => {
    expect(resolveEmblemFitMode(EMBLEM_WIDE_RATIO)).toBe('contain')
    expect(resolveEmblemFitMode(EMBLEM_TALL_RATIO)).toBe('contain')
  })

  it('未测得（null）/ 非法值 → contain（首帧不闪崩）', () => {
    expect(resolveEmblemFitMode(null)).toBe('contain')
    expect(resolveEmblemFitMode(Number.NaN)).toBe('contain')
    expect(resolveEmblemFitMode(0)).toBe('contain')
    expect(resolveEmblemFitMode(-3)).toBe('contain')
  })
})

describe('emblemFitClass · 类名产出', () => {
  it('wide → emblem-fit-left / tall → emblem-fit-top / contain → 空串', () => {
    expect(emblemFitClass(5.22)).toBe('emblem-fit-left')
    expect(emblemFitClass(0.4)).toBe('emblem-fit-top')
    expect(emblemFitClass(1)).toBe('')
    expect(emblemFitClass(null)).toBe('')
  })

  it('EMBLEM_FIT_CLASS 映射与模式名一一对应', () => {
    expect(EMBLEM_FIT_CLASS.wide).toBe('emblem-fit-left')
    expect(EMBLEM_FIT_CLASS.tall).toBe('emblem-fit-top')
    expect(EMBLEM_FIT_CLASS.contain).toBe('')
  })

  it('onLoad 一步消费：元素对象 → 类名，null 元素返回空串', () => {
    expect(emblemFitClassOf({ naturalWidth: 470, naturalHeight: 90 })).toBe('emblem-fit-left')
    expect(emblemFitClassOf({ naturalWidth: 256, naturalHeight: 270 })).toBe('')
    expect(emblemFitClassOf({ naturalWidth: 0, naturalHeight: 0 })).toBe('')
    expect(emblemFitClassOf(null)).toBe('')
  })
})

describe('真实入库校徽回归（团队实测尺寸）', () => {
  for (const s of WIDE_SAMPLES) {
    it(`${s.id} ${s.w}×${s.h} 判定为横版 → .emblem-fit-left`, () => {
      const ratio = resolveEmblemRatio(s.w, s.h)
      expect(ratio).toBeGreaterThan(EMBLEM_WIDE_RATIO)
      expect(emblemFitClass(ratio)).toBe('emblem-fit-left')
    })
  }

  for (const s of SQUARE_SAMPLES) {
    it(`${s.id} ${s.w}×${s.h} 判定为近正方形 → 保持 contain`, () => {
      const ratio = resolveEmblemRatio(s.w, s.h)
      expect(ratio).toBeGreaterThanOrEqual(EMBLEM_TALL_RATIO)
      expect(ratio).toBeLessThanOrEqual(EMBLEM_WIDE_RATIO)
      expect(emblemFitClass(ratio)).toBe('')
    })
  }

  it('极端超宽图仍走 left 档（纯阈值语义，不代表裁切几何假设仍成立）', () => {
    // 注：20000×100 这类合成比例只用来验证「> 1.6 → left」的分流不越界；
    // 它可见宽度仅 1/ratio = 0.5%，「左起 h×h 即圆徽区块」的假设在此已不成立。
    // 真实素材的适用边界（可见宽度占比 ≥ 15%）由 tests/qa/qa-v32-emblem-dims.test.ts 护栏。
    expect(emblemFitClass(resolveEmblemRatio(2914, 678))).toBe('emblem-fit-left')
    expect(emblemFitClass(resolveEmblemRatio(20000, 100))).toBe('emblem-fit-left')
  })
})

describe('resolveMeasuredRatio · src 配对派生（消除 reset 与 onLoad 竞态）', () => {
  const metrics = { src: 'file:///a/ustc-emblem.png', ratio: 5.2222 }

  it('src 一致 → 采用已测得比值（缓存命中、onLoad 早于 effect 也不会丢）', () => {
    expect(resolveMeasuredRatio(metrics, 'file:///a/ustc-emblem.png')).toBeCloseTo(5.2222, 4)
    expect(emblemFitClass(resolveMeasuredRatio(metrics, 'file:///a/ustc-emblem.png'))).toBe('emblem-fit-left')
  })

  it('src 不一致（换院校 / 换图）→ null → contain，等新图 onLoad', () => {
    expect(resolveMeasuredRatio(metrics, 'file:///a/seu-emblem.png')).toBeNull()
    expect(emblemFitClass(resolveMeasuredRatio(metrics, 'file:///a/seu-emblem.png'))).toBe('')
  })

  it('从未测得（null）或当前无 src → null', () => {
    expect(resolveMeasuredRatio(null, 'file:///a/ustc-emblem.png')).toBeNull()
    expect(resolveMeasuredRatio(metrics, '')).toBeNull()
  })

  it('配对里的脏比值（0 / NaN / 负数）回落到 1（contain），不产出 NaN 档位', () => {
    expect(resolveMeasuredRatio({ src: 'x', ratio: 0 }, 'x')).toBe(1)
    expect(resolveMeasuredRatio({ src: 'x', ratio: Number.NaN }, 'x')).toBe(1)
    expect(resolveMeasuredRatio({ src: 'x', ratio: -2 }, 'x')).toBe(1)
    expect(emblemFitClass(resolveMeasuredRatio({ src: 'x', ratio: Number.NaN }, 'x'))).toBe('')
  })
})
