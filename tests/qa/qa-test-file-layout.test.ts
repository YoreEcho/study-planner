/**
 * QA · 测试目录与路径护栏（2026-12-12 新增）
 * ------------------------------------------------------------
 * 背景：此前 56 个用例平铺在 `tests/` 根下，文件名只能靠 `v2-`/`v3-`/`v4-28-`
 * 这类版本前缀猜内容。2026-12-12 做了两件事：
 *   ① 按功能域拆成 core / data / import / ui / desktop / qa 六个目录；
 *   ② 文件名去掉版本前缀、统一 kebab-case，并把「手数 `..` 层数」换成
 *      `tests/paths.ts` 的 `REPO_ROOT` / `TESTS_DIR`（约定见 `tests/README.md`）。
 *
 * 为什么拆完还要加护栏：
 *   ① 分层一旦没有守卫，下一个新用例最省事的写法就是继续往 `tests/` 根下丢，
 *      半年后又回到「56 个文件平铺」的起点，本轮迁移白做；
 *   ② 迁移中最容易改错的不是目录本身，而是**相对路径深度**。本轮实测：
 *      - 6 个文件因为 `path.resolve(here, '..')` 少写一级而 ENOENT；
 *      - 1 个文件把夹具目录指到不存在的 `tests/import/fixtures`，而用例里有
 *        `if (!existsSync) return` 兜底 → 六个冒烟用例静默全跳过、测试仍全绿。
 *      所以这里连「写法」一起钉死：仓库根只能用 REPO_ROOT，不许再手数层数。
 *   ③ 支撑文件（electron-stub / test-root / paths / fixtures / helpers）必须留在
 *      `tests/` 根：`vite.config.ts` 的 electron 别名、`qa-test-isolation` 的源码读取
 *      都按字面路径找它们，挪动后的报错会指向「别名找不到」，极易误诊。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { TESTS_DIR } from '../paths'

/** 允许的域目录。新增域必须同时在 tests/README.md 登记，并在此处显式放行。 */
const DOMAINS = ['core', 'data', 'import', 'ui', 'desktop', 'qa'] as const

const allTestFiles = (): string[] =>
  fs
    .readdirSync(TESTS_DIR, { recursive: true, encoding: 'utf8' })
    .filter((f): f is string => typeof f === 'string' && f.endsWith('.test.ts'))
    .map((f) => f.split(path.sep).join('/'))

describe('QA · 测试目录分层', () => {
  it('tests/ 根下不得再出现扁平用例（否则分层会逐轮退化）', () => {
    const flat = fs
      .readdirSync(TESTS_DIR, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.test.ts'))
      .map((d) => d.name)
    expect(flat, `发现平铺用例：${flat.join(', ')} —— 请按 tests/README.md 放进功能域目录`).toEqual([])
  })

  it('每个用例都必须落在已登记的域目录内，且不得再嵌套更深', () => {
    const misfits: string[] = []
    for (const rel of allTestFiles()) {
      const parts = rel.split('/')
      // 期望形如 <domain>/<name>.test.ts，恰好两段
      if (parts.length !== 2) {
        misfits.push(`${rel}（层级 ${parts.length}）`)
        continue
      }
      if (!(DOMAINS as readonly string[]).includes(parts[0])) {
        misfits.push(`${rel}（未登记域 ${parts[0]}）`)
      }
    }
    expect(misfits, `以下用例不在约定位置上：\n${misfits.join('\n')}`).toEqual([])
  })

  it('六个域目录都必须真实存在且至少有一个用例（防止空壳目录冒充分层）', () => {
    const empty: string[] = []
    for (const d of DOMAINS) {
      const dir = path.join(TESTS_DIR, d)
      if (!fs.existsSync(dir)) {
        empty.push(`${d}（目录不存在）`)
        continue
      }
      const n = fs.readdirSync(dir).filter((f) => f.endsWith('.test.ts')).length
      if (n === 0) empty.push(`${d}（无用例）`)
    }
    expect(empty, `域目录缺失或为空：${empty.join('、')}`).toEqual([])
  })

  it('业务域用例文件名不得再带版本前缀（版本号写在注释里，不写在文件名里）', () => {
    // 允许保留的例外只有 qa/：那里的 qa-v413-、qa-v4-phase2- 是「第几轮 QA / 哪个批次」
    // 的取证编号，且被 README、docs/phase2-*.md 按名引用；业务域没有这种语义。
    const offenders = allTestFiles()
      .filter((rel) => rel.split('/')[0] !== 'qa')
      .filter((rel) => /\/v\d/.test(rel))
    expect(
      offenders,
      `以下文件名仍带版本前缀，请改成「测什么」：\n${offenders.join('\n')}`
    ).toEqual([])
  })

  it('支撑文件必须留在 tests/ 根：electron-stub / test-root / paths', () => {
    // vite.config.ts 的 resolve.alias(/^electron$/) 指向 tests/electron-stub.ts，
    // qa-test-isolation 也按 'tests/electron-stub.ts' 读源码；paths.ts 则被 48 个用例
    // 按 '../paths' 引用。这些一旦挪窝，失败信息会指向「模块找不到」而非「文件被搬走」。
    for (const f of ['electron-stub.ts', 'test-root.ts', 'paths.ts']) {
      expect(fs.existsSync(path.join(TESTS_DIR, f)), `tests/${f} 必须留在 tests/ 根下`).toBe(true)
    }
    expect(fs.existsSync(path.join(TESTS_DIR, 'fixtures')), '共享夹具目录 tests/fixtures 必须保留').toBe(true)
    expect(fs.existsSync(path.join(TESTS_DIR, 'helpers')), '共享 helper 目录 tests/helpers 必须保留').toBe(true)
  })

  it('仓库根只能取 tests/paths.ts 的 REPO_ROOT，不得再手数 .. 层数', () => {
    // 本轮事故的直接来源就是手写层数：目录一深、或文件一搬，层数就错。
    // 检查两类写法：path.resolve(<dir>, '..'…) 与 path.join(<dir>, '..'…)。
    //
    // ★ 两个必须排除的假阳性来源（都真实踩过）：
    //   ① 注释里举例写的 `path.resolve(here, '..')` —— 先剥注释再匹配；
    //   ② 本文件自己（正文里就有反例字面量）。
    const suspects: string[] = []
    const stripComments = (s: string): string =>
      s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')

    for (const rel of allTestFiles()) {
      if (rel === 'qa/qa-test-file-layout.test.ts') continue
      const src = stripComments(fs.readFileSync(path.join(TESTS_DIR, rel), 'utf-8'))

      if (/\b(?:resolve|join)\(\s*(?:here|HERE|__dirname|qaRoot|projRoot)\s*,\s*'\.\./.test(src)) {
        suspects.push(`${rel} · 手写 .. 层数（改用 REPO_ROOT / TESTS_DIR / repoPath / testsPath）`)
      }
      // 域目录与 qa/ 都在二级目录：说明符必须从 '../../' 起
      if (/^\s*\}?\s*from\s+'\.\.\/(?:src|electron)\//m.test(src)) {
        suspects.push(`${rel} · 模块说明符少一级`)
      }
      if (/\bimport\(\s*'\.\.\/(?:src|electron)\//.test(src)) {
        suspects.push(`${rel} · 动态 import 少一级`)
      }
    }
    expect(suspects, `以下用例的路径写法不合约定：\n${suspects.join('\n')}`).toEqual([])
  })
})
