/**
 * P2-1：四个零覆盖模块的单测补齐
 *
 * 覆盖对象（DSH 审查报告 P2-1 点名的四个「无测试覆盖的核心模块」）：
 *   ① electron/universityUpdater.ts —— 年度过期提示标志位（纯日期比较，无网络）
 *   ② electron/autoLaunch.ts —— 登录项读写（dev 态只返回期望值不写系统）
 *   ③ electron/verify-migration.ts —— 迁移校验（判定规则已抽到 src/lib/migrationChecks.ts）
 *   ④ src/hooks/useWindowState.ts —— 窗口最大化状态订阅
 *
 * ★ 全部不联网、不写用户真实目录：universityUpdater 用假 store；
 *   autoLaunch 用 electron-stub（isPackaged=false）；migrationChecks 是纯函数；
 *   useWindowState 用假 ipc 模块。
 */
import { setTestRoot } from '../test-root'
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'
import { runDailyJobs, clearRefreshDue } from '../../electron/universityUpdater'
import type { UniversityStateStore } from '../../electron/universityUpdater'
import { getAutoLaunch, setAutoLaunch } from '../../electron/autoLaunch'
import {
  evaluateScenarioA,
  evaluateScenarioB,
  evaluateScenarioC,
  evaluateScenarioD
} from '../../src/lib/migrationChecks'
import type { UniversityState } from '../../src/types'

// 独占隔离根（qa-test-isolation 断言各测试文件的 STUDY_PLANNER_TEST_ROOT 互不重复）
setTestRoot('p2-modules')

/* ══════════════════════ ① universityUpdater ══════════════════════ */

/** 假 store：只实现 universityUpdater 用到的两个方法 */
function makeFakeStore(initial?: Partial<UniversityState>): {
  store: UniversityStateStore
  written: UniversityState[]
} {
  const written: UniversityState[] = []
  let current: UniversityState = {
    pin: null,
    dayPick: null,
    photos: [],
    photoIndex: {},
    lastPhotoAttemptOn: {},
    qsRefreshDue: false,
    lastQsRefreshedYear: null,
    lastLibraryUpdatedAt: null,
    ...(initial ?? {})
  } as unknown as UniversityState
  return {
    store: {
      resolveDisciplineCode: () => '0810',
      readUniversityState: () => current,
      writeUniversityState: (state: UniversityState) => {
        current = state
        written.push(state)
      }
    },
    written
  }
}

describe('P2-1 · universityUpdater · runDailyJobs（年度过期提示，幂等）', () => {
  it('未到当年 9/1 → 不触发、不写盘', () => {
    const { store, written } = makeFakeStore()
    const s = runDailyJobs(store, '2026-08-31')
    expect(s.qsRefreshDue).toBe(false)
    expect(written).toHaveLength(0)
  })

  it('★ 9/1 当天 → 置 qsRefreshDue=true 并打上当年标记', () => {
    const { store, written } = makeFakeStore()
    const s = runDailyJobs(store, '2026-09-01')
    expect(s.qsRefreshDue).toBe(true)
    expect(s.lastQsRefreshedYear).toBe(2026)
    expect(written).toHaveLength(1)
  })

  it('★ 同一年内第二次调用 → 幂等，不再写盘', () => {
    const { store, written } = makeFakeStore()
    runDailyJobs(store, '2026-09-01')
    const s = runDailyJobs(store, '2026-09-15')
    expect(s.qsRefreshDue).toBe(true)
    expect(written).toHaveLength(1) // 第二次没有新增写盘
  })

  it('★ 换年后重新触发（新 lastQsRefreshedYear）', () => {
    const { store, written } = makeFakeStore({ lastQsRefreshedYear: 2026 })
    const s = runDailyJobs(store, '2027-09-02')
    expect(s.qsRefreshDue).toBe(true)
    expect(s.lastQsRefreshedYear).toBe(2027)
    expect(written).toHaveLength(1)
  })

  it('非法日期字符串 → 回退到今天，不抛错', () => {
    const { store } = makeFakeStore()
    expect(() => runDailyJobs(store, 'not-a-date')).not.toThrow()
  })

  it('空/未定义日期 → 同样不抛错', () => {
    const { store } = makeFakeStore()
    expect(() => runDailyJobs(store, '')).not.toThrow()
  })
})

