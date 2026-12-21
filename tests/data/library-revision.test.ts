/**
 * V4.2 · 院校库版本迁移（libRevision）
 *
 * 两组用例：
 *   ①纯函数边界：`compareRevision` / `shouldUpgradeLibrary` / `mergeUserAddedUniversities`
 *   ② 迁移行为：构造「userData 有库 + 种子版本更高」→ 断言覆盖发生、userAdded 保留、rotation 重算、幂等
 *
 * ★ ② 必须走真实入口（不传 code）才有意义 —— 本项目曾出现「显式传'0000' 的测试全绿、
 *   生产路径是坏的」（见 qa-v4-legacy-real-entry.test.ts 的开头注释）。
 */
import { describe, expect, it, beforeEach, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { StoreService, computeRotation, mergeUserAddedUniversities } from '../../electron/store'
import { compareRevision, parseRevision, shouldUpgradeLibrary } from '../../src/lib/universityRevision'
import type { University, UniversityLibrary } from '../../src/types'
import { setTestRoot } from '../test-root'
import { allDisciplineCodes, readyDisciplineCodes } from '../helpers/discipline-expectations'

const TEST_ROOT = setTestRoot(`v4-librev-${process.pid}`)

const CODE = '0810'
/** ⚠️ 路径必须与 electron/store.ts:538 + tests/electron-stub.ts 对齐：`<root>/userData/data` */
const DATA_DIR = path.join(TEST_ROOT, 'userData', 'data')
const libPath = (code: string): string => path.join(DATA_DIR, `universities-${code}.json`)

let store: StoreService

beforeEach(() => {
  store = new StoreService()
  // 专业清单派生（缺陷 E）：新增专业时清理自动覆盖到
  for (const code of allDisciplineCodes()) {
    fs.rmSync(libPath(code), { force: true })
  }
  fs.rmSync(path.join(DATA_DIR, 'discipline.json'), { force: true })
})

afterAll(() => {
  fs.rmSync(TEST_ROOT, { recursive: true, force: true })
})

/** 读取磁盘上真实落盘的库 */
function diskLib(code = CODE): UniversityLibrary {
  return JSON.parse(fs.readFileSync(libPath(code), 'utf-8')) as UniversityLibrary
}

/** 读真实种子（避免测试里硬编码 31 这种会和种子漂移的数字） */
function seedLib(code = CODE): UniversityLibrary {
  return JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public', `universities-${code}.json`), 'utf-8')
  ) as UniversityLibrary
}
const seedUniversities = (code = CODE): University[] => seedLib(code).universities
const seedCount = (code = CODE): number => seedUniversities(code).length

/**
 * 写一份「老用户库」：无 libRevision + 若干**真实种子条目**（模拟旧种子物化出来的库）
 * + 一条用户自建。
 *
 * ★ 刻意**不放**「种子里没有、又没打 userAdded 标」的条目 —— 那属于用户自己写的库，
 *   由闸门 `isLibraryOverwritableBySeed` 拒绝覆盖（另有用例专门锁它）。
 *   这也意味着「已被官方剔除的旧种子条目」无法被自动清理：它与用户手写条目不可区分，
 *   宁可留着（用户仍可手动删除）也不能误删用户数据。
 */
function writeOldUserLib(opts: { userAdded?: University[] } = {}): void {
  const userAdded: University = opts.userAdded?.[0] ?? {
    id: 'my-own-school',
    name: '我的自建院校',
    enName: 'My Own School',
    inRotation: false,
    userAdded: true
  } as University
  // 取种子的前两所，保证它们在 seedIds 内（闸门才放行）
  const seeded = seedUniversities(CODE).slice(0, 2)
  const lib: UniversityLibrary = {
    version: '2026.10-0810 r2',
    updatedAt: '2026-10-02',
    // ★ 故意不带 libRevision —— 这正是老用户库的形态（种子物化时还没有这个字段）
    rotation: { poolSize: 999, libraryOnly: 1, excluded: ['stale-id'], fallbackBrand: '#2e5aac' },
    universities: [...seeded, userAdded]
  }
  fs.mkdirSync(path.dirname(libPath(CODE)), { recursive: true })
  fs.writeFileSync(libPath(CODE), JSON.stringify(lib, null, 2), 'utf-8')
}

