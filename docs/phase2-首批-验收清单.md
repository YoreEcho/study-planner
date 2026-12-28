# 阶段二首批 · 验收清单（0802 机械工程 + 0814 土木工程）

> **版本：v1.0 · 生成时间：2026-11-01**
> QA：严过关（software-qa-engineer）　｜　仓库：`D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\study-planner`
> 需求依据：**`docs/phase2-首批-增量需求.md` v1.3**（PM 许清楚 · 832 行 · 26 条 P0 + 4 条 P1）
> 交叉依据：`docs/phase2-首批-增量设计.md`（架构师）· `docs/phase2-工程师输入包.md`（主理人）

---

## 〇、一句话说明

本清单把 PRD 的 **26 条 P0 + 4 条 P1** 逐条翻译成 **可执行断言**，
断言本体落在 **`tests/qa/qa-v4-phase2-disciplines.test.ts`**（75 条：交付前 33 条运行 / 42 条专项待交付后启用），
期望值落在 **`tests/fixtures/phase2-first-batch.fixture.json`**（数据文件），
回归基线落在 **`docs/evidence/phase2-baseline-hashes.json`**。

> ★ **PRD 数字若变，只改 fixture 的数值，测试代码一个字都不用动。**

---

## 一、验收执行方式

```bash
# ① 类型检查（红线）
npm run typecheck                                   # 期望：0 error

# ② 全量测试（红线）
node scripts/d-drive-build.mjs test                 # 期望：87 文件全绿、0 failed
#    ⚠️ Windows + 并发下退出码不可信，以输出里的「Tests  N passed」为准

# ③ 本清单专属断言（可单独跑）
ESBUILD_BINARY_PATH="<C盘 esbuild-0.21.5.exe>" \
  node node_modules/vitest/vitest.mjs run tests/qa/qa-v4-phase2-disciplines.test.ts --no-file-parallelism

# ④ 既有 7 专业零变化（逐字节）
node -e "const fs=require('fs'),c=require('crypto');for(const f of process.argv.slice(1)){console.log(f,c.createHash('sha256').update(fs.readFileSync(f)).digest('hex'))}" \
  public/universities-0810.json public/universities-0812.json public/universities-0839.json \
  public/universities-0816.json public/universities-0808.json public/universities-0811.json \
  public/universities-1401.json
#    ⇒ 输出须与 docs/evidence/phase2-baseline-hashes.json 的 mustNotChange[] 逐项相同

# ⑤ 码表闸门（需联网）
node scripts/verify-subject-codes.mjs --check 0802 0814     # 期望：退出码 0
```

---

## 二、P0 逐条验收矩阵

> **图例**：🟢 自动　🟡 自动 + 人工确认　🔴 人工（不可自动化）

