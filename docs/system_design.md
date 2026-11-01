# 学习计划助手 · 多专业扩展 —— 数据契约修复方案 + 任务分解

> 架构师：高见远（Gao）　｜　日期：2026-11-01
> ⚠️ **状态描述的时间戳约定（PM 建议，已采纳）**：本文所有「当前状态」类描述**一律带实测时间戳**。
> 本轮已因版本错位多花一轮（PM 的 v2/v3 我引错、我的状态快照在并发修复后过时）⇒ **凡未标时间戳的状态描述，一律视为「可能已过时」，以实测为准。**
> 仓库：`D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\study-planner`
> 阶段：阶段一「收尾 WIP 三专业」→ 阶段二「新增工学大类专业」
> 本文是**架构方案**（不是需求定义）。所有结论均标注了**实测证据**，未实测处一律列入「待确认项」。

---

## 📌 版本与生效信息

| 项 | 值 |
|---|---|
| **文档版本** | **v1.0** |
| **生效时间** | **2026-11-01** |
| **最后修订** | 2026-11-01（主理人补版本头 + 落地状态回填） |
| **适用代码基线** | `study-planner` 4.5.3（提交区间 `2314a8e` ~ `9b5da6e`） |
| **配套文档** | 需求定义：`docs/多专业扩展需求定义-20261101.md`（v1.0） |

### ⚠️ 接手者必读（不读会做错的三件事）

1. **专业数已是 7 个，不是 4 个** —— 0810/0812/0839/0816（已上线）+ 0808/0811/1401（本轮收尾）。
   任何「四专业」字样的断言都是**过期断言**，须改为从 `public/disciplines.json` 动态推导。
2. **证据库的 `gras` 数组字段名是 `chinaMainlandOrder`，不是 `list`** —— 写错会让 GRAS 整条腿
   静默丢失（0811 曾因此复算只得 46 所，实为 51 所）。`computePhase1` 入口已加**抛错式护栏**，
   `src/types.ts` 已补该字段的类型声明。**改这个字段名务必先看 §1**。
3. **同步链的截断边界跟随「该专业自己的存储形态」**（§3.4 方案 D）—— 不是统一按 cutoff。
   既有四专业存截断态、新三专业存全量态，各自自洽。**不要"顺手统一"成一种**，
   那会让 0808/0811 的 14 所院校掉档、并抹掉「凭什么入选」的事实记录。

---

## 0. 阅读指引与核心结论速览

### 0.1 一句话结论

> **数据契约的正确形态是「既有 4 专业的 `gras.chinaMainlandOrder`」+「各专业各自的榜单 list 存储形态」。**
> 新 3 专业偏离了第一处（字段名，已修）。第二处的偏差**不是「该专业错了」，而是「同步链的截断边界假设错了」** —— 按 §3.4 的裁定（方案 D），同步链应让截断边界**跟随各专业自己的存储形态**，而不是硬编码 cutoff。
> ⭐ **最硬的一条论据（QA 提出，我独立复核确认）**：这不是「测试红不红」，而是**缺陷 A 的修复成果会被下一次同步抹掉** —— 用户点一次「同步排名」并确认写入，0811 刚被缺陷 A 救回来的 5 所院校里有 **4 所会被写回降级档位**（standard/basic → extended），且 `by` 列（凭什么入选）被改写。**D 是唯一「不引入新变更、且不抹掉既有修复」的方案。**
> ⚠️ 遗留的真正数据问题在别处：**既有 4 专业里有 9 所院校的 BCMR 评级因超出 cutoff 被隐藏而显示「无 BCMR 评级」**（0812 的重庆邮电大学 BCMR rank=45 grade=A）—— 这是**既有的事实性错误**，需 PM 在 §3.4.6 的 P2-a / P2-b 间拍板。

### 0.1.5 ⭐ 交付状态（**2026-11-01 02:05 实测** —— 全部 P0/P1 已闭环）

**我独立复跑的结果**（`npm run test:d-drive` 等价命令，2026-11-01 02:04:26 起跑）：

```
Test Files  87 passed (87)
     Tests  2013 passed (2013)
   FAIL 行数: 0
```

**⇒ 六个缺陷 + 两条新增验收项（P0-15 / P1-7）全部落地并通过验证。**

| 项 | 实测依据（2026-11-01 02:05） |
|---|---|
| **A** GRAS 字段契约 | 证据库 `gras.list` 残留 = **0**；7/7 专业复算 == 落盘 |
| **B** ruanke 徽章 | 0808 `51/51`（`year={2025:51}`、notRanked 2）、0811 `51/51`（`{2025:51}`）、1401 `50/50`（`{2026:50}`）—— **每个专业 year 单一取值** ✅ |
| **C** `.bak` 红线 | `public/*.bak` 数量 = **0** |
| **D** 空 BCSR URL | `electron/rankingSync.ts` + `scripts/sync-rankings.mjs` 双路径均已短路 |
| **E** `strengths` 崩溃 | 三库 `strengths` 非数组 = **0**、`links` 非数组 = **0**；`normalizeLibrary` 兜底在位 |
| **F** 同步链方案 D | `electron/rankingSync.ts:511-522` 的 `storedMax` + 三榜独立边界；dry-run **0 漂移** |
| **P0-15** 徽章措辞 | 7 专业首条院校徽章实测：1401「软科专业榜第 1」vs 其余「软科第 N」—— 明确可区分 |
| **P1-7** tooltip 单一真值 | `TIER_FALLBACK_TEXT`（`Record` 常量）+ 逐字一致性断言（`qa-v4-multi-discipline-library.test.ts:254`），我复跑该文件 **80/80 全绿** |

**⚠️ 唯一剩余项**（非缺陷，是改造残留）：
```
tests/v4-tier-derive.test.ts:20  error TS6133: 'enabledDisciplineCodes' is declared but its value is never read.
```
**⇒ 未使用的 import，删掉或用上即可**（该文件 mtime 02:02:56，说明是 QA 改造到一半的残留）。

> ⚠️ **关于测试数字口径（我与 PM 曾错位一次，此处留档）**：PM 报 `84 files / 1721 tests`，我报 `87 files / 2013 tests`。
> 我实测磁盘上 `tests/**/*.test.ts` = **87 个文件**（`find tests -name '*.test.ts' | wc -l` = 87），vitest 配置 `include: ['tests/**/*.test.ts']` 无排除项 ⇒ **87 是当前口径**。
> 差异原因推测为**复跑时点不同**（期间 QA 增删了测试文件/用例）。**⇒ 以后互相引用数字前必须各自复跑**，这是 PM 提的「版本错位」教训在测试数字上的具体表现。

### 0.2 缺陷全景（**2026-11-01 01:40 终版** —— 方案 D 已落地并验收）

| 编号 | 缺陷 | 严重度 | 状态 | 真实影响面 |
|---|---|---|---|---|
| **A** | `gras.list` vs `gras.chinaMainlandOrder` 字段名不一致 | P0 | ✅ **已修**（merge 脚本改字段名 + 重跑） | 复算路径 + 下次同步会丢 5 所（**不是**界面档位错误） |
| **B** | 三个新库 `ruanke` 字段缺失 | P0 | ✅ **已修**（51/51、51/51、50/50） | 软科徽章全消失 |
| **B′** | `ruanke` 库内口径分裂（per-entry 判定） | P0 | ✅ **已修**（改为 per-professional：0808 `year={2025}` 单一取值 + 2 条 `notRanked`） | 同库两套口径 |
| **C** | `public/discipline-rankings.json.bak` 违规 | P0 | ✅ **已修**（脚本改快照到 `docs/evidence/`） | 红线 |
| **D** | 空 BCSR URL 未短路（1401） | P0 | ✅ **已修**（`scripts/` 与 `electron/` 双路径） | 阻塞整条同步 |
| **E** | `strengths: null` → 渲染崩溃 | P0 | ✅ **已修**（数据层 `[]` + `normalizeLibrary` 运行时兜底） | 院校主卡片 TypeError |
| **F** | 同步链预截断假设错误 | P0 | ✅ **已修**（**方案 D**：截断边界跟随各专业存储形态） | 缺陷 A 成果会被下次同步抹掉 |
| **G** | 测试断言硬编码「4 专业」 | P0 | 🔴 **未修**（17 个失败，**零语义失败**） | 测试全绿阻塞发布 |
| **H** | 徽章文案跨专业歧义（1401 的「软科第 1」与 0810 同文本不同榜） | **P0-15** | 🔴 **未修** | 用户可见的事实歧义 |
| **I** | 档位 tooltip 硬编码，与 `rankingPolicy.tier` 双份真值 | **P1-7** | 🔴 **未修** | 图例与 tooltip 可能不一致 |

> ⚠️ **我复核期间有并发 agent 在同一工作树改动了文件**（`electron/store.ts`、`scripts/assemble-new-libraries.mjs`、`scripts/merge-new-disciplines.mjs`、`scripts/sync-rankings.mjs`、`electron/rankingSync.ts` 及三个 `universities-*.json`）。缺陷 A/C/D/E 在我复核过程中被修掉，测试失败数从 **36 → 26**。本文的所有结论均以**我最后一次实测（2026-11-01 01:05）**的磁盘状态为准，且**我不修改任何文件**。

### 0.3 PM 需求文档的三处需要修正

| PM 原文 | 我的实测 | 修正 |
|---|---|---|
| §0 表 E 行 + §1.2 P0-2：「`strengths` 是**显式 null**，0808 51/51、0811 51/51、1401 50/50 全为 null」 | 磁盘上 `strengths` **已经是 `[]`（空数组）**，不是 `null`。PM 附录 A3 的命令输出「null=0 / 空数组=51」与正文表格矛盾 | 正文表格的「null 全量」结论**已过时**（并发 agent 已修）。**但** `assemble-new-libraries.mjs` 的旧版本仍写 `strengths: null`，说明该修复发生在数据层而脚本层同步更新了 —— 需复核脚本当前状态（我复核时已是 `strengths: []`） |
| §4.2 R2：「1401 的 `ruanke` 回退取 **BCMR2026**，此时必须在文案中说明口径不同」 | ⚠️ **技术上可行但会造成库内口径分裂**：0808 骨架里 2 所（北京理工大学 bcmr=38、北京航空航天大学 bcmr=44）因不在 BCSR 榜上走了 `year: 2026` 分支 → **同一库内 49 条 year=2025 + 2 条 year=2026** | 见 §2.3「口径分裂」问题。建议 R2 增加第 4 条：**口径以专业为单位，不以条目为单位** |
| §3.3 + 附录 B 尾注：「0803 土木 BCSR 49 条、冠军华中科技大学」 | ⚠️ **数值对、学科标签错**：BCSR 0803 = 49 条、champion=华中科技大学 —— 但 **0803 = 光学工程**，不是土木工程（**PM 用接口自返的权威注册表发现，我已独立复核确认**） | ❌ **须改为 0814 土木工程**（BCSR 83 条 / BCMR `081001` 273 所 / GRAS AS0211 精确） |
| §3.2 第 3 行：「0805 材料科学与工程 → 本科专业码 **080401**」 | ✅ **PM 是对的，我错了** —— 我此前用「一级学科码推导本科专业码」导致误判（软科 BCMR 码既非国标本科码也非一级学科码）。**权威注册表实测：080401 = 材料科学与工程（136 所，冠军上海交大 A+）；080501 = 能源与动力工程（106 所，冠军西交）** | **维持 `080401` 不变** —— 我的原修正作废 |
| §3.2 第 4 行：「0809 电子科学与技术 → GRAS 设「电子科学与技术」学科 → 三榜齐备」 | ❌ GRAS 57 学科里**没有**「电子科学与技术」（我逐条核对 AS02 的 24 个学科）；最近邻是 `AS0214 纳米科学与技术`（子方向，口径不等同） | 0809 是**双榜专业**，需写最近邻提示 |
| §3.2 第 5 行：「0807 动力工程与工程热物理 → GRAS 设该学科 → 三榜齐备」 | ❌ GRAS 里**没有**「动力工程与工程热物理」，但**有 `AS0215 能源科学与工程`** | 0807 是**双榜专业**，最近邻 AS0215 |
> **4 个精确对应**（0802 机械 / 0814 土木 / 0805 材料 / 0830 环境）+ **2 个最近邻**（0807 动力 / 0809 电子）+ **1 个名字近似**（备选 0817 化学工程与技术）
> **⇒ 三级口径标注（PM 采纳我提出的细分）**：**精确** / **最近邻** / **名字近似** —— 0817 单独标注，不与 0807/0809 同级

---

# Part A · 系统设计

## 1. 缺陷 A 的数据契约修复设计（核心产出）

### 1.1 事实基线（我实测）

```
public/discipline-rankings.json 各专业 gras 对象键（修复前）：
0810  subject,subjectCode,chinaMainlandOrder,hkmoNotInMainlandOrder,note
0812  subject,chinaMainlandOrder,note
0839  subject,note                              ← 无任何序数组（GRAS 无此学科）
0816  subject,nearestSubject,note                ← 同上
0808  subject,nearestSubject,note,list           ← list=[]（空）
0811  subject,nearestSubject,note,list           ← list=79 条
1401  subject,nearestSubject,note,list           ← list=[]（空）
```

`src/lib/rankingSync.ts:855`（唯一实现）：

```ts
const grasList = discipline.gras?.chinaMainlandOrder ?? []
```

### 1.2 「谁才是应然的契约」—— 这个问题必须先答，否则方案选型无意义

我逐条核对了**六条独立证据链**，全部指向同一个结论：

| # | 证据 | 指向 |
|---|---|---|
| 1 | `computePhase1` 的输入类型 `SyncDisciplineInput.gras` 只声明 `chinaMainlandOrder` 一个数组字段 | 既有 4 专业 |
| 2 | `src/lib/rankingSync.ts` 是**规则 2/3/4 的唯一实现**，文件头注释明写「本文件是规则 2/3/4 的唯一实现，供离线同步脚本与单测共用」 | 既有 4 专业 |
| 3 | `scripts/sync-rankings.mjs:299` 构造 `computePhase1` 入参时写的是 `gras: { chinaMainlandOrder: grasT }` —— **年度同步脚本（唯一写盘方）产出的就是这个字段名** | 既有 4 专业 |
| 4 | `electron/rankingSync.ts`（App 内同步入口）同样只构造 `chinaMainlandOrder` | 既有 4 专业 |
| 5 | `src/types.ts` 的 `DisciplineRankings` 类型里 `disciplines[].gras` **根本没有声明**（只有 `bcmr`），说明 `gras` 的字段名**没有被类型契约保护**，靠约定 | 需补类型（见 §1.6） |
| 6 | `deriveChinaMainlandOrder` 的返回类型 `ChinaMainlandOrderEntry` 注释写「**与数据文件 `gras.chinaMainlandOrder[]` 同构**」 | 既有 4 专业 |

**结论：`gras.chinaMainlandOrder` 是应然契约。`gras.list` 是新 3 专业的生成脚本引入的一次性偏离。**

**但主理人提示的「0839/0816 本就没有 GRAS 数据（字段缺失），说明既有代码对此已容错」这一条，需要精确化：**

- 0839/0816 的情况是 **`gras` 对象存在，但「序数组」这个键不存在**（`{subject, note}` / `{subject, nearestSubject, note}`）。
- 这是 **「可选字段缺省」**，不是「另一种字段名」。`computePhase1` 的 `?? []` 正是为这种「键不存在」设计的。
- 0811 的情况是 **「键存在但名字不同」** —— `?? []` 完全不触发，数组被静默丢弃。
- ⇒ **0839/0816 的容错与 0811 的缺陷是两回事**。前者是设计内的，后者是设计外的静默数据丢失。
- ⚠️ 特别地，**0808 与 1401 的 `gras.list` 是空数组 `[]`**。这意味着它们是「静默无数据」而非「静默错数据」—— 0808/1401 无 GRAS 学科（无序可采），所以 `list: []` 语义上恰好无害。但字段名依然是错的，且**下一次给 0808/1401 补 GRAS 数据时**会立刻踩坑。

### 1.3 方案对比

| 维度 | **A1** 改 `computePhase1` 兼容读 `gras.list` | **A2** 改 `merge-new-disciplines.mjs` + 重生成证据库，统一写 `chinaMainlandOrder` | **A3** 两者都做（数据统一 + 代码层容错读两个字段名） |
|---|---|---|---|
| 改动面 | 1 处代码（`rankingSync.ts:855`） | 1 处脚本 + 1 次重生成（证据库） | A1 + A2 |
| 修好「当前 0811 复算」吗 | ✅ 是（`?? ` 改成 `?? ` 两个字段） | ✅ 是 | ✅ 是 |
| 修好「下次同步会不会毁数据」吗 | ⚠️ **部分**。同步脚本写的是 `chinaMainlandOrder`，读的是 `gras.list` → **仍然丢 5 所** | ✅ 是 | ✅ 是 |
| 引入第二套口径吗 | ❌ **是**（`list` 与 `chinaMainlandOrder` 并存，长期漂移） | ✅ 否 | ❌ **是**（代码里两套并存） |
| 与「唯一实现」铁律冲突吗 | ❌ 冲突（`computePhase1` 要同时懂两个字段名） | ✅ 不冲突 | ❌ 冲突 |
| 类型契约保护 | ❌ `types.ts` 里 gras 未声明，两个字段都无保护 | ✅ 同左，但脚本单一出口 | ❌ 同左 |
| 未来新增专业踩坑概率 | 高（脚本仍写 `list`，代码仍优先读 `chinaMainlandOrder`） | 低（脚本是唯一出口，改一处即可） | 中（代码容错会**掩盖**脚本继续写错） |
| 工作量 | 最小 | 中（需重跑 merge 脚本，产出可 diff） | 最大 |

### 1.4 推荐方案：**A2 为主 + A3 的「反向形态」作为防回归护栏**

**推荐 = A2（数据统一到 `chinaMainlandOrder`）+ 一条「生成器单一出口 + 类型契约补齐」的防回归护栏。**

**明确否决 A1 作为主方案**，理由三条：

1. **A1 只治标不治本，且掩盖了根因**。同步脚本（唯一写盘方）写 `chinaMainlandOrder`，复算方读 `gras.list` —— A1 让复算方同时接受两个名字，等于**把生成器的 bug 永久固化成「合法契约」**。下一次新专业仍会写 `list`，而由于代码容错，**测试不会红、数据不会错、直到某天有人只改了一侧**。
2. **A1 与项目既有铁律直接冲突**。`rankingSync.ts` 的文件头自述「本文件是规则 2/3/4 的**唯一实现**」；一个「唯一实现」同时接受两个字段名，等于承认有两套输入格式。
3. **A1 制造静默失败**。项目对脏数据的既定策略是「**宁可整轮同步失败，也不产出一份悄悄少了几所校的名单**」（`rankingSync.ts` 归一化层注释原文）。`?? []` 静默吞掉 79 条数据，正是这条策略要杜绝的。

**A2 的具体动作：**

| 步骤 | 动作 | 校验点 |
|---|---|---|
| A2-1 | `scripts/merge-new-disciplines.mjs` 的 `buildEntry()`：`gras: { subject, nearestSubject, note, list: grasList }` → `gras: { subject, nearestSubject, note, chinaMainlandOrder: grasList }` | 字段名与 `computePhase1` 入参类型逐字一致 |
| A2-2 | 补 `src/types.ts` 的 `DisciplineRankings.disciplines[].gras` 声明：`{ subject?: string \| null; subjectCode?: string \| null; nearestSubject?: { subject: string; worldNo1_2026?: string \| null } \| null; chinaMainlandOrder?: GrasOrderEntry[]; note?: string }` | **这一步是防回归的关键**：目前 `gras` 在 `types.ts` 里完全没声明，等于「任何字段名都没人管」 |
| A2-3 | 重跑 `node scripts/merge-new-disciplines.mjs --write`，重生成 0808/0811/1401 三条 | 落盘后 `gras.list` 在整个证据库中出现 **0** 次 |
| A2-4 | 复算验证 | `computePhase1` 对 7 个专业复算结果与落盘 `selection.phase1.schools` **逐条深度相等**（我已实测：改名后 **7/7 全部 identical=true**） |

**A2-4 的实测证据（我亲自跑过）**：

```
// 方案 A2 模拟：把 gras.list 改名成 gras.chinaMainlandOrder 后重跑复算
0810 computed 51 stored 51 identical= true
0812 computed 51 stored 51 identical= true
0839 computed 50 stored 50 identical= true
0816 computed 50 stored 50 identical= true
0808 computed 51 stored 51 identical= true
0811 computed 51 stored 51 identical= true   ← 修复前是 46≠51
1401 computed 50 stored 50 identical= true
```

**防回归护栏（替代 A1 的「代码容错」）—— 我推荐的 A3 形态：**

不是在 `computePhase1` 里加 `?? gras.list`，而是加一条**会红、会定位**的断言：

```ts
// src/lib/rankingSync.ts —— computePhase1 入口
// ⚠️ 反回归护栏：若 gras 对象出现 list 键，说明生成脚本又写错了字段名。
//    这里**显式抛错**（而不是容错读它）：字段名漂移是生成器 bug，
//    静默容错会让它变成「合法契约」，掩盖真因。
if (discipline.gras && 'list' in discipline.gras) {
  throw new Error(
    `[rankingSync] ${code} 的 gras 使用了废弃字段名 "list"，应统一为 "chinaMainlandOrder"` +
    `（生成方：scripts/merge-new-disciplines.mjs）`
  )
}
```

**为什么「抛错」优于「容错」**：它把「字段名漂移」从一个**静默的数据丢失**变成一个**显式的、指名道姓的失败**，且错误信息直接指向根因文件。这既守住了「唯一实现」和「字段名唯一」，又提供了 A1 想要的那层保护。

### 1.5 `nearestSubject` 字段：保留，但归一化为「可选 + 显式 null」

**现状**（实测）：

| 专业 | `subject` | `nearestSubject` | 语义 |
|---|---|---|---|
| 0810 | 「通信工程」 | （无此键） | 有精确 GRAS 学科 |
| 0812 | 「计算机科学与工程」 | （无此键） | 有精确 GRAS 学科 |
| 0839 | `null` | （无此键） | GRAS 无此学科，且**无同义学科**（note 明写「也不以邻接学科冒充」） |
| 0816 | `null` | `{subject:'遥感技术', worldNo1_2026:'武汉大学'}` | GRAS 无此学科，**有**最近邻 |
| 0808 | `null` | `{subject:'电力电子工程（AS0202）', worldNo1_2026:null}` | 同上 |
| 0811 | 「控制科学与工程（AS0205）」 | `null` | **有精确 GRAS 学科**（字段存在但值 null） |
| 1401 | `null` | `null` | GRAS 无此学科，且无最近邻 |

**问题**：`nearestSubject` 在 0816/0808/1401 是**对象**、在 0811 是 `null`、在 0810/0812/0839 是**键不存在**。三种形态。

**推荐**：**保留该字段，不删**。理由：

1. 它承载了「GRAS 缺项时的最近邻提示」，是 **0816 既有实现的一部分**，有产品价值（`disciplines.json` 的 `note` 与 `src/lib/discipline.ts` 的 `GRAS_NEAREST_NEIGHBOR` 都引用了它）。
2. 它**不参与任何计算**（`computePhase1` 不读它，`tierOf` 不读它）—— 是纯元数据，字段名漂移**无数据风险**。

**归一化建议（低优先、不阻塞）**：

| 形态 | 归一目标 | 理由 |
|---|---|---|
| `nearestSubject` 键不存在（0810/0812/0839） | **保持键不存在** | 「有精确学科」或「无学科也无邻居」两种情形都无需该键；保持缺省最省事 |
| `nearestSubject: null`（0811） | **改为键不存在** | 0811 有精确学科 AS0205，`nearestSubject: null` 是「无最近邻」的语义噪音 |
| `nearestSubject: {...}`（0816/0808/1401） | **保持对象**；1401 的 `null` 改键不存在 | 有最近邻才写对象 |

⚠️ **但这是「形态统一」的洁癖，不是 bug**。`normalizeDiscipline` 之类的归一化函数**不读 `gras` 对象**（它在 `discipline-rankings.json` 里，`src/types.ts` 的 `DisciplineRankings` 类型里 `gras` 未声明）。**本轮不做**，列入 P2。若要做，必须先在 `types.ts` 声明 `gras`（A2-2 已包含），否则归一化无类型依据。

### 1.6 `nearestSubject` 与 `GRAS_NEAREST_NEIGHBOR` 的**双份真值**问题（主理人明确点名）

**主理人问**：`src/lib/discipline.ts:335` 的 `GRAS_NEAREST_NEIGHBOR` 目前只有 `'0816'` 一条，0808 与 1401 同样无 GRAS 对应学科，是否要补？现有 0808/0811/1401 的 `note` 已写了最近邻说明，但代码里的最近邻映射缺失，二者不一致。

**我实测的完整事实**：

```
src/lib/discipline.ts:335
export const GRAS_NEAREST_NEIGHBOR: Record<string, string> = {
  '0816': '国际化口径最接近的是「遥感技术」（2026 全球第 1 = 武汉大学），两者并非同一学科，故不并入国内序。'
}
```

而 `grasNotice()` 的判定是 `d.grasSubjectAvailable === false` → 命中 0839 / 0816 / 0808 / 1401 **四个**专业。其中：

- **0839**：`nearestSubject` 键不存在、`note` 明写「也不以邻接学科冒充」→ **本来就无最近邻，正确**。
- **0808**：`nearestSubject = {subject:'电力电子工程（AS0202）', worldNo1_2026:null}`、`note` 明确说明「最接近的是 AS0202 电力电子工程，但电力电子只是电气工程的子方向…故不并入国内序（仅作文字提示）」→ **有最近邻说明，代码里缺失 = 不一致，应补**。
- **1401**：`nearestSubject = null`、`note` 写「GRAS 2026 的 57 个学科中**没有「集成电路」相关学科**」→ **无最近邻，正确**（GRAS 57 学科里确实没有半导体/集成电路类学科，我已核对完整名单，见 §3.4）。
- **0811**：**有精确 GRAS 学科 AS0205**，`grasSubjectAvailable: true` → `grasNotice` 不命中 → **不在范围内**。

**结论：应补的只有 0808 一条。**

