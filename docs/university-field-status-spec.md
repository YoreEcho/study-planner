# 院校字段三态规范（V6 P1 · 2026-12-25）

> 依据：[v6-iteration-plan.md](v6-iteration-plan.md) §六 / §12.5。本文是字段状态的**口径文档**；
> 可执行唯一实现是 [src/lib/universityFieldStatus.ts](../src/lib/universityFieldStatus.ts)（`TRACKED_FIELDS`、校验与汇总），
> 声明结构约束见 [schema/university-field-status.schema.json](../schema/university-field-status.schema.json)，
> 当前覆盖率快照见 [data-gap-checklist-20261225.md](data-gap-checklist-20261225.md)。
> 三者任何一处改口径，必须同一批改动并同步本文。

## 1. 三态定义

| 状态 | 含义 | 必须满足 | 允许的值状态 |
| --- | --- | --- | --- |
| `verified` | 已核实 | `sourceUrl`（http/https 官方来源）+ `checkedAt`（YYYY-MM-DD，真实日历日，不晚于审计基准日）；字段值完整 | 仅 `complete` |
| `officially_absent` | 官方未公布或不适用 | 同样必须带 `sourceUrl` + `checkedAt`；记录中该字段为空 | 仅 `missing` |
| `unchecked` | 尚未核实（缺省态） | 无需证据；可带 `note` 说明 | `complete` / `partial` / `missing` 均可 |

要点：

- **未声明 = `unchecked`**。记录上没有 `fieldStatus`、或没有某个字段键，都按 `unchecked` 计，不报完整性问题。
- **值存在 ≠ 已核实**、**值为空 ≠ 官方未公布**。只有带来源与核查日期的声明才改变状态。
- `officially_absent` 的来源必须是校方官网/官方章程/官方招生或校史页/官方主管部门公开文件等**官方**页面；第三方百科、媒体转述、邻专业数据不能作为判空依据。`note` 里写明核查结论（如「官方英文站未见英文文字校训」），不自行翻译、不编造。
- `unchecked` 的字段即使记录里已有值，覆盖率也只算未交代；UI 层不得把未核实值当作已核实展示（UI 接入见 §7）。
- `sourceUrl` 只做格式校验，不联网抓取；它是离线声明的一部分，后续如需复核可据此回访。
- `note` 是自由说明，不参与状态判定。

## 2. 受控字段、层级与值口径

`TRACKED_FIELDS` 共 **13** 个字段（按 必备 → 重要 → 增强）；新增或重命名必须同批改实现、schema、本文与审计快照。

| 字段键 | 名称 | 层级 | 值状态口径（`complete` / `partial` / `missing`） |
| --- | --- | --- | --- |
| `name` | 学校名称 | 必备 | `name` 非空字符串 |
| `location` | 所在省市 | 必备 | `location` 非空字符串 |
| `links` | 官网 / 官方确认链接 | 必备 | `links` 至少 1 条 `url` 非空的记录 |
| `enName` | 官方英文名 | 重要 | `enName` 非空字符串 |
| `motto` | 官方现行校训 | 重要 | `motto` 非空字符串；`null`/空串为 `missing` |
| `strengths` | 学科优势方向 | 重要 | `strengths` 至少 1 条非空字符串 |
| `disciplineLevel` | 学科评估 / 建设层级 | 重要 | `disciplineLevel` 非空字符串 |
| `ruanke` | 软科最好学科排名 | 重要 | `ruanke.rank` 为有限数字；未上榜或 `null` 为 `missing` |
| `mottoEn` | 官方英文校训 | 增强 | `mottoEn` 非空字符串；官方英文站未刊载为 `missing`（由证据判 `officially_absent`） |
| `qsRank` | QS 学科排名（名次或区间） | 增强 | `qsRank` 为有限数字，或 `qsRankBand` 为非空字符串 |
| `brand` | 品牌四色（含色值来源） | 增强 | 四色 `primary/secondary/tint/deep` 全为非空字符串为 `complete`；缺色为 `partial`；`brand` 为 `null` 为 `missing` |
| `colorSource` | 品牌色来源说明 | 增强 | `colorSource` 非空字符串 |
| `intro` | 学校简介 | 增强 | `intro` 非空字符串 |

不进三态台账的字段及理由：

- `id`、`inRotation`：机制字段，不涉及内容可信度。
- `fieldDirections`：专业库级（`UniversityLibrary.fieldDirections`），不是单校字段。
- `colorCalibrated`：颜色渲染质量信号，继续由原始统计「颜色未标定」单独报告，不并入字段值状态。
- `notes`：自由编辑说明，不展示给用户；由占位/待核实文字扫描单独报告。
- `userAdded`、`deletable`：应用管理标记。

