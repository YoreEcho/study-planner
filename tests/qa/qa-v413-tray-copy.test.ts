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
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const projRoot = path.resolve(qaRoot, '../../')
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

/** 设置页里那段托盘说明文案。 */
function trayCopyText(): string {
  const m = settingsSrc.match(/托盘右键可[「『]([^」』]*)[」』]/)
  expect(m, 'SettingsView 未找到「托盘右键可…」说明文案').toBeTruthy()
  return m![1]!
}

describe('QA · V4.13 托盘菜单文案与实现一致（U2）', () => {
  const body = strip(trayMenuBody())
  const copy = strip(settingsSrc)

  it('① 设置页文案不再承诺「暂停提醒 1 小时」与「设置」这两项不存在的功能', () => {
    expect(copy).not.toContain('暂停提醒 1 小时')
    expect(copy).not.toMatch(/托盘右键可[^」』]*设置/)
  })

  it('② 文案承诺的每个功能，菜单源码里都有对应实现', () => {
    const text = trayCopyText()
    // 每一项：[文案里必须出现的词, 菜单源码里必须存在的实现标记]
    // ⚠️ 三元的第一项**必须与文案逐字相同** —— 否则这条护栏自己就会制造
    //    「实现叫 A、文案叫 B」的漂移，而它本该防的正是这个。
    //    （第一版把期望写成「主界面」而实际全链路是「显示主窗口」，当场被自己抓到。）
    const expectations: Array<[string, string[]]> = [
      ['显示主窗口', ['显示主窗口', 'mainWindow?.show()']],
      ['桌面挂件', ['桌面挂件', 'widgetItem']],
      ['退出', ['退出', 'app.quit()']]
    ]
    for (const [label, needles] of expectations) {
      expect(text, `设置页文案里应提到「${label}」`).toContain(label)
      for (const n of needles) {
        expect(body, `菜单源码里找不到「${label}」对应实现（缺 ${n}）`).toContain(n)
      }
    }
  })

  it('③ 菜单里的静态项都在文案里被告知（无「有功能没告知」）', () => {
    // 逐字全等的静态项 —— 动态项（含变量拼接 / 三元）不在此列
    const staticLabels = ['显示主窗口', '退出']
    for (const label of staticLabels) {
      expect(body, `菜单静态项「${label}」应存在于 buildTrayMenu`).toContain(`'${label}'`)
      expect(copy, `菜单有「${label}」但设置页文案未告知用户`).toContain(label)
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
