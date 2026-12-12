/**
 * V3 §T02 N26：三个新 JSON（universities / university-state / term）的读写与脏数据兜底
 * 硬约束 C1 落点：所有新配置一律走独立 JSON，绝不进 settings.json
 *
 * ⚠️ V4 路径变更：院校库改为「按专业分文件」。默认专业 0810 的**唯一写入目标**是
 * `universities-0810.json`；legacy `universities.json` 只在 code === '0810' 时作为
 * **只读回退**参与候选链（见 electron/store.ts:443 `disciplineAware`）——只读不写、
 * 永不删除、不产 .bak，老用户数据零迁移。
 * 因此：凡是「写入后落在哪」的断言一律改指 `universities-0810.json`；
 * 而「legacy 回退仍然有效」这一原始意图用独立的零迁移用例继续守住。
 */
import { setTestRoot } from '../test-root'
import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { UniversityLibrary } from '../../src/types'
import {
  DEFAULT_TERM,
  EMPTY_PIN,
  StoreService,
  defaultUniversityState,
  normalizeTerm,
  normalizeUniversityState
} from '../../electron/store'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/universities.json'), 'utf-8')) as UniversityLibrary

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('v3-store')

const store = new StoreService()

/** V4 写入目标：默认专业 0810 的院校库文件名（candidate 链 [0]） */
const LIB_0810 = path.join(store.getDataDir(), 'universities-0810.json')
/** legacy 命名：仅 0810 参与只读回退（candidate 链 [1]），V4 起不再被写入 */
const LIB_LEGACY = path.join(store.getDataDir(), 'universities.json')

describe('v3-store universities.json', () => {
  // 本组断言的 displayRules.qsBadgeThreshold(300) / rotation.poolSize(18) 来自 legacy 库；
  // 若让 V4 直接物化种子，拿到的是 0810 种子的 poolSize(20)。故先把 legacy 库的完整内容
  // （含元信息）铺到 V4 写入目标上，使本组用例不依赖上一次运行残留在磁盘上的文件。
  beforeAll(() => {
    fs.writeFileSync(LIB_0810, JSON.stringify(lib, null, 2), 'utf-8')
    if (fs.existsSync(LIB_LEGACY)) fs.rmSync(LIB_LEGACY)
  })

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

  // 脏数据要打在 candidate 链 [0]（universities-0810.json）上才真正被读到；
  // 打在 legacy 上的话会被 [0] 挡住，用例形同虚设（V4 之前的写法已失效）。
  it('脏数据（非数组 / 结构非法条目）→ 回退种子且不抛错', () => {
    fs.writeFileSync(LIB_0810, '{ this is not json', 'utf-8')
    expect(store.readUniversities().length).toBeGreaterThan(0)

    fs.writeFileSync(LIB_0810, JSON.stringify({ universities: [{ bad: 1 }, null, 'x'] }), 'utf-8')
    const list2 = store.readUniversities()
    expect(Array.isArray(list2)).toBe(true)
    expect(list2.length).toBeGreaterThan(0)
    for (const u of list2) {
      expect(typeof u.id).toBe('string')
      expect(typeof u.name).toBe('string')
    }
  })

  it('文件缺失 → 自动写入种子（首次启动场景；V4 落盘到 universities-0810.json）', () => {
    // 为什么路径变了：V4 把院校库按专业分文件，0810 的写入目标是 universities-0810.json，
    // legacy universities.json 只做只读回退、不再被写入，所以「文件缺失 → 补种」要断言新文件。
    if (fs.existsSync(LIB_0810)) fs.rmSync(LIB_0810)
    if (fs.existsSync(LIB_LEGACY)) fs.rmSync(LIB_LEGACY)
    const list = store.readUniversities()
    expect(list.length).toBeGreaterThan(0)
    expect(fs.existsSync(LIB_0810)).toBe(true)
    // 回退补种只写新文件，绝不反过来生成 legacy 文件（避免两套真值来源）
    expect(fs.existsSync(LIB_LEGACY)).toBe(false)
  })

  it('零迁移：只有 legacy universities.json 时仍能读到，且只读不写', () => {
    // 保留「legacy 回退仍然有效」的原始意图：只造 legacy 文件，不造新文件。
    if (fs.existsSync(LIB_0810)) fs.rmSync(LIB_0810)
    fs.writeFileSync(
      LIB_LEGACY,
      JSON.stringify({ version: 'legacy', universities: [{ id: 'legacy-only', name: '遗留院校' }] }),
      'utf-8'
    )
    try {
      // legacy 旧文件只映射默认专业（DEFAULT_DISCIPLINE_CODE='0000'），故显式读 '0000'
      expect(store.readUniversities('0000').map((u) => u.id)).toEqual(['legacy-only'])
      // 命中 legacy 直接返回，不写盘 —— 老用户首次启动不会被「迁移」出新文件
      expect(fs.existsSync(LIB_0810)).toBe(false)
      expect(fs.existsSync(path.join(store.getDataDir(), 'universities-0000.json'))).toBe(false)
    } finally {
      // 复原：本组用例不该把 legacy 文件留给后续 describe
      if (fs.existsSync(LIB_LEGACY)) fs.rmSync(LIB_LEGACY)
    }
  })
})

describe('v3-store university-state.json', () => {
  it('默认状态：空 pin、无图片缓存、未标记过期', () => {
    expect(defaultUniversityState()).toEqual({
      version: 1,
      pin: { ...EMPTY_PIN },
      photos: [],
      lastPhotoAttemptOn: {},
      photoIndex: {},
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
