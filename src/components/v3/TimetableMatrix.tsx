/**
 * 课表矩阵（V3.2 F2 终审版 · 主课表与放大浮层共用）
 *
 * 抽出的动因：主课表（TimetableGrid）与放大浮层（TimetableZoomDialog）此前各写一份
 * 网格渲染，行数 / 灰显策略 / 四行信息结构一旦分叉就会出现「浮层与主界面不一致」。
 * 本组件为两者的**唯一渲染源**，只接受已算好的纯数据，自身不做业务判定。
 *
 * 渲染契约（对齐 docs/v3-preview/main-v3.2-design.html）：
 * - 表头两行：星期 N + MM-DD（今日列追加「·今日」并品牌实底）
 * - 时间列两行：第 N 节 + HH:MM-HH:MM
 * - 格子四行：节次原文 / 课程名（粗） / 橘色周次 + 教师 / 灰色地点
 * - 非本周课程：灰显（.slot.offweek），**绝不隐藏**（终审 B）
 * - 今日列：整列连续色带（.today-col，box-shadow 补住 1px 缝）
 *
 * 硬约束 C2：weeksRaw 的解释只在本组件的渲染层现算，绝不写回 CourseEntry。
 */
import React, { useMemo } from 'react'
import type { CourseEntry, PeriodMapping } from '../../types'
import { buildRows, rowIndexForCourse, slotTierClass, TIMETABLE_ROW_COUNT } from '../../lib/timetableRows'
import { formatMonthDay, resolveWeekSet, weekInSet } from '../../lib/termWeek'

/** 表头星期标签（周一 … 周日） */
export const WEEKDAY_LABELS: readonly string[] = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export interface TimetableMatrixProps {
  /** 全量课程（含各周次；是否本周由本组件现算） */
  courses: CourseEntry[]
  /** 节次-时间映射（7 个大节） */
  periodTimes: PeriodMapping[]
  /** 当前查看周次（1-based） */
  week: number
  /** 学期总周数（周次解析上界） */
  totalWeeks: number
  /** 该周 7 天日期（周一 … 周日）；空串 = 未知，降级不显示 */
  dates: string[]
  /** 今日所在列索引 0..6；-1 = 该周不含今天（不高亮任何列） */
  todayColIndex: number
  /** 附加在 .tt-grid 上的类名（放大浮层用 tt-zoom-grid） */
  className?: string
  /** 无障碍标签 */
  ariaLabel?: string
}

/** 单元格条目：课程 + 本周是否有课（false → 灰显） */
interface CellItem {
  course: CourseEntry
  inWeek: boolean
}

const TimetableMatrix: React.FC<TimetableMatrixProps> = ({
  courses,
  periodTimes,
  week,
  totalWeeks,
  dates,
  todayColIndex,
  className,
  ariaLabel
}) => {
  const rows = useMemo(() => buildRows(periodTimes), [periodTimes])

  // 单元格：grid[weekday-1][rowIndex] = CellItem[]
  const grid = useMemo(() => {
    const next: CellItem[][][] = Array.from({ length: 7 }, () =>
      Array.from({ length: TIMETABLE_ROW_COUNT }, () => [] as CellItem[])
    )
    for (const c of courses) {
      const wd = c.weekday
      if (wd < 1 || wd > 7) continue
      const r = rowIndexForCourse(c, periodTimes)
      if (r < 0 || r >= TIMETABLE_ROW_COUNT) continue
      // 渲染层现算周次（硬约束 C2）；空 / 无法解析的 weeksRaw → weekInSet 兜底为「每周都上」
      next[wd - 1][r].push({ course: c, inWeek: weekInSet(week, resolveWeekSet(c.weeksRaw, totalWeeks)) })
    }
    return next
  }, [courses, periodTimes, week, totalWeeks])

  return (
    <div className={`tt-grid${className ? ` ${className}` : ''}`} role="table" aria-label={ariaLabel ?? '课程表'}>
      {/* ---------- 表头行（auto）：星期 + 日期两行 ---------- */}
      <div className="tt-head-cell" role="columnheader" />
      {WEEKDAY_LABELS.map((label, i) => {
        const isToday = i === todayColIndex
        const d = dates[i] ?? ''
        return (
          <div key={label} role="columnheader" className={`tt-head-cell${isToday ? ' today' : ''}`}>
            <span className="wd">{label}</span>
            <span className="dt">{d ? `${formatMonthDay(d)}${isToday ? ' ·今日' : ''}` : ''}</span>
          </div>
        )
      })}

      {/* ---------- 7 个节次行 ---------- */}
      {rows.map((row, rIdx) => (
        <React.Fragment key={`${row.label}-${rIdx}`}>
          <div className="tt-time-cell" role="rowheader">
            <span className="pn">第{rIdx + 1}节</span>
            <span className="pt">{row.start && row.end ? `${row.start}-${row.end}` : row.label}</span>
          </div>
          {WEEKDAY_LABELS.map((_, wIdx) => {
            const list = grid[wIdx][rIdx]
            const isTodayCol = wIdx === todayColIndex
            return (
              <div key={`${rIdx}-${wIdx}`} role="cell" className={`tt-slot-cell${isTodayCol ? ' today-col' : ''}`}>
                <div className="slot-stack">
                  {list.map(({ course: c, inWeek }) => (
                    <div
                      key={c.id}
                      className={`slot ${slotTierClass(c.courseName)}${inWeek ? '' : ' offweek'}`}
                      title={inWeek ? c.courseName : `${c.courseName}（${c.weeksRaw ?? '周次未标注'} · 本周无课）`}
                    >
                      {c.periodRaw ? <div className="s-code">{c.periodRaw}</div> : null}
                      <div className="s-name">{c.courseName}</div>
                      <div className="s-wkt">
                        {c.weeksRaw ? <span className="wk">{c.weeksRaw}</span> : null}
                        {c.teacher ? <span className="tc">{c.teacher}</span> : null}
                      </div>
                      {c.location ? <div className="s-loc">{c.location}</div> : null}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </React.Fragment>
      ))}
    </div>
  )
}

/**
 * 统计「本周无课」门次（脚注用）。
 * 与矩阵内部同一表达式（weekInSet ∘ resolveWeekSet），保证文案与灰显数量恒一致。
 */
export function countOffWeek(courses: CourseEntry[], week: number, totalWeeks: number): number {
  let off = 0
  for (const c of courses) {
    if (!weekInSet(week, resolveWeekSet(c.weeksRaw, totalWeeks))) off += 1
  }
  return off
}

export default TimetableMatrix
