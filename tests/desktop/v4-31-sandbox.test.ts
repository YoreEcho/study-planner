/**
 * V4.31：sandbox:true 护栏测试
 * =============================================================
 * 背景：此前三窗口显式写 `sandbox: false` —— 那是**主动关闭 Chromium
 * OS 级沙箱**，与 Electron 20+ 默认基线相反。可行性依据见
 * docs/v4-28-sandbox-and-first-frame-research.md 任务 A。
 *
 * 本文件钉住三件一旦被破坏就会「运行时直接崩」或「安全基线倒退」的事：
 *   ① 三窗口 webPreferences 必须都是 sandbox: true（不得有 false 残留）
 *   ② preload 产物必须是 CJS 且**只 require('electron')** —— sandbox 下
 *      preload 只能 require 白名单成员，且**不支持 ESM**（Electron 官方明确）
 *   ③ preload 源码里不得出现 sandbox 下不可用的能力（process/Buffer/
 *      __dirname/Node 内建模块）—— 那些在 sandbox 下会静默失效或抛错
 *
 * ⚠️ ① ② 是「运行时硬约束」，不是风格偏好：
 *    ② 被破坏时 Electron 会直接抛 "Sandboxed preload scripts can't use
 *    ESM imports" 或找不到模块，**应用起不来**，不是降级。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8')
const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.ts'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

/** 取出 main.ts 里全部 new BrowserWindow 的 webPreferences 片段 */
function extractWebPreferencesBlocks(src: string): string[] {
  const out: string[] = []
  const re = /webPreferences:\s*\{([\s\S]*?)\n\s*\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) out.push(m[1])
  return out
}

const blocks = extractWebPreferencesBlocks(mainSrc)

describe('V4.31-① 三窗口必须启用 Chromium 沙箱', () => {
  it('main.ts 里恰好三处 webPreferences（主窗口 / 提醒窗 / 挂件窗）', () => {
    expect(blocks.length).toBe(3)
  })

  it('★ 三处都必须是 sandbox: true（不得残留 sandbox: false）', () => {
    for (const [i, b] of blocks.entries()) {
      expect(b, `第 ${i + 1} 处 webPreferences 缺少 sandbox: true`).toMatch(/sandbox:\s*true/)
      expect(b, `第 ${i + 1} 处 webPreferences 仍写着 sandbox: false`).not.toMatch(/sandbox:\s*false/)
    }
  })

  it('★ 全仓库 electron/ 下不得再有 sandbox: false 的窗口配置', () => {
    // cropper.ts 里的 '--no-sandbox' 是子进程命令行开关（独立 Electron 进程），
    // 与窗口 webPreferences 无关，故只查 `sandbox: false` 这种 webPreferences 写法。
    const electronDir = path.join(ROOT, 'electron')
    for (const f of fs.readdirSync(electronDir)) {
      if (!f.endsWith('.ts')) continue
      const src = fs.readFileSync(path.join(electronDir, f), 'utf8')
      expect(src, `electron/${f} 仍含 sandbox: false`).not.toMatch(/sandbox:\s*false/)
    }
  })

  it('★ 三窗口仍须保持 contextIsolation:true + nodeIntegration:false', () => {
    for (const [i, b] of blocks.entries()) {
      expect(b, `第 ${i + 1} 处 contextIsolation 必须 true`).toMatch(/contextIsolation:\s*true/)
      expect(b, `第 ${i + 1} 处 nodeIntegration 必须 false`).toMatch(/nodeIntegration:\s*false/)
    }
  })

  it('★ preload 头注释不得与代码漂移（仍写 sandbox:false）', () => {
    expect(preloadSrc).toMatch(/sandbox:true/)
    expect(preloadSrc).not.toMatch(/sandbox:false/)
  })
})

describe('V4.31-② preload 产物必须满足 sandbox 的 CJS 约束', () => {
  it('★ 构建链必须保持 --bundle（内联 preloadApi，消除本地 require）', () => {
    const cmd = pkg.scripts['build:electron'] ?? ''
    expect(cmd, 'build:electron 必须带 --bundle').toContain('--bundle')
  })

  it('★ 构建链必须保持 --format=cjs（sandbox preload 不支持 ESM）', () => {
    const cmd = pkg.scripts['build:electron'] ?? ''
    expect(cmd, 'build:electron 必须带 --format=cjs').toMatch(/--format[= ]cjs/)
  })

  it('★ 构建链必须保持 --external:electron（require electron 走白名单）', () => {
    const cmd = pkg.scripts['build:electron'] ?? ''
    expect(cmd, 'build:electron 必须带 --external:electron').toMatch(/--external[:=]electron/)
  })

  it('★ package.json 不得声明 "type": "module"（否则 .js 产物会被当 ESM 加载）', () => {
    expect((pkg as unknown as { type?: string }).type).not.toBe('module')
  })

  it('★ preload 源码不得 require 本地模块（sandbox 下会失败）', () => {
    // 只允许 require('electron')；preloadApi 的导入由 esbuild 在编译期内联
    const requires = [...preloadSrc.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1])
    for (const r of requires) {
      expect(r, `preload 源码出现 require('${r}')，sandbox 下不可用`).toBe('electron')
    }
  })
})

describe('V4.31-③ preload 不得依赖 sandbox 下不可用的能力', () => {
  it('★ preload 源码零使用 process / Buffer / __dirname / Node 内建模块', () => {
    expect(preloadSrc).not.toMatch(/\bprocess\./)
    expect(preloadSrc).not.toMatch(/\bBuffer\b/)
    expect(preloadSrc).not.toMatch(/__dirname|__filename/)
    expect(preloadSrc).not.toMatch(/require\(\s*['"]node:/)
    expect(preloadSrc).not.toMatch(/require\(\s*['"](fs|path|crypto|child_process)['"]\s*\)/)
  })

  it('★ preload 只用 sandbox 白名单内的 Electron 能力', () => {
    // Electron v33 sandbox preload 的 require('electron') 白名单：
    // contextBridge, crashReporter, ipcRenderer, nativeImage, webFrame, webUtils
    const imported = [...preloadSrc.matchAll(/import\s*\{([^}]+)\}\s*from\s*'electron'/g)]
      .flatMap((m) => m[1].split(',').map((s) => s.trim()))
      .filter(Boolean)
    const whitelist = new Set([
      'contextBridge',
      'crashReporter',
      'ipcRenderer',
      'nativeImage',
      'webFrame',
      'webUtils'
    ])
    for (const name of imported) {
      expect(whitelist.has(name), `preload 引入了非白名单 Electron 能力：${name}`).toBe(true)
    }
  })
})
