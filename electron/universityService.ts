/**
 * 院校服务（V3 §2.4 / §2.5 / §T02 N16）
 * 职责：种子加载 · 每日确定性轮换 · pin 与到期解析 · 徽章计算 · 明日院校 · TodayUniversity 组装
 *
 * 关键决策：
 * - 轮换池 = inRotation === true 的院校；index = fnv1a(dateStr) % pool.length（同日必同一所）
 * - pin 优先级高于轮换；到期判定只用本地日期字符串比较，不存 UTC ISO（R6）
 * - 徽章规则全部在此算好，渲染层只 map 直出，绝不可能渲染出 undefined（R2）
 */
import { addDays, diffDays, isValidDateStr, todayStr } from '../src/lib/dateUtils'
import { fnv1a } from '../src/lib/hash'
import { resolveBrand } from '../src/lib/brand'
import { findDiscipline, resolveDiscipline } from '../src/lib/discipline'
import type {
  DayPickState,
  DisciplineSnapshot,
  DisciplineSwitchResult,
  DisciplineTier,
  FieldDirection,
  PinDuration,
  PinState,
  TodayUniversity,
  University,
  UniversityBadge,
  UniversityBrandOverrides,
  UniversityImage,
  UniversityLibrary,
  UniversityState
} from '../src/types'
import { EMPTY_PIN, normalizeDayPick, type StoreService } from './store'
import { readRankingsMeta } from './rankingsMeta'
import { ensureImage } from './universityImage'
import { runDailyJobs } from './universityUpdater'

/** QS 徽章阈值兜底（universities.json 的 displayRules.qsBadgeThreshold 缺失时） */
export const DEFAULT_QS_BADGE_THRESHOLD = 300

/** 各锁定期档位对应的天数增量；forever 为 null（永不过期） */
const PIN_DURATION_DAYS: Record<Exclude<PinDuration, 'forever'>, number> = {
  '1d': 1,
  '3d': 3,
  '1w': 7,
  '1m': 30
}

/** 判断是否为合法档位 */
export function isPinDuration(v: unknown): v is PinDuration {
  return v === '1d' || v === '3d' || v === '1w' || v === '1m' || v === 'forever'
}

/**
 * 套用手填配色覆盖层（V3 增量，纯函数）：
 * - 无覆盖 → 原样返回该条（同一引用，调用方零成本）
 * - 有覆盖 → 返回**新对象**（绝不原地改库数据），只覆盖 primary / secondary
 *   覆盖字段为 null → 不覆盖，保留库内官方值（用户「清除手填」即回到官方色）
 *   库内 brand 为 null 且被手填 → 补出完整 BrandTheme 结构（tint / deep 仍为 null，由 resolveBrand 派生）
 * - tint / deep 一律不覆盖：它们仍由 resolveBrand 自动派生
 */
export function applyBrandOverrides(list: University[], overrides: UniversityBrandOverrides): University[] {
  if (!Array.isArray(list)) return []
  if (!overrides || typeof overrides !== 'object') return list
  // 无任何有效覆盖 → 原样返回（保持引用一致，仓库数据零拷贝）
  if (Object.keys(overrides).length === 0) return list
  return list.map((uni) => {
    const ov = uni && typeof uni.id === 'string' ? overrides[uni.id] : undefined
    if (!ov) return uni
    const primary = ov.primary ?? uni.brand?.primary ?? null
    const secondary = ov.secondary ?? uni.brand?.secondary ?? null
    const nextBrand = {
      ...(uni.brand ?? { primary: null, secondary: null, tint: null, deep: null }),
      primary,
      secondary
    }
    return { ...uni, brand: nextBrand }
  })
}

/**
 * 读取院校库（含种子回退），并套用手填配色覆盖层。
 * 覆盖层有最高优先级：设置页回显、uni:today、buildTodayUniversity 全部自动生效。
 * `code` 缺省 → `store.resolveDisciplineCode(undefined)`（当前专业），不再写死默认专业。
 */
export function loadLibrary(store: StoreService, code?: string): UniversityLibrary {
  const resolved = store.resolveDisciplineCode(code)
  const lib = store.readUniversityLibrary(resolved)
  return { ...lib, universities: applyBrandOverrides(lib.universities, store.readBrandOverrides(resolved)) }
}

/** 轮播池：仅保留 inRotation === true 的院校（18 所） */
export function rotationPool(list: University[]): University[] {
  return list.filter((u) => u && u.inRotation === true)
}

