# tests/ 目录约定（按功能域组织）

> 2026-12-12 起，测试**按功能域分目录**。此前 56 个用例全部平铺在 `tests/` 根下，
> 只能靠 `v2-` / `v3-` / `v4-28-` 这类**版本前缀**猜内容：想知道「哪些用例属于院校库」
> 得逐个打开文件，新增用例也没有明确落点。

## 目录结构

```text
tests/
├── core/        纯逻辑与规则：规则引擎、调度、课表映射、周次/周范围、节假日、课程校验、哈希、名言库
├── data/        持久化与数据：store、收藏、院校库读写/增删/轮换、榜单同步、档位推导、库 revision
├── import/      导入链：docx/xlsx/pdf 解析、课表解析、OCR 网格、导入资源边界
├── ui/          渲染层：主题/品牌、徽标适配、课表 UI、右栏与专注卡、提醒卡、背景图、UI 偏好
├── desktop/     主进程与系统集成：挂件窗口、提醒退场、preload 白名单、沙箱、裁切工具桥、打包态
├── qa/          契约与卫生守卫（字节级断言、IPC 通道比对、隔离护栏、致敬截图保真）
├── fixtures/    共享夹具（含 ranking/ 离线榜单样本）
├── helpers/     共享 helper（如 discipline-expectations）
├── electron-stub.ts   vitest 的 electron 替身（vite.config.ts 别名指向这里）
└── test-root.ts       隔离根 setTestRoot()（所有落盘用例必须用它，禁止 /tmp 字面量）
```

各域用例清单（文件名保持原样，便于 `git log --follow` 追溯历史）：

| 域 | 数量 | 用例文件（省略 `.test.ts`） |
| --- | --- | --- |
| core | 10 | `ruleEngine`、`scheduler`、`v4-19-scheduler-boundary`、`courseSchedule`、`v3-termWeek`、`v3-weekRange`、`v4-holiday`、`v4-28-course-validation`、`v3-hash`、`v2-quotes` |
| data | 17 | `v3-store`、`v2-favorites`、`v3-university-service`、`v4-university-add`、`v4-university-id`、`v4-university-manage`、`v4-cross-tool-university`、`v4-tier-derive`、`v4-discipline`、`v4-library-revision`、`v4-rotation-gate`、`ranking-sync`、`ranking-sync-main`、`ranking-sync-schema`、`v4-19-ranking-overlay`、`v4-19-ranking-packaged`、`v3-2-fixes` |
| import | 5 | `courseTableParser`、`parserFixtures`、`import-limits`、`ocr-grid-rebuild`、`v2-imageParser` |
| ui | 14 | `v2-theme`、`v3-brand`、`v3-brand-override`、`v3-badges`、`v3-2-emblem-fit`、`v3-2-timetable`、`v3-t05-timetable-zoom`、`v3-ui-prefs-inject`、`v4-14-reminder-card`、`v4-16-focus-card`、`v4-17-right-rail`、`v4-25-motto-reskin`、`v3-multi-background`、`v3-multi-background-e2e` |
| desktop | 9 | `v4-widget`、`v4-29-widget-collapsed-write`、`v4-30-reminder-expiry`、`v4-31-sandbox`、`v4-28-preload-guard`、`v4-cropper-bridge`、`p2-1-modules`、`v4-27-donate`、`v4-28-themeimg-policy` |
| qa | 1（本轮并入） | `v4-28-cleanup-consistency` |

合计 56 个用例文件从 `tests/` 根迁入子目录；文件数与用例数**不变**（迁移前后同为
92 个测试文件 / 2218 条用例，全绿）。

## 写新用例时的三条硬规则

1. **落域**：先按「被测代码在哪一层」选目录，而不是按「哪个版本引入」。同一功能的新旧用例应放在同一域。
   `tests/qa/qa-test-file-layout.test.ts` 会拒绝把 `*.test.ts` 直接放在 `tests/` 根下，也会拒绝未登记的域目录。
2. **路径深度**：域目录比 `tests/` 深一层，所以
   - 引被测代码：`'../../src/...'`、`'../../electron/...'`
   - 引共享设施：`'../test-root'`、`'../electron-stub'`、`'../helpers/...'`、`'../fixtures/...'`
   - 拼仓库根：`path.resolve(here, '..', '..')`
   ⚠️ 这类「数 `..` 的层数」正是本次迁移中最容易改错的地方——迁移中 6 个文件因此 ENOENT。
   凡是读源码/夹具的用例，路径写错会**立刻报错**（不会静默跳过），但请优先用下面这句现成写法。
3. **落盘隔离**：需要写盘的用例必须先 `setTestRoot('<唯一短名>')`，短名在全仓唯一
   （`tests/qa/qa-test-isolation.test.ts` 会扫描全部用例并断言无重复）。

## 历史路径对照（旧文档里的路径怎么找）

重构前所有用例都在 `tests/<name>.test.ts`，现在按上表加了域前缀。`docs/phase2-*.md`、
`docs/system_design.md` 等**阶段性设计文档保留原始路径不改**——它们是当时的取证记录，
改路径等于篡改历史。需要跳转时按下表换算：

| 旧路径（示例） | 现路径 |
| --- | --- |
| `tests/v4-tier-derive.test.ts` | `tests/data/v4-tier-derive.test.ts` |
| `tests/ranking-sync.test.ts` | `tests/data/ranking-sync.test.ts` |
| `tests/v4-19-ranking-overlay.test.ts` | `tests/data/v4-19-ranking-overlay.test.ts` |
| `tests/v4-28-cleanup-consistency.test.ts` | `tests/qa/v4-28-cleanup-consistency.test.ts` |
| `tests/fixtures/**`、`tests/helpers/**`、`tests/electron-stub.ts`、`tests/test-root.ts` | **不变** |

行号引用（如 `tests/ranking-sync.test.ts:566`）只对旧版本成立，请以内容为准搜索。
