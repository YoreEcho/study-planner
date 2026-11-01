#!/usr/bin/env node
/**
 * 学科码表校验与生成器 —— 抓榜前的**防错闸门**（V4.32）。
 *
 * ── 为什么需要这个脚本 ──────────────────────────────────────────────────────
 *   软科三榜各用一套码：**BCMR 用本科专业码、BCSR 用国标一级学科码、
 *   GRAS 用软科 AS 学科码**。三套码互不通用，取错一个就会抓到**别的学科的榜**，
 *   而且**不会报错** —— 数据看起来完全正常，只是专业全错了。
 *
 *   ★ 本轮的真实教训（同一码位连错三次，全部靠人手抄传递）：
 *     - 「0803 土木工程」✗ → 实为**光学工程**；土木工程是 **0814**
 *     - 「0805 的本科专业码 080901」✗ → 那是计算机科学与技术；材料是 **080401**
 *     - 「0807 的本科专业码 080502」✗ → 080502 在软科注册表里**不存在**；
 *       实际是 **080501**（能源与动力工程）
 *   ⇒ 根因不是"人不小心"，而是**「人抄数字、机器不校验」这个流程本身有缺陷**。
 *   ⇒ 本脚本把「查表」这件事**收归机器**：码表由脚本实测产出，
 *     人只负责把脚本产物转录到文档 —— 转录错了下一轮比对会立刻报出来。
 *
 * ── 权威来源 ────────────────────────────────────────────────────────────────
 *   ① 国标一级学科目录：BCSR 接口响应里的 `data.subjCategory`（软科自己维护，
 *      含 code / nameCn / years）—— **不依赖任何外部记忆或文档**。
 *   ② 本科专业码：BCMR 接口 `majorCode` 参数实测（返回条数 + 榜首校可人工佐证）。
 *   ③ GRAS AS 学科码：GRAS 接口 `subj_code` 实测。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────────
 *   # 校验内置重点清单（码 ↔ 名称 ↔ 三榜条数）
 *   node scripts/verify-subject-codes.mjs
 *
 *   # 校验指定的一级学科码
 *   node scripts/verify-subject-codes.mjs 0802 0814 0805
 *
 *   # 输出 JSON（可被其它脚本 / 文档引用）
 *   node scripts/verify-subject-codes.mjs --json
 *
 *   # 与预期值比对（预期值写在 EXPECTED 里）—— 不符即**退出码 1**，抓榜前必须过
 *   node scripts/verify-subject-codes.mjs --check
 *
 * ⚠️ 本脚本**需要联网**（调 BCSR / BCMR / GRAS 三个接口）。断网时如实报错，
 *    **不伪造数据**。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'
const BCSR_TARGET_YEAR = '2025'
const BCSR_BASELINE_YEAR = '2024'
const BCMR_YEAR = '2026'
const GRAS_YEAR = '2026'

/**
 * 软科 **GRAS AS 学科码** 的权威注册表。
 *
 * ★ 来源：GRAS 接口响应自带的 `data.subjCategory`（软科自己维护的 57 个学科目录，
 *   含 code / nameCn / 所属门类）—— **不依赖任何外部记忆或文档**。
 *   实测于 2026-11-01：AS0201 = 机械工程、AS0211 = 土木工程（工学门类）。
 *
 * ⚠️ 为什么要有这张表：本轮三方在**同一个码位上错了三次**
 *   （0803 土木→实为光学、0805 的 080901→实为 080401、0807 的 080502→注册表里不存在）。
 *   ⇒ 「人抄数字、机器不校验」这个流程本身有缺陷 ⇒ 查表权收归机器。
 */
const KNOWN_GRAS_CODES = {
  AS0202: '电力电子工程',
  AS0205: '控制科学与工程',
  AS0206: '通信工程',
  AS0210: '计算机科学与工程'
}

/** 阶段二首批的 GRAS 精确对应（已实测：AS0201 机械工程 / AS0211 土木工程） */
const PHASE2_GRAS_CODES = {
  '0802': 'AS0201',
  '0814': 'AS0211'
}

/**
 * 拉取 GRAS 的权威学科注册表（`data.subjCategory` 展平）。
 * @returns code → { name, category }
 */
async function fetchGrasRegistry() {
  const json = await fetchJson(`${API_BASE}/gras/rank?year=${GRAS_YEAR}&subj_code=AS0201`)
  const cats = json?.data?.subjCategory
  if (!Array.isArray(cats)) throw new Error('响应缺少 data.subjCategory（GRAS 学科目录）')
  const map = {}
  for (const cat of cats) {
    for (const s of cat.subjs || []) {
      if (typeof s?.code === 'string') {
        map[s.code] = { name: typeof s.nameCn === 'string' ? s.nameCn : '', category: cat.nameCn }
      }
    }
  }
  return map
}

