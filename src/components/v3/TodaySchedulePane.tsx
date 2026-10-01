/**
 * 今日日程面板（V3 T03 / §5.5）
 * - 三色编码：课程=var(--type-course)(=品牌主色)；任务/study/custom=var(--type-task)(=辅助色)；
 *            考试=var(--type-exam)(=#E0852B 警告色，不随换肤)
 * - 进行中（now）行底色 var(--brand-tint)
 * - 高亮条目（app:activateEntry 触发）显示品牌左边框
 * 数据通过 selectTodayPlans(plans, todayStr) 现算，组件层零硬编码品牌色。
 */
import React, { useMemo } from 'react'
import type { EntryType, PlanEntry } from '../../types'
import { hmToMinutes, nowHM } from '../../lib/dateUtils'
import { selectTodayPlans } from '../../lib/today'

interface TodaySchedulePaneProps {
  plans: PlanEntry[]
  todayStr: string
  highlightEntryId: string | null
  onEditEntry: (entry: PlanEntry) => void
}

const TYPE_LABEL: Record<EntryType, string> = {
  course: '课程',
  exam: '考试',
  study: '计划',
  custom: '自定义'
}

/** 类型 → 颜色变量（一律读取 v3.css 注入的令牌，禁止硬编码） */
const TYPE_COLOR_VAR: Record<EntryType, string> = {
  course: 'var(--type-course)',
  exam: 'var(--type-exam)',
  study: 'var(--type-task)',
  custom: 'var(--type-task)'
}

const TodaySchedulePane: React.FC<TodaySchedulePaneProps> = ({
  plans,
  todayStr,
  highlightEntryId,
  onEditEntry
}) => {
  const nowHm = nowHM()
  const rows = useMemo(() => selectTodayPlans(plans, todayStr), [plans, todayStr])

  /** 进行中判定：now 落在 [start, end) 内（跨零点条目：>=start 或 <end） */
  const isNow = (p: PlanEntry): boolean => {
    const s = hmToMinutes(p.startTime) ?? 0
    const e = hmToMinutes(p.endTime) ?? 0
    const n = hmToMinutes(nowHm) ?? 0
    if (e > s) return n >= s && n < e
    return n >= s || n < e
  }

  if (rows.length === 0) {
    return <div className="sched-empty">今日暂无计划</div>
  }

  return (
    <>
      {rows.map((p) => {
        const now = isNow(p)
        const highlighted = highlightEntryId === p.id
        const colorVar = TYPE_COLOR_VAR[p.type]
        return (
          <div
            key={p.id}
            className={`sched-row${now ? ' now' : ''}${highlighted ? ' hl' : ''}`}
            onClick={() => onEditEntry(p)}
          >
              <span className="type-dot" style={{ background: colorVar }} aria-hidden />
              <span className="sched-time">
                {p.startTime}-{p.endTime}
              </span>
              <span className="sched-title">
                <span className="t">
                  {p.title}
                  {p.teacher ? `（${p.teacher}）` : ''}
                </span>
                <span className="sub">
                  {p.location && <span>📍 {p.location}</span>}
                  <span style={{ color: colorVar, fontWeight: 600 }}>{TYPE_LABEL[p.type]}</span>
                  {p.weeksRaw && <span>{p.weeksRaw}</span>}
                </span>
              </span>
              <span className="sched-ops">{p.remind?.enabled ? '🔔' : '🔕'}</span>
            </div>
        )
      })}
    </>
  )
}

export default TodaySchedulePane
