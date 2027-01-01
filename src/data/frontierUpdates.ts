/** 首帧与离线批次加载失败时保留的最小人工审核快照。正式批次按需加载。 */
import type { FrontierUpdate, FrontierUpdateDataset } from '../types'
import { asFrontierDataset } from '../lib/frontierUpdates'
import raw from './frontier-updates/2026-11-26.json'

export const FRONTIER_DATASET: FrontierUpdateDataset = asFrontierDataset(raw)

/** 最小快照里的全部条目（跨专业；取某专业的用 pickUpdatesForDiscipline） */
export const frontierUpdates: FrontierUpdate[] = FRONTIER_DATASET.items

/** 最小快照发布日 'YYYY-MM-DD' */
export const frontierEdition: string = FRONTIER_DATASET.edition

/** 与发行数据同源。仅在当前专业无在线或缓存动态时请求此分块。 */
export async function loadOfflineUpdates(): Promise<FrontierUpdateDataset> {
  return (await import('virtual:frontier-latest')).default
}
