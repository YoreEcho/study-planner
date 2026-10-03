/**
 * 2026-10-03 · 轮播池门槛：第四轮学科评估 C / C- 档不参与每日自动轮换
 *
 * 背景：用户发现复旦（0810 第四轮学科评估 C 档）竟在通信院校库的轮播池里。
 * 核查后确认 `disciplineLevel: "C"` 的值本身没错 —— 教育部第四轮官方名单里
 * 复旦（代码 10246）0810 确实是 C 档（位次 73/95），它能入库靠的是
 * BCMR2026 本科专业榜第 16 名 + 评级 A，与学科评估是两套独立体系。
 * 用户拍板新增一条**只管轮播池**的门槛：C / C- 档不进池，C+ 及以上不受影响。
 *
 * 关键设计（三条都容易踩空，故逐条锁死）：
 *  ① `disciplineLevel === null`（未参评）**必须放行**。0839 网络空间安全全库
 *     31 所都是 null，若把 null 当作不达标，该库轮播池会直接归零。
 *  ② 用户自建院校的 `disciplineLevel` 由 `addUniversity` 硬编码为 null，
 *     所以天然豁免，不需要为它写特例分支。
 *  ③ 门槛只挡「开启」，不挡「关闭」—— 移出池本来就是门槛的预期行为。
 *     且院校仍留在库中可手动「设为当前」，删除性边界不应被门槛混淆。
 *
 * 为什么 B+ 不设门槛（用户 2026-10-03 收窄口径的决定）：按 B+ 卡会把
 * 西北工业大学（0810，BCMR2026 A+ 全国第 10）、西南交通大学（0816，BCMR 第 5）
 * 这类本科专业榜强势院校误伤。
 *
 * 隔离范式：STUDY_PLANNER_TEST_ROOT 必须在 `new StoreService()` 之前设置。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University } from '../src/types'
import { StoreService, isBelowRotationGate } from '../electron/store'

process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-v4-rotation-gate'

const store = new StoreService()
const CODE = '0812'
const LIB = path.join(store.getDataDir(), `universities-${CODE}.json`)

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

beforeEach(() => {
  fs.rmSync(LIB, { force: true })
  store.writeUniversities(
    [
      fake({ id: 'cTier', name: 'C 档大学', disciplineLevel: 'C' }),
      fake({ id: 'cMinus', name: 'C- 档大学', disciplineLevel: 'C-' }),
      fake({ id: 'cPlus', name: 'C+ 档大学', disciplineLevel: 'C+' }),
      fake({ id: 'bTier', name: 'B 档大学', disciplineLevel: 'B' }),
      fake({ id: 'aTier', name: 'A 档大学', disciplineLevel: 'A' }),
      fake({ id: 'unrated', name: '未参评大学', disciplineLevel: null })
    ],
    CODE
  )
})

// ================================================================== T1 纯函数

describe('T1 isBelowRotationGate · 门槛判定纯函数', () => {
  it('C / C- 判为低于门槛', () => {
    expect(isBelowRotationGate({ disciplineLevel: 'C' })).toBe(true)
    expect(isBelowRotationGate({ disciplineLevel: 'C-' })).toBe(true)
  })

  it('C+ 及以上全部放行（用户 2026-10-03 明确 C+ 不受影响）', () => {
    for (const lv of ['C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'] as const) {
      expect(isBelowRotationGate({ disciplineLevel: lv }), `${lv} 不应被门槛拦下`).toBe(false)
    }
  })

  it('null（未参评）放行 —— 否则 0839 全库 31 所都会归零', () => {
    expect(isBelowRotationGate({ disciplineLevel: null })).toBe(false)
  })

  it('null 与 undefined 都视为放行，不抛错', () => {
    expect(isBelowRotationGate(null)).toBe(false)
    expect(isBelowRotationGate(undefined)).toBe(false)
  })
})

// ================================================================== T2 写路径守卫

describe('T2 setUniversityRotation · 门槛守卫', () => {
  it('★ C 档院校请求开启轮换 → 抛中文错误，且落盘未被改动', () => {
    // 先把它移出池，模拟「数据文件已按门槛把 C 档设为 false」的真实状态
    store.setUniversityRotation('cTier', false, CODE)
    const before = fs.readFileSync(LIB, 'utf8')
    expect(store.readUniversities(CODE).find((u) => u.id === 'cTier')?.inRotation).toBe(false)

    expect(() => store.setUniversityRotation('cTier', true, CODE)).toThrow(/第四轮学科评估.*低于每日轮播的门槛/s)
    // 关键：错误必须发生在写盘之前，否则数据口径会被绕过
    expect(fs.readFileSync(LIB, 'utf8')).toBe(before)
    expect(store.readUniversities(CODE).find((u) => u.id === 'cTier')?.inRotation).toBe(false)
  })

  it('C- 档院校同样被拦', () => {
    expect(() => store.setUniversityRotation('cMinus', true, CODE)).toThrow(/低于每日轮播的门槛/)
  })

  it('错误文案带上校名与档位，便于用户理解', () => {
    expect(() => store.setUniversityRotation('cTier', true, CODE)).toThrow(/C 档大学.*C 档/)
  })

  it('★ C 档院校请求关闭轮换 → 放行（移出池本就是门槛的预期行为）', () => {
    store.setUniversityRotation('cPlus', true, CODE) // 先确保它在池里
    expect(() => store.setUniversityRotation('cTier', false, CODE)).not.toThrow()
    expect(store.readUniversities(CODE).find((u) => u.id === 'cTier')?.inRotation).toBe(false)
  })

  it('C+ 档院校可以正常开启轮换', () => {
    store.setUniversityRotation('cPlus', false, CODE)
    store.setUniversityRotation('cPlus', true, CODE)
    expect(store.readUniversities(CODE).find((u) => u.id === 'cPlus')?.inRotation).toBe(true)
  })

  it('B / A 档院校可以正常开启轮换', () => {
    for (const id of ['bTier', 'aTier']) {
      store.setUniversityRotation(id, false, CODE)
      store.setUniversityRotation(id, true, CODE)
      expect(store.readUniversities(CODE).find((u) => u.id === id)?.inRotation, id).toBe(true)
    }
  })

  it('★ null（未参评）院校可以正常开启轮换', () => {
    store.setUniversityRotation('unrated', false, CODE)
    store.setUniversityRotation('unrated', true, CODE)
    expect(store.readUniversities(CODE).find((u) => u.id === 'unrated')?.inRotation).toBe(true)
  })

  it('门槛只拦目标院校，同库其他开关照常生效', () => {
    expect(() => store.setUniversityRotation('cTier', true, CODE)).toThrow()
    store.setUniversityRotation('bTier', true, CODE)
    const b = store.readUniversities(CODE).find((u) => u.id === 'bTier')
    expect(b?.inRotation).toBe(true)
  })
})

// ================================================================== T3 自建院校豁免

describe('T3 用户自建院校豁免门槛', () => {
  it('★ addUniversity 建出的院校 disciplineLevel 为 null → 不受门槛限制', () => {
    const created = store.addUniversity(
      { name: '我的大学', enName: 'My University', id: 'mine', location: '福州' },
      CODE
    )
    expect(created.disciplineLevel).toBeNull()
    expect(isBelowRotationGate(created)).toBe(false)
  })

  it('自建院校勾选「参与每日轮换」可正常落库为 true', () => {
    store.addUniversity({ name: '我的大学', id: 'mine', inRotation: true }, CODE)
    expect(store.readUniversities(CODE).find((u) => u.id === 'mine')?.inRotation).toBe(true)
  })

  it('自建院校之后也能被 setUniversityRotation 正常开关（不受门槛拦）', () => {
    store.addUniversity({ name: '我的大学', id: 'mine' }, CODE)
    expect(() => store.setUniversityRotation('mine', true, CODE)).not.toThrow()
    expect(store.readUniversities(CODE).find((u) => u.id === 'mine')?.inRotation).toBe(true)
  })
})

// ================================================================== T4 元信息重算

describe('T4 门槛与 rotation 元信息', () => {
  it('★ 门槛被触发时不写盘，rotation 元信息原样保留', () => {
    const before = JSON.parse(fs.readFileSync(LIB, 'utf8')).rotation
    expect(() => store.setUniversityRotation('cTier', true, CODE)).toThrow()
    expect(JSON.parse(fs.readFileSync(LIB, 'utf8')).rotation).toEqual(before)
  })

  it('正常开关后元信息按实测重算，池规模与 excluded 自洽', () => {
    store.setUniversityRotation('bTier', false, CODE)
    const rot = store.readUniversityLibrary(CODE).rotation!
    const list = store.readUniversities(CODE)
    expect(rot.poolSize).toBe(list.filter((u) => u.inRotation === true).length)
    expect(rot.libraryOnly).toBe(list.length - rot.poolSize)
    expect([...rot.excluded].sort()).toEqual(list.filter((u) => u.inRotation !== true).map((u) => u.id).sort())
  })
})
