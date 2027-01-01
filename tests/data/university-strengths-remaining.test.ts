import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { UniversityLibrary } from '../../src/types'

const domains: Record<string, string> = {
  beihang: 'buaa', heu: 'hrbeu', qtech: 'qut', sttdu: 'stdu', cuhksz: 'cuhk',
}

it.each([
  { code: '0811', count: 102, two: ['hit', 'nankai', 'hdu'] },
  { code: '0802', count: 105, two: [] },
  { code: '0814', count: 103, two: ['zju', 'gxu'] },
  { code: '0810', count: 99, two: ['xidian', 'ustc', 'heu', 'swjtu', 'cuc', 'whut'] },
  { code: '0812', count: 104, two: ['nwpu'] },
])('$code 优势方向与校方来源及两份证据逐校一致', ({ code, count, two }) => {
  const base = 'docs/evidence/university-strengths-' + code + '-20261227'
  const lib: UniversityLibrary = JSON.parse(readFileSync('public/universities-' + code + '.json', 'utf8'))
  const md = readFileSync(base + '.md', 'utf8')
  const evidence: Array<{
    id: string, name: string, strengths: string[], sourceUrl: string,
    checkedAt: string, quote: string, note: string
  }> = JSON.parse(readFileSync(base + '.json', 'utf8'))
  expect(evidence).toHaveLength(35)
  expect(new Set(evidence.map(e => e.id)).size).toBe(35)
  expect(evidence.map(e => e.id)).toEqual(lib.universities.map(u => u.id))
  expect(evidence.reduce((n, e) => n + e.strengths.length, 0)).toBe(count)
  expect(lib.updatedAt).toBe('2026-12-30')
  expect(lib.fieldNotes?.strengths).toContain(base + '.md')
  expect(lib.fieldNotes?.contentGap).toContain('35 校 strengths 均已核验')
  for (const [i, e] of evidence.entries()) {
    const u = lib.universities[i]!
    expect(u.name).toBe(e.name)
    expect(u.strengths).toEqual(e.strengths)
    expect(u.notes ?? '').not.toContain('strengths')
    expect(e.strengths).toHaveLength(two.includes(e.id) ? 2 : 3)
    expect(new Set(e.strengths).size).toBe(e.strengths.length)
    for (const tag of e.strengths) {
      expect(tag.trim()).not.toBe('')
      expect(e.quote).toContain(tag)
    }
    const url = new URL(e.sourceUrl)
    expect(url.protocol).toBe('https:')
    expect(url.hostname.endsWith('.' + (domains[e.id] ?? e.id) + '.edu.cn')).toBe(true)
    expect(e.checkedAt).toBe('2026-12-27')
    expect(e.note.trim()).not.toBe('')
    expect(u.fieldStatus?.strengths).toEqual({
      state: 'verified', sourceUrl: e.sourceUrl, checkedAt: e.checkedAt, note: e.note,
    })
    expect(md).toContain('| ' + [e.id, e.name, e.strengths.join('；'), e.sourceUrl, e.quote, e.note].join(' | ') + ' |')
  }
})
