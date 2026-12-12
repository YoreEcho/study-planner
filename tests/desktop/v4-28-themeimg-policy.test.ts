/**
 * V4.28 · themeimg 图片准入策略（src/lib/themeImagePolicy.ts）行为测试
 * =============================================================
 * 为什么需要这个文件（历史动机，勿删）
 * ------------------------------------------------------------
 * themeimg:// 是本项目**安全最关键**的一条路径：渲染层给出绝对路径，
 * 主进程读文件回传 —— 它本质上是一个「本地文件服务器」。
 *
 * 在本文件出现之前，这套判定逻辑（扩展名白名单 / 根目录白名单 /
 * realpath 前缀比对 / 体积上限）**只有源码文本断言保护**
 * （tests/qa/qa-v413-security-hardening.test.ts 全文 readFileSync + toContain）。
 * 那种断言只能证明「代码没变」，证明不了「行为对」：
 *   - 把 realpath 悄悄降级成 path.resolve（符号链接逃逸）→ 文本断言照样全绿；
 *   - 把 `r + path.sep` 改成 `r`（/user-data 被 /user 部分命中）→ 看不出差别；
 *   - 把 `size > MAX` 改成 `>=`（边界差一字节）→ 同样全绿；
 *   - 把 `.svg` 从白名单里删掉 → 文本断言甚至可能仍命中 MIME 表里的字面量。
 *
 * 所以这里**真跑**：用真实临时目录造真实文件 + 真实符号链接，
 * 逐条验证四道闸的行为与边界。
 *
 * ⚠️ 本文件只测「可脱离 electron 独立验证」的那部分（前三道闸）。
 *   允许根目录的来源（app.getPath('userData')）与第四道闸
 *   （net.fetch + 显式 Content-Type + nosniff）依赖 electron，留在 electron/main.ts，
 *   由 tests/qa/qa-v413-security-hardening.test.ts 做静态接线断言。
 *
 * ★ 落盘纪律：全部夹具建在 os.tmpdir() 下的 mkdtemp 临时目录里，
 *   绝不往仓库里写夹具目录，也绝不硬编码 '/tmp/...' 字面量
 *   （仓库有护栏 tests/qa/qa-test-isolation.test.ts 禁止后者）。
 *   测完用 fs.rmSync(..., { recursive: true, force: true }) 清理自己建的目录。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  THEME_IMG_MAX_BYTES,
  THEME_IMG_MIME,
  THEME_IMG_REASON_TEXT,
  evaluateThemeImage
} from '../../src/lib/themeImagePolicy'

const here = path.dirname(fileURLToPath(import.meta.url))
const projRoot = path.resolve(here, '..', '..')

/** 单个用例用的临时沙箱：base/ 下有允许根 root/、越界目标 outside/、兄弟目录 rootevil/ */
interface Sandbox {
  base: string
  /** 允许服务的根目录（相当于 userData） */
  root: string
  /** 根目录之外（相当于用户随手指的任意绝对路径） */
  outside: string
  /** 与 root 同级、前缀与 root 相同的兄弟目录（用于「部分命中」用例） */
  rootevil: string
}

function makeSandbox(): Sandbox {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'themeimg-'))
  const root = path.join(base, 'root')
  const outside = path.join(base, 'outside')
  const rootevil = path.join(base, 'rootevil')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  fs.mkdirSync(rootevil, { recursive: true })
  return { base, root, outside, rootevil }
}

/** 在指定目录里造一个 n 字节的文件（用 truncate 造稀疏文件，16 MB 也瞬时完成） */
function makeFile(dir: string, name: string, size: number): string {
  const p = path.join(dir, name)
  fs.writeFileSync(p, '')
  if (size > 0) fs.truncateSync(p, size)
  return p
}

function cleanup(sandbox: Sandbox): void {
  fs.rmSync(sandbox.base, { recursive: true, force: true })
}