**但我要指出一个更深的问题：`GRAS_NEAREST_NEIGHBOR` 与 `gras.nearestSubject` 是同一事实的两份真值。**

| 位置 | 内容 | 覆盖 |
|---|---|---|
| `discipline-rankings.json` 的 `gras.nearestSubject` | 0808 / 0816 有 | 数据层 |
| `disciplines.json` 的 `note` | 全部 7 个专业都有散文说明 | 目录层 |
| `src/lib/discipline.ts` 的 `GRAS_NEAREST_NEIGHBOR` | **仅 0816** | 代码层 |

**而 `src/lib/discipline.ts` 是渲染层唯一读证据库的地方（`tierOf`），却唯独不读 `gras.nearestSubject`。**

**推荐（分层，避免过度设计）**：

- **本轮（P0/P1）**：**补 `GRAS_NEAREST_NEIGHBOR['0808']`** 一条，文案与 `disciplines.json` 的 0808 `note` 逐字对齐。成本 1 行，收益是消除用户可见的不一致（切到 0808 会看到「该学科不在世界一流学科排名的 57 个学科之列。」但**看不到**「最近邻是电力电子工程」这段关键澄清）。
  - 文案建议：`'国际化口径最接近的是「电力电子工程」（AS0202），但它是电气工程的子方向、并非同一学科，故不并入国内序，仅作文字提示。'`
  - ⚠️ `worldNo1_2026` 在 `discipline-rankings.json` 里是 `null`（实测），所以文案**不得**写「全球第 1 = XXX」——那会是无源断言。
- **P2（架构优化）**：把 `GRAS_NEAREST_NEIGHBOR` 从代码常量改为**从证据库 `gras.nearestSubject` 读取**，让数据层成为唯一真值。这需要：
  1. `src/types.ts` 补 `gras` 声明（= A2-2）；
  2. `grasNotice()` 增加 `rankings` 入参；
  3. `SettingsView.tsx:1192` 的调用点传 `rankings`。
  - ⚠️ **但注意**：`discipline.ts` 是**纯函数层**、**禁止 import electron**、且渲染层目前拿不到证据库对象（`discipline.ts` 的 `tierOf(rankings, ...)` 是**由调用方传入** `rankings` 的 —— 说明数据是可传入的）。所以技术上可行，**不需要**在 lib 层读文件。**但**这会改 `grasNotice` 的签名 → 影响 `SettingsView.tsx` 与 `tests/v4-discipline.test.ts` → 属于有成本的改动，**本轮不做**。

### 1.7 缺陷 A 修复的验收标准

| ID | 验收项 | 判定方法 | 门槛 |
|---|---|---|---|
| A-V1 | 证据库无 `gras.list` | `grep -c '"list"' public/discipline-rankings.json` 在 gras 语境下 | gras 语境下 **0** |
| A-V2 | 7 个专业复算一致 | `computePhase1` 逐专业复算 vs 落盘 | **7/7 深度相等** |
| A-V3 | 0811 不丢 5 所 | 落盘含四川大学/青岛大学/浙江工业大学/江苏大学/中山大学 | 5/5 在，**51 所** |
| A-V4 | 类型契约补齐 | `src/types.ts` 声明 `gras` | 有声明 |
| A-V5 | 防回归护栏 | 注入一个带 `list` 的输入 | **抛错**且信息含 `chinaMainlandOrder` |

---

## 2. 缺陷 B（ruanke 缺失）的补数方案

### 2.1 主理人的三个问题，逐个实测回答

#### Q1：`ruanke` 的数据源在哪（证据库的 bcmr/bcsr/gras 名次？还是需另取）？

**实测结论：`ruanke` = BCSR（软科中国最好学科排名）的一级学科名次 + 百分位段，与 BCMR / GRAS 无关。**

我用「库内 `ruanke.rank` ↔ 证据库 `bcsr.list[].rank` ↔ 线上 BCSR API」三方交叉对拍（脚本实测，非推测）：

```
0810  库有 ruanke 51/51；与证据库 bcsr.list 同名同序匹配 29 条，
      其中 rank 完全一致 29 / 不一致 6；与线上 BCSR API 对拍：完全一致 40 / 不一致 2 / 库有API无 1
0812  库有 ruanke 51/51；证据库 bcsr.list 匹配 31 / 一致 31 / 不一致 13；线上 API：一致 35 / 不一致 0
0839  库有 ruanke 50/50；证据库 bcsr.list 匹配 27 / 一致 27 / 不一致 5；线上 API：一致 25 / 不一致 3
0816  库有 ruanke 32/50；证据库 bcsr.list 匹配 28 / 一致 25 / 不一致 3；线上 API：一致 0 / 不一致 23
```

**决定性证据（0810 逐条抽样）**：

```
清华大学  ruanke={rank:6, percentile:'前7%', year:2025}  |  bcsr.rank=6   |  bcmr.rank=null
北京邮电大学 ruanke={rank:3, percentile:'前3%', year:2025} |  bcsr.rank=3   |  bcmr.rank=2
上海交通大学 ruanke={rank:7, percentile:'前7%', year:2025} |  bcsr.rank=7   |  bcmr.rank=null
电子科技大学 ruanke={rank:6...}  ruanke.rank=2            |  bcsr.rank=2   |  bcmr.rank=4
```

**`ruanke.rank` 恒等于 BCSR 的 `rank`，与 BCMR 无关**（电子科技大学 BCMR=4 但 ruanke=2=BCSR）。0816 的「不一致 23 条」全部是 `percentile` 差异（0816 库里的 percentile 全为 `null`，而线上 API 返回 `前2名`/`前7%` 等）—— 见 §2.4。

**更权威的证据**：`public/universities-0810.json` 的 `source.ruanke` 字段逐字写着：

```json
"ruanke": {
  "name": "软科中国最好学科排名 2025 · 信息与通信工程",
  "publisher": "上海软科教育信息咨询有限公司",
  "url": "https://www.shanghairanking.cn/rankings/bcsr/2025/0810",
  "publishedAt": "2025-10-15",
  "note": "共 99 所高校上榜（发布该学科排名前 50% 的高校）。名次与百分位段均取自榜单原文；天津大学名次 41 的百分位段为按规则推算（官网仅公开前 30 名层次），已标 percentileInferred。中国科学院大学未出现在该榜单中。"
}
```

**⇒ `ruanke` 的语义 = 「软科中国最好学科排名（BCSR）某一级学科的全国名次 + 层次百分位段」。「软科第 N」这个徽章文案是准确的（BCSR 确实也是软科发布的）。**

#### Q2：`0810` 的 ruanke 是 `{rank, percentile, year: 2025}` 而 BCMR 是 2026 —— 年份口径是什么？rank 是哪个榜的名次？

**答：`year` = BCSR 榜单的发布年份 = 2025；`rank` = BCSR 名次。**

- `year: 2025` 对应 BCSR 的 `target_yr=2025`（`scripts/sync-rankings.mjs` 的 `BCSR_TARGET_YEAR = 2025`）。
- **BCMR 是 2026，但它根本不参与 `ruanke`** —— 两者是不同榜单，`ruanke` 只取 BCSR。
- 所以「2025 vs 2026」**不是矛盾**，而是「`ruanke` 属于 BCSR 家族（2025 版），不与 BCMR（2026 版）混用」。
- ⚠️ 但这带来一个**必须澄清的 UI 陷阱**：`SettingsView.tsx:1767` 硬编码「软科名次为 2025 中国最好学科排名」—— 对 0810/0812/0839/0816/0808/0811 成立，**对 1401 不成立**（1401 无 BCSR 榜）。PM §5.3 已识别此点，我确认：**属实，必须改为按专业动态取值**。

#### Q3：`src/types.ts` 的 `RuankeRank` 与 `electron/universityService.ts` 的徽章逻辑，推出 ruanke 应该从哪个字段填充？

**`src/types.ts:452`（实测原文）**：

```ts
/** 软科中国最好学科排名（主展示指标） */
export interface RuankeRank {
  rank: number | null          // 全国名次；未上榜为 null
  percentile: string | null    // '前3%' / '前7%' / '前12%' / '前20%' / '前30%'
  year: number                 // 榜单年份，2025
  percentileInferred?: boolean // true = 百分位段为推算值待复核（天津大学 41 名）
  notRanked?: boolean          // true = 该校未进入该榜（中国科学院大学）
}
```

**`electron/universityService.ts:158`（实测原文）**：

```ts
const rk = uni.ruanke
if (rk && rk.notRanked !== true && typeof rk.rank === 'number' && Number.isFinite(rk.rank)) {
  const inferred = rk.percentileInferred === true
  const text = rk.percentile ? `软科第 ${rk.rank} · ${rk.percentile}${inferred ? ' *' : ''}` : `软科第 ${rk.rank}`
  badges.push({ kind: 'ruanke', text, tone: 'solid', ...(inferred ? { title: '百分位段为推算值待复核' } : {}) })
}
```

**推导结论（三个字段的填充规则）**：

| 字段 | 填充来源 | 规则 |
|---|---|---|
| `rank` | **BCSR 的 `rank`**（证据库 `disciplines[code].bcsr.list[].rank`） | 该校在 BCSR 榜上 → 数字；不在榜上 → `null` |
| `year` | **2025**（BCSR 榜单年） | 恒为 2025（除非未来 BCSR 换版） |
| `percentile` | **BCSR 的 `rankPctTop`**（实测线上 API 确有此字段） | 可为 `null`（见 §2.4） |
| `notRanked` | 该校不在 BCSR 榜上 | `true` |
| `percentileInferred` | 百分位段为**推算值**时 | `true`（0810 的天津大学是唯一先例） |

**⇒ 结论：`ruanke` 应从「证据库 `bcsr.list`」填充，而不是从 `bcmr.list`。**

#### ⭐ 关键发现：证据库 `bcsr.list` 就是现成的 ruanke 数据源，**且不需联网**

**但是** —— 证据库的 `bcsr.list` **按 cutoff 截断**（0810 的 bcsr.list 只有 35 条，而 BCSR 榜实际有 99 所）！这意味着：

| 0810 | `ruanke.rank` 有值的条数 | 证据库 `bcsr.list` 覆盖 | 差额 |
|---|---|---|---|
| 0810 | 41 条有 rank（另 10 条 `notRanked`） | 35 条 | **6 条落榜外**（天津大学 rank=41、南开大学 rank=48 等） |
| 0812 | 36 条有 rank（另 15 条 notRanked） | 44 条 | 覆盖内 |
| 0839 | 26 条有 rank（另 24 条 notRanked） | 33 条 | 覆盖内 |
| 0816 | 28 条有 rank（另 4 条 notRanked） | 28 条 | 覆盖内 |

**0810 有 6 条 `ruanke.rank` 超出证据库 `bcsr.list` 的截断范围**（因为 cutoff=35，但 ruanke 取的是「上榜院校的全部名次」，不受 cutoff 约束）。

**⇒ 所以「补 ruanke」需要区分两种情况：**

| 专业 | 库里需要的 ruanke 条数 | 证据库 bcsr.list 能覆盖 | 缺口 |
|---|---|---|---|
| **0808** | 51 条（全部） | **49 条**（BCSR 0808 榜共 60 所，cutoff=46 → 证据库存 60 条**全量**） | **0**（证据库 bcsr.list=60 条，**未截断**，覆盖全部 51 条库内院校） |
| **0811** | 51 条（全部） | **51 条**（证据库 bcsr.list=100 条全量） | **0** |
| **1401** | 无 BCSR 榜 | 0 | 走 BCMR 回退 |

**实测确认**：0808 的 51 条中，**49 条在 BCSR 0808 榜上**（`bcsr.rank` 有值），**2 条不在**（北京理工大学、北京航空航天大学 —— 我核对 `docs/evidence/raw-0808-080601.json` 的 bcsr 全量 60 条确认这两所确实不在榜上）。

### 2.2 补数方案：**数据已在手，只差字段传递**（与 PM §4.2 的判断一致，且我确认无误）

**根因（实测定位）**：`scripts/build-new-library-skeletons.mjs:63-68` **已经正确生成了 ruanke**：

```js
/** ruanke：0808 / 0811 取 BCSR2025 一级学科名次；1401 无 BCSR → 取 BCMR2026 专业榜名次 */
ruanke:
  s.bcsr != null
    ? { rank: s.bcsr, percentile: null, year: 2025 }
    : { rank: s.bcmr, percentile: null, year: 2026 },
```

**实测骨架文件**：`skeleton-0808.json` 51/51 有 ruanke、`skeleton-0811.json` 51/51、`skeleton-1401.json` 50/50 —— **数据一条不缺**。

**丢失点**：`scripts/assemble-new-libraries.mjs` 的 `buildUniversity()`（实测 292-320 行）**返回的对象里根本没有 `ruanke` 这个键**。它构造了 18 个字段，`ruanke` 不在其中。

**⇒ 修复 = 在 `buildUniversity()` 的返回对象里补一行 `ruanke: raw.ruanke ?? null`，然后重跑 assemble 脚本。全程无需联网。**

**但**：`buildUniversity()` 里还有两处**必须一起修**的同类问题（同一函数、同一类 bug）：

| 字段 | 骨架里是什么 | assemble 输出是什么 | 后果 |
|---|---|---|---|
| `ruanke` | `{rank, percentile, year}` | **键缺失** | 徽章消失 |
| `strengths` | `null` | `null`（旧版）/ `[]`（已修） | `.length` 崩溃（已修） |
| `links` | `ident.links` | `ident.links ?? null` | 12/10/7 条 `null` → `.length` 崩溃（**已由 `electron/store.ts` 兜底修掉**） |
| `location` / `enName` | `ident.location` / `ident.enName` | `?? null` | 12/10/7 条 `null`（类型契约声明 `location: string` 非空，**矛盾**） |

**⇒ 强烈建议在 `buildUniversity()` 后加一条「字段键集合自检」**（PM §1.3 P1-3 提了，我确认必要且成本低）：

```js
// ★ 字段键集合必须与 0810 基线库完全一致 —— 少一个键就会让消费点静默拿到 undefined。
//   这条自检是「同类问题不再复发」的护栏：上一次 ruanke 就是这样丢的（骨架有、输出无）。
const BASELINE_KEYS = ['id','name','enName','motto','location','inRotation','disciplineLevel',
  'qsRank','qsRankBand','brand','colorSource','colorCalibrated','intro','strengths','links','notes','ruanke']
for (const u of universities) {
  const missing = BASELINE_KEYS.filter((k) => !(k in u))
  if (missing.length) {
    console.error(`✗ ${code}：${u.name} 缺少字段 ${missing.join(', ')} —— 拒绝写盘`)
    process.exit(1)
  }
}
```

### 2.3 ⭐ 口径分裂问题：PM 的 R2 规则需要增加第 4 条

**PM 的 R2 规则**：
1. 优先取 BCSR2025 一级学科榜名次（`year: 2025`）
2. 无 BCSR 榜时（1401）回退取 BCMR2026（`year: 2026`），文案须说明口径不同
3. 未进榜时 `notRanked: true`

**问题**：规则 2 是**按条目**（per-entry）判定「有无 BCSR」。实测后果：

```
skeleton-0808.json 的 ruanke.year 分布：{ "2025": 49, "2026": 2 }
  → 北京理工大学（BCSR 0808 榜无，BCMR=38）→ year 2026
  → 北京航空航天大学（BCSR 0808 榜无，BCMR=44）→ year 2026
```

**⇒ 同一个院校库里，49 条是「BCSR 学科榜名次（2025）」、2 条是「BCMR 专业榜名次（2026）」。用户看到「软科第 38」无法判断这是哪个榜的名次 —— 而项目铁律正是「两套口径不混用」。**

**推荐：R2 增加第 4 条 ——「口径以专业为单位，不以条目为单位」**：

> **4. 同一专业内，`ruanke` 的榜单口径必须唯一。**
> - 专业有 BCSR 榜 → 全部条目用 BCSR（`year: 2025`）；不在 BCSR 榜上的条目写 `{rank:null, percentile:null, year:2025, notRanked:true}`，**不回退到 BCMR**。
> - 专业无 BCSR 榜（1401）→ 全部条目用 BCMR（`year: 2026`），且**必须**在 `fieldNotes.ruanke` / `scope.statement` / 设置页说明「本专业无 BCSR 学科榜，此处为 BCMR 专业榜名次，口径与其它专业不同」。

**这条规则直接消除了 0808 的口径分裂**，且**不损失任何信息**：
- 北京理工大学/北京航空航天大学 在 BCSR 0808 榜上确实没有名次 → 写 `notRanked: true` 是**事实陈述**，比借用 BCMR 名次更诚实。
- PM §5.1 的徽章期望「0808 ≥49/51 条有软科名次徽章」—— **恰好就是 49**！我实测 0808 的 51 条中正好 49 条在 BCSR 榜上。⇒ **PM 的期望值隐含了「per-professional 口径」**，只是 R2 的文字表述漏了这条。

**⇒ 建议的 R2 最终版**（同时给 0808/0811/1401 一个自洽的实现）：

| 场景 | `rank` | `percentile` | `year` | `notRanked` |
|---|---|---|---|---|
| 0808/0811，在 BCSR 榜上（49 / 51 条） | BCSR rank | `null`（或 P3 补 `rankPctTop`） | 2025 | — |
| 0808，不在 BCSR 榜上（2 条） | `null` | `null` | 2025 | `true` |
| 1401（无 BCSR 榜），全部 50 条 | BCMR rank | `null` | 2026 | — |

### 2.4 `percentile` 补不补？（P3 决策的实测依据）

**主理人问**：`percentile` 的数据源在哪？

**实测：线上 BCSR API 原生返回 `rankPctTop` 字段**，我直接对拍验证过：

```
0808 BCSR API：row0 = {ranking:1, univNameCn:'西安交通大学', rankPctTop:'前3%', rankPctTopNum:0.03}
                前 10 条 = [[1,'前3%'],[2,'前3%'],[3,'前3%'],[4,'前7%'],[5,'前7%'],[6,'前7%'],[7,'前7%'],[8,'前7%'],[9,'前12%'],[10,'前12%']]
0811 BCSR API：row0 = {ranking:1, univNameCn:'清华大学', rankPctTop:'前3%', rankPctTopNum:0.03}
0810 BCSR API：row0 = {ranking:1, univNameCn:'西安电子科技大学', rankPctTop:'前3%', rankPctTopNum:0.03}
```

**⇒ `percentile` 的正确来源 = BCSR API 的 `rankPctTop` 字段（原文，非推算）。**

**但——现有的 `normalizeBcsr` 只收 `rank` 与 `school` 两个字段，丢掉了 `rankPctTop`！**

```ts
// src/lib/rankingSync.ts:435-449
export function normalizeBcsr(raw: unknown): NormalizedBcsr[] {
  ...
  return raw.data.rankings.map((item, i) => ({
    rank: pickNumber(item, 'ranking', i, 'BCSR'),
    school: applySchoolAlias(pickString(item, 'univNameCn', i, 'BCSR'))
  }))
}
```

**⇒ 补 `percentile` 的成本 = 扩展 `normalizeBcsr` 收 `rankPctTop` + 重抓 BCSR + 重生成证据库 + 重生成三个库。**

**现有 4 库的 percentile 覆盖率实测**（说明这本来就是「部分覆盖」的既有状态）：

```
0810  带 percentile 的 41/51；0812  36/51；0839  26/50；0816  0/50（全 null）
```

**0816 全库 percentile = null** —— 而线上 API 明确返回 0816 的 percentile（`前2名`/`前7%`/`前12%`…）。这说明 **0816 的 percentile 缺失是历史遗留的数据缺口，不是设计**。

**我的推荐（已随并发实现更新）**：

| 方案 | 成本 | 收益 | 风险 |
|---|---|---|---|
| ~~P3 本轮只补 `rank` + `notRanked`，`percentile` 留 `null`~~ | 0 | 徽章显示「软科第 N」 | 与 0816 一致，无新风险 |
| **P4（✅ 最终采纳）只重抓 BCSR 原生响应用于补百分位段，其余全走确定性本地补数** | 中（一次独立抓取，产出版本化证据文件） | 百分位段是**软科官方口径**（与 0810 同源同义），不需本地推导规则 | ⚠️ 需保证覆盖**全部专业**（含回补 0816 的 22 条历史缺口） |

**★ P4 的决定性优势：不动 `normalizeBcsr`** —— 这是 P4 相对 P1（改归一化函数收 `rankPctTop`）的核心价值：

| 维度 | P1（改 `normalizeBcsr`） | **P4（独立抓取，原生字段落证据文件）** |
|---|---|---|
| `normalizeBcsr` 输出契约 | ❌ 改变 → 触及 `computePhase1` 输入契约 | ✅ **零改动** |
| `computePhase1` / `src/lib/rankingSync.ts` | ❌ 需评估回归面 | ✅ **零改动** |
| 黄金测试 `tests/ranking-sync.test.ts` | ⚠️ 输入契约变 → 需同步改断言 | ✅ **零改动** |
| `sync-rankings.mjs` / `merge-new-disciplines.mjs` | ⚠️ 可能需同步改 | ✅ **零改动** |
| raw 证据文件 | ❌ 需重写（归一化结构变了） | ✅ **不重写**（percentile 单独落一个文件） |
| 回归面 | 大 | **极小** |

**P4 的三条实现约束（必须遵守）**：

1. **原生字段直接落版本化证据文件**（`docs/evidence/bcsr-percentiles.json`），**不改 `normalizeBcsr`、不重写 raw**。
2. ⚠️ **只覆盖该专业 `selection.phase1.schools` 名单内的院校** —— BCSR 一级学科榜含大量非该专业强势院校（软科按一级学科维度发布）。给名单外的院校补名次会造成「显示软科第 1 但它其实不是本专业强校」的误导。
   ⇒ **这正好与 0810 的既有口径一致**（0810 的 ruanke 也是按 phase1 名单全集覆盖，而非全榜 99 所）。
3. **必须覆盖全部专业**（含回补 0816 的 22 条 `percentile: null` 缺口）—— 否则「有的库有、有的库没有」，正是 PM 反对的口径分裂。

**⚠️ 推算值必须显式标记**：若某条 `percentile` 是本地推算（而非接口原生），必须置 `percentileInferred: true`（`src/types.ts:456` 的先例：天津大学 rank=41）。**P4 天然避免了这个风险** —— 全部取接口原生 `rankPctTop`，无需推算，故**不引入任何 `percentileInferred` 新标注**，满足主理人「不引入同口径不同标注」的要求。

### 2.5 缺陷 B 的验收标准

| ID | 验收项 | 判定 | 门槛 |
|---|---|---|---|
| B-V1 | 三个库的 `ruanke` 键存在 | `'ruanke' in u` | 0808 **51/51**、0811 **51/51**、1401 **50/50** |
| B-V2 | 0808/0811 的 `ruanke.rank` 来自 BCSR | 与证据库 `bcsr.list` 交叉对拍 | 一致率 **100%** |
| B-V3 | **口径唯一**（per-professional） | 0808 库内 `ruanke.year` 的**取值集合** | **只有 `{2025}`**（不得混 2026） |
| B-V4 | 不在 BCSR 榜上的条目 | 0808 的北京理工大学 / 北京航空航天大学 | `notRanked: true` 且 `rank: null` |
| B-V5 | 1401 走 BCMR 回退 | 1401 全部 50 条 | `year: 2026`，且 `fieldNotes.ruanke` + `scope.statement` 写明口径差异 |
| B-V6 | 徽章可见 | 切到 0808/0811/1401 | 徽章 ② 出现；0808 **49/51**、0811 **51/51**、1401 **50/50** |
| B-V7 | 字段键集合一致 | assemble 自检 | 三个库每条的键集合 == 0810 基线 |

---

## 3. 缺陷 F（证据库 list 未截断）—— 我新发现的第 4 个真实数据 bug

### 3.1 现象

我复核时测试失败数已从 36 降到 26，其中 3 个失败是**语义错误**而非过期断言：

```
tests/ranking-sync-main.test.ts > 零差异 dry-run：不写盘、不动磁盘、状态可查
  → AssertionError: expected 14 to be +0
tests/v4-19-ranking-overlay.test.ts > ★ 名单有变动 + confirmed=true → wrote=true
  → AssertionError: expected 14 to be +0
tests/ranking-sync-main.test.ts > ipc · 成功且未 blockedByDiff → clearRefreshDue 真的被调用
  → AssertionError: expected '核对完成：发现 0 所新增 / 0 所移除 / 14 所档位变化（dry-…' to contain '零差异'
```

**「14 所档位变化」= 同步守卫判定「名单有变动」→ 同步被拒。**

### 3.2 根因（我逐条复算定位）

**证据库三榜 list 的口径在 7 个专业之间不一致**：

| 专业 | cutoff | `bcmr.list` / `schoolCount` | 截断？ | `phase1` 中 `bcmr > cutoff` 的条目 |
|---|---|---|---|---|
| 0810 | 35 | 36 / 280 | ✅ 截断 | 0 |
| 0812 | 44 | 44 / 488 | ✅ 截断 | 0 |
| 0839 | 33 | 33 / 76 | ✅ 截断 | 0 |
| 0816 | 44 | 44 / 79 | ✅ 截断 | 0 |
| **0808** | 46 | **304 / 304** | ❌ **全量** | **4** |
| **0811** | 39 | **242 / 242** | ❌ **全量** | **10** |
| 1401 | 50 | 67 / 67 | 全量 | 0（cutoff=50，名单 50 所都在榜内） |

**`sync-rankings.mjs` / `electron/rankingSync.ts` 在调 `computePhase1` 前会按 cutoff 截断 list**（这是既有 4 专业数据形状的必然要求）。而新 3 专业的 list 是**全量**。

**⇒ 截断后复算，14 所的 tier 发生变化**（我逐条复算得到）：

