/**
 * V4.28 · 课表输入边界校验（course:replaceAll）
 * =============================================================================
 * 背景：外部代码审查指出 `course:replaceAll` 曾是全项目**最脏的输入边界却校验
 * 最弱**的通道 —— 渲染层传来的课表数组几乎不校验就整表写盘：
 *   - `raw as CourseEntry[]` 裸断言，条目每个字段都不可信；
 *   - `e.id || crypto.randomUUID()`：truthy 的**非字符串** id（数字 123、对象…）
 *     会绕过 UUID 重生成并被原样写盘；
 *   - `weekday` 可为 0/8/99/-1/'x' → 条目永不匹配任何一天，**静默丢失**；
 *   - startTime/endTime/courseName/location/teacher/periodRaw/weeksRaw 全无约束。
 *
 * ★ 本文件是**行为测试**：真跑 `validateCourseEntries`（不是源码文本断言）。
 *   断言的是「给定输入 → 得到什么结果 / 报什么错」，
 *   而不是「源码里有没有某个字符串」—— 后者对实现重构完全不敏感，
 *   只有行为断言才能在有人把校验挪位/改名/改成另一种实现时真的报警。
 *
 * ★ 硬约束 C3（周次铁律）在下面被钉死：
 *   `weeksRaw` 只作**不透明字符串**原样透传；不解析、不改写、不新增任何周次字段；
 *   渲染层夹带的未知键（如 `weeks`）不得被写进落盘对象。
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_COURSE_ENTRIES,
  MAX_COURSE_NAME_LENGTH,
  MAX_ID_LENGTH,
  MAX_SHORT_TEXT_LENGTH,
  MAX_TIME_LENGTH,
  MAX_WEEKS_RAW_LENGTH,
  validateCourseEntries
} from '../../src/lib/courseValidation'
import type { CourseEntry } from '../../src/types'

/** 固定时间戳：让 createdAt/updatedAt 的断言确定化 */
const NOW = '2026-10-26T08:00:00.000Z'

/** 一条完全合法的课表条目（所有字段都齐） */
function validEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'c-1',
    weekday: 3,
    periodRaw: '第1-2节',
    startTime: '08:00',
    endTime: '09:50',
    courseName: '高等数学',
    location: '教三-301',
    teacher: '朱圣芝',
    weeksRaw: '第1-16周',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...overrides
  }
}

