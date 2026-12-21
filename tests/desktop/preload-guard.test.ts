/**
 * V4.28 · preload IPC 白名单的**行为**测试（硬约束 C2 的行为层护栏）
 *
 * 背景（外部代码审查结论）：
 *   此前 C2（preload IPC 通道白名单）只有**源码文本断言**保护 ——
 *   tests/qa/qa-v413-security-hardening.test.ts 只检查 electron/preload.ts 里
 *   有没有 'ALL_INVOKE_CHANNELS.includes(channel)' / '非法 IPC 通道' 这两串字面量，
 *   **没有任何一条测试验证「调用非白名单通道真的会被拒、且不会被转发」**。
 *
 * 本文件补上这一层：
 *   ① 真跑 electron/preloadApi.ts 的 createRendererApi（零 electron 依赖，node 环境可 import）；
 *   ② 用假 deps 验证放行 / 拒绝 / 退订 / getPathForFile 回退的真实行为；
 *   ③ 从 electron/preload.ts 源码抓**真实**通道清单喂给工厂，
 *      把 C2 的计数（25 / 52 / 3 / 6）在行为层再钉一遍。
 *
 * ⚠️ 本文件**不 import electron**（仓库 vitest 是 environment:'node'，
 *    electron 包的具名导入在 plain node 下不可用；测试环境虽被 vite alias 到
 *    tests/electron-stub.ts，但那条路径无法真实验证 preload 的守卫接线）。
 *    故 preloadApi.ts 必须保持零 electron 依赖 —— 这是本测试能存在的前提。
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRendererApi, type PreloadApiDeps, type PreloadApiOptions } from '../../electron/preloadApi'

import { REPO_ROOT } from '../paths'
const ROOT = path.resolve(REPO_ROOT)

/**
 * 从 electron/preload.ts 源码抓指定常量数组的字符串字面量列表。
 * 写法复用 tests/qa/qa-v4-ipc-disc.test.ts 的 extractPreloadList：
 *   ① 正则 `const ${varName} = \[([^\]]*)\]` 抓数组体；
 *   ② **先剥 `//` 行注释再数引号** —— 注释里出现的引号内容（如 'settings'）
 *      会被朴素 /'([^']+)'/g 当成通道，导致计数虚高。
 *   ③ 数组体内**不得出现方括号**（含注释里），否则数组体被正则截断 → 计数假红。
 */
function extractPreloadList (preloadSrc: string, varName: string): string[] {
  const m = preloadSrc.match(new RegExp(`const ${varName} = \\[([^\\]]*)\\]`))
  expect(m, `preload.ts 应包含 ${varName} 数组`).toBeTruthy()
  const body = m![1]!.replace(/\/\/[^\n]*/g, '')
  return Array.from(body.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
}

const preloadSrc = readFileSync(path.join(ROOT, 'electron', 'preload.ts'), 'utf8')

/** 假 deps：记录一切被调用到的行为，供断言「放行 / 拒绝 / 转发」 */
function makeDeps (overrides: Partial<PreloadApiDeps> = {}): PreloadApiDeps & {
  invokeSpy: ReturnType<typeof vi.fn>
  onSpy: ReturnType<typeof vi.fn>
  removeListenerSpy: ReturnType<typeof vi.fn>
  getPathForFileSpy: ReturnType<typeof vi.fn>
} {
  const invokeSpy = vi.fn(async (_channel: string, ..._args: unknown[]) => 'ipc-result')
  const removeListenerSpy = vi.fn()
  const onSpy = vi.fn((_channel: string, _listener: (payload: unknown) => void) => () => {
    removeListenerSpy(_channel)
  })
  const getPathForFileSpy = vi.fn((_file: unknown) => 'D:\\fake\\path.txt')
  return {
    invoke: invokeSpy as unknown as PreloadApiDeps['invoke'],
    on: onSpy as unknown as PreloadApiDeps['on'],
    getPathForFile: (overrides.getPathForFile ?? getPathForFileSpy) as unknown as PreloadApiDeps['getPathForFile'],
    invokeSpy,
    onSpy,
    removeListenerSpy,
    getPathForFileSpy
  }
}

/** 常用 options：白名单里放 2 个 invoke 通道 + 2 个事件通道 */
function makeOptions (overrides: Partial<PreloadApiOptions> = {}): PreloadApiOptions {
  return {
    invokeChannels: ['plan:list', 'app:consumeInstallDonateFlag'],
    eventChannels: ['reminder:show', 'data:updated'],
    ...overrides
  }
}

describe('V4.28 · preload IPC 白名单行为（invoke）', () => {
  it('白名单内的通道被放行：channel 与 args 原样透传给 deps.invoke', async () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    const result = await api.invoke('plan:list', { id: 1 }, 'extra')

    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
    expect(deps.invokeSpy).toHaveBeenCalledWith('plan:list', { id: 1 }, 'extra')
    expect(result).toBe('ipc-result')
  })

  it('★★ 非白名单通道被 reject，且**一次都没有转发给 deps.invoke**', async () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    await expect(api.invoke('evil:channel')).rejects.toThrow(/非法 IPC 通道/)

    // 关键：不能既 reject 又转发 —— 转发即意味着白名单形同虚设
    expect(deps.invokeSpy).not.toHaveBeenCalled()
  })

  it('★ 非法通道的报错消息里包含通道名（便于定位是哪条通道越界）', async () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    const err = await api.invoke('evil:channel').then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain('evil:channel')
    expect((err as Error).message).toMatch(/非法 IPC 通道/)
  })

  it('★★ 非法 invoke 必须是 **reject 而非同步 throw**（调用语句本身不抛）', async () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    // 这一行本身绝不能抛异常：抛了就说明实现是同步 throw，
    // 调用方 `api.invoke(..).catch(..)` 的链式写法会被同步异常穿透。
    // ⚠️ 必须在同一个同步块内把 rejection handler 接上，否则被拒的 promise
    //    会先被 node 判成 unhandledRejection（vitest 会因此报失败）。
    let p: Promise<unknown> | null = null
    expect(() => {
      p = api.invoke('bad')
    }).not.toThrow()

    // 错误必须能从 await 出来的 promise 里取到
    expect(p).toBeInstanceOf(Promise)
    await expect(p!).rejects.toThrow(/非法 IPC 通道/)
    expect(deps.invokeSpy).not.toHaveBeenCalled()
  })
})