describe('V4.28 · themeimg 准入策略 · 闸①扩展名白名单', () => {
  it('★★ 非图片扩展名（.json / .txt / 无扩展名）一律 403「forbidden extension」', () => {
    const sb = makeSandbox()
    try {
      const cases = ['settings.json', 'notes.txt', 'noext']
      for (const name of cases) {
        const p = makeFile(sb.root, name, 8)
        const v = evaluateThemeImage(p, [sb.root])
        expect(v.status, `${name} 必须被扩展名白名单拒绝`).toBe(403)
        expect(v.reason, `${name} 的拒绝文案`).toBe('forbidden extension')
      }
    } finally {
      cleanup(sb)
    }
  })

  it('★ 扩展名判定大小写不敏感（.PNG 与 .png 同等对待）', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'Upper.PNG', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status).toBe(200)
      expect(v.mime).toBe('image/png')
    } finally {
      cleanup(sb)
    }
  })

  it('★★ .svg 必须在白名单内，且 mime 为 image/svg+xml（顺带钉住 svg 没被删）', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'icon.svg', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status, '.svg 必须允许').toBe(200)
      expect(v.mime, '.svg 的 mime').toBe('image/svg+xml')
      expect(THEME_IMG_MIME['.svg']).toBe('image/svg+xml')
    } finally {
      cleanup(sb)
    }
  })

  it('★ 白名单必须恰好覆盖 7 种扩展名（多一个少一个都要被发现）', () => {
    expect(Object.keys(THEME_IMG_MIME).sort()).toEqual(
      ['.bmp', '.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'].sort()
    )
  })
})

describe('V4.28 · themeimg 准入策略 · 闸②根目录白名单（路径逃逸）', () => {
  it('★★ 目标在允许根目录之外 → 403「forbidden path」', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.outside, 'secret.png', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status, '根目录外的图片必须被拒').toBe(403)
      expect(v.reason).toBe('forbidden path')
    } finally {
      cleanup(sb)
    }
  })

  it('★★ `..` 穿越到根目录之外 → 403（路径归一化后越界）', () => {
    const sb = makeSandbox()
    try {
      // 造一个真实存在的越界文件，确保 realpath 能解析到它（而不是靠 resolve 兜底）
      const secret = makeFile(sb.outside, 'secret.png', 8)
      const escaped = path.join(sb.root, '..', 'outside', 'secret.png')
      const v = evaluateThemeImage(escaped, [sb.root])
      expect(v.status, '`..` 穿越必须被拒').toBe(403)
      expect(v.reason).toBe('forbidden path')
      // 同一个文件用「未穿越」的绝对路径写出来也必须被拒 —— 两者结论必须一致
      expect(evaluateThemeImage(secret, [sb.root]).status).toBe(403)
    } finally {
      cleanup(sb)
    }
  })

  it('★★ `..` 穿越 + 非白名单扩展名：扩展名闸先命中（顺序即优先级）', () => {
    const sb = makeSandbox()
    try {
      makeFile(sb.outside, 'secret.txt', 8)
      const v = evaluateThemeImage(path.join(sb.root, '..', 'outside', 'secret.txt'), [sb.root])
      expect(v.status).toBe(403)
      expect(v.reason, '扩展名闸应在路径闸之前').toBe('forbidden extension')
    } finally {
      cleanup(sb)
    }
  })

  it('★★★ 部分命中必须被拒：根 `.../x/root` 不得命中 `.../x/rootevil/pic.png`', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.rootevil, 'pic.png', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status, '前缀部分命中必须 403（`r + path.sep` 的价值所在）').toBe(403)
      expect(v.reason).toBe('forbidden path')
    } finally {
      cleanup(sb)
    }
  })

  it('★ 根目录本身（目录而非文件）不构成逃逸：root 下的文件一律允许', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'ok.png', 8)
      expect(evaluateThemeImage(p, [sb.root]).status).toBe(200)
    } finally {
      cleanup(sb)
    }
  })

  it('★ 多根目录：命中任意一个根即放行', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.outside, 'pic.png', 8)
      expect(evaluateThemeImage(p, [sb.root]).status).toBe(403)
      expect(evaluateThemeImage(p, [sb.outside, sb.root]).status).toBe(200)
    } finally {
      cleanup(sb)
    }
  })
})

