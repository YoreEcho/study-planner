/**
 * `.mjs` 脚本加载 `src/lib/*.ts` 的**唯一**入口（esbuild 动态加载）。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────────
 *   阶段二首批的改造点⑥「专业清单的单一配置源」把专业清单放进了
 *   `src/lib/disciplineSpecs.ts`（**TypeScript**，因为 `src/lib/rankingSync.ts`
 *   也必须读它，而后者不能 import node 模块 ⇒ 清单必须是纯 TS）。
 *   `.mjs` 脚本不能直接 `import` 一个 `.ts` 文件 ⇒ 需要在运行时把它打成
 *   ESM data: URL 再动态 import。
 *
 * ── 既有先例 ────────────────────────────────────────────────────────────────
 *   `scripts/derive-new-disciplines.mjs` 与 `scripts/fetch-new-disciplines.mjs`
 *   原本各自内联了一份 `loadSyncModule()`（重复代码）。本文件把那份逻辑**收敛**
 *   到一处，并支持加载任意 `src/lib/*.ts`。
 *
 * ⚠️ 本文件**只做加载**，不含任何专业清单/配置 ⇒ 不是「第二处真值源」。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 仓库根目录（本文件位于 `<root>/scripts/`） */
export const REPO_ROOT = path.resolve(HERE, '..')

/**
 * 把 `src/lib/` 下的一个 TypeScript 模块加载成可用的 ESM 命名空间。
 *
 * @param relPath 相对 `src/lib/` 的路径，如 `'disciplineSpecs'` / `'rankingSync'`
 * @returns 该模块的命名空间对象
 */
export async function loadLibModule(relPath) {
  const entry = path.join(REPO_ROOT, 'src', 'lib', `${relPath}.ts`)
  const out = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'neutral',
    target: 'es2022'
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
  return await import(url)
}
