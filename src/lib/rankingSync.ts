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
 * 二、接口实测结论（2026-10-19 用 node 22 内置 fetch 逐条核对，非推测）
 *
 * 三榜的学科码分属三套口径，混用即报错 —— 见 `RANKING_ENDPOINTS` 的对照表。
 * `detectApiError` 负责识别「HTTP 200 但 code=-1」的业务错误（参数配错 ≠ 网络故障）。
 * `deriveChinaMainlandOrder` 负责 GRAS 中国内地序派生（默认口径 'mainland'，
 * 即中国内地累计序号；理由见该函数注释）。
 * `SCHOOL_ALIASES` 处理军队院校「中国人民解放军XX」与名单简称的差异。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 三、绝不从 `policy.selectionRule` 推导任何数字
 *
 * 数据文件里的 `policy.selectionRule` 是一段**失实的中文散文**（写着「N=20 统一 /
 * 最终 122 所 / 有 B+ 门槛」，而真实数据是四专业各取 35/44/33/44、合计 202 所）。
 * 本文件**只从结构化字段推导**：cutoff 只读 `selection.phase1Cutoff`，
 * 学校只从 `bcmr.list` / `bcsr.list` / `gras.chinaMainlandOrder` 三个数组来。
 */

/** 档位五态。与 `src/types.ts` 的 `DisciplineTier` 同值，但本文件不 import types.ts
 * （保持零依赖，可被 .mjs 脚本与任何环境直接加载；类型层面用本文件的本地联合类型）。 */
export type SyncTier = 'core' | 'standard' | 'basic' | 'program101' | 'extended'

/**
 * BCMR 评级的**入选门槛**（V4.32 补实现成文口径）。
 *
 * 成文口径见 `public/disciplines.json` 的 `rankingPolicy.selection`：
 *   「有 BCMR2026 评级者须 ≥ B+（B 及以下不收），**无评级者保留**」
 *
 * ⚠️ 这条规则此前从未在代码里实现 —— 候选判定只看名次、不看评级。
 *   6 个既有专业之所以合规，是因为 cutoff 恰好落在 ≥B+ 区间内（侥幸成立）；
 *   1401 的 cutoff=50 越过了 B+ 边界，于是 10 所 B 级院校违规入选。
 *
 * ★ 只含 A+/A/A-/B+ 四个等级 —— BCMR 实际发 A+/A/B+/B 四档，
 *   这里保留 A- 是为兼容「档位映射表可解析」这一不变量（bcmrGradeToTier 覆盖 A-）。
 */
export const BCMR_MIN_GRADES: ReadonlySet<string> = new Set(['A+', 'A', 'A-', 'B+'])

/** 合法的档位集合（用于 INCLUSIONS override 校验，避免非法档位静默落盘） */
export const SYNC_TIERS: ReadonlySet<SyncTier> = new Set(['core', 'standard', 'basic', 'program101', 'extended'])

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

/**
 * 人工纳入清单（INCLUSIONS）的条目形态 —— 与 `Phase1School` 同构，但字段由 override 显式给定。
 *
 * ⚠️ override 院校（如 1401 的东南大学）在原始三榜里**无名次数据**（榜单口径未收录），
 *   其档位/入选腿/名次不能由 computePhase1 的规则推导，只能由本条目硬声明。
 */
export interface InclusionEntry {
  /** 校名（经 `normalizeSchoolName` 归一化后做去重/校验比对） */
  school: string
  /** 档位：必须由 override 显式给定（无法从名次派生） */
  tier: SyncTier
  /** 入选依据（语义标注；无真实名次时仍标注为 override 并入的腿，如 `['bcmr']`） */
  by: string[]
  /** 名次：override 院校多为 `null`（原始榜单无该记录） */
  bcmr?: number | null
  bcsr?: number | null
  gras?: number | null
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
  /** 软科专业口径码（★ 不是国标学科码）——BCMR 用 */
  majorCode: string
  /** BCMR：中国大学专业排名。year + majorCode，majorCode 用软科专业口径码 */
  bcmrUrl: string
  /** BCSR：中国最好学科排名。target_yr + yr + subj_code，subj_code 用**国标四位学科码** */
  bcsrUrl: string
  /** BCSR 的学科码（国标四位，如 0810）——★与 BCMR 的 majorCode 是两套码，不可混用 */
  bcsrSubjCode: string
  /** GRAS：世界一流学科排名。year + subj_code，subj_code 用软科的 AS 学科码 */
  grasUrl: string
  /** GRAS 学科代码（AS 码）；0839 / 0816 无对应学科 → null（GRAS 57 学科里没有） */
  grasSubjectCode: string | null
}

const API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'

/**
 * 端点表 —— **四个专业的 12 条 URL 全部已用真实网络实测调通**（node 22 内置 fetch +
 * `User-Agent: Mozilla/5.0`），并已核对返回条数与冠军校名。
 *
 * 三榜的学科码**分属三套口径**，混用即报错，这是最容易踩的坑：
 *| 榜| 参数名 | 学科码口径 | 0810 的值 |
 *|---|---|---|---|
 * | BCMR | `majorCode` | 软科**本科专业码**（080703/080901/080904K/081201） | 080703 |
 *  | BCSR | `subj_code`   | **国标一级学科码**                      | 0810 |
 *  | GRAS | `subj_code`   | 软科 **AS 学科码**                     | AS0206 |
 *
 * ⚠️ BCSR 必须同时给 `target_yr` **和** `yr` 两个年份参数，且 `yr` 是**对比基准年**
 * （不是榜单年）：实测 `target_yr=2025&yr=2025` 与 `yr=2023` 返回内容完全相同（n=99），
 * 真正决定榜单版本的是 `target_yr`。漏掉 `yr` 会得到「无效的版本号：0」。
 *
 * ⚠️ 0839「网络空间安全」在本项目里选的是**信息安全**（080904K）口径，
 * 不是「网络空间安全」（080911TK）。这是 2026-10-19 用户拍板的现状，保持不动。
 *
 * 实测基线（2026-10-19 核对）：BCMR 条数 276/488/76/79；
 * BCSR 条数 99/147/45/28；GRAS 条数 400(AS0206)/500(AS0210)。
 */
