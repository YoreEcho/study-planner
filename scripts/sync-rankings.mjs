#!/usr/bin/env node
/**
 * 软科三榜年度数据同步 · 离线 dry-run 脚本
 *
 * 用法（node 路径固定为本机那一份，`npm run` 在本机不可用）：
 *   node scripts/sync-rankings.mjs
 *   node scripts/sync-rankings.mjs --write
 *   "...node.exe" scripts/sync-rankings.mjs --bcsr-year=2026        # BCSR 2026 换榜 dry-run
 *   "...node.exe" scripts/sync-rankings.mjs --bcsr-year=2026 --write --force
 *
 * ── 默认 dry-run，绝不写盘 ────────────────────────────────────────────────
 * 不带 `--write` 时只打印 diff 并写 `docs/ranking-sync-preview.json`（供人工核对），
 * **绝不触碰 `public/discipline-rankings.json`**。
 * 带 `--write` 时才会写数据文件，且**先备份**为 `<name>.json.bak-<时间戳>`。
 *
 * ── 三榜全部真实联网抓取（2026-10-19 起不再降级沿用旧数据）────────────────
 * BCMR / BCSR / GRAS 三个端点的 URL 与返回结构均已实测调通（见 rankingSync.ts 注释）。
 * 任何一榜抓取失败都会让本轮**整体失败并保留原文件** —— 不再「拿不到就用旧数据凑」，
 * 因为那会让「三榜同步成功」变成一个无法证伪的说法。
 *
 * ── 为什么默认 dry-run ───────────────────────────────────────────────────
 * 名单是招生/择校决策依据。年度同步一旦写错，用户看到的院校库会静默少几所或多几所，
 * 而这种错误在界面上完全看不出来（只是「某校没上榜」）。所以写盘必须是显式动作。
 *
 * ── 规则实现位置 ─────────────────────────────────────────────────────────
 * 规则 2/3/4 由 `src/lib/rankingSync.ts` 的 `computePhase1` 唯一实现，
 * 本脚本只负责「抓数据 → 归一化 → 派生内地序 → 调 computePhase1 → diff → 输出」，
 * **不复制任何入选规则**，避免出现第二套口径。
 *
 * ⚠️ 本脚本是 .mjs 而 rankingSync 是 .ts —— 用 esbuild 在内存里编译后以 data: URL 动态
 *    import，不写中间文件（写中间文件会在仓库里留下 .js 孪生文件，历史上造成过假绿）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA_FILE = path.join(ROOT, 'public', 'discipline-rankings.json')
const PREVIEW_NAME = 'ranking-sync-preview.json'
const PREVIEW_FILE = path.join(ROOT, 'docs', PREVIEW_NAME)

/** BCMR / GRAS 的榜单年份 */
const YEAR = 2026
/**
 * BCSR 的 `target_yr` —— **必须独立于 YEAR**：BCMR/GRAS 走 2026 版，BCSR 可以是 2025 或 2026 版。
 * 默认 2025（与落盘数据一致）；BCSR 2026 发布后按 `sources.bcsrSwapSOP` 的「发布即换」决议，
 * 用 `--bcsr-year=2026` 显式切到 2026 版做 dry-run，人工核对差异清单后再决定是否落盘。
 * 注意：`yr` 不决定版本（见下方 BCSR_BASELINE_YEAR），真正决定版本的是 `target_yr`。
 */
const BCSR_YEAR_FLAG = process.argv.find((a) => a.startsWith('--bcsr-year='))
const BCSR_TARGET_YEAR = BCSR_YEAR_FLAG
  ? Number(BCSR_YEAR_FLAG.slice('--bcsr-year='.length))
  : 2025
if (!Number.isInteger(BCSR_TARGET_YEAR) || BCSR_TARGET_YEAR < 2000 || BCSR_TARGET_YEAR > 2100) {
  console.error(`✗ --bcsr-year 必须是 2000-2100 的整数，收到：${BCSR_YEAR_FLAG}`)
  process.exit(1)
}
/**
 * BCSR 的对比基准年（`yr` 参数）。
 * 实测：`yr` 不决定榜单版本（`yr=2025` 与 `yr=2023` 返回内容完全相同），
 * 真正决定版本的是 `target_yr`。但 `yr` **必须存在**，否则报「无效的版本号：0」。
 * 取 2024 = 榜单前一年，符合软科「与上一版对比」的语义。
 */
