/**
 * QA · 「所在学校」选项来源与专业解耦（0816 测绘专业校级假日失效修复）
 *
 * Bug：0816（测绘科学与技术）院校库里没有北京交通大学，而首屏引导与设置页的
 *      「所在学校」下拉选项**只从当前专业院校库取** → 测绘用户在 UI 上根本
 *      选不到自己学校 → 种子 holidays-cn.json 的 `schoolLayer`（10 条校级差异：
 *      校庆停课 9/9-9/10、秋假 9/28-9/30 等）永远匹配不上 → 全部失效。
 *
 * 修复：选项来源改为「已选值 ∪ 当前专业院校库 ∪ **校级假日已知院校**」，
 *      校级假日已知院校取自种子 `holidays-cn.json` 的 `schoolLayer.school`
 *      （随既有 `holiday:get` 快照的 `schoolLayerSchool` 字段下发，**未新增 IPC 通道**）。
 *
 * ★ 本文件同时锁住两条不变量：
 *   ① 校级假日已知院校不在 0816 库里，也必须出现在选项中（解耦生效）
 *   ② 院校库本身语义不变 —— 0816 库仍然是 47 所，仍不含北交大（不得为了修 bug 污染种子）
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { buildSchoolOptions } from '../../src/lib/schoolOptions'
import { composeHolidaySnapshot } from '../../src/lib/holiday'
import type { University, UniversityLibrary } from '../../src/types'
import { readyDisciplineCodes } from '../helpers/discipline-expectations'

import { REPO_ROOT } from '../paths'
const PUBLIC_DIR = path.resolve(REPO_ROOT, 'public')

function readLib(code: string): UniversityLibrary {
  return JSON.parse(fs.readFileSync(path.resolve(PUBLIC_DIR, `universities-${code}.json`), 'utf-8')) as UniversityLibrary
}
/** 按专业码缓存校名列表：本文件多处做 O(院校数 × 专业数) 的重名比对，
 *  每次重读 JSON 在 vitest 3 的并行度下会把单用例顶过 5s 默认超时。 */
const namesCache = new Map<string, string[]>()
const namesOf = (code: string): string[] => {
  const hit = namesCache.get(code)
  if (hit) return hit
  const names = (readLib(code).universities as University[]).map((u) => u.name)
  namesCache.set(code, names)
  return names
}

/**
 * 已有真实院校库的专业码（V5.2 目录扩至 56 个后，空库专业不能参与校名并集）。
 */
const ALL_CODES = readyDisciplineCodes()

/** 与 src/lib/schoolOptions.ts 同一个比较器；测试侧独立构造以免「实现改了断言也跟着改」 */
const collator = new Intl.Collator('zh-CN')

const seed = JSON.parse(fs.readFileSync(path.resolve(PUBLIC_DIR, 'holidays-cn.json'), 'utf-8')) as {
  schoolLayer?: { enabled?: boolean; school?: string; differences?: unknown[] }
}
const SCHOOL_LAYER_SCHOOL = seed.schoolLayer?.school ?? ''

/** 与 electron/store.ts readHolidaySnapshot() 同构的调用（学期 2026-09-07 起 18 周） */
const snapFor = (school?: string): ReturnType<typeof composeHolidaySnapshot> =>
  composeHolidaySnapshot(seed, null, '2026-09-07', '2027-01-10', school)

