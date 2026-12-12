/**
 * V3 §T02 N24：轮换确定性 · pin 生效 · pin 到期回落 · 明日院校不受 pin 影响
 */
import { setTestRoot } from '../test-root'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UniversityLibrary } from '../../src/types'
import { StoreService } from '../../electron/store'
import {
  buildTodayUniversity,
  computePinExpiry,
  isPinExpired,
  pickForDate,
  pinUniversity,
  resolvePin,
  rotationPool,
  unpinUniversity
} from '../../electron/universityService'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/universities.json'), 'utf-8')) as UniversityLibrary

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('v3-uni')

const store = new StoreService()

/** 每个用例前重置为用户数据 = 种子库（20 所）+ 空 pin，避免用例间互相污染 */
function reset(): void {
  store.writeUniversities(lib.universities)
  store.writeUniversityState({
    version: 1,
    pin: { universityId: null, duration: null, pinnedOn: null, expiresOn: null },
    photos: [],
    lastPhotoAttemptOn: {},
    photoIndex: {},
    lastLibraryUpdatedAt: null,
    lastQsRefreshedYear: null,
    qsRefreshDue: false
  })
}

/**
 * 与 v3-store.test.ts 同款处理：先把 legacy 库的**完整内容（含 rotation.poolSize=18 元信息）**
 * 铺到「默认专业」的用户库文件上。否则 V4 会直接物化 0810 种子（rotation.poolSize=30），
 * 使 poolSize 断言取决于「上一次运行残留在磁盘上的文件」，干净目录下必然失真。
 */
beforeAll(() => {
  const code = store.readCurrentDisciplineCode()
  fs.writeFileSync(path.join(store.getDataDir(), `universities-${code}.json`), JSON.stringify(lib, null, 2), 'utf-8')
})

beforeEach(() => {
  reset()
})

describe('v3-uni 轮播池与确定性轮换', () => {
  it('轮播池 = inRotation === true 的 18 所（sysu / whu 被排除但仍在库中）', () => {
    const pool = rotationPool(lib.universities)
    expect(pool).toHaveLength(18)
    expect(pool.some((u) => u.id === 'sysu')).toBe(false)
    expect(pool.some((u) => u.id === 'whu')).toBe(false)
    expect(lib.universities.some((u) => u.id === 'sysu')).toBe(true)
  })

  it('同一日期 10 次调用结果完全一致（同一天必同一所）', async () => {
    const ids: string[] = []
    for (let i = 0; i < 10; i++) {
      const t = await buildTodayUniversity(store, '2026-09-30')
      ids.push(t.university.id)
    }
    expect(new Set(ids).size).toBe(1)
  })

  it('轮换结果与 pickForDate 一致，且恒在池内', async () => {
    const pool = rotationPool(lib.universities)
    for (const d of ['2026-09-07', '2026-10-01', '2026-12-25', '2027-03-03']) {
      const t = await buildTodayUniversity(store, d)
      expect(t.university.id).toBe(pickForDate(d, pool)?.id)
      expect(pool.some((u) => u.id === t.university.id)).toBe(true)
      expect(t.rotationIndex).toBeGreaterThanOrEqual(0)
    }
  })

  it('不同日期会落到不同院校（轮换确实在动）', async () => {
    const ids = new Set<string>()
    for (let d = 1; d <= 28; d++) {
      const t = await buildTodayUniversity(store, `2026-09-${String(d).padStart(2, '0')}`)
      ids.add(t.university.id)
    }
    expect(ids.size).toBeGreaterThan(3)
  })

  it('uni:today 必返回完整 TodayUniversity；断网（白名单为空）时 image = null 且不抛错', async () => {
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university).toBeTruthy()
    expect(t.brand.primary).toMatch(/^#[0-9a-f]{6}$/)
    expect(Array.isArray(t.badges)).toBe(true)
    expect(t.poolSize).toBe(18)
    expect(t.image).toBeNull()
    expect(t.emblem).toBeNull()
    expect(typeof t.qsRefreshDue).toBe('boolean')
  })
})

