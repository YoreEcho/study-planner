/**
 * QA V2 补充测试：收藏存储层（F22）
 * 与工程师 tests/v2-favorites.test.ts 互补：幂等交错操作终态、add 顺序语义、
 * 原子写文件细节（2 空格缩进规范化）、no-op 不改写文件（字节级）、createdAt ISO 合法性、
 * writeFavorites 直写 roundtrip。
 * 说明：ipc 层 quoteId 正整数校验由 qa-v2-ipc.test.ts 静态一致性用例覆盖（store 层不做数值校验，属架构约定）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { StoreService } from '../../electron/store'

/**
 * 隔离数据目录：工程师 v2-favorites.test.ts 与本文件在 vitest 多 worker 下并行运行，
 * 若共用同一 favorites.json 会产生 Windows rename EPERM 竞态 → 本文件改用独立 userData。
 */
const QA_USER_DATA = path.join(os.tmpdir(), 'study-planner-qa-v2-favorites')
vi.spyOn(app, 'getPath').mockImplementation((name: string): string => {
  if (name === 'userData') return QA_USER_DATA
  return path.join(os.tmpdir(), 'study-planner-qa-v2')
})

const FAV_PATH = path.join(QA_USER_DATA, 'data', 'favorites.json')

let store: StoreService

beforeEach(() => {
  // 安全删除约束：不执行任何删除操作，用覆盖写将收藏复位为空
  store = new StoreService()
  store.writeFavorites([])
})

describe('QA-V2-favorites 幂等交错操作', () => {
  it('add→add→remove(不存在)→remove→remove 交错后终态正确且无重复', () => {
    store.addFavorite(5)
    store.addFavorite(5)
    store.removeFavorite(4) // 不存在 → 幂等 no-op
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([5])
    store.removeFavorite(5)
    store.removeFavorite(5) // 已移除 → 幂等 no-op
    expect(store.readFavorites()).toEqual([])
  })

  it('add 顺序保持（push 追加语义，不排序不去重乱序）', () => {
    store.addFavorite(3)
    store.addFavorite(1)
    store.addFavorite(2)
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([3, 1, 2])
  })

  it('边界 quoteId：库首 1 与库末 306 均可收藏', () => {
    store.addFavorite(306)
    store.addFavorite(1)
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([306, 1])
  })
})

describe('QA-V2-favorites 原子写与文件细节', () => {
  it('写入为 2 空格缩进 JSON，且无 .tmp 残留；内容与 JSON.stringify(…, null, 2) 规范化输出一致', () => {
    store.addFavorite(9)
    const raw = fs.readFileSync(FAV_PATH, 'utf-8')
    expect(raw).toContain('\n  "version": 1')
    expect(raw).toContain('\n      "quoteId": 9')
    expect(fs.existsSync(`${FAV_PATH}.tmp`)).toBe(false)
    const parsed = JSON.parse(raw) as unknown
    expect(raw).toBe(JSON.stringify(parsed, null, 2))
  })

  it('no-op remove 不重写文件（内容字节级不变）', () => {
    store.addFavorite(9)
    const before = fs.readFileSync(FAV_PATH, 'utf-8')
    const ret = store.removeFavorite(42)
    const after = fs.readFileSync(FAV_PATH, 'utf-8')
    expect(after).toBe(before)
    expect(ret.map((f) => f.quoteId)).toEqual([9])
  })

  it('createdAt 为可解析的 ISO 8601 时间戳', () => {
    store.addFavorite(11)
    const rec = store.readFavorites()[0]!
    expect(Number.isNaN(Date.parse(rec.createdAt))).toBe(false)
    expect(rec.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
  })

  it('writeFavorites 直写多条 → 新实例读回一致（持久化 roundtrip）', () => {
    store.writeFavorites([
      { quoteId: 2, createdAt: '2026-01-01T00:00:00.000Z' },
      { quoteId: 8, createdAt: '2026-01-02T00:00:00.000Z' }
    ])
    const store2 = new StoreService()
    expect(store2.readFavorites().map((f) => f.quoteId)).toEqual([2, 8])
  })
})
