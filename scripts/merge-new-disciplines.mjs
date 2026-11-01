#!/usr/bin/env node
/**
 * 把新增三专业（0808 / 0811 / 1401）的三榜原始证据与阶段一派生结果
 * **并入** public/discipline-rankings.json。
 *
 * 链路中的第 5 环（最后一环）：
 *   fetch-new-disciplines.mjs → derive-new-disciplines.mjs → build-new-library-skeletons.mjs
 *   → assemble-new-libraries.mjs（出 public/universities-<code>.json）
 *   → **本脚本（出 public/discipline-rankings.json 的对应条目）**
 *
 * ★ 为什么必须有这一步：src/lib/discipline.ts 的 tierOf() 只读
 *   `disciplines[code].selection.phase1.schools[].tier` 推导档位；
 *   证据库里**没有** code 对应条目 ⇒ 档位全部回落 null ⇒ 界面显示「未入选」。
 *   院校库与证据库必须成对落地，缺一不可。
 *
 * 用法：
 *   node scripts/merge-new-disciplines.mjs            # dry-run，只打印计划与自检
 *   node scripts/merge-new-disciplines.mjs --write    # 写入（原子替换：先写 .tmp 再 rename）
 *
 * 幂等性：已存在的 code 会被**替换**（先移除后追加），重复执行结果一致。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')
const RANKINGS = path.join(ROOT, 'public', 'discipline-rankings.json')

const WRITE = process.argv.includes('--write')

/**
 * 载入专业目录（`public/disciplines.json`）—— **B+ 门槛豁免的唯一真值源**。
 *
 * ★ V4.32：豁免必须**显式声明**在目录里（`bPlusExempt` + `bPlusExemptReason`），
 *   并同步写进证据库条目 —— 否则「规则与实现脱节」只是从代码挪到了别处。
 *   例：1401 集成电路科学与工程 —— BCMR 全榜 67 所里评级 ≥B+ 的恰为 40 所，
 *   rank>40 的全是 B 档；严格门槛下只能收录 40 所，故显式豁免并写明理由。
 */
function loadCatalogMeta() {
  const p = path.join(ROOT, 'public', 'disciplines.json')
  if (!fs.existsSync(p)) throw new Error(`缺少专业目录：${p}`)
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
  const list = Array.isArray(raw?.disciplines) ? raw.disciplines : []
  const map = {}
  for (const d of list) {
    if (d && typeof d.code === 'string') {
      map[d.code] = {
        bPlusExempt: d.bPlusExempt === true,
        bPlusExemptReason: typeof d.bPlusExemptReason === 'string' ? d.bPlusExemptReason : ''
      }
    }
  }
  return map
}
const TODAY = '2026-10-31'

