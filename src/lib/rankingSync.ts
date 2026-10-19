/**
 * 软科三榜（BCMR / BCSR / GRAS）年度数据同步 · 纯函数层
 *
 * 本文件是「规则 2/3/4」的唯一实现，供离线同步脚本与单测共用。
 * ⚠️ 硬约束：**禁止 import 任何 DOM / React / Electron / node 模块**。
 *    本文件必须能在浏览器主进程、渲染进程、vitest（node 环境）三处直接跑，
 *    所以连 `node:fs` / `node:url` 都不引入 —— URL 校验用全局 `URL`（ES 标准，node 与浏览器都有）。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 一、为什么重新实现而不是直接读 `selection.phase1.schools`
 *
 * 现有 `public/discipline-rankings.json` 里已经存着算好的 `selection.phase1.schools`，
 * 而渲染层的 `src/lib/discipline.ts` 也正是「只读消费方」（它刻意**不在代码里重算名次线**，
 * 理由是「避免文档算一次、代码算一次」两套口径）。
 *
 * 那为什么这里要有一份**会算**的实现？因为年度数据同步的方向恰好相反：
 * 同步脚本要在**新榜单数据到手后、重写数据文件之前**，先算出「按规则应该是什么名单」，
 * 再和文件里的旧名单做 diff 给人看。渲染层是「文件 → 界面」，同步层是「榜单 → 文件」，
 * 两个方向都需要计算，只是消费方不同。
 *
 * 为避免真的出现两套口径，本文件与 `discipline.ts` 的分工被严格限定为：
 *   - `discipline.ts`：只读消费已落盘的 `selection.phase1.schools[].tier`，不重算 → **本期不改**
 *   - 本文件：从原始三榜 + cutoff + EXCLUSIONS 重算，供同步脚本与黄金测试使用
 * 黄金测试（`tests/ranking-sync.test.ts`）把本文件的输出与文件里已存的 202 所逐条对比，
 * 这条测试就是「两套口径不会漂移」的护栏 —— 规则写错会立刻红。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 二、绝不从 `policy.selectionRule` 推导任何数字
 *
 * 数据文件里的 `policy.selectionRule` 是一段**失实的中文散文**（写着「N=20 统一 /
 * 最终 122 所 / 有 B+ 门槛」，而真实数据是四专业各取 35/44/33/44、合计 202 所）。
 * 本文件**只从结构化字段推导**：cutoff 只读 `selection.phase1Cutoff`，
 * 学校只从 `bcmr.list` / `bcsr.list` / `gras.chinaMainlandOrder` 三个数组来。
 */

/** 档位五态。与 `src/types.ts` 的 `DisciplineTier` 同值，但本文件不 import types.ts
 * （保持零依赖，可被 .mjs 脚本与任何环境直接加载；类型层面用本文件的本地联合类型）。 */
export type SyncTier = 'core' | 'standard' | 'basic' | 'program101' | 'extended'

/** `selection.phase1.schools[]` 的一条。**字段顺序即落盘顺序**，不可调换：
 * 数据文件里 202 条全部是 `school / by / gras / bcmr / bcsr / tier`，
 * 单测对 `Object.keys` 做精确相等断言。 */
export interface Phase1School {
  school: string
  by: string[]
  gras: number | null
  bcmr: number | null
  bcsr: number | null
  tier: SyncTier
}

/* ────────────────────────────── 一、端点常量 ────────────────────────────── */

/**
 * 四个专业对应的软科接口端点。
 *
 * ⚠️ `majorCode` 用的是**软科自己的专业口径码**，不是国标四位学科代码 —— 这是规则 1。
 * 实测 `https://www.shanghairanking.cn/api/pub/v1/bcmr/rank?year=2026&majorCode=<code>`
 * 返回条数：080703 → 276、080901 → 488、080904K → 76、081201 → 79。
 *
 * 其中 0839「网络空间安全」在本项目里选的是**信息安全**（080904K，76 所）口径，
 * **不是**「网络空间安全」（080911TK，82 所）。这是 2026-10-19 用户拍板的现状，保持不动。
 */
