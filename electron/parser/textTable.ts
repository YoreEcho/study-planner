import { WEEKS_RE } from '../ruleEngine'

// Only promote complete, consistently structured lists. Mixed documents keep
// the ordinary event parser so dates or notes outside a course are not lost.
export function courseLines(lines: string[]): string[][][] {
  if (!lines.length) return []
  const rows = [['星期','时间','课程','地点','教师','周次']]
  const start = /^[^0-9:：]{0,60}课表[^0-9:：]{0,20}$/.test(lines[0]!) ? 1 : 0
  if (start === lines.length) return []
  for (const line of lines.slice(start)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length !== 6) return []
    const [day,time,name,place,weeks,teacher] = parts as [string,string,string,string,string,string]
    if (!/^(?:星期|周)[一二三四五六日天1-7]$/.test(day) ||
        !/^\d{1,2}:\d\d[-–—]\d{1,2}:\d\d$/.test(time) ||
        !/^[\u4e00-\u9fff]{1,4}(?:老师|讲师|教授)$/.test(teacher) ||
        WEEKS_RE.exec(weeks)?.[0] !== weeks || !/楼|馆|院|室|[A-Za-z]\d+/.test(place)) return []
    rows.push([day,time,name,place,teacher,weeks])
  }
  return [rows]
}

type Fragment = {x:number; s:string}
export function pdfGrid(lines: Fragment[][]): string[][] | undefined {
  const header = lines.findIndex(row => row.length >= 4 && row.length <= 8 &&
    row[0]?.s.trim() === '节次' &&
    row.slice(1).every(t => /^(?:星期|周)[一二三四五六日]$/.test(t.s.trim())))
  if (header < 0) return
  const centers = lines[header]!
  const names = centers.map(t => t.s.trim())
  if (new Set(names.slice(1).map(n=>n.at(-1))).size !== names.length-1) return
  const pitch = (centers.at(-1)!.x - centers[1]!.x) / (centers.length-2)
  if (!(pitch > 0) || centers.slice(2).some((t,i) => Math.abs(t.x-centers[i+1]!.x-pitch)>pitch*0.15)) return
  const table = [names]
  for (const line of lines.slice(header+1)) {
    const slot = line[0]!
    const newRow = /^第?\d+(?:[-–—]\d+)?节$/.test(slot.s.trim()) && slot.x < centers[1]!.x - pitch/2
    if (newRow) {
      const row = Array<string>(names.length).fill('')
      row[0] = slot.s.trim()
      table.push(row)
    }
    if (table.length === 1) return
    const row = table.at(-1)!
    const filled = new Set<number>()
    for (const t of line.slice(newRow?1:0)) {
      const col = centers.findIndex((c,i)=> i>0 && Math.abs(t.x-c.x)<pitch*0.45)
      if (col<1 || filled.has(col)) return
      filled.add(col)
      row[col] = row[col] ? row[col] + '\n' + t.s.trim() : t.s.trim()
    }
  }
  return table.length>1 ? table : undefined
}
