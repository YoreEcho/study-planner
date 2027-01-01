import { setTestRoot } from '../test-root'
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University, UniversityLibrary } from '../../src/types'
import { StoreService, writeJsonAtomic } from '../../electron/store'
import { applyBrandOverride } from '../../src/lib/brandOverride'
import {
  FIELD_INVALIDATED_NOTE,
  invalidateFieldDeclarations,
  reconcileFieldStatusOnWrite,
  trackedFieldValuesEqual,
} from '../../src/lib/universityFieldMutations'
import {
  TRACKED_FIELDS,
  type FieldStatusMap,
  type TrackedFieldKey,
} from '../../src/lib/universityFieldStatus'

setTestRoot('v6-field-evidence')

const store = new StoreService()
const CODE = '0812'
const LIB = path.join(store.getDataDir(), `universities-${CODE}.json`)
const STATE = path.join(store.getDataDir(), `university-state-${CODE}.json`)
const OVERRIDES = path.join(store.getDataDir(), `university-brand-overrides-${CODE}.json`)

function fake(over: Partial<University> & { id: string; name: string }): University {
  return {
    enName: `${over.id} university`,
    motto: '求真',
    mottoEn: 'Seek truth',
    location: '上海',
    inRotation: true,
    disciplineLevel: 'A+',
    qsRank: 20,
    qsRankBand: '20-30',
    brand: { primary: '#111111', secondary: '#222222', tint: null, deep: null },
    colorSource: '学校视觉识别手册',
    colorCalibrated: false,
    intro: '一所用于测试的大学',
    strengths: ['数学', '物理'],
    links: [{ label: '官网', url: 'https://alpha.example' }],
    ruanke: { rank: 5, percentile: '12.5%', year: 2025 },
    ...over,
  }
}

function allVerified(): FieldStatusMap {
  return Object.fromEntries(
    TRACKED_FIELDS.map(({ key }) => [
      key,
      { state: 'verified', sourceUrl: 'https://source.example/' + key, checkedAt: '2026-12-01' },
    ]),
  ) as FieldStatusMap
}

function seedLibrary(list: University[], statuses?: FieldStatusMap): void {
  store.writeUniversities(list, CODE)
  if (statuses) {
    const raw = JSON.parse(fs.readFileSync(LIB, 'utf8')) as UniversityLibrary
    for (const university of raw.universities) university.fieldStatus = statuses
    writeJsonAtomic(LIB, raw)
  }
}

function readRaw(id: string): University {
  const item = store.readUniversities(CODE).find((u) => u.id === id)
  if (!item) throw new Error('missing test university ' + id)
  return item
}

beforeEach(() => {
  fs.rmSync(LIB, { force: true })
  fs.rmSync(STATE, { force: true })
  fs.rmSync(OVERRIDES, { force: true })
})

describe('字段值比较', () => {
  const base = fake({ id: 'alpha', name: '甲大学' })

  it('对象键顺序不影响相等性，数组顺序和品牌色变化会影响', () => {
    expect(trackedFieldValuesEqual(base, {
      ...base,
      brand: { deep: null, tint: null, secondary: '#222222', primary: '#111111' },
    }, 'brand')).toBe(true)
    expect(trackedFieldValuesEqual(base, { ...base, strengths: ['物理', '数学'] }, 'strengths')).toBe(false)
    expect(trackedFieldValuesEqual(base, { ...base, brand: { ...base.brand!, deep: '#333333' } }, 'brand')).toBe(false)
  })

  it('QS 名次与分档一起作为 qsRank 字段值', () => {
    expect(trackedFieldValuesEqual(base, { ...base, qsRankBand: '21-30' }, 'qsRank')).toBe(false)
    expect(trackedFieldValuesEqual(base, { ...base, qsRank: 21 }, 'qsRank')).toBe(false)
  })

  it('未跟踪字段变化不影响任何受核验字段的比较', () => {
    const next = { ...base, inRotation: false, notes: '改动备注', colorCalibrated: true }
    for (const { key } of TRACKED_FIELDS) {
      expect(trackedFieldValuesEqual(base, next, key), key).toBe(true)
    }
  })
})