describe('v3-uni 手动指定（pin）', () => {
  it('pin 生效：可用「仅库内」的 sysu（inRotation=false）作为当前院校', async () => {
    pinUniversity(store, 'sysu', '1w', '2026-09-30')
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university.id).toBe('sysu')
    expect(t.isPinned).toBe(true)
    expect(t.pinExpiresOn).toBe('2026-10-07')
    expect(t.rotationIndex).toBe(-1) // 不在轮播池内
    expect(t.badges.map((b) => b.kind)).toEqual(['discipline', 'ruanke', 'qs'])
  })

  it('档位换算：1d / 3d / 1w / 1m / forever', () => {
    expect(computePinExpiry('2026-09-30', '1d')).toBe('2026-10-01')
    expect(computePinExpiry('2026-09-30', '3d')).toBe('2026-10-03')
    expect(computePinExpiry('2026-09-30', '1w')).toBe('2026-10-07')
    expect(computePinExpiry('2026-09-30', '1m')).toBe('2026-10-30')
    expect(computePinExpiry('2026-09-30', 'forever')).toBeNull()
  })

  it('到期判定：expiresOn 当日仍有效，次日起过期', () => {
    const pin = { universityId: 'sysu', duration: '1d' as const, pinnedOn: '2026-09-30', expiresOn: '2026-10-01' }
    expect(isPinExpired(pin, '2026-10-01')).toBe(false)
    expect(isPinExpired(pin, '2026-10-02')).toBe(true)
    expect(isPinExpired({ ...pin, expiresOn: null }, '2027-01-01')).toBe(false) // forever 永不过期
  })

  it('pin 到期后自动回落每日轮换，并清空 pin 写回', async () => {
    store.writeUniversityState({
      ...store.readUniversityState(),
      pin: { universityId: 'sysu', duration: '1d', pinnedOn: '2026-09-01', expiresOn: '2026-09-02' }
    })
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university.id).not.toBe('sysu')
    expect(t.isPinned).toBe(false)
    expect(t.pinExpiresOn).toBeNull()
    // 过期 pin 已被清空写回
    expect(store.readUniversityState().pin.universityId).toBeNull()
  })

  it('pin 指向的院校已不在库中 → 回落轮换', async () => {
    store.writeUniversityState({
      ...store.readUniversityState(),
      pin: { universityId: 'ghost-uni', duration: 'forever', pinnedOn: '2026-09-01', expiresOn: null }
    })
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.isPinned).toBe(false)
    expect(t.university.id).not.toBe('ghost-uni')
  })

  it('unpin 后立即恢复每日轮换', async () => {
    pinUniversity(store, 'zju', 'forever', '2026-09-30')
    expect((await buildTodayUniversity(store, '2026-09-30')).university.id).toBe('zju')
    unpinUniversity(store)
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university.id).toBe(pickForDate('2026-09-30', rotationPool(lib.universities))?.id)
    expect(t.isPinned).toBe(false)
  })

  it('resolvePin 为纯函数：过期返回空 pin，未过期原样返回', () => {
    const state = store.readUniversityState()
    const expired = { ...state, pin: { universityId: 'zju', duration: '1d' as const, pinnedOn: '2026-09-01', expiresOn: '2026-09-02' } }
    expect(resolvePin(expired, '2026-09-30').universityId).toBeNull()
    const alive = { ...state, pin: { universityId: 'zju', duration: '1w' as const, pinnedOn: '2026-09-29', expiresOn: '2026-10-06' } }
    expect(resolvePin(alive, '2026-09-30').universityId).toBe('zju')
  })

  it('pin 不存在的院校 id 时抛中文错误', () => {
    expect(() => pinUniversity(store, 'not-exist', '1w', '2026-09-30')).toThrow(/院校不存在/)
  })
})

describe('v3-uni 明日院校', () => {
  it('明日院校 = 按明日日期哈希轮换，不受 pin 影响', async () => {
    const pool = rotationPool(lib.universities)
    pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university.id).toBe('sysu')
    expect(t.next?.id).toBe(pickForDate('2026-10-01', pool)?.id)
    expect(t.next?.id).not.toBe('sysu')
    expect(t.nextBrand?.primary).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('pin 与否不改变明日院校结果', async () => {
    const pinned = await (async () => {
      pinUniversity(store, 'sysu', 'forever', '2026-09-30')
      return await buildTodayUniversity(store, '2026-09-30')
    })()
    unpinUniversity(store)
    const rotated = await buildTodayUniversity(store, '2026-09-30')
    expect(pinned.next?.id).toBe(rotated.next?.id)
  })
})

describe('v3-uni 异常兜底', () => {
  it('写入空院校库视为脏数据 → 回退种子，buildTodayUniversity 仍可出结果', async () => {
    store.writeUniversities([])
    expect(store.readUniversities().length).toBeGreaterThan(0)
    const t = await buildTodayUniversity(store, '2026-09-30')
    expect(t.university).toBeTruthy()
  })

  it('日期非法时自动用今天，不抛错', async () => {
    const t = await buildTodayUniversity(store, 'not-a-date')
    expect(t.university).toBeTruthy()
    expect(t.badges.length).toBeGreaterThan(0)
  })
})