describe('V4.28 · themeimg 准入策略 · 符号链接逃逸', () => {
  it('★★★ 根目录内指向外部的链接 → 403（realpath 前缀比对的唯一目的）', () => {
    const sb = makeSandbox()
    try {
      const secret = makeFile(sb.outside, 'secret.png', 8)
      // ⚠️ Windows 下创建**文件**符号链接需要管理员或开发者模式；
      //   本机上 symlinkSync(..., 'file') 会「静默不生效」（不抛异常但文件没建出来），
      //   因此这里先试文件符号链接，失败/未生效则退回**目录 junction**
      //   （junction 是 Windows 原生的目录链接，不需要特权，且逃逸语义等价：
      //    realpath 同样会把它解析到根目录之外）。
      let target: string | null = null
      const link = path.join(sb.root, 'link.png')
      try {
        fs.symlinkSync(secret, link, 'file')
        if (fs.existsSync(link)) target = link
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code !== 'EPERM' && code !== 'EACCES' && code !== 'ENOSYS') throw err
      }
      if (!target) {
        const junction = path.join(sb.root, 'escape')
        try {
          fs.symlinkSync(sb.outside, junction, 'junction')
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code
          if (code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS') {
            console.warn(
              `[v4-28] 跳过符号链接逃逸用例：当前环境既无文件符号链接权限、也无法建 junction（${code}）`
            )
            return
          }
          throw err
        }
        target = path.join(junction, 'secret.png')
      }
      const v = evaluateThemeImage(target, [sb.root])
      expect(v.status, '链接指向根外必须 403').toBe(403)
      expect(v.reason).toBe('forbidden path')
    } finally {
      cleanup(sb)
    }
  })
})

describe('V4.28 · themeimg 准入策略 · 闸③存在性与体积上限', () => {
  it('★★ 体积超限 → 413「image too large」', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'big.png', THEME_IMG_MAX_BYTES + 1)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status, '超限必须 413').toBe(413)
      expect(v.reason).toBe('image too large')
    } finally {
      cleanup(sb)
    }
  })

  it('★★ 边界：恰好等于 THEME_IMG_MAX_BYTES → 允许（判据是 `>` 不是 `>=`）', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'exact.png', THEME_IMG_MAX_BYTES)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status, '恰好等于上限必须放行').toBe(200)
      expect(v.mime).toBe('image/png')
    } finally {
      cleanup(sb)
    }
  })

  it('★ 边界：上限 + 1 字节 → 413（与上一条成对，锁死 `>` 与 `>=` 的差别）', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'over.png', THEME_IMG_MAX_BYTES + 1)
      expect(evaluateThemeImage(p, [sb.root]).status).toBe(413)
    } finally {
      cleanup(sb)
    }
  })

  it('★ 目标不存在（但路径在根目录内）→ 404「not found」', () => {
    const sb = makeSandbox()
    try {
      const p = path.join(sb.root, 'ghost.png')
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status).toBe(404)
      expect(v.reason).toBe('not found')
    } finally {
      cleanup(sb)
    }
  })

  it('★ 目标是目录（不是文件）→ 404「not found」', () => {
    const sb = makeSandbox()
    try {
      // ⚠️ 目录名必须带图片扩展名，否则闸①（扩展名白名单）会先命中 403，
      //    根本走不到「不是文件 → 404」这一闸。
      const dirWithImgExt = path.join(sb.root, 'pic.png')
      fs.mkdirSync(dirWithImgExt, { recursive: true })
      const v = evaluateThemeImage(dirWithImgExt, [sb.root])
      expect(v.status, '目录不是图片文件').toBe(404)
      expect(v.reason).toBe('not found')
    } finally {
      cleanup(sb)
    }
  })
})