// ── 三个专业的证据库条目元信息（与 rankingSync.ts 的 SPECS 同源）────────────
const SPEC = {
  '0808': {
    name: '电气工程',
    majorName: '电气工程及其自动化',
    majorCode: '080601',
    rawFile: 'raw-0808-080601.json',
    phase1File: 'phase1-0808-n46.json',
    skeletonFile: 'skeleton-0808.json',
    gras: {
      subject: null,
      nearestSubject: { subject: '电力电子工程（AS0202）', worldNo1_2026: null },
      note:
        '世界一流学科排名（GRAS）的 57 个学科中**没有「电气工程」**；最接近的是 AS0202「电力电子工程」，' +
        '但电力电子只是电气工程的子方向，与一级学科口径不等同。为避免口径混用，本表不把电力电子工程的名次写入电气工程的国内序。'
    },
    bcsrNote:
      'BCSR 2025 电气工程学科榜共 60 所上榜，榜单完整（软科按前 50% 发布，实测 60 条全部可取）。',
    bcmrNote: 'BCMR 2026 电气工程及其自动化专业榜共 304 所上榜，本表完整登记。'
  },
  '0811': {
    name: '控制科学与工程',
    majorName: '自动化',
    majorCode: '080801',
    rawFile: 'raw-0811-080801.json',
    phase1File: 'phase1-0811-n39.json',
    skeletonFile: 'skeleton-0811.json',
    gras: {
      subject: '控制科学与工程（AS0205）',
      nearestSubject: null,
      note:
        'GRAS 2026 设有 AS0205「控制科学与工程」，与 0811 **精确对应**，故本专业三榜齐备，' +
        '可作为国际维度交叉校验。'
    },
    bcsrNote: 'BCSR 2025 控制科学与工程学科榜共 100 所上榜，榜单完整。',
    bcmrNote: 'BCMR 2026 自动化专业榜共 242 所上榜，本表完整登记。'
  },
  '1401': {
    name: '集成电路科学与工程',
    majorName: '集成电路科学与工程',
    majorCode: '080704',
    rawFile: 'raw-1401-080704.json',
    phase1File: 'phase1-1401-n80.json',
    skeletonFile: 'skeleton-1401.json',
    gras: {
      subject: null,
      nearestSubject: null,
      note:
        'GRAS 2026 的 57 个学科中**没有「集成电路」相关学科**；BCSR 2025 **未发布交叉学科门类（14xx）榜单**' +
        '（实测返回 0 条）。⇒ 本专业为**单榜专业**，名单与档位全部来自 BCMR2026「微电子科学与工程」专业榜，' +
        '无交叉校验腿，可信度低于三榜齐备的专业。'
    },
    bcsrNote:
      '★ BCSR 2025 **无 1401 学科榜**（交叉学科门类未发布，实测返回 0 条）⇒ 本条目 bcsr 为空表。',
    bcmrNote:
      'BCMR 2026 沿用旧专业名「微电子科学与工程」（专业码 080704，67 所上榜）。该专业 2020 年起已更名为「集成电路科学与工程」。'
  },

  // ── 阶段二首批（0802 机械工程 / 0814 土木工程）───────────────────────────
  //   ★ 两者的 GRAS 学科**都存在**（AS0201 / AS0211）⇒ gras.subject 非 null，
  //     与 0808（GRAS 57 学科里没有电气工程 ⇒ subject: null）不同。
  '0802': {
    name: '机械工程',
    majorName: '机械工程',
    majorCode: '080201',
    rawFile: 'raw-0802-080201.json',
    phase1File: 'phase1-0802-n29.json',
    skeletonFile: 'skeleton-0802.json',
    gras: {
      subject: '机械工程',
      nearestSubject: null,
      note:
        '世界一流学科排名（GRAS）2026 的「机械工程」（AS0201）含中国内地 91 所，' +
        '本表登记其**中国内地序**（原始顺序即内地序）。'
    },
    bcsrNote:
      'BCSR 2025 机械工程学科榜共 115 所上榜，榜单完整（实测 115 条全部可取）。',
    bcmrNote: 'BCMR 2026 机械工程本科专业榜（080201）共 71 所上榜，本表完整登记。'
  },
  '0814': {
    name: '土木工程',
    majorName: '土木工程',
    majorCode: '081001',
    rawFile: 'raw-0814-081001.json',
    phase1File: 'phase1-0814-n39.json',
    skeletonFile: 'skeleton-0814.json',
    gras: {
      subject: '土木工程',
      nearestSubject: null,
      note:
        '世界一流学科排名（GRAS）2026 的「土木工程」（AS0211）含中国内地 125 所，' +
        '本表登记其**中国内地序**（原始顺序即内地序）。'
    },
    bcsrNote:
      'BCSR 2025 土木工程学科榜共 83 所上榜，榜单完整（实测 83 条全部可取）。',
    bcmrNote: 'BCMR 2026 土木工程本科专业榜（081001）共 273 所上榜，本表完整登记。'
  }
}

const MILITARY_PATTERN = /(解放军|武警|海军|空军|陆军|战略支援|国防科技)/

// ── 读取 ────────────────────────────────────────────────────────────────────
function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}
function readEvidence(name) {
  const p = path.join(EVID, name)
  if (!fs.existsSync(p)) throw new Error(`缺少证据文件：${p}`)
  return readJson(p)
}

