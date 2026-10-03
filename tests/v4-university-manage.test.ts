/**
 * V4.1 · 院校库管理：setUniversityRotation（加入/移出循环库）+ removeUniversity（删除院校）
 *
 * 为什么要单独测这两个方法：它们是「用户能改院校库」仅有的两条写路径。
 * 一旦写坏，症状都是**静默丢失用户意图**——轮换开关点了没反应，或删除把整库连根拔起，
 * 而表头还在照常显示，用户完全看不出出了事。
 *
 * 三条容易踩空、必须锁死的语义：
 *  ① rotation 元信息只在 setUniversityRotation 里重算。若挪进 writeUniversities，
 *     `uni:importFile` 导入外来 JSON 时会把导入方的池规模口径覆盖成本地口径，且无测试能发现。
 *  ② removeUniversity 必须清掉 UniversityState 里**全部 5 处**按院校 id 索引的结构。
 *     漏掉 dayPick 的话，删掉的院校会留下悬空引用，用户看到的现象是「我什么都没干就换了学校」。
 *  ③ 「只留最后一所」要拦住：readUniversityLibrary 遇到空数组会跳过该候选、继续回退种子
 *     并重新物化，等于把用户的删除整体撤销。
 *
 * 隔离范式：STUDY_PLANNER_TEST_ROOT 必须在 `new StoreService()` **之前**设置
 * （StoreService 构造时会立刻 mkdir userData/data）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University, UniversityState } from '../src/types'
import { StoreService, isDeletable, readSeedUniversityIds, writeJsonAtomic } from '../electron/store'

process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-v4-uni-manage'

const store = new StoreService()
const CODE = '0812'
const LIB = path.join(store.getDataDir(), `universities-${CODE}.json`)
const STATE = path.join(store.getDataDir(), `university-state-${CODE}.json`)

/** 构造一个字段齐全的院校条目（缺字段会被 normalizeLibrary 静默丢弃） */
function fake(over: Partial<University> & { id: string; name: string }): University {
  return {
    enName: `${over.id} university`,
    motto: null,
    location: '北京',
    inRotation: true,
    disciplineLevel: null,
    qsRank: null,
    qsRankBand: null,
    brand: null,
    colorSource: '',
    colorCalibrated: false,
    intro: '',
    strengths: [],
    links: [],
    ruanke: null,
    ...over
  }
}

function seedLib(list: University[]): void {
  store.writeUniversities(list, CODE)
}

function readState(): UniversityState {
  return store.readUniversityState(CODE)
}

beforeEach(() => {
  fs.rmSync(LIB, { force: true })
  fs.rmSync(STATE, { force: true })
  seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'beta', name: '乙大学' })])
})

// ================================================================== T1 轮换开关

