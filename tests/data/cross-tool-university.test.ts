/**
 * V3.4 跨工具契约：study-planner 新增院校 → uni-image-cropper 立刻可见。
 *
 * ★为什么这条必须用真数据打：
 *   两边院校来源的「候选链」是各写一份的（study-planner 的 readUniversityLibrary
 *   与 cropper 的 lib/universitySource.js）。任何一侧改了链路而另一侧没跟上，
 *   症状都是「主应用里加了院校，裁切工具左栏却没有」—— 纯单测各自都绿，
 *   只有真把两份实现串起来跑才抓得到。
 *
 * 隔离：全程走 STUDY_PLANNER_TEST_ROOT，真实 %APPDATA%/study-planner 只读断言不被碰。
 */
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { setTestRoot } from '../test-root'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const TMP = setTestRoot('sp-v4-cross-tool-university')
/**
 * ★ electron-stub 的 app.getPath('userData') 返回 `${TEST_ROOT}/userData`，
 *   所以 data 目录在 TMP/userData/data 下，少写一层 userData 就会「读不到任何库」，
 *   症状与链路真断了一模一样。
 */
const SP_DATA = path.join(TMP, 'userData', 'data')
/**
 * ⚠️ 不硬编码专业码：隔离环境里没有 discipline.json，`readCurrentDisciplineCode()`
 * 会回落到目录默认值。用它而不是写死 0812，否则会出现「写进A 库、按 B 库找」的
 * 假失败 —— 症状与真实链路断裂一模一样。
 */
let CODE = ''

const require_ = createRequire(import.meta.url)
/** cropper 侧纯函数（零 electron 依赖，可直接 require） */
const cropperSource = require_(path.join(ROOT, 'uni-image-cropper/lib/universitySource.js'))
const cropperTarget = require_(path.join(ROOT, 'uni-image-cropper/lib/saveTarget.js'))

/** 复刻 uni-image-cropper/main.js 的候选链（改动时两处必须同步，本测试就是守卫） */
function buildCandidates(code: string, seedDirs: string[], spData: string): string[] {
  const c: string[] = []
  if (code) c.push(path.join(spData, `universities-${code}.json`))
  c.push(path.join(spData, 'universities.json'))
  for (const d of seedDirs) {
    if (code) c.push(path.join(d, `universities-${code}.json`))
    c.push(path.join(d, 'universities.json'))
  }
  return c
}

const SEED_DIRS = [path.join(ROOT, 'public'), path.join(ROOT, 'dist')]

let store: import('../../electron/store').StoreService
let code = ''

beforeAll(async () => {
  fs.rmSync(TMP, { recursive: true, force: true })
  fs.mkdirSync(SP_DATA, { recursive: true })
  const mod = await import('../../electron/store')
  store = new mod.StoreService()
  code = store.readCurrentDisciplineCode()
  CODE = code
})

afterAll(() => {
  fs.rmSync(TMP, { recursive: true, force: true })
})

/** cropper 侧「现在能看见哪些院校」 */
function cropperVisible(): { list: { id: string; name?: string; location?: string }[]; ids: string[] } {
  // ★ 第二参是 readFileSync（不是 readUnivFile）—— 传错会让每次读取都抛错降级成 []，
  //   症状是"院校列表空"，很容易误判成链路坏了
  const list: { id: string; name?: string; location?: string }[] = cropperSource.pickFirstNonEmpty(
    buildCandidates(code, SEED_DIRS, SP_DATA),
    fs.readFileSync
  )
  return { list, ids: list.map((u) => u.id) }
}

describe('跨工具契约 · 新增院校对 cropper 立即可见', () => {
  it('用户库为空时 cropper 回落到种子库（链路本身可用）', () => {
    const { list } = cropperVisible()
    expect(Array.isArray(list)).toBe(true)
    expect(list.length).toBeGreaterThan(0)
  })

  it('addUniversity 落库后，cropper 立刻能在同一份库里看到它', () => {
    const created = store.addUniversity(
      { name: '跨工具测试大学', enName: 'Cross Tool Test University', location: '测试省' },
      CODE
    )

    const { list, ids } = cropperVisible()
    expect(ids).toContain(created.id)
    const hit = list.find((u) => u.id === created.id)
    expect(hit?.name).toBe('跨工具测试大学')
    expect(hit?.location).toBe('测试省')
    // ★ 默认不参与轮换：加一所院校不能悄悄改变每日轮换池
    expect(created.inRotation).toBe(false)
  })

  it('新增的 id 必然满足裁切工具的图片文件名契约（<id>-photo-1.jpg 可被读回）', () => {
    const created = store.addUniversity({ name: '契约大学', enName: 'Contract University' }, CODE)
    expect(cropperTarget.isSafeId(created.id)).toBe(true)

    // 直接用 cropper 的扫描正则验证：模拟 uni-images 里放入该图后的识别结果
    const stem = `${created.id}-photo-1`
    const m = /^(.*)-(emblem|photo)(?:-(\d+))?$/.exec(stem)
    expect(m).not.toBeNull()
    expect(m![1]).toBe(created.id)
    expect(m![2]).toBe('photo')
    expect(Number(m![3])).toBe(1)
  })

  it('同名重复新增 → 自动加后缀，两所并存且都合法', () => {
    const a = store.addUniversity({ name: '重名大学', enName: 'Dup University' }, CODE)
    const b = store.addUniversity({ name: '重名大学', enName: 'Dup University' }, CODE)

    expect(b.id).not.toBe(a.id)
    expect(cropperTarget.isSafeId(b.id)).toBe(true)

    const { ids } = cropperVisible()
    expect(ids).toContain(a.id)
    expect(ids).toContain(b.id)
  })

  it('新增的院校默认没有图片：nextPhotoSeq 从 1 起（不会覆盖既有背景）', () => {
    const created = store.addUniversity({ name: '无图大学', enName: 'No Image University' }, CODE)
    const next = store.readUniversityLibrary(CODE).universities.find((u) => u.id === created.id)
    expect(next).toBeDefined()

    // 无图院校没有任何 <id>-photo* 文件 → 裁切工具会算出 nextPhotoSeq = 1（首张，绝不覆盖）
    const imgDir = path.join(TMP, 'userData', 'uni-images')
    const hasPhoto = fs.existsSync(imgDir)
      ? fs.readdirSync(imgDir).some((f) => f.startsWith(`${created.id}-photo`))
      : false
    expect(hasPhoto).toBe(false)
    expect(cropperTarget.nextPhotoSeq(hasPhoto ? [{ num: 1, file: 'x.jpg' }] : [])).toBe(1)
  })

  it('★ 真实用户库未被本测试触碰', (ctx) => {
    const real = path.join(process.env.APPDATA ?? '', 'study-planner', 'data', `universities-${CODE}.json`)
    if (!fs.existsSync(real)) {
      // ★ 2026-12-12：原为 `return` 静默跳过 —— 在 CI（无本机用户库）上会伪装成
      //   「真实用户库检查已通过」，而实际上一次都没读。改成显式 skip，
      //   让 vitest 汇总里出现 skipped 计数，环境缺条件可被看见。
      ctx.skip()
      return
    }
    const raw = JSON.parse(fs.readFileSync(real, 'utf8')) as {
      universities: { name: string }[]
    }
    expect(raw.universities.some((u) => u.name.includes('跨工具测试大学'))).toBe(false)
    expect(raw.universities.some((u) => u.name.includes('契约大学'))).toBe(false)
    expect(raw.universities.some((u) => u.name.includes('重名大学'))).toBe(false)
  })
})