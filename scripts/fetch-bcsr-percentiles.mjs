#!/usr/bin/env node
/**
 * 抓取 BCSR 原生响应里的 `rankPctTop`（百分位段），落成版本化证据文件。
 *
 * ── 为什么需要这个脚本（V4.32 · 多专业扩展）────────────────────────────────
 *   `src/lib/rankingSync.ts` 的 `normalizeBcsr()` 归一化时只收 `rank` / `school`
 *   两个字段，把软科接口**原生返回**的 `rankPctTop`（如「前3%」）丢掉了；
 *   而 `docs/evidence/raw-*.json` 存的也是已归一化的数据 ⇒ 百分位段在抓取阶段即已丢失。
 *
 *   既有 0810 库里的 `ruanke.percentile` 是人工补录的（`src/types.ts` 的
 *   `percentileInferred` 注释写明「天津大学 41 名」为推算值待复核）。
 *   新增三个专业若照抄本地推导规则，会出现「同口径不同标注」——
 *   所以这里**直接取软科官方口径**，与 0810 同源同义。
 *
 * ── 口径 ──────────────────────────────────────────────────────────────────
 *   百分位段来源 = BCSR2025 接口响应的 `rankPctTop` 字段（**原生**，非本地推导）。
 *   ★ 仅覆盖该专业 `selection.phase1.schools` 名单内的院校 ——
 *     BCSR 的一级学科榜含大量非该专业强势院校（软科按一级学科维度发布），
 *     给名单外的院校补百分位段会造成「显示软科第 1 但它并非本专业强校」的误导。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────────
 *   node scripts/fetch-bcsr-percentiles.mjs            # 抓取并写入 docs/evidence/
 *   node scripts/fetch-bcsr-percentiles.mjs --dry-run  # 只打印统计，不写盘
 *
 * ⚠️ 本脚本**需要联网**；断网时如实报错，不伪造数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')
const RANKINGS = path.join(ROOT, 'public', 'discipline-rankings.json')

const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'
const DRY_RUN = process.argv.includes('--dry-run')
/** BCSR 的两个年份参数：`target_yr` 是榜单年，`yr` 是对比基准年（缺 `yr` 会报「无效的版本号：0」） */
const BCSR_TARGET_YEAR = '2025'
const BCSR_BASELINE_YEAR = '2024'

/** 只取 phase1 名单内院校的百分位段（见文件头口径说明） */
function phase1SchoolNames(entry) {
  const list = entry?.selection?.phase1?.schools
  return Array.isArray(list) ? list.map((s) => (typeof s?.school === 'string' ? s.school.trim() : '')).filter(Boolean) : []
}

/** BCSR 端点 URL：从 `src/lib/rankingSync.ts` 的 RANKING_ENDPOINTS 同源推导（国标一级学科码） */
function bcsrUrlFor(code) {
  return `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=${code}`
}

/**
 * 接口校名 → 名单口径的别名映射。
 *
 * ★ 必须与 `src/lib/rankingSync.ts` 的 `SCHOOL_ALIASES` **同源同值** ——
 *   否则军队院校等简称/全称差异会导致百分位段匹配不上。
 *   例：接口返回「中国人民解放军国防科技大学」，名单口径是「国防科技大学」。
 */
const SCHOOL_ALIASES = {
  中国人民解放军国防科技大学: '国防科技大学',
  中国人民解放军陆军工程大学: '陆军工程大学',
  中国人民解放军网络空间部队信息工程大学: '信息工程大学',
  中国人民解放军海军大连舰艇学院: '海军大连舰艇学院',
  '东北大学（沈阳）': '东北大学'
}

function applySchoolAlias(name) {
  return SCHOOL_ALIASES[name] ?? name
}

/** 抓单个专业的 BCSR 原生响应，取出 { 校名: rankPctTop } */
async function fetchPercentiles(code) {
  const url = bcsrUrlFor(code)
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  const json = await res.json()
  // ⚠️ 软科 API 用 **HTTP 风格 code**：200 = 成功（msg: 'success'）；
  //    业务错误是 code=-1 之类（见 src/lib/rankingSync.ts 的 detectApiError）。
  if (json?.code !== 200) throw new Error(`接口返回 code=${json?.code}（${code}）`)
  const rankings = json?.data?.rankings
  if (!Array.isArray(rankings)) throw new Error(`响应缺少 data.rankings（${code}）`)
  const map = {}
  let withPct = 0
  for (const item of rankings) {
    const raw = typeof item?.univNameCn === 'string' ? item.univNameCn.trim() : ''
    if (raw === '') continue
    const name = applySchoolAlias(raw)
    if (typeof item?.rankPctTop === 'string' && item.rankPctTop.trim() !== '') {
      map[name] = item.rankPctTop.trim()
      withPct += 1
    }
  }
  return { total: rankings.length, withPct, map }
}

async function main() {
  const rankings = JSON.parse(fs.readFileSync(RANKINGS, 'utf8'))
  const out = {
    schemaVersion: 1,
    version: '2026.11-r1',
    updatedAt: '2026-11-01',
    note:
      'BCSR2025 接口原生 `rankPctTop` 百分位段快照。仅收录各专业 phase1 名单内院校；' +
      '未收录 = 该校在 BCSR 榜上无记录（或未进入本专业 phase1 名单）。',
    source: {
      name: '2025 软科中国最好学科排名',
      abbr: 'BCSR 2025',
      publisher: '上海软科教育信息咨询有限公司',
      publishedAt: '2025-10-15',
      url: 'https://www.shanghairanking.cn/rankings/bcsr/2025',
      field: 'rankPctTop（接口原生字段，未经本地推导）'
    },
    disciplines: {}
  }

  for (const entry of rankings.disciplines) {
    const code = entry.code
    const names = phase1SchoolNames(entry)
    // 该专业没有 BCSR 榜（如 1401 交叉学科门类未发布）→ 不产生条目
    if (names.length === 0) continue
    let fetched
    try {
      fetched = await fetchPercentiles(code)
    } catch (e) {
      // 该专业无 BCSR 榜是合法情形（如 1401），记为 skipped 而不是失败
      if (entry?.bcsr?.listIsComplete === false || !(entry?.bcsr?.list?.length > 0)) {
        console.log(`[${code}] 无 BCSR 榜 → 跳过（不伪造数据）`)
        out.disciplines[code] = { available: false, reason: '该专业无 BCSR 学科榜', schools: {} }
        continue
      }
      throw new Error(`[${code}] 抓取失败：${e.message}`)
    }
    // ★ 只保留 phase1 名单内的院校
    const schools = {}
    let hit = 0
    for (const name of names) {
      const pct = fetched.map[name]
      if (pct) {
        schools[name] = pct
        hit += 1
      }
    }
    out.disciplines[code] = {
      available: true,
      source: { bcsrUrl: bcsrUrlFor(code), schoolCount: fetched.total },
      phase1Count: names.length,
      matched: hit,
      schools
    }
    console.log(`[${code}] BCSR 全榜 ${fetched.total} 条（含百分位段 ${fetched.withPct} 条）→ phase1 名单 ${names.length} 所，命中 ${hit} 所`)
  }

  const path_ = path.join(EVID, 'bcsr-percentiles.json')
  if (DRY_RUN) {
    console.log('\n[dry-run] 未写盘。')
    return
  }
  fs.writeFileSync(path_, JSON.stringify(out, null, 2) + '\n', 'utf8')
  console.log(`\n已写入 ${path.relative(ROOT, path_)}`)
}

main().catch((e) => {
  console.error(`[fetch-bcsr-percentiles] ${e.message}`)
  process.exit(1)
})