```
=== 0808  tier变化 4 / 名次列变化 7
    燕山大学:      standard → extended  (bcmr 47→null, bcsr 36→36)
    安徽大学:      standard → extended  (bcmr 50→null, bcsr 43→43)
    广东工业大学:  standard → extended  (bcmr 59→null, bcsr 44→44)
    新疆大学:      standard → extended  (bcmr 60→null, bcsr 46→46)
=== 0811  tier变化 10 / 名次列变化 23
    山东科技大学:      standard → extended  (bcmr 45→null, bcsr 22→22, gras 24→24)
    中国地质大学（武汉）: standard → extended  (bcmr 43→null, bcsr 32→32, gras 24→24)
    燕山大学:          basic → extended    (bcmr 64→null, bcsr 36→36, gras 40→null)
    西安电子科技大学:  standard → extended  (bcmr 40→null, bcsr 37→37, gras 24→24)
    南方科技大学:      basic → extended    (bcmr 54→null, bcsr 38→38, gras 17→17)
    中国矿业大学:      basic → extended    (bcmr 52→null, bcsr 39→39, gras 40→null)
    … 共 10 条
TOTAL tierChanged = 14 | rankChanged = 30
```

**机制**：这些院校**在 BCMR 榜上的名次超过了本专业的 cutoff**（如燕山大学在 0808 的 BCMR 是第 47 名，而 cutoff=46），因此按既有口径**不应带 BCMR 名次**。但新 3 专业的 list 是全量，`computePhase1` 给它们填上了 BCMR 名次 → **凭一个 cutoff 之外的 BCMR 名次拿到了 `standard` 档**（BCMR 有 A 评级 → standard）。

**这正是 `sync-rankings.mjs` 那段注释所警告的现象**：

> ★ 关键：数据文件里三榜的 list 都是**按 cutoff 截断**的，不是全量榜单。
>   若把全量榜单直接喂给 computePhase1，cutoff 之外的院校会带着评级/名次进入索引，
>   导致「名单里 BCMR=null 的院校」凭空拿到 standard/basic 档 ———
>   实测这会让 0812 的 extended 从 5 变 0、standard 从 25 变 30（假漂移）。

### 3.3 危害（这才是 P0 的真正理由）

> ⚠️ **本节描述的是「按 cutoff 统一截断」这个假设所导致的后果。经 §3.4 裁定采纳方案 D 后：① 不会发生（落盘 tier 不变）、② 会解除、③ 不会发生。**
> 但下面的分析揭示的**更深层问题（既有的 9 所事实性错误）依然存在**，需 PM 在 §3.4.6 拍板。

| 危害 | 说明 | 方案 D 后 |
|---|---|---|
| **① 界面档位错误（现在就存在）** | 这 14 所院校当前显示 `standard`/`basic`，但按「cutoff 统一截断」口径它们应该是 `extended`。**这是主理人最初描述的「界面显示错误档位」的真实所在 —— 不在 0811 的 gras，而在 0808/0811 的 list 截断。** | ✅ **不发生**（D 保留原判）<br>⚠️ 但方向相反的问题在既有 4 专业里（见 §3.4.2 证据 2） |
| **② 同步被永久阻塞** | 零差异守卫触发 → 同步永远报「14 所档位变化」→ 年度同步无法执行 | ✅ **解除**（D 令 tierChanged = 0） |
| **③ 强行 `--force` 会改写名单** | 若有人强行 force 写盘，14 所的 tier 会被改写为 `extended` —— **这是「数据静默漂移」** | ✅ **不发生** |

### 3.4 ⭐ 方案选型裁定：**采纳 QA 的方案 D（截断边界跟随专业存储形态）**

> 这是主理人转来 QA（寇豆码）的阻塞性裁定请求。我已用实测数据独立复核，**结论：采纳 D**。
> 本节给出裁定理由、复核证据、以及 D 的精确实现规格（工程可直接照做）。

#### 3.4.1 三方案的关键差异（QA 已实测，我复核确认）

| 方案 | 做法 | 落盘数据变化 | 既有四专业行为 | 我的判断 |
|---|---|---|---|---|
| **A** 改数据 | merge 脚本按 cutoff 截断新三专业的 list + 重派生 | 0808 standard 38→34；**0811 standard 36→30 且 basic 4→0**；0811 gras 腿 79→23 条 | 不变（它们本来就是截断的） | ❌ **否决** |
| **B** 改代码 | 去掉预截断，全量榜喂 computePhase1 | 7 专业复算全等 | ⚠️ **0810 等 4 专业的 tier 会变**（不幂等） | ❌ **否决** |
| **D** 改代码 | 截断边界**跟随该专业自己的存储形态** | **0 变化** | **逐字不变** | ✅ **采纳** |

#### 3.4.2 我复核 QA 方案 D 的实测证据（关键补充）

**证据 1 —— 存储边界实测（证明 D 对既有四专业是零操作）**：

```
专业  cutoff  bcmr.list最大名次  bcsr.list最大名次  gras最大order
0810    35         35                35               30      ← 边界 = cutoff
0812    44         44                44               32      ← 边界 = cutoff
0839    33         33                33               —       ← 边界 = cutoff
0816    44         44                28               —       ← 边界 = cutoff
0808    46        302                60               —       ← 边界 = 全量
0811    39        241                99               65      ← 边界 = 全量
1401    50         67                —                —       ← 边界 = 全量
```

⇒ **既有 4 专业的存储边界恰好等于 cutoff ⇒ D 的「跟随存储形态」在它们身上退化为「按 cutoff 截断」，行为逐字不变。新 3 专业的存储边界是全量 ⇒ D 保留全量。**

**证据 2 —— 「extended」档的本质（这是方案 A 会破坏的语义）**：

我用线上 BCMR 接口逐校核对了既有 4 专业的 `extended` 院校，**发现 extended ≠ 「BCMR 完全无记录」**：

```
0810 cutoff=35 | extended 15所 | BCMR超出cutoff=2 | BCMR真无记录=13
0812 cutoff=44 | extended  5所 | BCMR超出cutoff=5 | BCMR真无记录=0
     └─ 齐鲁工业大学 BCMR rank=93 grade=A ｜ 重庆邮电大学 rank=45 A ｜ 安徽大学 rank=50 A
        南京邮电大学 rank=45 A ｜ 南京信息工程大学 rank=61 A   ← 全部因超出 cutoff 被砍掉评级
0839 cutoff=33 | extended 17所 | BCMR超出cutoff=2 | BCMR真无记录=15
     └─ 广州大学 BCMR rank=43 grade=B+ （超出 cutoff 33）
0816 cutoff=44 | extended  6所 | BCMR超出cutoff=0 | BCMR真无记录=6
```

**⇒ 这 9 所（0810 的 2 + 0812 的 5 + 0839 的 2）在「全量榜」视角下本该是 standard/basic，但既有 4 专业的存储形态把它们判为 extended。**

**这直接证明：既有 4 专业的 `extended` 档就是「按 cutoff 截断后的口径」下的产物 —— 也就是说，既有 4 专业的存储形态本身就编码了「截断口径」。方案 D 让同步链尊重这个既有事实，是自洽的；方案 A 要反过来改写既有 4 专业的存储形态与之对齐，那是「改数据」而非「修同步」。**

#### 3.4.2 ⭐⭐ 最硬的一条论据：**缺陷 A 的修复成果会被下一次同步抹掉**（QA 提出，我独立复核）

> QA 提出的这条论据**比我原来的「零用户可见数据变更」强得多** —— 它把问题从「工程后果」提升为「**已落盘数据的正确性**」。我已用存储数据独立复算，**数字完全对得上**。

**实测（用存储数据本地复算「按 cutoff 预截断」这条路径）**：

```
四川大学       落盘 tier=standard by=[bcmr,bcsr,gras] gras=15 bcmr=41 bcsr=69
             截断后 tier=extended by=[gras]         gras=15 bcmr=null bcsr=null
青岛大学       落盘 tier=standard by=[bcmr,bcsr,gras] gras=33 bcmr=42 bcsr=48
             截断后 tier=extended by=[gras]         gras=33 bcmr=null bcsr=null
浙江工业大学    落盘 tier=standard by=[bcmr,bcsr,gras] gras=33 bcmr=47 bcsr=44
             截断后 tier=extended by=[gras]         gras=33 bcmr=null bcsr=null
江苏大学       落盘 tier=basic    by=[bcmr,bcsr,gras] gras=33 bcmr=74 bcsr=75
             截断后 tier=extended by=[gras]         gras=33 bcmr=null bcsr=null
中山大学       落盘 tier=extended by=[bcsr,gras]    gras=33 bcmr=null bcsr=45
             截断后 tier=extended by=[gras]         gras=33 bcmr=null bcsr=null
★ 5 所中降级或消失的 = 4 所
```

**⇒ 用户点一次「同步排名」并确认写入，0811 刚被缺陷 A 救回来的 5 所里有 4 所会被写回降级档位。**

**⭐ 加强点（QA 未提及、我补充）**：这 4 所的降级**不是因为档位算错，而是因为 `by` 列被改写了**：

```
四川大学  by: [bcmr,bcsr,gras] → [gras]
```

**`by` = 「命中了哪几条腿」=「凭什么入选」，是**事实记录**（不是派生值）。** 改写它 = 改写事实 —— 这正是 PRD 那句「G2 可信：名单、**名次**、档位可被第三方复核」被破坏的地方。

**⇒ 所以 A 不只是「让 0811 的 tier 分布变」，它会把这 4 所的「凭什么入选」改写成「只靠 GRAS 一条腿」。**

#### 3.4.2.1 两种口径各自都有独立的产出脚本 —— D 是「让同步链自动识别」，不是「第三种口径」

| | 产出脚本 | 喂给 `computePhase1` 的 | 库里榜形态 |
|---|---|---|---|
| **既有 4 专业**（0810/0812/0839/0816） | 第 1 期证据采集 | **按 cutoff 截断的榜** | 截断态（实测 0812 `bcmr.schoolCount=488` 但 `list.length=44=cutoff`） |
| **新 3 专业**（0808/0811/1401） | `scripts/derive-new-disciplines.mjs:60-66` | **全量榜**，只变 `phase1Cutoff`、不预截断 | 全量态（0808 bcmr 304 条 / 0811 242+100+79 / 1401 67 条） |

**⇒ 两种口径各自都是既成事实、都有各自的产出路径，不存在「该统一成哪个」的问题。**

**⭐ 关键推论（让 D 的正确性成为「必然」而非「可选」）**：

> **既然两种口径各自都有独立的产出脚本，同步链就不该硬编码任何一种口径 —— 它应该从落盘数据里「读出」当初用的是哪一种。**
> 而「存储 list 的最大名次」**就是**这个信息的最短编码：
> - 截断态 ⇒ 最大名次 = cutoff（实测 35/44/33/44）
> - 全量态 ⇒ 最大名次 = 全榜长度（实测 302/241/67）

**⇒ D 不是「第三种口径」，而是「让同步链自动识别每个专业各自的既有口径」。这是唯一自洽的设计。**

#### 3.4.2.2 ⭐ 防误砍校验（我实测时专门查的，请加进实现自检）

**潜在风险**：D 的边界 = 存储 list 的最大名次。**若某专业的存储 list 比线上榜短，边界会不会把院校误砍掉？**

**我逐专业逐榜做了防御性检查**：

```
专业  bcmr边界/条数        bcsr边界/条数      gras边界/条数
0810  35 / 36 条          35 / 35 条         30 / 15 条
0812  44 / 44             44 / 44             32 / 44 条
0839  33 / 33             33 / 33             空
0816  44 / 44             28 / 28             空
0808  302 / 304 条        60 / 60             空
0811  241 / 242 条        99 / 100 条         65 / 79 条
1401  67 / 67             空                  空
★ 边界是否会误砍存储 list 内的条目：0（安全）
```

**⇒ 边界恒 ≥ 该 list 内的最大名次（定义使然）；并列名次（如 0810 的 36 条对应边界 35）不会丢条目 —— 因为 filter 是 `rank <= 边界`，并列的都保留。**

**再逐条验证缺陷 A 救回来的那 5 所（0811 边界 bcmr≤241 / bcsr≤99 / gras≤65）**：

```
四川大学     bcmr=41  (✓)  bcsr=69  (✓)  gras=15 (✓)
青岛大学     bcmr=42  (✓)  bcsr=48  (✓)  gras=33 (✓)
浙江工业大学  bcmr=47  (✓)  bcsr=44  (✓)  gras=33 (✓)
江苏大学     bcmr=74  (✓)  bcsr=75  (✓)  gras=33 (✓)
中山大学     bcmr=null(✓)  bcsr=45  (✓)  gras=33 (✓)
```

**⇒ 全部保留。D 确实能保住缺陷 A 的成果。**

**⚠️ 0810 的数字陷阱**：`0810 gras 边界=30，实际条数=15` —— 存储的 15 条是「旧口径序号」（1,2,3,4,6,7,10,13…，最大 30，有跳号）。**D 的边界取 30（不是 cutoff 35）**，这恰好是好事（把 31~35 那几条旧编号噪音也挡在外面，名次列残留从 32 降到 25）。

#### 3.4.3 裁定的三条理由

1. **⭐ D 是唯一「不让缺陷 A 的修复成果被抹掉」的方案**（§3.4.2）。这不是「测试红不红」，是**已落盘数据的正确性** —— 用户点一次同步确认写入，0811 刚救回来的 5 所里有 4 所会被写回降级，且 `by` 列（凭什么入选）被改写。
2. **D 让同步链「复现各专业当初的派生口径」而非「强加一个统一口径」**。两种口径各自都有独立产出脚本（§3.4.2.1），「存储 list 的最大名次」是「当初用了哪种口径」的最短编码 ⇒ **D 不是第三种口径，是让同步链自动识别**。实测存储边界 35/44/33/44 恰等于 cutoff ⇒ D 对既有 4 专业是零操作。A 则反过来要求数据迁就同步链，且与「派生脚本传全量榜」的实现直接矛盾。
3. **D 可扩展**：将来任何专业用任何存储形态，同步链自适配，无需再为每个专业维护一个 cutoff 特例。A 则把「所有专业的 list 必须按 cutoff 截断」变成一条永久硬约束 —— 而这条约束与「派生脚本传全量榜」的实现是直接矛盾的。

#### 3.4.4 ⚠️ D 的一个必须承认的代价（向 PM 透明）

**D 保留了两个派生口径的并存**：
- 既有 4 专业：截断口径（cutoff 外的评级不算数）
- 新 3 专业：全量口径（cutoff 外的评级算数）

**这意味着 0812 的重庆邮电大学（BCMR rank=45 grade=A）显示 `extended`，而 0811 的同类情形显示 `standard` —— 同一类事实，两个专业两种判法。**

**但这不是 D 引入的**：这个不一致**今天已经存在**（既有 4 专业的 stored tier 就是这么算出来的），D 只是让同步链不再把它进一步放大。**真正的根治需要 PM 拍板一个全局口径**（见 §3.4.6 的 P2 建议）。

#### 3.4.5 ⭐ 线上真实榜单实测（2026-11-01，我抓 7 个专业的线上 BCMR/BCSR/GRAS 跑的）

> 我没有复用 QA 的原型，而是**重新抓了 7 个专业的线上真实榜单**，用两条口径各跑一遍 `computePhase1`，与落盘逐条深比较。结论不依赖任何人的原型。

**方案 D（边界 = 该专业存储 list 的最大名次）的实测结果**：

```
=== 1401 边界(bcmr≤67 bcsr≤null gras≤null) | tier=0 名次列=0 by列=0 新增=0 移除=0
=== 0810 边界(bcmr≤35 bcsr≤35 gras≤30)       | tier=0 名次列=25 by列=14 新增=0 移除=0
=== 0812 边界(bcmr≤44 bcsr≤44 gras≤32)       | tier=0 名次列=0  by列=0  新增=0 移除=0
=== 0839 边界(bcmr≤33 bcsr≤33 gras≤null)     | tier=0 名次列=0  by列=0  新增=0 移除=0
=== 0816 边界(bcmr≤44 bcsr≤28 gras≤null)     | tier=0 名次列=0  by列=0  新增=0 移除=0
=== 0808 边界(bcmr≤302 bcsr≤60 gras≤null)    | tier=0 名次列=0  by列=0  新增=0 移除=0
=== 0811 边界(bcmr≤241 bcsr≤99 gras≤65)      | tier=0 名次列=0  by列=0  新增=0 移除=0
★ 方案 D 合计：tier变化=0  名次列变化=25  by列变化=14  新增=0  移除=0
```

**⇒ D 的核心目标全部达成：7 个专业的 tier 变化 = 0、名单变动 = 0。**

**方案 B（不截断，全量榜直喂）的实测结果**（作为对照）：

```
=== 0810 (全量榜) tier变化=2 名次列变化=47 by列变化=36   宁波大学/广东工业大学: extended→standard
=== 0812 (全量榜) tier变化=5 名次列变化=15 by列变化=15   重庆邮电大学/南京邮电大学/安徽大学/南京信息工程大学/齐鲁工业大学: extended→standard
=== 0839 (全量榜) tier变化=2 名次列变化=6  by列变化=6    海南大学/广州大学: extended→basic
=== 0816 (全量榜) tier变化=0 名次列变化=0  by列变化=0
★ 方案 B 合计：tier变化=9  名次列变化=68  by列变化=57
```

**⭐ B 的真正代价不在 tier，而在名次列与 `by` 列**：

| 列 | 语义 | 性质 |
|---|---|---|
| `tier` | 档位 | **派生值**（可从名次列重算） |
| `bcmr`/`bcsr`/`gras` 名次列 | 名次 | **事实记录** |
| `by` | **命中了哪几条腿**（凭什么入选） | **事实记录** |

**⇒ B 会让既有 4 专业的 68 处名次列 + 57 处 `by` 列重新洗牌 —— 这是改写「凭什么入选」的事实，比 tier 变化严重。** PRD 的「G2 可信：名单、**名次**、档位可被第三方复核」被破坏的正是「名次可复核」这一项。

**⇒ 这是否决 P2-b（统一截断口径）的硬理由**（详见 §3.4.6）。

#### 3.4.5.1 ⚠️ 0810 的 25 处名次列残留 = **GRAS 旧编号口径**的既有遗留，与截断边界无关

**我用线上 GRAS 原始响应对比了 0810 存储的 `gras.chinaMainlandOrder`**：

```
【存储的（0810，前 8 条）】order=1,2,3,4,6,7,10,13（有跳号，= 旧口径的「序 = 世界名次」）
   东南大学 / 电子科技大学 / 清华大学 / 西安电子科技大学 / 北京邮电大学 / 上海交通大学 / 浙江大学 / 北京理工大学
【线上 deriveChinaMainlandOrder(..., 'mainland')（前 8 条）】order=1,2,3,4,5,6,7,8（连续序号）
   同 8 所学校，顺序相同，仅 order 的编号方式不同
```

**⇒ 0810 存储的那份 `gras` 内地序是「旧口径：序 = 世界名次」（有跳号），而同步链重算走 `deriveChinaMainlandOrder` 的 mainland 口径（连续序号）⇒ 二者「必然不一致」。**

**这不是本次缺陷**：它是 0810 独有的历史遗留，`tests/ranking-sync-main.test.ts` 的 `buildFixture()` 注释早已写明（"数据文件里 0810 的 gras 内地序是旧口径留下的『序 = 世界名次』…直接用原文件会被『重算结果与本地不一致』这道守卫挡下（那是**正确行为**，单独有用例覆盖）"）。

**实测对照**：
```
按 cutoff 截断（当前代码）对 0810：名次列=32  by列=21
按存储边界截断（方案 D）对 0810：名次列=25  by列=14
⇒ D 反而把残留从 32 降到 25（因为 0810 的 gras 存储 max order = 30 < cutoff = 35，
   多挡掉了 31~35 那几条旧编号噪音）
```

**⇒ 验收标准必须区分「本次缺陷」与「既有遗留」**（否则会把既有遗留算进本次的账，或反过来让 QA 去「修」它）：

| 验收项 | 门槛 | D 能否达成 |
|---|---|---|
| 名单变动 | 0 新增 / 0 移除 / **0 档位变化**（7 专业合计） | ✅ |
| **0810 以外 6 个专业** | 名次列变化 = 0，by 列变化 = 0 | ✅ |
| **0810** | 名次列 25 / by 列 14 —— **已知既有遗留（GRAS 旧编号口径）**，单列「已知项」断言并注明根因 | ⚠️ 达不成，**但与本次缺陷无关** |

**🚫 严禁为了让 0810 归零而改 `deriveChinaMainlandOrder` 或存储数据的编号** —— 那是「数据口径统一」这件独立的事，须 PM 单独拍板（P2-c），不属于本次缺陷。

#### 3.4.5.2 实现细则（4 条，比 QA 骨架多 1 条）

| # | 细则 | 实证理由 |
|---|---|---|
| 1 | **边界取自「旧落盘数据」**（`oldD.bcmr.list` / `oldD.bcsr.list` / `oldD.gras.chinaMainlandOrder`），**不是**新抓的数据 | 若用新抓数据的最大名次 = 「线上榜有多长取多长」⇒ **退化成方案 B**（实测 tier 变化 = 9） |
| 2 | **逐榜独立取边界** | 0816 的 bcsr 边界 28 ≠ cutoff 44；0811 的 gras 边界 65 ≠ cutoff 39；**0810 的 gras 边界 30 ≠ cutoff 35** |
| 3 | **存储 list 为空/缺失时该榜不截断**（`storedMax === null` → 用全量） | 1401 的 bcsr、0839/0816/0808/1401 的 gras 均为空 —— 这些榜本来就不参与该专业的派生，若按「边界=0」会误砍 |
| 4 | **`gras` 也必须取存储 max**（不能取 cutoff） | 0810 的 gras 存储 max = 30，取 30 反而把残留从 32 降到 25 |

**边界条件的准确表述（写进代码注释，避免后人误读）**：

| 存储形态 | 边界含义 | 线上榜单将来新增更靠后的条目时 |
|---|---|---|
| 既有 4 专业（截断态） | 边界 = cutoff（如 35） | 排除在截断外 —— **与现状完全一致**（本来就是 cutoff 封顶） |
| 新 3 专业（全量态） | 边界 = 当初那批数据的最大名次（如 0811 bcmr≤241） | 排除在截断外 —— **等价于「仍按当初那批数据的名次线封顶」** |

**⇒ 这个副作用是对的**：同步链的职责是「**复现**当初的派生口径」，不是「追榜」。追榜是人工确认落盘时的语义，而 D 保证的是**零漂移**。

#### 3.4.6 ⚠️ 遗留的全局口径问题（**列为 P2，需 PM 拍板，不阻塞本轮**）

D 保留了「截断口径 vs 全量口径」并存。**根治需 PM 选一个全局口径**，我给出两个选项与推荐：

| 选项 | 做法 | 代价 | 我的评价 |
|---|---|---|---|
| **P2-a 全局统一为「全量口径」** | 既有 4 专业也用全量榜派生 | **9 所 tier 升级**（0810 的 2、0812 的 5、0839 的 2，从 extended 升为 standard/basic）；需重跑 merge + 重派生 | ✅ **推荐** —— BCMR 评级是**客观事实**，不该因名次线而消失；「extended = 无 BCMR 评级」这个档位定义只有在**全量口径**下才成立。0812 的重庆邮电大学（BCMR A，rank 45）在截断口径下显示「无 BCMR 评级」，是**事实性错误** |
| **P2-b 全局统一为「截断口径」** | 新 3 专业按 cutoff 截断 | **14 所 tier 降级**（0808 4 + 0811 10）；0811 `basic 4 → 0`；**⚠️ 且既有 4 专业的 68 处名次列 + 57 处 `by` 列重新洗牌**（实测，见 §3.4.5） | ❌ **不推荐** —— 三重代价：① `basic` 档的定义是「有 BCMR 评级但低于 A，靠名次线入选而非靠评级」—— 0811 的 basic 4 所正是这个定义的标准样本，砍掉评级会让它们误判成 extended，**档位语义失真**；② **名次列与 `by` 列是「凭什么入选」的事实记录**，不是派生值，改写它们比改 tier 严重；③ PRD 的「G2 可信：名单、**名次**、档位可被第三方复核」被破坏 |
| **P2-c（新增）0810 的 GRAS 编号口径统一** | 0810 存储的 `gras.chinaMainlandOrder` 从「旧口径序 = 世界名次（有跳号）」改为「mainland 连续序号」 | 需重跑 0810 的 gras 派生 + 重算 0810 的 phase1（`gras` 列 25 处变化） | ⏳ **独立事项**，不属于本次缺陷。**严禁为了让「零差异 dry-run 完全归零」而顺手做这件事** |

**我的推荐：P2-a（全量口径）**，理由：BCMR 评级是**客观事实**（该校在该专业榜上确为 A 级），不该因为名次线而被隐藏；「extended = 无 BCMR 评级」这个档位定义只有在**全量口径**下才成立。0812 的重庆邮电大学（BCMR A，rank 45）在截断口径下显示「无 BCMR 评级」，是**事实性错误**。

**但这是数据结论变更，必须 PM 终审。本轮按 D 执行（零变更），P2 单独排期。**

#### 3.4.7 与主理人「先 commit WIP 再重跑 merge」的关系

**注意：方案 D 不需要重跑 merge、不需要改数据、不需要 commit WIP。** 这是 D 相对 A 的一个额外优势 —— **零写盘操作 ⇒ 6815 行未提交 diff 零风险**。

主理人计划的「先 commit 再重跑 merge」是为方案 A 准备的（D 只需改同步链代码，不触碰 `public/discipline-rankings.json`）。若最终采纳 A，才需要那个前置动作。

#### 3.4.8 裁定的补充论证：为什么 D 是「唯一与 PRD 自洽的选项」

**QA 提出的一个比我原论证更强的角度，我采纳并背书**：

PRD 两处直接锁死了 A：
> 「已落盘数据 tier 正确（core 9 / standard 36 / basic 4 / extended 2 = 51 所）」
> 「G2 可信：三个新专业的院校名单、名次、档位可被第三方复核（**复算 == 落盘**）」

而落盘数据的**产出路径是唯一实现、不可辩驳**的：`scripts/derive-new-disciplines.mjs:60-66` 调 `computePhase1(input, null)` 时**只变 `phase1Cutoff`、不预截断**（传的是全量榜）。

⇒ **落盘数据是 PRD 承诺过的那份数据（是对的），同步链的职责是「复现落盘」。而预截断恰好不复现。**
⇒ **A 不是「实现选项」，而是「要改 PRD/PM 已拍板的结论」** —— 它需要 PM 重新拍板三件事：① 0811 的 tier 分布可变 ② 主理人给的验收基准「0811 gras 腿条数 = 79」作废（截断后只剩 23 条）③ phase1 行里 cutoff 外的原始名次要丢（`by` 列与名次列会缩水）。

