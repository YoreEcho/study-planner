/**
 * QA · 实机取证结论不许静默回归（2026-10-06 新增）
 * ------------------------------------------------------------
 * 背景：scripts/shot-ui.cjs 跑通之后，本轮实机取证查出**一批真实缺陷**。
 *   这些结论全靠「离屏截图 + 盒模型探针」才拿得到，
 *   而截图脚本不属于常规测试流程 —— 一旦有人改坏 CSS，
 *   tsc 与静态断言照样全绿，缺陷会静默回来。
 *
 * 本护栏把那些**只有实机才能发现的结论**固化成 CI 断言。
 * 它不试图复现布局（那是截图脚本的职责），
 * 只保证「当初查出的问题不会被悄悄改回去」。
 *
 * ★ 值得记录的是：本轮最大的坑不是这些缺陷本身，
 *   而是**量到错误数据的那几层**（骨架类名虚构、JSX 注释泄漏成文本节点、
 *   基于 POSIX 语义的错误推断）。那些由 qa-shot-ui-fidelity.test.ts 负责。
 *   本文件只管「缺陷本身」。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const projRoot = path.resolve(here, '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(projRoot, rel), 'utf-8')

const shotScript = read('scripts/shot-ui.cjs')
const v3css = read('src/theme/v3.css')

/**
 * 剥掉 JS 注释，只留可执行代码。
 *
 * ★ 这条不是洁癖，是本文件第一版护栏**自己踩出来的**：
 *   用indexOf 找 require('electron') 时，先匹配到的是文件头注释里那句
 *   「该变量为 1 时 require('electron') 返回路径字符串」，
 *   于是「自检必须在 require 之前」被判定为不通过（1808 > 556）。
 *   同样的原因，uncaughtException 命中了注释而非真正的 process.on 注册。
 *
 *   护栏扫源码时若不剥注释，误报会逼着人加白名单，
 *   白名单一开，护栏就形同虚设 —— 比没有护栏更糟。
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
}

/** 剥注释后的可执行代码（所有针对 shot-ui.cjs 的定位都应基于它） */
const shotCode = stripComments(shotScript)

