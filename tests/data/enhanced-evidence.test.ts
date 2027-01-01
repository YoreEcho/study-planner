import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { REPO_ROOT } from '../paths'
import type { UniversityLibrary } from '../../src/types'

const read = (p: string) => JSON.parse(readFileSync(join(REPO_ROOT,p),'utf8'))
const digest = (s: string) => createHash('sha256').update(s).digest('hex')

it('增强字段按学科和学校绑定原文，校色证据不扩大到四色', () => {
  const review = read('docs/v6-checks/v6-p2-enhanced-20261230.json')
  const pilots = read('docs/v6-pilot-strengths.json')
  const colorReview = read('docs/v6-checks/v6-p2-color-sources-20261230.json')
  expect(colorReview.rows).toHaveLength(414)
  expect(Object.keys(colorReview.proofBySchool)).toHaveLength(75)
  const matched = read('docs/v6-checks/v6-p2-intro-matches-20261230.json')
  const revised = read('docs/v6-checks/v6-p2-intro-close-20261230.json')
  expect(revised.records).toHaveLength(162)
  expect(matched.records).toHaveLength(153)
  const colors = read('docs/v6-checks/v6-brand-review-20261229.json').officialColors
  const keys = new Set<string>()
  let intros = 0, sources = 0
  for (const {code, hasLibrary} of read('docs/v6-p1-coverage.json').rows) {
    if (!hasLibrary) continue
    const lib: UniversityLibrary = read('public/universities-'+code+'.json')
    for (const u of lib.universities) {
      const row = review.rows.find((r: {code:string; id:string}) => r.code === code && r.id === u.id)
      keys.add(code+'/'+u.id)
      expect(row.brand).toBe('unchecked')
      expect(u.fieldStatus?.brand?.state).toBe('unchecked')
      expect(u.fieldStatus?.qsRank?.state ?? 'unchecked').toBe('unchecked')
      if (pilots[code]) {
        const evidence = pilots[code][u.name]
        expect(u.fieldStatus?.intro).toMatchObject({ state:'verified',sourceUrl:evidence.fieldStatus.sourceUrl })
        expect(row.intro.sha256).toBe(digest(u.intro ?? ''))
        for (const tag of evidence.strengths) expect(u.intro).toContain(tag)
        intros++
      } else if (['0802','0808','0811','0814'].includes(code)) {
        const proof = matched.records.find((r:{code:string; id:string}) => r.code === code && r.id === u.id)
        expect(proof.sha256).toBe(digest(u.intro ?? ''))
        expect(proof.assessment).toBe(u.fieldStatus?.disciplineLevel?.sourceUrl)
        expect(proof.location).toBe(u.fieldStatus?.location?.sourceUrl)
        expect(proof.bcsr).toBe(u.fieldStatus?.ruanke?.sourceUrl)
        expect(u.fieldStatus?.intro).toMatchObject({state:'verified',sourceUrl:proof.bcsr})
        if (proof.bcmr) expect(u.intro).toContain('BCMR2026 全国第 '+proof.bcmr.rank)
        if (proof.gras) expect(u.intro).toContain('中国内地第 '+proof.gras.order)
        intros++
       } else if (code === '0816' && u.intro?.includes('入选软科')) {
        const proof = matched.records.find((r:{code:string;id:string}) => r.code === code && r.id === u.id)
        expect(proof.sha256).toBe(digest(u.intro))
        expect(u.fieldStatus?.intro).toMatchObject({state:'verified',sourceUrl:matched.sources['081201'].url})
        expect(u.intro).toContain('全国第 '+proof.bcmr.rank+'（'+proof.bcmr.grade+' 档）')
        if (proof.bcsr) expect(u.intro).toContain('BCSR2025 全国第 '+u.ruanke?.rank)
        intros++
      } else {
        const proof = revised.records.find((r: {code:string; id:string}) => r.code === code && r.id === u.id)
        const originals = read(proof.evidenceFile)
        const original = originals.find((r: {id: string}) => r.id === u.id)
        expect(proof.name).toBe(u.name)
        expect(proof.excerptSha256).toBe(digest(original.quote))
        expect(proof.sha256).toBe(digest(u.intro ?? ''))
        expect(row.intro.sha256).toBe(proof.sha256)
        expect(u.fieldStatus?.intro).toMatchObject({state:'verified',sourceUrl:original.sourceUrl})
        for (const tag of original.strengths) expect(u.intro).toContain(tag)
        for (const fact of proof.facts) {
          if (fact.kind === 'assessment') {
            expect(fact.value).toBe(u.disciplineLevel)
            expect(fact.sourceUrl).toBe(u.fieldStatus?.disciplineLevel?.sourceUrl)
          } else {
            expect(fact.rank).toBe(u.ruanke?.rank)
            expect(fact.year).toBe(u.ruanke?.year)
            expect(fact.sourceUrl).toBe(u.fieldStatus?.ruanke?.sourceUrl)
            expect(fact.kind).toBe(code==='1401'?'undergraduateRanking':'disciplineRanking')
          }
        }
        intros++
      }
      if (row.colorSource !== 'unchecked') {
        if (row.colorSource.scope === 'official-source-description') {
          const proof = colorReview.proofBySchool[u.id]
          const decision = colorReview.rows.find((r:{code:string;id:string}) => r.code===code && r.id===u.id)
          expect(decision.state).toBe('verified')
          expect(decision.primary).toBe(u.brand?.primary ?? null)
          expect(decision.sha256).toBe(digest(u.colorSource ?? ''))
          expect(u.colorSource).toBe(proof.summary)
          expect(u.fieldStatus?.colorSource).toMatchObject({state:'verified',sourceUrl:proof.sourceUrl})
          sources++
          continue
        }
        const source = colors.find((c:{schoolId:string;hex:string}) => c.schoolId === u.id && c.hex === u.brand?.primary)
        expect(source.conflictPending).toBe(false)
        expect(row.colorSource.rawSha256).toBe(source.primaryRawSha256)
        expect(row.colorSource.sha256).toBe(digest(u.colorSource ?? ''))
        expect(u.fieldStatus?.colorSource).toMatchObject({state:'verified',sourceUrl:source.sourceUrl})
        sources++
      } else expect(u.fieldStatus?.colorSource?.state ?? 'unchecked').toBe('unchecked')
    }
  }
  expect([keys.size,review.rows.length,intros,sources]).toEqual([442,442,442,377])
})

