/**
 * 导入冲突检测（渲染层本地计算，架构 §4 图②）
 * - findExactDuplicates：全等重复 = 标题 + 星期/日期 + 起止时间 全等（零静默覆盖判定依据）
 * - findTimeOverlaps：时间重叠（同星期/同日期 且时间段有交集）→ 只提示不阻断
 */
import type { PlanEntry, PlanInput } from '../types'
import { hmToMinutes } from './dateUtils'

/** 判断两个条目的"身份字段"是否全等（标题 + 重复方式 + 星期/日期 + 起止时间） */
export function isSameIdentity(
  a: Pick<PlanInput, 'title' | 'repeat' | 'weekday' | 'specificDate' | 'startTime' | 'endTime'>,
  b: Pick<PlanInput, 'title' | 'repeat' | 'weekday' | 'specificDate' | 'startTime' | 'endTime'>
): boolean {
  return (
    a.title.trim() === b.title.trim() &&
    a.repeat === b.repeat &&
    (a.weekday ?? null) === (b.weekday ?? null) &&
    (a.specificDate ?? null) === (b.specificDate ?? null) &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime
  )
}

/** 找出 candidates 中与 existing 全等重复的项（返回在 candidates 中的索引数组） */
export function findExactDuplicates(candidates: PlanInput[], existing: PlanEntry[]): number[] {
  const result: number[] = []
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    if (existing.some((e) => isSameIdentity(c, e))) {
      result.push(i)
    }
  }
  return result
}

/** 判断两个时间段是否重叠（分钟粒度；跨零点按 endTime<startTime 归属开始日展开处理） */
export function timeOverlap(
  a: Pick<PlanInput, 'repeat' | 'weekday' | 'specificDate' | 'startTime' | 'endTime'>,
  b: Pick<PlanInput, 'repeat' | 'weekday' | 'specificDate' | 'startTime' | 'endTime'>
): boolean {
  // 必须落在同一天（weekly 比较星期；once 比较日期）
  const sameDay =
    a.repeat === b.repeat &&
    (a.repeat === 'weekly' ? a.weekday === b.weekday : (a.specificDate ?? '') === (b.specificDate ?? ''))
  if (!sameDay) return false

  const aS = hmToMinutes(a.startTime)
  const aE = hmToMinutes(a.endTime)
  const bS = hmToMinutes(b.startTime)
  const bE = hmToMinutes(b.endTime)
  if (aS === null || aE === null || bS === null || bE === null) return false

  // 跨零点：endTime < startTime 视为到次日该时刻（上限展开到 2 天内）
  const aEnd = aE < aS ? aE + 1440 : aE
  const bEnd = bE < bS ? bE + 1440 : bE
  return aS < bEnd && bS < aEnd
}

/** 找出 candidates 中与 existing 时间重叠（但非全等重复）的项索引 */
export function findTimeOverlaps(candidates: PlanInput[], existing: PlanEntry[]): number[] {
  const result: number[] = []
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    const overlapsButNotDuplicate = existing.some((e) => timeOverlap(c, e) && !isSameIdentity(c, e))
    if (overlapsButNotDuplicate) result.push(i)
  }
  return result
}
