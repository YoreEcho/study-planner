# 阶段二首批 · 增量系统设计与任务分解（0802 机械工程 + 0814 土木工程）

> 架构师：高见远（Gao）　｜　日期：2026-11-01
> 仓库：`D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\study-planner`
> 上游依据：`docs/phase2-首批-增量需求.md`（**v1.3**）＋ `docs/system_design.md`（**v1.0**）＋ `docs/多专业扩展需求定义-20261101.md`（**v3**）
> 代码基线：`study-planner` 4.5.3（提交 `8705fcb`）
> 本文是**增量设计**（不是需求定义，也不是对 `system_design.md` 的重写）。

> ⚠️ **本文的实测纪律**：
> 本文的每一个数字**均由我在 2026-11-01 用仓库内既有代码独立复算得出**，复算脚本见
> `.vtmp/probe/*.mjs`（一次性探针，不入库）。
> 凡未复算的，一律列入 **§10「待明确事项」**，**不在正文里当结论写**。
> ⚠️ **探针脚本已删除**（`.vtmp/probe/` 是一次性目录，不入库）；本文的数字均可由 §8 各任务的完成判据复现。

---

## 📌 版本与生效信息

| 项 | 值 |
|---|---|
| **文档版本** | **v1.1**（v1.0 + 配置源裁定 + P0-4b 归一实测 + 链接白名单实测） |
| **生效时间** | **2026-11-01** |
| **适用代码基线** | `8705fcb`（本设计**未修改任何源码**；工作树的既有改动来自并发 agent） |
| **上游 PRD** | `docs/phase2-首批-增量需求.md` **v1.3**（2026-11-01，含 R1~R6 裁定与 P0-21~P0-25） |
| **产出位置** | `docs/phase2-首批-增量设计.md`（本文，1690 行）＋ `docs/phase2-首批-增量设计.mermaid`（5 张图，**mermaid@11 `parse()` 5/5 通过**） |

### 接手者必读（不读会做错的三件事）

1. **本轮一切「专业清单」配置分散在 5 个脚本的 6 处常量里** —— 本轮的首要改造点就是把
   「专业清单」抽成**单一配置源**（§2.6）。这不是洁癖：本轮三方在同一码位上错了三次，
   根因正是「人抄数字、机器不校验」＋「配置分散」。
2. **PRD 已从 v1.0 翻到 v1.3，三处裁定实质变化** —— 本设计已按 v1.3 重算并全部实测复核：
   ① **EXCLUSIONS 从 2 条变 3 条**（0802 剔 2 所：北京邮电大学 + 北京大学；0814 剔 1 所：电子科技大学），
      **且 0802 的名次线 N 由 28 改为 29**（剔 2 所后 N=28 只剩 49 所 < 50）；
   ② **EXCLUSIONS 的性质是「人工判断名单」，不是「GRAS 单腿即剔」**（v1.2 实测证伪了旧判据）——
      注释**不得**写成任何自动规则；
   ③ 新增 **P0-21（location 多数值口径）/ P0-22（跨库身份字段逐字一致，key 必须用 id）/
      P0-23（证据文件回退双键）/ P0-24（SCHOOL_ALIASES 一处真值两处消费 + 方向约束）/
      P0-25（merge → fetch-bcsr-percentiles → assemble 的依赖顺序）**。
   ⇒ 本设计 §2.1 / §3 / §8 全部按 v1.3 落地；**实现时以 v1.3 为准，不得用 v1.0 的数字**。
3. **`links` 会把别校的「学科专属链接」原样搬进新库** —— 实测（按 v1.3 名单）0802 命中 **8 所**、
   0814 命中 **13 所**（如「吉林大学→通信工程学院」）。PRD P0-9 / §4.10 要求「学科专属链接必须按新专业
   重新确认」⇒ **必须加链接过滤**，否则直接不通过（§2.4）。

---

# Part A · 系统设计

## 1. 增量设计总览

### 1.1 本轮要做的与不做的

| | 内容 |
|---|---|
| **做** | 0802 / 0814 两个新专业的**五段链路**跑通 + 目录登记 + 百分位补齐 + 回归护栏 |
| **不做** | EXCLUSIONS 重审、既有 4 专业的 tier 修复、阶段二第三批、`strengths` 人工撰写、既有 7 专业的任何数据改动 |

### 1.2 五段链路与本轮改造点一览

| 段 | 脚本 | 现状配置点 | 本轮改造 | 改造性质 |
|---|---|---|---|---|
| ① 抓证据 | `scripts/fetch-new-disciplines.mjs` | `SPECS`（L34） | 加 0802/0814 两条 + **码表从单一配置源读** | 配置收敛 |
| ② 派生 | `scripts/derive-new-disciplines.mjs` | `FILES`（L33） | 加 2 条 + **cutoff sweep 从配置源取起止区间** | 配置收敛 |
| ③ 骨架 | `scripts/build-new-library-skeletons.mjs` | `SPECS`（L20）+ **身份池硬编码 4 库**（L28） | 加 2 条 + **身份池改为配置源** + **新增链接过滤** | ★ 行为改造 |
| ④ 合成 | `scripts/assemble-new-libraries.mjs` | `META`（L71）+ `ID_MAP`（L43）+ `CODES`（L686） | 加 2 条 META + ID_MAP 加 9 条 + **从配置源取** | 配置收敛 |
| ⑤ 合并 | `scripts/merge-new-disciplines.mjs` | `SPEC`（L59）+ `CODES`（L241） | 加 2 条 + **从配置源取** | 配置收敛 |
| ⑥ 目录 | `public/disciplines.json` | 手工编辑 | 加 2 条目 + `rankingPolicy.selection` 追加 | 数据 |
| ⑦ 百分位 | `docs/evidence/bcsr-percentiles.json` | 由 `fetch-bcsr-percentiles.mjs` 生成 | 补 0802/0814 两节 | 数据 |
| ⑧ 端点 | `src/lib/rankingSync.ts` | `RANKING_ENDPOINTS`（L130）+ `EXCLUSIONS`（L669）+ `SCHOOL_ALIASES`（L334） | 加 2 端点 + **EXCLUSIONS 加 2 条（实为 3 所）** + **别名去重（P0-24）** | ★ 行为改造 |

### 1.3 三榜齐备 ⇒ 本轮特有边界

与 1401（单榜）**完全不同**的三个边界（这是本轮设计最省事的地方）：

| 边界 | 0802 | 0814 | 依据（我实测） |
|---|---|---|---|
| `scaleLimited` 退化分支 | **不触发** | **不触发** | N=29/39 时 50 所 ≥ 50（§3.1 实测） |
| `bPlusExempt` | **不设置** | **不设置** | 名单内 BCMR 评级 < B+ 的 = **0 所**（§3.2 实测） |
| 101 计划 | 不适用 | 不适用 | `program101.appliesTo = ['0812']` |
| `grasSubjectAvailable` | `true` | `true` | GRAS **精确对应**（AS0201 / AS0211） |
| `GRAS_NEAREST_NEIGHBOR` | **不新增** | **不新增** | 仅 `grasSubjectAvailable === false` 时才加 |

⇒ **本轮不产生任何「退化分支」「豁免」「最近邻」类的新代码路径**，全部复用既有机制。
这是本轮风险低于上一轮的根本原因。

---

## 2. 六个核心改造点（详细）

### 2.1 改造点①：EXCLUSIONS —— 唯一必须改「规则实现」的地方

**位置**：`src/lib/rankingSync.ts` L669 `EXCLUSIONS` 常量（**代码常量，不是数据字段** —— 既有铁律）。

> ⚠️ **PRD v1.3 的 R4 裁定逐字要求（注释与实现都必须照此写）**：
> ```
> 【EXCLUSIONS 的性质】
> EXCLUSIONS 是**人工剔除名单**（代码常量 `src/lib/rankingSync.ts` 的
> `EXCLUSIONS[code]: readonly string[]`），表示「经人工判断，不应进入这个专业库」的院校。
>
> 它**不是**函数、**不是**过滤器、**不含**任何自动判定逻辑。
> 本轮**只新增条目**，**不引入**下列任何一条规则：
>   ✗ 「按第四轮学科评估档位自动剔除」（C/C-/不在名单 ⇒ 剔）
>   ✗ 「按腿数自动剔除」（单腿 ⇒ 剔）
>   ✗ 「按榜源自动剔除」（GRAS 腿 ⇒ 剔）
> ```
> ⇒ **注释里绝对不能出现「只命中 GRAS 一条腿 ⇒ 剔」这类规则化表述**
> （v1.0 PRD 的旧写法已被 v1.2 实测证伪，我下面 §2.1.2 给出证伪依据）。

#### 2.1.1 目标代码（**3 条 / 3 所**）

```ts
export const EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  // …既有 0810 / 0812 / 0839 / 0811 一条不改、不重审…
  /**
   * 0802 机械工程（2026-11-01 阶段二首批新增 · 人工剔除名单）：
   *
   * · 北京邮电大学 —— 仅 BCMR（BCSR 0802 / GRAS AS0201 均无记录），
   *   BCMR #24（B+）；第四轮机械工程 = C+（弱档）；通信强而机械弱，
   *   两个「学科维度」榜（BCSR 一级学科榜 / GRAS 世界学科榜）都不认它是机械工程的强项。
   *   同为 C+ 的江南大学（BCMR#25 + BCSR#110 + GRAS#45，三榜交叉印证）保留 ⇒ 同一标准、处理一致。
   * · 北京大学 —— 仅 GRAS（BCSR 0802 / BCMR 080201 均无记录），GRAS 内地 #19（世界名次 "50"）；
   *   第四轮**无机械工程学位点**（不在官方名单中）；两个国内榜都没有它。
   *
   * 剔除后 0802 名单为 50 所（名次线 N=29）。
   * ⚠️ 本条是**人工判断名单**，不含任何自动规则（PRD v1.3 R4 逐字裁定）。
   */
  '0802': ['北京邮电大学', '北京大学'],
  /**
   * 0814 土木工程（2026-11-01 阶段二首批新增 · 人工剔除名单）：
   *
   * · 电子科技大学 —— 仅 GRAS（BCSR 0814 / BCMR 081001 均无记录），GRAS 内地 #33（世界名次 "76-100"）；
   *   第四轮**无土木工程学位点**（不在官方名单中）；两个国内榜都没有它。
   *
   * 剔除后 0814 名单为 50 所（名次线 N=39）。
   * ⚠️ 陆军工程大学**不写进本表** —— 它命中 R1（军队院校口径）：
   *   `assemble` 的 `MILITARY_PATTERN` 会命中「陆军」⇒ 自动 `inRotation: false`，**保留在库**。
   *   实测其榜分布为 BCSR #35 + GRAS 内地 #96（两榜），第四轮土木工程 = A- ⇒ 真实的土木强校。
   * ⚠️ 本条是**人工判断名单**，不含任何自动规则（PRD v1.3 R4 逐字裁定）。
   */
  '0814': ['电子科技大学']
}
```

#### 2.1.2 我实测复核的三所院校原始腿（与 PM 裁定一致）

| 专业 | 院校 | BCMR | BCSR | GRAS | 第四轮 | 判定 |
|---|---|---|---|---|---|---|
| 0802 | **北京邮电大学** | **#24（B+）** | **无记录** | **无记录** | **C+** | ✅ 剔除（人工判断） |
| 0802 | **北京大学** | **无记录** | **无记录** | 内地 **#19**（world "50"） | **不在名单** | ✅ 剔除（人工判断） |
| 0814 | **电子科技大学** | **无记录** | **无记录** | 内地 **#33**（world "76-100"） | **不在名单** | ✅ 剔除（人工判断） |

**对照（不剔，PM §3.6 逐条给理由）**：

| 院校 | 专业 | 腿 | 不剔理由 |
|---|---|---|---|
| 江南大学 | 0802 | bcmr#25 + bcsr#110 + gras#45（三榜） | 与北邮同为 C+，但**三榜交叉印证** ⇒ 保留 |
| 南方科技大学 | 0802 | BCMR #32(B+) + GRAS #17（两榜） | 两榜支撑；第四轮机械工程 = **B+**（非弱档） |
| 中山大学 | 0802 | BCMR #42(B+) + GRAS #23（两榜） | 两榜支撑 |
| 陆军工程大学 | 0814 | BCSR #35 + GRAS #96（两榜） | 两榜 + 第四轮 **A-**；且是军队院校 ⇒ 走 **R1** 口径（`inRotation: false`）而非剔除 |
| 山东大学 | 0814 | BCSR #10 + GRAS #24（两榜） | 两榜支撑 |

> ⚠️ **⚠️ 为什么旧判据（「GRAS 单腿即剔」）被推翻 —— 我实测的证伪数据**：
> PRD v1.3 §3.1 用**全量三榜**重查既有 15 条 EXCLUSIONS，得到：
> **8 条三腿 + 7 条两腿、单腿 0 条** ⇒ 「单腿即剔」在既有实践中**根本不存在**。
> 且若把该规则套用到既有专业 ⇒ 0810 少 24 所、0816 少 28 所、0839 少 35 所
> ⇒ **合计 87 所院校被静默剔除** ⇒ 直接破坏回归红线。
> **⇒ 本轮实现必须严格按「人工判断名单」写，不得引入任何自动规则。**

#### 2.1.3 ★ 连带后果：0802 的名次线 N 由 28 改为 29（我实测）

```
0802（剔 2 所后）：
  N=28 → 49 所  ❌（< 50 所口径）
  N=29 → 50 所  ✅ ← 最小名次线
0814（剔 1 所后）：
  N=38 → 48 所  ❌
  N=39 → 50 所  ✅ ← 最小名次线
```

⇒ **`phase1-0802-n29.json`**（不是 n28），
`scope.selection` 与 `note` 里的名次线也必须是 **29**。

> ⚠️ **执行顺序（硬要求，与 PRD §3.5 一致）**：
> `computePhase1` 的顺序是「规则 2 候选 → **规则 3 剔除** → 规则 4 档位派生」，
> 而 `derive-new-disciplines.mjs` 的 cutoff sweep **直接调用 `computePhase1`**。
> ⇒ **EXCLUSIONS 必须在跑 sweep 之前写入 `rankingSync.ts`。**
>
> 我实测了「顺序反了会怎样」（0802，剔 2 所）：
> ```
> N=29：未剔 52 所 / 剔后 50 所
> 最小 N：剔前 29、剔后 29（不变量成立）
> ```
> ⇒ **N 不会错，但 `phase1-*.json` 的 schools 条数会错（52 而非 50）**，
> 且 `build-new-library-skeletons` 与 `assemble` 会把多出的院校一路带进最终库。
> **⇒ 这不是「结果稳健」，是「静默多两所」。必须先写 EXCLUSIONS。**

