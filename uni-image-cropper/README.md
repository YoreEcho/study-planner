# 院校图片裁切工具（uni-image-cropper）

独立于主应用「学习计划助手」的院校**校徽 / 背景图**裁切工具。
**运行时零第三方依赖**：复用 `study-planner/node_modules/electron/dist/electron.exe`（Electron 33）+ 原生 DOM / Canvas。
**纯本地裁切**：没有任何 AI / 联网能力 —— 早期版本内置的本地 AI 抠图（`@imgly/background-removal` +
`onnxruntime-web`，含 96MB 模型资产）已**整体下线并物理删除**，「去背景(AI) / 重新框选 / 撤销去背景」
三个按钮一并移除。**「自动框选」保留**：它是纯本地算法（透明通道 / 背景色检测 → 1:1 框出校徽主体），
零 AI 依赖、毫秒级完成，仅在「校徽 · 圆形 1:1」模式下可用。校徽需要干净背景时，请直接提供**纯白底或自带透明**的源图。

## 为什么要这个工具

主应用已内建「用户自定义图片」机制：往 `%APPDATA%\study-planner\uni-images\` 放
`<院校id>-emblem.<ext>`（校徽，单张）/ `<院校id>-photo-1.<ext>`、`-2.<ext>` …（背景，**同一院校可多张**）
即生效（优先级最高，写入后无需清缓存）。
问题在于**比例**与**主体位置**——尤其背景图，hero 遮罩会把下半部几乎全部盖掉。

> **主应用的校徽与背景都只取你上传的图，绝不联网下载**；没有上传就回退到「纯色渐变 + 校训」。
> 多张背景的切换入口是主应用 hero 卡片右上角的**「刷新背景」**（逐张前进、到末尾回绕），
> 也可在设置页开「自动轮播背景」（30 秒 / 1 分钟 / 5 分钟）。

## 启动

```bat
C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\uni-image-cropper\launch.mjs
```

`launch.mjs` 会：清掉被环境注入的 `ELECTRON_RUN_AS_NODE`、固定传 5 个 GPU 关闭标志、
用 `stdio:'inherit'` + 等待子进程的方式常驻（父子同生命周期，进程不会被回收）。

也可以从主应用启动：**设置 → 外观 → 背景图 → 「启动裁切工具」**（详见「与主应用的联动」）。

## 与主应用的联动

### 一键启动（反向：主应用 → 本工具）

主应用 `electron/cropper.ts` 是**全项目唯一 spawn 外部进程的地方**。目录解析为**四级兜底**，
第一个「存在且含 `main.js`」者胜出：

| 顺序 | 来源 | 何时命中 |
| --- | --- | --- |
| ① | `ui-prefs.json` 的 `cropperPath` | 你手动指定过（点过「指定目录…」），**跨 dev / packaged 最可靠** |
| ② | `app.getAppPath()` 的同级 `uni-image-cropper/` | dev 态直接命中（本仓库布局） |
| ③ | `app.getAppPath()` 上两级 / `process.resourcesPath` 上级 | packaged 态的安装根目录 |
| ④ | 都失败 | 界面如实显示「未找到」，引导点「指定目录…」 |

- **不静默失败**：④ 时点按钮会 snackbar 报「未找到…」，而不是黑窗一闪而过。
- 目录判定看的是 `main.js`（`package.json` 的 `main`），不是「目录存在」——避免误选空目录。
- Electron 可执行文件**优先 `process.execPath`**（dev 态是 `node_modules/electron/dist/electron.exe`，
  packaged 态是 `study-planner.exe`，两者都能作为 bootloader 加载任意 app 目录），兜底才是固定路径。
- 启动必须 `delete env.ELECTRON_RUN_AS_NODE`，否则 Electron 退化成纯 Node、`app` 为 `undefined`、启动即崩；
  GPU 五标志照抄 `launch.mjs`；`detached + unref`，让本工具在主应用退出后仍能独立存活。
- **重复点击不会开第二个窗口**：`main.js` 已加 `requestSingleInstanceLock`，第二次启动的进程
  会通过 `second-instance` 事件把已有窗口 `restore()+focus()` 带到前台然后自己退出。
  > 宿主无从得知「本来是否已在运行」，所以 `CropperLaunchResult.alreadyRunning` **恒为 false**
  > ——宁可少说，不可谎报。提示文案因此写成「若没有弹出来，请查看任务栏是否已有窗口被激活」。

### 院校库自动同步（正向：主应用 → 本工具）

本工具左栏的院校清单**不再读固定的 `public/universities.json`**，而是走候选链逐级回落
（实现见 `lib/universitySource.js`，主进程 `main.js` 组装候选顺序）：

```
%APPDATA%/study-planner/data/universities-<当前专业>.json   ← 主应用正在用的用户库（唯一真相）
  ↓ 为空则
