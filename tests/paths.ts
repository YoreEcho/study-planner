/**
 * 测试的路径基准（2026-12-12 新增）
 * ------------------------------------------------------------
 * 为什么要有这个文件：此前每个用例各自写
 *   `const here = path.dirname(fileURLToPath(import.meta.url))`
 *   `const ROOT = path.resolve(here, '..', '..')`
 * 靠**手数 `..` 的层数**表达「仓库根」。这在 2026-12-12 的「测试按功能域分目录」
 * 迁移里真实咬了两次：
 *   ① 6 个文件因为少写（或多写）一级而 ENOENT；
 *   ② 1 个文件把夹具目录指到了不存在的 `tests/import/fixtures`，而用例里有
 *      `if (!fs.existsSync(p)) return` 的兜底 —— 六个冒烟用例静默全跳过、测试仍全绿。
 * 层数一旦散落在 90 个文件里，就没有任何单一位置能保证「所有人算的是同一个根」。
 *
 * 因此约定：
 *   - 需要仓库根（读 src/、electron/、public/、package.json…）→ 用 `REPO_ROOT`；
 *   - 需要 tests/ 目录本身（读 fixtures/、helpers/、electron-stub.ts…）→ 用 `TESTS_DIR`；
 *   - 需要拼子路径 → 用 `repoPath('src', 'types.ts')` / `testsPath('fixtures', 'x.json')`，
 *     不要自己 `path.resolve(TESTS_DIR, '../../..')`。
 *   - 用例文件自己的目录仍可用 `import.meta.dirname`（这才是「本文件所在目录」的正解）。
 *
 * 本文件本身**只做路径计算**，不读盘、不依赖 electron，任何用例都可以安全导入。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** 本文件所在的 tests/ 目录 */
export const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))

/** 仓库根（tests/ 的上一级） */
export const REPO_ROOT = path.resolve(TESTS_DIR, '..')

/** 拼仓库内绝对路径，如 repoPath('src', 'types.ts') */
export const repoPath = (...segments: string[]): string => path.join(REPO_ROOT, ...segments)

/** 拼 tests/ 内绝对路径，如 testsPath('fixtures', 'ranking', 'bcmr-normal.json') */
export const testsPath = (...segments: string[]): string => path.join(TESTS_DIR, ...segments)
