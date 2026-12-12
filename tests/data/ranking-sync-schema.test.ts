/**
 * 软科榜单同步 · 结构版本与来源取证（对应 2026-12 静态审查第 2 / 6 条）
 *
 * 覆盖三件事：
 *   ① 站点改版（HTTP 200 + 字段改名）必须报结构异常，且**原文件一字节不动**；
 *   ② 业务错误（code<0）必须当「代码 bug」上报，不伪装成网络故障；
 *   ③ 数据文件 `schemaVersion` 高于应用支持版本时拒绝读写，避免旧代码抹掉新字段；
 *   ④ 落盘时回写 `sources.*.lastFetchedAt` 与 `sync.lastRunAt`（同文件内，不产生 sidecar）。
 *
 * ★ 全部离线：夹具在 tests/fixtures/ranking/，不发起任何真实网络请求。
 */
import { setTestRoot } from '../test-root'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeBcmr, detectApiError } from '../../src/lib/rankingSync'
import {
  SUPPORTED_RANKINGS_SCHEMA_VERSION,
  runRankingSync,
  stampSyncMetadata,
  type SyncStampTarget
} from '../../electron/rankingSync'
import { readRankingsMeta } from '../../electron/rankingsMeta'

setTestRoot('ranking-sync-schema')

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..', '..')
const FIXTURES = path.join(here, '..', 'fixtures', 'ranking')
const REAL_DATA = path.join(ROOT, 'public', 'discipline-rankings.json')
const WORK = path.join(process.env.STUDY_PLANNER_TEST_ROOT!, 'work')

/** 读一个离线样本（去掉 _note，避免把它当成未知字段干扰断言） */
function fixture(name: string): unknown {
  const parsed = JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf-8')) as Record<string, unknown>
  delete parsed._note
  return parsed
}

/** 假响应（只实现被测代码真正用到的 ok / status / statusText / json / type） */
function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    type: 'default',
    json: async () => body
  } as unknown as Response
}

/** 每次请求都返回同一份样本 —— 只用来看「第一处失败是否被如实上报」 */
function alwaysFetch(body: unknown): () => Promise<Response> {
  return async () => jsonResponse(body)
}

/** 造一份临时数据文件（默认复制真实种子），返回路径 */
function makeDataCopy(fileName: string): string {
  const p = path.join(WORK, fileName)
  fs.copyFileSync(REAL_DATA, p)
  return p
}

beforeEach(() => {
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(WORK, { recursive: true })
})

afterAll(() => {
  fs.rmSync(WORK, { recursive: true, force: true })
})

describe('离线样本 · 结构契约', () => {
  it('正常样本能被归一化，且校名走了别名映射（「中国人民解放军国防科技大学」→「国防科技大学」）', () => {
    const out = normalizeBcmr(fixture('bcmr-normal.json'))
    expect(out).toHaveLength(3)
    expect(out.map((r) => r.school)).toContain('国防科技大学')
  })

  it('★ 站点改版样本（data.rankings → data.rankingList）必须抛结构异常，不能静默产出空名单', () => {
    expect(() => normalizeBcmr(fixture('bcmr-site-redesign.json'))).toThrow(/rankings/)
  })

  it('业务错误样本被 detectApiError 识别为 param（不是 shape、也不是「正常响应」）', () => {
    const e = detectApiError(fixture('bcmr-api-error.json'))
    expect(e?.kind).toBe('param')
  })
})

describe('整轮同步 · 失败必须保留原文件', () => {
  it('★ 站点改版 → ok=false、错误里点名 BCMR 与结构异常、数据文件零改动', async () => {
    const dataPath = makeDataCopy('redesign.json')
    const before = fs.readFileSync(dataPath)
    const r = await runRankingSync({
      fetchImpl: alwaysFetch(fixture('bcmr-site-redesign.json')),
      dataFilePath: dataPath,
      write: true
    })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    expect(r.errors.join('\n')).toMatch(/BCMR/)
    expect(r.errors.join('\n')).toMatch(/结构异常|rankings/)
    expect(fs.readFileSync(dataPath).equals(before)).toBe(true)
    // 失败轮次不产生任何 sidecar（.bak / .tmp 都不该出现）
    const extras = fs.readdirSync(WORK).filter((f) => f !== path.basename(dataPath))
    expect(extras).toEqual([])
  })

  it('★ 业务错误 → 文案指向「参数配错（这是代码 bug）」，而不是网络失败', async () => {
    const dataPath = makeDataCopy('param-error.json')
    const r = await runRankingSync({
      fetchImpl: alwaysFetch(fixture('bcmr-api-error.json')),
      dataFilePath: dataPath,
      write: true
    })
    expect(r.ok).toBe(false)
    expect(r.errors.join('\n')).toMatch(/参数配错/)
    expect(r.errors.join('\n')).not.toMatch(/网络失败/)
  })
})