### 2.2 改造点②：`public/disciplines.json` 新增条目的完整字段清单

**新增两条（`order` = 8 / 9，紧随既有 1~7）**：

| 字段 | 0802 | 0814 | 说明 / 校验依据 |
|---|---|---|---|
| `code` | `"0802"` | `"0814"` | 一级学科码（国标） |
| `name` | `"机械工程"` | `"土木工程"` | 与 BCSR 一级学科名逐字一致（`verify-subject-codes` 注册表名） |
| `majorName` | `"机械工程"` | `"土木工程"` | 与 BCMR 本科专业名逐字一致（沿用 0810/0812/0811 对齐惯例） |
| `majorCode` | `"080201"` | `"081001"` | ⚠️ **0814 的本科专业码是 `081001`，不是 `0814`** —— 本轮最易写错处 |
| `category` | `"工学"` | `"工学"` | 与既有 7 个一致 |
| `library` | `"universities-0802.json"` | `"universities-0814.json"` | **文件须真实存在**（漏了 → `readSeedLibrary` 返回 null → 切过去是空库） |
| `grasSubject` | `"机械工程"` | `"土木工程"` | ★ **必须逐字正确** —— `deriveIntro` 用它拼 GRAS 段（写错则 intro 出现「GRAS2026 中国内地第 N」缺学科名） |
| `grasSubjectAvailable` | `true` | `true` | ⇒ 设置页「排名口径」**不显示** `grasNotice` |
| `order` | **`8`** | **`9`** | 必须递增且不重复 |
| `enabled` | `true` | `true` | |
| `isDefault` | `false` | `false` | 默认仍是 0810 |
| `ruankeSource` | **`"bcsr"`** | **`"bcsr"`** | ★ **必须显式声明，不许缺省**（需求 v3 §5.3.3） |
| `bPlusExempt` | **不设置** | **不设置** | 实测门槛影响 = 0（§3.2） |
| `bPlusExemptReason` | **不设置** | **不设置** | 同上 |
| `note` | 见 §2.2.1 | 见 §2.2.1 | 须含三榜齐备 + 名次线 + 实到所数 + 剔除数 |

**顶层 `rankingPolicy` 的两处追加**（PRD §1.6）：

| 位置 | 追加内容 |
|---|---|
| `rankingPolicy.selection` | 末尾追加：**「第三批（2026-11-01 阶段二首批）0802 机械工程 = 29（50 所）、0814 土木工程 = 39（50 所），均为达到 ≥50 所所需的最小名次线；两专业均为三榜齐备（BCMR2026 / BCSR2025 / GRAS2026，精确对应）；人工剔除 3 所（0802 北京邮电大学、北京大学；0814 电子科技大学）—— EXCLUSIONS 是人工判断名单，不含任何自动规则。」** |
| `rankingPolicy.tier` | **不改**（5 档文案已签字，新专业不得新增档位类型） |
| `rankingPolicy.statement` | **不改**（已是三榜口径） |
| `uiCopy` | **不改**（`missingGras` 只在 `grasSubjectAvailable === false` 时用） |

> ⚠️ **`rankingPolicy.tier` 与 `TIER_FALLBACK_TEXT` 的双向一致性**：
> `tests/qa/qa-v4-multi-discipline-library.test.ts:249` 有逐字断言
> 「`TIER_FALLBACK_TEXT[t] === disciplines.json.rankingPolicy.tier[t]`」。
> ⇒ 本轮**两个都不得改**；若有人只改一侧，测试立刻变红。

#### 2.2.1 `note` 文案（须逐字体现四要素）

- **0802**：
  > `2026-11-01 新增。**三榜齐备（精确对应）**：BCMR2026「080201 机械工程」（71 所）、BCSR2025「0802 机械工程」（115 所）、GRAS2026「AS0201 机械工程」（中国内地 91 所）。名次线 N=29（按「达到 ≥50 所所需的最小名次线」实测定档），实到 50 所；**人工剔除 2 所**（北京邮电大学、北京大学）。BCSR 是唯一「够长够密」的那条腿，决定名单上限；BCMR 决定档位质量；GRAS 决定补位宽度。`
- **0814**：
  > `2026-11-01 新增。**三榜齐备（精确对应）**：BCMR2026「081001 土木工程」（273 所）、BCSR2025「0814 土木工程」（83 所）、GRAS2026「AS0211 土木工程」（中国内地 125 所）。名次线 N=39（按「达到 ≥50 所所需的最小名次线」实测定档），实到 50 所；**人工剔除 1 所**（电子科技大学）。` + 追加 `★ 该专业 47/50 为三腿齐备，名单质量显著优于 0802（26/50）。`

### 2.3 改造点③：`RANKING_ENDPOINTS` 新增两条端点

**位置**：`src/lib/rankingSync.ts` L130。

```ts
{
  // 0802 机械工程。BCMR 用本科专业码 080201「机械工程」（71 所）；
  // BCSR 用**国标一级学科码 0802**（机械工程，115 条）；
  // GRAS 有**精确对应**学科 AS0201「机械工程」（世界榜 400 条 / 中国内地 91 所）→ 三榜齐备。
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
  // 0814 土木工程。BCMR 用本科专业码 081001「土木工程」（273 所）—— ⚠️ **不是 0814**；
  // BCSR 用**国标一级学科码 0814**（土木工程，83 条）；
  // GRAS 有**精确对应**学科 AS0211「土木工程」（世界榜 / 中国内地 125 所）→ 三榜齐备。
  code: '0814',
  majorName: '土木工程',
  majorCode: '081001',
  bcmrUrl: `${API_BASE}/bcmr/rank?year={year}&majorCode=081001`,
  bcsrUrl: `${API_BASE}/bcsr/rank?target_yr={year}&yr={baselineYear}&subj_code=0814`,
  bcsrSubjCode: '0814',
  grasUrl: `${API_BASE}/gras/rank?year={year}&subj_code=AS0211`,
  grasSubjectCode: 'AS0211'
}
```

> ⚠️ **`RANKING_ENDPOINTS` 与目录的强绑定**：
> `tests/ranking-sync.test.ts:566` 与 `:1291` 有两条硬断言：
> ```ts
> expect(RANKING_ENDPOINTS.map((e) => e.code)).toEqual(enabledDisciplineCodes())
> ```
> ⇒ **`RANKING_ENDPOINTS` 必须与 `disciplines.json` 的已启用专业清单**逐项相等**（顺序也相等）。
> ⇒ 加了目录条目却忘了加端点（或反之），**测试立刻红** —— 这是好事，
> 但意味着「目录」与「端点」必须**同一次提交**落地（§5 的 T04 把两者绑在一起）。

> ⚠️ **`RANKING_ENDPOINTS` 是年度同步链的入口**：
> `scripts/sync-rankings.mjs:226` 与 `electron/rankingSync.ts` 都遍历它。
> ⇒ 本轮加了 0802/0814 端点后，**用户点「同步排名」会真的去抓这两个专业的三榜**。
> 这要求 `EXCLUSIONS['0802'/'0814']` 已就位（否则同步链会把被剔院校写回来），
> 也要求两专业的 `bcsrSubjCode` / `grasSubjectCode` **必须正确**（取错码会静默抓到别的学科）。
> ⇒ **端点与 EXCLUSIONS 必须同批落地**（§5 的 T01）。

### 2.4 改造点④：链接过滤 —— 本轮新增的**唯一行为改造**

**问题（我实测）**：`build-new-library-skeletons.mjs` 从身份池复制 `links` 时是**原样复制**：

```js
links: src.links     // ← 整个数组搬过去
```

⇒ 身份池里带「学科专属链接」的院校，会把**别校别专业的学院链接**搬进新库：

| 专业 | 命中「学科专属链接」的院校（实测，按 v1.3 的 N=29 / N=39 名单） |
|---|---|
、东北大学←0812「计算机科学与工程学院」、北京工业大学←0839「网络空间安全学院」、中国矿业大学←0839「计算机科学与技术学院/人工智能学院」、河海大学←0810「信息科学与工程学院」、重庆大学←0810「微电子与通信工程学院」、西北工业大学←0810「电子信息学院」、西南交通大学←0810「地球科学与环境工程学院」 |
| 0814 | **13 所**：重庆大学、西南交通大学、河海大学、北京工业大学、深圳大学、长安大学←0816「地质工程与测绘学院」、中国矿业大学、北京建筑大学←0816「测绘与城市空间信息学院」、中国矿业大学（北京）←0816、吉林大学、兰州交通大学←0816「测绘与地理信息学院」、东北大学、华东交通大学←0816「交通运输工程学院」 |

⇒ **PRD P0-9 明文要求「零条链接是从同校其它专业库顺带复制的学科专属链接」** ⇒ 不加过滤即不通过。

**设计：按「校级链接白名单」过滤，而不是按「黑名单」**

黑名单（列已知坏 label）**不可维护** —— 新增一个学院链接就漏网。
白名单（只保留明确是校级语义的 label）**可判定**：

```js
/** 校级链接白名单：这些 label 描述的是「学校」而非「某个学院/学科」 */
const SCHOOL_LEVEL_LINK_LABELS = new Set([
  // —— 7 种主校级链接 ——
  '学校官网', '研究生招生网', '研究生院', '学校章程', '英文官网', '本科招生网', '招生信息网',
  // —— ★ 3 种校级 VI 系统链接（易漏，务必保留）——
  '视觉识别系统（VI）', '视觉形象识别系统', '形象识别'
])
```

> ⚠️ **白名单是 10 种，不是 7 种** —— 我实测既有七库共 **60 种 label**：
> 校级的 **10 种**（上表），其余 **50 种全是学院/系/学部级**（如「通信工程学院」「计算机学院（软件学院）」）。
> ⇒ **若只列 7 种，VI 链接会被误判为「学科专属」而丢弃**
> （0810 的**北京邮电大学**「视觉识别系统（VI）」、**北京科技大学**「视觉形象识别系统」会丢）。
>
> ⭐ **等价判法（更抗新增，可写断言）**：不枚举白名单，而是排除含下级单位语义的 label：
> ```js
> const isSchoolLevelLink = (label) =>
>   !/(学院|学系|系$|学部|研究所|实验室)/.test(label)
> ```
> ⇒ 我实测：这样得到的集合 = 上面的 10 种（**零差异**）⇒ 两种判法等价。
> ⇒ **建议用白名单**（更直观），但**必须配一条断言**：「白名单每一条都必须在既有七库中真实出现过」
> ⇒ 这样新增校级链接类型时，断言会提醒补白名单。

**我实测的白名单覆盖率**（7 库全量 344 条目）：

| 指标 | 数值 |
|---|---|
| 7 库中 links 非空的条目 | 318 条 |
| 其中 label 命中白名单 | **学校官网 316 / 研究生招生网 120 / 研究生院 41 / 本科招生网 1 / 招生信息网 1 / 英文官网 2 / 学校章程 3 / VI 类 7** |
| 不命中白名单的 label（= 学科专属） | 学院/系/学部级共 **56 个 label**，如「通信工程学院」「计算机学院（软件学院）」「地球科学与测绘工程学院」等 |

**过滤后的效果（实测）**：

| 专业 | 有校级链接 | 空 links（需人工补） | 学科专属链接残留 |
|---|---|---|---|
| 0802 | **39 所** | 11 所 | **0** ✅ |
| 0814 | **42 所** | 8 所 | **0** ✅ |

> （4 库池口径。若按 §10-1 的方案 A（池不动）落地，这两个数就是最终值。
> 若改用七库池，则「有校级链接」数不变、「空 links」数不变 —— 因为七库池新增的那 9 所
> 在池里本来就没有任何链接。）

> ⚠️ **⚠️ 与既有 7 库的关系 —— 这是本轮最需要拍板的一处取舍**：
> 既有 7 库**本身就带这些学科专属链接**（实测：0810 有 10 所、0812 有 11 所、0839 有 15 所、
> 0816 有 23 所、0808 有 9 所、0811 有 8 所、1401 有 7 所）。
> ⇒ 若把过滤加进**共用代码路径**，重跑会改动既有 7 库的 `links` ⇒ **违反「既有 7 专业零变化」红线**。
>
> **⇒ 设计决策：过滤只作用于「本轮新增的两个专业」。**
> 实现方式：在骨架层按专业码分支（`LINK_FILTER_CODES = new Set(['0802','0814'])`），
> 既有 7 专业走原样复制路径 ⇒ **既有库产物逐字节不变**。
> 详见 §5 的 T02 与「回归红线」一节。

**其余链接（无校级链接的 10 + 8 所）怎么办？**

- **不得编造**（项目硬纪律：内容只写可核查事实）。
- 处理：留 `links: []`（**必须是数组，不能是 null** —— `UniversityHeroCard` 直接读 `.length`，
  null 会抛 TypeError，这就是历史上的缺陷 E），
  并在 `notes` 里写明「校级链接待人工核实补录」。
- **⚠️ 但 PRD P0-9 要求「两库 `links` null 计数 = 0」** —— `[]` 不是 null，**字面满足**。
  不过 P0-9 同时要求「每条链接的 `url` 主机名属该校官方域名」——
  对 `[]` 而言是**空真**，字面满足。
  ⇒ **P0-9 的字面门槛可以过**；但「每所院校都有官网链接」不是 P0-9 的要求。
  **此点列入 §10-4 待明确**（是否要求补全 18 所的官网链接）。

### 2.5 改造点⑤：身份池 —— 4 库 vs 7 库，两个数字都对

**这是我实测发现的、本轮最重要的口径分歧。**

`build-new-library-skeletons.mjs` L28 **硬编码 4 库**身份池：

```js
for (const f of ['universities-0810.json', 'universities-0812.json',
                 'universities-0839.json', 'universities-0816.json']) {
```

**我实测的三种口径**（按最终 50 所名单）：

| 口径 | 0802 需新建 | 0814 需新建 | 合计 |
|---|---|---|---|
| **脚本现状（4 库池）** | **10 所** | **8 所** | **18 所** |
| **七库池（PM 的「执行口径」）** | 4 所 | 5 所 | **9 所** |
| 差异（4 池多出来的） | 浙江工业大学、华北电力大学、江南大学、南方科技大学、燕山大学、江苏大学（6 所） | 广西大学、福州大学、河北工业大学（3 所） | **9 所** |

**关键实测结论**：这 9 所差异院校**在七库池里确实存在**（0808/0811/1401 库里有），
但它们在那些库里的 `enName` / `location` **全是 null**：

