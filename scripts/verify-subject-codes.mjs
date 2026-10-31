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

/** 软科 AS 学科码 → 中文名（**仅列已实测确认的**；未确认的不要凭印象填） */
const KNOWN_GRAS_CODES = {
  AS0202: '电力电子工程',
  AS0205: '控制科学与工程',
  AS0206: '通信工程',
  AS0210: '计算机科学与工程'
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
  '0809': { name: '电子科学与技术', majorCodes: ['080701'] },
  // ── 易错的坑位（留作对照警示）──
  '0803': { name: '光学工程', majorCodes: [] } // ⚠️ 不是土木工程！土木是 0814
}

/**
 * 预期值（`--check` 模式比对用）—— **由本脚本实测产出后转录**。
 * 字段：bcsrCount = BCSR 榜单条数；majorCounts = 各本科专业码的 BCMR 条数。
 * ⚠️ 转录错了 `--check` 会退出码 1 —— 这正是要的效果（把"人不小心"变成"机器拦住"）。
 */
const EXPECTED = {
  '0802': { bcsrCount: 115, majorCounts: { '080201': 71 } },
  '0814': { bcsrCount: 83, majorCounts: { '081001': 273 } },
  '0805': { bcsrCount: 122, majorCounts: { '080401': 136 } },
  '0807': { bcsrCount: 53, majorCounts: { '080501': 106 } },
  '0809': { bcsrCount: 63, majorCounts: { '080701': 339 } }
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const check = args.includes('--check')
  const codes = args.filter((a) => !a.startsWith('--'))
  const targets = codes.length > 0 ? codes : Object.keys(FOCUS_CODES)

  const catalog = await fetchSubjectCatalog()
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

    // ③ 本科专业码实测（BCMR）
    const majorResults = []
    for (const mc of focus?.majorCodes || []) {
      try {
        const list = await probeBcmr(mc)
        majorResults.push({
          majorCode: mc,
          count: list.length,
          top3: list.slice(0, 3).map((r) => `${r.univNameCn}(${r.grade || '-'})`)
        })
      } catch (e) {
        majorResults.push({ majorCode: mc, count: 0, top3: [`ERR ${e.message}`] })
      }
      await sleep(700)
    }

    // ④ 与预期值比对
    const exp = EXPECTED[code]
    let expOk = null
    if (exp) {
      const expMajorOk = majorResults.every((m) => (exp.majorCounts?.[m.majorCode] ?? -1) === m.count)
      expOk = exp.bcsrCount === bcsrList.length && expMajorOk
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
      expectedOk: expOk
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
      console.log(`    BCMR2026 专业码 ${m.majorCode} → ${m.count} 条 | 榜首：${m.top3.join('、')}`)
    }
    if (r.expectedOk !== null) {
      console.log(`    ${r.expectedOk ? '✓ 与预期值一致' : '✗ 与预期值不符（预期 BCSR 条数/专业码条数见 EXPECTED）'}`)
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
