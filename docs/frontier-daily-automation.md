# 每日前沿动态自动更新

客户端只负责“取”数据，本仓库的定时任务负责“产”数据：

```
arXiv / OpenAlex / Crossref / PubMed / Semantic Scholar / IEEE Xplore
                    │ (每日 05:23 Asia/Shanghai，GitHub Actions)
                    ▼
      scripts/update-frontier-daily.mjs  ←  config/frontier-daily-sources.json (version 2)
                    │ 配置校验 → 多源抓取 → 标题过滤 → 按专业限额 → 跨源去重 → 滚动合并
                    │ 仅在有新增条目时写入
                    ▼
      src/data/frontier-updates/<edition>.json
                    │ npm run gen:frontier-feed
                    ▼
             public/frontier-feed.json
                    │ push 到 main
                    ▼
    客户端（启动/定时 HTTPS 拉取 + 校验 + 缓存/内置回退）
```

数据发布端与客户端更新策略互不耦合：定时任务失败时旧 feed 一字不动；客户端断网或校验失败时仍可离线使用。

## 一、数据内容边界

- **前沿方向**（`directions`）：仍是各专业院校库文件中人工整理的稳定主题；仓库里的方向数据更新后，每日任务在重新生成 feed 时会一并带上。
- **前沿动态**（`updates`）：每日任务自动入库的只有**真实论文元数据**——标题、原文摘要节选、发布日期、原文链接、来源标识与来源分类。`summaryKind: "source"`、`contentType: "paper"` 标明这是原文节选而非编辑翻译/结论；不下载全文、不翻译、不编造摘要。
  - arXiv：取 Atom 条目的标题、摘要、UTC 提交日期与 arXiv 链接。
  - OpenAlex：取 works 的标题、`abstract_inverted_index` 重建的原文摘要、发布日期与 DOI/落地页链接。
  - Crossref：取 works 的标题、`abstract`（去除 XML 标签）、发布日期与 DOI/落地页链接；Crossref 仅在标题命中关键词 `include` 后保留。
  - PubMed：先经 NCBI E-utilities `esearch` 取 PMID，再 `efetch` XML；解析标题、多个 AbstractText 拼接、优先 ArticleDate（否则 JournalIssue/PubDate 完整日期）、DOI 与摘要链接。
  - Semantic Scholar：Graph API `paper/search` 取 title、abstract、publicationDate、externalIds.DOI 与落地页；匿名请求遇到 429 时退避并跳过，可配置 `SEMANTIC_SCHOLAR_API_KEY`（`x-api-key` 头，仅从环境变量读取）。
  - IEEE Xplore：Metadata API `search/articles` 取 title、abstract、publication_date、doi 与文章链接；**仅在配置 `IEEE_API_KEY` 时请求**，未配置时脚本打印跳过原因并继续，不伪造条目、不计为失败。
  - 六个来源都只保留含标题、摘要（节选前 200 字符）和有效 HTTPS 链接的条目；自动条目记录 `sourceName` 与 `licenseNote`（原文版权归原作者）。
- 人工整理的条目（如政策/会议动态）继续保留在滚动窗口中，不会因自动源运行而删除；只有超过保留期（默认 30 天）才移出。

## 二、多源配置（`config/frontier-daily-sources.json`）

配置与代码分离，修改来源、检索式、配额或过滤词不需要改脚本；每次抓取前用 `validateFrontierSourcesConfig()` 校验配置，非法配置直接拒绝抓取。

| 字段 | 含义 |
| --- | --- |
| `version` | 固定为 `2`（v2 多源配置） |
| `userAgent` | 所有来源请求使用的 User-Agent 标识（公开 API 访问礼仪） |
| `maxAgeDays` | 只接收发布日期距批次日不超过该天数的论文，默认 14 天 |
| `retentionDays` | 批次滚动保留窗口，默认 30 天（须 ≥ `maxAgeDays`） |
| `sources.<id>.provider` | `arxiv` / `openalex` / `crossref` / `pubmed` / `semantic` / `ieee` 六选一 |
| `sources.<id>.endpoint` | 对应公开 API 的 HTTPS 地址（需符合 provider 默认域名约束） |
| `sources.<id>.sourceName` / `licenseNote` | 写入每条动态的来源名与许可说明（不填则使用 provider 默认值） |
| `sources.<id>.perDisciplineLimit` | 每个专业每天从该来源最多选入的论文数（1–20，且不大于 `pageSize`） |
| `request.timeoutMs` | 单次请求超时，默认 30000ms |
| `request.maxAttempts` | 单次抓取最多尝试次数 |
| `request.requestGapMs` | 同一来源相邻专业请求之间的间隔（arXiv 默认 3100ms，满足其 3 秒访问要求） |
| `request.pageSize` | 每个专业向来源请求的候选条数（arXiv/OpenAlex/Semantic 20，Crossref 80，PubMed 10，IEEE 25） |
| `request.maxResponseBytes` | 单响应字节上限（arXiv/OpenAlex/Crossref/PubMed/Semantic 8 MiB，IEEE 12 MiB） |
| `disciplines.<code>.sources.<id>.enabled` | 该专业是否启用该来源 |
| `...query` | 该来源在该专业的检索式：arXiv `search_query` 原子串、OpenAlex `filter`、Crossref `query.title`、PubMed `term`、Semantic Scholar `query`、IEEE Xplore `querytext` |
| `...include` | 标题本地关键词过滤（不区分大小写，命中任一即可）；Crossref 源要求非空数组，用于压掉模糊检索噪声；PubMed/Semantic/IEEE 亦通过 `include` 过滤标题 |
| `...note` | 可选维护说明 |

