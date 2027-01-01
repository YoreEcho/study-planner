import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { UniversityLibrary } from '../../src/types'

const base = 'docs/evidence/university-strengths-0816-20261226'
const lib: UniversityLibrary = JSON.parse(readFileSync('public/universities-0816.json', 'utf8'))
const md = readFileSync(base + '.md', 'utf8')
const evidence: Array<{
  id: string
  name: string
  strengths: string[]
  sourceUrl: string
  checkedAt: string
  quote: string
  note: string
}> = JSON.parse(readFileSync(base + '.json', 'utf8'))

describe('0816 测绘科学与技术优势方向', () => {
  it('35 校逐条匹配官方来源和双格式证据', () => {
    const ids = lib.universities.map(u => u.id)
    expect(ids).toHaveLength(35)
    expect(evidence.map(e => e.id).sort()).toEqual(ids.sort())
    expect(new Set(ids).size).toBe(35)
    expect(evidence.reduce((sum, e) => sum + e.strengths.length, 0)).toBe(102)
    const domains: Record<string, string> = { ecust: 'ecut', sdau: 'sdjzu', 'nanjing-tech': 'njtech' }
    for (const e of evidence) {
      const u = lib.universities.find(u => u.id === e.id)!
      expect(u.name).toBe(e.name)
      expect(u.strengths).toEqual(e.strengths)
      expect(new Set(e.strengths).size).toBe(e.strengths.length)
      expect(e.strengths).toHaveLength(['glut', 'nnu', 'ahu'].includes(e.id) ? 2 : 3)
      for (const tag of e.strengths) expect(e.quote).toContain(tag)
      const url = new URL(e.sourceUrl)
      expect(url.protocol).toBe('https:')
      if (e.id === 'nnu') {
        expect(url.hostname).toBe('nnu.geodata.cn')
        expect(md).toContain('https://nnu.geodata.cn/aboutus.html')
      } else {
        expect(url.hostname.endsWith('.' + (domains[e.id] ?? e.id) + '.edu.cn')).toBe(true)
      }
      expect(e.checkedAt).toBe('2026-12-26')
      expect(e.note.trim()).not.toBe('')
      expect(u.fieldStatus?.strengths).toEqual({
        state: 'verified', sourceUrl: e.sourceUrl, checkedAt: e.checkedAt, note: e.note,
      })
      expect(md).toContain('| ' + [e.id, e.name, e.strengths.join('；'), e.sourceUrl, e.quote, e.note].join(' | ') + ' |')
      expect(u.notes).not.toMatch(/strengths|置空数组|motto 未取到官方校训原文/)
    }
  })

  it('14 处空值均已补齐，种子版本和说明同步', () => {
    expect(lib.universities.every(u => u.strengths?.length)).toBe(true)
    expect(lib.version).toBe('2026.10-0816 r27')
    expect(lib.revision).toContain('libRevision 7 → 8')
    expect(lib.updatedAt).toBe('2026-12-30')
    expect(lib.revision).toContain('【2026-12-29 学科榜排序】')
    expect(lib.fieldNotes?.strengths).toContain(base + '.md')
    expect(lib.fieldNotes?.contentGap).toContain('35 校 strengths 均已核验')
  })
})
