import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { UniversityLibrary } from '../../src/types'

it('九库 315 条校名与所在地对应 102 个教育部标识码，区分共用 ID 的两所学校', () => {
  const base = 'docs/evidence/university-location-20261227'
  const md = readFileSync(base + '.md', 'utf8')
  const evidence: { sourceUrl: string, schools: Array<{
    name: string, seq: number, id: number, city: string, extra: string | null, locations: Record<string, string>
  }> } = JSON.parse(readFileSync(base + '.json', 'utf8'))
  expect(evidence.sourceUrl).toBe('https://www.moe.gov.cn/jyb_xxgk/s5743/s5744/202606/W020260618416094865984.xls')
  const schools = new Map(evidence.schools.map(e => [e.name, e]))
  expect(schools.size).toBe(102)
  expect(new Set(evidence.schools.map(e => e.id)).size).toBe(102)
  const seen = new Set<number>()
  for (const code of '0802 0808 0810 0811 0812 0814 0816 0839 1401'.split(' ')) {
    const lib: UniversityLibrary = JSON.parse(readFileSync('public/universities-' + code + '.json', 'utf8'))
    expect(lib.universities).toHaveLength(35)
    expect(lib.revision).toContain('【2026-12-27 校名与所在地核验】')
    for (const u of lib.universities) {
      const e = schools.get(u.name)!
      seen.add(e.id)
      expect(md).toContain('| ' + e.seq + ' | ' + e.id + ' | ' + u.name + ' |')
      expect(u.location).toBe(e.locations[code])
      expect(u.location).toContain(e.city.replace(/市$/, ''))
      for (const f of ['name', 'location'] as const) {
        const status = u.fieldStatus?.[f]
        expect(status).toMatchObject({ state: 'verified', checkedAt: '2026-12-27', sourceUrl: evidence.sourceUrl })
        expect(status?.note).toContain(String(e.id))
        expect(status?.note).toContain(e.city)
      }
      if (/另有|重庆·/.test(u.location ?? '')) {
        expect(e.extra).toMatch(/^https:/)
        expect(u.fieldStatus?.location?.note).toContain(e.extra)
      }
    }
  }
  expect(seen.size).toBe(102)
})
