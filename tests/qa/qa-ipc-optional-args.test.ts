/**
 * 可选参数 IPC handler 的参数容错护栏（V4.5-F）
 * =============================================================
 * ★ 这条护栏存在的理由：一次真实的长挂机 bug ━━━━━━━━━━━━━━━━━
 *   2026-10-05 挂件连续运行 1h52m 后退出，日志里留下：
 *     [ipc] widget:openSettings failed: 参数 target 必须为对象
 *   根因：`widget:openSettings` 的 `target` 语义上是**可选**的
 *   （渲染层 widgetOpenSettings() 的默认值就是 'settings'），
 *   但主进程写的是 `requireObject(raw, 'target')` —— raw 为 undefined 时直接抛，
 *   handler 整体失败 → **用户点挂件头部的 ⚙ 毫无反应**。
 *
 *   为什么测试测不到：调用方「不传参」这个路径只有在真实点击时才会发生，
 *   现有 QA 全是对着源码做静态断言，没有任何一条真的 invoke 一次。
 *
 * ★ 与「必填参数 handler」的区别（不要误改）━━━
 *   plan:create / import:* / fav:* 等的 filePath、id、title 都是**必填**，
 *   调用方必然传对象，用 requireObject(raw) 严格拒绝 undefined 是**正确**的校验。
 *   只有「参数本身可选」的 handler 才需要 `raw ?? {}` 兜底。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const ipcSrc = readFileSync(path.join(ROOT, 'electron', 'ipc.ts'), 'utf8')
const widgetTsx = readFileSync(path.join(ROOT, 'src', 'widget.tsx'), 'utf8')
const ipcTs = readFileSync(path.join(ROOT, 'src', 'ipc.ts'), 'utf8')

/**
 * 取出某个 handler 的函数体。
 * ★ 必须从 `=>` 之后的**第一个** `{` 开始配平，不能从 `handle(` 处的 `{` 开始：
 *   形参 `(_e, raw)` 里的箭头函数会让括号计数错位，导致在下一行就提前截断
 *   （首次实现就因此漏掉了紧跟其后的 requireObject 行，断言报「应有 requireObject」——
 *   看似代码有问题，其实是量错了对象）。同理 `=>({...})` 这种返回对象字面量的写法
 *   会让 `}` 提前闭合，遇到这种 handler 需改用下面的行窗口兜底。
 */
function handlerBody (channel: string): string {
  const at = ipcSrc.indexOf(`handle('${channel}'`)
  if (at < 0) return ''
  // 从 handle( 之后第一个换行开始取，直到下一个顶层 handle( 或 600 字符为止，
  // 用「行窗口」而非括号配平 —— 简单且不会被箭头函数/对象字面量带偏。
  const rest = ipcSrc.slice(at, at + 600)
  const end = rest.indexOf("\n  handle('")
  return end > 0 ? rest.slice(0, end) : rest
}

