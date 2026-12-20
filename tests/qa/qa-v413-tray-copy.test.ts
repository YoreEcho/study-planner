/**
 * QA · V4.13 托盘菜单「文案与实现一致」护栏（对应 V4-PLAN 的 U2）
 *
 * ══════════════════════════════════════════════════════════════════════
 * 背景：又是一个**已真实发生**的缺陷。
 *
 *   `SettingsView.tsx` 曾写「托盘右键可『打开主界面 / 打开桌面挂件 / 暂停提醒 1 小时 /
 *   设置 / 退出』」，而 `main.ts` 的 `buildTrayMenu()` 实际只有 4 项：
 *   显示主窗口 / 挂件开关 / 今日计划（禁用）/ 退出。
 *   ⇒ 文案向用户承诺了 5 项，其中「暂停提醒 1 小时」与「设置」**从来没有存在过**。
 *
 * 为什么这类缺陷必须静态扫描：
 *   菜单项是 `Menu.buildFromTemplate([...])` 里的字符串，**没有任何类型或测试把它们
 *   与设置页文案绑定**。加菜单项、改文案，二者可以任意漂移且全绿。
 *
 * ══════════════════════════════════════════════════════════════════════
 * 本护栏的判定方式（刻意不逐字对齐）
 *
 *   朴素做法是「把文案里的每个引号内容都在菜单里找一遍」，但托盘有**动态文案**
 *   （`今日计划 N 项` / `今日暂无计划` / `打开|关闭桌面挂件` / 挂件被设置关掉时是
 *   `桌面挂件（已在设置中关闭）`），逐字对齐必然假红。
 *
 *   故改为断言**能力集合**：
 *     ① 文案里承诺的功能词，必须在菜单源码里能找到对应实现；
 *     ② 菜单里的静态项，必须能在文案里被提到（反向：不能有「有功能没告知」）。
 *   动态项走「关键词包含」判定，不做全等。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

import { REPO_ROOT } from '../paths'
const projRoot = REPO_ROOT
const readSrc = (rel: string): string => fs.readFileSync(path.resolve(projRoot, rel), 'utf-8')

const mainSrc = readSrc('electron/main.ts')
const settingsSrc = readSrc('src/components/SettingsView.tsx')

/** 剥注释（避免护栏自身与修复说明里的字样被当成真实声明）。 */
const strip = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, (_m, p1) => p1)

/** buildTrayMenu 函数体（到下一个顶层 function 为止，按花括号配平）。 */
function trayMenuBody(): string {
  const start = mainSrc.indexOf('function buildTrayMenu(')
  expect(start, 'main.ts 未找到 buildTrayMenu').toBeGreaterThan(-1)
  const open = mainSrc.indexOf('{', start)
  let depth = 0
  for (let i = open; i < mainSrc.length; i++) {
    if (mainSrc[i] === '{') depth++
    else if (mainSrc[i] === '}') {
      depth--
      if (depth === 0) return mainSrc.slice(open, i + 1)
    }
  }
  throw new Error('buildTrayMenu 花括号未配平')
}

describe('QA · V4.13 托盘菜单文案与实现一致（U2）', () => {
  const body = strip(trayMenuBody())
  const copy = strip(settingsSrc)

  it('① 设置页文案不再承诺「暂停提醒 1 小时」与「设置」这两项不存在的功能', () => {
    expect(copy).not.toContain('暂停提醒 1 小时')
    expect(copy).not.toMatch(/托盘右键可[^」』]*设置/)
  })

  it('② 设置页已删除托盘右键的长说明，不再要求向用户罗列菜单项', () => {
    expect(copy, '托盘右键说明属于解释性文案，已按精简要求移除').not.toMatch(/托盘右键可/)
  })

  it('③ 托盘菜单源码仍完整提供主窗口、挂件与退出操作', () => {
    const expectations: Array<[string, string[]]> = [
      ['显示主窗口', ['显示主窗口', 'mainWindow?.show()']],
      ['桌面挂件', ['桌面挂件', 'widgetItem']],
      ['退出', ['退出', 'app.quit()']]
    ]
    for (const [label, needles] of expectations) {
      for (const n of needles) {
        expect(body, `菜单源码里找不到「${label}」对应实现（缺 ${n}）`).toContain(n)
      }
    }
  })

  it('④ 挂件菜单项按「窗口此刻是否存在」在打开/关闭间切换（V4.12 语义不得回退）', () => {
    // enabled 表达「用户是否允许存在」，label 表达「当前实际状态」，两者语义正交
    expect(body).toContain('widgetAlive')
    expect(body).toMatch(/label:\s*'关闭桌面挂件'/)
    expect(body).toMatch(/label:\s*'打开桌面挂件'/)
    // 关闭必须走 destroy 而非 hide，否则「关掉」后窗口仍在
    expect(body).toMatch(/关闭桌面挂件[\s\S]*?destroy\(\)/)
  })
})
