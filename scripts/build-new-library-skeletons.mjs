#!/usr/bin/env node
/**
 * 新增三专业的院校库**骨架**生成器（只读输入 → 输出骨架，不写 public/）。
 *
 * 输出 docs/evidence/skeleton-<code>.json，每条含：
 *   - 已确定的字段：id / name / disciplineLevel（第四轮官方档位）/ qsRank / ruanke / inRotation
 *   - identity：能从现有四库复用的身份字段（enName / motto / location / brand / links / qsRank 等）
 *   - 待补字段：intro / strengths / links（若 identity 里没有对应资料则需人工核实）
 *
 * 骨架之后由内容补全（见 SKILL 备注），再由 assemble 脚本合成 public/universities-XXXX.json。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')
const PUB = path.join(ROOT, 'public')

const SPECS = [
  { code: '0808', phase: 'phase1-0808-n46.json', majorName: '电气工程及其自动化' },
  { code: '0811', phase: 'phase1-0811-n39.json', majorName: '自动化' },
  { code: '1401', phase: 'phase1-1401-n80.json', majorName: '集成电路科学与工程' }
]

/** 现有四库的校名 → 条目（身份字段来源） */
const identity = new Map()
for (const f of ['universities-0810.json', 'universities-0812.json', 'universities-0839.json', 'universities-0816.json']) {
  const d = JSON.parse(fs.readFileSync(path.join(PUB, f), 'utf-8'))
  for (const u of d.universities) if (!identity.has(u.name)) identity.set(u.name, u)
}

const fourth = JSON.parse(fs.readFileSync(path.join(EVID, 'fourth-round-evaluations.json'), 'utf-8'))

/** 校名归一化：去掉「中国人民解放军」前缀与全角括号差异，便于与第四轮名单匹配 */
function normSchool(name) {
  return String(name)
    .replace(/^中国人民解放军/, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/\s+/g, '')
}

/** 军队院校：军队院校不进轮播池，但保留在库内（沿用 0816 库口径） */
function isMilitary(name) {
  return /中国人民解放军|解放军/.test(name)
}

for (const spec of SPECS) {
  const phase = JSON.parse(fs.readFileSync(path.join(EVID, spec.phase), 'utf-8'))
  const levelMap = fourth.disciplines[spec.code]?.schools ?? {}
  const levelByNorm = new Map(Object.entries(levelMap).map(([k, v]) => [normSchool(k), v]))

  const out = []
  for (const s of phase.schools) {
    const src = identity.get(s.school)
    const level = levelByNorm.get(normSchool(s.school)) ?? null
    out.push({
      name: s.school,
      id: src?.id ?? null,
      disciplineLevel: level,
      inRotation: !isMilitary(s.school),
      rank: { bcmr: s.bcmr, bcsr: s.bcsr, gras: s.gras, by: s.by, tier: s.tier },
      /** ruanke：0808 / 0811 取 BCSR2025 一级学科名次；1401 无 BCSR → 取 BCMR2026 专业榜名次 */
      ruanke:
        s.bcsr != null
          ? { rank: s.bcsr, percentile: null, year: 2025 }
          : { rank: s.bcmr, percentile: null, year: 2026 },
      identity: src
        ? {
            id: src.id,
            enName: src.enName,
            motto: src.motto,
            location: src.location,
            qsRank: src.qsRank,
            qsRankBand: src.qsRankBand,
            brand: src.brand,
            colorSource: src.colorSource,
            colorCalibrated: src.colorCalibrated,
            links: src.links
          }
        : null
    })
  }
  const file = path.join(EVID, `skeleton-${spec.code}.json`)
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        code: spec.code,
        majorName: spec.majorName,
        cutoff: phase.cutoff,
        tally: phase.tally,
        total: out.length,
        needIdentity: out.filter((x) => !x.identity).map((x) => x.name),
        universities: out
      },
      null,
      1
    ),
    'utf-8'
  )
  console.log(
    `${spec.code}：${out.length} 所 → ${path.relative(ROOT, file)}；需新写身份字段 ${out.filter((x) => !x.identity).length} 所`
  )
}
