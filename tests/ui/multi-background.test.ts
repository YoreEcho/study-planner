/**
 * 同校多背景（V3.4）：命名扫描 + photoIndex 轮换 + 仅上传不联网
 *
 * 覆盖：
 *  1. 纯函数：pickUserPhoto（越界回绕）/ normalizePhotoIndex（脏数据）/ matchUserImageNumber（序号提取）
 *  2. findUserImages：按**数字**升序（1 < 2 < 10，而非字典序 1 < 10 < 2），噪声文件被排除
 *  3. ensureImage：按 photoIndex 取第 N 张、越界回绕、无自定义图 → null（绝不联网）
 *  4. scanUserImages：校徽单张 + 背景多张，供设置页显示张数
 */
import { setTestRoot } from '../test-root'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University } from '../../src/types'
import {
  matchUserImageNumber,
  normalizePhotoIndex,
  pickUserPhoto
} from '../../src/lib/photoIndex'
import { StoreService, defaultUniversityState } from '../../electron/store'
import { ensureImage, findUserImage, findUserImages, scanUserImages } from '../../electron/universityImage'

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('multi-bg')

const store = new StoreService()
const IMG_DIR = store.getUniImagesDir()
const BJTU = { id: 'bjtu', name: '北京交通大学' } as University
const TSINGHUA = { id: 'tsinghua', name: '清华大学' } as University
const ZJU = { id: 'zju', name: '浙江大学' } as University

/** 磁盘上预置的自定义图片（多背景 + 噪声） */
const SEEDED_FILES = [
  'bjtu-photo-1.jpg',
  'bjtu-photo-2.jpg',
  'bjtu-photo-10.jpg',
  'bjtu-emblem.png',
  // —— 噪声：均不应被识别为 bjtu 的背景 ——
  'bjtu-photo-1-copy.jpg', // 后缀不干净
  'bjtu-photoX.jpg', // 非「前缀」也非「前缀-数字」
  'bjtu-photo-3.txt', // 非图片扩展名
  'tsinghua-photo-1.jpg' // 别校，不算 bjtu
]

