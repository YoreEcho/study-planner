import { rowSpan } from './parser/rowSpans'
/**
 * 课表结构化解析器（架构 §5.3）——纯核心模块，禁止 import electron
 * 表头探测（前 6 行）→ grid / list 两种布局分派 → 单元格拆解（课程/教室/教师/weeksRaw）→ 节次映射补时间
 */
import type { CourseEntry, PeriodMapping, Weekday } from '../src/types'
import { WEEKDAY_RE, PERIOD_RE, TIME_RANGE_RE, WEEKS_RE, mapPeriodsToTimes } from './ruleEngine'

const WEEKDAY_MAP: Record<string, Weekday> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7
}

/** 行内"星期 token"出现次数（周一/星期一/礼拜一 各算一次） */
function countWeekdayTokens(row: string[]): number {
  let count = 0
  for (const cell of row) {
    const matches = cell.match(/(?:周|星期|礼拜)[一二三四五六日天1-7]/g)
    if (matches) count += matches.length
  }
  return count
}

/** 行内星期 token → 列索引映射（grid 表头行用） */
function buildWeekdayColumnMap(row: string[]): Map<number, Weekday> {
  const map = new Map<number, Weekday>()
  row.forEach((cell, idx) => {
    const m = WEEKDAY_RE.exec(cell)
    if (m) map.set(idx, WEEKDAY_MAP[m[1]])
  })
  return map
}

/** list 布局表头字段索引（星期/节次/时间段/课程/教室/教师/周次） */
interface ListHeaderIndex {
  weekday: number
  period: number
  time: number
  course: number
  location: number
  teacher: number
  weeks: number
}

function detectListHeader(row: string[]): ListHeaderIndex | null {
  const idx: ListHeaderIndex = { weekday: -1, period: -1, time: -1, course: -1, location: -1, teacher: -1, weeks: -1 }
  let hitCount = 0
  row.forEach((cell, i) => {
    const c = cell.trim()
    if (/^(星期|周[一二三四五六日天1-7]|礼拜)/.test(c) || c === '周几') { if (idx.weekday < 0) { idx.weekday = i; hitCount++ } }
    else if (/节次|节号/.test(c)) { if (idx.period < 0) { idx.period = i; hitCount++ } }
    else if (/时间|时段/.test(c)) { if (idx.time < 0) { idx.time = i; hitCount++ } }
    else if (/课程名称|课名|科目|课程名/.test(c)) { if (idx.course < 0) { idx.course = i; hitCount++ } }
    else if (idx.course < 0 && /课程/.test(c) && !/代码|编号|课号|号/.test(c)) { idx.course = i; hitCount++ }
    else if (/教室|地点|上课地点/.test(c)) { if (idx.location < 0) { idx.location = i; hitCount++ } }
    else if (/教师|老师|授课/.test(c)) { if (idx.teacher < 0) { idx.teacher = i; hitCount++ } }
    else if (/周次/.test(c)) { if (idx.weeks < 0) { idx.weeks = i; hitCount++ } }
  })
  // 至少要有 星期 + 课程 两个字段才算 list 布局
  return idx.weekday >= 0 && idx.course >= 0 && hitCount >= 2 ? idx : null
}

/** 单元格拆解产物 */
export interface CellParts {
  courseName: string
  location?: string
  teacher?: string
  weeksRaw?: string
  raw: string
}

/** 教室模式：字母/中文+数字（思源302 / 教三-301 / XG402）；允许「中文-数字」短横（教三-301） */
const CELL_LOCATION_RE = /(?:[\u4e00-\u9fa5]{1,6}[A-Za-z]?-?\d{2,4}(?:楼|室|馆)?|[A-Za-z]{1,4}-?\d{2,4}(?:楼|室|馆)?)/
/** 教师模式：1-4 个中文 + 老师/教授/讲师（如"张老师""刘教授"），需整段相等 */
const CELL_TEACHER_RE = /^[\u4e00-\u9fa5]{1,4}(?:老师|教授|讲师)$/
/** 无数字地点模式：东操场/西体育馆/南区 等（仅对课程名之后的短段生效） */
const CELL_LOCATION_WORD_RE = /^(?:[东西南北]区|[\u4e00-\u9fa5]{0,5}(?:操场|球场|田径场|游泳馆|图书馆|礼堂|报告厅|体育馆|实验楼))$/