口径与原始值缺口指标的关系：二者**并行、不互相替代**。原始值缺口（`emptyStrengths`、`missingBrand` 等）继续回答「值有没有」；三态覆盖率回答「这个字段有没有被核实/判空」。例如 `mottoEn` 在原始口径有 41 条 `null` 记录，在三态口径这 41 条全部是 `officially_absent`、不算缺口；反过来 `name` 有 315 条非空值，但未经声明仍是 315 条 `unchecked`。

## 3. 存储形态

`fieldStatus` 是院校记录（`University`）上的**可选**对象，只放有声明（非缺省）的受控字段；值示例：

```json
{
  "id": "ahu",
  "mottoEn": null,
  "fieldStatus": {
    "mottoEn": {
      "state": "officially_absent",
      "sourceUrl": "https://en.ahu.edu.cn/",
      "checkedAt": "2026-12-23",
      "note": "官方英文站及招生简章未见英文文字校训"
    }
  }
}
```

```json
{
  "id": "bjtu",
  "mottoEn": "To Know and To Do",
  "fieldStatus": {
    "mottoEn": {
      "state": "verified",
      "sourceUrl": "https://en.bjtu.edu.cn/AboutBJTU_20161201183113092917/xxjj_20161201183113092917/index.htm",
      "checkedAt": "2026-12-23",
      "note": "官方英文站/章程刊载"
    }
  }
}
```

- `verified` / `officially_absent` 的 `sourceUrl`、`checkedAt` 必填；`unchecked` 不必填证据。
- 未登记的键、非三态的 `state`、非对象声明都会被记为完整性问题。
- schema 只校验声明结构；日期真实性、URL 协议、值-状态一致性与审计基准日由 `evaluateRecordFieldStatus` 判定。

## 4. 校验与降级规则

`evaluateRecordFieldStatus(u, { asOf })` 对每条记录的 13 个字段逐一产出：`valueStatus`、`declaredState`（原始 state，仅在三态之一时有值）、`state`（生效状态）与 `issues`。

任一问题都会把该字段的**生效状态降级为 `unchecked`**（不会因为写了一个错误声明就多算已交代），问题进入 `integrityIssueCount`，审计脚本有 0 条时才以 exit code 0 通过：

| 问题代码 | 触发条件 |
| --- | --- |
| `field_status_not_object` | 记录的 `fieldStatus` 存在但不是对象（null、数组、标量） |
| `unknown_field` | `fieldStatus` 含未登记的字段键 |
| `declaration_not_object` | 字段声明不是对象 |
| `unknown_state` | `state` 不是 `verified` / `officially_absent` / `unchecked` |
| `evidence_url_missing` / `evidence_url_invalid` | `verified` 或 `officially_absent` 缺少 `sourceUrl` / 不是带主机名的 http(s) 绝对 URL |
| `evidence_date_missing` / `evidence_date_invalid` / `evidence_date_in_future` | 缺少 `checkedAt` / 不是 YYYY-MM-DD 真实日历日 / 晚于审计基准日 `asOf` |
| `note_not_string` | `note` 存在但不是字符串 |
| `value_missing_for_verified` | 声明 `verified` 但值为 `missing` |
| `value_incomplete_for_verified` | 声明 `verified` 但值为 `partial`（如品牌只填了部分颜色） |
| `value_present_for_absent` | 声明 `officially_absent` 但记录里已有值（`complete` 或 `partial`） |

`unchecked` 声明允许值为任意状态；它只是显式占位，不改变统计。

## 5. 覆盖率统计口径

`aggregateFieldStatus(evaluations)` 只统计**生效状态**：

- `totalSlots = 院校记录数 × 13`。
- `byState`：`verified` / `officially_absent` / `unchecked` 的槽位数。
- `byTier`：必备 / 重要 / 增强 三档各自的 `total` 与三态数（`total` 之和必须等于 `totalSlots`）。
- `byField`：各字段的槽位数、三态数、以及与声明无关的值状态计数（`valueComplete` / `valuePartial` / `valueMissing`）。
- `recordsWithNoProvenance`：13 个字段都没有任何声明的记录数；`recordsFullyUnchecked`：13 个字段生效状态全为 `unchecked` 的记录数。
- `integrityIssueCount`：记录级 + 字段级完整性问题总数。

