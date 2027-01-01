/**
 * preload（架构 §1.4 / §8.9）
 * contextBridge 暴露 window.api：invoke(通道白名单校验) + on 事件订阅
 * 安全基线：contextIsolation:true + nodeIntegration:false + sandbox:true
 *
 * ★ V4.31：sandbox 由 false 改为 true（Electron 20+ 默认基线）。
 *   可行性依据见 docs/v4-28-sandbox-and-first-frame-research.md 任务 A。
 *   ⚠️ sandbox 下 preload 只能 require('electron') 白名单成员
 *     （contextBridge / ipcRenderer / webUtils 等），且**不能 require 本地模块**。
 *     本文件的 `./preloadApi` 依赖 esbuild --bundle 在编译期内联 → 产物里不存在
 *     本地 require，产物为 CJS（--format=cjs）→ 满足 sandbox 的 CJS 限制。
 *     ⚠️ 若将来改构建链（去掉 --bundle 或把 --format 改成 esm），sandbox 会直接崩。
 *     该约束已由 tests/desktop/sandbox.test.ts 钉为护栏。
 *
 * ★ V4.28：判定逻辑抽到 electron/preloadApi.ts（依赖注入的工厂），
 *   本文件只负责「接线」：注入 ipcRenderer / webUtils 与白名单。
 *   原因：本文件 import electron，vitest（environment:node）无法 import 它，
 *   导致「非白名单通道真的会被拒」此前只有源码文本断言、没有行为验证。
 *   抽出去之后 tests/desktop/preload-guard.test.ts 能在 node 环境真跑这些守卫。
 *   ⚠️ 通道清单（下面四个数组）仍然只在本文件里，是冻结契约。
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createRendererApi } from './preloadApi'

/**
 * R→M invoke 通道白名单（V2：20 → 25 个）
 * ⚠️ 既有 25 项为冻结契约：tests/qa/qa-v2-ipc.test.ts 对其做全量断言，禁止增删。
 *    V3 新增通道一律加入下方 V3_INVOKE_CHANNELS，运行时合并校验。
 */
const INVOKE_CHANNELS = [
  'plan:list',
  'plan:create',
  'plan:update',
  'plan:delete',
  'plan:bulkCreate',
  'course:list',
  'course:replaceAll',
  'course:delete',
  'days:list',
  'days:create',
  'days:update',
  'days:delete',
  'settings:get',
  'settings:set',
  'import:extractDoc',
  'import:parseCourseTable',
  'app:selectFile',
  'app:openUserDataFolder',
  'reminder:close',
  'reminder:focusEntry',
  'ocr:cancel',
  'app:importImage',
  'fav:list',
  'fav:add',
  'fav:remove'
] as const

/**
 * V3 新增 invoke 通道（共 63 项：院校 uni:* 14 + 学期 term:* 2 + 开机自启 app:* 2
 * + 窗口控制 5 + UI 偏好 2 + 自定义图片目录 app:* 1 + 打赏标记 app:consumeInstallDonateFlag 1
 * + 节假日 holiday:* 3
 * + 专业 disc:* 3 + 新增院校 uni:* 1 +裁切工具 cropper:* 3 + 院校管理 uni:* 2
 * + 桌面挂件 widget:* 12（V5.8 自定义拖动 begin/endDrag）+ 专注统计 focus:* 2 + 软科三榜同步 ranking:* 2
 * + 在线更新 online:* 7 + 系统明暗 theme:getSystem 1）。
 * ⚠️ 数量并非无人看守：tests/qa/qa-v4-ipc-disc.test.ts 与 tests/ui/focus-card.test.ts
 *   都对它做硬断言（追加通道必须同步改这两处的期望数），本注释与实际数组要一起改。
 *   上方 INVOKE_CHANNELS（25 项）仍是不可增删的冻结契约。
 */