describe('QA 所在学校选项：与专业库解耦（0816 场景）', () => {
  it('校级假日已知院校取自种子数据（不是 UI 硬编码）', () => {
    // 名单必须来自 holidays-cn.json 的 schoolLayer.school
    expect(SCHOOL_LAYER_SCHOOL).toBe('北京交通大学')
    expect(seed.schoolLayer?.enabled).not.toBe(false)
    expect((seed.schoolLayer?.differences ?? []).length).toBeGreaterThan(0)
  })

  it('★ 0816 库确实不含该校的 bug 前提成立（否则本测试无意义）', () => {
    const n0816 = namesOf('0816')
    // ★ V6 40 人上限回缩后 0816 为 39 所；写成「≤40 且非空」不随库规模漂移
    expect(n0816.length).toBeGreaterThan(0)
    expect(n0816.length).toBeLessThanOrEqual(40)
    expect(n0816).not.toContain(SCHOOL_LAYER_SCHOOL)
    // 对照：0810 / 0812 / 0839 三库都含 → 测绘用户是唯一的受害者
    expect(namesOf('0810')).toContain(SCHOOL_LAYER_SCHOOL)
    expect(namesOf('0812')).toContain(SCHOOL_LAYER_SCHOOL)
    expect(namesOf('0839')).toContain(SCHOOL_LAYER_SCHOOL)
  })

  it('★ 0816 用户能选到北京交通大学 —— 选项来源已与专业解耦', () => {
    const n0816 = namesOf('0816')
    const options = buildSchoolOptions(n0816, undefined, snapFor(undefined).schoolLayerSchool)
    // 测绘库院校仍在（专业库语义不变），另加不在库内的该校 1 所。
    // ★ 只断言「库内数量 + 1」不硬编码总数：库规模随口径调整时不会出现假红。
    expect(options).toHaveLength(n0816.length + 1)
    expect(options.length).toBeGreaterThan(0)
    expect(options.length).toBeLessThanOrEqual(41)
    expect(options).toContain('武汉大学')
    // ★ 关键断言：不在 0816 库里的该校也必须出现
    expect(options).toContain(SCHOOL_LAYER_SCHOOL)
  })

  it('快照的 schoolLayerSchool 与是否选中该校无关（未选该校时也要能拿到名单）', () => {
    // 这正是「不需要新增 IPC 通道」的关键：老快照里就带着名单
    expect(snapFor(undefined).schoolLayerSchool).toBe(SCHOOL_LAYER_SCHOOL)
    expect(snapFor('武汉大学').schoolLayerSchool).toBe(SCHOOL_LAYER_SCHOOL)
    expect(snapFor(SCHOOL_LAYER_SCHOOL).schoolLayerSchool).toBe(SCHOOL_LAYER_SCHOOL)
  })

  it('端到端：0816 用户选中该校后，10 条校级假日差异真正生效', () => {
    const withoutSchool = snapFor('武汉大学').days
    const withSchool = snapFor(SCHOOL_LAYER_SCHOOL).days

    // 校庆停课 9/9 与秋假首日 9/28：未选该校时不存在，选了之后 origin === 'school'
    expect(withoutSchool['2026-09-09']).toBeUndefined()
    expect(withSchool['2026-09-09']?.origin).toBe('school')
    expect(withoutSchool['2026-09-28']).toBeUndefined()
    expect(withSchool['2026-09-28']?.origin).toBe('school')

    // 差异条数 = 种子里声明的条数（实测 10 条校级差异）
    const schoolDays = Object.values(withSchool).filter((d) => d.origin === 'school')
    expect(schoolDays).toHaveLength((seed.schoolLayer?.differences ?? []).length)
  })
})

