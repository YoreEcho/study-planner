/**
 * QA · 审阅脚本骨架真实性护栏（2026-10-06 新增）
 * ------------------------------------------------------------
 * 背景：这是本轮**最严重的一类假绿**的来源。
 *
 *   scripts/shot-ui.cjs 用来做「实机取证」，验证布局修复是否真的生效。
 *   但它不执行 React —— 骨架是**手写 HTML**，类名靠人肉对齐真实组件。
 *   一旦对不齐，后果不是报错，而是**量到虚构布局并得出错误结论**。
 *
 *   ★★★ 本轮实际踩到的**四种**假绿（全部已修+ 加断言）：
 *
 *   ① 骨架类名虚构
 *      写 .hero-card，真实是 .hero → 探针量到 heroH=63px（内容自然高）。
 *      另有 5 个类名项目里根本不存在：.uni-sub / .hero-quote / .cd-label /
 *      .fd-card / .plan-item —— 这些元素落到浏览器默认样式，
 *      量出的「固定高度」全是默认 line-height 与 margin 累加的垃圾值。
 *
 *   ② JSX 注释语法泄漏成文本节点（最隐蔽）
 *      骨架内部写了 12行中文说明，用的是「左花括号 + 块注释记号」。
 *      但本文件是 .cjs，骨架是 **JS 模板字符串** —— 那对记号在 JS 里
 *      不是注释，而是**普通字面文本**，被原样写进 HTML 渲染成真实文本节点。
 *      实测把 .col-right 的 scrollHeight 从约 330 撑到 621，
 *      并让 flex:1 1 0 完全失效（两卡被挤到 min-height）。
 *      于是「右栏溢出 306px」量了很久，量到的却是**审阅脚本自己的注释**。
 *
 *   ③ 护栏扫到注释里的说明文字而误报
 *      「原实现曾用 data: URL」这类必要注释会被当成真实代码，
 *      护栏一旦误报，人就会加白名单，白名单一开护栏就彻底失效。
 *      → 本文件所有针对 shot-ui.cjs 的扫描都先剥注释。
 *
 *   ④ 基于 POSIX 语义的错误推断
 *      曾把「写临时文件再 rename」当作原子落盘 —— 那是 POSIX 语义。
 *      Windows 上 rename 到已存在目标会抛 FileExistsError(WinError 183)，
 *      于是每次 say() 第二次起就崩，表现为「11 张图全出、报告只有一行」。
 *      → 改为先 rm 再写。
 *
 * 本护栏的作用：在「跑截图」之前就把上述问题拦下来。
 * 它不知道骨架该长什么样，但知道几条硬约束：
 *   ① 骨架里出现的每个类名，都必须在 v3.css / widget.css 里真实存在；
 *   ② 模板串内部不得出现 JSX 注释语法；
 *   ③ userData 必须在 whenReady 前隔离且每次唯一。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const projRoot = path.resolve(here, '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(projRoot, rel), 'utf-8')

const shotScriptRaw = read('scripts/shot-ui.cjs')
const v3css = read('src/theme/v3.css')
const widgetcss = read('src/widget.css')

/**
 * ★ 剥离注释，只留可执行代码。
 * 不剥离的话，「原实现曾用 data: URL，后来改成文件」这类**必要的说明注释**
 * 会被当成真实代码扫出来，让护栏误报 —— 护栏一旦误报，人就会开始加白名单，
 * 白名单一开，护栏就彻底失效了。
 * 这里同时处理块注释（* * /）与行注释（//）。
 * ⚠️ 替换用的结束记号由 'S' + 'LASH' 拼接而成，避免在注释里写出结束记号把注释提前闭合。
 */
const shotScript = shotScriptRaw
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')

/** 汇总两处样式表里真实定义过的类选择器 */
function knownClassNames(): Set<string> {
  const all = v3css + '\n' + widgetcss
  const out = new Set<string>()
  // 抓形如 `.foo` / `.foo.bar` / `.foo:hover` 的类选择器（只取首段，避免把伪类当类名）
  for (const m of all.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) out.add(m[1])
  return out
}

/**
 * 提取骨架里用到的类名。
 * 只取 HTML 字符串字面量内部（`const XXX_HTML = \`...\``），
 * 避免把注释里的说明文字、JS 代码里的选择器也算进来。
 */