export interface RankingEndpoint {
  /** 一级学科代码 */
  code: string
  /** 本科专业名（软科口径） */
  majorName: string
  /** 软科专业口径码（★ 不是国标学科码） */
  majorCode: string
  /** BCMR：中国大学专业排名。year 参数拼年份 */
  bcmrUrl: string
  /** BCSR：中国最好学科排名。target_yr + yr 两个参数 */
  bcsrUrl: string
  /** GRAS：世界一流学科排名。year 参数拼年份 */
  grasUrl: string
  /** GRAS 学科代码；0839 / 0816 无对应学科 → null（GRAS 57 学科里没有） */
  grasSubjectCode: string | null
}

const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'

/**
 * 端点表。
 *
 * ⚠️ **诚实标注**：BCMR 端点已用真实网络实测调通（返回 200 + 上述条数）。
 * **BCSR / GRAS 的可用参数组合本轮未能调通** —— 实测以下组合全部返回
 * `{"code":-1,"msg":"参数错误"}` / `无效的版本号：0` / `参数错误：学科代码`：
 *   BCSR: `target_yr+yr+subject` / `subject` 单参 / `year+subject` / `subjectId` /
 *         `yr+type` / `yr+subject+type` / `yr` 单参
 *   GRAS: `subject=<中文名>` / `subjectCode=AS0206` / `year+subject` / `year` 单参
 * 因此下面两套 URL 模板是**按接口惯例拼装的待联调模板**，不是已验证结论。
 * 注释里逐条标了「待实测」，避免下一期误以为已经验证过。
 * 本期同步脚本对这两榜采取「拿不到就跳过 + 保留原数据」的降级策略（见脚本注释）。
 */
export const RANKING_ENDPOINTS: readonly RankingEndpoint[] = [
  {
    code: '0810',
    majorName: '通信工程',
    majorCode: '080703',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080703`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={year}`, // 待实测：还需 subject 参数
    grasUrl: `${API_BASE}/gras/rank?year={year}&subject=AS0206`, // 待实测
    grasSubjectCode: 'AS0206'
  },
  {
    code: '0812',
    majorName: '计算机科学与技术',
    majorCode: '080901',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080901`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={year}`, // 待实测
    // 数据文件里 0812 的 gras 对象**没有 subjectCode 字段**（实测），故为 null
    grasUrl: `${API_BASE}/gras/rank?year={year}&subject={subjectCode}`, // 待实测
    grasSubjectCode: null
  },
  {
    code: '0839',
    majorName: '信息安全',
    majorCode: '080904K',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080904K`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={year}`, // 待实测
    grasUrl: '', // GRAS 57 学科无对应学科 → 无端点
    grasSubjectCode: null
  },
  {
    code: '0816',
    majorName: '测绘工程',
    majorCode: '081201',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=081201`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={year}`, // 待实测
    grasUrl: '', // GRAS 57 学科无对应学科 → 无端点
    grasSubjectCode: null
  }
]

/** 唯一允许请求的主机名（见 `isAllowedRankingUrl`） */
export const ALLOWED_HOST = 'www.shanghairanking.cn'

/**
 * URL 白名单校验 —— **必须真解析 URL**，不能用 `includes`。
 *
 * 为什么必须严格：`'https://evil.com/www.shanghairanking.cn'` 这类 URL
 * 用字符串 `includes('shanghairanking.cn')` 会**放行**，因为子串确实出现了。
 * 攻击者可用 `https://evil.com/?x=www.shanghairanking.cn` 把同步脚本变成
 * 「向任意站点发请求并解析其 JSON」的跳板。用 `new URL()` 解析出 `hostname`
 * 再全等比较，才是真正的 SSRF 护栏。
 *
 * 三条判定（全满足才返回 true）：
 *  1. 能被 `new URL()` 成功解析（相对路径、非法字符 → 抛错 → false）
 *  2. `protocol === 'https:'` —— 拒绝 http 明文
 *  3. `hostname === 'www.shanghairanking.cn'` —— **全等**，不做后缀/子域宽松匹配
 *
 * 关于第 3 条为什么不放行裸域 `shanghairanking.cn`：
 * 实测软科接口在 `www.` 下可用；裸域虽属同一主体，但放宽成「等于或以点结尾的后缀」
 * 会让`attacker-shanghairanking.cn` 这类**前缀混淆域名**通过（`endsWith` 判断
 * `'attacker-shanghairanking.cn'.endsWith('shanghairanking.cn')` 为真）。
 * 白名单宁可收紧 —— 少一条可用 URL只是多写一条常量，放宽则是一类真实漏洞。
 */
