// Read-only comparison of school-level candidates. No ranking values are exported.
import { readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(resolve(root, path), 'utf8')
const pending = new Map()
for (const line of read('docs/v6-unchecked.tsv').trim().split(/\r?\n/).slice(1)) {
  const [, code, id,, field] = line.split('\t')
  const key = code + '/' + id
  if (!pending.has(key)) pending.set(key, new Set())
  assert(!pending.get(key).has(field), 'duplicate ' + key + '/' + field)
  pending.get(key).add(field)
}
const schools = new Map()
const scope = {
  name:'身份', enName:'身份', motto:'学校文化', mottoEn:'学校文化', schoolCulture:'学校文化',
  location:'校区', qsRank:'榜单及年度', qsRankBand:'榜单及年度', brand:'应用四色',
  colorSource:'校方色彩来源', colorCalibrated:'应用校准'
}
const libraries = JSON.parse(read('docs/v6-p1-coverage.json')).rows.filter(r => r.hasLibrary)
for (const {code} of libraries) {
  const {universities} = JSON.parse(read('public/universities-' + code + '.json'))
  for (const u of universities) {
    assert(u.id && u.name)
    if (!schools.has(u.id)) schools.set(u.id, new Map())
    const records = schools.get(u.id)
    assert(!records.has(code), 'duplicate ' + code + '/' + u.id)
    records.set(code, u)
  }
}
const report = []
for (const id of [...schools.keys()].sort()) {
  const records = schools.get(id)
  const codes = [...records.keys()].sort()
  const unchecked = {}
  for (const code of codes) {
    const key = code + '/' + id
    for (const field of pending.get(key) ?? []) (unchecked[field] ??= []).push(code)
    pending.delete(key)
  }
  const differences = {}
  for (const [field, context] of Object.entries(scope)) {
    const groups = []
    for (const code of codes) {
      const value = records.get(code)[field] ?? null
      let group = groups.find(g => isDeepStrictEqual(g.value, value))
      if (!group) {
        group = {value, codes:[]}
        groups.push(group)
      }
      group.codes.push(code)
    }
    if (groups.length > 1) {
      differences[field] = {context, groups:groups.map(g => ({missing:g.value === null, codes:g.codes}))}
    }
  }
  report.push({id, name:records.get(codes[0]).name, codes, unchecked, differences})
}
assert.equal(pending.size, 0, 'unknown records in v6-unchecked.tsv')
const output = report.map(row => JSON.stringify(row)).join('\n') + '\n'
const path = 'docs/v6-checks/v6-p2-schools.jsonl'
if (process.argv.includes('--check')) assert.equal(read(path).replaceAll('\r\n','\n'), output, 'regenerate ' + path)
else writeFileSync(resolve(root, path), output)
console.log('Schools', report.length, 'repeated', report.filter(r=>r.codes.length>1).length,
  'differences', Object.fromEntries(Object.keys(scope).map(k=>[k,report.filter(r=>r.differences[k]).length])))