/**
 * 重点校验清单：既有 7 个专业 + 阶段二候选。
 *
 * `majorCodes` 是该一级学科下的**本科专业码**（BCMR 用）。
 * ⚠️ 这些值是**实测产出**（见文件头「真实教训」）；`--check` 会逐条比对，
 *   人抄错了会立刻退出码 1。
 */
const FOCUS_CODES = {
  // ── 既有 7 个专业 ──
  '0810': { name: '信息与通信工程', majorCodes: ['080703'] },
  '0812': { name: '计算机科学与技术', majorCodes: ['080901'] },
  '0839': { name: '网络空间安全', majorCodes: ['080904K'] },
  '0816': { name: '测绘科学与技术', majorCodes: ['081201'] },
  '0808': { name: '电气工程', majorCodes: ['080601'] },
  '0811': { name: '控制科学与工程', majorCodes: ['080801'] },
  // 1401 是交叉学科门类（14xx），不在 BCSR 的一级学科目录里 → 单独说明
  // ── 阶段二候选（工学大类）──
  '0802': { name: '机械工程', majorCodes: ['080201'] },
  '0814': { name: '土木工程', majorCodes: ['081001'] },
  '0805': { name: '材料科学与工程', majorCodes: ['080401'] },
  '0807': { name: '动力工程及工程热物理', majorCodes: ['080501'] },
  // ⚠️ 0809 必须用 `080702`（电子科学与技术，94 所）而非 `080701`（电子信息工程，339 所）。
  //   本项目 7 个已落地专业**全部**遵循「本科专业名与一级学科名对齐」的惯例，
  //   用 080701 会导致「目录写着电子科学与技术、榜名却是电子信息工程」的语义错配
  //   —— 那是本轮反复治理的那类问题。
  '0809': { name: '电子科学与技术', majorCodes: ['080702'] },
  // ── 易错的坑位（留作对照警示）──
  '0803': { name: '光学工程', majorCodes: [] } // ⚠️ 不是土木工程！土木是 0814
}

/**
 * 预期值（`--check` 模式比对用）—— **由本脚本实测产出后转录**。
 *
 * ★ `majorNames` 的作用（PM 建议，已采纳）：把「码 ↔ 专业名」的**语义对齐**
 *   也纳入机器校验。
 *   原因：单纯的「码存在 + 条数对得上」只能覆盖**形式一致性**，覆盖不了
 *   **语义正确性** —— 例如 `080701`（电子信息工程，339 所）与 `080702`
 *   （电子科学与技术，94 所）两个码都存在、条数各自自洽，但**用哪个取决于
 *   专业名是否对齐**，脚本靠条数抓不到。
 *   ⇒ 断言「注册表里该码的权威名 == EXPECTED 里写的名」，把语义对齐也纳入闸门。
 *
 * 字段：bcsrCount = BCSR 榜单条数；majorCounts = 各本科专业码的 BCMR 条数；
 *       majorNames = 各本科专业码在 BCMR 注册表里的权威名。
 */
const EXPECTED = {
  '0802': {
    bcsrCount: 115,
    majorCounts: { '080201': 71 },
    majorNames: { '080201': '机械工程' },
    grasName: '机械工程',
    grasMainlandCount: 91
  },
  '0814': {
    bcsrCount: 83,
    majorCounts: { '081001': 273 },
    majorNames: { '081001': '土木工程' },
    grasName: '土木工程',
    grasMainlandCount: 125
  },
  '0805': { bcsrCount: 122, majorCounts: { '080401': 136 }, majorNames: { '080401': '材料科学与工程' } },
  '0807': { bcsrCount: 53, majorCounts: { '080501': 106 }, majorNames: { '080501': '能源与动力工程' } },
  '0809': { bcsrCount: 63, majorCounts: { '080702': 94 }, majorNames: { '080702': '电子科学与技术' } }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  return res.json()
}

/** 国标一级学科目录（BCSR 接口自带） */
async function fetchSubjectCatalog() {
  const json = await fetchJson(
    `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=0810`
  )
  if (json?.code !== 200) throw new Error(`接口返回 code=${json?.code}`)
  const cats = json?.data?.subjCategory
  if (!Array.isArray(cats)) throw new Error('响应缺少 data.subjCategory（国标学科目录）')
  const map = {}
  for (const cat of cats) {
    for (const sub of cat.subjs || []) {
      if (typeof sub?.code === 'string') {
        map[sub.code] = { name: typeof sub.nameCn === 'string' ? sub.nameCn : '', category: cat.nameCn }
      }
    }
  }
  return map
}

