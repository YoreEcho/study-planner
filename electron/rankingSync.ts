/**
 * 软科三榜（BCMR / BCSR / GRAS）年度数据同步 · 主进程侧模块（第 2 期）
 *
 * 本期只做「把第 1 期已冻结的纯函数层（src/lib/rankingSync.ts）接进 Electron 主进程」，
 * 入选规则 2/3/4 一律复用那边的导出，本文件不复制任何规则。
 *
 * ── 为什么同步逻辑必须在主进程（架构核心理由，勿试图改 CSP）────────────────
 * 三个 HTML 入口（index / reminder / widget）的 meta CSP 都是 `default-src 'self'`，
 * 渲染层 fetch 会被拦；主进程 `net.fetch` 不受渲染层 CSP 约束。所以「抓榜单」
 * 只能放在这里，再由 IPC 把结果交给渲染层。
 *
 * ── 出网安全边界（沿用 main.ts handleThemeImgRequest 的风格：显式白名单 + 失败即拒）──
 * ① 每个请求发出前过 `isAllowedRankingUrl`（第 1 期纯函数层）：域名白名单
 *    www.shanghairanking.cn、只允许 https、只放行默认 443 端口、真解析 URL 做全等比较
 *    （不用 includes，挡 `https://evil.com/www.shanghairanking.cn` 这类子串混淆）。
 *    不过白名单直接拒绝，绝不发请求；且抓取显式 `redirect:'manual'`，3xx 按失败处理 ——
 *    白名单只校验发出前的 URL，302 后的目标从未校验，绝不静默跟随（QA 条件 3）。
 * ② 单请求 20s 超时：AbortController + Promise.race 双保险 —— net.fetch 若忽略
 *    signal 也不会把同步挂死。
 * ③ 响应一律过 `detectApiError`：软科对参数错误**也返回 HTTP 200** + {code:-1}，
 *    这类「代码 bug」必须作为可读错误上报，绝不静默降级成网络故障（那会让一个
 *    必须修的 bug 伪装成偶发失败，连续几年发现不了）。
 * ④ 失败即降级：任何一步失败都保留原数据文件不动，把可读信息装进 errors[] 返回，
 *    不抛未捕获异常（IPC 的 handle 包装器只是最后一道兜底）。
 *
 * ── 写盘纪律（与 scripts/sync-rankings.mjs 的 --write 完全一致）──────────────
 * - 先备份 `<file>.bak-<时间戳>`，再写临时文件、rename 原子替换，绝不让用户看到半个文件；
 * - **两道守卫，任一不过就拒绝写入**：
 *   a. 名单有变动（added/removed/tierChanged 非零）—— 名单是招生/择校决策依据，
 *      变动必须人工确认（第 1 期既定纪律，本期沿用）；
 *   b. 重算结果与本地数据不是逐字节一致 —— diff 只比校名与档位、不比名次列，
 *      若 GRAS 内地序与文件所存序号有偏差，直接写会把 gras 列静默改写成一串新数字，
 *      违反数据文件「不推算、不补位」的自身政策。宁可报差异让人工核对。
 * - dry-run（默认）只算 diff，绝不碰磁盘。
 *
 * ── 落盘位置（V4.19 修正：asar 只读 → userData 覆盖层）────────────────────────
 * 随包种子 `dist/discipline-rankings.json` 在 packaged 态位于 app.asar 内、**不可写**，
 * 所以「写盘目标 = 应用实际读取的那一份」在 prod 态是做不到的（V4.18 期的已知局限）。
 * 现改为**读写分离 + 覆盖层**：
 *   - 读：`resolveReadablePath()` = userData 覆盖层优先 → 种子回退；
 *   - 写：**只写 userData 覆盖层**（`getUserDataPath()`），种子文件一个字节都不碰。
 * 于是「人工确认后落盘」在 prod 态真正可用，且应用升级换新种子不会覆盖用户已确认的数据。
 *
 * ── 两步确认写盘纪律（守卫从「绝不写」改为「默认不写」）──────────────────────
 * - 第一步（默认）：`write=false` 只算 diff，绝不碰磁盘；UI 展示 diff 供人工核对。
 * - 第二步：`write=true` **且** `confirmed=true` —— 用户在看过 diff 后显式确认，
 *   才允许写入覆盖层；守卫（名单有变动 / 名次列不一致）在 confirmed 下不再拦截。
 * - `write=true` 但 `confirmed=false`（缺省）→ 仍然按原守卫拒绝写入，
 *   返回 blockedByDiff=true，**旧行为零变化**，老调用方与既有测试全部照常。
 * - 无论哪条路径：先备份（仅当目标已存在）→ 临时文件 → rename 原子替换；
 *   种子只读、备份落在覆盖层同目录（userData/data/*.bak-<时间戳>），用户可自行清理。
 *
 * 零凭据：软科接口是公开的，本模块不存、不传任何 token。
 */