/** 按日期确定性取院校；池空返回 null */
export function pickForDate(dateStr: string, pool: University[]): University | null {
  if (!Array.isArray(pool) || pool.length === 0) return null
  return pool[fnv1a(dateStr) % pool.length] ?? null
}

/** 档位 → 到期日（本地日期字符串）；forever → null */
export function computePinExpiry(pinnedOn: string, duration: PinDuration): string | null {
  if (duration === 'forever') return null
  const days = PIN_DURATION_DAYS[duration] ?? 1
  if (!isValidDateStr(pinnedOn)) return null
  return addDays(pinnedOn, days)
}

/** pin 是否已过期：expiresOn 非空且 today 晚于 expiresOn */
export function isPinExpired(pin: PinState | null | undefined, today: string): boolean {
  if (!pin || !pin.expiresOn) return false
  if (!isValidDateStr(today) || !isValidDateStr(pin.expiresOn)) return false
  return diffDays(today, pin.expiresOn) > 0
}

/** 归一化 pin：非法字段一律清空 */
export function normalizePin(raw: unknown): PinState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_PIN }
  const p = raw as Partial<PinState>
  return {
    universityId: typeof p.universityId === 'string' && p.universityId !== '' ? p.universityId : null,
    duration: isPinDuration(p.duration) ? p.duration : null,
    pinnedOn: typeof p.pinnedOn === 'string' && isValidDateStr(p.pinnedOn) ? p.pinnedOn : null,
    expiresOn: typeof p.expiresOn === 'string' && isValidDateStr(p.expiresOn) ? p.expiresOn : null
  }
}

/**
 * 解析 pin：院校已不在库中 / 已过期 → 返回空 pin（调用方负责写回）
 * 纯函数，不写盘。
 */
export function resolvePin(state: UniversityState, today: string, library?: University[]): PinState {
  const pin = normalizePin(state?.pin)
  if (!pin.universityId) return { ...EMPTY_PIN }
  if (isPinExpired(pin, today)) return { ...EMPTY_PIN }
  if (library && !library.some((u) => u.id === pin.universityId)) return { ...EMPTY_PIN }
  return pin
}

/**
 * 徽章计算（§2.5，用户 2026-12-23 拍板「排名主要看软科学科排名」，顺序严格固定）：
 * ① 软科「第 N · 前 X%」（notRanked 或 rank 为 null 时不产出；percentileInferred 追加 ` *`）
 * ② 学科评估等级（disciplineLevel 为 null 时整条不产出）
 * ③ QS 标签（仅 qsRank 为数字且 <= 阈值时产出；区间名次 / null 一律不产出）
 */
export function buildBadges(uni: University, rules?: UniversityLibrary['displayRules']): UniversityBadge[] {
  const badges: UniversityBadge[] = []
  if (!uni) return badges
  const threshold =
    typeof rules?.qsBadgeThreshold === 'number' && Number.isFinite(rules.qsBadgeThreshold)
      ? rules.qsBadgeThreshold
      : DEFAULT_QS_BADGE_THRESHOLD

  // ① 软科
  //   ★ V4.32：文案按**专业口径**区分 ——
  //     'bcsr'（BCSR2025 学科榜）：「软科第 N · 前 X%」
  //     'bcmr'（BCMR2026 专业榜）：「软科专业榜第 N」（无百分位段，且榜不同、不可横向比较）
  const rk = uni.ruanke
  if (rk && rk.notRanked !== true && typeof rk.rank === 'number' && Number.isFinite(rk.rank)) {
    const inferred = rk.percentileInferred === true
    const isBcmr = rules?.ruankeSource === 'bcmr'
    const text = isBcmr
      ? `软科专业榜第 ${rk.rank}`
      : rk.percentile
        ? `软科第 ${rk.rank} · ${rk.percentile}${inferred ? ' *' : ''}`
        : `软科第 ${rk.rank}`
    badges.push({
      kind: 'ruanke',
      text,
      tone: 'solid',
      ...(inferred ? { title: '百分位段为推算值待复核' } : {}),
      ...(isBcmr ? { title: '本专业无 BCSR 学科榜，名次取自 BCMR 2026 本科专业榜' } : {})
    })
  }

  // ② 学科评估
  if (uni.disciplineLevel) {
    badges.push({ kind: 'discipline', text: `学科评估 ${uni.disciplineLevel}`, tone: 'ghost' })
  }

  // ③ QS（仅精确名次且 <= 阈值）
  if (typeof uni.qsRank === 'number' && Number.isFinite(uni.qsRank) && uni.qsRank <= threshold) {
    badges.push({ kind: 'qs', text: `QS #${uni.qsRank}`, tone: 'tint' })
  }

  return badges
}