const V3_INVOKE_CHANNELS = [
  'uni:today',
  'uni:list',
  // ★「所在学校」下拉需要**四专业院校并集**（新用户选学校要能选到所有专业的好学校），
  //   而 uni:list 硬编码当前专业、拿不到其它三个专业 → 单独开一个只读通道。
  //   返回校名数组（已按名去重）而非完整院校对象：调用方只要校名，
  //   避免跨专业 id 冲突（同校不同专业 id 不同）在渲染层被误当同一实体。
  //   ⚠️ 本注释里禁止出现方括号（含成对的左右括号）：QA 的 extractPreloadList
  //   用非贪婪到首个右方括号为止的正则抓数组体，注释里一个右方括号就会截断数组体
  //   （曾因此把通道数数错）。
  'uni:listAllNames',
  'uni:replaceAll',
  'uni:importFile',
  'uni:pin',
  'uni:unpin',
  'uni:next',
  'uni:nextBackground',
  'uni:openLink',
  'term:get',
  'term:set',
  'app:getAutoLaunch',
  'app:setAutoLaunch',
  'app:openUniImagesFolder',
  'uni:getBrandOverrides',
  'uni:setBrandOverride',
  'uni:clearBrandOverride',
  'uni:reloadImages',
  'win:minimize',
  'win:toggleMaximize',
  'win:close',
  'win:isMaximized',
  'win:isVisible',
  'ui:getPrefs',
  'ui:setPrefs',
  'theme:getSystem',
  'holiday:get',
  'holiday:setOverride',
  'holiday:clearOverride',
  'disc:list',
  'disc:get',
  'disc:switch',
  // V3.4：院校库可新增（写当前专业用户库）
  'uni:addUniversity',
  // V3.4：从设置页一键打开「院校图片裁切工具」（外部 Electron 应用）
  'cropper:getPath',
  'cropper:pickPath',
  'cropper:launch',
  // V4.1：院校库管理（切换是否参与每日轮换 / 删除用户自建院校）
  'uni:setRotation',
  'uni:removeUniversity',
  // V4.1 阶段 1：桌面挂件（透明置顶小窗）显示 / 隐藏 / 切换
  'widget:show',
  'widget:hide',
  'widget:toggle',
  // ===== V4.1 阶段 2~4：挂件位置记忆 / 折叠 / 输入态 / 入口 =====
  // 保存拖动或缩放后的窗口位置尺寸（渲染层在 move/resize 结束后调用）
  'widget:saveBounds',
  // 折叠 / 展开（主进程负责换 minHeight 档位并落盘 collapsed）
  'widget:setCollapsed',
  // ★ 冲突②：展开输入态时 setFocusable(true)+focus()，收起后立即复原 false
  'widget:setInputMode',
  // 唤起主窗口。V4.3 起带参：settings 打开设置页（头部 ⚙），
  // main 回到今日主页（底栏「主界面」）。
  // ★ 参数化而非两个通道：唤起窗口的样板完全相同，拆两个通道必然有一份漏掉 restore
  // ★ 注释里禁止出现单引号包着的字面量：QA 的 extractPreloadList 是纯正则抓
  //   'xxx'，会把注释里的引号内容当成通道数出来（曾因此 46 项被数成 48 项）。
  'widget:openSettings',
  // 「重置位置」：清空持久化坐标并回落到稿子默认位置
  'widget:resetPos',
  // 主界面数据变更→ 广播 widget:refresh 让挂件重拉（阶段 3 刷新机制）
  'widget:notifyRefresh',
  // 模块勾选变化后请求窗口贴合内容高度（三模块全关时不留一大块空白）
  'widget:autoFit',
  // V5.8：自定义拖动起止（把指针位移交给主进程逐帧 setPosition，规避 app-region 失效）
  'widget:beginDrag',
  'widget:endDrag',
  // V4.16：专注时长统计（挂件专注计时 session 落盘 / 主界面拉全表）。
  // focus:add 落盘成功后广播 data:updated，主界面 refreshAll 重拉即刷新图表。
  'focus:add',
  'focus:list',
  // V4.18 第 2 期：软科三榜年度同步（主进程唯一出网点）。渲染层 CSP 是 default-src
  // self，fetch 会被拦，故同步只能放主进程用 net.fetch 跑；失败静默降级保留原文件。
  'ranking:sync',
  'ranking:status',
  // V4.27 打赏：安装完成标记的一次性消费。NSIS 每次安装结束在安装目录落
  // .fresh-install 标记，应用启动后渲染层调一次本通道 → 主进程读删并返回是否命中
  // → 命中则弹打赏窗。放 V3 清单：25 项冻结区不新增（C2）。
  'app:consumeInstallDonateFlag',
  'online:getState',
  'online:setPrefs',
  'online:checkFrontier',
  'online:checkAppUpdate',
  'online:downloadAppUpdate',
  'online:cancelAppUpdate',
  'online:installAppUpdate'
] as const

/** M→R 事件通道白名单（V2：2 → 3 个；冻结契约，同上） */
const EVENT_CHANNELS = ['reminder:show', 'app:activateEntry', 'ocr:progress'] as const

