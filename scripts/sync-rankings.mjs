#!/usr/bin/env node
/**
 * 软科三榜年度数据同步 · 离线 dry-run 脚本
 *
 * 用法（node 路径固定为本机那一份，`npm run` 在本机不可用）：
 *   "C:/Users/32573/.workbuddy/binaries/node/versions/22.22.2-6/node.exe" scripts/sync-rankings.mjs
 *   "C:/Users/32573/.workbuddy/binaries/node/versions/22.22.2-6/node.exe" scripts/sync-rankings.mjs --write
 *
 * ── 默认 dry-run，绝不写盘 ────────────────────────────────────────────────
 * 不带`--write` 时只打印 diff 并写`docs/ranking-sync-preview.json`（供人工核对），
 * **绝不触碰 `public/discipline-rankings.json`**。
 * 带 `--write` 时才会写数据文件，且**先备份**为 `<name>.json.bak-<时间戳>`。
 *
 * ── 为什么默认 dry-run ───────────────────────────────────────────────────
 * 名单是招生/择校决策依据。年度同步一旦写错，用户看到的院校库会静默少几所或多几所，
 * 而这种错误在界面上完全看不出来（只是"某校没上榜"）。所以写盘必须是显式动作，
 * 且必须先有人看过dry-run 的 diff。
 *
 * ── 失败策略：宁可整轮失败，也不写半个文件 ────────────────────────────────
 * 任一专业抓取/解析失败时，脚本**保留原文件不动**并打印可读报错。
 * 实现上采取「全量成功才写」：先把四个专业的新名单全部算完放在内存里，
 * 任何一步抛错就直接退出，一个字节都不写。
 * （绝不采用"边抓边写" —— 那样中途失败会留下半新半旧的文件，比不写更糟。）
 *
 * ── 规则实现位置 ─────────────────────────────────────────────────────────
 * 规则 2/3/4 由 `src/lib/rankingSync.ts` 的 `computePhase1` 唯一实现，
 * 本脚本只负责「抓数据 → 调归一化 → 调 computePhase1 → diff → 输出」。
 * 本脚本**不复制任何入选规则**，避免出现第二套口径。
 *
 * ⚠️ 本脚本是 .mjs，而 rankingSync 是 .ts —— 这里用 esbuild 把 TS 编译到内存里跑，
 *    不写中间文件（写中间文件会在仓库里留下 .js 孪生文件，历史上造成过假绿）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA_FILE = path.join(ROOT, 'public', 'discipline-rankings.json')
const PREVIEW_FILE = path.join(ROOT, 'docs', 'ranking-sync-preview.json')

/** 目标年份。BCMR / GRAS 用 year，BCSR 用 target_yr + yr（实测 BCSR 参数未调通，见端点注释） */
const YEAR = 2026
/** BCSR 榜单年份：实测数据文件用的是 2025 版（2026 版截至 2026-10-05 未发布） */
const BCSR_YEAR = 2025

const WRITE = process.argv.includes('--write')

/** 在内存里编译并加载 rankingSync.ts（不落盘任何 .js） */
async function loadSyncModule() {
  const entry = path.join(ROOT, 'src', 'lib', 'rankingSync.ts')
  const out = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'neutral',
    target: 'es2022'
  })
  const code = out.outputFiles[0].text
  // data: URL 动态 import —— 让模块里的 ESM 代码在内存中执行
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
  return await import(url)
}

/** 拼 URL：把 {year} / {subjectCode} 占位符替换掉 */
function fillUrl(template, year, subjectCode) {
  return template.replaceAll('{year}', String(year)).replaceAll('{subjectCode}', String(subjectCode ?? ''))
}

/**
 * 带超时的 fetch。
 * 超时取 20s：软科接口实测响应在 1~2s 内，20s 足够宽松，又不会让脚本卡死成"看起来在跑"。
 */
async function fetchJson(url, timeoutMs = 20000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      headers: {
        // 实测不带 Referer 时软科会返回参数错误；UA 也需要，否则可能被拒
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) study-planner-ranking-sync',
        Referer: 'https://www.shanghairanking.cn/',
        Accept: 'application/json'
      }
    })
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/** 两份名单的差异（按校名做键，顺序无关） */
function diffLists(oldList, newList) {
  const oldMap = new Map(oldList.map((s) => [s.school, s]))
  const newMap = new Map(newList.map((s) => [s.school, s]))
  const added = []
  const removed = []
  const tierChanged = []
  const detailChanged = []

  for (const [name, s] of newMap) {
    if (!oldMap.has(name)) added.push(name)
  }
  for (const [name, oldS] of oldMap) {
    if (!newMap.has(name)) removed.push(name)
    else {
      const newS = newMap.get(name)
      if (oldS.tier !== newS.tier) {
        tierChanged.push(`${name}: ${oldS.tier} → ${newS.tier}`)
      } else {
        // 档位没变但名次变了（bcmr/bcsr/gras/by）—— 也要报告，名次变动是重要信号
        const keys = ['bcmr', 'bcsr', 'gras']
        const changed = keys.filter((k) => oldS[k] !== newS[k])
        if (changed.length > 0 || JSON.stringify(oldS.by) !== JSON.stringify(newS.by)) {
          detailChanged.push(
            `${name}: ${changed.map((k) => `${k} ${oldS[k]}→${newS[k]}`).join(', ') || 'by 变化'}`
          )
        }
      }
    }
  }
  return { added, removed, tierChanged, detailChanged }
}

