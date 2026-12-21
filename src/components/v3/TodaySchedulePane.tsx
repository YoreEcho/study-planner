/**
 * 今日日程面板（V3 T03 / §5.5）
 * - 三色编码：课程=var(--type-course)(=品牌主色)；任务/study/custom=var(--type-task)(=辅助色)；
 *            考试=var(--type-exam)(=#E0852B 警告色，不随换肤)
 * - 进行中（now）行底色 var(--brand-tint)
 * - 高亮条目（app:activateEntry 触发）显示品牌左边框
 * 数据通过 todayScheduleRows(plans, courses, todayStr, term, courseAdvanceMinutes) 现算
 * （今日计划 + 今日当周课程合并，见 src/lib/courseSchedule.ts），组件层零硬编码品牌色。
 *
 * 行点击分流：课程行（id 前缀 course:）→ onOpenCourse()（切到课程表）；
 *            计划行 → onEditEntry(p)。课程行绝不进入计划编辑（避免用不存在的 plan id 编辑）。
 */
import React, { useMemo } from 'react'
import type { CourseEntry, EntryType, HolidayDay, PlanEntry, TermSettings } from '../../types'
import { hmToMinutes, nowHM, weekdayName } from '../../lib/dateUtils'
import { todayScheduleRows, isCourseRow } from '../../lib/courseSchedule'
import { holidayOf } from '../../lib/holiday'

interface TodaySchedulePaneProps {
  plans: PlanEntry[]
  /** 导入课表（现算「今日的课」并入面板；与提醒引擎共用 coursesAsReminderPlans） */
  courses: CourseEntry[]
  todayStr: string
  /** 学期设置；null = 未设置 → 课程行不产出（仅显示计划行） */
  term: TermSettings | null
  /** 课程提醒提前量（分钟，来自 UiPrefs）；仅透传给现算，不影响展示 */
  courseAdvanceMinutes: number
  highlightEntryId: string | null
  onEditEntry: (entry: PlanEntry) => void
  /** 点击课程行 → 打开课程表（绝不触发 onEditEntry） */
  onOpenCourse: () => void
  /** 空状态：新建计划 / 导入课表（只新增入口，不改变任何数据逻辑） */
  onNewEntry?: () => void
  onImportSchedule?: () => void
  /** V4：节假日稀疏表（键 'YYYY-MM-DD'）；缺省 = 无节假日信息，行为与改造前完全一致 */
  holidayDays?: Record<string, HolidayDay>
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
  courses,
  todayStr,
  term,
  courseAdvanceMinutes,
  highlightEntryId,
  onEditEntry,
  onOpenCourse,
  onNewEntry,
  onImportSchedule,
  holidayDays
}) => {
  const nowHm = nowHM()
  const rows = useMemo(
    () => todayScheduleRows(plans, courses, todayStr, term, courseAdvanceMinutes, holidayDays),
    [plans, courses, todayStr, term, courseAdvanceMinutes, holidayDays]
  )

  /** V4：今日节假日信息（null = 普通日） */
  const todayDay = holidayOf(holidayDays ?? {}, todayStr)
  const isOff = todayDay?.kind === 'holiday'
  const isWorkday = todayDay?.kind === 'workday'
  const isTentative = todayDay?.confidence === 'tentative'

  /** 进行中判定：now 落在 [start, end) 内（跨零点条目：>=start 或 <end） */
  const isNow = (p: PlanEntry): boolean => {
    const s = hmToMinutes(p.startTime) ?? 0
    const e = hmToMinutes(p.endTime) ?? 0
    const n = hmToMinutes(nowHm) ?? 0
    if (e > s) return n >= s && n < e
    return n >= s || n < e
  }

  if (rows.length === 0) {
    // 空状态不是「终点」：给出明确的下一步入口。
    // 依据 HIG feedback.md：空屏应邀请下一步动作，而不是只报告「没有内容」。
    // ★ 层级（2026-12-14 审查）：顶部操作条已有「新建计划 / 导入课表 / 导入日程…」三个入口，
    //   空态再造两个同等份量的按钮，等于同一屏出现两套主操作。这里只保留一个主按钮
    //   （新建计划）+ 一个次级文本入口（导入课表），说明文字压到一句，不再复述顶部功能。
    const emptyTitle = isOff ? (todayDay?.name ? `今日放假 · ${todayDay.name}` : '今日放假') : '今天还没有安排'
    const emptyDesc = isOff ? '节假日按放假处理，课程不会出现在今日。' : '新建一条计划，或导入课表让课程自动出现。'
    return (
      <div className="sched-empty-block">
        <svg className="sched-empty-ic" width="44" height="44" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4.5" width="18" height="16" rx="3" />
          <path d="M3 9.5h18M8 2.8v3.4M16 2.8v3.4" />
          <path d="M8.5 13.5h2M13.5 13.5h2M8.5 16.8h2M13.5 16.8h2" />
        </svg>
        <div className="sched-empty-title">{emptyTitle}</div>
        <p className="sched-empty-desc">{emptyDesc}</p>
        <div className="sched-empty-actions">
          {onNewEntry && (
            <button type="button" className="btn primary" onClick={onNewEntry}>
              ＋ 新建计划
            </button>
          )}
          {onImportSchedule && (
            <button type="button" className="sched-empty-link" onClick={onImportSchedule}>
              或导入课表
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="sched-body">
      {todayDay ? (
        <div className={`sched-holi${isOff ? ' off' : ' work'}`}>
          <b>{isOff ? '今日放假' : '调休上课日'}</b>
          {todayDay.name ? <span className="nm">{todayDay.name}</span> : null}
          {isWorkday && todayDay.asWeekday ? <span className="wk">按{weekdayName(todayDay.asWeekday)}课表</span> : null}
          {isTentative ? (
            <span
              className="tent"
              title="校方通知与转载口径不一致，请以教学运行中心通知为准；可在设置页对本日单独调整"
            >
              待确认
            </span>
          ) : null}
        </div>
      ) : null}
      {rows.map((p) => {
        const now = isNow(p)
        const highlighted = highlightEntryId === p.id
        const colorVar = TYPE_COLOR_VAR[p.type]
        // 课程行由 coursesAsReminderPlans 现算，id 带 'course:' 前缀（见 courseToPlanEntry）。
        // 用 isCourseRow 而非裸前缀：判定口径集中在 lib 层，且 type==='course' 不可靠
        // （用户手工新建「课程」类计划时 type 也是 course，但它不该跳课表）。
        const isCourse = isCourseRow(p)
        return (
          <div
            key={p.id}
            className={`sched-row${now ? ' now' : ''}${highlighted ? ' hl' : ''}`}
            title={isCourse ? '查看课程表' : undefined}
            onClick={() => (isCourse ? onOpenCourse() : onEditEntry(p))}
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
                  <span className="sched-type" style={{ color: colorVar, fontWeight: 600 }}>{TYPE_LABEL[p.type]}</span>
                  {p.weeksRaw && <span>{p.weeksRaw}</span>}
                </span>
              </span>
              <span className="sched-ops">{p.remind?.enabled ? '🔔' : '🔕'}</span>
            </div>
        )
      })}
      {/* 列表底部的「再加一条」：把剩余留白变成可操作的落点，而不是无意义空白 */}
      {onNewEntry && (
        <button type="button" className="sched-add-row" onClick={onNewEntry}>
          ＋ 新建计划
        </button>
      )}
    </div>
  )
}

export default TodaySchedulePane