describe('QA 所在学校选项：buildSchoolOptions 纯函数行为', () => {
  it('去重：已选值 / 院校库 / 校级假日三处同名只保留一项', () => {
    const opts = buildSchoolOptions(['甲大学', '乙大学'], '甲大学', '甲大学')
    expect(opts).toEqual(['甲大学', '乙大学'])
  })

  it('已选值恒可见（即使它已不在院校库中）；V4.3 起位置由拼音序决定，不再强制置顶', () => {
    const opts = buildSchoolOptions(['乙大学'], '早已不在库中的丙大学', '北京交通大学')
    expect(opts).toContain('早已不在库中的丙大学')
    //★ V4.3 之前这里是 expect(opts[0]).toBe('早已不在库中的丙大学')（恒置顶）。
    //   加拼音排序后置顶会破坏整体有序性，故改为「必须在列表里 + 整体有序」。
    expect(opts).toHaveLength(3)
    expect(opts).toEqual([...opts].sort(collator.compare))
  })

  it('剔除空串 / 纯空白 / 非字符串项（脏数据不炸选项）', () => {
    const opts = buildSchoolOptions(['', '   ', '甲大学', null, undefined], '  ', '  \t ')
    expect(opts).toEqual(['甲大学'])
  })

  it('校级假日名为空串（种子无校级层）→ 退化为纯院校库行为，不凭空造选项', () => {
    const n0816 = namesOf('0816')
    expect(buildSchoolOptions(n0816, undefined, '')).toEqual([...n0816].sort(collator.compare))
    expect(buildSchoolOptions(n0816, undefined, undefined)).toEqual([...n0816].sort(collator.compare))
  })

  it('★ 结果按拼音序（不是传入顺序）', () => {
    // 传入顺序刻意是乱的：丙、甲、乙、丁 → 拼音序应为 丁(bing) 丙(bing) 甲(jia) 乙(yi)
    const opts = buildSchoolOptions(['甲', '乙'], '丙', '丁')
    expect(opts).toEqual(['丙', '丁', '甲', '乙'])
    //码位序（默认 sort）会把「丁」排在「丙」前面吗？—— 会。这条断言就是在区分两者。
    expect([...['丙', '甲', '乙', '丁']].sort()).not.toEqual(opts)
  })

  it('★ 已选值即使不在院校库中也仍在选项里（排序后位置由拼音决定）', () => {
    const opts = buildSchoolOptions(['乙大学'], '早已不在库中的丙大学', '北京交通大学')
    expect(opts).toContain('早已不在库中的丙大学')
    expect(opts).toContain('乙大学')
    expect(opts).toContain('北京交通大学')
    expect(opts).toHaveLength(3)
    //整体仍然有序
    expect(opts).toEqual([...opts].sort(collator.compare))
  })
})

/**
 * ★ V4.3 新需求：新用户选学校要包含**所有专业所有学校**（去重后），且按拼音排序。
 *
 * 背景：选项来源原为「当前专业院校库」，新用户若在引导里选到了别的专业的好学校，
 * 该校根本不在选项里 → 只能手填（而手填的名字若与库中写法不一致，校级假日就匹配不上）。
 */
