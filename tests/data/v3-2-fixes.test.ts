/**
 * V3.2 终审后修复回归（QA DEFECT-1 / DEFECT-2）
 *
 * DEFECT-1（用户裁决「本次切换优先」）：当日 dayPick 优先级**高于** pin。
 *   点「切换院校」→ 立即切到轮换池下一所（哪怕此刻有激活 pin），pin 四字段一字不动，
 *   跨日后 dayPick 失效 → 回到 pin / 日期哈希轮换。
 * DEFECT-2（脏数据防护）：periodTimes 元素为 null / 非对象 / 缺 start|end / periods 非法时，
 *   ① rowIndexForCourse 绝不抛错（渲染层只允许降级不允许白屏）
 *   ② readSettings 入口校验 → 整体回落确认的 7 段作息
 */
import { setTestRoot } from '../test-root'
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CourseEntry, PeriodMapping, UniversityLibrary } from '../../src/types'
import { DEFAULT_PERIOD_TIMES, normalizePeriodTimes, StoreService } from '../../electron/store'
import {
  buildTodayUniversity,
  pinUniversity,
  pickForDate,
  resolveCurrentUniversity,
  rotationPool,
  switchToNextUniversity
} from '../../electron/universityService'
import { buildRows, rowIndexForCourse, TIMETABLE_ROW_COUNT } from '../../src/lib/timetableRows'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = JSON.parse(fs.readFileSync(path.resolve(here, '../../public/universities.json'), 'utf-8')) as UniversityLibrary

// 独占 userData 目录，避免与并行跑的其他测试文件互相覆盖
setTestRoot('v3-2-fixes')

const store = new StoreService()
const POOL = rotationPool(lib.universities)

/** 每个用例前重置：种子院校库 + 空 pin + 无 dayPick */
function reset(): void {
  store.writeUniversities(lib.universities)
  store.writeUniversityState({
    version: 1,
    pin: { universityId: null, duration: null, pinnedOn: null, expiresOn: null },
    photos: [],
    lastPhotoAttemptOn: {},
    photoIndex: {},
    lastLibraryUpdatedAt: null,
    lastQsRefreshedYear: null,
    qsRefreshDue: false
  })
}

beforeEach(() => {
  reset()
})

/* =================================================================================
 * DEFECT-1：当日切换优先于 pin
 * ================================================================================= */

describe('v3.2 DEFECT-1 · 有激活 pin 时点「切换院校」立即生效', () => {
  it('pin forever 锁 sysu（不在轮换池内）→ uni:next 返回轮换池首所，且绝不写 pin', async () => {
    // 前置：sysu 在库中但不在轮换池 → 顺序切换退化为「取池首」
    expect(lib.universities.some((u) => u.id === 'sysu')).toBe(true)
    expect(POOL.some((u) => u.id === 'sysu')).toBe(false)
    expect(POOL.length).toBeGreaterThan(1)

    const pin = pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    const before = store.readUniversityState().pin

    const t = await switchToNextUniversity(store, '2026-09-30')
    const after = store.readUniversityState()

    // ① 返回值 = 轮换池下一所（sysu 不在池内 → 池首），绝不是原 pin 的 sysu
    expect(t.university.id).toBe(POOL[0].id)
    expect(t.university.id).not.toBe('sysu')
    // ② dayPick 写入正确
    expect(after.dayPick).toEqual({ date: '2026-09-30', universityId: POOL[0].id })
    // ③ pin 四字段一字不动（绝不写锁定）
    expect(after.pin).toEqual(before)
    expect(after.pin?.universityId).toBe('sysu')
    expect(after.pin?.duration).toBe('forever')
    expect(pin.universityId).toBe('sysu')
    // ④ 当日展示源 = dayPick（isPinned=false，界面不会谎报「已锁定」）
    expect(t.isPinned).toBe(false)
  })

  it('pin 锁池内院校 → uni:next 严格取「池中下一所」，不跳号不回头', async () => {
    const poolIdx = POOL.findIndex((u) => u.inRotation === true)
    const pinnedId = POOL[poolIdx].id
    pinUniversity(store, pinnedId, 'forever', '2026-09-30')

    const t = await switchToNextUniversity(store, '2026-09-30')
    const expected = POOL[(poolIdx + 1) % POOL.length].id
    expect(t.university.id).toBe(expected)
    expect(store.readUniversityState().pin?.universityId).toBe(pinnedId)
  })

  it('跨到明天 → dayPick 失效，结果回到 pin 的院校且 isPinned=true', async () => {
    pinUniversity(store, 'sysu', 'forever', '2026-09-30')
    await switchToNextUniversity(store, '2026-09-30')
    expect(store.readUniversityState().dayPick?.universityId).toBe(POOL[0].id)

    const tomorrow = await buildTodayUniversity(store, '2026-10-01')
    expect(tomorrow.university.id).toBe('sysu')
    expect(tomorrow.isPinned).toBe(true)
    // 跨日的 dayPick 被清理写回
    expect(store.readUniversityState().dayPick).toBeNull()
  })

  it('无 pin 时行为与修复前一致（回归）：切到日期哈希结果的下一所', async () => {
    const today = '2026-09-30'
    const rotationId = pickForDate(today, POOL)?.id ?? null
    const expected = POOL[(POOL.findIndex((u) => u.id === rotationId) + 1) % POOL.length].id

    const t = await switchToNextUniversity(store, today)
    expect(t.university.id).toBe(expected)
    expect(t.isPinned).toBe(false)
    expect(store.readUniversityState().dayPick).toEqual({ date: today, universityId: expected })
  })

  it('resolveCurrentUniversity 纯函数：同日 dayPick 压过 pin，跨日回落到 pin', () => {
    const state = {
      version: 1,
      pin: { universityId: 'sysu', duration: 'forever' as const, pinnedOn: '2026-09-30', expiresOn: null },
      photos: [],
      lastPhotoAttemptOn: {},
      photoIndex: {},
      lastLibraryUpdatedAt: null,
      lastQsRefreshedYear: null,
      qsRefreshDue: false,
      dayPick: { date: '2026-09-30', universityId: POOL[0].id }
    }
    const same = resolveCurrentUniversity(state, lib.universities, POOL, '2026-09-30')
    expect(same.source).toBe('dayPick')
    expect(same.university?.id).toBe(POOL[0].id)

    const nextDay = resolveCurrentUniversity(state, lib.universities, POOL, '2026-10-01')
    expect(nextDay.source).toBe('pin')
    expect(nextDay.university?.id).toBe('sysu')
  })
})