%APPDATA%/study-planner/data/universities.json              ← legacy 兜底
  ↓ 为空则
<study-planner>/public/universities-<code>.json → dist/…    ← 内置种子库
  ↓ 为空则
<study-planner>/public/universities.json      → dist/…
```

- 当前专业由 `%APPDATA%/study-planner/data/discipline.json` 的 `current` 字段决定，与主应用完全同源。
- ★ **逐级回落，不是并集**（`pickFirstNonEmpty` 而非 `mergeUniversities`）：
  语义 = 「主应用当前生效的那一批院校」。若做并集，切到 0812（计算机）后仍会看到只属 0810（通信）的
  `njupt` 之类院校 —— 给它传完图在当前专业里根本不显示，纯属干扰。
- 在主应用「院校库」页点「新增院校」，保存即广播 `uni:updated`；本工具点左栏「刷新」（现为
  「重读院校库 + 重扫图片」）后新院校立刻出现在左栏，**无需任何手工维护**。
- 用户库里的 `fieldDirections`（研究方向）与 `universities` 是**并列的两个顶层数组**，
  只读 `.universities` 天然不会把它们混进来（不会出现"给研究方向传校徽"）。

## 使用流程

1. 左栏选中一所院校，用「校徽 · 1:1 / 背景 · 4.4:1」切换要裁的类型。
2. 拖图片到中间画布，或点「选择图片…」（单张 ≤ 64 MB）。
3. 拖框内移动、拖手柄缩放、滚轮缩放；「重置裁切框」回到按比例最大化居中。
   （校徽为**圆形**，只给圆上四点的手柄；背景为矩形，仍给四角 + 四边共八个手柄。）
4. 看右栏两个预览确认效果，**背景**再选一下「第几张」（`新增 · 第 N 张` = 追加；
   `第 N 张（文件名）` = 覆盖已存在的那张），点「保存到生效目录」。
5. 回到主应用点「重新读取图片」；若该校有多张背景，用 hero 卡片右上角的**「刷新背景」**逐张切换。
6. 需要重来时，在右栏「已保存到主应用的图」里对某一条点**「删除」**（见下节）。

## 删除已保存的图

右栏「**已保存到主应用的图**」把该校当前落盘的全部图片逐条列出 —— 校徽 1 条，
背景按序号每条 1 张（显示文件名与体积），每条右侧一个**「删除」**按钮。

要点：

- **进系统回收站**（`shell.trashItem()`），**不是** `fs.unlinkSync()` 直接抹掉 —— 删错了可在回收站原地还原。
  > ⚠️ **Electron / Windows 实测坑**：`shell.trashItem()` 有时会**已经把文件移进回收站**，
  > 却仍 reject `Operation was aborted`（多见于没有可见 owner 窗口的会话）。
  > 若就此判失败，界面会提示「删除失败」但图其实已经删了 —— 比真失败更容易误导人。
  > 因此 `main.js` 以**磁盘真值**为准：调用后原位置已无此文件即判成功（e2e 已在回收站
  > `$I*` 元数据里查到被删文件的原始路径，确认是**可回收**、不是硬删）。
- 点击后弹 `window.confirm` 二次确认（显示院校名 + 完整文件名），误触不会立即生效。
- 删完**立即重扫**生效目录：左栏徽标、背景序号下拉、本列表一次性同步。
- 数据直接来自主进程 `scanStatus()`（**磁盘真值**），前端不做任何缓存，不存在"列表显示过期"。
- 三道安全闸（与 `tool:saveCrop` 写侧严格互逆）：
  1. `id` 必须命中 `public/universities.json` 清单 + 形态白名单；
  2. `deleteStems(id, kind, seq)` 给出合法 stem 候选，`kind` / `seq` 非法直接抛错；
  3. 命中文件的真实路径必须仍在 `uni-images` 目录内（防 symlink 等非常规情形）。
- ⚠️ **seq=1 的特殊性**：`<id>-photo.<ext>`（旧命名）在主应用里同样算**第 1 张**。
  因此界面传了 `file` 参数时，主进程会把删除范围**精确收敛到你点的那一个文件名**，
  不会顺手带走同属"第 1 张"的另一份。
- ⚠️ 只能删除院校清单里存在的院校的图；清单外的孤儿文件请点「打开目录」手动处理。

| 界面条目 | 传给主进程 | 实际删除 |
| --- | --- | --- |
| 校徽 | `{kind:'emblem', file}` | `<id>-emblem.*`（含其它扩展名残留） |
| 背景 1（`bjtu-photo.jpg`） | `{kind:'photo', seq:1, file:'bjtu-photo.jpg'}` | 仅 `bjtu-photo.*` |
| 背景 1（`bjtu-photo-1.jpg`） | `{kind:'photo', seq:1, file:'bjtu-photo-1.jpg'}` | 仅 `bjtu-photo-1.*` |
| 背景 3 | `{kind:'photo', seq:3, file}` | 仅 `<id>-photo-3.*` |

## 比例与输出（已拍板，勿改）

| 类型 | 交互比例 | 输出 | 说明 |
| --- | --- | --- | --- |
| 校徽 `emblem` | 1:1（**裁切框显示为圆形 = 该 1:1 正方形的内切圆**） | **512×512 PNG** | 不铺底，保留透明通道；**导出仍是整块 512×512 正方形（含四角），不加任何圆形透明遮罩** |
| 背景 `photo` | 4.4:1（= 1180/268 = 4.402985） | **2360×536 JPEG 0.9** | 导出前先 `fillRect('#fff')` 铺白，否则透明像素会被编码成黑色 |

> 校徽的圆形裁切框只是**交互与可视化**：源坐标 `crop` 依旧是 1:1 正方形，
> `resizeCrop` / `clampCrop` / `initialCrop` / `save()` / `renderCropToDataURL()` 一行未改。
> 圆形手柄 = 正方形四条边的中点（内切圆的四个切点），可抓的是圆上这 4 个点，而非方框四角。

## 两个必须看的预览

- **圆形预览（校徽）**：1:1 复刻主应用 `.emblem-plate`（82px / padding 2 / border 2 / 圆角 50% /
  白底 `rgba(255,255,255,.96)` / 无内侧品牌色环），内部 `object-fit: contain`；另附 34px 小盘。
  **圆形裁切框 = 主应用圆盘的安全区**，导出仍是 **512×512 方形 PNG**。
  以 **512 源像素口径**（导出方形半边长 = 512 / 2 = **256px**；圆盘 = `.emblem-plate` 的 74px 内容盒
  承载 512 源像素，border 内侧圆半径 39px → 39 / 74 × 512 ≈ **270px**）：
  - 距中心 **≤ 256px** 的内容 **100% 可见** —— 整块都落在圆盘内；
  - 距中心 **256 → 270px** 的内容**只在四个对角方向可见** —— 沿轴方向该距离已超出方形导出边界（半边长 256px），
    只有靠近对角的方向才仍在方形内、且同时落在圆盘内；
  - 距中心 **> 270px** 的**角尖会被圆盘裁掉**（导出方形的四角在 256√2 ≈ 362px 处）。

  → 想要**干净的四角**，请用**纯白**或**自带透明**的源图。
- **实际效果预览（背景）**：`height:268px` + `object-fit:cover` + **逐字复刻的 `.hero-mask`**
  （`color-mix` + `calc`，见 `styles.css`），叠加 50% 高度提示线与各段遮盖比例标注。

> 默认遮罩强度 0.78：顶部遮 35.1%、45% 高度处遮 85.8%、底部遮 100%。
> **底部完全不可见，约 45% 高度处仅剩约 14% 可见 —— 请把主体放在上半部。**

## 同校多背景（`-photo-<序号>`）

一个院校可以有**多张背景**，主应用「刷新背景」在它们之间逐张前进、到末尾回绕。

| 类型 | 文件名 | 数量 | 说明 |
| --- | --- | --- | --- |
| 背景 | `<id>-photo-1.<ext>` / `-2` / `-3` … | **多张**，按序号**数字**升序（1 < 2 < 10，不是字典序） | 序号由 `nextPhotoSeq()` 给出 = 现有最大序号 + 1，**永不覆盖既有背景** |
| 背景（遗留） | `<id>-photo.<ext>` | 单张 | 老文件仍被认作**第 1 张**，向后兼容 |
| 校徽 | `<id>-emblem.<ext>` | **单张，无序号** | 传了 seq 也忽略 |

交互与代码位置：

- 右栏「第几张」下拉（`index.html#photoSeq`）：选项 = **覆盖第 N 张（显示原文件名）** + **新增 · 第 N 张**；
  默认选中「新增」，即追加。校徽模式下该控件隐藏。