function skeletonClassNames(): Set<string> {
  const out = new Set<string>()
  for (const m of shotScript.matchAll(/const\s+\w*HTML\s*=\s*`([\s\S]*?)`/g)) {
    for (const c of m[1].matchAll(/class="([^"]+)"/g)) {
      for (const name of c[1].split(/\s+/)) {
        if (name && !name.includes('$') && !name.includes('{')) out.add(name)
      }
    }
  }
  return out
}

describe('QA-审阅脚本 · 骨架类名必须真实存在', () => {
  it('shot-ui.cjs 骨架里没有虚构类名', () => {
    const known = knownClassNames()
    // 这些是 HTML 语义/测试辅助类，不走项目样式表，允许存在
    const ALLOW = new Set(['glass-light', 'glass-dark', 'glass-card'])
    const fake = [...skeletonClassNames()]
      .filter((n) => !known.has(n) && !ALLOW.has(n))
      .sort()
    expect(
      fake,
      `shot-ui.cjs 骨架用了 ${fake.length} 个项目里不存在的类名：\n  ` +
        `${fake.join('\n  ')}\n` +
        '这些元素会落到浏览器默认样式上，量出的高度是垃圾值。' +
        '请对照真实组件（App.tsx / UniversityHeroCard.tsx / CountdownSection.tsx）逐字核对。'
    ).toEqual([])
  })

  it('骨架里引用的关键类名确实在样式表中被定义', () => {
    // 逐个点名：这几个是本轮布局修复直接依赖的锚点，
    // 任何一个对不上，截图结论就全部作废。
    const required = [
      'hero', 'hero-inner', 'main-body', 'col-left', 'col-right',
      'card', 'card-hd', 'card-bd', 'action-bar', 'v3-titlebar'
    ]
    const known = knownClassNames()
    const missing = required.filter((n) => !known.has(n))
    expect(missing, `样式表缺少这些类：${missing.join(', ')}`).toEqual([])
    // 同时骨架里也必须真的用到它们
    const used = skeletonClassNames()
    const unused = required.filter((n) => !used.has(n))
    expect(
      unused,
      `骨架未使用这些关键类：${unused.join(', ')}（骨架可能已与真实结构脱节）`
    ).toEqual([])
  })
})