### 当前来源与专业映射（2026-12）

- 配置覆盖目录中全部 **56 个理工科一级学科**（07 理学 14、08 工学 38、交叉 1401/1404/1405/1406）。每个专业至少启用两条来源：**OpenAlex、Crossref、Semantic Scholar 全部启用**（每专业 OpenAlex/Semantic 上限 2 条、Crossref 上限 1 条）。
- **arXiv**：0712 科学技术史、0802 机械工程、0813 建筑学、0814 土木工程、0815 水利工程、0817 化学工程与技术、0818 地质资源与地质工程、0819 矿业工程、0820 石油与天然气工程、0821 纺织科学与工程、0822 轻工技术与工程、0823 交通运输工程、0824 船舶与海洋工程、0826 兵器科学与技术、0828 农业工程、0829 林业工程、0833 城乡规划学、0837 安全科学与工程、0838 公安技术关闭（`enabled:false` + `note`），其余专业启用；旧 9 专业中仅 0802/0814 关闭，保持历史口径。
- **PubMed**：在 21 个生物医药/化学/环境/农林相关学科启用（0702/0703/0706/0707/0710/0711/0713/0714/0805/0815/0817/0821/0828/0829/0830/0831/0832/0836/0837/1405/1406），上限 10 条候选、入 1 条；其余专业关闭并注明原因。
- **IEEE Xplore**：08 工学与 14 交叉学科全部启用（07 理学关闭），候选 25 条、入 1 条；需要 `IEEE_API_KEY`，未配置时自动跳过，不会产生虚假数据。
- 完整查询式、`include` 与 `note` 见配置原文；增删专业或来源只需编辑该 JSON，并运行 `npm run typecheck` / 相关测试验证。期刊/会议检索词与标题过滤只降低噪声，不能保证每条结果都属于该学科；卡片始终展示真实来源与外链，由用户判断。

## 三、入库规则与失败策略

- **配置校验前置**：版本、六种 provider、HTTPS 端点、请求参数范围、专业代码、所有启用来源的 `query` 非空以及 Crossref `include` 非空均先校验；任何错误拒绝抓取。
- **逐来源逐专业抓取**：按 `sources` 配置顺序（arxiv/openalex/crossref/pubmed/semantic/ieee）遍历来源，再按目录中的专业顺序遍历已启用项；同一来源的不同专业之间按 `requestGapMs` 等待。每个请求带超时、响应大小上限、重试与退避。PubMed 每个专业需 esearch + efetch 两个请求（同一来源间隔）；IEEE 无 `IEEE_API_KEY` 时整源跳过。
- **标题过滤**：所有来源在选稿前都会按专业 `include` 本地过滤标题（不区分大小写；未配置 `include` 时全部保留，Crossref 强制要求非空）。
- **只收近期**：拒绝发布日期晚于批次日、或距批次日超过 `maxAgeDays` 的论文。
- **按专业限额选最新**：每个来源在每个专业内按 `publishedAt` 倒序（同日保留 API 返回顺序），按 DOI（小写规范化）优先、无 DOI 时按规范化标题去重，取前 `perDisciplineLimit` 条。
- **跨来源/跨专业合并去重**：同一 DOI（或两条无 DOI 时的规范化标题）只保留一条，合并 `disciplineCodes` 并标记 `crossDiscipline`；元数据优先保留配置顺序靠前的来源，最终按 `publishedAt` 倒序、`id` 升序排序。
- **滚动批次**：上一批在 `retentionDays` 内的条目保留；人工条目不会自动改写成论文；同一 id 以本次元数据为准。
- **无可发布新内容**：若本次选中的条目全部已在旧批次中，不写新批次；脚本正常结束并保持旧批次/旧 feed 不变。
- **单源失败容错**：单个来源/专业请求失败（超时、非 2xx、响应过大、非法响应等）记录并跳过，其余请求继续；日志汇总失败数/成功数。Semantic Scholar 匿名 429 退避后仍失败则跳过，配置 key 可提高配额。
- **全部失败或无可用条目**：若成功请求数为 0（全部失败），或成功请求解析后没有任何在时效窗口内、可关联到专业的条目，脚本以非零退出码结束，且**不写入任何文件**。线上继续提供上一版 feed，客户端继续使用上次在线缓存或内置数据。
- **防倒退**：仓库已有比当前上海日期更新的批次文件时拒绝覆盖。
- **发布前校验**：新批次先经 `src/lib/frontierUpdates.ts` 校验（schema、标题、摘要长度、日期、外链、专业代码等）；生成器再用客户端同款 `validateFrontierFeed()` 校验整包，失败不写 public feed。
- **工作流门禁**：`gen:frontier-feed → verify:frontier → typecheck → npm test → npm run build` 全部通过后才提交，且只 `git add` 数据目录和 `public/frontier-feed.json`。任何一步失败都不会 push；GitHub Actions 会保留失败记录。