/** 设为当前（pin）：写盘并返回最新 PinState */
export function pinUniversity(
  store: StoreService,
  universityId: string,
  duration: PinDuration,
  today?: string,
  code?: string
): PinState {
  const resolved = store.resolveDisciplineCode(code)
  const dateStr = today && isValidDateStr(today) ? today : todayStr()
  const lib = store.readUniversityLibrary(resolved)
  if (!lib.universities.some((u) => u.id === universityId)) {
    throw new Error(`院校不存在（id=${universityId}）`)
  }
  if (!isPinDuration(duration)) throw new Error('锁定期档位非法')
  const pin: PinState = {
    universityId,
    duration,
    pinnedOn: dateStr,
    expiresOn: computePinExpiry(dateStr, duration)
  }
  const state = store.readUniversityState(resolved)
  // 用户主动选了「设为当前」：此前为当天手动切换留下的 dayPick 必须失效，
  // 否则 resolveCurrentUniversity 的 dayPick > pin 优先级会继续显示旧院校。
  store.writeUniversityState({ ...state, pin, dayPick: null }, resolved)
  return pin
}

/** 取消锁定：立即恢复每日轮换 */
export function unpinUniversity(store: StoreService, code?: string): PinState {
  const resolved = store.resolveDisciplineCode(code)
  const state = store.readUniversityState(resolved)
  // 取消锁定即恢复每日轮换；同样清掉旧的当日手选，避免旧 dayPick 继续占位。
  store.writeUniversityState({ ...state, pin: { ...EMPTY_PIN }, dayPick: null }, resolved)
  return { ...EMPTY_PIN }
}

/** 当前展示院校的解析结果 */
export interface CurrentUniversity {
  university: University | null
  /** pin = 用户锁定；dayPick = 当日手动切换（非锁定）；rotation = 日期哈希轮换 */
  source: 'pin' | 'dayPick' | 'rotation'
}

/**
 * 解析「今天展示哪一所」（纯函数，不写盘）
 *
 * 优先级（V3.2 终审 C 用户裁决「本次切换优先」）：
 *   **当日有效 dayPick > pin > 日期哈希轮换**
 * - dayPick 只在 date === today 时有效：点了「切换院校」当天立即生效（哪怕此刻有激活 pin），
 *   pin 本身一字不动地保留；跨日后 dayPick 失效 → 回落到 pin（仍锁定则仍按 pin）/ 日期哈希轮换。
 * - dayPick 与 pin 都是**不写锁定**的日作用域选择，绝不修改 state.pin。
 */
export function resolveCurrentUniversity(
  state: UniversityState,
  all: University[],
  pool: University[],
  today: string
): CurrentUniversity {
  // ① 当日手动切换（本次切换优先）
  const dayPick = normalizeDayPick(state.dayPick, today)
  if (dayPick) {
    const picked = all.find((u) => u.id === dayPick.universityId) ?? null
    if (picked) return { university: picked, source: 'dayPick' }
  }
  // ② pin（锁定）
  const pin = resolvePin(state, today, all)
  if (pin.universityId) {
    const pinned = all.find((u) => u.id === pin.universityId) ?? null
    if (pinned) return { university: pinned, source: 'pin' }
  }
  // ③ 日期哈希轮换
  return { university: pickForDate(today, pool) ?? all[0] ?? null, source: 'rotation' }
}

/**
 * 切换到轮换池中的下一所院校（V3.2 终审 C · 用户裁决「本次切换优先」）
 * - 顺序取下一所（当前不在池中 → 取池首），池空时退回全库
 * - 只写日作用域 dayPick，**绝不写 pin**：同日重启保持，次日恢复确定性轮换
 * - 即使此刻有激活 pin 也必须当场生效（dayPick 优先级高于 pin），界面当天立即变；
 *   pin 四字段原样保留，跨日后 dayPick 失效 → 回到 pin。
 * - 返回最新 TodayUniversity，渲染层直接换肤 + 提示「已切换到 X 大学」
 */
