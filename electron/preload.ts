/**
 * preload（架构 §1.4 / §8.9）
 * contextBridge 暴露 window.api：invoke(通道白名单校验) + on 事件订阅
 * 安全基线：contextIsolation:true + nodeIntegration:false + sandbox:false
 */
import { contextBridge, ipcRenderer } from 'electron'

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

/** V3 新增 invoke 通道（院校 uni:* 8 + 学期 term:* 2 + 开机自启 app:* 2 + 手填配色 3 + 窗口控制 4 + UI 偏好 2） */
const V3_INVOKE_CHANNELS = [
  'uni:today',
  'uni:list',
  'uni:replaceAll',
  'uni:importFile',
  'uni:pin',
  'uni:unpin',
  'uni:next',
  'uni:refreshImage',
  'uni:openLink',
  'term:get',
  'term:set',
  'app:getAutoLaunch',
  'app:setAutoLaunch',
  'uni:getBrandOverrides',
  'uni:setBrandOverride',
  'uni:clearBrandOverride',
  'win:minimize',
  'win:toggleMaximize',
  'win:close',
  'win:isMaximized',
  'ui:getPrefs',
  'ui:setPrefs'
] as const

/** M→R 事件通道白名单（V2：2 → 3 个；冻结契约，同上） */
const EVENT_CHANNELS = ['reminder:show', 'app:activateEntry', 'ocr:progress'] as const

/** V3 新增 M→R 事件（院校数据变更 → 渲染层重新拉取并换肤；窗口最大化状态变化 → 自绘标题栏图标同步） */
const V3_EVENT_CHANNELS = ['uni:updated', 'win:maximizedChanged'] as const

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
