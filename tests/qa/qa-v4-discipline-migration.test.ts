/**
 * QA · V4 多专业「零迁移 + 按专业隔离」
 *
 * 走的是**真实 StoreService**（真实读盘写盘），只把 userData 换到独占临时目录：
 *  - 院校库 / 院校状态 / 手填配色覆盖层：V4 起按专业分文件
 *    `universities-<code>.json` / `university-state-<code>.json` / `university-brand-overrides-<code>.json`
 *  - legacy 旧命名只在 code === DEFAULT('0000') 时作为**只读回退**参与候选链
 *    （electron/store.ts:443 `disciplineAware`）：只读不写、永不删除、不产 .bak。
 *
 * 这里要证明两件事：① 老用户数据零迁移（不写盘、不报错）；② 四个专业互不串数据。
 */
import { setTestRoot } from '../test-root'
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { StoreService, defaultUniversityState } from '../../electron/store'
import { normalizeDisciplineCatalog } from '../../src/lib/discipline'
import {
  assertEveryDisciplineHasLibrary,
  enabledDisciplineCodes,
  readyDisciplineCodes
} from '../helpers/discipline-expectations'

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('qa-v4-disc-migration')

const store = new StoreService()
const DATA = store.getDataDir()
const PUBLIC_DIR = path.resolve(process.cwd(), 'public')

const libPath = (code: string): string => path.join(DATA, `universities-${code}.json`)

/** 0812 种子规模从真实种子文件现场读取（V6 40 人上限回缩后为 39，避免硬编码漂移） */
const SEED_0812_COUNT = (JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'universities-0812.json'), 'utf-8')) as { universities: unknown[] }).universities.length
const statePath = (code: string): string => path.join(DATA, `university-state-${code}.json`)
const overridePath = (code: string): string => path.join(DATA, `university-brand-overrides-${code}.json`)
const LIB_LEGACY = path.join(DATA, 'universities.json')
const CODE_FILE = path.join(DATA, 'discipline.json')

function rmIfExists(p: string): void {
  if (fs.existsSync(p)) fs.rmSync(p)
}

// ============ 伪造专业目录种子（用来覆盖「专业不存在 / 未启用」之外的分支）============

const originalGetAppPath = app.getAppPath

/**
 * 把 app.getAppPath() 临时指向一个自建目录，从而让 getSeedPath('disciplines.json')
 * 命中该目录下的 public/disciplines.json。用完必定还原。
 * 注意：getSeedPath 在 primary 不存在时会回退到 cwd/public（真实种子），
 * 所以「文件缺失」这一支无法在不改动 public/ 的前提下模拟，只能模拟「文件损坏 / 内容非法」。
 */
function withSeedCatalog<T>(seedText: string, fn: () => T): T {
  const dir = path.join(DATA, '..', 'seed-stub')
  fs.mkdirSync(path.join(dir, 'public'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'public', 'disciplines.json'), seedText, 'utf-8')
  app.getAppPath = (): string => dir
  try {
    return fn()
  } finally {
    app.getAppPath = originalGetAppPath
    rmIfExists(path.join(dir, 'public', 'disciplines.json'))
  }
}

/** 最小目录：0810 启用（默认），0812 显式 enabled=false */
const STUB_CATALOG = JSON.stringify({
  schemaVersion: 2,
  version: 'stub',
  updatedAt: '2026-10-01',
  defaultCode: '0810',
  disciplines: [
    { code: '0810', name: '信息与通信工程', library: 'universities-0810.json', order: 1, enabled: true, isDefault: true },
    { code: '0812', name: '计算机科学与技术', library: 'universities-0812.json', order: 2, enabled: false }
  ],
  uiCopy: { switchTitle: '切换专业', switchHint: '', missingGras: '' }
})

