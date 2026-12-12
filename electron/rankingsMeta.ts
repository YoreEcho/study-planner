/**
 * 榜单数据文件的版本取证（只读，主进程侧小模块）
 *
 * 为什么单开一个文件而不是塞进 rankingSync.ts：
 *   `rankingSync.ts` 顶层 `import { net } from 'electron'`（联网同步专用）。而
 *   `universityService.ts` 只需要「读一下数据文件的 version / updatedAt」就要展示给用户，
 *   若直接从 rankingSync 取，会为了两个只读字段把整条联网链路（含 net.fetch 依赖）
 *   拉进院校服务的模块图里 —— 单测里就得额外桩掉 net，且容易形成
 *   universityService → rankingSync → store → … 的循环依赖。
 *   这里只依赖 store 的两个纯路径函数，依赖方向单一。
 *
 * ⚠️ 本模块**永不抛错**：数据文件缺失、JSON 损坏、字段类型不对，一律返回 null。
 *   版本号是「锦上添花」的信息，绝不能因为它读不到就让院校卡片整块渲染失败。
 */
import fs from 'node:fs'
import { resolveReadablePath } from './store'

/** 证据库文件名（与 rankingSync.ts 的 REL 同值；两处各自持有，避免互相 import） */
const REL = 'discipline-rankings.json'

export interface RankingsMeta {
  /** 数据文件版本号（如 '2026.10-r3'）；读不到为 null */
  version: string | null
  /** 数据内容定稿日（'YYYY-MM-DD'）；读不到为 null */
  updatedAt: string | null
  /** 应用侧最近一次成功同步的时间戳（ISO）；从未同步过为 null */
  lastSyncedAt: string | null
}

const EMPTY: RankingsMeta = { version: null, updatedAt: null, lastSyncedAt: null }

function asText(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

/**
 * 读当前生效的榜单数据文件的版本信息（覆盖层优先 → 种子回退，与同步逻辑同一条读取链）。
 */
export function readRankingsMeta(): RankingsMeta {
  try {
    const text = fs.readFileSync(resolveReadablePath(REL), 'utf-8')
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object') return EMPTY
    const o = parsed as Record<string, unknown>
    const sync = o.sync && typeof o.sync === 'object' ? (o.sync as Record<string, unknown>) : {}
    return {
      version: asText(o.version),
      updatedAt: asText(o.updatedAt),
      lastSyncedAt: asText(sync.lastRunAt)
    }
  } catch {
    return EMPTY
  }
}
