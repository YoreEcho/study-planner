/**
 * 软科三榜年度同步 · 主进程侧测试（electron/rankingSync.ts + electron/ipc.ts 接线）
 *
 * ★ **不联网**：全部走依赖注入（假 fetchImpl / 临时数据文件副本 / 注入时钟与落盘实现）。
 *   唯一触及真实网络的一次是「handle() 调用链路」用例 —— 它故意用**默认** fetchImpl，
 *   而测试环境里 electron 被别名到 tests/electron-stub.ts，其 net.fetch 直接拒绝
 *   （'offline（测试环境不联网）'），因此那条用例验证的正是「网络失败 → 静默降级」
 *   这条真实路径，且 dry-run 语义保证不会碰任何磁盘文件。
 *
 * 覆盖（对应交付要求第 8 条）：
 *   ① URL 白名单拒绝非白名单域名 / 非 https / 子域混淆；
 *   ② 网络失败时保留原文件不动（含默认 net.fetch 通路）；
 *   ③ detectApiError 识别的参数错误（HTTP 200 + code=-1）作为**可读错误**上报，
 *      不被当成网络故障静默降级；
 *   ④ 写盘原子性：writeFileSync / renameSync 失败都不产生半文件、原文件不动；
 *   ⑤ 备份文件生成（先备份后写）；
 *   ⑥ handle() 包装器的调用链路（registerIpcHandlers → ranking:sync / ranking:status）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ipcMain } from 'electron'
import {
  RANKING_ENDPOINTS,
  deriveChinaMainlandOrder,
  isAllowedRankingUrl
} from '../src/lib/rankingSync'
import {
  assertAllowedRankingUrl,
  getRankingSyncStatus,
  isRankingSyncRunning,
  runRankingSync
} from '../electron/rankingSync'
import { registerIpcHandlers, type IpcDeps } from '../electron/ipc'
import type { StoreService } from '../electron/store'
import type { RankingSyncResult } from '../src/types'

// 独占隔离根（qa-test-isolation 断言各测试文件的 STUDY_PLANNER_TEST_ROOT 互不重复）
process.env.STUDY_PLANNER_TEST_ROOT = '/tmp/study-planner-test-ranking-sync-main'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
/** 仓库里的真实数据文件（只读基准；本测试绝不写它） */
const REAL_DATA = path.join(ROOT, 'public', 'discipline-rankings.json')
const WORK = path.join(process.env.STUDY_PLANNER_TEST_ROOT!, 'work')
const DATA = path.join(WORK, 'discipline-rankings.json')
/** 注入时钟：固定时间戳，备份名 / updatedAt 因而可预期 */
const FIXED_NOW = new Date('2026-10-19T12:00:00.000Z')
const FIXED_STAMP = '2026-10-19T12-00-00-000Z'

/* ────────────────────────────── 夹具 ────────────────────────────── */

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
 * 以仓库真实数据文件为基准造一份**自洽**的临时夹具。
 *
 * 为什么必须重编号：数据文件里 0810 的 gras 内地序是旧口径留下的「序 = 世界名次」
 *（1,2,3,4,6,7,10,…），而 deriveChinaMainlandOrder 的 mainland 口径会算出 1..15。
 * 直接用原文件，零差异写盘会被「重算结果与本地不一致」这道守卫挡下（那是**正确行为**，
 * 单独有用例覆盖）。这里把内地序按 mainland 口径重编号、并同步 phase1.schools 的 gras 列，
 * 得到一份口径自洽的文件，用来验证写盘链路本身。
 */