客户端侧的 6/12/24/72 小时更新频率、HTTPS 自定义接口、缓存/内置回退逻辑见 `electron/onlineUpdates.ts` 与 `docs/data-provenance.md`。

## 四、GitHub Actions 定时任务

`.github/workflows/frontier-daily.yml`：

- 定时 `23 21 * * *`（UTC）= **Asia/Shanghai 每日 05:23**；也支持手动 `workflow_dispatch`（例如发布后立即验证）。
- `permissions: contents: write`，用 `GITHUB_TOKEN` 提交；“无新内容/无变化”时跳过 commit/push。
- 使用 `windows-latest` 与 `npm ci`，与现有 CI 一致；定时提交只包含 `src/data/frontier-updates/**` 与 `public/frontier-feed.json`。
- 工作流从仓库 Secrets 读取 `SEMANTIC_SCHOLAR_API_KEY`（可选）和 `IEEE_API_KEY`（启用 IEEE 需要）；密钥只注入抓取步骤的环境变量，不写入配置、日志或 feed。未配置 IEEE key 时脚本正常跳过并继续发布其他来源。
- 由 `GITHUB_TOKEN` 推送的提交不会再次触发其他 on-push 工作流（GitHub 的设计），因此本工作流自身跑完整测试/构建作为发布门禁。

## 五、本地手动运行与验证

```powershell
# 试运行：真实抓取 + 打印将新增的论文，但不写任何文件
npm run update:frontier-daily -- --dry-run

# 正式写入批次 → 生成/校验公开 feed
npm run update:frontier-daily
npm run gen:frontier-feed
npm run verify:frontier
npm run typecheck
npm test
npm run build
```

- `FRONTIER_DAILY_CONFIG=<path>` 可指定另一份同结构配置；`--json` 可同时打印完整新批次。
- 相关离线测试：`tests/data/frontier-sources.test.ts`（配置校验、六源解析、PubMed 两段抓取/URL、Semantic/IEEE 解析与过滤、URL 构造、跨源去重/限额/排序）与 `tests/data/frontier-daily-updates.test.ts`（日期、滚动合并、配置断言）。
- 一次完整运行会按 56 个学科逐一请求来源，实际请求数取决于启用的 arXiv/PubMed/IEEE 组合以及 PubMed 的两段请求数；Semantic 匿名限流、API key 配额与 IEEE key 是否配置都会影响耗时与结果，通常需要数分钟，工作流超时预算为 45 分钟。

## 六、已知边界与后续

- arXiv 是预印本平台；OpenAlex / Crossref 的学科自动分类与模糊检索、PubMed / Semantic Scholar / IEEE 的检索式也可能带入边缘论文（例如机械/土木的 Crossref 标题命中里仍可能出现“structural analysis”类泛化词组）。客户端展示真实来源与原文链接，摘要不翻译不扩写；若需更严格的领域筛选，可直接收紧配置中的 `query` 与 `include`（无需改代码）。
- 每日任务更新的是公开 feed；**已安装的旧版客户端**若其内置在线同步逻辑不同，仍按其自身行为处理；新版本客户端固定从同一 HTTPS 地址拉取，无需重新安装即可收到新批次。
- GitHub Actions 定时任务在仓库默认分支上运行；若 fork/改默认分支，请同步修改工作流里 `git push origin HEAD:main` 与 `docs` 中默认源地址。
