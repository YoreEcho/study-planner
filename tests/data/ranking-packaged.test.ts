/**
 * V4.19 · P0 收口证据：packaged 态榜单同步写盘走 userData 覆盖层。
 *
 * 与 tests/data/ranking-overlay.test.ts 的分工：
 *   - 那份注入 dataFilePath / writeFilePath，验证「读写分离」的单元语义；
 *   - 本份**不注入任何路径**，运行时把 electron-stub 的 app.isPackaged 翻成 true，
 *     模拟 asar 只读的 packaged 态，验证生产默认路径：
 *       读 = <appPath>/dist/discipline-rankings.json（种子）
 *       写 = <userData>/data/discipline-rankings.json（覆盖层）
 *     且种子零改动、读取链随后切到覆盖层。
 *
 * ★ 不联网：fetchImpl 完全由夹具提供。
 * ★ 不修改 tests/electron-stub.ts 源码（qa-test-isolation 对其有静态文本断言），
 *   只在运行时覆盖 app 对象属性，并在 afterEach 恢复。
 */
import { setTestRoot } from '../test-root'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { runRankingSync } from '../../electron/rankingSync'
import { getUserDataPath, resolveReadablePath } from '../../electron/store'
import { deriveChinaMainlandOrder, RANKING_ENDPOINTS } from '../../src/lib/rankingSync'

import { REPO_ROOT } from '../paths'
setTestRoot('v419-packaged')

const REPO = REPO_ROOT
const REAL_DATA = path.join(REPO, 'public', 'discipline-rankings.json')
const TEST_ROOT = process.env.STUDY_PLANNER_TEST_ROOT!
/** 模拟 packaged 态的种子位置：<app.asar 所在 appPath>/dist/ */
const SEED = path.join(TEST_ROOT, 'dist', 'discipline-rankings.json')
const OVERRIDE = path.join(TEST_ROOT, 'userData', 'data', 'discipline-rankings.json')
const FIXED_NOW = new Date('2026-10-20T12:00:00.000Z')

interface FixtureSchool {
  school: string
  gras: number | null
  bcmr: number | null
  bcsr: number | null
  tier: string
  by: string[]
}
interface FixtureDiscipline {
  code: string
  gras?: {
    chinaMainlandOrder?: Array<{
      order: number
      world: string
      school: string
      province: string | null
    }>
  }
  bcmr?: { list?: Array<{ rank: number; school: string; score: number | null; tier: string | null }> }
  bcsr?: { list?: Array<{ rank: number; school: string }> }
  selection?: { phase1?: { schools?: FixtureSchool[] } }
}
interface Fixture {
  disciplines: FixtureDiscipline[]
}

/** 可写的 app 替身：stub 导出的对象本身是可变对象，这里只做类型窄化 */
const mutableApp = app as unknown as {
  isPackaged: boolean
  getAppPath: () => string
}
const originalIsPackaged = mutableApp.isPackaged
const originalGetAppPath = mutableApp.getAppPath

function buildFixture(): Fixture {
  const raw = JSON.parse(fs.readFileSync(REAL_DATA, 'utf-8')) as Fixture
  for (const d of raw.disciplines) {
    const cmo = d.gras?.chinaMainlandOrder
    if (!Array.isArray(cmo) || cmo.length === 0) continue
    const derived = deriveChinaMainlandOrder(
      cmo.map((g) => ({
        world: g.world,
        school: g.school,
        region: '中国',
        province: g.province ?? null
      }))
    )
    cmo.forEach((g, i) => {
      g.order = derived[i]!.order
    })
    const orderBySchool = new Map(derived.map((x) => [x.school, x.order]))
    for (const s of d.selection?.phase1?.schools ?? []) {
      const o = orderBySchool.get(s.school)
      if (o != null) s.gras = o
    }
  }
  return raw
}

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', json: async () => body } as unknown as Response
}

function paramOf(url: string, key: string): string {
  return new URL(url).searchParams.get(key) ?? ''
}

