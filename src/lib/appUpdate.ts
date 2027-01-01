/** 应用版本比较与 GitHub Release 解析（主进程使用，纯函数便于单测）。 */

export function normalizeVersion(raw: string): number[] | null {
  const m = /^v?(\d+(?:\.\d+){1,3})(?:[-+][0-9A-Za-z.-]+)?$/.exec(raw.trim())
  if (!m) return null
  return m[1].split('.').map((x) => Number(x))
}

/** 仅当 candidate 各段数字严格更新时返回 true；非法版本号返回 false。 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = normalizeVersion(candidate)
  const b = normalizeVersion(current)
  if (!a || !b) return false
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

export interface ReleaseAsset {
  name: string
  size: number
  url: string
  digest: string | null
  sha512?: string
  blockmap?: { size: number; sha256: string }
}

/** 仅选 Windows 安装器（setup exe）；便携版 zip 不用于自动安装。 */
export function selectInstallerAsset(assets: unknown): ReleaseAsset | null {
  if (!Array.isArray(assets)) return null
  const exes = assets
    .map((a) => a as Record<string, unknown>)
    .filter((a): a is Record<string, unknown> & { name: string } => a != null && typeof a.name === 'string' && /\.exe$/i.test(a.name))
  const preferred = exes.find((a) => /setup/i.test(a.name)) ?? null
  if (!preferred || /[<>:"/\\|?*\x00-\x1f]/.test(preferred.name)) return null
  const url = preferred.browser_download_url
  if (typeof url !== 'string' || url.length > 2048) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return null
  } catch {
    return null
  }
  return {
    name: preferred.name as string,
    size: typeof preferred.size === 'number' && preferred.size > 0 ? preferred.size : 0,
    url,
    digest: typeof preferred.digest === 'string' ? preferred.digest : null
  }
}

export interface ParsedRelease {
  tag: string
  title: string
  notes: string
  htmlUrl: string
  publishedAt: string | null
  asset: ReleaseAsset | null
}

export function parseLatestRelease(input: unknown): ParsedRelease | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const r = input as Record<string, unknown>
  if (typeof r.tag_name !== 'string' || !normalizeVersion(r.tag_name)) return null
  if (typeof r.html_url !== 'string') return null
  try {
    const u = new URL(r.html_url)
    if (u.protocol !== 'https:') return null
  } catch {
    return null
  }
  const body = typeof r.body === 'string' ? r.body : ''
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : r.tag_name
  return {
    tag: r.tag_name,
    title: name,
    notes: body.slice(0, 6000),
    htmlUrl: r.html_url,
    publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
    asset: selectInstallerAsset(r.assets)
  }
}
