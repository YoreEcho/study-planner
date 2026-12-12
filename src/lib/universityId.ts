/**
 * 院校 id 生成与校验：纯函数，零依赖（可被主进程与 vitest 共用，不 import electron）。
 *
 * 为什么 id 规则值得单独一个模块：
 *   id 直接决定图片文件名 —— `<id>-emblem.png` / `<id>-photo-1.jpg`。
 *   一旦 id 里混进分隔符、点、空格，裁切工具就会拒绝写盘（那里还有一道更严的白名单），
 *   表现为「院校加好了，但死活传不了图」。所以这里的清洗规则必须与工具侧**逐字对齐**。
 *
 * 两侧必须一致的正则：
 *   - 主应用：本文件的 UNIVERSITY_ID_RE
 *   - 裁切工具：uni-image-cropper/lib/saveTarget.js 的 ID_RE
 *   tests/data/university-id.test.ts 里有交叉断言防止单边漂移。
 */

/**
 * id 形态白名单：字母开头，仅字母 / 数字 / 连字符，**且必须以字母或数字结尾**。
 *
 * ★ 为什么禁止尾连字符：`abc-` 拼出来的文件名是 `abc--photo-1.jpg`，
 *   而裁切工具用 `^<id>-photo-(\d+)$` 匹配时前缀成了 `abc--photo` —— 图能存进去却读不出来。
 *   两侧正则同步修改为 `(?:[a-z0-9-]*[a-z0-9])?`，交叉断言见 tests/data/university-id.test.ts。
 */
export const UNIVERSITY_ID_RE = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/i

/** id 最大长度（超出截断，避免生成畸形长文件名） */
export const MAX_ID_LEN = 32

/**
 * 参与 id 生成的英文虚词。
 * 与既有院校 id 风格对齐：`of` / `the` / `and` 不进缩写，
 * 例如 Beijing University of Posts and Telecommunications → bupt。
 */
export const ID_STOPWORDS: readonly string[] = ['of', 'the', 'and', 'at', 'for', 'in', 'on']

/**
 * id 是否合法（形态 + 长度）。
 * 注意：**不做**唯一性判断 —— 唯一化请调 ensureUniqueId。
 */
export function isValidUniversityId(id: unknown): boolean {
  return typeof id === 'string' && id !== '' && UNIVERSITY_ID_RE.test(id) && id.length <= MAX_ID_LEN
}

/**
 * 把任意字符串清洗成 id 允许的形态：
 *   - 空格 / 下划线 → 连字符
 *   - 剔除一切非字母数字连字符（中文、点、斜杠等一律去掉）
 *   - 合并连续连字符、去掉首尾连字符
 *   - 不以字母开头时补前缀 `u`（正则要求字母开头）
 *   - 超长截断
 * @returns 一定返回字符串（可能为空串，调用方再判）
 */
export function sanitizeIdPart(raw: string): string {
  let s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
  if (s === '') return ''
  if (!/^[a-z]/.test(s)) s = 'u' + s
  if (s.length > MAX_ID_LEN) s = s.slice(0, MAX_ID_LEN).replace(/-+$/g, '')
  return s
}

/**
 * 生成候选 id（**不做唯一性处理**）。
 *
 * 优先级：
 *   ① 手填 id    —— 用户明确指定，优先采纳（清洗后返回）
 *   ② 英文名派生 —— 拆词去虚词；≥2 个有效词取首字母缩写（bupt / sjtu / nudt 风格），
 *                    只剩 1 个词时取该词全拼（Xidian → xidian）
 *   ③ 都没有     —— 抛错，由界面引导用户补填
 *
 * @throws 中文错误，直接冒泡到界面 snackbar
 */
export function buildIdCandidate(input: { id?: string; enName?: string }): string {
  const manual = typeof input?.id === 'string' ? input.id.trim() : ''
  if (manual !== '') {
    // ★ 先判长度再清洗：手填超长应当**报错**让用户改，而不是悄悄截断成另一个 id
    if (manual.length > MAX_ID_LEN) {
      throw new Error(`院校 id 不能超过 ${MAX_ID_LEN} 个字符`)
    }
    const cleaned = sanitizeIdPart(manual)
    if (cleaned === '') {
      throw new Error('院校 id 只允许英文字母开头，且只能包含字母 / 数字 / 连字符（用于图片文件名 <id>-photo-1.jpg）')
    }
    return cleaned
  }

  const en = typeof input?.enName === 'string' ? input.enName.trim() : ''
  const words = en
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.trim())
    .filter((w) => w !== '' && !ID_STOPWORDS.includes(w.toLowerCase()))

  if (words.length === 0) {
    throw new Error('缺少英文名称，无法自动生成院校 id，请手动填写')
  }

  // ≥2 个词 → 首字母缩写；1 个词 → 全拼（既有 20 所里 xidian / tsinghua 都是这个路子）
  const raw =
    words.length >= 2
      ? words.map((w) => w[0]!.toLowerCase()).join('')
      : words[0]!.toLowerCase()

  const cleaned = sanitizeIdPart(raw)
  if (cleaned === '') {
    throw new Error('缺少英文名称，无法自动生成院校 id，请手动填写')
  }
  return cleaned
}

/**
 * 在已有 id 集合上保证唯一：**冲突不报错，自动加后缀**。
 *
 * 后缀策略：base → base-2 → … → base-9 → base-<时间戳后 4 位>（兜底，几乎不可能用到）。
 * 不报错的理由：用户在表单里填「清华大学」时不应该被"id 已存在"打断；
 * 最终 id 由界面回显 + 保存成功的提示明说（例如「已新增院校（id=qinghua-2）」）。
 *
 * @param base 候选 id（建议已过 buildIdCandidate）
 * @param taken 已占用的 id 集合
 */
export function ensureUniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set<string>(taken)
  if (!used.has(base)) return base
  for (let n = 2; n <= 9; n++) {
    const cand = `${base}-${n}`
    if (!used.has(cand)) return cand
  }
  return `${base}-${String(Date.now()).slice(-4)}`
}