export function isAllowedRankingUrl(url: string): boolean {
  if (typeof url !== 'string' || url === '') return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false // 非法 URL / 相对路径 → 直接拒
  }
  if (u.protocol !== 'https:') return false
  return u.hostname === ALLOWED_HOST
}

/* ──────────────────────────── 二、归一化纯函数 ──────────────────────────── */

/**
 * 归一化时的**降级策略**：整体结构异常 → 抛错；单条脏数据 → 抛错并带上行号与原始值。
 *
 * 为什么不降级为「静默丢弃脏条目」：名单是**招生/择校决策依据**。
 * 静默丢弃一所有问题的院校 = 用户以为该校未入选；降级为 null 排名 = 用户以为该校
 * 没有名次。两种都比「明确报错、请人工核对」更危险。所以这里的取舍是
 * **宁可整轮同步失败，也不产出一份悄悄少了几所校的名单**。
 * 同步脚本捕获该错误后保留原数据文件不动并打印可读报错，即为「显式失败」策略。
 */
function assertArray(v: unknown, what: string): asserts v is unknown[] {
  if (!Array.isArray(v)) {
    throw new Error(`[rankingSync] ${what} 结构异常：期望数组，实际 ${v === null ? 'null' : typeof v}`)
  }
}

function pickString(o: Record<string, unknown>, key: string, i: number, what: string): string {
  const v = o[key]
  if (typeof v !== 'string' || v.trim() === '') {
    throw new Error(`[rankingSync] ${what} 第 ${i + 1} 条缺 ${key}（实际 ${JSON.stringify(v)}）`)
  }
  return v.trim()
}

function pickNumber(o: Record<string, unknown>, key: string, i: number, what: string): number {
  const v = o[key]
  // 软科接口的 ranking 实测是**字符串**（如 "1"），但不同接口/年份可能是数字 → 两种都收
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new Error(`[rankingSync] ${what} 第 ${i + 1} 条的 ${key} 非数字（实际 ${JSON.stringify(v)}）`)
  }
  return n
}

/** BCMR 归一化后的条目：收窄到`rank / school / score / tier` 四个字段 */
export interface NormalizedBcmr {
  rank: number
  school: string
  score: number | null
  tier: string | null
}

/**
 * BCMR（中国大学专业排名）归一化。
 *
 * 实测响应：`{code, msg, data: {rankings: [{univNameCn, ranking:"1", grade:"A+", score:70.6, ...}]}}`
 * 注意 `ranking` 是**字符串**，`grade` 才是评级 —— 落盘后叫 `tier`（沿用数据文件既有命名）。
 * `score` 缺失按 null 处理（不参与入选判定，缺失不该阻断整轮同步）；`grade` 同理。
 */
export function normalizeBcmr(raw: unknown): NormalizedBcmr[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new Error('[rankingSync] BCMR 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'BCMR data.rankings')
  const out: NormalizedBcmr[] = []
  data.rankings.forEach((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    const score = o.score
    const grade = o.grade
    out.push({
      rank: pickNumber(o, 'ranking', i, 'BCMR'),
      school: pickString(o, 'univNameCn', i, 'BCMR'),
      score: typeof score === 'number' && Number.isFinite(score) ? score : null,
      tier: typeof grade === 'string' && grade.trim() !== '' ? grade.trim() : null
    })
  })
  return out
}

/** BCSR 归一化后的条目：只有 `rank / school` 两个有效字段（BCSR 不发评级） */
export interface NormalizedBcsr {
  rank: number
  school: string
}

/**
 * BCSR（中国最好学科排名）归一化。
 * 字段名与 BCMR 同源（`data.rankings[].ranking / univNameCn`）；BCSR 无 `grade`，故不收。
 */
export function normalizeBcsr(raw: unknown): NormalizedBcsr[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new Error('[rankingSync] BCSR 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'BCSR data.rankings')
  return data.rankings.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    return {
      rank: pickNumber(o, 'ranking', i, 'BCSR'),
      school: pickString(o, 'univNameCn', i, 'BCSR')
    }
  })
}