describe('QA-V4.5-F 可选参数 handler 必须容忍 undefined（V4.5-F 修复）', () => {
  it('★★ widget:openSettings 的 target 兜底不得回退（raw ?? {} 必须保留）', () => {
    const body = handlerBody('widget:openSettings')
    expect(body, '应能找到 widget:openSettings handler').not.toBe('')
    // 修复前是 requireObject(raw, 'target')，undefined 直接抛
    expect(body, '必须用 raw ?? {} 兜底，否则点⚙ 无反应').toContain("raw ?? {}")
    expect(body, '不应再出现裸 requireObject(raw, ...)').not.toMatch(/requireObject<[^>]*>\(raw,/)
  })

  it('★ 渲染层的调用点全部显式传参（V4.11 起「不传参」已无调用点）', () => {
    //【契约演进，2026-10-06 V4.11】原断言是「挂件头部 ⚙ 应有不带参的调用」，
    //   用来证明「不传参」这个触发条件真实存在。V4.11 把⚙ 改成
    //   widgetOpenSettings('settings', 'widget') —— 显式带上落点与分区，
    //   于是**全项目再无「不传参」的调用点**。
    //   本护栏据此收紧为「反向断言」：将来若有人新增 widgetOpenSettings() 空参调用，
    //   立刻失败（那会退回默认'settings' 且丢掉 section，落点错但很难发现）。
    //   注意 handler 的 `raw ?? {}` 兜底**仍必须保留**（契约在、只是当前没有调用点触发它）。
    expect(widgetTsx, '不应存在不带参的 widgetOpenSettings() 调用').not.toMatch(
      /widgetOpenSettings\(\)/
    )
    expect(widgetTsx, '挂件头部 ⚙ 应显式传 settings + widget（直达挂件分区）').toMatch(
      /widgetOpenSettings\('settings', 'widget'\)/
    )
    expect(widgetTsx, '底栏「主界面」应显式传 main').toMatch(/widgetOpenSettings\('main'\)/)
  })

  it('★ 底栏「主界面」必须传 main（曾把用户送进设置页）', () => {
    // ★ 按钮文案「主界面」是**文本节点**，不是 title 属性 ——
    //   断言要按文本节点定位，用 title="主界面" 会永远匹配不到（首版就踩了）。
    // ★ 必须用 lastIndexOf：文件头部注释里也出现了「主界面」三字（指代本文件），
    //   indexOf 会命中那处，量到的是注释而不是按钮（第二次踩同类坑）。
    const at = widgetTsx.lastIndexOf('主界面')
    expect(at, '挂件底栏应有「主界面」按钮').toBeGreaterThan(-1)
    // 从按钮往回 400px 覆盖 onClick，往前 60px 覆盖文本节点
    const seg = widgetTsx.slice(Math.max(0, at - 400), at + 60)
    expect(seg, '「主界面」按钮附近应调用 widgetOpenSettings(\'main\')').toContain(
      "widgetOpenSettings('main')"
    )
    expect(seg, '不应出现不带参的调用（那会打开设置页）').not.toMatch(/widgetOpenSettings\(\)/)
  })

  it('★ 渲染层封装必须保留默认值（target 可选是契约的一部分）', () => {
    // 【契约演进，2026-10-06 V4.11】封装因加 section 参数改成了多行签名，
    // 原单行正则匹配不到。正则放宽为「参数列表里含默认值」，
    // 行数变化不影响这条护栏的意图（默认值是契约的一部分，不能因为换行丢掉）。
    expect(ipcTs, 'widgetOpenSettings 应有默认值').toMatch(
      /widgetOpenSettings = \([\s\S]*?target: 'settings' \| 'main' = 'settings'/
    )
    // V4.11：section 同为可选，且只有 'widget' 一个合法值
    expect(ipcTs, 'section 应为可选的 widget 锚点').toMatch(/section\?: 'widget'/)
  })

  it('★★ handler 形参禁止写成 (_e, ...)：本文件 handle 包装器已剥掉 event（V4.6）', () => {
    // ★ 这条护栏存在的理由 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    //   electron/ipc.ts 的 handle 包装器签名是：
    //     ipcMain.handle(channel, async (_event, ...args) => handler(...args))
    //   handler 收到的**第一个实参就是 payload**，没有 event。
    //   若有人按 ipcMain.handle 原生风格写 `(_e, raw)`，则 _e 才是 payload、
    //   raw 恒为 undefined —— widget:openSettings 曾因此
    //   「点底栏主界面恒进设置页」（target 恒 undefined → 恒走 'settings'）。
    //   ⚙ 按钮默认值恰好也是 'settings' 才没当场暴露；V4.6 真机 CDP 实测抓出。
    //   （V4.5-F 的 raw ?? {} 兜底是对症下药的一半 —— 它防的是
    //   「调用方真没传参」，防不了「签名错位把有参变无参」。）
    const bad = ipcSrc.match(/handle\('[^']+',\s*\(_e,/)
    expect(
      bad,
      'handler 第一个形参就是 payload（event 已被包装器剥掉），禁止再写 (_e, x) 签名'
    ).toBeNull()
  })
})

describe('QA-V4.5-F 必填参数 handler 不得被误改成兜底（防过度修正）', () => {
  // 反向护栏：把必填参数也改成 raw ?? {} 会让「调用方漏传」变成静默成功，
  // 错误从「点一下报错」推迟到「数据写空了」。这类 handler 必须保持严格校验。
  const REQUIRED = [
    'import:extractDoc',
    'import:parseCourseTable',
    'plan:create',
    'plan:update',
    'plan:delete',
    'fav:add',
    'widget:setCollapsed',
    'widget:setInputMode'
  ]

  for (const channel of REQUIRED) {
    it(`· ${channel} 的参数是必填，必须保持 requireObject(raw) 严格校验`, () => {
      const body = handlerBody(channel)
      expect(body, `应能找到 ${channel} handler`).not.toBe('')
      expect(
        body,
        `${channel} 是必填参数，不应加 raw ?? {} 兜底（会让漏传静默通过）`
      ).not.toContain('raw ?? {}')
      expect(body, `${channel} 应有 requireObject 校验`).toContain('requireObject')
    })
  }
})