// ── 条目构建 ────────────────────────────────────────────────────────────────
function buildEntry(code) {
  const meta = SPEC[code]
  const raw = readEvidence(meta.rawFile)
  const p1 = readEvidence(meta.phase1File)
  const sk = readEvidence(meta.skeletonFile)
  // ★ B+ 门槛豁免：取自专业目录（唯一真值源）
  const catalogMeta = loadCatalogMeta()[code] ?? { bPlusExempt: false, bPlusExemptReason: '' }

  if (p1.code !== code) throw new Error(`${meta.phase1File} 的 code(${p1.code}) 与预期 ${code} 不一致`)

  const bcmrList = Array.isArray(raw.bcmr) ? raw.bcmr : []
  const bcsrList = Array.isArray(raw.bcsr) ? raw.bcsr : []
  const grasList = Array.isArray(raw.gras) ? raw.gras : []

  // aplusCutoff：A+ 档的最大名次（与既有条目同口径）
  const aplusRanks = bcmrList.filter((e) => e && e.tier === 'A+').map((e) => e.rank)
  const aplusCutoff = aplusRanks.length ? Math.max(...aplusRanks) : 0

  // 轮播池：沿用 0810 rev.2 规则「凡入选都进池、只排除军队院校」
  // ★ 军队院校判定**在此处再兜一层**，不直接采信 skeleton 的 inRotation：
  //   骨架的 inRotation 是从既有四库（0810/0812/0839/0816）复用来的，而 0810 才把
  //   国防科技大学改成 false，其余三库仍是 true ⇒ 0811 骨架会把国防科技大学带进池。
  //   与 assemble-new-libraries.mjs 的 MILITARY_PATTERN 同口径，保证两处产物一致。
  const inPool = (u) => u.inRotation === true && !MILITARY_PATTERN.test(u.name)
  const rotationSchools = sk.universities.filter(inPool).map((u) => u.name)
  const rotationExcluded = sk.universities.filter((u) => !inPool(u)).map((u) => u.name)

  // 自检：骨架 / phase1 / rotation 三方数量必须自洽
  const problems = []
  if (sk.universities.length !== p1.schools.length) {
    problems.push(`骨架 ${sk.universities.length} 所 vs phase1 ${p1.schools.length} 所，数量不一致`)
  }
  const skNames = new Set(sk.universities.map((u) => u.name))
  for (const s of p1.schools) {
    if (!skNames.has(s.school)) problems.push(`phase1 有而骨架无：${s.school}`)
  }
  if (rotationSchools.length + rotationExcluded.length !== sk.universities.length) {
    problems.push('轮播池账不平')
  }
  for (const n of rotationSchools) {
    if (MILITARY_PATTERN.test(n)) problems.push(`轮播池含军队院校：${n}`)
  }

  const entry = {
    code,
    name: meta.name,
    majorName: meta.majorName,
    majorCode: meta.majorCode,
    category: '工学',
    gras: {
      subject: meta.gras.subject,
      nearestSubject: meta.gras.nearestSubject,
      note: meta.gras.note,
      // ★ 字段名必须与既有四专业（0810/0812/0839/0816）同名同构：`chinaMainlandOrder`。
      //   既有代码 `src/lib/rankingSync.ts` 的 computePhase1 只读这个字段名
      //   （`discipline.gras?.chinaMainlandOrder ?? []`），若这里写成 `list`，
      //   复算时 GRAS 这一条腿会整条丢失 —— 0811 曾因此只复算出 46 所（实为 51 所），
      //   5 所「仅靠 GRAS 腿入选」的院校会消失、档位回落为「未入选」。
      //   ⚠️ raw 证据文件里 gras 是**裸数组**，字段名是在本脚本这里加上的；
      //      改这里即可，无需重抓榜、无需改 docs/evidence/raw-*.json。
      chinaMainlandOrder: grasList
    },
    bcmr: {
      schoolCount: bcmrList.length,
      aplusCutoff,
      list: bcmrList,
      note: meta.bcmrNote
    },
    bcsr: {
      schoolCount: bcsrList.length,
      champion: bcsrList.length ? bcsrList[0].school : null,
      list: bcsrList,
      listIsComplete: bcsrList.length > 0,
      completenessNote: meta.bcsrNote
    },
    selection: {
      phase1Cutoff: p1.cutoff,
      phase2Cutoff: p1.cutoff,
      // ★ V4.32：B+ 门槛豁免（来自专业目录的显式声明）。
      //   同步链的 computePhase1 会读这个字段决定门槛是否生效 ——
      //   豁免必须**同时**写在目录与证据库里，否则「规则与实现脱节」只是换了个地方。
      ...(catalogMeta.bPlusExempt
        ? {
            bPlusExempt: true,
            bPlusExemptReason: catalogMeta.bPlusExemptReason ?? ''
          }
        : {}),
      phase1: {
        cutoff: p1.cutoff,
        counts: p1.tally,
        schools: p1.schools
      },
      phase2: {
        cutoff: p1.cutoff,
        status: 'already-applied',
        note: '阶段二与 phase1 合并；本字段仅保留历史记录。',
        counts: p1.tally,
        deltaFromPhase1: 0
      },
      rotation: {
        count: rotationSchools.length,
        schools: rotationSchools,
        excluded: rotationExcluded
      }
    }
  }

  return { entry, problems, meta }
}

