/**
 * V3 增量：院校官方配色手工填写槽位
 * - 覆盖层独立 JSON（university-brand-overrides.json），绝不进 universities.json / settings.json
 * - normalizeBrandOverrides 脏数据剔除
 * - applyBrandOverrides 读取时合并（最高优先级，返回新对象）
 * - StoreService.writeBrandOverride / clearBrandOverride 往返
 */
import { describe, expect, it } from 'vitest'
import path from 'node:path'
import type { University, UniversityBrandOverrides } from '../src/types'
import { StoreService, normalizeBrandOverrides } from '../electron/store'
import { applyBrandOverrides } from '../electron/universityService'

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-v3-brand-override'

const store = new StoreService()

/** 构造测试院校（brand 可为 null，模拟 malformed JSON） */
function makeUni(id: string, brand: University['brand']): University {
  return {
    id,
    name: `测试院校-${id}`,
    enName: 'TEST UNI',
    motto: null,
    location: '北京',
    inRotation: true,
    disciplineLevel: 'A',
    qsRank: 100,
    qsRankBand: null,
    brand,
    colorSource: 'official',
    colorCalibrated: true,
    intro: '',
    strengths: [],
    links: [],
    ruanke: null
  }
}

const UNI_A = makeUni('a', { primary: '#111111', secondary: '#222222', tint: null, deep: null })
const UNI_B = makeUni('b', { primary: '#333333', secondary: '#444444', tint: null, deep: null })
const UNI_NULL_BRAND = makeUni('c', null)

describe('normalizeBrandOverrides', () => {
  it('非对象 → {}', () => {
    expect(normalizeBrandOverrides(null)).toEqual({})
    expect(normalizeBrandOverrides(undefined)).toEqual({})
    expect(normalizeBrandOverrides('x')).toEqual({})
    expect(normalizeBrandOverrides(42)).toEqual({})
    expect(normalizeBrandOverrides([])).toEqual({})
  })

  it('非法 hex 被剔除（red / #12345 / 123456 / 空串）', () => {
    const out = normalizeBrandOverrides({
      a: { primary: 'red', secondary: null },
      b: { primary: '#12345', secondary: null },
      c: { primary: '123456', secondary: null },
      d: { primary: '', secondary: null }
    })
    // 全部条目均为「无有效覆盖」→ 整体被剔除
    expect(out).toEqual({})
  })

  it('合法 #aabbcc 与 null 保留', () => {
    const out = normalizeBrandOverrides({
      a: { primary: '#aabbcc', secondary: null },
      b: { primary: null, secondary: '#ABCDEF' }
    })
    expect(out.a).toEqual({ primary: '#aabbcc', secondary: null })
    expect(out.b).toEqual({ primary: null, secondary: '#ABCDEF' })
  })

  it('id 为空字符串的条目被剔除', () => {
    const out = normalizeBrandOverrides({
      '': { primary: '#aabbcc', secondary: null },
      '  ': { primary: '#aabbcc', secondary: null },
      ok: { primary: '#aabbcc', secondary: null }
    })
    expect(Object.keys(out)).toEqual(['ok'])
  })

  it('值非对象 / 数组 / null 的条目被剔除', () => {
    const out = normalizeBrandOverrides({
      a: null,
      b: 'x',
      c: ['#aabbcc'],
      d: { primary: '#aabbcc', secondary: null }
    })
    expect(Object.keys(out)).toEqual(['d'])
  })

  it('非字符串类型的 hex 值不保留（数字 / 布尔）', () => {
    const out = normalizeBrandOverrides({ a: { primary: 0x112233, secondary: true } })
    expect(out).toEqual({})
  })
})

describe('applyBrandOverrides', () => {
  const list: University[] = [UNI_A, UNI_B, UNI_NULL_BRAND]

  it('无覆盖 → 原样返回同一数据（同引用）', () => {
    const next = applyBrandOverrides(list, {})
    expect(next).toEqual(list)
    expect(next).toBe(list)
  })

  it('有 primary 覆盖 → 返回新对象且 primary 被替换、secondary 保持库值', () => {
    const overrides: UniversityBrandOverrides = { a: { primary: '#ff0000', secondary: null } }
    const next = applyBrandOverrides(list, overrides)
    expect(next).not.toBe(list)
    expect(next[0]).not.toBe(list[0])
    expect(next[0]!.brand?.primary).toBe('#ff0000')
    expect(next[0]!.brand?.secondary).toBe('#222222')
    // 原数据未被原地修改（铁律：不得改库数据）
    expect(list[0]!.brand?.primary).toBe('#111111')
    // 未覆盖的条目保持同引用
    expect(next[1]).toBe(list[1])
    expect(next[2]).toBe(list[2])
  })

  it('覆盖字段为 null → 不覆盖，保留库值', () => {
    const overrides: UniversityBrandOverrides = { a: { primary: null, secondary: '#00ff00' } }
    const next = applyBrandOverrides(list, overrides)
    expect(next[0]!.brand?.primary).toBe('#111111')
    expect(next[0]!.brand?.secondary).toBe('#00ff00')
  })

  it('原 brand 为 null 的院校被手填后得到完整 brand 结构', () => {
    const overrides: UniversityBrandOverrides = { c: { primary: '#abcdef', secondary: null } }
    const next = applyBrandOverrides(list, overrides)
    const target = next.find((u) => u.id === 'c')!
    expect(target).not.toBe(UNI_NULL_BRAND)
    expect(target.brand).toEqual({ primary: '#abcdef', secondary: null, tint: null, deep: null })
    expect(UNI_NULL_BRAND.brand).toBeNull()
  })

  it('tint / deep 永不被覆盖（交给 resolveBrand 派生）', () => {
    const withTint = makeUni('d', { primary: '#111111', secondary: '#222222', tint: '#eeeeee', deep: '#010101' })
    const next = applyBrandOverrides([withTint], { d: { primary: '#ff0000', secondary: '#00ff00' } })
    expect(next[0]!.brand?.tint).toBe('#eeeeee')
    expect(next[0]!.brand?.deep).toBe('#010101')
    expect(next[0]!.brand?.primary).toBe('#ff0000')
    expect(next[0]!.brand?.secondary).toBe('#00ff00')
  })

  it('overrides 非法（null / undefined）→ 原样返回', () => {
    expect(applyBrandOverrides(list, null as unknown as UniversityBrandOverrides)).toBe(list)
    expect(applyBrandOverrides(list, undefined as unknown as UniversityBrandOverrides)).toBe(list)
  })

  it('空列表 → 空列表', () => {
    expect(applyBrandOverrides([], { a: { primary: '#ff0000', secondary: null } })).toEqual([])
  })
})