describe('QA 所在学校选项：全专业并集 + 拼音序', () => {
  /** 各专业种子院校的校名并集（去重） */
  const unionNames = (): string[] => {
    const out: string[] = []
    for (const code of ALL_CODES) for (const n of namesOf(code)) if (!out.includes(n)) out.push(n)
    return out
  }

  it('★ 并集覆盖全部专业的校名，且各专业校名都进得来（规模派生）', () => {
    const union = unionNames()
    // 派生：并集规模 = 各专业校名去重后的总数 —— 随专业增减自动跟随
    const expected = new Set<string>()
    for (const code of ALL_CODES) for (const n of namesOf(code)) expected.add(n)
    expect(union).toHaveLength(expected.size)
    for (const code of ALL_CODES) {
      for (const n of namesOf(code)) expect(union, `${code} 的 ${n} 应在并集里`).toContain(n)
    }
  })

  it('★ 只在测绘（0816）出现的院校也能选到 —— 测绘用户不必切专业就能选到', () => {
    const only0816 = namesOf('0816').filter((n) => !namesOf('0810').includes(n))
    expect(only0816.length).toBeGreaterThan(0)
    // 用默认专业 0810 的库当输入，也必须能选到测绘独有的院校
    const opts = buildSchoolOptions(unionNames(), undefined, undefined)
    for (const n of only0816) expect(opts, `测绘独有院校 ${n} 应可选`).toContain(n)
  })

  it('★ 只在网安（0839）出现的院校也能选到', () => {
    const only0839 = namesOf('0839').filter((n) => !namesOf('0810').includes(n))
    expect(only0839.length).toBeGreaterThan(0)
    const opts = buildSchoolOptions(unionNames(), undefined, undefined)
    for (const n of only0839) expect(opts, `网安独有院校 ${n} 应可选`).toContain(n)
  })

  it('★ 跨专业重名的校名只出现一次（去重先于排序）', () => {
    const union = unionNames()
    // 跨专业重名的校名（如北京邮电大学同时在 0810 / 0839）—— 数量派生，不写死
    const dupes = union.filter((n) => ALL_CODES.filter((c) => namesOf(c).includes(n)).length > 1)
    // 不变量：确实存在跨专业重名（否则这条用例会退化成空集恒真）
    expect(dupes.length).toBeGreaterThan(0)
    const opts = buildSchoolOptions(union, undefined, undefined)
    // 去重后选项数必须等于并集规模（重名不得重复出现）
    expect(opts).toHaveLength(union.length)
    for (const n of dupes) {
      expect(opts.filter((x) => x === n), `${n} 应只出现一次`).toHaveLength(1)
    }
  })

  it('★ 结果整体严格按拼音序（相邻对逐一断言）', () => {
    const opts = buildSchoolOptions(unionNames(), undefined, undefined)
    for (let i = 1; i < opts.length; i += 1) {
      expect(
        collator.compare(opts[i - 1]!, opts[i]!),
        `${opts[i - 1]} 应排在 ${opts[i]} 之前`
      ).toBeLessThanOrEqual(0)
    }
  })

  it('★ 结果的前若干项确实是拼音序（证明不是原名次序）', () => {
    const opts = buildSchoolOptions(unionNames(), undefined, undefined)
    // 派生：前 8 项必须**逐字等于**并集按同一比较器排出来的前 8 项 ——
    //   既证明排序确实是拼音序（而非原名/名次序），又不写死具体是哪几所
    const expectedHead = [...unionNames()].sort(collator.compare).slice(0, 8)
    expect(opts.slice(0, 8)).toEqual(expectedHead)
    // 不变量：前 8 项确实存在（否则这条用例会退化成空集恒真）
    expect(opts.length).toBeGreaterThanOrEqual(8)
    // ★ 反证：种子里的原始次序不是这样（原来是证据库名次，清华在第一位）
    expect(namesOf('0810')[0]).not.toBe(opts[0])
  })

  it('★ 用户已选值不在全专业并集里时，仍出现在选项中（否则 MUI Select 值会消失）', () => {
    const union = unionNames()
    const 手填 = '我家附近的大学'
    expect(union).not.toContain(手填)
    const opts = buildSchoolOptions(union, 手填, undefined)
    expect(opts).toContain(手填)
    // 派生：并集 + 手填这一项 = 选项总数（规模随专业增减自动跟随）
    expect(opts).toHaveLength(union.length + 1)
    // 且整体依然有序（它被排到拼音位，不在第一位）
    expect(opts).toEqual([...opts].sort(collator.compare))
    expect(opts[0]).not.toBe(手填)
  })

  it('★ 校级假日院校即使不在并集里也保留（解耦语义不被排序破坏）', () => {
    const opts = buildSchoolOptions(namesOf('0810'), undefined, SCHOOL_LAYER_SCHOOL)
    expect(opts).toContain(SCHOOL_LAYER_SCHOOL)
  })

  it('全空 / 空数组 → 返回空数组，不炸', () => {
    expect(buildSchoolOptions([], undefined, undefined)).toEqual([])
    expect(buildSchoolOptions([], '', '')).toEqual([])
  })

  it('含 null / undefined / 空白项的脏输入被剔除，且不破坏排序', () => {
    const opts = buildSchoolOptions(['北京大学', null, undefined, '', '  ', '安徽大学'], undefined, '  ')
    expect(opts).toEqual(['安徽大学', '北京大学'])
  })
})
