/**
 * 课表矩阵（V3.2 F2 终审版 · 主课表与放大浮层共用）
 *
 * 抽出的动因：主课表（TimetableGrid）与放大浮层（TimetableZoomDialog）此前各写一份
 * 网格渲染，行数 / 灰显策略 / 四行信息结构一旦分叉就会出现「浮层与主界面不一致」。
 * 本组件为两者的**唯一渲染源**，只接受已算好的纯数据，自身不做业务判定。
 *
 * 渲染契约（对齐 docs/v3-preview/main-v3.2-design.html）：
 * - 表头两行：星期 N + MM-DD（今日列品牌实底；V3.3 起表体不再做今日列专属视觉）
 * - 时间列两行：第 N 节 + HH:MM-HH:MM
 * - 格子四行：节次原文 / 课程名（粗） / 橘色周次 + 教师 / 灰色地点
 * - 非本周课程：灰显（.slot.offweek），**绝不隐藏**（终审 B）
 * - 停课日（holiday）整列：课程**保留但灰显**（.slot.offday，与终审 B 同一策略——保留位置感）
 * - 今日列：V3.3 起仅表头高亮，表体与普通列一致（原整列色带已删）
 *
 * 硬约束 C3：weeksRaw 的解释只在本组件的渲染层现算，绝不写回 CourseEntry。
 */
import React, { useMemo } from 'react'
import type { CourseEntry, HolidayDay, PeriodMapping, Weekday } from '../../types'
import { buildRows, rowIndexForCourse, slotTierClass } from '../../lib/timetableRows'
import { formatMonthDay, resolveWeekSet, weekInSet, type WeekSetResult } from '../../lib/termWeek'
import { holidayOf, isSchoolOff, matchWeekday } from '../../lib/holiday'

/** 表头星期标签（周一 … 周日） */
export const WEEKDAY_LABELS: readonly string[] = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/**
 * 课表内的周次短文案（V5.9 方案 A）：把教务原文的枚举/单双周压缩成易读的
 * 「单周 1–15周」「1–16周」等；无法解析的原文原样返回，绝不丢信息。
 * 仅用于界面显示；标题 tooltip / 数据里仍保留 weeksRaw 原文。
 */
export function formatWeeksShort(weeksRaw: string | undefined | null, totalWeeks: number): string {
  const original = (weeksRaw ?? '').trim()
  if (original === '') return ''
  const parsed: WeekSetResult = resolveWeekSet(original, totalWeeks)
  if (parsed.kind === 'unknown') return original
  if (parsed.kind === 'range') {
    let start = parsed.start
    let end = parsed.end
    if (parsed.step === 1 || parsed.step === 2) {
      const wantOdd = parsed.step === 1
      while (start <= parsed.end && (start % 2 === 1) !== wantOdd) start += 1
      while (end >= parsed.start && (end % 2 === 1) !== wantOdd) end -= 1
      if (start > end) return original
      const label = parsed.step === 1 ? '单周' : '双周'
      return start === end ? `${label} ${start}周` : `${label} ${start}–${end}周`
    }
    return start === end ? `${start}周` : `${start}–${end}周`
  }
  const weeks = parsed.weeks
  if (weeks.length === 1) return `${weeks[0]}周`
  const gap = weeks[1] - weeks[0]
  const arithmetic = weeks.every((w, i) => i === 0 || w - weeks[i - 1] === gap)
  if (gap === 1) return `${weeks[0]}–${weeks[weeks.length - 1]}周`
  if (gap === 2 && arithmetic) {
    const label = weeks[0] % 2 === 1 ? '单周' : '双周'
    return `${label} ${weeks[0]}–${weeks[weeks.length - 1]}周`
  }
  return `${weeks.join('、')}周`
}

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
  /** V4：节假日稀疏表（键 'YYYY-MM-DD'）；缺省 = 无节假日信息，行为与改造前完全一致 */
  holidayDays?: Record<string, HolidayDay>
}

/** 单元格条目：课程 + 本周是否有课（false → 灰显） */
interface CellItem {
  course: CourseEntry
  inWeek: boolean
}

/** 每列的节假日信息：停课 → 该列课程灰显（保留不隐藏）；workday → 展示「生效星期」那一列的课程 */
interface ColInfo {
  off: boolean // true = holiday（.slot 照常渲染但带 .offday 灰显，不隐藏、不留白）
  eff: Weekday // 本列应展示的课程所属星期（1..7）
  name: string | null // 节日 / 调休展示名
  workday: boolean // 调休上课日
  tentative: boolean // 口径待确认（只作提示，不改变任何判定）
}

