/**
 * V3.4 · StoreService.addUniversity
 *
 * 为什么要测：这是「院校库可以增加」的唯一落地点。写库失败 / id 重复 / meta 被清空，
 * 都会让用户在设置页填完表单后得到"看着成功了、实际没进去"的假象，
 * 而且会连带破坏 version / rotation / discipline / fieldDirections 这些元信息。
 *
 * 隔离范式：STUDY_PLANNER_TEST_ROOT 必须在 `new StoreService()` **之前**设置
 * （StoreService 构造时会立刻 mkdir userData/data）。
 */
import { setTestRoot } from '../test-root'
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { NewUniversityInput, University } from '../../src/types'
import { StoreService } from '../../electron/store'

setTestRoot('v4-university-add')

const store = new StoreService()
const CODE = '0812'
const LIB = path.join(store.getDataDir(), `universities-${CODE}.json`)

function seed(list: University[]): void {
  store.writeUniversities(list, CODE)
}

function fake(): University {
  return {
    id: 'seed-one',
    name: '种子大学',
    enName: 'Seed University',
    motto: null,
    location: '北京',
    inRotation: true,
    disciplineLevel: null,
    qsRank: null,
    qsRankBand: null,
    brand: null,
    colorSource: '',
    colorCalibrated: false,
    intro: 'intro',
    strengths: [],
    links: [],
    ruanke: null
  }
}

beforeEach(() => {
  fs.rmSync(LIB, { force: true })
  seed([fake()])
})

describe('T1 正常新增', () => {
  it('返回完整条目并真的落进了用户库（含当前专业 code 的文件）', () => {
    const got = store.addUniversity({ name: '测试大学', enName: 'Test University' }, CODE)
    expect(got.id).toBe('tu')
    expect(got.name).toBe('测试大学')

    const list = store.readUniversities(CODE)
    expect(list.length).toBe(2)
    expect(list[1]!.id).toBe('tu')
    expect(fs.readFileSync(LIB, 'utf8')).toContain('"id": "tu"')
  })

  it('自动补齐 University 的全部必填字段（缺失会被 normalizeLibrary 静默丢弃）', () => {
    const got = store.addUniversity({ name: '补字段大学', enName: 'Fields University' }, CODE)
    expect(got.location).toBe('')
    expect(got.motto).toBeNull()
    expect(got.strengths).toEqual([])
    expect(got.links).toEqual([])
    expect(got.ruanke).toBeNull()
    expect(got.disciplineLevel).toBeNull()
    expect(got.qsRank).toBeNull()
    // ★ 新院校默认不进轮播池：避免改变既有轮换结果
    expect(got.inRotation).toBe(false)

    // 补齐后的条目必须能被读回（否则 normalizeLibrary 会把它丢掉）
    const back = store.readUniversities(CODE).find((u) => u.id === got.id)
    expect(back, '新增的院校读不回来，说明字段不齐被丢弃了').toBeDefined()
  })

  it('显式 inRotation=true 时才进轮播池', () => {
    const got = store.addUniversity({ name: '轮换大学', enName: 'Rotate University', inRotation: true }, CODE)
    expect(got.inRotation).toBe(true)
  })

  it('提供了主色时写入 brand，并标记来源为用户手工填写', () => {
    const got = store.addUniversity(
      { name: '有色大学', enName: 'Colored University', brandPrimary: '#660874' },
      CODE
    )
    expect(got.brand).toEqual({ primary: '#660874', secondary: null, tint: null, deep: null })
    expect(got.colorSource).toBe('用户手工填写')
    expect(got.colorCalibrated).toBe(false)
  })
})

describe('T2 id 唯一化（不报错，自动加后缀）', () => {
  it('英文名相同 → 自动落到 -2，且两次都能成功', () => {
    const a = store.addUniversity({ name: '甲大学', enName: 'Test University' }, CODE)
    const b = store.addUniversity({ name: '乙大学', enName: 'Test University' }, CODE)
    expect(a.id).toBe('tu')
    expect(b.id).toBe('tu-2')

    const ids = store.readUniversities(CODE).map((u) => u.id)
    expect(new Set(ids).size).toBe(ids.length) // 无重复 id
  })

  it('手填 id 与既有冲突 → 同样自动加后缀（用户不必自己想名字）', () => {
    seed([fake(), { ...fake(), id: 'manual' }])
    const got = store.addUniversity({ name: '重名大学', enName: 'Whatever University', id: 'manual' }, CODE)
    expect(got.id).toBe('manual-2')
  })
})

describe('T3 校验与错误（中文提示，直接上 snackbar）', () => {
  it('名称为空 → 报错且不写盘', () => {
    expect(() => store.addUniversity({ name: '   ' }, CODE)).toThrow(/院校名称不能为空/)
    expect(store.readUniversities(CODE).length).toBe(1) // 未新增
  })

  it('既无手填 id 也无可用英文名 → 报错要求补填', () => {
    expect(() => store.addUniversity({ name: '无名大学' }, CODE)).toThrow(/缺少英文名称/)
  })

  it('英文名是中文时无法派生 id → 同上报错（当前的已知边界）', () => {
    expect(() => store.addUniversity({ name: '中文大学', enName: '中文名' }, CODE)).toThrow(/缺少英文名称/)
  })

  it('手填 id 含非法字符 → 清洗掉而非拒绝（结果可用，UI 会回显最终 id）', () => {
    // 清洗策略：剔除非法字符保证一定可用，而不是让用户反复试错
    const got = store.addUniversity({ name: 'X', id: 'a.b' }, CODE)
    expect(got.id).toBe('ab')
  })

  it('手填 id 全是中文（清洗后为空）→ 报错指出文件名约束', () => {
    expect(() => store.addUniversity({ name: 'X', id: '清华大学' }, CODE)).toThrow(/只允许英文字母开头/)
  })

  it('手填 id 超长 → 报长度错误（不静默截断）', () => {
    expect(() => store.addUniversity({ name: 'X', id: 'a'.repeat(40) }, CODE)).toThrow(/不能超过 32 个字符/)
  })

  it('非对象输入 → 报错', () => {
    expect(() => store.addUniversity(null as unknown as NewUniversityInput, CODE)).toThrow(/院校数据不能为空/)
  })
})

describe('T4 写库不破坏既有元信息', () => {
  it('写盘后文件含 version / updatedAt 元信息', () => {
    fs.rmSync(LIB, { force: true })
    expect(fs.existsSync(LIB)).toBe(false) // 已清空，下面必须是"新增进空库"的完整链路

    store.addUniversity({ name: '元数据大学', enName: 'Meta University' }, CODE)
    expect(fs.existsSync(LIB)).toBe(true)

    const raw = JSON.parse(fs.readFileSync(LIB, 'utf8')) as Record<string, unknown>
    expect(typeof raw.version).toBe('string')
    expect(typeof raw.updatedAt).toBe('string')
    expect(Array.isArray(raw.universities)).toBe(true)
  })

  it('连续新增两所，累计都在库里', () => {
    store.addUniversity({ name: '第一所', enName: 'First University' }, CODE)
    store.addUniversity({ name: '第二所', enName: 'Second University' }, CODE)
    const list = store.readUniversities(CODE)
    expect(list.length).toBe(3) // 1 种子 + 2 新增
    expect(list.map((u) => u.id)).toContain('fu')
    expect(list.map((u) => u.id)).toContain('su')
  })
})
