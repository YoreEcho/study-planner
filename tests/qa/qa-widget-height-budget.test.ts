/**
 * 挂件高度预算护栏（V4.5-C）
 * ============================================================
 * ★ 这条护栏存在的理由：一次真实的误判 ━━━━━━━━━━━━━━━━━━━━━
 *   2026-10-05 上一轮结论写的是「contentH ≈ 490 顶格、0 余量、再加内容就会被裁底栏」。
 *   那个数字是**从 CSS 注释里抄的**（注释记的是 V4.3.3 回收后的历史数值，
 *   早被后续改动推翻）。离屏探针实测发现差了将近 80px。
 *   教训：**高度是渲染结果，不能读注释推算。**
 *
 * ┈┈┈ 为什么拆成「本文件（静态）+ 脚本（实测）」两个文件 ┈┈┈
 *   真实测量必须开离屏 Electron 窗口（jsdom 不做布局，量出来全是 0）。
 *   但把 Electron 拉起写进 vitest **不可靠**：实测在 vitest 进程内 spawn
 *   electron 二进制直接 EBUSY（status=null，6ms 内失败），而同一条命令在
 *   普通 shell 里完全正常 —— 是 vitest 进程环境的限制，不是脚本的 bug。
 *   所以分工：
 *     · 本文件 = 结构性不变量（每次 vitest 必跑，零外部依赖，秒级）
 *     · scripts/audit-widget-height.cjs = 真实渲染测量，走 `npm run audit:height`
 *       （在 vitest 之外跑；已实测三形态 288.9 / 288.9 / 176.7，两态恒高差 0.0px）
 *   常量同源：WIDGET_MAX_H / SAFETY_MARGIN 定义在审计脚本里，本文件断言其存在与取值。
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const SCRIPT = path.join(ROOT, 'scripts', 'audit-widget-height.cjs')
const widgetCss = readFileSync(path.join(ROOT, 'src', 'widget.css'), 'utf8')
const scriptSrc = readFileSync(SCRIPT, 'utf8')

/** 取第一条匹配规则体中的 height 声明值（px 数字） */
function ruleHeight (selector: string): number {
  const body = widgetCss.match(new RegExp(`\\${selector} \\{([\\s\\S]*?)\\}`))?.[1] ?? ''
  return Number(body.match(/height: (\d+)px/)?.[1])
}