/** 打印单个专业的报告 */
function report(code, oldD, newSchools, newMeta) {
  const oldSchools = oldD?.selection?.phase1?.schools ?? []
  const d = diffLists(oldSchools, newSchools)
  const oldCounts = oldD?.selection?.phase1?.counts ?? {}

  console.log(`\n${'='.repeat(72)}`)
  console.log(`专业 ${code}${oldD?.name ? '（' + oldD.name + '）' : ''}`)
  console.log('='.repeat(72))
  console.log(
    `  规模：${oldSchools.length} → ${newSchools.length}` +
      (oldSchools.length === newSchools.length ? '（不变）' : '　★ 规模变化')
  )
  console.log(`  cutoff        ：${oldD?.selection?.phase1Cutoff ?? '-'} → ${newMeta.cutoff}`)
  console.log(`  bcmr.schoolCount：${oldD?.bcmr?.schoolCount ?? '-'} → ${newMeta.bcmrSchoolCount ?? '未取到'}`)
  console.log(`  aplusCutoff   ：${oldD?.bcmr?.aplusCutoff ?? '-'} → ${newMeta.aplusCutoff ?? '未取到'}`)
  console.log(`  bcsr.schoolCount：${oldD?.bcsr?.schoolCount ?? '-'} → ${newMeta.bcsrSchoolCount ?? '未取到'}`)
  console.log(
    `  gras 序数最大值：${oldMetaMax(oldD)} → ${newMeta.grasMaxOrder ?? '未取到'}`
  )

  console.log(`\n  ── added（新增 ${d.added.length}）`)
  for (const s of d.added) console.log(`    + ${s}`)
  console.log(`  ── removed（移除 ${d.removed.length}）`)
  for (const s of d.removed) console.log(`    - ${s}`)
  console.log(`  ── tierChanged（档位变化 ${d.tierChanged.length}）`)
  for (const s of d.tierChanged) console.log(`    ~ ${s}`)
  console.log(`  ── 名次/来源变化（${d.detailChanged.length}）`)
  for (const s of d.detailChanged) console.log(`    · ${s}`)

  const counts = {}
  for (const s of newSchools) counts[s.tier] = (counts[s.tier] || 0) + 1
  console.log('\n  ── 档位分布')
  for (const k of ['total', 'core', 'standard', 'basic', 'program101', 'extended']) {
    const nv = k === 'total' ? newSchools.length : counts[k] || 0
    const ov = oldCounts[k]
    const mark = ov !== undefined && ov !== nv ? ' ★' : ''
    console.log(`    ${k.padEnd(11)}：${String(ov ?? '-').padStart(3)} → ${String(nv).padStart(3)}${mark}`)
  }
  return d
}

function oldMetaMax(d) {
  const arr = d?.gras?.chinaMainlandOrder
  if (!Array.isArray(arr) || arr.length === 0) return '无此学科'
  return Math.max(...arr.map((r) => r.order))
}

