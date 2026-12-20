/**
 * QA · V4.13 应用版本 / 院校数据版本「不得硬编码」护栏（对应 V4-PLAN 的 U1）
 *
 * ══════════════════════════════════════════════════════════════════════
 * 背景：这是一个**已经真实发生过**的缺陷，不是假想风险。
 *
 *   `src/components/SettingsView.tsx` 曾写死
 *     APP_VERSION_LABEL = '学习计划助手 v3.0-preview'
 *     UNI_DATA_VERSION  = '2026.09'
 *   而打包版本一路走到 **4.3.4**、院校库种子早已是 `2026.10-08xx rN`。
 *   ⇒ 用户装的是 4.3.4，界面却显示 v3.0-preview / 数据版本 2026.09。
 *
 * 为什么单测抓不到：tsc 不管字符串内容，vitest 也没有任何用例断言这两个串
 * （本护栏编写时实测：`grep 'v3.0-preview|2026.09' tests/` 仅命中本文件自身）。
 * 这类「纯文案漂移」只能靠静态扫描源码拦截。
 *
 * ══════════════════════════════════════════════════════════════════════
 * 护栏拦什么
 *
 * ① src/ 与 electron/ 下**不得再出现**形如 `v3.0-preview` / `2026.09` 的版本字面量
 *    （白名单只放本护栏自己与本文件顶部注释里的「反例引用」）。
 * ② package.json 的 version 必须**非空且合法 semver** —— `__APP_VERSION__` 靠它，
 *    它若被清空，`define` 会注入 `undefined`，界面将显示 `vundefined`。
 * ③ vite.config.ts 必须真的定义了 `__APP_VERSION__`，且**取自 package.json**
 *    （不许写死字符串，否则等于把 bug 挪个位置）。
 * ④ SettingsView 消费点必须用模板串而非裸字面量。
 *
 * ⚠️ 本护栏**只锁「不许硬编码」**，不锁「具体显示成什么」——
 *    版本号本来就会随迭代变，锁死具体值等于给自己埋一个下次必红的断言。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

import { REPO_ROOT } from '../paths'
const projRoot = REPO_ROOT
const readSrc = (rel: string): string => fs.readFileSync(path.resolve(projRoot, rel), 'utf-8')

/** 递归收集源码文件（只收 .ts/.tsx，跳过 node_modules / dist / release 等）。 */
function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'dist-electron', 'release', 'release-v2', 'release-v3', 'assets', 'build', '.git'].includes(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collectSourceFiles(full, out)
    else if (/\.tsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

/**
 * 剥掉注释再扫。
 * 本护栏大量引用「反例字符串」（如 `v3.0-preview`）来解释缺陷，
 * 不剥注释就会自己骂自己 —— 这类护栏失效的最常见原因。
 */
function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, (_m, p1) => p1)
}

describe('QA · V4.13 版本号不得硬编码（U1）', () => {
  const settingsView = readSrc('src/components/SettingsView.tsx')
  const viteConfig = readSrc('vite.config.ts')
  const pkg = JSON.parse(readSrc('package.json')) as { version?: unknown }

  it('① 源码里不再出现历史版本字面量（v3.0-preview / 2026.09）', () => {
    const offenders: string[] = []
    for (const root of ['src', 'electron']) {
      for (const file of collectSourceFiles(path.resolve(projRoot, root))) {
        const code = stripComments(fs.readFileSync(file, 'utf-8'))
        for (const needle of ['v3.0-preview', '2026.09']) {
          if (code.includes(needle)) {
            offenders.push(`${path.relative(projRoot, file)} 命中 ${needle}`)
          }
        }
      }
    }
    expect(offenders, `源码出现硬编码版本字面量：\n${offenders.join('\n')}`).toEqual([])
  })

  it('② package.json 的 version 是非空合法 semver（__APP_VERSION__ 的唯一真源）', () => {
    expect(typeof pkg.version, 'package.json 缺 version，界面会显示 vundefined').toBe('string')
    const v = String(pkg.version)
    expect(v.trim().length, 'package.json 的 version 为空').toBeGreaterThan(0)
    // semver 核心：主版本.次版本.修订号，可带预发布/构建后缀
    expect(v, `version「${v}」不是合法 semver`).toMatch(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/)
  })

  it('③ vite.config.ts 从 package.json 读 version 并 define 注入（非写死）', () => {
    expect(viteConfig, 'vite.config.ts 未 define __APP_VERSION__').toContain('__APP_VERSION__')
    // 必须读 package.json，而不是写一个字符串常量
    expect(viteConfig, 'vite.config.ts 未读取 package.json').toMatch(/readFileSync[\s\S]*?package\.json/)
    // 注入值必须来自读出来的变量
    expect(viteConfig, 'define 的值未引用读出的 appVersion 变量').toMatch(/__APP_VERSION__:\s*JSON\.stringify\(\s*appVersion\s*\)/)
  })

  it('④ SettingsView 用注入值拼版本串，不再有裸字面量', () => {
    const code = stripComments(settingsView)
    expect(code, '未消费 __APP_VERSION__').toContain('__APP_VERSION__')
    expect(code, 'APP_VERSION_LABEL 应由 __APP_VERSION__ 拼出').toMatch(/APP_VERSION_LABEL\s*=\s*`[^`]*\$\{APP_VERSION\}/)
    expect(code, 'APP_VERSION_SHORT 应由 __APP_VERSION__ 拼出').toMatch(/APP_VERSION_SHORT\s*=\s*`[^`]*\$\{APP_VERSION\}/)
  })

  it('⑤ 院校数据版本三处展示点均读 state，且 state 来自 discGet', () => {
    const code = stripComments(settingsView)
    // 精简设置页后保留的三处使用点：
    //   ① 数据口径折叠摘要尾标 ② 院校库「数据版本 … 共 N 所」行 ③ 数据页「数据版本」行
    // （折叠体内重复的「专业库快照版本」与取证行已随解释性文案一起删除）
    const uses = code.match(/libraryVersion \?\? UNI_DATA_VERSION_FALLBACK/g) ?? []
    expect(uses.length, `「libraryVersion ?? UNI_DATA_VERSION_FALLBACK」应出现 3 次，实际 ${uses.length}`).toBe(3)
    // state 来源必须是 discGet 快照，不能凭空造
    expect(code, 'libraryVersion 未从 discGet 快照赋值').toMatch(/setLibraryVersion\(\s*snap\.libraryVersion\s*\?\?\s*null\s*\)/)
    // 快照字段必须声明为可选，避免既有解构与断言被破坏
    const types = readSrc('src/types.ts')
    expect(types, 'DisciplineSnapshot.libraryVersion 必须声明为可选字段').toMatch(/libraryVersion\?:\s*string/)
  })
})