/* =================================================================================
 * DEFECT-2：periodTimes 脏元素防护
 * ================================================================================= */

/** 造一门第 3 大节的课（12:10-14:00 附近的真实作息） */
function makeCourse(start: string, end: string, periodRaw?: string): CourseEntry {
  return {
    id: 'c1',
    weekday: 1,
    periodRaw,
    startTime: start,
    endTime: end,
    courseName: '信号与系统',
    location: 'A101',
    teacher: '张老师',
    weeksRaw: '1-16周',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z'
  }
}

describe('v3.2 DEFECT-2 · periodTimes 脏元素不崩、恒 7 行', () => {
  const dirtyCases: Array<{ name: string; value: unknown }> = [
    { name: '全 null（长度 7）', value: [null, null, null, null, null, null, null] },
    { name: '全 undefined（长度 7）', value: [undefined, undefined, undefined, undefined, undefined, undefined, undefined] },
    { name: '非对象（字符串 / 数字 / 布尔）', value: ['x', 1, true, {}, [], null, undefined] },
    { name: '缺 start（长度 7）', value: Array.from({ length: 7 }, () => ({ periods: [1, 2], end: '09:50' })) },
    { name: '缺 end（长度 7）', value: Array.from({ length: 7 }, () => ({ periods: [1, 2], start: '08:00' })) },
    { name: 'periods 非法（长度 1 / 非数字）', value: Array.from({ length: 7 }, () => ({ periods: [1], start: '08:00', end: '09:50' })) },
    { name: '空数组', value: [] },
    { name: '非数组', value: null }
  ]

  for (const c of dirtyCases) {
    it(`${c.name} → buildRows 行数 = 输入实际长度、rowIndexForCourse 不抛错且落在合法范围`, () => {
      const input = c.value as PeriodMapping[] | null
      const rows = buildRows(input as PeriodMapping[])
      const len = Array.isArray(input) ? input.length : 0
      const maxIdx = Math.max(0, len - 1)
      expect(rows).toHaveLength(len)

      // 无 periodRaw、走时间匹配的课程（最容易踩到 list[i].start 的空指针）
      expect(() => rowIndexForCourse(makeCourse('12:10', '14:00'), input as PeriodMapping[])).not.toThrow()
      const idx = rowIndexForCourse(makeCourse('12:10', '14:00'), input as PeriodMapping[])
      expect(idx).toBeGreaterThanOrEqual(0)
      expect(idx).toBeLessThanOrEqual(maxIdx)

      // 带 periodRaw 的课程同样不抛错（① 级匹配：第 13-14 节 → 行 6；
      // periodTimes 整个缺失时按 lastIndex 夹到第 0 行，属预期降级）
      const idx2 = rowIndexForCourse(makeCourse('21:00', '21:50', '第13-14节'), input as PeriodMapping[])
      expect(idx2).toBeGreaterThanOrEqual(0)
      expect(idx2).toBeLessThanOrEqual(maxIdx)
      if (Array.isArray(input) && input.length >= TIMETABLE_ROW_COUNT) {
        expect(idx2).toBe(6)
      }
    })
  }

  it('脏数组下四级匹配仍可按时间兜底落行（不塌成第 1 行）', () => {
    const ok = DEFAULT_PERIOD_TIMES
    // ③ 级：12:10-14:00 落在第 3 行（索引 2）
    expect(rowIndexForCourse(makeCourse('12:10', '14:00'), ok)).toBe(2)
    // ④ 级：偏移作息 23:30 起 → 最近的是第 7 行（索引 6）
    expect(rowIndexForCourse(makeCourse('23:30', '23:50'), ok)).toBe(6)
  })
})