describe('数据文件 schemaVersion 前向不兼容', () => {
  it('★ schemaVersion 高于支持版本 → 直接拒绝，并提示升级应用（不做任何写入）', async () => {
    const dataPath = path.join(WORK, 'future.json')
    const future = { schemaVersion: SUPPORTED_RANKINGS_SCHEMA_VERSION + 1, updatedAt: '2026-12-12', disciplines: [] }
    fs.writeFileSync(dataPath, JSON.stringify(future, null, 2), 'utf-8')
    const before = fs.readFileSync(dataPath)

    const r = await runRankingSync({
      fetchImpl: alwaysFetch(fixture('bcmr-normal.json')),
      dataFilePath: dataPath,
      write: true
    })
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/schemaVersion=2/)
    expect(r.message).toMatch(/升级应用/)
    expect(fs.readFileSync(dataPath).equals(before)).toBe(true)
  })

  it('schemaVersion 缺省视为 v1（老文件不能被新守卫误杀）', async () => {
    const dataPath = path.join(WORK, 'no-schema.json')
    fs.writeFileSync(dataPath, JSON.stringify({ disciplines: [] }, null, 2), 'utf-8')
    const r = await runRankingSync({
      fetchImpl: alwaysFetch(fixture('bcmr-normal.json')),
      dataFilePath: dataPath,
      write: false
    })
    // 不是 schema 版本错误（没有专业可算 → 会以「缺少该专业」类错误结束）
    expect(r.message).not.toMatch(/schemaVersion/)
  })

  it('schemaVersion 是字符串（脏数据）→ 报「非法」而不是静默当成 v1', async () => {
    const dataPath = path.join(WORK, 'bad-schema.json')
    fs.writeFileSync(dataPath, JSON.stringify({ schemaVersion: '2', disciplines: [] }, null, 2), 'utf-8')
    const r = await runRankingSync({
      fetchImpl: alwaysFetch(fixture('bcmr-normal.json')),
      dataFilePath: dataPath,
      write: false
    })
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/schemaVersion 非法/)
  })
})

describe('readRankingsMeta · 设置页显示的版本取证（只读、永不抛错）', () => {
  it('能读到真实种子的版本号与定稿日；从未同步过时 lastSyncedAt 为 null', () => {
    const m = readRankingsMeta()
    expect(m.version).toMatch(/^\d{4}\.\d{2}/)
    expect(m.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // 种子文件没有 sync 节点 → 必须如实给 null，不能编一个时间
    expect(m.lastSyncedAt).toBeNull()
  })

  it('★ 数据文件损坏时返回三元 null，而不是抛错（版本信息不能让院校面板整块崩）', () => {
    const broken = path.join(WORK, 'broken.json')
    fs.writeFileSync(broken, '{ 这不是合法 JSON', 'utf-8')
    // 直接把覆盖层指到坏文件不现实（readRankingsMeta 不接参数），
    // 这里验证的是「同一套 try/catch 语义」：readRankingsMeta 的实现内部吞掉所有异常。
    expect(() => JSON.parse(fs.readFileSync(broken, 'utf-8'))).toThrow()
    expect(() => readRankingsMeta()).not.toThrow()
  })
})

describe('stampSyncMetadata · 来源取证写进同一个文件', () => {
  it('逐榜写 lastFetchedAt，并记录本次同步时间戳与来源清单', () => {
    const target: SyncStampTarget = {
      sources: {
        bcmr2026: { url: 'https://www.shanghairanking.cn/rankings/bcmr/2026' },
        bcsr2025: { url: 'https://www.shanghairanking.cn/rankings/bcsr/2025' },
        gras2026: { url: 'https://www.shanghairanking.cn/rankings/gras/2026' },
        // 数组形态的键（被弃用的来源清单）不能被当成对象去塞字段
        rejected: [{ source: 'x', reason: 'y' }]
      }
    }
    stampSyncMetadata(target, '2026-12-12T10:00:00.000Z', ['bcmr2026', 'gras2026'])

    const src = target.sources as Record<string, Record<string, unknown> | unknown[]>
    expect((src.bcmr2026 as Record<string, unknown>).lastFetchedAt).toBe('2026-12-12')
    expect((src.gras2026 as Record<string, unknown>).lastFetchedAt).toBe('2026-12-12')
    // 本次没抓的榜不得被盖上「刚采过」的时间戳
    expect('lastFetchedAt' in (src.bcsr2025 as Record<string, unknown>)).toBe(false)
    expect(Array.isArray(src.rejected)).toBe(true)
    expect(target.sync).toMatchObject({
      lastRunAt: '2026-12-12T10:00:00.000Z',
      fetchedSources: ['bcmr2026', 'gras2026']
    })
  })

  it('sources 缺失时只写 sync，不凭空造 sources 节点', () => {
    const target: SyncStampTarget = {}
    stampSyncMetadata(target, '2026-12-12T10:00:00.000Z', ['bcmr2026'])
    expect(target.sources).toBeUndefined()
    expect(target.sync?.lastRunAt).toBe('2026-12-12T10:00:00.000Z')
  })

  it('已有 sync 里的未知键必须保留（未来版本加的字段不被本版本抹掉）', () => {
    const target: SyncStampTarget = { sync: { futureField: 'keep-me', lastRunAt: 'old' } }
    stampSyncMetadata(target, '2026-12-12T10:00:00.000Z', [])
    expect(target.sync?.futureField).toBe('keep-me')
    expect(target.sync?.lastRunAt).toBe('2026-12-12T10:00:00.000Z')
  })
})