describe('T1 setUniversityRotation · 加入 / 移出循环库', () => {
  it('关闭轮换 → 落库生效，读回为 false', () => {
    store.setUniversityRotation('alpha', false, CODE)
    const alpha = store.readUniversities(CODE).find((u) => u.id === 'alpha')
    expect(alpha?.inRotation).toBe(false)
    expect(fs.readFileSync(LIB, 'utf8')).toContain('"inRotation": false')
  })

  it('打开轮换 → 落库生效，读回为 true', () => {
    store.setUniversityRotation('beta', false, CODE)
    store.setUniversityRotation('beta', true, CODE)
    expect(store.readUniversities(CODE).find((u) => u.id === 'beta')?.inRotation).toBe(true)
  })

  it('只改目标院校，其余院校的 inRotation 不受影响', () => {
    store.setUniversityRotation('alpha', false, CODE)
    const list = store.readUniversities(CODE)
    expect(list.find((u) => u.id === 'alpha')?.inRotation).toBe(false)
    expect(list.find((u) => u.id === 'beta')?.inRotation).toBe(true)
  })

  it('rotation 元信息四个字段全部重算（否则主界面池规模显示会过期）', () => {
    store.setUniversityRotation('alpha', false, CODE)
    const rot = store.readUniversityLibrary(CODE).rotation
    expect(rot?.poolSize).toBe(1)
    expect(rot?.libraryOnly).toBe(1)
    expect(rot?.excluded).toEqual(['alpha'])
  })

  it('fallbackBrand 沿用库内既有值，不被改写', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' })])
    const before = store.readUniversityLibrary(CODE).rotation?.fallbackBrand
    store.setUniversityRotation('alpha', false, CODE)
    expect(store.readUniversityLibrary(CODE).rotation?.fallbackBrand).toBe(before)
  })

  it('未知 id → 抛中文错误且不写盘', () => {
    const before = fs.readFileSync(LIB, 'utf8')
    expect(() => store.setUniversityRotation('nope', false, CODE)).toThrow(/院校不存在或已被删除/)
    expect(fs.readFileSync(LIB, 'utf8')).toBe(before)
  })

  it('★ 铁律：直接调 writeUniversities 时 rotation 元信息保持原值（不重算）', () => {
    // 这条锁死「重算只能发生在 setUniversityRotation 内部」。
    // 挪进 writeUniversities 的话，uni:importFile 导入外来 JSON 时
    // 会把导入方的池规模口径覆盖成本地口径，且没有任何其他测试会红。
    //
    // 注意：beforeEach 里首次 seedLib 时用户库文件还不存在，writeUniversities 的
    // meta 会回退继承**种子**的 rotation（0812 种子 poolSize=34）。
    // 所以这里先显式写死一个 rotation 当基线，再验证普通写入不会动它。
    writeJsonAtomic(LIB, {
      version: 'v-baseline',
      updatedAt: '2026-10-01',
      rotation: { poolSize: 7, libraryOnly: 3, excluded: ['x', 'y', 'z'], fallbackBrand: '#2E5AAC' },
      universities: [fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'beta', name: '乙大学' })]
    })
    store.writeUniversities(store.readUniversities(CODE), CODE)
    const rot = store.readUniversityLibrary(CODE).rotation
    // 磁盘上是 7 / ['x','y','z']，库里实际只有 2 所且都参与轮换 —— 两者不一致正说明「没有被重算」
    expect(rot?.poolSize).toBe(7)
    expect(rot?.libraryOnly).toBe(3)
    expect(rot?.excluded).toEqual(['x', 'y', 'z'])
  })
})

// ================================================================== T2 删除院校