**⇒ 这与 §3.4.3 的三条理由（零变更 / 尊重既有派生 / 可扩展）相互印证，指向同一个结论。**

### 3.5 缺陷 E（`strengths: null` → 院校主卡片崩溃）的两道防线与根因

**根因（系统性，非偶然漏字段）**：

> **种子数据脚本（`.mjs`）不受 TypeScript 类型系统保护，`null` 占位符绕过了编译期防线直达运行时。**

具体链路（主理人已定位，我复核确认）：

| 位置 | 内容 |
|---|---|
| `scripts/assemble-new-libraries.mjs:315` | 显式写 `strengths: null`（注释：「strengths 需逐校核实学科特色后人工补录，脚本不推断填充」） |
| 同文件 `:25` | 脚本头注释「strengths 一律置 null 并记 notes」 |
| 同文件 `:319` | 配套 notes「strengths 待人工按各校学科特色补录，本版为空。」 |
| 同文件 `:471` | 自检统计 `gapStrengths = ...filter(u => u.strengths === null).length` —— **脚本自检也把它当「待补缺口」而非错误** |
| `src/types.ts:483` | 类型契约 `strengths: string[]` —— **`null` 不是 `string[]`** |
| `src/components/v3/UniversityHeroCard.tsx:274` | `{uni.strengths.length > 0 && (...)}` —— 读 `null.length` **必崩 TypeError** |

**⇒ `.mjs` 脚本没有类型检查 ⇒ `null` 占位符合法落盘 ⇒ 渲染层崩溃。这是「用 `null` 标记待补」这个设计本身的类型违规，不是偶然。**

**我实测确认的两个关键事实**（决定防线二加在哪）：

| 读取路径 | 是否经过 `normalizeLibrary` |
|---|---|
| `readSeedLibrary()`（种子读盘） | ✅ 经过（`store.ts:368`） |
| `readUniversityLibrary()`（用户库/种子候选链） | ✅ 经过（`store.ts:747`） |
| `readUniversities()`（院校列表出口） | ✅ 间接经过（`:846` 直接 `return this.readUniversityLibrary(code).universities`） |
| `readSeedLibrary()` 的第三个调用点（`:839`） | ✅ 经过 |

**⇒ `normalizeLibrary`（`store.ts:312`）是所有院校库读取路径的**唯一咽喉点**。**

**★ 防线二（运行时兜底）应加在 `normalizeLibrary`**，而不是 `readUniversityLibrary` 或 `readUniversities`。理由：

| 候选位置 | 评价 |
|---|---|
| `readUniversities` | ❌ 只覆盖院校列表出口；`readSeedLibrary`/`readUniversityLibrary` 的直接调用者（如 `universityService.ts:84/188`）绕过 |
| `readUniversityLibrary` | ⚠️ 覆盖用户库路径，但 `readSeedLibrary` 是**独立函数**（`:358`），它自己调 `normalizeLibrary` 而**不经过** `readUniversityLibrary` → 会漏 |
| **`normalizeLibrary`（✅ 推荐）** | **一处改动覆盖全部 4 条读取路径**，且 `normalizeLibrary` 的既有职责本就是「结构归一化」—— 把「数组字段必须是数组」归到这里是职责内聚，不是越界 |

**关于「`normalizeLibrary` 不剔除未知字段」的顾虑**（主理人提出）：**不冲突**。该注释说的是「不剔除**未知**字段」（即保留数据里有的、本类型没声明的键），而 `normalizeLibraryArrayFields` 做的是「把**已声明为数组类型**的字段的 `null`/非数组值归一为 `[]`」—— **是补默认值，不是剔除字段**。既有 4 专业的条目本来就都是数组，归一化对它们是**恒等操作**（`normalizeUniversityArrayFields` 里 `if (strengths === u.strengths && links === u.links) return u` 短路，零分配）。

**⇒ 零影响面确认**：对既有 4 专业的 202 条院校，`normalizeLibrary` 的行为**逐字不变**。

**三方案评价（主理人已裁定采纳方案一 + 防线二，我确认）**：

| 方案 | 评价 |
|---|---|
| 方案一：assemble 写 `[]` + notes 保留说明 | ✅ **采纳** —— 类型正确 + 区块自然省略（沿用 0816 的 22 所 `[]` 先例）+ 零内容编造风险 |
| 方案二：类型改 `string[] \| null` + 13+ 处消费点加判空 | ❌ **不采纳** —— 污染类型契约，把一个「占位符用错」的局部问题升级成全代码库的改动 |
| 方案三：assemble 保持 `null`，只在 store 层归一化 | ❌ **不采纳** —— 不解决「用 null 标记待补」这个设计本身的类型违规，且数据落盘仍是违规形态（任何人直接读 JSON 都会踩坑） |

**⇒ 两道防线（主理人裁定，我确认并补充实施细节）**：

| 防线 | 位置 | 动作 | 验收 |
|---|---|---|---|
| **一（数据层）** | `scripts/assemble-new-libraries.mjs:315` | `strengths: null` → `strengths: []`；**`:471` 的自检口径同步改**为 `!Array.isArray(u.strengths) \|\| u.strengths.length === 0`（否则统计失真） | 三库 152/152 条 `Array.isArray(strengths) === true`，`null` 计数 = 0 |
| **二（运行时层）** | `electron/store.ts:312` 的 `normalizeLibrary` | 条目级 `.map(normalizeUniversityArrayFields)`：`strengths` / `links` 非数组 → `[]` | 人工把某条种子改成 `strengths: null` → 读库后为 `[]`，**不崩** |

**⚠️ `links` 同理**：实测三库各有 12/10/7 条 `links: null` → `uni.links.length` 同样会崩。**同一道防线二同时覆盖**（`normalizeUniversityArrayFields` 同时处理 `strengths` 与 `links`）。

**⚠️ `location` / `enName` 的 null 不进这两道防线**：实测三库各有 12/10/7 条为 `null`。但它们的消费点是**条件渲染**（`uni.intro && ...`、`uni.enName || ...`），不读 `.length` ⇒ **不会崩**。它们属于「类型声明与实际数据矛盾」（`location: string` 但实际有 null），处理方式是**放宽 `src/types.ts` 的类型声明为 `string | null`**（PM 的 Q7），**不是**运行时归一化。**本轮列入 P1，不阻塞。**

### 3.6 修复方案（数据统一到 `chinaMainlandOrder`）+ 抛错式防回归护栏

---

## 4. 测试断言治理方案

### 4.1 失败分类（实测：我复核时的 26 个失败，逐条归因）

| 文件 | 失败数 | 类型 | 归因 |
|---|---|---|---|
| `tests/ranking-sync-main.test.ts` | 16 | **14 个过期断言** + 2 个语义失败 | 「10 个 URL」「4 专业」硬编码；后 2 个是缺陷 F 的症状（14 所档位变化） |
| `tests/ranking-sync.test.ts` | 8 | **全部 8 个是过期断言** | `['0810','0812','0839','0816']` 字面量 ×4、「10 条 URL」、「13 所剔除」、「202 所」、「cutoff [35,44,33,44]」 |
| `tests/v4-19-ranking-overlay.test.ts` | 1 | **语义失败**（缺陷 F 症状） | 「14 所档位变化」 |
| `tests/qa/qa-v4-discipline-migration.test.ts` | 1 | **过期断言** | `['0810','0812','0816','0839']` 字面量 |
| **`tests/qa/qa-v4-library-data.test.ts`** | **0** | ✅ **通过** | 见 §4.3 的重要更正 |

### 4.2 ⭐ 重要更正：PM 与主理人清单里的 `qa-v4-library-data.test.ts` **实际是绿的**

主理人的清单写「`tests/qa/qa-v4-library-data.test.ts` — `POOL_SIZES` 映射等」是失败文件。**我实测它 54/54 全绿**：

```
$ node node_modules/vitest/vitest.mjs run tests/qa/qa-v4-library-data.test.ts
 ✓ tests/qa/qa-v4-library-data.test.ts (54 tests) 22ms
 Test Files  1 passed (1)
      Tests  54 passed (54)
```

**原因**：该文件的 `SPECS` 数组硬编码了 4 个 code（`['0810','0812','0839','0816']`），**只读这 4 个库**。新 3 专业的库不在它的覆盖范围内 → 它**根本没被触发**。

**⇒ 这是「潜在地雷」而非「当前失败」**：一旦有人把 `SPECS` 改成动态的，`POOL_SIZES` / `MILITARY_IDS` / `C_LEVEL_IDS` 三张人工白名单表就会缺 0808/0811/1401 的条目而变红。**必须与 `ranking-sync.test.ts` 的动态化一起改**，否则「改了 A 忘了 B」。

### 4.3 治理原则：三类断言，三种处理

| 类别 | 定义 | 处理 | 例子 |
|---|---|---|---|
| **① 动态化**（推荐） | 断言内容**随专业增减而变**，本身无独立价值 | 从 `public/disciplines.json` / 证据库**动态推导** | 「证据库含 4 个专业且规模 51/51/50/50」「合计 202 所」「cutoff [35,44,33,44]」 |
| **② 保留硬编码** | 断言的是**不变量**，专业增减不应改变它 | 保留字面量，但要**显式说明它是不变量** | 「0839 选的是信息安全 080904K，不是网络空间安全 080911TK」「0810 剔除六所 GRAS 单腿院校」「EXCLUSIONS 是代码常量不是数据字段」 |
| **③ 降级为不变量断言** | 原本断言的是**具体值**，但真正想守的是**性质** | 改成「对所有专业都成立」的形式 | 「10 个端点 URL」→「RANKING_ENDPOINTS 里所有非空 URL 都通过白名单」（**已有，保留**） |

### 4.4 逐文件逐行改法（**2026-11-01 01:30 实测更新 —— T03 落地后的当前行号**）

> ⚠️ **行号已随并发改动漂移**。下表是 T03 落地后我实测的**当前精确行号**，与失败输出**一一对应（17 个失败 = 下表 17 行，零语义失败）**。
> **每个「改法」都给了可直接复制的表达式**，QA 可照做。

#### ① `tests/ranking-sync.test.ts`（8 处，全部是「硬编码 4 专业 / 固定数量」）

| 行 | 当前断言 | 分类 | **改法（可直接复制）** |
|---|---|---|---|
| **80** | `expect(cases.map((c) => c.code)).toEqual(['0810', '0812', '0839', '0816'])` | ① 动态 | 改为与目录**双向相等**：<br>`expect(new Set(cases.map(c=>c.code))).toEqual(new Set(CATALOG_CODES))`<br>（`CATALOG_CODES` = 从 `public/disciplines.json` 读 `disciplines.map(d=>d.code)`） |
| **145** | `expect(total).toBe(202)` | ① 动态 | 改为**自引用**（永远成立但仍能抓「复算总数 ≠ 落盘总数」）：<br>`expect(total).toBe(RAW.disciplines.reduce((s,d)=>s+(d.selection?.phase1?.schools?.length??0),0))` |
| **250** | `expect(all).toHaveLength(13)` | ② 保留 + ① 混合 | **保留**：`expect(EXCLUSIONS['0810']).toHaveLength(6)`、`expect(EXCLUSIONS['0812']).toHaveLength(6)`、`expect(EXCLUSIONS['0839']).toEqual(['中央财经大学'])`（**用户拍板的具体决策，属不变量**）<br>**改**：总数 13 → 自引用 `expect(all.length).toBe(Object.values(EXCLUSIONS).reduce((s,a)=>s+a.length,0))`<br>**新增**：0811 的 2 所（北京大学、复旦大学）单独断言并注明理由（只命中 GRAS 单腿） |
| **371** | `expect(cutoffs).toEqual([35, 44, 33, 44])` | ① 动态 + ③ | 改为**不变式**：<br>`expect(cutoffs.every(c=>typeof c==='number')).toBe(true)`<br>`expect(new Set(cutoffs).size).toBeGreaterThan(1)`<br>**保留**一条：0808/0811/1401 的 cutoff 各不相同（46/39/50 是第二批的**刻意独立定档**，属 ② 保留，但要写注释说明） |
| **524** | `expect(RANKING_ENDPOINTS.map((e) => e.code)).toEqual(['0810','0812','0839','0816'])` | ① 动态 | 改为**双向相等**（这才是真正想守的不变量：端点表必须与目录一一对应）：<br>`expect(new Set(RANKING_ENDPOINTS.map(e=>e.code))).toEqual(new Set(CATALOG_CODES))` |
| **1214** | `expect(ep.bcsrUrl).toContain('target_yr={year}')` | ③ 不变式 | **⚠️ 这条现在会红，因为 1401 的 `bcsrUrl` 是空串**（它无 BCSR 榜）。改为**加前置条件**：<br>`if (ep.bcsrUrl === '') continue` ← **1401 天然豁免**<br>并**新增**不变式：`expect(RANKING_ENDPOINTS.filter(e=>e.bcsrUrl!=='').every(e=>e.bcsrSubjCode===e.code)).toBe(true)` |
| **1234** | `expect(filled).toHaveLength(10) // 4×bcmr + 4×bcsr + 2×gras` | ① 动态 | 改为**按端点表自推导**（实测应为 16 = 7 bcmr + 6 bcsr + 3 gras）：<br>`const N = RANKING_ENDPOINTS.filter(e=>e.bcmrUrl!=='').length + RANKING_ENDPOINTS.filter(e=>e.bcsrUrl!=='').length + RANKING_ENDPOINTS.filter(e=>e.grasUrl!=='').length`<br>`expect(filled).toHaveLength(N)`<br>⚠️ **注释也要改**（现写「4×bcmr + 4×bcsr + 2×gras」） |
| **1238** | `expect(RANKING_ENDPOINTS.map((e) => e.majorCode)).toEqual(['080703','080901','080904K','081201'])` | ② 保留 + ① 混合 | **保留**：`expect(RANKING_ENDPOINTS[2].majorCode).toBe('080904K')` + `not.toBe('080911TK')`（**用户 2026-10-19 拍板**）<br>**新增通用不变式**：<br>`expect(RANKING_ENDPOINTS.every(e=>e.majorCode!==e.bcsrSubjCode)).toBe(true)`（BCMR 用本科专业码、BCSR 用国标学科码，两套码不可混用）<br>`expect(new Set(RANKING_ENDPOINTS.map(e=>e.code)).size).toBe(RANKING_ENDPOINTS.length)`（code 不重复） |

#### ② `tests/ranking-sync-main.test.ts`（8 处，全部是「固定 URL 数量」）

**统一改法**：全部改为按 `RANKING_ENDPOINTS` 自推导。**我实测的端点表**：
```
bcmr 非空 = 7（全部）
bcsr 非空 = 6（1401 为空串）
gras 非空 = 3（0839/0816/0808/1401 为空串）
★ URL 总数 = 16
```

**建议在文件顶部定义一次**（避免每个用例重算）：
```ts
/** 端点表自推导：URL 总数 = 三榜非空端点数之和（1401 无 BCSR、4 个专业无 GRAS） */
const BCMR_COUNT = RANKING_ENDPOINTS.filter((e) => e.bcmrUrl !== '').length
const BCSR_COUNT = RANKING_ENDPOINTS.filter((e) => e.bcsrUrl !== '').length
const GRAS_COUNT = RANKING_ENDPOINTS.filter((e) => e.grasUrl !== '').length
const URL_TOTAL = BCMR_COUNT + BCSR_COUNT + GRAS_COUNT
```

| 行 | 当前断言 | 实际应为 | **改法** |
|---|---|---|---|
| **260** | `expect(calls).toHaveLength(10)` | **16** | `expect(calls).toHaveLength(URL_TOTAL)` |
| **278** | `expect(r.errors).toHaveLength(10)` | **16** | `expect(r.errors).toHaveLength(URL_TOTAL)`（全部请求都失败） |
| **319** | `expect(r.errors).toHaveLength(10)` | **16** | 同上 |
| **338** | `expect(r.errors).toHaveLength(4)` | **6** | **⚠️ 这条是「BCSR 全挂」场景**（桩让 `url.includes('/bcsr/')` 返回参数错误）⇒ 期望值 = **BCSR 端点数**：`expect(r.errors).toHaveLength(BCSR_COUNT)`（= 6） |
| **359** | `expect(r.errors).toHaveLength(4)` | **7** | **⚠️ 这条是「BCMR 全挂」场景**（桩让 `url.includes('/bcmr/')` 返回空信封）⇒ 期望值 = **BCMR 端点数**：`expect(r.errors).toHaveLength(BCMR_COUNT)`（= 7） |
| **409** | `expect(r.errors).toHaveLength(10)` | **16** | `expect(r.errors).toHaveLength(URL_TOTAL)` |
| **462** | `expect(r.errors).toHaveLength(10)` | **16** | 同上 |
| **487** | `expect(r.errors).toHaveLength(10)` | **16** | 同上 |

> ⭐ **338 与 359 这两条要特别小心**：它们的期望值不是「URL 总数」，而是**某一榜的端点数**（因为桩只让那一榜失败）。**改错会让测试「绿但没测到东西」。**
> ⚠️ 另：`338`/`359` 上方的注释写「4 个专业的 BCSR 全部报参数配错」—— **注释也要改成动态表述**。

#### ③ `tests/qa/qa-v4-discipline-migration.test.ts`（1 处）

| 行 | 当前断言 | 分类 | **改法** |
|---|---|---|---|
| **237** | `expect(catalog.disciplines.map((d) => d.code).sort()).toEqual(['0810','0812','0816','0839'])` | ① 动态 + ② 保留 | 改为**不变式 + 动态**：<br>① `expect(catalog.disciplines.length).toBeGreaterThanOrEqual(4)`（**「至少有 N 个专业」属必须保留的不变量**）<br>② **保留该文件已有的下一行**（`expect(d.library).toBe(\`universities-${d.code}.json\`)`，天然动态）<br>③ **新增**「每个专业的库文件必须存在」：`expect(fs.existsSync(path.join(PUBLIC_DIR, d.library))).toBe(true)`（**必须保留的不变量**） |


### 4.5 是否有「隐含 4 专业假设但当前恰好没红」的地雷？（我全面扫过）

**我 grep 了全部 85 个测试文件**（`grep -rln "0810\|0812\|0816\|0839\|0808\|0811\|1401" tests/`），逐一核对：

| 文件 | 硬编码情况 | 风险 | 处理 |
|---|---|---|---|
| `tests/ranking-sync.test.ts` | 5 处字面量 | 🔴 **当前红** | §4.4① |
| `tests/ranking-sync-main.test.ts` | 端点数/专业数 | 🔴 **当前红** | §4.4② |
| `tests/qa/qa-v4-discipline-migration.test.ts` | 1 处字面量 | 🔴 **当前红** | §4.4④ |
| `tests/v4-19-ranking-overlay.test.ts` | 无字面量，但依赖夹具里的 4 专业 | 🟡 **当前红**（缺陷 F） | §4.4③ |
| **`tests/qa/qa-v4-library-data.test.ts`** | `SPECS` 硬编码 4 code + `POOL_SIZES` / `MILITARY_IDS` / `C_LEVEL_IDS` 三张人工白名单 | 🟡 **当前绿但地雷** | **必须一并动态化**（见下） |
| **`tests/v4-tier-derive.test.ts`** | `CODES = ['0810','0812','0839','0816']`（111/135 行）+ 「0810=35/0812=44/0839=33/0816=44」 | 🟡 **当前绿但地雷** | 见下 |
| **`tests/v4-library-revision.test.ts`** | `for (const code of ['0810','0812','0816','0839'])`（31/317 行） | 🟡 **当前绿但地雷** | 见下 |
| **`tests/qa/qa-v4-legacy-real-entry.test.ts`** | `for (const code of ['0810','0812','0816','0839'])`（72 行） | 🟡 **当前绿但地雷** | 见下 |
| **`tests/qa/qa-v4-school-options.test.ts`** | `ALL_CODES = ['0810','0812','0816','0839']`（34 行） | 🟡 **当前绿但地雷** | 见下 |
| `tests/v4-discipline.test.ts` | 全是**合成夹具**（`rawDiscipline({code:'0810'})`），不读真实目录 | 🟢 **无风险** | 不动 |
| `tests/v4-rotation-gate.test.ts` | `CODE = '0812'` 单专业 + 注释提及 0839 | 🟢 **无风险**（测的是门槛逻辑，不是目录） | 不动 |
| `tests/qa/qa-v4-ipc-disc.test.ts` | **0 处硬编码**（我 grep 确认：0 命中） | 🟢 **无风险** | **不动**（见 §4.6） |

**四个「当前绿但地雷」的具体改法**：

| 文件 | 行 | 现状 | 改法 |
|---|---|---|---|
| `qa-v4-library-data.test.ts` | 37 / 41 / 51 / 58 | `POOL_SIZES` / `MILITARY_IDS` / `C_LEVEL_IDS` / `SPECS` 四张表硬编码 4 专业 | **SPECS 动态化**（从 `disciplines.json` 读 code + count）<br>**三张白名单表**：改为「**从库文件自身推导**」——<br>`MILITARY_IDS` → `list.filter(u=>MILITARY_PATTERN.test(u.name)).map(u=>u.id)`<br>`C_LEVEL_IDS` → `list.filter(u=>u.disciplineLevel==='C'\|\|'C-').map(u=>u.id)`<br>`POOL_SIZES` → `list.filter(u=>u.inRotation===true).length`（**但这样就失去了「轮播池 = 入选 − 军队 − C/C-」的交叉验证意义**）<br>⇒ **折中**：`POOL_SIZES` 改为**从 `lib.rotation.poolSize` 读**（库文件自带），并**新增一条不变式**：`poolSize === universities.filter(inRotation).length === universities.length - excluded.length` |
| `v4-tier-derive.test.ts` | 111 / 135 | `CODES = ['0810','0812','0839','0816']` + cutoff 字面量 | `CODES` → 从目录动态；cutoff → 动态推导 + **保留一条不变式**「各专业 cutoff 互不相同」 |
| `v4-library-revision.test.ts` | 31 / 317 | `for (const code of ['0810','0812','0816','0839'])` | → 从目录动态遍历（该测试的意图是「**所有**专业都有可解析的 libRevision」，动态化后才真正守住了这个意图） |
| `qa-v4-legacy-real-entry.test.ts` | 72 | 同上 | 同上 |
| `qa-v4-school-options.test.ts` | 34 | `ALL_CODES = [...]` | → 从目录动态。**但 0816 的专属断言（`expect(n0816).toHaveLength(50)` 等）要保留** —— 那是**特定专业的 bug 回归护栏**，属**② 保留** |

### 4.6 ⚠️ `tests/qa/qa-v4-ipc-disc.test.ts` —— **不需要动**

**主理人问**：「`tests/qa/qa-v4-ipc-disc.test.ts` 是 84KB 的大型静态断言文件，改动它风险高 —— 评估是否需要动它」。

**我的实测结论：不需要动，一行都不用改。**

```
$ grep -c "0810\|0812\|0839\|0816\|0808\|0811\|1401" tests/qa/qa-v4-ipc-disc.test.ts
0
```

**它 0 处硬编码任何专业码** —— 它测的是「IPC 契约层」（参数个数、错误码、快照结构），与专业数量无关。新增专业**不会**让它变红（我实测的 26 个失败里没有它）。

**⇒ 明确结论：不要动它。** 改它只会引入风险、零收益。这正是「必须保留的硬编码不变量」的典型 —— 它守的是「IPC 契约不随业务数据变化」。

### 4.7 测试治理的验收标准

| ID | 验收项 | 门槛 |
|---|---|---|
| T-V1 | 过期断言清零 | `grep -rn "\['0810','0812','0839','0816'\]" tests/` **0 命中** |
| T-V2 | 保留的不变量有注释说明 | 每处保留的字面量旁有「这是不变量，因为…」的注释 |
| T-V3 | 新增专业不需改测试 | 人工加一个假专业到夹具 → 全部测试仍绿（除该专业自身的断言） |
| T-V4 | **地雷文件一并修** | §4.5 的 4 个「当前绿但地雷」文件全部动态化 |
| T-V5 | `qa-v4-ipc-disc.test.ts` **未被改动** | `git diff tests/qa/qa-v4-ipc-disc.test.ts` 为空 |
| T-V6 | 测试全绿 | `npm run test:d-drive` → `Tests 1925 passed`，`failed = 0` |

---

---

## 4A. 新增验收项 P0-15 与 P1-7 的技术设计（2026-11-01 PM v3）

> PM 在 v3 新增两条验收项，**均影响实现**。我已核实全部事实，以下是技术设计与实施规格。

### 4A.1 P0-15：徽章措辞 + 表格列头必须由**专业级配置**驱动

> ✅ **已由工程师实现并通过我实测**（2026-11-01 01:50）。本节改为**实现复核 + 遗留建议**。

#### 事实核实（我实测）

**① 徽章文本在跨专业间产生歧义** —— `electron/universityService.ts:144`：
```ts
const text = rk.percentile ? `软科第 ${rk.rank} · ${rk.percentile}${inferred ? ' *' : ''}` : `软科第 ${rk.rank}`
```
**1401 的「软科第 1」与 0810 的「软科第 1」文本逐字相同，但分属不同榜**（1401 = BCMR2026 专业榜；0810 = BCSR2025 学科榜）。用户看到两张卡片会误以为同一把尺子量出来的。

**② 表格列头硬编码年份** —— `src/components/v3/UniversityLibrarySettings.tsx:986`：
```tsx
<TableCell sx={{ fontWeight: 700 }}>软科 2025</TableCell>
```
**1401 的 `ruanke.year` = 2026 ⇒ 列头年份与数据年份不符。**

**③ 我实测的 7 个专业的 `ruanke.year` 分布**：
```
0808 {2025:51}  0811 {2025:51}  1401 {2026:50}
0810 {2025:51}  0812 {2025:51}  0839 {2025:50}  0816 {2025:50}
```

#### ✅ 已落地的实现（我逐行复核）

**配置位置**：**`university-*.json` 的 `displayRules.ruankeSource`** —— 与 PM 提议的「专业级配置」一致。

**⭐ 我原本推荐放在 `disciplines.json` 的专业条目**，理由是「措辞是专业属性」。**但工程师的实现放在 `displayRules` 也成立，且有一个我没想到的优势**：