describe('V4.28 · preload IPC 白名单行为（事件订阅）', () => {
  it('白名单内的事件通道可订阅，返回取消订阅函数；调用它会触发 deps 的 removeListener', () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    const unsubscribe = api.on('reminder:show', () => {})

    expect(deps.onSpy).toHaveBeenCalledTimes(1)
    expect(deps.onSpy.mock.calls[0]![0]).toBe('reminder:show')
    expect(typeof unsubscribe).toBe('function')

    unsubscribe()

    expect(deps.removeListenerSpy).toHaveBeenCalledTimes(1)
    expect(deps.removeListenerSpy.mock.calls[0]![0]).toBe('reminder:show')
  })

  it('★★ 非白名单事件通道被**同步 throw**（订阅是同步动作，没有 promise 可返回）', () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    expect(() => api.on('bad', () => {})).toThrow(/非法事件通道/)

    // 拒绝时不得有任何订阅动作
    expect(deps.onSpy).not.toHaveBeenCalled()
  })

  it('★ 非法事件通道的报错消息里包含通道名', () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    expect(() => api.on('bad:event', () => {})).toThrow(/bad:event/)
  })
})

describe('V4.28 · getPathForFile 的同步暴露面', () => {
  it('deps 正常返回路径 → 原样透传', () => {
    const deps = makeDeps()
    const api = createRendererApi(deps, makeOptions())

    const file = { name: 'a.txt' } as unknown as File
    expect(api.getPathForFile(file)).toBe('D:\\fake\\path.txt')
    expect(deps.getPathForFileSpy).toHaveBeenCalledTimes(1)
  })

  it('deps 抛异常（非文件拖入）→ 返回空串，不外泄异常', () => {
    const deps = makeDeps({
      getPathForFile: () => {
        throw new Error('not a file')
      }
    })
    const api = createRendererApi(deps, makeOptions())

    const file = { name: 'x' } as unknown as File
    expect(() => api.getPathForFile(file)).not.toThrow()
    expect(api.getPathForFile(file)).toBe('')
  })
})

