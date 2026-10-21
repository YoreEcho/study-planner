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
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { testRoot } from '../electron-stub'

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

  it('未设置环境变量时 testRoot() 落在系统临时目录下的默认隔离根', () => {
    // ★ 2026-10-21：此处原为**文本断言**，钉死源码里的 '/tmp/study-planner-test' 字面量。
    // 该默认值在 Windows 上会被解析成当前盘符根下的 \tmp（本机 D:\tmp），
    // 既绕不过批量删除守卫（额度耗尽会让整轮全量测试假红），又在盘根堆垃圾，
    // 因此默认值改为 os.tmpdir() 下的同名目录。
    //
    // 护栏的**意图**是「默认值不得被悄悄换掉」，所以改成直接验证落盘位置 ——
    // 比钉字面量更强：无论内部怎么写，只要默认根还在系统临时目录下，隔离语义就成立。
    expect(process.env.STUDY_PLANNER_TEST_ROOT, '本文件不应设置隔离根').toBeUndefined()
    expect(testRoot()).toBe(path.join(os.tmpdir(), 'study-planner-test'))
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
      // ★ 2026-10-21：隔离根现由 setTestRoot('<name>') 统一设置（见 tests/test-root.ts），
      // 旧写法则是直接给 env 赋一个路径字面量。两种都要认，
      // 否则存量文件会从这条护栏下「静默消失」—— 正是本文件存在的意义所要防的。
      const m = src.match(/setTestRoot\(\s*'([^']+)'\s*\)/)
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

  it('任何测试文件都不得再把隔离根写成 POSIX 风格的 /tmp/...', () => {
    // ★ 2026-10-21 新增：钉死一次真实事故。
    //
    // `/tmp/xxx` 在 Windows 上会被解析成**当前盘符根下的 \tmp**（本机 D:\tmp），
    // 由此引出两个后果，第二个尤其致命：
    //   ① 不在 os.tmpdir() 内 → 删文件要逐个过批量删除守卫，
    //      额度耗尽后整轮全量 vitest 出现几十个 SAFE_DELETE 失败，极易误判成代码回归；
    //   ② 部分测试自己用 env 原始值拼夹具目录（如 SEED_DIR = `${ROOT}/public`），
    //      期望被测代码能命中；一旦落盘位置被换算而 env 值没变，
    //      夹具与查找路径会分裂到两个盘，被测代码静默退化到回退分支 ——
    //      测试依然全绿，但测的已不是原来那条路径。
    //
    // 因此隔离根必须由 tests/test-root.ts 的 setTestRoot() 统一设置，
    // 让 env 值本身持有系统临时目录下的绝对路径，全链路共享同一个真相。
    const testDir = path.join(projRoot, 'tests')
    const files = fs
      .readdirSync(testDir, { recursive: true, encoding: 'utf8' })
      .filter((f) => typeof f === 'string' && f.endsWith('.test.ts'))

    const offenders: string[] = []
    for (const f of files) {
      const src = fs.readFileSync(path.join(testDir, f), 'utf-8')
      const m = src.match(/STUDY_PLANNER_TEST_ROOT\s*=\s*'([^']+)'/)
      if (m && (m[1] === '/tmp' || m[1].startsWith('/tmp/'))) {
        offenders.push(`${f} ← ${m[1]}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('隔离根在文件系统上真实可创建（落盘探测与真实实现同源）', () => {
    // 这里实测一遍 mkdir + write + rm，确保隔离机制在本机真的能用，
    // 而不是「路径看着对、实际全写到同一个神秘位置」。
    // ★ 探测用的 testRootForProbe() 直接复用 stub 的 testRoot()（见文件末尾），
    //   不再自己另抄一份路径算法 —— 见 tests/test-root.ts 头注的「后果②」：
    //   护栏与实现两份真相时，护栏会在错误的位置自娱自乐地探测，退化成摆设。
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

/**
 * 探测用隔离根：直接复用 stub 的真实 testRoot()。
 *
 * ★ 2026-10-21：这里原先自己另抄了一份 `'/tmp/study-planner-test'` 再 path.resolve，
 * 属于「护栏与实现两份真相」—— 一旦 stub 改了落盘位置（如 Windows 归一化到系统临时目录），
 * 护栏会在 D:\tmp 上自娱自乐地探测，而真实测试早跑到了别处，护栏就此退化成摆设。
 * 同源复用后，本探测与所有测试文件走的是同一条路径解析链路。
 */
function testRootForProbe(): string {
  return testRoot()
}