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
| `src/data/frontier-updates/*.json` | 近期前沿动态批次（人工整理条目 + arXiv 自动元数据条目） | `schemaVersion`（1）+ `edition` + `generatedAt` | `edition` / 各条 `publishedAt` | 逐条 `sourceName` / `sourceUrl` / `licenseNote` / `summaryKind`；自动条目来源 arXiv API | 人工维护；GitHub Actions 每日任务用 `npm run update:frontier-daily` 滚动入库 |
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

- **默认前沿数据源**：`https://raw.githubusercontent.com/YoreEcho/study-planner/main/public/frontier-feed.json`，由随仓库的整理数据与 arXiv 每日元数据生成，内容不包含用户数据。用户可在「设置 → 数据 → 在线更新」改成任意 HTTPS JSON 接口；接口返回内容必须通过 `src/lib/frontierFeed.ts` 的结构校验。
- **更新节奏**：默认开启自动更新，启动后检查一次，之后按 6 / 12 / 24 / 72 小时（默认 24 小时）检查。请求只使用 HTTPS，单次超时 20 秒、响应上限 4 MB。
- **本地路径**：偏好写入 `userData/data/online-prefs.json`；最近成功的在线数据包写入 `userData/data/frontier-feed-cache.json`，同步元数据写入 `userData/data/frontier-sync-meta.json`。同步失败时保留上次在线缓存；无缓存时继续使用随包内置前沿快照并提示降级。
- **应用更新**：自动检查 GitHub Release `latest`（仅正式版），发现较新版本后提示用户下载；仅选择 Windows x64 安装包资产，流式下载到 `userData/updates/` 并校验文件大小及（资产提供时的）SHA-256，下载后仍需用户在二次确认中同意才会安装和退出，不静默安装。
- **数据边界**：上述自动请求只获取公开的 GitHub Release/前沿 JSON 内容，不上传计划、课表、倒计时或其他本地数据，也没有统计埋点。除启动检查、定时检查外的其余联网能力（如软科同步、院校数据核对）仍需用户主动触发。

### 前沿动态每日自动入库

- **自动源**：GitHub Actions 工作流 `.github/workflows/frontier-daily.yml` 每日 UTC 21:23（Asia/Shanghai 次日 05:23）运行 `npm run update:frontier-daily`，从公开 arXiv Atom API 抓取 7 个启用专业的最新论文元数据（每专业最多 3 条，仅收 14 天内、跨批保留 30 天）。
- **来源与许可**：arXiv 是公开预印本平台，自动入库只保存元数据节选——标题、原文摘要前 200 字符、UTC 提交日期、arXiv 原文链接与分类；`summaryKind: "source"`、`contentType: "paper"`、`licenseNote: "arXiv 元数据节选，原文版权归原作者"`。不下载全文、不翻译、不扩写结论；链接只在用户点击后由系统浏览器打开。
- **查询配置**：`config/frontier-daily-sources.json`（每专业的检索式、超时、重试、请求间隔与上限）。当前启用 0810/0812/0839/0816/0808/0811/1401；0802 机械工程、0814 土木工程在 arXiv 上无可靠分类映射，保持 `enabled:false`，不输出噪声条目，待有可信来源后再启用。
- **发布顺序与回退**：入库脚本只在有新增条目时写新批次；随后生成器用客户端同款校验器校验并写 `public/frontier-feed.json`；完整测试/构建通过后才由工作流提交推送。抓取失败、空结果、校验失败或测试失败都不写/不推线上数据；客户端仍按上一节的缓存/内置回退。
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
