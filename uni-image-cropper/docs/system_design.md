# 院校图片裁切工具 系统设计（现行）

> 适用范围：`uni-image-cropper` 当前代码。
> 早期版本的**本地 AI 抠图**（`@imgly/background-removal` + `onnxruntime-web`）已于 2026-10-02
> **整体下线并从磁盘删除**，原因与删除清单见 §7。当前工具是**纯手动裁切 + 上传**，零网络、零第三方依赖。

## 1. 目标与边界

| 项 | 结论 |
| --- | --- |
| 能力 | 手动裁切院校**校徽**（1:1，显示为圆形）/ **背景**（4.4:1），预览、导出、保存、删除 |
| 主作物面积 Dor | 复用主应用「学习计划助手」自带的 Electron 33（`study-planner/node_modules/electron/dist/electron.exe`） |
| 第三方依赖 | **零**（`package.json` 无 `dependencies`）；脚本 `require('electron')` 的批量工具也走主应用的 electron |
| 网络 | **完全不出网**。校徽与背景都只取用户上传的图；CSP 不允许任何 `http(s)` 远端 |
| 跨进程边界 | 渲染层拿不到任何 node 能力：`contextIsolation: true` + `nodeIntegration: false`，只经 `contextBridge` 的 `window.cropper.*` |
| 目录 | 生效目录恒为 `%APPDATA%\study-planner\uni-images\`（**不是**本工具的 `app.getPath('userData')`） |
| 与主应用的关系 | **院校清单只读**主应用用户库 `%APPDATA%/study-planner/data/universities-<当前专业>.json`（逐级回落，见 §8）；只写 `uni-images` 目录；不改主应用任何文件 |
| 被主应用启动 | 主应用「设置 → 外观 → 背景图 → 启动裁切工具」经 `cropper:launch` spawn 本工具；本工具 `requestSingleInstanceLock` 保证连点不重复开窗（见 §8.3） |

可测试性约定：`main.js` 在模块加载期就 `require('electron')`，无法被 `node:test` 直接加载。
因此**所有涉及路径安全、命名口径的逻辑都抽成 `lib/*.js` 纯函数**（不 import Electron、不碰 DOM），
由 `node --test` 直接覆盖；`main.js` 只负责编排与 IO。

## 2. 运行时结构

| 层 | 文件 | 职责 |
| --- | --- | --- |
| 主进程 | `main.js` | 窗口、`cropimg://` 协议、IPC、磁盘读写/deleted；**唯一**持有 fs 权限的地方 |
| 预加载 | `preload.js` | `contextBridge` → `window.cropper.*`（IPC / 协议 URL / `webUtils.getPathForFile`） |
| 渲染层 | `renderer.js` + `index.html` + `styles.css` | Canvas 裁切交互、两个预览、导出、已保存列表 |
| 纯函数 | `lib/cropMath.js`、`lib/saveTarget.js` | 坐标换算 / 比例锁定；落盘路径解析 / id 净化 / 序号 / stem 匹配 |
| 批量脚本 | `scripts/batch-photo.js`、`batch-emblem.js`、`scan-images.js` | 离线批量导出、分辨率体检（需 `electron.exe` 跑） |
| 启动器 | `launch.mjs` | 清 `ELECTRON_RUN_AS_NODE` + 固定 5 个 GPU 关闭标志 + `stdio:'inherit'` 常驻 |

类图 / 时序图：`docs/class-diagram.mermaid`、`docs/sequence-diagram.mermaid`。

### 2.1 `cropimg://` 协议

`themeimg://` 范式的同源实现：`cropimg://local?path=<encodeURIComponent(绝对路径)>`，
handler 用 `net.fetch(pathToFileURL(...))` 回流。**避免把大图转 base64 撑爆内存**。

> CSP 教训（已钉测试）：渲染层是 `createImageBitmap(await (await fetch(url)).blob())`，
> **`fetch()` 受 `connect-src` 管辖、不受 `img-src` 管辖**。只写 `img-src` 会让所有图片加载静默失败。

### 2.2 CSP（最小权限，已回收抠图时期的放开项）

```
default-src 'self';
img-src 'self' cropimg: data:;
connect-src 'self' cropimg:;
style-src 'self' 'unsafe-inline';
script-src 'self'
```

`test/csp.test.mjs` 同时做**反向断言**：`'wasm-unsafe-eval' / 'unsafe-eval' / blob: / worker-src / child-src / rmbg:`
一个都不许再出现，防止将来有人手滑加回来。

## 3. 落盘与安全

- 文件名：校徽 `<id>-emblem.<ext>`（单张）；背景 `<id>-photo-<seq>.<ext>`（可多张，见 §4）
- 扩展名白名单顺序即优先级：`['.png','.jpg','.jpeg','.webp','.gif','.bmp','.svg']`
  → **写入前必须清掉同 stem 的其它扩展名残留**，否则新写的 `.jpg` 会被旧 `.png` 压住
- ⚠️ **id 必须命中 `public/universities.json` 白名单**且形态为「字母开头 + 字母/数字/连字符」。
  未净化时 `..\..\evil` 会拼出目录外路径（旧代码实测写到 `%APPDATA%\evil-emblem.png`）
- **校验必须在删任何文件之前**：`data` 缺失 / id 非法直接抛错，零副作用
- 原子写：先写 `<target>.tmp`，再 `renameSync` 覆盖

## 4. 同校多背景落盘契约（与主应用 `study-planner` 的双向约定）

**背景**：主应用已把院校图片改为**仅用户上传、绝不联网**，且一所院校可有多张背景；
「刷新背景」= 切到用户自己上传的下一张。**本工具是唯一的写入方**，命名必须与主应用的读取口径严格对齐。

### 4.1 命名约定

| 类型 | 文件名 | 数量 |
| --- | --- | --- |
| 背景 | `<id>-photo-<seq>.<ext>`，`seq >= 1` | 多张，按**数字**升序（1 < 2 < 10） |
| 背景（遗留） | `<id>-photo.<ext>` | 单张，主应用按第 1 张处理 |
| 校徽 | `<id>-emblem.<ext>` | **单张，无 seq**（传了也忽略） |

### 4.2 写入侧（本工具）

- `resolveSaveTarget(dir, id, kind, ext, knownIds, seq)`（`lib/saveTarget.js`）
  - `kind === 'photo' && seq != null` 时 `stem = <id>-photo-<seq>`；校验 `Number.isInteger(seq) && seq >= 1`，否则抛错
  - 其余分支与旧口径完全一致（id 白名单、路径穿越防护、`.tmp` 原子写在 `main.js#saveCrop`）
- `nextPhotoSeq(fileNames, id)`（纯函数，同文件导出）
  - 扫文件名取该院校 `-photo`（记 1）与 `-photo-<N>`（记 N）的**最大值 + 1**
  - 忽略：校徽、`.tmp`、非图片扩展名、其它院校；大小写不敏感；脏输入（null / 非数组）安全返回 1
  - **保证永不覆盖既有背景**——「新增」永远是 max+1
- `main.js#tool:saveCrop` 新增可选 `seq`（`0 / '' / null` 一律视为「不编号」= 旧口径），
  并**只清同 stem 的残留扩展名**（多张并存时互不覆盖）
- `main.js#scanStatus()` 正则 `/^(.*)-(emblem|photo)(?:-(\d+))?$/`，返回
  `{ emblem, emblemSize, emblemMtimeMs, photo, photos: [{num,file,size,mtimeMs}], photoCount, nextPhotoSeq }`
  （`photos` 按 num 升序，`photo` 兼容字段 = 第一张）
- `scripts/batch-photo.js`：Mode A（`<id> + 图片文件夹` → 整夹导出为 `-photo-1..N`，起点 `nextPhotoSeq`）、
  Mode B（内置 `JOBS` 清单，按各校自己的下一个序号追加）

### 4.3 读取侧（主应用）

- `src/lib/photoIndex.ts#matchUserImageNumber(baseNoExt, id, kind)`：`<id>-photo` → 0、`<id>-photo-10` → 10；
  脏后缀（`-1-copy`、`photoX`）、非图片扩展名、别校 → `null`
- `electron/universityImage.ts#findUserImages()`：按 **num 升序**（`num` 相同时按文件名），返回绝对路径数组
- `electron/photoCarousel.ts#advancePhotoIndex()`：`next = (cur + 1) % count`，写 `university-state.json` 的
  `photoIndex[id]`（手动按钮与自动轮播共用），回绕、按院校独立、重启不重置

### 4.4 契约矩阵（两边必须同时成立）

| 本工具写入 | 主应用识别 | 结果 |
| --- | --- | --- |
| `bjtu-photo-1.jpg` | 第 1 张 | ✅ |
| `bjtu-photo-10.jpg` | 第 10 张，排在 `-2` 之后 | ✅ 数字序而非字典序 |
| `bjtu-photo.jpg` | 第 1 张（遗留兼容） | ✅ |
| `bjtu-photo-1-copy.jpg` / `bjtu-photoX.jpg` | 不认 | ❌ 不当背景 |
| `bjtu-emblem.png` | 校徽（单张） | ✅ |

> 任一侧改命名规则，必须同时改另一侧并用 `test/saveTarget.test.mjs` +
> `study-planner/tests/v3-multi-background*.test.ts` 双向验证。
> 快速核对两边是否对齐（只读）：用 `nextPhotoSeq(fileNames, id)` 打印真实目录下每校已有背景与
> 「下一次上传将写入的文件名」，与主应用的扫描结果比对即可（见主应用侧
> `docs/V4-P3-院校图片：仅上传与多背景轮播.md` §9）。

## 5. 删除已保存的图（回收站语义）

### 5.1 为什么是 `shell.trashItem` 而不是 `fs.unlinkSync`

裁切工具是**唯一能便捷删图的地方**，但删图是**不可逆操作**。走系统回收站，误删可原地还原；
代价只是多占一点回收站空间，远小于误删一张已裁好的图。

> ⚠️ **Electron / Windows 实测坑（2026-10-02 e2e 抓到，勿删这段注释）**
>
> `shell.trashItem()` 会**已经把文件移进回收站**，却仍 reject `Operation was aborted`
> （多见于没有可见 owner 窗口 / 非交互会话）。验证方式：删除后扫 `C:\$Recycle.Bin\<SID>\$I*`，
> 元数据里能查到被删文件的**原始路径**，证明是 `FO_DELETE + FOF_ALLOWUNDO`（可回收），不是硬删。
>
> **处理**：`main.js#tool:deleteImage` 以**磁盘真值**为准 —— 捕获异常后重新 `fs.existsSync(abs)`，
> 原位置已无此文件就判成功（只打 `console.warn`）；文件还在才计为 `failed`。
> 否则界面会显示「删除失败」而图其实已删，错误信息比真失败更误导人。

### 5.2 IPC：`tool:deleteImage`

`payload = { id, kind: 'emblem'|'photo', seq?, file? }` → `{ ok, deleted[], failed[] }`

三道闸：

1. `isSafeId(id, knownUniversityIds())` —— 与 `tool:saveCrop` **同口径**的院校白名单 + 形态校验
2. `deleteStems(id, kind, seq)` —— 给出合法 stem 候选；`kind` / `seq` 非法直接抛错
3. 命中文件的真实路径必须仍在 `uni-images` 目录内 —— 兜底防 symlink 等非常规情形

### 5.3 写 / 删互逆（最关键的一条不变式）

`resolveSaveTarget` 写出的文件名，**必须**落在 `deleteStems` 的命中集合里；反过来亦然。
否则会出现「写进去却删不掉」或「删到别的张」。

| 场景 | `deleteStems` 返回 |
| --- | --- |
| `emblem`（任意 seq） | `[<id>-emblem]` |
| `photo, seq = 1 / null / 0 / ''` | `[<id>-photo, <id>-photo-1]`（**旧命名也算第 1 张**） |
| `photo, seq >= 2` | `[<id>-photo-<seq>]` |

`test/saveTarget.test.mjs` 用「写侧与删侧互逆」这条性质测试把上表钉死（逐个 seq 调用 `resolveSaveTarget`
再验证能被 `matchStems` 命中）。

### 5.4 `file` 参数：seq=1 的歧义消除

`<id>-photo.<ext>` 与 `<id>-photo-1.<ext>` 在主应用里**都是第 1 张**，两者可能同时存在于磁盘。
界面逐项删除时明确传 `file`，主进程把删除范围**收敛到该文件名的 stem**，只带走它的其它扩展名残留，
不会顺手删掉同属「第 1 张」的另一份。不传 `file` 时才按上表的完整候选集合删。

### 5.5 渲染层

- `renderSavedList()` 从 `state.status.byId[selectedId]` 直接渲染（数据来自主进程 `scanStatus()`，**磁盘真值**，前端零缓存）
- 每条：`校徽` / `背景 N` 标签 + 文件名 + 体积 + 「删除」按钮
- `deleteSaved(item)`：`window.confirm`（院校名 + 完整文件名）→ `api.deleteImage` → `refreshStatus()` 一次性同步左栏徽标、序号下拉、本列表

## 6. 测试策略

| 文件 | 覆盖内容 |
| --- | --- |
| `test/cropMath.test.mjs` | `resizeCrop` 的比例锁定不变式（3.2 万例确定性属性测试，seed=20261001）：`w/h === ratio` 恒成立、永不退化、四边恒在图内（含固定角在图外） |
| `test/saveTarget.test.mjs` | id 净化 / 路径穿越防护、扩展名优先级、`nextPhotoSeq` 数字序、**写侧与删侧互逆**、`deleteStems` / `matchStems` 全部边界 |
| `test/autoCrop.test.mjs` | 自动框选纯函数（5000 例属性测试）：整数坐标 / 1:1 / 恒在图内 / 边长 ≥ 1 |
| `test/csp.test.mjs` | CSP 静态守卫：`connect-src` 必须含 `cropimg:`（`fetch` 不受 `img-src` 管辖，历史踩坑 E-4）；**反向断言**抠图时期的放开项一个都不许存在；`index.html` / `renderer.js` 无任何抠图残留 |
| `test/universitySource.test.mjs` | 院校候选链：逐级回落 vs 并集的区别、坏文件静默降级、`<code>` 缺失时的 legacy 兜底、`*.json.bak-*` 备份文件不被误命中 |
| `test/dom-contract.test.mjs` | `renderer.js` 里所有 `$('id')` 必须在 `index.html` 中存在 —— 新增 `el.xxx` 拼错时**静默变undefined** 而不报错，是最难查的一类 UI bug |

```bat
C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test ^
  D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\uni-image-cropper\test\*.mjs
```

## 7. 已下线：本地 AI 抠图（2026-10-02）

**下线原因**：功能实际使用频率低，但要为此长期背负 96MB 模型资产 + 425MB 构建期 `node_modules`，
且 CSP 必须为 onnxruntime-web 长期放开 `'wasm-unsafe-eval' / 'unsafe-eval' / blob: / worker-src / child-src`
——**收益与攻击面不成比例**。校徽需要干净背景时，提供纯白底或自带透明的源图是更简单可靠的做法。

**物理删除清单**（源码备份：`_backup-remove-rmbg-20261002.zip`）：

| 项 | 体积 | 备注 |
| --- | --- | --- |
| `assets/rmbg-data/` | 97 MB | `isnet_fp16.onnx` 84.1MB + `ort-wasm-simd-threaded.wasm` 12.1MB + mjs + `resources.json` |
| `assets/rmbg.bundle.js` | 884 KB | esbuild IIFE 产物，暴露 `window.__RMbg` |
| `renderer/rmbgEntry.js` | 0.8 KB | esbuild 打包入口 |
| `scripts/build-rmbg.mjs` | 7 KB | 一站式构建脚本 |
| `scripts/verify-offline.mjs` | 5 KB | 离线守卫（无 CDN 残留 / 资产齐全） |
| `node_modules/` | 425 MB | 纯构建期依赖（`@imgly/*`、`onnxruntime-web` 等），`package.json` 的 `dependencies` 已清空 |

**代码侧同时移除**：主进程 `rmbg://` 协议（scheme 注册 + handler + `RMBG_*` 常量）、
`index.html` 的「去背景(AI) / 重新框选 / 撤销去背景」三个按钮与 overlay 及 `assets/rmbg.bundle.js` 脚本、
`renderer.js` 的 `RmbgController` 整段
（`setRmbgStatus / syncRmbgUI / extractAlpha / applyMatte / resetRmbgState / runRmbg /
reAutoCrop / undoRmbg`）、`styles.css` 的 `.rmbg-*`、`package.json` 的 3 个依赖与 2 个脚本。

> **★ 误伤修正（2026-10-03）**：初版下线把 `runAutoCrop`（自动框选）也一并删了，这是执行过头。
> `lib/autoCrop.js` 是**零 AI 依赖**的纯本地算法（透明通道 / 背景色检测 → 1:1 框出校徽主体），
> 与 96MB 模型毫无关系，本不该与抠图捆绑下线。现已在「校徽模式」下恢复「自动框选」按钮，
> 渲染层（`window.AutoCrop`）与 `scripts/batch-emblem.js` 共用同一个纯函数。

**刻意保留**：`lib/autoCrop.js` 与 `test/autoCrop.test.mjs` —— 渲染层「自动框选」与
`scripts/batch-emblem.js` 的批量校徽自动取景都依赖这个纯函数，删掉会让两处直接崩。

**历史设计留档**：本节之外的章节均为现行设计。旧版 AI 抠图的完整技术论证
（esbuild 打包 / `rmbg://` 协议 / CSP 放开 4 处 / 状态机编排 / T01–T05 任务列表）
若需回溯，见 `_backup-remove-rmbg-20261002.zip` 中备份的旧 `docs/system_design.md`。

## 8. 与主应用的联动（V3.4，2026-10-03）

本工具与主应用是**双向**依赖：主应用能启动本工具，本工具的院校清单又完全跟随主应用。

### 8.1 院校清单：候选链逐级回落

原实现固定读 `study-planner/public/universities.json`（内置种子库），导致用户在主应用里
新增的院校在本工具左栏**永远看不见**。改为与主应用 `readUniversityLibrary` **同源同序**：

```
%APPDATA%/study-planner/data/universities-<当前专业>.json   ← 主应用正在用的用户库（唯一真相）
  ↓ 读不出非空院校数组则回落
%APPDATA%/study-planner/data/universities.json              ← legacy 兜底
  ↓
<study-planner>/public/universities-<code>.json  →  dist/universities-<code>.json
  ↓
<study-planner>/public/universities.json          →  dist/universities.json
```

当前专业码读 `%APPDATA%/study-planner/data/discipline.json` 的 `current`，与主应用完全同源。

实现落在 `lib/universitySource.js`（零 Electron 依赖，可被 `node --test` 直接加载）：

| 函数 | 职责 |
| --- | --- |
| `readUnivFile(file, readFileSync?)` | 读单个候选 → 合规条目数组。**任何异常静默降级为 `[]`**（用户可能手改过文件） |
| `pickFirstNonEmpty(files, readFileSync?)` | **逐级回落**：首个非空候选胜出，后面的不参与 |
| `mergeUniversities(files, readFileSync?)` | **并集**：按 id 去重、首次出现者胜出（保留但主链不用） |
| `listUniversityFiles(dir, readdirSync?)` | 枚举 `universities-<code>.json`，文件名正则**强制以 `.json` 结尾** |

**为什么主链必须是回落而不是并集**：并集会让切到 0812（计算机）后仍看到只属 0810（通信）的
院校 —— 用户给它传完图，在当前专业里根本不显示，纯属干扰。回落的语义等价于
「本工具显示的 == 主应用当前显示的那一批院校」。

★ `pickFirstNonEmpty` 的第二参是 **`readFileSync`**（不是 `readUnivFile`）。传错会让每次读取都
抛错降级成 `[]`，症状是"院校列表全空"，与链路真断了几乎无法区分。

### 8.2 兼容性要点

- `readUnivFile` 兼容裸数组与 `{ universities: [...] }` 两种形态，只读 `.universities`——
  专业库的 `fieldDirections`（研究方向）是**并列的另一个顶层数组**，天然不会混进来。
- 任何一条都必须有非空字符串 `id`，否则丢弃（避免脏条目让 `knownUniversityIds()` 白名单失效）。
- 主进程每次 IPC 都**现读**磁盘，不缓存 id 列表 —— 主应用新增院校后无需重启本工具。

### 8.3 被主应用启动 + 单实例锁

主应用 `electron/cropper.ts`（全项目唯一 spawn 外部进程处）负责定位与拉起本工具：

- **四级兜底**解析目录：`ui-prefs.cropperPath` → `app.getAppPath()` 同级 → packaged 安装根 → 失败。
  目录判定看 `main.js` 是否存在，而非「目录存在」。
- **Electron 可执行文件优先 `process.execPath`**（dev 态 / packaged 态都成立），兜底才用固定路径。
- 启动参数必须 `delete env.ELECTRON_RUN_AS_NODE`（否则 Electron 退化为纯 Node、`app` 为 `undefined`），
  GPU 五标志照抄本工具 `launch.mjs`，`detached + unref`。
- ★ **重复点击不重复开窗**：本工具 `main.js` 已加 `requestSingleInstanceLock` + `second-instance`
  事件（`restore()` + `focus()` 带回前台）后 `app.quit()`。宿主无从感知，所以
  `CropperLaunchResult.alreadyRunning` **恒为 false**——宁可少说，不可谎报。

真机验证口径（易踩坑）：Electron 本身多进程，**不能数 `electron.exe` 总数**判断实例数；
要数「命令行含 cropper 目录且**不含** `--type=`」的根进程。另外 `wmic` 在 Windows 11 已弃用，
需改用 `Get-CimInstance Win32_Process`。