| 院校 | 来源库 | id | enName | location | links |
|---|---|---|---|---|---|
| 浙江工业大学 | 0811 | `zjut` | **null** | **null** | 0 |
| 华北电力大学 | 0808 | `ncepu` | **null** | **null** | 0 |
| 江南大学 | 0811 | `jiangnan` | **null** | **null** | 0 |
| 南方科技大学 | 0811 | `sustech` | **null** | **null** | 0 |
| 燕山大学 | 0808 | `ysu` | **null** | **null** | 0 |
| 江苏大学 | 0811 | `ujs` | **null** | **null** | 0 |
| 广西大学 | 0808 | `gxu` | **null** | **null** | 0 |
| 福州大学 | 0808 | `fzu` | **null** | **null** | 0 |
| 河北工业大学 | 0808 | `hebut` | **null** | **null** | 0 |

⇒ **两个数字都对，但含义不同**：
- 「19 所」＝**人工核实总量**（10 所全新 + 9 所补齐字段），与池口径**无关**；
- 「19 所池无（4 库池）/ 10 所池无（7 库池）」＝**在脚本看来该院校有没有现成记录**。
⇒ **无论选哪个口径，这 19 所院校的 `enName` / `location` 都必须人工核实**（无官方来源就留 null）。
**⇒ 真正的人工工作量在两种口径下相同（19 所院校的字段）。**

**我的实测（回归风险）——这是选池的关键判据**：

我把池从 4 库扩到 7 库（含自身）后重跑骨架 + 合成：

```
=== GIT DIFF after 7-pool ===
 docs/evidence/skeleton-0808.json | 195 ++++++++++++++++-----
 docs/evidence/skeleton-0811.json | 163 +++++++++++++++-----
 docs/evidence/skeleton-1401.json |  51 +++++++--
```

⇒ **骨架层会变**（因为 0808/0811/1401 开始能引用彼此的院校）。
但 **最终 `public/universities-*.json` 未变**（`git diff --stat` 里没有它们）
⇒ 因为这些新增引用携带的 `enName`/`location` 本来就是 null，落到产物里没有差异。

我另外做了一个**排除自身**的版本（`POOL_FILES.filter(x => x !== 当前专业)`）：

| 专业 | 4 池 vs 7 池（排除自身）的骨架差异 |
|---|---|
| 0808 | 4 所：华北电力大学、福州大学、青岛大学、燕山大学（`id: null → 有值`，identity 从 null 变对象） |
| 0811 | 4 所：华北电力大学、青岛大学、南方科技大学、燕山大学 |
| 1401 | 2 所：南方科技大学、福州大学 |

⇒ **仍然会改动既有 3 专业的骨架文件**（虽然最终产物不变）。
**骨架文件是 `docs/evidence/` 下的证据产物**，改动它们会让「既有 7 专业零变化」这条红线
在 `git diff --stat` 上不干净。

**⇒ 设计决策（三选一，§10-1 需主理人拍板）：**

| 方案 | 做法 | 既有 3 专业骨架 | 最终产物 | 人工工作量 |
|---|---|---|---|---|
| **A（推荐）** | **身份池保持 4 库不动**（脚本现状），0802/0814 的身份字段**全部人工写** | 零变化 | 零变化 | **19 所院校的字段**（10 全新 + 9 补齐） |
| B | 池扩到 7 库（排除自身），重跑既有 3 专业骨架 | **变**（4/4/2 所） | 不变 | 同 A |
| C | 池扩到 7 库，但只对新专业生效 | 零变化 | 零变化 | 同 A（19 所字段仍需人工） |

> **我推荐 A**：① 红线最干净（`git diff --stat` 只出现新文件）；
> ② **工作量与 B/C 完全相同**（那 19 所的字段无论池里有没有都得人工核实）；
> ③ 避免「同一院校在不同库有不同 id / 不同字段」的隐性分叉风险。
> **但 A 的代价**：0802/0814 的 `id` 需要全部人工给（`ID_MAP` 新增 10 条，§2.6）。
> **⇒ 无论 A/B/C，`ID_MAP` 都必须新增这 10 条**（现有 21 条里这 10 所一条都没有，我实测过）。

### 2.6 改造点⑥：「专业清单」是否抽成单一配置源 —— **裁定：本轮不抽，只加 8 处配置**

> ⚠️ **本节是 2026-11-01 12:00 的最终裁定**（工程师已并行开工，方案必须与其可并行）。
> 我在 §2.6.1 保留了完整的「抽」的可行性论证，**供下一轮直接复用**。

#### 2.6.1 裁定与三条依据

**裁定：本轮沿用现状 —— 在 5 个脚本的既有常量里各追加 0802/0814 两条（共 8 处），不抽配置源。**

| # | 依据 | 实测数据 |
|---|---|---|
| ① | **「加 8 处」的回归面可被证明为零** | 我实测 `node scripts/assemble-new-libraries.mjs --write` 重跑 0808/0811/1401 后，`git diff --stat -- public/` **为空** ⇒ 既有 3 个新专业的库文件**从脚本产物逐字节可重建** ⇒ 这条路的「零变化」是**可证**的 |
| ② | **抽配置的收益要到第三个专业才兑现** | 本轮只加 2 个 ⇒ 抽出后这 2 个也只省 8×2 = 16 处字面量；而收敛本身要动 5 个脚本的常量定义 ⇒ **diff 反而更大** |
| ③ | **风险不对称** | 本轮有 24 条 P0 要验 + 「既有 7 专业零变化」红线。配置源重构 = 架构整洁的收益；红线破裂 = 交付失败的代价 ⇒ **该等下一轮** |

**⇒ 工程师的实现口径**：
- 在每个脚本的既有常量里**追加** 0802/0814 两条（与既有 7 专业同款写法）；
- **不需要**把 `assemble` 的 `CODES` 拆成「新增两个 / 既有三个」两组分开跑 ——
  重跑后用 `git diff --stat -- public/` 证明既有三个零差异即可（依据①）；
- ⚠️ 前提：`META` 里 0808/0811/1401 的**文案与 `fieldDirections` 必须逐字保持原样**（一个标点都不许动），
  否则 diff 会出现；
- ⚠️ `revision` / `updatedAt` 也会进 diff ⇒ 重跑后若 diff 非空，**先查是不是 `META` 文案被动了**；
- 在提交摘要里**登记这条遗留**（下一轮处理）。

#### 2.6.2 「抽」的具体形态（供下一轮直接用，本轮不实施）

**⚠️ 抽法必须「收敛」而非「新增」** —— 现状专业清单分散在 **8 处**（我逐个 grep 确认）：

| # | 位置 | 记的是什么 | 含专业码字面量？ |
|---|---|---|---|
| 1 | `scripts/fetch-new-disciplines.mjs:34` `SPECS` | code/name/majorName/majorCode/3 个 URL/grasSubjectCode | **是**（`majorCode`） |
| 2 | `scripts/derive-new-disciplines.mjs:33` `FILES` | code → `raw-<code>-<majorCode>.json` | **是**（文件名带 majorCode） |
| 3 | `scripts/build-new-library-skeletons.mjs:20` `SPECS` | code/phase 文件名/majorName | **是**（phase 文件名） |
| 4 | `scripts/assemble-new-libraries.mjs:71` `META` | code/name/majorName/majorCode/bcsrPath/scope/fieldDirections/cdgdcSlug | **是**（`majorCode`） |
| 5 | `scripts/assemble-new-libraries.mjs:686` `CODES` | `['0808','0811','1401']` | 否 |
| 6 | `scripts/merge-new-disciplines.mjs:59` `SPEC` | code/rawFile/phase1File/skeletonFile/gras note/bcsrNote/bcmrNote | **是**（3 个文件名） |
| 7 | `scripts/merge-new-disciplines.mjs:241` `CODES` | `['0808','0811','1401']` | 否 |
| 8 | `src/lib/rankingSync.ts` `RANKING_ENDPOINTS` + `EXCLUSIONS` | code/majorCode/3 个 URL/grasSubjectCode + 剔除名单 | **是** |

⇒ **4 处含专业码字面量 ⇒ 换专业码要同时改 4 处，漏一处就静默读错文件（不报错）。**

**落点：`src/lib/disciplineSpecs.ts`（纯数据 + 纯函数，零 node / DOM 依赖）**

⚠️ **三条硬约束**（这是「抽」能成立的必要条件）：
1. **不能引入「新的真值源」** —— 新建第 9 处配置会让病根更糟 ⇒ 必须**收敛**：既有的一处成为源，其余引用它；
2. **不能破坏既有 7 专业的产物** ⇒ 收敛必须是**行为等价**的重构，且**逐字节可验证**（判据见依据①）；
3. **`.mjs` 脚本与 `.ts` 运行时代码的边界不能乱** ——
   `src/lib/rankingSync.ts` 有硬约束「**禁止 import 任何 DOM / React / Electron / node 模块**」
   （它必须能在浏览器主进程 / 渲染进程 / vitest 三处直接跑）
   ⇒ **不能让它 `import` 一个读 `fs` 的配置文件**
   ⇒ 但 `.mjs` 脚本可以用**既有的** esbuild `loadSyncModule()` 加载它
   （`fetch-new-disciplines.mjs` 已有这个先例 ⇒ 不是新技术点）。

**建议的模块形状**：
```ts
export interface DisciplineSpec {
  code: string
  name: string
  majorName: string
  majorCode: string
  bcsrSubjCode: string
  grasSubjectCode: string | null
  rawFile: string        // raw-<code>-<majorCode>.json
  phase1File: string     // phase1-<code>-n<N>.json
  skeletonFile: string   // skeleton-<code>.json
  cutoff: number
}
export const NEW_DISCIPLINE_SPECS: readonly DisciplineSpec[]
export const newDisciplineSpec(code: string): DisciplineSpec | undefined
export const newDisciplineCodes(): string[]
```

⚠️ **⚠️ 一处必须说清的例外：`EXCLUSIONS` 与 `SCHOOL_ALIASES` 的真值仍留在 `rankingSync.ts`**
- `EXCLUSIONS` 是**代码常量**（既有铁律：放 JSON 会被下一轮同步机械继承、丧失可审查性），
  且 `computePhase1` 直接读它 ⇒ **真值保留**，`disciplineSpecs.ts` 只放镜像 + 一条防漂移断言；
- `SCHOOL_ALIASES` 同理（`rankingSync.ts` L332 注释已写明「与 `EXCLUSIONS` 同理，
  这是**人工判定的对照表**而非榜单事实，故放代码常量」）⇒ **真值保留**，
  百分位脚本改为从 `rankingSync.ts` import（消除现有那份副本）。

**⚠️ 建议把「构建期文案」与「运行时必需字段」分开**：
`scope` / `fieldDirections` / `notes` 等人工文案**留在 `assemble-new-libraries.mjs` 的 `META`**，
不进 `disciplineSpecs.ts` ⇒ 避免把长中文文案打进运行时 bundle。

### 2.7 目录新增条目的完整字段清单（汇总）

见 §2.2（表格形式），此处给出**字段级 JSON 骨架**：

```jsonc
{
  "code": "0802",
  "name": "机械工程",
  "majorName": "机械工程",
  "majorCode": "080201",
  "category": "工学",
  "library": "universities-0802.json",
  "grasSubject": "机械工程",
  "grasSubjectAvailable": true,
  "order": 8,
  "enabled": true,
  "isDefault": false,
  "note": "…（见 §2.2.1）",
  "ruankeSource": "bcsr"
}
```

---

## 3. 规模与档位（我独立复算的结果，**按 PRD v1.3**）

> ⚠️ **本节的全部数字都是按 PRD v1.3 的 EXCLUSIONS（3 所）与 N（29 / 39）复算的。**
> 若沿用 v1.0 的 N=28 / 2 所剔除，**全部数字都会错**。

### 3.1 cutoff 选定 —— 「达到 ≥50 所所需的最小名次线」

**我实测的 sweep（真实 `computePhase1` + 真实 `summarizePhase1`，2026-11-01）**：

```
0802（N=27..31，剔 2 所后）：
  N=27 → 47   N=28 → 49   N=29 → 50 ✅ ← 最小 N
  N=30 → 51   N=31 → 52

0814（N=37..40，剔 1 所后）：
  N=37 → 47   N=38 → 48   N=39 → 50 ✅ ← 最小 N
  N=40 → 50
```

⇒ **N=29 / N=39 成立**（N−1 时只有 49 / 48 所 < 50）。与 PRD v1.3 §3.4 一致。
⇒ **`scaleLimited` 退化分支不触发**。

> ⚠️ **与 v1.0 PRD 的差异（务必注意）**：v1.0 定的 N=28 **是错的**（那是只剔 1 所时的答案）。
> v1.3 剔 2 所后 N 必须升到 29，否则只有 49 所 ⇒ 违反「≥50 所」口径。
> ⇒ **`phase1-0802-n29.json`**、`scope.selection` / `note` 里的名次线、`rankingPolicy.selection`
> **三处都必须是 29**。

> ⚠️ **`derive-new-disciplines.mjs` 的 sweep 区间不用改**：现有脚本扫 `n = 15..80`，
> 29 / 39 都在区间内 ⇒ **零改动**（省一处改动）。

### 3.2 档位分布（**精确等值**，非区间）

**我实测（真实 `computePhase1` + 真实 `summarizePhase1`，按 v1.3 名单）**：

| 专业 | core | standard | basic | program101 | extended | **total** |
|---|---|---|---|---|---|---|
| **0802** | **2** | **12** | **17** | **0** | **19** | **50** |
| **0814** | **10** | **35** | **2** | **0** | **3** | **50** |

> ⚠️ **这组数字与 PRD v1.3 §2.3 完全一致** ✅（v1.0 PRD 的「剔前」值 20 / 4 是**未剔除**时的，
> **本轮必须按「剔后」值断言**，否则会差一所 / 两所）。

**逐档评级明细（我实测）**：

| 专业 | core | standard | basic | extended |
|---|---|---|---|---|
| 0802 | A+ ×2 | A ×12 | B+ ×17 | **无 BCMR 记录** ×19 |
| 0814 | A+ ×10 | A ×35 | B+ ×2 | **无 BCMR 记录** ×3 |

**B+ 门槛影响 = 0（我实测）**：

| 专业 | 名单内 BCMR 评级 < B+ 的院校数 | 结论 |
|---|---|---|
| 0802 | **0** | 门槛影响 = 0 ⇒ **不设 `bPlusExempt`** |
| 0814 | **0** | 门槛影响 = 0 ⇒ **不设 `bPlusExempt`** |

⇒ **extended 档的 `bcmr` 全为 null**（实测 `extended 档但 BCMR 有记录的: 0`）
⇒ 目录 `basic` 文案「该评级可来自名次线外」与 `extended` 文案「名次线内无 BCMR 评级」**逐条成立** ✅
（`basic` 档里 0802 有 3 所、0814 有 2 所是 rank>N 的 B+，与「该评级可来自名次线外」完全一致）。

