/**
 * 院校图片取图（V3 §2.3 / §T02 N17）—— **仅用户本地上传，绝不联网**。
 *
 * 取图逻辑（两程序共用命名约定）：
 *   - 背景：`<universityId>-photo.<ext>`（兜底/第 0 张）或 `<universityId>-photo-1.<ext>` / `-2.<ext>` …（多张，按序号升序）
 *   - 校徽：`<universityId>-emblem.<ext>`（单张）
 *   - 目录：userData/uni-images/（放好即生效，点「重新读取图片」或「刷新背景」刷新）
 *
 * 行为：
 *   - 背景按 store 中的 `photoIndex[universityId]` 取第 N 张，越界回绕（wrap），永不抛错；
 *     该校无任何自定义背景 → 返回 null → 渲染层走纯色渐变 + 校训。
 *   - 校徽同理：有则取，无则 null（不联网下载，避免覆盖用户上传的图）。
 *
 * 零新增依赖；任何异常一律静默返回 null。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { University, UniversityCustomImages, UniversityImage, UniversityState } from '../src/types'
import { matchUserImageNumber, pickUserPhoto } from '../src/lib/photoIndex'
import { type StoreService } from './store'

/** 用户图受支持扩展名（按此顺序匹配同名文件，png 优先） */
const USER_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'] as const

/** 用户自定义图片目录（位于 userData 下）。约定文件名见文件头注释。 */
export const USER_IMAGE_DIR_NAME = 'uni-images'

/** 图片 URL（CSP 只放行 themeimg:，禁止渲染层直接 file:/https）。追加 mtime 以便覆盖同名文件后即时刷新。 */
function themeImgUrl(absPath: string): string {
  let t = 0
  try {
    t = fs.statSync(absPath).mtimeMs
  } catch {
    // 文件不存在时回退 0，交给 themeimg:// handler 返回 404
  }
  return `themeimg://local?path=${encodeURIComponent(absPath)}&t=${t}`
}

/**
 * 在用户自定义图片目录中扫描 `<universityId>-<kind>[-\d+].<ext>`，按序号升序返回**绝对路径数组**。
 * 命中多条则为多背景；空数组 = 用户未提供。任何异常一律静默返回 []。
 * 大小写不敏感：Windows 文件系统本身不区分，这里显式归一化以兼容其它平台。
 */
export function findUserImages(
  store: StoreService,
  universityId: string,
  kind: 'photo' | 'emblem'
): string[] {
  try {
    const dir = store.getUniImagesDir()
    if (!fs.existsSync(dir)) return []
    const files = fs.readdirSync(dir)
    const matched: { file: string; num: number }[] = []
    for (const f of files) {
      const ext = path.extname(f).toLowerCase()
      if (!(USER_IMAGE_EXTS as readonly string[]).includes(ext)) continue
      const base = path.basename(f, path.extname(f)).toLowerCase()
      const num = matchUserImageNumber(base, universityId.toLowerCase(), kind)
      if (num === null) continue
      matched.push({ file: f, num })
    }
    matched.sort((a, b) => a.num - b.num || a.file.localeCompare(b.file))
    return matched.map((m) => path.join(dir, m.file))
  } catch {
    return []
  }
}

/**
 * 单张取图（校徽 / 旧调用兼容）：返回命中的第一张绝对路径，无则 null。
 * 背景多张场景请直接用 findUserImages + pickUserPhoto。
 */
export function findUserImage(
  store: StoreService,
  universityId: string,
  kind: 'photo' | 'emblem'
): string | null {
  return findUserImages(store, universityId, kind)[0] ?? null
}

/**
 * 扫描全部院校的用户自定义图。
 * - emblem / photos 仍是 basename（删除确认框与历史调用方使用）
 * - emblemUrl 是可直接渲染的 themeimg:// 地址，供设置页院校单元格显示校徽缩略图
 */
export function scanUserImages(store: StoreService, universityIds: string[]): UniversityCustomImages {
  const out: UniversityCustomImages = {}
  for (const id of universityIds) {
    const emblems = findUserImages(store, id, 'emblem')
    const photos = findUserImages(store, id, 'photo')
    out[id] = {
      emblem: emblems.length > 0 ? path.basename(emblems[0]!) : null,
      emblemUrl: emblems.length > 0 ? themeImgUrl(emblems[0]!) : null,
      photos: photos.map((p) => path.basename(p))
    }
  }
  return out
}

export interface EnsureImageOptions {
  /** 本地日期 'YYYY-MM-DD'，保留参数以兼容既有调用方（当前仅本地图，不再用于节流） */
  today?: string
}

/**
 * 取得院校图片（仅本地用户图，绝不联网）。
 * - photo：按 store.photoIndex[universityId] 取第 N 张；无任何自定义图 → null
 * - emblem：取单张；无 → null
 * 任何异常一律静默返回 null，绝不抛错。
 */
export async function ensureImage(
  store: StoreService,
  uni: University,
  kind: 'photo' | 'emblem',
  _opts: EnsureImageOptions = {},
  code?: string
): Promise<UniversityImage | null> {
  try {
    if (kind === 'photo') {
      const images = findUserImages(store, uni.id, 'photo')
      if (images.length > 0) {
        const state: UniversityState = store.readUniversityState(store.resolveDisciplineCode(code))
        const picked = pickUserPhoto(images, state.photoIndex[uni.id] ?? 0)
        if (picked) {
          return {
            url: themeImgUrl(picked),
            attribution: '用户自定义图片',
            license: '',
            fromCache: false,
            fromUser: true
          }
        }
      }
      return null
    }
    // emblem（单张，仅上传）
    const emblem = findUserImage(store, uni.id, 'emblem')
    if (emblem) {
      return {
        url: themeImgUrl(emblem),
        attribution: '用户自定义图片',
        license: '',
        fromCache: false,
        fromUser: true
      }
    }
    return null
  } catch {
    return null
  }
}