describe('V4.28 · 真实白名单内容验证（从 electron/preload.ts 抓真实清单喂给工厂）', () => {
  const invokeList = extractPreloadList(preloadSrc, 'INVOKE_CHANNELS')
  const v3InvokeList = extractPreloadList(preloadSrc, 'V3_INVOKE_CHANNELS')
  const eventList = extractPreloadList(preloadSrc, 'EVENT_CHANNELS')
  const v3EventList = extractPreloadList(preloadSrc, 'V3_EVENT_CHANNELS')

  /**
   * 计数哨兵（**不是**权威校验，权威在 `tests/qa/qa-channel-parity.test.ts` 的集合比对）。
   *
   * 为什么写成对象整体比对而不是四条 `toHaveLength`：分开断言时，失败信息只是
   * 「expected 26 to be 25」，读者还得自己翻是哪一组变了；整体比对会直接给出
   * `{INVOKE: 26, V3_INVOKE: 52, …} vs {INVOKE: 25, …}`，一眼看出变化发生在哪个桶。
   *
   * 提醒：这四个数字**允许**因为增删通道而变，但改数字之前必须先让 parity 测试全绿
   * —— 否则就只是把护栏调教成它想看到的答案。
   */
  it('C2 计数哨兵：INVOKE 25 / V3_INVOKE 61 / EVENT 3 / V3_EVENT 8', () => {
    expect(
      {
        INVOKE: invokeList.length,
        V3_INVOKE: v3InvokeList.length,
        EVENT: eventList.length,
        V3_EVENT: v3EventList.length
      },
      'preload 通道数发生变化：先确认 qa-channel-parity 全绿，再同步本处与 qa-v2-ipc 的冻结名单'
    // 59 → 61：V5.8 新增 widget:beginDrag / widget:endDrag 自定义挂件拖动
    ).toEqual({ INVOKE: 25, V3_INVOKE: 61, EVENT: 3, V3_EVENT: 8 })
  })

  it('真实清单构造的 api：plan:list（冻结区）被放行', async () => {
    const deps = makeDeps()
    const api = createRendererApi(
      deps,
      makeOptions({
        invokeChannels: [...invokeList, ...v3InvokeList],
        eventChannels: [...eventList, ...v3EventList]
      })
    )

    await expect(api.invoke('plan:list')).resolves.toBe('ipc-result')
    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
  })

  it('真实清单构造的 api：app:consumeInstallDonateFlag（V4.27 可追加通道）被放行', async () => {
    const deps = makeDeps()
    const api = createRendererApi(
      deps,
      makeOptions({
        invokeChannels: [...invokeList, ...v3InvokeList],
        eventChannels: [...eventList, ...v3EventList]
      })
    )

    expect(v3InvokeList).toContain('app:consumeInstallDonateFlag')
    await expect(api.invoke('app:consumeInstallDonateFlag')).resolves.toBe('ipc-result')
    expect(deps.invokeSpy).toHaveBeenCalledTimes(1)
  })

  it('真实清单构造的 api：这两个 invoke 通道都**不在**事件白名单里 → 事件订阅被拒', () => {
    const deps = makeDeps()
    const api = createRendererApi(
      deps,
      makeOptions({
        invokeChannels: [...invokeList, ...v3InvokeList],
        eventChannels: [...eventList, ...v3EventList]
      })
    )

    expect(eventList).not.toContain('plan:list')
    expect([...eventList, ...v3EventList]).not.toContain('app:consumeInstallDonateFlag')

    expect(() => api.on('plan:list', () => {})).toThrow(/非法事件通道/)
    expect(() => api.on('app:consumeInstallDonateFlag', () => {})).toThrow(/非法事件通道/)
    expect(deps.onSpy).not.toHaveBeenCalled()
  })

  it('真实清单构造的 api：清单外的通道被拒且不转发', async () => {
    const deps = makeDeps()
    const api = createRendererApi(
      deps,
      makeOptions({
        invokeChannels: [...invokeList, ...v3InvokeList],
        eventChannels: [...eventList, ...v3EventList]
      })
    )

    await expect(api.invoke('evil:channel')).rejects.toThrow(/非法 IPC 通道/)
    expect(deps.invokeSpy).not.toHaveBeenCalled()
  })
})

describe('V4.28 · preload.ts 接线护栏（守卫谓词真的在用，不是死代码）', () => {
  it('preload.ts 仍保留 QA 依赖的两段字面量', () => {
    expect(preloadSrc).toContain('ALL_INVOKE_CHANNELS.includes(channel)')
    expect(preloadSrc).toContain('ALL_EVENT_CHANNELS.includes(channel)')
    expect(preloadSrc).toContain('非法 IPC 通道')
    expect(preloadSrc).toContain('非法事件通道')
  })

  it('preload.ts 通过 createRendererApi 构造 api，且把两个守卫谓词传了进去', () => {
    expect(preloadSrc).toContain('createRendererApi(')
    expect(preloadSrc).toContain('isInvokeAllowed')
    expect(preloadSrc).toContain('isEventAllowed')
    expect(preloadSrc).toContain('contextBridge.exposeInMainWorld(\'api\', api)')
  })

  it('preloadApi.ts 不 import electron（否则 node 环境无法单测）', () => {
    const apiSrc = readFileSync(path.join(ROOT, 'electron', 'preloadApi.ts'), 'utf8')
    expect(apiSrc).not.toMatch(/from\s+'electron'/)
    expect(apiSrc).not.toMatch(/require\(['"]electron['"]\)/)
  })
})