| PRD | 验收项 | 判定方式 | 本清单对应断言 | 状态 |
|---|---|---|---|---|
| **P0-1** | 码表闸门 | `verify-subject-codes.mjs --check` | 🔴 **人工**（脚本需联网；QA 只断言脚本存在） | 人工 |
| **P0-2** | 两库规模与名次线 | 库 + 证据库 | 🟢 `库规模 = 50 所、phase1Cutoff = 29 / 39` | 自动 |
| **P0-3** | 档位分布 + 腿分布 | `summarizePhase1` | 🟢 `档位分布精确匹配` + `腿组合（by 列）精确匹配；单腿院校数 = 0` | 自动 |
| **P0-4** | 第四轮名单核对 | 第四轮文件 + 两库 | 🟢 `第四轮覆盖：命中 47/49 所、未命中逐校点名` + 🟢 `第四轮名单逐专业结构化基线不变` | 自动 |
| **P0-4b** | 改名实体归一 | 第四轮 + 两库 | 🟢 5 条（见 §三） | 自动 |
| **P0-5** | EXCLUSIONS 3 条 + 无自动规则 | `rankingSync.ts` | 🟢 `EXCLUSIONS 落地` + `理由注释` + `既有 7 专业名单条数一条未变` | 自动 |
| **P0-6** | 复算 == 落盘 | `computePhase1` | 🟢 **等价实现**：见 §三-① | 自动 |
| **P0-7** | B+ 门槛 / 101 计划 | 复算 + 断言 | 🟢 `名次线内的 BCMR 评级分布精确匹配` + `bPlusExempt 未声明` + `program101 档 0 所` | 自动 |
| **P0-8** | `strengths` 形态 + 区块省略 | 两库逐条 | 🟢 `strengths 本轮全部留空（[]），但必须是数组` + 🟡 **实机**看区块不渲染 | 自动 + 实机 |
| **P0-9** | `links` 无 null 且为校级 | 两库逐条 | 🟢 `links 必须是数组且零 null` + `links 只允许校级链接` | 自动 |
| **P0-10** | 身份字段来源合规 | 两库逐条 | 🟢 `新建 + 补齐的院校都必须在库里` + `身份字段跨库一致（按 id 多数值）` | 自动 |
| **P0-11** | `intro` 三榜名次对拍 | intro vs 证据库 | 🟢 `intro 的三榜名次与证据库逐条对拍`（通用）+ `intro 必须含三榜名次三段` | 自动 |
| **P0-12** | `ruanke` 单一口径 + 百分位 | 两库逐条 | 🟢 4 条（见 §三-④） | 自动 |
| **P0-12b** | 百分位脚本依赖顺序 | 产物 | 🟢 `percentile 非 null 条数精确 + 逐字等于原生 rankPctTop`（matched 必须 = 48/50，顺序错则静默为 0） | 自动 |
| **P0-13** | `ruankeSource` 目录级声明 | 目录 + 两库 | 🟢 `目录 ruankeSource 必须显式声明，且与库内 displayRules 一致` + `ruankeColumnLabel 匹配` | 自动 |
| **P0-14** | `fieldDirections` 各 6 条 | 两库 | 🟢 `fieldDirections 恰好 6 条（不得是通信方向）` | 自动 |
| **P0-15** | 徽章与既有 7 专业一致 | 实机 | 🔴 **人工**：切到 0802/0814，抓徽章文本，查「软科第 N · 前X%」且零处「软科专业榜第 N」 | 人工 |
| **P0-16** | 列头与设置页 | 实机 | 🔴 **人工**：表格列头「软科 2025」；设置页不显示 `grasNotice` | 人工 |
| **P0-17** | 切换专业隔离性 | 实机 | 🔴 **人工**：0810 ↔ 0802 ↔ 0814 来回切，课表/计划/学期/倒计日/自建院校/pin 全零变化 | 人工 |
| **P0-18** | 无回归红线 | 文件 + typecheck + 测试 | 🟢 `既有 7 专业院校库 SHA-256 逐字节一致` + `public/ 下零 .bak` + 外部跑 typecheck / test | 自动 |
| **P0-19** | 过期断言动态化 | grep 测试代码 | 🟢 **自证**：本文件与 fixture 不在 `tests/` 的 grep 范围内；测试代码里专业码字面量 = 0（专业清单全部来自 `public/disciplines.json`） | 自动 |
| **P0-20** | 轮播池账平 + 排除清单 | 两库 | 🟢 `轮播池：poolSize / libraryOnly 精确匹配；excluded 名单精确匹配` + `C+ 档院校必须 inRotation = true` | 自动 |
| **P0-21** | `location` 粒度口径 | 两库 | 🟢 `location 粒度口径（P0-21 R5）` | 自动 |
| **P0-22** | 身份字段跨库一致 | 自动化断言 | 🟢 `身份字段跨库一致（P0-22：按 id 分组 + 多数值规则）` | 自动 |
| **P0-23** | 证据文件忠实教育部原文 | 第四轮文件 | 🟢 `第四轮名单逐专业结构化基线不变` + `别名键若存在，档位必须与权威键相同` | 自动 |
| **P0-24** | 别名映射一处真值、两处消费 | 源码 | 🟡 **半自动**：QA 断言「效果」（P0-4b）+ `SCHOOL_ALIASES` 只导出一处 ⇒ **人工 grep 全仓确认零副本** | 自动 + 人工 |
| **P0-25** | `merge → fetch-bcsr-percentiles → assemble` 依赖顺序 | 产物 | 🟢 `bcsr-percentiles 两节的 matched = 48 / 50`（顺序错 ⇒ 静默为 0 ⇒ 变红） | 自动 |
| **P1-1** | 目录 `note` / `scope` / `fieldNotes` 文案 | 文案 | 🔴 **人工**：须含三榜齐备 + N + 实到 50 所 + **人工剔除 2 所（0802）/ 1 所（0814）** | 人工 |
| **P1-2** | 0802 的 BCMR 码位再议 | — | ➖ 本轮不做（维持 `080201`） | 不做 |
| **P1-3** | `strengths` 内容补齐 | — | ➖ 本轮不做（留空是诚实态） | 不做 |
| **P1-4** | `intro` / `notes` 人工润色 | — | ➖ 本轮不做 | 不做 |