describe('QA-V4.5-C 高度预算：结构性不变量（静态，每次必跑）', () => {
  it('★★ 恒高盒高度 = 轮盘可视高（两态同高是「窗口不跳动」的前提）', () => {
    const focus = ruleHeight('.wg-focus')
    const wheel = ruleHeight('.wg-wheel')
    expect(focus, '.wg-focus 必须写死高度，否则计时态窗口会塌').toBeGreaterThan(0)
    expect(wheel, '.wg-wheel 必须写死可视高').toBeGreaterThan(0)
    // 恒高盒若小于轮盘，轮盘会被裁；若大于轮盘，两态高度就不相等（等于没恒高）
    expect(focus, '恒高盒与轮盘可视高必须相等').toBe(wheel)
  })

  it('★ 进度条必须脱离流式（留在流式里是 3px + 8px 边距 = 11px 额外高度）', () => {
    // 「严格零高度差」的关键：恒高盒只抵消了轮盘→数字的 56px，
    // 抵消不了进度条那 11px，两态总高仍会差 11px。
    const body = widgetCss.match(/\.wg-focus-track \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(body, '.wg-focus-track 规则应存在').not.toBe('')
    expect(body, '进度条必须绝对定位').toContain('position: absolute')
    expect(body, '必须贴底').toContain('bottom: 0')
    expect(body, '贴底后不能再有上边距（否则又变回流式高度）').not.toContain('margin-top:')
  })

  it('★ 恒高盒必须有定位上下文（进度条贴底的父级）', () => {
    const body = widgetCss.match(/\.wg-focus \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(body, '.wg-focus 必须 position: relative').toContain('position: relative')
  })

  it('★ 倒计时数字必须仍居中 + 等宽数字（V4.3.3「位置还是改变了」的根因修复）', () => {
    const body = widgetCss.match(/\.wg-focus-mid \.tm \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(body, '.tm 必须居中').toContain('text-align: center')
    expect(body, '.tm 必须等宽数字，否则同位数滚动会左右跳').toContain(
      'font-variant-numeric: tabular-nums'
    )
  })

  it('★★ 日程模块也必须套恒高盒（V4.5-D：这是「开始计时后变矮」的真正元凶）', () => {
    // 教训：V4.5-C 只给专注模块做了恒高盒，实测仍差 67px —— 因为日程模块
    // 在计时中会**整体降级**（.wg-next 卡片 → 一行 14px 小字），落差比专注模块还大。
    // 漏测的原因：审计脚本的骨架里没渲染 .wg-next 的倒计时行，把真凶排除在测量外。
    const sched = widgetCss.match(/\.wg-sched \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(sched, '.wg-sched 恒高盒规则应存在').not.toBe('')
    expect(sched, '必须写死高度').toMatch(/height: (\d+)px;/)

    // 92px 的依据：离屏实测「两行标题 + 倒计时行」的 .wg-next 卡片 = 90.3px，留 2px 容差。
    // 数字写死在此断言里，是为了让「有人改小了盒子」立刻失败而不是悄悄裁卡片。
    expect(Number(sched.match(/height: (\d+)px;/)![1]), '恒高盒高度必须是实测卡片高度 92px')
      .toBe(92)

    // 盒内必须居中，且降级态要占满宽度（否则一行小字会缩在左侧）
    expect(sched, '盒内应居中').toContain('align-items: center')
    const degraded = widgetCss.match(/\.wg-sched > \.m \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(degraded, '降级态（.m）规则应存在').not.toBe('')
    expect(degraded, '降级态应占满宽度').toContain('width: 100%')
  })

  it('★★ 日程三态都必须占满盒宽（V4.5-E：空态曾偏左 72px）', () => {
    // 【V4.5-E】.wg-empty 自身有 text-align:center，但它作为 .wg-sched 的 flex item
    // 会**按内容宽度收缩并靠左**（默认 justify-content:flex-start）——
    // 文字只相对那个 176px 的窄盒子居中，而不是相对 320px 卡片。
    // 离屏实测：空态内容宽 176px、中心 x=88，卡片中心 x=160 → 偏左 72px（用户实拍反馈）。
    // flex item 收缩是默认行为，所以每一态都必须显式 width:100%。
    // ★ 选择器写成字面量而非动态拼接：`.wg-sched > .wg-empty` 里的 `>` 与空格
    //   在正则里都要转义，动态拼很容易漏一个 —— 漏了会静默匹配不到规则，
    //   断言报「规则不存在」而不是「规则缺 width」，把问题指错方向。
    const empt = widgetCss.match(/\.wg-sched > \.wg-empty \{([\s\S]*?)\}/)?.[1]
    const next = widgetCss.match(/\.wg-sched > \.wg-next \{([\s\S]*?)\}/)?.[1]
    const deg = widgetCss.match(/\.wg-sched > \.m \{([\s\S]*?)\}/)?.[1]

    expect(empt, '空态 .wg-empty 的规则应存在').toBeTruthy()
    expect(next, '卡片态 .wg-next 的规则应存在').toBeTruthy()
    expect(deg, '降级态 .m 的规则应存在').toBeTruthy()
    for (const [name, body] of [
      ['空态 .wg-empty', empt!],
      ['卡片态 .wg-next', next!],
      ['降级态 .m', deg!]
    ]) {
      expect(body, `${name} 必须 width:100%，否则作为 flex item 会收缩靠左`).toContain('width: 100%')
    }
  })

  it('★ 空态内边距必须收敛（padding 20px 会被 92px 盒沿吃掉一半）', () => {
    // 实测：.wg-empty 内容高 87.3px vs 盒高 92px，padding 上下各 20px 时
    // 图标上缘几乎贴盒沿。收到 sp-3(12px) 后内容 87.3→ 仍在盒内且留有余量。
    const body = widgetCss.match(/\.wg-sched > \.wg-empty \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(body, '空态应显式收紧 padding').toContain('padding: var(--sp-3)')
    expect(body, '必须 border-box，否则 padding 会把宽度撑出 320px').toContain('box-sizing: border-box')
  })

  it('★ 空闲/计时两态共用同一个恒高盒（不得按状态写不同高度）', () => {
    // 若有人为「计时态」再写一条 .wg-focus { height: X }，两态就不再恒高。
    // 护栏禁止覆盖式补丁：本项目为 V4.2 的「同一属性两处矛盾值」吃过亏。
    const focusCount = (widgetCss.match(/\.wg-focus \{/g) ?? []).length
    expect(focusCount, '.wg-focus 规则只应出现一次（出现多次即为覆盖式补丁）').toBe(1)
    const midCount = (widgetCss.match(/\.wg-focus-mid \{/g) ?? []).length
    expect(midCount, '.wg-focus-mid 规则只应出现一次').toBe(1)
  })
})

describe('QA-V4.5-C 高度预算：实测脚本与常量（防止文档与实现漂移）', () => {
  it('★★ 审计脚本必须存在且声明上限与缓冲线常量', () => {
    expect(existsSync(SCRIPT), 'scripts/audit-widget-height.cjs 必须存在').toBe(true)
    expect(scriptSrc, '脚本必须声明 WIDGET_MAX_H').toContain('WIDGET_MAX_H = 490')
    expect(scriptSrc, '脚本必须声明缓冲线 SAFETY_MARGIN = 40').toContain('SAFETY_MARGIN = 40')
  })

  it('★ 上限常量必须与 src/lib/widgetBounds.ts 的 WIDGET_MAX_H 一致', () => {
    // 同一事实的两份字面量：脚本里手写 490，主进程也有一份 —— 必须钉住
    const bounds = readFileSync(path.join(ROOT, 'src', 'lib', 'widgetBounds.ts'), 'utf8')
    const declared = Number(bounds.match(/WIDGET_MAX_H = (\d+)/)?.[1])
    expect(declared, 'widgetBounds.ts 应声明 WIDGET_MAX_H').toBeGreaterThan(0)
    const inScript = Number(scriptSrc.match(/WIDGET_MAX_H = (\d+)/)?.[1])
    expect(inScript, '审计脚本的 WIDGET_MAX_H 必须与 widgetBounds.ts 相同').toBe(declared)
  })

  it('★ 实测脚本必须覆盖全部三种形态（缺一种就等于有一种没测）', () => {
    for (const state of ['idle', 'timing', 'quickadd']) {
      expect(scriptSrc, `审计脚本必须覆盖 ${state} 形态`).toContain(`${state}:`)
    }
  })

  it('★ 实测脚本必须自行核对两态恒高（不能只打印就退出）', () => {
    expect(scriptSrc, '脚本必须断言两态恒高').toContain('恒高成立')
    expect(scriptSrc, '脚本必须在不通过时返回非 0 退出码').toContain('app.exit(1)')
  })

  it('★ npm scripts 必须挂上 audit:height，且必须用 electron 启动', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    expect(pkg.scripts, 'package.json 应有 audit:height').toHaveProperty('audit:height')
    // 必须用 electron 而非 node：脚本要开离屏窗口，
    // 纯 node 下 require('electron') 只返回二进制路径字符串（今天踩过）
    expect(pkg.scripts['audit:height'], '必须用 electron 启动').toMatch(/^electron\b/)
  })
})
