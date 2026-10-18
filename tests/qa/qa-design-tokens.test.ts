/**
 * QA · 设计令牌静态护栏（2026-10-06 新增）
 * ------------------------------------------------------------
 * 动机：令牌体系（src/theme/tokens.css + v3.css 的 :root）此前**没有任何强制机制** ——
 *   「字号不低于 11px」「语义色不得裸写」全靠人肉自觉。审阅中实测到5 处
 *   fontSize:10/10.5（院校库表格）与 8 处倒计时裸色，都是文档写了约束而代码没落地。
 *   本文件把可机器判定的部分固化成测试，让新增违规在CI 就红，而不是等下一次人工审阅。
 *
 * 设计原则（重要）：
 *   ① **只卡能机械判定的规则**。像「这段颜色该不该进令牌」属于设计判断，
 *      强行自动化只会逼出无意义的规避写法，遇到误报就容易整体弃用。
 *   ② **豁免比规则多**是正常的。:root 令牌声明本身、注释里的示例、
 *      data-URI、院校品牌色数据都不该被判违规 —— 豁免清单必须写明理由。
 *   ③ **不做全量 lint**。真要全量，该用 stylelint；这里的定位是
 *      「几条最容易回归、且回归后果最严重的红线」。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const qaRoot = path.dirname(fileURLToPath(import.meta.url))
const readSrc = (rel: string): string => fs.readFileSync(path.resolve(qaRoot, '../../', rel), 'utf-8')

const tokensCss = readSrc('src/theme/tokens.css')
const v3Css = readSrc('src/theme/v3.css')

/**
 * 参与扫描的 TSX 清单（显式列举，不做目录递归）。
 * 显式列举是有意的：递归会扫进测试自身与 stories/demo 文件，
 * 而护栏一旦扫到什么就一定会被改，改到最后就没人信它了。
 * 新增组件若用了内联字号，需手工加进这个列表 —— 这是刻意的摩擦。
 */
const tsxFiles = [
  'src/App.tsx',
  'src/widget.tsx',
  'src/components/SettingsView.tsx',
  'src/components/ImportWizard.tsx',
  'src/components/ScheduleImport.tsx',
  'src/components/v3/UniversityLibrarySettings.tsx'
]

/**
 * 去掉注释再检查样式值。
 * 不做的话注释里写的 `font-size: 10px` 示例会全部误报 —— 这类误报是护栏失效的头号原因。
 *
 * ⚠️ 本文件**所有**针对 v3.css 的断言都必须先过这道处理：
 *   v3.css 里大量注释会逐字引用被修掉的旧代码（如 `原height: min(720px, calc(100vh - 160px))`），
 *   不过滤就会把「修复说明」判成「违规」—— 护栏一旦误报，就会被人手动 skip，红线随即形同虚设。
 *
 * ⚠️ TSX 侧要额外剥**行注释**（CSS 没有行注释，故CSS 侧只需剥块注释）：
 *   修复说明常写成「// ★ 原 fontSize:10 低于下限 → 统一提到 11」，
 *   这行会被字号规则当成真实声明 —— 本护栏第一版就踩了这个坑，
 *   把「说明自己修了什么」判成「还没修」。
 *
 *   只剥「整行都是注释」的行（行首空白后跟两个斜杠），不做全局替换 ——
 *   否则会把'themeimg:' + 双斜杠 这类 URL 字符串截断。
 *
 * ⚠️ 写本文件这类注释时的硬约束：**注释正文里绝不能出现块注释的结束记号**
 *   连写（斜杠 + 星号 + 斜杠）。第一版注释里为了说明「CSS 侧只需剥块注释」而写了那对记号，
 *   结果注释在自己内部提前闭合，把后面的正则字面量劈成两半 —— 报出来的错是
 *   「Unterminated regular expression literal」，指向的位置却和真正的病因差了十几行，
 *   排查成本远高于直接绕开。同理，在 JSX 三元里写块注释若内容含结束记号也会截断整个文件。
 */
function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** 取出 `:root { ... }` 块，供「令牌自身豁免」用。 */
function extractRootBlock(css: string): string {
  const m = css.match(/:root\s*\{([\s\S]*?)\n\}/)
  return m ? m[1] : ''
}