describe('QA-V4 零迁移：legacy 文件仍可读，且不写盘', () => {
  it('只有 legacy universities.json 时 readUniversityLibrary("0000")（默认专业）仍能读到', () => {
    rmIfExists(libPath('0000'))
    fs.writeFileSync(
      LIB_LEGACY,
      JSON.stringify({ version: 'legacy', universities: [{ id: 'legacy-only', name: '遗留院校' }] }),
      'utf-8'
    )
    try {
      const lib = store.readUniversityLibrary('0000')
      expect(lib.universities.map((u) => u.id)).toEqual(['legacy-only'])
      // 零迁移：命中 legacy 直接返回，**不写** universities-0000.json
      expect(fs.existsSync(libPath('0000'))).toBe(false)
    } finally {
      rmIfExists(LIB_LEGACY)
    }
  })

  it('readUniversityLibrary("0812") 不回退 legacy（候选链只在默认专业 0000 时含 legacy）', () => {
    rmIfExists(libPath('0812'))
    rmIfExists(libPath('0810'))
    // 造一个「只有 legacy 文件」的场景：0812 绝不能读到它
    fs.writeFileSync(
      LIB_LEGACY,
      JSON.stringify({ version: 'legacy', universities: [{ id: 'legacy-only', name: '遗留院校' }] }),
      'utf-8'
    )
    try {
      const lib = store.readUniversityLibrary('0812')
      expect(lib.universities.map((u) => u.id)).not.toContain('legacy-only')
      expect(lib.universities).toHaveLength(SEED_0812_COUNT) // 0812 种子
      expect(lib.discipline?.code).toBe('0812')
    } finally {
      rmIfExists(LIB_LEGACY)
    }
  })

  it('写库落盘到 universities-0810.json，绝不回写 legacy universities.json', () => {
    rmIfExists(libPath('0810'))
    rmIfExists(LIB_LEGACY)
    const list = store.readUniversities('0810') // 无用户文件 → 物化种子（会写 0810 文件）
    expect(list.length).toBeGreaterThan(0)
    rmIfExists(libPath('0810'))
    store.writeUniversities(list, '0810')
    expect(fs.existsSync(libPath('0810'))).toBe(true)
    expect(fs.existsSync(LIB_LEGACY)).toBe(false)
    const onDisk = JSON.parse(fs.readFileSync(libPath('0810'), 'utf-8')) as { universities: unknown[] }
    expect(onDisk.universities).toHaveLength(list.length)
  })
})

describe('QA-V4 按专业隔离', () => {
  it('切到 0812 再切回 0810，0810 的院校数不变', () => {
    const before = store.readUniversities('0810').length
    store.writeCurrentDisciplineCode('0812')
    expect(store.readCurrentDisciplineCode()).toBe('0812')
    expect(store.readUniversities('0812')).toHaveLength(SEED_0812_COUNT)
    store.writeCurrentDisciplineCode('0810')
    expect(store.readCurrentDisciplineCode()).toBe('0810')
    expect(store.readUniversities('0810')).toHaveLength(before)
    rmIfExists(CODE_FILE)
  })

  it('pin 状态：university-state-0812.json 与 -0810.json 互不干扰', () => {
    rmIfExists(statePath('0810'))
    rmIfExists(statePath('0812'))
    store.writeUniversityState(
      {
        ...defaultUniversityState(),
        pin: { universityId: 'bupt', duration: '1w', pinnedOn: '2026-09-30', expiresOn: '2026-10-07' }
      },
      '0810'
    )
    store.writeUniversityState(
      {
        ...defaultUniversityState(),
        pin: { universityId: 'nudt', duration: '1m', pinnedOn: '2026-09-30', expiresOn: '2026-10-14' }
      },
      '0812'
    )
    expect(fs.existsSync(statePath('0810'))).toBe(true)
    expect(fs.existsSync(statePath('0812'))).toBe(true)
    expect(store.readUniversityState('0810').pin.universityId).toBe('bupt')
    expect(store.readUniversityState('0812').pin.universityId).toBe('nudt')
  })

  it('手填配色覆盖：university-brand-overrides-0812.json 与 -0810.json 互不干扰', () => {
    rmIfExists(overridePath('0810'))
    rmIfExists(overridePath('0812'))
    store.writeBrandOverride('bupt', { primary: '#111111', secondary: null }, '0810')
    store.writeBrandOverride('bupt', { primary: '#222222', secondary: null }, '0812')
    expect(fs.existsSync(overridePath('0810'))).toBe(true)
    expect(fs.existsSync(overridePath('0812'))).toBe(true)
    expect(store.readBrandOverrides('0810').bupt?.primary).toBe('#111111')
    expect(store.readBrandOverrides('0812').bupt?.primary).toBe('#222222')
  })
})

