/**
 * preload 暴露面工厂（V4.28）
 *
 * 为什么要抽出来：
 *   `electron/preload.ts` 里 import 了 electron（contextBridge / ipcRenderer / webUtils），
 *   而本仓库 vitest 是 `environment: 'node'`、没装 jsdom/happy-dom，
 *   所以 preload.ts 没法被单测直接 import —— 于是白名单校验「非白名单通道真的会被拒」
 *   这件事历史上只被**源码文本断言**保护（qa-v413 只查 preload.ts 里有没有那两串字面量），
 *   没人验证过行为。
 *
 *   本模块把 api 对象的构造逻辑抽成**依赖注入**的工厂：判定逻辑与 electron 完全解耦，
 *   单测能在 node 环境用假 deps 真跑它（tests/desktop/preload-guard.test.ts）。
 *
 * ⚠️ 本模块**不 import electron**（import 了就没法在 node 环境单测了）。
 * ⚠️ 本模块**不含任何通道名**：通道清单是冻结契约，只存在于 electron/preload.ts。
 */

/** 工厂所需的外部能力（由 electron/preload.ts 注入真实实现，测试注入假实现） */
export interface PreloadApiDeps {
  /** 真正发起 IPC 调用（被白名单放行后才会被调用） */
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  /**
   * 订阅主进程推送事件；返回**取消订阅函数**。
   * 取消订阅动作（含 removeListener）由 deps 内部完成，
   * 工厂只负责把「白名单放行」与「订阅/退订的接线」串起来。
   */
  on: (channel: string, listener: (payload: unknown) => void) => () => void
  /** File 对象 → 磁盘绝对路径（Electron 32+ 官方替代 File.path） */
  getPathForFile: (file: unknown) => string
}

/** 工厂的白名单与文案配置 */
export interface PreloadApiOptions {
  /** invoke 白名单（放行通道全集）；未提供 isInvokeAllowed 时作为唯一判据 */
  invokeChannels: readonly string[]
  /** 事件白名单（放行通道全集）；未提供 isEventAllowed 时作为唯一判据 */
  eventChannels: readonly string[]
  /**
   * 自定义 invoke 放行判定。缺省用 `invokeChannels.includes(channel)`。
   * preload.ts 传的是真实守卫 `ALL_INVOKE_CHANNELS.includes(channel)`。
   */
  isInvokeAllowed?: (channel: string) => boolean
  /**
   * 自定义事件放行判定。缺省用 `eventChannels.includes(channel)`。
   * preload.ts 传的是真实守卫 `ALL_EVENT_CHANNELS.includes(channel)`。
   */
  isEventAllowed?: (channel: string) => boolean
  /** 非法 invoke 通道的报错前缀（默认「非法 IPC 通道：」，错误消息 = 前缀 + 通道名） */
  invokeErrorPrefix?: string
  /** 非法事件通道的报错前缀（默认「非法事件通道：」，错误消息 = 前缀 + 通道名） */
  eventErrorPrefix?: string
}

/** 暴露给渲染层的 window.api 形状 */
export interface RendererApi {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, callback: (payload: unknown) => void): () => void
  getPathForFile(file: File): string
}

/**
 * 构造渲染层可用的 api 对象。
 *
 * ★ 非法 invoke 通道必须是 **reject 而不是同步 throw**：
 *   调用方（src/ipc.ts 的 invokeTyped）是 `await api.invoke(...)` + `.catch()` 的异步写法。
 *   同步 throw 会在「promise 还没产生」时就炸掉 —— 调用方拿不到 promise，
 *   只能靠 try/catch 包住调用语句；一旦调用方写成 `api.invoke(..).catch(..)`
 *   （不 await、直接链式），同步 throw 会变成**同步异常穿透**，而不是被 catch 接住的 rejection。
 *   返回 rejected promise 才能保证「非法通道」永远是异步失败，可被 await / .catch / .rejects 观测。
 *   （事件通道相反：非法订阅必须同步 throw —— 订阅是同步动作，没有 promise 可返回。）
 */
export function createRendererApi(deps: PreloadApiDeps, options: PreloadApiOptions): RendererApi {
  const isInvokeAllowed =
    options.isInvokeAllowed ?? ((channel: string): boolean => options.invokeChannels.includes(channel))
  const isEventAllowed =
    options.isEventAllowed ?? ((channel: string): boolean => options.eventChannels.includes(channel))
  const invokeErrorPrefix = options.invokeErrorPrefix ?? '非法 IPC 通道：'
  const eventErrorPrefix = options.eventErrorPrefix ?? '非法事件通道：'

  return {
    /** invoke 白名单校验：非白名单通道直接 reject（**不发起任何 IPC**） */
    invoke(channel: string, ...args: unknown[]): Promise<unknown> {
      if (!isInvokeAllowed(channel)) {
        return Promise.reject(new Error(`${invokeErrorPrefix}${channel}`))
      }
      return deps.invoke(channel, ...args)
    },
    /** 订阅 M→R 事件（白名单校验，非法通道同步 throw；返回取消订阅函数） */
    on(channel: string, callback: (payload: unknown) => void): () => void {
      if (!isEventAllowed(channel)) {
        throw new Error(`${eventErrorPrefix}${channel}`)
      }
      return deps.on(channel, callback)
    },
    /**
     * ★★ File.path 在 Electron 32 起被移除，渲染层拖拽拿不到绝对路径 = 导入必然失败。
     *   webUtils.getPathForFile 是官方替代：同步执行、不经 IPC 通道。
     *   ⚠️ 必须 try/catch 包裹：非文件拖入（纯文本/URL）会抛，调用方据此回退到 file.name。
     */
    getPathForFile(file: File): string {
      try {
        return deps.getPathForFile(file)
      } catch {
        return ''
      }
    }
  }
}
