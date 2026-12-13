/**
 * 课程表网格（V3 T03 / T05 改造 · V3.2 F2 终审版）
 *
 * - 布局：CSS Grid `66px repeat(7, 1fr)` 列 × `auto repeat(7, auto)` 行（终审 A：作息 7 大节）
 * - 网格：整表连续（gap:1px + 容器底色作分隔线 + 圆角 overflow:hidden），格子不再各自描边
 * - 表头：两行（星期 N + MM-DD），今日列品牌实底（V3.3 起「·今日」小字已删）
 * - 格子：教务系统四行信息（节次原文 / 课程名 / 橘色周次 + 教师 / 灰色地点）
 * - 非本周课程：**灰显不隐藏**（.slot.offweek，终审 B）；空 / 无法解析 weeksRaw 视为每周都上
 * - 今日列：V3.3 起仅表头高亮，表体与普通列一致（原整列色带已删）
 * - 脚注：周次说明 + 周导航「◀ 第 N 周 · 起止 [本周] ▶」
 * - 整表点击 → 打开放大浮层（TimetableZoomDialog 由 App 挂载）
 *
 * 网格本体由 TimetableMatrix 统一渲染（与放大浮层同一渲染源，永不分叉）。
 * 硬约束 C2：周次只在渲染层现算，绝不写回 CourseEntry。
 */
import React, { useCallback, useMemo } from 'react'
import type { CourseEntry, HolidayDay, PeriodMapping, TermSettings } from '../../types'
import {
  currentTermWeek,
  DEFAULT_TERM_START,
  DEFAULT_TERM_WEEKS,
  clampTermWeek,
  formatMonthDay,
  normalizeTermWeeks,
  termWeekText,
  weekDateRange
} from '../../lib/termWeek'
import { isSchoolOff } from '../../lib/holiday'
import TimetableMatrix, { countOffWeek } from './TimetableMatrix'

interface TimetableGridProps {
  courses: CourseEntry[]
  periodTimes: PeriodMapping[]
  term: TermSettings | null
  todayStr: string
  /** 当前查看周次（1-based）；与放大浮层共享同一状态 */
  week: number
  /** 周次变更（◀ ▶ / 本周） */
  onWeekChange: (week: number) => void
  /** 整表点击回调（点击即打开放大浮层）；缺省时表体不可点击 */
  onClick?: () => void
  /** 空课表：导入课表入口（缺省时不渲染空态提示条） */
  onImportCourse?: () => void
  /** V4：节假日稀疏表（键 'YYYY-MM-DD'）；缺省 = 无节假日信息，行为与改造前完全一致 */
  holidayDays?: Record<string, HolidayDay>
}

const TimetableGrid: React.FC<TimetableGridProps> = ({
  courses,
  periodTimes,
  term,
  todayStr,
  week,
  onWeekChange,
  onClick,
  onImportCourse,
  holidayDays
}) => {
  const clickable = typeof onClick === 'function'

  /** 学期锚点（终审 D：第 1 周周一 = 学期起始日）；未设置学期时用内置锚点兜底 */
  const termStart = term && term.startDate ? term.startDate : DEFAULT_TERM_START
  const totalWeeks = normalizeTermWeeks(term ? term.weeks : DEFAULT_TERM_WEEKS)
  const safeWeek = clampTermWeek(week, totalWeeks)

  // 第 N 周起止日期（纯函数，主视图与浮层共用同一实现 → 日期永不错位）
  const range = useMemo(() => weekDateRange(termStart, safeWeek, totalWeeks), [termStart, safeWeek, totalWeeks])
  /** 今日列索引（0..6）；-1 = 当前查看周不含今天 */
  const todayColIndex = useMemo(() => range.dates.indexOf(todayStr), [range.dates, todayStr])
  const isCurrentWeek = todayColIndex >= 0

  const offWeekCount = useMemo(() => countOffWeek(courses, safeWeek, totalWeeks), [courses, safeWeek, totalWeeks])

  /** 本周停课天数（holiday 列数）；为 0 时不显示 */
  const offDays = useMemo(
    () => range.dates.filter((d) => d !== '' && isSchoolOff(holidayDays ?? {}, d)).length,
    [range.dates, holidayDays]
  )

  const termInfo = term ? currentTermWeek(term.startDate, todayStr, term.weeks) : null
  /** 学期尚未开始 / 已结束时补一句状态文案（学期内时脚注已有「第 N 周」信息，不重复） */
  const termText = termInfo && termInfo.phase !== 'in' ? termWeekText(termInfo, todayStr) : ''

  const goPrev = useCallback((): void => {
    if (safeWeek > 1) onWeekChange(safeWeek - 1)
  }, [safeWeek, onWeekChange])

  const goNext = useCallback((): void => {
    if (safeWeek < totalWeeks) onWeekChange(safeWeek + 1)
  }, [safeWeek, totalWeeks, onWeekChange])

  const goCurrent = useCallback((): void => {
    const info = currentTermWeek(termStart, todayStr, totalWeeks)
    onWeekChange(info.week ?? 1)
  }, [termStart, todayStr, totalWeeks, onWeekChange])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!onClick) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onClick()
    }
  }

  return (
    <div className="tt-wrap">
      {/* 空课表：一条克制的说明 + 一个明确入口，不用插画填满空表格 */}
      {courses.length === 0 && onImportCourse && (
        <div className="tt-empty" role="status">
          <span className="tt-empty-text">还没有课程。导入课表文件后，课程会按周显示在这里。</span>
          <button type="button" className="btn primary" onClick={onImportCourse}>
            导入课表
          </button>
        </div>
      )}
      <div
        className={`tt-grid-shell${clickable ? ' tt-clickable' : ''}`}
        {...(clickable
          ? {
              onClick,
              onKeyDown: handleKeyDown,
              tabIndex: 0,
              role: 'button',
              title: '点击放大课程表'
            }
          : {})}
      >
        <TimetableMatrix
          courses={courses}
          periodTimes={periodTimes}
          week={safeWeek}
          totalWeeks={totalWeeks}
          dates={range.dates}
          todayColIndex={todayColIndex}
          ariaLabel={`第 ${safeWeek} 周课程表（点击放大）`}
          holidayDays={holidayDays}
        />
      </div>

      <div className="tt-note">
        <span>
          {`第 ${safeWeek} 周 / 共 ${totalWeeks} 周 · 本学期 ${courses.length} 门次`}
          {offWeekCount > 0 && ` · ${offWeekCount} 门次本周无课`}
          {offDays > 0 && ` · 本周停课 ${offDays} 天`}
          {' · 灰显 = 当日停课 / 本周不上'}
          {termText && ` · ${termText}`}
          {clickable && ' · 点击课表可放大查看'}
        </span>
        <span className="wk-nav">
          <button type="button" title="上一周" disabled={safeWeek <= 1} onClick={goPrev}>
            ◀
          </button>
          <span className="wk-now">
            {`第 ${safeWeek} 周 · ${formatMonthDay(range.start)} ~ ${formatMonthDay(range.end)}`}
          </span>
          <button type="button" className={isCurrentWeek ? 'on' : ''} title="回到本周" onClick={goCurrent}>
            本周
          </button>
          <button type="button" title="下一周" disabled={safeWeek >= totalWeeks} onClick={goNext}>
            ▶
          </button>
        </span>
      </div>
    </div>
  )
}

export default TimetableGrid