/** UUID v4 形状：8-4-4-4-12，全小写十六进制，带横线，共 36 字符 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('V4.28 · validateCourseEntries · 正常路径', () => {
  it('合法数组 → ok，字段原样保留（含 id / createdAt / weeksRaw）', () => {
    const result = validateCourseEntries([validEntry()], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries).toHaveLength(1)
    const e = result.entries[0]
    expect(e.id).toBe('c-1')
    expect(e.weekday).toBe(3)
    expect(e.periodRaw).toBe('第1-2节')
    expect(e.startTime).toBe('08:00')
    expect(e.endTime).toBe('09:50')
    expect(e.courseName).toBe('高等数学')
    expect(e.location).toBe('教三-301')
    expect(e.teacher).toBe('朱圣芝')
    expect(e.weeksRaw).toBe('第1-16周')
    expect(e.createdAt).toBe('2026-09-01T00:00:00.000Z')
  })

  it('updatedAt 统一置为本次写入时间戳（不沿用入参的旧值）', () => {
    const result = validateCourseEntries([validEntry({ updatedAt: '1999-01-01T00:00:00.000Z' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].updatedAt).toBe(NOW)
  })

  it('空数组 → ok，entries 为空数组（清空课表是合法操作）', () => {
    const result = validateCourseEntries([], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries).toEqual([])
  })

  it('多条目全部保留，顺序不变', () => {
    const result = validateCourseEntries(
      [validEntry({ id: 'a', weekday: 1 }), validEntry({ id: 'b', weekday: 7 })],
      NOW
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.map((e) => e.id)).toEqual(['a', 'b'])
    expect(result.entries.map((e) => e.weekday)).toEqual([1, 7])
  })
})

describe('V4.28 · validateCourseEntries · raw 必须是数组', () => {
  it.each([
    ['对象', { weekday: 1 }],
    ['字符串', 'course'],
    ['null', null],
    ['undefined', undefined],
    ['数字', 42],
    ['布尔', true]
  ])('raw 是 %s → 报错「参数必须为 CourseEntry 数组」', (_label, raw) => {
    const result = validateCourseEntries(raw, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('CourseEntry 数组')
  })
})

describe('V4.28 · validateCourseEntries · weekday 值域（静默丢失的根因）', () => {
  it.each([0, 8, 99, -1])('weekday = %s → 报错，且错误信息含条目序号', (weekday) => {
    const result = validateCourseEntries([validEntry({ weekday })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain('weekday')
    expect(result.error).toContain('1-7')
    expect(result.error).toContain(String(weekday))
  })

  it.each([1.5, 2.7, Number.NaN])('weekday = %s（非整数）→ 报错', (weekday) => {
    const result = validateCourseEntries([validEntry({ weekday })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('weekday')
  })

  it("weekday = '3'（字符串）→ 报错，不做静默转数字", () => {
    const result = validateCourseEntries([validEntry({ weekday: '3' })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain('weekday')
    expect(result.error).toContain('1-7')
  })

  it('weekday = null → 报错', () => {
    const result = validateCourseEntries([validEntry({ weekday: null })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('weekday')
  })

  it('第 3 条的 weekday 越界 → 错误信息里的序号是 3 不是 1', () => {
    const result = validateCourseEntries(
      [validEntry({ weekday: 1 }), validEntry({ weekday: 2 }), validEntry({ weekday: 99 })],
      NOW
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 3 条课表')
    expect(result.error).not.toContain('第 1 条课表')
  })

  it.each([1, 2, 3, 4, 5, 6, 7])('weekday = %s（合法值域内）→ 通过', (weekday) => {
    const result = validateCourseEntries([validEntry({ weekday })], NOW)
    expect(result.ok).toBe(true)
  })
})

describe('V4.28 · validateCourseEntries · id 归一化（旧实现漏掉的洞）', () => {
  it('id 缺失 → 自动生成 UUID', () => {
    const entry = validEntry()
    delete entry.id
    const result = validateCourseEntries([entry], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toMatch(UUID_RE)
    expect(result.entries[0].id).toHaveLength(36)
  })

  it('id 为空串 → 自动生成 UUID', () => {
    const result = validateCourseEntries([validEntry({ id: '' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toMatch(UUID_RE)
  })

  it('id 为纯空白串 → 自动生成 UUID', () => {
    const result = validateCourseEntries([validEntry({ id: '   ' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toMatch(UUID_RE)
  })

  it('★ id 是数字 123（truthy 非字符串）→ 必须被替换成字符串 UUID（旧实现会原样写盘）', () => {
    const result = validateCourseEntries([validEntry({ id: 123 })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const id = result.entries[0].id
    expect(typeof id).toBe('string')
    expect(id).not.toBe(123)
    expect(id).toMatch(UUID_RE)
    expect(id).toHaveLength(36)
  })

  it('★ id 是对象（truthy 非字符串）→ 必须被替换成字符串 UUID', () => {
    const result = validateCourseEntries([validEntry({ id: { evil: true } })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const id = result.entries[0].id
    expect(typeof id).toBe('string')
    expect(id).toMatch(UUID_RE)
  })

  it('id 是布尔 true → 自动生成 UUID', () => {
    const result = validateCourseEntries([validEntry({ id: true })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toMatch(UUID_RE)
  })

  it('id 是合法字符串 → 原样保留（不被 UUID 覆盖）', () => {
    const result = validateCourseEntries([validEntry({ id: 'manual-1700000000000-123456' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toBe('manual-1700000000000-123456')
  })

  it(`id 超长（> ${MAX_ID_LENGTH}）→ 重新生成 UUID`, () => {
    const result = validateCourseEntries([validEntry({ id: 'x'.repeat(MAX_ID_LENGTH + 1) })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].id).toMatch(UUID_RE)
  })
})

describe('V4.28 · validateCourseEntries · createdAt / updatedAt 归一化', () => {
  it('★ createdAt 是数字 → 被替换成字符串时间戳（旧实现会原样保留数字）', () => {
    const result = validateCourseEntries([validEntry({ createdAt: 1700000000000 })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const createdAt = result.entries[0].createdAt
    expect(typeof createdAt).toBe('string')
    expect(createdAt).toBe(NOW)
  })

  it('createdAt 是对象 → 被替换成字符串时间戳', () => {
    const result = validateCourseEntries([validEntry({ createdAt: { t: 1 } })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].createdAt).toBe(NOW)
  })

  it('createdAt 缺失 → 补当前时间戳', () => {
    const entry = validEntry()
    delete entry.createdAt
    const result = validateCourseEntries([entry], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].createdAt).toBe(NOW)
  })

  it('createdAt 是空串 → 补当前时间戳', () => {
    const result = validateCourseEntries([validEntry({ createdAt: '' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].createdAt).toBe(NOW)
  })

  it('createdAt 是合法 ISO 字符串 → 原样保留', () => {
    const result = validateCourseEntries([validEntry({ createdAt: '2026-01-02T03:04:05.678Z' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].createdAt).toBe('2026-01-02T03:04:05.678Z')
  })
})

describe('V4.28 · validateCourseEntries · courseName', () => {
  it(`courseName 长度 ${MAX_COURSE_NAME_LENGTH + 1} → 报错`, () => {
    const result = validateCourseEntries(
      [validEntry({ courseName: '课'.repeat(MAX_COURSE_NAME_LENGTH + 1) })],
      NOW
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain('courseName')
    expect(result.error).toContain(String(MAX_COURSE_NAME_LENGTH))
  })

  it(`courseName 长度恰好 ${MAX_COURSE_NAME_LENGTH} → 通过`, () => {
    const result = validateCourseEntries(
      [validEntry({ courseName: '课'.repeat(MAX_COURSE_NAME_LENGTH) })],
      NOW
    )
    expect(result.ok).toBe(true)
  })

  it('courseName 是数字 → 报错（不是字符串）', () => {
    const result = validateCourseEntries([validEntry({ courseName: 123 })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('courseName')
    expect(result.error).toContain('字符串')
  })

  it('★ courseName 为空串 → 允许（渲染层手动新增行就是空名草稿，不得判死合法导入）', () => {
    const result = validateCourseEntries([validEntry({ courseName: '' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].courseName).toBe('')
  })
})

describe('V4.28 · validateCourseEntries · startTime / endTime', () => {
  it.each([
    ['startTime', 'startTime'],
    ['endTime', 'endTime']
  ])('%s 是数字 → 报错', (field) => {
    const result = validateCourseEntries([validEntry({ [field]: 800 })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain(field)
    expect(result.error).toContain('字符串')
  })

  it.each([
    ['startTime', 'startTime'],
    ['endTime', 'endTime']
  ])('%s 是 null → 报错', (field) => {
    const result = validateCourseEntries([validEntry({ [field]: null })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain(field)
  })

  it.each([
    ['startTime', 'startTime'],
    ['endTime', 'endTime']
  ])('%s 缺失 → 报错', (field) => {
    const entry = validEntry()
    delete entry[field]
    const result = validateCourseEntries([entry], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain(field)
  })

  it(`startTime 长度 > ${MAX_TIME_LENGTH} → 报错`, () => {
    const result = validateCourseEntries([validEntry({ startTime: '8'.repeat(MAX_TIME_LENGTH + 1) })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('startTime')
    expect(result.error).toContain(String(MAX_TIME_LENGTH))
  })

  it('startTime 不是 HH:mm（如 "第一节"）→ 报错', () => {
    const result = validateCourseEntries([validEntry({ startTime: '第一节' })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('startTime')
    expect(result.error).toContain('HH:mm')
  })

  it('startTime 越界（25:00）→ 报错', () => {
    const result = validateCourseEntries([validEntry({ startTime: '25:00' })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('startTime')
  })

  it('startTime / endTime 为空串 → 允许（解析器在节次映射未覆盖时产出空串 + 提示）', () => {
    const result = validateCourseEntries(
      [validEntry({ startTime: '', endTime: '', periodRaw: '第3节' })],
      NOW
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].startTime).toBe('')
    expect(result.entries[0].endTime).toBe('')
  })

  it('startTime 为 H:mm（单数字小时，来自作息映射表）→ 允许', () => {
    const result = validateCourseEntries([validEntry({ startTime: '8:00', endTime: '9:50' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].startTime).toBe('8:00')
  })
})

describe('V4.28 · validateCourseEntries · 可选字段', () => {
  it.each([
    ['location', 'location'],
    ['teacher', 'teacher'],
    ['periodRaw', 'periodRaw'],
    ['weeksRaw', 'weeksRaw']
  ])('%s 是数字 → 报错', (field) => {
    const result = validateCourseEntries([validEntry({ [field]: 42 })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain(field)
    expect(result.error).toContain('字符串')
  })

  it('可选字段 undefined → 结果里不含该键（不是 undefined 值，是根本没有这个键）', () => {
    const result = validateCourseEntries(
      [validEntry({ location: undefined, teacher: undefined, periodRaw: undefined, weeksRaw: undefined })],
      NOW
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const e = result.entries[0]
    expect(Object.keys(e)).not.toContain('location')
    expect(Object.keys(e)).not.toContain('teacher')
    expect(Object.keys(e)).not.toContain('periodRaw')
    expect(Object.keys(e)).not.toContain('weeksRaw')
    expect('location' in e).toBe(false)
  })

  it('可选字段未提供（键本身不存在）→ 结果里同样不含该键', () => {
    const entry = validEntry()
    delete entry.location
    delete entry.teacher
    delete entry.periodRaw
    delete entry.weeksRaw
    const result = validateCourseEntries([entry], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.entries[0]).sort()).toEqual(
      ['courseName', 'createdAt', 'endTime', 'id', 'startTime', 'updatedAt', 'weekday']
    )
  })

  it(`location 超长（> ${MAX_SHORT_TEXT_LENGTH}）→ 报错`, () => {
    const result = validateCourseEntries(
      [validEntry({ location: '教'.repeat(MAX_SHORT_TEXT_LENGTH + 1) })],
      NOW
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('location')
    expect(result.error).toContain(String(MAX_SHORT_TEXT_LENGTH))
  })

  it(`weeksRaw 超长（> ${MAX_WEEKS_RAW_LENGTH}）→ 报错`, () => {
    const result = validateCourseEntries(
      [validEntry({ weeksRaw: '周'.repeat(MAX_WEEKS_RAW_LENGTH + 1) })],
      NOW
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('weeksRaw')
    expect(result.error).toContain(String(MAX_WEEKS_RAW_LENGTH))
  })

  it('可选字段为空串 → 保留为空串（是字符串即合法，不擅自丢弃用户输入）', () => {
    const result = validateCourseEntries([validEntry({ location: '', teacher: '' })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].location).toBe('')
    expect(result.entries[0].teacher).toBe('')
  })
})

describe('V4.28 · 硬约束 C3 · 周次只允许 weeksRaw 一个字段', () => {
  it('★ weeksRaw 原样保留，不被解析、不被改写', () => {
    const raw = '第1-16周(单)'
    const result = validateCourseEntries([validEntry({ weeksRaw: raw })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries[0].weeksRaw).toBe(raw)
  })

  it('★ weeksRaw 是各种形态的原文串时，一律原样透传（不归一化、不展开成区间）', () => {
    for (const raw of ['1-16周', '单周', '双周', '第1,3,5-7周', '前八周', '后八周', '第01-16周(单)']) {
      const result = validateCourseEntries([validEntry({ weeksRaw: raw })], NOW)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.entries[0].weeksRaw).toBe(raw)
    }
  })

  it('★ 归一化后的对象键集合与输入一致（不新增任何字段）', () => {
    const input = validEntry()
    const result = validateCourseEntries([input], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.entries[0]).sort()).toEqual(Object.keys(input).sort())
  })

  it('★ 落盘对象里没有任何新增的周次字段名（weeks / weekList / parsedWeeks / weekStart…）', () => {
    const result = validateCourseEntries([validEntry()], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const keys = Object.keys(result.entries[0])
    // 「周次字段」= 表达"第几周"的字段；weekday 是"星期几"，是 CourseEntry 合法既有字段，不属于周次
    const weekCountKeyRe = /^(weeks|weekList|weekRange|weekStart|weekEnd|weeksRaw|weeksParsed|parsedWeeks|weekNo|weekNum)$/
    const weekish = keys.filter((k) => weekCountKeyRe.test(k) && k !== 'weeksRaw')
    expect(weekish, `不该出现除 weeksRaw 外的周次字段：${weekish.join(',')}`).toEqual([])
    // 全库唯一允许的周次字段
    expect(keys.filter((k) => /week/i.test(k) && k !== 'weekday')).toEqual(['weeksRaw'])
  })

  it('★ 渲染层夹带的未知周次字段（weeks 数组）不得被写进落盘对象', () => {
    const result = validateCourseEntries(
      [validEntry({ weeks: [1, 3, 5], weekList: ['1'], parsedWeeks: { a: 1 } })],
      NOW
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const keys = Object.keys(result.entries[0])
    expect(keys).not.toContain('weeks')
    expect(keys).not.toContain('weekList')
    expect(keys).not.toContain('parsedWeeks')
    // 未知的普通字段同样不得落盘
    expect(keys.sort()).toEqual([
      'courseName',
      'createdAt',
      'endTime',
      'id',
      'location',
      'periodRaw',
      'startTime',
      'teacher',
      'updatedAt',
      'weekday',
      'weeksRaw'
    ])
  })
})

describe('V4.28 · validateCourseEntries · 元素类型与规模', () => {
  it.each([
    ['null', null],
    ['数组', []],
    ['字符串', 'x'],
    ['数字', 1],
    ['布尔', false]
  ])('数组元素是 %s → 报错（必须是对象）', (_label, item) => {
    const result = validateCourseEntries([item], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 1 条课表')
    expect(result.error).toContain('对象')
  })

  it(`数组长度 ${MAX_COURSE_ENTRIES + 1} → 报错`, () => {
    const many = Array.from({ length: MAX_COURSE_ENTRIES + 1 }, (_, i) => validEntry({ id: `c-${i}` }))
    const result = validateCourseEntries(many, NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain(String(MAX_COURSE_ENTRIES))
  })

  it(`数组长度恰好 ${MAX_COURSE_ENTRIES} → 通过`, () => {
    const many = Array.from({ length: MAX_COURSE_ENTRIES }, (_, i) => validEntry({ id: `c-${i}` }))
    const result = validateCourseEntries(many, NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries).toHaveLength(MAX_COURSE_ENTRIES)
  })

  it('第 2 条元素是 null → 错误信息序号是 2', () => {
    const result = validateCourseEntries([validEntry(), null], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('第 2 条课表')
  })
})

describe('V4.28 · validateCourseEntries · 结果可直接落盘', () => {
  it('返回的 entries 满足 CourseEntry 类型约束（weekday 是 1-7 联合类型）', () => {
    const result = validateCourseEntries([validEntry({ weekday: 5 })], NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const e: CourseEntry = result.entries[0]
    const wd: 1 | 2 | 3 | 4 | 5 | 6 | 7 = e.weekday
    expect(wd).toBe(5)
  })

  it('错误信息不泄露整段无关内容（不回显整个对象）', () => {
    const result = validateCourseEntries([validEntry({ weekday: 99, courseName: 'x'.repeat(50) })], NOW)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.length).toBeLessThan(200)
    expect(result.error).toContain('99')
  })
})