- 左栏院校行显示徽标（`renderer.js#makePhotoBadge`）：`背景 · 未设置` / `背景 · <文件名>`（1 张）/
  `背景 · N 张`（多张，悬浮列出全部文件名）。
- 纯函数 `lib/saveTarget.js#nextPhotoSeq(fileNames, id)`：扫目录取该院校 `-photo` / `-photo-N` 的
  **最大序号 + 1**；忽略校徽、`.tmp`、其它院校、非图片扩展名；脏输入（null / 非数组）安全返回 1。
  单测钉住「数字序而非字典序」（`-10` > `-2`）与「遗留无序号 = 1」。

批量导出 `scripts/batch-photo.js` 有两种用法：

> 这两个脚本要用 **electron.exe 跑**（脚本 `require('electron')` 用 `nativeImage` 做裁切编码），
> 且必须先清掉环境注入的 `ELECTRON_RUN_AS_NODE`（`launch.mjs` 就是干这个的）。

```bat
set ELECTRON="D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\study-planner\node_modules\electron\dist\electron.exe"

:: Mode A：把整个文件夹的图片导出为某校的第 1..N 张（从 nextPhotoSeq 起，永不覆盖）
%ELECTRON% --disable-gpu scripts\batch-photo.js bjtu "D:\背景\bjtu"

:: Mode B：跑脚本内置的 JOBS 清单（每所院校追加到各自的下一个序号）
%ELECTRON% --disable-gpu scripts\batch-photo.js
```