describe('T2 removeUniversity · 删除用户自建院校', () => {
  it('userAdded 标记的院校可删，且只删这一条、其余顺序不变', () => {
    seedLib([
      fake({ id: 'alpha', name: '甲大学' }),
      fake({ id: 'mine', name: '我的大学', userAdded: true }),
      fake({ id: 'beta', name: '乙大学' })
    ])
    const rest = store.removeUniversity('mine', CODE)
    expect(rest.map((u) => u.id)).toEqual(['alpha', 'beta'])
    expect(store.readUniversities(CODE).some((u) => u.id === 'mine')).toBe(false)
  })

  it('无 userAdded 标记但不在种子里的院校也能删（覆盖打标前的历史新增 / 导入数据）', () => {
    seedLib([
      fake({ id: 'alpha', name: '甲大学' }),
      fake({ id: 'imported', name: '导入的大学' })
    ])
    const seedIds = new Set(readSeedUniversityIds(CODE) ?? [])
    expect(isDeletable(store.readUniversities(CODE).find((u) => u.id === 'imported')!, seedIds)).toBe(true)
    expect(store.removeUniversity('imported', CODE).map((u) => u.id)).toEqual(['alpha'])
  })

  it('★ 种子条目被拒绝：内置院校受保护，库大小不变', () => {
    // 直接对判定纯函数做全分支校验（alpha 是本测试造的假数据，不保证在种子里，
    // 所以「真删一次会抛错」不能作为断言 —— 那样会随 public/ 数据变动而漂移）
    const alpha = store.readUniversities(CODE).find((u) => u.id === 'alpha')!
    // 在种子集合内 → 不可删
    expect(isDeletable(alpha, new Set(['alpha', 'beta']))).toBe(false)
    // 不在种子集合内 → 可删
    expect(isDeletable(alpha, new Set(['beta']))).toBe(true)
    // userAdded 为 true 时无视种子集合（用户显式导入的数据可删）
    expect(isDeletable({ ...alpha, userAdded: true }, new Set(['alpha']))).toBe(true)
    // 种子确实可读时，真删一次内置条目必须被拒
    const seedIds = readSeedUniversityIds(CODE)
    if (seedIds && seedIds.size > 0) {
      seedLib([
        fake({ id: seedIds.values().next().value as string, name: '种子大学' }),
        fake({ id: 'mine', name: '我的大学', userAdded: true })
      ])
      expect(() => store.removeUniversity(seedIds.values().next().value as string, CODE)).toThrow(
        /内置院校不可删除/
      )
      expect(store.readUniversities(CODE)).toHaveLength(2) // 未被误删
    }
  })

  it('种子不可读（seedIds 为 null）时只认 userAdded 标记', () => {
    const alpha = store.readUniversities(CODE).find((u) => u.id === 'alpha')!
    expect(isDeletable(alpha, null)).toBe(false)
    expect(isDeletable({ ...alpha, userAdded: true }, null)).toBe(true)
  })

  it('未知 id → 抛中文错误且不写盘', () => {
    const before = fs.readFileSync(LIB, 'utf8')
    expect(() => store.removeUniversity('nope', CODE)).toThrow(/院校不存在或已被删除/)
    expect(fs.readFileSync(LIB, 'utf8')).toBe(before)
  })

  it('★ 只剩一所时拒绝删除（否则会回退种子，把删除整体撤销）', () => {
    seedLib([fake({ id: 'only', name: '唯一大学', userAdded: true })])
    expect(() => store.removeUniversity('only', CODE)).toThrow(/至少要保留一所/)
    expect(store.readUniversities(CODE).map((u) => u.id)).toEqual(['only'])
  })

  it('重复删除同一 id → 第二次报「不存在或已被删除」', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    store.removeUniversity('mine', CODE)
    expect(() => store.removeUniversity('mine', CODE)).toThrow(/不存在或已被删除/)
  })

  it('★ 清理 pin：被锁定的院校删除后不再有悬空锁定', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    store.writeUniversityState(
      { ...readState(), pin: { universityId: 'mine', duration: 'forever', pinnedOn: '2026-10-01', expiresOn: null } },
      CODE
    )
    store.removeUniversity('mine', CODE)
    expect(readState().pin.universityId).toBeNull()
  })

  it('★ 清理 dayPick：当日手动切换的院校删除后不留悬空引用', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    store.writeUniversityState({ ...readState(), dayPick: { date: '2026-10-01', universityId: 'mine' } }, CODE)
    store.removeUniversity('mine', CODE)
    // dayPick 自愈只在跨日时发生，院校消失不会触发 —— 所以必须由 removeUniversity 清
    expect(readState().dayPick).toBeNull()
  })

  it('★ 清理图片索引三处：photoIndex / lastPhotoAttemptOn / photos', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    store.writeUniversityState(
      {
        ...readState(),
        photoIndex: { mine: 2, alpha: 1 },
        lastPhotoAttemptOn: { mine: '2026-10-01', alpha: '2026-10-01' },
        photos: [
          {
            universityId: 'mine',
            kind: 'photo',
            fileName: 'mine-photo-1.jpg',
            absPath: '/x/mine-photo-1.jpg',
            sourceUrl: '',
            attribution: '',
            license: '',
            bytes: 1,
            savedAt: '2026-10-01T00:00:00.000Z'
          },
          {
            universityId: 'alpha',
            kind: 'emblem',
            fileName: 'alpha-emblem.png',
            absPath: '/x/alpha-emblem.png',
            sourceUrl: '',
            attribution: '',
            license: '',
            bytes: 1,
            savedAt: '2026-10-01T00:00:00.000Z'
          }
        ]
      },
      CODE
    )
    store.removeUniversity('mine', CODE)
    const s = readState()
    expect(s.photoIndex['mine']).toBeUndefined()
    expect(s.lastPhotoAttemptOn['mine']).toBeUndefined()
    expect(s.photos.some((p) => p.universityId === 'mine')).toBe(false)
    // 其他院校的索引不受影响
    expect(s.photoIndex['alpha']).toBe(1)
    expect(s.lastPhotoAttemptOn['alpha']).toBe('2026-10-01')
    expect(s.photos.some((p) => p.universityId === 'alpha')).toBe(true)
  })

  it('清除该校的手填配色覆盖', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    store.writeBrandOverride('mine', { primary: '#660874', secondary: null }, CODE)
    expect(store.readBrandOverrides(CODE)['mine']).toBeDefined()
    store.removeUniversity('mine', CODE)
    expect(store.readBrandOverrides(CODE)['mine']).toBeUndefined()
  })

  it('★ 删除只动院校条目：磁盘上的校徽与背景图文件必须保留', () => {
    seedLib([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'mine', name: '我的大学', userAdded: true })])
    const imgDir = store.ensureUniImagesDir()
    const emblem = path.join(imgDir, 'mine-emblem.png')
    const photo = path.join(imgDir, 'mine-photo-1.jpg')
    fs.writeFileSync(emblem, 'x', 'utf8')
    fs.writeFileSync(photo, 'x', 'utf8')
    try {
      store.removeUniversity('mine', CODE)
      expect(fs.existsSync(emblem), '校徽文件不应被删除').toBe(true)
      expect(fs.existsSync(photo), '背景图文件不应被删除').toBe(true)
    } finally {
      fs.rmSync(emblem, { force: true })
      fs.rmSync(photo, { force: true })
    }
  })

  it('★ 删除后元信息（rotation / displayRules / discipline / fieldDirections）全部保持原值', () => {
    writeJsonAtomic(LIB, {
      version: 'v-test',
      updatedAt: '2026-10-01',
      rotation: { poolSize: 2, libraryOnly: 0, excluded: [], fallbackBrand: '#2E5AAC' },
      displayRules: { primaryRanking: 'ruanke', qsBadgeThreshold: 300 },
      discipline: { code: CODE, name: '计算机科学与技术', majorName: '计算机科学与技术' },
      // FieldDirection 必须带 id / name / url 三项，缺任一会被 normalizeFieldDirections 丢弃
      fieldDirections: [{ id: 'fd1', name: '方向一', url: 'https://example.com/fd1' }],
      universities: [
        fake({ id: 'alpha', name: '甲大学' }),
        fake({ id: 'mine', name: '我的大学', userAdded: true })
      ]
    })
    store.removeUniversity('mine', CODE)
    const lib = store.readUniversityLibrary(CODE)
    expect(lib.rotation?.poolSize).toBe(2)
    expect(lib.displayRules?.qsBadgeThreshold).toBe(300)
    expect(lib.discipline?.code).toBe(CODE)
    expect(lib.fieldDirections).toHaveLength(1)
  })
})