describe('QA-V4 当前专业写入校验', () => {
  it('writeCurrentDisciplineCode("9999") 抛「专业不存在」；空串 / 空白抛「专业代码不能为空」', () => {
    expect(() => store.writeCurrentDisciplineCode('9999')).toThrow('专业不存在')
    expect(() => store.writeCurrentDisciplineCode('')).toThrow('专业代码不能为空')
    expect(() => store.writeCurrentDisciplineCode('   ')).toThrow('专业代码不能为空')
  })

  it('writeCurrentDisciplineCode 传 enabled === false 的专业 → 抛「该专业暂未开放」', () => {
    withSeedCatalog(STUB_CATALOG, () => {
      expect(() => store.writeCurrentDisciplineCode('0812')).toThrow('该专业暂未开放')
      // 未启用的专业也不会被解析成当前专业
      expect(store.resolveDisciplineCode('0812')).toBe('0810')
      expect(() => store.writeCurrentDisciplineCode('0810')).not.toThrow()
      expect(store.readCurrentDisciplineCode()).toBe('0810')
    })
    rmIfExists(CODE_FILE)
  })

  it('readCurrentDisciplineCode() 在 discipline.json 缺失 / 内容非法时回落 "0810"', () => {
    rmIfExists(CODE_FILE)
    expect(store.readCurrentDisciplineCode()).toBe('0810')

    fs.writeFileSync(CODE_FILE, '{ this is not json', 'utf-8')
    expect(store.readCurrentDisciplineCode()).toBe('0810')

    fs.writeFileSync(CODE_FILE, JSON.stringify({ current: '9999' }), 'utf-8') // 目录里没有这个专业
    expect(store.readCurrentDisciplineCode()).toBe('0810')

    fs.writeFileSync(CODE_FILE, JSON.stringify({ current: 123 }), 'utf-8') // 类型非法
    expect(store.readCurrentDisciplineCode()).toBe('0810')

    rmIfExists(CODE_FILE)
  })

  it('resolveDisciplineCode("0812") → "0812"；不传 → 当前专业', () => {
    rmIfExists(CODE_FILE)
    expect(store.resolveDisciplineCode('0812')).toBe('0812')
    expect(store.resolveDisciplineCode(undefined)).toBe('0810')
    expect(store.resolveDisciplineCode(null)).toBe('0810')
    expect(store.resolveDisciplineCode('9999')).toBe('0810')
    store.writeCurrentDisciplineCode('0812')
    expect(store.resolveDisciplineCode(undefined)).toBe('0812')
    rmIfExists(CODE_FILE)
  })
})

describe('QA-V4 目录兜底与文件对账', () => {
  it('readDisciplineCatalog() 种子损坏 → 内置最小目录（只含 0000 通用兜底），不抛错', () => {
    const broken = withSeedCatalog('{ this is not json', () => store.readDisciplineCatalog())
    expect(broken.disciplines).toHaveLength(1)
    expect(broken.disciplines[0]!.code).toBe('0000')
    expect(broken.defaultCode).toBe('0000')
    expect(broken.version).toBe('builtin-fallback')

    // 「种子缺失」走的是同一条兜底分支（normalizeDisciplineCatalog(null)）；
    // StoreService 层无法在不改动 public/ 的前提下模拟文件不存在
    // —— getSeedPath 在 primary 缺失时会回退到 cwd/public 的真实种子。
    const missing = normalizeDisciplineCatalog(null)
    expect(missing).toEqual(broken)
  })

  it('各专业的 library 文件名与 public/ 下实际文件对得上（专业清单派生）', () => {
    const catalog = store.readDisciplineCatalog()
    // 派生：目录里的专业清单来自 public/disciplines.json（专业增删自动跟随）
    expect(catalog.disciplines.map((d) => d.code).sort()).toEqual([...enabledDisciplineCodes()].sort())
    // 不变量：至少要有一个专业（目录空了 = 应用没有可切换的专业）
    expect(catalog.disciplines.length).toBeGreaterThan(0)
    const evidence = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'discipline-rankings.json'), 'utf8'))
    const ready = new Set([...readyDisciplineCodes(), ...Object.keys(evidence.policy.pilot.byDiscipline)])
    for (const d of catalog.disciplines) {
      expect(d.library).toBe(`universities-${d.code}.json`)
      if (ready.has(d.code)) {
        expect(fs.existsSync(path.join(PUBLIC_DIR, d.library)), `public/${d.library} 应存在`).toBe(true)
      } else {
        expect(d.ruankeSource, `${d.code} 尚无证据时不得声明排名来源`).toBeUndefined()
      }
    }
    // 不变量：每个已有证据的专业都必须有真实存在且非空的院校库文件；
    // 尚无证据的专业由生产代码的空态承接，不伪造文件。
    expect(() => assertEveryDisciplineHasLibrary()).not.toThrow()
  })
})