describe('P2-1 · universityUpdater · clearRefreshDue（关掉提示条）', () => {
  it('★ qsRefreshDue 置 false，并记录 lastLibraryUpdatedAt', () => {
    const { store, written } = makeFakeStore({ qsRefreshDue: true })
    const s = clearRefreshDue(store)
    expect(s.qsRefreshDue).toBe(false)
    expect(s.lastLibraryUpdatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(written).toHaveLength(1)
  })

  it('提示条本就是 false 时也照常写盘（幂等，不报错）', () => {
    const { store, written } = makeFakeStore({ qsRefreshDue: false })
    expect(() => clearRefreshDue(store)).not.toThrow()
    expect(written).toHaveLength(1)
  })

  it('★ 不影响 lastQsRefreshedYear（年度标记保留，次年仍会再触发）', () => {
    const { store } = makeFakeStore({ qsRefreshDue: true, lastQsRefreshedYear: 2026 })
    const s = clearRefreshDue(store)
    expect(s.lastQsRefreshedYear).toBe(2026)
  })
})

/* ══════════════════════ ② autoLaunch ══════════════════════ */

describe('P2-1 · autoLaunch（登录项读写）', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('★ dev 态（isPackaged=false）→ setAutoLaunch 不写系统登录项', () => {
    const setSpy = vi.spyOn(app, 'setLoginItemSettings')
    expect(app.isPackaged).toBe(false)
    const r = setAutoLaunch(true)
    expect(r).toBe(true)
    expect(setSpy).not.toHaveBeenCalled()
  })

  it('★ getAutoLaunch 读操作系统的实际设置', () => {
    const getSpy = vi.spyOn(app, 'getLoginItemSettings').mockReturnValue({
      openAtLogin: true,
      openAsHidden: false,
      wasOpenedAtLogin: false,
      wasOpenedAsHidden: false,
      restoreState: false,
      executableWillLaunchAtLogin: false,
      launchItems: [],
      status: 'not-launched'
    })
    expect(getAutoLaunch()).toBe(true)
    expect(getSpy).toHaveBeenCalled()
  })

  it('★ getAutoLaunch 抛错 → 兜底返回 false（不炸）', () => {
    vi.spyOn(app, 'getLoginItemSettings').mockImplementation(() => {
      throw new Error('模拟系统查询失败')
    })
    expect(getAutoLaunch()).toBe(false)
  })

  it('★ dev 态 setAutoLaunch(false) → 返回 false，不写系统', () => {
    const setSpy = vi.spyOn(app, 'setLoginItemSettings')
    expect(setAutoLaunch(false)).toBe(false)
    expect(setSpy).not.toHaveBeenCalled()
  })
})

/* ══════════════════════ ③ verify-migration（判定规则） ══════════════════════ */