const TimetableMatrix: React.FC<TimetableMatrixProps> = ({
  courses,
  periodTimes,
  week,
  totalWeeks,
  dates,
  todayColIndex,
  className,
  ariaLabel,
  holidayDays
}) => {
  const rows = useMemo(() => buildRows(periodTimes), [periodTimes])

  // 单元格：grid[weekday-1][rowIndex] = CellItem[]；行数 = 实际节次段数（P0-② 动态）
  const grid = useMemo(() => {
    const next: CellItem[][][] = Array.from({ length: 7 }, () =>
      Array.from({ length: rows.length }, () => [] as CellItem[])
    )
    for (const c of courses) {
      const wd = c.weekday
      if (wd < 1 || wd > 7) continue
      const r = rowIndexForCourse(c, periodTimes)
      if (r < 0 || r >= rows.length) continue
      // 渲染层现算周次（硬约束 C2）；空 / 无法解析的 weeksRaw → weekInSet 兜底为「每周都上」
      next[wd - 1][r].push({ course: c, inWeek: weekInSet(week, resolveWeekSet(c.weeksRaw, totalWeeks)) })
    }
    return next
  }, [courses, periodTimes, week, totalWeeks, rows])

  // 列信息：与 grid 相互独立（本组件 dates 恒为「周一 … 周日」，故自然星期 = i+1）
  const cols = useMemo<ColInfo[]>(
    () =>
      WEEKDAY_LABELS.map((_, i) => {
        const natural = (i + 1) as Weekday
        const d = dates[i] ?? ''
        if (d === '') {
          // 学期起始非法降级：不做任何判定 → 现行为
          return { off: false, eff: natural, name: null, workday: false, tentative: false }
        }
        const day = holidayOf(holidayDays ?? {}, d)
        return {
          off: isSchoolOff(holidayDays ?? {}, d),
          eff: matchWeekday(holidayDays ?? {}, d, natural),
          name: day?.name ?? null,
          workday: day?.kind === 'workday',
          tentative: day?.confidence === 'tentative'
        }
      }),
    [dates, holidayDays]
  )

  // 行高：主网格 46px、放大浮层 66px；行数随 periodTimes 实际段数动态（覆盖 CSS 里写死的 repeat 数）
  const rowRule = className?.includes('tt-zoom-grid')
    ? `auto repeat(${rows.length}, minmax(66px, auto))`
    : `auto repeat(${rows.length}, minmax(46px, auto))`

  return (
    <div
      className={`tt-grid${className ? ` ${className}` : ''}`}
      role="table"
      aria-label={ariaLabel ?? '课程表'}
      style={{ gridTemplateRows: rowRule }}
      {...(todayColIndex >= 0 ? { 'data-today-col': String(todayColIndex) } : {})}
    >
      {/* ---------- 表头行（auto）：星期 + 日期两行 ---------- */}
      <div className="tt-head-cell" role="columnheader" />
      {WEEKDAY_LABELS.map((label, i) => {
        const isToday = i === todayColIndex
        const d = dates[i] ?? ''
        const col = cols[i]
        return (
          <div
            key={label}
            role="columnheader"
            className={`tt-head-cell${isToday ? ' today' : ''}${col.off ? ' offday' : ''}${col.workday ? ' workday' : ''}`}
          >
            <span className="wd">{label}</span>
            <span className="dt">{d ? formatMonthDay(d) : ''}</span>
            {col.name ? (
              <span
                className={`holi${col.tentative ? ' tent' : ''}`}
                title={
                  col.tentative
                    ? '校方通知与转载口径不一致，请以教学运行中心通知为准；可在设置页对本日单独调整'
                    : undefined
                }
              >
                {col.name}
                {col.tentative ? ' · 待确认' : ''}
              </span>
            ) : null}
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
            const col = cols[wIdx]
            // 停课日（holiday）：课程**保留但灰显**（与「非本周课程灰显不隐藏」同一策略，保留位置感）；
            // 其余情况取「生效星期」那一列的课程
            const list: CellItem[] = grid[col.eff - 1][rIdx]
            return (
              <div key={`${rIdx}-${wIdx}`} role="cell" className={`tt-slot-cell${col.off ? ' offday' : ''}`}>
                <div className="slot-stack">
                  {list.map(({ course: c, inWeek }) => (
                    <div
                      key={c.id}
                      className={`slot ${slotTierClass(c.courseName)}${inWeek ? '' : ' offweek'}${col.off ? ' offday' : ''}`}
                      title={
                        col.off
                          ? `${c.courseName}（${col.name ?? '节假日'} · 当日停课）`
                          : inWeek
                            ? c.courseName
                            : `${c.courseName}（${c.weeksRaw ?? '周次未标注'} · 本周无课）`
                      }
                    >
                      {c.periodRaw ? <div className="s-code">{c.periodRaw}</div> : null}
                      <div className="s-name">{c.courseName}</div>
                      <div className="s-wkt">
                        {c.weeksRaw ? <span className="wk">{formatWeeksShort(c.weeksRaw, totalWeeks)}</span> : null}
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
