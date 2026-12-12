# 数据来源与更新台账

本文件回答一个问题：**应用里看到的数据是哪来的、什么时候采的、能不能再分发。**
代码无法替你判断授权，但至少应当让每一份数据都能追溯到具体文件、具体字段。

## 一、总表

| 数据文件 | 内容 | 版本字段 | 更新日期字段 | 来源记录位置 | 更新方式 |
| --- | --- | --- | --- | --- | --- |
| `public/disciplines.json` | 9 个专业的目录（代码、名称、收录口径 `rankingPolicy`、UI 文案） | `version`（如 `2026.11-r4`） | `updatedAt` | 顶层 `source`（见下方说明） | 手工维护 |
| `public/universities-<code>.json` | 各专业的院校库（档位、校名、画像、前沿方向、轮播规则） | `version` / `libRevision` / `revision` | `updatedAt` | 顶层 `source`，逐数据集分 `discipline` / `qs` / `ruanke` 等键 | 手工维护 + 设置页导入 JSON |
| `public/university-photos.json` | 院校背景图与校徽的**取图参考**（20 所院校：20 条背景 + 20 条校徽，共 40 条） | — | — | 逐条 `sources[]`，每条含 `url` / `attribution` / `license` | 手工维护 |

> **关于院校图片**（2026-12-12 实测核对，纠正本文件早期表述）：仓库内**不含**任何院校图片，
> `public/` 下只有 `icon.png` 与 `src/assets/donate-qr.jpg`。院校图片由用户放在
> `userData/uni-images/`（命名约定 `<universityId>-photo[-N].<ext>` / `<universityId>-emblem.<ext>`），
> 主进程 `electron/universityImage.ts` 只读本地、**绝不联网**。
> 因此 `university-photos.json` 是「去哪找图」的索引，不是随包分发的素材；
> 40 条记录（20 校 × 背景/校徽）均带 `attribution` 与 `license`，覆盖率 100%。
| `public/discipline-rankings.json` | 软科三榜排名证据库（院校库「国内排名」口径的唯一依据） | `schemaVersion` + `version`（如 `2026.10-r3`） | `updatedAt` | 顶层 `sources`（`gras2026` / `bcmr2026` / `bcsr2025`，含 `url`、`publishedAt`、`usage`；同步后追加 `lastFetchedAt`） | 手工维护 + 设置页「同步院校数据」（联网） |
| `public/holidays-cn.json` | 国家法定节假日 + 校历层调整 | `version` | `updatedAt` | 顶层 `source`（`national` / `school` / `legalBasis`，含 `url` 与原文引用） | 手工维护 |

数据文件里的 `updatedAt` 是**内容定稿日**，不是「应用采集日」。应用侧的「上次更新」取的是
`university-state.json` 的 `lastLibraryUpdatedAt`，只有真正点过同步/导入才会变。

## 二、软科榜单（唯一联网数据）

- **来源**：上海软科（`www.shanghairanking.cn`），三个榜：
  - GRAS 2026 世界一流学科排名
  - BCMR 2026 中国大学专业排名
  - BCSR 2025 中国最好学科排名（2026 版截至本仓库最后核对日仍未发布，见数据文件 `sources.bcsr2025.staleness`）
- **采集方式**：主进程 `net.fetch`，域名/协议/端口白名单 + 禁重定向 + 单请求 20s 超时 + 总闸 120s。
- **写入位置**：只写 `userData/data/discipline-rankings.json`（覆盖层）；随包种子 `public/discipline-rankings.json` 只读。
- **失败策略**：任何一步失败 → 原文件一字节不动 + 返回可读错误；名单有变动时默认拒绝写入，需用户在 UI 上看过 diff 后显式确认。
- **版本守护**：读取时校验 `schemaVersion`，高于当前应用支持的版本直接拒绝并提示升级应用（避免新格式被旧代码误解析后静默写坏）。
- **再分发风险**：软科榜单版权归上海软科所有。以学习/研究目的随仓库分发本文件属于引用行为；
  **若要商业使用或大规模再分发，请先自行取得授权。** 本仓库不对该授权做任何承诺。

## 三、院校与学科评估数据

- 学科评估档位：教育部学位与研究生教育发展中心**第四轮**学科评估（2017 年公布）公开结果。
  第五轮结果未向社会公布，因此表内不存在第五轮数据，也未做任何推断。
- 国际排名：QS 世界大学排名（表中注明版次与公布日期，如 2027 版 / 2026-06-18）。
- 软科中国大学排名：见各院校库 `source.ruanke` 键。
- 校名、院系、简介等画像字段：取自学校官网公开页面，逐条记录在 `source` 或 `fieldNotes` 中。
- **再分发风险**：QS 等第三方排名的商用授权限制严格，公开仓库仅作个人学习与研究用途引用。

## 四、节假日

- 国家层面：国务院办公厅当年放假安排通知（记录 `url` 与 `publishedAt`）。
- 校级层面：北京交通大学校内通知（记录 `url`、`retrievedAt` 与**原文引用**，避免转述失真）。
- 法规层面：《全国年节及纪念日放假办法》（2024-11-10 国务院令第 793 号修订）。
- 应用内的用户覆盖（`holiday:setOverride`）写在 `userData`，不修改种子文件。

## 五、已知缺口（需维护者补录）

以下条目是**如实标注的缺口**，不是「已解决」。补录时必须填可核实的官方链接，
不允许用「看起来对的网址」占位。

| 项 | 现状 | 影响 |
| --- | --- | --- |
| 榜单 `sources.*.collectedAt` | 字段已建但值为 `null`（历史上未逐条登记采集日）。**本机联网核对成功后**会写 `lastFetchedAt`（见 `stampSyncMetadata`）与 `sync.lastRunAt` | 只装了随包种子的用户看到的是「榜单发布日 + 文件定稿日」，不是采集日 |
| 各院校库 `source` 的授权字段 | 有 `publisher` / `url` / `publishedAt`，无 `license` | 再分发前仍需人工判断（QS 等第三方排名限制较严）。**这一项无法自动补齐**：第三方排名的再分发许可需逐家谈判，不做臆断填写 |
| 背景图与校徽的 `license` 语义 | 字段已 100% 填写，但值为「校方官网」——这是**出处标注**，不是法律意义上的许可 | 若日后改为随包分发这些图片，需逐张取得授权；当前不随包，故不构成分发风险 |

> 已落地的部分：
> - `public/discipline-rankings.json` 的三个 `sources` 条目均已有
>   `url` / `publishedAt` / `usage`（使用限制声明）/ `collectedAt`（当前为 `null`）；
>   数据文件还带 `schemaVersion`，高于应用支持版本时会被直接拒绝读取。
> - `public/disciplines.json` 的 `source.url` 已补录并实测打开核验（2026-12-12）：
>   指向学位〔2022〕15 号附件 1《研究生教育学科专业目录（2022 年）》PDF 正文，
>   `urlStatus` 已由 `unverified` 改为 `verified`，并记录 `urlCheckedAt` 与核验口径。
> - `public/university-photos.json` 的 40 条素材记录均含 `attribution` + `license`；
>   院校图片本身不随仓库分发（见第一节说明）。
>
> 上述三条由 `tests/data/data-provenance.test.ts` 机器校验，防止文档写了、数据却漂移。