/** GRAS 归一化后的条目：中国内地序 + 原始世界名次 + 省份 */
export interface NormalizedGras {
  /** 中国内地序（入选判定用这个） */
  order: number
  school: string
  /** 世界名次（区间制，字符串如 "51-75"） */
  world: string | null
  province: string | null
}

/**
 * GRAS（世界一流学科排名）归一化。
 *
 * ⚠️ **口径说明**：GRAS 是**世界名次**，入选判定用的是**中国内地序**
 * （数据文件 `gras.chinaMainlandOrder[].order`）。接口返回的是世界名次，
 * 且中国香港/澳门高校**不参与内地序派生**（见数据文件 `policy.hkmoNote`）。
 * 内地序的派生规则本身不在本文件实现范围内 —— 本函数只归一化接口原始行，
 * 由同步脚本按`hkmoNote` 的规则派生内地序（下一期联调时补）。
 * `world` 保持字符串（软科世界名次是区间制如 "51-75"，强转数字会丢信息）。
 */
export function normalizeGras(raw: unknown): NormalizedGras[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new Error('[rankingSync] GRAS 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'GRAS data.rankings')
  return data.rankings.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    // 世界名次是**区间制字符串**（如 "51-75"），与中国内地序（`ranking`，纯数字）是两个字段。
    // 实测未拿到真实 GRAS 响应（参数组合未调通），故两个字段名都兼容读取，
    // `ranking` 仍按「必须是数字」严格校验 —— 若真返回 "51-75" 会明确报错而非静默取错值。
    const world = o.world ?? o.worldRank ?? o.worldNo
    const province = o.province
    return {
      order: pickNumber(o, 'ranking', i, 'GRAS'),
      school: pickString(o, 'univNameCn', i, 'GRAS'),
      world: typeof world === 'string' && world.trim() !== '' ? world.trim() : null,
      province: typeof province === 'string' && province.trim() !== '' ? province.trim() : null
    }
  })
}

/* ────────────────────────────── 三、校名归一 ────────────────────────────── */

/**
 * 校名归一化：用于「接口名vs 名单名」匹配。
 *  - 去首尾空白 + 折叠内部连续空白（含全角空格 U+3000）
 *  - 全角括号 `（）` → 半角 `()``，全角数字/字母 → 半角（NFKC 规范化）
 *
 * 触发场景（实测）：数据文件里存在「香港中文大学（深圳）」「中国地质大学（武汉）」
 * 「中国石油大学（华东）」等**带括号校区名**，软科接口侧同一学校可能用半角括号或省略括号。
 * 只做 trim 会在这些名字上错配。
 *
 * ⚠️ 归一化**只用于匹配**，输出的 `school` 字段永远用**名单侧的原始名**，
 * 保证落盘结果与现有数据文件逐字节一致（黄金测试依赖这一点）。
 */
export function normalizeSchoolName(raw: string): string {
  if (typeof raw !== 'string') return ''
  return raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

/* ────────────────────────── 四、EXCLUSIONS（规则 3） ────────────────────────── */

/**
 * 人工剔除名单（规则 3）—— **用代码常量而非数据字段**，理由三条：
 *
 * 1. **它是人工决策，不是榜单数据**。名单里每一条的剔除理由（见下方注释）都来自
 *    2026-10-19 用户明确拍板「剔除」，而不是任何榜单规则能推出来的结论。
 *    放进数据文件会让它看起来像「榜单事实」，从而在下一轮同步时被机械地重新套用。
 * 2. **同步方向相反**。年度同步的语义是「用新榜单重算名单」。若剔除名单写在数据文件里，
 *    同步脚本读旧文件 → 继承旧剔除 → 写回新文件，剔除项就变成了不可审查的
 *    「历史沉淀」，每次都要人肉 diff 才知道它还在。
 * 3. **需要留痕**。作为代码常量，它出现在 git diff 里；作为数据字段，它淹没在 202 条
 *    phase1.schools 中，几乎不可能被 review 看见。
 *
 * 实测依据（cutoff 内命中情况）：
 *  - 0812 这 6 所：**全部只命中 GRAS 一条腿**，BCMR / BCSR 均无记录。
 *    南方科技大学 gras=24；北京工业大学 / 福州大学 / 广州大学 / 香港中文大学（深圳）/ 郑州大学 gras=32。
 *    剔除理由：单腿入选，学科强但本科专业未上榜，不适合作为「专业择校」参考。
 *  - 0839 中央财经大学：BCSR rank=28 ≤ 33 命中，**无 BCMR 记录**。
 *    剔除理由：与信息安全专业无学科关联，仅靠 BCSR 一条腿入选。
 */
export const EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  '0812': [
    '南方科技大学',
    '北京工业大学',
    '福州大学',
    '广州大学',
    '香港中文大学（深圳）',
    '郑州大学'
  ],
  '0839': ['中央财经大学']
}