export async function switchToNextUniversity(
  store: StoreService,
  dateStr?: string,
  code?: string
): Promise<TodayUniversity> {
  const resolved = store.resolveDisciplineCode(code)
  const today = dateStr && isValidDateStr(dateStr) ? dateStr : todayStr()
  const library = store.readUniversityLibrary(resolved)
  const all = library.universities
  const pool = rotationPool(all)
  if (all.length === 0) {
    throw new Error('院校库为空，请在「设置 → 院校库」导入院校数据')
  }

  const state = store.readUniversityState(resolved)
  const current = resolveCurrentUniversity(state, all, pool, today).university
  // 轮换池为空（全部 inRotation=false）时退化为「全库顺序轮换」
  const list = pool.length > 0 ? pool : all
  const baseIdx = current ? list.findIndex((u) => u.id === current.id) : -1
  const next = list[(baseIdx + 1) % list.length] ?? null
  if (!next) {
    throw new Error('院校库为空，请在「设置 → 院校库」导入院校数据')
  }

  const dayPick: DayPickState = { date: today, universityId: next.id }
  store.writeUniversityState({ ...state, pin: state.pin ?? { ...EMPTY_PIN }, dayPick }, resolved)
  return await buildTodayUniversity(store, today, resolved)
}

/**
 * 组装 TodayUniversity：渲染层零判断，直接渲染。
 * 内部顺带跑一次 runDailyJobs()（幂等年度调度）。
 * 院校库为空时抛中文错误，由 IPC 统一转交 snackbar。
 */
export async function buildTodayUniversity(
  store: StoreService,
  dateStr?: string,
  code?: string
): Promise<TodayUniversity> {
  const resolved = store.resolveDisciplineCode(code)
  const today = dateStr && isValidDateStr(dateStr) ? dateStr : todayStr()
  // 年度 QS / 软科更新调度（幂等，一年只生效一次）；标记落在该专业自己的状态文件
  runDailyJobs(store, today, resolved)

  const library = store.readUniversityLibrary(resolved)
  const all = library.universities
  const pool = rotationPool(all)
  if (all.length === 0) {
    throw new Error('院校库为空，请在「设置 → 院校库」导入院校数据')
  }

  const state = store.readUniversityState(resolved)
  const pin = resolvePin(state, today, all)
  const dayPick = normalizeDayPick(state.dayPick, today)

  // 过期 / 失效的 pin 与跨日的 dayPick 清空并写回（合并为一次写盘）
  let nextState: UniversityState | null = null
  if (pin.universityId !== (state.pin?.universityId ?? null)) nextState = { ...state, pin }
  if (state.dayPick != null && dayPick === null) nextState = { ...(nextState ?? state), dayPick: null }
  if (nextState !== null) store.writeUniversityState(nextState, resolved)

  // 优先级（与 resolveCurrentUniversity 完全一致）：当日 dayPick > pin > 日期哈希轮换
  const effState: UniversityState = nextState ?? state
  const current = resolveCurrentUniversity(effState, all, pool, today)
  const university: University | null = current.university
  if (!university) {
    throw new Error('院校库为空，请在「设置 → 院校库」导入院校数据')
  }
  const isPinned = current.source === 'pin'

  // 明日院校：按明日日期哈希轮换，不受 pin 影响（pin 只锁今日）
  const next = pickForDate(addDays(today, 1), pool)

  const image: UniversityImage | null = await ensureImage(store, university, 'photo', { today }, resolved)
  const emblem: UniversityImage | null = await ensureImage(store, university, 'emblem', { today }, resolved)

  const latestState = store.readUniversityState(resolved)
  // 榜单数据版本取证（只读，失败返回 null 三元组，绝不因它导致院校卡片渲染失败）
  const rankingsMeta = readRankingsMeta()
  return {
    university,
    brand: resolveBrand(university.brand),
    rotationIndex: pool.findIndex((u) => u.id === university.id),
    isPinned,
    pinExpiresOn: isPinned ? pin.expiresOn : null,
    // 真实 pin（不受当日 dayPick 覆盖影响），设置页据此如实回显锁定状态与到期日
    pinnedUniversityId: pin.universityId,
    pinnedExpiresOn: pin.expiresOn,
    next,
    nextBrand: next ? resolveBrand(next.brand) : null,
    image,
    emblem,
    badges: buildBadges(university, library.displayRules),
    poolSize: typeof library.rotation?.poolSize === 'number' ? library.rotation.poolSize : pool.length,
    qsRefreshDue: latestState.qsRefreshDue,
    // V4.18 第 2 期：院校数据上次更新日期（提示条此前硬编码 2026-09-30，现改真实字段）。
    // 从未更新过为 null —— 调用方据此**删掉日期文字**，不留假数据。
    lastLibraryUpdatedAt: latestState.lastLibraryUpdatedAt ?? null,
    // 2026-12：榜单证据库的版本取证，供设置页显示「数据版本 / 榜单日 / 上次同步」。
    // 读不到就是 null，UI 整行不渲染 —— 不编造版本号。
    libraryDataVersion: rankingsMeta.version,
    libraryDataUpdatedAt: rankingsMeta.updatedAt,
    libraryLastSyncedAt: rankingsMeta.lastSyncedAt
  }
}