function bodyForUrl(url: string, fixture: Fixture): unknown {
  if (url.includes('/bcmr/')) {
    const ep = RANKING_ENDPOINTS.find((e) => e.majorCode === paramOf(url, 'majorCode'))
    const list = fixture.disciplines.find((x) => x.code === ep?.code)?.bcmr?.list ?? []
    return {
      code: 0,
      msg: 'success',
      data: {
        rankings: list.map((r) => ({
          univCode: 'u',
          univNameCn: r.school,
          ranking: String(r.rank),
          grade: r.tier,
          score: r.score
        }))
      }
    }
  }
  if (url.includes('/bcsr/')) {
    const list =
      fixture.disciplines.find((x) => x.code === paramOf(url, 'subj_code'))?.bcsr?.list ?? []
    return {
      code: 0,
      msg: 'success',
      data: { rankings: list.map((r) => ({ univCode: 'u', univNameCn: r.school, ranking: r.rank })) }
    }
  }
  if (url.includes('/gras/')) {
    const ep = RANKING_ENDPOINTS.find((e) => e.grasSubjectCode === paramOf(url, 'subj_code'))
    const list = fixture.disciplines.find((x) => x.code === ep?.code)?.gras?.chinaMainlandOrder ?? []
    return {
      code: 0,
      msg: 'success',
      data: {
        rankings: list.map((r) => ({
          ranking: r.world,
          univCode: 'u',
          univNameCn: r.school,
          region: '中国',
          province: r.province ?? null
        }))
      }
    }
  }
  throw new Error(`测试假数据未覆盖的 URL：${url}`)
}

/** 给 0810 的 BCMR + BCSR 榜多塞一所院校 → 35 人上限下挤掉第 35 名，必然产生 diff */
function fetchWithExtraSchool(fixture: Fixture): (url: string) => Promise<Response> {
  return async (url: string) => {
    const isBcmr = url.includes('majorCode=080703')
    const isBcsr = url.includes('/bcsr/') && paramOf(url, 'subj_code') === '0810'
    if (!isBcmr && !isBcsr) return jsonResponse(bodyForUrl(url, fixture))
    const body = bodyForUrl(url, fixture) as { data: { rankings: unknown[] } }
    body.data.rankings.push({
      univCode: 'u',
      univNameCn: '测试新增大学',
      ranking: isBcsr ? 1 : '1',
      ...(isBcmr ? { grade: 'A', score: 60 } : {})
    })
    return jsonResponse(body)
  }
}

let fixture: Fixture

beforeEach(() => {
  // 运行时切换为 packaged 语义；不清空 stub 源码，避免撞上 qa-test-isolation 的静态断言。
  mutableApp.isPackaged = true
  mutableApp.getAppPath = () => TEST_ROOT

  fs.mkdirSync(path.dirname(SEED), { recursive: true })
  fs.mkdirSync(path.dirname(OVERRIDE), { recursive: true })
  fixture = buildFixture()
  fs.writeFileSync(SEED, JSON.stringify(fixture, null, 2), 'utf-8')
  for (const name of fs.readdirSync(path.dirname(OVERRIDE))) {
    if (name.startsWith('discipline-rankings.json')) {
      fs.rmSync(path.join(path.dirname(OVERRIDE), name), { force: true })
    }
  }
})

afterEach(() => {
  mutableApp.isPackaged = originalIsPackaged
  mutableApp.getAppPath = originalGetAppPath
})

describe('V4.19 · P0 收口：packaged 态默认路径写盘不碰 asar 种子', () => {
  it('★ 不注入路径：写进 userData 覆盖层，种子字节不变，读取链切到覆盖层', async () => {
    const seedBefore = fs.readFileSync(SEED)

    const result = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })

    expect(result.ok).toBe(true)
    expect(result.wrote).toBe(true)
    expect(result.blockedByDiff).toBe(false)
    expect(result.added).toBe(1)

    expect(getUserDataPath('discipline-rankings.json')).toBe(OVERRIDE)
    expect(fs.existsSync(OVERRIDE)).toBe(true)
    expect(fs.readFileSync(SEED).equals(seedBefore), 'asar 种子一字节都不能变').toBe(true)
    expect(resolveReadablePath('discipline-rankings.json')).toBe(OVERRIDE)

    const written = JSON.parse(fs.readFileSync(OVERRIDE, 'utf-8')) as Fixture
    const discipline = written.disciplines.find((d) => d.code === '0810')
    expect(discipline?.selection?.phase1?.schools?.some((s) => s.school === '测试新增大学')).toBe(true)
  })
})
