/**
 * QA V2 补充测试：IPC 三方一致性抽查（V2 新增 6 通道，架构 v2 §5）
 * preload 白名单（electron/preload.ts）↔ 渲染层封装（src/ipc.ts）↔ 主进程 handler（electron/ipc.ts）
 * preload 常量未导出 → 按清单「三方一致性抽查」口径采用静态源码解析校验。
 * 新增 6 通道 = 5 个 R→M invoke（ocr:cancel / app:importImage / fav:list / fav:add / fav:remove）
 *            + 1 个 M→R 事件（ocr:progress）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const read = (rel: string): string => fs.readFileSync(path.resolve(qaRoot, rel), 'utf-8')
const preloadSrc = read('../../electron/preload.ts')
const rendererSrc = read('../../src/ipc.ts')
const mainSrc = read('../../electron/ipc.ts')

const NEW_INVOKE = ['ocr:cancel', 'app:importImage', 'fav:list', 'fav:add', 'fav:remove'] as const
const NEW_EVENT = ['ocr:progress'] as const

/** preload.ts 完整 25 通道 invoke 白名单（V1 20 + V2 5，与 preload 源码逐字对应） */
const EXPECTED_INVOKE = [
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
]

/** 从 preload.ts 源码中解析指定常量数组的字符串字面量列表 */
function extractPreloadList(varName: string): string[] {
  const m = preloadSrc.match(new RegExp(`const ${varName} = \\[([^\\]]*)\\]`))
  expect(m, `preload.ts 应包含 ${varName} 数组`).toBeTruthy()
  return Array.from(m![1]!.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
}

describe('QA-V2-ipc preload 白名单完整性', () => {
  it('INVOKE_CHANNELS 逐项等于 25 通道全集（V1 20 未丢失 + V2 5 新增），顺序无关', () => {
    const list = extractPreloadList('INVOKE_CHANNELS')
    expect(list).toHaveLength(25)
    expect([...list].sort()).toEqual([...EXPECTED_INVOKE].sort())
    for (const ch of NEW_INVOKE) expect(list).toContain(ch)
  })

  it('EVENT_CHANNELS = 3 通道（V1 2 + V2 ocr:progress）', () => {
    const list = extractPreloadList('EVENT_CHANNELS')
    expect([...list].sort()).toEqual(['app:activateEntry', 'ocr:progress', 'reminder:show'])
    for (const ch of NEW_EVENT) expect(list).toContain(ch)
  })
})

describe('QA-V2-ipc 渲染层封装一致性（src/ipc.ts）', () => {
  it('5 个新增 invoke 通道均被渲染层封装调用', () => {
    for (const ch of NEW_INVOKE) {
      expect(rendererSrc).toContain(`'${ch}'`)
    }
  })

  it('ocr:progress 经 api().on 订阅，且有 onOcrProgress 封装函数', () => {
    expect(rendererSrc).toMatch(/api\(\)\.on\('ocr:progress'/)
    expect(rendererSrc).toContain('export function onOcrProgress')
  })

  it('签名一致：fav:add/fav:remove 传 { quoteId }、ocr:cancel 传 { taskId }、app:importImage 传 { kind }', () => {
    expect(rendererSrc).toContain("'fav:add', { quoteId }")
    expect(rendererSrc).toContain("'fav:remove', { quoteId }")
    expect(rendererSrc).toContain("'ocr:cancel', { taskId }")
    expect(rendererSrc).toContain("'app:importImage', { kind }")
    expect(rendererSrc).toContain("'fav:list'")
  })
})

describe('QA-V2-ipc 主进程注册一致性（electron/ipc.ts）', () => {
  it('5 个新增 invoke 通道均注册 handle（handle(\'<channel>\'）', () => {
    for (const ch of NEW_INVOKE) {
      expect(mainSrc).toContain(`handle('${ch}'`)
    }
  })

  it('ocr:progress 是 M→R 事件：经 webContents.send 下发，且不得被注册为 handle', () => {
    expect(mainSrc).toContain("webContents.send('ocr:progress'")
    expect(mainSrc).not.toContain("handle('ocr:progress'")
  })

  it('签名一致：fav add/remove 双通道均含 quoteId 正整数校验；ocr:cancel 对 taskId 做非空校验', () => {
    const favValidations = mainSrc.match(/quoteId 必须为正整数/g) ?? []
    expect(favValidations.length).toBeGreaterThanOrEqual(2)
    expect(mainSrc).toContain("requireString(taskId, 'taskId')")
    expect(mainSrc).toContain("kind !== 'bg' && kind !== 'logo'")
  })
})
