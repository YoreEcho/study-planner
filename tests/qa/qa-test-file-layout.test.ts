/**
 * QA · 测试目录分层护栏（2026-12-12 新增）
 * ------------------------------------------------------------
 * 背景：此前 56 个用例平铺在 `tests/` 根下，只能靠 `v2-`/`v3-`/`v4-28-` 这类版本前缀
 * 猜内容。2026-12-12 按功能域拆成 core / data / import / ui / desktop / qa 六个目录
 * （约定见 `tests/README.md`）。
 *
 * 为什么拆完还要加护栏：
 *   ① 分层一旦没有守卫，下一个新用例最省事的写法就是继续往 `tests/` 根下丢，
 *      半年后又回到「56 个文件平铺」的起点，本轮迁移白做；
 *   ② 迁移中最容易改错的不是目录本身，而是**相对路径深度**（域目录比 tests/ 深一层）。
 *      本轮实测有 6 个文件因为 `path.resolve(here, '..')` 少写一级而 ENOENT ——
 *      这类错误会立刻报错，但更隐蔽的是「路径写对了、指向了别处同名文件」。
 *      所以本文件同时钉死支撑文件的位置，避免有人「顺手」把它们挪进子目录后，
 *      `vite.config.ts` 的 electron 别名与 `qa-test-isolation` 的读取路径静默失配。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
/** 仓库根（tests/qa/ 上溯两级） */
const REPO_ROOT = path.resolve(here, '..', '..')
const TESTS_DIR = path.join(REPO_ROOT, 'tests')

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

  it('支撑文件必须留在 tests/ 根：electron-stub.ts 与 test-root.ts', () => {
    // vite.config.ts 的 resolve.alias(/^electron$/) 指向 tests/electron-stub.ts，
    // qa-test-isolation 也按 'tests/electron-stub.ts' 读源码；这两处一旦挪动，
    // 失败信息会指向「别名找不到」，而不是「文件被搬走」，极易误诊。
    for (const f of ['electron-stub.ts', 'test-root.ts']) {
      expect(fs.existsSync(path.join(TESTS_DIR, f)), `tests/${f} 必须留在 tests/ 根下`).toBe(true)
    }
    expect(fs.existsSync(path.join(TESTS_DIR, 'fixtures')), '共享夹具目录 tests/fixtures 必须保留').toBe(true)
    expect(fs.existsSync(path.join(TESTS_DIR, 'helpers')), '共享 helper 目录 tests/helpers 必须保留').toBe(true)
  })

  it('域目录内的用例不得再用「相对 tests/ 根」的一级路径（少写一级 .. 是本轮真实事故）', () => {
    // 只查最典型的两类写法：from '../src/...' 与 path.resolve(here, '..')
    // 域目录深一层，正确写法分别是 '../../src/...' 与 path.resolve(here, '..', '..')。
    //
    // ★ 两个必须排除的假阳性来源（都真实踩过）：
    //   ① 注释里举例写的 `path.resolve(here, '..')` —— 先剥注释再匹配；
    //   ② 断言字符串里被引用的源码片段（如 toContain("from '../src/lib/x'")）——
    //      它断的是被测源码的内容，不是本文件的导入；因此只认行首/续行的 from。
    const suspects: string[] = []
    const stripComments = (s: string): string =>
      s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')

    for (const rel of allTestFiles()) {
      if (!rel.includes('/')) continue
      if (rel === 'qa/qa-test-file-layout.test.ts') continue // 本文件正文里就有反例字面量
      const src = stripComments(fs.readFileSync(path.join(TESTS_DIR, rel), 'utf-8'))

      if (/^\s*\}?\s*from\s+'\.\.\/(?:src|electron)\//m.test(src)) {
        suspects.push(`${rel} · 模块说明符少一级`)
      }
      if (/\bimport\(\s*'\.\.\/(?:src|electron)\//.test(src)) {
        suspects.push(`${rel} · 动态 import 少一级`)
      }
      if (/path\.resolve\(\s*(?:here|HERE|__dirname)\s*,\s*'\.\.'\s*\)/.test(src)) {
        suspects.push(`${rel} · 仓库根只上溯一级`)
      }
    }
    expect(suspects, `路径深度疑似不足：\n${suspects.join('\n')}`).toEqual([])
  })
})