### 3.3 `by`（腿组合）—— 我实测（按 v1.3 名单）

⚠️ **口径提醒**：`by` 的语义是「**该榜有记录**」，**不是**「该榜在名次线内」
（见 `computePhase1` L1004-1008：`e.bcmr !== null ? ['bcmr'] : []`，与 cutoff 无关）。

| 专业 | bcmr+bcsr+gras | bcsr+gras | bcmr+bcsr | bcmr+gras | bcmr 单腿 |
|---|---|---|---|---|---|
| **0802** | **26** | **19** | **3** | **2** | **0** |
| **0814** | **47** | **3** | **0** | **0** | **0** |

⇒ **两个专业的名单里「只出现在一个榜」的院校 = 0 所**（我实测）
⇒ 与 PRD v1.3 §3.5 的「剔除后名单结构自洽」一致 ✅
（v1.0 PRD 时 0802 还有 1 所 BCMR 单腿 = 北京邮电大学，v1.3 把它剔了 ⇒ 归零）

### 3.4 第四轮学科评估覆盖 —— 我实测

| 专业 | 命中 | 未命中（`disciplineLevel = null`） |
|---|---|---|
| 0802 | **47 / 50** | 南方科技大学、中山大学、中国科学技术大学（3 所） |
| 0814 | **48 / 50** | 陆军工程大学、中山大学（2 所） |

> ⚠️ **★ 0814 的陆军工程大学是一个「机制问题」，不是数据问题**（PRD P0-24）：
> 教育部在 0814 土木工程官方名单里用的是**旧名「解放军理工大学」= A-**，
> 而项目里该校叫**「陆军工程大学」**。
> 我实测：`fourth-round-evaluations.json` 的 `disciplines["0814"].schools` 里
> **只有「解放军理工大学」这一个键，没有「陆军工程大学」键**；
> 而骨架脚本的 `normSchool()`（去「中国人民解放军」前缀 + 去括号）
> 对这两个名字的处理分别是 `解放军理工大学` / `陆军工程大学` ⇒ **匹配不上**。
> ⇒ **现状下 0814 的陆军工程大学 `disciplineLevel = null`，intro 会写「未出现在官方名单中」——这是错的。**
> ⇒ **修法在机制层（P0-24）**：把 `SCHOOL_ALIASES` 提到单一真值位置，
> **新增「解放军理工大学 → 陆军工程大学」**，
> 且**只用于「向第四轮名单查档位」这一个方向**（绝不能用于 phase1 的校名生成方向，
> 否则库里会显示「解放军理工大学」）。
>
> ⭐ **⚠️ 我实测的实现要点：别名必须「两侧同管线」，只改一侧仍匹配不上。**
> 归一管线应是 `canon(name) = SCHOOL_ALIASES[normSchool(name)] ?? normSchool(name)`，
> 且**建表（第四轮名单的键）与查表（phase1 的校名）两侧都用 `canon`**。
> ⇒ 若只对一侧用别名（譬如只把第四轮的键过一遍别名表），**仍然匹配不上**。
>
> **我实测的匹配数变化（护栏④，用绝对数断言）**：
> ```
> 专业   | 加别名前 | 加别名后 | 变化
> 0808   |   42    |   42    |  0   ✅ 不下降
> 0811   |   49    |   49    |  0   ✅ 不下降
> 1401   |    0    |    0    |  0   ✅ 不下降
> 0802   |   47    |   47    |  0   （0802 教育部用新名「陆军工程大学」⇒ 本来就对）
> 0814   |   48    |   49    | +1   ★ 陆工大命中 A- ✅
> ```
> ⇒ 护栏断言用**绝对数**（`expect(命中数).toBe(42)` / `toBe(49)` / `toBe(0)`），
> **不要用「49/49」这种分母写法**（PM 原文的分母写法有歧义）。
> ⚠️ 顺带：`tests/ranking-sync.test.ts:1139` 断言 `Object.keys(SCHOOL_ALIASES)).toHaveLength(5)`
> ⇒ **加别名后该断言必须同步改成 6**。
> ⇒ **同一个机制顺带解决 0802**：教育部在 0802 用的是**新名「陆军工程大学」= B**（是原文，不是别名）
> ⇒ 0802 的匹配**本来就是对的**，不需要额外处理。

**命中院校的档位分布（我实测）**：

| 专业 | A+ | A | A- | B+ | B | B- | C+ | C | C- | 合计（名单内） |
|---|---|---|---|---|---|---|---|---|---|---|
| 0802 | 4 | 5 | 9 | 17 | 5 | 2 | 2 | 3 | 0 | **47** |
| 0814 | 2 | 4 | 6 | 13 | 13 | 4 | 4 | 2 | 0 | **48** |

（官方名单全量：0802 = 132 所 / 0814 = **94 所**（我实测已是 94，无「陆军工程大学」双键 ⇒ **P0-23 已满足**），
与主理人转述一致 ✅）

### 3.5 轮播池 —— 我实测

**门槛**：`belowRotationGate = level === 'C' || level === 'C-'`（C+ **不挡**）+ 军队院校一律 `false`
（PRD **R1**：军队院校**保留在库、不进轮播池**，不写进 EXCLUSIONS）。

| 专业 | C/C- 档（`inRotation: false`） | 军队院校 | `poolSize` | `libraryOnly` |
|---|---|---|---|---|
| **0802** | 华北电力大学(C)、河海大学(C)、苏州大学(C) —— **3 所** | **0 所** | **47** | **3** |
| **0814** | 吉林大学(C)、南京林业大学(C) —— **2 所** | 陆军工程大学 —— **1 所** | **47** | **3** |

⇒ **`rotation.poolSize + rotation.libraryOnly === 50`**（两库均是 47 + 3）✅
⇒ **C+ 档院校实测在池内**：
- 0802：北京邮电大学（**已剔除，不在库**）→ 实际 C+ 在池内的是 **江南大学**（我实测）
- 0814：深圳大学、河北工业大学、华东交通大学、广东工业大学（4 所）

> ⚠️ **★ 两个 `rotation` 字段口径不同源（我实测，既有 7 专业同样如此）**：
> - **院校库** `rotation.poolSize / libraryOnly / excluded`：`assemble` 产出，
>   排除理由 = 军队院校 ∪ C/C- 档 ⇒ 0802 = 47/3、0814 = 47/3；
> - **证据库** `selection.rotation.count / excluded`：`merge` 从**骨架**的 `inRotation` 算出，
>   而骨架的军队判定是 `/中国人民解放军|解放军/`（**只认带前缀的全称**）
>   ⇒ 0814 的「陆军工程大学」（简称）被骨架判为「非军队」⇒ 证据库会算成 **count=49**。
> ⇒ **两个数字口径不同，比较时必须指明是哪一个**；本轮**不修**
> （修了就改动既有 7 专业的证据库 ⇒ 破红线）。⇒ 登记为 §10-3。

### 3.6 `ruanke` 与百分位 —— 我实测

**口径**：`ruankeSource = 'bcsr'` ⇒ 名次取 BCSR2025 一级学科榜名次、`year = 2025`、
无 BCSR 记录 ⇒ `{rank:null, percentile:null, year:2025, notRanked:true}`（**不回退 BCMR**）。

| 专业 | 名单内 BCSR 有记录 | `notRanked` | `percentile` 非 null 应为 |
|---|---|---|---|
| **0802** | **48** | **2**（南方科技大学、中山大学） | **48** |
| **0814** | **50** | **0** | **50** |

⇒ **PRD P0-12 的正确断言（v1.3 修正）**：
- **(a) 单向蕴含**：`notRanked === true` ⇒ `rank === null` **且** `percentile === null`（既有 7/7 库成立）；
- **(b) 计数**：`percentile` 非 null 的条数 = 名单内 ∩ BCSR 该学科**完整榜**（不受 cutoff 限制）的院校数
  ⇒ **0802 = 48 / 0814 = 50**；
- **(c) 来源**：每个 `percentile` 必须**逐字等于 BCSR 接口原生的 `rankPctTop`**，**禁止由名次反推**。
- ⚠️ **不要断言「`percentile` null 数 == `notRanked` 数」** —— PM 实测该等式**在 5/7 既有库上不成立**。

> ⚠️ **★ P0-12b 的依赖顺序（静默失败点）**：
> `scripts/fetch-bcsr-percentiles.mjs` **没有「指定专业」参数**，它遍历**证据库里所有专业**
> ⇒ **必须先 `merge`（产出 phase1 名单）→ 再 `fetch-bcsr-percentiles` → 再 `assemble`**。
> ⚠️ **顺序错了百分位会静默为空**（脚本不报错，只在 `matched` 计数上体现）
> ⇒ 验收必须检查 `bcsr-percentiles.json` 里 0802/0814 两节的 **`matched` = 48 / 50**（而非 0）。

## 4. 数据结构与接口（Mermaid 类图）

> 完整文件：`docs/phase2-首批-增量设计.mermaid`（含类图 + 时序图两段）。

```mermaid
classDiagram
    direction LR

    class BcmrInput {
        +BcmrRow[] list
    }
    class BcsrInput {
        +BcsrRow[] list
    }
    class GrasInput {
        +string subject
        +ChinaMainlandOrderEntry[] chinaMainlandOrder
    }
    class SelectionInput {
        +number phase1Cutoff
    }
    class RankBundle {
        +number bcmr
        +number bcsr
        +number gras
        +string[] by
        +SyncTier tier
    }
    class DisciplineRef {
        +string code
        +string name
        +string majorName
    }
    class GrasEvidence {
        +string subject
        +NearestSubject nearestSubject
        +string note
        +ChinaMainlandOrderEntry[] chinaMainlandOrder
    }
    class BcmrEvidence {
        +number schoolCount
        +number aplusCutoff
        +BcmrRow[] list
        +string note
    }
    class BcsrEvidence {
        +number schoolCount
        +string champion
        +BcsrRow[] list
        +boolean listIsComplete
        +string completenessNote
    }
    class Phase1Result {
        +number cutoff
        +Record~string, number~ counts
        +Phase1School[] schools
    }
    class Phase2Result {
        +number cutoff
        +string status
        +string note
        +Record~string, number~ counts
        +number deltaFromPhase1
    }
    class RotationEvidence {
        +number count
        +string[] schools
        +string[] excluded
    }
    class ChinaMainlandOrderEntry {
        +number order
        +string world
        +string school
        +string province
    }
    class BcmrRow {
        +number rank
        +string school
        +number score
        +string tier
    }
    class BcsrRow {
        +number rank
        +string school
    }
    class NearestSubject {
        +string subject
        +number worldNo1_2026
    }
    class UiCopy {
        +string switchTitle
        +string switchHint
        +string missingGras
    }
    class Brand {
        +string primary
        +string secondary
        +string accent
        +string neutral
    }
    class FieldDirection {
        +string id
        +number index
        +string name
        +string desc
        +string sourceLabel
        +string url
    }
    class FieldNotes {
        +string disciplineLevel
        +string inRotation
        +string qsRank
        +string motto
        +string brand
        +string brandFallback
        +string ruanke
        +string ruankeDisplay
        +string tier
        +string contentGap
    }
    class LibrarySource {
        +SourceDiscipline discipline
        +SourceQs qs
        +SourceRuanke ruanke
    }
    class SourceDiscipline {
        +string name
        +string publisher
        +string url
        +string publishedAt
        +string note
    }
    class SourceQs {
        +string name
        +string publisher
        +string url
        +string publishedAt
        +string note
    }
    class SourceRuanke {
        +string name
        +string publisher
        +string url
        +string publishedAt
        +string note
    }
    class Program101 {
        +string name
        +string abbr
        +string publisher
        +string launchedAt
        +string leadSchool
        +string[] appliesTo
        +number schoolCount
        +string[] schools
    }

    class DisciplineSpecs {
        <<module · 单一配置源>>
        +readonly DisciplineSpec[] NEW_DISCIPLINE_SPECS
        +newDisciplineSpec(code) DisciplineSpec
        +newDisciplineCodes() string[]
    }

    class DisciplineSpec {
        +string code
        +string name
        +string majorName
        +string majorCode
        +string bcsrSubjCode
        +string grasSubjectCode
        +string rawFile
        +string phase1File
        +string skeletonFile
        +number cutoff
        +readonly string[] exclusions
    }

    class RankingEndpoint {
        +string code
        +string majorName
        +string majorCode
        +string bcmrUrl
        +string bcsrUrl
        +string bcsrSubjCode
        +string grasUrl
        +string grasSubjectCode
    }

    class SyncDisciplineInput {
        +string code
        +boolean bPlusExempt
        +BcmrInput bcmr
        +BcsrInput bcsr
        +GrasInput gras
        +SelectionInput selection
    }

    class Phase1School {
        +string school
        +string[] by
        +number gras
        +number bcmr
        +number bcsr
        +SyncTier tier
    }

    class SyncTier {
        <<enumeration>>
        core
        standard
        basic
        program101
        extended
    }

    class Exclusions {
        <<代码常量 · 规则3>>
        +Record~string, readonly string[]~ EXCLUSIONS
        -exclusionSetFor(code) Set~string~
    }

    class SkeletonEntry {
        +string name
        +string id
        +string disciplineLevel
        +boolean inRotation
        +RankBundle rank
        +Ruanke ruanke
        +IdentityFields identity
    }

    class IdentityFields {
        +string id
        +string enName
        +string motto
        +string location
        +number qsRank
        +string qsRankBand
        +Brand brand
        +string colorSource
        +boolean colorCalibrated
        +UniversityLink[] links
    }

    class UniversityLink {
        +string label
        +string url
    }

    class University {
        +string id
        +string name
        +string enName
        +string motto
        +string location
        +boolean inRotation
        +string disciplineLevel
        +number qsRank
        +string qsRankBand
        +Brand brand
        +string colorSource
        +boolean colorCalibrated
        +string intro
        +string[] strengths
        +UniversityLink[] links
        +string notes
        +Ruanke ruanke
    }

    class Ruanke {
        +number rank
        +string percentile
        +number year
        +boolean notRanked
    }

    class DisciplineCatalog {
        +string defaultCode
        +RankingPolicy rankingPolicy
        +CatalogDiscipline[] disciplines
        +UiCopy uiCopy
    }

    class CatalogDiscipline {
        +string code
        +string name
        +string majorName
        +string majorCode
        +string category
        +string library
        +string grasSubject
        +boolean grasSubjectAvailable
        +number order
        +boolean enabled
        +boolean isDefault
        +string note
        +'bcsr' 或 'bcmr' ruankeSource
        +boolean bPlusExempt
    }

    class RankingPolicy {
        +string[] primary
        +string[] crossCheck
        +string statement
        +string selection
        +Record~DisciplineTier, string~ tier
        +string conflictHandling
    }

    class UniversityLibrary {
        +string version
        +string updatedAt
        +string libRevision
        +string revision
        +LibrarySource source
        +FieldNotes fieldNotes
        +Rotation rotation
        +DisplayRules displayRules
        +DisciplineRef discipline
        +Scope scope
        +FieldDirection[] fieldDirections
        +University[] universities
    }

    class Rotation {
        +number poolSize
        +number libraryOnly
        +string[] excluded
        +string fallbackBrand
    }

    class DisplayRules {
        +string primaryRanking
        +number qsBadgeThreshold
        +'bcsr' 或 'bcmr' ruankeSource
        +string ruankeColumnLabel
        +string note
    }

    class Scope {
        +string[] primary
        +string[] crossCheck
        +string statement
        +string selection
        +Record~DisciplineTier, string~ tier
        +string conflictHandling
        +string warning
    }

    class DisciplineRankings {
        +string updatedAt
        +RankingDiscipline[] disciplines
        +Program101 program101
        +Record~string, string~ selfCheck
    }

    class RankingDiscipline {
        +string code
        +string name
        +string majorName
        +string majorCode
        +string category
        +GrasEvidence gras
        +BcmrEvidence bcmr
        +BcsrEvidence bcsr
        +Selection selection
    }

    class Selection {
        +number phase1Cutoff
        +number phase2Cutoff
        +Phase1Result phase1
        +Phase2Result phase2
        +RotationEvidence rotation
    }

    SyncDisciplineInput --> BcmrInput : bcmr
    SyncDisciplineInput --> BcsrInput : bcsr
    SyncDisciplineInput --> GrasInput : gras
    SyncDisciplineInput --> SelectionInput : selection
    BcmrInput --> BcmrRow : list
    BcsrInput --> BcsrRow : list
    GrasInput --> ChinaMainlandOrderEntry : chinaMainlandOrder
    SkeletonEntry --> RankBundle : rank
    RankingDiscipline --> GrasEvidence : gras
    RankingDiscipline --> BcmrEvidence : bcmr
    RankingDiscipline --> BcsrEvidence : bcsr
    Selection --> Phase1Result : phase1
    Selection --> Phase2Result : phase2
    Selection --> RotationEvidence : rotation
    UniversityLibrary --> FieldNotes : fieldNotes
    UniversityLibrary --> LibrarySource : source
    UniversityLibrary --> FieldDirection : fieldDirections
    UniversityLibrary --> DisciplineRef : discipline
    University --> Brand : brand
    DisciplineCatalog --> UiCopy : uiCopy
    DisciplineRankings --> Program101 : program101
    GrasEvidence --> NearestSubject : nearestSubject

    DisciplineSpecs ..> DisciplineSpec : 收录
    DisciplineSpecs ..> RankingEndpoint : 派生
    RankingEndpoint ..> SyncDisciplineInput : 构成抓取入参
    SyncDisciplineInput ..> Phase1School : 产出
    Phase1School --> SyncTier : 档位
    Exclusions ..> SyncDisciplineInput : 规则3 剔除
    SkeletonEntry --> IdentityFields : 复用（池命中）
    IdentityFields --> UniversityLink : 过滤后保留
    SkeletonEntry ..> Phase1School : 来自 phase1
    University --> Ruanke : 软科徽章
    University --> UniversityLink : 链接
    UniversityLibrary --> University : 收录
    UniversityLibrary --> Rotation : 轮播池
    UniversityLibrary --> DisplayRules : 展示规则
    UniversityLibrary --> Scope : 口径
    DisciplineCatalog --> CatalogDiscipline : 目录
    DisciplineCatalog --> RankingPolicy : 策略
    DisciplineRankings --> RankingDiscipline : 收录
    RankingDiscipline --> Selection : 派生结果
    Selection --> Phase1School : 名单
    CatalogDiscipline ..> UniversityLibrary : library 文件名
    DisciplineSpecs ..> CatalogDiscipline : 与目录对齐（断言）
```

