import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { UniversityLibrary } from '../../src/types'
import { REPO_ROOT } from '../paths'

const file = (code: string) => path.join(REPO_ROOT, 'public', 'universities-' + code + '.json')
describe('V6 首批试点', () => {
  it.each(['0809','0805','0835','1405','0803'])('%s 包含可追溯的本专业数据和方向', code => {
    expect(fs.existsSync(file(code))).toBe(true)
    const lib: UniversityLibrary = JSON.parse(fs.readFileSync(file(code), 'utf8'))
    const entries = lib.universities
    const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'public', 'disciplines.json'), 'utf8'))
    expect(catalog.disciplines.find((d: {code: string}) => d.code === code)).toMatchObject({ pilot: true, ruankeSource: 'bcsr' })
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.length).toBeLessThanOrEqual(35)
    expect(new Set(entries.map(e => e.name)).size).toBe(entries.length)
    expect(new Set(entries.map(e => e.id)).size).toBe(entries.length)
    const evidence = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs', 'v6-pilot-strengths.json'), 'utf8'))[code]
    expect(Object.keys(evidence).sort()).toEqual(entries.map(u => u.name).sort())
    const review = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs', 'v6-pilot-page-review.json'), 'utf8'))[code]
    expect(Object.keys(review).sort()).toEqual(entries.slice(1).map(u => u.name).sort())
    let rank = 0
    for (const u of entries) {
      expect(u.ruanke?.rank).toBeGreaterThanOrEqual(rank)
      rank = u.ruanke!.rank!
      expect(u.ruanke?.year).toBe(2026)
      expect(u.fieldStatus?.qsRank?.state).toBe('unchecked')
      if (code === '1405') {
        expect(u.disciplineLevel).toBeNull()
        expect(u.fieldStatus?.disciplineLevel).toMatchObject({
          state: 'officially_absent',
          sourceUrl: 'https://fx.xwapp.moe.gov.cn/article/202209/6321a49bf858056a22552403.html',
          checkedAt: '2026-12-29',
        })
      } else {
        expect(u.fieldStatus?.disciplineLevel?.state).toBe(u.disciplineLevel ? 'verified' : 'officially_absent')
      }
      for (const field of ['name','location','links','ruanke'] as const) {
        expect(u.fieldStatus?.[field]?.state).toBe('verified')
        expect(u.fieldStatus?.[field]?.sourceUrl).toMatch(/^https?:\/\//)
      }
      const proof = evidence[u.name]
      expect(u.strengths.length).toBeGreaterThan(0)
      expect(new Set(u.strengths).size).toBe(u.strengths.length)
      expect(u.strengths).toEqual(proof.strengths)
      expect(u.fieldStatus?.strengths).toEqual(proof.fieldStatus)
      expect(proof.fieldStatus.state).toBe('verified')
      expect(proof.fieldStatus.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      if (u !== entries[0]) {
        const page = review[u.name]
        expect(page.url).toBe(proof.fieldStatus.sourceUrl)
        expect(page.matched).toEqual(u.strengths)
        expect(page.page ?? null).toBe(page.url.includes('#page=') ? Number(page.url.split('#page=')[1]) : null)
        if (page.method === 'external') {
          expect(page.httpStatus).toBeNull()
          expect(page.localIssue).toBeTruthy()
        } else {
          expect(page.method).toBe('local')
          expect(page.httpStatus).toBe(200)
          expect(page.sha256).toMatch(/^[a-f0-9]{64}$/)
        }
      }
      const source = new URL(proof.fieldStatus.sourceUrl)
      expect(source.protocol).toBe('https:')
      const host = new URL(u.links[0].url).hostname
      const domain = u.name === '安徽大学' ? 'ahu.edu.cn' : host.split('.').slice(-3).join('.')
      expect(source.hostname === domain || source.hostname.endsWith('.' + domain), u.name).toBe(true)
      expect(proof.fieldStatus.note.trim()).toBeTruthy()
    }
    expect(lib.fieldDirections?.length).toBeGreaterThanOrEqual(3)
    for (const dir of lib.fieldDirections ?? []) {
      expect(dir.url).toMatch(/^https:\/\//)
      expect(dir.sourceLabel).toBeTruthy()
    }
  })
})
