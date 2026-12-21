/**
 * V5.5：明暗三态（浅色 / 深色 / 跟随系统）回归。
 *
 * 实测背景：Windows 下 Electron 主进程 nativeTheme.themeSource='system' 时，
 * 渲染层 window.matchMedia('(prefers-color-scheme: dark)') 可能与真实的
 * nativeTheme.shouldUseDarkColors 不一致（探针中恒为 false）。因此主题不能只听 matchMedia：
 * 主进程必须通过 theme:getSystem（初值）与 theme:changed（变化）把真实信号发给主窗口和挂件。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { applyThemeAttribute, nextThemeMode, normalizeThemeMode, resolveThemeMode } from '../../src/lib/themeMode'
import { REPO_ROOT } from '../paths'

const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')

describe('themeMode 纯函数', () => {
  it('非法/缺失回落浅色（兼容旧 profile）', () => {
    expect(normalizeThemeMode(undefined)).toBe('light')
    expect(normalizeThemeMode('sepia')).toBe('light')
    expect(normalizeThemeMode('dark')).toBe('dark')
  })

  it('system 跟随传入的系统真实明暗；显式 light/dark 不被系统覆盖', () => {
    expect(resolveThemeMode('system', true)).toBe('dark')
    expect(resolveThemeMode('system', false)).toBe('light')
    expect(resolveThemeMode('light', true)).toBe('light')
    expect(resolveThemeMode('dark', false)).toBe('dark')
  })

  it('标题栏一键切换按实际外观取反', () => {
    expect(nextThemeMode('light', false)).toBe('dark')
    expect(nextThemeMode('dark', false)).toBe('light')
    expect(nextThemeMode('system', true)).toBe('light')
    expect(nextThemeMode('system', false)).toBe('dark')
  })

  it('applyThemeAttribute 写 data-theme 与 colorScheme', () => {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> }
    applyThemeAttribute(root as unknown as HTMLElement, 'dark')
    expect(root.dataset.theme).toBe('dark')
    expect(root.style.colorScheme).toBe('dark')
  })
})

describe('系统明暗 IPC 接线（主进程 nativeTheme → 主窗口 + 挂件）', () => {
  const ipcMain = read('electron/ipc.ts')
  const preload = read('electron/preload.ts')
  const ipcRenderer = read('src/ipc.ts')
  const appSrc = read('src/App.tsx')
  const widgetSrc = read('src/widgetV53.tsx')

  it('主进程暴露 theme:getSystem 且广播 theme:changed（双窗口）', () => {
    expect(ipcMain).toContain("handle('theme:getSystem'")
    expect(ipcMain).toContain('nativeTheme.on(')
    expect(ipcMain).toContain("win.webContents.send('theme:changed'")
    expect(ipcMain).toContain("widget.webContents.send('theme:changed'")
  })

  it('preload 白名单包含两个新通道', () => {
    expect(preload).toContain("'theme:getSystem'")
    expect(preload).toContain("'theme:changed'")
  })

  it('渲染层有类型化封装且使用正确通道名', () => {
    expect(ipcRenderer).toMatch(/themeGetSystem\s*=\s*\(\):\s*Promise<boolean>\s*=>\s*invokeTyped<boolean>\('theme:getSystem'\)/)
    expect(ipcRenderer).toMatch(/onSystemThemeChanged[\s\S]{0,200}api\(\)\.on\('theme:changed'/)
  })

  it('主窗口与挂件都用主进程真实值做初值并订阅变化（不只听 matchMedia）', () => {
    for (const src of [appSrc, widgetSrc]) {
      expect(src).toContain('themeGetSystem()')
      expect(src).toContain('onSystemThemeChanged')
      expect(src).toMatch(/onSystemThemeChanged\(\(dark\) =>/)
    }
  })
})