/**
 * 单元格拆解：按换行/；/，/连续空格 分段 → 周次/课程名/教室/教师
 */
export function splitCell(text: string): CellParts {
  const raw = text.trim()
  if (!raw) return { courseName: '', raw }

  // 先把「周次片段」整体用占位符包起来，避免其内部逗号/顿号被下方段拆分误拆。
  // 历史 bug：枚举周次 1,3,5-7周 / 第01,03,05周 内含逗号，与字段分隔符（,）冲突，
  // 被拆成 ["1","3","5-7周"]，只提取到末段 5-7周，丢 1,3 → weeksRaw 静默数据损坏。
  // 占位符不含任何拆分字符（\n；;，, 与 \s{2,}），故周次在拆分后保持完整，再原位还原。
  const SENT = String.fromCharCode(1) // 占位符定界符（非打印控制符，绝不会出现在课表文本中）
  const weekSpans: string[] = []
  const WEEKS_G = new RegExp(WEEKS_RE.source, 'g')
  const masked = raw.replace(WEEKS_G, (m) => {
    const token = `${SENT}${weekSpans.length}${SENT}`
    weekSpans.push(m)
    return token
  })
  const restore = (s: string): string => s.replace(
    new RegExp(`${SENT}(\\d+)${SENT}`, 'g'),
    (_m, i) => weekSpans[Number(i)]
  )

  const segments = masked
    .split(/[\n；;，,]+|\s{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map(restore)

  let courseName = ''
  let location: string | undefined
  let teacher: string | undefined
  let weeksRaw: string | undefined

  for (const seg of segments) {
    // 周次段
    const weeks = WEEKS_RE.exec(seg)
    if (weeks && (weeks[1] === seg || weeks[1].length === seg.replace(/[(（）)\s]/g, '').length)) {
      weeksRaw = weeksRaw ? `${weeksRaw} ${weeks[1]}` : weeks[1]
      continue
    }
    // 周次+教师同段（如「第01-16周 朱圣芝」）：周次在段首、非括号内 → 提取周次，剩余 1-5 个汉字视为教师
    if (weeks && !/[(（][^()（）]*周[^()（）]*[)）]/.test(seg)) {
      weeksRaw = weeksRaw ? `${weeksRaw} ${weeks[1]}` : weeks[1]
      const rest = seg.replace(/^第/, '').replace(weeks[0], '').replace(/[\s（）()]/g, '').trim()
      if (rest && courseName && /^[\u4e00-\u9fa5]{1,5}$/.test(rest) && !teacher) teacher = rest
      continue
    }
    // 教师段
    const teacherMatch = CELL_TEACHER_RE.exec(seg)
    if (teacherMatch && teacherMatch[0] === seg) {
      teacher = teacherMatch[0]
      continue
    }
    // 教室段：含数字且不含时间/节次/星期的短段
    if (!location && /[\u4e00-\u9fa5A-Za-z]/.test(seg) && /\d/.test(seg) && !TIME_RANGE_RE.test(seg) && !PERIOD_RE.test(seg) && !WEEKDAY_RE.test(seg)) {
      const locMatch = CELL_LOCATION_RE.exec(seg)
      if (locMatch) {
        location = locMatch[0]
        // 段中教室之外的文字并入课程名
        const rest = seg.replace(locMatch[0], '').trim()
        if (rest && /[\u4e00-\u9fa5]{2,}/.test(rest)) courseName = courseName ? `${courseName} ${rest}` : rest
        continue
      }
    }
    // 无数字地点段（东操场 / 南区 等）：仅当课程名已存在时判定，防止首段课程名被吞
    if (!location && courseName && CELL_LOCATION_WORD_RE.test(seg)) {
      location = seg
      continue
    }
    // 课程名段：含 ≥2 个中文且不含时间/节次
    if (/[\u4e00-\u9fa5]{2,}/.test(seg) && !TIME_RANGE_RE.test(seg) && !WEEKDAY_RE.test(seg)) {
      // 剔除括号内周次（"高等数学(1-16周)" → "高等数学"），周次归档 weeksRaw
      const cleaned = seg.replace(/[(（][^()（）]*周[^()（）]*[)）]/g, '').trim()
      if (!weeksRaw) {
        const w = WEEKS_RE.exec(seg)
        if (w) weeksRaw = w[1]
      }
      if (cleaned) {
        courseName = courseName ? `${courseName} ${cleaned}` : cleaned
      }
      continue
    }
  }

  return { courseName, location, teacher, weeksRaw, raw }
}

/** 从"1-2节 08:00-09:50"类首列文本提取节次起止与明文时间 */
function normalizePeriod(s: string): string {
  return s.replace(/^(?=\d{1,2}\s*(?:[-–—~～至到]\s*\d{1,2})?\s*节)/, '第')
}
function parsePeriodColumn(cell: string): { periodStart: number; periodEnd: number; explicitTime: { start: string; end: string } | null } {
  const pd = PERIOD_RE.exec(cell)
  const periodStart = pd ? Number(pd[1]) : 0
  const periodEnd = pd && pd[2] ? Number(pd[2]) : periodStart
  const tr = TIME_RANGE_RE.exec(cell)
  let explicitTime: { start: string; end: string } | null = null
  if (tr) {
    const start = normHMStr(Number(tr[1]), Number(tr[2]))
    const end = normHMStr(Number(tr[3]), Number(tr[4]))
    if (start && end) explicitTime = { start, end }
  }
  return { periodStart, periodEnd, explicitTime }
}

function normHMStr(h: number, m: number): string {
  if (h > 23 || m > 59) return ''
  return `${h < 10 ? `0${h}` : h}:${m < 10 ? `0${m}` : m}`
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `c-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`
}

/** 主入口：解析课表（rows 为字符串二维数组；_sourceFile 保留给未来告警定位，当前不进条目字段） */
export function parseCourseTable(
  rows: string[][],
  periodTimes: PeriodMapping[],
  _sourceFile: string
): { entries: CourseEntry[]; warnings: string[]; layout: 'grid' | 'list' | 'unknown' } {
  const warnings: string[] = []
  const entries: CourseEntry[] = []
  const now = new Date().toISOString()

  if (!rows || rows.length === 0) {
    return { entries, warnings: ['表格内容为空'], layout: 'unknown' }
  }

  // ===== 表头探测（前 6 行）=====
  let gridHeaderRow = -1
  let weekdayColMap: Map<number, Weekday> | null = null
  let listHeader: ListHeaderIndex | null = null
  let listHeaderRow = -1

  const scanLimit = Math.min(rows.length, 15)
  for (let i = 0; i < scanLimit; i++) {
    const row = rows[i].map((c) => String(c ?? ''))
    // 某行星期 token ≥3 → grid 表头行
    if (gridHeaderRow < 0 && countWeekdayTokens(row) >= 3) {
      gridHeaderRow = i
      weekdayColMap = buildWeekdayColumnMap(row)
      break
    }
    // list 表头字段
    if (!listHeader) {
      const h = detectListHeader(row)
      if (h) {
        listHeader = h
        listHeaderRow = i
      }
    }
  }

  // grid 布局（教务系统风格：行=节次、列=星期）
  if (gridHeaderRow >= 0 && weekdayColMap) {
    parseGrid(rows, gridHeaderRow, weekdayColMap, periodTimes, warnings, /\.(png|jpe?g)$/i.test(_sourceFile)).forEach((e) => {
      e.createdAt = now
      e.updatedAt = now
      entries.push(e)
    })
    if (entries.length === 0) warnings.push('识别到课表表头但未解析出任何课程条目，请检查表格内容')
    return { entries, warnings, layout: 'grid' }
  }

  // list 布局（普通模板：每行一条记录）
  if (listHeader && listHeaderRow >= 0) {
    parseList(rows, listHeaderRow, listHeader, periodTimes, warnings).forEach((e) => {
      e.createdAt = now
      e.updatedAt = now
      entries.push(e)
    })
    if (entries.length === 0) warnings.push('识别到列表表头但未解析出任何课程条目，请检查表格内容')
    return { entries, warnings, layout: 'list' }
  }

  return { entries, warnings: ['未识别到课表表头（前 6 行无星期网格/列表表头），已降级为逐行规则匹配'], layout: 'unknown' }
}

/** grid 布局解析（不含 createdAt/updatedAt，由调用方补） */
// Registration cards have a course code and class number on a separate line.
// Never infer a missing course name or turn the tail of a broken week list into a range.
function readRegistrationCell(cell: string, warnings: string[]): CellParts {
  const lines = cell.split(/\n/).map(x => x.trim()).filter(Boolean)
  const code = lines.findIndex(x => /^[\w.-]*\d[\w.-]*[\s_-]+\d+班$/.test(x))
  if (code < 0) return splitCell(cell.replace(/([\u4e00-\u9fff]) +(?=[\u4e00-\u9fff])/g,'$1'))
  const courseName = lines.slice(0,code).join(' ').replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,'$1')
  const rest = lines.slice(code + 1)
  const end = rest.findIndex(x => x.includes('周'))
  const week = rest.slice(0,end+1).join('').replace(/\s/g,'')
  const weeksRaw = WEEKS_RE.exec(week)?.[0] === week ? week : undefined
  if (!weeksRaw) warnings.push('周次无法完整识别，请按原图核对 ' + (week || courseName))
  const details = rest.slice(end+1).filter(x => !/[\[\]【】]/.test(x))
  const place = details.findIndex(x => /校区|教学楼|待通知|教室|体育馆|操场/.test(x))
  const location = place < 0 ? undefined : details.slice(place).join(' ')
  const teacher = details.slice(0,place < 0 ? details.length : place).filter(x => /老师|教授|讲师/.test(x)).join('')
  return { courseName, location, teacher: teacher || undefined, weeksRaw, raw: cell }
}

function parseGrid(
  rows: string[][],
  headerRowIdx: number,
  weekdayColMap: Map<number, Weekday>,
  periodTimes: PeriodMapping[],
  warnings: string[],
  image: boolean
): CourseEntry[] {
  const entries: CourseEntry[] = []

  // 首列索引 = 星期列中最小索引 - 1（若无则 0）
  const minWeekdayCol = Math.min(...Array.from(weekdayColMap.keys()))
  const periodCol = Math.max(0, minWeekdayCol - 1)

  // 垂直合并单元格：首列为空时继承上一非空行的节次
  let lastPeriodStart = 0
  let lastPeriodEnd = 0
  let lastPeriodRaw = ''
  let lastTimes: { start: string; end: string } | null = null

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r].map((c) => String(c ?? ''))
    const periodCell = normalizePeriod((row[periodCol] ?? '').trim())

    let periodStart = 0
    let periodEnd = 0
    let periodRaw = ''
    let times: { start: string; end: string } | null = null

    if (periodCell && PERIOD_RE.test(periodCell)) {
      const parsed = parsePeriodColumn(periodCell)
      periodStart = parsed.periodStart
      periodEnd = parsed.periodEnd
      periodRaw = (PERIOD_RE.exec(periodCell) ?? [])[0] ?? periodCell
      times = parsed.explicitTime ?? (image && /[:：;；.]|\d{3}/.test(periodCell) ? null : mapPeriodsToTimes(periodStart, periodEnd, periodTimes))
      if (!parsed.explicitTime && !times) {
        warnings.push(`第 ${r + 1} 行节次"${periodRaw}"无法映射时间（节次映射表未覆盖），请手动校对`)
      }
      lastPeriodStart = periodStart
      lastPeriodEnd = periodEnd
      lastPeriodRaw = periodRaw
      lastTimes = times
    } else if (periodCell && TIME_RANGE_RE.test(periodCell) && !PERIOD_RE.test(periodCell)) {
      // 首列只有时间无节次（如 "08:00-09:50"）
      const parsed = parsePeriodColumn(periodCell)
      times = parsed.explicitTime
      periodRaw = periodCell
      lastTimes = times
      lastPeriodRaw = periodRaw
    } else {
      // 首列为空 → 继承上一非空行（垂直合并单元格）
      periodStart = lastPeriodStart
      periodEnd = lastPeriodEnd
      periodRaw = lastPeriodRaw
      times = lastTimes
    }

    // 逐星期列单元格拆解
    for (const [colIdx, weekday] of weekdayColMap) {
      const cell = (row[colIdx] ?? '').trim()
      if (!cell) continue
      const parts = image ? readRegistrationCell(cell, warnings) : splitCell(cell)
      if (!parts.courseName && !parts.location && !parts.teacher) {
        // 空壳单元格（仅数字/符号）→ warning
        warnings.push(`第 ${r + 1} 行 ${weekdayName(weekday)} 单元格"${cell.slice(0, 20)}"未识别出课程，已跳过`)
        continue
      }
      if (!parts.courseName && parts.location) {
        warnings.push(`第 ${r + 1} 行 ${weekdayName(weekday)} 单元格仅有教室无课程名，请手动校对`)
      }
      const start = times?.start ?? ''
      let end = times?.end ?? ''
      const span = rowSpan(rows[r]!,colIdx)
      if (span > 1) {
        for (let n=1;n<span;n++) {
          const next = rows[r+n]
          const label = normalizePeriod((next?.[periodCol] ?? '').trim())
          const slot = parsePeriodColumn(label)
          const mapped = slot.explicitTime ?? mapPeriodsToTimes(slot.periodStart,slot.periodEnd,periodTimes)
          if (!next || next[colIdx]?.trim() || !end || !mapped || mapped.start < end || mapped.end <= end) {
            end = ''
            break
          }
          end = mapped.end
        }
      }
      if (!start || !end) {
        warnings.push(`第 ${r + 1} 行 ${weekdayName(weekday)}"${parts.courseName}"缺起止时间，请手动校对`)
      }
      entries.push({
        id: newId(),
        weekday,
        periodRaw: periodRaw || undefined,
        startTime: start,
        endTime: end,
        courseName: parts.courseName || '(未识别课程名)',
        location: parts.location,
        teacher: parts.teacher,
        weeksRaw: parts.weeksRaw,
        createdAt: '',
        updatedAt: ''
      })
    }
  }

  return entries
}

