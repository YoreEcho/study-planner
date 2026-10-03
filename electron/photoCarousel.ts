/**
 * 同校多背景轮播（V3.4）—— 手动「刷新背景」按钮与自动轮播共用的唯一实现。
 *
 * 之所以单独成文件：`electron/ipc.ts` 在 import 期就依赖 electron，无法被 vitest 直接加载；
 * 把「推进 photoIndex」这段纯逻辑抽到这里，IPC handler 与端到端测试就能共用同一份真实代码，
 * 避免测试里另写一份副本而测了个寂寞。
 *
 * 规则：
 *   - count = 该校用户上传背景的张数（仅本地，绝不联网）
 *   - next = (cur + 1) % count；count === 0 时复位为 0（无图可切）
 *   - photoIndex 按院校独立记录，切校 / 跨日 / 重启都不重置（持久化在 university-state.json）
 */
import { findUserImages } from './universityImage'
import type { StoreService } from './store'

export interface PhotoIndexAdvance {
  /** 切换后停在第几张（0 基） */
  index: number
  /** 该校共有几张自定义背景（0 = 一张都没上传） */
  count: number
}

/**
 * 把某校的背景索引推进到下一张并落盘。
 * @returns 切换后的 { index, count }，供渲染层提示「第 N / M 张」
 */
export function advancePhotoIndex(store: StoreService, universityId: string, code?: string): PhotoIndexAdvance {
  const resolved = store.resolveDisciplineCode(code)
  const count = findUserImages(store, universityId, 'photo').length
  const state = store.readUniversityState(resolved)
  const cur = typeof state.photoIndex[universityId] === 'number' ? state.photoIndex[universityId]! : 0
  const index = count > 0 ? (cur + 1) % count : 0
  store.writeUniversityState(
    {
      ...state,
      photoIndex: { ...state.photoIndex, [universityId]: index }
    },
    resolved
  )
  return { index, count }
}

/** 读取某校当前停留在第几张（0 基，缺省 0）。仅查询，不写盘。 */
export function currentPhotoIndex(store: StoreService, universityId: string, code?: string): number {
  const state = store.readUniversityState(store.resolveDisciplineCode(code))
  return typeof state.photoIndex[universityId] === 'number' ? state.photoIndex[universityId]! : 0
}
