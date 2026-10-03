/**
 * 院校库年度更新调度（V3 §2.6 / §T02 N18）
 * 判定：today >= ${year}-09-01 且 lastQsRefreshedYear !== year → 置 qsRefreshDue = true + 打标
 * 幂等：lastQsRefreshedYear 保证一年只触发一次；启动后与 uni:today 各调用一次均无副作用叠加。
 * 不强依赖网络：本批无可靠免费在线院校库 → 只在设置页显示「数据可能已过期」提示条。
 */
import { isValidDateStr, todayStr } from '../src/lib/dateUtils'
import type { UniversityState } from '../src/types'
import type { StoreService } from './store'

/** 年度更新触发日：每年 9 月 1 日（QS 6 月发布、软科 10 月发布，9/1 起提示一次） */
const REFRESH_MONTH_DAY = '09-01'

/**
 * 执行一次每日作业（幂等）。返回最新状态。
 * @param store 存储服务
 * @param dateStr 本地日期 'YYYY-MM-DD'；缺省用今天
 */
export function runDailyJobs(
  store: StoreService,
  dateStr?: string,
  code?: string
): UniversityState {
  const resolved = code ?? store.resolveDisciplineCode()
  const today = dateStr && isValidDateStr(dateStr) ? dateStr : todayStr()
  const year = Number(today.slice(0, 4))
  if (!Number.isFinite(year)) return store.readUniversityState(resolved)

  const state = store.readUniversityState(resolved)
  if (state.lastQsRefreshedYear === year) return state

  // 未到当年 9/1 不触发（字符串比较，规避时区）
  if (today < `${year}-${REFRESH_MONTH_DAY}`) return state

  const next: UniversityState = {
    ...state,
    lastQsRefreshedYear: year,
    qsRefreshDue: true
  }
  store.writeUniversityState(next, resolved)
  return next
}

/** 关闭过期提示条（用户在设置页导入新库后调用） */
export function clearRefreshDue(store: StoreService, code?: string): UniversityState {
  const resolved = store.resolveDisciplineCode(code)
  const state = store.readUniversityState(resolved)
  const next: UniversityState = { ...state, qsRefreshDue: false, lastLibraryUpdatedAt: new Date().toISOString().slice(0, 10) }
  store.writeUniversityState(next, resolved)
  return next
}
