#!/usr/bin/env node
/**
 * 新增专业的阶段一名单派生 + cutoff 选定（**只读，不写 public/**）。
 *
 * 用 rankingSync.computePhase1（唯一实现）派生名单与五态档位，
 * 逐个 cutoff 打印入选数量，便于按「各专业取达到 ≥50 所所需的最小名次线」定档。
 *
 * 用法：node scripts/derive-new-disciplines.mjs [0808|0811|1401|0802|0814] [--json]
 *
 * ── 专业清单的来源（阶段二首批 · 改造点⑥「单一配置源」）────────────────────
 *   此前本脚本内联了一份 `FILES = { '0808': 'raw-0808-080601.json', … }`，
 *   与 `build-new-library-skeletons.mjs` / `merge-new-disciplines.mjs` / 目录 /
 *   `rankingSync.ts` 的端点表合计 **8 处**描述同一个专业 ⇒ 每加一个专业要改 8 个文件。
 *   ⇒ 现在统一从 `src/lib/disciplineSpecs.ts` 派生。
 *
 * ⚠️ **执行顺序（硬要求）**：`computePhase1` 的顺序是「规则 2 候选 → **规则 3 剔除**
 *   → 规则 4 档位派生」，而本脚本的 cutoff sweep **直接调用** `computePhase1`
 *   ⇒ `EXCLUSIONS` 必须**先**写进 `src/lib/rankingSync.ts`，再跑本脚本。
 *   顺序反了不会报错，只会**静默多出几所**（实测 0802：未剔 52 所 / 剔后 50 所）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadLibModule, REPO_ROOT } from './load-ts-module.mjs'

const ROOT = REPO_ROOT
const EVID = path.join(ROOT, 'docs', 'evidence')

const sync = await loadLibModule('rankingSync')
const specs = await loadLibModule('disciplineSpecs')

// ★ 防漂移自检：disciplineSpecs 的 EXCLUSIONS / INCLUSIONS 镜像必须与 rankingSync 真值一致。
//   不一致说明「清单镜像」与「代码真值」脱节（例如改了 rankingSync 忘了同步 disciplineSpecs），
//   ⇒ 直接报错退出，避免生成「镜像过期但管线照跑」的静默错误产物。
{
  const problems = [
    ...specs.exclusionsMirrorMatches(sync.EXCLUSIONS),
    ...specs.inclusionsMirrorMatches(sync.INCLUSIONS)
  ]
  if (problems.length) {
    console.error('✗ 清单镜像漂移（disciplineSpecs ↔ rankingSync）：\n  ' + problems.join('\n  '))
    process.exitCode = 1
  } else {
    console.log('✓ 清单镜像一致（EXCLUSIONS / INCLUSIONS 与 rankingSync 真值对齐）')
  }
}

/** 走「五段链路」的专业（既有四专业为手工维护，不在此列） */
const CHAIN = specs.chainDisciplineSpecs()

const want = process.argv[2] && CHAIN.some((s) => s.code === process.argv[2]) ? process.argv[2] : null
const asJson = process.argv.includes('--json')

for (const spec of CHAIN) {
  const code = spec.code
  if (want && code !== want) continue
  const file = specs.rawFileFor(spec)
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
    // ⚠️ 名次线是**清单里的事实**（`disciplineSpecs.ts`），实测定档结果必须与它一致 ——
    //   不一致说明「清单」与「证据」脱节了（例如 EXCLUSIONS 改动后 N 变了）。
    //   ⇒ 显式报错，而不是让两个数字各说各话。
    if (spec.chain && best.n !== spec.chain.cutoff) {
      console.error(
        `  ✗ 名次线与清单不一致：实测定档 N=${best.n}，但 disciplineSpecs 声明 N=${spec.chain.cutoff}。` +
          `请同步更新 src/lib/disciplineSpecs.ts（并重跑后续链路）。`
      )
      process.exitCode = 1
    }
  }
}