/** 某专业的剔除集合（归一化后的小写集合，便于O(1) 查表） */
function exclusionSetFor(code: string): Set<string> {
  const raw = EXCLUSIONS[code] ?? []
  return new Set(raw.map((s) => normalizeSchoolName(s).toLowerCase()))
}

/* ──────────────────────────── 五、tier 映射（规则 4） ──────────────────────────── */

/**
 * BCMR 评级 → 档位（规则 4 前半段）。
 *
 * `A+ → core`；`A / A- → standard`；`B+ / B / B- → basic`；无评级 → 由调用方判 extended。
 * 实测四专业 157 条记录只用到了 A+ / A / B+；A- / B / B- 按规则表实现以备年份变动。
 *
 * ⚠️ 与 `src/lib/discipline.ts` 的 `bcmrTierToTier` 有**一处刻意的分歧**：
 * 后者把 A- 归`basic`，本表按规格归 `standard`。两者对现有数据无影响（A- 未出现），
 * 且本期**不修改 discipline.ts**（它是渲染层只读消费方）。若日后统一，应改本表 +
 * 同步改 discipline.ts，并让两者共用同一个映射常量，而不是各留一份。
 */
const BCMR_GRADE_TO_TIER: Readonly<Record<string, SyncTier>> = {
  'A+': 'core',
  A: 'standard',
  'A-': 'standard',
  'B+': 'basic',
  B: 'basic',
  'B-': 'basic'
}

/** 供外部/测试查询的单档映射（导出以便单测直接断言全档位） */
export function bcmrGradeToTier(grade: string | null | undefined): SyncTier | null {
  if (typeof grade !== 'string') return null
  const g = grade.trim()
  if (g === '') return null
  return BCMR_GRADE_TO_TIER[g] ?? null
}

/* ─────────────────────────── 六、computePhase1（唯一实现） ─────────────────────────── */

/** 输入：证据库里某个专业的原始结构（只声明本函数真正读到的字段，其余忽略） */
export interface SyncDisciplineInput {
  code: string
  bcmr?: {
    list?: Array<{ rank: number; school: string; score?: number | null; tier?: string | null }>
  }
  bcsr?: { list?: Array<{ rank: number; school: string }> }
  // gras 的实际结构按专业不同（实测）：0839 是 {subject:null, note}、
  // 0816 是 {subject:null, nearestSubject, note}、0812 是 {subject, chinaMainlandOrder, note}、
  // 0810 才有 subjectCode。故 subject/subjectCode 都声明为可选可空。
  gras?: {
    subject?: string | null
    subjectCode?: string | null
    chinaMainlandOrder?: Array<{ order: number; world?: string | null; school: string; province?: string | null }>
  }
  selection?: { phase1Cutoff?: number }
}

/** 输入：101 计划名单（来自顶层 `program101.schools`） */
export interface Program101Input {
  appliesTo?: string[]
  schools?: string[]
}

/** 内部累积态：一边匹配一边攒各榜名次 */
interface Acc {
  school: string
  bcmr: number | null
  bcsr: number | null
  gras: number | null
  bcmrGrade: string | null
  /** 各榜原始下标，用于排序（并列名次时唯一且稳定） */
  bcmrIdx: number
  bcsrIdx: number
  grasIdx: number
}

