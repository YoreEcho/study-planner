/**
 * 规则引擎（架构 §5）——纯核心模块，禁止 import electron
 * 三类模式：P1 周重复型 / P2 单次日期型 / P3 节次型；置信度打分；unrecognized 收集
 */
import { isValidDateStr } from '../src/lib/dateUtils'
import type { EntryType, ExtractedSchedule, ImportResult, PeriodMapping, Weekday } from '../src/types'

// ===== 行内模式常量（供 courseTableParser 复用）=====

/** 星期：周/星期/礼拜 + 一二三四五六日天（含数字 1-7，兼容「周1 / 星期1 / 礼拜1」等模板） */
export const WEEKDAY_RE = /(?:周|星期|礼拜)([一二三四五六日天1-7])/
/** 英文星期缩写（独立匹配，避免污染中文表头识别）：Mon/Tue/.../Sun（大小写不敏感） */
export const WEEKDAY_EN_RE = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/i
/** 星期后缀 → 数字（1=周一 … 7=周日）；同时覆盖中文/数字/英文三种写法 */
const WEEKDAY_TOKEN_MAP: Record<string, Weekday> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7,
  mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7
}
/** 从文本解析星期（中文/数字/英文三态统一入口）；无匹配返回 null */
export function matchWeekday(text: string): Weekday | null {
  const m = WEEKDAY_RE.exec(text)
  if (m) return WEEKDAY_TOKEN_MAP[m[1]]
  const e = WEEKDAY_EN_RE.exec(text)
  if (e) return WEEKDAY_TOKEN_MAP[e[1].toLowerCase()]
  return null
}

/** 时间段：8:00-10:00 / 08:00～09:50 / 14:30 至 16:00（全角冒号已统一化） */
export const TIME_RANGE_RE = /([0-2]?\d)[:：]([0-5]\d)\s*[-–—~～至到]\s*([0-2]?\d)[:：]([0-5]\d)/

/** 完整日期（含年份）：2026-10-15 / 2026年10月15日 / 2026.10.15 */
export const FULL_DATE_RE = /(\d{4})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})\s*[日号]?/

/** 短日期（缺年份）：9月30日 / 9月30号 */
export const SHORT_DATE_RE = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/

/** 节次：第3-4节 / 第 3 节 / 第3~4节 */
export const PERIOD_RE = /第\s*(\d+)\s*(?:[-–—~～至到]\s*(\d+))?\s*节/

/**
 * 周次存档：匹配「完整、干净」的周次片段，喂给 src/lib/termWeek.ts 的 resolveWeekSet。
 * 支持：1-16周 / 1~16周 / 第1周 / 第01,03,05周（枚举）/ 1,3,5-7周（枚举+区间）/
 *       单周 / 双周 / 前八周 / 后八周 / 前10周 / 后12周 / 1-16周(单)（括号单双标记，resolveWeekSet 用 includes('单') 识别）。
 * 「周」字必选（含 单周/双周/前X周/后X周 自带周字）—— 故意不支持无「周」字的裸区间（如 01-16），
 * 否则会把教室号 / 学号里的数字（思源302、A101 中的 02）误判为周次，污染 weeksRaw 并破坏 location。
 * ⚠️ 历史 bug：旧正则只匹配「区间+周」与「单双/前后八周」，导致
 *   1,3,5-7周 → 仅截到 5-7周（丢 1,3，静默数据损坏）、1-16周(单) → 丢「(单)」变每周都上、
 *   第01,03,05周 / 第1周 → 全部漏判（视为每周都上）。本次重写为宽匹配统一覆盖。
 */
export const WEEKS_RE =
  /(第?\d{1,2}(?:[,，、;；]\s*\d{1,2})*(?:[-–—~～至到]\s*\d{1,2})?\s*周(?:\s*[（(]?(?:单周|双周|单|双)[）)]?)?|单周|双周|前\d+周|后\d+周|前八周|后八周)/

/** 事件关键词 → type='exam' */
export const EVENT_KEYWORD_RE = /考试|答辩|截止|提交|面试|竞赛|报名/

/** 地点启发：中文0-6字+2-4位数字（思源302 / 教三-301 / XG402）或 东西南北 区（允许「中文-数字」如教三-301） */
export const LOCATION_RE = /(?:[\u4e00-\u9fa5]{0,6}-?\d{2,4}(?:楼|室|馆)?|[A-Za-z]{1,4}-?\d{2,4}|[东西南北]区)/

