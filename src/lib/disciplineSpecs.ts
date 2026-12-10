/**
 * 专业清单的**单一配置源** —— 「一个专业一份配置」的真身。
 *
 * ── 为什么要有这个文件（本轮实测的病根）────────────────────────────────────
 *   阶段二开工前，「专业清单」分散在 **8 处**常量里：
 *     ① `scripts/fetch-new-disciplines.mjs` 的 `SPECS`
 *     ② `scripts/derive-new-disciplines.mjs` 的 `FILES`
 *     ③ `scripts/build-new-library-skeletons.mjs` 的 `SPECS`
 *     ④ `scripts/assemble-new-libraries.mjs` 的 `META` + `ID_MAP` + `CODES`
 *     ⑤ `scripts/merge-new-disciplines.mjs` 的 `SPEC` + `CODES`
 *     ⑥ `src/lib/rankingSync.ts` 的 `RANKING_ENDPOINTS` + `EXCLUSIONS`
 *     ⑦ `public/disciplines.json`（目录）
 *     ⑧ `scripts/verify-subject-codes.mjs` 的码表
 *   每加一个专业要改 8 个文件 —— 这正是「同一个码位上错三次」的根因之一。
 *
 * ⚠️ **但「新增第 9 处配置」只会让病更重** ⇒ 本文件的定位是**收敛**，不是叠加：
 *   · 端点 URL、名次线、证据文件名 ⇒ 全部改由本文件派生；
 *   · `EXCLUSIONS` 的**真值仍在 `src/lib/rankingSync.ts`**（代码常量铁律 + git diff 可见），
 *     本文件只放一份**镜像** + 一条防漂移断言（`exclusionsMirrorMatches`）；
 *   · **人工撰写的中文文案**（scope / fieldDirections / notes 等）**留在各自脚本内**
 *     —— 那是「内容」，不是「配置」，且不该被运行时依赖打包。
 *
 * ── 硬约束 ──────────────────────────────────────────────────────────────────
 *   本文件是**纯数据 + 纯函数**，**零 node / DOM / React / Electron 依赖** ——
 *   `src/lib/rankingSync.ts` 的硬约束是「禁止 import 任何 DOM / React / Electron / node 模块」
 *   （它必须能在浏览器主进程 / 渲染进程 / vitest 三处直接跑）。
 *   `.mjs` 脚本侧则用既有的 esbuild `loadSyncModule()` 机制加载本文件。
 */

/** 软科接口基址（唯一允许请求的主机名，见 `rankingSync.ts` 的 `isAllowedRankingUrl`） */
export const RANKING_API_BASE = 'https://www.shanghairanking.cn/api/pub/v1'

/**
 * 一个专业在「清单」层面的一切**机器可判定**信息。
 *
 * ⚠️ 字段顺序即落盘顺序（与既有专业目录的排版风格一致），改动会让 `git diff` 更易读。
 */
export interface DisciplineSpec {
  /** 国标一级学科码（如 0802） */
  code: string
  /**
   * 本科专业码（软科专业口径码；★ 不是国标四位学科码）—— BCMR 用。
   * ⚠️ 真值在 `src/lib/rankingSync.ts` 的 `RANKING_ENDPOINTS`；本表只保留一份**镜像**，
   *    供脚本派生 raw 证据文件名（`raw-<code>-<majorCode>.json`）。
   */
  majorCode: string
  /**
   * 阶段二「五段链路」产物的元信息。
   *
   * `null` = 该专业是**手工维护的既有四专业**（0810 / 0812 / 0839 / 0816），
   * 它们没有 raw / phase1 / 骨架产物，名单由历史人工流程落盘。
   */
  chain: {
    /** 名次线 N（「达到 ≥50 所所需的最小名次线」；受榜单本身限制的专业取可达到的最大规模） */
    cutoff: number
    /** 人工剔除名单的**镜像**（真值在 `rankingSync.EXCLUSIONS`，此处仅供自检比对） */
    exclusions: readonly string[]
    /** 人工纳入清单的**镜像**（真值在 `rankingSync.INCLUSIONS`，此处仅供自检比对） */
    inclusions: readonly string[]
  } | null
}

/**
 * 全部专业的清单 —— **顺序即目录 `order`**（0810 → … → 0814）。
 *
 * ⚠️ 端点表（`RANKING_ENDPOINTS`）的**真值在 `src/lib/rankingSync.ts`**（该文件必须零 import，
 *   才有资格在浏览器主进程 / 渲染进程 / vitest 三处直接跑 ⇒ 它不能反过来 import 本文件）。
 *   ⇒ 本文件**只管链路元信息**（名次线 / 证据文件名 / EXCLUSIONS 镜像），不重复存端点字段。
 * ⚠️ `tests/ranking-sync.test.ts` 断言 `RANKING_ENDPOINTS.map(e => e.code)` 与目录的已启用专业码
 *   **逐项相等（含顺序）** ⇒ 本表的顺序必须与 `public/disciplines.json` 的 `order` 严格一致。
 */
export const DISCIPLINE_SPECS: readonly DisciplineSpec[] = [
  {
    code: '0810',
    majorCode: '080703',
    chain: null
  },
  {
    code: '0812',
    majorCode: '080901',
    chain: null
  },
  {
    code: '0839',
    majorCode: '080904K',
    chain: null
  },
  {
    code: '0816',
    majorCode: '081201',
    chain: null
  },
  {
    code: '0808',
    majorCode: '080601',
    chain: { cutoff: 46, exclusions: [], inclusions: [] }
  },
  {
    code: '0811',
    majorCode: '080801',
    chain: { cutoff: 39, exclusions: ['北京大学', '复旦大学'], inclusions: [] }
  },
  {
    code: '1401',
    majorCode: '080704',
    chain: { cutoff: 80, exclusions: [], inclusions: ['东南大学'] }
  },
  {
    code: '0802',
    majorCode: '080201',
    chain: { cutoff: 29, exclusions: ['北京邮电大学', '北京大学'], inclusions: [] }
  },
  {
    code: '0814',
    majorCode: '081001',
    chain: { cutoff: 39, exclusions: ['电子科技大学'], inclusions: [] }
  }
]

