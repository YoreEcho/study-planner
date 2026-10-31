#!/usr/bin/env node
/**
 * 新增三个专业（0808 电气工程 / 0811 控制科学与工程 / 1401 集成电路科学与工程）的
 * 三榜原始数据抓取脚本（**默认 dry-run，不写 public/**）。
 *
 * 用法：
 *   node scripts/fetch-new-disciplines.mjs            # 抓 + 落盘原始证据到 docs/evidence/
 *
 * ── 口径（三套码不可混用，与 src/lib/rankingSync.ts 同源；码表已逐条核实）────────
 * | 专业 | 一级学科码 | 本科专业（BCMR majorCode，2026-10-31 实测） | BCSR subj_code | GRAS AS 码 |
 * |---|---|---|---|---|
 * | 电气工程 | 0808 | 080601 电气工程及其自动化（304 所） | 0808 电气工程（60 所） | 无精确对应（最近邻 AS0202 电力电子工程） |
 * | 控制科学与工程 | 0811 | 080801 自动化（242 所） | 0811 控制科学与工程（100 所） | AS0205 控制科学与工程（精确对应） |
 * | 集成电路科学与工程 | 1401 | 080704 微电子科学与工程（67 所，2020 年专业更名为「集成电路科学与工程」） | 1401 无榜（BCSR 2025 未发布交叉学科门类） | 无 |
 *
 * ⚠️ 一级学科码以**教育部学位中心**（cdgdc.edu.cn）学科目录为准：
 *    0807 = 动力工程与工程热物理、0808 = 电气工程、0809 = 电子科学与技术、0811 = 控制科学与工程。
 * ⚠️ BCMR 用软科自己的本科专业码，与国标本科专业码**不一致**：
 *    软科 080702 = 电子科学与技术（国标 080702 是电子信息科学与技术）、软科 080705 = 光电信息科学与工程、
 *    软科 080704 = 微电子科学与工程。专业名一律以软科榜单页为准，本文件只记录其实测名。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'docs', 'evidence')
const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'
const YEAR = 2026
const BCSR_TARGET_YEAR = 2025
const BCSR_BASELINE_YEAR = 2024

const SPECS = [
  {
    code: '0808',
    name: '电气工程',
    majorName: '电气工程及其自动化',
    majorCode: '080601',
    bcmrUrl: `${API_BASE}/bcmr/rank?year=${YEAR}&majorCode=080601`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=0808`,
    grasUrl: '',
    grasSubjectCode: null,
    grasNearest: { subject: '电力电子工程', subjectCode: 'AS0202' }
  },
  {
    code: '0811',
    name: '控制科学与工程',
    majorName: '自动化',
    majorCode: '080801',
    bcmrUrl: `${API_BASE}/bcmr/rank?year=${YEAR}&majorCode=080801`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr=${BCSR_TARGET_YEAR}&yr=${BCSR_BASELINE_YEAR}&subj_code=0811`,
    grasUrl: `${API_BASE}/gras/rank?year=${YEAR}&subj_code=AS0205`,
    grasSubjectCode: 'AS0205',
    grasNearest: null
  },
  {
    code: '1401',
    name: '集成电路科学与工程',
    majorName: '集成电路科学与工程（软科榜名：微电子科学与工程）',
    majorCode: '080704',
    bcmrUrl: `${API_BASE}/bcmr/rank?year=${YEAR}&majorCode=080704`,
    bcsrUrl: '',
    grasUrl: '',
    grasSubjectCode: null,
    grasNearest: null
  }
]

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

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  return await res.json()
}

const sync = await loadSyncModule()
fs.mkdirSync(OUT_DIR, { recursive: true })

for (const spec of SPECS) {
  process.stdout.write(`\n=== ${spec.code} ${spec.name}（本科专业口径 ${spec.majorName} ${spec.majorCode}）\n`)
  const bcmrRaw = await getJson(spec.bcmrUrl)
  const bcmr = sync.normalizeBcmr(bcmrRaw)
  let bcsr = []
  if (spec.bcsrUrl) {
    const bcsrRaw = await getJson(spec.bcsrUrl)
    bcsr = sync.normalizeBcsr(bcsrRaw)
  }
  let gras = []
  if (spec.grasUrl) {
    gras = sync.normalizeGras(await getJson(spec.grasUrl))
  }
  console.log(`BCMR ${spec.majorCode}: ${bcmr.length} 所，冠军 ${bcmr[0].school}（${bcmr[0].tier}）`)
  console.log(`BCSR ${spec.code}: ${bcsr.length} 所${bcsr.length ? '，冠军 ' + bcsr[0].school : '（该学科 BCSR 2025 未发榜）'}`)
  console.log(`GRAS ${spec.grasSubjectCode ?? '（无对应学科）'}: ${gras.length} 条`)

  const payload = {
    capturedAt: new Date().toISOString().slice(0, 10),
    discipline: {
      code: spec.code,
      name: spec.name,
      majorName: spec.majorName,
      majorCode: spec.majorCode
    },
    endpoints: { bcmr: spec.bcmrUrl, bcsr: spec.bcsrUrl || null, gras: spec.grasUrl || null },
    counts: { bcmr: bcmr.length, bcsr: bcsr.length, gras: gras.length },
    bcmr,
    bcsr,
    gras: gras.length ? sync.deriveChinaMainlandOrder(gras, 'mainland') : []
  }
  const outFile = path.join(OUT_DIR, `raw-${spec.code}-${spec.majorCode}.json`)
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 1), 'utf-8')
  console.log(`→ ${path.relative(ROOT, outFile)}`)
}
