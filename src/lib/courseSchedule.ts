/**
 * 导入课表 → 提醒槽桥接纯函数（V3.2 F6「导入即可提醒」）
 *
 * 背景：提醒引擎（electron/scheduler.ts）原先只读 plans，导入的课表（courses）
 * 仅用于网格展示、不产生任何提醒。本模块把 CourseEntry 现算为可参与
 * computeSlots 的 PlanEntry，使「导入课表即可提醒」无需再手工「一键转为定时提醒」。
 *
 * 铁律：
 *  - 纯模块：不 import electron、不写盘（硬约束 C3：weeksRaw 仅现算，绝不写回数据文件）
 *  - 学期前 / 学期结束后不产出课程提醒（term.phase !== 'in' → []）
 *  - 周次过滤复用 resolveWeekSet / weekInSet，与课表灰显判定同源，保证「显示的课 == 提醒的课」
 *
 * 课程提前量来源：UiPrefs.courseAdvanceMinutes（userData/ui-prefs.json，硬约束 C1），
 * 由调用方（electron/scheduler.ts 的 slotsForDate / 渲染层 todayScheduleRows）以参数显式传入，
 * 本模块不读任何全局状态 —— 保持纯函数可测。该值仅影响提醒槽产出，不影响今日日程展示行。
 */
import type { CourseEntry, HolidayDay, PlanEntry, TermSettings } from '../types'
import { currentTermWeek, resolveWeekSet, weekInSet } from './termWeek'
import { isSameIdentity } from './conflict'
import { selectTodayPlans } from './today'
import { hmToMinutes, weekdayOf } from './dateUtils'
import { isSchoolOff, matchWeekday } from './holiday'

/**
 * CourseEntry → 可用于 computeSlots 的 PlanEntry。
 * id 前缀 `course:` 避免与 plans 中既有条目撞 key（槽 key = entryId|date|kind|HH:mm）。
 *
 * @param c 课程条目
 * @param courseAdvanceMinutes 课程提醒提前量（分钟，来自 UiPrefs.courseAdvanceMinutes）。
 *        显式写入 remind.advanceMinutes，覆盖全局 Settings.remindAdvanceMinutes；
 *        0 表示只在上课时刻提醒一次（computeSlots 下不产出 advance 槽）。
 */
export function courseToPlanEntry(c: CourseEntry, courseAdvanceMinutes: number): PlanEntry {
  return {
    id: `course:${c.id}`,
    title: c.courseName,
    type: 'course',
    repeat: 'weekly',
    weekday: c.weekday,
    startTime: c.startTime,
    endTime: c.endTime,
    location: c.location,
    teacher: c.teacher,
    weeksRaw: c.weeksRaw,
    source: 'schedule-import',
    remind: { enabled: true, advanceMinutes: courseAdvanceMinutes },
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  }
}

/**
 * 某日期下、本周应有的课程 → PlanEntry[]
 *
 * 规则：
 *  - term.phase !== 'in'（学期前 / 已结束）→ 返回 []（不提醒课程）
 *  - 仅取 c.weekday === 当日「生效星期」 effWeekday 的课（星期过滤）
 *      effWeekday 由 matchWeekday 现算：workday 且带 asWeekday 时按指定星期匹配，
 *      其余情况取自然星期（holiday 不改变星期）。
 *  - 周次过滤：weekInSet(currentWeek, resolveWeekSet(c.weeksRaw, term.weeks))
 *    （未知 / 空 weeksRaw → 兜底「每周都上」，与课表灰显判定同源）
 *  - 去重：若既有 plan 与该课程条目 isSameIdentity 全等，则跳过（防历史遗留的重复提醒）
 *
 * @param courseAdvanceMinutes 课程提醒提前量（分钟，来自 UiPrefs.courseAdvanceMinutes），
 *        透传给 courseToPlanEntry 写入 remind.advanceMinutes。
 * @param holidayDays 节假日稀疏表（可选，缺省 {} → 与改造前行为完全一致）
 */