describe('QA-实机取证 · hero 裁切不许回归', () => {
  it('heroFit 探针必须存在（clipped 须恒为 0）', () => {
    // ★ 本轮实机查出的**真实缺陷**（与审阅脚本自身问题无关）：
    //   .hero 是 flex:0 0 + height 双写的**固定高度** + overflow:hidden，
    //   而 .hero-foot 靠 margin-top:auto 吸底。
    //   内容一旦超过固定高度，底部「官网 / 研招」胶囊就被裁掉一半。
    //   实测（探针 heroFit）：
    //     1024x640  clipped=12 → 1180x760 clipped=21 → 1920x1080 clipped=0
    //   修法：矮窗断点上移到 820px + 矮窗档压缩 padding / 间距。
    // 探针若被删，这个缺陷就会重新静默回来且无人察觉。
    expect(shotCode, 'heroFit 探针被删了，hero 裁切将无法被发现').toMatch(/heroFit/)
    expect(shotCode).toMatch(/clipped/)
  })

  it('parts 逐层高度明细必须保留', () => {
    // 正因为最初只量 hero 整体高度，才把根因误判成「优势胶囊折行」——
    // 加了 flex-wrap:nowrap 却 clipped 恒为 12/21，**毫无变化**。
    // 逐层量出（hero-head 68 + badges 23 + foot 54 = 145）才发现
    // 真正的差额来自 .hero-inner 的上下 padding。
    // 少了逐层明细，同样的误判会再来一次。
    expect(shotCode, 'parts 逐层高度明细被删了，裁切根因将难以定位').toMatch(/parts/)
  })

  it('矮窗断点必须覆盖 760 高（该档曾裁掉 21px）', () => {
    // 断点写 720 时，1180x760 这档完全不生效：
    //   hero 走基准 clamp(180px,26vh,268px) → 198px，
    //   而 hero-head 82 + badges 23 + foot 90 = 195，加 padding 30 = 225 > 198。
    // 断点上移到 820px 后 760 落入矮窗档，clipped 归零。
    // ⚠️ 若有人觉得「820 太大」而改回 720，hero 裁切立刻回归。
    const m = v3css.match(/@media\s*\(max-height:\s*(\d+)px\)/)
    expect(m, 'v3.css 里找不到 max-height 断点').not.toBeNull()
    const bp = Number(m![1])
    expect(
      bp,
      `矮窗断点是 max-height:${bp}px，覆盖不到 1180x760 这一常用档` +
        '（hero 会裁掉底部 21px）。不应低于 820。'
    ).toBeGreaterThanOrEqual(820)
  })

  it('hero 不得只靠 height 兜底而不留内容余量', () => {
    // 基准档 clamp 上限 268 在 1920 下内容 195 + padding 30 = 225，余量 43px，安全。
    // 矮窗档 clamp 下限必须 ≥ 内容所需高度，否则又会被裁。
    // 实测修完后 1024 档：hero 156，内容 68+23+54+padding 12 = 157 → clipped=0。
    const heroBlock = v3css.match(/\.hero \{([\s\S]*?)\n\}/)
    expect(heroBlock, 'v3.css 里找不到 .hero 规则').not.toBeNull()
    expect(heroBlock![1], '.hero 必须同时写 flex-basis 与 height').toMatch(/flex: 0 0/)
    expect(heroBlock![1]).toMatch(/height:/)
    // 矮窗档必须显式收紧 padding，否则内容装不下
    const narrow = v3css.match(/@media \(max-height: 8\d\dpx\) \{([\s\S]*?)\n\}/)
    expect(narrow, '找不到 820px 矮窗档').not.toBeNull()
    expect(narrow![1], '矮窗档必须压缩 .hero-inner 的上下 padding').toMatch(
      /\.hero-inner \{ padding:\s*([0-9]+)px/
    )
    const pad = Number(narrow![1].match(/\.hero-inner \{ padding:\s*(\d+)px/)![1])
    expect(
      pad,
      `矮窗档 padding 仍有 ${pad}px，实测 8px 时 1024x640 档差 3px、12px 时差 12px。` +
        '不应超过 6。'
    ).toBeLessThanOrEqual(6)
  })
})

describe('QA-实机取证 · 报告落盘不许静默截断', () => {
  it('不得依赖 renameSync 做落盘', () => {
    // ★ 基于 POSIX 语义做的错误推断：曾用「写 .tmp 再 rename」做原子落盘。
    //   Windows 的 rename 目标已存在时直接抛 FileExistsError(WinError 183)，
    //   表现为「11 张图全部产出、报告却只有第一行」，
    //   极易误判为「脚本没跑完」——本轮为此反复排查多次。
    expect(
      shotCode,
      '落盘实现里出现 renameSync —— Windows 上目标已存在会抛 WinError 183。' +
        '请改为先 fs.rmSync(LOG, { force: true }) 再 writeFileSync。'
    ).not.toMatch(/renameSync/)
  })

  it('输出目录与 userData 目录必须在 setPath 之前创建', () => {
    // setPath 只记录路径，**不会自动创建**。目录不存在时 Electron 启动早期
    // 读 userData 失败 → 静默退出（无退出码、无 stdout、连哨兵都不写）。
    const mkOut = shotCode.search(/fs\.mkdirSync\(OUT/)
    const mkUd = shotCode.search(/fs\.mkdirSync\(path\.join\(OUT, '_ud'/)
    const setIdx = shotCode.indexOf('app.setPath(')
    expect(mkOut, '未在 setPath 之前创建 OUT 目录').toBeGreaterThan(-1)
    expect(mkOut, 'OUT 目录必须在 setPath 之前创建').toBeLessThan(setIdx)
    expect(mkUd, '未在 setPath 之前创建 userData 目录').toBeGreaterThan(-1)
    expect(mkUd, 'userData 目录必须在 setPath 之前创建').toBeLessThan(setIdx)
  })

  it('必须有全局崩溃捕获', () => {
    // Electron 是 GUI 子系统进程，未捕获异常**不会**打到 stdout/stderr。
    // 没有捕获时崩溃表现为「图出了、报告没有」，看不出崩在哪一步。
    expect(shotCode).toMatch(/uncaughtException/)
    expect(shotCode).toMatch(/_CRASH/)
  })

  it('ELECTRON_RUN_AS_NODE 必须有前置自检', () => {
    // 该变量为 '1' 时 electron.exe 退化成纯 Node 解释器，
    // require('electron') 返回二进制路径字符串，app 全是 undefined。
    // 症状是首行就抛「Cannot read properties of undefined」，
    // 完全看不出根因是环境变量（本轮踩过一次，一度误判为二进制损坏）。
    const selfCheck = shotCode.indexOf('ELECTRON_RUN_AS_NODE')
    const reqIdx = shotCode.indexOf("require('electron')")
    expect(selfCheck, '缺少 ELECTRON_RUN_AS_NODE 自检').toBeGreaterThan(-1)
    expect(reqIdx, '找不到 require(electron)').toBeGreaterThan(-1)
    expect(selfCheck, '自检必须在 require(electron) 之前').toBeLessThan(reqIdx)
    expect(shotCode).toMatch(/ELECTRON_RUN_AS_NODE === '1'/)
  })

  it('探针执行失败必须落盘而不是静默跳过', () => {
    // executeJavaScript 抛错会让整条 Promise 链 reject，
    // 而 Electron 不把异常打到 stdout → 表现为「报告里某几行缺失」。
    expect(shotCode).toMatch(/_PROBE_ERR/)
  })
})