import schoolTiers from '../public/school-tiers.json'
import { net } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  RANKING_ENDPOINTS,
  computePhase1,
  deriveChinaMainlandOrder,
  detectApiError,
  isAllowedRankingUrl,
  normalizeBcmr,
  normalizeBcsr,
  normalizeGras,
  normalizeSchoolName,
  summarizePhase1,
  type NormalizedBcmr,
  type NormalizedBcsr,
  type NormalizedGras,
  type Phase1School
} from '../src/lib/rankingSync'
import { getUserDataPath, resolveReadablePath } from './store'
import type { DisciplineDiff, RankingSyncResult, RankingSyncStatus } from '../src/types'

/** 证据库文件名（相对种子根/ 覆盖层根，同一相对路径两处共用） */
const REL = 'discipline-rankings.json'

/** BCMR / GRAS 的榜单年份（与 scripts/sync-rankings.mjs 同值同理由） */
const YEAR = 2026
/**
 * BCSR 的 `target_yr` —— **必须独立于 YEAR**：实测 BCSR 2026 版截至 2026-10-05
 * 尚未发布，现有 202 所名单用的是 BCSR 2025 版；填 2026 会出现几十条假漂移。
 */
const BCSR_TARGET_YEAR = 2025
/** BCSR 的 `yr`（对比基准年）：必须存在否则报「无效的版本号：0」，但不决定榜单版本 */
const BCSR_BASELINE_YEAR = 2024

/** 单请求超时（软科实测响应 1~2s，20s 足够宽松又不会卡死成「看起来在跑」） */
const REQUEST_TIMEOUT_MS = 20_000
/**
 * 同步总超时：三榜 × 四专业 = 10 个请求，单请求 20s 的最坏上限是 200s，
 * 这里取 120s 总闸 —— IPC handler 用它兜底，保证 invoke 绝不可能无超时挂着。
 */
export const RANKING_SYNC_TOTAL_TIMEOUT_MS = 120_000

/** 抓取函数形状（默认 Electron net.fetch；测试注入假数据，绝不联网）。
 *  init 收 signal / redirect / headers 三件（见 fetchJson）—— 测试可断言
 *  `init.redirect === 'manual'`，锁住「禁止重定向」这条出网边界。 */
type RankingFetch = (url: string, init?: RequestInit) => Promise<Response>

/** 数据文件里的一个专业条目（只声明本模块真正读到的字段） */
interface RawDiscipline {
  code: string
  name?: string
  majorName?: string
  updatedAt?: string
  selection?: {
    phase1Cutoff?: unknown
    /** 用户 2026-12-23 拍板的入选上限（35），缺省表示不设上限 */
    phase1Cap?: number
    poolOrder?: string[]
    phase1?: { schools?: unknown; counts?: unknown }
  }
  /** 第四轮学科评估档位（校名→档位），同榜同名次或双无榜时比较 */
  fourthRoundLevels?: Record<string, string> | null
  /**
   * 三榜名单（V4.32 · 多专业扩展补声明）。
   *
   * ★ 为什么必须声明：截断边界要读「旧落盘数据的各榜最大名次」，
   *   而这三个字段此前**完全不在类型系统保护范围内** —— 字段名漂移
   *   （如 `gras.list` vs `gras.chinaMainlandOrder`）会静默传导到运行时。
   *   声明它们等于给字段名上了锁。
   */
  bcmr?: { list?: Array<{ rank?: number; school?: string }> }
  bcsr?: { list?: Array<{ rank?: number; school?: string }> }
  gras?: { chinaMainlandOrder?: Array<{ order?: number; school?: string }> }
}

/** 数据文件整体形状（只声明本模块真正读到的字段） */
interface RawRankingsFile {
  /**
   * 数据文件格式版本（种子文件当前为 1）。
   *
   * ★ 为什么要在读盘时判它：本模块会**写回**用户覆盖层。若用户从新版应用
   *   （schemaVersion=2，比如新增了 tier 之外的分档字段）退回到旧版应用，
   *   旧代码会把 v2 文件读进来、只认识自己那几个字段，再原样写回 —— 结果是
   *   **不认识的新字段被静默丢弃**，数据被旧版本「降级」而用户毫无感知。
   *   宁可明确拒绝并提示升级应用，也不做这种破坏性降级。
   */
  schemaVersion?: number
  disciplines?: RawDiscipline[]
  program101?: unknown
  updatedAt?: string
  /** 数据来源台账（含各榜 url / publishedAt 等）；本模块只往里补 lastFetchedAt，不读其他键 */
  sources?: Record<string, unknown>
  /** 应用侧最近一次成功同步的取证（本模块写入；种子文件没有此键） */
  sync?: Record<string, unknown>
}

/** 本应用能安全读写的最高数据文件格式版本 */
export const SUPPORTED_RANKINGS_SCHEMA_VERSION = 1

/** 名单里一所学校的旧形态（diff 只用到 school / tier 两个字段） */
interface OldSchool {
  school: string
  tier: string
}

/* 单个专业的 diff 明细（DisciplineDiff）已改从 src/types.ts 导入：渲染层两步确认 UI 要用它展示核对清单 */

