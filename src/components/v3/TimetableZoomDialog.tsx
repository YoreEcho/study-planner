/**
 * 课程表放大浮层（V3 T05 · V3.2 F2 终审版）
 *
 * - 触发器：主表整表点击（§D-3 决策 OpQ7）
 * - 顶部：品牌渐变标题栏（课程表 · 放大视图 + 关闭）
 * - 工具条：上一周 / 第 N 周 / 起止日期 / 本周 / 下一周，周次夹在 1..总周数（终审 A/D）
 * - 网格：与主课表**同一渲染源** TimetableMatrix（连续网格 + 四行信息 + 今日列色带）
 * - 非本周课程：**灰显不隐藏**（与主界面完全一致，终审 B —— 保留位置感）
 * - 交互：方向键 ← → 翻周，Esc 关闭（MUI Dialog 自带）
 *
 * 硬约束 C2：周次只在渲染层现算，绝不写回 CourseEntry。
 */
import React, { useCallback, useMemo } from 'react'
import Dialog from '@mui/material/Dialog'
import DialogContent from '@mui/material/DialogContent'
import IconButton from '@mui/material/IconButton'
import CloseIcon from '@mui/icons-material/Close'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import type { CourseEntry, HolidayDay, PeriodMapping, TermSettings } from '../../types'
import {
  currentTermWeek,
  DEFAULT_TERM_START,
  DEFAULT_TERM_WEEKS,
  clampTermWeek,
  formatMonthDay,
  normalizeTermWeeks,
  weekDateRange
} from '../../lib/termWeek'
import { isSchoolOff } from '../../lib/holiday'
import TimetableMatrix, { countOffWeek } from './TimetableMatrix'

export interface TimetableZoomDialogProps {
  /** 是否打开浮层 */
  open: boolean
  /** 请求关闭浮层 */
  onClose: () => void
  /** 当前查看的周次（1-based）；初始 = 当前教学周 */
  week: number
  /** 周次变更回调（受控组件） */
  onWeekChange: (week: number) => void
  /** 学期周数上限（用于周次夹取范围） */
  maxWeek: number
  /** 全量课程（含各周次，是否本周在渲染层现算） */
  courses: CourseEntry[]
  /** 节次-时间映射（7 个大节） */
  periodTimes: PeriodMapping[]
  /** 今日日期 'YYYY-MM-DD'，用于今日列高亮 */
  todayStr: string
  /** 学期设置；null = 未设置（退回内置锚点 2026-09-07 / 18 周） */
  term: TermSettings | null
  /** V4：节假日稀疏表（键 'YYYY-MM-DD'）；缺省 = 无节假日信息，行为与改造前完全一致 */
  holidayDays?: Record<string, HolidayDay>
}

