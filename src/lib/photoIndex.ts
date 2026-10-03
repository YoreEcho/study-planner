/**
 * 同校多背景索引：纯函数，零依赖（可被主进程与 vitest 共用，不 import electron）。
 *
 * 命名约定（两程序共用）：
 *   - 同校多背景：`<id>-photo-1.<ext>` / `<id>-photo-2.<ext>` …（无序号 `<id>-photo.<ext>` 视为第 0 张/兜底）
 *   - 校徽：`<id>-emblem.<ext>`（单张，仅上传，不联网）
 *
 * 关键不变量：取图越界一律回绕（wrap），绝不抛错、绝不越界。
 */

/** 把任意值收敛为合法 photoIndex（universityId → 非负整数）；非法项直接剔除 */
export function normalizePhotoIndex(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== 'string' || k === '') continue
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v)
  }
  return out
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 从「去扩展名后的文件名」提取背景序号。
 *   `bjtu-photo`        → 0
 *   `bjtu-photo-3`      → 3
 *   `bjtu-photo-10`     → 10
 *   `bjtu-photo-1-copy` → null（后缀不干净，拒绝匹配，避免误命中）
 *   `bjtu-emblem`       → 0（校徽单张）
 * 非该校该类的文件 → null。
 */
export function matchUserImageNumber(baseNoExt: string, id: string, kind: 'photo' | 'emblem'): number | null {
  const prefix = `${id}-${kind}`
  if (baseNoExt === prefix) return 0
  const m = baseNoExt.match(new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`))
  if (m) return parseInt(m[1], 10)
  return null
}

/**
 * 在候选背景路径数组中按「序号升序」挑选第 index 张；越界回绕；空数组返回 null。
 * 主进程 ensureImage 与「刷新背景 / 自动轮播」都走这里，保证行为单一可信。
 */
export function pickUserPhoto(images: string[], index: number): string | null {
  if (!Array.isArray(images) || images.length === 0) return null
  const len = images.length
  const raw = typeof index === 'number' && Number.isFinite(index) ? Math.floor(index) : 0
  const i = ((raw % len) + len) % len
  return images[i]!
}