// ================================================================== T3 addUniversity 打标

describe('T3 新增院校的 userAdded 标记', () => {
  it('落盘文件里含 userAdded: true（这是「可删除」的权威依据）', () => {
    store.addUniversity({ name: '我的大学', enName: 'My University' }, CODE)
    const raw = JSON.parse(fs.readFileSync(LIB, 'utf8')) as { universities: University[] }
    const mine = raw.universities.find((u) => u.id === 'mu')!
    expect(mine.userAdded).toBe(true)
    expect(mine.deletable).toBeUndefined()
  })

  it('新增院校可立即被删除（端到端闭环）', () => {
    store.addUniversity({ name: '我的大学', enName: 'My University' }, CODE)
    expect(store.readUniversities(CODE).some((u) => u.id === 'mu')).toBe(true)
    expect(store.removeUniversity('mu', CODE).some((u) => u.id === 'mu')).toBe(false)
  })
})

// ================================================================== T4 瞬态字段不落盘

describe('T4 deletable 是瞬态字段，绝不落盘', () => {
  it('writeUniversities 写盘前剥离 deletable', () => {
    store.writeUniversities(
      [fake({ id: 'alpha', name: '甲大学' }), { ...fake({ id: 'beta', name: '乙大学' }), deletable: true }],
      CODE
    )
    const raw = fs.readFileSync(LIB, 'utf8')
    expect(raw).not.toContain('deletable')
    expect(raw).toContain('"id": "beta"')
  })

  it('store 方法的返回值也不带 deletable（只有 uni:list 的 IPC 响应才注入）', () => {
    store.addUniversity({ name: '我的大学', enName: 'My University' }, CODE)
    for (const u of store.readUniversities(CODE)) {
      expect(u.deletable, `${u.id} 不应带 deletable`).toBeUndefined()
    }
    const after = store.setUniversityRotation('mu', true, CODE)
    for (const u of after) {
      expect(u.deletable, `${u.id} 不应带 deletable`).toBeUndefined()
    }
  })
})
