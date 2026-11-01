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
import { loadLibModule } from './load-ts-module.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EVID = path.join(ROOT, 'docs', 'evidence')
const PUB = path.join(ROOT, 'public')

const SPECS = [
  { code: '0808', phase: 'phase1-0808-n46.json', majorName: '电气工程及其自动化' },
  { code: '0811', phase: 'phase1-0811-n39.json', majorName: '自动化' },
  { code: '1401', phase: 'phase1-1401-n80.json', majorName: '集成电路科学与工程' },
  // ★ 阶段二首批（0802 机械工程 / 0814 土木工程）—— 新专业。
  //   `linksMode: 'school-level-only'`：见下方 SCHOOL_LEVEL_LINK_LABELS 的说明。
  { code: '0802', phase: 'phase1-0802-n29.json', majorName: '机械工程', linksMode: 'school-level-only' },
  { code: '0814', phase: 'phase1-0814-n39.json', majorName: '土木工程', linksMode: 'school-level-only' }
]

/**
 * ★ 校级链接白名单 —— 新专业**只继承校级链接**，不继承学院/学科专属链接。
 *
 * ── 为什么需要（P0-9）────────────────────────────────────────────────────────
 *   身份池里的 links 是从**同校其它专业库**原样搬过来的（`links: src.links`）。
 *   ⇒ 那些学院链接属于**别的学科**，搬进新专业库就是事实性错误：
 *     0802 命中 10 所（如 东北大学←「计算机科学与工程学院」、河海大学←「信息科学与工程学院」）
 *     0814 命中 15 所（如 长安大学←「地质工程与测绘学院」、北京建筑大学←「测绘与城市空间信息学院」）
 *   ⇒ PRD P0-9 要求「零条链接是从同校其它专业库顺带复制的学科专属链接」。
 *
 * ── 为什么用「白名单」而不是「黑名单」─────────────────────────────────────────
 *   黑名单要枚举已知坏 label ⇒ **不可维护**（新增一个学院链接就漏网）。
 *   白名单只列**校级**称谓（学校官网 / 研究生院 / 招生网 …）⇒ 稳定且可穷举。
 *
 * ── 为什么只作用于新专业（既有 0808 / 0811 / 1401 不动）──────────────────────
 *   既有专业的学院链接是**人工确认过属于该专业**的（0808 的「电子信息学院」对电气工程是对的），
 *   过滤它们会改既有骨架文件 ⇒ 破坏「既有 3 骨架零变化」的回归红线。
 *   ⚠️ 既有库里**确实也存在**「从别专业搬来的学院链接」（如 0808 的西北工业大学←0810「电子信息学院」），
 *      那是**既有事实**，本轮不动 ⇒ 已登记为 P2 全局口径议题。
 */
const SCHOOL_LEVEL_LINK_LABELS = new Set([
  '学校官网',
  '研究生招生网',
  '研究生院',
  '学校章程',
  '英文官网',
  '本科招生网',
  '招生信息网'
])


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

const { SCHOOL_ALIASES } = await loadLibModule('rankingSync')

/**
 * ★ 改名实体的**规范名**（P0-24）。
 *
 * ── 方向约束（关键）───────────────────────────────────────────────────────────
 *   本函数**只用于「向第四轮名单查档位」这一个方向**：
 *     教育部第四轮原文（2017）在 0814 土木工程节用旧名「解放军理工大学」= A-，
 *     而 BCSR2025 / GRAS2026 榜单用「陆军工程大学」⇒ 按字面匹配会漏（disciplineLevel = null，
 *     intro 还会写成「未出现在教育部第四轮学科评估土木工程学科的官方名单中」—— 事实性错误）。
 *   ⇒ 别名映射**不得**用于 phase1 的校名生成方向，否则 0814 库里会显示
 *     「解放军理工大学」而不是项目现行名「陆军工程大学」。
 *
 * ── 归一链 ────────────────────────────────────────────────────────────────────
 *   normSchool 先剥「中国人民解放军」前缀与括号差异，再过别名表 ⇒ 两侧落到同一个规范名。
 *   （`SCHOOL_ALIASES` 唯一真值在 `src/lib/rankingSync.ts`，本脚本只消费不复制。）
 */
function canonicalSchool(name) {
  const n = normSchool(name)
  return SCHOOL_ALIASES[n] ?? n
}


for (const spec of SPECS) {
  const phase = JSON.parse(fs.readFileSync(path.join(EVID, spec.phase), 'utf-8'))
  const levelMap = fourth.disciplines[spec.code]?.schools ?? {}
  // ★ 查档位用「规范名」（canonicalSchool）⇒ 改名实体也能命中第四轮档位
  const levelByNorm = new Map(Object.entries(levelMap).map(([k, v]) => [canonicalSchool(k), v]))
  const schoolLevelOnly = spec.linksMode === 'school-level-only'

  const out = []
  for (const s of phase.schools) {
    const src = identity.get(s.school)
    const level = levelByNorm.get(canonicalSchool(s.school)) ?? null
    // ★ 新专业：links 只继承**校级**条目，不继承别校别专业的学院链接（P0-9）
    const links = src
      ? schoolLevelOnly
        ? (src.links ?? []).filter((l) => SCHOOL_LEVEL_LINK_LABELS.has(l.label))
        : src.links
      : undefined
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
            links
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
