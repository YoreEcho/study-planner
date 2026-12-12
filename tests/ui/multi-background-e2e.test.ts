/**
 * 同校多背景 · 端到端联调（V3.4）
 *
 * 走的是**真实实现**：`electron/photoCarousel.ts#advancePhotoIndex`（IPC `uni:nextBackground` 就是调它）
 * + `electron/universityImage.ts#ensureImage` + `electron/store.ts` 的真实读盘写盘。
 * 测试放在隔离的临时 userData 下（STUDY_PLANNER_TEST_ROOT），**不碰真实 %APPDATA% 图片目录**。
 *
 * 覆盖的完整链路：
 *  1. 铺 3 张（故意跳号 1 / 2 / 10）→ 扫描顺序是数字序而非字典序
 *  2. 连点「刷新背景」→ 依次切换 → 取模回绕
 *  3. 「重启应用」（重新构造 StoreService）→ photoIndex 仍停在原张（磁盘持久化）
 *  4. 多校索引互不串号；只有 1 张的学校切不动（index 恒 0）
 *  5. 一张都没上传的学校 → ensureImage 返回 null（纯色 + 校训回退），绝不联网
 *  6. 磁盘上的脏 photoIndex 被净化，且不拖垮取图
 */
import { setTestRoot } from '../test-root'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University } from '../../src/types'
import { StoreService, defaultUniversityState } from '../../electron/store'
import { advancePhotoIndex, currentPhotoIndex } from '../../electron/photoCarousel'
import { ensureImage, findUserImages } from '../../electron/universityImage'

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('multi-bg-e2e')

const store = new StoreService()
const IMG_DIR = store.getUniImagesDir()
// store 的数据目录是 userData/data/（IMG_DIR 是 userData/uni-images/）
// ⚠️ V4 路径变更：院校状态也按专业分文件，默认专业 0810 的**唯一写入目标**是
// `university-state-0810.json`（legacy `university-state.json` 仅作只读回退，见
// electron/store.ts:443 disciplineAware）。本用例要断言「真的写进了磁盘」，
// 所以必须读那个真正的写入目标，否则读的是上一代遗留文件、断言恒为旧值。
const STATE_FILE = path.join(path.dirname(IMG_DIR), 'data', 'university-state-0810.json')
const BJTU = { id: 'bjtu', name: '北京交通大学' } as University
const TSINGHUA = { id: 'tsinghua', name: '清华大学' } as University
const ZJU = { id: 'zju', name: '浙江大学' } as University

/** 磁盘上预置的图片：bjtu 三张（跳号）、校徽一张；tsinghua 用遗留无序号命名 */
const SEEDED_FILES = [
  'bjtu-photo-1.jpg',
  'bjtu-photo-2.jpg',
  'bjtu-photo-10.jpg',
  'bjtu-emblem.png',
  'tsinghua-photo.jpg'
]

/** 取当前生效背景的文件名（抹掉 themeimg:// 前缀与 mtime 参数） */
async function currentPhotoName(s: StoreService, uni: University): Promise<string | null> {
  const img = await ensureImage(s, uni, 'photo')
  if (!img) return null
  // URL 形如 themeimg://local?path=%5C...%5Cbjtu-photo-10.jpg&t=<mtime>
  // 直接解出 path 参数再取 basename 去扩展名，比正则更稳（路径是百分号编码的）
  try {
    const p = new URL(img.url).searchParams.get('path') ?? ''
    if (p) return path.basename(p, path.extname(p))
  } catch {
    /* 退化到下面的兜底 */
  }
  return img.url
}

