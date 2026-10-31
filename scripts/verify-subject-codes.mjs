#!/usr/bin/env node
/**
 * 国标一级学科码表校验器 —— 抓榜前的**防错闸门**。
 *
 * ── 为什么需要这个脚本（V4.32 · 多专业扩展）────────────────────────────────
 *   软科三榜各用一套码：**BCMR 用本科专业码、BCSR 用国标一级学科码、
 *   GRAS 用软科 AS 学科码**。三套码互不通用，取错一个就会抓到**别的学科的榜**，
 *   而且**不会报错** —— 数据看起来完全正常，只是专业全错了。
 *
 *   实测教训（2026-11-01）：`0803` 被误当作「土木工程」，
 *   实测 BCSR 条数 49 条、前三名华中科技大学/浙江大学/清华大学 —— 看起来很像样，
 *   但接口自带的国标目录里 **0803 = 光学工程**；**土木工程是 0814**（83 条，
 *   前三名同济大学/东南大学/重庆大学）。
 *   ⇒ 靠"印象取码 + 看榜首校顺眼"来校验是**不可靠的**。
 *
 * ── 权威来源 ────────────────────────────────────────────────────────────────
 *   BCSR 接口的响应里带 `data.subjCategory` —— **软科自己维护的国标学科目录**
 *   （code / nameCn / years 齐全）。本脚本直接用它做校验，不依赖任何外部记忆。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────────
 *   node scripts/verify-subject-codes.mjs                # 校验内置的重点码表
 *   node scripts/verify-subject-codes.mjs 0802 0814 0805 # 校验指定的一级学科码
 *   node scripts/verify-subject-codes.mjs --json         # 输出 JSON（便于脚本消费）
 *
 * ⚠️ 本脚本**需要联网**（只调一次 BCSR 接口取目录）。断网时如实报错。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'
const BCSR_TARGET_YEAR = '2025'
const BCSR_BASELINE_YEAR = '2024'

/** 软科 AS 学科码 → 中文名（本项目已实测确认的那几个；未列出的不要凭印象填） */
const KNOWN_GRAS_CODES = {
  AS0202: '电力电子工程',
  AS0205: '控制科学与工程',
  AS0206: '通信工程',
  AS0210: '计算机科学与工程'
}

/**
 * 重点校验清单：既有 7 个专业 + 阶段二候选。
 * ⚠️ `expectedName` 一律以**接口自带目录**为准（下面这些值已用接口核对过）。
 */
const FOCUS_CODES = {
  // ── 既有 7 个专业（已上线 / 本轮新增）──
  '0810': '信息与通信工程',
  '0812': '计算机科学与技术',
  '0839': '网络空间安全',
  '0816': '测绘科学与技术',
  '0808': '电气工程',
  '0811': '控制科学与工程',
  // 1401 是交叉学科门类（14xx），不在 BCSR 的一级学科目录里 → 单独说明
  // ── 阶段二候选（工学大类）──
  '0802': '机械工程',
  '0814': '土木工程',
  '0805': '材料科学与工程',
  '0807': '动力工程及工程热物理',
  '0809': '电子科学与技术',
  // ── 易错的坑位（留作对照警示）──
  '0803': '光学工程' // ⚠️ 不是土木工程！土木是 0814
}

async function fetchSubjectCatalog() {
  const url = `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=0810`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  const json = await res.json()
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

/** 查某一级学科码的 BCSR 榜单规模与前三名（用于人工确认码与榜是否对应） */
async function probeBcsr(code) {
  const url = `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=${code}`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  const json = await res.json()
  const list = json?.data?.rankings
  return Array.isArray(list) ? list : []
}

async function main() {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const codes = args.filter((a) => !a.startsWith('--'))
  const targets = codes.length > 0 ? codes : Object.keys(FOCUS_CODES)

  const catalog = await fetchSubjectCatalog()
  const results = []
  let mismatch = 0

  for (const code of targets) {
    const entry = catalog[code]
    const expected = FOCUS_CODES[code]
    let count = 0
    let top3 = []
    try {
      const list = await probeBcsr(code)
      count = list.length
      top3 = list.slice(0, 3).map((r) => `${r.univNameCn}(${r.ranking})`)
    } catch (e) {
      top3 = [`（探测失败：${e.message}）`]
    }
    const actual = entry ? entry.name : null
    const ok = expected ? actual === expected : actual !== null
    if (!ok) mismatch += 1
    results.push({ code, expected: expected ?? null, actual, ok, count, top3, category: entry?.category ?? null })
    await new Promise((r) => setTimeout(r, 600))
  }

  if (asJson) {
    console.log(JSON.stringify({ checkedAt: '2026-11-01', results, mismatch }, null, 2))
    return
  }

  console.log('=== 国标一级学科码校验（权威来源：BCSR 接口自带 data.subjCategory）===\n')
  for (const r of results) {
    const flag = r.ok ? '✓' : '✗'
    console.log(`${flag} ${r.code}  接口目录名：${r.actual ?? '★不存在于一级学科目录'}`)
    if (r.expected && !r.ok) console.log(`    ⚠️ 期望「${r.expected}」与实际不符`)
    console.log(`    BCSR2025 ${r.count} 条 | 前三：${r.top3.join('、')}`)
  }
  console.log('\n=== 已确认的软科 AS 学科码（GRAS 用）===')
  for (const [code, name] of Object.entries(KNOWN_GRAS_CODES)) console.log(`  ${code} = ${name}`)

  console.log(`\n校验完毕：${results.length} 个码，不符 ${mismatch} 个。`)
  if (mismatch > 0) {
    console.log('❌ 存在不符项 —— 请先修正码表再抓榜，否则会抓到别的学科的榜且不会报错。')
    process.exit(1)
  }
  console.log('✅ 全部一致，可以据此抓榜。')
}

main().catch((e) => {
  console.error(`[verify-subject-codes] ${e.message}`)
  process.exit(1)
})