/** list 布局解析（每行一条记录，按表头字段索引取值） */
function parseList(
  rows: string[][],
  headerRowIdx: number,
  header: ListHeaderIndex,
  periodTimes: PeriodMapping[],
  warnings: string[]
): CourseEntry[] {
  const entries: CourseEntry[] = []

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r].map((c) => String(c ?? ''))
    const courseName = (row[header.course] ?? '').trim()
    if (!courseName) continue

    // 星期列 → Weekday
    const weekdayCell = (row[header.weekday] ?? '').trim()
    const wdMatch = WEEKDAY_RE.exec(weekdayCell)
    if (!wdMatch) {
      warnings.push(`第 ${r + 1} 行星期字段"${weekdayCell.slice(0, 10)}"无法解析，已跳过`)
      continue
    }
    const weekday = WEEKDAY_MAP[wdMatch[1]]

    // 时间：时间段列直接取，否则节次列映射
    let start = ''
    let end = ''
    let periodRaw: string | undefined
    if (header.time >= 0) {
      const timeCell = (row[header.time] ?? '').trim()
      const tr = TIME_RANGE_RE.exec(timeCell)
      if (tr) {
        const s = normHMStr(Number(tr[1]), Number(tr[2]))
        const e = normHMStr(Number(tr[3]), Number(tr[4]))
        if (s && e) {
          start = s
          end = e
        }
      }
    }
    if ((!start || !end) && header.period >= 0) {
      const periodCell = normalizePeriod((row[header.period] ?? '').trim())
      const pd = PERIOD_RE.exec(periodCell)
      if (pd) {
        const pStart = Number(pd[1])
        const pEnd = pd[2] ? Number(pd[2]) : pStart
        periodRaw = pd[0]
        const mapped = mapPeriodsToTimes(pStart, pEnd, periodTimes)
        if (mapped && !start) {
          start = mapped.start
          end = mapped.end
        }
      } else {
        // 节次列为纯数字（如 "3"）
        const num = Number(periodCell)
        if (Number.isFinite(num) && num > 0) {
          periodRaw = `第${num}节`
          const mapped = mapPeriodsToTimes(num, num, periodTimes)
          if (mapped && !start) {
            start = mapped.start
            end = mapped.end
          }
        }
      }
    }
    if (!start || !end) {
      warnings.push(`第 ${r + 1} 行"${courseName}"缺起止时间，请手动校对`)
    }

    const location = header.location >= 0 ? (row[header.location] ?? '').trim() || undefined : undefined
    const teacher = header.teacher >= 0 ? (row[header.teacher] ?? '').trim() || undefined : undefined
    const weeksRaw = header.weeks >= 0 ? (row[header.weeks] ?? '').trim() || undefined : undefined

    entries.push({
      id: newId(),
      weekday,
      periodRaw,
      startTime: start,
      endTime: end,
      courseName,
      location,
      teacher,
      weeksRaw,
      createdAt: '',
      updatedAt: ''
    })
  }

  return entries
}

function weekdayName(w: number): string {
  const names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  return names[w - 1] ?? `星期${w}`
}
