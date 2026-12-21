# 数据来源与更新台账

本文件回答一个问题：**应用里看到的数据是哪来的、什么时候采的、能不能再分发。**
代码无法替你判断授权，但至少应当让每一份数据都能追溯到具体文件、具体字段。

## 一、总表

| 数据文件 | 内容 | 版本字段 | 更新日期字段 | 来源记录位置 | 更新方式 |
| --- | --- | --- | --- | --- | --- |
| `public/disciplines.json` | 56 个理工科一级学科的完整目录（代码、名称、门类、收录口径 `rankingPolicy`、UI 文案）；其中 9 个专业已有院校库与排名证据 | `version`（如 `2026.12-r1`） | `updatedAt` | 顶层 `source`：2022 年教育部研究生教育学科专业目录 + 既有院校库来源 | 手工维护；新增条目先建真实空态，不造数据 |
| `public/universities-<code>.json` | 各专业的院校库（档位、校名、画像、前沿方向、轮播规则） | `version` / `libRevision` / `revision` | `updatedAt` | 顶层 `source`，逐数据集分 `discipline` / `qs` / `ruanke` 等键 | 手工维护 + 设置页导入 JSON |
| `public/university-photos.json` | 院校背景图与校徽的**取图参考**（20 所院校：20 条背景 + 20 条校徽，共 40 条） | — | — | 逐条 `sources[]`，每条含 `url` / `attribution` / `license` | 手工维护 |

> **关于院校图片**（2026-12-12 实测核对，纠正本文件早期表述）：仓库内**不含**任何院校图片，
> `public/` 下只有 `icon.png` 与 `src/assets/donate-qr.jpg`。院校图片由用户放在
> `userData/uni-images/`（命名约定 `<universityId>-photo[-N].<ext>` / `<universityId>-emblem.<ext>`），
> 主进程 `electron/universityImage.ts` 只读本地、**绝不联网**。
> 因此 `university-photos.json` 是「去哪找图」的索引，不是随包分发的素材；
> 40 条记录（20 校 × 背景/校徽）均带 `attribution` 与 `license`，覆盖率 100%。
| `public/discipline-rankings.json` | 软科三榜排名证据库（院校库「国内排名」口径的唯一依据） | `schemaVersion` + `version`（如 `2026.10-r3`） | `updatedAt` | 顶层 `sources`（`gras2026` / `bcmr2026` / `bcsr2025`，含 `url`、`publishedAt`、`usage`；同步后追加 `lastFetchedAt`） | 手工维护 + 设置页「同步院校数据」（联网） |
| `src/data/frontier-updates/*.json` | 近期前沿动态批次（人工整理条目 + arXiv / OpenAlex / Crossref / PubMed / Semantic Scholar / IEEE Xplore 自动元数据条目） | `schemaVersion`（1）+ `edition` + `generatedAt` | `edition` / 各条 `publishedAt` | 逐条 `sourceName` / `sourceUrl` / `licenseNote` / `summaryKind`；自动条目来源对应公开 API | 人工维护；GitHub Actions 每日任务用 `npm run update:frontier-daily` 多源滚动入库 |
| `public/frontier-feed.json` | 供在线更新分发的整包前沿快照（各专业方向 + 前沿动态） | `schemaVersion`（1）+ `generatedAt` + `updates.edition` | `generatedAt` / `updates.edition` | 由 `src/data/frontier-updates/*.json` 与 `fieldDirections.ts` 生成；原始来源与日期见各条目与其维护文件 | 每日任务/维护者运行 `npm run gen:frontier-feed` 发布；客户端自动同步并可自定义 HTTPS 数据源 |
| `public/holidays-cn.json` | 国家法定节假日 + 校历层调整 | `version` | `updatedAt` | 顶层 `source`（`national` / `school` / `legalBasis`，含 `url` 与原文引用） | 手工维护 |

数据文件里的 `updatedAt` 是**内容定稿日**，不是「应用采集日」。应用侧的「上次更新」取的是
`university-state.json` 的 `lastLibraryUpdatedAt`，只有真正点过同步/导入才会变。

## 二、软科榜单（手动联网同步）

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

## 二·补、前沿数据包与版本更新（自动联网）

- **默认前沿数据源**：`https://raw.githubusercontent.com/YoreEcho/study-planner/main/public/frontier-feed.json`，由随仓库的整理数据与 arXiv、OpenAlex、Crossref、PubMed、Semantic Scholar、IEEE Xplore 每日元数据生成，内容不包含用户数据。用户可在「设置 → 数据 → 在线更新」改成任意 HTTPS JSON 接口；接口返回内容必须通过 `src/lib/frontierFeed.ts` 的结构校验。
- **更新节奏**：默认开启自动更新，启动后检查一次，之后按 6 / 12 / 24 / 72 小时（默认 24 小时）检查。请求只使用 HTTPS，单次超时 20 秒、响应上限 4 MB。
- **本地路径**：偏好写入 `userData/data/online-prefs.json`；最近成功的在线数据包写入 `userData/data/frontier-feed-cache.json`，同步元数据写入 `userData/data/frontier-sync-meta.json`。同步失败时保留上次在线缓存；无缓存时继续使用随包内置前沿快照并提示降级。
- **应用更新**：自动检查 GitHub Release `latest`（仅正式版），发现较新版本后提示用户下载；仅选择 Windows x64 安装包资产，流式下载到 `userData/updates/` 并校验文件大小及（资产提供时的）SHA-256，下载后仍需用户在二次确认中同意才会安装和退出，不静默安装。
- **数据边界**：上述自动请求只获取公开的 GitHub Release/前沿 JSON 内容，不上传计划、课表、倒计时或其他本地数据，也没有统计埋点。除启动检查、定时检查外的其余联网能力（如软科同步、院校数据核对）仍需用户主动触发。