/** 依赖注入：落盘三件套 + 清理 + 存在性判断（默认 node:fs）。测试注入失败实现验证「失败不产生半文件」 */
export interface RankingSyncIo {
  copyFileSync: (src: string, dest: string) => void
  /** 写临时文件（内容已是序列化后的字符串；默认走 node:fs，编码 utf-8） */
  writeFileSync: (filePath: string, content: string) => void
  renameSync: (from: string, to: string) => void
  rmSync: (filePath: string) => void
  /** 目标是否已存在（决定要不要先备份；首次落盘时种子未被改动，无需备份） */
  existsSync: (filePath: string) => boolean
  /** 确保目录存在（覆盖层首次落盘时 userData/data 可能尚未创建） */
  mkdirSync: (dir: string) => void
}

export interface RankingSyncOptions {
  /** 是否进入写盘路径。默认 false（dry-run：只算 diff，绝不碰数据文件） */
  write?: boolean
  /**
   * 是否**人工确认过**（看过 diff 清单后由用户显式确认）。
   * 只有 write && confirmed 同时为 true 才允许在「有差异」时落盘；
   * 缺省 false = 旧行为（有差异一律 blockedByDiff 拒绝写入）。
   */
  confirmed?: boolean
  /** 注入网络实现（默认 Electron net.fetch）。测试传假数据 */
  fetchImpl?: RankingFetch
  /**
   * 数据文件路径（测试注入用）。**读写同路径**——仅测试可用；
   * 生产路径走「读=覆盖层优先/回退种子，写=覆盖层」，见 resolveReadablePath / getUserDataPath。
   */
  dataFilePath?: string
  /** 写盘目标路径（默认 getUserDataPath(REL)）。仅测试可注入 */
  writeFilePath?: string
  /** 单请求超时 ms（默认 20000） */
  timeoutMs?: number
  /** 注入时钟（测试用来固定备份名时间戳） */
  now?: () => Date
  /** 注入落盘实现（测试用来制造写盘失败） */
  io?: Partial<RankingSyncIo>
}

/* ────────────────────────────── 模块级状态（ranking:status 的数据源）───────────────────────────── */

let rankingSyncRunning = false
let lastRankingSyncResult: RankingSyncResult | null = null

/** 是否正在同步（IPC 互斥锁 + 设置页态） */
export function isRankingSyncRunning(): boolean {
  return rankingSyncRunning
}

/** 上次同步结果 / 状态（内存态，重启后清空） */
export function getRankingSyncStatus(): RankingSyncStatus {
  return { running: rankingSyncRunning, last: lastRankingSyncResult }
}

/* ────────────────────────────── 内部工具 ────────────────────────────── */

