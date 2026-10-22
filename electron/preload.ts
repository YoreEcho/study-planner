/**
 * preload（架构 §1.4 / §8.9）
 * contextBridge 暴露 window.api：invoke(通道白名单校验) + on 事件订阅
 * 安全基线：contextIsolation:true + nodeIntegration:false + sandbox:false
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'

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
 * V3 新增 invoke 通道（共 51 项：院校 uni:* 14 + 学期 term:* 2 + 开机自启 app:* 2
 * + 窗口控制 4 + UI 偏好 2 + 自定义图片目录 app:* 1 + 节假日 holiday:* 3
 * + 专业 disc:* 3 + 新增院校 uni:* 1 +裁切工具 cropper:* 3 + 院校管理 uni:* 2
 * + 桌面挂件 widget:* 10 + 专注统计 focus:* 2 + 软科三榜同步 ranking:* 2）。
 * ⚠️ 数量并非无人看守：tests/qa/qa-v4-ipc-disc.test.ts 与 tests/v4-16-focus-card.test.ts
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
  'ui:getPrefs',
  'ui:setPrefs',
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
  'app:consumeInstallDonateFlag'
] as const

/** M→R 事件通道白名单（V2：2 → 3 个；冻结契约，同上） */
const EVENT_CHANNELS = ['reminder:show', 'app:activateEntry', 'ocr:progress'] as const

/**
 * V3 新增 M→R 事件（院校数据变更 → 渲染层重新拉取并换肤；窗口最大化状态变化 → 自绘标题栏图标同步）
 * V4.1 阶段 3 新增 widget:refresh（课程/计划变更 → 挂件重拉；唯一的新增通道，无高频轮询）
 * V4.1 阶段 4 新增 app:openSettings（挂件「设置」按钮 → 主窗口打开设置页）
 * V4.3 新增 app:openHome（挂件底栏「主界面」→ 主窗口关设置页并回到今日）
 * V4.14 新增 data:updated（挂件快捷添加落盘后 → 主窗口重拉，补上「挂件→主」这一侧）
 */
const V3_EVENT_CHANNELS = [
  'uni:updated',
  'win:maximizedChanged',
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
  'data:updated'
] as const

/** 运行时实际生效的全量白名单 */
const ALL_INVOKE_CHANNELS: readonly string[] = [...INVOKE_CHANNELS, ...V3_INVOKE_CHANNELS]
const ALL_EVENT_CHANNELS: readonly string[] = [...EVENT_CHANNELS, ...V3_EVENT_CHANNELS]

type InvokeChannel = (typeof INVOKE_CHANNELS)[number] | (typeof V3_INVOKE_CHANNELS)[number]
type EventChannel = (typeof EVENT_CHANNELS)[number] | (typeof V3_EVENT_CHANNELS)[number]

const api = {
  /** invoke 白名单校验：非白名单通道直接抛错 */
  invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    if (!ALL_INVOKE_CHANNELS.includes(channel)) {
      return Promise.reject(new Error(`非法 IPC 通道：${channel}`))
    }
    return ipcRenderer.invoke(channel as InvokeChannel, ...args)
  },
  /**
   * ★★ File.path 在 Electron 32 起被移除，渲染层拖拽拿不到绝对路径 =导入必然失败。
   *webUtils.getPathForFile 是官方替代：它把拖入的 File 对象换回磁盘绝对路径，
   * 且**同步**执行、不经 IPC 通道。
   * ⚠️ 刻意**不**加入 INVOKE_CHANNELS：那数组是 25 项冻结契约，
   *   任何增删都会撞 tests/qa/qa-v2-ipc.test.ts 的全量断言。
   * ⚠️ 必须 try/catch 包裹：非文件拖入（纯文本/URL）会抛，调用方据此回退到 file.name。
   */
  getPathForFile(file: File): string {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  /** 订阅 M→R 事件（白名单校验，返回取消订阅函数） */
  on(channel: string, callback: (payload: unknown) => void): () => void {
    if (!ALL_EVENT_CHANNELS.includes(channel)) {
      throw new Error(`非法事件通道：${channel}`)
    }
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown): void => callback(payload)
    ipcRenderer.on(channel as EventChannel, listener)
    return () => {
      ipcRenderer.removeListener(channel as EventChannel, listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
