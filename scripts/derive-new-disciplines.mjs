#!/usr/bin/env node
/**
 * 新增三专业：阶段一名单派生 + cutoff 选定（**只读，不写 public/**）。
 *
 * 用 rankingSync.computePhase1（唯一实现）派生名单与五态档位，
 * 逐个 cutoff 打印入选数量，便于按「各专业取达到 ≥50 所所需的最小名次线」定档。
 *
 * 用法：node scripts/derive-new-disciplines.mjs [0807|0805|0811] [--json]
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')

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

const sync = await loadSyncModule()
const FILES = { '0808': 'raw-0808-080601.json', '0811': 'raw-0811-080801.json', '1401': 'raw-1401-080704.json' }
const want = process.argv[2] && FILES[process.argv[2]] ? process.argv[2] : null
const asJson = process.argv.includes('--json')

for (const [code, file] of Object.entries(FILES)) {
  if (want && code !== want) continue
  const raw = JSON.parse(fs.readFileSync(path.join(EVID, file), 'utf-8'))
  console.log(`\n=== ${code} ${raw.discipline.name}（${raw.discipline.majorName}）`)
  console.log(`原始条数：BCMR ${raw.counts.bcmr} / BCSR ${raw.counts.bcsr} / GRAS ${raw.counts.gras}`)
  let best = null
  /** 每个名次线 N 的派生结果（退化分支需要取「能取到的最大规模」） */
  const byCutoff = []
  for (let n = 15; n <= 80; n++) {
    const input = {
      code,
      bcmr: { list: raw.bcmr },
      bcsr: { list: raw.bcsr },
      gras: { subject: null, chinaMainlandOrder: raw.gras },
      selection: { phase1Cutoff: n }
    }
    let schools
    try {
      schools = sync.computePhase1(input, null)
    } catch (e) {
      console.log(`  N=${n} → 派生失败：${e.message}`)
      break
    }
    byCutoff.push({ n, schools })
    if (schools.length >= 50) {
      best = { n, schools }
      console.log(`  N=${n} → ${schools.length} 所 ✅（≥50 的最小 N）`)
      break
    }
    if (n % 5 === 0) console.log(`  N=${n} → ${schools.length} 所`)
  }
  if (!best) {
    // ★ 退化分支（V4.32 · PM 签字的「显式逻辑 + scaleLimited 标记」）：
    //   该专业在**所有可用榜**上、把名次线拉到上限仍达不到 50 所 ⇒ 取「能取到的最大规模」，
    //   并在落盘文件里标记 `scaleLimited: true` + 写明原因。
    //   ⚠️ **绝不为了凑 50 所而放宽 B+ 门槛**（那是规则，不是可调参数）。
    //   实测 1401：BCMR 全榜 67 所里评级 ≥B+ 的仅 40 所 ⇒ 天花板就是 40（榜单限制，非取舍）。
    if (byCutoff.length === 0) {
      console.log('  派生全部失败，无法定档')
      continue
    }
    const maxEntry = byCutoff[byCutoff.length - 1]
    best = { n: maxEntry.n, schools: maxEntry.schools, scaleLimited: true }
    console.log(`  ★ 未达到 50 所（榜单限制，非产品取舍）→ 取最大规模 N=${maxEntry.n}：${maxEntry.schools.length} 所，标记 scaleLimited`)
  }
  const tally = sync.summarizePhase1(best.schools)
  console.log('  档位分布：', JSON.stringify(tally))
  const single = best.schools.filter((s) => s.by.length === 1)
  console.log(`  单腿入选 ${single.length} 所：`)
  for (const s of single) console.log(`    ${s.school}（by=${s.by.join(',')} bcmr=${s.bcmr} bcsr=${s.bcsr} gras=${s.gras} tier=${s.tier}）`)
  if (asJson) {
    const outFile = path.join(EVID, `phase1-${code}-n${best.n}.json`)
    const payload = {
      code,
      cutoff: best.n,
      ...(best.scaleLimited ? { scaleLimited: true, scaleLimitedReason: `该专业在所有可用榜上、名次线拉到上限仍不足 50 所（受 B+ 门槛约束），故取可达到的最大规模 ${best.schools.length} 所；这是榜单本身的限制，非产品取舍。` } : {}),
      tally,
      schools: best.schools
    }
    fs.writeFileSync(outFile, JSON.stringify(payload, null, 1), 'utf-8')
    console.log(`  → ${path.relative(ROOT, outFile)}`)
  }
}