beforeAll(() => {
  fs.mkdirSync(IMG_DIR, { recursive: true })
  for (const f of SEEDED_FILES) {
    fs.writeFileSync(path.join(IMG_DIR, f), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  }
})

afterAll(() => {
  for (const f of SEEDED_FILES) {
    try {
      fs.rmSync(path.join(IMG_DIR, f), { force: true })
    } catch {
      /* 清理失败不影响测试结论 */
    }
  }
})

describe('纯函数 · pickUserPhoto（越界回绕）', () => {
  it('正常范围内按索引取值', () => {
    expect(pickUserPhoto(['a', 'b', 'c'], 0)).toBe('a')
    expect(pickUserPhoto(['a', 'b', 'c'], 2)).toBe('c')
  })

  it('越界一律回绕：正数越界 / 负数 / 恰好等于长度', () => {
    const imgs = ['a', 'b', 'c']
    expect(pickUserPhoto(imgs, 3)).toBe('a') // 3 % 3 = 0
    expect(pickUserPhoto(imgs, 4)).toBe('b') // 4 % 3 = 1
    expect(pickUserPhoto(imgs, -1)).toBe('c') // -1 → 2
    expect(pickUserPhoto(imgs, -3)).toBe('a') // -3 → 0
  })

  it('空数组 / 非数组 / 非法索引一律安全返回 null 或首元素', () => {
    expect(pickUserPhoto([], 0)).toBeNull()
    expect(pickUserPhoto([], 5)).toBeNull()
    // 索引非有限数 → 视作 0
    expect(pickUserPhoto(['a', 'b'], Number.NaN)).toBe('a')
    expect(pickUserPhoto(['a', 'b'], Number.POSITIVE_INFINITY)).toBe('a')
  })
})

describe('纯函数 · normalizePhotoIndex（脏数据兜底）', () => {
  it('非对象 / 数组 / null → 空对象', () => {
    expect(normalizePhotoIndex(null)).toEqual({})
    expect(normalizePhotoIndex('x')).toEqual({})
    expect(normalizePhotoIndex([1, 2])).toEqual({})
  })

  it('只保留「键非空字符串 + 值非负有限整数」的条目', () => {
    const raw = {
      bjtu: 1,
      tsinghua: 2.7, // 小数 → 取整 2
      zju: -1, // 负数 → 剔除
      seu: Number.NaN, // 非有限数 → 剔除
      bit: '2', // 字符串 → 剔除
      nudt: 0 // 0 合法保留
    }
    expect(normalizePhotoIndex(raw)).toEqual({ bjtu: 1, tsinghua: 2, nudt: 0 })
  })
})

describe('纯函数 · matchUserImageNumber（文件名序号提取）', () => {
  it('无序号视为第 0 张；带序号取数字', () => {
    expect(matchUserImageNumber('bjtu-photo', 'bjtu', 'photo')).toBe(0)
    expect(matchUserImageNumber('bjtu-photo-1', 'bjtu', 'photo')).toBe(1)
    expect(matchUserImageNumber('bjtu-photo-10', 'bjtu', 'photo')).toBe(10)
  })

  it('校徽同规则；非该校该类 / 脏后缀 → null', () => {
    expect(matchUserImageNumber('bjtu-emblem', 'bjtu', 'emblem')).toBe(0)
    expect(matchUserImageNumber('tsinghua-photo-1', 'bjtu', 'photo')).toBeNull()
    expect(matchUserImageNumber('bjtu-photo-1-copy', 'bjtu', 'photo')).toBeNull()
    expect(matchUserImageNumber('bjtu-photoX', 'bjtu', 'photo')).toBeNull()
  })
})

describe('findUserImages · 磁盘扫描（数字升序 + 噪声排除）', () => {
  it('多背景按**数字**升序返回：1 → 2 → 10（不是字典序 1 → 10 → 2）', () => {
    const files = findUserImages(store, 'bjtu', 'photo').map((p) => path.basename(p))
    expect(files).toEqual(['bjtu-photo-1.jpg', 'bjtu-photo-2.jpg', 'bjtu-photo-10.jpg'])
  })

  it('噪声文件（-copy / X 后缀 / 非图片扩展名 / 别校）均被排除', () => {
    const files = findUserImages(store, 'bjtu', 'photo').map((p) => path.basename(p))
    expect(files).not.toContain('bjtu-photo-1-copy.jpg')
    expect(files).not.toContain('bjtu-photoX.jpg')
    expect(files).not.toContain('bjtu-photo-3.txt')
    expect(files).not.toContain('tsinghua-photo-1.jpg')
  })

  it('校徽为单张；findUserImage 返回其绝对路径', () => {
    expect(findUserImages(store, 'bjtu', 'emblem').map((p) => path.basename(p))).toEqual(['bjtu-emblem.png'])
    expect(path.basename(findUserImage(store, 'bjtu', 'emblem') ?? '')).toBe('bjtu-emblem.png')
  })

  it('该校无任何自定义背景 → 空数组（绝不联网兜底）', () => {
    expect(findUserImages(store, 'zju', 'photo')).toEqual([])
  })
})

describe('ensureImage · 按 photoIndex 取第 N 张（越界回绕）', () => {
  const writeIndex = (idx: number): void => {
    store.writeUniversityState({ ...defaultUniversityState(), photoIndex: { bjtu: idx } })
  }

  it('photoIndex=0 → 第 1 张；=1 → 第 2 张；=2 → 第 10 张文件（数字序第 3 张）', async () => {
    writeIndex(0)
    expect(await ensureImage(store, BJTU, 'photo')).toMatchObject({ fromUser: true })
    expect((await ensureImage(store, BJTU, 'photo'))!.url).toContain('bjtu-photo-1.jpg')

    writeIndex(1)
    expect((await ensureImage(store, BJTU, 'photo'))!.url).toContain('bjtu-photo-2.jpg')

    writeIndex(2)
    expect((await ensureImage(store, BJTU, 'photo'))!.url).toContain('bjtu-photo-10.jpg')
  })

  it('photoIndex 越界（>=总数 或 负数）→ 回绕，绝不越界取 undefined', async () => {
    writeIndex(3) // 3 % 3 = 0
    expect((await ensureImage(store, BJTU, 'photo'))!.url).toContain('bjtu-photo-1.jpg')
    writeIndex(7) // 7 % 3 = 1
    expect((await ensureImage(store, BJTU, 'photo'))!.url).toContain('bjtu-photo-2.jpg')
  })

  it('该校无任何自定义图 → null（仅上传，不联网下载兜底）', async () => {
    // zju 在 uni-images 下没有任何文件 → photo / emblem 均应为 null
    expect(await ensureImage(store, ZJU, 'photo')).toBeNull()
    expect(await ensureImage(store, ZJU, 'emblem')).toBeNull()
  })

  it('别校的同名类图片不会串校：tsinghua 只取 tsinghua-photo-*', async () => {
    const img = await ensureImage(store, TSINGHUA, 'photo')
    expect(img).not.toBeNull()
    expect(img!.url).toContain('tsinghua-photo-1.jpg')
    expect(img!.url).not.toContain('bjtu-')
  })

  it('校徽取单张且来自用户上传', async () => {
    const emblem = await ensureImage(store, BJTU, 'emblem')
    expect(emblem).not.toBeNull()
    expect(emblem!.fromUser).toBe(true)
    expect(emblem!.url).toContain('bjtu-emblem.png')
  })
})

describe('scanUserImages · 设置页院校图标与删除确认框数据源', () => {
  it('返回校徽文件名/可加载 URL + 背景文件名数组（按序号升序）', () => {
    const scanned = scanUserImages(store, ['bjtu', 'tsinghua', 'zju'])
    expect(scanned['bjtu']).toEqual({
      emblem: 'bjtu-emblem.png',
      emblemUrl: expect.stringContaining('bjtu-emblem.png'),
      photos: ['bjtu-photo-1.jpg', 'bjtu-photo-2.jpg', 'bjtu-photo-10.jpg']
    })
    expect(scanned['bjtu']!.emblemUrl).toMatch(/^themeimg:\/\/local\?path=/)
    expect(scanned['tsinghua']).toEqual({
      emblem: null,
      emblemUrl: null,
      photos: ['tsinghua-photo-1.jpg']
    })
    expect(scanned['zju']).toEqual({ emblem: null, emblemUrl: null, photos: [] })
  })
})
