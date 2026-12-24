/**
 * QA · V3 老用户升级 V4 的**真实入口**数据不丢失（零迁移铁律）
 *
 * 上一版 `qa-v4-discipline-migration.test.ts` 的用例**显式传 '0000'** 去读 legacy 文件，
 * 绕开了唯一的真实入口（`readCurrentDisciplineCode()`），于是 968 个测试全绿而生产路径是坏的：
 *   `disciplineAware` 原实现只在 `code === '0000'` 时把 legacy 放进候选链，
 *   而 `public/disciplines.json` 里根本没有 '0000' 条目（defaultCode = '0810'），
 *   `readCurrentDisciplineCode()` 在任何正常情况下都返回 0810/0812/0816/0839。
 *   ⇒ V3 老用户升级后 pin / 手填配色 / 自建院校全部静默消失。
 *
 * 本文件**不传任何 code**，全部走 store 的无参方法（真实入口），并覆盖三处 legacy 文件：
 *   universities.json / university-state.json / university-brand-overrides.json
 *
 * ★ 临时目录用本文件专属的唯一子目录（`study-planner-test-qa-v4-legacy-real-<pid>`），
 *   跑完在 afterAll 清理 —— os.tmpdir() 下跨运行残留会造成假红。
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { StoreService } from '../../electron/store'
import { setTestRoot } from '../test-root'
import { allDisciplineCodes } from '../helpers/discipline-expectations'

// ★ 必须在 import StoreService 之前设置：store 在构造时读 app.getPath('userData')
const TEST_ROOT = setTestRoot(`qa-v4-legacy-real-${process.pid}`)

let store: StoreService
let DATA: string

/** V3 老用户的 pin：证明锁定院校不丢 */
const LEGACY_PIN = { universityId: 'legacy-pinned', duration: '1w', pinnedOn: '2026-09-28', expiresOn: '2026-10-05' }
/** V3 老用户手填的配色覆盖（色值小写，见硬约束） */
const LEGACY_BRAND = { primary: '#1a2b3c', secondary: '#4d5e6f' }
/** V3 老用户自己新增的院校（不在任何种子库里） */
const LEGACY_USER_ADDED = { id: 'legacy-mine', name: '我的老院校', enName: 'My Legacy College' }