---

## 5. 程序调用流（Mermaid 时序图）

### 5.1 五段链路（本轮新增专业）

```mermaid
sequenceDiagram
    autonumber
    participant Eng as 工程师
    participant SPEC as disciplineSpecs.ts<br/>（单一配置源）
    participant SYNC as src/lib/rankingSync.ts<br/>（规则2/3/4 唯一实现）
    participant EVID as docs/evidence/
    participant PUB as public/
    participant CAT as public/disciplines.json

    Note over Eng,SYNC: ⛔ 执行顺序铁律：EXCLUSIONS 必须先于 cutoff sweep 落地

    Eng->>SYNC: ① 写入 EXCLUSIONS['0802']=['北京邮电大学','北京大学']<br/>EXCLUSIONS['0814']=['电子科技大学']<br/>（★ 人工判断名单注释，禁写自动规则）
    Eng->>SYNC: ② RANKING_ENDPOINTS 追加 0802/0814（从 SPECS 派生）<br/>SCHOOL_ALIASES 加 '解放军理工大学'→'陆军工程大学'（P0-24）

    Eng->>SPEC: ③ 写入 DisciplineSpec × 2（含 endpoints/rawFile/phase1File/skeletonFile/cutoff）
    Eng->>EVID: ④ fetch-new-disciplines.mjs<br/>（SPECS 从 SPEC 派生）→ raw-0802-080201.json / raw-0814-081001.json
    Note right of EVID: GRAS 内地序已派生<br/>（order 连续：0802 = 91 条/25 档，0814 = 125 条/31 档）<br/>⚠️ world 必须是字符串，region 必须 '中国'

    Eng->>SYNC: ⑤ derive-new-disciplines.mjs --json 0802
    SYNC->>SYNC: computePhase1(input, null)<br/>规则2候选 → 规则3剔EXCLUSIONS → 规则4档位
    SYNC-->>Eng: schools[] × 50（core2/std12/basic17/ext19）
    Eng->>EVID: phase1-0802-n29.json

    Eng->>SYNC: ⑥ derive-new-disciplines.mjs --json 0814
    SYNC-->>Eng: schools[] × 50（core10/std35/basic2/ext3）
    Eng->>EVID: phase1-0814-n39.json

    Eng->>PUB: ⑦ build-new-library-skeletons.mjs<br/>身份池 + 链接白名单过滤（仅 0802/0814）<br/>★ 别名归一查第四轮档位（0814 陆军工程大学 → A-）
    PUB->>EVID: skeleton-0802.json / skeleton-0814.json

    Eng->>CAT: ⑧ 目录加 2 条目（order 8/9、ruankeSource=bcsr、不设 bPlusExempt）<br/>+ rankingPolicy.selection 追加（N=29/39、人工剔除 3 所）
    Eng->>PUB: ⑨ merge-new-disciplines.mjs --write<br/>→ public/discipline-rankings.json 加 2 条

    Eng->>EVID: ⑩ fetch-bcsr-percentiles.mjs<br/>→ bcsr-percentiles.json 补 0802/0814 两节
    Note right of EVID: ★ 必须先 merge 再 fetch（否则 matched=0 且不报错）<br/>0802 = 48 条 percentile（notRanked 2 所）<br/>0814 = 50 条（notRanked 0 所）

    Eng->>PUB: ⑪ assemble-new-libraries.mjs --write<br/>→ public/universities-0802.json / -0814.json
    Eng->>PUB: ⑫ npm run typecheck && node scripts/d-drive-build.mjs test
```

### 5.2 年度同步链（加了端点之后，用户点「同步排名」会走这条路）

```mermaid
sequenceDiagram
    autonumber
    participant UI as 同步按钮
    participant ES as electron/rankingSync.ts
    participant SCRIPT_OFF as scripts/sync-rankings.mjs
    participant SYNC as src/lib/rankingSync.ts
    participant CAT as disciplines.json
    participant PUB as public/discipline-rankings.json

    Note over SYNC: ★ 本轮新增：0802/0814 进入 RANKING_ENDPOINTS ⇒<br/>年度同步链会真的抓这两个专业

    UI->>ES: runRankingSync()
    ES->>CAT: 读 bPlusExempt / 目录
    loop RANKING_ENDPOINTS 每一项
        ES->>ES: fetch BCMR(majorCode) / BCSR(bcsrSubjCode) / GRAS(grasSubjectCode)
        ES->>SYNC: deriveChinaMainlandOrder(grasAll)<br/>⚠️ world 必须是接口原样字符串、region='中国'
        ES->>ES: 按「该专业自己的存储形态」逐榜取边界（方案 D）
        ES->>SYNC: computePhase1(input, program101)
        Note right of SYNC: 规则3 用 EXCLUSIONS['0802'/'0814']<br/>（3 所：北邮/北大/电科大）<br/>⇒ 被剔院校不会写回来 ✅
        SYNC-->>ES: schools[]（与落盘逐条相等 ⇒ 零漂移）
    end
    ES->>PUB: 原子写盘（先 .tmp 再 rename）

    Note over SCRIPT_OFF: ⚠️ 离线脚本与 electron 路径是**两份独立实现**，<br/>必须同步改（否则口径分裂）
```

### 5.3 身份字段来源与链接过滤（本轮新行为）

```mermaid
sequenceDiagram
    autonumber
    participant BS as build-new-library-skeletons.mjs
    participant POOL as 身份池（4 或 7 库，见 §10-1）
    participant WHITE as SCHOOL_LEVEL_LINK_LABELS<br/>（校级链接白名单）
    participant EVID as skeleton-0802.json

    BS->>POOL: 读各库 universities[]
    loop 每个候选院校
        alt 池命中
            POOL-->>BS: identity{ enName, location, links[], ... }
            BS->>WHITE: 过滤 identity.links
            WHITE-->>BS: 仅保留 label ∈ 白名单的链接<br/>（学院/系/学部级链接全部剔除）
            Note over BS: ⚠️ 过滤**仅对 0802/0814 生效**<br/>既有 7 专业走原样复制路径 ⇒ 红线零变化
            BS->>EVID: identity.links = 过滤后结果（可能为 []，**绝不为 null**）
        else 池无
            BS->>EVID: identity = null ⇒ 后续由 ID_MAP 提供 id，字段留 null
        end
    end
    BS->>EVID: 写入骨架（disciplineLevel 取自第四轮官方名单，缺失 ⇒ null）
```

---

## 6. 依赖图与实现顺序

### 6.1 任务依赖图

```mermaid
graph TD
    T01["T01 · 规则层：EXCLUSIONS + RANKING_ENDPOINTS<br/>（src/lib/rankingSync.ts）"]
    T02["T02 · 单一配置源 + 骨架层改造<br/>（disciplineSpecs.ts / 4 个脚本）"]
    T03["T03 · 证据链：抓取 → 派生 → 骨架<br/>（raw/phase1/skeleton 落盘）"]
    T04["T04 · 目录 + 合并 + 百分位<br/>（disciplines.json / 证据库 / percentiles）"]
    T05["T05 · 合成 + 护栏 + 回归<br/>（两个新库 / 测试 / 全量回归）"]

    T01 --> T02
    T02 --> T03
    T03 --> T04
    T04 --> T05

    T01 -.->|"EXCLUSIONS 必须先于 sweep"| T03
    T03 -.->|"骨架供合成"| T05

    style T01 fill:#ffe0b2
    style T02 fill:#fff9c4
    style T03 fill:#c8e6c9
    style T04 fill:#bbdefb
    style T05 fill:#e1bee7
```

### 6.2 为什么是这个顺序（**每一步都有实测依据**）

| 顺序 | 依据 |
|---|---|
| **T01 → T03** | `computePhase1` 内部读 `EXCLUSIONS`。我实测：EXCLUSIONS 未就位时 N=29 得 **52** 所（而非 50），`phase1-*.json` 条数即错 ⇒ **必须先写** |
| **T02 → T03** | 骨架层要读 `disciplineSpecs.ts` 的 `rawFile`/`phase1File`；配置源不存在则链路无输入 |
| **T03 → T04** | 合并脚本要读 `phase1-*.json` 与 `skeleton-*.json`；没有它们无法构造证据库条目 |
| **T04 → T05** | 合成脚本要读 `public/disciplines.json` 的 `ruankeSource`/`grasSubject`（**目录是口径的唯一真值源**）；且 `RANKING_ENDPOINTS` 必须与目录已启用清单**逐项相等**（测试硬断言）⇒ 目录与端点必须同批落地 |

### 6.3 关键路径上的**双写窗口**（必须知道）

T01 与 T04 之间存在一个**不一致窗口**：
`RANKING_ENDPOINTS` 已含 0802/0814，但 `disciplines.json` 还没有 ⇒
`tests/ranking-sync.test.ts:566` 的 `expect(RANKING_ENDPOINTS.map(e=>e.code)).toEqual(enabledDisciplineCodes())`
**会红**。

⇒ **两条出路（二选一，必须写进实现说明）**：
- **推荐**：T01 只加 `EXCLUSIONS`（不动 `RANKING_ENDPOINTS`）→ T04 里**同时**加目录条目与端点 ⇒ 窗口期零不一致。
  （`EXCLUSIONS` 不受该断言约束：测试只校验「EXCLUSIONS 的 key 必须是已登记的专业码」，
  而 `allDisciplineCodes()` 取的是**目录全量**（含未启用）⇒ 目录没加之前，
  `EXCLUSIONS['0802']` 会让 `tests/ranking-sync.test.ts:287` 的
  「EXCLUSIONS 里的 0802 不是已登记的专业码」**变红**。）
- 备选：T01 同时加端点与目录条目（则 T04 变成纯数据任务）。

> ⇒ **这修正了主理人给的「端点」归属**：端点与目录**必须同一批**落地，
> 否则中间态测试红。**本设计把端点挪到 T04，EXCLUSIONS 留在 T01。**
> ⚠️ 但这样 T01 结束时 `EXCLUSIONS['0802']` 会让 `:287` 那条断言红（T01 自己加测试即可覆盖）——
> **需要在该测试里显式排除「目录未登记的 code」，或把目录条目也提前。**
> ⇒ **更干净的解法见 §10-2（待明确）：把 EXCLUSIONS 的校验改成「code ∈ 全量已登记专业码 ∪ 待落地专业码」**，
> 或者**把目录条目的新增也放到 T01**。**这一条必须由主理人拍板。**

---

# Part B · 任务分解

## 7. 必需第三方包

**本轮不新增任何第三方依赖。**