### 前沿动态每日自动入库

- **自动源**：GitHub Actions 工作流 `.github/workflows/frontier-daily.yml` 每日 UTC 21:23（Asia/Shanghai 次日 05:23）运行 `npm run update:frontier-daily`，从公开 arXiv Atom、OpenAlex Works、Crossref Works、PubMed E-utilities、Semantic Scholar Graph API 抓取 56 个学科的近期论文元数据；IEEE Xplore 在所有工学/交叉学科启用，但仅在配置 `IEEE_API_KEY` Secret 时实际请求，未配置则跳过。同一 DOI 跨来源只保留一条；仅收 14 天内、跨批保留 30 天；各专业/各来源有独立限额。
- **来源与许可**：自动入库只保存来源公开的元数据节选——标题、来源给出的原文摘要（OpenAlex 倒排索引重建 / Crossref JATS 去标签 / PubMed XML AbstractText / Semantic Scholar abstract / IEEE abstract，截取前 200 字符）、发布日期与外链；`summaryKind: "source"`、`contentType: "paper"`，各条 `sourceName`、`licenseNote` 随来源记录（元数据与原文摘要节选，原文版权归原作者）。不下载全文、不翻译、不扩写结论；链接只在用户点击后由系统浏览器打开。Semantic Scholar 可选 `SEMANTIC_SCHOLAR_API_KEY`（匿名限流时退避跳过），IEEE 需 `IEEE_API_KEY`；密钥只从环境变量读取，不写入配置/数据包/前端。
- **多源配置**：`config/frontier-daily-sources.json`（`version: 2`，六来源 `arxiv/openalex/crossref/pubmed/semantic/ieee`；`sources` 定义来源与超时、重试、间隔、每页条数、每专业限额；`disciplines.<code>.sources.<id>` 定义启用状态、检索式与标题关键词 `include` 过滤）。修改配置无需改脚本；所有 56 个学科启用 OpenAlex/Crossref/Semantic Scholar；arXiv 按学科适配启用（0712 科学技术史、0802 机械工程、0813 建筑学、0814 土木工程、0815 水利工程、0817 化学工程与技术、0818 地质资源与地质工程、0819 矿业工程、0820 石油与天然气工程、0821 纺织科学与工程、0822 轻工技术与工程、0823 交通运输工程、0824 船舶与海洋工程、0826 兵器科学与技术、0828 农业工程、0829 林业工程、0833 城乡规划学、0837 安全科学与工程、0838 公安技术关闭，其余启用）；PubMed 仅在 21 个生物医药/化学/环境/农林相关学科启用；IEEE Xplore 在 08 工学与 14 交叉学科启用、07 理学关闭。OpenAlex 使用主题/子领域 ID 查询，Crossref/PubMed/Semantic/IEEE 使用检索式 + 标题关键词过滤。
- **容错与回退**：单个来源/专业请求失败只记录跳过，其余来源继续；只有全部请求失败，或成功请求未产生任何合格条目时才非零退出且不写新批次。部分来源失败时会用其余来源继续选稿。入库脚本只在有新增条目时写新批次；随后生成器用客户端同款校验器校验并写 `public/frontier-feed.json`；完整测试/构建通过后才由工作流提交推送。客户端仍按上一节的缓存/内置回退。
- **人工条目**：整理的政策/会议等动态继续保留（如批次 `2026-11-26` 的人工条目），不会自动改写为论文；详见 [`docs/frontier-daily-automation.md`](frontier-daily-automation.md)。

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

## 六、院校画像官方核验（2026-12-21 第一、二轮）

- **范围**：仅补学校官网可直接核验的院校身份字段（官网链接、官网页面直接给出的英文名、学校简介/章程/文化页原文校训），不据此推断排名、学科评估、主色、优势方向、简介、前沿等其它字段。每条修改都写回对应院校 `notes`，逐校证据表见 [`data-verification-20261221.md`](data-verification-20261221.md) 与 [`data-verification-20261221-mottos.md`](data-verification-20261221-mottos.md)。
- **第一轮（链接/英文名/校训）**：2026-12-21 以 `curl --ssl-no-revoke` 实抓官网并记录 HTTP 状态与 `<title>`；为 41 条院校记录（27 所学校）补入学校官网 `links`，为 3 条记录补入官网首页标题直接显示的英文名（上海电力大学、青岛大学），为华北电力大学 3 条记录补入校训。哈尔滨理工大学超时、兰州理工大学 HTTP 412、海军工程大学与海军大连舰艇学院没有可核实公开官网，均保持空 `links`，不写占位链接。
- **第二轮（校训）**：从学校官网的学校简介、学校章程、大学文化或校训释义页面逐校核对原文，追加写入 23 所学校共 35 条记录的 `motto`。两轮合计为 24 所学校补入校训；东北电力大学、天津工业大学、青岛理工大学在本次抓取的官网页面中未找到可核实校训，继续保持 `motto: null`。
- **相应刷新**：`docs/evidence/phase2-baseline-hashes.json` 的 3 个受影响既有库（0808/0811/1401）已刷新 SHA-256/bytes 并写明原因，其余 4 个既有库字节未动；回归红线仍继续拦截之后任何未经说明的字节变化。
- **仍未补齐**：`public/universities-*.json` 现有 445 条记录中仍有 47 个专业没有院校库；已有记录仍存在 `missingMotto` 66、`missingEnName` 41、`emptyLinks` 4、缺失/未校准主色、软科/评估档位/QS 等缺口。完整统计与逐条清单见 [`data-gap-checklist-20261221.md`](data-gap-checklist-20261221.md)（由 `node scripts/audit-data-gaps.mjs` 重新生成）。这些是**未核实缺口**，不应当作完整数据或已交付成果。
