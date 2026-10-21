#!/usr/bin/env node
/**
 * 构建产物几何一致性护栏（V4.21）
 * ============================================================================
 * 用途：核对「源码里的几何常量」与「esbuild 产物里被内联的几何常量」是否一致，
 *        不一致就让构建**失败**（exit 1），而不是带着旧值把产物发出去。
 *
 * ★★ 为什么需要它（一次真实事故的完整机理）━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 *   2026-10-21 上午，用户实机反馈「折叠态的激励语完全没有出现」。
 *   根因不在渲染层、不在 CSS、也不在探针，而在**产物过期**：
 *     · src/lib/widgetBounds.ts 在 12:57 把 WIDGET_COLLAPSED_H 从 56 改成 74
 *       （折叠态新增了一行激励语，总高 = 56 骨架 + 18 激励语 = 74）；
 *     · 但 dist-electron/main.js 还是 08:28 打的旧产物 —— esbuild 把
 *       `export const WIDGET_COLLAPSED_H = 74` **内联**成了字面量
 *       `var WIDGET_COLLAPSED_H = 56`；
 *     · 于是主进程按 56 开窗，渲染层内容实为 74，多出的 18px 被
 *       .wg-root 的 overflow:hidden **静默裁掉**：不报错、不留痕，
 *       用户只看到「那行字不见了」。
 *   ★ 为什么所有既有防线都没拦住：
 *     · 探针 scripts/probe-widget-motto.cjs 只量 DOM，不启主进程、
 *       量不到真实窗口高度 —— 它测的是「内容 74px 排得对不对」，
 *       而事故是「窗口只有 56px」，两者根本不在同一个维度 → 探针全绿；
 *     · 单元测试断言的是**源码**里的常量，与产物无关 → 也全绿；
 *     · 也就是说，「源码改了、产物没重打」这件事在构建链路上**完全无人看守**。
 *   本脚本就是补上这个看守：产物里的字面量必须与源码里的常量逐字相等，
 *   不等就**让构建失败** —— 把「忘了重跑 esbuild」从一次需要靠用户实机
 *   反馈才能发现的事故，变成一次 CI/本地构建就能拦住的确定性错误。
 *
 * ★ 为什么只查 WIDGET_COLLAPSED_H 这一个常量（而不是全量比对）：
 *   它是「窗口高」的直接决定者（setCollapsed → applyWidgetRect → setContentSize），
 *   也是唯一会与渲染层 CSS 内容高度产生**物理冲突**的量 —— 窗口矮于内容
 *   就必然裁切。其余常量（宽度、上限等）错了不会静默吃掉内容，
 *   症状是「长得不对」而非「内容消失」，排查成本低得多。
 *   将来若发现第二个同等级常量，加进 CHECKS 即可（下面是一个数组）。
 *
 * 用法：
 *   node scripts/check-build-geometry.mjs
 *   退出码：0 = 一致；1 = 不一致或产物缺失（构建必须失败）
 * 依赖：只用 node 内置模块（fs / path / url），不装任何新包。
 */

import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 源码常量所在文件（真源） */
const SRC_FILE = path.join(ROOT, 'src', 'lib', 'widgetBounds.ts')
/** esbuild 产物（内联了常量的那一份） */
const BUILD_FILE = path.join(ROOT, 'dist-electron', 'main.js')

/**
 * 待核对的常量清单。
 *   file: 在哪个文件里找
 *   name: 常量名（源码侧是 `export const NAME = <数字>`，产物侧被内联成
 *         `var NAME = <数字>` —— 两种写法的「= 数字」形态一致，用同一个
 *         正则就能同时命中，不必为两侧各写一套）
 */
const CHECKS = [{ name: 'WIDGET_COLLAPSED_H', file: SRC_FILE, buildFile: BUILD_FILE }]

