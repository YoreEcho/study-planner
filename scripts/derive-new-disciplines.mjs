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
    if (!best || schools.length >= 50) {
      if (schools.length >= 50) {
        best = { n, schools }
        console.log(`  N=${n} → ${schools.length} 所 ✅（≥50 的最小 N）`)
        break
      }
    }
    if (n % 5 === 0) console.log(`  N=${n} → ${schools.length} 所`)
  }
  if (!best) {
    console.log('  未达到 50 所')
    continue
  }
  const tally = sync.summarizePhase1(best.schools)
  console.log('  档位分布：', JSON.stringify(tally))
  const single = best.schools.filter((s) => s.by.length === 1)
  console.log(`  单腿入选 ${single.length} 所：`)
  for (const s of single) console.log(`    ${s.school}（by=${s.by.join(',')} bcmr=${s.bcmr} bcsr=${s.bcsr} gras=${s.gras} tier=${s.tier}）`)
  if (asJson) {
    const outFile = path.join(EVID, `phase1-${code}-n${best.n}.json`)
    fs.writeFileSync(outFile, JSON.stringify({ code, cutoff: best.n, tally, schools: best.schools }, null, 1), 'utf-8')
    console.log(`  → ${path.relative(ROOT, outFile)}`)
  }
}
