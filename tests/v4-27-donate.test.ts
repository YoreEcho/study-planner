/**
 * V4.27 · 打赏功能（设置入口 + 安装首启弹窗）
 *
 * 覆盖三层：
 *  1. 行为层：electron/installMarker.ts 的标记消费（读后即删 / dev 恒 false / 无标记不弹），
 *     用 node:fs 真实临时目录跑，不 mock —— 这层是「弹不弹」的唯一裁决点。
 *  2. 接线层：preload → 渲染层 ipc → 主进程 handler 三方通道名一致。
 *  3. 契约层：NSIS 安装器必须落标记、electron-builder.yml 必须挂 include、
 *     两端标记文件名必须一致 —— 断一层，「每次安装都弹」就静默失效，
 *     且这种失效只有装完安装包才知道，本地门禁抓不到，必须源码护栏。
 *
 * ★ 不测 DonateDialog 的 JSX：本环境无 jsdom（既有约定），UI 正确性由
 *   设置页入口 + 首启两条路径的接线断言间接保证。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  consumeInstallDonateFlag,
  installMarkerPath,
  INSTALL_MARKER_NAME
} from '../electron/installMarker'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string): string => fs.readFileSync(path.join(REPO, rel), 'utf-8')

/** 抓 preload 里指定数组的字符串字面量（剥 // 注释后数引号，与 qa-v4-ipc-disc 同思路） */
function extractPreloadList(name: string): string[] {
  const src = read('electron/preload.ts')
  const start = src.indexOf(`const ${name} = [`)
  if (start < 0) throw new Error(`preload.ts 里找不到 ${name}`)
  const end = src.indexOf('] as const', start)
  const body = src
    .slice(start, end)
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')
  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1])
}

describe('V4.27 · installMarker：安装标记消费（行为层，真实文件系统）', () => {
  it('installMarkerPath：标记落在 exe 同目录', () => {
    expect(installMarkerPath('C:\\Programs\\学习计划助手\\学习计划助手.exe')).toBe(
      path.join('C:\\Programs\\学习计划助手', INSTALL_MARKER_NAME)
    )
  })

  it('★ 标记存在 → 消费返回 true 且文件被删（读后即删，只弹一次）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'donate-marker-'))
    const exe = path.join(dir, 'app.exe')
    const marker = installMarkerPath(exe)
    fs.writeFileSync(marker, '', 'utf-8')
    try {
      expect(consumeInstallDonateFlag(exe, true)).toBe(true)
      expect(fs.existsSync(marker), '消费后标记必须被删除（否则每次启动都弹）').toBe(false)
      // 第二次消费：标记已删 → 不再弹
      expect(consumeInstallDonateFlag(exe, true)).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('dev 态（isPackaged=false）恒不弹 —— 哪怕标记在（开发机不该被打扰）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'donate-marker-'))
    try {
      fs.writeFileSync(installMarkerPath(path.join(dir, 'app.exe')), '', 'utf-8')
      expect(consumeInstallDonateFlag(path.join(dir, 'app.exe'), false)).toBe(false)
      expect(
        fs.existsSync(installMarkerPath(path.join(dir, 'app.exe'))),
        'dev 分支必须在读之前就短路，不能把标记删了'
      ).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('无标记 → false（正常启动路径，绝大多数用户的常态）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'donate-marker-'))
    try {
      expect(consumeInstallDonateFlag(path.join(dir, 'app.exe'), true)).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('V4.27 · 打赏全链路接线（preload / 渲染层 / 主进程 / NSIS 四方）', () => {
  const v3 = extractPreloadList('V3_INVOKE_CHANNELS')
  const mainIpc = read('electron/ipc.ts')
  const rendererIpc = read('src/ipc.ts')
  const appTsx = read('src/App.tsx')
  const settingsView = read('src/components/SettingsView.tsx')
  const yml = read('electron-builder.yml')
  const nsh = read('build/installer.nsh')

  it('通道名三方一致：preload 白名单 / 主进程 handler / 渲染层包装', () => {
    const CH = 'app:consumeInstallDonateFlag'
    expect(v3, 'preload 必须放行该通道').toContain(CH)
    expect(mainIpc, '主进程必须 handle 该通道').toContain(`handle('${CH}'`)
    expect(rendererIpc, '渲染层必须有 invokeTyped 包装').toContain(`'${CH}'`)
  })

  it('★ NSIS 安装器必须落标记，且标记名与主进程常量一致', () => {
    expect(yml, 'electron-builder.yml 必须挂 nsis.include').toContain('include: build/installer.nsh')
    expect(nsh).toContain('!macro customInstall')
    // 标记文件名字面量两侧一致（electron/installMarker.ts ↔ installer.nsh）
    expect(nsh).toContain(`"$INSTDIR\\${INSTALL_MARKER_NAME}"`)
    // runAfterFinish 保持开启：装完自动启动，用户才能看到首启弹窗
    expect(yml).toMatch(/runAfterFinish:\s*true/)
  })

  it('App.tsx：启动时消费标记并弹窗（fromInstall 场景）', () => {
    expect(appTsx).toContain('appConsumeInstallDonateFlag')
    expect(appTsx).toContain('<DonateDialog')
    expect(appTsx).toContain('fromInstall={donate.fromInstall}')
  })

  it('SettingsView：gen 页签有「支持作者」入口，共用同一个 DonateDialog', () => {
    expect(settingsView).toContain('sec-donate')
    expect(settingsView).toContain('setDonateOpen(true)')
    expect(settingsView).toContain('<DonateDialog')
  })

  it('二维码静态资源存在且是合法 PNG（Magic Number）', () => {
    const p = path.join(REPO, 'src', 'assets', 'donate-qr.png')
    expect(fs.existsSync(p), 'src/assets/donate-qr.png 必须存在').toBe(true)
    const head = fs.readFileSync(p).subarray(0, 8)
    expect(head.toString('hex')).toBe('89504e470d0a1a0a')
  })
})