describe('纯对账函数', () => {
  const status = allVerified()
  const base = fake({ id: 'alpha', name: '甲大学', fieldStatus: status })

  it('修改受核验字段后仅该字段降为 unchecked 并清证据，其余字段声明原样保留', () => {
    const next = reconcileFieldStatusOnWrite(base, {
      ...base,
      motto: '厚德',
      fieldStatus: allVerified(),
    })
    expect(next.fieldStatus?.motto).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    expect(next.fieldStatus?.motto?.sourceUrl).toBeUndefined()
    expect(next.fieldStatus?.motto?.checkedAt).toBeUndefined()
    for (const { key } of TRACKED_FIELDS) {
      if (key === 'motto') continue
      expect(next.fieldStatus?.[key], key).toEqual(status[key])
    }
  })

  it('原来为官方未公布/不适用，填值后也必须重新核验', () => {
    const before: University = {
      ...base,
      mottoEn: null,
      fieldStatus: {
        mottoEn: { state: 'officially_absent', sourceUrl: 'https://source.example', checkedAt: '2026-12-01' },
      },
    }
    const after = reconcileFieldStatusOnWrite(before, {
      ...before,
      mottoEn: 'A new value',
      fieldStatus: { mottoEn: { state: 'verified', sourceUrl: 'https://new.example', checkedAt: '2026-12-28' } },
    })
    expect(after.fieldStatus?.mottoEn).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
  })

  it('修改 inRotation / notes / colorCalibrated 等非跟踪字段不失效声明', () => {
    const after = reconcileFieldStatusOnWrite(base, {
      ...base,
      inRotation: false,
      notes: '非核验范围',
      colorCalibrated: true,
    })
    expect(after.fieldStatus).toEqual(status)
  })

  it('同值写入不接受调用方替换或伪造的新声明', () => {
    const forged: FieldStatusMap = Object.fromEntries(
      TRACKED_FIELDS.map(({ key }) => [key, { state: 'officially_absent', sourceUrl: 'https://fake.example', checkedAt: '2026-12-28' }]),
    ) as FieldStatusMap
    const after = reconcileFieldStatusOnWrite(base, { ...base, fieldStatus: forged })
    expect(after.fieldStatus).toEqual(status)
  })

  it('新记录不继承调用方附带的 verified / officially_absent 声明', () => {
    const added = reconcileFieldStatusOnWrite(undefined, {
      ...base,
      id: 'new',
      fieldStatus: allVerified(),
    })
    expect('fieldStatus' in added).toBe(false)
  })

  it('已有字段但此前无声明，写入新 verified 的同时改值会变成 unchecked', () => {
    const before: University = {
      ...base,
      fieldStatus: { mottoEn: status.mottoEn! },
    }
    const after = reconcileFieldStatusOnWrite(before, {
      ...before,
      intro: '新简介',
      fieldStatus: { ...before.fieldStatus, intro: { state: 'verified', sourceUrl: 'https://new.example', checkedAt: '2026-12-28' } },
    })
    expect(after.fieldStatus?.intro).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    expect(after.fieldStatus?.mottoEn).toEqual(status.mottoEn)
  })

  it('invalidatedFieldDeclarations 显式写入 unchecked 并删除旧证据', () => {
    const after = invalidateFieldDeclarations(base, ['brand'])
    expect(after.fieldStatus?.brand).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    expect(after.fieldStatus?.mottoEn).toEqual(status.mottoEn)
  })
})

describe('StoreService 写路径', () => {
  it('整体写回院校库：改 motto / strengths / brand 时只失效对应字段', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'beta', name: '乙大学' })], status)
    const before = store.readUniversities(CODE)
    const next = before.map((u) => u.id === 'alpha'
      ? { ...u, motto: '厚德', strengths: ['数学'], brand: { ...u.brand!, primary: '#333333' } }
      : { ...u, notes: '仅改备注' })
    store.writeUniversities(next, CODE)
    const afterAlpha = readRaw('alpha')
    const afterBeta = readRaw('beta')
    for (const key of ['motto', 'strengths', 'brand'] as TrackedFieldKey[]) {
      expect(afterAlpha.fieldStatus?.[key]).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    }
    for (const { key } of TRACKED_FIELDS) {
      if (key === 'motto' || key === 'strengths' || key === 'brand') continue
      expect(afterAlpha.fieldStatus?.[key], key).toEqual(status[key])
    }
    expect(afterBeta.fieldStatus).toEqual(status)
  })

  it('仅修改 QS 分档也会让 qsRank 声明失效', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    const [alpha] = store.readUniversities(CODE)
    store.writeUniversities([{ ...alpha, qsRankBand: '21-30' }], CODE)
    expect(readRaw('alpha').fieldStatus?.qsRank).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
  })

  it('整体写回的新增记录不保留导入的核验声明，原记录不受影响', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    const alpha = readRaw('alpha')
    const imported = fake({ id: 'new', name: '新大学', fieldStatus: allVerified() })
    store.writeUniversities([alpha, imported], CODE)
    expect(readRaw('alpha').fieldStatus).toEqual(status)
    expect('fieldStatus' in readRaw('new')).toBe(false)
  })

  it('addUniversity 新增记录不带核验声明，且不改变老记录声明', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    const added = store.addUniversity({ name: '新增大学', enName: 'Brand New University', inRotation: false }, CODE)
    expect('fieldStatus' in added).toBe(false)
    expect(readRaw('alpha').fieldStatus).toEqual(status)
  })

  it('setUniversityRotation 仅改轮换开关，全部核验声明保持', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'beta', name: '乙大学' })], status)
    store.setUniversityRotation('alpha', false, CODE)
    expect(readRaw('alpha').inRotation).toBe(false)
    expect(readRaw('alpha').fieldStatus).toEqual(status)
  })

  it('removeUniversity 删除目标后，其余记录的核验声明保持', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' }), fake({ id: 'beta', name: '乙大学' })], status)
    store.removeUniversity('alpha', CODE)
    expect(readRaw('beta').fieldStatus).toEqual(status)
  })
})