| 包 | 版本 | 用途 | 本轮变化 |
|---|---|---|---|
| `esbuild` | `^0.24.0` | 脚本侧加载 `src/lib/*.ts`（既有 `loadSyncModule()` 机制） | **复用**，零新增 |
| `vitest` | `^2.1.1` | 测试 | 复用 |
| `typescript` | `^5.6.3` | typecheck | 复用 |

> ⚠️ 「专业清单单一配置源」的落点是**本仓库自有的 `.ts` 文件**，不是新包 ⇒ 零依赖变更。

---

## 8. 任务清单（5 个，按依赖排序）

### T01 · 规则层：EXCLUSIONS 落地 + 单一配置源骨架

| 项 | 内容 |
|---|---|
| **Source Files** | `src/lib/rankingSync.ts`（改：`EXCLUSIONS` 加 2 条 / `SCHOOL_ALIASES` 加 1 条）、`src/lib/disciplineSpecs.ts`（**新增**）、`scripts/fetch-bcsr-percentiles.mjs`（改：别名去重，P0-24） |
| **Dependencies** | 无 |
| **Priority** | **P0** |

**做什么**

1. `src/lib/rankingSync.ts` L669 `EXCLUSIONS` 追加
   `'0802': ['北京邮电大学', '北京大学']`、`'0814': ['电子科技大学']`，
   **每条带理由注释**（逐字遵循 PRD v1.3 §3.8.1 的 R4 裁定：
   写「榜分布 + 具体名次 + 第四轮档位事实 + **人工判断**理由」，
   **不得**写成任何「自动规则」表述）。
   ⚠️ **既有 4 条专业（0810/0812/0839/0811）一条不改、不重审、一个字不动。**
2. **P0-24：把 `SCHOOL_ALIASES` 收敛到单一真值位置**（`src/lib/rankingSync.ts` L334，**已存在**），
   **新增 `'解放军理工大学': '陆军工程大学'`**（0814 第四轮查档位用）。
   ⚠️ **方向约束（关键）**：该映射**只用于「向第四轮名单查档位」**，
   **绝不能**用于 phase1 的校名生成方向（否则库里会显示「解放军理工大学」）。
   ⚠️ `scripts/fetch-bcsr-percentiles.mjs:59` 现在有一份**副本** ⇒ 必须改为从 `rankingSync.ts` import
   （`.mjs` 侧用既有 `loadSyncModule()` 机制即可）。
3. 新建 `src/lib/disciplineSpecs.ts`：导出 `DisciplineSpec` 接口与
   `NEW_DISCIPLINE_SPECS`（**一次放全 5 条** —— 见 §10-8），
   字段见 §2.6。**零 node / DOM 依赖。**
4. 新增一条**一致性断言**：`disciplineSpecs.ts` 里 `exclusions` 镜像 与 `rankingSync.ts` 的
   `EXCLUSIONS` 逐条相等（防止镜像漂移）。**真值仍在 `rankingSync.ts`。**

**完成判据（可写成断言）**

```
① EXCLUSIONS['0802'] 深等于 ['北京邮电大学', '北京大学']
② EXCLUSIONS['0814'] 深等于 ['电子科技大学']
③ EXCLUSIONS['0810'/'0812'/'0839'/'0811'] 与改前逐字相等（git diff 该 hunk 为空）
④ EXCLUSIONS 每一项的 code ∈ newDisciplineCodes() ∪ {既有 4 专业}   ← 见 §10-2
⑤ disciplineSpecs 的 exclusions 镜像 === EXCLUSIONS 中对应两项（顺序无关，深相等）
⑥ SCHOOL_ALIASES 全仓只存在一份（grep 不得出现第二份字面量）；
   含 '解放军理工大学' → '陆军工程大学'
⑦ npm run typecheck → 0 error
```

---

### T02 · 脚本层：配置收敛 + 骨架层链接过滤

| 项 | 内容 |
|---|---|
| **Source Files** | `scripts/build-new-library-skeletons.mjs`（改：清单来源 + 链接过滤 + **别名查档位**）、`scripts/assemble-new-libraries.mjs`（改：清单来源 + `ID_MAP`）、`scripts/derive-new-disciplines.mjs`（改）、`scripts/fetch-new-disciplines.mjs`（改）、`scripts/merge-new-disciplines.mjs`（改） |
| **Dependencies** | **T01** |
| **Priority** | **P0** |

**做什么**

1. 5 个脚本的专业清单常量（`SPECS` / `FILES` / `META` / `SPEC` / `CODES`）改为从
   `disciplineSpecs.ts` 派生。加载机制复用既有的 `loadSyncModule()`（esbuild）。
   ⚠️ **`META` 里的 `fieldDirections`（每专业 6 条中文文案）与 `merge` 的 `gras.note` 等文案
   仍留在各自脚本内**（构建期文案不进运行时依赖，§2.6 的取舍）。
2. **链接过滤**（§2.4）：在骨架层加 `SCHOOL_LEVEL_LINK_LABELS` 白名单，
   **仅对 0802/0814 生效**；既有 7 专业走原样复制路径。
3. `scripts/assemble-new-libraries.mjs` 的 `ID_MAP` **新增 10 条**（§2.5）：
   武汉科技大学、东华大学、华侨大学、**天津工业大学**、浙江理工大学、
   西安建筑科技大学、青岛理工大学、郑州大学、石家庄铁道大学、兰州理工大学
   —— 取各校官方英文名缩写，风格对齐既有 21 条
   （`tsinghua` / `xjtu` / `nudt` / `sysu` / `plaeu` …）。
   ⚠️ **补齐 9 所的 id 已全部存在于 `ID_MAP`**（`zjut`/`ncepu`/`jiangnan`/`sustech`/`ysu`/`ujs`/`gxu`/`fzu`/`hebut`）⇒ 不用加。
   ⚠️ **这 9 条不得凭空臆造** —— 须按各校官网英文版 / 教育部院校库英文名核实；
   **无法核实的，留 `null` 并在 `notes` 标注待补**（`assemble` 的 `id` 允许 null 吗？**不允许** ——
   `selfCheck` 有「缺 id」断言 ⇒ **必须给一个 id**；给不出时按 §10-4 处理）。

**完成判据**

```
① node scripts/assemble-new-libraries.mjs --write 后
   git diff --stat -- public/  ⇒ **输出为空**（既有 3 个新专业产物逐字节不变）
② node scripts/build-new-library-skeletons.mjs 后
   git diff --stat -- docs/evidence/skeleton-0808.json skeleton-0811.json skeleton-1401.json ⇒ 空
③ 骨架层对 0802/0814：identity.links 中不存在 label ∉ SCHOOL_LEVEL_LINK_LABELS 的条目
④ 骨架层对既有 7 专业：identity.links 与改前逐条相等（②已覆盖）
⑤ ID_MAP 新增 10 条后，既有 21 条一条未改
⑥ 骨架层对 0802/0814：identity.links 无 label ∉ SCHOOL_LEVEL_LINK_LABELS 的条目
⑦ 骨架层：0814 的「陆军工程大学」能查到第四轮档位 A-（经 SCHOOL_ALIASES 归一）
⑧ npm run typecheck → 0 error
```

> ⚠️ **判据①②是我的实测结论支撑的**：改动前 `assemble --write` 的 `git diff` 就是空的
> ⇒ 改动后若不空，即为回归，**可被零成本检出**。

---

### T03 · 证据链：抓取 → 派生 → 骨架

| 项 | 内容 |
|---|---|
| **Source Files** | `docs/evidence/raw-0802-080201.json`（**已落盘**，需校验）、`docs/evidence/raw-0814-081001.json`（**已落盘**，需校验）、`docs/evidence/phase1-0802-n29.json`（新）、`docs/evidence/phase1-0814-n39.json`（新）、`docs/evidence/skeleton-0802.json`（新）、`docs/evidence/skeleton-0814.json`（新） |
| **Dependencies** | **T01, T02** |
| **Priority** | **P0** |

**做什么**

1. **校验**已落盘的 `raw-0802-080201.json` / `raw-0814-081001.json`：
   - 计数：**0802 = BCMR 71 / BCSR 115 / GRAS 内地 91**；**0814 = BCMR 273 / BCSR 83 / GRAS 内地 125**
   - 榜首：0802 = 清华大学(A+)、BCSR 清华大学(1)、GRAS 清华大学(1)；
     0814 = 同济大学(A+)、BCSR 同济大学(1)、GRAS 同济大学(1)
   - GRAS 内地序**连续性**：0802 = 91 条 / 25 个不同 order / 最大 71；0814 = 125 条 / 31 档 / 最大 96
     ⇒ 我实测**连续无断裂** ✅
   - ⚠️ **`world` 必须是接口原样的世界名次字符串**（如 `"51-75"`），`region` 必须是 `'中国'`
     ⇒ **传 `{rank, school}` 会让 GRAS 腿静默算出 0 条（不报错）** —— 这是主理人点名的坑
2. `node scripts/derive-new-disciplines.mjs 0802 --json` → `phase1-0802-n29.json`
   （`node scripts/derive-new-disciplines.mjs 0814 --json` → `phase1-0814-n39.json`）
   ⚠️ **必须在 T01 完成后跑**（EXCLUSIONS 已就位 ⇒ 剔后 50 所）
3. `node scripts/build-new-library-skeletons.mjs` → `skeleton-0802.json` / `skeleton-0814.json`

**完成判据**

```
① phase1-0802-n29.json：cutoff === 29，schools.length === 50
   tally 深等于 { total:50, core:2, standard:12, basic:17, program101:0, extended:19 }
② phase1-0814-n39.json：cutoff === 39，schools.length === 50
   tally 深等于 { total:50, core:10, standard:35, basic:2, program101:0, extended:3 }
③ 每条 schools[] 的 Object.keys 严格为 ['school','by','gras','bcmr','bcsr','tier']（顺序敏感）
④ 0802 名单不含 '北京邮电大学' 与 '北京大学'；0814 名单不含 '电子科技大学'
⑤ 0802 的 19 所 extended，bcmr 全为 null；0814 的 3 所 extended，bcmr 全为 null
⑥ 名单内 BCMR 评级 < B+ 的 === 0（两个专业）⇒ 不需要 bPlusExempt
⑦ 名单内「只出现在一个榜」的院校 === 0（两个专业）
⑧ skeleton-0802/0814：universities.length === 50，id 无空无重复
⑨ 0802 disciplineLevel 非 null === 47；0814 === 48
   （★ 0814 的陆军工程大学必须 === 'A-'，经 SCHOOL_ALIASES 归一命中「解放军理工大学」）
⑩ 骨架的 identity.links 无 label ∉ 白名单的条目（仅 0802/0814）
⑪ 0814 名单内的陆军工程大学 inRotation === false（军队院校口径 R1）且**仍在库内**
```

---

### T04 · 目录 + 合并 + 百分位

| 项 | 内容 |
|---|---|
| **Source Files** | `public/disciplines.json`（改）、`src/lib/rankingSync.ts`（改：`RANKING_ENDPOINTS` 加 2 条）、`public/discipline-rankings.json`（改：merge 产出）、`docs/evidence/bcsr-percentiles.json`（改） |
| **Dependencies** | **T03** |
| **Priority** | **P0** |

**做什么**

1. `public/disciplines.json` 加 2 条目（§2.2 的完整字段清单）+ `rankingPolicy.selection` 追加
   + `version` / `updatedAt` 升级。
2. `src/lib/rankingSync.ts` `RANKING_ENDPOINTS` 加 0802/0814 两条（§2.3）。
   ⚠️ **与步骤 1 必须是同一次提交**（见 §6.3 的双写窗口分析）。
3. `node scripts/merge-new-disciplines.mjs --write` → `public/discipline-rankings.json` 加 2 条。
4. `node scripts/fetch-bcsr-percentiles.mjs` → `bcsr-percentiles.json` 补 0802/0814 两节。
   ⚠️ 脚本是**按证据库的 phase1 名单**去 BCSR 榜匹配百分位段的 ⇒
   0802 = **47/50** 有 BCSR 名次（3 所 notRanked）、0814 = **50/50**。

**完成判据**

```
① disciplines.json 的 9 个已启用 code === RANKING_ENDPOINTS.map(e=>e.code)（顺序相等）
② disciplines.json 既有 7 条目逐字节不变（git diff 该 hunk 为空）；rankingPolicy.tier 不变
③ 目录 0802.majorCode==='080201'、0814.majorCode==='081001'、两处 ruankeSource==='bcsr'、
   两处无 bPlusExempt、grasSubject 分别为 '机械工程'/'土木工程'、order 分别为 8/9
④ 证据库新增两条，selection.phase1Cutoff 分别 === 29 / 39
⑤ 证据库既有 7 条目逐字节不变
⑥ bcsr-percentiles.json：disciplines['0802'].matched === 48、['0814'].matched === 50
   （★ 必须先 merge 再 fetch-bcsr-percentiles，否则 matched = 0 且不报错 —— P0-12b）
⑦ node scripts/verify-subject-codes.mjs --check 0802 0814 → 退出码 0
⑧ 目录 note 含「三榜齐备 + N + 50 所 + 人工剔除数」四要素（N = 29 / 39）
⑨ rankingPolicy.selection 末尾含本批定档说明（N / 实到所数 / 榜源 / 剔除数）
```

---

### T05 · 合成 + 护栏 + 全量回归

| 项 | 内容 |
|---|---|
| **Source Files** | `public/universities-0802.json`（新）、`public/universities-0814.json`（新）、`scripts/assemble-new-libraries.mjs`（改：`META` 加 2 专业）、`tests/qa/qa-v4-multi-discipline-library.test.ts`（改/加）、`tests/qa/qa-v4-library-data.test.ts`（改/加）、`tests/ranking-sync.test.ts`（改/加）、`tests/helpers/discipline-expectations.ts`（改/加） |
| **Dependencies** | **T04** |
| **Priority** | **P0** |

**做什么**

1. `scripts/assemble-new-libraries.mjs` 的 `META` 加 0802/0814：
   `name` / `majorName` / `cdgdcSlug` / `bcsrPath` / `scope{primary,crossCheck,statement,selection,tierNote}` /
   `scopeWarning`（两专业为 `''`，因 GRAS 精确对应）/ **`fieldDirections` 各 6 条**（机械 / 土木方向，
   **严禁是通信方向** —— 那是 0810 的内容，跨专业回退是事实性错误）。
   ⚠️ **`cdgdcSlug` 实测不可验证**：教育部页对脚本返回 **HTTP 412**（反爬，且 412 与 404 不可区分）
   ⇒ **slug 只能按既有命名规律推断**（`a0802__Mechanical_Engineering` / `a0814__Civil_Engineering`），
   **或留空**。⇒ 登记为 §10-5。