/** URL 模板填年份（{year} / {baselineYear} 与第 1 期 RANKING_ENDPOINTS 的占位符一致） */
function fillUrl(template: string, year: number, baselineYear: number): string {
  return template
    .replaceAll('{year}', String(year))
    .replaceAll('{baselineYear}', String(baselineYear))
    .replaceAll('{targetYear}', String(year))
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 出网前的最后一道闸：URL 不过白名单就直接抛，**绝不发请求**。
 * 导出以便测试直接构造「非白名单域名 / 非 https」用例；生产路径一律经 runRankingSync。
 */
export function assertAllowedRankingUrl(url: string): void {
  if (!isAllowedRankingUrl(url)) {
    throw new Error(`URL 未通过白名单校验（已拒绝请求）：${url}`)
  }
}

/**
 * 带超时的 JSON 抓取：AbortController + Promise.race 双保险。
 *
 * ★ QA 条件 3 修：`redirect: 'manual'` —— 显式禁止重定向。
 *   Chromium net.fetch 默认 `redirect: 'follow'`，而白名单只校验**发出前**的 URL：
 *   一次 302 就能把请求带去从未过白名单的站点。选 (a) manual + 3xx 按失败处理，
 *   而不是 (b) 事后复核 `res.url`：软科接口实测从不返回 3xx，(a) 零功能损失；
 *   且 opaque 重定向响应的 `url` 是空串，(b) 在真实 net.fetch 下反而拿不到最终 URL。
 */
async function fetchJson(
  fetchImpl: RankingFetch,
  which: string,
  url: string,
  timeoutMs: number
): Promise<unknown> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const inflight = fetchImpl(url, {
      signal: ctl.signal,
      redirect: 'manual',
      headers: {
        // 实测不带 UA / Referer 时软科会拒绝或返回参数错误（第 1 期结论）
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://www.shanghairanking.cn/',
        Accept: 'application/json'
      }
    })
    // 超时竞速先到者胜；晚到的 rejection 不能变成 unhandled rejection
    inflight.catch(() => {})
    const res = await Promise.race([
      inflight,
      new Promise<never>((_resolve, reject) => {
        // 秒数至少显示 1（QA 条件 2）：Math.round(600/1000) === 0 会让文案变成「>0s」，
        // 用户无法理解「超时了但显示 >0 秒」；默认生产值 20000ms 仍显示「>20s」不受影响。
        setTimeout(
          () => reject(new Error(`${which} 请求超时（>${Math.max(1, Math.round(timeoutMs / 1000))}s）`)),
          timeoutMs
        )
      })
    ])
    // redirect:'manual' 下 3xx 不再被自动跟随：opaque 重定向响应
    //（type='opaqueredirect'、status=0）与直接透出 3xx 状态码的实现都按失败处理 ——
    // 白名单只校验发出前的 URL，跳转目标从未校验，绝不静默跟去未校验站点。
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      throw new Error(`${which} 返回 3xx 重定向（已按白名单策略拒绝跟随）`)
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 抓一榜：白名单 → 抓取 → detectApiError 三道闸，失败抛**可读**错误。
 * 参数配错（detectApiError 的 'param'）与网络失败在这里就分流，调用方原样收进 errors[]。
 */
export async function fetchRanking(
  fetchImpl: RankingFetch,
  which: 'BCMR' | 'BCSR' | 'GRAS',
  url: string,
  timeoutMs: number
): Promise<unknown> {
  assertAllowedRankingUrl(url)
  let json: unknown
  try {
    json = await fetchJson(fetchImpl, which, url, timeoutMs)
  } catch (err) {
    throw new Error(`网络失败：${errText(err)}`)
  }
  // ★ HTTP 200 不代表成功：软科对参数错误也返回 200 + {code:-1,msg}
  const apiErr = detectApiError(json)
  if (apiErr) {
    // 按 kind 分流文案（QA 条件 5 附带项）：param 是「参数配错（代码 bug）」；
    // shape 按 detectApiError（src/lib/rankingSync.ts）的定义是「接口改版或返回被劫持」——
    // 旧文案把 shape 也说成「参数配错」会误导排查方向，这里按 kind 分开说。
    if (apiErr.kind === 'param') {
      throw new Error(`参数配错（这是代码 bug，不是网络问题）：${apiErr.message} —— URL=${url}`)
    }
    throw new Error(`接口结构异常（可能是接口改版或返回被劫持）：${apiErr.message} —— URL=${url}`)
  }
  return json
}

/** 两份名单的差异（按归一化校名做键，与全半角括号无关） */
function diffSchools(
  code: string,
  name: string,
  oldList: readonly OldSchool[],
  newList: readonly Phase1School[]
): DisciplineDiff {
  const key = (s: string): string => normalizeSchoolName(s).toLowerCase()
  const oldMap = new Map(oldList.map((s) => [key(s.school), s]))
  const newMap = new Map(newList.map((s) => [key(s.school), s]))
  const added: string[] = []
  const removed: string[] = []
  const tierChanged: string[] = []
  for (const [k, s] of newMap) if (!oldMap.has(k)) added.push(s.school)
  for (const [k, oldS] of oldMap) {
    const newS = newMap.get(k)
    if (!newS) {
      removed.push(oldS.school)
      continue
    }
    if (oldS.tier !== newS.tier) tierChanged.push(`${oldS.school}: ${oldS.tier} → ${newS.tier}`)
  }
  return { code, name, added, removed, tierChanged }
}

/** 数据来源台账里三榜的键名（与种子文件 sources 下的现有键一致） */
export type RankingSourceKey = 'bcmr2026' | 'bcsr2025' | 'gras2026'

/** stampSyncMetadata 需要的最小形状（结构性约束，便于单测直接传普通对象） */
export interface SyncStampTarget {
  sources?: Record<string, unknown>
  sync?: Record<string, unknown>
}

/**
 * 在数据文件里补「这数据是什么时候采的」取证。
 *
 * ★ 为什么需要：文件原本只有 `updatedAt`（内容定稿日）与各榜 `publishedAt`（榜单发布日），
 *   两者都不能回答「我们什么时候真的去核对过线上榜单」。用户在设置页看到「上次更新」
 *   也只到日期粒度，无法判断是刚同步过还是三个月前的旧数据。
 * 追写两层：
 *   · `sources.<key>.lastFetchedAt` —— 逐榜抓取日期（只给**本次真的抓成功**的榜写）；
 *   · `sync` —— 最近一次同步的完整时间戳与来源清单。
 *
 * ★ 为什么写进同一个文件而不是旁挂一个 .log：既有测试与运维约定都要求
 *   「备份只有一个 .bak-<时间戳>，绝不留多余 sidecar」（见 ranking-sync-main 的 sidecars 断言）。
 *   旁挂日志会让「同步一次」在磁盘上多出第二个文件，破坏这条纪律。
 *
 * ⚠️ 幂等 + 前向兼容：已有 `sync` 里的未知键原样保留（未来版本加的字段不会被本版本抹掉）。
 */
export function stampSyncMetadata(
  target: SyncStampTarget,
  nowIso: string,
  fetched: readonly RankingSourceKey[]
): void {
  const today = nowIso.slice(0, 10)
  if (target.sources && typeof target.sources === 'object') {
    for (const key of fetched) {
      const entry = target.sources[key]
      // 种子文件里 sources 的每一项都是对象；形状不对就跳过，绝不凭空造一个
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        ;(entry as Record<string, unknown>).lastFetchedAt = today
      }
    }
  }
  const prev = target.sync && typeof target.sync === 'object' ? target.sync : {}
  target.sync = { ...prev, lastRunAt: nowIso, fetchedSources: [...fetched] }
}

