# tests/ 目录约定（按功能域组织 + 路径基准）

> 2026-12-12 两次改动合成现在的样子：
> 1. **分目录**：原先 56 个用例平铺在 `tests/` 根下，只能靠 `v2-`/`v3-`/`v4-28-`
>    这类版本前缀猜内容；现按「被测代码在哪一层」拆成 6 个目录。
> 2. **改文件名 + 收路径**：去掉文件名里的版本前缀、统一 kebab-case；
>    仓库根不再手数 `..` 层数，统一取 `tests/paths.ts` 的 `REPO_ROOT`。
>
> **自检基线（2026-12-12）**：全量应为 **94 个文件 / 2234 条用例**。跑完发现数字比这少、
> 但报表仍全绿，先别怀疑「用例被删了」——本机实测过一种更隐蔽的情形：`%TEMP%` 不可写时，
> vitest 写 SSR 缓存报 EPERM，某个 worker 的用例被静默丢弃，报表照样显示 passed
> （实测出现过 93 文件 / 2071 用例、93 / 2159 两次）。处置：把 TMP/TEMP 指到可写目录再跑，
> 例如 `TMP=<仓库>/.tmp TEMP=<仓库>/.tmp npx vitest run`，然后核对仍为 94 / 2234。

> 两次改动都**没有削弱任何断言**：用例数 2218 → 2234（只增不减），文件数 92 → 94。
> 唯一的行为性变化是两处「让问题可见」：夹具目录缺失由静默跳过改为抛错；
> 依赖本机用户库的那条用例由静默 `return` 改为显式 `skip`。

## 目录结构

```text
tests/
├── core/        纯逻辑与规则：规则引擎、调度、课表映射、周次/周范围、节假日、课程校验、哈希、名言库
├── data/        持久化与数据：store、收藏、院校库读写/增删/轮换、榜单同步、档位推导、库 revision
├── import/      导入链：docx/xlsx/pdf 解析、课表解析、OCR 网格、导入资源边界
├── ui/          渲染层：主题/品牌、徽标适配、课表 UI、右栏与专注卡、提醒卡、背景图、UI 偏好
├── desktop/     主进程与系统集成：挂件窗口、提醒退场、preload 白名单、沙箱、裁切工具桥、打包态
├── qa/          契约与卫生守卫：字节级断言、IPC 通道比对、隔离护栏、截图保真、目录与路径护栏
├── fixtures/    共享夹具（含 ranking/ 离线榜单样本）
├── helpers/     共享 helper（discipline-expectations）
├── paths.ts     路径基准：REPO_ROOT / TESTS_DIR / repoPath / testsPath
├── electron-stub.ts   vitest 的 electron 替身（vite.config.ts 别名指向这里）
└── test-root.ts       隔离根 setTestRoot()
```

| 域 | 用例数 | 职责 |
| --- | --- | --- |
| `core/` | 10 | 纯逻辑与规则：规则引擎、调度、课表映射、周次/周范围、节假日、课程校验、哈希、名言库 |
| `data/` | 18 | 持久化与数据：store、收藏、院校库读写/增删/轮换、榜单同步、档位推导、库 revision、数据来源台账 |
| `import/` | 5 | 导入链：docx/xlsx/pdf 解析、课表解析、OCR 网格、导入资源边界 |
| `ui/` | 14 | 渲染层：主题/品牌、徽标适配、课表 UI、右栏与专注卡、提醒卡、背景图、UI 偏好 |
| `desktop/` | 9 | 主进程与系统集成：挂件窗口、提醒退场、preload 白名单、沙箱、裁切工具桥、打包态 |
| `qa/` | 38 | 契约与卫生守卫（含本轮并入的 `cleanup-consistency` 与新增的目录/路径护栏） |

## 命名约定

- **业务域**（core/data/import/ui/desktop）：文件名只写「测什么」，kebab-case，不带版本号。
  版本/批次信息写在文件头注释里——文件名会漂移，注释里的历史动机才是可读的。
  例：`v4-28-themeimg-policy.test.ts` → `theme-image-policy.test.ts`。
