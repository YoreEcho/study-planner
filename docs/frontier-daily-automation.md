# 每日前沿动态自动更新

客户端只负责“取”数据，本仓库的定时任务负责“产”数据：

```
arXiv Atom API ──(每日 05:23 Asia/Shanghai)──▶ scripts/update-frontier-daily.mjs
                                                     │ 只在有新条目时写入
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
- **前沿动态**（`updates`）：每日任务自动入库的只有**真实论文元数据**——标题、原文摘要节选、提交日期、arXiv 原文链接、arXiv 标识与分类。`summaryKind: "source"`、`contentType: "paper"` 标明这是原文节选而非编辑翻译/结论，不抓取全文、不编造摘要。
- 人工整理的条目（如政策/会议动态）继续保留在滚动窗口中，不会因自动源运行而删除；只有超过保留期（默认 30 天）才移出。

## 二、数据源配置（`config/frontier-daily-sources.json`）

配置与代码分离，修改检索式不需要改脚本；每项都有静态测试校验。

| 字段 | 含义 |
| --- | --- |
| `provider` / `endpoint` | 当前为公开 arXiv Atom API（HTTPS） |
| `userAgent` | 请求标识（arXiv 访问礼仪要求） |
| `request.timeoutMs` | 单次请求超时，默认 30000ms |
| `request.maxAttempts` | 单次抓取最多尝试次数，默认 3 |
| `request.requestGapMs` | 每次请求之间的间隔，默认 3100ms（满足 arXiv 的 3 秒要求） |
| `request.pageSize` | 每个专业检索返回条数，默认 20（实际入选仍受 `perDisciplineLimit` 限制） |
| `request.maxResponseBytes` | 单响应字节上限，默认 5 MiB |
| `perDisciplineLimit` | 每个专业每天最多选入的论文数，默认 3 |
| `maxAgeDays` | 只接收发布日期距批次日不超过该天数的论文，默认 14 天 |
| `retentionDays` | 批次滚动保留窗口，默认 30 天（须 ≥ `maxAgeDays`） |
| `disciplines.<code>` | 各专业：`enabled`、arXiv `search_query`、可选 `note` |

当前自动映射的专业与检索式：

| 专业 | 检索式 | 说明 |
| --- | --- | --- |
| 0810 信息与通信工程 | `cat:cs.NI OR cat:eess.SP OR cat:eess.AS` | 网络、信号处理、音频/语音 |
| 0812 计算机科学与技术 | `cat:cs.AI OR cat:cs.LG OR cat:cs.CL OR cat:cs.CV OR cat:cs.SE OR cat:cs.DS` | AI/ML/NLP/CV/软件/数据 |
| 0839 网络空间安全 | `cat:cs.CR` | 密码学与安全 |
| 0816 测绘科学与技术 | `(cat:cs.CV OR cat:cs.RO OR cat:eess.IV OR cat:physics.geo-ph) AND (remote sensing/photogrammetry/geodesy/point cloud/GNSS/LiDAR...)` | 遥感、定位、点云 |
| 0808 电气工程 | `cat:eess.SY AND (power system/power grid/smart grid/microgrid/inverter/power electronics/energy storage)` | 电力系统、电力电子、储能 |
| 0811 控制科学与工程 | `cat:cs.RO OR cat:eess.SY` | 机器人、控制系统 |
| 1401 集成电路科学与工程 | `cat:cs.AR OR cat:cs.ET` | 计算机体系结构、硬件与新兴器件 |

**刻意未启用**：0802 机械工程、0814 土木工程。实测 arXiv 中机械类文章以机器人/流体为主、土木没有聚焦分类，宽泛关键词会命中大量控制/量子/无关论文；配置中以 `enabled: false` 和 `note` 说明。在这两个专业配置出可信的来源之前，它们的动态继续沿用仓库中已有的人工条目，不为了“看起来每天都有”而混入噪声。要启用时，给这两个专业填入经过抽检的查询并设为 `true`，测试和定时任务会自动纳入。

## 三、入库规则与失败策略

- **每个专业独立选最新 N 条**：保持 arXiv `sortBy=submittedDate` 返回顺序（同一天不能按 id 重排，否则会选到当天更早的论文），每个专业取前 3 条合入；同一论文若在多专业查询中出现，只保留一条并合并 `disciplineCodes`/`crossDiscipline`。
- **只收近期**：拒绝发布日期晚于批次日、或距批次日超过 `maxAgeDays` 的论文。
- **滚动批次**：上一批在 `retentionDays` 内的条目保留；人工条目不会自动改写成论文；同一 id 以本次元数据为准。
- **无可发布新内容**：若本次抓到的论文全部已在旧批次中，不写新批次；随后生成器用旧批次自己的 `generatedAt` 重建 feed，输出字节相同，因此不会产生“空提交”。
- **网络/解析/校验失败**：超时、非 HTTP 2xx、响应过大、非法 Atom、单条无效被跳过；任一专业请求在重试后仍失败、或全部专业都无合格条目，脚本以非零退出码结束，**不写入任何文件**。线上继续提供上一版 feed，客户端继续使用上次在线缓存或内置数据。
- **防倒退**：仓库已有比当前上海日期更新的批次文件时拒绝覆盖。
- **发布前校验**：新批次先经 `src/lib/frontierUpdates.ts` 校验；生成器再用客户端同款 `validateFrontierFeed()` 校验整包，失败不写 public feed。
- **工作流门禁**：`gen:frontier-feed → verify:frontier → typecheck → npm test → npm run build` 全部通过后才提交，且只 `git add` 数据目录和 `public/frontier-feed.json`。任何一步失败都不会 push；GitHub Actions 会保留失败记录。

客户端侧的 6/12/24/72 小时更新频率、HTTPS 自定义接口、缓存/内置回退逻辑见 `electron/onlineUpdates.ts` 与 `docs/data-provenance.md`；本次不改变客户端交互，只让上游源每天产出。

## 四、 GitHub Actions 定时任务

`.github/workflows/frontier-daily.yml`：

- 定时 `23 21 * * *`（UTC）= **Asia/Shanghai 每日 05:23**；也支持手动 `workflow_dispatch`（例如发布后立即验证）。
- `permissions: contents: write`，用 `GITHUB_TOKEN` 提交；“无新内容/无变化”时跳过 commit/push。
- 使用 `windows-latest` 与 `npm ci`，与现有 CI 一致；定时提交只包含 `src/data/frontier-updates/**` 与 `public/frontier-feed.json`。
- 由 `GITHUB_TOKEN` 推送的提交不会再次触发其他 on-push 工作流（GitHub 的设计），因此本工作流自身跑完整测试/构建作为发布门禁。

## 五、本地手动运行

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
- 网络正常时一次完整运行约 25–30 秒（7 个专业查询 × 3.1 秒间隔）。

## 六、已知边界与后续

- arXiv 是预印本平台，不代表经同行评审的最终结论；部分分类边界较宽（如 1401 的 `cs.AR/cs.ET` 会混入通信/量子类交叉论文），客户端展示真实来源与原文链接，摘要不翻译不扩写。若需更严格的领域筛选，可直接改配置中的查询（无需改代码），或后续接入更专业的来源。
- 每日任务更新的是公开 feed；**已安装的旧版客户端**若其内置在线同步逻辑不同，仍按其自身行为处理；新版本客户端固定从同一 HTTPS 地址拉取，无需重新安装即可收到新批次。
- GitHub Actions 定时任务在仓库默认分支上运行；若 fork/改默认分支，请同步修改工作流里 `git push origin HEAD:main` 与 `docs` 中默认源地址。