/**
 * 备份 + 原子写盘。**写目标与读来源可以不同**（生产：读种子/覆盖层 → 写覆盖层）。
 *
 * 备份纪律：仅当写目标**已存在**时才备份 —— 首次落盘时目标还不存在，
 * 而种子文件自始至终未被触碰，没有可备份的对象；凭空造一个 `.bak` 只会误导用户。
 *
 * @param writePath 实际写盘目标（userData 覆盖层；测试可注入临时路径）
 * @param fetchedSources 本次真正抓取成功的榜（用于写入 sources.*.lastFetchedAt）
 */
function writeDataFile(
  writePath: string,
  raw: RawRankingsFile,
  outcomes: ReadonlyArray<{ code: string; schools: Phase1School[]; counts: Record<string, number> }>,
  nowIso: string,
  io: RankingSyncIo,
  fetchedSources: readonly RankingSourceKey[]
): void {
  const stamp = nowIso.replace(/[:.]/g, '-')

  // ① 备份（仅当写目标已存在；首次落盘时目标还不存在，且种子从未被触碰，没有可备份的对象）
  if (io.existsSync(writePath)) {
    io.copyFileSync(writePath, `${writePath}.bak-${stamp}`)
  }

  const next = JSON.parse(JSON.stringify(raw)) as RawRankingsFile
  const today = nowIso.slice(0, 10)
  for (const outcome of outcomes) {
    const d = next.disciplines?.find((x) => x.code === outcome.code)
    if (!d) continue
    if (!d.selection) d.selection = {}
    if (!d.selection.phase1) d.selection.phase1 = {}
    d.selection.phase1.schools = outcome.schools
    d.selection.phase1.counts = outcome.counts
    d.updatedAt = today
  }
  next.updatedAt = today
  // 取证：逐榜抓取日期 + 本次同步时间戳（同文件内，不产生额外 sidecar）
  stampSyncMetadata(next, nowIso, fetchedSources)

  // ② 临时文件 → rename 原子替换
  try {
    // 覆盖层首次落盘时目录可能不存在（独立运行 / 测试直接调本模块）
    io.mkdirSync(path.dirname(writePath))
    const tmpPath = `${writePath}.tmp-${stamp}`
    io.writeFileSync(tmpPath, JSON.stringify(next, null, 2))
    io.renameSync(tmpPath, writePath)
  } catch (err) {
    // 清理残留临时文件；失败也无所谓——它本来就不是用户可见的那一份
    try {
      io.rmSync(`${writePath}.tmp-${stamp}`)
    } catch {
      /* 清理失败不影响原文件 */
    }
    throw err
  }
}

/** 重算结果与本地数据是否**逐字节一致**（schools 数组的 JSON 序列化比较） */
function schoolsIdentical(oldSchools: unknown, newSchools: readonly Phase1School[]): boolean {
  return JSON.stringify(oldSchools ?? []) === JSON.stringify(newSchools)
}

/* ────────────────────────────── 主入口 ────────────────────────────── */

