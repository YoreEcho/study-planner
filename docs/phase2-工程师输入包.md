# 阶段二首批 · 工程师输入包（主理人整理 · 2026-11-01）

> 用途：把**已实测确定的事实**集中在一处，避免工程师重复调研。
> ⚠️ **纪律**：凡本文件与 `docs/phase2-首批-增量需求.md`（PM PRD）冲突，**以 PRD 为准**；
> 凡是「本文件标注为实测」的项可直接采信，标注「待确认」的必须先确认。

---

## 一、已实测确定的事实（可直接用）

### 1.1 码表（机器校验通过，退出码 0）
```
0802 机械工程
  国标一级码 0802
  BCMR 本科专业码 080201（注册表权威名「机械工程」）→ 71 所 | 榜首 清华(A+)/上海交(A+)/浙江大学(A)
  BCSR subj_code 0802（机械工程）→ 115 条 | 前三 清华(1)/北京理工(2)/哈工大(3)
  GRAS AS0201（注册表权威名「机械工程」）→ 世界 400 / 中国内地 91 所 | 内地前三 清华(1)/哈工大(3)/西安交(4)
0814 土木工程
  国标一级码 0814
  BCMR 本科专业码 081001（注册表权威名「土木工程」）→ 273 所 | 榜首 同济(A+)/重庆大学(A+)/东南(A+)
  BCSR subj_code 0814（土木工程）→ 83 条 | 前三 同济(1)/东南(2)/重庆大学(3)
  GRAS AS0211（注册表权威名「土木工程」）→ 世界 400 / 中国内地 125 所 | 内地前三 同济(1)/东南(2)/清华(4)
```
校验命令：`node scripts/verify-subject-codes.mjs --check 0802 0814`
⚠️ **禁止凭记忆写码** —— 本轮三方在同一个码位上错了三次（0803 土木→实为光学、
0805 的 080901→实为 080401、0807 的 080502→软科注册表里根本不存在、实为 080501）。

### 1.2 定档（真实 `computePhase1` + 线上三榜实测）
```
0802：达到 50 所的最小名次线 N=28 → 51 所（剔后 50）
      档位 core2 / std12 / basic17 / ext20（剔前）
0814：达到 50 所的最小名次线 N=39 → 51 所（剔后 50）
      档位 core10 / std35 / basic2 / ext4（剔前）
```
⚠️ **N 很小**（既有 7 专业是 35/44/33/44/46/39/80）—— 因为三榜覆盖面差异大、任一腿命中即入选。
⚠️ **名单恰好 50 所** ⇒ 定档依据必须写明「达到 ≥50 所所需的最小名次线」，否则复核时会被质疑。
⚠️ **B+ 门槛影响 = 0** ⇒ 不需要 `bPlusExempt`、不需要 `scaleLimited` 退化分支。

### 1.3 第四轮学科评估数据（已补录，可直接读）
`docs/evidence/fourth-round-evaluations.json` 现含 **1401 / 0808 / 0811 / 0802 / 0814** 五节：
```
0802 机械工程 132 所 | A+4 A5 A-10 B+18 B21 B-17 C+19 C21 C-17
0814 土木工程  95 所 | A+2 A4 A-8  B+13 B14 B-13 C+14 C14 C-13   ← 含 1 条别名条目
```
- 0802 用新名「陆军工程大学 = B」；0814 用旧名「解放军理工大学 = A-」+ 别名「陆军工程大学 = A-」
  （教育部原文在不同学科里用名不一致 ⇒ 已做别名归一，提交 `28dce4d`）
- 口径 = **仅普通高校**，剔除党校与科研院所（与既有 0808/0811 一致）
- 补录脚本：`scripts/add-fourth-round-evaluations.mjs`（含档位合法/不重复/降序自检，违反即退出码 1）

### 1.4 raw 证据（PM 已产出，结构与既有三份同构 ⇒ 脚本链可直接复用）
```
docs/evidence/raw-0802-080201.json   (counts: bcmr 71 / bcsr 115 / gras 91)
docs/evidence/raw-0814-081001.json   (counts: bcmr 273 / bcsr 83 / gras 125)
结构：{ capturedAt, discipline, endpoints, counts, bcmr, bcsr, gras }
  bcmr 项 {rank,school,score,tier} / bcsr 项 {rank,school} / gras 项 {order,world,school,province}
```
⚠️ **口径小差异（仅日志层面）**：0811 的 `counts.gras=200` 是**世界榜**条数，
0802/0814 的 `counts.gras=91/125` 是**内地**条数 ⇒ `derive-new-disciplines.mjs:41` 打印的
「原始条数」会让人困惑。消费点**只有这一处打印**，无逻辑依赖。

---

## 二、⚠️ 三个必须避开的实现坑（主理人实测踩过）

