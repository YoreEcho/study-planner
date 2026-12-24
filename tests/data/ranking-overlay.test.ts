/**
 * V4.19：两步确认写入 + userData 覆盖层（主进程侧）
 *
 * 覆盖本轮修复的四个核心断言：
 *   ① confirmed=true 且名单有变动 → **允许落盘**（守卫放行），且 details 明细随结果返回；
 *   ② 种子文件**一个字节都没动** —— 写盘只发生在 userData 覆盖层；
 *   ③ 读取链：覆盖层优先 → 种子回退（resolveReadablePath）；
 *   ④ 缺省 confirmed=false → 旧行为逐字不变（blockedByDiff=true、wrote=false、不写盘）。
 *
 * ★ 全部不联网：走依赖注入（假 fetchImpl / 临时数据文件 / 注入时钟）。
 * ★ 与 tests/ranking-sync-main.test.ts 的分工：那份测「旧纪律」（守卫、备份、原子性、
 *   超时、重定向）；本份测「新通道」（确认放行 + 读写分离）。
 */
import { setTestRoot } from '../test-root'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { deriveChinaMainlandOrder, RANKING_ENDPOINTS } from '../../src/lib/rankingSync'
import { runRankingSync } from '../../electron/rankingSync'
import { getUserDataPath, resolveReadablePath } from '../../electron/store'

import { REPO_ROOT } from '../paths'
// 独占隔离根（qa-test-isolation 断言各测试文件的 STUDY_PLANNER_TEST_ROOT 互不重复）
setTestRoot('v419-overlay')

const ROOT = REPO_ROOT
const REAL_DATA = path.join(ROOT, 'public', 'discipline-rankings.json')

const WORK = path.join(process.env.STUDY_PLANNER_TEST_ROOT!, 'work')
/** 「种子」副本：本测试的读取来源，全程必须保持零改动 */
const SEED = path.join(WORK, 'seed', 'discipline-rankings.json')
/** 「覆盖层」副本：写盘目标 */
const OVERRIDE = path.join(WORK, 'override', 'discipline-rankings.json')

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
  majorName?: string
  updatedAt?: string
  gras?: { chinaMainlandOrder?: Array<{ order: number; world: string; school: string; province: string | null }> }
  bcmr?: { list?: Array<{ rank: number; school: string; score: number | null; tier: string | null }> }
  bcsr?: { list?: Array<{ rank: number; school: string }> }
  selection?: { phase1Cutoff?: number; phase1?: { schools?: FixtureSchool[] } }
}
interface Fixture {
  updatedAt?: string
  program101?: unknown
  disciplines: FixtureDiscipline[]
}

/**
 * 以仓库真实数据文件为基准造一份**自洽**的夹具。
 * 必须重编号 gras 内地序：文件里是旧口径的「序 = 世界名次」，
 * 而 deriveChinaMainlandOrder 的 mainland 口径会算出连续的 1..N。
 * 直接用原文件会被「重算结果与本地不一致」这道守卫挡下（那是**正确行为**，另有用例覆盖）。
 */