/** 同步主体（互斥锁 / 状态记录 / 兜底 catch 都在外层 runRankingSync） */
async function runRankingSyncInner(options: RankingSyncOptions): Promise<RankingSyncResult> {
  const {
    write = false,
    confirmed = false,
    fetchImpl = (url, init) => net.fetch(url, init),
    timeoutMs = REQUEST_TIMEOUT_MS,
    now = () => new Date()
  } = options
  /**
   * ★ 读写分离（V4.19）：
   *   - 测试注入 dataFilePath 时读写同路径（保持既有测试语义不变）；
   *   - 生产读：覆盖层优先 → 种子回退；生产写：**只写覆盖层**，种子永不触碰。
   */
  const readPath = options.dataFilePath ?? resolveReadablePath(REL)
  // ★ 写路径优先级：writeFilePath（显式写目标）> dataFilePath（测试「读写同路径」语义）> 覆盖层。
  //   顺序不能反 —— 若 dataFilePath 优先，测试里显式指定的 writeFilePath 会被忽略，
  //   写入落回种子文件，直接违反「种子只读」这条硬纪律。
  const writePath = options.writeFilePath ?? options.dataFilePath ?? getUserDataPath(REL)
  const io: RankingSyncIo = {
    copyFileSync: options.io?.copyFileSync ?? fs.copyFileSync,
    writeFileSync: options.io?.writeFileSync ?? fs.writeFileSync,
    renameSync: options.io?.renameSync ?? fs.renameSync,
    // force：临时文件可能压根没写成功（写失败路径），不存在时不能抛
    rmSync: options.io?.rmSync ?? ((p: string) => fs.rmSync(p, { force: true })),
    existsSync: options.io?.existsSync ?? fs.existsSync,
    mkdirSync:
      options.io?.mkdirSync ?? ((d: string) => fs.mkdirSync(d, { recursive: true }))
  }

  const errors: string[] = []
  const details: DisciplineDiff[] = []
  /** 本次**真的抓取成功**的榜（用于回写 sources.*.lastFetchedAt，失败的榜不写） */
  const fetchedSources = new Set<RankingSourceKey>()

  // ① 读数据文件（失败 → 保留原文件，可读错误）
  let raw: RawRankingsFile
  try {
    const text = fs.readFileSync(readPath, 'utf-8')
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as RawRankingsFile).disciplines)) {
      return fail('数据文件结构异常（缺 disciplines 数组），已保留原文件', errors, now)
    }
    // ★ 格式版本前向不兼容：**拒绝而不是硬读**（理由见 RawRankingsFile.schemaVersion 注释）。
    //   缺省（undefined）视为 v1：老文件没有这个字段，不能因此拒之门外。
    const rawSchema = (parsed as RawRankingsFile).schemaVersion
    if (rawSchema !== undefined && (typeof rawSchema !== 'number' || !Number.isFinite(rawSchema))) {
      return fail(`数据文件 schemaVersion 非法（${JSON.stringify(rawSchema)}），已保留原文件`, errors, now)
    }
    if (typeof rawSchema === 'number' && rawSchema > SUPPORTED_RANKINGS_SCHEMA_VERSION) {
      return fail(
        `数据文件 schemaVersion=${rawSchema} 高于当前应用支持的 ${SUPPORTED_RANKINGS_SCHEMA_VERSION}，` +
          `请先升级应用再同步（已保留原文件，未做任何写入）`,
        errors,
        now
      )
    }
    raw = parsed as RawRankingsFile
  } catch (err) {
    return fail(`数据文件读取失败：${errText(err)}`, errors, now)
  }

  const byCode = new Map<string, RawDiscipline>()
  for (const d of raw.disciplines ?? []) {
    if (d && typeof d.code === 'string') byCode.set(d.code, d)
  }

  // ② 逐专业：抓三榜 → 归一化 → 派生内地序 → 截断 → computePhase1 → diff
  const outcomes: Array<{ code: string; schools: Phase1School[]; counts: Record<string, number> }> = []
  for (const ep of RANKING_ENDPOINTS) {
    const oldD = byCode.get(ep.code)
    const cutoff = oldD?.selection?.phase1Cutoff
    if (!oldD || typeof cutoff !== 'number' || !Number.isFinite(cutoff)) {
      errors.push(`${ep.code}：数据文件缺少该专业或 selection.phase1Cutoff`)
      continue
    }

    let bcmrAll: NormalizedBcmr[] = []
    try {
      bcmrAll = normalizeBcmr(
        await fetchRanking(fetchImpl, 'BCMR', fillUrl(ep.bcmrUrl, YEAR, BCSR_BASELINE_YEAR), timeoutMs)
      )
      fetchedSources.add('bcmr2026')
    } catch (err) {
      errors.push(`${ep.code} BCMR：${errText(err)}`)
    }

    // BCSR：1401 集成电路科学与工程**没有 BCSR 学科榜**（交叉学科门类 14xx 未发布，
    //   实测返回 0 条），其端点为空串 —— 这与 GRAS 的空端点是同一类「该榜不存在」，
    //   **不是错误**。必须先判空整体跳过，否则 fillUrl('') 会拼出畸形 URL 被
    //   isAllowedRankingUrl 拒绝 → 误判为同步失败（这会让整个同步任务恒定判红）。
    let bcsrAll: NormalizedBcsr[] = []
    if (ep.bcsrUrl !== '') {
      try {
        bcsrAll = normalizeBcsr(
          await fetchRanking(fetchImpl, 'BCSR', fillUrl(ep.bcsrUrl, BCSR_TARGET_YEAR, BCSR_BASELINE_YEAR), timeoutMs)
        )
        fetchedSources.add('bcsr2025')
      } catch (err) {
        errors.push(`${ep.code} BCSR：${errText(err)}`)
      }
    }

    // GRAS：0839 / 0816 无对应学科（端点为空串）→ 整体置 null，不借邻接学科冒充
    let grasList: Awaited<ReturnType<typeof deriveChinaMainlandOrder>> = []
    if (ep.grasUrl !== '') {
      try {
        const grasAll: NormalizedGras[] = normalizeGras(
          await fetchRanking(fetchImpl, 'GRAS', fillUrl(ep.grasUrl, YEAR, BCSR_BASELINE_YEAR), timeoutMs)
        )
        // 不传 mode → 走默认的 'mainland' 口径（中国内地累计序号，见第 1 期注释）
        grasList = deriveChinaMainlandOrder(grasAll)
        fetchedSources.add('gras2026')
      } catch (err) {
        errors.push(`${ep.code} GRAS：${errText(err)}`)
      }
    }

    // ★★ 截断边界 = **该专业自己的存储形态**（V4.32 · 多专业扩展 · 方案 D）
    //
    //   背景：证据库里各专业的三榜 list 有**两种存储形态** ——
    //     · 既有四专业（0810/0812/0839/0816）：list 是**按 cutoff 截断**的（0810 bcmr 36/280）
    //     · 新增三专业（0808/0811/1401）：list 是**全量**（0808 bcmr 304/304）
    //   派生必须与落盘形态一致，否则同步会**静默改写事实**：
    //   按 cutoff 截断会让 0808 的 4 所 + 0811 的 10 所院校丢掉 BCMR 评级腿
    //   （tier 由 standard/basic 降级为 extended），且 `by` 列被改写 ——
    //   而 `by`（凭什么入选）是**事实记录**，不是派生值。
    //
    //   所以边界取「**旧落盘数据**中该榜 list 的最大名次」，逐榜独立取：
    //     · 既有四专业的存储边界恰好等于 cutoff ⇒ 退化为按 cutoff 截断，行为逐字不变
    //     · 新增三专业的存储边界是全量最大名次 ⇒ 保留全量
    //
    //   ⚠️ 三条必须做对的点：
    //     ① 边界取自**旧落盘数据**，不是新抓的数据 —— 否则退化成「线上榜有多长取多长」
    //     ② 逐榜独立取（0816 的 bcsr 边界 28 ≠ cutoff 44；0811 的 gras 边界 65 ≠ cutoff 39；
    //        0810 的 gras 边界 30 ≠ cutoff 35）
    //     ③ 存储 list 为空/缺失时**该榜不截断**（1401 的 bcsr、0839/0816/0808/1401 的 gras
    //        均为空 —— 这些榜本就不参与该专业的派生，若按「边界=0」会误砍）
    //
    //   边界语义：截断态专业 ⇒ 线上榜将来新增更靠后的条目会被排除（与现状完全一致）；
    //   全量态专业 ⇒ 排除在「当初那批数据的最大名次」之外（仍按当初名次线封顶）。
    const storedMax = (list: unknown): number | null => {
      if (!Array.isArray(list) || list.length === 0) return null
      let max = 0
      for (const row of list as Array<{ rank?: unknown; order?: unknown }>) {
        const v = typeof row?.rank === 'number' ? row.rank : typeof row?.order === 'number' ? row.order : null
        if (v !== null && Number.isFinite(v) && v > max) max = v
      }
      return max > 0 ? max : null
    }
    const bcmrBound = storedMax(oldD.bcmr?.list)
    const bcsrBound = storedMax(oldD.bcsr?.list)
    const grasBound = storedMax(oldD.gras?.chinaMainlandOrder)

    const bcmrT = bcmrBound === null ? bcmrAll : bcmrAll.filter((r) => r.rank <= bcmrBound)
    const bcsrT = bcsrBound === null ? bcsrAll : bcsrAll.filter((r) => r.rank <= bcsrBound)
    const grasT = grasBound === null ? grasList : grasList.filter((r) => r.order <= grasBound)

    const oldSchools = (oldD.selection?.phase1?.schools ?? []) as OldSchool[]
    let schools: Phase1School[]
    try {
      schools = computePhase1(
        {
          code: ep.code,
          selection: {
            phase1Cutoff: cutoff,
            phase1Cap: oldD.selection?.phase1Cap,
            poolOrder: oldD.selection?.poolOrder ?? oldSchools.map(s => s.school)
          },
          bcmr: { list: bcmrT },
          bcsr: { list: bcsrT },
          gras: { chinaMainlandOrder: grasT },
          fourthRoundLevels: oldD?.fourthRoundLevels ?? null
        },
        raw.program101 ?? null,
        schoolTiers
      )
    } catch (err) {
      errors.push(`${ep.code} 名单重算失败：${errText(err)}`)
      continue
    }

    outcomes.push({ code: ep.code, schools, counts: summarizePhase1(schools) })
    details.push(diffSchools(ep.code, ep.majorName ?? ep.code, oldSchools, schools))
  }

  const added = details.reduce((a, d) => a + d.added.length, 0)
  const removed = details.reduce((a, d) => a + d.removed.length, 0)
  const tierChanged = details.reduce((a, d) => a + d.tierChanged.length, 0)
  const diffTotal = added + removed + tierChanged
  const base = { added, removed, tierChanged, details, errors, finishedAt: now().toISOString() }

  // ③ 有失败 → 绝不写盘（与第 1 期脚本一致：失败轮次不产出半份数据）
  if (errors.length > 0) {
    return {
      ...base,
      // 失败轮次没有完整榜单，不得把「空榜单重算」当成名单差异上报
      added: 0,
      removed: 0,
      tierChanged: 0,
      details: [],
      ok: false,
      wrote: false,
      blockedByDiff: false,
      message: `同步失败（${errors.length} 项），数据文件未改动：${errors[0]}`
    }
  }

  // ④ dry-run：只报 diff
  if (!write) {
    return {
      ...base,
      ok: true,
      wrote: false,
      blockedByDiff: false,
      message:
        diffTotal === 0
          ? '核对完成：三榜名单与本地数据零差异'
          : `核对完成：发现 ${added} 所新增 / ${removed} 所移除 / ${tierChanged} 所档位变化（dry-run 未写盘）`
    }
  }

  // ⑤ 拒绝自动写入的两道守卫（第 1 期既定纪律 + 本期补的第二道）：
  //    a. 名单有变动（校名集合 / 档位）→ 变动必须人工确认；
  //    b. 重算结果与本地数据不是逐字节一致 → **同样不写**。
  //       为什么加 b：diff 只比校名与档位、不比名次列。GRAS 内地序若与文件里存的
  //       序号有偏差（口径 / 并列差异），直接写会把 `gras` 列静默改写成一串新数字 ——
  //       数据文件的政策是「只登记可核查的原始榜单数据；不推算、不补位」，
  //       静默改名次列正是它明令禁止的行为。宁可报差异让人工核对，不悄悄改数。
  //
  //★ V4.19：两道守卫从「绝不写」降级为「默认不写」——
  //   用户在 UI 上看过 diff 清单并显式确认（confirmed=true）时，守卫放行。
  //   未确认（缺省）时行为与V4.18 逐字一致：拒绝写入 + blockedByDiff=true。
  const rankShiftCodes: string[] = []
  for (const outcome of outcomes) {
    const oldD = byCode.get(outcome.code)
    if (!schoolsIdentical(oldD?.selection?.phase1?.schools, outcome.schools)) {
      rankShiftCodes.push(outcome.code)
    }
  }
  if ((diffTotal > 0 || rankShiftCodes.length > 0) && !confirmed) {
    const reason =
      diffTotal > 0
        ? `名单变动（${added} 新增 / ${removed} 移除 / ${tierChanged} 档位变化）`
        : `重算结果与本地数据不一致（${rankShiftCodes.join('、')} 的名次列有差异）`
    return {
      ...base,
      ok: true,
      wrote: false,
      blockedByDiff: true,
      message: `${reason}，已保留原文件，请人工核对后再落盘`
    }
  }

  // ⑥ 零差异或已人工确认 → 备份 + 原子写（写覆盖层，种子不触碰）
  try {
    writeDataFile(writePath, raw, outcomes, base.finishedAt, io, [...fetchedSources])
  } catch (err) {
    return {
      ...base,
      ok: false,
      wrote: false,
      blockedByDiff: false,
      message: `写盘失败：${errText(err)}（数据文件未改动）`
    }
  }
  return {
    ...base,
    ok: true,
    wrote: true,
    blockedByDiff: false,
    message:
      diffTotal > 0 || rankShiftCodes.length > 0
        ? `已按人工确认写入用户数据目录（含 ${diffTotal} 项名单变动 / 名次列重算），原种子文件未改动`
        : '同步完成：三榜名单零差异，用户数据目录中的证据库已更新日期'
  }
}