两种模式都是：4.4:1 裁切 → 2360×536 JPEG(0.9) 铺白 → 只清同 stem 残留 → `.tmp` 原子写。

> 主应用侧读取口径是 `matchUserImageNumber()`（`<id>-photo` → 0、`<id>-photo-10` → 10，
> `-1-copy` / `photoX` / 非图片扩展名 / 别校 → 不认），与本工具的写入口径一一对应，见下表。

| 本工具写入 | 主应用识别 | 结果 |
| --- | --- | --- |
| `bjtu-photo-1.jpg` | 第 1 张 | ✅ |
| `bjtu-photo-10.jpg` | 第 10 张（排在 `-2` 之后） | ✅ |
| `bjtu-photo.jpg`（遗留） | 第 1 张 | ✅ |
| `bjtu-photo-1-copy.jpg` | 不认（脏后缀） | ❌ 不会被当作背景 |
| `bjtu-emblem.png` | 校徽（单张） | ✅ |

## 落盘规则（容易出错的地方）

- 目录 `%APPDATA%\study-planner\uni-images\`，不存在自动 `mkdirSync(recursive)`
- 文件名：校徽 `<院校id>-emblem.<ext>`；背景 `<院校id>-photo-<序号>.<ext>`
  （旧口径 `<院校id>-photo.<ext>` 仍可写，等于第 1 张）。全部小写
- ⚠️ **写入前先删除同 stem 下其它扩展名的残留**——主应用按
  `['.png','.jpg','.jpeg','.webp','.gif','.bmp','.svg']` 顺序匹配，`.png` 优先级高于 `.jpg`，
  不清理的话新写的 `.jpg` 会被旧 `.png` 压住
- ⚠️ **id 走院校清单白名单**（`lib/saveTarget.js`）：`id` 必须命中 `public/universities.json`，
  且形态为「字母开头 + 仅字母/数字/连字符」。否则 `..\..\evil` 这类 id 会拼出目录外路径
  （实测旧代码会写到 `%APPDATA%\evil-emblem.png`）
- **校验在删任何文件之前**：`data` 缺失 / id 非法时直接抛错，不产生任何副作用
- 原子写：先写 `<目标>.tmp`，再 `renameSync` 覆盖
- 删除侧同口径：`deleteStems()` 给出 stem 候选 → `matchStems()` 命中 → `shell.trashItem()` 逐张进回收站。
  测试用例专门钉住「`resolveSaveTarget` 写出的文件名一定落在 `deleteStems` 的命中集合里」这条互逆性质

## 比例锁定不变式（改动 resizeCrop 前必读）

`lib/cropMath.js#resizeCrop` 有两条硬不变式，`test/cropMath.test.mjs` 用 3.2 万例属性测试钉住：

