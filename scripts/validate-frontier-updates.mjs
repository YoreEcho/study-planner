#!/usr/bin/env node
/**
 * 近期动态数据集 · 校验入口（CI / 本地发布前门禁）
 * ============================================================================
 * 用法：
 *   node scripts/validate-frontier-updates.mjs                     # 校验 src/data/frontier-updates/*.json
 *   node scripts/validate-frontier-updates.mjs <file> [file...]    # 校验指定文件
 *   npm run verify:frontier                                         # 同上（无参数）
 *
 * 退出码：0 = 全部通过（warn 不影响）；1 = 至少一处 error 或文件不可读
 *
 * ★ 目录为什么是 src/data 而不是 public ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   第一版走「内置 + 手动检查」（文档 §3.4 路线 A）：批次随应用版本发布，
 *   数据由 `src/data/frontierUpdates.ts` 直接 import，渲染进程无需 fetch。
 *   Electron 生产态是 file://，`fetch('./xxx.json')` 会被同源策略拦下，
 *   放 public 反而要额外加一条 IPC —— 而路线 A 的价值正是"没有运行时读写"。
 *   （升级到路线 B 时这里再加一个远端目录，不替换本目录。）
 *
 * ★★ 为什么规则不写在本文件里 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   校验规则在 `src/lib/frontierUpdates.ts`，本文件只是 CLI 壳。
 *   若规则写两份（脚本一份、客户端一份），必然分叉：脚本放行 400 字摘要、
 *   客户端按 200 字截断渲染，于是「CI 全绿但界面被截」——这是最典型的
 *   "两条防线互相掩护"的失效模式。所以这里**只做 I/O 与退出码**。
 *
 * ★ 专业代码集合的来源
 *   读 `public/disciplines.json` 的 `disciplines[].code`，与界面下拉、院校库文件
 *   完全是同一份真值源；不在这里手写 9 个代码，避免新增专业时漏改。
 *
 * ★ 本脚本不联网，也不校验"来源是否真的授权"——那只能人工核实。
 */

import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT, loadLibModule } from './load-ts-module.mjs'

const PUBLISH_DIR = path.join(REPO_ROOT, 'src', 'data', 'frontier-updates')
const DISCIPLINES = path.join(REPO_ROOT, 'public', 'disciplines.json')

/** 读取合法专业代码集合（失败直接让脚本崩：没有真值源就不该宣称校验通过） */
function readAllowedCodes() {
  const raw = JSON.parse(fs.readFileSync(DISCIPLINES, 'utf-8'))
  const list = Array.isArray(raw?.disciplines) ? raw.disciplines : []
  const codes = list.map((d) => d?.code).filter((c) => typeof c === 'string' && c.trim() !== '')
  if (codes.length === 0) {
    throw new Error('public/disciplines.json 里没有任何 disciplines[].code —— 拒绝在无真值源的情况下校验')
  }
  return codes
}

/** 待校验文件：显式参数优先；否则扫发布目录（目录不存在视为"尚未发布"，不是错误） */
function resolveTargets(argv) {
  const explicit = argv.filter((a) => !a.startsWith('-'))
  if (explicit.length > 0) return explicit.map((p) => path.resolve(p))

  if (!fs.existsSync(PUBLISH_DIR)) {
    console.log(`[frontier] 发布目录尚不存在（${path.relative(REPO_ROOT, PUBLISH_DIR)}），本批次无需校验。`)
    return []
  }
  const files = fs
    .readdirSync(PUBLISH_DIR)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .sort()
    .map((f) => path.join(PUBLISH_DIR, f))

  if (files.length === 0) {
    console.log(`[frontier] 发布目录为空（${path.relative(REPO_ROOT, PUBLISH_DIR)}），本批次无需校验。`)
  }
  return files
}

async function main() {
  const argv = process.argv.slice(2)
  const targets = resolveTargets(argv)
  if (targets.length === 0) process.exit(0)

  const mod = await loadLibModule('frontierUpdates')
  const allowedCodes = readAllowedCodes()

  let failed = 0
  let warned = 0

  for (const file of targets) {
    const rel = path.relative(REPO_ROOT, file)
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    } catch (e) {
      console.error(`\n✗ ${rel}\n  JSON 解析失败：${e instanceof Error ? e.message : String(e)}`)
      failed += 1
      continue
    }

    const result = mod.validateFrontierDataset(parsed, allowedCodes)
    if (result.issues.length > 0) {
      const text = mod.formatFrontierIssues(result.issues)
      if (result.ok) {
        console.warn(`\n⚠ ${rel}（${result.warnCount} 条告警，不阻塞发布）\n${text}`)
      } else {
        console.error(`\n✗ ${rel}（${result.errorCount} 处错误 / ${result.warnCount} 条告警）\n${text}`)
      }
    }

    if (!result.ok) failed += 1
    warned += result.warnCount
    if (result.ok && result.issues.length === 0) {
      const n = Array.isArray(parsed?.items) ? parsed.items.length : 0
      console.log(`✓ ${rel}  schema v1 · edition ${parsed?.edition ?? '?'} · ${n} 条`)
    }
  }

  if (failed > 0) {
    console.error(`\n[frontier] ${failed}/${targets.length} 个文件校验失败，发布流程应阻断。`)
    process.exit(1)
  }
  console.log(`\n[frontier] ${targets.length} 个文件全部通过${warned > 0 ? `（${warned} 条告警）` : ''}。`)
}

main().catch((e) => {
  console.error('[frontier] 校验脚本自身出错：', e)
  process.exit(1)
})