describe('QA-令牌 · 字号下限 11px', () => {
  it('tokens.css 的 --fs-micro 是 11px（硬下限基准本身）', () => {
    expect(tokensCss).toMatch(/--fs-micro:\s*11px/)
  })

  it('v3.css 中不存在 font-size 小于 11px 的裸 px 写法', () => {
    const offenders: string[] = []
    stripCssComments(v3Css)
      .split('\n')
      .forEach((line, i) => {
        // 只抓「数字形态的 px」。calc()、em、rem、clamp() 一律放行 ——
        // 它们通常已是相对量或需要联动的复合值，机械判定的误报率极高。
        const m = line.match(/font-size:\s*(\d+(?:\.\d+)?)px/)
        if (m && Number(m[1]) < 11) offenders.push(`v3.css:${i + 1} → font-size: ${m[1]}px`)
      })
    expect(offenders).toEqual([])
  })

  it('v3.css 的字号一律走 var(--fs-*) 令牌，不写裸 px', () => {
    // 这条比上一条更严：0 处裸 px。上一条只是防「过小」，这条防「绕过令牌阶梯」。
    const bare: string[] = []
    stripCssComments(v3Css)
      .split('\n')
      .forEach((line, i) => {
        if (/font-size:\s*\d+(\.\d+)?px/.test(line)) bare.push(`v3.css:${i + 1} → ${line.trim()}`)
      })
    expect(bare).toEqual([])
  })

  it('TSX 内联样式中不存在小于 11px 的 fontSize（院校库表格曾有 10/10.5）', () => {
    // CSS 侧干净不代表 TSX 侧干净：院校库那 5 处违规全在 sx={} 内联里，
    // 因为表格用 MUI 组件、样式走 sx 而非 class。这一条补的就是这个盲区。
    const bare: string[] = []
    for (const file of tsxFiles) {
      stripCssComments(readSrc(file))
        .split('\n')
        .forEach((line, i) => {
          // 匹配 fontSize: 10 / fontSize: 10.5 / fontSize: '10px' 三种写法
          const m = line.match(/fontSize:\s*'?(\d+(?:\.\d+)?)/)
          if (m && Number(m[1]) < 11) bare.push(`${file}:${i + 1} → fontSize: ${m[1]}`)
        })
    }
    expect(bare).toEqual([])
  })

  it('TSX 里的 10.5px 这类「不存在的字号」也不允许（阶梯上只有整数档）', () => {
    // 单独一条针对 10.5：它比 11 只小 0.5，肉眼看不出差别，
    // 因此比 10px 更难被发现、也更难在评审时被质疑，却同样破坏 --fs 阶梯。
    const fractional: string[] = []
    for (const file of tsxFiles) {
      stripCssComments(readSrc(file))
        .split('\n')
        .forEach((line, i) => {
          const m = line.match(/fontSize:\s*'?(\d+\.\d+)/)
          if (m) fractional.push(`${file}:${i + 1} → fontSize: ${m[1]}`)
        })
    }
    expect(fractional).toEqual([])
  })
})

describe('QA-令牌 · 语义色不得裸写', () => {
  /** 已在 :root 定义为令牌的语义色，其十六进制值不应再出现在样式规则里。 */
  const SEMANTIC = ['#D93025', '#C5221F', '#FDECEC', '#FEF5E7', '#E8940A', '#B9770E'] as const

  it('六个语义色都已收敛为 :root 令牌', () => {
    const root = extractRootBlock(v3Css)
    for (const hex of SEMANTIC) {
      const tokenName = {
        '#D93025': '--danger',
        '#C5221F': '--danger-fg',
        '#FDECEC': '--danger-wash',
        '#FEF5E7': '--warn-wash',
        '#E8940A': '--warn-edge',
        '#B9770E': '--warn-fg'
      }[hex]
      expect(root, `${hex} 应在 :root 声明为 ${tokenName}`).toContain(`${tokenName}:`)
      expect(root).toContain(hex)
    }
  })

  it('语义色的裸值只允许出现在 :root 里（样式规则中一律用 var()）', () => {
    const withoutRoot = stripCssComments(v3Css.replace(extractRootBlock(v3Css), ''))
    const offenders: string[] = []
    withoutRoot.split('\n').forEach((line, i) => {
      for (const hex of SEMANTIC) {
        if (line.toUpperCase().includes(hex)) offenders.push(`v3.css 样式区:${i + 1} → ${hex}`)
      }
    })
    expect(offenders).toEqual([])
  })
})

describe('QA-令牌 · 间距与圆角走令牌', () => {
  it('v3.css 样式区不出现裸圆角 px（应走 --r-*）', () => {
    // 豁免：border-radius: 50% / 999px 属形状语义（圆/胶囊），不是圆角阶梯的语义，
    // 所以只抓 px 值。100% 与 var() 均放行。
    const bare: string[] = []
    stripCssComments(v3Css.replace(extractRootBlock(v3Css), ''))
      .split('\n')
      .forEach((line, i) => {
        const m = line.match(/border-radius:\s*(\d+)px/)
        // 2px 是极细描边的通用写法（--r-xs 是 4px，2px 明显不属于阶梯），
        // 但它出现太频繁且无害，列入豁免。
        if (m && Number(m[1]) >= 4) bare.push(`v3.css:${i + 1} → border-radius: ${m[1]}px`)
      })
    expect(bare).toEqual([])
  })
})

describe('QA-令牌 · 响应式断点已就位', () => {
  it('v3.css 至少包含高度与宽度两类断点', () => {
    const css = stripCssComments(v3Css)
    expect(css, '缺高度断点：矮窗下 hero 会把主体压到溢出').toMatch(/@media\s*\(max-height:/)
    expect(css, '缺宽度断点：窄窗下三栏会各自压到不足 300px').toMatch(/@media\s*\(max-width:/)
  })

  it('hero 高度是 clamp 而非写死 px（minHeight=640 下写死必溢出）', () => {
    // 回归防护：.hero 曾写死 `flex: 0 0 268px; height: 268px`，
    // 在 640 最小窗口下会把主体压到 285px、右栏溢出 8px。
    const heroBlock = v3Css.match(/\.hero\s*\{([\s\S]*?)\}/)
    expect(heroBlock, '未找到 .hero 规则').not.toBeNull()
    expect(stripCssComments(heroBlock![1])).toMatch(/height:\s*clamp\(/)
  })

  it('尊重 prefers-reduced-motion（无障碍动效降级）', () => {
    expect(stripCssComments(v3Css)).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  })
})

describe('QA-令牌 · 布局不再双重算高', () => {
  it('.v3-settings 不再自带视口高度（避免与父 Dialog 的 vh 各算一套）', () => {
    const block = v3Css.match(/\.v3-settings\s*\{([\s\S]*?)\}/)
    expect(block).not.toBeNull()
    // 必须先剥注释：本规则块内的注释正逐字引用了旧的 `calc(100vh - 160px)`（作为修复说明），
    // 不剥注释就会把「说明文字」当成「违规声明」—— 这类误报是护栏被整体弃用的头号原因。
    const decl = stripCssComments(block![1])
    // 回归防护：曾写 height: min(720px, calc(100vh - 160px))，
    // 与 App.tsx 里 Dialog 的 height:88vh 各自基于视口算高，768px 窗口下差 48px。
    expect(decl).not.toMatch(/100vh/)
    expect(decl).toMatch(/flex:\s*1/)
    expect(decl).toMatch(/min-height:\s*0/)
  })
})

/**
 * ★ flex 容器里的 min-height 是**刚性下限**，flex-shrink 突破不了。
 * 「flex:1 1 0 + 一个看起来很小的 min-height」并不等于「可任意压缩」——
 * 当容器高度低于所有子项下限之和时，必然溢出，且溢出量往往不小。
 * 2026-10-06 实机取证（scripts/shot-ui.cjs，最小窗 1024×640）实测到右栏溢出 97px，
 * 两卡分别停在写死的 120 / 132，就是踩了这个坑。
 * 正确写法：下限用 clamp 随视口收缩，让它在极小容器下也能退让。
 */
describe('QA-令牌 · flex 下限必须可收缩', () => {
  it('右栏两卡的 minHeight 用 clamp 而非固定 px', () => {
    const app = readSrc('src/App.tsx')
    // 取右栏两处 card 的 minHeight
    const fixed = app.match(/minHeight:\s*(\d+)\s*[,}]/g)
    // App.tsx 里除右栏外还有别处固定 minHeight（如 card-bd 的 minHeight: 0），
    // 故只断言「不允许出现 ≥ 100 的固定数值下限」——
    // 那种量级正是会与最小窗口打架的档位。
    const risky = (fixed ?? []).map((s) => Number(s.match(/\d+/)![0])).filter((n) => n >= 100)
    expect(
      risky,
      `App.tsx 仍有固定 minHeight ≥ 100px的卡片：${risky.join(', ')}。` +
        '高度下限必须写成 clamp(.., Nvh, ..) 才能在最小窗口下退让。'
    ).toEqual([])
  })
})