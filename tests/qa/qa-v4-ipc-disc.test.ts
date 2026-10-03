/**
 * QA · V4 多专业 IPC 契约（三方一致性静态校验）
 *
 * 1. `electron/preload.ts` 的 INVOKE_CHANNELS(25) / EVENT_CHANNELS(3) 是**冻结契约**，
 *    若实测不是这两个数，说明有人破坏了契约 —— 这里如实断言，绝不改数迁就。
 * 2. V3_INVOKE_CHANNELS 是无冻结的可追加清单，现为 36 项：
 *    disc:* 3 + uni:addUniversity 1 + cropper:* 3（V3.4 院校库联动与一键打开裁切工具）
 *    + uni:setRotation / uni:removeUniversity 2（V4.1 院校库管理，见 preload.ts 同款注释）。
 * 3. 硬约束 C2：disc:* 三个通道**必须**在 V3_INVOKE_CHANNELS 里，**不能**进冻结的 INVOKE_CHANNELS。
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

const DISC_CHANNELS = ['disc:list', 'disc:get', 'disc:switch'] as const

/** 从 preload.ts 源码中解析指定常量数组的字符串字面量列表 */
function extractPreloadList(varName: string): string[] {
  const m = preloadSrc.match(new RegExp(`const ${varName} = \\[([^\\]]*)\\]`))
  expect(m, `preload.ts 应包含 ${varName} 数组`).toBeTruthy()
  return Array.from(m![1]!.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
}

describe('QA-V4-ipc 冻结契约（V2 已冻结，禁止增删）', () => {
  it('INVOKE_CHANNELS 恒 25 项', () => {
    expect(extractPreloadList('INVOKE_CHANNELS')).toHaveLength(25)
  })

  it('EVENT_CHANNELS 恒 3 项（reminder:show / app:activateEntry / ocr:progress）', () => {
    expect(extractPreloadList('EVENT_CHANNELS').sort()).toEqual([
      'app:activateEntry',
      'ocr:progress',
      'reminder:show'
    ])
  })
})

describe('QA-V4-ipc V3 可追加清单', () => {
  it('V3_INVOKE_CHANNELS 现为 36 项（30 + uni:addUniversity + cropper:* 3 + 院校管理 uni:* 2）', () => {
    expect(extractPreloadList('V3_INVOKE_CHANNELS')).toHaveLength(36)
  })

  it('V3_INVOKE_CHANNELS 包含 disc:list / disc:get / disc:switch', () => {
    const list = extractPreloadList('V3_INVOKE_CHANNELS')
    for (const ch of DISC_CHANNELS) expect(list).toContain(ch)
  })

  it('V3.4 / V4.1 新增的 6 项都在可追加清单里，且**不在**冻结的 INVOKE_CHANNELS 中', () => {
    const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of [
      'uni:addUniversity',
      'cropper:getPath',
      'cropper:pickPath',
      'cropper:launch',
      'uni:setRotation',
      'uni:removeUniversity'
    ]) {
      expect(v3, ch).toContain(ch)
      expect(frozen, `${ch} 不应进入冻结契约`).not.toContain(ch)
    }
  })
})

describe('QA-V4-ipc 渲染层封装（src/ipc.ts）', () => {
  it('导出 discList / discGet / discSwitch 三个包装函数', () => {
    expect(rendererSrc).toContain('export const discList')
    expect(rendererSrc).toContain('export const discGet')
    expect(rendererSrc).toContain('export const discSwitch')
  })

  it('三个包装函数分别 invoke 对应通道', () => {
    expect(rendererSrc).toContain("invokeTyped<DisciplineCatalog>('disc:list')")
    expect(rendererSrc).toContain("invokeTyped<DisciplineSnapshot>('disc:get'")
    expect(rendererSrc).toContain("invokeTyped<DisciplineSwitchResult>('disc:switch'")
  })
})

describe('QA-V4-ipc 主进程注册（electron/ipc.ts）', () => {
  it("三个 disc:* 通道都注册了 handle('…')", () => {
    for (const ch of DISC_CHANNELS) {
      expect(mainSrc).toContain(`handle('${ch}'`)
    }
  })
})

describe('QA-V4-ipc 硬约束 C2 与事件契约', () => {
  it('disc:* 三个通道不在冻结的 INVOKE_CHANNELS 里（否则违反 C2）', () => {
    const frozen = extractPreloadList('INVOKE_CHANNELS')
    for (const ch of DISC_CHANNELS) expect(frozen).not.toContain(ch)
  })

  it("onUniUpdated 的 reason 联合类型包含 'discipline'", () => {
    const m = rendererSrc.match(/export function onUniUpdated\([\s\S]*?\n\)/)
    expect(m, 'src/ipc.ts 应含 onUniUpdated').toBeTruthy()
    const sig = m![0]!
    expect(sig).toContain("'library'")
    expect(sig).toContain("'discipline'")
    // 切专业后走的是 uni:updated 广播
    expect(rendererSrc).toContain("api().on('uni:updated'")
  })
})
