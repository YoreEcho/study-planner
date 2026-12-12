/**
 * tesseract.js v7 迁移配套测试：blocks 树 → 词元展平
 * 背景：v6 起移除 data.words，改为「只回 blocks 数组，层级由用户展开」；
 *       表格重建（ocrGrid.rebuildTimetableGrid）依赖 word 级 bbox，故由 flattenBlockWords 承接。
 * 覆盖：空文本丢弃、缺失 bbox 丢弃、跨 block 顺序保持、blocks 为空/缺失/层级残缺时降级为空数组。
 * 说明：真实 OCR 端到端仍不进单测（与 v2-imageParser.test.ts 同一约定）。
 */
import { describe, expect, it } from 'vitest'
import { flattenBlockWords } from '../../electron/parser/imageParser'

type PageArg = Parameters<typeof flattenBlockWords>[0]

/** 造 page：测试要喂「不合法」的树（bbox 缺失等），故显式走一次断言 */
const page = (blocks: unknown): PageArg => ({ blocks } as unknown as PageArg)

describe('flattenBlockWords（v7 blocks 树 → 词元）', () => {
  it('按 block→paragraph→line→words 顺序展平，保留 bbox 与 confidence', () => {
    const p = page([
      {
        paragraphs: [
          { lines: [{ words: [{ text: '周一', bbox: { x0: 1, y0: 2, x1: 3, y1: 4 }, confidence: 90 }] }] }
        ]
      },
      {
        paragraphs: [
          { lines: [{ words: [{ text: 'A', bbox: { x0: 7, y0: 8, x1: 9, y1: 9 }, confidence: 70 }] }] }
        ]
      }
    ])
    expect(flattenBlockWords(p)).toEqual([
      { text: '周一', bbox: { x0: 1, y0: 2, x1: 3, y1: 4 }, confidence: 90 },
      { text: 'A', bbox: { x0: 7, y0: 8, x1: 9, y1: 9 }, confidence: 70 }
    ])
  })

  it('丢弃空白词元与缺失 bbox 的词元（与 v5 过滤口径一致）', () => {
    const p = page([
      {
        paragraphs: [
          {
            lines: [
              {
                words: [
                  { text: '   ', bbox: { x0: 5, y0: 2, x1: 6, y1: 4 }, confidence: 10 },
                  { text: '高数', bbox: null, confidence: 80 },
                  { text: '有效', bbox: { x0: 11, y0: 12, x1: 13, y1: 14 }, confidence: 88 }
                ]
              }
            ]
          }
        ]
      }
    ])
    expect(flattenBlockWords(p)).toEqual([
      { text: '有效', bbox: { x0: 11, y0: 12, x1: 13, y1: 14 }, confidence: 88 }
    ])
  })

  it('blocks 为 null / 缺失 → 空数组（调用方降级为纯文本行）', () => {
    expect(flattenBlockWords({ blocks: null })).toEqual([])
    expect(flattenBlockWords({})).toEqual([])
  })

  it('层级缺失（空 block / 空 paragraphs / 空 lines）不抛错', () => {
    expect(flattenBlockWords(page([{}, { paragraphs: [] }, { paragraphs: [{ lines: [] }] }]))).toEqual([])
  })
})
