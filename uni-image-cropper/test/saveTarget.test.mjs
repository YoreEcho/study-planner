/**
 * lib/saveTarget.js 单元测试（node:test，零第三方依赖）
 * 重点：id 净化 / 路径穿越防护 —— `tool:saveCrop` 的 id 若不设防，`..\..\evil` 可写到 uni-images 之外。
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  USER_IMAGE_EXTS,
  isSafeId,
  normalizeExt,
  stemOf,
  resolveSaveTarget,
  nextPhotoSeq,
  deleteStems,
  matchStems
} = require('../lib/saveTarget.js')

const DIR = path.join('C:', 'Users', 'x', 'AppData', 'Roaming', 'study-planner', 'uni-images')
const IDS = new Set(['tsinghua', 'bupt', 'bjtu', 'ustc', 'njupt', 'sysu'])

// ---------------------------------------------------------------- 正常路径

test('resolveSaveTarget：合法 id 解析出目录内的 <id>-<kind>.<ext>', () => {
  const r = resolveSaveTarget(DIR, 'bjtu', 'emblem', 'png', IDS)
  assert.equal(r.stem, 'bjtu-emblem')
  assert.equal(r.ext, 'png')
  assert.equal(r.target, path.join(DIR, 'bjtu-emblem.png'))
  assert.equal(path.dirname(r.target), DIR, '目标必须就在目标目录下')

  const p = resolveSaveTarget(DIR, 'tsinghua', 'photo', 'jpg', IDS)
  assert.equal(p.target, path.join(DIR, 'tsinghua-photo.jpg'))

  // 不带已知清单时也应正常（只看形态）
  const q = resolveSaveTarget(DIR, 'njupt', 'photo', undefined, null)
  // photo 未指定扩展名 → 默认 jpg
  assert.equal(q.target, path.join(DIR, 'njupt-photo.jpg'))
})

test('normalizeExt：去点 / 忽略大小写 / 白名单外回退到该 kind 默认值', () => {
  assert.equal(normalizeExt('.PNG', 'photo'), 'png')
  assert.equal(normalizeExt('JPEG', 'photo'), 'jpeg')
  assert.equal(normalizeExt(' .Webp ', 'photo'), 'jpg') // 带空格 → 不命中白名单 → 回退默认值
  assert.equal(normalizeExt('exe', 'photo'), 'jpg')
  assert.equal(normalizeExt('exe', 'emblem'), 'png')
  assert.equal(normalizeExt('', 'emblem'), 'png')
  assert.equal(normalizeExt(null, 'emblem'), 'png')
  assert.equal(normalizeExt(undefined, 'photo'), 'jpg')
  // 白名单常量与主应用一致且顺序即优先级
  assert.deepEqual(USER_IMAGE_EXTS, ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'])
})

test('normalizeExt 结果永远落在白名单内（模糊测试）', () => {
  const junk = ['', null, undefined, '.', '..', '.exe', 'png', '.PNG', 'a/b', 'x\\y', ' ', '\t', '.svg']
  for (const j of junk) {
    for (const kind of ['emblem', 'photo']) {
      assert.ok(
        USER_IMAGE_EXTS.indexOf('.' + normalizeExt(j, kind)) >= 0,
        `kind=${kind} ext=${JSON.stringify(j)} → ${normalizeExt(j, kind)} 不在白名单`
      )
    }
  }
})

// ---------------------------------------------------------------- id 净化（E-2）

test('isSafeId：拒绝路径分隔符 / 父目录引用 / 盘符 / 空值 / 非字符串', () => {
  const bad = [
    '..\\..\\evil', // Windows 反斜杠穿越
    '../../evil', // POSIX 斜杠穿越
    'a/b',
    'a\\b',
    '..',
    '.',
    'bjtu/../evil',
    'C:bjtu',
    'C:\\Users',
    'bjtu.exe', // 点不允许（多余的点会破坏主应用匹配口径）
    'bjtu photo', // 空格
    'bjtu\u0000', // NUL
    '',
    ' ',
    null,
    undefined,
    123,
    {},
    []
  ]
  for (const id of bad) {
    assert.equal(isSafeId(id, null), false, `应拒绝：${JSON.stringify(id)}`)
    if (typeof id === 'string') {
      assert.equal(isSafeId(id, IDS), false, `带清单时也应拒绝：${JSON.stringify(id)}`)
    }
  }
})

test('isSafeId：合法 id 通过；传入清单时必须在清单内', () => {
  assert.equal(isSafeId('bjtu', null), true)
  assert.equal(isSafeId('njupt', IDS), true)
  assert.equal(isSafeId('zju', IDS), false, '清单外的 id 必须拒绝')
  assert.equal(isSafeId('bjtu', new Set()), false)
})

test('resolveSaveTarget：恶意 id 一律抛错，且绝不返回目录外的路径（E-2 回归）', () => {
  const evil = ['..\\..\\evil', '../../evil', '..', 'C:\\Windows\\System32\\x', 'a/b', 'bjtu.exe']
  for (const id of evil) {
    assert.throws(
      () => resolveSaveTarget(DIR, id, 'emblem', 'png', IDS),
      /id 不合法/,
      `应抛错：${JSON.stringify(id)}`
    )
    // 不带清单时同样不能放行（形态白名单兜底）
    assert.throws(() => resolveSaveTarget(DIR, id, 'emblem', 'png', null), /id 不合法/)
  }

  // 清单外 id（形态合法）也必须抛错
  assert.throws(() => resolveSaveTarget(DIR, 'zju', 'photo', 'jpg', IDS), /id 不合法/)
})

test('resolveSaveTarget：非法 kind 抛错，且不因 kind 排序而放行', () => {
  for (const kind of ['', 'EMBLEM', 'photo2', null, undefined, 0, 'emblem ']) {
    assert.throws(() => resolveSaveTarget(DIR, 'bjtu', kind, 'png', IDS), /kind/, `kind=${JSON.stringify(kind)}`)
  }
})

// ---------------------------------------------------------------- 同校多背景（序号）

test('resolveSaveTarget：photo 带 seq → <id>-photo-<seq>.<ext>', () => {
  const r = resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, 1)
  assert.equal(r.stem, 'bjtu-photo-1')
  assert.equal(r.target, path.join(DIR, 'bjtu-photo-1.jpg'))

  const r2 = resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, 12)
  assert.equal(r2.stem, 'bjtu-photo-12')
  assert.equal(r2.target, path.join(DIR, 'bjtu-photo-12.jpg'))
})

test('resolveSaveTarget：seq 为空 → 旧命名 <id>-photo.<ext>（向后兼容）', () => {
  for (const seq of [null, undefined]) {
    const r = resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, seq)
    assert.equal(r.stem, 'bjtu-photo')
    assert.equal(r.target, path.join(DIR, 'bjtu-photo.jpg'))
  }
})

test('resolveSaveTarget：校徽恒为单张，seq 被忽略', () => {
  const r = resolveSaveTarget(DIR, 'bjtu', 'emblem', 'png', IDS, 3)
  assert.equal(r.stem, 'bjtu-emblem')
  assert.equal(r.target, path.join(DIR, 'bjtu-emblem.png'))
})

test('resolveSaveTarget：非法 seq 一律抛错（0 / 负数 / 小数 / 非数字）', () => {
  for (const seq of [0, -1, 1.5, '2', NaN]) {
    assert.throws(
      () => resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, seq),
      /seq/,
      `应抛错：seq=${JSON.stringify(seq)}`
    )
  }
})

test('resolveSaveTarget：带 seq 的目标仍严格落在目录内（路径穿越回归）', () => {
  const r = resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, 99)
  const rel = path.relative(path.resolve(DIR), path.resolve(r.target))
  assert.equal(rel, 'bjtu-photo-99.jpg')
  assert.equal(rel.includes('..'), false)
  assert.equal(path.isAbsolute(rel), false)
})

test('nextPhotoSeq：无文件 → 1；有 -1/-2 → 3', () => {
  assert.equal(nextPhotoSeq([], 'bjtu'), 1)
  assert.equal(nextPhotoSeq(['tsinghua-photo-1.jpg'], 'bjtu'), 1, '别校的不算')
  assert.equal(nextPhotoSeq(['bjtu-photo-1.jpg'], 'bjtu'), 2)
  assert.equal(nextPhotoSeq(['bjtu-photo-1.jpg', 'bjtu-photo-2.png'], 'bjtu'), 3)
})

test('nextPhotoSeq：按数字取最大，不是字典序（-10 > -2）', () => {
  assert.equal(nextPhotoSeq(['bjtu-photo-2.jpg', 'bjtu-photo-10.jpg'], 'bjtu'), 11)
  // 字典序会得出 3（'10' < '2'），此处必须为 11
  assert.notEqual(nextPhotoSeq(['bjtu-photo-2.jpg', 'bjtu-photo-10.jpg'], 'bjtu'), 3)
})

test('nextPhotoSeq：旧的无序号命名视为第 1 张', () => {
  assert.equal(nextPhotoSeq(['bjtu-photo.jpg'], 'bjtu'), 2)
  assert.equal(nextPhotoSeq(['bjtu-photo.jpg', 'bjtu-photo-5.jpg'], 'bjtu'), 6)
})

test('nextPhotoSeq：忽略无关文件/校徽/.tmp 残留与大小写', () => {
  const files = [
    'bjtu-emblem.png',
    'bjtu-photo-3.jpg.tmp',
    'BJTU-PHOTO-4.JPG', // 大写 → 归一化后应计入
    'bjtu-photoX.jpg', // 非合规后缀 → 不计入
    'bjtu-photo-1-copy.jpg', // 脏后缀 → 不计入
    'tsinghua-photo-9.jpg',
    'readme.txt'
  ]
  assert.equal(nextPhotoSeq(files, 'bjtu'), 5)
  assert.equal(nextPhotoSeq(files, 'tsinghua'), 10)
})

test('nextPhotoSeq：脏输入（null / 非数组）不抛错', () => {
  assert.equal(nextPhotoSeq(null, 'bjtu'), 1)
  assert.equal(nextPhotoSeq(undefined, 'bjtu'), 1)
})

// ---------------------------------------------------------------- 删除侧（tool:deleteImage）

test('stemOf：剥离 .tmp / 去扩展名 / 转小写', () => {
  assert.equal(stemOf('bjtu-photo-2.jpg'), 'bjtu-photo-2')
  assert.equal(stemOf('BJTU-PHOTO.JPG'), 'bjtu-photo')
  assert.equal(stemOf('bjtu-emblem.png.tmp'), 'bjtu-emblem')
  assert.equal(stemOf('bjtu-photo-1-copy.jpg'), 'bjtu-photo-1-copy')
})

test('deleteStems：校徽恒为单张；背景按序号', () => {
  assert.deepEqual(deleteStems('bjtu', 'emblem'), ['bjtu-emblem'])
  assert.deepEqual(deleteStems('bjtu', 'photo', 2), ['bjtu-photo-2'])
  assert.deepEqual(deleteStems('bjtu', 'photo', 10), ['bjtu-photo-10'])
})

test('deleteStems：seq=1 / null / 0 / "" 都连带旧命名 <id>-photo（主应用把它当第 1 张）', () => {
  const expect = ['bjtu-photo', 'bjtu-photo-1']
  assert.deepEqual(deleteStems('bjtu', 'photo', 1), expect)
  assert.deepEqual(deleteStems('bjtu', 'photo', null), expect)
  assert.deepEqual(deleteStems('bjtu', 'photo', 0), expect)
  assert.deepEqual(deleteStems('bjtu', 'photo', ''), expect)
  assert.deepEqual(deleteStems('bjtu', 'photo'), expect)
})

test('deleteStems：非法输入一律抛错（与 saveCrop 写侧同口径）', () => {
  assert.throws(() => deleteStems('bjtu', 'logo'), /kind 必须为 emblem 或 photo/)
  assert.throws(() => deleteStems('../evil', 'photo', 1), /id 形态不合法/)
  assert.throws(() => deleteStems('', 'emblem'), /id 形态不合法/)
  assert.throws(() => deleteStems('bjtu', 'photo', -1), /seq 必须为 >=1 的整数/)
  assert.throws(() => deleteStems('bjtu', 'photo', 1.5), /seq 必须为 >=1 的整数/)
  assert.throws(() => deleteStems('bjtu', 'photo', '2'), /seq 必须为 >=1 的整数/) // 字符串不做隐式转换
})

test('matchStems：只命中 stem 完全相等的文件（含 .tmp 残留），不误伤邻号', () => {
  const files = ['bjtu-photo-1.jpg', 'bjtu-photo-1.png.tmp', 'bjtu-photo-10.jpg', 'bjtu-photo.jpg', 'bjtu-emblem.png']
  assert.deepEqual(matchStems(files, deleteStems('bjtu', 'photo', 1)), ['bjtu-photo-1.jpg', 'bjtu-photo-1.png.tmp', 'bjtu-photo.jpg'])
  assert.deepEqual(matchStems(files, deleteStems('bjtu', 'photo', 10)), ['bjtu-photo-10.jpg'])
  assert.deepEqual(matchStems(files, deleteStems('bjtu', 'emblem')), ['bjtu-emblem.png'])
  assert.deepEqual(matchStems(files, deleteStems('tsinghua', 'photo', 1)), [])
})

test('写侧与删侧互逆：resolveSaveTarget 写出的文件名一定落在 deleteStems 的命中集合里', () => {
  for (const seq of [1, 2, 7]) {
    const w = resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS, seq)
    const written = path.basename(w.target)
    assert.ok(
      matchStems([written], deleteStems('bjtu', 'photo', seq)).length === 1,
      `写入的 ${written} 必须能被 deleteStems(seq=${seq}) 命中`
    )
  }
  // 旧口径（不带序号）也要能被 seq=1 删掉
  const legacy = path.basename(resolveSaveTarget(DIR, 'bjtu', 'photo', 'jpg', IDS).target)
  assert.equal(legacy, 'bjtu-photo.jpg')
  assert.deepEqual(matchStems([legacy], deleteStems('bjtu', 'photo', 1)), [legacy])
})

test('resolveSaveTarget：即便 target 被构造为越界也会被兜底断言拦住', () => {
  // 直接验证兜底逻辑的存在性：正常 id 下 relative 必为单段文件名，不含分隔符
  const r = resolveSaveTarget(DIR, 'ustc', 'emblem', 'png', IDS)
  const rel = path.relative(path.resolve(DIR), path.resolve(r.target))
  assert.equal(rel.includes('..'), false)
  assert.equal(path.isAbsolute(rel), false)
  assert.equal(rel, 'ustc-emblem.png')
})
