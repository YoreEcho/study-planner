/**
 * V2 增量测试：favorites.json 格言收藏存储层（F22）
 * 覆盖：追加/幂等、取消/幂等、持久化（跨 StoreService 实例）、原子写（无 .tmp 残留）、
 *       损坏 JSON 恢复、非法条目过滤
 */
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { StoreService } from '../../electron/store'

const DATA_DIR = path.join(app.getPath('userData'), 'data')
const FAV_PATH = path.join(DATA_DIR, 'favorites.json')

function cleanFavorites(): void {
  fs.rmSync(FAV_PATH, { force: true })
  fs.rmSync(`${FAV_PATH}.tmp`, { force: true })
}

let store: StoreService

beforeEach(() => {
  cleanFavorites()
  store = new StoreService()
})

describe('V2-favorites 追加与取消（幂等）', () => {
  it('addFavorite 写入 {quoteId, createdAt} 并可读回', () => {
    store.addFavorite(5)
    const favorites = store.readFavorites()
    expect(favorites).toHaveLength(1)
    expect(favorites[0].quoteId).toBe(5)
    expect(typeof favorites[0].createdAt).toBe('string')
    expect(favorites[0].createdAt.length).toBeGreaterThan(0)
  })

  it('重复 add 同一条幂等（不产生重复记录）', () => {
    store.addFavorite(5)
    store.addFavorite(5)
    store.addFavorite(5)
    expect(store.readFavorites()).toHaveLength(1)
  })

  it('removeFavorite 移除；重复 remove 幂等', () => {
    store.addFavorite(5)
    store.addFavorite(9)
    store.removeFavorite(5)
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([9])
    store.removeFavorite(5)
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([9])
  })
})

describe('V2-favorites 持久化与原子写', () => {
  it('跨 StoreService 实例持久化（重启后仍在）', () => {
    store.addFavorite(7)
    const store2 = new StoreService()
    expect(store2.readFavorites().map((f) => f.quoteId)).toEqual([7])
  })

  it('原子写：写入后无 .tmp 残留', () => {
    store.addFavorite(3)
    expect(fs.existsSync(FAV_PATH)).toBe(true)
    expect(fs.existsSync(`${FAV_PATH}.tmp`)).toBe(false)
  })

  it('favorites.json 文件结构：version=1 + favorites 数组', () => {
    store.addFavorite(3)
    const parsed = JSON.parse(fs.readFileSync(FAV_PATH, 'utf-8')) as { version: number; favorites: unknown[] }
    expect(parsed.version).toBe(1)
    expect(Array.isArray(parsed.favorites)).toBe(true)
  })
})

describe('V2-favorites 损坏与非法数据兜底', () => {
  it('损坏 JSON → readFavorites 返回 [] 不抛异常', () => {
    fs.writeFileSync(FAV_PATH, '{broken json!!!', 'utf-8')
    expect(() => store.readFavorites()).not.toThrow()
    expect(store.readFavorites()).toEqual([])
  })

  it('quoteId 非数值的条目被过滤', () => {
    fs.writeFileSync(FAV_PATH, JSON.stringify({ version: 1, favorites: [{ quoteId: 'x' }, { quoteId: 3 }] }), 'utf-8')
    expect(store.readFavorites().map((f) => f.quoteId)).toEqual([3])
  })
})
