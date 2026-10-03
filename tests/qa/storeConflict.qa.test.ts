/**
 * QA 补充测试：存储层可测部分 + 导入冲突判定（任务 #3，独立于工程师用例）
 * 覆盖：损坏 JSON 读取恢复（plans/settings/reminder-log/days）、结构非法兜底、原子写证据（无 .tmp 残留）、
 *       settings 首启默认值写回与坏字段逐字段兜底、remindAdvanceMinutes 取整/钳负、
 *       fired-log 追加/48h 清理/prune；冲突判定：标题+星期/日期+起止全等重复、时间重叠（含跨零点）
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { DEFAULT_SETTINGS, StoreService } from '../../electron/store'
import { findExactDuplicates, findTimeOverlaps, isSameIdentity, timeOverlap } from '../../src/lib/conflict'
import type { PlanEntry, PlanInput } from '../../src/types'

/**
 * 隔离数据目录：本文件 afterAll 会递归清空 userData；若指向共享测试目录，
 * 与 v2-favorites 等文件并行运行时会误删其写入中的 *.tmp（Windows rename ENOENT/EPERM 竞态）。
 * 改用独立沙箱目录，清空语义不变但不再影响其他测试文件。
 */
const QA_USER_DATA = path.join(os.tmpdir(), 'study-planner-qa-store-conflict')
vi.spyOn(app, 'getPath').mockImplementation((name: string): string => {
  if (name === 'userData') return QA_USER_DATA
  return path.join(os.tmpdir(), 'study-planner-qa')
})

// ===== 存储层（electron 经 vite alias → tests/electron-stub.ts） =====

const DATA_DIR = path.join(app.getPath('userData'), 'data')
const FILES = ['plans.json', 'courses.json', 'important-days.json', 'settings.json', 'reminder-log.json']

function cleanDataDir(): void {
  for (const f of FILES) {
    fs.rmSync(path.join(DATA_DIR, f), { force: true })
    fs.rmSync(path.join(DATA_DIR, `${f}.tmp`), { force: true })
  }
}

let store: StoreService

beforeEach(() => {
  cleanDataDir()
  store = new StoreService()
})

afterAll(() => {
  fs.rmSync(path.join(app.getPath('userData')), { recursive: true, force: true })
})

describe('QA-store 损坏 JSON 读取恢复', () => {
  it('plans.json 内容为损坏 JSON → readPlans 返回 [] 而不抛异常', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'plans.json'), '{broken json!!!', 'utf-8')
    expect(() => store.readPlans()).not.toThrow()
    expect(store.readPlans()).toEqual([])
  })

  it('plans.json 结构非法（entries 非数组）→ readPlans 兜底 []', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'plans.json'), JSON.stringify({ version: 1, entries: 'oops' }), 'utf-8')
    expect(store.readPlans()).toEqual([])
  })

  it('settings.json 损坏 → readSettings 返回默认值而不抛异常', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'settings.json'), '}{][', 'utf-8')
    const s = store.readSettings()
    expect(s.remindAdvanceMinutes).toBe(DEFAULT_SETTINGS.remindAdvanceMinutes)
    expect(s.soundId).toBe(DEFAULT_SETTINGS.soundId)
    expect(s.periodTimes.length).toBeGreaterThanOrEqual(1)
  })

  it('reminder-log.json 损坏 → loadFiredLog 返回 []', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'reminder-log.json'), 'not json at all', 'utf-8')
    expect(store.loadFiredLog()).toEqual([])
  })

  it('important-days.json 损坏 → readDays 返回 []', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'important-days.json'), '���', 'utf-8')
    expect(store.readDays()).toEqual([])
  })
})

describe('QA-store 原子写证据', () => {
  it('writePlans 后 plans.json 可解析（version=1 + entries），且无 .tmp 残留', () => {
    store.writePlans([])
    const plansPath = path.join(DATA_DIR, 'plans.json')
    expect(fs.existsSync(plansPath)).toBe(true)
    const parsed = JSON.parse(fs.readFileSync(plansPath, 'utf-8')) as { version: number; entries: unknown[] }
    expect(parsed.version).toBe(1)
    expect(Array.isArray(parsed.entries)).toBe(true)
    expect(fs.existsSync(`${plansPath}.tmp`)).toBe(false)
  })
})