it('keeps all 209 color decisions scoped to the correct school and library', () => {
  const review = read('docs/v6-checks/v6-p2-color-sources-20261230.json')
  const seen = new Set<string>()
  let verified = 0
  for (const [id, school] of Object.entries(review.recheck.schools) as [string, {codes:string[],name:string,state:string,domain:string,candidate:string,reason?:string}][]) {
    expect(('.'+new URL(school.candidate).hostname).endsWith('.'+school.domain)).toBe(true)
    for (const code of school.codes) {
      const row = review.rows.find((r:{code:string,id:string})=>r.code===code && r.id===id)
      expect(row).toMatchObject({name:school.name,state:school.state})
      if (school.state==='verified') {
        expect(row.sourceUrl).toBe(school.candidate)
        verified++
      } else {
        expect(row.reason).toBeTruthy()
        expect(row.reason).toBe(school.reason)
        expect(review.proofBySchool[id]).toBeUndefined()
      }
      seen.add(code+'/'+id)
    }
  }
  expect([Object.keys(review.recheck.schools).length,seen.size,verified]).toEqual([66,209,144])
})

it('keeps original school asset references for school color evidence', () => {
  const review = read('docs/v6-checks/v6-p2-color-sources-20261230.json')
  for(const [id,count,marker] of [['bupt',6,'#003399'],['nuist',2,'0/103/156'],['lntu',1,'红色'],['tongji',9,'100/60/0/0'],['shu',4,'100/70/20/20'],['shiep',1,'#00706B']] as const){
    const proof = review.proofBySchool[id]
    const school = review.recheck.schools[id]
    expect(school.codes).toHaveLength(count)
    expect(proof.summary).toContain(marker)
    expect(new URL(proof.assetUrl).hostname).toBe(new URL(proof.sourceUrl).hostname)
    expect(proof.rawSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(school.rawSha256).toBe(proof.rawSha256)
    expect(school.previousReview.reason).toBeTruthy()
  }
})