1. **`w / h === ratio` 恒成立** —— 唯一自由度是 `w`，`h` 一律由 `w / ratio` 派生。
   **绝不可对 `w`、`h` 各自 clamp**（早期版本交给 `clampCrop` 收尾，结果在「把角手柄反向拖拽
   越过 anchor」时 `w` 被独立钳到 `natW`、`h` 仍按钳制前的大 `w` 推出 → `w/h` 从 4.403 变成 2.755，
   `save()` 再把这个畸形框拉伸进 2360×536，导出图静默变形）。
2. **永不退化** —— 固定角贴在某一图边时，朝该侧的可扩展余量为 0；此时唯一不越界的比例正确解
   只能是 0 尺寸（导出即整张空白），因此该侧**自动反向**，让框长进图内。
   另外 `MIN_SIZE = 1e-6` 兜底保证 `w > 0`，即使调用方传 `minSrc = 0` 也不会得到 0 尺寸框。
3. **四边恒在图内，包括固定角落在图外** —— 固定角在入口先被钳进图内（`ax = clamp(anchor.x, 0, natW)`）。
   这一条不是可选项：`renderer.js` 的 `draw` 分支把**指针源坐标直接当固定角**（`:474`），
   用户在图片之外的暗色留白处按下并拖拽即可传入图外 anchor。少这一步会产出越界框，
   `save()` 再把它裁切拉伸 → 导出图静默缺角。

因此 `clampCrop` 只服务于「拖框平移」这条路径（尺寸不变、只改位置）。

> 交互含义：在画布留白处按下的意思 = 「从最近的图边起拖」，而不是让框跑出图像。

## 文件结构

