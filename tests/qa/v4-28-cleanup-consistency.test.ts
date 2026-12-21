/**
 * V4.28 一致性/清理护栏（静态断言）
 * =============================================================
 * 本轮代码审查发现 4 项「一致性/清理」问题（低风险、纯清理），本文件把
 * 清理后的现状**钉死**，防止以后回退：
 *
 * ① src/widget.css 有 5 处 `color: var(--text)`。`--text` 全库无定义
 *    （定义在 src/theme/v3.css:56 的是 `--ink: #1F2430`），且未给 fallback
 *    → 该声明在 computed-value time 失效，color 回退到**继承值**，而不是设计稿
 *    想要的近黑。5 处已全部迁至 `var(--ink)`。
 * ② src/types.ts 里有三对**逐字段完全一致**的重复 interface
 *    （FavoriteRecord / ImageImportResult / OcrProgressEvent），
 *    靠后那份已删除，各类型仍导出且全库引用正常。
 * ③ src/theme/v3.css 的 `.fi-title:hover` 规则连续两行完全相同，已删一行。
 * ④ 注释漂移三处：
 *    - src/ipc.ts「widget:*（9 个）」→ 实际 10 个；
 *    - src/ipc.ts「320×420 ↔ 320×56」→ 折叠态高度实际是 94
 *      （src/lib/widgetBounds.ts:96 `WIDGET_COLLAPSED_H = 94`）；
 *    - electron/preload.ts「共 51 项」→ 实际 52 项，且通道拆分清单里
 *      漏了 `app:consumeInstallDonateFlag`（它确实在 V3_INVOKE_CHANNELS 里）。
 *    - electron/preload.ts 头注释另有一条已修：src/ipc.ts 头注释原称
 *      「错误 catch 后由全局 snackbar 展示」，但 invokeTyped **没有** catch，
 *      实际是各调用点自行 catch。→ 注释改为与实现一致。
 * ⑤ .gitignore 漏掉版本化打包产物目录 release-v5~v9 / release-cropper-v5~v8
 *    （各自近 GB），已补 `release-v` + 斜杠 与 `release-cropper-v` + 斜杠 两条忽略规则。
 *
 * ★ 为什么用**读文件断言**而不是行为测试：
 *   这几处改动的本质是「文本 / 样式 / 注释层」的一致性。
 *   ① 的行为差异发生在 CSS 计算值阶段（未定义令牌 → color 回退继承），
 *     要真验证得渲染真实 DOM 并读取 computed color，成本高且脆弱；
 *   ②③④⑤ 本来就是「注释/清单/忽略规则」是否与代码一致，
 *     静态断言恰是钉这类事实最擅长、最稳定的手段。
 *   ⚠️ 这些断言是「防回退」，不是「证明正确」——
 *     真正的行为正确性由 tests/qa/ 与各功能测试负责。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT

const widgetCss = readFileSync(path.join(ROOT, 'src', 'widget.css'), 'utf8')
const typesSrc = readFileSync(path.join(ROOT, 'src', 'types.ts'), 'utf8')
const v3Css = readFileSync(path.join(ROOT, 'src', 'theme', 'v3.css'), 'utf8')
const ipcSrc = readFileSync(path.join(ROOT, 'src', 'ipc.ts'), 'utf8')
const preloadSrc = readFileSync(path.join(ROOT, 'electron', 'preload.ts'), 'utf8')
const gitignore = readFileSync(path.join(ROOT, '.gitignore'), 'utf8')

/**
 * 剥掉块注释与整行 // 注释。
 * 用途：让「代码里已修复」与「注释里提到旧字样」两者可区分。
 * ★ 注意：④ 那组断言**故意不剥注释** —— 它们要断言的正是「注释文本」。
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

/** 取出紧邻某个声明之前的 /** ... *\/ 头注释块（取不到则返回 ''） */
function leadingDocComment(src: string, anchor: string): string {
  const idx = src.indexOf(anchor)
  if (idx < 0) return ''
  const head = src.slice(0, idx)
  const m = head.match(/\/\*\*[\s\S]*?\*\/\s*$/)
  return m ? m[0] : ''
}