---

## 三、五组核心断言（QA 重点）

### ① 数据正确性

| 断言 | 判据 |
|---|---|
| `库规模 = 50 所、phase1Cutoff = 29 / 39` | 精确等值 |
| `档位分布精确匹配` | 0802 = core2/std12/basic17/prog0/ext19；0814 = core10/std35/basic2/prog0/ext3 |
| `腿组合（by 列）精确匹配；单腿院校数 = 0` | 0802 = 26/19/3/2；0814 = 47/3；**单腿 0** |
| `第四轮覆盖：命中 47/49 所、未命中逐校点名` | 0802 未命中 3 所、0814 未命中 1 所 |
| `名次线内的 BCMR 评级分布精确匹配` | 0802 = A+2/A12/B+15；0814 = A+10/A30；**低于 B+ = 0 条** |
| `★ intro 的三榜名次与证据库逐条对拍` | 骨架格式 intro 逐条相等；**断言「确实对拍了 N 条」防空转** |

> **P0-6（复算 == 落盘）的等价实现**：
> 本清单以「证据库 `selection.phase1.schools` ↔ 院校库逐条深度相等 + 档位/腿/名次与原始三榜对拍」实现；
> 它比「再跑一次 `computePhase1`」更强，因为它同时锁住了**证据库**这一侧的落盘。

### ② 字段契约

| 断言 | 判据 |
|---|---|
| `院校条目的字段键集合 = 19 键基线（含顺序）` | 与 0810 基线逐字一致；改名/换序/多一个键都变红（V6 P1 起在 18 键末尾追加 `fieldStatus`，见 `docs/university-field-status-spec.md`） |
| `strengths / links 必须是数组` | `null` 计数 = 0（`UniversityHeroCard` 读 `.length` 会抛 TypeError） |
| `strengths 本轮全部留空（[]）` | 区块整体省略，不显示占位符 |
| `links 只允许校级链接` | 零条学院/系/学部级学科专属链接 |
| `目录 ruankeSource 显式声明且与库内 displayRules 一致` | 一处真值 |
| `ruanke.year` 单一取值 | 与 `ruankeSource` 隐含年份一致 |
| `身份字段跨库一致（按 id 多数值）` | `enName`/`location`/`brand`/`motto`；**key 必须是 `id`** |

### ③ ⭐ P0-4b（改名实体，本轮最关键的新缺陷）

```
① 0814「陆军工程大学」disciplineLevel === 'A-'（不是 null）        ← 自动
   且 intro 不得写「未出现在官方名单中」，必须写「获评 A- 档」       ← 自动
② 0802 证据文件「陆军工程大学」=== 'B'                            ← 自动
③ 既有匹配数不下降：0808 ≥ 42、0811 ≥ 49、1401 ≥ 0（绝对数）        ← 自动
④ 每个非 null 档位都能在证据文件里找到逐字对应条目（无编造档位）    ← 自动
   机械归一对不上的 ⇒ 必须由 fixture 显式声明为改名别名并给出证据键
⑤ 改名别名派生的档位恰好是 fixture 声明的那几条（不多不少）        ← 自动
⑥ 别名键若存在，档位必须与权威键相同（别名键不得成为第二个真值源）  ← 自动
   ⇒ 这一条同时覆盖 v1.3 定稿（0814 = 94 所，无别名键）与
     「双键 95 所」两种终态，且在两者之间都有鉴别力
```

### ④ EXCLUSIONS