describe('QA-store settings 默认值与坏字段兜底', () => {
  it('首次读取（文件不存在）→ 写回默认文件并返回默认值', () => {
    const settingsPath = path.join(DATA_DIR, 'settings.json')
    expect(fs.existsSync(settingsPath)).toBe(false)
    const s = store.readSettings()
    expect(s).toEqual(DEFAULT_SETTINGS)
    expect(fs.existsSync(settingsPath)).toBe(true)
  })

  it('坏字段逐字段兜底：非法 remindAdvanceMinutes/soundId/soundEnabled → 默认值', () => {
    fs.writeFileSync(
      path.join(DATA_DIR, 'settings.json'),
      JSON.stringify({ remindAdvanceMinutes: 'abc', soundId: 'loud', soundEnabled: 'yes', trayEnabled: false }),
      'utf-8'
    )
    const s = store.readSettings()
    expect(s.remindAdvanceMinutes).toBe(10)
    expect(s.soundId).toBe('ding')
    expect(s.soundEnabled).toBe(true)
    expect(s.trayEnabled).toBe(false) // 合法字段保留
  })

  it('remindAdvanceMinutes 小数取整并 snap 到 5 的倍数、负数钳 0、超 120 钳 120', () => {
    fs.writeFileSync(path.join(DATA_DIR, 'settings.json'), JSON.stringify({ remindAdvanceMinutes: 7.6 }), 'utf-8')
    expect(store.readSettings().remindAdvanceMinutes).toBe(10)
    fs.writeFileSync(path.join(DATA_DIR, 'settings.json'), JSON.stringify({ remindAdvanceMinutes: -5 }), 'utf-8')
    expect(store.readSettings().remindAdvanceMinutes).toBe(0)
    fs.writeFileSync(path.join(DATA_DIR, 'settings.json'), JSON.stringify({ remindAdvanceMinutes: 122 }), 'utf-8')
    expect(store.readSettings().remindAdvanceMinutes).toBe(120)
  })
})

describe('QA-store fired-log 追加与清理', () => {
  it('appendFiredKeys 追加可读回；空数组 no-op 不创建文件', () => {
    store.appendFiredKeys([])
    expect(fs.existsSync(path.join(DATA_DIR, 'reminder-log.json'))).toBe(false)
    store.appendFiredKeys(['k1', 'k2'])
    const keys = store.loadFiredLog().map((f) => f.key)
    expect(keys).toEqual(['k1', 'k2'])
  })

  it('append 时自动清理 48h 前旧记录', () => {
    const old = Date.now() - 49 * 3600 * 1000
    fs.writeFileSync(path.join(DATA_DIR, 'reminder-log.json'), JSON.stringify({ fired: [{ key: 'old-key', ts: old }] }), 'utf-8')
    store.appendFiredKeys(['new-key'])
    const keys = store.loadFiredLog().map((f) => f.key)
    expect(keys).toEqual(['new-key'])
  })

  it('pruneFiredLog：未来 beforeTs 清空全部；默认保留近期', () => {
    store.appendFiredKeys(['k1'])
    store.pruneFiredLog(Date.now() + 5000)
    expect(store.loadFiredLog()).toEqual([])
    store.appendFiredKeys(['k2'])
    store.pruneFiredLog()
    expect(store.loadFiredLog().map((f) => f.key)).toEqual(['k2'])
  })
})

// ===== 冲突判定（标题 + 星期/日期 + 起止时间 全等 = 重复） =====

function makePlanInput(partial: Partial<PlanInput>): PlanInput {
  return {
    title: '高等数学',
    type: 'course',
    repeat: 'weekly',
    weekday: 2,
    startTime: '14:00',
    endTime: '16:00',
    remind: { enabled: true },
    ...partial
  }
}

function makePlanEntry(partial: Partial<PlanEntry>): PlanEntry {
  return {
    id: partial.id ?? 'e1',
    title: '高等数学',
    type: 'course',
    repeat: 'weekly',
    weekday: 2,
    startTime: '14:00',
    endTime: '16:00',
    source: 'manual',
    remind: { enabled: true },
    createdAt: '2026-09-29T00:00:00.000Z',
    updatedAt: '2026-09-29T00:00:00.000Z',
    ...partial
  }
}