| 维度 | `disciplines.json`（我的原推荐） | **`displayRules.ruankeSource`（已落地）** |
|---|---|---|
| `buildBadges()` 能否拿到 | ❌ 需额外传参（它只拿 `uni` + `rules`） | ✅ **`rules` 通道现成**（`universityService.ts:357` 已在传 `library.displayRules`） |
| 库是用户可编辑 JSON | ✅ 目录是只读种子 | ⚠️ 用户库可能缺该字段 |
| 老库兼容 | 需处理 | ✅ **缺省 = `'bcsr'`，天然向后兼容** |

**⇒ 撤回我的原推荐，采纳已落地方案。** 工程师的 `inferRuankeSource()` 处理了「老库无该字段」的回落：

```ts
// electron/universityService.ts:422-425
function inferRuankeSource(source: Record<string, unknown> | undefined): 'bcsr' | 'bcmr' {
  const ruanke = source?.ruanke as { name?: unknown } | undefined
  const name = typeof ruanke?.name === 'string' ? ruanke.name : ''
  return name.includes('大学专业排名') ? 'bcmr' : 'bcsr'
}
```
**⭐ 这个设计很巧**：判据读的是**元信息文案**（「大学专业排名」vs「最好学科排名」）而非新增独立字段 —— **因为库是用户可编辑的 JSON，老库可能缺字段；读文案则天然向后兼容，且不会与 `source.ruanke.name` 产生第二处真值。**

**实测各库的 `source.ruanke.name`**（判据的输入）：
```
0808/0811/0810/0812/0839/0816 → 「软科中国最好学科排名 2025 · X」   ⇒ bcsr
1401                       → 「软科中国大学专业排名 2026 · 集成电路科学与工程（本专业无 BCSR 学科榜，名次取自本科专业榜）」 ⇒ bcmr
```
**⇒ 1401 的文案里已内嵌「本专业无 BCSR 学科榜」的说明 —— 判据与说明同源，一致。**

**文案规格（已落地）**：
| 口径 | 徽章文本 | 表格列头 | tooltip |
|---|---|---|---|
| `bcsr` | `软科第 N · 前X%` | `软科 2025` | — |
| `bcmr` | **`软科专业榜第 N`**（无数值段） | **`软科专业榜 2026`** | 「本专业无 BCSR 学科榜，名次取自 BCMR 2026 本科专业榜」 |

**⭐ 我实测复算了 7 个专业的首条院校徽章（按已落地逻辑逐字复刻）**：
```
0810 [bcsr] 清华大学     → 软科第 6 · 前7%
0812 [bcsr] 清华大学     → 软科第 1 · 前3%
0839 [bcsr] 上海交通大学   → 软科第 8 · 前12%
0816 [bcsr] 武汉大学     → 软科第 1
0808 [bcsr] 西安交通大学   → 软科第 1 · 前3%
0811 [bcsr] 清华大学     → 软科第 1 · 前3%
1401 [bcmr] 清华大学     → 软科专业榜第 1        ★ 与 0812/0811 的「软科第 1」明确可区分
```

**⇒ 验收标准 H-V1 / H-V2 / H-V3 全部达成。**

**⭐ 一条我核查过的回归风险**：徽章文本改变后 `kind: 'ruanke'` 不变（badge type 不变、只改 text）⇒ 我 grep 过 `src/` + `electron/`，**未发现按「软科第」字符串匹配的逻辑 ⇒ 安全**。

#### ⚠️ 一条遗留建议（非阻塞）

**`displayRules.ruankeSource` 与 `assemble-new-libraries.mjs` 的 `META[code].ruankeSource` 是两处声明** —— 我实测：
```
0808/0811/1401 的 displayRules.ruankeSource = bcsr/bcsr/bcmr  ✅ 与 META 一致
0810/0812/0839/0816 的 displayRules.ruankeSource = undefined（缺省回落 bcsr）✅
```
**⇒ 当前一致，但**若阶段二新增专业时只改了脚本 META 忘了改库文件（或反之），就会漂移。

**建议加一条断言**（与 T01 的「抛错护栏」同一思路）：
> `assemble-new-libraries.mjs` 落盘前自检：`displayRules.ruankeSource` 必须等于 `META[code].ruankeSource`；不一致 ⇒ 拒绝写盘。


### 4A.2 P1-7：档位 tooltip 必须以 `rankingPolicy.tier` 为单一数据源

> ✅ **已由工程师实现并通过我实测**（2026-11-01 01:52）。本节改为**实现复核 + 一条我实测发现的新缺陷**。

#### 事实核实（我实测）

**① `tierText()` 硬编码 5 条文案** —— `src/lib/discipline.ts:117-123`（修复前）：
```ts
export function tierText(t: DisciplineTier): string {
  if (t === 'core') return '核心档（BCMR A+）'
  ...
  return '扩展档（无 BCMR 评级，被 GRAS/BCSR 收录）'
}
```
**② `tierRuleText()` 已实现但未被任何 UI 组件使用** —— `src/lib/discipline.ts:324`，`grep` 全 `src/` + `electron/` 确认**只有定义处与测试命中**。

#### ✅ 已落地的实现（我逐行复核）

**签名已改为 `tierText(t, catalog?)`（正是我推荐的选项③）**：
```ts
// src/lib/discipline.ts:127-135
export function tierText(t: DisciplineTier, catalog?: DisciplineCatalog | null): string {
  const rule = catalog ? tierRuleText(catalog)[t] : ''
  if (rule) return rule
  if (t === 'core') return '核心档（BCMR A+）'
  ... 5 条内置兜底
}
```
**⭐ 回落策略与我的规格逐字一致**（catalog 缺失或该项为空串 ⇒ 回落内置兜底，UI 永不出现空白 tooltip）。

**⭐ 调用链已打通**（我实测）：
```
SettingsView.tsx:1758   tierTexts={catalog ? tierRuleText(catalog) : undefined}
UniversityLibrarySettings.tsx:656   <Tooltip title={tierTexts?.[t] ?? tierText(t)}>
```
**⇒ 设置页「排名口径」区与院校卡片 tooltip 现在读同一份 `rankingPolicy.tier`。P1-7 的核心目的达成。**

**验收标准 I-V1 / I-V2 / I-V3 全部达成。**

#### ⭐⭐ 我实测发现的新缺陷：`basic` 的新文案对 0811 的 4 所院校**说假话**

**工程师把 `rankingPolicy.tier.basic` 改成了**：
> 「有 BCMR2026 评级但低于 A（本轮实测为 B+）；**该评级取自名次线内的 BCMR 记录，故随名次线一并入围**」

**`extended` 也改成了**（这是我上一轮建议的「名次线内」限定，✅ 正确）：
> 「**名次线内**无 BCMR 评级，但被 GRAS/BCSR 收录（学科强、本科专业榜未进入本轮收录范围）」

**⇒ 我逐专业实测验证这两条新文案是否与事实相符**：

| 文案 | 专业 | 违规数 | 判定 |
|---|---|---|---|
| `extended`「名次线内无 BCMR 评级」 | 0810/0812/0839/0816/0808/0811/1401 | **全部 0** | ✅ **全部成立** |
| `basic`「该评级取自名次线内的 BCMR 记录」 | **0811** | **4** | ❌ **违规** |
| | 0839（18）/0816（29）/1401（37） | 0 | ✅ 成立 |

**⇒ 0811 的 4 所 `basic` 院校，它们的 BCMR 名次全部超出 cutoff**：
```
中国矿业大学  bcmr=52（cutoff=39）  bcsr=39  gras=40
南方科技大学  bcmr=54              bcsr=38  gras=17
燕山大学      bcmr=64              bcsr=36  gras=40
江苏大学      bcmr=74              bcsr=75  gras=33
```
**⇒ 它们的 BCMR 评级（B+）恰恰【不在】名次线内 —— 它们是靠 BCSR/GRAS 腿入围的。** 新文案说「该评级取自名次线内的 BCMR 记录」对它们**是假话**。

**⇒ 但我同时指出：新文案的方向是对的，只是**「名次线内」这个限定加错了位置**。**

| 档位 | 正确的事实陈述 | 现状 |
|---|---|---|
| `extended` | 「名次线内无 BCMR 评级」 | ✅ **正确**（A 类 9 所在名次线外有评级 ⇒ 这句话在两种口径下都成立） |
| `basic` | 「**有 BCMR 评级但低于 A**（B+）；**该评级可来自名次线外**，本专业按名次线入围」 | ❌ 现文案反了 |

**⇒ 我的建议（改 `basic` 一条，不动 `extended`）**：

```json
"basic": "有 BCMR2026 评级但低于 A（本轮实测为 B+）；该评级可来自名次线外，本专业按名次线入围"
```

**理由**：
- `basic` 的**定义本身**（「有 BCMR 评级但低于 A」）**在两种口径下都成立** —— 0811 的 4 所确实有 B+ 评级（我实测线上 BCMR：中国矿业大学 B+、南方科技大学 B+、燕山大学 B+、江苏大学 B+）。
- 错的只是**后半句的归因**（「取自名次线内的 BCMR 记录」）。
- 改后：「有 BCMR 评级但低于 A」✓ 成立；「可来自名次线外」✓ 成立（覆盖 0811 的 4 所）；「本专业按名次线入围」✓ 成立。

**⇒ 这与 PM 签字的 P2-a 依据第 ② 条「P2-a 的实质是让 tier 的 tooltip 文案与它描述的事实对齐」完全同向 —— 且**本轮就能做到**（只改文案，不改数据）。**


#### 4A.4 PM v3 §5.3.1 / §5.3.2 裁定的同步（2026-11-01 PM 终版）

> PM 已把两条裁定写入需求文档 v3 §5.3.1 / §5.3.2。本节同步进方案，避免两边文档分叉。

##### 4A.4.1 §5.3.1：`rankingPolicy.tier.extended` 文案裁定

**裁定**：改为「**名次线内**无 BCMR 评级，被 GRAS/BCSR 收录」。

**为什么这句在两种口径下都成立**（PM 的论证，我复核确认）：

| 存储口径 | 该专业 extended 院校的 `bcmr` 列 | 「名次线内无 BCMR 评级」 |
|---|---|---|
| 既有 4 专业（截断存储） | `null`（名次线外被砍） | ✅ **成立** |
| 新 3 专业（全量存储） | A 类不存在，其 extended 院校线上确无 BCMR 记录 | ✅ **成立**（更弱的陈述，但为真） |

**⇒ P1-7 接线时不会引入新的事实性错误；P2-a 实施后该文案依然准确（届时可简化回「无 BCMR 评级」）。**

**⭐ 机器化判据**（PM 采纳我的建议，写入 §5.3.1）：
> **判据 = 「该校的 BCMR 评级在榜单原文里是不是 A 档」** —— 直接查榜单，**不依赖任何派生结果的自洽性**。

##### 4A.4.3 §5.3.2：`ruankeSource` 收敛为**目录级单一真值**

> ⚠️⚠️ **【2026-11-01 02:00 实测更新 —— PM 纠正了我一处过时描述】**
> 我在本节原写的状态表（目录「未填」/ 脚本 META「已填」）是**修复前的快照，现已过时**。
> **当前真实状态（我 02:00 实测）**：
> ```
> public/disciplines.json                         ✅ 已填 3 处（:92 0808=bcsr / :106 0811=bcsr / :120 1401=bcmr）
> scripts/assemble-new-libraries.mjs 的 META[code]  ✅ 字面声明【已删除】（我实测 META 块内 ruankeSource 字面声明 = false）
> scripts/.../loadCatalogRuankeSources() :341-357  ✅ 从目录读（:461 调用）
> ```
> **⇒ 真实状态：目录 = 唯一真值 ✅；脚本 META 的第二份声明 = 已删除 ✅；PM 裁定三条全部落地 ✅。**

**（以下为裁定内容，保留供追溯）**

**问题**（裁定时的状态）：
| 位置 | 状态 |
|---|---|
| `scripts/assemble-new-libraries.mjs` 的 `META[code]` | ✅ 已填 |
| `src/types.ts` 的 `Discipline` 接口 | ✅ **已预留** `ruankeSource?` / `ruankeLabel?` |
| `public/disciplines.json` | 🔴 **未填** |

**⇒ 「目录（待填）+ 脚本 META（已填）」两处并存，阶段二新增专业时忘了改脚本就会静默用错口径。**

**PM 裁定三条**（✅ 均已落地）：
1. **目录是唯一真值** —— `disciplines.json` 的专业条目写明 `ruankeSource` 与 `ruankeLabel`；
2. **脚本改为从目录读**，或加断言「`META[code].ruankeSource` 必须与 `disciplines.json` 一致，不一致即失败」；
3. 与 `derivationMode` 是同一原则：**配置一律在目录声明，不在代码里**。

**⭐ PM 已撤回的 `derivationMode` 建议（我采纳其反驳）**：
> **【v3 修正】** 原写的「显式声明 `derivationMode`（full/truncated）」**已撤回**（采纳主理人反驳：存储形态是派生实现细节，由同步链按存储形态自动识别，再暴露一个正交维度**只增加漂移面而不增加信息**）。
> **保留：必须显式写 `ruankeSource`（'bcsr'/'bcmr'），不许缺省。**

**⭐ 我实测的 `ruankeSource` 完整分布（2026-11-01 02:00）**：

| 位置 | 数量 | 性质 |
|---|---|---|
| `public/disciplines.json` | 3 | **目录级真值** ✅ |
| `scripts/assemble-new-libraries.mjs` 的 `META[code]` | **0** | 第二份声明**已删** ✅ |
| 同上：`loadCatalogRuankeSources()` + `:461` + `:554` | 3 | **读取/派生**，非声明 |
| 院校库 `displayRules.ruankeSource` | 3（0808/0811/1401） | 随库落盘的**派生产出** |
| `electron/universityService.ts` 的 `inferRuankeSource()` | 1 | 运行时**推断**（读 `source.ruanke.name` 文案） |

**⇒ 声明只有 1 处（目录），其余全是「读」或「产出」** —— 与「配置单一真值」原则一致 ✅


##### 4A.4.4 ✅ 兜底文案分叉 —— **已修复并通过我的实测**（PM 任务 #13）

**我实测发现的原始问题**：`tierText()` 的兜底文案与目录 `rankingPolicy.tier` **2/5 档分叉**：
- `basic`：目录已改对（「该评级**可来自名次线外**」），兜底仍是旧假文案（「取自名次线内的 BCMR 记录」）
- `extended`：目录有「（学科强、本科专业榜未进入本轮收录范围）」，兜底少了后半句

**⇒ 兜底路径的触发条件**：`catalog` 为 null/undefined，**或** `tierRuleText(catalog)[t]` 为空串 —— **即「专业目录加载失败 / 该档键缺失」时，用户看到的就是兜底文案** ⇒ 目录加载失败时，0811 的 4 所院校的 tooltip **依然说假话**。

**✅ 已落地的修复（我逐行复核）**：

```ts
// src/lib/discipline.ts:140-152
export const TIER_FALLBACK_TEXT: Record<DisciplineTier, string> = {
  core: 'BCMR2026 评级 = A+',
  standard: 'BCMR2026 评级 = A',
  basic: '有 BCMR2026 评级但低于 A（本轮实测为 B+）；该评级可来自名次线外，本专业按名次线入围',
  program101: '入选教育部计算机领域『101 计划』33 所试点高校（仅 0812 生效）',
  extended: '名次线内无 BCMR 评级，但被 GRAS/BCSR 收录（学科强、本科专业榜未进入本轮收录范围）'
}

export function tierText(t: DisciplineTier, catalog?: DisciplineCatalog | null): string {
  const rule = catalog ? tierRuleText(catalog)[t] : ''
  if (rule) return rule
  return TIER_FALLBACK_TEXT[t] ?? TIER_FALLBACK_TEXT.extended
}
```

**⭐ 我实测逐档对比：5/5 档兜底 == 目录，逐字一致 ✅**

**⭐ 而且「一致性」已被固化成自动断言**（我建议的，`tests/qa/qa-v4-multi-discipline-library.test.ts:256`，**实测存在时间 2026-11-01 01:55:07**，我 02:00 复跑该文件 **80/80 全绿** ✅）：
```ts
it('代码内置兜底必须与专业目录 rankingPolicy.tier 逐字一致（否则 tooltip 会与口径说明不一致）', () => {
  for (const t of tiers) expect(TIER_FALLBACK_TEXT[t], `档位「${t}」的内置兜底文案与 … 不一致`).toBe(rule![t])
})
```
**⇒ 「目录改了、兜底没改」这类漂移**当场变红**，而不是等用户在「目录加载失败」的边缘场景下才发现。**

##### 4A.4.5 ⭐ PM 提的第 4 处一致性风险 —— **成立，我实测确认并补充边界**

**PM 提的风险**：运行时徽章文案走 `inferRuankeSource(library.source)`（读**文案**），而院校库 `displayRules.ruankeSource` 是**另一个来源** —— 两者对**同一份库**应一致，但**用户可编辑/导入的库**可能只改了一侧。

**⇒ PM 的判断成立**。我实测推演了这个场景：
```
场景：用户导入的库把 displayRules.ruankeSource 改成 bcmr，但 source.ruanke.name 仍是「最好学科排名」
  → buildBadges 用 rules（displayRules）→ 显示「软科专业榜第 N」
  → 但库的 source.ruanke.name 说「最好学科排名」→ 库级元信息与徽章矛盾
```

**⭐ 我实测当前 7 个库的实况（全部一致）**：
```
0810 infer=bcsr displayRules=(缺省) → 生效=bcsr ✅
0812 infer=bcsr displayRules=(缺省) → 生效=bcsr ✅
0839 infer=bcsr displayRules=(缺省) → 生效=bcsr ✅
0816 infer=bcsr displayRules=(缺省) → 生效=bcsr ✅
0808 infer=bcsr displayRules=bcsr   → 生效=bcsr ✅
0811 infer=bcsr displayRules=bcsr   → 生效=bcsr ✅
1401 infer=bcmr displayRules=bcmr   → 生效=bcmr ✅
```
**⇒ 现有 7 个库无漂移。** 但这是**当前状态**，不是**结构性保证** —— 用户可编辑的库仍可能漂移。

**⇒ 我建议的实现（比「断言失败」更温和）**：

| 方案 | 做法 | 评价 |
|---|---|---|
| ① 断言失败 | 读库时校验两者一致，不一致即抛错 | ❌ **太硬** —— 用户手改一个字段就整个库打不开，违反「用户数据不可摧毁」 |
| **② ⭐ 以 `displayRules` 为准 + 告警** | 徽章用 `displayRules.ruankeSource`（显式声明优先）；若与 `inferRuankeSource(source)` 不一致 → **在库级元信息里标注冲突**，不阻断 | ✅ **推荐** —— 显式声明优先于推断；不一致是可诊断的状态，不是致命错误 |
| ③ 只用 `inferRuankeSource` | 忽略 `displayRules` | ❌ 白白丢掉一个显式字段，且 `displayRules` 已经是库的公开契约 |

**⇒ 落点**：`electron/universityService.ts` 已经在 `:409` 用 `ruankeSource: inferRuankeSource(library.source)` 构造 `rules` ⇒ **改为优先读 `library.displayRules.ruankeSource`，缺失才回落推断**，并在两者冲突时把冲突信息带进返回结构（供设置页显示）。

##### 4A.4.6 ⭐ 档位图例的两句必须配对阅读（PM 提醒，我采纳）

PM 提醒的「口径配对」很关键，我把它固化为方案里的读法指引：

```
extended：「名次线内 无 BCMR 评级，被 GRAS/BCSR 收录」
basic   ：「有 BCMR 评级但低于 A；该评级【可来自名次线外】，本专业按名次线入围」
        ↑ 两句合起来才完整表达真实语义：**评级可能有，但要看它在不在名次线内。**
```

**⇒ 建议在设置页「排名口径」区把这两句**相邻展示**（中间加一句「⇒ 合起来读」），避免读者只看其中一句产生误解。**

##### 4A.4.7 A 类 9 所的分类 —— **最终口径（我实测，按「断言式 vs 描述式」划分）**

PM 与我在这一项上反复校准了两轮，最终以「**intro 是否断言式地提到 BCMR 有名次**」为判据（我实测提取每所的 BCMR 分句后逐条判定）：