```
① 新增条目精确匹配：0802 = 2 所、0814 = 1 所                   ← 自动
② 既有 4 专业的 EXCLUSIONS 一条未改（15 条原样）                ← 自动
③ 理由注释必须写「人工判断」+ 名次线 + 剔除后所数                ← 自动
④ 理由注释不得出现任何自动规则表述                              ← 自动
   （「档位低于 B 即剔」「单腿即剔」「GRAS 腿即剔」「即剔」…）
⑤ 逐条剔除都必须有理由（注释里必须点到校名）                    ← 自动
⑥ 不在第四轮名单里的被剔院校 ⇒ 不得引用第四轮档位                ← 自动
   （注释里出现 A+/A/A-/B+/B/B-/C+/C/C- 任一 token 即变红）
⑦ ★ 既有 7 专业的名单条数一条未变（51/51/50/50/51/51/40）       ← 自动
   ⇒ 这是「EXCLUSIONS 不得被实现成自动规则」最直接的可观测证据：
     若误引入自动规则，0810 少 24 / 0816 少 28 / 0839 少 35 = 87 所被静默剔除
⑧ 被 EXCLUSIONS 剔掉的院校不得出现在名单里                       ← 自动
```

### ⑤ 回归红线（最高优先级）

```
① npm run typecheck                                  = 0 error          ← 外部命令
② node scripts/d-drive-build.mjs test                = 87 文件全绿       ← 外部命令
③ 既有 7 专业院校库 SHA-256 与基线逐字节一致                        ← 自动
④ 第四轮名单逐专业结构化基线不变（原有条目不得被改写）              ← 自动
⑤ 既有 7 专业的目录条目仍在、默认专业未变、order 未被改             ← 自动
⑥ public/ 下零 .bak                                   = 0              ← 自动
⑦ 交付前闸门：目录只允许「交付前基线」或「已完整交付」两个状态       ← 自动
```

---

## 四、基线哈希结果（`docs/evidence/phase2-baseline-hashes.json`）

> 生成时 `gitHead = 7a34910`　｜　算法 SHA-256（小写十六进制，覆盖全部字节）

### 4.1 `mustNotChange`（逐字节冻结 · 7 个文件）

| 文件 | SHA-256（前 16 位） | 字节 |
|---|---|---|
| `public/universities-0810.json` | `155809f4b18f2c20` | 112026 |
| `public/universities-0812.json` | `d66a1765aa539acb` | 126798 |
| `public/universities-0839.json` | `967a341d3f7e786a` | 136946 |
| `public/universities-0816.json` | `c203feaeebf51aa7` | 121543 |
| `public/universities-0808.json` | `42002b062673c0fd` | 62510 |
| `public/universities-0811.json` | `e8ef900fb275d7a4` | 68255 |
| `public/universities-1401.json` | `e690e72a7ca11c54` | 54863 |

### 4.2 `mustChange`（本轮本就要改 · 只查「原有条目不得被改写」）

| 文件 | 基线 SHA-256（前 16 位） | 说明 |
|---|---|---|
| `public/disciplines.json` | `fd264f79c95d4e4a` | 追加 0802/0814 两条 + 改 `rankingPolicy.selection` |
| `public/discipline-rankings.json` | `cd7a613227f9e20a` | 追加 0802/0814 两个 discipline 节 |
| `docs/evidence/bcsr-percentiles.json` | `b1f3afed2481da7c` | 追加 0802/0814 两节 BCSR 原生百分位 |
| `public/universities-0802.json` | （新增） | 50 所 / N=29 |
| `public/universities-0814.json` | （新增） | 50 所 / N=39 |
| `docs/evidence/phase1-0802-n29.json` | （新增） | §1.6 指定的 N=29 定档证据文件 |

### 4.3 `fourthRoundPerDiscipline`（第四轮名单的结构化基线）

| 专业 | 条目数 | 档位分布 |
|---|---|---|
| 1401 | 0 | — |
| 0808 | 58 | A+2 A2 A-4 B+8 B9 B-8 C+10 C7 C-8 |
| 0811 | 115 | A+3 A5 A-8 B+16 B16 B-16 C+18 C15 C-18 |
| 0802 | 132 | A+4 A5 A-10 B+18 B21 B-17 C+19 C21 C-17 |
| **0814** | **94**（排除别名键后） | A+2 A4 A-7 B+13 B14 B-13 C+14 C14 C-13 |