/** 查某一级学科码的 BCSR 榜单 */
async function probeBcsr(code) {
  const json = await fetchJson(
    `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=${code}`
  )
  const list = json?.data?.rankings
  return Array.isArray(list) ? list : []
}

/** 查某本科专业码的 BCMR 榜单 */
async function probeBcmr(majorCode) {
  const json = await fetchJson(`${API_BASE}/bcmr/rank?year=${BCMR_YEAR}&majorCode=${majorCode}`)
  const list = json?.data?.rankings
  return Array.isArray(list) ? list : []
}

/** 查某 AS 学科码的 GRAS 榜单 */
async function probeGras(asCode) {
  const json = await fetchJson(`${API_BASE}/gras/rank?year=${GRAS_YEAR}&subj_code=${asCode}`)
  const list = json?.data?.rankings
  return Array.isArray(list) ? list : []
}

/**
 * 展平 BCMR 的专业注册表（`data.majors` 是**树形**：id/pid/name/code/children）。
 * ⚠️ **必须展平** —— 不展平的话按 code 直查要重新遍历整棵树。
 * @returns code → 权威专业名
 */
async function fetchMajorRegistry() {
  const json = await fetchJson(`${API_BASE}/bcmr/rank?year=${BCMR_YEAR}&majorCode=080201`)
  const roots = json?.data?.majors
  if (!Array.isArray(roots)) throw new Error('响应缺少 data.majors（BCMR 专业注册表）')
  const map = {}
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (typeof n?.code === 'string' && typeof n?.name === 'string') map[n.code] = n.name
      if (Array.isArray(n?.children)) walk(n.children)
    }
  }
  walk(roots)
  return map
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const check = args.includes('--check')
  const codes = args.filter((a) => !a.startsWith('--'))
  const targets = codes.length > 0 ? codes : Object.keys(FOCUS_CODES)

  const catalog = await fetchSubjectCatalog()
  const majorRegistry = await fetchMajorRegistry()
  const grasRegistry = await fetchGrasRegistry()
  const results = []
  let mismatch = 0
  let checkFail = 0

  for (const code of targets) {
    const focus = FOCUS_CODES[code]
    const entry = catalog[code]
    const actualName = entry ? entry.name : null

    // ① 名称校验
    const nameOk = focus?.name ? actualName === focus.name : actualName !== null
    if (!nameOk) mismatch += 1

    // ② BCSR 榜实测
    let bcsrList = []
    try {
      bcsrList = await probeBcsr(code)
    } catch (e) {
      bcsrList = []
    }

    // ③ 本科专业码实测（BCMR）+ 注册表权威名（语义校验用）
    const majorResults = []
    for (const mc of focus?.majorCodes || []) {
      try {
        const list = await probeBcmr(mc)
        majorResults.push({
          majorCode: mc,
          registryName: majorRegistry[mc] ?? null,
          count: list.length,
          top3: list.slice(0, 3).map((r) => `${r.univNameCn}(${r.grade || '-'})`)
        })
      } catch (e) {
        majorResults.push({ majorCode: mc, registryName: null, count: 0, top3: [`ERR ${e.message}`] })
      }
      await sleep(700)
    }

    // ④ GRAS 榜实测（阶段二候选）+ 注册表权威名校验
    const grasAsCode = focus?.grasAsCode ?? PHASE2_GRAS_CODES[code] ?? null
    let grasInfo = null
    if (grasAsCode) {
      try {
        const list = await probeGras(grasAsCode)
        const mainland = list.filter((e) => e.region === '中国')
        grasInfo = {
          asCode: grasAsCode,
          registryName: grasRegistry[grasAsCode]?.name ?? null,
          totalCount: list.length,
          mainlandCount: mainland.length,
          top3: mainland.slice(0, 3).map((r) => `${r.univNameCn}(${r.ranking})`)
        }
      } catch (e) {
        grasInfo = { asCode: grasAsCode, registryName: null, totalCount: 0, mainlandCount: 0, top3: [`ERR ${e.message}`] }
      }
      await sleep(700)
    }

    // ⑤ 与预期值比对（条数 + **专业名语义对齐**）
    const exp = EXPECTED[code]
    let expOk = null
    const expProblems = []
    if (exp) {
      const expMajorOk = majorResults.every((m) => (exp.majorCounts?.[m.majorCode] ?? -1) === m.count)
      if (exp.bcsrCount !== bcsrList.length) {
        expProblems.push(`BCSR 条数 ${bcsrList.length} ≠ 预期 ${exp.bcsrCount}`)
      }
      for (const m of majorResults) {
        if ((exp.majorCounts?.[m.majorCode] ?? -1) !== m.count) {
          expProblems.push(`${m.majorCode} 条数 ${m.count} ≠ 预期 ${exp.majorCounts?.[m.majorCode] ?? '（无）'}`)
        }
        // ★ 语义对齐：注册表权威名必须等于期望名
        const wantName = exp.majorNames?.[m.majorCode]
        if (wantName && m.registryName !== wantName) {
          expProblems.push(`${m.majorCode} 注册表权威名「${m.registryName}」≠ 期望名「${wantName}」`)
        }
      }
      // ★ GRAS 侧同样校验：AS 码的权威学科名必须与该一级学科名一致
      if (grasInfo && exp.grasName && grasInfo.registryName !== exp.grasName) {
        expProblems.push(`GRAS ${grasInfo.asCode} 注册表权威名「${grasInfo.registryName}」≠ 期望名「${exp.grasName}」`)
      }
      if (grasInfo && exp.grasMainlandCount != null && grasInfo.mainlandCount !== exp.grasMainlandCount) {
        expProblems.push(`GRAS ${grasInfo.asCode} 内地参评 ${grasInfo.mainlandCount} 所 ≠ 预期 ${exp.grasMainlandCount}`)
      }
      expOk = expProblems.length === 0
      if (!expOk) checkFail += 1
    }

    results.push({
      code,
      expectedName: focus?.name ?? null,
      actualName,
      nameOk,
      bcsrCount: bcsrList.length,
      bcsrTop3: bcsrList.slice(0, 3).map((r) => `${r.univNameCn}(${r.ranking})`),
      majors: majorResults,
      gras: grasInfo,
      expectedOk: expOk,
      expectedProblems: expProblems
    })
    await sleep(700)
  }

  if (asJson) {
    console.log(JSON.stringify({ checkedAt: '2026-11-01', results, mismatch, checkFail }, null, 2))
    if (mismatch > 0 || (check && checkFail > 0)) process.exit(1)
    return
  }

  console.log('=== 学科码表实测（权威来源：软科接口）===\n')
  for (const r of results) {
    console.log(`${r.nameOk ? '✓' : '✗'} ${r.code}  ${r.actualName ?? '★不在一级学科目录'}`)
    if (!r.nameOk) console.log(`    ⚠️ 期望「${r.expectedName}」与实际不符`)
    console.log(`    BCSR2025 ${r.bcsrCount} 条 | 前三：${r.bcsrTop3.join('、') || '（空）'}`)
    for (const m of r.majors) {
      console.log(
        `    BCMR2026 专业码 ${m.majorCode}（注册表名：${m.registryName ?? '★查不到'}）→ ${m.count} 条 | 榜首：${m.top3.join('、')}`
      )
    }
    if (r.gras) {
      console.log(
        `    GRAS2026 ${r.gras.asCode}（注册表名：${r.gras.registryName ?? '★查不到'}）→ 世界榜 ${r.gras.totalCount} 条 | 中国内地 ${r.gras.mainlandCount} 所 | 内地前三：${r.gras.top3.join('、')}`
      )
    }
    if (r.expectedOk !== null) {
      console.log(`    ${r.expectedOk ? '✓ 与预期值一致（条数 + 专业名语义）' : '✗ 与预期值不符：'}`)
      for (const p of r.expectedProblems || []) console.log(`        · ${p}`)
    }
    console.log()
  }
  console.log('=== 已确认的软科 AS 学科码（GRAS 用）===')
  for (const [code, name] of Object.entries(KNOWN_GRAS_CODES)) console.log(`  ${code} = ${name}`)

  if (mismatch > 0) {
    console.log(`\n❌ ${mismatch} 个码的名称与预期不符 —— 请先修正 FOCUS_CODES 再抓榜。`)
    process.exit(1)
  }
  if (check && checkFail > 0) {
    console.log(`\n❌ ${checkFail} 个专业的条数与预期值不符 —— 榜单口径可能变了，请核实后再抓榜。`)
    process.exit(1)
  }
  if (check) console.log('\n✅ 全部与预期值一致，可以抓榜。')
}

main().catch((e) => {
  console.error(`[verify-subject-codes] ${e.message}`)
  process.exit(1)
})
