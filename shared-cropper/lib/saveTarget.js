/**
 * 落盘路径解析纯函数（零第三方依赖；不 import Electron，也不碰 DOM）。
 *
 * 为什么单独成文件：`main.js` 在 import 期就 `require('electron')`，无法被 node:test 加载；
 * 而"id 净化"这件事恰恰是最需要被测试钉死的（路径穿越 = 写到 uni-images 目录之外）。
 * 抽成纯函数后，`test/saveTarget.test.mjs` 可以直接对着它打各种恶意输入。
 *
 * 与主应用 `electron/universityImage.ts` 的契约：
 *   - 文件名口径：`<院校id>-<emblem|photo>.<ext>`，匹配时大小写不敏感、多余的点会破坏匹配
 *   - 扩展名白名单顺序即优先级（.png 优先于 .jpg）
 */
'use strict'

const path = require('node:path')

/** 与主应用 USER_IMAGE_EXTS 完全一致（顺序即优先级） */
const USER_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']
const KINDS = ['emblem', 'photo']
/**
 * id 形态白名单：字母开头，仅字母 / 数字 / 连字符，且必须以字母或数字结尾。
 * ★ 与主应用 src/lib/universityId.ts 的 UNIVERSITY_ID_RE 必须逐字一致（有交叉断言守卫）。
 * ★ 禁止尾连字符的原因：`abc-` 会拼出 `abc--photo-1.jpg`，
 *   而 matchUserImageNumber 用 `^<id>-photo-(\d+)$` 匹配时前缀成了 `abc--photo`，
 *   结果是「图存进去了但读不出来」——比直接拒绝更难排查。
 */
const ID_RE = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/i
/** 各 kind 的默认扩展名（未指定或指定非法时回退） */
const DEFAULT_EXT = { emblem: 'png', photo: 'jpg' }

/**
 * 归一化扩展名：去点、转小写；不在白名单内则回退为该 kind 的默认值。
 * @returns {string} 不带点的扩展名
 */
function normalizeExt(ext, kind) {
  const fallback = DEFAULT_EXT[kind] || DEFAULT_EXT.emblem
  const raw = String(ext == null || ext === '' ? fallback : ext)
    .toLowerCase()
    .replace(/^\./, '')
  return USER_IMAGE_EXTS.indexOf('.' + raw) >= 0 ? raw : fallback
}

/**
 * id 是否安全且合法。
 * @param {string} id
 * @param {Set<string>|null} [knownIds] 主应用院校清单 id 集合；传入时要求 id 必须属于该集合
 */
function isSafeId(id, knownIds) {
  if (typeof id !== 'string' || id === '') return false
  if (!ID_RE.test(id)) return false // 正则已排除分隔符、点、盘符、`..`、空串
  if (knownIds && !knownIds.has(id)) return false
  return true
}

/**
 * 解析落盘目标。任何可疑输入一律抛错，绝不返回目录外的路径。
 * @param {string} dir 目标目录（%APPDATA%/study-planner/uni-images）
 * @param {string} id 院校 id
 * @param {'emblem'|'photo'} kind
 * @param {string} [ext] 期望扩展名（可带点）
 * @param {Set<string>|null} [knownIds] 院校 id 白名单
 * @param {number|null} [seq] 背景序号（仅 kind==='photo' 生效，>=1）→ stem = `<id>-photo-<seq>`；
 *                            传 null/undefined 时为旧口径 `<id>-photo`（无序号，主应用视为第一张）
 * @returns {{ stem: string, ext: string, target: string }}
 */
function resolveSaveTarget(dir, id, kind, ext, knownIds, seq) {
  if (KINDS.indexOf(kind) < 0) throw new Error('非法参数：kind 必须为 emblem 或 photo')
  if (!isSafeId(id, knownIds)) {
    throw new Error(`非法参数：id 不合法或不属于院校清单（${JSON.stringify(id)}）`)
  }
  const useExt = normalizeExt(ext, kind)
  // 校徽恒为单张，不使用序号（主应用 emblem 也只取一张）
  let stem = `${id}-${kind}`
  if (kind === 'photo' && seq != null) {
    if (!Number.isInteger(seq) || seq < 1) throw new Error('非法参数：背景序号 seq 必须为 >=1 的整数')
    stem = `${id}-${kind}-${seq}`
  }
  const target = path.join(dir, `${stem}.${useExt}`)

  // 兜底断言：目标必须严格位于 dir 内（正常路径下恒成立，此处防未来改动的回归）
  const rel = path.relative(path.resolve(dir), path.resolve(target))
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('非法参数：解析出的目标路径越出目录')
  }
  return { stem, ext: useExt, target }
}

