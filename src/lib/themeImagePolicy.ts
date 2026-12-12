/**
 * themeimg 自定义协议的文件准入策略（V4.28）
 * =============================================================
 * ⚠️ 为什么要把这段逻辑从 electron/main.ts 抽出来（历史动机，勿删）
 * ------------------------------------------------------------
 * themeimg:// 是一个「本地文件服务器」：渲染层给出绝对路径，主进程读文件回传。
 * 它是本项目安全最关键的路径之一，但在这份抽离之前，它**全部的判定逻辑
 * （扩展名白名单 / 根目录白名单 / realpath 前缀比对 / 体积上限）只被
 * 「源码文本断言」保护**—— tests/qa/qa-v413-security-hardening.test.ts 全文
 * 是 readFileSync + toContain 匹配 electron/main.ts 的源码字符串。
 * 那种断言只能证明「代码没变」，不能证明「行为对」：
 *   - 把 realpath 悄悄降级成 path.resolve（符号链接逃逸），文本断言仍可能全绿；
 *   - 把 `r + path.sep` 改成 `r`（部分命中 /user-data 被 /user 命中），文本断言看不出差别；
 *   - 把 `size > THEME_IMG_MAX_BYTES` 改成 `>=`（边界差一字节），文本断言同样全绿。
 * 因此把「可脱离 electron 独立验证」的判定逻辑搬进本模块，
 * 由 tests/desktop/theme-image-policy.test.ts **真跑**这些边界。
 *
 * ✅ 为什么本模块可以 import node:fs / node:path
 * ------------------------------------------------------------
 * 本模块**只被 electron/main.ts（主进程）import**，渲染层没有任何模块引用它，
 * 因此它不会进入渲染层 bundle（vite 只会把「被渲染层 import 到的模块」打包），
 * 使用 Node 内置模块是安全的。若将来渲染层需要引用，必须先把这层判定
 * 剥离成纯函数（不碰 fs），否则打包会因 node:fs 而失败。
 *
 * 🚧 分工边界（不要越界）
 * ------------------------------------------------------------
 *   本模块（可独立验证）：扩展名白名单 / 根目录白名单 / realpath 前缀比对 / 体积上限
 *   electron/main.ts：允许根目录的来源（app.getPath('userData')）、net.fetch、响应头
 *                     （显式 Content-Type + X-Content-Type-Options: nosniff）
 *   —— 第四道闸（响应头 + net.fetch）依赖 electron 的 net，留在主进程。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 扩展名 → MIME 白名单（与 electron/universityImage.ts 的 USER_IMAGE_EXTS 同口径） */
export const THEME_IMG_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml'
}

/** 单张图片体积上限：本地图片超过 16 MB 一律视为异常输入（原实现无上限 + stream:true） */
export const THEME_IMG_MAX_BYTES = 16 * 1024 * 1024

/**
 * 拒绝原因 → 对外响应体文案（**本模块的权威副本**）。
 *
 * ⚠️ electron/main.ts 里有一份字面量相同的副本（QA 护栏按源码文本钉住那四个字符串，
 *   所以 main.ts 侧必须自己写出来，不能只 import）。两份副本必须始终一致 ——
 *   tests/desktop/theme-image-policy.test.ts 有一条用例专门比对两者，
 *   防止「改了一处忘了另一处」导致线上文案与判定结果对不上。
 */
export const THEME_IMG_REASON_TEXT = {
  forbiddenExtension: 'forbidden extension',
  forbiddenPath: 'forbidden path',
  notFound: 'not found',
  imageTooLarge: 'image too large'
} as const

/** 拒绝原因码（main.ts 用它查文案表，保证线上文案与策略模块一致） */
export type ThemeImageReasonCode = keyof typeof THEME_IMG_REASON_TEXT

/**
 * 判定结果（可辨识联合：按 status 收窄后拿到 mime / code）。
 * - code：语义化原因码（稳定标识）
 * - reason：对外文案（403 forbidden extension / forbidden path、404 not found、413 image too large）
 * - mime：仅 200 分支存在
 */
export type ThemeImageVerdict =
  | { status: 200; code: 'ok'; reason: 'ok'; mime: string }
  | {
      status: 403
      code: 'forbiddenExtension' | 'forbiddenPath'
      reason: 'forbidden extension' | 'forbidden path'
      mime?: undefined
    }
  | { status: 404; code: 'notFound'; reason: 'not found'; mime?: undefined }
  | { status: 413; code: 'imageTooLarge'; reason: 'image too large'; mime?: undefined }

/** realpath 归一化（不存在时退化为 path.resolve，仅用于前缀比对） */
export function realOrResolve(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

/** 判定 filePath 是否落在允许根目录之内（realpath 后做整段前缀比对，防部分命中） */
export function isPathInsideRoots(filePath: string, roots: string[]): boolean {
  const target = realOrResolve(filePath)
  return roots.some((root) => {
    const r = realOrResolve(root)
    return target === r || target.startsWith(r + path.sep)
  })
}

/**
 * themeimg 前三道闸的总判定（第四道闸的响应头在 electron/main.ts）。
 *
 * 顺序即优先级，任意一道不过即拒：
 *   ① 扩展名白名单 → 403
 *   ② 根目录白名单（realpath 整段前缀比对）→ 403
 *   ③ 体积上限 / 文件不存在 → 413 / 404
 */
export function evaluateThemeImage(filePath: string, roots: string[]): ThemeImageVerdict {
  // 闸①：扩展名白名单
  const ext = path.extname(filePath).toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(THEME_IMG_MIME, ext)) {
    return {
      status: 403,
      code: 'forbiddenExtension',
      reason: THEME_IMG_REASON_TEXT.forbiddenExtension
    }
  }
  // 闸②：根目录白名单（realpath 前缀比对，防符号链接逃逸与部分命中）
  if (!isPathInsideRoots(filePath, roots)) {
    return { status: 403, code: 'forbiddenPath', reason: THEME_IMG_REASON_TEXT.forbiddenPath }
  }
  // 闸③：文件存在性 + 体积上限
  let size = 0
  try {
    const st = fs.statSync(filePath)
    if (!st.isFile()) return { status: 404, code: 'notFound', reason: THEME_IMG_REASON_TEXT.notFound }
    size = st.size
  } catch {
    return { status: 404, code: 'notFound', reason: THEME_IMG_REASON_TEXT.notFound }
  }
  if (size > THEME_IMG_MAX_BYTES) {
    return { status: 413, code: 'imageTooLarge', reason: THEME_IMG_REASON_TEXT.imageTooLarge }
  }
  return { status: 200, code: 'ok', reason: 'ok', mime: THEME_IMG_MIME[ext]! }
}