/**
 * 规则 2 / 3 / 4 的**唯一实现**：由原始三榜 + cutoff + 剔除名单，算出阶段一入选名单。
 *
 * ── 规则 2入选通则 ──────────────────────────────────────────────────────
 * ```
 * 候选 = BCMR(rank <= cutoff)
 *      ∪ BCSR(rank <= cutoff)
 *      ∪ [仅当 program101.appliesTo 含本code] program101 全部成员
 *      ∪ GRAS(chinaMainlandOrder.order <= cutoff)
 * 名单 = 候选 − EXCLUSIONS[code]
 * ```
 * cutoff 逐专业不同（实测 0810=35 / 0812=44 / 0839=33 / 0816=44），
 * **必须读 `selection.phase1Cutoff`，不得硬编码统一值**。
 * 101 计划是否生效读 `program101.appliesTo`（实测 `['0812']`），不硬编码专业码。
 *
 * ── 规则 4 档位派生 ─────────────────────────────────────────────────────
 * ```
 * if (101 计划对本专业生效 && 该校是成员 && 该校无 BCMR 评级) → 'program101'
 * else if (有 BCMR 评级)→ BCMR_GRADE_TO_TIER[评级]
 * else                → 'extended'
 * ```
 * ⚠️ **101 计划的优先级低于 BCMR 评级映射，不是「恒为 program101」**。
 * 实测反证：0812 的 33 所 101 成员全部入选，其中 32 所**有 BCMR 评级**，
 * 档位分别是 core / standard（清华 A+ → core、北交 A → standard…），
 * 只有**完全没有 BCMR 记录**的 2 所（国防科技大学、中国科学院大学）才是 program101。
 * 按此实现，四个专业 157 条tier 记录零差集。
 *
 * ── 排序规则（幂等的保证）───────────────────────────────────────────────
 * 主键 = bcmr.list 下标；次键 = bcsr.list 下标；第三 = gras 下标；末位 = 校名 localeCompare。
 * 用**下标**而非 rank 值：BCMR 存在**并列名次**（实测 0816 有两个 rank=16、0839 有两个 rank=5），
 * 单靠 rank 无法定序，会导致「同一输入算两次顺序不同」。bcmr.list / bcsr.list /
 * chinaMainlandOrder 本身已按名次升序，下标即名次的稳定化展开。
 * 末位 localeCompare 是最终兜底，保证完全确定性（同输入 → 同输出，逐字节可复现）。
 * 该规则已对四个专业 202 所实测：**顺序零差异**。
 *
 * ── 校名匹配 ────────────────────────────────────────────────────────────
 * 用`normalizeSchoolName` 建索引做匹配。**匹配不到一律抛错并列出全部未匹配项**，
 * 绝不静默丢弃 —— 静默丢弃会让人误以为该校未入选（见归一化函数的策略说明）。
 */