> ★ 为什么不用整文件哈希：该文件本轮**可能**变（0814 是否保留别名键取决于最终裁定）⇒ 改用
> 「每专业的 schools 映射（0814 排除别名键后）逐字不变 + 档位分布不变」这条更强的判据。

### 4.4 既有 7 专业名单条数（P0-5 ④ 的可观测证据）

```
0810 = 51   0812 = 51   0839 = 50   0816 = 50
0808 = 51   0811 = 51   1401 = 40
```

### 4.5 第四轮匹配数基线（P0-4b ④ 的绝对数护栏）

```
0808 = 42/51    0811 = 49/51    1401 = 0/40
```
（QA 已用真实 `computePhase1` 独立复算，与主理人实测一致）

---

## 五、★ PRD 疑点清单（**需 PM / 主理人裁定，QA 不自行改需求**）

| # | 位置 | 疑点 | QA 独立实测 | 影响 |
|---|---|---|---|---|
| **Q1** | P0-7 ③ | 「0802 名次线内 BCMR 评级 = **A+2/A12/B+14**」 | N 从 28 改 29 后，rank 29 = **天津工业大学（B+）** ⇒ 实际是 **A+2 / A12 / B+15**（29 所） | **低**（不影响门槛结论：低于 B+ 仍为 0 条）。但 fixture 已按实测写 B+15；若 PRD 不改，验收时会与 PRD 文字对不上 |
| **Q2** | P0-20 ③ | 「C+ 档院校必须 inRotation: true（0802 的**北京邮电大学**/江南大学…）」 | ① **北京邮电大学已被 EXCLUSIONS 剔除**，不在库里 ⇒ 这条点名无效；② 漏了 **天津工业大学**（0802 C+ 档，且在名单内） | **中**（断言若照抄 PRD 文字会找不到条目而假红）。fixture 已按实测写 `["江南大学","天津工业大学"]` |
| **Q3** | P0-23 | 「0802 = 132 所、A- 档 **4** 所」 | 0802 的 **A- 档实测 10 所**；**A+ 档**才是 4 所 ⇒ 疑为「A-」笔误应为「A+」 | **低**（不影响任何断言，但复核时会被质疑） |
| **Q4** | P0-22 / §4.9 | 「按 id 分组后，既有七库里跨库 `location` 多值共 **4** 所；`enName` 跨库多值 **0** 所」 | 按 id 分组实测：**`location` 多值 5 所**、**`enName` 多值 1 所** —— 都多出 **`ecust`（华东理工大学）**：它的 `enName`/`location`/`brand` 在某库有值、某库为 null | **中**（若按「逐字一致」而非「多数值」实现，这 5+1 所会红）。fixture 已按多数值规则实现，并单列 `ecust` 的并列取值 |
| **Q5** | P1-1 | 「含…**剔除 1 所**」 | §1.6 的要求是「**人工剔除 2 所（0802）/ 1 所（0814）**」 ⇒ P1-1 是 v1.1 的旧文案 | **低**（文案项，人工核对） |
| **Q6** | P0-4b ② | 「实测该两校当前均不在 0802 的 phase1 名单内：空军工程大学 BCSR#107 / GRAS#71 都在 **N=28** 之外」 | N 改 29 后结论不变（107 / 71 仍 > 29） | **无**（仅 N 的引用需同步） |
| **Q7** | P0-4 ⑤ vs 架构师 | PM 说 0814 = **49/50** 非 null；架构师说「命中 **48/50**」 | **两者都对，是口径差异**：48 = 机械归一命中数；49 = 修复别名后的最终值（48 + 陆军工程大学） | **无**（fixture 两个数都记了） |
| **Q8** | 主理人邮件 vs PRD v1.3 | 主理人邮件：「P0-4b 数据侧改为**保留双键**（0814 = 95 所）」；PRD v1.3 P0-23：**回退双键（0814 = 94 所）**，且 HEAD `7a34910` 已是 94 | — | **中**。QA 断言已写成**两种终态都成立**：94（v1.3 定稿）与 95（双键，但两键档位必须相同）。**请主理人确认最终口径** |

> 另有两项**已核对一致、无需动作**：
> - 0802 / 0814 的档位分布、腿分布、轮播池 47/3、排除名单、百分位 48/50 与 50/0 —— QA 独立复算与 PRD **逐项吻合**。
> - 链接白名单口径（0802 = 39 所校级链接 / 11 所空；0814 = 42 / 8）—— QA 独立复算与架构师**完全一致**。

