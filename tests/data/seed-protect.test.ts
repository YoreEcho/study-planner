import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { setTestRoot } from '../test-root'
import { StoreService } from '../../electron/store'
import type { UniversityLibrary } from '../../src/types'

const read = (f: string): UniversityLibrary => JSON.parse(fs.readFileSync(f, 'utf8'))
const current = path.resolve('public/universities-0810.json')
const filename = path.basename(current)
function setup(label: string) {
  const root = setTestRoot('protect-' + label + '-' + process.pid)
  const seed = path.join(root, 'public', filename)
  fs.mkdirSync(path.dirname(seed), { recursive: true })
  const next = read(current)
  const old = read(process.env.TEST_MIGRATION_SEED ?? current)
  old.libRevision = '10'
  fs.writeFileSync(seed, JSON.stringify(old))
  const store = new StoreService()
  const file = path.join(store.getDataDir(), filename)
  expect(store.readUniversityLibrary('0810').libRevision).toBe('10')
  const lib = read(file)
  const target = lib.universities.find(u => u.inRotation)!
  const upgrade = () => fs.writeFileSync(seed, JSON.stringify(next))
  const save = () => fs.writeFileSync(file, JSON.stringify(lib))
  return { seed, old, next, store, file, lib, target, upgrade, save }
}

it('preserves user rotation, brand and custom entries through upgrade, downgrade and re-upgrade', () => {
  const { store, seed, old, file, lib, target, upgrade, save, next } = setup('roundtrip')
  lib.universities.push({ ...target, id: 'qa-fict-u', name: '虚构院校', userAdded: true })
  save()
  store.setUniversityRotation(target.id, false, '0810')
  store.writeBrandOverride(target.id, { primary: '#123456' }, '0810')
  upgrade()
  const upgraded = store.readUniversityLibrary('0810')
  expect(upgraded.libRevision).toBe(next.libRevision)
  expect(upgraded.universities.find(u => u.id === target.id)?.inRotation).toBe(false)
  expect(upgraded.universities.find(u => u.id === 'qa-fict-u')?.name).toBe('虚构院校')
  const bytes = fs.readFileSync(file)
  for (const s of [next, old, next]) {
    fs.writeFileSync(seed, JSON.stringify(s))
    const reopened = new StoreService()
    expect(reopened.readUniversityLibrary('0810').libRevision).toBe(next.libRevision)
    expect(reopened.readBrandOverrides('0810')[target.id]?.primary).toBe('#123456')
    expect(fs.readFileSync(file)).toEqual(bytes)
  }
})

it('does not silently drop a custom school that shares an incoming ID', () => {
  const { store, file, target, save, upgrade } = setup('collision')
  target.userAdded = true
  target.name = '虚构同号院校'
  save()
  const bytes = fs.readFileSync(file)
  upgrade()
  expect(store.readUniversityLibrary('0810').universities.find(u=>u.id===target.id)?.name).toBe(target.name)
  expect(fs.readFileSync(file)).toEqual(bytes)
})

for (const blocked of [false, true]) it('preserves the exact original before seed replacement, backup blocked='+blocked, () => {
  const { store, file, target, save, upgrade, next } = setup('backup-'+blocked)
  target.name = '本地手工改写'
  save()
  const bytes = fs.readFileSync(file)
  const snapshot = file + '.before-seed-' + createHash('sha256').update(bytes).digest('hex') + '.bak'
  if (blocked) fs.mkdirSync(snapshot)
  upgrade()
  const result = store.readUniversityLibrary('0810')
  if (blocked) {
    expect(result.libRevision).toBe('10')
    expect(fs.readFileSync(file)).toEqual(bytes)
  } else {
    expect(result.libRevision).toBe(next.libRevision)
    expect(result.universities.find(u=>u.id===target.id)?.name).not.toBe(target.name)
    expect(fs.readFileSync(snapshot)).toEqual(bytes)
  }
})

it('does not override a newer rotation restriction or mark a new school as opted out', () => {
  const { target, next, upgrade, store } = setup('gate')
  const match = next.universities.find(u => u.id === target.id)!
  match.disciplineLevel = 'C-'
  match.inRotation = false
  next.universities.push({ ...target, id: 'qa-fresh', name: '虚构新增', inRotation: true })
  upgrade()
  const after = store.readUniversityLibrary('0810')
  expect(after.universities.find(u=>u.id===target.id)?.inRotation).toBe(false)
  expect(after.universities.find(u=>u.id==='qa-fresh')?.inRotation).toBe(true)
})

it('leaves adjacent data, pinned photo and backup unchanged after repeated reads', () => {
  const { store, file, target, next, upgrade } = setup('neighbors')
  const dir = store.getDataDir()
  const state = store.readUniversityState('0810')
  state.pin.universityId = target.id
  store.writeUniversityState(state, '0810')
  const names = ['plans.json','courses.json','favorites.json','focus-days.json','important-days.json']
  for (const name of names) fs.writeFileSync(path.join(dir,name),JSON.stringify([{ id:'qa-'+name }]))
  const image = path.join(dir, 'qa-photo.png')
  fs.writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
  const digest = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
  const before = [...names,'qa-photo.png','university-state-0810.json'].map(n=>digest(path.join(dir,n)))
  const original = digest(file)
  upgrade()
  for(let i=0;i<3;i++){
    expect(store.readUniversityLibrary('0810').libRevision).toBe(next.libRevision)
    expect(store.readUniversityState('0810').pin.universityId).toBe(target.id)
    expect([...names,'qa-photo.png','university-state-0810.json'].map(n=>digest(path.join(dir,n)))).toEqual(before)
    expect(digest(file+'.before-seed-'+original+'.bak')).toBe(original)
    expect(fs.readdirSync(dir).filter(n=>n.endsWith('.bak'))).toHaveLength(1)
  }
})
