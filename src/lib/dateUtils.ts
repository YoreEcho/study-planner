/**
 * 字符串日期工具库（架构 §1.2：不引入 dayjs，自研纯字符串处理）
 * 铁律：一律 'YYYY-MM-DD' / 'HH:mm' 字符串；内部如需 Date 一律 new Date(str + 'T00:00:00') 本地解析
 */

/** 补零：1 → '01' */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** 今天的 'YYYY-MM-DD' */
export function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 今天的 'HH:mm' */
export function nowHM(): string {
  const d = new Date()
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 'YYYY-MM-DD' → 星期几（1=周一 … 7=周日） */
export function weekdayOf(dateStr: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  const d = new Date(`${dateStr}T00:00:00`)
  const day = d.getDay() // 0=周日 … 6=周六
  return (day === 0 ? 7 : day) as 1 | 2 | 3 | 4 | 5 | 6 | 7
}

/** 校验 'YYYY-MM-DD' 合法性（含真实日历校验：2025-02-29 视为非法，防 JS Date 自动进位） */
export function isValidDateStr(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const d = new Date(`${dateStr}T00:00:00`)
  if (Number.isNaN(d.getTime())) return false
  const [y, m, day] = dateStr.split('-').map(Number)
  return d.getFullYear() === y && d.getMonth() + 1 === m && d.getDate() === day
}

/** 'YYYY-MM-DD' + n 天 → 'YYYY-MM-DD'（n 可为负） */
export function addDays(dateStr: string, n: number): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** a - b 的天数差（a 晚于 b 为正；按本地零点计算） */
export function diffDays(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00`).getTime()
  const db = new Date(`${b}T00:00:00`).getTime()
  return Math.round((da - db) / 86400000)
}

/** 'HH:mm' → 当日分钟数（8:00 → 480）；非法返回 null */
export function hmToMinutes(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/** 当日分钟数 → 'HH:mm'（480 → '08:00'） */
export function minutesToHM(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`
}

/** 两个 'HH:mm' 的分钟差（a - b，可为负） */
export function hmDiff(a: string, b: string): number {
  const ma = hmToMinutes(a) ?? 0
  const mb = hmToMinutes(b) ?? 0
  return ma - mb
}

/** 校验 'HH:mm' 合法性 */
export function isValidHM(hm: string): boolean {
  return hmToMinutes(hm) !== null
}

/** 未来最近周年日：repeatYearly 用。今年已过（不含今天）则取明年；2/29 非闰年退化取 3/1 */
export function nextAnniversary(dateStr: string, today: string): string {
  if (!isValidDateStr(dateStr)) return dateStr
  const [, m, d] = dateStr.split('-').map(Number)
  const thisYear = Number(today.slice(0, 4))
  // 2月29日 → 尝试当年 2/29，非闰年（isValidDateStr 判非法）退化为 3/1
  const buildDate = (year: number): string => {
    const tryStr = `${year}-${pad2(m)}-${pad2(d)}`
    return isValidDateStr(tryStr) ? tryStr : `${year}-03-01`
  }
  const candidate = buildDate(thisYear)
  if (diffDays(candidate, today) >= 0) return candidate // 今天或未来
  return buildDate(thisYear + 1)
}

/** 倒计日目标日：repeatYearly → nextAnniversary；否则原日期。返回 null 表示非法 */
export function countdownTarget(day: { date: string; repeatYearly: boolean }, today: string): string | null {
  if (!isValidDateStr(day.date)) return null
  return day.repeatYearly ? nextAnniversary(day.date, today) : day.date
}

/** 某日 'M月D日 星期X' 展示文本（如 9月29日 星期二） */
export function formatChineseDate(dateStr: string): string {
  const [, m, d] = dateStr.split('-')
  const names = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
  return `${Number(m)}月${Number(d)}日 ${names[weekdayOf(dateStr) - 1]}`
}

/** 星期数字 → 中文名（1 → '周一'） */
export function weekdayName(w: number): string {
  const names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  return names[w - 1] ?? ''
}

/** 当前 ISO 时间戳（createdAt/updatedAt 用） */
export function nowISO(): string {
  return new Date().toISOString()
}