/** 按专业码取清单条目 */
export function disciplineSpec(code: string): DisciplineSpec | undefined {
  return DISCIPLINE_SPECS.find((s) => s.code === code)
}

/** 走「五段链路」生成的专业（既有四专业为手工维护，不在其中） */
export function chainDisciplineSpecs(): readonly DisciplineSpec[] {
  return DISCIPLINE_SPECS.filter((s) => s.chain !== null)
}

/** 走「五段链路」生成的专业码 */
export function chainDisciplineCodes(): readonly string[] {
  return chainDisciplineSpecs().map((s) => s.code)
}

/** raw 证据文件名（相对 `docs/evidence/`） */
export function rawFileFor(spec: DisciplineSpec): string {
  return `raw-${spec.code}-${spec.majorCode}.json`
}

/** phase1 派生结果文件名（相对 `docs/evidence/`） */
export function phase1FileFor(spec: DisciplineSpec): string {
  if (!spec.chain) throw new Error(`[disciplineSpecs] ${spec.code} 不是链路专业，无 phase1 产物`)
  return `phase1-${spec.code}-n${spec.chain.cutoff}.json`
}

/** 骨架文件名（相对 `docs/evidence/`） */
export function skeletonFileFor(spec: DisciplineSpec): string {
  return `skeleton-${spec.code}.json`
}

/* ────────────────────────────── 端点派生 ────────────────────────────── */

/**
 * 端点条目（`src/lib/rankingSync.ts` 的 `RankingEndpoint`）。
 *
 * ⚠️ 三榜的学科码**分属三套口径**，混用即报错，这是最容易踩的坑：
 * | 榜 | 参数名 | 学科码口径 |
 * |---|---|---|
 * | BCMR | `majorCode` | 软科**本科专业码**（080703 / 080901 / 080904K / 081201 / 080201 / 081001 …） |
 * | BCSR | `subj_code` | **国标一级学科码**（0810 / 0812 / 0839 / 0816 / 0808 / 0811 / 0802 / 0814） |
 * | GRAS | `subj_code` | 软科 **AS 学科码**（AS0206 / AS0210 / AS0205 / AS0201 / AS0211） |
 */

/**
 * 由清单派生端点条目。
 *
 * ⚠️ BCSR 必须同时给 `target_yr` **和** `yr` 两个年份参数，且 `yr` 是**对比基准年**
 *   （不是榜单年）：实测 `target_yr=2025&yr=2025` 与 `yr=2023` 返回内容完全相同（n=99），
 *   真正决定榜单版本的是 `target_yr`。漏掉 `yr` 会得到「无效的版本号：0」。
 */

/** 全部专业的端点（顺序 = 清单顺序 = 目录 order） */

/* ─────────────────────── EXCLUSIONS 镜像的防漂移断言 ─────────────────────── */

/**
 * 比对 `disciplineSpecs.ts` 的**镜像**与 `rankingSync.EXCLUSIONS` 的**真值**。
 *
 * ⚠️ 真值在 `rankingSync.ts`（代码常量铁律 + git diff 可见）；
 *   本文件只放镜像 ⇒ 必须有一条断言防漂移，否则镜像会悄悄过期。
 *
 * @param actual `rankingSync.EXCLUSIONS`（由调用方传入，避免与 `rankingSync` 形成循环 import）
 * @returns 空数组 = 一致；非空 = 不一致项的说明
 */
export function exclusionsMirrorMatches(actual: Readonly<Record<string, readonly string[]>>): string[] {
  const problems: string[] = []
  for (const spec of DISCIPLINE_SPECS) {
    if (!spec.chain || spec.chain.exclusions.length === 0) continue
    const mirror = spec.chain.exclusions
    const truth = actual[spec.code] ?? []
    const same = mirror.length === truth.length && mirror.every((n, i) => n === truth[i])
    if (!same) {
      problems.push(
        `${spec.code}：disciplineSpecs 镜像 [${mirror.join('、')}] ≠ rankingSync.EXCLUSIONS [${truth.join('、')}]`
      )
    }
  }
  return problems
}

/**
 * 比对 `disciplineSpecs.ts` 的**镜像**与 `rankingSync.INCLUSIONS` 的**真值**。
 *
 * 与 `exclusionsMirrorMatches` 完全对称 —— 真值在 `rankingSync.ts`，
 * 本文件只放**镜像** + 一条防漂移断言。
 *
 * @param actual `rankingSync.INCLUSIONS`（由调用方传入，避免与 `rankingSync` 形成循环 import）
 * @returns 空数组 = 一致；非空 = 不一致项的说明
 */
export function inclusionsMirrorMatches(
  actual: Readonly<Record<string, readonly { school: string }[]>>
): string[] {
  const problems: string[] = []
  for (const spec of DISCIPLINE_SPECS) {
    if (!spec.chain || spec.chain.inclusions.length === 0) continue
    const mirror = spec.chain.inclusions
    const truth = (actual[spec.code] ?? []).map((e) => e.school)
    const same = mirror.length === truth.length && mirror.every((n, i) => n === truth[i])
    if (!same) {
      problems.push(
        `${spec.code}：disciplineSpecs 镜像 [${mirror.join('、')}] ≠ rankingSync.INCLUSIONS [${truth.join('、')}]`
      )
    }
  }
  return problems
}