describe('P2-1 · migrationChecks · 场景 A（老库首次启动应触发迁移）', () => {
  const base = {
    libRevision: '1',
    seedRevision: '1',
    list: [
      { id: 'a', inRotation: true },
      { id: 'b', inRotation: true },
      { id: 'c', inRotation: false },
      { id: 'my-own-school', inRotation: false, userAdded: true }
    ],
    seedIds: ['a', 'b', 'c'],
    rotation: { poolSize: 2, libraryOnly: 2 },
    pinUniversityId: 'tsinghua',
    userAddedCount: 1
  }

  it('★ 全部条件满足 → ok=true', () => {
    const r = evaluateScenarioA(base)
    expect(r.ok).toBe(true)
    expect(r.seedAllPresent).toBe(true)
    expect(r.userAddedKept).toBe(true)
    expect(r.poolSizeConsistent).toBe(true)
    expect(r.countMatches).toBe(true)
    expect(r.pinKept).toBe(true)
  })

  it('种子条目缺失 → ok=false', () => {
    const r = evaluateScenarioA({ ...base, list: base.list.slice(1) })
    expect(r.seedAllPresent).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('userAdded 条目被丢 → ok=false（静默丢用户数据是最严重的事故）', () => {
    const r = evaluateScenarioA({
      ...base,
      list: base.list.filter((u) => u.userAdded !== true)
    })
    expect(r.userAddedKept).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('poolSize 与全库重算不符（仍是旧快照 999）→ ok=false', () => {
    const r = evaluateScenarioA({ ...base, rotation: { poolSize: 999, libraryOnly: 2 } })
    expect(r.poolSizeConsistent).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('libRevision 未升到种子版本 → ok=false', () => {
    const r = evaluateScenarioA({ ...base, libRevision: undefined })
    expect(r.revisionUpgraded).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('pin 丢失 → ok=false', () => {
    const r = evaluateScenarioA({ ...base, pinUniversityId: undefined })
    expect(r.pinKept).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('院校总数不等于「种子数 + 自建数」→ ok=false', () => {
    const r = evaluateScenarioA({ ...base, list: [...base.list, { id: 'x', inRotation: false }] })
    expect(r.countMatches).toBe(false)
    expect(r.ok).toBe(false)
  })
})

describe('P2-1 · migrationChecks · 场景 B（幂等，不重复覆盖）', () => {
  it('条数一致 + 磁盘字节未变 → ok=true', () => {
    expect(evaluateScenarioB({ listLength: 21, expectedLength: 21, bytesUnchanged: true }).ok).toBe(true)
  })

  it('磁盘被重写 → ok=false（幂等性破了）', () => {
    const r = evaluateScenarioB({ listLength: 21, expectedLength: 21, bytesUnchanged: false })
    expect(r.bytesUnchanged).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('条数被改动 → ok=false', () => {
    expect(evaluateScenarioB({ listLength: 20, expectedLength: 21, bytesUnchanged: true }).ok).toBe(false)
  })
})

describe('P2-1 · migrationChecks · 场景 C（用户导入的库必须被保护）', () => {
  it('导入院校仍在 + 磁盘未改 → ok=true', () => {
    const r = evaluateScenarioC({
      list: [{ id: 'a' }, { id: 'imported-college' }],
      importedId: 'imported-college',
      bytesUnchanged: true
    })
    expect(r.ok).toBe(true)
  })

  it('导入院校被覆盖掉 → ok=false', () => {
    const r = evaluateScenarioC({
      list: [{ id: 'a' }],
      importedId: 'imported-college',
      bytesUnchanged: true
    })
    expect(r.importedKept).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('磁盘被改写 → ok=false', () => {
    const r = evaluateScenarioC({
      list: [{ id: 'imported-college' }],
      importedId: 'imported-college',
      bytesUnchanged: false
    })
    expect(r.ok).toBe(false)
  })
})

describe('P2-1 · migrationChecks · 场景 D（种子升版后再迁移）', () => {
  const base = {
    libRevision: '2',
    seedRevision: '2',
    list: [{ id: 'a' }, { id: 'b' }, { id: 'my-own-school', userAdded: true }],
    seedIds: ['a', 'b'],
    userAddedCount: 1
  }

  it('★ 版本已升 + 条数对 + userAdded 仍在 → ok=true', () => {
    expect(evaluateScenarioD(base).ok).toBe(true)
  })

  it('版本没升 → ok=false', () => {
    const r = evaluateScenarioD({ ...base, libRevision: '1' })
    expect(r.revisionUpgraded).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('userAdded 丢失 → ok=false', () => {
    const r = evaluateScenarioD({ ...base, list: [{ id: 'a' }, { id: 'b' }] })
    expect(r.userAddedKept).toBe(false)
    expect(r.ok).toBe(false)
  })

  it('条数不对 → ok=false', () => {
    const r = evaluateScenarioD({ ...base, list: [...base.list, { id: 'c' }] })
    expect(r.countMatches).toBe(false)
    expect(r.ok).toBe(false)
  })
})

/* ══════════════════════ ④ useWindowState ══════════════════════ */

/**
 * useWindowState 是个 hook，需要 React 渲染环境（jsdom / @testing-library）——
 * 而本项目**刻意没装**这两个依赖（离线桌面应用，测试全在 Node 环境跑）。
 *
 * 因此这里采用项目既有的 **QA 静态源码断言** 口径（见 tests/qa/qa-v2-ipc.test.ts）：
 * 断言 hook 源码确实具备「首帧对齐 / 持续订阅 / 卸载清理 / 失败不炸」四件事，
 * 而不是一个跑不起来却假装绿的渲染测试。
 */
describe('P2-1 · useWindowState · 行为契约（静态源码断言）', () => {
  const hookSrc = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'hooks', 'useWindowState.ts'),
    'utf-8'
  )

  it('★ 首帧对齐：调用 winIsMaximized() 并在 alive 时 setState', () => {
    expect(hookSrc).toContain('winIsMaximized()')
    expect(hookSrc).toMatch(/winIsMaximized\(\)[\s\S]{0,200}setIsMaximized\(value\)/)
  })

  it('★ 持续同步：订阅 onWindowMaximizedChanged', () => {
    expect(hookSrc).toContain('onWindowMaximizedChanged(')
    expect(hookSrc).toMatch(/onWindowMaximizedChanged\([\s\S]{0,200}setIsMaximized\(value\)/)
  })

  it('★ 卸载清理：effect 返回函数里调用 off()（不泄漏监听）', () => {
    expect(hookSrc).toMatch(/return \(\) => \{[\s\S]{0,200}off\(\)/)
  })

  it('★ 组件卸载后不再 setState（alive 守卫，避免 React 警告）', () => {
    expect(hookSrc).toContain('alive = false')
    expect(hookSrc).toMatch(/if \(alive\)\s*setIsMaximized/)
  })

  it('★ 状态查询失败不打断渲染（catch 分支存在且不 rethrow）', () => {
    expect(hookSrc).toMatch(/winIsMaximized\(\)[\s\S]{0,300}\.catch\(/)
  })

  it('★ 卸载清理顺序：先置 alive=false（停更新），再 off()（停订阅）', () => {
    // 用 lastIndexOf：文件头注释里也出现了 "off()" 字样，取最后一次才是真正的调用点
    const aliveIdx = hookSrc.indexOf('alive = false')
    const cleanupIdx = hookSrc.lastIndexOf('off()')
    expect(aliveIdx).toBeGreaterThan(-1)
    expect(cleanupIdx).toBeGreaterThan(-1)
    expect(aliveIdx).toBeLessThan(cleanupIdx)
  })

  it('★ 导出形态：具名导出 + default 同引用', async () => {
    const mod = await import('../../src/hooks/useWindowState')
    expect(typeof mod.useWindowState).toBe('function')
    expect(mod.default).toBe(mod.useWindowState)
  })

  it('★ 依赖的 ipc 封装确实导出这两个函数', async () => {
    const ipc = await import('../../src/ipc')
    expect(typeof ipc.winIsMaximized).toBe('function')
    expect(typeof ipc.onWindowMaximizedChanged).toBe('function')
  })
})