- **qa/**：保留 `qa-v413-`、`qa-v4-phase2-` 这类批次编号。它们标识「第几轮 QA、哪个交付批次」，
  且被 README 与 `docs/phase2-*.md` 按名引用，属于取证编号而非版本噪声。
- 一条铁律：**一个功能只有一处落点**。同一功能的新用例加到既有文件里，不要因为「版本不同」另开一份。

## 路径约定（本轮新增，写用例前先看这四条）

```ts
import { REPO_ROOT, TESTS_DIR, repoPath, testsPath } from '../paths'

repoPath('src', 'types.ts')          // 仓库根起：读 src/ electron/ public/ package.json
testsPath('fixtures', 'x.json')      // tests/ 起：读夹具、helpers、electron-stub
path.join(REPO_ROOT, 'src', 'App.tsx')
```

1. 需要仓库根 → `REPO_ROOT`；需要 `tests/` 本身 → `TESTS_DIR`；**不要写 `path.resolve(here, '..', '..')`**。
2. 用例自己所在目录用 `import.meta.dirname`（这才是「本文件目录」的正解）。
3. 模块说明符：域目录与 `qa/` 都在二级，引被测代码写 `'../../src/...'`、`'../../electron/...'`；
   引共享设施写 `'../test-root'`、`'../electron-stub'`、`'../helpers/...'`、`'../paths'`。
4. 需要写盘 → 先 `setTestRoot('<全仓唯一短名>')`（`qa-test-isolation` 会扫描断言无重复）。

> 为什么把这两条写进护栏：分目录那天实测 6 个文件因手写层数少一级而 ENOENT；
> 另有 1 个文件把夹具目录指到了不存在的 `tests/import/fixtures`，而用例里有
> `if (!existsSync) return` 兜底 —— 六个冒烟用例静默全跳过、测试仍全绿。
> 现在 `tests/qa/qa-test-file-layout.test.ts` 会拒绝「手数 .. 层数」与「版本前缀文件名」。

## 旧路径怎么找（历史文档不改）

`docs/phase2-*.md`、`docs/system_design.md` 等阶段性设计文档保留**当时的路径**不改——
它们是取证记录，改路径等于篡改历史；引用行号也只对旧版本成立，请按内容搜索。
换算规则：`tests/<旧名>.test.ts` → 查下表得到新文件名，再补 `tests/<域>/` 前缀。

#### core/

| 旧文件名（省略 .test.ts） | 现文件名 |
| --- | --- |
| `ruleEngine` | `rule-engine` |
| `scheduler` | `scheduler` |
| `v4-19-scheduler-boundary` | `scheduler-boundary` |
| `courseSchedule` | `course-schedule` |
| `v3-termWeek` | `term-week` |
| `v3-weekRange` | `week-range` |
| `v4-holiday` | `holiday` |
| `v4-28-course-validation` | `course-validation` |
| `v3-hash` | `hash` |
| `v2-quotes` | `quotes` |

#### data/

| 旧文件名（省略 .test.ts） | 现文件名 |
| --- | --- |
| `v3-store` | `store` |
| `v2-favorites` | `favorites` |
| `v3-university-service` | `university-service` |
| `v4-university-add` | `university-add` |
| `v4-university-id` | `university-id` |
| `v4-university-manage` | `university-manage` |
| `v4-cross-tool-university` | `cross-tool-university` |
| `v4-tier-derive` | `tier-derive` |
| `v4-discipline` | `discipline` |
| `v4-library-revision` | `library-revision` |
| `v4-rotation-gate` | `rotation-gate` |
| `ranking-sync` | `ranking-sync` |
| `ranking-sync-main` | `ranking-sync-main` |
| `ranking-sync-schema` | `ranking-sync-schema` |
| `v4-19-ranking-overlay` | `ranking-overlay` |
| `v4-19-ranking-packaged` | `ranking-packaged` |
| `v3-2-fixes` | `pin-switch-and-period-times` |

#### import/

| 旧文件名（省略 .test.ts） | 现文件名 |
| --- | --- |
| `courseTableParser` | `course-table-parser` |
| `parserFixtures` | `parser-fixtures` |
| `import-limits` | `import-limits` |
| `ocr-grid-rebuild` | `ocr-grid-rebuild` |
| `v2-imageParser` | `image-parser` |

#### ui/

| 旧文件名（省略 .test.ts） | 现文件名 |
| --- | --- |
| `v2-theme` | `theme` |
| `v3-brand` | `brand` |
| `v3-brand-override` | `brand-override` |
| `v3-badges` | `badges` |
| `v3-2-emblem-fit` | `emblem-fit` |
| `v3-2-timetable` | `timetable` |
| `v3-t05-timetable-zoom` | `timetable-zoom` |
| `v3-ui-prefs-inject` | `ui-prefs` |
| `v4-14-reminder-card` | `reminder-card` |
| `v4-16-focus-card` | `focus-card` |
| `v4-17-right-rail` | `right-rail` |
| `v4-25-motto-reskin` | `motto` |
| `v3-multi-background` | `multi-background` |
| `v3-multi-background-e2e` | `multi-background-e2e` |

#### desktop/

| 旧文件名（省略 .test.ts） | 现文件名 |
| --- | --- |
| `v4-widget` | `widget` |
| `v4-29-widget-collapsed-write` | `widget-collapsed-write` |
| `v4-30-reminder-expiry` | `reminder-expiry` |
| `v4-31-sandbox` | `sandbox` |
| `v4-28-preload-guard` | `preload-guard` |
| `v4-cropper-bridge` | `cropper-bridge` |
| `p2-1-modules` | `main-process-services` |
| `v4-27-donate` | `donate` |
| `v4-28-themeimg-policy` | `theme-image-policy` |

`tests/fixtures/**`、`tests/helpers/**`、`tests/electron-stub.ts`、`tests/test-root.ts` 位置不变。