function buildFixture(): Fixture {
  const raw = JSON.parse(fs.readFileSync(REAL_DATA, 'utf-8')) as Fixture
  for (const d of raw.disciplines) {
    const cmo = d.gras?.chinaMainlandOrder
    if (!Array.isArray(cmo) || cmo.length === 0) continue
    const derived = deriveChinaMainlandOrder(
      cmo.map((g) => ({ world: g.world, school: g.school, region: '中国', province: g.province ?? null }))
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

/** 按 URL 路由到对应专业的假榜单数据（结构与软科真实响应一致） */
function bodyForUrl(url: string, fixture: Fixture): unknown {
  if (url.includes('/bcmr/')) {
    const ep = RANKING_ENDPOINTS.find((e) => e.majorCode === paramOf(url, 'majorCode'))
    const d = fixture.disciplines.find((x) => x.code === ep?.code)
    const list = d?.bcmr?.list ?? []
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
    const d = fixture.disciplines.find((x) => x.code === paramOf(url, 'subj_code'))
    const list = d?.bcsr?.list ?? []
    return {
      code: 0,
      msg: 'success',
      data: { rankings: list.map((r) => ({ univCode: 'u', univNameCn: r.school, ranking: r.rank })) }
    }
  }
  if (url.includes('/gras/')) {
    const ep = RANKING_ENDPOINTS.find((e) => e.grasSubjectCode === paramOf(url, 'subj_code'))
    const d = fixture.disciplines.find((x) => x.code === ep?.code)
    const list = d?.gras?.chinaMainlandOrder ?? []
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

/**
 * 造一个「名单多一所」的假榜单：给 0810 的 BCMR + BCSR 榜追加一所榜外院校。
 * 35 人上限 + 软科优先口径下，新校必须同时进 BCSR 才能挤进前 35（并挤掉原第 35 名）→
 * 重算结果与本地数据必然有差异，触发第一道守卫。
 */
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
  // ★ 刻意**不**用 rmSync 递归清目录：一次递归删除 = 一次 rmSync 调用，
  //   而本机沙箱对单轮 rmSync 调用数有上限（超过即报 SAFE_DELETE_BULK_CONFIRM_REQUIRED，
  //   会把同批次其它测试文件一起带崩）。这里改成「逐个文件覆盖写 + 删单个文件」，
  //   既保证用例间隔离，又把删除调用压到最低。
  fs.mkdirSync(path.dirname(SEED), { recursive: true })
  fs.mkdirSync(path.dirname(OVERRIDE), { recursive: true })
  // 种子：直接覆盖写（等价于「清空重写」）
  fixture = buildFixture()
  fs.writeFileSync(SEED, JSON.stringify(fixture, null, 2), 'utf-8')
  // 覆盖层：删掉上轮遗留的具体文件（只删本测试会写的那几个名字，不用递归）
  for (const name of fs.readdirSync(path.dirname(OVERRIDE))) {
    if (name.startsWith('discipline-rankings.json')) {
      fs.rmSync(path.join(path.dirname(OVERRIDE), name), { force: true })
    }
  }
  // userData 覆盖层目录：同样只删具体文件
  const userDataDir = path.dirname(getUserDataPath('discipline-rankings.json'))
  if (fs.existsSync(userDataDir)) {
    for (const name of fs.readdirSync(userDataDir)) {
      if (name.startsWith('discipline-rankings.json')) {
        fs.rmSync(path.join(userDataDir, name), { force: true })
      }
    }
  }
})

afterEach(() => {
  /* 每个用例自己清理，无需额外动作 */
})

/* ─────────────────── ① confirmed=true 放行守卫 ─────────────────── */

describe('V4.19 · 两步确认：confirmed=true 时守卫放行，允许落盘', () => {
  it('★ 名单有变动 + confirmed=true → wrote=true，名单变动被写进目标文件', async () => {
    const r = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(true)
    expect(r.blockedByDiff).toBe(false)
    expect(r.added).toBe(1)
    expect(r.removed).toBe(1) // 35 人上限：挤掉原第 35 名
    expect(r.tierChanged).toBe(0)
    expect(r.message).toContain('人工确认')
    // 落盘目标存在且确实含那所新增院校
    expect(fs.existsSync(OVERRIDE)).toBe(true)
    const written = JSON.parse(fs.readFileSync(OVERRIDE, 'utf-8')) as Fixture
    const d = written.disciplines.find((x) => x.code === '0810')
    expect(d?.selection?.phase1?.schools?.some((s) => s.school === '测试新增大学')).toBe(true)
  })

  it('★ details 明细随结果返回（UI 靠它展示核对清单）', async () => {
    const r = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(Array.isArray(r.details)).toBe(true)
    expect(r.details.length).toBeGreaterThan(0)
    const hit = r.details.find((d) => d.added.includes('测试新增大学'))
    expect(hit).toBeTruthy()
    expect(hit!.code).toBe('0810')
    expect(typeof hit!.name).toBe('string')
  })

  it('★ 名次列不一致（名单零变动）+ confirmed=true → 也放行（用户已核对过）', async () => {
    // 只对调 GRAS 前两名的世界名次：校名集合/档位不变（diff 三项为 0），
    // 但重算结果与本地数据不一致 → 触发第二道守卫。confirmed=true 时同样放行。
    const r = await runRankingSync({
      fetchImpl: async (url: string) => {
        if (!url.includes('subj_code=AS0206')) return jsonResponse(bodyForUrl(url, fixture))
        const body = bodyForUrl(url, fixture) as { data: { rankings: Array<{ ranking: string }> } }
        const top = body.data.rankings[0]!.ranking
        body.data.rankings[0]!.ranking = body.data.rankings[1]!.ranking
        body.data.rankings[1]!.ranking = top
        return jsonResponse(body)
      },
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(true)
    expect(r.blockedByDiff).toBe(false)
  })
})

/* ─────────────────── ② 种子只读：写只落覆盖层 ─────────────────── */

describe('V4.19 · 种子只读：写盘只发生在覆盖层，种子一字节不动', () => {
  it('★ 确认写入后，种子文件字节完全不变（覆盖层被另写了一份）', async () => {
    const before = fs.readFileSync(SEED)
    await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(fs.readFileSync(SEED).equals(before)).toBe(true)
    expect(fs.existsSync(OVERRIDE)).toBe(true)
    expect(fs.readFileSync(OVERRIDE).equals(before)).toBe(false)
  })

  it('★ 种子目录下不产生任何 .bak / .tmp 副产物', async () => {
    await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(fs.readdirSync(path.dirname(SEED))).toEqual(['discipline-rankings.json'])
  })

  it('★ 覆盖层目录不存在时自动创建（userData/data 首次落盘）', async () => {
    // 用一个**本用例专属且每次运行都不同**的目标路径，其父目录保证不存在。
    // （不能用固定目录：上一轮跑完目录已被建出来，断言会假失败。）
    const fresh = path.join(WORK, `fresh-${Date.now()}-${Math.random().toString(36).slice(2)}`, 'discipline-rankings.json')
    expect(fs.existsSync(path.dirname(fresh))).toBe(false)
    const r = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: fresh,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(r.wrote).toBe(true)
    expect(fs.existsSync(fresh)).toBe(true)
  })

  it('★ 覆盖层已存在时才备份（首次落盘不造 .bak）', async () => {
    // 第一次：目标不存在 → 无备份
    await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(fs.readdirSync(path.dirname(OVERRIDE)).filter((f) => f.includes('.bak-'))).toEqual([])
    // 第二次：目标已存在 → 生成备份
    await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(fs.readdirSync(path.dirname(OVERRIDE)).filter((f) => f.includes('.bak-')).length).toBe(1)
  })
})

/* ─────────────────── ③ 读取链：覆盖层优先 → 种子回退 ─────────────────── */

describe('V4.19 · 读取链：userData 覆盖层优先，缺省回退种子', () => {
  it('★ 覆盖层不存在 → 回退到种子', () => {
    // 本测试的 userData 根是隔离目录，里面本来就没有覆盖层文件
    expect(fs.existsSync(getUserDataPath('discipline-rankings.json'))).toBe(false)
    const resolved = resolveReadablePath('discipline-rankings.json')
    expect(fs.existsSync(resolved)).toBe(true)
  })

  it('★ 覆盖层存在 → 读取链命中覆盖层（不是种子）', () => {
    const p = getUserDataPath('discipline-rankings.json')
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, JSON.stringify({ marker: 'override' }), 'utf-8')
    expect(resolveReadablePath('discipline-rankings.json')).toBe(p)
    expect(JSON.parse(fs.readFileSync(resolveReadablePath('discipline-rankings.json'), 'utf-8')).marker).toBe('override')
  })

  it('★ getUserDataPath 落在 userData/data 下（与 StoreService.dir 同址）', () => {
    const p = getUserDataPath('discipline-rankings.json')
    expect(p.startsWith(path.join(process.env.STUDY_PLANNER_TEST_ROOT!, 'userData', 'data'))).toBe(true)
  })
})

/* ─────────────────── ④ 缺省 confirmed=false：旧行为逐字不变 ─────────────────── */

describe('V4.19 · 缺省 confirmed=false：旧守卫行为零变化', () => {
  it('★ 名单有变动 + 未确认 → blockedByDiff、wrote=false、磁盘零改动', async () => {
    const before = fs.readFileSync(SEED)
    const r = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(false)
    expect(r.blockedByDiff).toBe(true)
    expect(r.message).toContain('名单变动')
    expect(fs.readFileSync(SEED).equals(before)).toBe(true)
    expect(fs.existsSync(OVERRIDE)).toBe(false)
  })

  it('★ 明确传 confirmed=false 与完全不传，行为完全一致', async () => {
    const base = {
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      now: () => FIXED_NOW
    }
    const omitted = await runRankingSync(base)
    const explicit = await runRankingSync({ ...base, confirmed: false })
    expect(explicit.blockedByDiff).toBe(omitted.blockedByDiff)
    expect(explicit.wrote).toBe(omitted.wrote)
    expect(explicit.added).toBe(omitted.added)
    expect(explicit.message).toBe(omitted.message)
  })

  it('★ confirmed=true 但 write=false（dry-run）→ 依然不写盘', async () => {
    const r = await runRankingSync({
      fetchImpl: fetchWithExtraSchool(fixture),
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: false,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(r.wrote).toBe(false)
    expect(r.blockedByDiff).toBe(false)
    expect(r.message).toContain('dry-run')
    expect(fs.existsSync(OVERRIDE)).toBe(false)
  })

  it('★ 抓取失败时即使 confirmed=true 也不写盘（失败轮次不产出半份数据）', async () => {
    const r = await runRankingSync({
      fetchImpl: async () => {
        throw new Error('模拟网络中断')
      },
      dataFilePath: SEED,
      writeFilePath: OVERRIDE,
      write: true,
      confirmed: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    expect(fs.existsSync(OVERRIDE)).toBe(false)
  })
})