/**
 * 该校下一张背景应使用的序号（纯函数：只吃文件名数组，不碰 fs，便于单测）。
 * 口径：无序号的旧文件 `<id>-photo.*` 视为第 1 张；`<id>-photo-<N>.*` 取 N。
 * 返回 max(已存在序号) + 1；一张都没有时返回 1 —— 保证**永不覆盖**既有背景。
 *
 * @param {string[]} fileNames 目标目录下的文件名列表（可含无关文件）
 * @param {string} id 院校 id
 * @returns {number} 下一个可用序号（>=1）
 */
function nextPhotoSeq(fileNames, id) {
  let max = 0
  const prefix = `${String(id).toLowerCase()}-photo`
  for (const f of fileNames || []) {
    const base = String(f).toLowerCase().endsWith('.tmp') ? String(f).slice(0, -4) : String(f)
    const stem = path.basename(base, path.extname(base)).toLowerCase()
    if (stem === prefix) {
      max = Math.max(max, 1) // 旧命名：无序号 → 第 1 张
      continue
    }
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(stem)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return max + 1
}

/**
 * 取文件名的归一化 stem —— 剥离可选 `.tmp` 后缀、去扩展名、转小写。
 * `<id>-<kind>` 的匹配一律以它为准（大小写不敏感；多余的点会破坏匹配）。
 *
 * @param {string} fileName
 * @returns {string} 小写 stem
 */
function stemOf(fileName) {
  const s = String(fileName)
  const base = s.toLowerCase().endsWith('.tmp') ? s.slice(0, -4) : s
  return path.basename(base, path.extname(base)).toLowerCase()
}

/**
 * 删除目标的 stem 候选集合（tool:deleteImage 的校验依据，纯函数便于单测）。
 *
 * 口径必须与 `resolveSaveTarget` 写侧严格互逆，否则会出现"写进去却删不掉 / 删错张"：
 *   - emblem → [`${id}-emblem`]（恒为单张）
 *   - photo  → seq >= 2 时只含 `${id}-photo-<seq>`；
 *              seq == 1（或 null）时**同时**含旧命名 `${id}-photo` 与 `${id}-photo-1`
 *              —— 旧口径的 `<id>-photo.<ext>` 在主应用里同样是"第 1 张"
 *
 * ⚠️ 这里不做 knownIds 校验（保持纯函数），由 main.js 在调用前完成院校白名单校验。
 *
 * @param {string} id 院校 id
 * @param {'emblem'|'photo'} kind
 * @param {number|null} [seq] 背景序号（仅 photo 生效）；null/0/'' 视为第 1 张
 * @returns {string[]} 待删 stem 列表（小写）
 */
function deleteStems(id, kind, seq) {
  if (KINDS.indexOf(kind) < 0) throw new Error('非法参数：kind 必须为 emblem 或 photo')
  if (!isSafeId(id, null)) throw new Error(`非法参数：id 形态不合法（${JSON.stringify(id)}）`)

  if (kind === 'emblem') return [`${String(id).toLowerCase()}-emblem`]

  const useSeq = seq === 0 || seq === '' || seq == null ? 1 : seq
  if (!Number.isInteger(useSeq) || useSeq < 1) {
    throw new Error('非法参数：背景序号 seq 必须为 >=1 的整数')
  }
  const prefix = `${String(id).toLowerCase()}-photo`
  // seq=1 必须连带旧命名一起删：主应用把 `<id>-photo.*` 也当作第 1 张
  return useSeq === 1 ? [prefix, `${prefix}-1`] : [`${prefix}-${useSeq}`]
}

/** 命中 stem 集合的文件名列表（纯函数，供删除前统计与单测） */
function matchStems(fileNames, stems) {
  const set = new Set(stems || [])
  return (fileNames || []).filter((f) => set.has(stemOf(f)))
}

module.exports = {
  USER_IMAGE_EXTS,
  KINDS,
  isSafeId,
  normalizeExt,
  stemOf,
  resolveSaveTarget,
  nextPhotoSeq,
  deleteStems,
  matchStems
}