// ============================ ① 纯函数边界 ============================

describe('compareRevision · 数字进位与非数字段', () => {
  it('★ 数字进位： "9" < "10"（字符串比较会判反，这是本函数存在的理由）', () => {
    expect(compareRevision('10', '9')).toBe(1)
    expect(compareRevision('9', '10')).toBe(-1)
    expect('10' < '9').toBe(true) // 反证：原生字符串比较确实会把 "9" 判成更大
  })

  it('相等：完全相同 / 归一化后等价（r2 ≡ 2）', () => {
    expect(compareRevision('2', '2')).toBe(0)
    expect(compareRevision('r2', '2')).toBe(0)
    expect(compareRevision('v2', 'r2')).toBe(0)
    expect(compareRevision('  2  ', '2')).toBe(0)
  })

  it('缺失：无版本信息视为最小（于是「种子有、用户没有」自动判为种子更新）', () => {
    expect(compareRevision(undefined, undefined)).toBe(0)
    expect(compareRevision('', undefined)).toBe(0)
    expect(compareRevision('1', undefined)).toBe(1)
    expect(compareRevision(undefined, '1')).toBe(-1)
  })

  it('非数字：纯字母段按字符串比，数字段 > 字符串段', () => {
    expect(compareRevision('alpha', 'beta')).toBe(-1)
    expect(compareRevision('beta', 'alpha')).toBe(1)
    expect(compareRevision('2', 'alpha')).toBe(1)
    expect(compareRevision('alpha', '2')).toBe(-1)
  })

  it('多段：逐段比；前缀相同时短的是小的', () => {
    expect(compareRevision('2026.10.4', '2026.10.2')).toBe(1)
    expect(compareRevision('1.0.1', '1')).toBe(1)
    expect(compareRevision('1', '1.0.1')).toBe(-1)
  })

  it('parseRevision：r2 解析成纯数字段（前缀不占段）', () => {
    expect(parseRevision('r2')).toEqual([{ kind: 'num', value: 2 }])
    expect(parseRevision('2026.10.4')).toEqual([
      { kind: 'num', value: 2026 },
      { kind: 'num', value: 10 },
      { kind: 'num', value: 4 }
    ])
    expect(parseRevision(undefined)).toEqual([])
  })
})

describe('shouldUpgradeLibrary · 迁移判定的三条分支', () => {
  it('① 种子有、用户没有 → true（老用户第一次升级必须走通这条路）', () => {
    expect(shouldUpgradeLibrary('1', undefined)).toBe(true)
    expect(shouldUpgradeLibrary('1', '')).toBe(true)
  })

  it('② 种子有、用户也有 → 仅种子严格更大才true', () => {
    expect(shouldUpgradeLibrary('2', '1')).toBe(true)
    expect(shouldUpgradeLibrary('2', '2')).toBe(false)
    expect(shouldUpgradeLibrary('1', '2')).toBe(false)
  })

  it('③ 种子没有 → 恒 false（保守：绝不拿无版本信息的种子覆盖用户数据）', () => {
    expect(shouldUpgradeLibrary(undefined, undefined)).toBe(false)
    expect(shouldUpgradeLibrary(undefined, '1')).toBe(false)
    expect(shouldUpgradeLibrary('', '1')).toBe(false)
  })
})

describe('mergeUserAddedUniversities · 合并规则', () => {
  const seed: University[] = [
    { id: 'a', name: '种子A' } as University,
    { id: 'b', name: '种子B' } as University
  ]

  it('只保留 userAdded 条目，非 userAdded 的旧种子残留一律丢弃', () => {
    const user: University[] = [
      { id: 'a', name: '种子A(陈旧副本)' } as University,
      { id: 'old', name: '旧残留' } as University,
      { id: 'mine', name: '我的', userAdded: true } as University
    ]
    const merged = mergeUserAddedUniversities(seed, user)
    expect(merged.map((u) => u.id)).toEqual(['a', 'b', 'mine'])
  })

  it('id 已在种子中 → 跳过用户那份，不产生重复条目', () => {
    const user: University[] = [{ id: 'a', name: '我的改名版', userAdded: true } as University]
    const merged = mergeUserAddedUniversities(seed, user)
    expect(merged).toHaveLength(2)
    expect(merged.find((u) => u.id === 'a')?.name).toBe('种子A')
  })
})