export function coursesAsReminderPlans(
  courses: CourseEntry[],
  existingPlans: PlanEntry[],
  dateStr: string,
  term: TermSettings,
  courseAdvanceMinutes: number,
  holidayDays: Record<string, HolidayDay> = {}
): PlanEntry[] {
  const info = currentTermWeek(term.startDate, dateStr, term.weeks)
  if (info.phase !== 'in' || info.week == null) return []

  const week = info.week
  const effWeekday = matchWeekday(holidayDays, dateStr, weekdayOf(dateStr))
  const result: PlanEntry[] = []

  for (const c of courses) {
    if (c.weekday !== effWeekday) continue
    if (!weekInSet(week, resolveWeekSet(c.weeksRaw, term.weeks))) continue
    const plan = courseToPlanEntry(c, courseAdvanceMinutes)
    if (existingPlans.some((p) => isSameIdentity(p, plan))) continue
    result.push(plan)
  }

  return result
}

/**
 * 今日日程合并行 = 今日生效的手动计划 + 今日当周课程。
 *
 * - 计划行：复用 selectTodayPlans（weekly 当日「生效星期」/ once 当日日期，已按 startTime 升序，
 *   并剔除停课日被抑制的 schedule-import 条目）
 * - 课程行：由 coursesAsReminderPlans 现算（含星期 / 周次过滤 + 对 plans 去重；advance 不影响展示）；
 *   **假日停课时课程行整块不产出**（isSchoolOff），手写计划行照常保留
 * - 合并后统一按开始时间升序（hmToMinutes 不可解析值排最后）
 * - term 为 null（未设置学期）→ 只返回计划行
 *
 * @param courseAdvanceMinutes 仅透传给课程现算，不参与展示排序
 * @param holidayDays 节假日稀疏表（可选，缺省 {} → 与改造前行为完全一致）
 */
export function todayScheduleRows(
  plans: PlanEntry[],
  courses: CourseEntry[],
  dateStr: string,
  term: TermSettings | null,
  courseAdvanceMinutes: number,
  holidayDays: Record<string, HolidayDay> = {}
): PlanEntry[] {
  const planRows = selectTodayPlans(plans, dateStr, holidayDays)
  const courseRows =
    term && !isSchoolOff(holidayDays, dateStr)
      ? coursesAsReminderPlans(courses, plans, dateStr, term, courseAdvanceMinutes, holidayDays)
      : []
  return [...planRows, ...courseRows].sort((a, b) => {
    const am = hmToMinutes(a.startTime)
    const bm = hmToMinutes(b.startTime)
    if (am === null && bm === null) return 0
    if (am === null) return 1
    if (bm === null) return -1
    return am - bm
  })
}

/**
 * 课程行的 id 前缀（`courseToPlanEntry` 写入 `course:<CourseEntry.id>`）。
 *
 * ⚠️ 为什么这里不用 `PlanEntry.type === 'course'` 判定课程行：
 *    `type` 是**用户可选的语义分类**（EntryDialog / ImportWizard 的 TYPE_OPTIONS 都含
 *    「课程」），用户手工新建一条「课程」类计划时 type 同样是 'course'，
 *    但它并不来自课表、也不该点进课表，`id` 前缀才是「这一行是现算出来的课程行」的
 *    唯一可靠标记。
 *    因此把前缀收敛成常量 + 守卫，避免 `startsWith('course:')` 散落各处被写错。
 */
export const COURSE_ROW_PREFIX = 'course:'

/** 该行是否由课表现算而来（点击应切到课程表，而不是进计划编辑） */
export function isCourseRow(row: Pick<PlanEntry, 'id'>): boolean {
  return row.id.startsWith(COURSE_ROW_PREFIX)
}

/**
 * 今日日程行的分类计数（供左栏副标题使用）。
 *
 * 与面板渲染同源：`TodaySchedulePane` 渲染的就是 `todayScheduleRows()` 的返回值，
 * 这里只是对同一数组做一次分组，避免「今日 0 项」下面还挂着一条课程行那种自相矛盾。
 */
export function countTodayRows(rows: PlanEntry[]): { course: number; plan: number } {
  let course = 0
  for (const r of rows) if (isCourseRow(r)) course += 1
  return { course, plan: rows.length - course }
}