```
uni-image-cropper/
├─ package.json           # main: main.js；零依赖（无 dependencies）
├─ main.js                # 主进程：窗口 + cropimg:// 协议 + 单实例锁 + 院校候选链 + IPC + 磁盘读写/删除
├─ launch.mjs             # 常驻启动器（清 RUN_AS_NODE + GPU 开关 + inherit 等待）
├─ preload.js             # contextBridge → window.cropper.*
├─ index.html             # 三栏 + 已保存列表面板 + CSP（最小权限，无任何 http(s)）
├─ styles.css             # 含 .emblem-plate 与 .hero-mask 的精确复刻
├─ renderer.js            # Canvas 裁切交互 + 预览 + 导出 + 已保存列表渲染/删除 + 院校计数
├─ lib/cropMath.js        # ★纯函数：坐标换算 / 比例锁定 / 遮罩 alpha
├─ lib/saveTarget.js      # ★纯函数：落盘路径解析 + id 白名单净化 + nextPhotoSeq + deleteStems
├─ lib/universitySource.js# ★纯函数：院校库候选链解析（readUnivFile / pickFirstNonEmpty / mergeUniversities）
├─ lib/autoCrop.js        # ★纯函数：掩膜包围盒 → 1:1 自动框选（渲染层「自动框选」与 scripts/batch-emblem.js 共用）
├─ scripts/batch-photo.js     # 批量导出背景：Mode A 整文件夹 → <id>-photo-1..N；Mode B 内置清单追加
├─ scripts/batch-emblem.js    # 批量导出校徽（自动框选 + 单张，无序号）
├─ scripts/scan-images.js     # 扫描「图片上传/」下所有图片的分辨率与体积（客观画质指标，需 electron.exe）
├─ test/cropMath.test.mjs # node:test 单测（零依赖）
├─ test/saveTarget.test.mjs   # 含写侧/删侧互逆性质测试
├─ test/universitySource.test.mjs # 院校候选链：回落 vs 并集、坏文件降级、备份文件不误命中
├─ test/dom-contract.test.mjs # ★renderer 引用的 DOM id 必须都在 index.html 里（防拼错静默失效）
├─ test/autoCrop.test.mjs
├─ test/csp.test.mjs      # CSP 静态守卫 + 抠图残留清扫断言
└─ README.md
```

> `lib/autoCrop.js` 是零依赖纯函数，被**两处**共用：渲染层的「自动框选」按钮（`window.AutoCrop`，仅校徽模式）
> 和 `scripts/batch-emblem.js` 的批量校徽自动取景。它与已下线的 AI 抠图**无关**，删掉会让批量脚本直接崩。

## 测试

```bat
C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test ^
  D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\uni-image-cropper\test\*.mjs
```

三个 `lib/*.js`（cropMath / saveTarget / autoCrop）都不 import 任何 Electron / DOM，
可被 `node --test` 直接加载（`main.js` 在 import 期就 `require('electron')`，
所以落盘路径逻辑刻意抽成纯函数才可测）。

- `maskAlphas(0.78) === { top: 0.351, mid: 0.858, bottom: 1, radial: 0.585 }`
  是「预览数值 = 主应用 v3.css calc」的硬证据。
- `resizeCrop` 的 32000 例属性测试（确定性 LCG，seed=20261001）覆盖贴边固定角 +
  越界指针 + 反向拖拽，任何一例比例断裂/越界/退化都会立刻失败。
- `autoCrop` 的 5000 例属性测试覆盖随机前景块 / 随机 opts，钉住「整数坐标 / 1:1 / 恒在图内 / 边长≥1」。
- `saveTarget` 的删除侧测试：stem 归一化、`seq=1` 连带旧命名、非法输入全拦截、
  以及「`resolveSaveTarget` 写出的文件名一定落在 `deleteStems` 命中集合里」的写/删互逆性质。
- `csp.test.mjs` 静态钉住 CSP：`fetch()` 受 `connect-src` 管辖（不是 `img-src`），
  **未**引入任何 `http(s)` 远端 / `script-src unsafe-inline`；
  并反向断言抠图时期放开的 `'wasm-unsafe-eval' / 'unsafe-eval' / blob: / worker-src / child-src / rmbg:`
  **一个都不许再出现**（防止将来有人手滑加回来），同时断言 `index.html` / `renderer.js` 里不再有任何抠图残留。

```bat
:: 语法自检
C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test ^
  D:\ForeEcho\WorkBuddy\2026-09-29-16-41-32\uni-image-cropper\test\*.mjs
```

## 注意

- 本工具**不修改** `study-planner/` 下任何文件（主应用侧的改动由使用者自行维护）。
- 目标目录用的是 `%APPDATA%` 下的路径，**不是**本工具自己的 `app.getPath('userData')`。
- 非默认窗口宽度（不等于 1180px）时，hero 会左右裁边，属预期行为。
