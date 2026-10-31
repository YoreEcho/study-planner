/**
 * QA · V4.32 · 院校库「数组字段」的运行时归一化（缺陷 C 的第二道防线）
 *
 * 背景（为什么数据层修了还不够）：
 *   `src/types.ts` 的契约是 `strengths: string[]` / `links: UniversityLink[]`，
 *   而消费点 `src/components/v3/UniversityHeroCard.tsx` 直接读
 *   `uni.strengths.length` / `uni.links.length`。
 *   值为 null 时渲染抛 `TypeError: Cannot read properties of null (reading 'length')`
 *   ⇒ **院校主卡片整块崩溃**（不是"内容变薄"）。
 *
 *   数据层（assemble 脚本写 `[]`）只能保证**本仓库生成**的种子是干净的；
 *   但用户可以走 `uni:replaceAll` 导入外来 JSON、手工编辑院校库，
 *   历史遗留的用户库里也可能有旧种子物化出来的 null。
 *   ⇒ 只要有一条脏数据进来，同样的崩溃就会复现。
 *   所以运行时层（`electron/store.ts` 的 `normalizeLibrary` → `normalizeUniversityArrayFields`）
 *   必须**独立地**兜住这一层。
 *
 * 本文件验证的就是这条运行时防线：脏数据**写进磁盘**后，**读出来**必须是数组。
 *
 * 隔离范式：`STUDY_PLANNER_TEST_ROOT` 必须在 `new StoreService()` **之前**设置
 * （StoreService 构造时会立刻 mkdir userData/data）—— 见 tests/test-root.ts。
 *
 * 为什么用一个不存在的专业码（如 'qa99xx'）：
 *   `readUniversityLibrary` 会先读用户库、再回落到种子；用不存在的专业码可以
 *   保证「没有种子可回落」，测到的就是**用户库路径**的归一化，不会被
 *   `migrateLibraryFromSeedIfNewer` 的种子覆盖迁移干扰。
 */
import { setTestRoot } from '../test-root'
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { University } from '../../src/types'
import { StoreService } from '../../electron/store'

setTestRoot('qa-v4-university-array-normalize')

const store = new StoreService()
/** 故意用不存在的专业码：保证没有种子可回落，只测用户库路径 */
const CODE = 'qa99xx'
const LIB = path.join(store.getDataDir(), `universities-${CODE}.json`)

/** 一条带脏字段（strengths / links 为 null）的院校条目 */
function dirtyEntry(id: string, name: string): Record<string, unknown> {
  return {
    id,
    name,
    enName: null,
    motto: null,
    location: '北京',
    inRotation: true,
    disciplineLevel: null,
    qsRank: null,
    qsRankBand: null,
    brand: null,
    colorSource: null,
    colorCalibrated: false,
    intro: 'QA 脏数据',
    // ★ 脏点：违反 src/types.ts 的 string[] / UniversityLink[] 契约
    strengths: null,
    links: null,
    ruanke: null
  }
}

function writeRawLibrary(universities: Array<Record<string, unknown>>): void {
  fs.mkdirSync(path.dirname(LIB), { recursive: true })
  fs.writeFileSync(
    LIB,
    JSON.stringify(
      {
        version: 'qa',
        updatedAt: '2026-11-01',
        rotation: { poolSize: universities.length, libraryOnly: 0, excluded: [], fallbackBrand: '#2e5aac' },
        universities
      },
      null,
      2
    ),
    'utf-8'
  )
}

beforeEach(() => {
  fs.rmSync(LIB, { force: true })
})

describe('QA-V4 · 数组字段运行时归一化（缺陷 C 防线二）', () => {
  it('磁盘上 strengths/links 为 null 时，读出来必须是空数组（不得是 null）', () => {
    writeRawLibrary([dirtyEntry('qa-dirty-1', '脏数据大学甲')])

    const list = store.readUniversities(CODE)

    expect(list).toHaveLength(1)
    const u = list[0] as University & { links?: unknown }
    expect(Array.isArray(u.strengths), 'strengths 必须被归一化成数组，否则 UniversityHeroCard 读 .length 会抛 TypeError').toBe(true)
    expect(u.strengths).toEqual([])
    expect(Array.isArray(u.links), 'links 必须被归一化成数组').toBe(true)
    expect(u.links).toEqual([])
  })

  it('多条脏数据全部被归一化，不得漏条', () => {
    writeRawLibrary([
      dirtyEntry('qa-dirty-1', '脏数据大学甲'),
      dirtyEntry('qa-dirty-2', '脏数据大学乙'),
      dirtyEntry('qa-dirty-3', '脏数据大学丙')
    ])

    const list = store.readUniversities(CODE)

    expect(list).toHaveLength(3)
    for (const u of list) {
      expect(Array.isArray(u.strengths)).toBe(true)
      expect(Array.isArray(u.links)).toBe(true)
    }
  })

  it('正常的数组字段不得被归一化破坏（内容原样保留）', () => {
    writeRawLibrary([
      {
        ...dirtyEntry('qa-good-1', '正常大学'),
        strengths: ['通信原理', '信号与系统'],
        links: [{ label: '官网', url: 'https://example.edu.cn' }]
      }
    ])

    const list = store.readUniversities(CODE)

    expect(list[0].strengths).toEqual(['通信原理', '信号与系统'])
    expect(list[0].links).toEqual([{ label: '官网', url: 'https://example.edu.cn' }])
  })

  it('缺字段（undefined）同样被归一化成空数组', () => {
    const raw = dirtyEntry('qa-missing-1', '缺字段大学')
    delete raw.strengths
    delete raw.links
    writeRawLibrary([raw])

    const list = store.readUniversities(CODE)

    expect(Array.isArray(list[0].strengths)).toBe(true)
    expect(Array.isArray(list[0].links)).toBe(true)
  })

  it('归一化只动 strengths / links，其它允许为 null 的字段不得被改写', () => {
    writeRawLibrary([dirtyEntry('qa-null-1', '其它字段为 null 的大学')])

    const u = store.readUniversities(CODE)[0] as University

    // enName / motto / location / brand 在类型契约里就是「可为 null」，
    // 归一化**不得**把它们改成空串或空数组（那是「缺失即省略显示」的语义）。
    expect(u.enName).toBe(null)
    expect(u.motto).toBe(null)
    expect(u.brand).toBe(null)
    expect(u.ruanke).toBe(null)
  })
})