/** 从真实种子文件现场读取该专业院校数（V6 40 人上限回缩后不再固定 50/51） */
const seedCount = (code: string): number =>
  (JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public', `universities-${code}.json`), 'utf-8')) as { universities: unknown[] })
    .universities.length

const LIB_LEGACY = (): string => path.join(DATA, 'universities.json')
const STATE_LEGACY = (): string => path.join(DATA, 'university-state.json')
const OVERRIDE_LEGACY = (): string => path.join(DATA, 'university-brand-overrides.json')
const CODE_FILE = (): string => path.join(DATA, 'discipline.json')
const libPath = (code: string): string => path.join(DATA, `universities-${code}.json`)
const statePath = (code: string): string => path.join(DATA, `university-state-${code}.json`)
const overridePath = (code: string): string => path.join(DATA, `university-brand-overrides-${code}.json`)

/** 目录里是否出现了任何 .bak / .tmp 残留（零迁移铁律：读 legacy 不产备份） */
function strayBackupFiles(): string[] {
  if (!fs.existsSync(DATA)) return []
  return fs.readdirSync(DATA).filter((f) => f.endsWith('.bak') || f.endsWith('.tmp'))
}

/** 递归快照某个 JSON 文件的字节内容，用于证明「读 legacy 绝不修改旧文件」 */
function snapshotBytes(p: string): string | null {
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : null
}

beforeAll(() => {
  // 清掉可能残留的同名目录，保证从「全新 V3 老用户」状态起步
  fs.rmSync(TEST_ROOT, { recursive: true, force: true })
  store = new StoreService()
  DATA = store.getDataDir()
})

afterAll(() => {
  fs.rmSync(TEST_ROOT, { recursive: true, force: true })
})

/** 构造一个 V3 老用户：只有 legacy 三件套，没有 discipline.json、没有 universities-0810.json */
function seedV3LegacyUser(): void {
  for (const f of [LIB_LEGACY(), STATE_LEGACY(), OVERRIDE_LEGACY(), CODE_FILE()]) {
    fs.rmSync(f, { force: true })
  }
  // 专业清单派生（缺陷 E）：新增专业时这条清理自动覆盖到，不必手工补一行
  for (const code of allDisciplineCodes()) {
    fs.rmSync(libPath(code), { force: true })
    fs.rmSync(statePath(code), { force: true })
    fs.rmSync(overridePath(code), { force: true })
  }

  // ① legacy 院校库：3 所（含用户自建的一所）
  fs.writeFileSync(
    LIB_LEGACY(),
    JSON.stringify(
      {
        version: 'v3-legacy',
        updatedAt: '2026-09-20',
        discipline: { code: '0810', name: '信息与通信工程', majorName: '通信工程' },
        universities: [
          { id: 'legacy-pinned', name: '遗留甲大学', enName: 'Legacy Alpha', disciplineLevel: 'A-' },
          { id: 'legacy-beta', name: '遗留乙大学', enName: 'Legacy Beta', disciplineLevel: 'B+' },
          { ...LEGACY_USER_ADDED, userAdded: true }
        ]
      },
      null,
      2
    ),
    'utf-8'
  )

  // ② legacy 院校状态：pin 锁定 + 一条图片缓存索引
  fs.writeFileSync(
    STATE_LEGACY(),
    JSON.stringify(
      {
        version: 1,
        pin: LEGACY_PIN,
        photos: [{ universityId: 'legacy-pinned', kind: 'emblem', absPath: '/x/emblem.png', savedAt: '2026-09-21' }],
        lastPhotoAttemptOn: { 'legacy-pinned': '2026-09-21' },
        photoIndex: { 'legacy-pinned': 1 }
      },
      null,
      2
    ),
    'utf-8'
  )

  // ③ legacy 手填配色覆盖
  fs.writeFileSync(
    OVERRIDE_LEGACY(),
    JSON.stringify({ 'legacy-pinned': LEGACY_BRAND }, null, 2),
    'utf-8'
  )
}

describe('QA-V4 真实入口：V3 老用户升级后能读到自己 pin 的院校（不传 code）', () => {
  it('readCurrentDisciplineCode() 无参回落到目录 defaultCode（0810），不是 0000', () => {
    seedV3LegacyUser()
    const code = store.readCurrentDisciplineCode()
    expect(code).toBe('0810')
    expect(code).not.toBe('0000')
  })

  it('readUniversities()（无参）读到 legacy 院校库：院校数与 id 列表都对得上', () => {
    seedV3LegacyUser()
    const list = store.readUniversities()
    expect(list).toHaveLength(3)
    expect(list.map((u) => u.id)).toEqual(['legacy-pinned', 'legacy-beta', 'legacy-mine'])
    // 用户自建院校的标记也要透传，不能被归一化吃掉
    expect(list.find((u) => u.id === 'legacy-mine')?.userAdded).toBe(true)
  })

  it('readUniversityLibrary()（无参）保留 legacy 文件的元信息（discipline / version）', () => {
    seedV3LegacyUser()
    const lib = store.readUniversityLibrary()
    expect(lib.universities).toHaveLength(3)
    expect(lib.version).toBe('v3-legacy')
    expect(lib.discipline?.code).toBe('0810')
  })

  it('readUniversityState()（无参）读到 legacy pin 锁定 + 图片缓存索引', () => {
    seedV3LegacyUser()
    const state = store.readUniversityState()
    expect(state.pin.universityId).toBe(LEGACY_PIN.universityId)
    expect(state.pin.duration).toBe('1w')
    expect(state.pin.expiresOn).toBe('2026-10-05')
    expect(state.photos).toHaveLength(1)
    expect(state.photoIndex['legacy-pinned']).toBe(1)
  })

  it('readBrandOverrides()（无参）读到 legacy 手填配色（色值原样，小写）', () => {
    seedV3LegacyUser()
    const overrides = store.readBrandOverrides()
    expect(overrides['legacy-pinned']?.primary).toBe('#1a2b3c')
    expect(overrides['legacy-pinned']?.secondary).toBe('#4d5e6f')
  })
})

describe('QA-V4 零迁移铁律：读 legacy 只读不写', () => {
  it('三处无参读取全程不创建任何 universities-<code>.json / 不删改 legacy 文件', () => {
    seedV3LegacyUser()
    const before = {
      lib: snapshotBytes(LIB_LEGACY()),
      state: snapshotBytes(STATE_LEGACY()),
      override: snapshotBytes(OVERRIDE_LEGACY())
    }

    // 走真实入口，读遍三处
    store.readUniversities()
    store.readUniversityLibrary()
    store.readUniversityState()
    store.readBrandOverrides()

    // ① 新命名文件一个都不许被创建
    expect(fs.existsSync(libPath('0810'))).toBe(false)
    expect(fs.existsSync(statePath('0810'))).toBe(false)
    expect(fs.existsSync(overridePath('0810'))).toBe(false)
    // ② legacy 三个文件必须仍在，且字节一字不改
    expect(fs.existsSync(LIB_LEGACY())).toBe(true)
    expect(fs.existsSync(STATE_LEGACY())).toBe(true)
    expect(fs.existsSync(OVERRIDE_LEGACY())).toBe(true)
    expect(snapshotBytes(LIB_LEGACY())).toBe(before.lib)
    expect(snapshotBytes(STATE_LEGACY())).toBe(before.state)
    expect(snapshotBytes(OVERRIDE_LEGACY())).toBe(before.override)
    // ③ 不产 .bak / .tmp
    expect(strayBackupFiles()).toEqual([])
  })

  it('首次写操作后落盘到新命名 universities-0810.json，且 legacy 文件仍保留不变', () => {
    seedV3LegacyUser()
    const legacyBefore = snapshotBytes(LIB_LEGACY())

    // 无参写：内部先读 legacy（拿到用户那 3 所），再只写新命名 → 完成平滑迁移
    const list = store.readUniversities()
    store.writeUniversities(list)

    // 新文件出现，内容 = legacy 那份（用户数据保住）
    expect(fs.existsSync(libPath('0810'))).toBe(true)
    const written = JSON.parse(fs.readFileSync(libPath('0810'), 'utf-8')) as { universities: Array<{ id: string }> }
    expect(written.universities.map((u) => u.id)).toEqual(['legacy-pinned', 'legacy-beta', 'legacy-mine'])

    // legacy 原文件仍在、字节不变（不删、不改、不备份）
    expect(fs.existsSync(LIB_LEGACY())).toBe(true)
    expect(snapshotBytes(LIB_LEGACY())).toBe(legacyBefore)
    expect(strayBackupFiles()).toEqual([])
  })
})

describe('QA-V4 反向用例：新命名文件已存在时不再回退读 legacy', () => {
  it('universities-0810.json 已存在（用户已在 0810 下改过）→ 绝不读 legacy，也不被旧数据覆盖', () => {
    seedV3LegacyUser()

    // 模拟「已迁移过」：先写一次，产生 universities-0810.json
    store.writeUniversities([
      { id: 'new-in-0810', name: '0810 下新增的院校', enName: 'New In 0810' } as never
    ])

    // 现在 legacy 与新命名并存，且两者内容不同
    expect(fs.existsSync(libPath('0810'))).toBe(true)
    expect(store.readUniversities().map((u) => u.id)).toEqual(['new-in-0810'])

    // 无参读取：必须命中新命名，legacy 那 3 所（含 'legacy-pinned'）一律不得出现
    for (let i = 0; i < 3; i += 1) {
      const ids = store.readUniversities().map((u) => u.id)
      expect(ids).toEqual(['new-in-0810'])
      expect(ids).not.toContain('legacy-pinned')
    }
  })

  it('brand-overrides：首次写把 legacy 条目一并迁移进新命名，之后只读新命名', () => {
    seedV3LegacyUser()
    const legacyBefore = snapshotBytes(OVERRIDE_LEGACY())

    // 首次写：writeBrandOverride 内部先读 legacy（拿到 legacy-pinned）→ 合并 → 只写新命名
    // ⇒ legacy-pinned 被**平滑迁移**进 universities-brand-overrides-0810.json，这正是我们要的
    store.writeBrandOverride('new-uni', { primary: '#0a0b0c', secondary: null })
    expect(fs.existsSync(overridePath('0810'))).toBe(true)
    const migrated = store.readBrandOverrides()
    expect(migrated['legacy-pinned']?.primary).toBe('#1a2b3c') // 来自 legacy，已迁移
    expect(migrated['new-uni']?.primary).toBe('#0a0b0c')
    // legacy 原文件仍在且字节不变
    expect(snapshotBytes(OVERRIDE_LEGACY())).toBe(legacyBefore)

    // ★ 关键：新命名文件已存在 → 此后**只读新命名**。
    // 故意把新命名文件改成与 legacy 不同的内容，读到的必须是新命名的值。
    fs.writeFileSync(
      overridePath('0810'),
      JSON.stringify({ 'only-in-new': { primary: '#0f0f0f', secondary: null } }, null, 2),
      'utf-8'
    )
    const after = store.readBrandOverrides()
    expect(Object.keys(after)).toEqual(['only-in-new'])
    expect(after['legacy-pinned']).toBeUndefined()
  })

  it('state：新命名文件存在后不再读 legacy（writeUniversityState 是覆盖写，不做合并）', () => {
    seedV3LegacyUser()

    // 先在 0810 下写一次 state（产生新命名文件）
    store.writeUniversityState({
      version: 1,
      pin: { universityId: 'new-pin', duration: '1d', pinnedOn: '2026-10-01', expiresOn: '2026-10-02' },
      photos: [],
      lastPhotoAttemptOn: {},
      photoIndex: {},
      lastLibraryUpdatedAt: null,
      lastQsRefreshedYear: null,
      qsRefreshDue: false
    })
    expect(fs.existsSync(statePath('0810'))).toBe(true)

    // 新命名已存在 → legacy 的 pin 不得再被读出来
    const state = store.readUniversityState()
    expect(state.pin.universityId).toBe('new-pin')
    expect(state.pin.duration).toBe('1d')
    expect(state.photoIndex['legacy-pinned']).toBeUndefined()
  })
})

describe('QA-V4 专业隔离未被回归：非默认专业不得读 legacy', () => {
  it('切到 0812（0812 无自有文件、legacy 存在）→ 绝不能读到 legacy 的 3 所', () => {
    seedV3LegacyUser()
    store.writeCurrentDisciplineCode('0812')
    try {
      expect(store.readCurrentDisciplineCode()).toBe('0812')
      const ids = store.readUniversities().map((u) => u.id)
      expect(ids).not.toContain('legacy-pinned')
      expect(ids).not.toContain('legacy-beta')
      expect(ids).not.toContain('legacy-mine')
      // 读到的必须是 0812 真实种子（V6 40 人上限回缩后 39 所，现场读取避免硬编码漂移）
      expect(ids).toHaveLength(seedCount('0812'))
      // 且 0812 的状态 / 配色也不该被 legacy 污染
      expect(store.readUniversityState().pin.universityId).toBeNull()
      expect(store.readBrandOverrides()['legacy-pinned']).toBeUndefined()
    } finally {
      fs.rmSync(CODE_FILE(), { force: true })
    }
  })

  it('切到 0816（测绘，同样无自有文件）→ 也不该读 legacy', () => {
    seedV3LegacyUser()
    store.writeCurrentDisciplineCode('0816')
    try {
      const ids = store.readUniversities().map((u) => u.id)
      expect(ids).not.toContain('legacy-pinned')
      expect(ids).toHaveLength(seedCount('0816')) // 0816 真实种子
    } finally {
      fs.rmSync(CODE_FILE(), { force: true })
    }
  })
})

describe('QA-V4 目录损坏兜底：defaultCode 回落 0000 时 legacy 仍可读（旧行为不回归）', () => {
  it('专业目录种子损坏 → code 变 0000 → legacy 仍在候选链内', () => {
    seedV3LegacyUser()

    const originalGetAppPath = app.getAppPath
    const stubDir = path.join(TEST_ROOT, 'seed-stub-broken')
    fs.mkdirSync(path.join(stubDir, 'public'), { recursive: true })
    fs.writeFileSync(path.join(stubDir, 'public', 'disciplines.json'), '{ not json', 'utf-8')
    app.getAppPath = (): string => stubDir
    try {
      // 目录损坏 → 内置最小目录 → defaultCode = '0000'
      expect(store.readCurrentDisciplineCode()).toBe('0000')
      const ids = store.readUniversities().map((u) => u.id)
      expect(ids).toEqual(['legacy-pinned', 'legacy-beta', 'legacy-mine'])
    } finally {
      app.getAppPath = originalGetAppPath
      fs.rmSync(stubDir, { recursive: true, force: true })
    }
  })
})
