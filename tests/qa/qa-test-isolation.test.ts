/**
 * QA · 测试隔离护栏（2026-10-06 新增）
 * ------------------------------------------------------------
 * 背景：本文件针对一个**已真实发生**的并发竞态。
 *
 *   现象：tests/v4-rotation-gate.test.ts 的「C+ 及以上全部放行」用例
 *   单跑 17/17 全过，全量并发时偶发失败（连跑三次才复现一次）。
 *   根因：tests/electron-stub.ts 的 `app.getAppPath()` 曾**硬编码**
 *   `/tmp/study-planner-test`，与各文件设置的 STUDY_PLANNER_TEST_ROOT 无关。
 *   而种子院校库路径 = getAppPath()+'/public/...'（备选 cwd/public），
 *   `readUniversityLibrary` 命中种子时会**物化**（写盘）到用户库 ——
 *   于是所有 worker 争抢同一个种子文件与同一个写入目标，
 *   后来者读到的是别人写下的库，断言随机失败。
 *
 * 本文件的作用：把这个「隔离根必须贯穿 appPath 与 userData」的约定固化下来。
 * 之所以要专门写测试守护，是因为它属于**「改对了没人夸、改错了没人喊」**的一类缺陷 ——
 * 修好后偶发失败消失，CI 全绿，没人会知道曾经有过问题，
 * 几周后有人「顺手清理硬编码」就会把整个隔离机制静默拆掉。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
/** 项目根（tests/qa/ 上溯两级）：electron-stub.ts 在 tests/ 下，测试文件在 tests/qa/ 下 */
const projRoot = path.resolve(here, '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(projRoot, rel), 'utf-8')

const stub = read('tests/electron-stub.ts')

describe('QA-测试隔离 · electron stub 不得破坏隔离', () => {
  it('getAppPath 必须跟随 testRoot()，不得硬编码隔离路径', () => {
    // 回归防护：曾写死 return '/tmp/study-planner-test'。
    // 一旦退回硬编码，所有 worker 共享同一份种子文件，
    // 种子物化的写盘竞争会让随机用例间歇性失败 —— 且极难复现与定位。
    const body = stub.match(/getAppPath\(\):\s*string\s*\{([\s\S]*?)\}/)
    expect(body, '未找到 app.getAppPath 实现').not.toBeNull()
    expect(body![1]).toMatch(/return\s+testRoot\(\)/)
  })

  it('getPath("userData") 与 getAppPath 必须落在同一隔离根下', () => {
    // 两者分离时会出现「userData 已隔离、appPath 未隔离」的半吊子状态：
    // 表面看每个文件都有自己的 TEST_ROOT，实际种子仍共享 —— 比全不隔离更难查。
    const userData = stub.match(/getPath\(name:\s*string\):\s*string\s*\{([\s\S]*?)\n  \}/)
    expect(userData, '未找到 app.getPath 实现').not.toBeNull()
    expect(userData![1]).toMatch(/testRoot\(\)/)
  })

  it('testRoot() 对未设置环境变量的情况保留原有默认路径', () => {
    // 隔离改造不得改变默认行为：没有设 STUDY_PLANNER_TEST_ROOT 的测试文件
    // 仍应落到 /tmp/study-planner-test，否则等于给所有存量测试换了一套基线。
    expect(stub).toMatch(/STUDY_PLANNER_TEST_ROOT\s*\|\|\s*'\/tmp\/study-planner-test'/)
  })
})

describe('QA-测试隔离 · 各测试文件的隔离根互不重复', () => {
  it('不同测试文件不得共用同一个 STUDY_PLANNER_TEST_ROOT', () => {
    // 共用隔离根 = 并发时互相覆盖对方的用户库文件。
    // 这类冲突在单跑时永远看不到，只在全量并发下偶发。
    const testDir = path.join(projRoot, 'tests')
    const files = fs
      .readdirSync(testDir, { recursive: true, encoding: 'utf8' })
      .filter((f) => typeof f === 'string' && f.endsWith('.test.ts'))

    const roots = new Map<string, string[]>()
    for (const f of files) {
      const src = fs.readFileSync(path.join(testDir, f), 'utf-8')
      const m = src.match(/STUDY_PLANNER_TEST_ROOT\s*=\s*'([^']+)'/)
      if (!m) continue // 允许共用默认根（如纯函数测试不落盘）
      const list = roots.get(m[1]) ?? []
      list.push(f)
      roots.set(m[1], list)
    }

    const conflicts: string[] = []
    for (const [root, owners] of roots) {
      if (owners.length > 1) conflicts.push(`${root} ← ${owners.join(', ')}`)
    }
    expect(conflicts).toEqual([])
  })

  it('隔离根在文件系统上真实可创建（Windows 下 /tmp 需能映射到实际位置）', () => {
    // Windows 的 /tmp 由运行库映射，路径解析行为与 POSIX 不同。
    // 这里实测一遍 mkdir + write + rm，确保隔离机制在本机真的能用，
    // 而不是「路径看着对、实际全写到同一个神秘位置」。
    const probe = path.resolve(
      testRootForProbe(),
      'qa-isolation-probe'
    )
    fs.mkdirSync(probe, { recursive: true })
    const f = path.join(probe, 't.json')
    fs.writeFileSync(f, '{"ok":true}', 'utf-8')
    expect(JSON.parse(fs.readFileSync(f, 'utf-8')).ok).toBe(true)
    fs.rmSync(probe, { recursive: true, force: true })
    expect(fs.existsSync(probe)).toBe(false)
  })
})

/** 探测用隔离根：与测试文件里的写法保持一致，便于复现真实路径解析行为 */
function testRootForProbe(): string {
  const raw = process.env.STUDY_PLANNER_TEST_ROOT || '/tmp/study-planner-test'
  // 显式 path.resolve，让 /tmp 在 Windows 上落到当前盘根，与 stub 内部行为对齐
  return path.resolve(raw)
}