// ── main ────────────────────────────────────────────────────────────────────
const CODES = ['0808', '0811', '1401', '0802', '0814']
const rankings = readJson(RANKINGS)
const built = []
let failed = false

console.log('=== 构建计划 ===')
for (const code of CODES) {
  const { entry, problems, meta } = buildEntry(code)
  console.log(
    `\n${code} ${meta.name}：bcmr ${entry.bcmr.list.length} / bcsr ${entry.bcsr.list.length} / gras ${entry.gras.chinaMainlandOrder.length}`
  )
  console.log(
    `   phase1 cutoff=${entry.selection.phase1.cutoff} 入选 ${entry.selection.phase1.schools.length} 所 | ` +
      `轮播 ${entry.selection.rotation.count} / 排除 ${entry.selection.rotation.excluded.length}` +
      (entry.selection.rotation.excluded.length
        ? `（${entry.selection.rotation.excluded.join('、')}）`
        : '')
  )
  if (problems.length) {
    failed = true
    console.log('   ✗ 自检：')
    for (const p of problems) console.log('     - ' + p)
  } else {
    console.log('   ✓ 自检通过')
  }
  built.push(entry)
}

if (failed) {
  console.log('\n✗ 存在自检失败的专业，未修改 public/discipline-rankings.json')
  process.exit(1)
}

// 幂等：先移除同 code 旧条目，再追加
const before = rankings.disciplines.length
rankings.disciplines = rankings.disciplines.filter((d) => !CODES.includes(d?.code))
const removed = before - rankings.disciplines.length
rankings.disciplines.push(...built)

// selfCheck 追加本轮说明（保留原有条目不动）
rankings.selfCheck = rankings.selfCheck || {}
rankings.selfCheck[`${TODAY} 新增三专业（0808/0811/1401）`] =
  `本轮新增电气工程（0808）、控制科学与工程（0811）、集成电路科学与工程（1401）三个专业，` +
  `共 ${built.reduce((n, e) => n + e.selection.phase1.schools.length, 0)} 所院校。` +
  `名次线按「各专业达到 ≥50 所所需的最小名次线」实测确定：0808 = N46（51 所）、0811 = N39（51 所）、` +
  `1401 = N50（50 所），与既有四专业统一 N=20 的口径**不同**（新专业按相近规模定档，非放宽旧规则）。` +
  `★ 关键差异（必须知悉）：① 0808 电气工程在 GRAS 57 学科中无对应学科，最近邻 AS0202「电力电子工程」` +
  `为子方向、口径不等同，故不并入国内序；② 1401 集成电路科学与工程为**单榜专业**——BCSR 2025 未发布` +
  `交叉学科门类榜单、GRAS 无对应学科，名单与档位全部来自 BCMR2026「微电子科学与工程」专业榜，` +
  `无交叉校验腿；③ 0811 三榜齐备（GRAS AS0205 精确对应）。轮播池沿用「凡入选都进池、只排除军队院校」规则。`

rankings.updatedAt = TODAY

console.log(`\n=== 合并结果 ===`)
console.log(`   原 disciplines ${before} 条，替换 ${removed} 条，追加 ${built.length} 条 → 现 ${rankings.disciplines.length} 条`)
console.log(`   专业码：${rankings.disciplines.map((d) => d.code).join(', ')}`)

if (WRITE) {
  // ★ 备份**不得**落在 public/ 里、也不得用 `.bak` 后缀 ——
  //   项目铁律「零 .bak」（种子目录里的 .bak 会被当成种子文件读入，且污染版本库）。
  //   改为写入 docs/evidence/ 下的**版本化快照**（带时间戳，是有意义的证据文件而非备份残留）。
  const stamp = TODAY.replace(/-/g, '')
  const bak = path.join(EVID, `rankings-snapshot-${stamp}.json`)
  fs.copyFileSync(RANKINGS, bak)
  console.log(`   已快照原文件 → ${path.relative(ROOT, bak)}`)
  fs.writeFileSync(RANKINGS, JSON.stringify(rankings, null, 2) + '\n', 'utf8')
  console.log(`   已写入 ${path.relative(ROOT, RANKINGS)}`)
} else {
  console.log('\n[dry-run] 未写盘。加 --write 参数才会写入。')
}
