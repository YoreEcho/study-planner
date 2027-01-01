import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { UniversityLibrary } from '../../src/types'

const base = 'docs/evidence/university-strengths-1401-20261226'
const lib: UniversityLibrary = JSON.parse(readFileSync('public/universities-1401.json', 'utf8'))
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

describe('1401 集成电路科学与工程优势方向', () => {
  it('35 校逐条匹配官方来源和双格式证据', () => {
    const ids = lib.universities.map(u => u.id)
    expect(ids).toHaveLength(35)
    expect(evidence.map(e => e.id).sort()).toEqual(ids.sort())
    expect(new Set(ids).size).toBe(35)
    expect(evidence.reduce((sum, e) => sum + e.strengths.length, 0)).toBe(102)
    const domains: Record<string, string> = { beihang: 'buaa' }
    for (const e of evidence) {
      const u = lib.universities.find(u => u.id === e.id)!
      expect(u.name).toBe(e.name)
      expect(u.strengths).toEqual(e.strengths)
      expect(new Set(e.strengths).size).toBe(e.strengths.length)
      expect(e.strengths).toHaveLength(['hit', 'whu', 'fzu'].includes(e.id) ? 2 : 3)
      for (const tag of e.strengths) expect(e.quote).toContain(tag)
      const url = new URL(e.sourceUrl)
      expect(url.protocol).toBe('https:')
      expect(url.hostname.endsWith('.' + (domains[e.id] ?? e.id) + '.edu.cn')).toBe(true)
      expect(e.checkedAt).toBe('2026-12-26')
      expect(e.note.trim()).not.toBe('')
      expect(u.fieldStatus?.strengths).toEqual({
        state: 'verified', sourceUrl: e.sourceUrl, checkedAt: e.checkedAt, note: e.note,
      })
      expect(md).toContain('| ' + [e.id, e.name, e.strengths.join('；'), e.sourceUrl, e.quote, e.note].join(' | ') + ' |')
      expect(e.strengths.join(' ')).not.toMatch(/待人工|待核实|占位/)
    }
  })

  it('保留两校身份缺口和东南大学收录说明', () => {
    const withNotes = lib.universities.filter(u => u.notes)
    expect(withNotes.map(u => u.id).sort()).toEqual(['fzu', 'seu', 'sustech'])
    for (const u of withNotes) {
      expect(u.notes).not.toContain('strengths')
      if (u.id === 'seu') {
        expect(u.notes).toContain('跨口径补录')
        expect(u.strengths).toEqual(['集成电路EDA', '高能效芯片设计', '功率集成芯片与系统'])
      } else {
        expect(u.notes).toContain('brand 官方色值待人工核实补录')
        expect(u.notes?.split('[2026-12-21 官网核验]')).toHaveLength(3)
      }
    }
  })

  it('34 校空值和东南大学旧标签已更新，种子版本和说明同步', () => {
    expect(lib.universities.every(u => u.strengths?.length)).toBe(true)
    expect(lib.version).toBe('2026.10-1401 r22')
    expect(lib.revision).toContain('libRevision 4 → 5')
    expect(lib.updatedAt).toBe('2026-12-30')
    expect(lib.revision).toContain('【2026-12-29 学科榜排序】')
    expect(lib.fieldNotes?.strengths).toContain(base + '.md')
    expect(lib.fieldNotes?.contentGap).toContain('35 校 strengths 均已核验')
  })
})