describe('StoreService 手填配色覆盖层往返', () => {
  const overridesPath = path.join(store.getDataDir(), 'university-brand-overrides.json')

  it('writeBrandOverride 写后读回，且只落盘合法 hex', () => {
    const next = store.writeBrandOverride('a', { primary: '#AABBCC', secondary: null })
    expect(next.a).toEqual({ primary: '#AABBCC', secondary: null })
    expect(store.readBrandOverrides().a).toEqual({ primary: '#AABBCC', secondary: null })
  })

  it('writeBrandOverride 合并语义：undefined 保留旧值、null 清除该字段', () => {
    store.clearBrandOverride('merge')
    store.writeBrandOverride('merge', { primary: '#111111', secondary: '#222222' })
    // 只改 secondary，primary 保留
    const afterFirst = store.writeBrandOverride('merge', { secondary: '#333333' })
    expect(afterFirst.merge).toEqual({ primary: '#111111', secondary: '#333333' })
    // primary 传 null → 清除该字段
    const afterSecond = store.writeBrandOverride('merge', { primary: null })
    expect(afterSecond.merge).toEqual({ primary: null, secondary: '#333333' })
  })

  it('两个字段都为 null → 整条被剔除', () => {
    store.writeBrandOverride('clearme', { primary: '#111111', secondary: null })
    const next = store.writeBrandOverride('clearme', { primary: null })
    expect('clearme' in next).toBe(false)
  })

  it('clearBrandOverride 删条目并返回最新全量；幂等', () => {
    store.writeBrandOverride('x', { primary: '#123456', secondary: '#654321' })
    const cleared = store.clearBrandOverride('x')
    expect('x' in cleared).toBe(false)
    expect(store.readBrandOverrides()).toEqual(cleared)
    // 再清一次：幂等且结果一致
    expect(store.clearBrandOverride('x')).toEqual(cleared)
  })

  it('脏数据（非法 hex / 非对象）落盘后被归一化剔除', () => {
    const fsMod = require('node:fs') as typeof import('node:fs')
    fsMod.writeFileSync(
      overridesPath,
      JSON.stringify({
        good: { primary: '#aabbcc', secondary: null },
        bad: { primary: 'red', secondary: 42 },
        weird: 'not-an-object',
        '': { primary: '#aabbcc', secondary: null }
      }),
      'utf-8'
    )
    const read = store.readBrandOverrides()
    expect(Object.keys(read)).toEqual(['good'])
    expect(read.good).toEqual({ primary: '#aabbcc', secondary: null })
  })

  it('文件缺失 → 返回空对象且不抛错', () => {
    const fsMod = require('node:fs') as typeof import('node:fs')
    if (fsMod.existsSync(overridesPath)) fsMod.rmSync(overridesPath)
    expect(store.readBrandOverrides()).toEqual({})
  })

  it('universityId 为空 → 抛错（写与清一致）', () => {
    expect(() => store.writeBrandOverride('', { primary: '#123456' })).toThrow()
    expect(() => store.clearBrandOverride('   ')).toThrow()
  })

  it('独立文件：不污染 universities.json 与 settings.json', () => {
    const fsMod = require('node:fs') as typeof import('node:fs')
    store.writeBrandOverride('z', { primary: '#abcdef', secondary: null })
    const uniPath = path.join(store.getDataDir(), 'universities.json')
    const settingsPath = path.join(store.getDataDir(), 'settings.json')
    const uniText = fsMod.existsSync(uniPath) ? fsMod.readFileSync(uniPath, 'utf-8') : ''
    const settingsText = fsMod.existsSync(settingsPath) ? fsMod.readFileSync(settingsPath, 'utf-8') : ''
    expect(uniText.includes('#abcdef')).toBe(false)
    expect(settingsText.includes('#abcdef')).toBe(false)
  })
})