export const RANKING_ENDPOINTS: readonly RankingEndpoint[] = [
  {
    code: '0810',
    majorName: '通信工程',
    majorCode: '080703',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080703`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0810`,
    bcsrSubjCode: '0810',
    grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0206`,
    grasSubjectCode: 'AS0206'
  },
  {
    code: '0812',
    majorName: '计算机科学与技术',
    majorCode: '080901',
    bcmrUrl: `${API_BASE}/bcmr/rank?year=2026&majorCode=080901`.replace('2026', '{year}'),
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0812`,
    bcsrSubjCode: '0812',
    grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0210`,
    grasSubjectCode: 'AS0210'
  },
  {
    code: '0839',
    majorName: '信息安全',
    majorCode: '080904K',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080904K`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0839`,
    bcsrSubjCode: '0839',
    grasUrl: '', // GRAS 57 学科无对应学科 → 无端点，整体置 null（见 deriveChinaMainlandOrder 注释）
    grasSubjectCode: null
  },
  {
    code: '0816',
    majorName: '测绘工程',
    majorCode: '081201',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=081201`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0816`,
    bcsrSubjCode: '0816',
    grasUrl: '', // GRAS 57 学科无对应学科 → 无端点
    grasSubjectCode: null
  },
  // ── 2026-10-31 新增三专业（码表已逐条核实，见各条注释）──────────────────
  {
    // 0808 电气工程。BCMR 用本科专业码 080601「电气工程及其自动化」（304 所）；
    // BCSR 用**国标一级学科码 0808**（电气工程，60 所）。
    // ⚠️ 一级学科码以教育部学位中心目录为准：0807 = 动力工程与工程热物理、
    //    0808 = 电气工程、0809 = 电子科学与技术、0811 = 控制科学与工程 —— 不可按印象取码。
    // ⚠️ GRAS 57 学科里没有「电气工程」，最近邻是 AS0202「电力电子工程」（电力电子为其子方向，
    //    与一级学科口径不等同）→ **不并入国内序**，只在设置页做最近邻提示。
    code: '0808',
    majorName: '电气工程及其自动化',
    majorCode: '080601',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080601`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0808`,
    bcsrSubjCode: '0808',
    grasUrl: '',
    grasSubjectCode: null
  },
  {
    // 0811 控制科学与工程。BCMR 用本科专业码 080801「自动化」（242 所）；
    // BCSR 用一级学科码 0811（控制科学与工程，100 所）；
    // GRAS 有**精确对应**学科 AS0205「控制科学与工程」（200 条）→ 三榜齐备。
    code: '0811',
    majorName: '自动化',
    majorCode: '080801',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080801`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0811`,
    bcsrSubjCode: '0811',
    grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0205`,
    grasSubjectCode: 'AS0205'
  },
  {
    // 1401 集成电路科学与工程（2020-12-30 国务院学位委员会批准设立，交叉学科门类）。
    // BCMR 侧软科沿用旧专业名「微电子科学与工程」，专业码 080704（67 所），
    // 该专业 2020 年起已更名为「集成电路科学与工程」。
    // ⚠️ BCSR 2025 **没有 1401 学科榜**（实测返回 0 条）→ 无交叉校验腿；
    // ⚠️ GRAS 57 学科里没有集成电路 → 无端点。
    // → 本专业是**单榜（仅 BCMR）专业**，名单与档位全部来自 BCMR2026。
    code: '1401',
    majorName: '集成电路科学与工程',
    majorCode: '080704',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080704`,
    bcsrUrl: '',
    bcsrSubjCode: '',
    grasUrl: '',
    grasSubjectCode: null
  },
  {
    code: '0802',
    majorName: '机械工程',
    majorCode: '080201',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=080201`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0802`,
    bcsrSubjCode: '0802',
    grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0201`,
    grasSubjectCode: 'AS0201'
  },
  {
    code: '0814',
    majorName: '土木工程',
    majorCode: '081001',
    bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=081001`,
    bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0814`,
    bcsrSubjCode: '0814',
    grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0211`,
    grasSubjectCode: 'AS0211'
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
 * 四条判定（全满足才返回 true）：
 *  1. 能被 `new URL()` 成功解析（相对路径、非法字符 → 抛错 → false）
 *  2. `protocol === 'https:'` —— 拒绝 http 明文
 *  3. `hostname === 'www.shanghairanking.cn'` —— **全等**，不做后缀/子域宽松匹配
 *  4. 端口只放行 https 默认端口：`u.port` 为空串（无显式端口）或 `'443'`
 *
 * 关于第 3 条为什么不放行裸域 `shanghairanking.cn`：
 * 实测软科接口在 `www.` 下可用；裸域虽属同一主体，但放宽成「等于或以点结尾的后缀」
 * 会让`attacker-shanghairanking.cn` 这类**前缀混淆域名**通过（`endsWith` 判断
 * `'attacker-shanghairanking.cn'.endsWith('shanghairanking.cn')` 为真）。
 * 白名单宁可收紧 —— 少一条可用 URL只是多写一条常量，放宽则是一类真实漏洞。
 *
 * 关于第 4 条为什么拒绝非 443 端口（QA 条件 4，用户拍板）：
 * `RANKING_ENDPOINTS` 的 10 个端点 URL 全都不带端口（即默认 443），拒绝非标端口
 * 不影响任何真实请求，却挡掉「白名单主机 + 非标端口」这类从未被校验过的出网目标
 * （如 `https://www.shanghairanking.cn:8443`）。注意 `u.port` 对无显式端口的 URL
 * 返回**空字符串**、对显式 `:443` 返回 `'443'`，两者都必须放行。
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
  if (u.hostname !== ALLOWED_HOST) return false
  // 端口只放行 https 默认端口：无显式端口（空串）或显式 :443；:8443 等非标端口一律拒
  return u.port === '' || u.port === '443'
}

/* ───────────────────────二之二、接口业务错误的分类识别 ─────────────────────── */

/**
 * 软科接口的「失败」有两种完全不同的成因，必须区分，否则同步脚本会把
 * **参数配错**误判成**网络故障**而静默降级 —— 那会让一个必须修的 bug
 * 伪装成一次「偶发失败」，连续几年都发现不了。
 *
 * 关键机制：软科对参数错误**也返回 HTTP 200**，body是 `{"code":-1,"msg":"..."}`。
 * 所以只判 HTTP 状态码是抓不到参数错误的 —— 必须额外检查 body 里的 `code`。
 */
export type ApiFailureKind =
  /** 参数配错（学科码 / 年份参数不对）—— 是**代码 bug**，必须修，不能重试也不能降级 */
  | 'param'
  /** 网络层失败（超时 / DNS / 连接被拒）—— 可以重试 */
  | 'network'
  /** 结构异常（HTTP 200 但 data 缺失或形状不对）—— 接口改版或返回被劫持 */
  | 'shape'

/** 带成因分类的接口错误，供同步脚本决定「重试 / 报错 / 降级」 */
export class RankingApiError extends Error {
  readonly kind: ApiFailureKind
  constructor(kind: ApiFailureKind, message: string) {
    super(message)
    this.name = 'RankingApiError'
    this.kind = kind
  }
}

/**
 * 从软科响应里识别业务错误。**HTTP 200 不代表成功**。
 *
 * ⚠️ 实测（2026-10-19，三榜各一条正例 + 两条反例逐一核对）：
 *   成功：`{code: 200, msg: "success", data: {...}}`  ← **成功码是 200，不是 0**
 *   失败：`{code: -1, msg: "无效的版本号：0"}` / `{code: -1, msg: "参数错误：学科代码"}`
 * 所以判据是 **`code >= 0` 即成功**（而不是 `code === 0`）—— 若按 `code === 0` 判，
 * 三榜的**全部成功响应都会被误判成参数错误**，同步必然全军覆没（这个 bug 真的发生过一轮）。
 * `data` 是否存在作为第二重兜底：既没有成功码也没有 data → 归为结构异常。
 *
 * 返回 null 表示「这是一份正常响应」。
 */
export function detectApiError(raw: unknown): RankingApiError | null {
  if (raw === null || typeof raw !== 'object') return new RankingApiError('shape', '响应不是 JSON 对象')
  const o = raw as Record<string, unknown>
  const code = o.code
  // code 缺失 → 不是软科的错误信封，交给后续归一化函数报「结构异常」
  if (code === undefined || code === null) {
    return o.data ? null : new RankingApiError('shape', '响应既无 code 也无 data')
  }
  if (typeof code !== 'number' || !Number.isFinite(code)) {
    return new RankingApiError('shape', `code 字段不是数字（实际 ${JSON.stringify(code)}）`)
  }
  // 实测成功码为 200；负数才是业务错误
  if (code >= 0) return null
  const msg = typeof o.msg === 'string' ? o.msg : '(无 msg)'
  return new RankingApiError('param', `软科接口返回业务错误 code=${code} msg=${msg}`)
}

/**
 * 军队院校校名别名：接口名 → 数据文件用名。
 *
 * 实测差异（BCSR / BCMR / GRAS 三榜都会出现，且写法不统一）：
 *   接口「中国人民解放军国防科技大学」        → 数据文件「国防科技大学」
 *   接口「中国人民解放军陆军工程大学」        → 数据文件「陆军工程大学」
 *   接口「中国人民解放军网络空间部队信息工程大学」→ 数据文件「信息工程大学」
 *   接口「中国人民解放军海军大连舰艇学院」    → 数据文件「海军大连舰艇学院」
 *   接口「东北大学（沈阳）」                  → 数据文件「东北大学」
 * 不做这层映射的后果：这些院校会被当成「接口新增、名单没有」→ dry-run 报出
 * 4 所假added + 4 所假 removed，掩盖真正的数据变化。
 *
 * 与 `EXCLUSIONS` 同理，这是**人工判定的对照表**而非榜单事实，故放代码常量。
 */
export const SCHOOL_ALIASES: Readonly<Record<string, string>> = {
  中国人民解放军国防科技大学: '国防科技大学',
  中国人民解放军陆军工程大学: '陆军工程大学',
  中国人民解放军网络空间部队信息工程大学: '信息工程大学',
  中国人民解放军海军大连舰艇学院: '海军大连舰艇学院',
  '东北大学（沈阳）': '东北大学',
  // ★ 第四轮官方名单用的**旧名** → 项目现行名（0814 土木工程 = A-）。
  //   教育部 2017 年公布的第四轮名单在 0814 学科节里用「解放军理工大学」，
  //   而 2025/2026 的三榜一律用「陆军工程大学」⇒ 同一所学校的改名实体。
  //   ⚠️ **方向约束（P0-24）**：本表的映射方向是「外部来源名 → 项目名单口径名」，
  //   只可用于「拿外部名字来查我们这边的档位/名次」这一方向；
  //   **绝不可**反向用于「由名单生成阶段一名单」——否则库里会显示旧名「解放军理工大学」。
  解放军理工大学: '陆军工程大学'
}

/** 把接口校名映射到名单口径（未命中别名则原样返回） */
export function applySchoolAlias(name: string): string {
  return SCHOOL_ALIASES[name] ?? name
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
 * 实测响应（080703，n=276）：`{code:0, msg:null, data:{rankings:[{univCode, univNameCn,
 * univUp, univLogo, province, city, univTags, ranking:"1", grade:"A+", score:70.6,
 * indGrades:{...}}]}}`
 * 注意 `ranking` 是**字符串**（"1"），`grade` 才是评级 —— 落盘后叫 `tier`（沿用数据文件既有命名）。
 * `score` / `grade` 缺失按 null 处理（不参与入选判定，缺失不该阻断整轮同步）。
 *
 * ⚠️ **`schoolCount` 不是 `rankings.length`**：数据文件里 0810 的
 * `bcmr.schoolCount = 280` 而接口只返 276 条；BCSR 差距更大（`schoolCount = 196`
 * 而接口只返 99 条）。`schoolCount` 是榜单**参评总数**，`rankings` 只是接口**返回的子集**
 * （接口对名次较后的条目做了截断）。本函数**只负责 rankings，不产出也不覆写 schoolCount**，
 * 避免用 `rankings.length` 把参评总数悄悄改小 —— 那会让「本专业一共多少所学校参评」
 * 这个事实逐年漂移。
 */
export function normalizeBcmr(raw: unknown): NormalizedBcmr[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new RankingApiError('shape', '[rankingSync] BCMR 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'BCMR data.rankings')
  const out: NormalizedBcmr[] = []
  data.rankings.forEach((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    const score = o.score
    const grade = o.grade
    out.push({
      rank: pickNumber(o, 'ranking', i, 'BCMR'),
      school: applySchoolAlias(pickString(o, 'univNameCn', i, 'BCMR')),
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
 *
 * 实测响应（0810，n=99）：`{code:0, data:{rankings:[{univCode, univNameCn, univUp,
 * univLogo, inbound, univLikeCount, liked, ranking:1, rankPctTop:"前3%",
 * rankPctTopNum:0.03, score:1423, doctoralDegree:0, focusSubj:0,
 * contrastRanking:{2017:2,...}}]}}`
 *
 * ⚠️ 与 BCMR / GRAS 的两处实测差异：
 *  1. **`ranking` 是数字**（BCMR 是字符串 "1"、GRAS 是区间串 "51-75"）——
 *     三榜的 ranking 类型各不相同，归一化层统一收成 `number`。
 *  2. **`ranking` 存在并列**（实测 0810 有16 个重复名次，如 58/58、67/67、91/91）。
 *     所以排序不能用 ranking 值定序，必须用列表下标（见 computePhase1 注释）。
 *
 * BCSR 不发评级（无 `grade`），故只收两个字段。
 */
export function normalizeBcsr(raw: unknown): NormalizedBcsr[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new RankingApiError('shape', '[rankingSync] BCSR 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'BCSR data.rankings')
  return data.rankings.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    return {
      rank: pickNumber(o, 'ranking', i, 'BCSR'),
      school: applySchoolAlias(pickString(o, 'univNameCn', i, 'BCSR'))
    }
  })
}

/** GRAS 归一化后的条目：**世界名次原样保留**（区间制字符串），不含内地序 */
export interface NormalizedGras {
  /** 世界名次原值：纯排名时是 "12"，区间制时是 "51-75" / "101-150" */
  world: string
  school: string
  /** 地区/国家，如 "中国" / "新加坡"；**内地序派生只认region === '中国'** */
  region: string | null
  province: string | null
}

/**
 * 世界名次的数值下界："51-75" → 51。
 *
 * ⚠️ **本函数只是 GRAS 榜的通用工具，不是内地序派生的一部分。**
 *软科 GRAS 的 `ranking` 有两种形态：前 50 名是纯排名（"12"），之后是区间
 * （"51-75" / "101-150"）。取下界是唯一能把两种形态放进同一个标量轴的做法，
 * 因此它用于「按世界名次排序 / 比较」这类场景。
 *
 * ★ 它**不参与**默认的内地序派生。内地序（`deriveChinaMainlandOrder` 的`'mainland'`
 * 口径）只依赖「`region === '中国'` 条目在原序中的位置」，与 `world` 的数值无关 ——
 * 所以内地序永远不会出现 `301` / `401` 这种量级（内地院校总数本身只有百条量级）。
 * 早期版本曾让默认口径返回 `worldRankStart(e.world)`，那会把世界排名冒充成内地序，
 * 导致 0810 报出 `gras 序数最大值 301` ——**该值只可能是世界排名，是口径错误的直接暴露**。
 */
export function worldRankStart(world: string): number {
  const n = Number(String(world).split('-')[0])
  return Number.isFinite(n) ? n : Number.NaN
}

/**
 * GRAS（世界一流学科排名）归一化。
 *
 * 实测响应（AS0206，n=400）：
 *   `{ranking:"1", univCode, univNameCn, univUp, univUpEn, univLogo, inbound,
 *     univLikeCount, liked, region:"中国", regionRanking:"", score:275.3,
 *     indData:{...}, isVocational:false}`
 *
 * ⚠️ **`ranking` 是区间制字符串，不总是纯数字**：实测前 50 名是 "1".."50"，
 * 之后变成 "51-75"、"76-100"、"101-150"……（0810 的 400 条里 350 条是区间形式）。
 * 所以这里**不做数字强转**，原样保留字符串；需要标量时用 `worldRankStart()`取下界。
 * （上一版实现把 `ranking` 当纯数字强转，实测在第 51 条就抛错 —— 已修正。）
 */
export function normalizeGras(raw: unknown): NormalizedGras[] {
  const root = (raw ?? {}) as Record<string, unknown>
  const data = root.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') {
    throw new RankingApiError('shape', '[rankingSync] GRAS 响应缺少 data 字段')
  }
  assertArray(data.rankings, 'GRAS data.rankings')
  return data.rankings.map((item, i) => {
    const o = (item ?? {}) as Record<string, unknown>
    const world = o.ranking
    if (typeof world !== 'string' || world.trim() === '') {
      throw new Error(`[rankingSync] GRAS 第 ${i + 1} 条的 ranking 缺失（实际 ${JSON.stringify(world)}）`)
    }
    // 必须是「纯排名」或「区间」两种形态之一，其他形态一律报错（不静默取错值）
    if (!/^\d+(-\d+)?$/.test(world.trim())) {
      throw new Error(`[rankingSync] GRAS 第 ${i + 1} 条的 ranking 既非排名也非区间（实际 ${JSON.stringify(world)}）`)
    }
    const region = o.region
    const province = o.province
    return {
      world: world.trim(),
      school: pickString(o, 'univNameCn', i, 'GRAS'),
      region: typeof region === 'string' && region.trim() !== '' ? region.trim() : null,
      province: typeof province === 'string' && province.trim() !== '' ? province.trim() : null
    }
  })
}

/** 派生出的中国内地序条目（与数据文件 `gras.chinaMainlandOrder[]` 同构） */
export interface ChinaMainlandOrderEntry {
  /** 中国内地累计序号（1 起）。区间并列的世界名次会**共享**同一序号，故可能出现 `17,17,17` */
  order: number
  /**
   * 该条目的**原始世界排名**，**类型是字符串**（实测 `"1"` / `"51-75"`），不是数字。
   * ⚠️ 不得强转成 number —— 会丢掉区间制的上界（"101-150" → 101 是信息丢失）。
   */
  world: string
  school: string
  province: string | null
}

/** 内地序派生口径 */
export type GrasOrderMode =
  /**
   * `order = 中国内地累计序号` —— **默认口径，语义正确且可跨年份复现**。
   *
   * 规则：按接口 `rankings` 原序（= 世界排名升序）遍历 → 仅保留 `region === '中国'`
   * 的条目 → `order` 取「world 名次严格更优的中国条目数 + 1」。
   *
   * **并列共享序号**：GRAS 的 `ranking` 在 50 名之后是区间制（"51-75"），
   * 同一区间内的院校 `world` 完全相同 → 累计序号相同。
   * 实测 0812 的 44 条里就有三段并列：`17,17,…`（7 条 / world="51-75"）、
   * `24,24,…`（8 条 / world="76-100"）、`32,32,…`（13 条 / world="101-150"）。
   * 这正是数据文件里`order` 的真实形态。
   */
  | 'mainland'
  /**
   * `order = 世界名次的数值下界`（`worldRankStart`）—— **仅供调试对照，不得作为默认**。
   *
   * ⚠️ 保留它只是为了在dry-run 里与旧口径做A/B 对比，**它不是一条可实现的规则**：
   * 它把「世界排名」直接冒充成「内地序号」，量级完全错误
   * （实测报出 `gras 序数最大值 301` / `401`，而内地院校总数只有百条量级）。
   * 任何时候都不得用它落盘。
   */
  | 'world'

/**
 * ★ GRAS **中国内地序派生**（纯函数，不联网）。
 *
 * 派生步骤：按接口 `rankings` 原序（= 世界排名升序）遍历 → 仅保留 `region === '中国'`
 * → 计算 `order` → 输出。`world` 一律保留接口原始 `ranking` **字符串**。
 *
 * ── `order` 与 `world` 的关系（读这段再改代码）────────────────────────────
 * - `order` = **中国内地累计序号**（1 起，并列共享同一序号）
 * - `world` = 该条目的**原始世界排名**，**字符串**类型，可能是纯排名也可能是区间
 *
 * 两者是**不同维度**的量：`order` 只数「中国条目」，`world` 数的是全球所有院校。
 * 所以 `world` 必然稀疏于 `order`（0810 实测 world 为 1,2,3,4,6,7,10,13,20,25…）。
 *
 * ⚠️ **0810 的 `order` 数值恰等于 `world`，这是巧合，不是规则。**
 * 0810（AS0206）的存储 15 条里，两组数值完全相同（1/1, 2/2, 3/3, 4/4, 6/6, 7/7,
 * 10/10, 13/13, 20/20, 25/25, 26/26, 27/27, 28/28, 29/29, 30/30）。
 * 但这只是该学科该年份的具体巧合：一旦换成 0812，两者立刻完全不同
 * （`world` 是 `"2"/"4"/"8"/"11"/"12"/"17"`）。
 * **下一个读代码的人请勿据 0810 反推「order 就是世界排名」。**
 *
 * ── 为什么默认必须是 `'mainland'` ────────────────────────────────────────
 * `'mainland'` 是**语义正确、可跨年份复现**的口径：`order` 只依赖接口原序与 `region` 过滤，
 * 与具体年份榜单里境外院校的排布无关。`'world'` 口径则把世界排名冒充为内地序，
 * 一旦某学科某年份有境外院校插在内地院校之间（如 0812），集合就会错位。
 *
 * ⚠️ 早期版本曾以「只有 `'world'` 能让四个专业 202 所名单零差集」为由把 `'world'` 设为默认。
 * **这个论据不成立**：GRAS 那一腿在候选集里只用于 `by` 标注与 cutoff 划线，
 * 而 2026 年的截断恰好让两种口径落在同一区间 —— 换年份必然漂移。
 * 名单恰好零差集是数据巧合，不能作为口径正确性的证据。
 */
export function deriveChinaMainlandOrder(
  entries: readonly NormalizedGras[],
  mode: GrasOrderMode = 'mainland'
): ChinaMainlandOrderEntry[] {
  const cn = entries.filter((e) => e.region === '中国')
  const startOf = cn.map((e) => worldRankStart(e.world))
  return cn.map((e, i) => ({
    // 'mainland'：中国条目里的「世界名次严格更优」累计序号（并列共享序号）
    // 'world'   ：仅调试用，把世界排名下界冒充为 order（量级错误，禁止落盘）
    order: mode === 'world' ? startOf[i] : 1 + cn.filter((_, j) => startOf[j] < startOf[i]).length,
    world: e.world, // ★ 原样保留接口字符串，不强转
    school: applySchoolAlias(e.school),
    province: e.province
  }))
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
 *  - 0810 这 6 所（2026-10-19 用户拍板「拒绝，维持 51 所规模」）：**全部只命中 GRAS
 *    一条腿**，BCMR / BCSR 均未达 cutoff=35。它们是在 GRAS 口径从过拟合的 `world`
 *    改回语义正确的 `mainland`（内地序）后多出来的——口径修正使 0810 的 GRAS 腿
 *    从「世界前 35」放宽为「内地前 35」，线放宽即浮现这 6 所。
 *    与 0812 那 6 所**完全同构**：单腿入选、本科专业未上榜，不适合作为「专业择校」参考。
 *  - 0812 这 6 所：**全部只命中 GRAS 一条腿**，BCMR / BCSR 均无记录。
 *    南方科技大学 gras=24；北京工业大学 / 福州大学 / 广州大学 / 香港中文大学（深圳）/ 郑州大学 gras=32。
 *    剔除理由：单腿入选，学科强但本科专业未上榜，不适合作为「专业择校」参考。
 *  - 0839 中央财经大学：BCSR rank=28 ≤ 33 命中，**无 BCMR 记录**。
 *    剔除理由：与信息安全专业无学科关联，仅靠 BCSR 一条腿入选。
 *
 * ⚠️ 口径提示：0810 里 **香港中文大学（深圳）是保留的**（gras=25，`by:['gras']`），
 * 与 0812 里同一所学校被剔除**并不矛盾**——两专业的 cutoff 与 GRAS 学科（AS0206/AS0210）
 * 都不同，剔除是逐专业的人工决策，不存在跨专业统一的「GRAS 单腿即剔除」规则。
 */
export const EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  '0810': [
    '南方科技大学',
    '同济大学',
    '中南大学',
    '暨南大学',
    '上海科技大学',
    '郑州大学'
  ],
  '0812': [
    '南方科技大学',
    '北京工业大学',
    '福州大学',
    '广州大学',
    '香港中文大学（深圳）',
    '郑州大学'
  ],
  '0839': ['中央财经大学'],
  /**
   * 0811 控制科学与工程（2026-10-31 新增专业）：
   * 剔除非「本科专业/一级学科双榜」同构的单腿入选，与 0810 / 0812 的剔除口径完全一致 ——
   * **只命中 GRAS 一条腿**（BCMR 专业榜与 BCSR 学科榜均无记录）：
   *   北京大学 gras=20、复旦大学 gras=33。
   * 理由：单腿入选，国际化口径强但国内本科专业榜与一级学科榜都没有，
   * 不适合作为「按专业择校」的参考（同 0810 / 0812 的六所）。
   * 剔除后 0811 名单为 51 所（cutoff=39）。
   */
  '0811': ['北京大学', '复旦大学'],
  /**
   * 0802 机械工程（2026-11-01 阶段二首批新增 · 人工剔除名单）：
   * 剔除非「机械工程学科实力」与榜位不匹配的院校 —— 与 0810 / 0812 / 0811 的既有实践一致，
   * 均为**人工判断的剔除名单**，不引入任何自动剔除规则（不按第四轮评级、不按腿数、不按榜源）。
   *   · 北京邮电大学：BCMR#24(B+) 单腿（BCSR 0802 与 GRAS AS0201 均无记录），
   *     通信强而机械弱，唯一支撑是本科专业榜。
   *   · 北京大学：GRAS 内地#19 单腿（BCSR / BCMR 均无记录），第四轮无机械工程学位点。
   * 剔除后名次线 N=29，实到 50 所。
   */
  '0802': [
    // · 北京邮电大学 —— 第四轮机械工程 = C+（弱档）；通信强而机械弱，唯一支撑是本科专业榜 ⇒ 人工剔除
    '北京邮电大学',
    // · 北京大学 —— 第四轮无机械工程学位点（不在官方名单中）；两个国内榜都没有它 ⇒ 人工剔除
    '北京大学'
  ],
  /**
   * 0814 土木工程（2026-11-01 阶段二首批新增 · 人工剔除名单）：
   * 剔除非「土木工程学科实力」与榜位不匹配的院校 —— 与 0810 / 0812 / 0811 的既有实践一致，
   * 均为**人工判断的剔除名单**，不引入任何自动剔除规则（不按第四轮评级、不按腿数、不按榜源）。
   *   · 电子科技大学：GRAS 内地#33 单腿（BCSR / BCMR 均无记录），第四轮无土木工程学位点。
   * 剔除后名次线 N=39，实到 50 所。
   * ⚠️ 陆军工程大学**不写进本表** —— 它命中军队院校口径（`MILITARY_PATTERN` 命中「陆军」）
   *   ⇒ 自动 `inRotation: false`，**保留在库**；且第四轮土木工程 = A-，是真实的土木强校。
   */
  '0814': [
    // · 电子科技大学 —— 第四轮无土木工程学位点（不在官方名单中）；两个国内榜都没有它 ⇒ 人工剔除
    '电子科技大学'
  ]
}

/**
 * ★ V6 40 人上限的名单回缩剔除（与 `EXCLUSIONS` 严格分离）。
 *
 * `EXCLUSIONS` 是历史上逐专业人工判定的「学科实力不匹配」名单，其精确内容受
 * `ranking-sync.test.ts` / `qa-v4-phase2-disciplines.test.ts` 黄金断言保护，**不得改写**。
 * V6 收口把 9 库入选名单按三级顺位回缩到 ≤40，由此跌出的院校记在本表，
 * 使 `computePhase1(RAW) == selection.phase1.schools` 的黄金不变量继续成立。
 *
 * 0812 的 4 所是 `program101.schools`（33 所国家名单，不删）在 `computePhase1` 里
 * 无条件追加进来的零三榜名次成员；其余 8 个专业的回缩结果已由三榜原始 list 的
 * 自洽重构表达，无需在此追加。
 */
export const V6_CAP_EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  '0812': ['国防科技大学', '华东师范大学', '中国科学院大学', '中国人民大学']
}

/** 用户 2026-12-23 拍板：每个专业的入选/院校库上限统一压到 35 所，排名主要看软科学科排名 */
export const V6_CAP35_PER_DISCIPLINE = 35

/** 第四轮学科评估档位次序（仅用于无 BCSR/GRAS 时的第三级顺位兜底） */
const FOURTH_ROUND_LEVEL_ORDER: Readonly<Record<string, number>> = {
  'A+': 1,
  A: 2,
  'A-': 3,
  'B+': 4,
  B: 5,
  'B-': 6,
  'C+': 7,
  C: 8,
  'C-': 9
}

/**
 * ★ 人工纳入清单（INCLUSIONS）—— 与 `EXCLUSIONS` 对称的**强制并入**覆盖清单。
 *
 * ── 为什么需要（2026-11-01 · 1401 集成电路科学与工程）────────────────────────
 *   软科把「东南大学」的集成电路/微电子实力算在「电子科学与技术」（0812，第四轮获评 A 档）
 *   口径下，而 1401 链路只认软科本科专业码 080704「微电子科学与工程」，
 *   ⇒ raw-1401-080704.json 的原始三榜**不含东南大学**。
 *   但需求方明确要求把东南大学并入 1401（其 IC 为国内第一梯队，依托电子科学 A 档），
 *   ⇒ 用本清单做**人工 override 强制并入**，保证重跑 `derive → build-skeletons →
 *   assemble → merge` 链路时不会把它丢掉。
 *
 * ── 与 EXCLUSIONS 的对偶关系 ────────────────────────────────────────────────
 *   `EXCLUSIONS`：`名单 = 候选 − EXCLUSIONS[code]`（剔除）
 *   `INCLUSIONS`：`名单 = (候选 − EXCLUSIONS[code]) ∪ INCLUSIONS[code]`（强制并入）
 *   两者都是**人工判定清单**，真值都在本文件（代码常量铁律 + git diff 可见），
 *   不引入任何自动推断规则。
 *
 * ── 形态约束（与 `InclusionEntry` 同构）────────────────────────────────────────
 *   `school`：校名（经 `normalizeSchoolName` 归一化后比对，去重/校验用）；
 *   `tier`：档位**由 override 显式给定**（该校无 BCMR/BCSR/GRAS 名次数据可派生档位）；
 *   `by`：入选依据（语义标注，无真实名次时仍标注为靠 override 并入的腿，如 `['bcmr']`）；
 *   `bcmr / bcsr / gras`：名次，override 院校多为 `null`（原始榜单无该记录）。
 *   ⚠️ 非法校名（归一化为空）或非法档位会在 `computePhase1` 内**抛错**，而不是静默放过。
 */
export const INCLUSIONS: Readonly<Record<string, readonly InclusionEntry[]>> = {
  '1401': [
    {
      school: '东南大学',
      tier: 'standard',
      by: [],
      bcmr: null,
      bcsr: null,
      gras: null
    }
  ]
}

/** 某专业的纳入清单（直接返回原数组，不做归一化——归一化在 computePhase1 内做） */
function inclusionListFor(code: string): readonly InclusionEntry[] {
  return INCLUSIONS[code] ?? []
}

/** 某专业的剔除集合（归一化后的小写集合，便于O(1) 查表） */
function exclusionSetFor(code: string): Set<string> {
  const raw = [...(EXCLUSIONS[code] ?? []), ...(V6_CAP_EXCLUSIONS[code] ?? [])]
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
  /**
   * ★ V4.32：B+ 门槛**豁免**声明（来自专业目录 `public/disciplines.json` 的
   *   `bPlusExempt` 字段）。
   *
   *   门槛规则：「有 BCMR2026 评级者须 ≥ B+（B 及以下不收）」。
   *   某些专业因**榜单评级分布本身**（非产品取舍）无法满足该门槛，例如：
   *     1401 集成电路科学与工程 —— BCMR 全榜 67 所里评级 ≥B+ 的恰为 40 所，
   *     rank>40 的全是 B 档；若严格执行门槛只能收录 40 所。
   *   ⇒ 这类专业在目录里**显式声明豁免**并写明理由（`bPlusExemptReason`），
   *     门槛对它不生效 —— 但**必须显式声明**，不能靠「碰巧结果相同」隐式成立。
   *
   * ⚠️ 豁免只豁免**门槛**，不豁免名次线（cutoff）本身。
   */
  bPlusExempt?: boolean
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
  selection?: {
    phase1Cutoff?: number
    /** 用户 2026-12-23 拍板的入选上限（35）；缺省表示不设上限（合成测试夹具） */
    phase1Cap?: number
  }
  /**
   * ★ 35 人上限 + 软科优先口径的第四轮学科评估档位辅助表（校名 → A+/A/A-/B+/B/B-/C+/C/C-）。
   *   仅用于「无 BCSR 且无 GRAS」院校的第三级顺位兜底，不改变候选集合与五态档位派生。
   */
  fourthRoundLevels?: Record<string, string> | null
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
  /** 第四轮学科评估档位次序（越小越强），用于无 BCSR/GRAS 时的第三级兜底 */
  levelIdx: number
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
  // ★ B+ 门槛豁免（来自专业目录的显式声明，见 SyncDisciplineInput.bPlusExempt）
  const bPlusExempt = discipline.bPlusExempt === true

  // ── GRAS 字段名漂移护栏（V4.32 · 多专业扩展）──
  // ★ 为什么抛错而不是容错：`gras` 的数组字段名是**契约**（`chinaMainlandOrder`），
  //   而证据库里曾一度写成 `list`（`scripts/merge-new-disciplines.mjs` 造成）——
  //   由于 `computePhase1` 只读 `chinaMainlandOrder`，那个错名会让 GRAS 整条腿
  //   **静默丢失**：0811 曾因此复算只得 46 所（实为 51 所），5 所仅靠 GRAS 腿入选的
  //   院校凭空消失、档位回落为「未入选」。
  //   静默容错会把「生成器 bug」固化成「合法契约」、掩盖真因 ⇒ 这里选择**抛错**，
  //   并在信息里直接给出正确字段名与根因文件名，让问题在第一时间暴露。
  // ⚠️ 0839 / 0816 本就没有 GRAS 数据（gras 对象里没有该数组字段）⇒ 不受影响。
  const grasObj = discipline.gras as { list?: unknown } | null | undefined
  if (grasObj && typeof grasObj === 'object' && 'list' in grasObj) {
    throw new Error(
      `[rankingSync] ${code} 的 gras 字段名漂移：检测到 'list'，` +
        `正确字段名是 'chinaMainlandOrder'` +
        `（根因：scripts/merge-new-disciplines.mjs 曾写成 list，导致 GRAS 整条腿被静默丢弃）`
    )
  }

  // ── 建索引：归一化校名 → 该校在各榜的名次 / 评级 / 原始下标 ──
  const acc = new Map<string, Acc>()
  const unmatched: string[] = []
  const levelOrder = new Map<string, number>()
  for (const [name, level] of Object.entries(discipline.fourthRoundLevels ?? {})) {
    const k = normalizeSchoolName(name).toLowerCase()
    const idx = FOURTH_ROUND_LEVEL_ORDER[level] ?? 99
    if (k !== '') levelOrder.set(k, idx)
  }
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
        ,
        levelIdx: levelOrder.get(key) ?? Number.POSITIVE_INFINITY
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
    const key = normalizeSchoolName(e.school).toLowerCase()
    const hit101 = p101Keys.has(key)
    // ── 规则 1 的 B+ 门槛（V4.32 补实现）────────────────────────────
    //   成文口径（`public/disciplines.json` 的 rankingPolicy.selection）：
    //     「有 BCMR2026 评级者须 ≥ B+（B 及以下不收），**无评级者保留**」
    //
    //   ⚠️ 这条规则此前**从未在代码里实现** —— 候选判定只看名次、不看评级。
    //     6 个既有专业之所以合规，是因为它们的 cutoff 恰好落在 ≥B+ 区间内
    //     （**侥幸成立**）；1401 的 cutoff=50 越过了 B+ 边界（rank 41 起是 B），
    //     于是 10 所 B 级院校违规入选。
    //
    //   判定要区分两条腿：
    //     · **BCMR 腿**：有评级但低于 B+ ⇒ 该腿**不构成入选依据**
    //       （但它仍可凭 BCSR / GRAS 腿入选，只是拿不到 BCMR 评级）
    //     · **无评级**（bcmrGrade 为 null）⇒ 按成文口径**保留**该腿
    //     · **101 计划成员** ⇒ **无条件收录**（成文口径明文「无条件收录」，
    //       只对 program101.appliesTo 内的专业生效）⇒ 豁免 B+ 门槛
    const bcmrGrade = typeof e.bcmrGrade === 'string' ? e.bcmrGrade.trim() : ''
    const hasBcmrGrade = bcmrGrade !== ''
    // ★ 「无评级者保留」：判定必须是「**有评级且低于 B+ 才剔**」，
    //   不能是「评级不在允许集合就剔」（后者会误剔无评级者）。
    // ★ 目录显式豁免（bPlusExempt）时门槛不生效 —— 豁免须在专业目录里声明
    //   并写明理由，不靠「碰巧结果相同」隐式成立。
    const bcmrGradeOk = !hasBcmrGrade || bPlusExempt || BCMR_MIN_GRADES.has(bcmrGrade)
    const hitBcmr = e.bcmr !== null && e.bcmr <= cutoff && (bcmrGradeOk || hit101)
    const hitBcsr = e.bcsr !== null && e.bcsr <= cutoff
    const hitGras = e.gras !== null && e.gras <= cutoff
    if (hitBcmr || hitBcsr || hitGras || hit101) candidates.push(e)
  }

  // ── 规则 3：剔除 ──
  const excluded = exclusionSetFor(code)
  const kept = candidates.filter((e) => !excluded.has(normalizeSchoolName(e.school).toLowerCase()))

  // ── 排序（软科优先 + 三级顺位兜底）+ 规则 4：档位派生 ──
  // 用户 2026-12-23 拍板：排名主要看软科学科排名（BCSR），每专业压缩到 35 所。
  //   主键 = BCSR 原始下标（有名次者永远排在无名次者之前）；
  //   无 BCSR 者依次看 GRAS 中国内地序 → 第四轮学科评估档位 → 校名 localeCompare；
  //   1401 无 BCSR / GRAS，沿用 BCMR 软科本科专业榜名次为主键。
  kept.sort((a, b) => {
    if (code === '1401') {
      return (
        a.bcmrIdx - b.bcmrIdx ||
        a.levelIdx - b.levelIdx ||
        a.school.localeCompare(b.school, 'zh-Hans-CN')
      )
    }
    return (
      a.bcsrIdx - b.bcsrIdx ||
      a.grasIdx - b.grasIdx ||
      a.levelIdx - b.levelIdx ||
      a.school.localeCompare(b.school, 'zh-Hans-CN')
    )
  })

  const keptMapped = kept.map((e) => {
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

  // ── 规则 3.5：人工纳入清单（INCLUSIONS，与 EXCLUSIONS 对称）────────────────
  //   override 院校无真实名次数据 ⇒ 档位/by/ranks 全部由 INCLUSIONS 显式给定，
  //   不进入上面的排序/派生逻辑；去重按归一化校名，避免与候选或彼此重复计入。
  const includedMapped: Phase1School[] = []
  for (const inc of inclusionListFor(code)) {
    const key = normalizeSchoolName(inc.school).toLowerCase()
    if (key === '') {
      throw new Error(`[rankingSync] ${code} INCLUSIONS 含无法归一化的校名：${inc.school}`)
    }
    if (!SYNC_TIERS.has(inc.tier)) {
      throw new Error(`[rankingSync] ${code} INCLUSIONS 的 ${inc.school} 档位非法：${inc.tier}`)
    }
    if (
      keptMapped.some((s) => normalizeSchoolName(s.school).toLowerCase() === key) ||
      includedMapped.some((s) => normalizeSchoolName(s.school).toLowerCase() === key)
    ) {
      continue
    }
    includedMapped.push({
      school: inc.school,
      by: Array.isArray(inc.by) ? inc.by : [],
      gras: inc.gras ?? null,
      bcmr: inc.bcmr ?? null,
      bcsr: inc.bcsr ?? null,
      tier: inc.tier
    })
  }

  // ── 35 人上限（由证据库 selection.phase1Cap 声明；为 INCLUSIONS 人工纳入院校预留名额）──
  const cap = discipline.selection?.phase1Cap
  const capped =
    typeof cap === 'number' && Number.isFinite(cap)
      ? keptMapped.slice(0, Math.max(0, cap - includedMapped.length))
      : keptMapped
  return [...capped, ...includedMapped]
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