describe('QA-conflict 全等重复判定（isSameIdentity / findExactDuplicates）', () => {
  it('标题+repeat+星期+起止全等 → true；任一字段不同 → false', () => {
    const base = makePlanInput({})
    expect(isSameIdentity(base, makePlanEntry({}))).toBe(true)
    expect(isSameIdentity(base, makePlanEntry({ title: '线性代数' }))).toBe(false)
    expect(isSameIdentity(base, makePlanEntry({ weekday: 3 }))).toBe(false)
    expect(isSameIdentity(base, makePlanEntry({ startTime: '15:00' }))).toBe(false)
    expect(isSameIdentity(base, makePlanEntry({ endTime: '17:00' }))).toBe(false)
    expect(isSameIdentity(base, makePlanEntry({ repeat: 'once', specificDate: '2026-09-29', weekday: undefined }))).toBe(false)
  })

  it('标题前后空白 trim 后全等 → 判重（防" 高等数学 "绕过）', () => {
    expect(isSameIdentity(makePlanInput({ title: ' 高等数学 ' }), makePlanEntry({}))).toBe(true)
  })

  it('findExactDuplicates 返回候选中的重复索引', () => {
    const existing = [makePlanEntry({})]
    const candidates = [makePlanInput({}), makePlanInput({ title: '英语' }), makePlanInput({ startTime: '08:00', endTime: '10:00' })]
    expect(findExactDuplicates(candidates, existing)).toEqual([0])
  })

  it('once 条目按 specificDate 判等：同日期全等 → 重复；不同日期 → 不重复', () => {
    const onceA = makePlanInput({ repeat: 'once', specificDate: '2026-10-01', weekday: undefined })
    const onceSame = makePlanEntry({ repeat: 'once', specificDate: '2026-10-01', weekday: undefined })
    const onceOther = makePlanEntry({ repeat: 'once', specificDate: '2026-10-02', weekday: undefined })
    expect(isSameIdentity(onceA, onceSame)).toBe(true)
    expect(isSameIdentity(onceA, onceOther)).toBe(false)
  })
})

describe('QA-conflict 时间重叠判定（timeOverlap / findTimeOverlaps）', () => {
  it('同星期时间段相交 → true；端点相接（16:00/16:00）→ false', () => {
    expect(timeOverlap(makePlanInput({}), makePlanInput({ startTime: '15:00', endTime: '17:00' }))).toBe(true)
    expect(timeOverlap(makePlanInput({}), makePlanInput({ startTime: '14:30', endTime: '15:00' }))).toBe(true) // 包含
    expect(timeOverlap(makePlanInput({}), makePlanInput({ startTime: '16:00', endTime: '18:00' }))).toBe(false) // 相接不重叠
  })

  it('不同星期 / repeat 不同 → false', () => {
    expect(timeOverlap(makePlanInput({}), makePlanInput({ weekday: 3 }))).toBe(false)
    expect(
      timeOverlap(makePlanInput({}), makePlanInput({ repeat: 'once', specificDate: '2026-09-29', weekday: undefined }))
    ).toBe(false)
  })

  it('once 同日期重叠 → true；不同日期 → false', () => {
    const a = makePlanInput({ repeat: 'once', specificDate: '2026-10-01', weekday: undefined })
    expect(timeOverlap(a, makePlanInput({ repeat: 'once', specificDate: '2026-10-01', weekday: undefined, startTime: '15:00', endTime: '17:00' }))).toBe(true)
    expect(timeOverlap(a, makePlanInput({ repeat: 'once', specificDate: '2026-10-02', weekday: undefined, startTime: '15:00', endTime: '17:00' }))).toBe(false)
  })

  it('跨零点（归属开始日展开）：23:00-01:00 vs 23:30-00:30 同星期 → true', () => {
    expect(
      timeOverlap(
        makePlanInput({ startTime: '23:00', endTime: '01:00' }),
        makePlanInput({ startTime: '23:30', endTime: '00:30' })
      )
    ).toBe(true)
  })

  it('跨零点归属开始日语义：23:00-01:00（夜段）vs 00:30-02:00（凌晨段）同星期 → false', () => {
    expect(
      timeOverlap(
        makePlanInput({ startTime: '23:00', endTime: '01:00' }),
        makePlanInput({ startTime: '00:30', endTime: '02:00' })
      )
    ).toBe(false)
  })

  it('findTimeOverlaps：全等重复不计入重叠，仅"重叠但非全等"被标出', () => {
    const existing = [makePlanEntry({})]
    const candidates = [
      makePlanInput({}), // 全等重复 → 不算重叠
      makePlanInput({ title: '英语听力', startTime: '15:00', endTime: '17:00' }), // 重叠非全等 → 标出
      makePlanInput({ title: '晨读', startTime: '07:00', endTime: '08:00' }) // 不相交 → 不标
    ]
    expect(findTimeOverlaps(candidates, existing)).toEqual([1])
  })
})