**已交代率 = (verified + officially_absent) / totalSlots**；**核实率 = verified / totalSlots**。报告里两者分开列，避免用「判空」抬高「已核实」的观感。

### 最低达标线（G0–G4）

| 门槛 | 要求 | 用途 |
| --- | --- | --- |
| G0 结构完整性 | `integrityIssueCount = 0` | 自动化脚本 exit code 0；任何问题先修声明/数据 |
| G1 状态完整 | 受控字段 100% 具有合法声明（`unchecked = 0`） | 不允许留「没人认领」的字段槽位 |
| G2 必备字段 | `required` 三字段 `verified ≥ 90%`，其余 `officially_absent` 有证据 | 校名/地点/官方链接是展示底线 |
| G3 重要字段 | `important` 五字段 `verified ≥ 90%`（目标 95%），其余 `officially_absent` 有证据 | 核心内容字段；来源：计划 §12.5 的 90%–95% |
| G4 增强字段 | 登记进展并逐字段给出已交代率；建议 ≥80% 已交代（**建议值，待产品确认，不作硬门槛**） | 品牌视觉、QS、英文校训、简介 |

在 G0–G3 对某学科库全部满足前：该库不得在 UI/清单中标记为「审核通过/可用数据」，未核实字段按 §7 显示空态。门槛针对**单个学科库**评估，而不是用 9 库合计掩盖短板。

## 6. 当前落地状态（2026-12-27 快照）

- 已落地：`src/lib/universityFieldStatus.ts`（13 字段注册表 + 单字段声明校验 + 记录评估 + 汇总）、`schema/university-field-status.schema.json`、`src/types.ts` 的可选 `fieldStatus?: FieldStatusMap`、`scripts/audit-data-gaps.mjs` 接入三态汇总并生成 `docs/data-gap-checklist-20261225.{json,md}`。
- 已写入数据（P1）：9 库共 315 条记录的 `mottoEn` 声明，来自 [docs/evidence/university-english-motto-20261223.md](evidence/university-english-motto-20261223.md)（101 个历史项目 ID，81 所官方英文校训非空 → `verified`，20 所官方核查未见刊载 → `officially_absent`；折算到记录为 274 / 41，均附 `sourceUrl`、`checkedAt: 2026-12-23` 与 `note`）。只写声明，不改任何 `mottoEn` 值。
- 已写入数据（P2 首批，2026-12-25）：仅 `0808` 全库 35 条记录的 `strengths` 补齐并写入 `fieldStatus.strengths` 声明（`verified`，附逐校 `sourceUrl`、`checkedAt: 2026-12-25`、`note`）。逐校官方来源、原文摘录与「原文列举 / 平台名称概括」取词说明见 [docs/evidence/university-strengths-0808-20261225.md](evidence/university-strengths-0808-20261225.md) 与同目录同名 JSON；34 校 3 个标签、重庆大学官方仅 2 个明确方向（保留 2 个，不凑数）；本批属首批种子，不代表其余 `strengths` 缺口已补齐。
- 种子元信息：P1 时 9 库全部递增 `libRevision` 与 `version` 的 `rN`、`updatedAt = 2026-12-25`、`revision` 追加 P1 说明；P2 首批仅 `0808` 再递增（`libRevision` 5→6，`version` r6，追加 `【2026-12-25 优势方向核验】`），其余 8 库保持 P1 值——让已安装用户的用户库经 `migrateLibraryFromSeedIfNewer` 拿到新声明。
- P2 续批（2026-12-26）核验 [0839 全部 35 校](evidence/university-strengths-0839-20261226.md)，版本升至 r7。同日核验 [0816 全部 35 校](evidence/university-strengths-0816-20261226.md)，版本升至 r8。东华理工大学、山东建筑大学原有英文校训来源待复核。[1401 全部 35 校](evidence/university-strengths-1401-20261226.md)更新至 r5，东南大学简介仍待复核。
- 九库 315 条 strengths 均已核验，空值 0。2026-12-27 补齐 105 条空值，重新核对 70 条旧值，合计 175 校次、513 个标签。部分依据仅覆盖团队、导师或培养方案，每条证据的 note 标明来源范围。

| 学科 | 优势方向批次版本 | 校次 | 标签 | 来源 |
|---|---|---:|---:|---|
| 0811 控制科学与工程 | r5 | 35 | 102 | [逐校证据](evidence/university-strengths-0811-20261227.md) |
| 0802 机械工程 | r5 | 35 | 105 | [逐校证据](evidence/university-strengths-0802-20261227.md) |
| 0814 土木工程 | r6 | 35 | 103 | [逐校证据](evidence/university-strengths-0814-20261227.md) |
| 0810 信息与通信工程 | r6 | 35 | 99 | [逐校证据](evidence/university-strengths-0810-20261227.md) |
| 0812 计算机科学与技术 | r6 | 35 | 104 | [逐校证据](evidence/university-strengths-0812-20261227.md) |

