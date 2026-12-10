/**
 * lib/universitySource.js 单元测试（node:test，零第三方依赖）
 *
 * 为什么要测：这是「用户在主应用里新增的院校能不能在裁切工具里看到」的唯一兑现点。
 * 合并规则写错 → 要么新增院校看不见（功能白做），要么种子重复出现 / 顺序乱跳。
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { USER_FILE_RE, readUnivFile, mergeUniversities, pickFirstNonEmpty, listUniversityFiles } =
  require('../lib/universitySource.js')

/** 造一个内存文件系统：readFileSync / readdirSync 全部由 map 提供，不落真盘 */
function fakeFs(files, dirs) {
  return {
    readFileSync: (p) => {
      const key = String(p).replace(/\\/g, '/')
      if (!(key in files)) throw new Error('ENOENT: ' + key)
      return files[key]
    },
    readdirSync: (p) => {
      const key = String(p).replace(/\\/g, '/')
      if (!(key in dirs)) throw new Error('ENOENT: ' + key)
      return dirs[key]
    }
  }
}

const uni = (id, name) => ({ id, name: name || id })

// ---------------------------------------------------------------- 前缀正则：备份文件不能被扫进来

test('USER_FILE_RE 命中专业库，且不命中 .bak / legacy 文件', () => {
  assert.ok(USER_FILE_RE.test('universities-0812.json'))
  assert.ok(USER_FILE_RE.test('universities-0810.json'))
  // data/ 目录里真实存在的备份命名：末尾不是 .json ⇒ 必须漏掉
  assert.ok(!USER_FILE_RE.test('universities-0810.json.bak-20261002b'))
  assert.ok(!USER_FILE_RE.test('universities.json.bak-20261002'))
  // legacy 无 code（由调用方显式给出，不走目录枚举）
  assert.ok(!USER_FILE_RE.test('universities.json'))
  // 路径穿越形态
  assert.ok(!USER_FILE_RE.test('..\\universities-0812.json'))
  assert.ok(!USER_FILE_RE.test('universities-../../evil.json'))
})

// ---------------------------------------------------------------- readUnivFile：容错

test('readUnivFile：{universities:[…]} 包装形态与裸数组都能读', () => {
  const io = fakeFs({
    'a/seed.json': JSON.stringify({ version: '1', universities: [uni('tsinghua'), uni('bupt')] }),
    'a/raw.json': JSON.stringify([uni('zju')])
  })
  assert.deepEqual(readUnivFile('a/seed.json', io.readFileSync).map((u) => u.id), ['tsinghua', 'bupt'])
  assert.deepEqual(readUnivFile('a/raw.json', io.readFileSync).map((u) => u.id), ['zju'])
})

test('readUnivFile：缺失 / 坏 JSON / 非数组 / 缺 id 一律静默返回 []，绝不抛', () => {
  const io = fakeFs({
    'a/broken.json': '{ 这不是 json',
    'a/empty.json': '',
    'a/object.json': JSON.stringify({ version: 1 }),
    'a/noid.json': JSON.stringify({ universities: [{ name: '无 id' }, uni('ok'), null, 'str'] })
  })
  assert.deepEqual(readUnivFile('a/missing.json', io.readFileSync), [])
  assert.deepEqual(readUnivFile('a/broken.json', io.readFileSync), [])
  assert.deepEqual(readUnivFile('a/empty.json', io.readFileSync), [])
  assert.deepEqual(readUnivFile('a/object.json', io.readFileSync), [])
  // 缺 id / null / 字符串条目被丢弃，只留合法的 ok
  assert.deepEqual(readUnivFile('a/noid.json', io.readFileSync).map((u) => u.id), ['ok'])
})

test('readUnivFile：只读 .universities，不会把并列的 fieldDirections 混进来', () => {
  // 真实专业库结构：fieldDirections 与 universities 是并列的顶层数组
  const io = fakeFs({
    'a/0812.json': JSON.stringify({
      version: '2026.10-0812',
      fieldDirections: [{ id: 'llm-generative-ai', name: '大模型' }],
      universities: [uni('tsinghua'), uni('nju')]
    })
  })
  const got = readUnivFile('a/0812.json', io.readFileSync).map((u) => u.id)
  assert.deepEqual(got, ['tsinghua', 'nju'])
  assert.ok(!got.includes('llm-generative-ai'))
})

// ---------------------------------------------------------------- mergeUniversities：去重与优先级

test('mergeUniversities：同 id 时首次出现者胜出（用户库覆盖种子库的改名）', () => {
  const io = fakeFs({
    'u/0812.json': JSON.stringify({ universities: [{ id: 'tsinghua', name: '清華（用户改过名）' }, uni('nju')] }),
    's/seed.json': JSON.stringify({ universities: [{ id: 'tsinghua', name: '清华大学' }, uni('bupt')] })
  })
  const out = mergeUniversities(['u/0812.json', 's/seed.json'], io.readFileSync)
  assert.equal(out.length, 3)
  assert.equal(out[0].name, '清華（用户改过名）') // ← 用户库胜出
  assert.deepEqual(out.map((u) => u.id), ['tsinghua', 'nju', 'bupt'])
})