function buildFixture(): Fixture {
  const raw = JSON.parse(fs.readFileSync(REAL_DATA, 'utf-8')) as Fixture
  for (const d of raw.disciplines) {
    const cmo = d.gras?.chinaMainlandOrder
    if (!Array.isArray(cmo) || cmo.length === 0) continue
    const derived = deriveChinaMainlandOrder(
      cmo.map((g) => ({ world: g.world, school: g.school, region: '中国', province: g.province ?? null }))
    )
    // derived 与输入等长同序（全部 region=中国，且 applySchoolAlias 对文件里的简称是恒等映射）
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

/** 假响应（只实现 runRankingSync 真正用到的 ok / status / statusText / json） */
function jsonResponse(body: unknown, init?: { ok?: boolean; status?: number }): Response {
  return {
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    statusText: 'OK',
    json: async () => body
  } as unknown as Response
}

function paramOf(url: string, key: string): string {
  return new URL(url).searchParams.get(key) ?? ''
}

/** 按 URL 路由到对应专业的假榜单数据（数据结构与软科真实响应一致） */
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

/** 记录调用 URL 的假 fetch */
function recordingFetch(fixture: Fixture, overrides?: (url: string) => unknown): {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>
  calls: string[]
} {
  const calls: string[] = []
  return {
    calls,
    fetchImpl: async (url: string) => {
      calls.push(url)
      const override = overrides?.(url)
      return jsonResponse(override !== undefined ? override : bodyForUrl(url, fixture))
    }
  }
}

/** 工作目录里除数据文件之外的产物（.bak-* / .tmp-*） */
function sidecars(): string[] {
  return fs.readdirSync(WORK).filter((f) => f !== 'discipline-rankings.json')
}

let fixture: Fixture

beforeEach(() => {
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(WORK, { recursive: true })
  fixture = buildFixture()
  fs.writeFileSync(DATA, JSON.stringify(fixture, null, 2), 'utf-8')
})

afterEach(() => {
  vi.restoreAllMocks()
})

/* ────────────────────────────── 一、URL 白名单 ────────────────────────────── */

describe('rankingSync · URL 白名单（非白名单域名 / 非 https 一律拒绝）', () => {
  const realBcmr = RANKING_ENDPOINTS[0]!.bcmrUrl.replace('{year}', '2026')

  it('http（非 https）拒绝', () => {
    expect(() => assertAllowedRankingUrl(realBcmr.replace('https://', 'http://'))).toThrow(/白名单/)
  })

  it('非白名单域名拒绝（含把白名单域名放在路径里的混淆写法）', () => {
    expect(() => assertAllowedRankingUrl('https://evil.com/www.shanghairanking.cn')).toThrow(/白名单/)
    expect(() => assertAllowedRankingUrl('https://evil.com/?x=www.shanghairanking.cn')).toThrow(/白名单/)
  })

  it('前缀混淆域名拒绝（attacker-shanghairanking.cn 这类 endsWith 陷阱）', () => {
    expect(() => assertAllowedRankingUrl('https://attacker-shanghairanking.cn/api/pub/v1/bcmr/rank')).toThrow(
      /白名单/
    )
  })

  it('子域不放行（只放行 www 这一个主机名）', () => {
    expect(() => assertAllowedRankingUrl('https://sub.www.shanghairanking.cn/api/pub/v1/bcmr/rank')).toThrow(
      /白名单/
    )
    expect(() => assertAllowedRankingUrl('https://shanghairanking.cn/api/pub/v1/bcmr/rank')).toThrow(/白名单/)
  })

  it('白名单内的真实端点放行', () => {
    expect(() => assertAllowedRankingUrl(realBcmr)).not.toThrow()
    expect(isAllowedRankingUrl(realBcmr)).toBe(true)
  })

  it('集成：一次完整同步只请求白名单内的 10 个 URL', async () => {
    const { fetchImpl, calls } = recordingFetch(fixture)
    const r = await runRankingSync({ fetchImpl, dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r.ok).toBe(true)
    // 4 专业 ×（BCMR + BCSR）+ 2 个有 GRAS 端点的专业 = 10
    expect(calls).toHaveLength(10)
    for (const url of calls) {
      expect(isAllowedRankingUrl(url), `不该请求非白名单 URL：${url}`).toBe(true)
    }
  })
})

/* ────────────────────────────── 二、失败降级 ────────────────────────────── */

describe('rankingSync · 失败静默降级（保留原文件不动）', () => {
  it('网络失败（默认 net.fetch，测试环境桩拒绝）→ ok=false + 可读错误 + 文件零改动', async () => {
    const before = fs.readFileSync(DATA)
    // 故意不传 fetchImpl：走默认的 electron net.fetch（测试别名 = 拒绝的桩）
    const r = await runRankingSync({ dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    expect(r.added).toBe(0)
    // 4 BCMR + 4 BCSR + 2 GRAS = 10 个请求全部失败
    expect(r.errors).toHaveLength(10)
    expect(r.errors.every((e) => e.includes('网络失败'))).toBe(true)
    expect(r.message).toContain('数据文件未改动')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
  })

  it('网络失败（write=true 也一样不写盘）', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
  })

  it('HTTP 500 → 归类为网络失败，可读', async () => {
    const r = await runRankingSync({
      fetchImpl: async () => jsonResponse('', { ok: false, status: 500 }),
      dataFilePath: DATA,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(false)
    expect(r.errors.some((e) => e.includes('HTTP 500'))).toBe(true)
  })

  it('单请求超时 → 可读错误，不挂死', async () => {
    const r = await runRankingSync({
      fetchImpl: () => new Promise<Response>(() => {}),
      dataFilePath: DATA,
      timeoutMs: 30,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(false)
    expect(r.errors).toHaveLength(10)
    expect(r.errors.every((e) => e.includes('请求超时'))).toBe(true)
    expect(sidecars()).toEqual([])
  })

  it('detectApiError 参数配错（HTTP 200 + code=-1）→ 可读错误，**不**静默降级成网络故障', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({
      fetchImpl: async (url: string) =>
        url.includes('/bcsr/')
          ? jsonResponse({ code: -1, msg: '无效的版本号：0' })
          : jsonResponse(bodyForUrl(url, fixture)),
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    // 4 个专业的 BCSR 全部报参数配错，且文案里点名这是代码 bug
    expect(r.errors).toHaveLength(4)
    expect(r.errors.every((e) => e.includes('参数配错'))).toBe(true)
    expect(r.errors[0]).toContain('无效的版本号：0')
    expect(r.errors.some((e) => e.includes('网络失败'))).toBe(false)
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
  })

  it('数据文件损坏 / 结构异常 → 可读错误，不碰磁盘', async () => {
    fs.writeFileSync(DATA, '{ 这不是合法 JSON', 'utf-8')
    const r1 = await runRankingSync({ dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r1.ok).toBe(false)
    expect(r1.message).toContain('读取失败')

    fs.writeFileSync(DATA, JSON.stringify({ hello: 'world' }), 'utf-8')
    const r2 = await runRankingSync({ dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r2.ok).toBe(false)
    expect(r2.message).toContain('结构异常')
    expect(sidecars()).toEqual([])
  })

  it('数据文件缺失 → 可读错误', async () => {
    fs.rmSync(DATA)
    const r = await runRankingSync({ dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('读取失败')
  })
})

/* ────────────────────────────── 三、dry-run 与 diff ────────────────────────────── */

describe('rankingSync · dry-run 与名单 diff', () => {
  it('零差异 dry-run：不写盘、不动磁盘、状态可查', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({ fetchImpl: recordingFetch(fixture).fetchImpl, dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(false)
    expect(r.blockedByDiff).toBe(false)
    expect(r.added).toBe(0)
    expect(r.removed).toBe(0)
    expect(r.tierChanged).toBe(0)
    expect(r.message).toContain('零差异')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
    // ranking:status 的数据源：last 已记录、running 已释放
    const st = getRankingSyncStatus()
    expect(st.running).toBe(false)
    expect(st.last).toBe(r)
  })

  it('名单有变动 → blockedByDiff，拒绝写入（第 1 期既定守卫）', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({
      fetchImpl: async (url: string) => {
        if (!url.includes('majorCode=080703')) return jsonResponse(bodyForUrl(url, fixture))
        const body = bodyForUrl(url, fixture) as { data: { rankings: unknown[] } }
        // 追加一所榜外院校（rank=1  duplicate 名次在软科是合法并列）→ 名单多一所
        body.data.rankings.push({ univCode: 'u', univNameCn: '测试新增大学', ranking: '1', grade: 'A', score: 60 })
        return jsonResponse(body)
      },
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(false)
    expect(r.blockedByDiff).toBe(true)
    expect(r.added).toBe(1)
    expect(r.removed).toBe(0)
    expect(r.tierChanged).toBe(0)
    expect(r.message).toContain('名单变动')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
  })

  it('名次列与本地不一致（名单零变动）→ 同样拒绝写入，防止 gras 列被静默改写', async () => {
    const before = fs.readFileSync(DATA)
    // 只把 0810 GRAS 前两名的世界名次对调（东南大学 ↔ 电子科技大学，两所都在 phase1 名单里）：
    // 校名集合、档位、by 全不变 → diff 仍为 0；但内地序按世界名次的**相对大小**派生
    // （rankingSync.ts: order = 1 + 世界名次更优者计数），对调后两所的 gras 列互换
    // → 重算结果与本地数据不一致，必须被第二道写盘守卫挡下。
    // ⚠️ 不能简单地「统一缩放名次」（如全部 ×2）：缩放不改变相对大小，派生结果毫无变化，
    //    这道守卫根本不会触发（本用例第一版就栽在这里）。
    const r = await runRankingSync({
      fetchImpl: async (url: string) => {
        if (!url.includes('subj_code=AS0206')) return jsonResponse(bodyForUrl(url, fixture))
        const body = bodyForUrl(url, fixture) as { data: { rankings: Array<{ ranking: string }> } }
        const top = body.data.rankings[0]!.ranking
        body.data.rankings[0]!.ranking = body.data.rankings[1]!.ranking
        body.data.rankings[1]!.ranking = top
        return jsonResponse(body)
      },
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(false)
    expect(r.blockedByDiff).toBe(true)
    // diff 三项在本路径必为数字（number | null 里的 null 只出现在「还没算 diff」的快速失败结果）
    expect(r.added! + r.removed! + r.tierChanged!).toBe(0)
    expect(r.message).toContain('0810')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars()).toEqual([])
  })
})

/* ────────────────────────────── 四、写盘：备份 / 原子性 ────────────────────────────── */

describe('rankingSync · 写盘纪律（先备份 + 原子替换）', () => {
  it('零差异 + write → 生成备份、原子替换、只 bump 日期不改名单', async () => {
    const before = fs.readFileSync(DATA)
    const beforeJson = JSON.parse(before.toString('utf-8')) as Fixture
    const r = await runRankingSync({
      fetchImpl: recordingFetch(fixture).fetchImpl,
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW
    })
    expect(r.ok).toBe(true)
    expect(r.wrote).toBe(true)
    expect(r.blockedByDiff).toBe(false)

    // 备份：恰好一个 .bak-<时间戳>，内容 = 写前原文件
    const files = sidecars()
    expect(files).toEqual([`discipline-rankings.json.bak-${FIXED_STAMP}`])
    expect(fs.readFileSync(path.join(WORK, files[0]!)).equals(before)).toBe(true)

    // 落盘：日期 bump，名单逐字节不变（没有静默改名次列 / 换顺序）
    const after = JSON.parse(fs.readFileSync(DATA, 'utf-8')) as Fixture
    expect(after.updatedAt).toBe('2026-10-19')
    for (const d of after.disciplines) {
      const old = beforeJson.disciplines.find((x) => x.code === d.code)!
      expect(d.updatedAt, `${d.code} updatedAt 应 bump`).toBe('2026-10-19')
      expect(d.selection?.phase1?.schools, `${d.code} 名单不应被改动`).toEqual(old.selection?.phase1?.schools)
    }
    // 不留临时文件
    expect(sidecars().filter((f) => f.includes('.tmp-'))).toEqual([])
  })

  it('写临时文件失败 → 不产生半文件，原文件一个字节都没动', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({
      fetchImpl: recordingFetch(fixture).fetchImpl,
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW,
      io: {
        writeFileSync: () => {
          throw new Error('ENOSPC: no space left on device')
        }
      }
    })
    expect(r.ok).toBe(false)
    expect(r.wrote).toBe(false)
    expect(r.message).toContain('写盘失败')
    expect(r.message).toContain('数据文件未改动')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    // 备份发生在写之前（所以 .bak 存在），但绝不留 .tmp 半文件
    expect(sidecars().filter((f) => f.includes('.tmp-'))).toEqual([])
    expect(sidecars().some((f) => f.startsWith('discipline-rankings.json.bak-'))).toBe(true)
  })

  it('rename 失败 → 临时文件被清理，原文件保持完整（原子替换未执行）', async () => {
    const before = fs.readFileSync(DATA)
    const r = await runRankingSync({
      fetchImpl: recordingFetch(fixture).fetchImpl,
      dataFilePath: DATA,
      write: true,
      now: () => FIXED_NOW,
      io: {
        renameSync: () => {
          throw new Error('EBUSY: resource busy or locked')
        }
      }
    })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('写盘失败')
    expect(fs.readFileSync(DATA).equals(before)).toBe(true)
    expect(sidecars().filter((f) => f.includes('.tmp-'))).toEqual([])
  })
})

/* ────────────────────────────── 五、互斥与状态 ────────────────────────────── */

describe('rankingSync · 互斥与状态查询', () => {
  it('同步进行中再次触发 → 立即返回可读失败，不叠加', async () => {
    // ★ 必须是一道**共享闸门**（同一个 Promise），不能是「每次调用返回新 Promise 并覆写 release」：
    //    runRankingSyncInner 是串行 await 10 个请求的，覆写式 release 只能放行最后一个，
    //    前 9 个永久挂起 → await p1 超时 → finally 不执行 → rankingSyncRunning 泄漏，
    //    同一文件里后续用例全被「正在进行中」污染（本用例第一版就栽在这里）。
    let openGate: () => void = () => {}
    const gate = new Promise<Response>((resolve) => {
      openGate = () => resolve(jsonResponse({ code: 0, msg: 'success', data: { rankings: [] } }))
    })
    const slow = vi.fn(() => gate)
    const p1 = runRankingSync({ fetchImpl: slow, dataFilePath: DATA, now: () => FIXED_NOW })
    // runRankingSync 在第一个 await 之前就同步置了 running，且第一个请求已挂起在闸门上
    expect(isRankingSyncRunning()).toBe(true)
    expect(getRankingSyncStatus().running).toBe(true)

    // 互斥：第二次触发不等网络，立即返回可读失败
    const r2 = await runRankingSync({ dataFilePath: DATA, now: () => FIXED_NOW })
    expect(r2.ok).toBe(false)
    expect(r2.message).toContain('正在进行')

    openGate()
    await p1
    expect(isRankingSyncRunning()).toBe(false)
  })
})

/* ────────────────────────────── 六、handle() 包装器调用链路 ────────────────────────────── */

describe('ipc · handle() 包装器调用链路（registerIpcHandlers 真跑）', () => {
  it('ranking:sync 经真 handler 跑通：网络失败降级为可读结果，且不碰任何数据文件', async () => {
    const handleSpy = vi.spyOn(ipcMain, 'handle')
    registerIpcHandlers(makeIpcDeps())

    const syncCall = handleSpy.mock.calls.find((c) => c[0] === 'ranking:sync')
    expect(syncCall, 'ipc.ts 应注册 ranking:sync').toBeTruthy()
    const syncHandler = syncCall![1] as (event: unknown, ...args: unknown[]) => Promise<RankingSyncResult>

    const statusCall = handleSpy.mock.calls.find((c) => c[0] === 'ranking:status')
    expect(statusCall, 'ipc.ts 应注册 ranking:status').toBeTruthy()
    // ★ handle() 包装器本身是 async（ipc.ts:260），所以拿到的 listener 一律返回 Promise
    //   （真实 IPC 的 invoke 语义也是如此）
    const statusHandler = statusCall![1] as (event: unknown, ...args: unknown[]) => Promise<{
      running: boolean
      last: RankingSyncResult | null
    }>

    // 仓库真实数据文件：本次调用是 dry-run（不传 write），必须一个字节都不动
    const realBefore = fs.readFileSync(REAL_DATA)

    // 不带参数调用（渲染层 rankingSync(true) 之外的空参形态）；默认 fetchImpl = 测试桩（拒绝）
    const result = await syncHandler({}, {})
    expect(result.ok).toBe(false)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.errors[0]).toContain('网络失败')
    expect(result.wrote).toBe(false)
    expect(fs.readFileSync(REAL_DATA).equals(realBefore)).toBe(true)

    // 状态通道随即能读到刚失败的那一次
    const st = await statusHandler({}, {})
    expect(st.running).toBe(false)
    expect(st.last).toBe(result)
  })
})

/** registerIpcHandlers 的最小假依赖（ranking:* handler 只可能用到 store 的 clearRefreshDue） */
function makeIpcDeps(): IpcDeps {
  const store = {
    resolveDisciplineCode: (c?: string) => c ?? '0810',
    readUniversityState: () => ({ qsRefreshDue: true, lastLibraryUpdatedAt: null }),
    writeUniversityState: () => {}
  } as unknown as StoreService
  return {
    store,
    getMainWindow: () => null,
    getReminderWindow: () => null,
    ensureWidgetWindow: () => null,
    peekWidgetWindow: () => null,
    refreshTrayMenu: () => {},
    widgetOps: {
      saveBounds: () => {},
      setCollapsed: () => {},
      setInputMode: () => {},
      resetPos: () => {},
      close: () => {},
      openFromSettings: () => {},
      openSettings: () => {},
      autoFit: () => {}
    },
    getTessdataPath: () => '',
    getTesseractRuntimePaths: () => ({ corePath: '', workerPath: '', langPath: '' })
  } as unknown as IpcDeps
}