const TimetableZoomDialog: React.FC<TimetableZoomDialogProps> = ({
  open,
  onClose,
  week,
  onWeekChange,
  maxWeek,
  courses,
  periodTimes,
  todayStr,
  term,
  holidayDays
}) => {
  /** 学期锚点（终审 D：不改锚点，第 1 周周一 = 学期起始日） */
  const termStart = term && term.startDate ? term.startDate : DEFAULT_TERM_START
  // 学期周数上限归一：maxWeek 非法 → term.weeks → 18
  const totalWeeks = useMemo(() => {
    const raw = Number(maxWeek)
    if (Number.isFinite(raw) && raw >= 1) return normalizeTermWeeks(raw)
    return normalizeTermWeeks(term ? term.weeks : DEFAULT_TERM_WEEKS)
  }, [maxWeek, term])
  const safeWeek = clampTermWeek(week, totalWeeks)

  const range = useMemo(() => weekDateRange(termStart, safeWeek, totalWeeks), [termStart, safeWeek, totalWeeks])
  const todayColIndex = useMemo(() => range.dates.indexOf(todayStr), [range.dates, todayStr])
  const offWeekCount = useMemo(() => countOffWeek(courses, safeWeek, totalWeeks), [courses, safeWeek, totalWeeks])

  /** 本周停课天数（holiday 列数）；为 0 时不显示 */
  const offDays = useMemo(
    () => range.dates.filter((d) => d !== '' && isSchoolOff(holidayDays ?? {}, d)).length,
    [range.dates, holidayDays]
  )

  /** 今日真实所在周（null = 未开学 / 已结束 → 「本周」按钮禁用） */
  const currentWeek = useMemo(() => currentTermWeek(termStart, todayStr, totalWeeks).week, [
    termStart,
    todayStr,
    totalWeeks
  ])
  const isCurrentWeek = currentWeek != null && currentWeek === safeWeek

  const goPrevWeek = useCallback((): void => {
    if (safeWeek > 1) onWeekChange(safeWeek - 1)
  }, [safeWeek, onWeekChange])

  const goNextWeek = useCallback((): void => {
    if (safeWeek < totalWeeks) onWeekChange(safeWeek + 1)
  }, [safeWeek, totalWeeks, onWeekChange])

  const goCurrentWeek = useCallback((): void => {
    if (currentWeek != null) onWeekChange(currentWeek)
  }, [currentWeek, onWeekChange])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>): void => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goPrevWeek()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goNextWeek()
      }
    },
    [goPrevWeek, goNextWeek]
  )

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xl"
      className="tt-zoom-dialog"
      aria-labelledby="tt-zoom-title"
    >
      {/* ---------- 品牌渐变标题栏 ---------- */}
      <div className="tt-zoom-titlebar">
        <b id="tt-zoom-title">课程表 · 放大视图</b>
        <span className="tt-zoom-cap">日期随周次联动</span>
        <span className="tt-zoom-spacer" />
        <IconButton size="small" className="tt-zoom-close" onClick={onClose} aria-label="关闭">
          <CloseIcon fontSize="small" />
        </IconButton>
      </div>

      {/* ---------- 周导航工具条 ---------- */}
      <div className="tt-zoom-toolbar" onKeyDown={handleKeyDown} tabIndex={0} role="group" aria-label="周次切换">
        <button type="button" className="tt-zoom-btn" disabled={safeWeek <= 1} onClick={goPrevWeek}>
          <ChevronLeftIcon sx={{ fontSize: 14 }} />
          上一周
        </button>
        <span className="tt-zoom-week">
          第 <b>{safeWeek}</b> 周
        </span>
        <span className="tt-zoom-range">{`${range.start} ~ ${range.end}`}</span>
        <button
          type="button"
          className={`tt-zoom-btn primary${isCurrentWeek ? ' on' : ''}`}
          disabled={currentWeek == null}
          onClick={goCurrentWeek}
        >
          ▣ 本周
        </button>
        <button type="button" className="tt-zoom-btn" disabled={safeWeek >= totalWeeks} onClick={goNextWeek}>
          下一周
          <ChevronRightIcon sx={{ fontSize: 14 }} />
        </button>
        <span className="tt-zoom-range right">
          {`共 ${totalWeeks} 周 · 本周 ${courses.length - offWeekCount} / ${courses.length} 门次有课`}
        </span>
      </div>

      {/* ---------- 大课表（与主界面同一渲染源） ---------- */}
      <DialogContent className="tt-zoom-body">
        <div className="tt-wrap tt-zoom-wrap">
          <TimetableMatrix
            courses={courses}
            periodTimes={periodTimes}
            week={safeWeek}
            totalWeeks={totalWeeks}
            dates={range.dates}
            todayColIndex={todayColIndex}
            className="tt-zoom-grid"
            ariaLabel={`第 ${safeWeek} 周课程表 · 放大视图`}
            holidayDays={holidayDays}
          />

          <div className="tt-zoom-legend">
            <span className="lg lg-all">
              <i className="all" />
              课程（统一中性卡）
            </span>
            <span className="lg">
              <i className="a" />
              必修 / 专业
            </span>
            <span className="lg">
              <i className="b" />
              通识 / 体育
            </span>
            <span className="lg">
              <i className="c" />
              实验 / 上机
            </span>
            <span className="tt-zoom-legend-spacer" />
            <span className="tt-zoom-note">
              {`第 ${safeWeek} 周（${formatMonthDay(range.start)} ~ ${formatMonthDay(range.end)}）· 灰显 = 当日停课 / 本周不上`}
              {offDays > 0 ? ` · 本周停课 ${offDays} 天` : ''}
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default TimetableZoomDialog