test('mergeUniversities：返回顺序 = 首次出现顺序（低优先级文件不会让列表跳动）', () => {
  const io = fakeFs({
    'a.json': JSON.stringify([uni('zju'), uni('hit')]),
    'b.json': JSON.stringify([uni('aaa-first'), uni('zju')])
  })
  // aaa-first 虽然字母靠前，但它在第二个文件里 ⇒ 必须排在后面
  assert.deepEqual(mergeUniversities(['a.json', 'b.json'], io.readFileSync).map((u) => u.id), ['zju', 'hit', 'aaa-first'])
})

test('mergeUniversities：候选链里重复的路径只算一次；坏文件不影响其它源', () => {
  const io = fakeFs({
    'ok.json': JSON.stringify([uni('a'), uni('b')]),
    'bad.json': '{{{ 坏'
  })
  assert.deepEqual(mergeUniversities(['ok.json', 'ok.json', 'bad.json', 'nope.json'], io.readFileSync).map((u) => u.id), ['a', 'b'])
})

test('mergeUniversities：空候选 / 全部不可读 → []（回落到调用方的种子逻辑）', () => {
  assert.deepEqual(mergeUniversities([], fakeFs({}).readFileSync), [])
  assert.deepEqual(mergeUniversities(null, fakeFs({}).readFileSync), [])
})

// ---------------------------------------------------------------- pickFirstNonEmpty：回落语义

test('pickFirstNonEmpty：首个非空者胜出，后面候选的条目不再掺进来', () => {
  // ★ 真实场景：当前专业 0812（35 所）优先于通用种子（20 所）。
  //   种子里独有的 njupt（属 0810 通信）必须**不出现**，否则用户传了图在当前专业看不到。
  const io = fakeFs({
    'data/0812.json': JSON.stringify({ universities: [uni('tsinghua'), uni('nju'), uni('szu')] }),
    'seed.json': JSON.stringify({ universities: [uni('tsinghua'), uni('njupt'), uni('bjtu')] })
  })
  const got = pickFirstNonEmpty(['data/0812.json', 'seed.json'], io.readFileSync)
  assert.deepEqual(got.map((u) => u.id), ['tsinghua', 'nju', 'szu'])
  assert.ok(!got.some((u) => u.id === 'njupt'), '种子里独有的 njupt 不应混入')
  assert.ok(!got.some((u) => u.id === 'bjtu'))
})

test('pickFirstNonEmpty：候选为空 / 坏文件 / 缺 id 则继续回落下一个', () => {
  const io = fakeFs({
    'nope/0812.json': JSON.stringify({ universities: [] }), // 空库：不算命中，继续回落
    'broken.json': '{{{ 坏',
    'legacy.json': JSON.stringify([uni('zju'), uni('hit')]),
    'last.json': JSON.stringify([uni('never-reached')])
  })
  const got = pickFirstNonEmpty(['missing.json', 'nope/0812.json', 'broken.json', 'legacy.json', 'last.json'], io.readFileSync)
  assert.deepEqual(got.map((u) => u.id), ['zju', 'hit'])
})

test('pickFirstNonEmpty：全部候选都读不出 → []（交给调用方的最后兜底）', () => {
  assert.deepEqual(pickFirstNonEmpty([], fakeFs({}).readFileSync), [])
  assert.deepEqual(pickFirstNonEmpty(null, fakeFs({}).readFileSync), [])
})

// ---------------------------------------------------------------- listUniversityFiles：目录枚举

test('listUniversityFiles：按序返回专业库，剔除备份与无关文件', () => {
  const io = fakeFs({}, {
    'd': [
      'universities-0810.json',
      'universities-0812.json',
      'universities-0810.json.bak-20261002b', // ← 备份，不能出现
      'universities.json', // legacy，不走枚举
      'courses.json',
      'discipline.json'
    ]
  })
  assert.deepEqual(listUniversityFiles('d', io.readdirSync), ['universities-0810.json', 'universities-0812.json'])
})

test('listUniversityFiles：目录不存在或读失败 → []，绝不抛', () => {
  assert.deepEqual(listUniversityFiles('no/such/dir', fakeFs({}, {}).readdirSync), [])
  assert.deepEqual(listUniversityFiles(undefined, () => { throw new Error('EACCES') }), [])
})

// ---------------------------------------------------------------- 真实磁盘冒烟（一小条）

test('真实磁盘：临时目录里写出两个候选文件能正确合并', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uni-src-'))
  try {
    const userFile = path.join(dir, 'universities-0812.json')
    const seedFile = path.join(dir, 'seed.json')
    fs.writeFileSync(userFile, JSON.stringify({ universities: [uni('tsinghua'), uni('nju')] }))
    fs.writeFileSync(seedFile, JSON.stringify([uni('tsinghua'), uni('njupt')]))
    const out = mergeUniversities([userFile, seedFile])
    assert.deepEqual(out.map((u) => u.id), ['tsinghua', 'nju', 'njupt'])
    assert.deepEqual(listUniversityFiles(dir), ['universities-0812.json'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