/** 行预处理：全角冒号/点/连字符统一化、空白折叠 */
export function normalizeLine(raw: string): string {
  return raw
    .replace(/\uFF1A/g, ':') // ：→ :
    .replace(/\uFF0E|\u2022/g, '.') // ．→ .
    .replace(/\uFF0D/g, '-') // －（全角连字符）→ -
    .replace(/[\u3000\t]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim()
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function normHM(h: number, m: number): string {
  if (h > 23 || m > 59) return ''
  return `${pad2(h)}:${pad2(m)}`
}

/** 临时 id 计数器（跨行唯一即可，正式 id 由 bulkCreate 生成） */
let tempCounter = 0
function nextTempId(): string {
  tempCounter += 1
  return `tmp-${Date.now().toString(36)}-${tempCounter}`
}

/**
 * 节次区间 → 起止时间（periodTimes 中 periods 区间与 [periodStart,periodEnd] 相交即命中）。
 * 跨大节课时（如 第2-3节 跨「1-2 节 08:00-09:50」与「3-4 节 10:10-12:00」）取所有命中段的
 * 最早开始 + 最晚结束，得到 08:00-12:00，而非错误塌缩到单段（旧实现仅返回首个相交段 → 10:10-11:50）。
 */
export function mapPeriodsToTimes(
  periodStart: number,
  periodEnd: number,
  periodTimes: PeriodMapping[]
): { start: string; end: string } | null {
  const target: [number, number] = [periodStart, Math.max(periodEnd, periodStart)]
  let minStart = ''
  let maxEnd = ''
  let hit = false
  for (const p of periodTimes) {
    const [a, b] = p.periods
    // 区间相交判定（target 与 [a,b] 有重叠）
    if (target[0] <= b && a <= target[1]) {
      hit = true
      if (!minStart || (p.start ?? '') < minStart) minStart = p.start ?? ''
      if (!maxEnd || (p.end ?? '') > maxEnd) maxEnd = p.end ?? ''
    }
  }
  return hit && minStart && maxEnd ? { start: minStart, end: maxEnd } : null
}

/** 关键词 → 条目类型推断 */
export function inferType(title: string): EntryType {
  if (EVENT_KEYWORD_RE.test(title)) return 'exam'
  if (/复习|预习|自习|刷题|练习|作业/.test(title)) return 'study'
  if (/课|讲义|实验|上机/.test(title)) return 'course'
  return 'custom'
}

/** 行是否含任何时间信号（星期+时间段 / 日期 / 节次）——无信号行静默丢弃 */
export function hasTimeSignal(line: string): boolean {
  return WEEKDAY_RE.test(line) || WEEKDAY_EN_RE.test(line) || TIME_RANGE_RE.test(line) || FULL_DATE_RE.test(line) || SHORT_DATE_RE.test(line) || PERIOD_RE.test(line)
}

/**
 * 从剥离后的剩余文本提取地点（LOCATION_RE 全匹配，无捕获组）。
 * 地点须含数字（思源302 / XG402）或为"X区"，防止把纯中文标题误当地点。
 */
function extractLocation(text: string): { location?: string; titleSource: string } {
  const loc = LOCATION_RE.exec(text)
  if (!loc) return { titleSource: text }
  const matched = loc[0]
  if (/\d/.test(matched) || /[东西南北]区$/.test(matched)) {
    return { location: matched, titleSource: text.replace(matched, ' ') }
  }
  return { titleSource: text }
}

interface MatchParts {
  kind: 'weekly' | 'once'
  title: string
  weekday?: Weekday
  specificDate?: string
  hasYear: boolean
  startTime?: string
  endTime?: string
  location?: string
  weeksRaw?: string
  hasPeriodMapped: boolean
  residual: string // 剥离后剩余杂质（用于打分）
}

/** P1 周重复型匹配：星期 + 时间段 */
function matchWeekly(line: string): MatchParts | null {
  const weekday = matchWeekday(line)
  if (!weekday) return null
  const tr = TIME_RANGE_RE.exec(line)
  if (!tr) return null
  const startTime = normHM(Number(tr[1]), Number(tr[2]))
  const endTime = normHM(Number(tr[3]), Number(tr[4]))
  if (!startTime || !endTime) return null

  // 剥离星期与时间段后的剩余文本 → 标题 + 地点 + 周次
  const residual = line
    .replace(WEEKDAY_RE, ' ')
    .replace(TIME_RANGE_RE, ' ')
    .trim()
  const weeks = WEEKS_RE.exec(residual)
  const weeksRaw = weeks ? weeks[1] : undefined
  const noWeeks = weeksRaw ? residual.replace(WEEKS_RE, ' ') : residual
  // 地点须含数字或为"X区"（防把纯标题当地点）
  const { location, titleSource } = extractLocation(noWeeks)
  const title = titleSource.replace(/[，,；;、()（）\s]+/g, ' ').trim()
  return {
    kind: 'weekly',
    title,
    weekday,
    startTime,
    endTime,
    location,
    weeksRaw,
    hasPeriodMapped: false,
    hasYear: false,
    residual: titleSource.replace(/\s+/g, '')
  }
}

/** P2 单次日期型匹配：日期（含/缺年份）+ 可选时间段 */
function matchOnce(line: string, currentYear: number): MatchParts | null {
  const full = FULL_DATE_RE.exec(line)
  const short = full ? null : SHORT_DATE_RE.exec(line)
  if (!full && !short) return null

  let y: number, m: number, d: number, hasYear: boolean
  if (full) {
    y = Number(full[1]); m = Number(full[2]); d = Number(full[3]); hasYear = true
  } else {
    y = currentYear; m = Number(short![1]); d = Number(short![2]); hasYear = false
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const specificDate = `${y}-${pad2(m)}-${pad2(d)}`
  // 真实日历校验（日期铁律）：拦截 9月31日 / 2025-02-29 / 2026-02-30 等不存在日期，
  // 避免产出带非法 specificDate 的条目入库后永不触发、成为静默死数据（非法则落 unrecognized）
  if (!isValidDateStr(specificDate)) return null

  const tr = TIME_RANGE_RE.exec(line)
  let startTime: string | undefined
  let endTime: string | undefined
  let stripped = line.replace(full ? FULL_DATE_RE : SHORT_DATE_RE, ' ')
  if (tr) {
    startTime = normHM(Number(tr[1]), Number(tr[2]))
    endTime = normHM(Number(tr[3]), Number(tr[4]))
    if (!startTime || !endTime) {
      startTime = undefined
      endTime = undefined
    } else {
      stripped = stripped.replace(TIME_RANGE_RE, ' ')
    }
  }

  const residual = stripped.trim()
  const weeks = WEEKS_RE.exec(residual)
  const weeksRaw = weeks ? weeks[1] : undefined
  const noWeeks = weeksRaw ? residual.replace(WEEKS_RE, ' ') : residual
  // 地点须含数字或为"X区"（防把纯标题当地点）
  const { location, titleSource } = extractLocation(noWeeks)
  const title = titleSource.replace(/[，,；;、()（）\s]+/g, ' ').trim()
  return {
    kind: 'once',
    title,
    specificDate,
    startTime,
    endTime,
    location,
    weeksRaw,
    hasPeriodMapped: false,
    hasYear,
    residual: titleSource.replace(/\s+/g, '')
  }
}

/** P3 节次型匹配：星期 + 第X(-Y)节（节次经 periodTimes 映射补全时间） */
function matchPeriod(line: string, periodTimes: PeriodMapping[]): MatchParts | null {
  const weekday = matchWeekday(line)
  const pd = PERIOD_RE.exec(line)
  if (!weekday || !pd) return null
  const periodStart = Number(pd[1])
  const periodEnd = pd[2] ? Number(pd[2]) : Number(pd[1])
  if (periodStart < 1 || periodEnd < periodStart) return null

  // 单元格明文时间优先于节次映射
  const tr = TIME_RANGE_RE.exec(line)
  let start: string, end: string, hasPeriodMapped = false
  if (tr) {
    const s = normHM(Number(tr[1]), Number(tr[2]))
    const e = normHM(Number(tr[3]), Number(tr[4]))
    if (s && e) {
      start = s; end = e
    } else {
      const mapped = mapPeriodsToTimes(periodStart, periodEnd, periodTimes)
      if (!mapped) return null
      start = mapped.start; end = mapped.end; hasPeriodMapped = true
    }
  } else {
    const mapped = mapPeriodsToTimes(periodStart, periodEnd, periodTimes)
    if (!mapped) return null
    start = mapped.start; end = mapped.end
    hasPeriodMapped = true
  }

  const residual = line
    .replace(WEEKDAY_RE, ' ')
    .replace(PERIOD_RE, ' ')
    .replace(TIME_RANGE_RE, ' ')
    .trim()
  const weeks = WEEKS_RE.exec(residual)
  const weeksRaw = weeks ? weeks[1] : undefined
  const noWeeks = weeksRaw ? residual.replace(WEEKS_RE, ' ') : residual
  // 地点须含数字或为"X区"（防把纯标题当地点）
  const { location, titleSource } = extractLocation(noWeeks)
  const title = titleSource.replace(/[，,；;、()（）\s]+/g, ' ').trim()
  return {
    kind: 'weekly',
    title,
    weekday,
    startTime: start,
    endTime: end,
    location,
    weeksRaw,
    hasPeriodMapped,
    hasYear: false,
    residual: titleSource.replace(/\s+/g, '')
  }
}

/**
 * 置信度打分（架构 §5.2）
 * 基础 0.50；完整起止时间（P3 映射补全同视）+0.25；标题≥2中文且≤20字 +0.15；
 * 识别出地点 +0.10；含年份或事件关键词 +0.05；P2 仅日期无时间 −0.15；剩余杂质>15字 −0.10
 */
export function scoreConfidence(parts: MatchParts): number {
  let score = 0.5
  if (parts.startTime && parts.endTime) score += 0.25
  const cnCount = (parts.title.match(/[\u4e00-\u9fa5]/g) ?? []).length
  if (cnCount >= 2 && parts.title.length <= 20) score += 0.15
  if (parts.location) score += 0.1
  if (parts.hasYear || EVENT_KEYWORD_RE.test(parts.title)) score += 0.05
  if (parts.kind === 'once' && !parts.startTime) score -= 0.15
  if (parts.residual.replace(/\s/g, '').length > 15) score -= 0.1
  return Math.min(1, Math.max(0, Math.round(score * 100) / 100))
}

// 只纠正图片中「周 一 08:00-09:50 …」一类前缀。禁止从非法时间中截取子串。
function normalizeOcrWeekly(line: string): string | null {
  const day = /^(周|星 ?期|礼 ?拜) ?([一二三四五六日天1-7]) */.exec(line)
  if (!day) return line
  const rest = line.slice(day[0].length)
  const time = TIME_RANGE_RE.exec(rest)
  if (!time) return line
  if (time.index !== 0) return /^\d+:/.test(rest) ? null : line
  if (/^\d/.test(rest.slice(time[0].length))) return null
  return '周' + day[2] + ' ' + rest
}

// 先用原规则分离周次、教室与课程，再合并课程汉字。纯数字教室前仅接受有依据的
// 楼名（已知楼名、楼号、字母代号），不能一律把课程最后两个字划入地点。
function repairOcrTitle(parts: MatchParts): MatchParts {
  let title = parts.title.replace(/([\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, '$1')
  let location = parts.location
  if (location && /^\d{2,4}室?$/.test(location)) {
    const building = /(?:(?:^| )(?:[A-Z]{1,4}|[a-z])|思源|教[一二三四五六七八九十]|[一二三四五六七八九十]教)$/.exec(title)
    if (building) {
      location = building[0].trim() + location
      title = title.slice(0, building.index).trim()
    }
  }
  return title === parts.title ? parts : { ...parts, title, location }
}

/**
 * 规则引擎主入口：逐行提取
 * @param lines 文本行（docx 段落 / xlsx 行拼接 / pdf 聚合行）
 * @param settings 只用 periodTimes（P3 映射）
 */
export function extract(
  lines: string[],
  periodTimes: PeriodMapping[],
  sourceFile: string,
  nowDateStr?: string
): ImportResult {
  const items: ExtractedSchedule[] = []
  const unrecognized: { sourceLine: string; reason: string }[] = []
  const currentYear = Number((nowDateStr ?? todayFallback()).slice(0, 4))

  const isImage = /\.(?:png|jpe?g)$/i.test(sourceFile)
  for (const raw of lines) {
    const normalized = normalizeLine(raw)
    const line = isImage ? normalizeOcrWeekly(normalized) : normalized
    if (line === null) {
      unrecognized.push({ sourceLine: raw.trim().slice(0, 80), reason: '时间格式不正确' })
      continue
    }
    if (!line) continue

    // 无任何时间信号的行（章节标题等）静默丢弃，不计入 unrecognized
    if (!hasTimeSignal(line)) continue

    let parts: MatchParts | null = null
    // 优先级：P2（含明确日期）> P3（节次）> P1（周重复）
    parts = matchOnce(line, currentYear)
    if (!parts) parts = matchPeriod(line, periodTimes)
    if (!parts) parts = matchWeekly(line)

    const original = parts
    if (isImage && parts?.kind === 'weekly') {
      if (parts.startTime && parts.endTime && parts.endTime <= parts.startTime) parts = null
      else if (/^周[一二三四五六日天1-7] \d+:/.test(line)) parts = repairOcrTitle(parts)
    }
    const repaired = normalized !== line || original !== parts
    if (!parts || !parts.title) {
      unrecognized.push({
        sourceLine: raw.trim().slice(0, 80),
        reason: parts ? '未识别出事项名称' : '无法匹配周重复/日期/节次模式'
      })
      continue
    }

    items.push({
      tempId: nextTempId(),
      kind: parts.kind,
      title: parts.title,
      weekday: parts.weekday,
      specificDate: parts.specificDate,
      startTime: parts.startTime,
      endTime: parts.endTime,
      location: parts.location,
      type: inferType(parts.title),
      confidence: repaired ? Math.min(0.55, scoreConfidence(parts)) : scoreConfidence(parts),
      sourceLine: raw.trim().slice(0, 120),
      sourceFile,
      weeksRaw: parts.weeksRaw
    })
  }

  return { items, unrecognized, sourceFile }
}

/** 兜底当前日期（无 electron 依赖） */
function todayFallback(): string {
  const d = new Date()
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