describe('手填品牌色与核验声明', () => {
  it('覆盖为不同主色：仅 brand 失效，其他声明与原始品牌色不变', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    store.writeBrandOverride('alpha', { primary: '#660874' }, CODE)
    const lib = store.readUniversityLibrary(CODE)
    const alpha = lib.universities[0]
    expect(alpha.fieldStatus?.brand).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    expect(alpha.fieldStatus?.colorSource).toEqual(status.colorSource)
    expect(alpha.fieldStatus?.mottoEn).toEqual(status.mottoEn)
    expect(alpha.brand?.primary).toBe('#111111')
    expect(applyBrandOverride(alpha, store.readBrandOverrides(CODE)).brand?.primary).toBe('#660874')
  })

  it('覆盖色与库内色实际相同：不失效，清除空覆盖也不失效', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    store.writeBrandOverride('alpha', { primary: '#111111' }, CODE)
    expect(readRaw('alpha').fieldStatus?.brand).toEqual(status.brand)
    store.writeBrandOverride('alpha', { secondary: '#222222' }, CODE)
    expect(readRaw('alpha').fieldStatus?.brand).toEqual(status.brand)
    store.clearBrandOverride('alpha', CODE)
    expect(readRaw('alpha').fieldStatus?.brand).toEqual(status.brand)
  })

  it('清除一个曾改变实际颜色的覆盖：原已核实品牌声明不再恢复', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    store.writeBrandOverride('alpha', { primary: '#660874' }, CODE)
    store.clearBrandOverride('alpha', CODE)
    expect(readRaw('alpha').fieldStatus?.brand).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
    expect(applyBrandOverride(readRaw('alpha'), store.readBrandOverrides(CODE)).brand?.primary).toBe('#111111')
    expect(readRaw('alpha').fieldStatus?.mottoEn).toEqual(status.mottoEn)
  })

  it('清除覆盖若实际仍是不同色也会失效，且覆盖文件先删后状态仍为 unchecked', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    // 模拟历史遗留：覆盖文件已经存在但缺少核验失效标记（绕过新写入路径）。
    writeJsonAtomic(OVERRIDES, { alpha: { primary: '#660874', secondary: null } })
    store.clearBrandOverride('alpha', CODE)
    expect(store.readBrandOverrides(CODE)).toEqual({})
    expect(readRaw('alpha').fieldStatus?.brand).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
  })

  it('对库内不存在的 id 仍按原行为保存覆盖，不触碰其他院校', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })], status)
    store.writeBrandOverride('ghost', { primary: '#660874' }, CODE)
    expect(store.readBrandOverrides(CODE).ghost.primary).toBe('#660874')
    expect(readRaw('alpha').fieldStatus).toEqual(status)
  })

  it('覆盖层未实际变化时，内部轮换写回与整库回存都不误失效品牌声明', () => {
    const status = allVerified()
    seedLibrary([fake({ id: 'alpha', name: '甲大学' })])
    store.writeBrandOverride('alpha', { primary: '#660874' }, CODE)
    // 模拟已核验证书的覆盖层状态；后续两种写回都不能仅因 base/effective 口径不同就失效。
    writeJsonAtomic(LIB, { ...store.readUniversityLibrary(CODE), universities: [
      { ...readRaw('alpha'), fieldStatus: status },
    ] })

    store.setUniversityRotation('alpha', false, CODE)
    expect(readRaw('alpha').fieldStatus).toEqual(status)
    expect(readRaw('alpha').brand?.primary).toBe('#111111')

    const displayed = applyBrandOverride(readRaw('alpha'), store.readBrandOverrides(CODE))
    store.writeUniversities([displayed], CODE)
    expect(readRaw('alpha').fieldStatus).toEqual(status)

    store.writeUniversities([
      { ...displayed, brand: { ...displayed.brand!, primary: '#aa0000' } },
    ], CODE)
    expect(readRaw('alpha').fieldStatus?.brand).toEqual({ state: 'unchecked', note: FIELD_INVALIDATED_NOTE })
  })
})