### 坑 1：`deriveChinaMainlandOrder` 的输入契约
```ts
// ✅ 正确
deriveChinaMainlandOrder(entries, 'mainland')
// entries 必须是：{ rank: number, school: string, region: string, world: string, province: string|null }
//   ⚠️ world 必须是**接口原样的世界名次字符串**（不是 number）—— GRAS 返回的是区间串如 "76-100"
//   ⚠️ region 必须是 '中国'
```
**传 `{rank, school}` ⇒ GRAS 腿静默算出 0 条（不报错）** ⇒ 会得到「GRAS 缺失但派生成功」的假象。
⚠️ 且**不要自己重算内地序**：真实实现用 `worldRankStart(e.world)` 处理并列/区间名次，
自己写「世界名次严格更优累计」会因 `Number("76-100")` = NaN 而算错（我实测踩过）。

### 坑 2：EXCLUSIONS 是**代码常量**，不是数据字段
`src/lib/rankingSync.ts:700` 的 `exclusionSetFor(code)` 读 `EXCLUSIONS[code]` ⇒
阶段二加剔除项 = 在该常量加 key，**不改函数逻辑** ⇒ 对既有 7 专业零影响。

### 坑 3：校名归一与改名实体
- `exclusionSetFor` 用 `normalizeSchoolName(s).toLowerCase()`（NFKC + 折叠空白）⇒
  「北京大学」「电子科技大学」在三榜侧**逐字一致**，无需别名
- ⚠️ 但「中国人民解放军陆军工程大学」（榜单侧）vs「解放军理工大学」（第四轮原文侧）
  是**改名实体** ⇒ 运行时是否已覆盖，**待架构师确认** `applySchoolAlias` / `normSchool`；
  **不要假设**，请实测

---

## 三、改造点（8 处，主理人已勘察；**具体方案以架构师设计为准**）
| # | 文件 | 配置项 |
|---|---|---|
| 1 | `scripts/fetch-new-disciplines.mjs:34` | `SPECS`（code/name/majorName/majorCode/三 URL/grasSubjectCode/grasNearest） |
| 2 | `scripts/derive-new-disciplines.mjs:33` | `FILES`（`raw-<code>-<majorCode>.json`） |
| 3 | `scripts/build-new-library-skeletons.mjs:20` | `SPECS`（code/phase/majorName） |
| 4 | `scripts/assemble-new-libraries.mjs:71` | `META`（含 scope/fieldDirections/cdgdcSlug/EXCLUSIONS…） |
| 5 | `scripts/assemble-new-libraries.mjs:686` | `CODES` |
| 6 | `scripts/merge-new-disciplines.mjs:59` | `SPEC`（rawFile/phase1File/skeletonFile/bcsrNote…） |
| 7 | `scripts/merge-new-disciplines.mjs:241` | `CODES` |
| 8 | `src/lib/rankingSync.ts` | `EXCLUSIONS`（代码常量） |

⚠️ **其中 4 处含「专业码字面量」**（`FILES` 文件名、`META.majorCode`、`SPEC` 文件名）⇒
换码要同时改 4 处，**漏一处会静默读错文件**（不报错）。
⇒ 架构师正在评估「抽单一配置源」—— **以他的设计为准**，注意**既有 7 专业零行为变化**是硬约束。

---

## 四、其它待补的数据
| 项 | 现状 | 说明 |
|---|---|---|
| `bcsr-percentiles.json` | 现含 7 节，缺 0802/0814 | 结构 `{available, source, phase1Count, matched, schools}`；抓取用 `scripts/fetch-bcsr-percentiles.mjs`（读 `raw-*.json`） |
| `fieldDirections`（前沿方向） | META 里每专业都有 | **内容项**，PM PRD 里应已给；若缺列入「待 PM 补」 |
| `cdgdcSlug` | META 里用于拼教育部页 URL | 0808 = `a0808__Electrical_Engineering`；**0802/0814 的正确 slug 是 `a0802_jxgc` / `a0814_tmgc`**（教育部真实路径），但该站对脚本返回 **412 反爬** ⇒ **无法自动校验**，属「人工确认过但不可自动验证」 |
| 18 所院校身份字段 | 缺口清单已备好 | `docs/phase2-院校身份字段核实清单.md`（提交 `91466c2`） |

---

## 五、回归红线（**必须全绿**）
```
npm run typecheck                  → 0 error
node scripts/d-drive-build.mjs test → 87 files / 全绿（既有基线）
既有 7 专业零变化：0810/0812/0839/0816/0808/0811/1401 的院校库与证据库
                    不应有任何字段变化（除明确批准的改动）
```
⚠️ 新增专业的测试必须是**数据驱动**（从 `public/disciplines.json` 派生），
**不要硬编码专业码列表** —— 本轮已为此付出过 17 条过期断言的代价。

---

## 六、权威文档（引用前看版本号）
| 文档 | 版本 | 用途 |
|---|---|---|
| `docs/phase2-首批-增量需求.md` | **v1.0**（PM，462→51KB） | **需求定义（最高优先级）** |
| `docs/phase2-首批-增量设计.md` | 架构师产出中 | 增量设计 + 任务分解 |
| `docs/phase2-院校身份字段核实清单.md` | 主理人 | 18 所元信息缺口 |
| `docs/system_design.md` | v1.0 | 既有方案（阶段一） |
| `docs/多专业扩展需求定义-20261101.md` | v3 | 既有需求（阶段一） |