2. `node scripts/assemble-new-libraries.mjs --write` → 两个新库。
3. 新增断言（写进既有测试文件，**硬编码字面量 `['0802','0814']` 出现次数必须为 0**，
   一律从 `public/disciplines.json` 动态读取 —— PRD P0-19）。

**完成判据**

```
① universities-0802.json / -0814.json：universities.length === 50
② 每条：Array.isArray(strengths) && strengths.length===0  （100/100，空数组）
③ 每条：Array.isArray(links) && links!==null              （100/100）
④ 每条：ruanke 存在，ruanke.year 分布 === { 2025: 50 }（单一取值），零条 year===2026
   ★ 百分位断言用 PRD v1.3 的正确形式：
     (a) 单向蕴含 notRanked ⇒ (rank === null 且 percentile === null)
     (b) percentile 非 null 的条数 === 48（0802）/ 50（0814）
     (c) 每个 percentile 逐字等于 BCSR 接口原生 rankPctTop
     ⚠️ 不得断言「percentile null 数 === notRanked 数」（在 5/7 既有库上不成立）
⑤ rotation.poolSize + rotation.libraryOnly === 50（两库均 47+3）
⑥ rotation.excluded 集合 === {C/C- 档 ∪ 军队院校} 的 id 集合
   0802 = { 华北电力大学, 河海大学, 苏州大学 } 的 id
   0814 = { 吉林大学, 南京林业大学, 陆军工程大学 } 的 id
⑦ C+ 档院校 inRotation === true
   0802 = 江南大学（★ 北京邮电大学已被剔除，不在库）
   0814 = 深圳大学 / 河北工业大学 / 华东交通大学 / 广东工业大学
⑦b 0814 的陆军工程大学：inRotation === false **且仍在库内**（R1 军队口径）
⑧ fieldDirections.length === 6（两库各），且内容非通信方向
⑨ intro 逐条含三段名次陈述，且每个名次 === 证据库 raw.rank 同名字段（100/100 对拍一致）
   GRAS 段须为「GRAS2026 机械工程中国内地第 N」/「GRAS2026 土木工程中国内地第 N」
⑩ intro 的「中国内地第 N」必须等于派生后的 GRAS 内地序（不是世界名次）
⑪ 每条条目无 tier 字段（tier 是运行时派生值，禁入库）
⑫ displayRules.ruankeSource === 'bcsr'；ruankeColumnLabel === '软科 2025'
⑬ 既有 7 个库文件与证据库 git diff --stat ⇒ 空（零变化）
⑬b P0-21（location 口径）：0802/0814 中同校 location 逐字相同；
   4 所多值院校按多数值：重庆大学「重庆」/ 山东大学「山东·济南」/
   西安交通大学「西安」/ 大连理工大学「大连」；
   直辖市只写城市名；9 所新建按「省份·城市」
⑬c P0-22（跨库逐字一致）：按 **id** 分组断言 enName/location/brand 与既有七库多数值一致
   （⚠️ key 必须是 id，用归一化校名会把 cumt/cumtb、cug/cugb 合并）
⑭ find . -name "*.bak" -not -path "./node_modules/*" ⇒ 0 个
⑮ npm run typecheck ⇒ 0 error
⑯ node scripts/d-drive-build.mjs test ⇒ 0 failed
    （⚠️ 测试文件数会因并发 agent 新增测试而变化 ⇒ 断言「0 failed」，不要断言固定文件数）
```

---

## 9. 回归红线（不可协商）

| # | 红线 | 判定方式 | 基线（我实测，2026-11-01） |
|---|---|---|---|
| **R1** | **既有 7 专业的库文件零变化** | `git diff --stat -- public/universities-*.json` ⇒ 空 | 改动前 `assemble --write` 后即为空 ✅ |
| **R2** | **既有 7 专业的证据库条目零变化** | `git diff` 证据库既有 7 条 ⇒ 空 | — |
| **R3** | **既有 7 专业的骨架文件零变化** | `git diff --stat -- docs/evidence/skeleton-0808/0811/1401.json` ⇒ 空 | ⚠️ **必须靠「过滤只对 0802/0814 生效」保证**（§2.4） |
| **R4** | **既有 4 专业的 EXCLUSIONS 一条不改** | `git diff` 该 hunk ⇒ 空 | — |
| **R5** | **零 `.bak`** | `find . -name "*.bak" -not -path "./node_modules/*"` ⇒ 0 | 快照写 `docs/evidence/`（merge 脚本既有做法） |
| **R6** | **typecheck 0 error** | `npm run typecheck` | 现状 0 error（**注**：`tests/v4-tier-derive.test.ts:20` 有 1 个未使用 import 的 TS6133，见 §10-6） |
| **R7** | **测试全绿** | `node scripts/d-drive-build.mjs test` ⇒ 0 failed | 现状 **87 files / 2013 tests** 全绿（2026-11-01 实测）。⚠️ **测试文件数会随并发 agent 新增而变** ⇒ 断言「0 failed」而非固定文件数 |
| **R8** | **无硬编码专业清单** | grep `['0802','0814']` 之类字面量在测试代码中出现次数 = **0** | PRD P0-19 |
| **R9** | **界面零新增** | 徽章类型/区块/占位符零新增；徽章顺序 = 软科 → 学科评估 → QS（2026-12-23 用户新口径，见 `docs/v6-iteration-plan.md` §十一；原「学科评估 → 软科 → QS」作废） | PRD §4 |
| **R10** | **`deriveChinaMainlandOrder` 派生逻辑零改动** | `git diff` 该函数 ⇒ 空 | PRD §6 第 3 条 |

---

## 10. 待明确事项（需主理人/PM 拍板）

| # | 事项 | 我的实测依据 | 我的建议 | 影响 |
|---|---|---|---|---|
| **1** | **身份池口径：4 库（脚本现状）还是 7 库（PM 口径）？** | 4 库池 ⇒ 0802 有 **11 所池无**、0814 有 **8 所池无**；7 库池 ⇒ 0802 **5 所池无 + 6 所缺字段**、0814 **5 所池无 + 3 所缺字段**。**但这 9 所差异院校在七库池里的 `enName`/`location` 本来就是 null** ⇒ **两种口径的人工工作量完全相同（19 所）**。且扩池会改动既有 3 专业的**骨架文件**（4/4/2 所）⇒ 破 R3 | **方案 A（池不动，19 所按「池无」处理，字段人工核实）**：红线最干净，工作量不变 | T02 / T03 |
| **2** | **EXCLUSIONS 与目录的双写窗口怎么解？** | `tests/ranking-sync.test.ts:287` 断言「EXCLUSIONS 的 code 必须是已登记专业码」⇒ T01 加了 `EXCLUSIONS['0802']` 但目录未加 ⇒ **该测试在 T01~T03 期间是红的**；反过来 `RANKING_ENDPOINTS` 与目录的相等断言要求两者同批 | **把目录条目的新增也挪到 T01**（与 EXCLUSIONS、端点同批）⇒ 消除窗口；或把 T01 拆成「EXCLUSIONS 与端点同批」并接受端点单独红 | T01 / T04 |
| **3** | **两个 `rotation` 字段口径不同源，是否登记为已知差异？** | 证据库 `selection.rotation`（源自骨架 `inRotation`，只认「解放军」全称）vs 院校库 `rotation`（源自 assemble 的 `MILITARY_PATTERN`，认「陆军」等简称）。0814 的陆军工程大学在骨架层被当「非军队」⇒ 证据库 count=**49** vs 院校库 poolSize=**47**。**既有 7 专业同样如此**（0808：50 vs 47） | **登记为已知差异，不修**（修了就破 R2/R3）。在验收说明里写明「两个 rotation 字段口径不同，比较时须指明是哪一个」 | 验收口径 |
| **4** | **19 所院校的 `links` 留空数组，是否可接受？** | 白名单过滤后（4 库池口径）：0802 = 39 所有校级链接 / 11 所空；0814 = 42 / 8。PRD P0-9 字面要求是「null 计数 = 0」（`[]` 满足），未要求「每所都有链接」 | **接受 `[]`**（不得编造 URL）；`notes` 标注「校级链接待人工核实补录」 | T05 |
| **5** | **`cdgdcSlug` 无法验证（HTTP 412）** | 教育部页对脚本返回 412，且 412 与 404 不可区分 ⇒ 无法用状态码判定 URL 正确 | **留空**（`source.discipline.url = ''`），或按命名规律填但标注「未经验证」；**不得**因填了而声称已核实 | T05 |
| **6** | **`tests/v4-tier-derive.test.ts:20` 的 TS6133 未使用 import** | system_design §0.1.5 记录的**既有**残留（`enabledDisciplineCodes` 声明未用） | 本轮**顺手删掉**（一行），使 R6 真正「0 error」 | T05 |
| **7** | **`fieldDirections` 各 6 条由谁写？** | PRD §1.7 要求**人工撰写**（脚本不推断）。机械/土木的 6 条方向需要真实学术内容 | **架构师起草 → PM/工程师核实**。**不得**由脚本生成 | T05 |
| **8** | **`disciplineSpecs.ts` 一次放全 5 条还是只放 2 条？** | 若只放 2 条 ⇒ 5 个脚本变成「2 条走配置 + 3 条走硬编码」的**双路径**，等于没收敛 | **一次放全 5 条**（0808/0811/1401 一并搬进来），既有 3 条的值逐字照抄 ⇒ 用 R1/R3 证明等价 | T02 |
| **9** | **10 所新院校的 `id` 为 null 会触发自检失败** | `assemble` 的 `selfCheck` 有「缺 id」断言 ⇒ 10 所新院校必须有 id。`ID_MAP` 现有 21 条**不含**这 10 所（我逐个 grep 过）。**补齐的 9 所的 id 已全部在 `ID_MAP` 里** | 必须新增 10 条 id；**取值须可核查**（校官网英文名缩写），不可臆造 | T02 |
| **10** | **合并后证据库 `selfCheck` 的新增说明文案** | merge 脚本 L282 按 `TODAY` 追加 selfCheck 键 | 沿用既有格式，**但不得覆盖既有 4 个 selfCheck 键** | T04 |
| **11** | **★ P0-24 的别名方向约束的落点** | 我实测：0814 的第四轮证据键是**「解放军理工大学」= A-**，项目校名是**「陆军工程大学」**；现有 `normSchool()` 匹配不上 ⇒ 现状下 `disciplineLevel = null`、intro 会写「未出现在官方名单中」——**这是错的**。而 `SCHOOL_ALIASES` 现有 5 条只覆盖「中国人民解放军XX」全称 ⇒ **不含「解放军理工大学」** | 建议：**新增 `'解放军理工大学': '陆军工程大学'` 到 `rankingSync.ts` 的 `SCHOOL_ALIASES`**，并**只在骨架层的「向第四轮名单查档位」方向**使用（**不得**用于 phase1 校名生成）。⚠️ **`tests/ranking-sync.test.ts:1139` 断言 `Object.keys(SCHOOL_ALIASES)).toHaveLength(5)` ⇒ 加条目后该断言必须同步改成 6** | T01 / T02 |
| **12** | **★ P0-21 的 `location` 多数值规则与 4 所多值院校** | 我实测（按 **id** 分组）：既有七库跨库 `location` 多值**恰好 4 所** —— `cqu`「重庆」×5 /「重庆·沙坪坝」×1；`sdu`「山东·济南」×4 /「山东·济南（另有威海、青岛校区）」×2；`xjtu`「西安」×4 /「陕西·西安」×2；`dlut`「大连」×3 /「辽宁·大连」×1 ⇒ 与 PM §4.9 一致 ✅。**`enName` 跨库多值 0 所**（PM 也这么说，我复核一致） | 按 PM 的多数值规则落地；**不得在阶段二顺手改既有七库的 location** | T05 |
| **13** | **★ P0-22 的断言 key 必须是 `id`** | 我实测：`brand` 跨库多值有 **3 所**（`njupt` / `ustb` / `guet`）—— 这是 PM 未提及的 ⇒ **若 P0-22 断言 `brand` 逐字相同，这 3 所会红** | ⚠️ 建议 P0-22 对 `brand` **按多数值规则**（同 `location`），或**只断言 `enName`/`location`**（PM 原文把 `brand` 列进去了，但 `brand` 的多数值口径 PRD 未定义）⇒ **需 PM 明确** | T05 |
| **14** | **★ P0-23 的证据文件双键** | 我实测：0814 证据**已经是 94 所**，且**没有「陆军工程大学」双键** ⇒ **P0-23 当前已满足**，**不需要回退动作** | 无需动作；但实现时**不得**再加双键 | T03（无需改动，仅核对） |

## 11. 共享知识（跨任务约定）

```
① 目录（public/disciplines.json）是「口径的唯一真值源」：
   ruankeSource / grasSubject / grasSubjectAvailable / bPlusExempt / order / library 全部只在这里声明。
   脚本与运行时都从这里读，禁止在脚本里重复声明（V4.32 已确立，本轮沿用）。

② EXCLUSIONS 是**代码常量**（src/lib/rankingSync.ts），不是数据字段。
   真值只在那里；disciplineSpecs.ts 只放镜像 + 断言防漂移。

③ 所有 API 响应使用 { code, data, msg } 信封；成功码是 200（不是 0），业务错误 code<0。

④ 所有日期用 ISO 8601；证据文件用 YYYY-MM-DD。

⑤ GRAS 内地序由 deriveChinaMainlandOrder(gras, 'mainland') 派生：
   输入 { world: string, school, region: '中国', province }；
   ⚠️ world 必须是接口原样的世界名次字符串（"51-75" 之类），传成 number 会丢信息；
   ⚠️ region 必须是 '中国'，传 {rank, school} ⇒ 静默算出 0 条（不报错）。

⑥ 档位五态固定：core / standard / basic / program101 / extended。
   目录 rankingPolicy.tier 与 src/lib/discipline.ts 的 TIER_FALLBACK_TEXT 必须逐字相等（有断言守护）。
   库内 scope.tier 是**第三份文案**，本轮沿用既有 3 库的写法，不改。

⑦ tier 是**运行时派生值**，禁止写进 universities-*.json（既有断言守护）。

⑧ strengths / links 必须是**数组**，null 会让 UniversityHeroCard 抛 TypeError（历史缺陷 E）。

⑨ 身份字段不得跨专业顺带复制学科专属内容：
   校级链接按白名单复用；学科专属链接按新专业重新确认（无来源则留空数组）。

⑩ 本轮界面上零新增：徽章类型、顺序、样式、占位符一律沿用既有 7 专业。

⑪ 快照不得落在 public/ 且不得用 .bak 后缀 —— 写 docs/evidence/rankings-snapshot-<stamp>.json。

⑫ 所有新脚本/断言的规模数字必须**从目录与证据库现场派生**，不得写死「50 所」「N=29」这类字面量
    —— 例外：本设计的验收判据里用精确等值断言，那是**验收标准**（写一次、跑一次）。
```