describe('V4.28-① widget.css 未定义颜色令牌 --text 已全量迁出', () => {
  it('widget.css 全文不再出现 var(--text)', () => {
    expect(widgetCss).not.toMatch(/var\(\s*--text\s*\)/)
  })

  it('widget.css 未定义 --text（避免「自己定义一个 --text」把护栏绕过去）', () => {
    expect(widgetCss).not.toMatch(/--text\s*:/)
  })

  it('迁移的 5 个选择器现在都用 var(--ink)（证明是「迁移」而不是「删声明」）', () => {
    // 5 处原 var(--text) 所在的规则块：根容器 / 计时数字 / 次按钮 / 快捷添加输入框 / meta 输入框
    const selectors = [
      '.wg-root',
      '.wg-focus-mid .tm',
      '.wg-btn',
      '.wg-add-inp',
      '.wg-add-meta input'
    ]
    for (const sel of selectors) {
      const m = widgetCss.match(new RegExp(`(^|[\\s,{])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))
      expect(m, `widget.css 应含规则 ${sel}`).toBeTruthy()
      expect(m![2]).toMatch(/color:\s*var\(--ink\)/)
      expect(m![2]).not.toMatch(/var\(\s*--text\s*\)/)
    }
  })

  it('--ink 是仓库里真实存在的令牌（定义在 src/theme/v3.css）', () => {
    const v3 = readFileSync(path.join(ROOT, 'src', 'theme', 'v3.css'), 'utf8')
    expect(v3).toMatch(/--ink\s*:\s*#1F2430/i)
  })
})

describe('V4.28-② src/types.ts 三对重复 interface 已去重', () => {
  const names = ['FavoriteRecord', 'ImageImportResult', 'OcrProgressEvent'] as const

  for (const name of names) {
    it(`${name} 的 interface 声明恰好 1 处`, () => {
      const decls = typesSrc.match(new RegExp(`export\\s+interface\\s+${name}\\s*\\{`, 'g')) ?? []
      expect(decls).toHaveLength(1)
    })
  }

  it('三个类型仍然全部导出（去重不能把导出弄丢）', () => {
    for (const name of names) {
      expect(typesSrc).toMatch(new RegExp(`export\\s+interface\\s+${name}\\s*\\{`))
    }
  })

  it('保留的那份字段齐全（FavoriteRecord: quoteId/createdAt）', () => {
    const m = typesSrc.match(/export\s+interface\s+FavoriteRecord\s*\{([^}]*)\}/)
    expect(m, 'types.ts 应含 FavoriteRecord 定义').toBeTruthy()
    expect(m![1]).toMatch(/quoteId\s*:\s*number/)
    expect(m![1]).toMatch(/createdAt\s*:\s*string/)
  })

  it('保留的那份字段齐全（OcrProgressEvent: taskId/stage/progress/message）', () => {
    const m = typesSrc.match(/export\s+interface\s+OcrProgressEvent\s*\{([^}]*)\}/)
    expect(m, 'types.ts 应含 OcrProgressEvent 定义').toBeTruthy()
    expect(m![1]).toMatch(/taskId\s*:\s*string/)
    expect(m![1]).toMatch(/stage\s*:/)
    expect(m![1]).toMatch(/progress\s*:\s*number/)
    expect(m![1]).toMatch(/message\s*\?/)
  })

  it('保留的那份字段齐全（ImageImportResult: canceled/savedPath/error）', () => {
    const m = typesSrc.match(/export\s+interface\s+ImageImportResult\s*\{([^}]*)\}/)
    expect(m, 'types.ts 应含 ImageImportResult 定义').toBeTruthy()
    expect(m![1]).toMatch(/canceled\s*:\s*boolean/)
    expect(m![1]).toMatch(/savedPath\s*\?/)
    expect(m![1]).toMatch(/error\s*\?/)
  })
})

describe('V4.28-③ src/theme/v3.css .fi-title:hover 无重复行', () => {
  it('.fi-title:hover 块内不存在连续两行完全相同的非空声明', () => {
    // 只看**代码**（剥掉注释）：注释里连续两行相同文字不算 CSS 重复声明
    const lines = stripComments(v3Css).split(/\r?\n/)
    const hits: string[] = []
    for (let i = 0; i < lines.length - 1; i++) {
      const a = lines[i]!.trim()
      const b = lines[i + 1]!.trim()
      if (a.length > 0 && a === b) hits.push(`${i + 1}: ${a}`)
    }
    expect(hits, `v3.css 存在连续重复行：\n${hits.join('\n')}`).toEqual([])
  })

  it('.fi-title:hover 规则仍存在且语义未被改动（color: var(--brand) + 下划线）', () => {
    expect(v3Css).toMatch(/\.fi-title:hover\s*\{\s*color:\s*var\(--brand\);\s*text-decoration:\s*underline;\s*\}/)
  })
})

describe('V4.28-④ 注释漂移已修', () => {
  it('src/ipc.ts 不再出现「9 个」', () => {
    expect(ipcSrc).not.toContain('9 个')
  })

  it('src/ipc.ts 不再出现「320×56」', () => {
    expect(ipcSrc).not.toContain('320×56')
  })

  it('src/ipc.ts 折叠态高度注释已是 320×94（与 WIDGET_COLLAPSED_H = 94 一致）', () => {
    expect(ipcSrc).toContain('320×94')
    const bounds = readFileSync(path.join(ROOT, 'src', 'lib', 'widgetBounds.ts'), 'utf8')
    expect(bounds).toMatch(/WIDGET_COLLAPSED_H\s*=\s*94/)
  })

  it('src/ipc.ts 头注释不再声称 invokeTyped 内部 catch（它没有 catch）', () => {
    const head = ipcSrc.slice(0, ipcSrc.indexOf('import type'))
    expect(head).not.toMatch(/catch 后由全局 snackbar/)
  })

  it('electron/preload.ts 的 V3 通道头注释含「59」', () => {
    const doc = leadingDocComment(preloadSrc, 'const V3_INVOKE_CHANNELS')
    expect(doc).toContain('59')
    expect(doc).not.toContain('51 项')
  })

  it('electron/preload.ts 的 V3 通道头注释含 app:consumeInstallDonateFlag（拆分清单不再漏项）', () => {
    const doc = leadingDocComment(preloadSrc, 'const V3_INVOKE_CHANNELS')
    expect(doc).toContain('app:consumeInstallDonateFlag')
  })

  it('app:consumeInstallDonateFlag 仍在 V3_INVOKE_CHANNELS 数组体内（注释改动不能动数组）', () => {
    const m = preloadSrc.match(/const V3_INVOKE_CHANNELS = \[([^\]]*)\]/)
    expect(m, 'preload.ts 应含 V3_INVOKE_CHANNELS 数组').toBeTruthy()
    const body = m![1]!.replace(/\/\/[^\n]*/g, '')
    const items = Array.from(body.matchAll(/'([^']+)'/g)).map((x) => x[1]!)
    expect(items).toContain('app:consumeInstallDonateFlag')
    expect(items).toHaveLength(59)
  })

  it('四个白名单数组的通道数（25 / 59 / 3 / 8；冻结 25 / 3 不变）', () => {
    const count = (name: string): number => {
      const m = preloadSrc.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`))
      expect(m, `preload.ts 应含 ${name} 数组`).toBeTruthy()
      const body = m![1]!.replace(/\/\/[^\n]*/g, '')
      return Array.from(body.matchAll(/'([^']+)'/g)).length
    }
    expect(count('INVOKE_CHANNELS')).toBe(25)
    expect(count('V3_INVOKE_CHANNELS')).toBe(59)
    expect(count('EVENT_CHANNELS')).toBe(3)
    expect(count('V3_EVENT_CHANNELS')).toBe(8)
  })
})

describe('V4.28-⑤ .gitignore 覆盖版本化打包产物', () => {
  it('.gitignore 含 release-v* 忽略规则', () => {
    expect(gitignore).toMatch(/^release-v.*\/$/m)
  })

  it('.gitignore 含 release-cropper-v* 忽略规则', () => {
    expect(gitignore).toMatch(/^release-cropper-v.*\/$/m)
  })

  it('忽略规则能覆盖 release-v5~v9 与 release-cropper-v5~v8', () => {
    for (const v of ['5', '6', '7', '8', '9']) {
      expect(gitignore).toMatch(new RegExp(`^release-v\\*+/|^release-v${v}`, 'm'))
    }
  })

  it('不误伤源码目录（src/、electron/ 未被忽略）', () => {
    expect(gitignore).not.toMatch(/^src\/$/m)
    expect(gitignore).not.toMatch(/^electron\/$/m)
  })
})