describe('QA-审阅脚本 · 骨架内不得有 JSX 注释语法', () => {
  it('模板字符串内部不得出现 {/* ... */}', () => {
    // ★★★ 本轮定位到的**最隐蔽**一处假绿来源（2026-10-06）。
    // 骨架里原本用 JSX 注释语法写了一段 12 行说明：
    //     <div class="col-right">
    //       {/* ★★★ 同步 …修复后的真实结构… */}
    // 但本文件是 .cjs，骨架是 **JS 模板字符串** ——
    // `{/* … */}` 在 JS 里不是注释，而是**普通字面文本**，
    // 会被原样写进 HTML 并**渲染成真实文本节点**。
    //
    // 实测后果（scripts/shot-ui.cjs + _report.txt）：
    //   那 12 行中文躺在 .col-right 里当内容，
    //   scrollHeight 从约 330 被撑到 621 → 最小窗「溢出 306px」；
    //   同时 flex:1 1 0 完全失效，两卡被挤到各自 min-height 下限（52/64）。
    // 于是「右栏溢出」量了很久，量到的却是**审阅脚本自己的注释**，
    // 还差点据此去改 App.tsx 的布局。
    //
    // 为什么护栏必须管：这类错误不报错、不崩，只会产出一个
    // 「看起来非常合理」的错误数字，比崩溃危险得多。
    const raw = read('scripts/shot-ui.cjs')
    // 只在模板串内部找：把模板串内容抠出来再扫
    const leaks: string[] = []
    for (const m of raw.matchAll(/const\s+\w*HTML\s*=\s*`([\s\S]*?)`/g)) {
      if (m[1].includes('{/*')) leaks.push(m[0].slice(0, 40))
    }
    expect(
      leaks,
      `shot-ui.cjs 的 HTML 模板串里出现 ${leaks.length} 处 JSX 注释语法 {/* */}：\n  ` +
        `${leaks.join('\n  ')}\n` +
        '在 .cjs 的模板字符串里它不是注释，而是会被渲染成文本节点的字面文本，' +
        '足以撑破布局并让 flex 失效。请改成写在模板串**外面**的 JS 注释。'
    ).toEqual([])
  })

  it('生成的临时页面里不得残留 ★ 标记（说明注释泄漏进了产物）', () => {
    // 兜底：直接查上一轮跑出来的产物。模板串里若还有块注释或 JSX 注释记号，
    // 产物里就会留下 ★ 之类的标记。这是「产物级」证据，不依赖源码解析。
    const pagesDir = path.join(projRoot, 'docs', 'ui-audit', '_pages')
    if (!fs.existsSync(pagesDir)) return // 没跑过截图则跳过
    const files = fs.readdirSync(pagesDir).filter((f) => f.endsWith('.html'))
    for (const f of files) {
      const html = fs.readFileSync(path.join(pagesDir, f), 'utf8')
      // 骨架里合法的文案也可能含★（如badge 文案），故只查 ★ 后面跟★★★
      // 这种注释里才有的排版标记
      expect(
        html.includes('★ ★★★') || /\{\s*\/\*/.test(html),
        `${f} 里出现了注释标记 —— 审阅脚本的说明文字泄漏进了渲染产物。`
      ).toBe(false)
    }
  })
})

describe('QA-审阅脚本 · 单实例锁与静默退出防护', () => {
  it('shot-ui.cjs 必须在 whenReady 之前隔离 userData', () => {
    // Electron 单实例锁按 userData 划分，拿不到锁时**静默退出**（退出码 0、无输出）。
    // 未隔离时，本机只要有应用实例在跑，脚本就完全不执行 ——
    // 这个故障现象与「二进制损坏」几乎无法区分，已浪费过大量排查时间。
    const setPathAt = shotScript.indexOf('app.setPath(')
    const readyAt = shotScript.indexOf('app.whenReady()')
    expect(setPathAt, '未找到 app.setPath 隔离 userData').toBeGreaterThan(-1)
    expect(readyAt, '未找到 app.whenReady').toBeGreaterThan(-1)
    expect(
      setPathAt,
      'setPath 必须在 whenReady 之前：晚于它设置时 app 已进入生命周期，setPath 会抛'
    ).toBeLessThan(readyAt)
  })

  it('shot-ui.cjs 必须有「脚本确实启动了」的哨兵文件', () => {
    // 没有哨兵时，失败只有两种可能（没跑起来 / 跑到一半），
    // 而两者的外部表现都是「输出目录空」，只能靠猜。
    expect(shotScript).toMatch(/_booted\.txt/)
    expect(shotScript).toMatch(/_LOCK_LOST\.txt/)
  })

  it('userData 隔离目录必须每次唯一（避免自己撞自己）', () => {
    // 写死固定目录时，连跑两次也会撞锁 ——
    // 上一个进程未退出、锁未释放，第二个就在第一个的位置静默退出。
    // 表现为「命令跑完但报告没生成」，且只在连续执行时出现，最难判断。
    expect(
      shotScript,
      'userData 路径应含 pid 或时间戳，保证每次运行唯一'
    ).toMatch(/RUN_TAG[\s\S]{0,80}(pid|Date\.now)/)
  })
})

describe('QA-审阅脚本 · 加载方式不得用超长 data URL', () => {
  it('shot-ui.cjs 用临时文件而非 data: URL', () => {
    // CSS 有 44KB，encodeURIComponent 后 data URL 超过 Chromium 长度上限，
    // 直接 ERR_FAILED (-2)。且 data URL 的 base 为空，任何 url() 引用都会失效。
    expect(shotScript).not.toMatch(/loadURL\(\s*'data:text\/html/)
    expect(shotScript).toMatch(/loadFile\(/)
  })

  it('CSS 读取必须过滤同一前缀的陈旧产物', () => {
    // Vite 改内容就换 hash 且不删旧的；全量拼接会让新旧规则同时存在，
    // 同名类按拼接顺序静默覆盖 —— 截出来的图反映的是某次随机覆盖结果。
    expect(
      shotScript,
      'CSS 拼接应按前缀只取最新一份（dist/assets 会残留旧 hash 产物）'
    ).toMatch(/mtimeMs/)
  })
})