---

## 11.5 ★ 实现评审发现（2026-11-01 12:00 · 工程师并行开工后我实测复核）

> ⚠️ **本节是给工程师与 QA 的「开工前纠错清单」** —— 每一条都由我在**当前磁盘状态**上实测复现，
> 不是推断。**凡与主理人/PM 消息里的数字冲突，以本节为准**（我的消息里已逐条说明了冲突点）。

### 11.5.1 已确认「现状正确、无需改」的三件事

| # | 项 | 我的实测 |
|---|---|---|
| ① | **第四轮证据文件已是「原文名唯一键」** | 我实测 `fourth-round-evaluations.json`：**0814 = 94 所**、只有「解放军理工大学」= A-，**无「陆军工程大学」双键** ⇒ **PM v1.3 的 P0-23 已落地**（提交 `7a34910` 已回退）⇒ **证据文件不需要任何改动** |
| ② | **PM 的 raw 证据与既有三份完全同构** | 我逐层核对 `raw-0802-080201.json` / `raw-0814-081001.json` 的顶层键（`capturedAt`/`discipline`/`endpoints`/`counts`/`bcmr`/`bcsr`/`gras`）与行结构 ⇒ **与 `raw-0808-080601.json` 一致** ⇒ `fetch-bcsr-percentiles.mjs` 读得懂，**不需要重抓重算** |
| ③ | **既有 3 个新专业的库文件字节级可重建** | 我实测 `node scripts/assemble-new-libraries.mjs --write` 后 `git diff --stat -- public/` **为空** ⇒ 「加 8 处常量」这条路的回归面**可证为零**（§2.6 依据①） |

### 11.5.2 ⭐ 三处「消息里的数字与磁盘不符」—— 必须按我的实测

| # | 消息里的说法 | **我实测的磁盘事实** | 影响 |
|---|---|---|---|
| **A** | 主理人：「0814 第四轮 = **95 所**（含别名键「陆军工程大学」= A-）」 | **94 所，无双键**（提交 `7a34910` 已按 PM v1.3 回退） | ⇒ 证据文件**不动**；0814 的 4th 轮命中 **49/50** 靠**机制层归一**达成，**不靠数据侧双键** |
| **B** | 主理人：「百分位断言用『percentile 为 null 数 == notRanked 数』」 | **该等式在既有 7 库里只有 3/7 成立**（0810 8≠10、0839 21≠24、0816 7≠32、1401 0≠40）⇒ **PM v1.3 已修正为「单向蕴含」** | ⇒ **不要写等式断言**；写单向蕴含 + 计数（0802=48 / 0814=50） |
| **C** | 主理人：「链接白名单 = **7 种**校级」 | 我实测既有七库共 **60 种 label**，校级的有 **10 种**（多 3 种 VI 系统链接） | ⇒ 只列 7 种会**误丢**北邮/北科大的 VI 链接（§2.4） |

### 11.5.3 ⭐ 两处「断言对象在 v1.3 下已不存在」

| # | 消息里的说法 | 我实测的事实 |
|---|---|---|
| **D** | 主理人：「**0802 的北京邮电大学(C+)**、江南大学(C+) 必须 `inRotation: true`」 | v1.3 已把北邮**剔除** ⇒ 它**不在库里** ⇒ 断言它 `inRotation === true` 会失败（找不到该条目）<br>⇒ **0802 在库的 C+ 是 2 所：江南大学、天津工业大学**（天津工业大学第四轮 0802 = C+，N=29 才进榜） |
| **E** | 主理人：「0814 第四轮命中 48/50」 | **49/50**（P0-4b 归一修复后）—— 0814 未命中的只有 **1 所：中山大学** |

### 11.5.4 ⭐ P0-4b 归一机制：我实测的结论（回答主理人的两个问题）

**问题 1：现有机制是否已覆盖改名实体？** → **不覆盖**（我实测复现了缺陷）：
```
第四轮 0814 的键（normSchool 后）：「解放军理工大学」= A-   ← 唯一键
榜单侧 0814 的校名（normSchool 后）：「陆军工程大学」        ← 匹配不上
⇒ disciplineLevel = null（丢真实的 A- 档）
⇒ deriveIntro 会写成「未出现在教育部第四轮学科评估…官方名单中」—— 同一屏上直接矛盾
```
**问题 2：选 (a) 扩 `normSchool()` 还是 (b) `SCHOOL_ALIASES`？** → **选 (b)**，且**必须两侧同管线**：

```js
// ① src/lib/rankingSync.ts 的 SCHOOL_ALIASES 追加一条（真值只此一处）
'解放军理工大学': '陆军工程大学',   // 教育部第四轮 0814 原文旧名 → 项目现行名

// ② 骨架层：建表与查表两侧都过同一条管线
const canon = (name) => SCHOOL_ALIASES[normSchool(name)] ?? normSchool(name)
const levelByNorm = new Map(Object.entries(levelMap).map(([k, v]) => [canon(k), v]))
const level = levelByNorm.get(canon(s.school)) ?? null
```
⚠️ **只对一侧用别名仍匹配不上**（这是我实测踩到的：只把第四轮的键过别名表 ⇒ 0814 命中数仍是 48）。

**我实测的匹配数变化（护栏④，用绝对数断言）**：
```
专业   | 加别名前 | 加别名后 | 变化
0808   |   42    |   42    |  0   ✅ 不下降
0811   |   49    |   49    |  0   ✅ 不下降
1401   |    0    |    0    |  0   ✅ 不下降
0802   |   47    |   47    |  0   （0802 教育部用新名 ⇒ 本来就对）
0814   |   48    |   49    | +1   ★ 陆工大命中 A- ✅
```
⇒ 护栏断言用**绝对数**（`toBe(42)` / `toBe(49)` / `toBe(0)`），**不要用「49/49」的分母写法**。
⚠️ `tests/ranking-sync.test.ts:1139` 断言 `SCHOOL_ALIASES` 长度 = **5** ⇒ **加别名后必须同步改成 6**。

### 11.5.5 ⭐ 我实测发现的 QA fixture 缺陷（`tests/fixtures/phase2-first-batch.fixture.json`）

> ⚠️ **fixture 的绝大多数数字与我的复算完全吻合**（N=29/39、tier 两组、腿分布、轮播池、
> 4th 轮 47/50 与 49/50、`cPlusMustRotate` = 江南大学 + 天津工业大学、
> `exclusions` 两条、别名回归基线 42/49/0）—— **QA 的复算能力没问题**。
> **但 `linksPolicy` 那一段有一个会误导实现的缺陷。**

**缺陷：`schoolLevelWhitelist` 里的 2 个字面量在既有七库中根本不存在。**

| fixture 写的 | 既有七库真实出现的 | 真实出现次数 |
|---|---|---|
| `"VI 识别"` | `视觉识别系统（VI）` | 4 |
| `"视觉识别"` | `视觉形象识别系统` | 2 |
| （无对应项） | `形象识别` | 1 |

⇒ **「VI 识别」与「视觉识别」在既有七库中的真实出现次数都是 0** ⇒ 它们是**缩写而非真实 label**。
⇒ **若实现严格按 fixture 的白名单过滤，会误删 VI 链接**：
- **0802 / 0814 名单里的「北京科技大学」**（`links = 学校官网 / 视觉形象识别系统`）
  ⇒ 正确白名单保留 **2 条**，fixture 白名单只保留 **1 条**（丢了 VI 链接）。

**⚠️ 而且 `disciplineSpecificLabelPattern` = `(学院|系|学部|研究院|中心|实验室)` 也抓不到它** ——
「**系**统」里的「系」被当成「学系」⇒ `视觉识别系统（VI）` 与 `视觉形象识别系统` **都被误判为学科专属**
（`形象识别` 因不含「系」而侥幸通过）。
⇒ **两种判法在 0802/0814 上给出相同的计数（39 / 42）**，因为受影响的只有「北京科技大学」，
而它同时还有「学校官网」⇒ 计数不变 ⇒ **fixture 的 `expectedSchoolLevelLinkCount` 不会被这个缺陷打红**
⇒ **这就是它危险的地方：断言照样绿，但链接内容少了一条。**

**⇒ 修法（二选一，建议第 1 种）**：
1. **把 fixture 的 `schoolLevelWhitelist` 改成 10 个真实字面量**：
   `学校官网 / 研究生招生网 / 研究生院 / 学校章程 / 英文官网 / 本科招生网 / 招生信息网 /
   视觉识别系统（VI） / 视觉形象识别系统 / 形象识别`
   ⇒ 并加一条断言：「白名单每一条都必须在既有七库中真实出现过」（我实测这 10 条全部出现过）——
   **这条断言能防止此类问题再次发生**；
2. 或把正则改成 `(学院|学系|系$|学部|研究院|中心$|实验室)`（用 `系$` 锚定结尾，避免命中「系统」）
   —— 我实测：这样得到的集合与上表 **零差异**。

⚠️ **另外两个 fixture 缺陷（我实测复现）**：

**缺陷 2：`mustNotIncludeAutoRule` 含裸词 `"即剔"` ⇒ 会误伤合法注释。**
我实测（用 PM v1.3 §3.8.3 模板注释逐条检测）：
```
✓ 合格注释（我设计文档 §2.1.1 的那三条）：命中禁止词 = 0        ⇒ 安全
⚠ 误伤样本：「北京大学 —— 只命中 GRAS 一条腿即剔（BCSR/BCMR 均无记录）」→ 命中 ["即剔"]
⚠ 误伤样本：「单腿即剔：否。本条为人工判断。」              → 命中 ["单腿即剔","即剔"]
```
⇒ **「只命中 GRAS 一条腿即剔」恰是 PM v1.1 判据的原文表述** ——
工程师若顺手写进注释，**断言会变红，而注释本身其实是对的**（它描述的是事实，不是规则）。
⇒ **建议**：把裸词 `"即剔"` 从禁止列表里去掉，保留成串表述
（`档位低于 B 即剔` / `单腿即剔` / `GRAS 腿即剔` / `自动剔除` / `自动过滤`），
或改成「禁止**出现在『规则/一律/凡是/所有』等语境中**」的上下文判据。

**缺陷 3：`locationPolicy.majorityValueSchools` 里多了一个 `ecust`，且它不是「多值」。**
fixture 写 `{"cqu":"重庆","sdu":"山东·济南","xjtu":"西安","dlut":"大连","ecust":"江西·抚州"}`。
⇒ 我实测 `ecust`（华东理工大学）在既有七库的取值：
```
0816 → 「江西·抚州」   0811 → null（该库没填 location）
⇒ 非 null 的取值只有 1 个 ⇒ 它不是「跨库多值」，而是「一库有值、一库为 null」
⇒ **不属于「多数值规则」的适用范围**（PRD §4.9 的 4 所清单是 cqu / sdu / xjtu / dlut，我实测一致）
```
⇒ **⚠️ 但这个字段本身有价值**：「江西·抚州」是**唯一有值的来源** ⇒ 应按「唯一取值 ⇒ 直接沿用」处理。
⇒ **建议**：把 `ecust` 从 `majorityValueSchools` 移到另立的一节
（如 `singleValueSchools: { "ecust": "江西·抚州" }`，语义 = 唯一有值来源），避免与「多数值」混为一谈。

### 11.5.6 我已发给工程师的实现清单（与本节一致）

```
T01  src/lib/rankingSync.ts
     · EXCLUSIONS 加 2 个 key：'0802': ['北京邮电大学','北京大学']、'0814': ['电子科技大学']
       —— 只加条目，不改 exclusionSetFor 的函数逻辑，不引入任何按档位/腿数自动剔除的规则
     · SCHOOL_ALIASES 加 '解放军理工大学' → '陆军工程大学'（真值只此一处）
T02  scripts/build-new-library-skeletons.mjs
     · SPECS 加 2 条；normSchool 后接别名表（两侧同管线）；links 白名单过滤（仅 0802/0814）
T03  scripts/derive-new-disciplines.mjs → phase1-0802-n29.json / phase1-0814-n39.json（T01 之后跑）
T04  public/disciplines.json 加 2 条目 + RANKING_ENDPOINTS 加 2 条（必须同批）
     + scripts/merge-new-disciplines.mjs --write
T05  scripts/assemble-new-libraries.mjs：META 加 2 专业 + ID_MAP 加 10 条 → --write
```

## 12. 交付清单（工程师拿到手要产出的文件）

| 文件 | 状态 |
|---|---|
| `src/lib/disciplineSpecs.ts` | **新增** |
| `src/lib/rankingSync.ts` | 改：`EXCLUSIONS` +2、`RANKING_ENDPOINTS` +2（或 +5 全搬） |
| `scripts/fetch-new-disciplines.mjs` | 改：清单来源 |
| `scripts/derive-new-disciplines.mjs` | 改：清单来源 |
| `scripts/build-new-library-skeletons.mjs` | 改：清单来源 + **链接过滤** |
| `scripts/assemble-new-libraries.mjs` | 改：清单来源 + `META` +2 + `ID_MAP` +9 |
| `scripts/merge-new-disciplines.mjs` | 改：清单来源 |
| `public/disciplines.json` | 改：+2 条目 + `selection` 追加 |
| `public/discipline-rankings.json` | 改（脚本产出）：+2 条目 |
| `public/universities-0802.json` | **新增** |
| `public/universities-0814.json` | **新增** |
| `docs/evidence/raw-0802-080201.json` | 已存在（需校验） |
| `docs/evidence/raw-0814-081001.json` | 已存在（需校验） |
| `docs/evidence/phase1-0802-n29.json` | **新增** |
| `docs/evidence/phase1-0814-n39.json` | **新增** |
| `docs/evidence/skeleton-0802.json` | **新增** |
| `docs/evidence/skeleton-0814.json` | **新增** |
| `docs/evidence/bcsr-percentiles.json` | 改：+2 节 |
| `tests/qa/qa-v4-library-data.test.ts` | 改/加断言 |
| `tests/qa/qa-v4-multi-discipline-library.test.ts` | 改/加断言 |
| `tests/ranking-sync.test.ts` | 改/加断言 |
| `tests/helpers/discipline-expectations.ts` | 改/加 helper |

---

> **本文的实测声明**：§3 的全部数字、§2.4 的链接污染清单、§2.5 的身份池三口径、
> §2.6 的「重跑产物逐字节一致」结论、§6.3 的双写窗口分析，
> **全部由我在 2026-11-01 于工作树 `8705fcb` 上实测得出**，探针脚本见 `.vtmp/probe/`。
> 本轮**未修改任何被测文件**（工作树在收尾时 `git diff --stat` 为空）。