/**
 * V3 新增 M→R 事件（院校数据变更 → 渲染层重新拉取并换肤；窗口最大化状态变化 → 自绘标题栏图标同步）
 * V4.1 阶段 3 新增 widget:refresh（课程/计划变更 → 挂件重拉；唯一的新增通道，无高频轮询）
 * V4.1 阶段 4 新增 app:openSettings（挂件「设置」按钮 → 主窗口打开设置页）
 * V4.3 新增 app:openHome（挂件底栏「主界面」→ 主窗口关设置页并回到今日）
 * V4.14 新增 data:updated（挂件快捷添加落盘后 → 主窗口重拉，补上「挂件→主」这一侧）
 * V6 新增 win:visibilityChanged，主窗口显示、隐藏、最小化和还原时通知轮播逻辑。
 * V5.5 新增 theme:changed（主进程 nativeTheme 的真实系统明暗 → 主窗口与挂件同步）
 */
const V3_EVENT_CHANNELS = [
  'uni:updated',
  'win:maximizedChanged',
  'win:visibilityChanged',
  'widget:refresh',
  'app:openSettings',
  'app:openHome',
  // ★ 与 widget:refresh 是**相反方向**、不可互换的一对：
  //   widget:refresh = 主→挂件（主窗口写完数据通知挂件重拉）；
  //   data:updated   = 挂件→主（挂件写完数据通知主窗口重拉）。
  //   根因：7 个写入 handler（plan:create/update/delete/bulkCreate + days:create/update/delete）
  //   原先只落盘不通知，而主窗口的 plans/days 是 React state、只在挂载时拉一次，
  //   于是挂件快捷添加后主界面停在旧数据，直到用户手动重载才同步。
  //   ⚠️ 只发主窗口，**不发挂件**：挂件自己写完已经 void load()，再发一份会 double load。
  //   ⚠️ 不得并入冻结的 EVENT_CHANNELS（恒 3 项，qa-v4-ipc-disc 硬断言）。
  'data:updated',
  'online:updated',
  'theme:changed'
] as const

/** 运行时实际生效的全量白名单 */
const ALL_INVOKE_CHANNELS: readonly string[] = [...INVOKE_CHANNELS, ...V3_INVOKE_CHANNELS]
const ALL_EVENT_CHANNELS: readonly string[] = [...EVENT_CHANNELS, ...V3_EVENT_CHANNELS]

type InvokeChannel = (typeof INVOKE_CHANNELS)[number] | (typeof V3_INVOKE_CHANNELS)[number]
type EventChannel = (typeof EVENT_CHANNELS)[number] | (typeof V3_EVENT_CHANNELS)[number]

/**
 * ★ 白名单守卫（真实生效，不是死代码）
 *
 * 这两个谓词会被原样传给 createRendererApi，工厂内部用它们做放行判定。
 * 写法上刻意保留 `ALL_INVOKE_CHANNELS.includes(channel)` /
 * `ALL_EVENT_CHANNELS.includes(channel)` 的字面量形态：
 * tests/qa/qa-v413-security-hardening.test.ts 用它断言「preload 暴露面不得被悄悄放大」，
 * 若把判定搬走而不留这两个字面量，那条护栏会假红。
 */
const isInvokeAllowed = (channel: string): boolean => ALL_INVOKE_CHANNELS.includes(channel)
const isEventAllowed = (channel: string): boolean => ALL_EVENT_CHANNELS.includes(channel)

/**
 * api 对象 = createRendererApi(deps, options)：
 *   deps   —— electron 侧的真实能力（ipcRenderer.invoke / ipcRenderer.on+removeListener / webUtils.getPathForFile）
 *   options—— 白名单与两个守卫谓词
 * 判定逻辑本身在 electron/preloadApi.ts（可被 node 环境单测直接 import 并真跑）。
 */
const api = createRendererApi(
  {
    invoke: (channel: string, ...args: unknown[]): Promise<unknown> =>
      ipcRenderer.invoke(channel as InvokeChannel, ...args),
    on: (channel: string, listener: (payload: unknown) => void): (() => void) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void => listener(payload)
      ipcRenderer.on(channel as EventChannel, wrapped)
      return () => {
        ipcRenderer.removeListener(channel as EventChannel, wrapped)
      }
    },
    getPathForFile: (file: unknown): string => webUtils.getPathForFile(file as File)
  },
  {
    invokeChannels: ALL_INVOKE_CHANNELS,
    eventChannels: ALL_EVENT_CHANNELS,
    isInvokeAllowed,
    isEventAllowed,
    // ⚠️ 报错文案写在本文件（而非只存在于 preloadApi.ts）：
    //   tests/qa/qa-v413-security-hardening.test.ts 直接在 preload.ts 源码里
    //   断言 '非法 IPC 通道' / '非法事件通道' 两个字面量存在（暴露面护栏）。
    invokeErrorPrefix: '非法 IPC 通道：',
    eventErrorPrefix: '非法事件通道：'
  }
)

contextBridge.exposeInMainWorld('api', api)