export function computePhase1(
  discipline: SyncDisciplineInput,
  program101: Program101Input | null | undefined
): Phase1School[] {
  const code = discipline?.code
  if (typeof code !== 'string' || code === '') {
    throw new Error('[rankingSync] discipline.code 缺失')
  }
  const cutoff = discipline.selection?.phase1Cutoff
  if (typeof cutoff !== 'number' || !Number.isFinite(cutoff)) {
    throw new Error(`[rankingSync] ${code} 缺少 selection.phase1Cutoff`)
  }

  // ── 建索引：归一化校名 → 该校在各榜的名次 / 评级 / 原始下标 ──
  const acc = new Map<string, Acc>()
  const unmatched: string[] = []
  const touch = (rawSchool: string): Acc | null => {
    const key = normalizeSchoolName(rawSchool).toLowerCase()
    if (key === '') {
      unmatched.push(rawSchool)
      return null
    }
    let e = acc.get(key)
    if (!e) {
      e = {
        school: rawSchool,
        bcmr: null,
        bcsr: null,
        gras: null,
        bcmrGrade: null,
        bcmrIdx: Number.POSITIVE_INFINITY,
        bcsrIdx: Number.POSITIVE_INFINITY,
        grasIdx: Number.POSITIVE_INFINITY
      }
      acc.set(key, e)
    }
    return e
  }

  const bcmrList = discipline.bcmr?.list ?? []
  bcmrList.forEach((row, i) => {
    const e = touch(row?.school ?? '')
    if (!e) return
    e.bcmr = row.rank
    e.bcmrGrade = row.tier ?? null
    e.bcmrIdx = i
  })

  const bcsrList = discipline.bcsr?.list ?? []
  bcsrList.forEach((row, i) => {
    const e = touch(row?.school ?? '')
    if (!e) return
    e.bcsr = row.rank
    e.bcsrIdx = i
  })

  //0839 / 0816 的 gras 对象**没有 chinaMainlandOrder 字段**（实测），必须容错
  const grasList = discipline.gras?.chinaMainlandOrder ?? []
  grasList.forEach((row, i) => {
    const e = touch(row?.school ?? '')
    if (!e) return
    e.gras = row.order
    e.grasIdx = i
  })

  if (unmatched.length > 0) {
    throw new Error(
      `[rankingSync] ${code} 有 ${unmatched.length} 条校名无法归一化（空串或非法值）：` +
        JSON.stringify(unmatched.slice(0, 20))
    )
  }

  // ── 规则 2：候选集合 ──
  const p101Applies = Array.isArray(program101?.appliesTo) && program101!.appliesTo!.includes(code)
  const p101Schools = p101Applies ? program101!.schools ?? [] : []
  const p101Keys = new Set(p101Schools.map((s) => normalizeSchoolName(s).toLowerCase()))

  // ★ 101 计划成员必须**先落进索引**，哪怕它三榜皆无记录。
  //   否则「零记录」的成员（如 0812 的中国科学院大学）根本不在 acc 里，
  //   后面遍历 acc.values() 时永远遇不到它 → 会被静默丢弃。
  //   实测：0812 的 33 所101 成员里有 32 所有 BCMR 记录（自然已在 acc 里），
  //   唯独中国科学院大学是 by=[] 的纯补充入选，必须靠这一步兜进来。
  const p101Missing: string[] = []
  for (const name of p101Schools) {
    const key = normalizeSchoolName(name).toLowerCase()
    if (key === '') {
      p101Missing.push(name)
      continue
    }
    touch(name) // 已存在则原样保留（touch 内部按key 去重）
  }
  if (p101Missing.length > 0) {
    throw new Error(
      `[rankingSync] ${code} 的 101 计划名单有 ${p101Missing.length} 条校名无法归一化：` +
        JSON.stringify(p101Missing.slice(0, 20))
    )
  }

  const candidates: Acc[] = []
  for (const e of acc.values()) {
    const hitBcmr = e.bcmr !== null && e.bcmr <= cutoff
    const hitBcsr = e.bcsr !== null && e.bcsr <= cutoff
    const hitGras = e.gras !== null && e.gras <= cutoff
    const key = normalizeSchoolName(e.school).toLowerCase()
    const hit101 = p101Keys.has(key)
    if (hitBcmr || hitBcsr || hitGras || hit101) candidates.push(e)
  }

  // ── 规则 3：剔除 ──
  const excluded = exclusionSetFor(code)
  const kept = candidates.filter((e) => !excluded.has(normalizeSchoolName(e.school).toLowerCase()))

  // ── 排序（幂等）+ 规则 4：档位派生 ──
  kept.sort((a, b) => {
    return (
      a.bcmrIdx - b.bcmrIdx ||
      a.bcsrIdx - b.bcsrIdx ||
      a.grasIdx - b.grasIdx ||
      a.school.localeCompare(b.school, 'zh-Hans-CN')
    )
  })

  return kept.map((e) => {
    const key = normalizeSchoolName(e.school).toLowerCase()
    const hasBcmrGrade = typeof e.bcmrGrade === 'string' && e.bcmrGrade.trim() !== ''
    const tier: SyncTier =
      p101Keys.has(key) && !hasBcmrGrade
        ? 'program101'
        : hasBcmrGrade
          ? bcmrGradeToTier(e.bcmrGrade) ?? 'extended'
          : 'extended'

    // 字段顺序即落盘顺序，不可调换（黄金测试对 Object.keys 做精确断言）
    return {
      school: e.school,
      by: [
        ...(e.bcmr !== null ? ['bcmr'] : []),
        ...(e.bcsr !== null ? ['bcsr'] : []),
        ...(e.gras !== null ? ['gras'] : [])
      ],
      gras: e.gras,
      bcmr: e.bcmr,
      bcsr: e.bcsr,
      tier
    }
  })
}

/**
 * 统计各档位人数（与数据文件 `selection.phase1.counts` 同构）。
 * 供同步脚本做「规模是否漂移」的快速判断。
 */
export function summarizePhase1(schools: readonly Phase1School[]): Record<SyncTier | 'total', number> {
  const out = { total: schools.length, core: 0, standard: 0, basic: 0, program101: 0, extended: 0 }
  for (const s of schools) out[s.tier]++
  return out
}