---

## 六、判别力自检表（注入缺陷 ⇒ 必须变红）

| 注入的缺陷 | 变红的断言 |
|---|---|
| `strengths` 写成 `null` | `strengths / links 必须是数组` |
| `links` 写成 `null` | 同上 |
| B+ 门槛改成「有评级就收」或「B+ 也剔」 | `B+ 门槛` / `名次线内的 BCMR 评级分布精确匹配` |
| `disciplineLevel` 写成 `null` | `P0-4b · 0814 陆军工程大学 = 'A-'` |
| 手改证据文件的校名或档位 | `第四轮名单逐专业结构化基线不变` |
| 改动既有 7 专业的任一字段 | `既有 7 专业院校库 SHA-256 逐字节一致` |
| 把 EXCLUSIONS 写成自动规则 | `既有 7 专业的名单条数一条未变` |
| 引入新的档位类型 | `档位只能是五态` |
| `ruankeSource` 改成 `bcmr` | `目录 ruankeSource 与库内 displayRules 一致` |
| `intro` 的名次与证据库脱节 | `intro 三榜名次与证据库逐条对拍` |
| 复制学科专属内容到别的专业库 | `身份字段跨库一致（按 id 多数值）` |
| 漏掉百分位（依赖顺序错） | `percentile 非 null 条数精确 + 逐字等于原生 rankPctTop` |
| 抄了学院级链接到新库 | `links 只允许校级链接` |
| 把 C+ 院校也挡在轮播池外 | `C+ 档院校必须 inRotation = true` |
| 删掉一条 EXCLUSIONS | `EXCLUSIONS 落地` + `被 EXCLUSIONS 剔掉的院校不得出现在名单里` |
| 注释里写「单腿即剔」 | `理由注释不得出现任何自动规则表述` |
| 注释里给北大引用第四轮档位 | `不在第四轮名单里的被剔院校不得引用第四轮档位` |

---

## 七、交付后 QA 的微调清单（交接给下一轮）

1. **跑全量**：`npm run typecheck` + `node scripts/d-drive-build.mjs test`（期望 87 文件全绿、0 failed）。
2. **看 skip 数**：交付前本文件是 `33 passed | 42 skipped`；交付后应当变成**全部 75 条都跑**（`skipped = 0`）。
   若仍为 42 ⇒ 说明新专业**没进目录** ⇒ 交付前闸门会同时变红。
3. **核对 fixture 数值**：若实现与 fixture 不符，**先别改断言** —— 按 PM 的约定，
   很可能是实现与 PRD v1.3 的偏差（PM 已被实测推翻过两次），把现象发 PM / 主理人。
4. **落实 §五 的 8 条疑点**：Q1 / Q2 / Q4 / Q8 需裁定；Q3 / Q5 / Q6 / Q7 只需同步文案。
5. **P0-24 的人工补充**：grep 全仓确认 `SCHOOL_ALIASES` 只有一处导出、两个消费方都从那一处取。
6. **P0-15 / 16 / 17 的实机验收**：徽章文案、设置页、切换隔离性 —— 需人工，QA 出步骤与判定标准。

---

## 八、产出物清单

| 文件 | 作用 | 提交状态 |
|---|---|---|
| `docs/phase2-首批-验收清单.md` | 本文件 | ✅ 已产出 |
| `docs/evidence/phase2-baseline-hashes.json` | 既有 7 专业基线指纹 + 第四轮结构化基线 + 名单条数 | ✅ 已产出 |
| `tests/fixtures/phase2-first-batch.fixture.json` | 阶段二首批的期望值（数据） | ✅ 已产出 |
| `tests/qa/qa-v4-phase2-disciplines.test.ts` | 断言本体（75 条） | ⏸ **先不提交**，等工程师交付后按实际数据形态微调再提交 |
| `tests/helpers/discipline-expectations.ts` | 共享 helper：`CatalogDiscipline` 接口**追加**了 `majorName`/`majorCode`/`category`/`ruankeSource`/`note` 五个可选字段（纯类型扩展，运行时零影响） | ✅ 已产出（随测试一起提交） |