/** 快速失败结果（读盘阶段） */
function fail(reason: string, errors: string[], now: () => Date): RankingSyncResult {
  return {
    ok: false,
    wrote: false,
    blockedByDiff: false,
    added: 0,
    removed: 0,
    tierChanged: 0,
    details: [],
    errors: [reason, ...errors],
    finishedAt: now().toISOString(),
    message: `同步失败：${reason}`
  }
}

/**
 * 跑一次软科三榜同步。**绝不抛出未捕获异常**：任何失败都转成 ok:false + errors[]。
 * @param options write=true 才可能碰磁盘（且仅在名单零变化时）；默认 dry-run
 */
export async function runRankingSync(options: RankingSyncOptions = {}): Promise<RankingSyncResult> {
  if (rankingSyncRunning) {
    // 互斥：同步是重网络操作，绝不并发叠加（IPC handler 也会先查 isRankingSyncRunning）
    const result: RankingSyncResult = {
      ok: false,
      wrote: false,
      blockedByDiff: false,
      added: 0,
      removed: 0,
      tierChanged: 0,
      details: [],
      errors: ['同步正在进行中'],
      finishedAt: new Date().toISOString(),
      message: '院校数据同步正在进行中，请稍候'
    }
    lastRankingSyncResult = result
    return result
  }
  rankingSyncRunning = true
  try {
    const result = await runRankingSyncInner(options)
    lastRankingSyncResult = result
    return result
  } catch (err) {
    // 最后一道兜底：inner 已经尽量自洽，这里防的是未预期异常逃逸到 IPC
    const result: RankingSyncResult = {
      ok: false,
      wrote: false,
      blockedByDiff: false,
      added: 0,
      removed: 0,
      tierChanged: 0,
      details: [],
      errors: [`同步异常：${errText(err)}`],
      finishedAt: new Date().toISOString(),
      message: `同步失败：${errText(err)}（数据文件未改动）`
    }
    lastRankingSyncResult = result
    return result
  } finally {
    rankingSyncRunning = false
  }
}