beforeAll(() => {
  fs.mkdirSync(IMG_DIR, { recursive: true })
  for (const f of SEEDED_FILES) {
    fs.writeFileSync(path.join(IMG_DIR, f), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  }
  // 从一个干净状态起步，避免上一轮遗留的 photoIndex 干扰断言
  store.writeUniversityState({ ...defaultUniversityState(), photoIndex: {} })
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

describe('E2E · 铺 3 张（跳号）→ 扫描与排序', () => {
  it('按**数字**升序：1 → 2 → 10（不是字典序 1 → 10 → 2）', () => {
    const files = findUserImages(store, 'bjtu', 'photo').map((p) => path.basename(p))
    expect(files).toEqual(['bjtu-photo-1.jpg', 'bjtu-photo-2.jpg', 'bjtu-photo-10.jpg'])
  })

  it('遗留无序号命名 <id>-photo.<ext> 归并为第 1 张（向后兼容）', () => {
    expect(findUserImages(store, 'tsinghua', 'photo').map((p) => path.basename(p))).toEqual([
      'tsinghua-photo.jpg'
    ])
  })
})

describe('E2E · 连点「刷新背景」→ 依次切换并回绕', () => {
  it('初始停在第 1 张；每点一次前进一张，第 4 次回到第 1 张', async () => {
    expect(await currentPhotoName(store, BJTU)).toBe('bjtu-photo-1')

    const seq: { index: number; count: number }[] = []
    const names: (string | null)[] = []
    for (let i = 0; i < 4; i++) {
      seq.push(advancePhotoIndex(store, 'bjtu'))
      names.push(await currentPhotoName(store, BJTU))
    }

    expect(seq).toEqual([
      { index: 1, count: 3 },
      { index: 2, count: 3 },
      { index: 0, count: 3 }, // 回绕
      { index: 1, count: 3 }
    ])
    expect(names).toEqual([
      'bjtu-photo-2',
      'bjtu-photo-10',
      'bjtu-photo-1',
      'bjtu-photo-2'
    ])
  })

  it('切换后 index 落在 [0, count) 内，永不越界', () => {
    for (let i = 0; i < 20; i++) {
      const { index, count } = advancePhotoIndex(store, 'bjtu')
      expect(count).toBe(3)
      expect(index).toBeGreaterThanOrEqual(0)
      expect(index).toBeLessThan(count)
    }
  })
})

describe('E2E · 「重启应用」后仍停在原张（磁盘持久化）', () => {
  it('新 StoreService 读盘后 photoIndex 不变，取图仍是同一张', async () => {
    // 先把 index 停在已知位置：连续推进直到 index === 2（第 10 张文件）
    let guard = 0
    while (currentPhotoIndex(store, 'bjtu') !== 2 && guard++ < 10) {
      advancePhotoIndex(store, 'bjtu')
    }
    expect(currentPhotoIndex(store, 'bjtu')).toBe(2)

    // —— 模拟重启：丢掉内存对象，重新从磁盘构造 ——
    const restarted = new StoreService()
    expect(currentPhotoIndex(restarted, 'bjtu')).toBe(2)
    expect(await currentPhotoName(restarted, BJTU)).toBe('bjtu-photo-10')

    // 直接读 JSON，确认是真的写进了 university-state-0810.json（V4 写入目标）而不是只留在内存
    const onDisk = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as {
      photoIndex?: Record<string, number>
    }
    expect(onDisk.photoIndex?.bjtu).toBe(2)
  })
})

describe('E2E · 多校互不串号 / 单张切不动 / 无图回退', () => {
  it('切 tsinghua 不影响 bjtu 的进度', async () => {
    const before = currentPhotoIndex(store, 'bjtu')

    // tsinghua 只有 1 张 → (0+1)%1 = 0，怎么点都是第 1 张
    expect(advancePhotoIndex(store, 'tsinghua')).toEqual({ index: 0, count: 1 })
    expect(advancePhotoIndex(store, 'tsinghua')).toEqual({ index: 0, count: 1 })
    expect(await currentPhotoName(store, TSINGHUA)).toBe('tsinghua-photo')

    expect(currentPhotoIndex(store, 'bjtu')).toBe(before)
  })

  it('该校一张都没上传 → count=0、index 复位为 0、ensureImage 为 null（不联网兜底）', async () => {
    expect(advancePhotoIndex(store, 'zju')).toEqual({ index: 0, count: 0 })
    expect(await ensureImage(store, ZJU, 'photo')).toBeNull()
    expect(await ensureImage(store, ZJU, 'emblem')).toBeNull()
  })

  it('校徽永远是单张、且来自用户上传（不联网）', async () => {
    const emblem = await ensureImage(store, BJTU, 'emblem')
    expect(emblem).not.toBeNull()
    expect(emblem!.fromUser).toBe(true)
    expect(emblem!.url).toContain('bjtu-emblem.png')
  })
})

describe('E2E · 磁盘脏数据自净（不拖垮取图）', () => {
  it('负数 / 非有限数 / 非数字 / 空键一律剔除，小数取整', () => {
    store.writeUniversityState({
      ...defaultUniversityState(),
      photoIndex: {
        bjtu: -5, // 负数 → 剔除
        tsinghua: 2.9, // 小数 → 取整 2
        zju: Number.NaN, // 非有限数 → 剔除
        bit: '2' as unknown as number, // 字符串 → 剔除
        '': 1 // 空键 → 剔除
      }
    })
    expect(store.readUniversityState().photoIndex).toEqual({ tsinghua: 2 })

    // 被剔除的 bjtu 视作 0 → 下一次推进到第 2 张；不抛错
    expect(advancePhotoIndex(store, 'bjtu')).toEqual({ index: 1, count: 3 })
  })
})