describe('v3.2 DEFECT-2 · normalizePeriodTimes 入口校验', () => {
  it('脏数组（null / 非对象 / 缺字段 / 全非法）一律回落默认 7 段', () => {
    const cases: unknown[] = [
      null,
      undefined,
      'not an array',
      [],
      [null, null, null, null, null, null, null],
      Array.from({ length: 7 }, () => ({ periods: [1, 2], end: '09:50' })),
      Array.from({ length: 7 }, () => ({ periods: [1, 2], start: '08:00' })),
      Array.from({ length: 7 }, () => ({ periods: [1], start: '08:00', end: '09:50' })),
      Array.from({ length: 7 }, () => ({ periods: ['a', 'b'], start: '08:00', end: '09:50' }))
    ]
    for (const c of cases) {
      expect(normalizePeriodTimes(c)).toEqual(DEFAULT_PERIOD_TIMES)
    }
  })

  it('P0-② 合法的非 7 段数组原样保留（放开作息段数锁定）：5 段保留为 5 段', () => {
    const five = DEFAULT_PERIOD_TIMES.slice(0, 5)
    expect(normalizePeriodTimes(five)).toEqual(five)
    expect(normalizePeriodTimes(five)).toHaveLength(5)
    // 8 段（含 periods 到 15-16）同样保留
    const eight = [
      ...DEFAULT_PERIOD_TIMES,
      { periods: [15, 16], start: '22:00', end: '23:50' }
    ]
    expect(normalizePeriodTimes(eight)).toEqual(eight)
    expect(normalizePeriodTimes(eight)).toHaveLength(8)
  })

  it('合法 7 段原样保留（值相等、顺序不变）', () => {
    const custom: PeriodMapping[] = [
      { periods: [1, 2], start: '08:30', end: '10:10' },
      { periods: [3, 4], start: '10:30', end: '12:10' },
      { periods: [5, 6], start: '14:00', end: '15:40' },
      { periods: [7, 8], start: '16:00', end: '17:40' },
      { periods: [9, 10], start: '18:00', end: '19:40' },
      { periods: [11, 12], start: '20:00', end: '21:40' },
      { periods: [13, 14], start: '21:50', end: '22:40' }
    ]
    expect(normalizePeriodTimes(custom)).toEqual(custom)
  })

  it('readSettings 吃下脏 periodTimes → 回落默认 7 段，字段集仍是 6 个（硬约束 C1）', () => {
    const p = path.join(store.getDataDir(), 'settings.json')
    fs.writeFileSync(
      p,
      JSON.stringify({
        remindAdvanceMinutes: 10,
        soundEnabled: true,
        soundId: 'ding',
        trayEnabled: true,
        periodTimes: [null, null, null, null, null, null, null],
        theme: { bgType: 'gradient', gradientId: 'g1', customBgDark: false, motto: '知行' }
      }),
      'utf-8'
    )
    const s = store.readSettings()
    expect(Object.keys(s).sort()).toEqual([
      'periodTimes',
      'remindAdvanceMinutes',
      'soundEnabled',
      'soundId',
      'theme',
      'trayEnabled'
    ])
    expect(s.periodTimes).toHaveLength(7)
    expect(s.periodTimes).toEqual(DEFAULT_PERIOD_TIMES)
    expect(s.periodTimes[6]).toEqual({ periods: [13, 14], start: '21:00', end: '21:50' })
  })
})
