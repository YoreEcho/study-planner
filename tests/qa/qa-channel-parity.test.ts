/**
 * IPC 通道一致性守卫（对应 2026-12 静态审查第 5 条）
 *
 * ── 问题 ────────────────────────────────────────────────────────────────
 * 通道名散在三处：`electron/preload.ts` 的白名单数组、`electron/ipc.ts` 的
 * `handle('…')` 注册、以及若干 QA 测试里**硬编码的数量断言**。历史做法是
 * 「新增通道时记得改三处」，一旦漏改，症状分成两种、都很隐蔽：
 *   · 白名单加了、handler 没加 → 渲染层调用永远 reject（用户侧表现为「点了没反应」）；
 *   · handler 加了、白名单没加 → 功能在国内环境永远调不到（表现为「这功能没做吧」）。
 * 两种都不会让既有测试变红，因为没有人真的去比对这两个集合。
 *
 * ── 做法（不重构生产代码，只加守卫）──────────────────────────────────────
 * 本测试**直接解析源文件**，把两边集合求出来逐项比对：
 *   · 白名单侧：preload.ts 里四个 `const … = [ … ] as const` 数组；
 *   · 注册侧：ipc.ts 里所有 `handle('…')` 字面量调用；
 *   · 事件侧：ipc.ts 里所有 `webContents.send('…')` 必须都在事件白名单内。
 *
 * 为什么不在生产代码里抽一个共享常量模块：preload.ts 的四个数组被多条既有 QA
 * 用正则抓取并做**数量**断言（`extractPreloadList` 等），把它们搬走会让那些护栏
 * 集体假红/假绿。守卫的价值来自「两个独立来源互相印证」，抽成同一个来源反而
 * 丧失交叉验证能力。
 *
 * ⚠️ 注释剥离必须按 `\r?\n` 切行：本仓库源文件是 CRLF，若用 `split('\n')`，
 *    行尾的 `\r` 会让 `.` 无法匹配到串尾、`//` 注释整段留下来，
 *    于是注释里被引号包着的示例通道名会被当成真通道（本测试初版就踩过）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '../..')

/** 读源码并剥掉块注释与行注释（保留代码行结构） */
function readStripped(rel: string): string {
  const raw = fs.readFileSync(path.join(ROOT, rel), 'utf-8')
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, ''))
    .join('\n')
}

/** 抓 `const NAME = [ … ] as const` 数组体里的字符串字面量 */
function extractChannelArray(src: string, name: string): string[] {
  const start = src.indexOf(`const ${name} = [`)
  if (start < 0) throw new Error(`preload.ts 里找不到 ${name} 数组声明`)
  const end = src.indexOf('] as const', start)
  if (end < 0) throw new Error(`${name} 数组没有 ] as const 收尾`)
  return [...src.slice(start, end).matchAll(/'([^']+)'/g)].map((m) => m[1]!)
}

const preload = readStripped('electron/preload.ts')
const ipc = readStripped('electron/ipc.ts')

/**
 * 主进程侧 **全部** 源文件（ipc.ts 之外还有 main.ts：窗口最大化状态、
 * 「挂件→主窗口打开设置页」两条事件都在那里 send，只扫 ipc.ts 会误判成死通道）。
 */
const mainProcessSources = fs
  .readdirSync(path.join(ROOT, 'electron'))
  .filter((f) => f.endsWith('.ts') && f !== 'preload.ts' && f !== 'preloadApi.ts')
  .map((f) => readStripped(`electron/${f}`))

/** 渲染层可 invoke 的全集（25 项冻结区 + V3 追加区） */
const invokeWhitelist = [
  ...extractChannelArray(preload, 'INVOKE_CHANNELS'),
  ...extractChannelArray(preload, 'V3_INVOKE_CHANNELS')
]
/** 渲染层可订阅的事件全集 */
const eventWhitelist = [
  ...extractChannelArray(preload, 'EVENT_CHANNELS'),
  ...extractChannelArray(preload, 'V3_EVENT_CHANNELS')
]
/** 主进程真正注册的 handler（只认代码里的字面量调用，不认注释） */
const registeredHandlers = [...ipc.matchAll(/^\s*handle\('([^']+)'/gm)].map((m) => m[1]!)
/** 主进程真正发出的 M→R 事件（跨全部主进程源文件收集） */
const sentEvents = [
  ...new Set(
    mainProcessSources.flatMap((src) =>
      [...src.matchAll(/webContents\.send\('([^']+)'/g)].map((m) => m[1]!)
    )
  )
]

describe('preload 白名单 ↔ ipc handler 注册一致性', () => {
  it('解析结果自洽：两侧都非空、且不含重复通道（注释没被误当通道）', () => {
    expect(invokeWhitelist.length).toBeGreaterThan(50)
    expect(registeredHandlers.length).toBeGreaterThan(50)
    expect(new Set(invokeWhitelist).size).toBe(invokeWhitelist.length)
    expect(new Set(registeredHandlers).size).toBe(registeredHandlers.length)
    // 注释剥离的回归点：这几个词只出现在注释里，绝不能进集合
    for (const fake of ['xxx', 'channel', 'ipc-channel']) {
      expect(invokeWhitelist).not.toContain(fake)
    }
  })

  it('★ 每个已注册的 handler 都必须在白名单里（漏了 → 渲染层永远 reject）', () => {
    const missing = registeredHandlers.filter((c) => !invokeWhitelist.includes(c)).sort()
    expect(missing, `以下通道已在 ipc.ts 注册，但不在 preload 白名单：${missing.join(', ')}`).toEqual([])
  })

  it('★ 白名单里的每个通道都必须有 handler（漏了 → 调用必然失败且无提示）', () => {
    const orphan = invokeWhitelist.filter((c) => !registeredHandlers.includes(c)).sort()
    expect(orphan, `以下通道在白名单里，但 ipc.ts 没有对应 handler：${orphan.join(', ')}`).toEqual([])
  })

  it('数量相等（上两条的等价结论，单列出来便于一眼看出偏差）', () => {
    expect(invokeWhitelist.length).toBe(registeredHandlers.length)
  })

  it('★ 主进程发出的每个事件都必须在事件白名单里（否则渲染层订阅不到，静默丢消息）', () => {
    const notWhitelisted = sentEvents.filter((c) => !eventWhitelist.includes(c)).sort()
    expect(notWhitelisted, `以下事件被 send 了但不在事件白名单：${notWhitelisted.join(', ')}`).toEqual([])
  })

  it('事件白名单里的通道都有发送方（避免「订阅了但没人发」的死通道）', () => {
    const neverSent = eventWhitelist.filter((c) => !sentEvents.includes(c)).sort()
    expect(neverSent, `以下事件在白名单里但 ipc.ts 从不 send：${neverSent.join(', ')}`).toEqual([])
  })
})