| 类别 | 所数 | 院校 | intro 的 BCMR 片段 |
|---|---|---|---|
| **★ 断言式矛盾**（明写名次 **+ 档位**） | **6** | 0812 齐鲁工业大学(#93 A档)、重庆邮电大学(#45 A档)、安徽大学(#50 A档)、南京邮电大学(#45 A档)、南京信息工程大学(#61 A档)；0839 海南大学(#41 B+档) | `BCMR2026 全国第 45（A 档）` |
| **◐ 断言式（明写名次，无档位字样）** | **2** | 0810 广东工业大学(#43)、宁波大学(#39) | `BCMR2026 全国第 43、BCSR2025 全国第 30` |
| **○ 仅描述性**（说「未进入前 30」） | **1** | 0839 广州大学 | `BCMR2026 该专业未进入软科榜单前 30（证据库 bcmr 为 null）` |
| **合计** | **9** | **9 所的 tier 标签全错**（无论哪种矛盾形式） | — |

**⇒ 精确表述（我与 PM 的最终共识）**：
- **8 所的 intro 断言式地提到 BCMR 有名次**（6 所带档位字样 + 2 所不带）
- **1 所（广州大学）的 intro 措辞特殊**（「未进入前 30」），不属「静默无提及」
- **9 所的 tier 标签全错**

**⇒ 对 P2-a 的意义**（PM 已写入 §4.6）：P2-a 实施后 **A 类 9 所必须同步升档**（tier 标签全错），**B 类 34 所不动**。

**⭐ 两个数字口径必须分清（PM 特别强调，我确认）**：

| 口径 | 数字 | 用途 |
|---|---|---|
| **P2-a 的升档范围** | **9 所**（6★ + 2◐ + 1○，tier 标签全错） | ⭐ **验收清单用这个数**，且须写成 `expect(升档院校数).toBe(9)` 精确形式 |
| 「intro 与 tooltip 矛盾的表现形式」 | 6 字面 / 2 仅名次 / 1 描述性 | 只用于**排文案复核的优先级**，不是升档范围 |

**⇒ 写成「升档 6 所」会漏 3 所（0810 的 2 所 + 广州大学）；写成「升档所有 extended」会误伤 B 类 34 所。**

**⭐ 关键区分（避免混淆）**：
- **「intro 是否与 tooltip 矛盾」** → 8 所断言式 + 1 所描述性 = 9 所都有某种形式的不一致
- **「tier 标签是否为假」** → **9 所全是**（与 intro 矛盾的形式不影响标签本身为假）

⇒ **P2-a 的验收清单用「9 所」这个数**（标签全错）；「6/2/1」只是描述矛盾**表现形式**的分类，用于写文案复核时的优先级。

### 4A.3 P2 的最终边界（PM 已签字，本轮不执行）

| # | 事项 | PM 签字 | 我的补充 |
|---|---|---|---|
| **P2-a** | 全局口径统一为**全量** | ✅ 签字，本轮不执行 | ⚠️ **实施时需连带处理两件事**（PM 已提第一条）：① **A 类 9 所必须同步升档**；② **0839 的 10 所 intro 文案**「未进入软科榜单前 30（证据库 bcmr 为 null）」需复核（P2-a 后不准确） |
| **P2-c-a** | 0810 的 GRAS 编号统一到 mainland 连续序号 | ✅ 签字，本轮不执行 | ⚠️ **红线我确认**：只改**存储**，**不改 `deriveChinaMainlandOrder` 的派生逻辑**（那是改「真值生成规则」，属另一议题） |
| — | 阶段二新增专业**默认口径** | ✅ **默认「全量」**（= 方案 D 下新专业的形态） | ⚠️ **⭐ 已按 PM v3 Q14 修正**：PM **撤回**了 `derivationMode: 'full' | 'truncated'` 的建议（存储形态是**派生实现细节**，由同步链按存储形态自动识别，再暴露一个正交维度**只增加漂移面而不增加信息**）。**保留的唯一要求**：阶段二新增专业时**必须在 `disciplines.json` 显式写 `ruankeSource`（'bcsr'/'bcmr'，不许缺省）**，且**不得在代码里出现第二份声明**（§5.3.2） |

**⭐ 我给阶段二的一条硬规则**（源自本轮三次踩坑）：

> **判据必须是「用户看到的事实是否为真」或「接口自返的注册表」，不能是「派生结果能否自洽」。**
>
> - ❌ 「既有 4 专业复算 0 漂移 ⇒ 截断语义正确」—— 那是恒等式（同义反复）
> - ❌ 「用一级学科码推导本科专业码」—— 三榜码体系独立，推导必错
> - ✅ 「该校的 BCMR 评级在榜单原文里是不是 A 档」
> - ✅ 「这个码在注册表里对应什么专业名」


## 5. 新增工学专业的技术设计

### 5.1 既有 5 环链路的完整技术流程

我核对了 `scripts/` 下与新专业相关的 5 个脚本，链路如下：

```
┌─ 环 1 ─────────────────────────────────────────────────────────────────────┐
│ scripts/fetch-new-disciplines.mjs                                          │
│ 输入：SPECS[]（每个专业三套码 + 最近的 GRAS 学科）                        │
│ 动作：node 内置 fetch 打三榜 → normalizeBcmr/Bcsr/Gras →                  │
│       deriveChinaMainlandOrder(gras,'mainland')                           │
│ 产出：docs/evidence/raw-<code>-<majorCode>.json                           │
│       { capturedAt, discipline, endpoints, counts, bcmr[], bcsr[], gras[] } │
│ 校验点：① 三个榜都调用 normalize*（统一抛错策略）                          │
│         ② detectApiError 识别「HTTP 200 + code=-1」参数错误               │
│         ③ gras 为空数组 → grasSubjectCode 必为 null                       │
│ ⚠️ 缺陷：当前 0808/0811/1401 的 raw 已在手，不需要重跑                     │
└──────────────────────────────────────────────────────────────────────────────┘
                                    ↓
┌─ 环 2 ─────────────────────────────────────────────────────────────────────┐
│ scripts/derive-new-disciplines.mjs                                        │
│ 输入：docs/evidence/raw-<code>-<majorCode>.json                            │
│ 动作：esbuild 内存编译 src/lib/rankingSync.ts → 调 computePhase1            │
│       for n in 15..80: 找「入选数 ≥ 50 的最小 cutoff」                     │
│ 产出：docs/evidence/phase1-<code>-n<N>.json                                │
│       { code, cutoff, tally, schools[] }                                   │
│ 校验点：① 复用 computePhase1（**不复制入选规则**）                         │
│         ② tally = summarizePhase1(schools)                                │
│ ⚠️ 缺陷：0808/0811/1401 的 phase1 是**用全量 list 算的** → 与截断口径不一致 │
└──────────────────────────────────────────────────────────────────────────────┘
                                    ↓
┌─ 环 3 ─────────────────────────────────────────────────────────────────────┐
│ scripts/build-new-library-skeletons.mjs                                    │
│ 输入：docs/evidence/phase1-<code>-n<N>.json                                │
│       + docs/evidence/fourth-round-evaluations.json                        │
│       + 既有 4 库的 identity 字段（enName/motto/location/brand/links/qs）  │
│ 产出：docs/evidence/skeleton-<code>.json                                   │
│       每条：{ name, id, disciplineLevel, inRotation, rank{bcmr,bcsr,gras,by, │
│               tier}, ruanke, identity{...} }                              │
│ 校验点：① disciplineLevel 取自第四轮官方名单，无则 null（**不推断**）        │
│         ② identity 从既有库复用，缺失项列入 needIdentity                   │
│ ✅ 无缺陷：ruanke 已正确生成（BCSR 优先，无则 BCMR）                        │
└──────────────────────────────────────────────────────────────────────────────┘
                                    ↓
┌─ 环 4 ─────────────────────────────────────────────────────────────────────┐
│ scripts/assemble-new-libraries.mjs                                        │
│ 输入：docs/evidence/skeleton-<code>.json                                   │
│ 动作：buildUniversity() 逐条合成 → 挂 scope/fieldNotes/source/rotation      │
│ 产出：public/universities-<code>.json                                      │
│ 校验点：① 军队院校 inRotation=false                                        │
│         ② intro 只陈述第四轮档位 + 城市（**可核查事实**）                  │
│ ⚠️ **缺陷 B 根因在此**：buildUniversity() 漏了 ruanke 字段                  │
│ ⚠️ **缺陷 F 关联**：此环不写 tier（铁律）✅                                 │
└──────────────────────────────────────────────────────────────────────────────┘
                                    ↓
┌─ 环 5 ─────────────────────────────────────────────────────────────────────┐
│ scripts/merge-new-disciplines.mjs                                          │
│ 输入：raw-*.json + phase1-*.json + skeleton-*.json                          │
│ 动作：buildEntry() 构造证据库条目 → 幂等替换同 code → 追加                 │
│ 产出：public/discipline-rankings.json 的对应条目                            │
│ 校验点：① 骨架/phase1/rotation 三方数量自洽                               │
│         ② 军队院校不进轮播池                                               │
│ ⚠️ **缺陷 A 根因在此**：写 `gras.list` 而非 `gras.chinaMainlandOrder`      │
│ ⚠️ **缺陷 F 根因在此**：三榜 list 未按 cutoff 截断                          │
│ ⚠️ **缺陷 C 根因在此**：--write 时在 public/ 产 .bak（已改为 docs/evidence/ 快照）│
└──────────────────────────────────────────────────────────────────────────────┘
                                    ↓
                    public/disciplines.json（目录登记）+ src/lib/rankingSync.ts
                    （RANKING_ENDPOINTS + EXCLUSIONS）+ src/lib/discipline.ts
                    （GRAS_NEAREST_NEIGHBOR）
```

### 5.2 新增一个专业：必须同步改动的代码位置清单（完整、无遗漏）

| # | 文件 | 改什么 | 漏了会怎样 |
|---|---|---|---|
| **1** | `public/disciplines.json` | `disciplines[]` 加一条：`code` / `name` / `majorName` / `majorCode` / `category` / `library`（`universities-<code>.json`）/ `grasSubject` / `grasSubjectAvailable` / `order`（**必须递增且不重复**）/ `enabled` / `note` | 目录读不到该专业 → 切换专业列表里没有它 |
| **2** | `public/disciplines.json` → `rankingPolicy.selection` | **追加**该专业的定档过程（cutoff + 实到所数 + 榜源限制） | 文档与数据脱节（PM §4.1 明确要求） |
| **3** | `public/disciplines.json` → `rankingPolicy.statement` | 若该专业是单榜/双榜，须写明 | 界面口径说明错误 |
| **4** | `public/discipline-rankings.json` → `disciplines[]` | 由环 5 自动写入（**不要手改**） | — |
| **5** | `public/universities-<code>.json` | 由环 4 自动产出（**不要手改**） | — |
| **6** | `src/lib/rankingSync.ts` → `RANKING_ENDPOINTS` | 加一条：`code` / `majorName` / `majorCode`（**BCMR 本科专业码**）/ `bcmrUrl` / `bcsrUrl` / `bcsrSubjCode`（**国标一级学科码**）/ `grasUrl` / `grasSubjectCode`（**软科 AS 码**，无则 `''` + `null`） | **同步脚本不认这个专业** → 该专业永远不参与年度同步 |
| **7** | `src/lib/rankingSync.ts` → `EXCLUSIONS` | 若有单腿入选的院校需剔除，加一条 + **注释写明剔除理由**（对齐 0810/0812/0811 的写法） | 单腿院校混入名单（口径不符） |
| **8** | `src/lib/rankingSync.ts` → `EXCLUSIONS` **注释** | 该表是**代码常量不是数据字段**（文件里有 3 条理由的完整论证） | **不要**把剔除名单放进 JSON —— 会被下一轮同步机械继承，丧失可审查性 |
| **9** | `src/lib/discipline.ts` → `GRAS_NEAREST_NEIGHBOR` | **仅当该专业 `grasSubjectAvailable === false` 且确有最近邻学科时**才加 | 用户看不到最近邻澄清（0808 就是这个情况） |
| **10** | `src/types.ts` | 若新增字段形状（如 `nearestSubject`），补类型声明 | 类型契约与数据脱节 |
| **11** | 测试 | §4.4 / §4.5 的动态化 | 新专业一进来就红一片 |
| **12** | `docs/evidence/*` | 保留原始证据（`raw-` / `phase1-` / `skeleton-`） | 名单不可复核（违反「可被第三方复核」） |
| **13** | `public/disciplines.json` → `disciplines[].library` 字段 | 必须是 `universities-<code>.json`，且**文件真实存在** | `readSeedLibrary` 返回 null → 切换后空库 |

**❌ 不需要改的位置（实测确认）**：

| 文件 | 为什么不用改 |
|---|---|
| `src/lib/discipline.ts` 的 `tierOf()` | 它只读证据库 `selection.phase1.schools[].tier`，**与专业数量无关**，天然支持新增专业 |
| `src/lib/discipline.ts` 的 `bcmrTierToTier()` | 评级→档位映射，与专业无关 |
| `src/lib/discipline.ts` 的 `normalizeDisciplineCatalog()` | 目录归一化，**逐条剔除脏数据 + 排序**，天然动态 |
| `src/lib/rankingSync.ts` 的 `computePhase1()` | 只读 `discipline` 入参，**无 per-专业分支**（这正是「数据驱动」架构的价值） |
| `src/types.ts` 的 `University` / `UniversityLibrary` | 无 per-专业字段 |
| `electron/store.ts` | 全部按 `code` 参数化 |
| `electron/universityService.ts` 的 `buildBadges()` | 按字段有无产出，不分专业 |
| **`src/data/fieldDirections.ts`** | 见 §5.5 |

### 5.3 新增专业的标准操作流程（SOP）

```
【Step 0】码表核实（三套码各自独立实测，禁止跨榜套用）
  ① BCSR：node -e "fetch('.../bcsr/rank?target_yr=2025&yr=2024&subj_code=<国标一级码>')"
     → 记录条数 + 冠军 + 前 5（**BCSR 用国标一级学科码**）
  ② BCMR：node -e "fetch('.../bcmr/rank?year=2026&majorCode=<软科本科专业码>')"
     → 记录条数 + 冠军（**BCMR 用软科自己的本科专业码，与国标本科码不一致！**）
     ⚠️ ⚠️ **我此前在此处写错**（把 080501 当成材料科学与工程）。**权威注册表实测：080401 = 材料科学与工程（136 所）** —— 详见 §5.4.1
  ③ GRAS：从 subjCategory 拉 57 学科全表（见 §5.4），找精确对应或最近邻
     → 记录 AS 码 + 中国内地院校数

【Step 1】写 SPECS（scripts/fetch-new-disciplines.mjs）
  ⚠️ SPECS 是**硬编码常量** → 每次加专业都要改这个文件

【Step 2】跑环 1 → raw-<code>-<majorCode>.json（人工核对三榜条数与冠军）

【Step 3】跑环 2 → phase1-<code>-n<N>.json
  ⚠️ 必须**先修环 2 的全量/截断口径不一致**（见 §3.4），否则 phase1 与最终落盘不同源

【Step 4】跑环 3 → skeleton-<code>.json（核对 needIdentity 列表）

【Step 5】跑环 4 → universities-<code>.json
  ⚠️ 必须**先修 buildUniversity 漏 ruanke**（缺陷 B）

【Step 6】跑环 5 → discipline-rankings.json
  ⚠️ 必须**先修 gras 字段名 + list 截断**（缺陷 A + F）

【Step 7】改代码常量
  ① src/lib/rankingSync.ts → RANKING_ENDPOINTS 加一条
  ② src/lib/rankingSync.ts → EXCLUSIONS 加剔除（若有）+ 理由注释
  ③ src/lib/discipline.ts → GRAS_NEAREST_NEIGHBOR（若 grasSubjectAvailable=false 且有最近邻）

【Step 8】改 public/disciplines.json
  ① disciplines[] 加一条（order 递增且不重复）
  ② rankingPolicy.selection / statement 追加定档说明

【Step 9】补第四轮学科评估档位（docs/evidence/fourth-round-evaluations.json）
  ⚠️ 2020 年后设立的新学科（如 1401）第四轮无名单 → 全 null 是事实，不是缺失

【Step 10】写 fieldDirections（6 条，各专业独立）
  ⚠️ 由人工撰写；脚本不推断

【Step 11】跑测试 → 全部动态化后应零改动通过
  ⚠️ 若测试红了，先查「是不是该改成动态」而不是「改期望值」

【Step 12】验收
  ① computePhase1 复算 == 落盘（黄金测试自动覆盖）
  ② 按 cutoff 截断后复算 == 落盘（防缺陷 F 复发）
  ③ 切换专业实测：卡片渲染、徽章、色彩、前沿方向
  ④ 隔离性：课表/计划/学期/倒计日/pin 零变化
```

### 5.4 GRAS 57 学科完整名单（我实测拉取，用于码表核实）

#### 5.4.1 ⭐⭐ 码↔名对照：**必须查注册表，禁止推导**（2026-11-01 修正）

> ⚠️⚠️ **我此前在此处犯过错，并已作废原修正**：我用「国标一级学科码 → 推导本科专业码」，把 `080501`（能源与动力工程）误当成材料科学与工程。
> **PM（许清楚）用软科接口自返的权威注册表发现该错误，我已用注册表独立复核确认 —— 她是对的。**

**软科三榜用三套独立码，且 BCMR 码既不等于国标本科码、也不等于一级学科码**：

| 榜 | 注册表位置 | 条数（实测） | 码口径 |
|---|---|---|---|
| BCSR | `bcsr.data.subjCategory`（树形 `subjs`） | **103** | **国标一级学科码** |
| BCMR | `bcmr.data.majors`（**树形 `children`，须展平**） | **944**（展平后） | **软科本科专业码**（与国标本科码不同） |
| GRAS | `gras.data.subjCategory`（树形 `subjs`） | **57** | **软科 AS 码** |

**权威对照（我实测，可直接查）**：

```
BCSR 一级码 → 名                       BCMR 本科码 → 名
  0802 → 机械工程                       080201 → 机械工程
  0803 → 光学工程  ★不是土木！           080202 → 机械设计制造及其自动化
  0804 → 仪器科学与技术                 080401 → 材料科学与工程  ★
  0805 → 材料科学与工程                  080501 → 能源与动力工程  ★
  0807 → 动力工程及工程热物理            080601 → 电气工程及其自动化
  0809 → 电子科学与技术                  080702 → 电子科学与技术
  0810 → 信息与通信工程                  080801 → 自动化
  0812 → 计算机科学与技术                081001 → 土木工程  ★（与一级码 0814 不对齐！）
  0814 → 土木工程  ★                    081301 → 化学工程与工艺
  0817 → 化学工程与技术                  082501 → 环境科学与工程
  0818 → 地质资源与地质工程              080703 → 通信工程
  0830 → 环境科学与工程                 080901 → 计算机科学与技术
  0839 → 网络空间安全                  080904K → 信息安全
                                        080704 → 微电子科学与工程
```

**★ 三条易错点**：

| # | 易错点 | 实证 |
|---|---|---|
| 1 | **「0803 = 土木工程」是错的** —— 0803 = **光学工程**（BCSR 49 条、冠军华中科技大学 —— **数值全对、学科标签错**）。土木工程 = **0814** | BCSR 注册表 |
| 2 | **「080401 返回 0 条」是我的误判** —— `080401` = 材料科学与工程（**136 所，冠军上海交大 A+**）；`080501` = 能源与动力工程（106 所，冠军西交）。我误把 `080501` 当成材料 | BCMR 注册表 |
| 3 | **BCSR 一级码与 BCMR 本科码「看起来该对齐」时往往不对齐**（土木：0814 vs 081001；化学：0817 vs 081301） | 三榜码体系独立 |

**⇒ 流程硬规则（写进 §5.3 SOP 的 Step 0）**：

> **Step 0 必须先取三个注册表并落盘到 `docs/evidence/`（版本化证据文件），再定码。禁止任何形式的「按码推导码」。**
>
> 落盘要求：
> - `bcsr-subjects.json`（103 条，树形展平）
> - `bcmr-majors.json`（**944 条，树形展平** —— BCMR 的 `majors` 是 `id/pid/name/code/ordNo/remark/children` 结构，不展平无法按 code 直查）
> - `gras-subjects.json`（57 条，树形展平）
> - **`discipline-code-registry.json`**（建议新增）：「码 → 名 → 三榜实测条数 → 是否精确对应」的对照表，让定码**一次查询**完成，不必再发网络请求
> - 每份带 `capturedAt` + `sourceUrl` + **接口返回的原始条数校验**（BCSR 103 / BCMR 944 / GRAS 57），以便接口变更时能对比

### 5.5 `src/data/fieldDirections.ts` —— 主理人的理解**正确**，实测确认

**主理人问**：「该文件是通信专用的 6 个方向，但只是 App.tsx 的兜底 fallback；各专业院校库内自带各自的 6 个方向 —— 确认这个理解是否正确？」

**我的实测结论：完全正确，且比「兜底」更精确 —— 它只在首帧生效。**

**实测证据 1**：`src/App.tsx:71-77` 的注释逐字写着：

```ts
/**
 * V4：前沿方向的专业无关兜底 —— 仅在首帧（`disc:get` 返回前）避免右栏空白。
 * 取到的 `snap.fieldDirections` 为空时**不回退到这里**：内置 6 条是通信方向，
 * 在测绘 / 信息安全专业下显示属于错误数据。
 */
import { fieldDirections as fallbackFieldDirections } from './data/fieldDirections'
```

**实测证据 2**：7 个库的 `fieldDirections` **各 6 条，内容完全不同**：

```
0810  6G与太赫兹通信 / 空天地海一体化网络 / 通感一体化ISAC / 卫星互联网与低轨星座 / 智能超表面RIS / 量子通信与KQD
0812  （计算机方向）
0839  （信息安全方向）
0816  （测绘方向）
0808  新型电力系统与「双碳」/ 特高压输电UHV / 电力电子与宽禁带器件 / 柔性直流输电VSC-HVDC / 电机与电驱动 / 储能与电氢耦合
0811  工业人工智能与智能制造 / 自主无人系统 / 强化学习与具身智能 / 工业互联网与数字孪生 / 机器人与多智能体协同 / 脑机接口与神经工程
1401  先进制程与GAA器件 / EDA与设计自动化 / Chiplet与先进封装 / 存算一体与类脑芯片 / 第三代半导体 / 光刻与国产装备
```

**实测证据 3**：`electron/universityService.ts:359-361` 的 `getFieldDirections(code)` 读的是**库文件**的 `fieldDirections` 节；`electron/store.ts:322` 归一化时透传该字段。

**⇒ 结论**：
- **`src/data/fieldDirections.ts` 不需要为新专业改动。**
- 它的**唯一作用**是「`disc:get` 返回前的首帧空白填补」，而那段时间内用户还没切专业（默认专业是 0810 通信）—— 语义正确。
- `App.tsx:336` 的 `setFieldDirections(snap.fieldDirections)` 是**直接覆盖**（不做 fallback 合并），所以「取到空数组时**不**回退到通信方向」的注释描述与代码一致。
- ⚠️ **但有一个隐含前提**：`disc:get` 返回后，若某专业的 `fieldDirections` 为空数组，界面会走 `App.tsx:997` 的「本专业前沿方向待录入」空态。**这要求新专业的 `fieldDirections` 必须自己带 6 条**（各专业库已自带 ✅）。
- **新增专业时唯一要做的事**：`universities-<code>.json` 里带 6 条 `fieldDirections`（人工撰写，脚本不推断）。

### 5.6 阶段二候选清单的技术就绪度评估（**2026-11-01 按权威注册表全面重测**）

> ⚠️ **本表已作废我上一版的全部内容** —— 上一版存在两处码↔名错误（把 `080501` 当成材料科学与工程；把 `0803` 当成土木工程），根因是**用码推导码**。现按 §5.4.1 的注册表口径重测。

**我用接口自返的注册表 + 逐榜实测，7 个候选全部核实**（PM v2 清单已采纳）：

| 批次 | 候选 | BCSR（一级码） | BCMR（本科码） | GRAS（AS 码） | **口径分级（PM 采纳的三级标注）** | cutoff 可达 50？ | 就绪度 |
|---|---|---|---|---|---|---|---|
| **1** | **0802 机械工程** | 115（`0802`） | 71（`080201`） | AS0201 机械工程 | ✅ **精确** | ✅ 易达 | 🟢 **第一批首选** |
| **1** | **0814 土木工程** | 83（`0814`） | 273（`081001`） | AS0211 土木工程 | ✅ **精确** | ✅ 易达 | 🟢 **第一批首选**（原 0803 是光学工程，已替换） |
| **2** | **0805 材料科学与工程** | 122（`0805`） | 136（`080401`） | AS0213 材料科学与工程 | ✅ **精确** | ✅ 易达 | 🟢 **第二批首选** |
| **2** | **0830 环境科学与工程** | 103（`0830`） | 26（`082501`） | AS0216 环境科学与工程 | ✅ **精确** | ✅ 易达 | 🟢 **第二批**（替换榜源不足的 0818 地质，BCSR 仅 22 条） |
| **3** | **0807 动力工程及工程热物理** | 53（`0807`） | 106（`080501` 能源与动力工程） | AS0215 能源科学与工程 | ⚠️ **最近邻** | ✅ | 🟡 第三批；需最近邻提示 |
| **3** | **0809 电子科学与技术** | 63（`0809`） | 94（`080702`） | AS0214 纳米科学与技术 | ⚠️ **最近邻** | ✅ | 🟡 第三批；需最近邻提示 |
| 备选 | **0817 化学工程与技术** | 90（`0817`） | 175（`081301` 化学工程与工艺） | AS0212 化学工程 | ⚠️ **名字近似**（BCSR「化学工程与技术」vs GRAS「化学工程」） | ✅ | 🔴 备选（**与 0807/0809 的「最近邻」区分标注**，PM 采纳） |

**⇒ 宣传口径（PM v2 已改，我确认）**：
> **4 个精确对应**（0802 机械 / 0814 土木 / 0805 材料 / 0830 环境）+ **2 个最近邻**（0807 动力 / 0809 电子）+ **1 个名字近似**（备选 0817 化学工程与技术）
> **⇒ 三级口径标注（PM 采纳我提出的细分）**：**精确** / **最近邻** / **名字近似** —— 0817 单独标注，不与 0807/0809 同级
> **+ 备选 0817 化学工程与技术**（GRAS 侧名字近似，单独标注）

**⭐ 三点提示**：

1. **双榜专业按 0839 / 0816 / 0808 既有先例处理** —— **不得借用邻接学科名次**（铁律）。
2. **cutoff 退化分支降级为「兜底规则」**：本轮 7 个候选的 BCSR 条数（53~122）**全部 ≥ 50**，不触发退化分支。但退化分支**仍须实现**（PM 已采纳我做「显式逻辑、不许硬编码」的建议），作为未来榜源受限专业的兜底。
3. **0817 的 GRAS 口径是「名字近似」而非「精确对应」**（BCSR 0817「化学工程与技术」vs GRAS AS0212「化学工程」）—— 建议在候选表里与 0807/0809 的「最近邻」区分标注。


## 6. 关键流程图

### 6.1 数据契约现状与目标

```mermaid
graph TB
    subgraph NOW["现状（我实测）"]
        A1["0810 gras.chinaMainlandOrder<br/>15条 ✓"]
        A2["0812 gras.chinaMainlandOrder<br/>44条 ✓"]
        A3["0839 gras 无序数组 ✓"]
        A4["0816 gras 无序数组 ✓"]
        A5["0808 gras.chinaMainlandOrder ✓<br/>但 bcmr.list 全量304 ✗"]
        A6["0811 gras.chinaMainlandOrder ✓<br/>但 bcmr.list 全量242 ✗"]
        A7["1401 gras.chinaMainlandOrder ✓<br/>但 bcmr.list 全量67 ✗"]
    end
    subgraph TARGET["目标：统一契约"]
        T1["gras.chinaMainlandOrder<br/>7/7 统一 ✓"]
        T2["三榜 list 按 cutoff 截断<br/>7/7 统一 ✓"]
        T3["ruanke 字段传递<br/>3/3 补齐 ✓"]
        T4["types.ts 声明 gras + RuankeRank"]
    end
    A1 & A2 & A3 & A4 & A5 & A6 & A7 --> T1
    A5 & A6 & A7 --> T2
    T3
    T4
```

### 6.2 缺陷修复的因果链

```mermaid
graph TD
    D1["缺陷A: gras.list 字段名错<br/>merge脚本写错"] --> D1a["computePhase1 读到空数组"]
    D1a --> D1b["0811 复算 46 ≠ 落盘 51"]
    D1a --> D1c["下次 sync 写盘覆盖 → 丢5所"]
    D1b --> D1d["黄金测试红"]

    D2["缺陷F: list未按cutoff截断<br/>新3专业存全量"] --> D2a["cutoff外院校带评级进索引"]
    D2a --> D2b["14所 tier 被高估<br/>0808:4所 0811:10所"]
    D2b --> D2c["界面显示 standard 而非 extended"]
    D2b --> D2d["零差异守卫 → 14所档位变化 → 同步阻塞"]

    D3["缺陷B: assemble 漏传 ruanke"] --> D3a["三库 0/51 0/51 0/50"]
    D3a --> D3b["软科徽章全部消失"]

    D4["缺陷D: 空BCSR URL未短路"] --> D4a["fillUrl('') → 白名单拒 → 抛错"]
    D4a --> D4b["整个同步任务失败"]

    D5["缺陷C: merge脚本产 .bak"] --> D5a["红线违规"]
    D5b["缺陷E: strengths=null"] --> D5c["uni.strengths.length 崩溃"]
```

### 6.3 新增专业的完整流程（含校验点）

```mermaid
flowchart TD
    S0["Step0 码表实测<br/>BCSR/BCMR/GRAS 三套码各自独立"] --> S1
    S1["环1 fetch-new-disciplines<br/>→ raw-code-majorCode.json<br/>✓三榜条数与冠军核对"] --> S2
    S2["环2 derive-new-disciplines<br/>→ phase1-code-nN.json<br/>✓cutoff扫描到≥50或榜底"] --> S3
    S3["环3 build-new-library-skeletons<br/>→ skeleton-code.json<br/>✓disciplineLevel不推断"] --> S4
    S4["环4 assemble-new-libraries<br/>→ universities-code.json<br/>✓字段键集合==0810基线<br/>✓ruanke已传递"] --> S5
    S5["环5 merge-new-disciplines<br/>→ discipline-rankings.json<br/>✓gras.chinaMainlandOrder<br/>✓list按cutoff截断"] --> S6
    S6["改常量<br/>RANKING_ENDPOINTS<br/>EXCLUSIONS<br/>GRAS_NEAREST_NEIGHBOR"] --> S7
    S7["改目录<br/>disciplines.json<br/>+rankingPolicy.selection"] --> S8
    S8["验收<br/>①复算==落盘 ②截断后复算==落盘<br/>③切换实测 ④隔离性"] --> END

    S5 -.->|"防缺陷F复发"| S8
```

---

## 7. Anything UNCLEAR（待确认项与假设）

### 7.1 必须由 PM / 主理人裁决的（阻塞）

| # | 问题 | 我的建议 | 阻塞什么 |
|---|---|---|---|
| **U1** | ⭐ **缺陷 F 的口径选型：采纳 QA 的方案 D（同步链截断边界跟随专业存储形态），还是方案 A（统一按 cutoff 截断数据）？** | **已裁定：采纳 D**（§3.4 完整裁定 + 实现规格 + 线上真实榜单实测）。三条理由：① ⭐ **D 是唯一「不让缺陷 A 的修复成果被抹掉」的方案** —— 实测：用户点一次同步确认写入，0811 刚救回的 5 所里有 **4 所会被写回降级**（standard/basic → extended），且 `by` 列（凭什么入选）被改写为「只靠 GRAS 一条腿」⇒ **这是已落盘数据的正确性问题，不是测试红不红**<br>② **D 让同步链「复现各专业当初的派生口径」** —— 两种口径各自都有独立产出脚本，「存储 list 的最大名次」是「当初用了哪种口径」的最短编码 ⇒ **D 不是第三种口径，是让同步链自动识别**；实测存储边界 35/44/33/44 恰等于 cutoff ⇒ D 对既有 4 专业零操作<br>③ **QA 的文本自洽性论证（我背书）**：PRD 已承诺「落盘 tier 正确」与「复算 == 落盘」，落盘是 PRD 承诺过的那份数据 ⇒ **A 不是实现选项，而是「要改 PRD 已拍板的结论」**<br>⚠️ **代价（须 PM 知悉）**：D 保留「截断口径 vs 全量口径」并存 —— 实测既有 4 专业有 9 所（0810 的 2、0812 的 5、0839 的 2）的 BCMR 评级因超出 cutoff 被隐藏而显示 `extended`，其中 0812 的重庆邮电大学（BCMR A，rank 45）显示「无 BCMR 评级」是**事实性错误**。**根治需 PM 在 P2-a（全量口径，9 所 tier 升级）/ P2-b（截断口径，14 所 tier 降级 **+ 既有 4 专业 68 处名次列 + 57 处 by 列洗牌**）之间拍板，我推荐 P2-a** | ✅ **已裁定并通知 QA**（U1 不再阻塞）<br>⚠️ **P2 需 PM 签字**（数据结论变更） |
| **U2** | **R2 口径是否增加「口径以专业为单位」第 4 条？** | **增加**。否则 0808 库内会同时存在 49 条 year=2025 与 2 条 year=2026，违反「两套口径不混用」铁律。PM 的 P0-8「0808 ≥49/51」恰好隐含了这条 | T02（ruanke 修复） |
| **U3** | **1401 的 `ruanke` 回退到 BCMR（`year: 2026`）是否确认？** 其徽章文案仍是「软科第 N」但实际是专业榜 | 确认（PM 已裁定 R2 第 2 条），但**必须**在 `fieldNotes.ruanke` + `scope.statement` + 设置页「数据说明」三处标注口径差异。**且 `SettingsView.tsx:1767` 的硬编码「软科名次为 2025 中国最好学科排名」对 1401 不成立，须动态化** | T02 + T05 |
| **U4** | **缺陷 A 的方案选型**：我推荐 A2（数据统一）+ 「抛错式」防回归护栏，否决 A1/A3 的代码容错 | 确认 A2 + 抛错式护栏 | T01 |
| **U5** | **PM 候选清单的 3 处码错误**（0805 的 BCMR 应为 `080501` 非 `080401`；0807/0809 无 GRAS 精确学科）是否接受修正？ | 接受（我已实测）。这会影响「6 个候选均三榜齐备」的宣传口径 → 实为 3 齐备 + 3 双榜 | 阶段二排期 |
| **U6** | **`percentile` 本轮是否补**（P3-a 留 null / P3-b 补 `rankPctTop`） | **P3-b**（最终采纳）：原生 `rankPctTop` 可直接取用，且**必须覆盖全部专业**（含回补 0816 的 22 条历史缺口）—— 只要是「统一补录既有缺口」，就不存在「部分库有、部分库没有」的不一致。⚠️ 推算值必须显式标 `percentileInferred: true`，不得与原生值混淆 | T02 的 P1 部分 |

### 7.2 我的假设（若不成立需调整）

| # | 假设 | 依据 | 若不成立 |
|---|---|---|---|
| **A1** | 并发 agent 的修复方向与本设计一致（缺陷 A/C/D/E 已修） | 我复核时的磁盘状态 | 若其 `gras` 改名方式与 §1.4 不同（如保留 `list` 别名），需对齐 |
| **A2** | 「`cutoff` 截断」是既有 4 专业的**既定契约**，而非实现细节 | 4/4 旧专业的 list 都截断 + `sync-rankings.mjs` 的 8 行注释 + 实测 4 旧专业零差异 | 若 PM 认为新专业应存全量（为了「证据更全」），则需反向修改 `sync-rankings.mjs` 的截断逻辑 → 会让 4 旧专业漂移。**强烈不建议** |
| **A3** | `ruanke` 的语义 = BCSR 一级学科名次 | 4 库逐条对拍 + `source.ruanke` 的 url/name 字段 + `types.ts` 注释 | 若产品想让 `ruanke` 改为「BCMR 专业榜名次」（与 1401 的回退统一），则 4 旧库都要改 → 范围剧增。**建议维持** |
| **A4** | 并发 agent 会继续修剩余缺陷 | 36→26 的下降趋势 | 若停手，T02/T03/T04 由本设计的任务清单接手 |

### 7.3 我未能验证的（工具/环境限制）

| # | 事项 | 原因 | 建议验证方式 |
|---|---|---|---|
| **V1** | 「切换到 0808/0811/1401 后院校主卡片正常渲染」的**实机**验证 | 我只做只读分析，未启动 Electron | `npm run build:d-drive` 后实机切换三个专业，看控制台无 TypeError |
| **V2** | `electron/store.ts` 的 `normalizeUniversityArrayFields` 兜底是否覆盖了**所有** `uni:list` 入口 | 我只读了 diff 片段 | 检查 `readSeedLibrary` / `readUniversityLibrary` / `uni:replaceAll` 三条路径都经过 `normalizeLibrary` |
| **V3** | 0816 的 22 条 `percentile: null` 是否是**已知的历史缺口**还是**有意为之** | 我只能看到结果，看不到决策记录 | 问 PM / 查 commit 历史 |
| **V4** | `docs/evidence/fourth-round-evaluations.json` 的完整性（新增专业的档位来源） | 我未逐条核对 | 阶段二 Step 9 前先核 |
| **V5** | 1401 的 `disciplineLevel` 全 null 时，`fieldNotes.disciplineLevel` 的措辞是否与实测矛盾 | PM §1.3 P1-6 已指出，我只确认了「全 null 是事实」 | 与 PM 对齐措辞（对齐 0839 风格） |

---

# Part B · 任务分解

## 8. 依赖关系总览

```mermaid
graph LR
    T00["T00 基线冻结与并发协调"] --> T01
    T00 --> T02
    T00 --> T03
    T00 --> T04
    T00 --> T07
    T00 --> T08
    T01["T01 GRAS契约统一<br/>types声明+抛错护栏<br/>字段名已改"] --> T05
    T02["T02 ruanke口径唯一化<br/>+strengths防线+字段自检<br/>口径已做·文案待补"] --> T05
    T03["T03 同步链方案D<br/>已落地·复核通过"] --> T04
    T04["T04 测试断言治理<br/>17个过期断言"] --> T05
    T07["T07 P0-15 徽章措辞<br/>+列头动态化"] --> T05
    T08["T08 P1-7 tooltip<br/>单一数据源"] --> T05
    T05["T05 收尾验收"] --> T06
    T06["T06 阶段二新增工学专业"]
```

**串行性说明（已按最终方案调整）**：

- **T01 / T02 / T03 三者可并行** —— 分别改证据库类型声明、院校库生成脚本、同步链截断逻辑，**文件零重叠**。
  - ⚠️ **T03 独立于 T01/T02** —— 方案 D **零写盘**，不需要等数据重生成。
- **T03 → T04 必须串行**：同步链修完后，「14 所档位变化」这类**语义失败**才会自然转绿；在此之前改测试断言会把 bug 固化成期望值。
- **T01 + T02 → T05 必须串行**：数据与类型契约定稿后才能做最终验收。
- **T00 必须最先**：并发 agent 已在同一工作树改动 7+ 文件，**必须先冻结基线并协调分工**，否则无法区分「谁改的」。

---

## 9. 任务清单

### T00 · 基线冻结与并发协调（前置，30 分钟）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师（主理人协调） |
| **依赖** | 无 |
| **优先级** | **P0** |
| **产出文件** | `docs/evidence/baseline-20261101.md`（新建，记录：7 专业的三榜 list 长度/cutoff/名单规模、26 个失败的逐条归因、并发 agent 已修的缺陷清单） |
| **动作** | ① **立即与并发 agent 协调**（我复核期间已有 5 个文件被改）—— 明确「谁在改什么」，避免互相覆盖<br>② `git status --short` + `git stash list` 存档当前工作树快照（**禁止 `git clean` / `git reset --hard`**）<br>③ 记录基线测试结果：`Tests 1925 total / 26 failed / 1899 passed`（我最后一次实测）<br>④ 记录 7 专业的证据库形状（供后续 diff 核对） |
| **验收标准** | ① 基线文档含 26 个失败的**逐条归因表**（过期断言 / 语义失败分类）<br>② 并发 agent 的改动范围已书面明确，无重叠修改风险<br>③ 工作树快照已存档，**零文件丢失** |

---

### T01 · 数据契约统一：GRAS 字段名（**已由并发 agent 完成**，剩类型契约 + 护栏）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T00** |
| **优先级** | **P0** |
| **状态** | 🟡 **字段名已改**（`merge-new-disciplines.mjs:163` 已写 `chinaMainlandOrder`，实测证据库 `gras.list` 残留 = 0）<br>🔴 **剩余**：`src/types.ts` 未声明 `gras`；**抛错式护栏未加** |
| **产出文件** | ① `src/types.ts`（改：声明 `gras`）<br>② `src/lib/rankingSync.ts`（改：加抛错式护栏）<br>③ `docs/evidence/baseline-20261101.md`（补「契约统一记录」节） |
| **动作** | ① **`src/types.ts`**：给 `DisciplineRankings.disciplines[]` 补 `gras` 声明<br>　`{ subject?: string \| null; subjectCode?: string \| null; nearestSubject?: { subject: string; worldNo1_2026?: string \| null } \| null; chinaMainlandOrder?: GrasOrderEntry[]; note?: string }`<br>　⇒ **这一步是防回归的关键**：目前 `gras` 在 `types.ts` 里**完全没声明**，等于「任何字段名都没人管」<br>② **`src/lib/rankingSync.ts` 的 `computePhase1` 入口**：加**抛错式**护栏 —— `if (discipline.gras && 'list' in discipline.gras) throw`（信息含 `chinaMainlandOrder` + 根因文件名 `merge-new-disciplines.mjs`）<br>　⇒ **为什么抛错而非容错**：字段名漂移是**生成器 bug**；静默容错会把它变成「合法契约」，掩盖真因（§1.4）<br>③ ⚠️ **不需要重跑 merge、不需要重抓榜** —— 主理人已核实：raw 是裸数组，字段名由 merge 脚本加上 ⇒ 改脚本 + 重跑即可（现已改完）<br>④ ⚠️ **不需要「先 commit WIP」** —— 方案 D（§3.4）零写盘，6815 行未提交 diff 零风险 |
| **验收标准** | ① 证据库中 `gras.list` 出现 **0** 次（**已达**）<br>② **7/7** 专业：`computePhase1` 复算 == 落盘（深度相等）<br>③ 0811 落盘 51 所，含四川大学/青岛大学/浙江工业大学/江苏大学/中山大学（**已达**）<br>④ `src/types.ts` 有 `gras` 声明<br>⑤ 抛错护栏可触发（人工注入带 `list` 的输入 → 抛错且信息含 `chinaMainlandOrder`）<br>⑥ `npm run typecheck` **0 error**<br>⑦ ⚠️ **`computePhase1` 第 855 行代码零改动**（0839/0816 走 `?? []` 兜底空数组的既有行为保持不变） |

---

### T02 · ruanke 字段传递 + 口径唯一化 + strengths 两道防线（**主体已由并发 agent 完成**，剩口径与文案）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T00**（**可与 T01 并行** —— 一个改证据库层、一个改院校库层，互不干扰） |
| **优先级** | **P0**（U2 / U3 需先裁决） |
| **状态** | 🟢 **`ruanke` 字段传递已做**（`assemble-new-libraries.mjs:381` 已加 `ruanke: buildRuanke(raw, code, pctMap)`；实测三库覆盖 51/51、51/51、50/50）<br>🟢 **`strengths` 已改 `[]`**（`:322`）+ **运行时兜底已加**（`electron/store.ts:304` 的 `normalizeUniversityArrayFields`，挂在 `normalizeLibrary` 的 `:319`）<br>🟢 **percentile 已用 P4**（`docs/evidence/bcsr-percentiles.json` 已生成，原生 `rankPctTop`）<br>🔴 **剩余**：① **口径唯一化未做**（0808 库内 year 集合仍是 `{2025, 2026}` 分裂）② 字段键集合自检未加 ③ 1401 的三处口径文案 ④ `SettingsView.tsx:1767` 硬编码 |
| **产出文件** | ① `scripts/assemble-new-libraries.mjs`（改：口径唯一化 + 字段自检）<br>② `scripts/build-new-library-skeletons.mjs`（改：`ruankeSource` 声明）<br>③ `public/universities-0808.json` / `0811.json` / `1401.json`（重生成）<br>④ `src/components/SettingsView.tsx`（改：动态口径说明） |
| **动作** | ① **口径唯一化（U2，核心剩余项）**：<br>　- **现状**（`assemble-new-libraries.mjs:337` 的 `buildRuanke`）：`useBcsr = bcsrRank !== null` —— **per-entry 判定**<br>　- **实测后果**：0808 库内 `ruanke.year` 分布 = **`{2025: 49, 2026: 2}`**（北京理工大学 bcmr=38、北京航空航天大学 bcmr=44 走了 BCMR 分支）⇒ **同一库两套口径**<br>　- **改为 per-professional 判定**：在 `META` 里声明 `ruankeSource: 'bcsr' \| 'bcmr'`（0808/0811 = bcsr，1401 = bcmr）；<br>　　- `ruankeSource === 'bcsr'` → **全部条目用 BCSR（year 2025）**；不在 BCSR 榜上的写 `{rank:null, percentile:null, year:2025, notRanked:true}`，**不回退 BCMR**<br>　　- `ruankeSource === 'bcmr'`（1401）→ 全部用 BCMR（year 2026）<br>　⇒ **0808 的 year 集合变成 `{2025}` 单一值；北京理工大学/北京航空航天大学 变为 `notRanked: true`**（事实陈述，不借用 BCMR 名次）<br>② **加「字段键集合自检」**：与 0810 基线的 18 键逐条比对，缺键 → **打印 + `process.exit(1)`，拒绝写盘**（PM §1.3 P1-3）<br>③ **`fieldNotes.ruanke` 与 `scope.statement`**：1401 须逐字写明「本专业无 BCSR 学科榜，此处为 BCMR 专业榜名次（2026），口径与其它专业不同」<br>④ **`SettingsView.tsx:1767` 的硬编码「软科名次为 2025 中国最好学科排名」** → 改为按当前专业动态取 `scope.statement`（PM §5.3 Q5；对 1401 否则显示错误年份说明）<br>⑤ **strengths 自检口径**：`assemble-new-libraries.mjs:471` 的 `gapStrengths` 统计从 `=== null` 改为 `!Array.isArray(u.strengths) \|\| u.strengths.length === 0`（否则统计失真） |
| **验收标准** | ① 三库 `'ruanke' in u` = **51/51、51/51、50/50**（**已达**）<br>② ⭐ **0808 库内 `ruanke.year` 的取值集合 === `{2025}`**（口径唯一，U2 —— 当前是 `{2025, 2026}`）<br>③ 0811 集合 === `{2025}`（**已达**）；1401 === `{2026}`（**已达**）<br>④ 0808 的北京理工大学 / 北京航空航天大学 = `{rank:null, percentile:null, year:2025, notRanked:true}`<br>⑤ 0808 的 49 条 `ruanke.rank` 与证据库 `bcsr.list` **交叉对拍 100% 一致**<br>⑥ 徽章实测：切到 0808 出现 **49** 个「软科第 N」、0811 **51** 个、1401 **50** 个<br>⑦ 1401 的 `fieldNotes.ruanke` + `scope.statement` + 设置页三处**均**含口径差异说明<br>⑧ `assemble-new-libraries.mjs` 的字段自检：人工删掉一个字段 → **拒绝写盘并报错**<br>⑨ ⭐ **`percentile` 取自原生 `rankPctTop`**（P4），**不引入任何新的 `percentileInferred` 标注**<br>⑩ ⭐ **152/152 条 `strengths` 为数组**（`null` 计数 = 0）；`links` 同理<br>⑪ **运行时兜底生效**：人工把某条种子改成 `strengths: null` → 读库后为 `[]`，**不崩**（防线二）<br>⑫ **既有 4 专业的 202 条院校，`normalizeLibrary` 行为逐字不变**（归一化对数组字段是恒等操作） || 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T01 + T02**（两者都完成后） |
| **优先级** | **P0** |
| **产出文件** | ① `public/discipline-rankings.json`（最终态）<br>② `docs/evidence/baseline-20261101.md`（补「复算自洽验证记录」节） |
| **动作** | ① 按 T01 顺序重跑 `derive-new-disciplines.mjs` → `merge-new-disciplines.mjs --write`<br>② **双口径复算验证**：<br>　a. 全量 list 复算 == 落盘<br>　b. 按 cutoff 截断后复算 == 落盘<br>　c. 两套都通过才算过<br>③ **零差异 dry-run**：`node scripts/sync-rankings.mjs`（**不带 `--write`**）→ 必须报「**零差异**」，不得有「14 所档位变化」<br>④ 核对落盘 diff：确认 tier 变更**只**是 U1 授权的 14 条，无其它意外漂移<br>⑤ 核对 `.bak` 数量仍为 0（`find . -name "*.bak" -not -path "./node_modules/*"`） |
| **验收标准** | ① 双口径复算 **7/7 identical=true**<br>② 零差异 dry-run：**0 所新增 / 0 所移除 / 0 所档位变化**<br>③ `.bak` 数量 = **0**<br>④ 落盘 diff 中 tier 变更**恰好** = U1 授权的 14 条（0808 4 + 0811 10），逐条可追溯<br>⑤ `npm run typecheck` **0 error** |

---

### T03 · 同步链截断口径修复（方案 D）+ 复算自洽验证（P0）

> ⚠️ **本任务已按 §3.4 的裁定改为「方案 D」** —— 只需改同步链的截断边界，**不改任何数据、不重跑 merge、不需要 commit WIP**。

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师（QA 已跑通原型） |
| **依赖** | **T00**（可与 T01/T02 并行 —— 不同文件、不同层） |
| **优先级** | **P0** |
| **产出文件** | ① `electron/rankingSync.ts`（改截断边界一处）<br>② `scripts/sync-rankings.mjs`（改截断边界一处）<br>③ `docs/evidence/baseline-20261101.md`（补「同步链自洽验证记录」节） |
| **动作** | ① **边界 = 该专业存储 list 的最大名次**（逐榜独立取），实现规格见 §3.4.5.2（4 条细则）<br>② ⚠️ **边界必须取自「旧落盘数据」**（`oldD.bcmr.list` / `oldD.bcsr.list` / `oldD.gras.chinaMainlandOrder`），**不是**新抓的数据 —— 否则退化成方案 B（实测 tier 变化 = 9）<br>③ **逐榜独立取边界**（0816 的 bcsr 边界 28 ≠ cutoff 44；0811 的 gras 65 ≠ 39；**0810 的 gras 30 ≠ 35**）<br>④ **存储 list 为空/缺失时该榜不截断**（1401 的 bcsr、0839/0816/0808/1401 的 gras 均为空 ⇒ `storedMax === null` → 用全量，**不能按「边界=0」误砍**）<br>⑤ **`electron/rankingSync.ts` 与 `scripts/sync-rankings.mjs` 是两份独立实现，必须同步改**（否则 App 内同步与离线脚本口径分裂）<br>⑥ **`computePhase1` / `src/lib/rankingSync.ts` / 黄金测试 零改动**<br>⑦ 零差异 dry-run 验证（`node scripts/sync-rankings.mjs`，**不带 `--write`**） |
| **验收标准** | ① ⭐ **名单变动：0 新增 / 0 移除 / 0 档位变化**（7 个专业合计）—— **我已用线上真实榜单实测：D 可达成**<br>② ⭐ **0810 以外 6 个专业：名次列变化 = 0，by 列变化 = 0** —— D 可达成<br>③ ⚠️ **0810：名次列 25 / by 列 14 = 已知既有遗留**（GRAS 旧编号口径「序 = 世界名次」vs mainland 连续序号），**单列为「已知项」断言并注明根因；不得计入本次缺陷的账，也不得为它去改 `deriveChinaMainlandOrder` 或存储数据编号**（那是 P2-c，独立事项）<br>④ `tests/v4-19-ranking-overlay.test.ts` 的 7 个失败全绿<br>⑤ `tests/ranking-sync-main.test.ts` 的写盘纪律 3 个失败全绿<br>⑥ **落盘数据零变化**：`git diff public/discipline-rankings.json` 在本任务后**无新增 diff**<br>⑦ 既有 4 专业的复算结果**逐条不变**（复算 == 落盘，7/7 identical）<br>⑧ `npm run typecheck` 0 error |

---

### T04 · 测试断言治理：动态化 + 地雷排除（P0）

| 项 | 内容 |
|---|---|
| **负责角色** | QA（主力承担，工程师不碰这 4 个测试文件） |
| **依赖** | **T03 已完成 ✅**（数据稳定，语义失败已清零） |
| **优先级** | **P0** |
| **状态** | 🟢 **✅ 已完成 —— 我实测：2026-11-01 01:56 全量测试 **1 failed / 2010 passed / 2011 total**（36 → 26 → 17 → **1**）<br>🟡 **仅剩 1 处**：`tests/qa/qa-v4-discipline-migration.test.ts:237` 的硬编码 `['0810','0812','0816','0839']` —— **就是 §4.4③ 列的那一行**，改法见下表（改为「≥4 个专业」不变量 + 「库文件必须存在」断言） |
| **产出文件** | ① `tests/ranking-sync.test.ts`（改 8 处）<br>② `tests/ranking-sync-main.test.ts`（改 8 处）<br>③ `tests/qa/qa-v4-discipline-migration.test.ts`（改 1 处）<br>④ `tests/qa/qa-v4-library-data.test.ts`（改 4 张表 —— **当前绿但地雷**）<br>⑤ `tests/v4-tier-derive.test.ts`（改 2 处 —— 地雷）<br>⑥ `tests/v4-library-revision.test.ts`（改 2 处 —— 地雷）<br>⑦ `tests/qa/qa-v4-legacy-real-entry.test.ts`（改 1 处 —— 地雷）<br>⑧ `tests/qa/qa-v4-school-options.test.ts`（改 1 处 —— 地雷）<br>⑨ **`tests/qa/qa-v4-ipc-disc.test.ts`（🚫 绝对不改）** |
| **动作** | ① 按 §4.4 的**逐行改法表**执行（每处都标了「① 动态 / ② 保留 / ③ 不变式」分类）<br>② 按 §4.5 清理 4 个「当前绿但地雷」文件<br>③ ⚠️ **`qa-v4-ipc-disc.test.ts` 一行都不改** —— 实测 0 处硬编码专业码，改它零收益高风险<br>④ ⚠️ **区分「过期断言」与「语义失败」**：<br>　- 过期断言（数量写死）→ 改动态<br>　- 语义失败（`ok=false` / 「14 所档位变化」）→ **T03 修完自然转绿；若仍红，先复核它守的是不是真不变量**，绝不能改成迁就当前行为<br>⑤ 每处**保留**的硬编码旁加注释「这是不变量，因为…」（如「0839 选信息安全 080904K 是用户 2026-10-19 拍板」）<br>⑥ **新增不变式断言**（治本）：<br>　- `RANKING_ENDPOINTS` 的 code 集合 == `disciplines.json` 的 code 集合<br>　- 有 BCSR 端点的专业，`bcsrSubjCode === code`<br>　- `majorCode !== bcsrSubjCode`（两套码不可混用）<br>　- 每个专业的 `library` 文件真实存在<br>　- 每个专业 `schools.length === counts.total`<br>　- **每个专业的 `ruanke.year` 取值集合唯一**（口径以专业为单位，防 §2.3 的口径分裂复发）<br>　- **每个院校条目的 `strengths` / `links` 必须是数组**（防 §3.5 的 null 崩溃复发）<br>   ⑦ **新增「专业数不写死」的验证**：人工往夹具加一个假专业 → 除该专业自身断言外全部仍绿 |
| **验收标准** | ① `grep -rn "\['0810','0812','0839','0816'\]" tests/` → **0 命中**<br>② `npm run test:d-drive` → **failed = 0**（总数随并发新增文件变化，以输出为准，勿只看退出码）<br>③ `git diff tests/qa/qa-v4-ipc-disc.test.ts` → **空**<br>④ §4.5 的 4 个地雷文件全部动态化（`SPECS` / `CODES` / `ALL_CODES` / `for (const code of [...])` 均不再写死专业码）<br>⑤ 人工加假专业 → 全部测试仍绿（除该专业自身）<br>⑥ 每处保留的硬编码旁都有「为什么这是不变量」的注释<br>⑦ §6.6 的 6 条新增不变式断言全部就位<br>⑧ **⚠️ `338`/`359` 两处必须用「对应榜的端点数」而非「URL 总数」** —— 否则测试会「绿但没测到东西」 |

---

### T05 · 收尾验收（P0）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 + 主理人 |
| **依赖** | **T04** |
| **优先级** | **P0** |
| **产出文件** | `docs/evidence/baseline-20261101.md`（追加「验收记录」节） |
| **动作** | ① `npm run typecheck` → **0 error**<br>② `npm run build:d-drive` → 构建成功<br>③ `npm run test:d-drive` → **`Tests 1925 passed`，failed = 0**<br>④ `find . -name "*.bak" -not -path "./node_modules/*"` → **空**<br>⑤ `find . -name "*.tmp*" -not -path "./node_modules/*"` → 空（原子写无残留）<br>⑥ **实机切换 7 个专业**：院校卡片渲染正常（**控制台 0 个 TypeError**）、徽章数与数据供给一致、前沿方向为各专业自身内容（**不出现通信方向**）、配色随专业切换<br>⑦ **隔离性验证**：切 0810 → 0808 → 0811 → 1401 → 0812 各一次，课表/学习计划/学期设置/倒计日/自建院校/pin **零变化**<br>⑧ `git status --short` 人工核对：**无意外文件**，**未执行 `git clean` / `git reset --hard`** |
| **验收标准** | ① 全部 8 项通过<br>② 实机 7 专业切换无 TypeError、无跨专业数据串味<br>③ 隔离性 6 类数据零变化<br>④ 工作树状态与 T00 基线快照一致（除本次任务的预期改动） |

---

### T06 · 阶段二：新增工学专业（可与 T05 并行启动准备）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师（PM 终审名单） |
| **依赖** | **T01/T02/T03/T04 的**脚本修复**必须完成**（否则新专业会继承全部缺陷）；但**具体专业的加数据可与 T05 并行** |
| **优先级** | **P1**（PM 拍板新增 4-6 个工学专业） |
| **产出文件** | ① `public/disciplines.json`（+N 条）<br>② `public/discipline-rankings.json`（+N 条，自动）<br>③ `public/universities-<code>.json`（×N，自动）<br>④ `docs/evidence/raw-` / `phase1-` / `skeleton-`（×N）<br>⑤ `src/lib/rankingSync.ts`（`RANKING_ENDPOINTS` + `EXCLUSIONS`）<br>⑥ `src/lib/discipline.ts`（`GRAS_NEAREST_NEIGHBOR`，仅 0809/0807/0814 需要）<br>⑦ `docs/evidence/fourth-round-evaluations.json`（补档位来源） |
| **动作** | ① **★ 阶段二抓榜的强制前置步骤（PM 签字）：先跑 `scripts/verify-subject-codes.mjs`（已存在）校验一级学科码 → 再落四份注册表快照（§5.4.1）→ 最后定码** —— **禁止任何形式的「按码推导码」**（我本轮因此栽过两次，PM 已纠正）<br>　**四份快照**：`bcsr-subjects.json`（103 条）/ `bcmr-majors.json`（**944 条，树形必须展平**）/ `gras-subjects.json`（57 条）/ **`discipline-code-registry.json`（PM 新增采纳）**<br>　**第 4 份的格式**（PM 建议，我采纳）：`{ code, name, bcsr: {count, champion}, bcmr: {majorCode, count, champion}, gras: {asCode, exact: bool, nearest} }`<br>　⚠️ **`verify-subject-codes.mjs` 不是可选校验，是「开跑前必过」的闸门** —— 它读的是软科接口自返的 `data.subjCategory`（软科自己维护的国标学科目录），不依赖任何外部记忆<br>② **采用 PM v3 的最终清单（§5.6，三码全部实测）**：<br>　- 第一批 **0802 机械**（115 / `080201` 71 / AS0201）+ **0814 土木**（83 / `081001` 273 / AS0211）<br>　- 第二批 **0805 材料**（122 / `080401` 136 / AS0213）+ **0830 环境**（103 / `082501` 26 / AS0216）<br>　- 第三批 **0807 动力**（53 / `080501` 106 / 最近邻 AS0215）+ **0809 电子**（63 / `080702` 94 / 最近邻 AS0214）<br>　- 备选 **0817 化学**（90 / `081301` 175 / 名字近似 AS0212）<br>　- ⚠️ **0803 = 光学工程，不是土木**（土木是 0814）；**0805 的码是 080401**（080501 是能源与动力工程）<br>③ **口径**：阶段二新专业**默认「全量」**（PM 签字，= 方案 D 下新专业的形态）。**⭐ 显式声明的字段只有 `ruankeSource`（`'bcsr'`/`'bcmr'`，**不许缺省**）** —— PM v3 已撤回 `derivationMode` 建议（存储形态是派生实现细节，由同步链按存储形态自动识别）。⚠️ `ruankeSource` **必须填在 `public/disciplines.json` 的专业条目里**（目录是唯一真值），脚本 `META[code].ruankeSource` 改为从目录读或加一致性断言<br>④ **cutoff 退化分支**做成 `derive-new-disciplines.mjs` 的**显式逻辑**（扫到榜底仍 < 50 → 标记 `scaleLimited` + note + scope.statement），**不许硬编码**（本轮 7 个候选 BCSR 均 ≥ 50，不触发，但须实现为兜底）<br>⑤ 每个专业**人工撰写** 6 条 `fieldDirections`，且**断言不与 `src/data/fieldDirections.ts` 的 6 条重合**（PM 已采纳我的建议）<br>⑥ `EXCLUSIONS` 名单**须在库文件落盘前定稿**（PM 定标准 → 工程师初筛 → PM 终审签字）；**未定稿 ⇒ 拒绝写盘**（硬校验）<br>⑦ `rankingPolicy.selection` / `statement` 同步扩写<br>⑧ 每个专业走 §5.3 的 12 步 SOP |
| **验收标准** | ① 每个新专业：双口径复算 == 落盘（与 T03 同一标准）<br>② 零差异 dry-run 仍为「零差异」（方案 D：跟随各专业存储形态）<br>③ 每个新专业的 `EXCLUSIONS` 有 PM 签字记录<br>④ **双榜专业（0807 / 0809 / 0817）的 `GRAS_NEAREST_NEIGHBOR` 已补**，且**文案不含无源断言**（如 `worldNo1_2026` 为 null 时不得写「全球第 1 = XXX」）<br>④ⓐ ⭐ **新专业的 `disciplines.json` 条目必须含 `ruankeSource` 字段（`'bcsr'`/`'bcmr'`，**不许缺省**）** —— PM 签字的「显式声明」要求；`derivationMode` 已撤回（PM v3 Q14）<br>④ⓑ ⭐ **四份注册表快照已落盘到 `docs/evidence/`**，且条数校验通过（BCSR 103 / BCMR 944 / GRAS 57）<br>④ⓒ ⭐ **`discipline-code-registry.json` 覆盖全部候选**（含 `exact: bool` 与 `nearest` 字段）<br>④ⓓ ⭐ **`node scripts/verify-subject-codes.mjs` 对全部候选返回「码↔名一致」**（抓榜前置闸门）<br>④ⓔ ⭐ **三级口径标注**（PM 采纳）：精确 / 最近邻 / 名字近似 —— 0817 标为「名字近似」<br>⑤ 每个新专业的 `fieldDirections` 6 条、各专业独立、**不含通信方向**<br>⑥ **T04 的测试全部动态化 → 新增专业**不需改任何测试**即全绿<br>⑦ `npm run typecheck` 0 error + `npm run test:d-drive` 全绿 |

---

### T07 · P0-15 徽章措辞 + 表格列头按榜源口径动态化（P0，PM v3 新增）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T00**（可与 T01/T02/T04 并行 —— 文件不重叠） |
| **优先级** | **P0** |
| **状态** | 🟢 **已实现并通过我的实测**（2026-11-01 01:50）：配置落在 **`universities-*.json` 的 `displayRules.ruankeSource`**（我原推荐放 `disciplines.json`，**已撤回** —— `rules` 通道现成、缺省天然向后兼容，详见 §4A.1）<br>🔴 **剩余**：`assemble-new-libraries.mjs` 落盘前加一条「`displayRules.ruankeSource` 必须 == `META[code].ruankeSource`」的自检断言（防阶段二漂移） |
| **产出文件** | ① `public/disciplines.json`（专业条目加 `ruankeSource` / `ruankeLabel`）<br>② `src/types.ts`（`Discipline` 接口加两个可选字段）<br>③ `electron/universityService.ts`（`buildBadges` 措辞按口径推导）<br>④ `src/components/v3/UniversityLibrarySettings.tsx`（列头动态化）<br>⑤ `src/components/SettingsView.tsx`（若列头在设置页也需同步） |
| **动作** | ① **配置单一真值**：`disciplines.json` 的专业条目加 `ruankeSource: 'bcsr' \| 'bcmr'`（PM 已签字，见 §4A.1）<br>　- 0808/0811/0810/0812/0839/0816 = `'bcsr'`；1401 = `'bcmr'`<br>　- ⚠️ **同时检查 `scripts/assemble-new-libraries.mjs` 的 `META[code].ruankeSource`** —— 那是**脚本内的第二份真值**，须改为从目录读，或加一条断言「两者必须一致」<br>② **徽章文本**（`electron/universityService.ts:161`）：<br>　- `bcsr` → `软科第 N · 前X%`（**维持现状，不改**）<br>　- `bcmr` → `软科专业榜第 N`（**无数值段** —— BCMR 接口无 `rankPctTop`）<br>　- ⚠️ **不得写 `if (code === '1401')`** —— 阶段二新增的 BCMR 口径专业同样需要正确措辞<br>③ **`buildBadges()` 需要拿到口径**：当前签名 `buildBadges(uni, rules?)` 的 `rules` 是库级 `displayRules` ⇒ **把 `ruankeSource` 并入 `rules`** 传入<br>④ **表格列头**（`UniversityLibrarySettings.tsx:986` 的硬编码「软科 2025」）：<br>　- `bcsr` → `软科 2025 学科榜`；`bcmr` → `软科 2026 专业榜`<br>⑤ **`tierShort()` 不动**（表格列的短标签「核心/标准/达标/101计划/扩展」保持现状） |
| **验收标准** | ① 1401 的院校卡片徽章显示「**软科专业榜第 N**」（实测当前是「软科第 N」，与 0810 逐字相同 ⇒ 歧义）<br>② 1401 的院校库表格列头显示「**软科 2026 专业榜**」（实测当前硬编码「软科 2025」⇒ 与数据年份不符）<br>③ 0808/0811/0810/0812/0839/0816 的徽章与列头**逐字不变**（「软科第 N · 前X%」/「软科 2025 学科榜」）<br>④ **grep 全 `src/` + `electron/` 无 `code === '1401'` 之类的专业码硬编码分支**<br>⑤ 徽章的 `kind: 'ruanke'` 不变（badge type 不变、只改 text）⇒ 现有 badge 渲染逻辑零改动<br>⑥ `disciplines.json` 与 `assemble-new-libraries.mjs` 的 `ruankeSource` **一致性断言**就位（不一致即失败）<br>⑦ `npm run typecheck` 0 error |

---

### T08 · P1-7 档位 tooltip 改为读取 `rankingPolicy.tier`（单一数据源，P0）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T00**（可与 T01/T02/T04/T07 并行 —— 但 `src/lib/discipline.ts` 与 T04 的测试文件不重叠，可并行） |
| **优先级** | **P1**（PM 裁定；但因涉及 `src/lib/discipline.ts` 签名变更，建议随 T04 一并落地，避免两次改同一文件） |
| **状态** | 🟢 **已实现并通过我的实测**（2026-11-01 01:52）：签名已改为 `tierText(t, catalog?)`（正是我推荐的选项③），调用链 `SettingsView:1758 → tierRuleText(catalog) → UniversityLibrarySettings:656` 已打通<br>🟡 **`disciplines.json` 的 `basic` 文案已按我的建议改好**（我实测：「该评级**可来自名次线外**，本专业按名次线入围」⇒ 对 0811 的 4 所院校成立）<br>🔴 **剩余 2 项**：① ⭐ **`tierText()` 的兜底文案与目录已分叉（2/5 档）** —— `basic` 兜底仍是旧假文案、`extended` 兜底少了后半句（详见 §4A.4.4）② 兜底文案收敛到 `Record` 常量 + 加「兜底 == 目录」的一致性测试断言 |
| **产出文件** | ① `public/disciplines.json`（专业条目加 `ruankeSource` / `ruankeLabel`）<br>② `src/types.ts`（`Discipline` 接口加两个可选字段）<br>③ `electron/universityService.ts`（`buildBadges` 措辞按口径推导）<br>④ `src/components/v3/UniversityLibrarySettings.tsx`（列头动态化）<br>⑤ `src/components/SettingsView.tsx`（若列头在设置页也需同步） |
| **动作** | ① **配置单一真值**：`disciplines.json` 的专业条目加 `ruankeSource: 'bcsr' \| 'bcmr'`（PM 已签字，见 §4A.1）<br>　- 0808/0811/0810/0812/0839/0816 = `'bcsr'`；1401 = `'bcmr'`<br>　- ⚠️ **同时检查 `scripts/assemble-new-libraries.mjs` 的 `META[code].ruankeSource`** —— 那是**脚本内的第二份真值**，须改为从目录读，或加一条断言「两者必须一致」<br>② **徽章文本**（`electron/universityService.ts:161`）：<br>　- `bcsr` → `软科第 N · 前X%`（**维持现状，不改**）<br>　- `bcmr` → `软科专业榜第 N`（**无数值段** —— BCMR 接口无 `rankPctTop`）<br>　- ⚠️ **不得写 `if (code === '1401')`** —— 阶段二新增的 BCMR 口径专业同样需要正确措辞<br>③ **`buildBadges()` 需要拿到口径**：当前签名 `buildBadges(uni, rules?)` 的 `rules` 是库级 `displayRules` ⇒ **把 `ruankeSource` 并入 `rules`** 传入<br>④ **表格列头**（`UniversityLibrarySettings.tsx:986` 的硬编码「软科 2025」）：<br>　- `bcsr` → `软科 2025 学科榜`；`bcmr` → `软科 2026 专业榜`<br>⑤ **`tierShort()` 不动**（表格列的短标签「核心/标准/达标/101计划/扩展」保持现状） |
| **验收标准** | ① 1401 的院校卡片徽章显示「**软科专业榜第 N**」（实测当前是「软科第 N」，与 0810 逐字相同 ⇒ 歧义）<br>② 1401 的院校库表格列头显示「**软科 2026 专业榜**」（实测当前硬编码「软科 2025」⇒ 与数据年份不符）<br>③ 0808/0811/0810/0812/0839/0816 的徽章与列头**逐字不变**（「软科第 N · 前X%」/「软科 2025 学科榜」）<br>④ **grep 全 `src/` + `electron/` 无 `code === '1401'` 之类的专业码硬编码分支**<br>⑤ 徽章的 `kind: 'ruanke'` 不变（badge type 不变、只改 text）⇒ 现有 badge 渲染逻辑零改动<br>⑥ `disciplines.json` 与 `assemble-new-libraries.mjs` 的 `ruankeSource` **一致性断言**就位（不一致即失败）<br>⑦ `npm run typecheck` 0 error |

---

### T08 · P1-7 档位 tooltip 改为读取 `rankingPolicy.tier`（单一数据源，P0）

| 项 | 内容 |
|---|---|
| **负责角色** | 工程师 |
| **依赖** | **T00**（可与 T01/T02/T04/T07 并行 —— 但 `src/lib/discipline.ts` 与 T04 的测试文件不重叠，可并行） |
| **优先级** | **P1**（PM 裁定；但因涉及 `src/lib/discipline.ts` 签名变更，建议随 T04 一并落地，避免两次改同一文件） |
| **产出文件** | ① `src/lib/discipline.ts`（`tierText` 签名 + 回落策略）<br>② `src/components/v3/UniversityLibrarySettings.tsx:639`（调用点传 catalog）<br>③ `tests/v4-discipline.test.ts`（`tierText` 相关用例，3 处） |
| **动作** | ① **`tierText(t, catalog?)`** —— 读 `tierRuleText(catalog)[t]`；**catalog 缺失或该项为空串时回落内置默认文案**（保证 UI 永不出现空白 tooltip）。详见 §4A.2 的选项③<br>② **调用点**（`UniversityLibrarySettings.tsx:639`）传入 catalog —— 确认该组件能拿到 `catalog`（`SettingsView` 有 `enabledDisciplines(catalog)`，需确认 props 链路）<br>③ **`tierShort()` 不动**（短标签保持现状）<br>④ ⚠️ **`rankingPolicy.tier` 的文案本身也要复核** —— 我实测 `extended` 的现文案「无 BCMR 评级，但被 GRAS/BCSR 收录（学科强、本科专业未上榜）」**在全量口径下才成立**；当前既有 4 专业是截断口径 ⇒ **若直接接入，9 所的 tooltip 会与事实不符**（见 §4A.2 的 A 类 9 所）<br>　⇒ **本轮的安全做法**：`tierText` 读 policy，**但 `rankingPolicy.tier.extended` 的文案改为不承诺「无 BCMR 评级」**，例如「名次线内无 BCMR 评级，被 GRAS/BCSR 收录」—— 两种口径下都成立 |
| **验收标准** | ① `tierText()` 不再硬编码 5 条文案（`grep` 确认 5 条字面量已移入回落常量）<br>② **设置页「排名口径」区与院校卡片 tooltip 显示同一份文案**（P1-7 的核心目的）<br>③ `catalog` 缺失时 tooltip **非空**（回落生效）<br>④ ⚠️ **`extended` 的 tooltip 不再对 9 所院校说假话** —— 文案改为「名次线内无 BCMR 评级」或在 P2-a 实施后升档<br>⑤ `tests/v4-discipline.test.ts` 的 `tierText` 用例已同步（3 处：`:86` / `:100` / `:102`）<br>⑥ `npm run typecheck` 0 error + 全量测试绿 |


---

## 10. 验收清单速查

| 编号 | 验收项 | 门槛 | 负责任务 |
|---|---|---|---|
| A-V1 | 证据库无 `gras.list` | **0** | T01 |
| A-V2 | 7/7 复算 == 落盘 | 7/7 | T01/T03 |
| A-V3 | 0811 名单 51 所含 5 所 | 5/5 | T01 |
| A-V4 | `types.ts` 声明 `gras` | 有 | T01 |
| A-V5 | 抛错式防回归护栏生效 | 抛错 | T01 |
| B-V1 | 三库 `ruanke` 键存在 | 51/51、51/51、50/50 | T02 |
| B-V2 | `ruanke.rank` 与 BCSR 一致 | 100% | T02 |
| B-V3 | **口径唯一（per-professional）** | 0808 集合 === {2025} | T02 |
| B-V4 | 未上榜条目标 `notRanked` | 0808 的 2 所 | T02 |
| B-V5 | 1401 走 BCMR + 三处口径说明 | 50/50 | T02 |
| B-V6 | 徽章可见 | 49 / 51 / 50 | T02 |
| B-V7 | 字段键集合 == 0810 基线 | 一致 | T02 |
| F-V1 | 7 个专业复算 == 落盘（双口径：全量 + 按存储边界截断） | 7/7 | T03 |
| F-V2 | ⭐ **名单变动 0 新增 / 0 移除 / 0 档位变化**（7 专业合计） | 「零差异」 | T03 |
| F-V3 | **落盘数据零变化**（方案 D 的核心特征） | `git diff public/discipline-rankings.json` 无新增 diff | T03 |
| F-V4 | 既有 4 专业的复算结果逐条不变 | 7/7 identical | T03 |
| F-V5 | **0810 以外 6 个专业**：名次列 = 0，by 列 = 0 | 6/6 | T03 |
| F-V6 | ⚠️ **0810 的 25 处名次列 + 14 处 by 列 = 已知既有遗留**（GRAS 旧编号口径），单列「已知项」断言注明根因 | 25/14 | T03（**不计入本次缺陷**） |
| F-V7 | 全局口径统一（截断 vs 全量）已由 PM 拍板 | PM 签字 | **P2**（不阻塞本轮） |
| T-V1 | 硬编码 4 专业字面量 | **0** | T04 |
| T-V2 | 保留的不变量有注释 | 全部 | T04 |
| T-V3 | 新增专业不需改测试 | 成立 | T04 |
| T-V4 | 4 个地雷文件已修 | 全部 | T04 |
| T-V5 | `qa-v4-ipc-disc.test.ts` 未改动 | diff 空 | T04 |
| T-V6 | 测试全绿 | `Tests 1925 passed` | T04/T05 |
| H-V1 | 1401 徽章显示「**软科专业榜第 N**」 | 逐字比对 | T07 |
| H-V2 | 1401 表格列头显示「**软科 2026 专业榜**」 | 逐字比对 | T07 |
| H-V3 | 徽章/列头**无专业码硬编码分支** | `grep` 全 src+electron | T07 |
| H-V4 | 7 个专业 `ruanke.year` 取值集合**各自唯一** | 每专业 1 个取值 | T02 |
| I-V1 | `tierText()` 读 `rankingPolicy.tier`（不再硬编码 5 条） | `grep` 字面量 | T08 |
| I-V2 | 设置页口径区与 tooltip **同一份文案** | 逐字比对 | T08 |
| I-V3 | `catalog` 缺失时 tooltip 非空 | 回落生效 | T08 |
| I-V4 | `extended` tooltip **不对 9 所说假话** | 文案含「名次线内」等限定 | T08 |

---

## 附录 A · 我实测用到的关键命令（供复核）

```bash
# A1 7 个专业的 gras 字段形态
node -e "const d=require('./public/discipline-rankings.json');for(const e of d.disciplines)console.log(e.code,Object.keys(e.gras).join(','))"

# A2 三榜 list 的截断一致性（缺陷 F 的直接证据）
node -e "const d=require('./public/discipline-rankings.json');for(const x of d.disciplines){const c=x.selection.phase1Cutoff;console.log(x.code,'cutoff='+c,'bcmr.list='+x.bcmr.list.length+'/schoolCount='+x.bcmr.schoolCount,'超出cutoff的条目='+x.selection.phase1.schools.filter(s=>s.bcmr!=null&&s.bcmr>c).length)}"

# A3 ruanke 与 BCSR 的对应关系（证明 ruanke 来自 BCSR 而非 BCMR）
node -e "const d=require('./public/discipline-rankings.json'),u=require('./public/universities-0810.json');const dd=d.disciplines.find(x=>x.code==='0810');u.universities.slice(0,5).forEach(x=>console.log(x.name,'ruanke='+x.ruanke.rank,'bcsr='+(dd.bcsr.list.find(e=>e.school===x.name)||{}).rank,'bcmr='+(dd.bcmr.list.find(e=>e.school===x.name)||{}).rank))"

# A4 骨架 ruanke 的年份分布（口径分裂的证据）
node -e "for(const c of ['0808','0811','1401']){const s=require('./docs/evidence/skeleton-'+c+'.json').universities;const y={};s.forEach(x=>y[x.ruanke.year]=(y[x.ruanke.year]||0)+1);console.log(c,JSON.stringify(y))}"

# A5 GRAS 57 学科完整注册表（码表核实的权威来源）
node -e "(async()=>{const r=await fetch('https://www.shanghairanking.cn/api/pub/v1/gras/rank?year=2026&subj_code=AS0206',{headers:{'User-Agent':'Mozilla/5.0'}});const j=await r.json();let n=0;for(const c of j.data.subjCategory)n+=(c.subjs||[]).length;console.log('GRAS 学科总数',n)})()"

# A6 候选新专业三榜实测
node -e "(async()=>{for(const [code,mc,as] of [['0802','080201','AS0201'],['0814','081001','AS0211'],['0805','080401','AS0213'],['0830','082501','AS0216'],['0809','080702','AS0214'],['0807','080501','AS0215']]){/* 三榜分别探测 */}})()"

# A7 测试基线
npm run test:d-drive   # 我最后实测：Tests 1925 total / 26 failed / 1899 passed
```

## 附录 B · 关键实测数据摘录

```
【证据库 list 截断一致性】
0810 cutoff=35  bcmr.list=36/280    截断✓  超出cutoff条目=0
0812 cutoff=44  bcmr.list=44/488    截断✓  超出cutoff条目=0
0839 cutoff=33  bcmr.list=33/76     截断✓  超出cutoff条目=0
0816 cutoff=44  bcmr.list=44/79     截断✓  超出cutoff条目=0
0808 cutoff=46  bcmr.list=304/304   全量✗  超出cutoff条目=4
0811 cutoff=39  bcmr.list=242/242   全量✗  超出cutoff条目=10
1401 cutoff=50  bcmr.list=67/67     全量   超出cutoff条目=0

【截断后复算的 tier 变化（14 条）】
0808: 燕山大学/安徽大学/广东工业大学/新疆大学  standard → extended
0811: 山东科技大学/中国地质大学（武汉）/西安电子科技大学/… 共 10 条  standard|basic → extended
TOTAL tierChanged = 14 | rankChanged = 30

【ruanke 口径（R2 第 4 条的必要性）】
skeleton-0808 ruanke.year 分布 = { "2025": 49, "2026": 2 }
  year=2026 的 2 条：北京理工大学(BCSR无/BCMR=38)、北京航空航天大学(BCSR无/BCMR=44)
  ★ 同一库内两种口径 → 必须改为 per-professional 判定

【BCSR API 原生 percentile 字段】
0808 row0 = {ranking:1, univNameCn:'西安交通大学', rankPctTop:'前3%', rankPctTopNum:0.03}
0811 row0 = {ranking:1, univNameCn:'清华大学',     rankPctTop:'前3%', rankPctTopNum:0.03}
★ normalizeBcsr 当前只收 rank/school，丢掉了 rankPctTop

【现有 4 库的 percentile 覆盖率】
0810  41/51 有 percentile     0812  36/51
0839  26/50                   0816   0/50（全 null，但线上 API 明确有值 → 历史缺口）

【候选新专业三榜实测（2026-11-01 按权威注册表全面重测 · 码↔名已更正）】
批次1 0802 机械工程       BCSR=115(0802)  BCMR=71(080201 机械工程)        GRAS AS0201 机械工程       精确 → 三榜齐备
批次1 0814 土木工程       BCSR=83(0814)   BCMR=273(081001 土木工程)       GRAS AS0211 土木工程       精确 → 三榜齐备
批次2 0805 材料科学与工程  BCSR=122(0805)  BCMR=136(080401 材料科学与工程)  GRAS AS0213 材料科学与工程  精确 → 三榜齐备
批次2 0830 环境科学与工程  BCSR=103(0830)  BCMR=26(082501 环境科学与工程)  GRAS AS0216 环境科学与工程  精确 → 三榜齐备
批次3 0807 动力工程及工程热物理 BCSR=53(0807) BCMR=106(080501 能源与动力工程) GRAS AS0215 能源科学与工程 最近邻 → 双榜
批次3 0809 电子科学与技术   BCSR=63(0809)   BCMR=94(080702 电子科学与技术)  GRAS AS0214 纳米科学与技术 最近邻 → 双榜
备选  0817 化学工程与技术   BCSR=90(0817)   BCMR=175(081301 化学工程与工艺) GRAS AS0212 化学工程       名字近似 → 双榜
      ⚠️ 我上一版把 080501 当成材料科学与工程（实为能源与动力工程）、把 0803 当成土木工程
         （实为光学工程）—— 均系「用码推导码」所致，已作废，改用注册表（详见 §5.4.1）
      ⚠️ 0818 地质资源与地质工程 BCSR=22（榜源不足）→ 被 0830 环境替换
```

---

**—— 架构师 高见远（Gao）　2026-11-01**
