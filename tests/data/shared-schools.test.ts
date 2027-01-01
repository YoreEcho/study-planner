import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { REPO_ROOT } from '../paths'

it('学校差异索引与全部校次及待核清单一致，不导出榜单数值', () => {
  execFileSync(process.execPath, ['scripts/v6-p2-schools.mjs','--check'], {cwd:REPO_ROOT})
  const rows = readFileSync(join(REPO_ROOT,'docs/evidence/v6-p2-schools.jsonl'),'utf8')
    .trim().split(/\r?\n/).map(s => JSON.parse(s) as {
      id:string
      codes:string[]
      unchecked:Record<string,string[]>
      differences:Record<string,{groups:{codes:string[], missing:boolean}[]}>
    })
  expect(rows).toHaveLength(102)
  expect(rows.flatMap(s=>s.codes)).toHaveLength(442)
  expect(rows.flatMap(s=>Object.values(s.unchecked).flat())).toHaveLength(957)
  expect(rows.filter(s=>s.differences.brand).map(s=>s.id)).toEqual(['njupt'])
  expect(rows.filter(s=>s.differences.colorSource).map(s=>s.id)).toEqual(['szu'])
  for(const s of rows) {
    for(const {groups} of Object.values(s.differences)) {
      expect(groups.flatMap(g=>g.codes).sort()).toEqual(s.codes)
      for(const g of groups) expect(Object.keys(g).sort()).toEqual(['codes','missing'])
    }
  }
})