/**
 * 从一段文本里解析 `NAME = <数字>` 的值。
 *
 * 只接受**整数的字面量赋值**（`= 74`），不匹配：
 *   - 比较表达式（`h <= WIDGET_COLLAPSED_H + 8`）—— 它右边不是字面量；
 *   - 字符串拼接或函数调用。
 * 这一点很关键：产物里 `WIDGET_COLLAPSED_H` 出现在几十处**引用**上，
 * 只有一处是**声明**。用 `/NAME\s*=\s*(\d+)/` 这种宽松写法时，
 * 必须确认取到的是声明处的那一个值，否则会读到引用位置的巧合数字。
 *
 * @returns 命中的值；没命中返回 null（调用方据此报错，而不是默默当成 0）
 */
function parseConst(text, name) {
  // 声明形态：`export const X = 74`（源码）/ `var X = 74`（esbuild 产物）
  const decl = new RegExp(
    `(?:export\\s+const|const|var|let)\\s+${name}\\s*=\\s*(\\d+)`
  )
  const m = decl.exec(text)
  return m ? Number(m[1]) : null
}

function fail(message) {
  console.error(`\n[check-build-geometry] ✗ ${message}\n`)
  process.exit(1)
}

function main() {
  // ---------- 前置：产物必须存在 ----------
  // 产物不存在时**不能**静默放过：本次事故的形态就是「产物与源码不同步」，
  // 而「产物根本没打」是它更极端的同构形态 —— 同样会让跑起来的程序用旧常量。
  if (!existsSync(BUILD_FILE)) {
    fail(
      `找不到构建产物：${path.relative(ROOT, BUILD_FILE)}\n` +
        `  请先执行 build:electron（esbuild electron/main.ts electron/preload.ts --bundle ... --outdir=dist-electron）\n` +
        `  —— 产物缺失时无法核对常量一致性，构建必须失败而不是放行。`
    )
  }
  if (!existsSync(SRC_FILE)) {
    fail(`找不到源码常量文件：${path.relative(ROOT, SRC_FILE)}（仓库不完整？）`)
  }

  const srcText = readFileSync(SRC_FILE, 'utf8')
  const buildText = readFileSync(BUILD_FILE, 'utf8')

  let allOk = true
  for (const { name, file, buildFile } of CHECKS) {
    const srcVal = parseConst(srcText, name)
    const buildVal = parseConst(buildText, name)

    if (srcVal === null) {
      fail(`源码里解析不到常量 ${name}（${path.relative(ROOT, file)}）—— 正则或源码结构变了？`)
    }
    if (buildVal === null) {
      fail(
        `产物里解析不到常量 ${name}（${path.relative(ROOT, buildFile)}）\n` +
          `  —— 产物里已经没有这个常量了（多半是 esbuild 换了内联策略，或产物根本不是本仓库打的）`
      )
    }

    if (srcVal !== buildVal) {
      allOk = false
      console.error(
        `\n[check-build-geometry] ✗ ${name} 源码与构建产物不一致\n` +
          `  源码（${path.relative(ROOT, file)}）      ：${srcVal}\n` +
          `  产物（${path.relative(ROOT, buildFile)}）：${buildVal}\n` +
          `  差异：${buildVal - srcVal > 0 ? '+' : ''}${buildVal - srcVal}\n` +
          `  ★ 这正是本次事故的形态：源码改了常量、产物没重打，esbuild 把旧值内联进了产物。\n` +
          `    后果是主进程按旧值开窗 → 窗口矮于渲染层内容 → 多出的部分被\n` +
          `    .wg-root 的 overflow:hidden 静默裁掉（用户实机反馈「折叠态激励语没出现」）。\n` +
          `  修法：重跑 build:electron 后再构建。\n`
      )
    } else {
      console.log(
        `[check-build-geometry] ✓ ${name} 源码与产物一致（${srcVal}）`
      )
    }
  }

  if (!allOk) fail('几何常量在源码与构建产物之间漂移 —— 构建中止，请重跑 build:electron。')

  console.log('[check-build-geometry] 全部常量一致 ✓')
}

main()