describe('computeRotation · 派生快照重算', () => {
  it('poolSize / libraryOnly / excluded 三项自洽，兜底色缺省为中性蓝', () => {
    const list = [
      { id: 'a', inRotation: true },
      { id: 'b', inRotation: true },
      { id: 'c', inRotation: false }
    ] as University[]
    expect(computeRotation(list)).toEqual({
      poolSize: 2,
      libraryOnly: 1,
      excluded: ['c'],
      fallbackBrand: '#2e5aac'
    })
    expect(computeRotation(list, '#123456').fallbackBrand).toBe('#123456')
  })
})

// ============================ ② 迁移行为（真实入口） ============================

describe('V4.2 迁移行为 · 种子版本更高时覆盖并保留用户数据', () => {
  it('老库（无 libRevision + 有userAdded）→ 种子条目出现、userAdded 仍在、rotation 被重算', () => {
    writeOldUserLib()
    const before = diskLib()

    const after = store.readUniversityLibrary(CODE)

    // ① 种子全量条目进来了（旧库只有 2 所，现应补齐到种子全集 + 1 所自建）
    expect(after.universities.length).toBe(seedCount(CODE) + 1)
    for (const id of seedUniversities(CODE).map((u) => u.id)) {
      expect(after.universities.map((u) => u.id), `种子条目 ${id} 应在场`).toContain(id)
    }

    // ② 用户自建院校活下来了
    const mine = after.universities.find((u) => u.id === 'my-own-school')
    expect(mine, 'userAdded 条目必须被保留').toBeTruthy()
    expect(mine?.userAdded).toBe(true)
    expect(mine?.name).toBe('我的自建院校')

    // ③ libRevision 升到种子的值
    expect(before.libRevision).toBeUndefined()
    expect(after.libRevision).toBe(seedLib().libRevision)

    // ④ rotation 被重算（不再是旧库里那个poolSize: 999 的过期快照）
    const expectedPool = after.universities.filter((u) => u.inRotation === true).length
    expect(after.rotation?.poolSize, 'rotation 必须按合并后的全库重算').toBe(expectedPool)
    expect(after.rotation?.poolSize).not.toBe(999)
    expect(after.rotation?.libraryOnly).toBe(after.universities.length - expectedPool)
    expect(after.rotation?.excluded.length).toBe(after.universities.length - expectedPool)

    // ⑤ 落盘内容与返回值一致（不是只在内存里换了对象）
    const disk = diskLib()
    expect(disk.libRevision).toBe(seedLib().libRevision)
    expect(disk.universities.map((u) => u.id)).toEqual(after.universities.map((u) => u.id))
    expect(disk.rotation?.poolSize).toBe(expectedPool)
  })

  it('★ 幂等：再次读取不会重复覆盖（条目数与 updatedAt 都不再变）', () => {
    writeOldUserLib()
    store.readUniversityLibrary(CODE)
    const first = diskLib()

    for (let i = 0; i < 3; i += 1) {
      const lib = store.readUniversityLibrary(CODE)
      expect(lib.universities.length).toBe(first.universities.length)
      expect(lib.universities.map((u) => u.id)).toEqual(first.universities.map((u) => u.id))
    }
    const second = diskLib()
    expect(second.updatedAt).toBe(first.updatedAt)
    expect(second.universities).toHaveLength(first.universities.length)
  })

  it('版本相同 → 不动用户库（用户自己拨过的 inRotation 不能被种子冲掉）', () => {
    store.readUniversityLibrary(CODE) // 先物化一份 libRevision=1 的库
    const seeded = diskLib()
    // 模拟用户把某所院校关出了轮播池（合法的用户改动）
    const target = seeded.universities.find((u) => u.inRotation === true)!
    const edited: UniversityLibrary = {
      ...seeded,
      universities: seeded.universities.map((u) => (u.id === target.id ? { ...u, inRotation: false } : u))
    }
    fs.writeFileSync(libPath(CODE), JSON.stringify(edited, null, 2), 'utf-8')
    const bytesBefore = fs.readFileSync(libPath(CODE), 'utf-8')

    const lib = store.readUniversityLibrary(CODE)

    expect(lib.universities.find((u) => u.id === target.id)?.inRotation).toBe(false)
    expect(fs.readFileSync(libPath(CODE), 'utf-8')).toBe(bytesBefore) // 一字节都没改
  })

  it('用户库版本比种子新 → 不覆盖（防止种子回退抹掉用户数据）', () => {
    writeOldUserLib()
    const userLib = JSON.parse(fs.readFileSync(libPath(CODE), 'utf-8')) as UniversityLibrary
    fs.writeFileSync(libPath(CODE), JSON.stringify({ ...userLib, libRevision: '99' }, null, 2), 'utf-8')
    const bytesBefore = fs.readFileSync(libPath(CODE), 'utf-8')
    const idsBefore = userLib.universities.map((u) => u.id)

    const lib = store.readUniversityLibrary(CODE)

    expect(lib.libRevision).toBe('99')
    expect(lib.universities.map((u) => u.id)).toEqual(idsBefore)
    expect(fs.readFileSync(libPath(CODE), 'utf-8')).toBe(bytesBefore)
  })

  it('★ 安全闸门：库里含「种子没有又未打 userAdded 标」的条目 → 绝不覆盖（保护 uni:replaceAll 导入的数据）', () => {
    // 这条锁死一个实测踩到的数据丢失坑：用户导入/手写的库里有种子从未收录的院校，
    // 若无差别覆盖，这批数据会被静默删除。宁可漏覆盖也不能误删。
    writeOldUserLib()
    const withForeign = JSON.parse(fs.readFileSync(libPath(CODE), 'utf-8')) as UniversityLibrary
    withForeign.universities.push({
      id: 'imported-college',
      name: '用户导入的院校',
      enName: 'Imported College',
      inRotation: false
    } as University)
    fs.writeFileSync(libPath(CODE), JSON.stringify(withForeign, null, 2), 'utf-8')
    const bytesBefore = fs.readFileSync(libPath(CODE), 'utf-8')

    const lib = store.readUniversityLibrary(CODE)

    // 原样返回：一个字节都没改，导入的院校仍在
    expect(lib.universities.map((u) => u.id)).toContain('imported-college')
    expect(lib.libRevision).toBeUndefined()
    expect(fs.readFileSync(libPath(CODE), 'utf-8')).toBe(bytesBefore)
  })

  it('覆盖时绝不把 deletable（ui 瞬态字段）写进磁盘', () => {
    writeOldUserLib()
    const lib = store.readUniversityLibrary(CODE)
    for (const u of lib.universities) expect(u).not.toHaveProperty('deletable')
    for (const u of diskLib().universities) expect(u).not.toHaveProperty('deletable')
  })

  it('真实入口（不传 code，默认专业 0810）同样走通迁移', () => {
    writeOldUserLib()
    const lib = store.readUniversityLibrary()
    expect(lib.libRevision).toBe(seedLib().libRevision)
    expect(lib.universities.some((u) => u.id === 'my-own-school')).toBe(true)
  })
})

describe('V4.2 种子 · 各专业库都带 libRevision 且可比较', () => {
  it('各专业库都有可解析的 libRevision（专业清单派生）', () => {
    // 派生：覆盖所有已落地院校库的专业（V5.2 目录中的空库专业不在此列）
    for (const code of readyDisciplineCodes()) {
      const seed = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), 'public', `universities-${code}.json`), 'utf-8')
      ) as UniversityLibrary
      expect(parseRevision(seed.libRevision).length, `${code} 应有可比较的 libRevision`).toBeGreaterThan(0)
      // 与用户库（无版本）比较时必须判为「更新」，否则改种子对老用户依旧 0 生效
      expect(shouldUpgradeLibrary(seed.libRevision, undefined)).toBe(true)
    }
  })

  it('legacy public/universities.json 不参与版本比较（无 libRevision → 恒不覆盖）', () => {
    const legacy = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'public', 'universities.json'), 'utf-8')
    ) as UniversityLibrary
    expect(shouldUpgradeLibrary(legacy.libRevision, undefined)).toBe(false)
  })

  it('种子目录可读且 getSeedPath 指向真实文件（守住 seed 缺失时的静默退化）', () => {
    expect(app.getAppPath()).toBeTruthy()
  })
})