const BCSR_BASELINE_YEAR = 2024

const WRITE = process.argv.includes('--write')
/**
 * V4.19：`--force` = 人工已核对 diff 清单、确认名单变动可接受。
 * 与 `--write` 的区别：`--write` 只是「允许落盘」，名单一变仍被守卫拦下；
 * `--force` 才是守卫放行的第二把钥匙（对应 UI 上的「确认写入」按钮）。
 * 两个开关都必须显式给出，缺一不可 —— 目的是让「写盘」永远是一次有意识的动作。
 */
const FORCE = process.argv.includes('--force')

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
  const url = 'data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')
  return await import(url)
}

function fillUrl(template, year, baselineYear, targetYear) {
  return template
    .replaceAll('{year}', String(year))
    .replaceAll('{baselineYear}', String(baselineYear))
    .replaceAll('{targetYear}', String(targetYear))
}

/**
 * 带超时的 fetch。软科接口实测响应 1~2s，20s 足够宽松又不会卡死成「看起来在跑」。
 */
async function fetchJson(url, timeoutMs = 20000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      headers: {
        // 实测不带 UA / Referer 时软科会拒绝或返回参数错误
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://www.shanghairanking.cn/',
        Accept: 'application/json'
      }
    })
    if (!res.ok) {
      const e = new Error(`HTTP ${res.status} ${res.statusText}`)
      e.kind = 'network'
      throw e
    }
    return await res.json()
  } catch (e) {
    // 超时 / DNS / 连接失败 → 归类为 network，与「参数配错」区分开
    if (!e.kind) e.kind = 'network'
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 抓一榜并归一化。**任何失败都抛出，绝不降级沿用旧数据**。
 * @param {'bcmr'|'bcsr'|'gras'} which
 */
async function fetchRanking(sync, which, url) {
  if (!sync.isAllowedRankingUrl(url)) {
    throw new Error(`URL 未通过白名单校验（拒绝请求）：${url}`)
  }
  let json
  try {
    json = await fetchJson(url)
  } catch (e) {
    throw new Error(`${which} 网络失败：${e.message}`)
  }
  // ★ HTTP 200 不代表成功：软科对参数错误也返回 200 + {code:-1,msg}
  const apiErr = sync.detectApiError(json)
  if (apiErr) {
    throw new Error(`${which} 参数配错（这是代码 bug，不是网络问题）：${apiErr.message} —— URL=${url}`)
  }
  if (which === 'bcmr') return sync.normalizeBcmr(json)
  if (which === 'bcsr') return sync.normalizeBcsr(json)
  return sync.normalizeGras(json)
}

/** 两份名单的差异（按归一化校名做键，因此与全半角括号无关） */
function diffLists(oldList, newList) {
  const key = (s) => sync_norm(s)
  const oldMap = new Map(oldList.map((s) => [key(s.school), s]))
  const newMap = new Map(newList.map((s) => [key(s.school), s]))
  const added = []
  const removed = []
  const tierChanged = []
  const rankChanged = []

  for (const [k, s] of newMap) if (!oldMap.has(k)) added.push(s.school)
  for (const [k, oldS] of oldMap) {
    if (!newMap.has(k)) {
      removed.push(oldS.school)
      continue
    }
    const newS = newMap.get(k)
    if (oldS.tier !== newS.tier) tierChanged.push(`${oldS.school}: ${oldS.tier} → ${newS.tier}`)
    const keys = ['bcmr', 'bcsr', 'gras']
    const ch = keys.filter((k2) => oldS[k2] !== newS[k2])
    if (ch.length > 0 || JSON.stringify(oldS.by) !== JSON.stringify(newS.by)) {
      rankChanged.push(`${oldS.school}: ${ch.map((k2) => `${k2} ${oldS[k2]}→${newS[k2]}`).join(', ') || 'by 变化'}`)
    }
  }
  return { added, removed, tierChanged, rankChanged }
}

let sync_norm = (s) => String(s).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

function oldMetaMax(d) {
  const arr = d?.gras?.chinaMainlandOrder
  if (!Array.isArray(arr) || arr.length === 0) return '无此学科'
  return Math.max(...arr.map((r) => r.order))
}

function report(code, oldD, newSchools, meta) {
  const oldSchools = oldD?.selection?.phase1?.schools ?? []
  const d = diffLists(oldSchools, newSchools)
  const oldCounts = oldD?.selection?.phase1?.counts ?? {}

  console.log(`\n${'='.repeat(72)}`)
  console.log(`专业 ${code}${oldD?.name ? '（' + oldD.name + '）' : ''}`)
  console.log('='.repeat(72))
  console.log(`  规模：${oldSchools.length} → ${newSchools.length}` + (oldSchools.length === newSchools.length ? '（不变）' : '　★ 规模变化'))
  console.log(`  cutoff          ：${oldD?.selection?.phase1Cutoff ?? '-'} → ${meta.cutoff}`)
  console.log(`  bcmr.schoolCount：${oldD?.bcmr?.schoolCount ?? '-'} → ${meta.bcmrSchoolCount}（接口返回 ${meta.bcmrListLen} 条）`)
  console.log(`  aplusCutoff     ：${oldD?.bcmr?.aplusCutoff ?? '-'} → ${meta.aplusCutoff ?? '—'}`)
  console.log(`  bcsr.schoolCount：${oldD?.bcsr?.schoolCount ?? '-'} → ${meta.bcsrSchoolCount ?? '—'}（接口返回 ${meta.bcsrListLen} 条）`)
  console.log(`  gras 序数最大值 ：${oldMetaMax(oldD)} → ${meta.grasMaxOrder ?? '无此学科'}`)

  console.log(`\n  ── added（新增 ${d.added.length}）`)
  d.added.forEach((s) => console.log(`    + ${s}`))
  console.log(`  ── removed（移除 ${d.removed.length}）`)
  d.removed.forEach((s) => console.log(`    - ${s}`))
  console.log(`  ── tierChanged（档位变化 ${d.tierChanged.length}）`)
  d.tierChanged.forEach((s) => console.log(`    ~ ${s}`))
  console.log(`  ── 名次/来源变化（${d.rankChanged.length}）`)
  d.rankChanged.slice(0, 40).forEach((s) => console.log(`    · ${s}`))
  if (d.rankChanged.length > 40) console.log(`    … 另有 ${d.rankChanged.length - 40} 条`)

  const counts = {}
  for (const s of newSchools) counts[s.tier] = (counts[s.tier] || 0) + 1
  console.log('\n  ── 档位分布')
  for (const k of ['total', 'core', 'standard', 'basic', 'program101', 'extended']) {
    const nv = k === 'total' ? newSchools.length : counts[k] || 0
    const ov = oldCounts[k]
    console.log(`    ${k.padEnd(11)}：${String(ov ?? '-').padStart(3)} → ${String(nv).padStart(3)}${ov !== undefined && ov !== nv ? ' ★' : ''}`)
  }
  return d
}

async function main() {
  const sync = await loadSyncModule()
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'))
  const schoolTiers = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'school-tiers.json'), 'utf8'))

  console.log('软科三榜年度数据同步 · ' + (WRITE ? '★ 写入模式（会改数据文件）' : 'dry-run 模式（不写数据文件）'))
  console.log(`数据文件：${path.relative(ROOT, DATA_FILE)}`)
  console.log(`当前 version=${raw.version} updatedAt=${raw.updatedAt}　BCMR/GRAS 年份=${YEAR}，BCSR 榜单年=${BCSR_TARGET_YEAR}${BCSR_YEAR_FLAG ? '（--bcsr-year 显式指定）' : '（默认）'}（基准年=${BCSR_BASELINE_YEAR}）`)
  const previewRel = path.relative(ROOT, PREVIEW_FILE)

  const results = []
  const errors = []
  const byCode = new Map(raw.disciplines.map((d) => [d.code, d]))

  for (const ep of sync.RANKING_ENDPOINTS) {
    const oldD = byCode.get(ep.code)
    const cutoff = oldD?.selection?.phase1Cutoff
    const meta = {
      cutoff,
      bcmrSchoolCount: oldD?.bcmr?.schoolCount ?? null,
      bcmrListLen: 0,
      aplusCutoff: null,
      bcsrSchoolCount: oldD?.bcsr?.schoolCount ?? null,
      bcsrListLen: 0,
      grasMaxOrder: null
    }

    // ── BCMR ──
    let bcmrAll = []
    try {
      bcmrAll = await fetchRanking(sync, 'bcmr', fillUrl(ep.bcmrUrl, YEAR, BCSR_BASELINE_YEAR))
      meta.bcmrListLen = bcmrAll.length
      console.log(`[${ep.code}] BCMR 抓到 ${bcmrAll.length} 条（全量参评榜）`)
    } catch (e) {
      errors.push(`${ep.code} BCMR：${e.message}`)
      console.log(`[${ep.code}] BCMR 失败：${e.message}`)
    }

    // ── BCSR（subj_code 用国标四位学科码，与 BCMR 的 majorCode 不同）──
    // ★ 1401 集成电路科学与工程**没有 BCSR 学科榜**（交叉学科门类 14xx 未发布，实测返回 0 条），
    //   其端点为空字符串 —— 这与 0839/0816 的 grasUrl === '' 是同一类「该榜不存在」，
    //   **不是错误**。必须像 GRAS 那样先判空整体跳过，否则 fillUrl('') 会拼出畸形 URL
    //   → fetchRanking 抛错 → errors.push → 整个同步任务被判失败。
    let bcsrAll = []
  if (ep.bcsrUrl === '') {
    console.log(`[${ep.code}] BCSR：BCSR ${BCSR_TARGET_YEAR} 未发布该学科门类榜单 → 整体置空（保留数据文件原有 note）`)
    } else {
      try {
        bcsrAll = await fetchRanking(sync, 'bcsr', fillUrl(ep.bcsrUrl, BCSR_TARGET_YEAR, BCSR_BASELINE_YEAR, BCSR_TARGET_YEAR))
        meta.bcsrListLen = bcsrAll.length
        console.log(`[${ep.code}] BCSR 抓到 ${bcsrAll.length} 条`)
      } catch (e) {
        errors.push(`${ep.code} BCSR：${e.message}`)
        console.log(`[${ep.code}] BCSR 失败：${e.message}`)
      }
    }

    // ── GRAS（0839/0816 无此学科，端点为空字符串 → 整体置 null，不借邻接学科冒充）──
    let grasList = []
    if (ep.grasUrl === '') {
      console.log(`[${ep.code}] GRAS：57 个学科中无对应学科 → 整体置 null（保留数据文件原有 note）`)
    } else {
      try {
        const grasAll = await fetchRanking(sync, 'gras', fillUrl(ep.grasUrl, YEAR, BCSR_BASELINE_YEAR))
        // 不传 mode → 走默认的 'mainland' 口径（中国内地累计序号，见 rankingSync.ts 注释）
        const derived = sync.deriveChinaMainlandOrder(grasAll)
        meta.grasMaxOrder = derived.length ? Math.max(...derived.map((r) => r.order)) : null
        console.log(`[${ep.code}] GRAS 抓到 ${grasAll.length} 条（全球），中国内地序派生 ${derived.length} 条`)
        grasList = derived
      } catch (e) {
        errors.push(`${ep.code} GRAS：${e.message}`)
        console.log(`[${ep.code}] GRAS 失败：${e.message}`)
      }
    }

    // ★★ 截断边界 = **该专业自己的存储形态**（V4.32 · 多专业扩展 · 方案 D）
    //
    //   背景：证据库里各专业的三榜 list 有**两种存储形态** ——
    //     · 既有四专业（0810/0812/0839/0816）：list 是**按 cutoff 截断**的（0810 bcmr 36/280）
    //     · 新增三专业（0808/0811/1401）：list 是**全量**（0808 bcmr 304/304）
    //   派生必须与落盘形态一致，否则同步会**静默改写事实**：按 cutoff 截断会让
    //   0808 的 4 所 + 0811 的 10 所院校丢掉 BCMR 评级腿（tier 由 standard/basic 降级
    //   为 extended），且 `by` 列被改写 —— 而 `by`（凭什么入选）是**事实记录**。
    //
    //   ⚠️ 本脚本与 `electron/rankingSync.ts` 是**两份独立实现**，必须同步改，
    //      否则 App 内同步与离线脚本口径分裂。
    //
    //   ⚠️ 三条必须做对的点：
    //     ① 边界取自**旧落盘数据**，不是新抓的数据
    //     ② 逐榜独立取（0816 bcsr 28≠cutoff44；0811 gras 65≠cutoff39；0810 gras 30≠cutoff35）
    //     ③ 存储 list 为空/缺失时**该榜不截断**（1401 bcsr、0839/0816/0808/1401 gras 均为空）
    const storedMax = (list) => {
      if (!Array.isArray(list) || list.length === 0) return null
      let max = 0
      for (const row of list) {
        const v = typeof row?.rank === 'number' ? row.rank : typeof row?.order === 'number' ? row.order : null
        if (v !== null && Number.isFinite(v) && v > max) max = v
      }
      return max > 0 ? max : null
    }
    const bcmrBound = storedMax(oldD?.bcmr?.list)
    const bcsrBound = storedMax(oldD?.bcsr?.list)
    const grasBound = storedMax(oldD?.gras?.chinaMainlandOrder)

    const bcmrT = bcmrBound === null ? bcmrAll : bcmrAll.filter((r) => r.rank <= bcmrBound)
    const bcsrT = bcsrBound === null ? bcsrAll : bcsrAll.filter((r) => r.rank <= bcsrBound)
    const grasT = grasBound === null ? grasList : grasList.filter((r) => r.order <= grasBound)
    if (bcmrAll.length) meta.aplusCutoff = bcmrT.filter((r) => r.tier === 'A+').length
    console.log(
      `[${ep.code}] 按存储边界截断（cutoff=${cutoff}；BCMR≤${bcmrBound ?? '全量'}、BCSR≤${bcsrBound ?? '全量'}、GRAS≤${grasBound ?? '全量'}）：` +
        `BCMR ${bcmrAll.length}→${bcmrT.length}、BCSR ${bcsrAll.length}→${bcsrT.length}、GRAS ${grasList.length}→${grasT.length}`
    )

    const input = {
      code: ep.code,
      selection: {
        phase1Cutoff: cutoff,
        phase1Cap: oldD?.selection?.phase1Cap,
        poolOrder: oldD?.selection?.poolOrder ?? oldD?.selection?.phase1?.schools?.map(s => s.school)
      },
      fourthRoundLevels: oldD?.fourthRoundLevels,
      bcmr: { list: bcmrT },
      bcsr: { list: bcsrT },
      gras: { chinaMainlandOrder: grasT }
    }

    let newSchools
    try {
      newSchools = sync.computePhase1(input, raw.program101, schoolTiers)
    } catch (e) {
      errors.push(`${ep.code} computePhase1：${e.message}`)
      console.log(`[${ep.code}] computePhase1 失败：${e.message}`)
      continue
    }

    const diff = report(ep.code, oldD, newSchools, meta)
    results.push({ code: ep.code, oldCount: (oldD?.selection?.phase1?.schools ?? []).length, newCount: newSchools.length, diff, counts: sync.summarizePhase1(newSchools), schools: newSchools, meta })
  }

  fs.mkdirSync(path.dirname(PREVIEW_FILE), { recursive: true })
  fs.writeFileSync(
    PREVIEW_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: WRITE ? 'write' : 'dry-run',
        source: { file: path.relative(ROOT, DATA_FILE), version: raw.version, updatedAt: raw.updatedAt },
        year: YEAR,
        bcsrTargetYear: BCSR_TARGET_YEAR,
        bcsrBaselineYear: BCSR_BASELINE_YEAR,
        grasOrderMode: 'mainland',
        note:
          '本文件是 dry-run 预览，**不是**权威数据。人工核对无误后再用 --write 落盘。' +
          '三榜均为真实联网抓取（BCMR/BCSR/GRAS 端点已实测调通）。' +
          '注意 schoolCount 是榜单参评总数，与接口返回的 rankings.length 不是一回事（接口对名次靠后的条目做了截断），故未用后者覆盖前者。',
        errors,
        summary: {
          added: results.reduce((a, r) => a + r.diff.added.length, 0),
          removed: results.reduce((a, r) => a + r.diff.removed.length, 0),
          tierChanged: results.reduce((a, r) => a + r.diff.tierChanged.length, 0),
          rankChanged: results.reduce((a, r) => a + r.diff.rankChanged.length, 0)
        },
        disciplines: results.map((r) => ({
          code: r.code,
          oldCount: r.oldCount,
          newCount: r.newCount,
          added: r.diff.added,
          removed: r.diff.removed,
          tierChanged: r.diff.tierChanged,
          rankChanged: r.diff.rankChanged,
          counts: r.counts,
          meta: r.meta,
          schools: r.schools
        }))
      },
      null,
      2
    ),
    'utf-8'
  )
  console.log(`\n预览已写入：${previewRel}`)

  const S = {
    added: results.reduce((a, r) => a + r.diff.added.length, 0),
    removed: results.reduce((a, r) => a + r.diff.removed.length, 0),
    tier: results.reduce((a, r) => a + r.diff.tierChanged.length, 0),
    rank: results.reduce((a, r) => a + r.diff.rankChanged.length, 0)
  }
  console.log(`\n${'='.repeat(72)}\n汇总\n${'='.repeat(72)}`)
  console.log(`  added ${S.added} / removed ${S.removed} / tierChanged ${S.tier} / rankChanged ${S.rank}`)
  if (errors.length > 0) {
    console.log(`\n⚠️ 本轮有 ${errors.length} 项失败：`)
    for (const e of errors) console.log(`    - ${e}`)
    console.log('\n✗ 存在失败，拒绝写入（不产出半份数据）。')
    process.exitCode = 1
    return
  }

  if (!WRITE) {
    console.log('\n当前为 dry-run 模式：未改动任何数据文件。')
    console.log(`人工核对 ${previewRel} 无误后，再加 --write 落盘（名单变动需再加 --force）。`)
    return
  }

  // ── 写入模式：零名单变化才允许写；有名单变动须显式 --force（人工确认）──
  // ★ V4.19：原来这里直接退出并提示「确认无误再改用人工落盘流程」——而那条流程**并不存在**，
  //   守卫拒绝后无路可走，等于死路。现在补上 --force：把「人工确认」落成一个可执行开关。
  if ((S.added || S.removed || S.tier) && !FORCE) {
    console.error('\n✗ 名单存在变动（新增/移除/档位变化），拒绝自动写入 —— 变动必须人工确认。')
    console.error(`  请核对 ${previewRel} 后，确认无误再带 --force 重跑：`)
    console.error(`    node scripts/sync-rankings.mjs${BCSR_YEAR_FLAG ? ` ${BCSR_YEAR_FLAG}` : ''} --write --force`)
    process.exitCode = 1
    return
  }
  if (FORCE && (S.added || S.removed || S.tier)) {
    console.log(`\n⚠ --force：已确认名单变动（${S.added} 新增 / ${S.removed} 移除 / ${S.tier} 档位变化），继续写入。`)
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const bak = `${DATA_FILE}.bak-${stamp}`
  fs.copyFileSync(DATA_FILE, bak)
  console.log(`\n已备份：${path.basename(bak)}`)

  const next = JSON.parse(JSON.stringify(raw))
  for (const r of results) {
    const d = next.disciplines.find((x) => x.code === r.code)
    if (!d) continue
    d.selection.phase1.schools = r.schools
    d.selection.phase1.counts = r.counts
    d.updatedAt = new Date().toISOString().slice(0, 10)
  }
  next.updatedAt = new Date().toISOString().slice(0, 10)

  // 先写临时文件再 rename：避免写到一半崩溃留下截断的 JSON
  const tmp = `${DATA_FILE}.tmp-${stamp}`
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8')
  fs.renameSync(tmp, DATA_FILE)
  console.log(`✓ 已写入 ${path.relative(ROOT, DATA_FILE)}（${S.added || S.removed || S.tier ? '含人工确认的名单变动' : '名单零变化'}）`)
}

main().catch((e) => {
  console.error('\n✗ 同步失败：' + (e?.stack ?? e))
  console.error('  未改动任何数据文件。')
  process.exitCode = 1
})