- [校名与所在地证据](evidence/university-location-20261227.md)覆盖九库 315 条记录。教育部名单匹配 102 所学校，补齐 21 条空缺所在地。九库 315 条 links 已核验，覆盖 102 所学校、550 个链接条目及 175 个不同地址。直接请求 138 个地址返回 HTTP 200。其余入口按官网公开页面或院校公布的网址核对归属，逐项访问结果见[链接证据](evidence/university-links-20261227.json)。
- 当前覆盖率（审计脚本实测，exit 0，完整性问题 0）：

| 项目 | 数值 |
| --- | ---: |
| 字段槽位 | 4095（13 × 315） |
| verified | 1838 |
| officially_absent | 46 |
| unchecked | 2211 |
| 已交代率 | 1884 / 4095 ≈ 46.01% |

| 层级 | 槽位 | verified | officially_absent | unchecked |
| --- | ---: | ---: | ---: | ---: |
| 必备 | 945 | 945 | 0 | 0 |
| 重要 | 1575 | 620 | 4 | 951 |
| 增强 | 1575 | 273 | 42 | 1260 |

- **未达到 G1–G3**：九库 315 条中文校训已逐条复核。305 条有正式校训，4 条北京大学记录有校方无正式校训的说明，6 条大连理工大学记录保留待核实状态。两校分别展示有出处的校风、学风或校风。原始值虽大量存在（例如 `motto` 有值、`brand` 多数四色齐全），但值存在不等于已核实。当前原始值缺口（审计脚本实测，刷新自 P2 快照）：`unverifiedRecords 152 / emptyStrengths 0 / emptyLinks 0 / missingMotto 10 / missingEnName 0 / missingBrand 21 / incompleteBrand 182 / colorSourceEmpty 143 / colorUncalibrated 259 / missingDisciplineLevel 85 / missingRuankeRank 38 / missingQsRank 200`。0808 已补齐全部所在地，hrbust 官网已补录，部分学校缺官方品牌色值。
- 未做（后续批次，本次不声称完成）：UI 接入（设置页/院校卡展示三态、未核实只显示空态/建设中）、人工编辑字段时自动让对应声明失效、其余 9 个字段的逐校核查/声明写入、用户数据目录（`%APPDATA%\study-planner\data`）的同步。`colorSource` 作为独立增强字段覆盖的是「色值来源说明文字」，`colorCalibrated` 仍未并入。

## 7. 分批审核工作法（P2 起执行）

1. 每次只选一个学科库/一个字段批次（如某专业的 `motto` + `enName`），先列出槽位清单与现状值。
2. 逐校到官方来源核对；原始证据落盘（建议在 `docs/evidence/` 新建带日期的记录，含 id、来源 URL、访问日期、原文摘录/结论）。官方确无该项才写 `officially_absent`，官方有但本次没查到证据的保持 `unchecked`。
3. 写 `fieldStatus` 声明只改声明，不改字段值；如值本身也要补/改，先改值再写声明，且对应库 `libRevision` +1、`version` 的 `rN` +1、`updatedAt`、`revision` 同批更新。
4. 运行 `node scripts/audit-data-gaps.mjs`（会以当天实际日期生成报告；本文的 20261225 是本次快照日期）→ 要求 exit code 0、`integrityIssueCount = 0`，看 `byField` 的目标字段已交代率与 `byTier` 门槛。
5. 人工把值的编辑入口与声明失效打通之前，**不得**在 UI 里对用户已可编辑的字段写 `verified` 并当成永久结论；当前种子里的 `mottoEn` 声明不提供 UI 编辑入口。P2 接入编辑时：字段值变更（含用户覆盖/高校管理）必须删除该字段的声明或重置为 `unchecked`，直到重新核对。

## 8. 复现命令

```bash
node scripts/audit-data-gaps.mjs
npx vitest run tests/data/university-field-status.test.ts tests/data/university-identity.test.ts
npm run typecheck
```

- 旧快照 `docs/data-gap-checklist-20261221.{json,md}` 是 v5.10.0 历史记录，保留不动；以 `20261225` 为准。
- 本文日期为 Asia/Shanghai（2026-12-27）；审计 JSON 的 `generatedAt` 是 UTC ISO 时间戳。
