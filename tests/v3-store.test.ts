/**
 * V3 §T02 N26：三个新 JSON（universities / university-state / term）的读写与脏数据兜底
 * 硬约束 C1 落点：所有新配置一律走独立 JSON，绝不进 settings.json
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UniversityLibrary } from '../src/types'
import {
  DEFAULT_TERM,
  EMPTY_PIN,
  StoreService,
  defaultUniversityState,
  normalizeTerm,
  normalizeUniversityState
} from '../electron/store'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = JSON.parse(fs.readFileSync(path.resolve(here, '../public/universities.json'), 'utf-8')) as UniversityLibrary

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-v3-store'

const store = new StoreService()

describe('v3-store universities.json', () => {
  it('写入后读回，20 所往返一致', () => {
    store.writeUniversities(lib.universities)
    const list = store.readUniversities()
    expect(list).toHaveLength(20)
    expect(list.map((u) => u.id)).toEqual(lib.universities.map((u) => u.id))
  })

  it('保留 displayRules / rotation 等元信息（供徽章阈值与池规模读取）', () => {
    store.writeUniversities(lib.universities)
    const l = store.readUniversityLibrary()
    expect(l.displayRules?.qsBadgeThreshold).toBe(300)
    expect(l.rotation?.poolSize).toBe(18)
    expect(l.universities).toHaveLength(20)
  })

  it('脏数据（非数组 / 结构非法条目）→ 回退种子且不抛错', () => {
    const p = path.join(store.getDataDir(), 'universities.json')
    fs.writeFileSync(p, '{ this is not json', 'utf-8')
    expect(store.readUniversities().length).toBeGreaterThan(0)

    fs.writeFileSync(p, JSON.stringify({ universities: [{ bad: 1 }, null, 'x'] }), 'utf-8')
    const list2 = store.readUniversities()
    expect(Array.isArray(list2)).toBe(true)
    expect(list2.length).toBeGreaterThan(0)
    for (const u of list2) {
      expect(typeof u.id).toBe('string')
      expect(typeof u.name).toBe('string')
    }
  })

  it('文件缺失 → 自动写入种子（首次启动场景）', () => {
    const p = path.join(store.getDataDir(), 'universities.json')
    if (fs.existsSync(p)) fs.rmSync(p)
    const list = store.readUniversities()
    expect(list.length).toBeGreaterThan(0)
    expect(fs.existsSync(p)).toBe(true)
  })
})

describe('v3-store university-state.json', () => {
  it('默认状态：空 pin、无图片缓存、未标记过期', () => {
    expect(defaultUniversityState()).toEqual({
      version: 1,
      pin: { ...EMPTY_PIN },
      photos: [],
      lastPhotoAttemptOn: {},
      lastLibraryUpdatedAt: null,
      lastQsRefreshedYear: null,
      qsRefreshDue: false
    })
  })

  it('pin 持久化往返', () => {
    const pin = { universityId: 'zju', duration: '1w' as const, pinnedOn: '2026-09-30', expiresOn: '2026-10-07' }
    store.writeUniversityState({ ...defaultUniversityState(), pin })
    expect(store.readUniversityState().pin).toEqual(pin)
  })

  it('脏数据逐字段兜底（版本非法 / 档位非法 / 日期格式非法）', () => {
    const s = normalizeUniversityState({
      version: 'x',
      pin: { universityId: 123, duration: '9y', pinnedOn: '2026/09/30', expiresOn: null },
      photos: [{ universityId: 'zju' }, null],
      lastPhotoAttemptOn: { zju: '2026-09-30', bad: 'not-a-date' },
      lastQsRefreshedYear: 'y',
      qsRefreshDue: 'yes'
    })
    expect(s.version).toBe(1)
    expect(s.pin).toEqual({ universityId: null, duration: null, pinnedOn: null, expiresOn: null })
    expect(s.photos).toHaveLength(0)
    expect(s.lastPhotoAttemptOn).toEqual({ zju: '2026-09-30' })
    expect(s.lastQsRefreshedYear).toBeNull()
    expect(s.qsRefreshDue).toBe(false)
  })

  it('null / undefined 输入也安全', () => {
    expect(normalizeUniversityState(null).version).toBe(1)
    expect(normalizeUniversityState(undefined).pin.universityId).toBeNull()
  })

  it('年度更新标记持久化', () => {
    store.writeUniversityState({ ...defaultUniversityState(), lastQsRefreshedYear: 2026, qsRefreshDue: true })
    const s = store.readUniversityState()
    expect(s.lastQsRefreshedYear).toBe(2026)
    expect(s.qsRefreshDue).toBe(true)
    store.writeUniversityState({ ...s, qsRefreshDue: false })
    expect(store.readUniversityState().qsRefreshDue).toBe(false)
  })
})

describe('v3-store term.json', () => {
  it('DEFAULT_TERM = 2026-09-07 / 18 周', () => {
    expect(DEFAULT_TERM).toEqual({ startDate: '2026-09-07', weeks: 18, updatedAt: '' })
  })

  it('写入后读回往返', () => {
    store.writeTerm({ startDate: '2026-09-07', weeks: 20, updatedAt: '2026-09-30' })
    expect(store.readTerm()).toEqual({ startDate: '2026-09-07', weeks: 20, updatedAt: '2026-09-30' })
  })

  it('脏数据兜底：日期非法 → 默认开学日；周数越界 → 18', () => {
    expect(normalizeTerm({ startDate: '2026-02-30', weeks: 18 }).startDate).toBe(DEFAULT_TERM.startDate)
    expect(normalizeTerm({ startDate: '2026-09-07', weeks: 0 }).weeks).toBe(18)
    expect(normalizeTerm({ startDate: '2026-09-07', weeks: 99 }).weeks).toBe(18)
    expect(normalizeTerm(null)).toEqual(DEFAULT_TERM)
    expect(normalizeTerm({}).weeks).toBe(18)
  })

  it('文件缺失时返回 DEFAULT_TERM', () => {
    const p = path.join(store.getDataDir(), 'term.json')
    if (fs.existsSync(p)) fs.rmSync(p)
    expect(store.readTerm()).toEqual(DEFAULT_TERM)
  })
})

describe('v3-store uni-cache 目录', () => {
  it('ensureUniCacheDir 幂等创建 userData/uni-cache', () => {
    const dir = store.ensureUniCacheDir()
    expect(fs.existsSync(dir)).toBe(true)
    expect(path.basename(dir)).toBe('uni-cache')
    expect(store.ensureUniCacheDir()).toBe(dir)
  })
})

describe('v3-store 硬约束 C1：Settings 契约未被污染', () => {
  it('settings 读写仍只有既有的 6 个字段', () => {
    const s = store.readSettings()
    expect(Object.keys(s).sort()).toEqual(
      ['periodTimes', 'remindAdvanceMinutes', 'soundEnabled', 'soundId', 'theme', 'trayEnabled'].sort()
    )
  })
})