describe('V4.28 · themeimg 准入策略 · 正常路径', () => {
  it('★★ 根目录内的普通图片 → 200 且 mime 正确', () => {
    const sb = makeSandbox()
    try {
      const p = makeFile(sb.root, 'ok.jpg', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status).toBe(200)
      expect(v.mime).toBe('image/jpeg')
    } finally {
      cleanup(sb)
    }
  })

  it('★ 根目录的子目录里的图片 → 200（子目录也在白名单内）', () => {
    const sb = makeSandbox()
    try {
      const sub = path.join(sb.root, 'data', 'theme')
      fs.mkdirSync(sub, { recursive: true })
      const p = makeFile(sub, 'bg.webp', 8)
      const v = evaluateThemeImage(p, [sb.root])
      expect(v.status).toBe(200)
      expect(v.mime).toBe('image/webp')
    } finally {
      cleanup(sb)
    }
  })
})

describe('V4.28 · themeimg 准入策略 · 接线（策略模块必须真的被 main.ts 用上）', () => {
  it('★ electron/main.ts 必须 import 并调用本模块的总判定函数（防止抽离后没人接线）', () => {
    const mainSrc = fs.readFileSync(path.join(projRoot, 'electron', 'main.ts'), 'utf-8')
    expect(mainSrc, 'main.ts 必须 import 策略模块').toContain("from '../src/lib/themeImagePolicy'")
    expect(mainSrc, 'main.ts 必须调用总判定函数').toContain('evaluateThemeImage(')
  })

  it('★ 第四道闸（显式 Content-Type + nosniff）必须留在 electron/main.ts', () => {
    const mainSrc = fs.readFileSync(path.join(projRoot, 'electron', 'main.ts'), 'utf-8')
    expect(mainSrc).toContain("headers.set('Content-Type'")
    expect(mainSrc).toContain('X-Content-Type-Options')
    expect(mainSrc).toContain("'nosniff'")
  })

  it('★★ Content-Type 必须取自「本次判定的 mime」，不得写死（写死 = 内容类型混淆）', () => {
    // ⚠️ 这条是变异测试补出来的护栏：
    //   既有 QA 护栏只断言 main.ts 里存在 `headers.set('Content-Type'` 这个字面量，
    //   把它改成 `headers.set('Content-Type', 'text/html')` 护栏照样全绿 ——
    //   而那正是「.svg 被声明成 text/html」的可利用形态。
    //   因此这里要求它必须来自判定结果的 verdict.mime（即白名单表查出来的 mime）。
    const mainSrc = fs.readFileSync(path.join(projRoot, 'electron', 'main.ts'), 'utf-8')
    expect(
      mainSrc,
      "Content-Type 必须用 verdict.mime（判定结果里的 mime），不得写死常量"
    ).toMatch(/headers\.set\('Content-Type',\s*verdict\.mime\s*\)/)
  })

  it('★★ main.ts 的拒绝文案表必须与策略模块逐字一致（防止两份副本漂移）', () => {
    // ⚠️ 这条同样是变异测试补出来的护栏：
    //   拒绝文案在两个文件里各有一份（main.ts 必须自带字面量，QA 护栏按源码钉住它；
    //   策略模块也有一份权威副本，因为 verdict.reason 要带文案）。
    //   两份一旦漂移，线上响应体就会与判定结果不一致 —— 必须逐字比对。
    const mainSrc = fs.readFileSync(path.join(projRoot, 'electron', 'main.ts'), 'utf-8')
    for (const code of ['forbiddenExtension', 'forbiddenPath', 'notFound', 'imageTooLarge'] as const) {
      const m = mainSrc.match(new RegExp(`${code}:\\s*'([^']*)'`))
      expect(m, `main.ts 必须有 ${code} 的文案字面量`).not.toBeNull()
      expect(m![1], `main.ts 与策略模块的 ${code} 文案必须逐字一致`).toBe(THEME_IMG_REASON_TEXT[code])
    }
  })
})