// ==================== V4 · 多专业（院校库 / 前沿方向 / 档位按专业隔离） ====================

/** 本专业的前沿方向（读库文件 `fieldDirections` 节）；缺失或无库 → []（永不抛错） */
export function getFieldDirections(store: StoreService, code?: string): FieldDirection[] {
  const dirs = loadLibrary(store, code).fieldDirections
  return Array.isArray(dirs) ? dirs : []
}

/**
 * 当前专业快照：专业 + 今日院校 + 前沿方向 + 逐校档位。
 * ⚠️ **空库降级**：该专业院校库为空时 `today = null`，**不是错误**（此时不调 buildTodayUniversity，
 * 它对空库仍保持既有的抛错行为，供 uni:today 直接使用）。
 */
export async function getDisciplineSnapshot(
  store: StoreService,
  code?: string,
  dateStr?: string
): Promise<DisciplineSnapshot> {
  const resolvedCode = store.resolveDisciplineCode(code)
  const catalog = store.readDisciplineCatalog()
  const current = findDiscipline(catalog, resolvedCode) ?? resolveDiscipline(catalog, resolvedCode)
  if (!current) throw new Error('专业目录不可用（public/disciplines.json 缺失或全部未启用）')

  const library = loadLibrary(store, resolvedCode)
  const all = library.universities
  const today = all.length === 0 ? null : await buildTodayUniversity(store, dateStr, resolvedCode)

  const tierByUniversity: Record<string, DisciplineTier | null> = {}
  for (const uni of all) {
    tierByUniversity[uni.id] = store.tierForUniversity(resolvedCode, uni.name)
  }

  return {
    current,
    today,
    fieldDirections: Array.isArray(library.fieldDirections) ? library.fieldDirections : [],
    tierByUniversity,
    // ★ V4.13：把「实际加载到的库版本」如实回传，供设置页显示。
    //   取 library.version（人读标签）而非 libRevision（纯 token，不可读）。
    libraryVersion: typeof library.version === 'string' ? library.version : undefined,
    // ★ V4.32：把软科名次口径如实回传，供设置页按当前专业显示真实来源。
    //   判据：库元信息 sources.ruanke.name 里写的是「最好学科排名 2025」还是
    //   「大学专业排名 2026」—— 与 assemble 脚本的 ruankeSource 单一真值同源。
    ruankeSource: inferRuankeSource(library.source)
  }
}

/**
 * 从院校库元信息推断软科名次口径（V4.32）。
 *
 * - `'bcmr'` → `sources.ruanke.name` 含「大学专业排名」（该专业无 BCSR 学科榜）
 * - `'bcsr'` → 其余（含「最好学科排名」，以及没有 sources 的旧库）
 *
 * ⚠️ 判据读的是**元信息文案**而非新增独立字段 —— 因为库是用户可编辑的 JSON，
 *   多加一个字段就得考虑老库缺该字段时的回落；读文案则天然向后兼容。
 */
function inferRuankeSource(source: Record<string, unknown> | undefined): 'bcsr' | 'bcmr' {
  const ruanke = source?.ruanke as { name?: unknown } | undefined
  const name = typeof ruanke?.name === 'string' ? ruanke.name : ''
  return name.includes('大学专业排名') ? 'bcmr' : 'bcsr'
}

/**
 * 切换专业：校验 → 写 discipline.json → 返回切换后的快照（含 previousCode）。
 * 只换院校库与前沿方向，**绝不碰课表 / 学习计划 / 学期设置**。
 * @throws 专业不在目录内 → `专业不存在（code=xxx）`；存在但未启用 → `该专业暂未开放（专业名）`
 */
export async function switchDiscipline(store: StoreService, code: string): Promise<DisciplineSwitchResult> {
  const target = typeof code === 'string' ? code.trim() : ''
  const hit = findDiscipline(store.readDisciplineCatalog(), target)
  if (!hit) throw new Error(`专业不存在（code=${target}）`)
  if (hit.enabled !== true) throw new Error(`该专业暂未开放（${hit.name}）`)

  const previousCode = store.readCurrentDisciplineCode()
  store.writeCurrentDisciplineCode(hit.code)
  const snapshot = await getDisciplineSnapshot(store, hit.code)
  return { previousCode, ...snapshot }
}