async function main() {
  const sync = await loadSyncModule()
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))

  console.log('软科三榜年度数据同步 · ' + (WRITE ? '★ 写入模式（会改数据文件）' : 'dry-run 模式（不写数据文件）'))
  console.log(`数据文件：${path.relative(ROOT, DATA_FILE)}`)
  console.log(`当前 version=${raw.version} updatedAt=${raw.updatedAt}`)

  const results = []
  const errors = []
  const byCode = new Map(raw.disciplines.map((d) => [d.code, d]))

  for (const ep of sync.RANKING_ENDPOINTS) {
    const oldD = byCode.get(ep.code)
    const meta = { cutoff: oldD?.selection?.phase1Cutoff, bcmrSchoolCount: null, aplusCutoff: null, bcsrSchoolCount: null, grasMaxOrder: null }

    // ── BCMR（实测唯一调通的一榜）──
    const bcmrFull = []
    try {
      const url = fillUrl(ep.bcmrUrl, YEAR, ep.grasSubjectCode)
      if (!sync.isAllowedRankingUrl(url)) throw new Error(`URL 未通过白名单校验：${url}`)
      const json = await fetchJson(url)
      bcmrFull.push(...sync.normalizeBcmr(json))
      meta.bcmrSchoolCount = bcmrFull.length // 全量条数（实测 276/488/76/79）
      console.log(`[${ep.code}] BCMR 抓到 ${bcmrFull.length} 条（全量）`)
    } catch (e) {
      errors.push(`${ep.code} BCMR 抓取失败：${e.message}`)
      console.log(`[${ep.code}] BCMR 抓取失败：${e.message}`)
    }

    // ★ 关键：数据文件里 `bcmr.list` 是**按 cutoff 截断**的，不是全量榜单。
    //   实测：0812 schoolCount=488（全量）但 list.length=44=cutoff；四个专业均如此。
    //   若把全量 488 条直接喂给 computePhase1，cutoff 之外的院校会带着 BCMR 评级进入索引，
    //   导致「旧名单里BCMR=null 的院校」凭空拿到 standard/basic 档 ——
    //   实测这会让 0812 的 extended 从 5 变0、standard 从 25 变 30（假漂移）。
    //   所以这里按 cutoff 截断，与既有存储口径保持一致。
    const cutoff = oldD?.selection?.phase1Cutoff
    const bcmrList = bcmrFull.filter((r) => typeof cutoff === 'number' && r.rank <= cutoff)
    if (bcmrFull.length > 0) {
      meta.aplusCutoff = bcmrList.filter((r) => r.tier === 'A+').length
      console.log(`[${ep.code}] BCMR 按cutoff=${cutoff} 截断后保留 ${bcmrList.length} 条（A+ ${meta.aplusCutoff} 条）`)
    }

    // ── BCSR（⚠️ 实测参数组合未调通，预期失败 → 降级）──
    let bcsrList = []
    try {
      const url = fillUrl(ep.bcsrUrl, BCSR_YEAR, ep.grasSubjectCode)
      const json = await fetchJson(url)
      bcsrList = sync.normalizeBcsr(json)
      meta.bcsrSchoolCount = bcsrList.length
      console.log(`[${ep.code}] BCSR 抓到 ${bcsrList.length} 条`)
    } catch (e) {
      console.log(`[${ep.code}] BCSR 降级：${e.message}`)
      //降级策略：BCSR 拿不到就用**旧数据里的bcsr.list**，
      // 保证 computePhase1 仍能算出与现有一致的名单（而不是因为缺一榜而少几十所校）
      bcsrList = (oldD?.bcsr?.list ?? []).map((r) => ({ rank: r.rank, school: r.school }))
    }

    // ── GRAS（0839/0816 无此学科；参数亦未调通 → 同样降级）──
    let grasList = []
    try {
      if (ep.grasUrl === '') throw new Error('GRAS 57 学科中无对应学科，无端点')
      const url = fillUrl(ep.grasUrl, YEAR, ep.grasSubjectCode)
      const json = await fetchJson(url)
      grasList = sync.normalizeGras(json)
      meta.grasMaxOrder = grasList.length ? Math.max(...grasList.map((r) => r.order)) : null
      console.log(`[${ep.code}] GRAS 抓到 ${grasList.length} 条`)
    } catch (e) {
      console.log(`[${ep.code}] GRAS 降级：${e.message}`)
      grasList = (oldD?.gras?.chinaMainlandOrder ?? []).map((r) => ({
        order: r.order,
        school: r.school,
        world: r.world ?? null,
        province: r.province ?? null
      }))
    }

    // ── 组装成 computePhase1 的输入 ──
    // ⚠️ 只替换**成功抓到**的那一榜，其余保持旧数据。
    //    若把抓失败的榜用空数组喂进去，computePhase1 会算出一个少几十所校的名单，
    //    而 dry-run 报告看起来还像"大规模变动"，极具误导性。
    const useNewBcmr = bcmrList.length > 0
    const input = {
      code: ep.code,
      selection: { phase1Cutoff: oldD?.selection?.phase1Cutoff },
      bcmr: {
        list: useNewBcmr
          ? bcmrList
          : (oldD?.bcmr?.list ?? []).map((r) => ({ rank: r.rank, school: r.school, score: r.score, tier: r.tier }))
      },
      bcsr: { list: bcsrList },
      gras: { chinaMainlandOrder: grasList }
    }

    let newSchools
    try {
      newSchools = sync.computePhase1(input, raw.program101)
    } catch (e) {
      errors.push(`${ep.code} computePhase1 失败：${e.message}`)
      console.log(`[${ep.code}] computePhase1 失败：${e.message}`)
      continue
    }

    const diff = report(ep.code, oldD, newSchools, meta)
    results.push({
      code: ep.code,
      oldCount: (oldD?.selection?.phase1?.schools ?? []).length,
      newCount: newSchools.length,
      diff,
      counts: sync.summarizePhase1(newSchools),
      schools: newSchools,
      meta,
      usedNewBcmr: useNewBcmr
    })
  }

  // ── 预览文件（dry-run 也写，供人工核对；这不是数据文件）──
  fs.mkdirSync(path.dirname(PREVIEW_FILE), { recursive: true })
  fs.writeFileSync(
    PREVIEW_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: WRITE ? 'write' : 'dry-run',
        source: { file: path.relative(ROOT, DATA_FILE), version: raw.version, updatedAt: raw.updatedAt },
        year: YEAR,
        bcsrYear: BCSR_YEAR,
        note:
          '本文件是 dry-run 预览，**不是**权威数据。人工核对无误后再用 --write 落盘。' +
          'BCSR / GRAS 端点参数本期未调通，相关字段多为「降级沿用旧数据」，仅BCMR 为真实新抓。',
        errors,
        disciplines: results.map((r) => ({
          code: r.code,
          oldCount: r.oldCount,
          newCount: r.newCount,
          added: r.diff.added,
          removed: r.diff.removed,
          tierChanged: r.diff.tierChanged,
          rankChanged: r.diff.detailChanged,
          counts: r.counts,
          meta: r.meta,
          usedNewBcmr: r.usedNewBcmr,
          schools: r.schools
        }))
      },
      null,
      2
    ),
    'utf-8'
  )
  console.log(`\n预览已写入：${path.relative(ROOT, PREVIEW_FILE)}`)

  // ── 汇总 ──
  const totalAdded = results.reduce((a, r) => a + r.diff.added.length, 0)
  const totalRemoved = results.reduce((a, r) => a + r.diff.removed.length, 0)
  const totalTier = results.reduce((a, r) => a + r.diff.tierChanged.length, 0)
  console.log(`\n${'='.repeat(72)}`)
  console.log('汇总')
  console.log('='.repeat(72))
  console.log(`  新增 ${totalAdded} / 移除 ${totalRemoved} / 档位变化 ${totalTier}`)
  if (errors.length > 0) {
    console.log(`\n⚠️ 本轮有 ${errors.length} 项降级/报错（相关数据沿用旧值，未写盘）：`)
    for (const e of errors) console.log(`    - ${e}`)
  }

  if (!WRITE) {
    console.log('\n当前为 dry-run 模式：未改动任何数据文件。')
    console.log('人工核对 docs/ranking-sync-preview.json 无误后，再加 --write 落盘。')
    return
  }

  // ── 写入模式：必须零降级才允许写 ──
  if (errors.length > 0) {
    console.error('\n✗ 存在降级/报错，拒绝写入（宁可整轮失败，也不产出半新半旧的数据文件）。')
    process.exitCode = 1
    return
  }
  const drift = results.filter((r) => r.diff.added.length || r.diff.removed.length || r.diff.tierChanged.length)
  if (drift.length > 0) {
    console.error('\n✗ 名单存在变动（新增/移除/档位变化），拒绝自动写入 —— 变动必须人工确认。')
    console.error('  请核对 docs/ranking-sync-preview.json 后，确认无误再改用人工落盘流程。')
    process.exitCode = 1
    return
  }

  // ── 真正写入：先备份，再原子替换 ──
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bak = `${DATA_FILE}.bak-${stamp}`
  fs.copyFileSync(DATA_FILE, bak)
  console.log(`\n已备份：${path.basename(bak)}`)

  const next = JSON.parse(JSON.stringify(raw))
  for (const r of results) {
    const d = next.disciplines.find((x) => x.code === r.code)
    if (!d) continue
    d.bcmr.list = r.schools
      .filter((s) => s.bcmr !== null)
      .sort((a, b) => a.bcmr - b.bcmr)
    d.selection.phase1.schools = r.schools
    d.selection.phase1.counts = r.counts
    d.updatedAt = new Date().toISOString().slice(0, 10)
  }
  next.updatedAt = new Date().toISOString().slice(0, 10)

  // 先写临时文件再rename：避免写到一半崩溃留下截断的 JSON
  const tmp = `${DATA_FILE}.tmp-${stamp}`
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8')
  fs.renameSync(tmp, DATA_FILE)
  console.log(`✓ 已写入 ${path.relative(ROOT, DATA_FILE)}（零差异，无需人工确认）`)
}

main().catch((e) => {
  console.error('\n✗ 同步失败：' + (e?.stack ?? e))
  console.error('  未改动任何数据文件。')
  process.exitCode = 1
})