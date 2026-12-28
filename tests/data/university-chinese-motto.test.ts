import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { UniversityLibrary } from '../../src/types'

type Evidence = {
  id: string
  name: string
  codes: string[]
  motto: string | null
  state: 'verified' | 'officially_absent' | 'unchecked'
  quote: string
  culture?: string
  sourceUrl: string
}

it('九库中文校训、校风学风和逐校来源一致', () => {
  const evidence: Evidence[] = JSON.parse(readFileSync('docs/evidence/university-chinese-motto-20261227.json', 'utf8'))
  const schools = new Map(evidence.map(row => [row.id, row]))
  expect(schools.size).toBe(102)
  expect(evidence.flatMap(row => row.codes)).toHaveLength(315)
  const words = (value: string) => value.replace(/[^\p{Script=Han}]/gu, '')
  for (const code of '0802 0808 0810 0811 0812 0814 0816 0839 1401'.split(' ')) {
    const library: UniversityLibrary = JSON.parse(readFileSync('public/universities-' + code + '.json', 'utf8'))
    for (const u of library.universities) {
      const row = schools.get(u.id)!
      expect(row.name).toBe(u.name)
      expect(row.codes).toContain(code)
      expect(u.motto).toBe(row.motto)
      expect(u.schoolCulture).toBe(row.culture)
      expect(u.fieldStatus?.motto).toMatchObject({ state: row.state, sourceUrl: row.sourceUrl, checkedAt: '2026-12-27' })
      if (row.motto) expect(words(row.quote)).toBe(words(row.motto))
      else expect(row.culture).toContain('校风：')
    }
  }
})
