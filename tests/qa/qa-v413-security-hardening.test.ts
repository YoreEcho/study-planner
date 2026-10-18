/**
 * V4.13 安全加固护栏（静态断言）
 * =============================================================
 * 本轮审计（2026-10-07，版本 4.3.4）发现并修掉四个问题，各自对应下面一组断言。
 * 之所以用静态断言而不是行为测试：这些都是**入口校验**，
 * 行为测试要真起一个 Electron 主进程 + 造符号链接 / 造越界路径，
 * 成本高且不稳定；而「校验还在不在」恰恰是静态断言最擅长钉的东西。
 *
 * ① themeimg 自定义协议曾是「无白名单的本地文件服务器」。
 *    `themeimg://local?path=<任意绝对路径>` 会被主进程 net.fetch 读出并回给渲染层。
 *    现已收敛为 userData 内的图片：扩展名白名单 + 根目录白名单 + 体积上限 + nosniff。
 * ② 三个窗口都没有装导航护栏。渲染层 window.open() 会创建**继承同一份 preload**
 *    的新窗口，且该窗口可被导航到任意远程地址 —— 凑齐就是「远程页面 + 全部 IPC」。
 * ③ settings:set 的 periodTimes 只查了 Array.isArray，没查元素，
 *    而 writeSettings 是裸原子写、readSettings 才归一化 → 脏数据直达磁盘与界面。
 * ④ holiday:setOverride 的 kind / asWeekday / name 是裸转换落盘。
 *
 * ⚠️ 这些断言全是「防回归」，不是「证明安全」。真正的安全边界在
 *    contextIsolation:true + nodeIntegration:false + preload 通道白名单，
 *    那三条由 tests/qa/qa-v2-ipc.test.ts 等既有护栏负责。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..', '..')
const mainSrc = readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8')
const ipcSrc = readFileSync(path.join(ROOT, 'electron', 'ipc.ts'), 'utf8')
const preloadSrc = readFileSync(path.join(ROOT, 'electron', 'preload.ts'), 'utf8')

/** 剥掉块注释与整行 // 注释，避免断言命中注释里的同名字符串（本轮实测踩过） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

const mainCode = stripComments(mainSrc)
const ipcCode = stripComments(ipcSrc)

describe('V4.13-① themeimg 协议必须收敛为「userData 内的图片」', () => {
  it('★★ 必须存在根目录白名单，且唯一根是 userData（不是任意绝对路径）', () => {
    expect(mainCode, '应有 themeImgAllowedRoots').toContain('function themeImgAllowedRoots')
    expect(mainCode, '根目录必须取自 app.getPath(\'userData\')').toContain("app.getPath('userData')")
    expect(mainCode, 'handler 必须调用根目录判定').toContain('isPathInsideRoots')
  })

  it('★★ 前缀比对必须走 realpath（path.resolve 挡不住符号链接逃逸）', () => {
    expect(mainCode, '必须有 realpath 归一化').toContain('fs.realpathSync')
    // 只做 path.resolve 的版本曾被认为「够用了」，这里显式禁止回退成纯 resolve 比对
    expect(mainCode, 'isPathInsideRoots 内部应经 realOrResolve').toMatch(
      /function isPathInsideRoots[\s\S]{0,400}realOrResolve/
    )
    // 前缀必须是「整段」匹配（root + path.sep），否则 /user-data 会被 /user 命中
    expect(mainCode, '前缀须带 path.sep，防部分命中').toContain('r + path.sep')
  })

  it('★ 扩展名白名单：非图片扩展名一律 403（杜绝把 json 当图读走）', () => {
    expect(mainCode, '应有 MIME 表作为白名单').toContain('THEME_IMG_MIME')
    expect(mainCode, 'handler 应据扩展名拒绝').toContain('forbidden extension')
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']) {
      expect(mainCode, `白名单应含 ${ext}`).toContain(`'${ext}'`)
    }
    // .svg 必须被声明成 image/svg+xml：它是 XML、可内嵌 script
    expect(mainCode, '.svg 的类型须为 image/svg+xml').toContain("'.svg': 'image/svg+xml'")
  })

  it('★ 必须禁嗅探 + 显式 Content-Type（防内容类型混淆）', () => {
    expect(mainCode, '必须设置 X-Content-Type-Options: nosniff').toContain('X-Content-Type-Options')
    expect(mainCode, '必须设置 nosniff').toContain("'nosniff'")
    expect(mainCode, '必须显式覆写 Content-Type').toContain("headers.set('Content-Type'")
  })

  it('★ 必须有体积上限（原实现 stream:true 且无上限）', () => {
    expect(mainCode, '应定义体积上限常量').toContain('THEME_IMG_MAX_BYTES')
    expect(mainCode, '超限须返回 413').toContain('image too large')
    expect(mainCode, '超限判据须用 statSync 拿到的 size').toContain('size > THEME_IMG_MAX_BYTES')
  })

  it('★ 取文件失败 / 上游非 2xx 一律 404，不得把异常抛给渲染层', () => {
    expect(mainCode, 'statSync 失败须 404').toMatch(/catch\s*\{\s*return new Response\('not found', \{ status: 404 \}\)/)
    expect(mainCode, '上游 !ok 须 404').toContain('upstream.ok')
    expect(mainCode, 'net.fetch 外层须 try/catch').toMatch(/try\s*\{\s*const upstream = await net\.fetch/)
  })
})

describe('V4.13-② 三个窗口都必须装导航护栏', () => {
  it('★★ setWindowOpenHandler 一律 deny（新窗口会继承同一份 preload）', () => {
    expect(mainCode, '必须有 setWindowOpenHandler').toContain('setWindowOpenHandler')
    expect(mainCode, '必须是 deny 而不是 allow').toMatch(/setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/)
  })

  it('★★ will-navigate 必须拦截跨源导航（只放行同 URL 重载）', () => {
    expect(mainCode, '必须监听 will-navigate').toContain("on('will-navigate'")
    expect(mainCode, '同 URL 重载要放行（dev 态 vite HMR 依赖它）').toMatch(
      /url === win\.webContents\.getURL\(\)/
    )
    expect(mainCode, '其余一律 preventDefault').toContain('event.preventDefault()')
  })

  it('★★ 护栏必须装在**三个**窗口上（主窗 / 提醒窗 / 挂件窗，漏一个就留一个特权窗）', () => {
    const calls = mainCode.match(/hardenWindowNavigation\(win\)/g) ?? []
    expect(calls.length, 'hardenWindowNavigation(win) 应被调用 3 次').toBe(3)
    // 三个 create 函数都必须真的出现
    for (const fn of ['createMainWindow', 'createReminderWindow', 'createWidgetWindow']) {
      expect(mainCode, `应存在 ${fn}`).toContain(`function ${fn}`)
    }
  })

  it('★ 安全基线不能被放宽：三窗都必须 contextIsolation + !nodeIntegration', () => {
    const iso = mainCode.match(/contextIsolation: true/g) ?? []
    const nodeOff = mainCode.match(/nodeIntegration: false/g) ?? []
    expect(iso.length, '三个窗口都要 contextIsolation: true').toBe(3)
    expect(nodeOff.length, '三个窗口都要 nodeIntegration: false').toBe(3)
  })
})

describe('V4.13-③ settings:set 必须归一化 periodTimes', () => {
  it('★★ periodTimes 不得原样落盘（writeSettings 是裸原子写）', () => {
    const at = ipcCode.indexOf("handle('settings:set'")
    expect(at, '应能找到 settings:set handler').toBeGreaterThan(-1)
    const body = ipcCode.slice(at, ipcCode.indexOf("\n  handle(", at))
    expect(body, '必须调用 normalizePeriodTimes').toContain('normalizePeriodTimes')
    // 曾经的写法：只查数组、元素原样写
    expect(body, '不得再把 partial.periodTimes 原样赋给 merged').not.toMatch(
      /periodTimes:\s*Array\.isArray\(partial\.periodTimes\)\s*\?\s*partial\.periodTimes/
    )
  })

  it('★ 「未传 periodTimes」仍须沿用 current（部分更新语义不能被归一化破坏）', () => {
    const at = ipcCode.indexOf("handle('settings:set'")
    const body = ipcCode.slice(at, ipcCode.indexOf("\n  handle(", at))
    expect(body, '非数组（含 undefined）须回落 current.periodTimes').toContain('current.periodTimes')
  })

  it('★ ipc.ts 必须真的 import 了 normalizePeriodTimes', () => {
    expect(ipcCode).toMatch(/import\s*\{[^}]*normalizePeriodTimes[^}]*\}\s*from\s*'\.\/store'/)
  })
})

describe('V4.13-④ holiday:setOverride 必须校验 kind / asWeekday / name', () => {
  it('★★ kind 只接受 holiday | workday（此前是裸 as HolidayKind 落盘）', () => {
    const at = ipcCode.indexOf("handle('holiday:setOverride'")
    expect(at, '应能找到 holiday:setOverride handler').toBeGreaterThan(-1)
    const body = ipcCode.slice(at, ipcCode.indexOf("\n  handle(", at))
    expect(body, '必须校验 kind').toMatch(/input\.kind !== 'holiday' && input\.kind !== 'workday'/)
    expect(body, '非法 kind 须抛错').toContain('kind 必须为 holiday 或 workday')
  })

  it('★★ asWeekday 必须是 1-7 的整数（1.5 / NaN / 0 / 8 都会被 typeof number 漏过）', () => {
    const at = ipcCode.indexOf("handle('holiday:setOverride'")
    const body = ipcCode.slice(at, ipcCode.indexOf("\n  handle(", at))
    expect(body, '必须校验整数性').toContain('Number.isInteger(input.asWeekday)')
    expect(body, '必须校验下界').toContain('input.asWeekday < 1')
    expect(body, '必须校验上界').toContain('input.asWeekday > 7')
  })

  it('★ name 必须有长度上限（会被原样写进 userData/data/holidays.json）', () => {
    const at = ipcCode.indexOf("handle('holiday:setOverride'")
    const body = ipcCode.slice(at, ipcCode.indexOf("\n  handle(", at))
    expect(body, '必须校验 name 长度').toMatch(/input\.name\.length > 50/)
  })
})

describe('V4.13-⑤ preload 暴露面不得被悄悄放大', () => {
  it('★ invoke 白名单校验必须保留（非白名单通道直接 reject）', () => {
    expect(preloadSrc).toContain('ALL_INVOKE_CHANNELS.includes(channel)')
    expect(preloadSrc).toContain('非法 IPC 通道')
  })

  it('★ 事件订阅白名单校验必须保留', () => {
    expect(preloadSrc).toContain('ALL_EVENT_CHANNELS.includes(channel)')
    expect(preloadSrc).toContain('非法事件通道')
  })

  it('★ 不得出现 nodeIntegration / sandbox 放宽的痕迹', () => {
    expect(mainCode, '不得出现 nodeIntegration: true').not.toContain('nodeIntegration: true')
    expect(mainCode, '不得出现 contextIsolation: false').not.toContain('contextIsolation: false')
    expect(mainCode, '不得关闭 webSecurity').not.toContain('webSecurity: false')
  })
})
