/**
 * StoreService（架构 §3.2 + V2 增量）
 * - userData 下 6 个 JSON：plans.json / courses.json / important-days.json / settings.json / reminder-log.json / favorites.json
 * - 原子写：先写 *.tmp 再 fs.renameSync
 * - 人类可读 2 空格缩进；version 字段
 * - V2：settings.theme 主题字段（读取逐字段兜底）；favorites.json 格言收藏（原子写）
 */
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { app } from 'electron'
import type {
  CourseEntry,
  DayPickState,
  DisciplineCatalog,
  DisciplineRankings,
  DisciplineTier,
  FavoriteRecord,
  FocusDayLog,
  HolidayDay,
  HolidayFile,
  HolidayKind,
  HolidaySnapshot,
  ImportantDay,
  PeriodMapping,
  PhotoCacheEntry,
  PinState,
  PlanEntry,
  Settings,
  TermSettings,
  ThemeSettings,
  University,
  UniversityBrandOverride,
  UniversityBrandOverrides,
  UniversityLibrary,
  UniversityState,
  NewUniversityInput,
  Weekday
} from '../src/types'
import { isValidDateStr } from '../src/lib/dateUtils'
import { normalizePhotoIndex } from '../src/lib/photoIndex'
import { FALLBACK_BRAND } from '../src/lib/brand'
import { applyBrandOverride } from '../src/lib/brandOverride'
import { composeHolidaySnapshot, normalizeHolidayFile } from '../src/lib/holiday'
import { readUiPrefs } from './uiPrefs'
import { termWeekBounds } from '../src/lib/termWeek'
import { buildIdCandidate, ensureUniqueId, isValidUniversityId } from '../src/lib/universityId'
import { shouldUpgradeLibrary } from '../src/lib/universityRevision'
import {
  invalidateFieldDeclarations,
  reconcileFieldStatusOnWrite,
  trackedFieldValuesEqual,
} from '../src/lib/universityFieldMutations'
import {
  DEFAULT_DISCIPLINE_CODE,
  findDiscipline,
  normalizeDisciplineCatalog,
  normalizeFieldDirections,
  tierOf
} from '../src/lib/discipline'

/** 默认专业代码（零迁移归属；与 src/lib/discipline 同源，不另造常量） */
export { DEFAULT_DISCIPLINE_CODE }

export interface FiredRecord {
  key: string
  ts: number
}

const DATA_VERSION = 1

// ===================== V3 · 院校 / 学期独立 JSON（硬约束 C1：绝不进 settings.json）=====================

/** 默认学期设置：2026-09-07 开学（周一），18 周 */
export const DEFAULT_TERM: TermSettings = {
  startDate: '2026-09-07',
  weeks: 18,
  updatedAt: ''
}

/** 学期周数合法区间 */
export const MIN_TERM_WEEKS = 1
export const MAX_TERM_WEEKS = 30

/**
 * V3 增量：用户手填院校配色的覆盖层。
 * 独立 JSON（university-brand-overrides.json），绝不写入 universities.json ——
 * 否则用户下次导入新院校库 JSON 时手填色号会被整体替换冲掉。
 * 结构：{ "<universityId>": { "primary": "#RRGGBB" | null, "secondary": "#RRGGBB" | null } }
 */
export type { UniversityBrandOverride, UniversityBrandOverrides }

/** 合法 6 位 hex 色号（与 lib/brand 的 normalizeHex 6 位分支一致；此处只接受 #RRGGBB） */
const BRAND_HEX_RE = /^#[0-9a-fA-F]{6}$/

/**
 * 覆盖层归一化：脏数据一律剔除，保证写盘内容干净。
 * 规则：非对象 → {}；逐条只保留 id 为非空字符串、且 primary / secondary
 * 为合法 #RRGGBB 或 null 的条目（undefined / 非法 hex / 其他类型全部丢弃）。
 */
export function normalizeBrandOverrides(raw: unknown): UniversityBrandOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: UniversityBrandOverrides = {}
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof id !== 'string' || id.trim() === '') continue
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const v = value as Record<string, unknown>
    const primary = typeof v.primary === 'string' && BRAND_HEX_RE.test(v.primary) ? v.primary : null
    const secondary = typeof v.secondary === 'string' && BRAND_HEX_RE.test(v.secondary) ? v.secondary : null
    // 两个字段都为 null（即无任何有效覆盖）→ 不保留该条目，避免脏键堆积
    if (primary === null && secondary === null) continue
    out[id] = { primary, secondary }
  }
  return out
}

/** 空 pin 状态 */
export const EMPTY_PIN: PinState = {
  universityId: null,
  duration: null,
  pinnedOn: null,
  expiresOn: null
}

/** 院校状态默认值 */
export function defaultUniversityState(): UniversityState {
  return {
    version: DATA_VERSION,
    pin: { ...EMPTY_PIN },
    photos: [],
    lastPhotoAttemptOn: {},
    photoIndex: {},
    lastLibraryUpdatedAt: null,
    lastQsRefreshedYear: null,
    qsRefreshDue: false
  }
}

/**
 * 随包分发的种子资源路径（public/universities.json → vite 复制到 dist/）
 * 主选：app.getAppPath()/public（dev）或 /dist（prod）；备选：cwd/public（便于测试与源码运行）
 */
export function getSeedPath(rel: string): string {
  const base = app.isPackaged ? path.join(app.getAppPath(), 'dist') : path.join(app.getAppPath(), 'public')
  const primary = path.join(base, rel)
  if (fs.existsSync(primary)) return primary
  const fallback = path.resolve(process.cwd(), 'public', rel)
  return fs.existsSync(fallback) ? fallback : primary
}

/**
 * V4.19：用户可写覆盖层路径 —— `userData/data/<rel>`（与 StoreService.dir 同址）。
 *
 * ★ 为什么需要它（packaged 态的硬约束）：
 *   随包种子 `dist/**` 会被 electron-builder 打进 `app.asar`，**asar 内只读**。
 *   任何「需要落盘」的数据文件都不可能写回种子路径 —— 只能写userData，
 *   读取时按「覆盖层优先 → 种子回退」解析。这样应用升级换新种子后，
 *   用户已确认写入的数据不会被新种子覆盖（种子只读政策，见 electron-builder.yml）。
 *
 * 覆盖层文件**不存在是正常状态**（用户还没确认写入过任何数据），
 * 读链必须能干净回退到种子，不得报错。
 */
export function getUserDataPath(rel: string): string {
  return path.join(app.getPath('userData'), 'data', rel)
}

/**
 * 读取链解析：**userData 覆盖层优先 → 种子回退**。
 * 只用于「用户可能确认写入过」的数据文件；纯只读种子（disciplines.json /
 * holidays-cn.json / universities.json）继续走 getSeedPath，不进覆盖层。
 */
export function resolveReadablePath(rel: string): string {
  const override = getUserDataPath(rel)
  return fs.existsSync(override) ? override : getSeedPath(rel)
}

/**
 * V4.1 · 写盘前剥离**瞬态**字段。
 *
 * 为什么要「结构性剥离」而不是靠调用方自觉：
 *   `deletable` 由 `uni:list` 注入到返回对象上，若某条路径把这个对象原样喂回
 *   `writeUniversities`（例如 uni:replaceAll），它就会永久写进用户的院校库文件，
 *   变成一个再也不会被刷新的脏字段。normalizeLibrary 不剔除未知字段，所以必须在这里挡。
 *
 * ★ `userAdded` 是**持久化真值**（用户自建 / 导入标记），绝不能剥。
 */
function stripTransientFields(u: University): University {
  if (!u || typeof u !== 'object' || !('deletable' in u)) return u
  const { deletable: _drop, ...rest } = u
  return rest as University
}

/** V4.1 · 返回「删掉指定键」的浅拷贝；键不存在时原样返回（不制造新对象） */
function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!record || typeof record !== 'object' || !(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

/**
 * V4.2 · 由院校列表重算 rotation 派生快照。
 *
 * 抽成独立纯函数的原因：`rotation.{poolSize, libraryOnly, excluded}` 是**派生值**，
 * 有两条路径必须用**同一份**算法重算，否则两处口径会漂移：
 *   ① `setUniversityRotation`（用户拨开关）
 *   ② 种子覆盖用户库的迁移（见 readUniversityLibrary）
 * 而 `buildTodayUniversity` 直接把 `poolSize` 显示给用户，算错就是界面上的错误数字。
 *
 * @param list 全库条目（已含最新inRotation）
 * @param prevFallbackBrand 上一份rotation 的兜底色；缺省用统一中性蓝
 */
export function computeRotation(
  list: University[],
  prevFallbackBrand?: string
): NonNullable<UniversityLibrary['rotation']> {
  const pool = list.filter((u) => u.inRotation === true)
  return {
    poolSize: pool.length,
    libraryOnly: list.length - pool.length,
    excluded: list.filter((u) => u.inRotation !== true).map((u) => u.id),
    fallbackBrand: prevFallbackBrand ?? FALLBACK_BRAND
  }
}

/**
 * V4.2 · 合并「种子 + 用户自建院校」。
 *
 * 覆盖时以**种子为基底**，把用户库里 `userAdded === true` 的条目追加进去。
 * 两条细则：
 *   - id 已在种子中 → 跳过（用户那份是种子条目的陈旧副本，保留种子版即可，否则会出现两所同名院校）
 *   - 非 userAdded 的用户库条目**一律不保留**：它们本来就是旧种子物化出来的，
 *     保留等于让被官方删除/改名的院校永远赖在用户库里，那正是本次迁移要消灭的问题
 *
 * 导出为纯函数便于单测（它决定哪些用户数据能活下来）。
 */
export function mergeUserAddedUniversities(seedList: University[], userList: University[]): University[] {
  const seedIds = new Set(seedList.filter((u) => u && typeof u.id === 'string').map((u) => u.id))
  const extra = userList.filter(
    (u) => u && typeof u.id === 'string' && u.userAdded === true && !seedIds.has(u.id)
  )
  return [...seedList, ...extra]
}

/**
 * 读取当前专业种子院校的 id 集合；种子缺失 / 损坏返回 null（调用方据此退化判定）。
 */
export function readSeedUniversityIds(code: string = DEFAULT_DISCIPLINE_CODE): Set<string> | null {
  const seed = readSeedLibrary(code)
  if (!seed || seed.universities.length === 0) return null
  return new Set(seed.universities.map((u) => u.id).filter((id) => typeof id === 'string'))
}

/**
 * V4.1 · 该条目可否被用户删除。
 *
 * 难点：种子院校会被 `readUniversityLibrary` **物化**进用户库文件，
 * 于是「读用户库文件」根本区分不出哪些是内置种子、哪些是用户自己加的。
 * 判定用两条互补的线索：
 *   ① `userAdded === true` —— 新增 / 导入路径显式打标（权威依据）
 *   ② 不在当前专业的种子 id 集合里 —— 覆盖**打标功能之前**就已存在的历史新增院校，
 *      以及通过「导入院校库 JSON」进来的外来数据（它们同样不在种子里，理应可删）
 * 两条都不满足 → 内置种子院校，不可删。种子不可读时（seedIds === null）只认 ①。
 */
export function isDeletable(u: University, seedIds: ReadonlySet<string> | null): boolean {
  if (!u || typeof u.id !== 'string') return false
  if (u.userAdded === true) return true
  if (!seedIds) return false
  return !seedIds.has(u.id)
}

/**
 * 2026-10-03 · 轮播池门槛：第四轮学科评估为 C / C- 档的院校不参与每日自动轮换。
 *
 * 为什么卡 C 档而不是 B+：按 B+ 门槛会把西北工业大学（0810，BCMR2026 A+ 全国第 10）、
 * 西南交通大学（0816，BCMR 全国第 5）这类本科专业榜强势院校误伤，用户 2026-10-03
 * 拍板收窄为「只卡 C 档」。C+ 视为可接受（西安科技大学、北京建筑大学均为 C+，仍在池内）。
 *
 * 语义边界（重要）：
 *   - **只管轮播池，不管是否入库**。被判中的院校仍留在院校库中，仍可手动「设为当前」，
 *     图片裁切工具也能正常配图。
 *   - `disciplineLevel === null`（未出现在第四轮官方名单中）**不设限**。0839 网络空间安全
 *     全库 31 所都是 null，若把 null 视为不达标会让该库池直接归零。
 *   - 用户自建院校的 `disciplineLevel` 由 `addUniversity` 硬编码为 null，天然豁免。
 *
 * @returns true = 低于门槛，不允许进入轮播池
 */
export function isBelowRotationGate(u: Pick<University, 'disciplineLevel'> | null | undefined): boolean {
  if (!u) return false
  return u.disciplineLevel === 'C' || u.disciplineLevel === 'C-'
}

/**
 * 单条院校的**数组字段兜底**。
 *
 * ★ 为什么需要这一层（V4.32 · 多专业扩展）：
 *   `src/types.ts` 的类型契约是 `strengths: string[]` / `links: UniversityLink[]`，
 *   而消费点 `src/components/v3/UniversityHeroCard.tsx` 直接读
 *   `uni.strengths.length` 与 `uni.links.length`。
 *   若某条数据的这两个字段是 `null`（旧种子、脚本合成的占位符、用户导入的外来 JSON
 *   都可能如此），渲染时会抛 `TypeError: Cannot read properties of null (reading 'length')`
 *   —— **院校主卡片直接崩溃**，不是"内容变薄"。
 *
 * ★ 为什么不能只靠修种子：种子会被 `uni:replaceAll` 导入的外来数据、
 *   以及历史遗留的用户库覆盖；只要有一条脏数据进来，同样的崩溃会复现。
 *   ⇒ 数据层（assemble 脚本写 `[]`）+ 运行时层（本函数兜底）**两道防线**。
 *
 * ★ 只兜底「必须是数组」的两个字段，不动其它字段 ——
 *   enName / motto / location / brand 等的 `null` 是类型契约允许的（缺失即省略显示）。
 */
function normalizeUniversityArrayFields(u: University): University {
  const strengths = Array.isArray(u.strengths) ? u.strengths : []
  const links = Array.isArray(u.links) ? u.links : []
  if (strengths === u.strengths && links === u.links) return u
  return { ...u, strengths, links }
}

/** 院校库归一化：剔除结构非法的条目，保证 universities 一定是数组 */
// A newer bundled revision can replace built-in fields, including edits made
// outside the UI. Keep the exact local bytes first, without replacing a backup.
function preserveLibraryBeforeUpgrade(file: string, expected: UniversityLibrary): boolean {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1) return false
    const original = fs.readFileSync(file)
    const parsed = JSON.parse(original.toString('utf8'))
    if (!Array.isArray(parsed.universities) || parsed.universities.length !== expected.universities.length ||
        JSON.stringify(normalizeLibrary(parsed)) !== JSON.stringify(expected)) return false
    const backup = file + '.before-seed-' + createHash('sha256').update(original).digest('hex') + '.bak'
    if (!fs.existsSync(backup)) {
      const fd = fs.openSync(backup, 'wx', 0o600)
      try {
        fs.writeFileSync(fd, original)
        fs.fsyncSync(fd)
      } finally { fs.closeSync(fd) }
    }
    const saved = fs.lstatSync(backup)
    return saved.isFile() && saved.nlink === 1 && saved.size === original.length &&
      fs.readFileSync(backup).equals(original) && fs.readFileSync(file).equals(original)
  } catch {
    return false
  }
}

function normalizeLibrary(raw: unknown): UniversityLibrary {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<UniversityLibrary>
  const list = Array.isArray(obj.universities) ? obj.universities : []
  const universities = list
    .filter(
      (u): u is University => !!u && typeof u === 'object' && typeof u.id === 'string' && typeof u.name === 'string'
    )
    .map(normalizeUniversityArrayFields)
  // V4：专业归属 / 收录口径 / 前沿方向透传（仅在原文件存在对应节时才写键，避免给文件引入空键）
  const disc = (obj.discipline && typeof obj.discipline === 'object' ? obj.discipline : null) as {
    code?: unknown
    name?: unknown
    majorName?: unknown
  } | null
  const scope = obj.scope && typeof obj.scope === 'object' && !Array.isArray(obj.scope) ? obj.scope : undefined
  return {
    version: typeof obj.version === 'string' ? obj.version : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    // V4.2：libRevision 可比较（决定种子覆盖）；revision 是散文变更日志，仅透传给人看
    ...(typeof obj.libRevision === 'string' && obj.libRevision.trim() !== ''
      ? { libRevision: obj.libRevision.trim() }
      : {}),
    revision: typeof obj.revision === 'string' ? obj.revision : undefined,
    source: obj.source && typeof obj.source === 'object' ? obj.source : undefined,
    fieldNotes: obj.fieldNotes && typeof obj.fieldNotes === 'object' ? obj.fieldNotes : undefined,
    rotation: obj.rotation && typeof obj.rotation === 'object' ? obj.rotation : undefined,
    displayRules: obj.displayRules && typeof obj.displayRules === 'object' ? obj.displayRules : undefined,
    ...(disc && typeof disc.code === 'string' && disc.code !== ''
      ? {
          discipline: {
            code: disc.code,
            name: typeof disc.name === 'string' ? disc.name : '',
            majorName: typeof disc.majorName === 'string' ? disc.majorName : ''
          }
        }
      : {}),
    ...(scope ? { scope } : {}),
    ...(obj.fieldDirections !== undefined ? { fieldDirections: normalizeFieldDirections(obj.fieldDirections) } : {}),
    universities
  }
}

/**
 * 读取种子院校库（public/universities-<code>.json；默认专业回退 public/universities.json）。
 * 缺失或损坏返回 null。
 */
export function readSeedLibrary(code: string = DEFAULT_DISCIPLINE_CODE): UniversityLibrary | null {
  const names = [
    `universities-${code}.json`,
    ...(code === DEFAULT_DISCIPLINE_CODE ? ['universities.json'] : [])
  ]
  for (const name of names) {
    try {
      const seedPath = getSeedPath(name)
      if (!fs.existsSync(seedPath)) continue
      const parsed = JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as unknown
      const lib = normalizeLibrary(parsed)
      if (lib.universities.length > 0) return lib
    } catch {
      /* 单个种子损坏 → 继续试下一个候选 */
    }
  }
  return null
}

/** 归一化单条图片缓存索引；非法返回 null */
function normalizePhotoEntry(raw: unknown): PhotoCacheEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Partial<PhotoCacheEntry>
  if (typeof p.universityId !== 'string' || typeof p.absPath !== 'string') return null
  return {
    universityId: p.universityId,
    kind: p.kind === 'emblem' ? 'emblem' : 'photo',
    fileName: typeof p.fileName === 'string' ? p.fileName : path.basename(p.absPath),
    absPath: p.absPath,
    sourceUrl: typeof p.sourceUrl === 'string' ? p.sourceUrl : '',
    attribution: typeof p.attribution === 'string' ? p.attribution : '',
    license: typeof p.license === 'string' ? p.license : '',
    bytes: typeof p.bytes === 'number' && Number.isFinite(p.bytes) ? p.bytes : 0,
    savedAt: typeof p.savedAt === 'string' ? p.savedAt : ''
  }
}

/**
 * 归一化「当日手动切换院校」记录（V3.2 终审 C）
 * 与 pin 解耦：传入 today 时做日作用域判定（date !== today 即失效）；
 * 不传 today 时只做结构校验（供 normalizeUniversityState 落盘用）。
 */
export function normalizeDayPick(raw: unknown, today?: string): DayPickState | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Partial<DayPickState>
  if (typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) return null
  if (typeof p.universityId !== 'string' || p.universityId === '') return null
  if (typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) && p.date !== today) return null
  return { date: p.date, universityId: p.universityId }
}

/** 院校状态归一化：脏数据逐字段兜底，绝不抛错 */
export function normalizeUniversityState(raw: unknown): UniversityState {
  const base = defaultUniversityState()
  if (!raw || typeof raw !== 'object') return base
  const s = raw as Partial<UniversityState>
  const pin = (s.pin && typeof s.pin === 'object' ? s.pin : {}) as Partial<PinState>
  const attempts: Record<string, string> = {}
  if (s.lastPhotoAttemptOn && typeof s.lastPhotoAttemptOn === 'object') {
    for (const [k, v] of Object.entries(s.lastPhotoAttemptOn)) {
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) attempts[k] = v
    }
  }
  return {
    version: typeof s.version === 'number' && Number.isFinite(s.version) ? s.version : base.version,
    pin: {
      universityId: typeof pin.universityId === 'string' ? pin.universityId : null,
      duration:
        pin.duration === '1d' || pin.duration === '3d' || pin.duration === '1w' || pin.duration === '1m' || pin.duration === 'forever'
          ? pin.duration
          : null,
      pinnedOn: typeof pin.pinnedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pin.pinnedOn) ? pin.pinnedOn : null,
      expiresOn: typeof pin.expiresOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(pin.expiresOn) ? pin.expiresOn : null
    },
    photos: Array.isArray(s.photos) ? s.photos.map(normalizePhotoEntry).filter((p): p is PhotoCacheEntry => p !== null) : [],
    lastPhotoAttemptOn: attempts,
    photoIndex: normalizePhotoIndex(s.photoIndex),
    lastLibraryUpdatedAt: typeof s.lastLibraryUpdatedAt === 'string' ? s.lastLibraryUpdatedAt : null,
    lastQsRefreshedYear:
      typeof s.lastQsRefreshedYear === 'number' && Number.isFinite(s.lastQsRefreshedYear) ? s.lastQsRefreshedYear : null,
    qsRefreshDue: typeof s.qsRefreshDue === 'boolean' ? s.qsRefreshDue : false,
    // 日作用域手动切换：此处只做结构校验（跨日失效由读取方 normalizeDayPick(x, today) 判定）
    dayPick: normalizeDayPick(s.dayPick)
  }
}

/** 学期设置归一化：日期非法 / 周数越界 → 回退 DEFAULT_TERM */
export function normalizeTerm(raw: unknown): TermSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TERM }
  const t = raw as Partial<TermSettings>
  const n = typeof t.weeks === 'number' && Number.isFinite(t.weeks) ? Math.round(t.weeks) : NaN
  const weeks = Number.isFinite(n) && n >= MIN_TERM_WEEKS && n <= MAX_TERM_WEEKS ? n : DEFAULT_TERM.weeks
  return {
    startDate: typeof t.startDate === 'string' && isValidDateStr(t.startDate) ? t.startDate : DEFAULT_TERM.startDate,
    weeks,
    updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : ''
  }
}

/**
 * 默认节次映射（V3.2 终审 A：作息 7 大节，与 src/App.tsx DEFAULT_PERIODS 完全一致）
 * ① 08:00-09:50 ② 10:10-12:00 ③ 12:10-14:00 ④ 14:10-16:00
 * ⑤ 16:20-18:10 ⑥ 19:00-20:50 ⑦ 21:00-21:50（暂无课 → 矮行）
 */
export const DEFAULT_PERIOD_TIMES: Settings['periodTimes'] = [
  { periods: [1, 2], start: '08:00', end: '09:50' },
  { periods: [3, 4], start: '10:10', end: '12:00' },
  { periods: [5, 6], start: '12:10', end: '14:00' },
  { periods: [7, 8], start: '14:10', end: '16:00' },
  { periods: [9, 10], start: '16:20', end: '18:10' },
  { periods: [11, 12], start: '19:00', end: '20:50' },
  { periods: [13, 14], start: '21:00', end: '21:50' }
]

/** 默认主题（V2 F21：渐变晨雾蓝 + 默认格言「自强不息」） */
export const DEFAULT_THEME: ThemeSettings = {
  bgType: 'gradient',
  gradientId: 'g1',
  customBgPath: undefined,
  customBgDark: false,
  motto: '自强不息',
  logoPath: undefined
}

const VALID_GRADIENT_IDS = ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'] as const

/** theme 字段归一化：非法字段逐字段兜底为默认值（读取与 settings:set 共用） */
export function normalizeTheme(raw: unknown): ThemeSettings {
  const t = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<ThemeSettings>
  return {
    bgType: t.bgType === 'image' ? 'image' : 'gradient',
    gradientId: (VALID_GRADIENT_IDS as readonly string[]).includes(t.gradientId ?? '') ? t.gradientId! : DEFAULT_THEME.gradientId,
    customBgPath: typeof t.customBgPath === 'string' && t.customBgPath.trim() !== '' ? t.customBgPath : undefined,
    customBgDark: typeof t.customBgDark === 'boolean' ? t.customBgDark : DEFAULT_THEME.customBgDark,
    motto: typeof t.motto === 'string' && t.motto.trim() !== '' ? t.motto.trim().slice(0, 50) : DEFAULT_THEME.motto,
    logoPath: typeof t.logoPath === 'string' && t.logoPath.trim() !== '' ? t.logoPath : undefined
  }
}

/** 'HH:MM' 时间格式（节次起止时间合法性的最低要求） */
const TIME_HHMM_RE = /^\d{1,2}:\d{2}$/

/**
 * 单条节次映射归一化（QA DEFECT-2 入口校验）：
 * - 必须是对象；start / end 必须是非空 'HH:MM' 字符串
 * - periods 若存在必须是「长度 ≥ 2 且前两项为数字」的数组（缺失时允许，由行号推导标签）
 * 任一不满足 → 返回 null（由调用方整体回落默认值）。
 */
export function normalizePeriodTime(raw: unknown): PeriodMapping | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const pt = raw as Partial<PeriodMapping>
  if (typeof pt.start !== 'string' || !TIME_HHMM_RE.test(pt.start)) return null
  if (typeof pt.end !== 'string' || !TIME_HHMM_RE.test(pt.end)) return null
  const periods = pt.periods
  if (periods !== undefined) {
    if (!Array.isArray(periods) || periods.length < 2) return null
    if (typeof periods[0] !== 'number' || typeof periods[1] !== 'number') return null
    if (!Number.isFinite(periods[0]) || !Number.isFinite(periods[1])) return null
  }
  return { periods: (periods ?? [0, 0]) as [number, number], start: pt.start, end: pt.end }
}

/**
 * 节次映射数组归一化（QA DEFECT-2 入口校验，P0-② 放开作息段数锁定）：
 * - 非数组 → 回落 DEFAULT_PERIOD_TIMES（7 段）
 * - 逐元素 normalizePeriodTime 校验：**任一元素非法 → 整体回落默认 7 段**
 *   （保留 DEFECT-2「脏数据不白屏、不静默丢弃有效段」的强保证，避免单条手滑删掉整张作息）
 * - 全部非法 / 空数组 → 回落 DEFAULT_PERIOD_TIMES
 * - **全元素合法 → 保留用户配置的实际段数（可为 5 / 8 / …）**，不再因「长度 ≠ 7」整体回退；
 *   渲染层与 CSS 均按实际行数动态渲染。
 * 保证渲染层拿到的 periodTimes 元素完整，脏数据根本到不了界面。
 */
export function normalizePeriodTimes(raw: unknown): Settings['periodTimes'] {
  if (!Array.isArray(raw)) return DEFAULT_PERIOD_TIMES
  const list: PeriodMapping[] = []
  for (const item of raw) {
    const pt = normalizePeriodTime(item)
    // 任一元素非法 → 整体回落默认 7 段（P0-② 下不再要求长度恰好为 7，但仍要求每段合法）
    if (pt === null) return DEFAULT_PERIOD_TIMES
    list.push(pt)
  }
  if (list.length === 0) return DEFAULT_PERIOD_TIMES
  // 全合法 → 保留实际段数（放开作息段数锁定）
  return list
}

export const DEFAULT_SETTINGS: Settings = {
  remindAdvanceMinutes: 10,
  soundEnabled: true,
  soundId: 'ding',
  trayEnabled: true,
  periodTimes: DEFAULT_PERIOD_TIMES,
  theme: { ...DEFAULT_THEME }
}

/** 原子写 JSON：先写 *.tmp 再 rename，2 空格缩进（导出供 uiPrefs.ts 复用，保持单一写盘实现） */
export function writeJsonAtomic(filePath: string, data: unknown): void {
  const text = JSON.stringify(data, null, 2)
  const tmpPath = `${filePath}.tmp`
  fs.writeFileSync(tmpPath, text, 'utf-8')
  try {
    fs.renameSync(tmpPath, filePath)
  } catch {
    // Windows 下并发读写同一文件 rename 可能失败（EPERM / EBUSY）：退化为直接写，保证数据一定落盘
    fs.writeFileSync(filePath, text, 'utf-8')
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true })
    } catch {
      /* 清理临时文件失败不影响主流程 */
    }
  }
}

/**
 * V4：证据库 public/discipline-rankings.json（72KB）的内存缓存 —— **按 mtimeMs 失效**。
 * 该文件每次调用都解析代价过高，故只在 mtime 变化时才重新解析；缺/损同样缓存为 null。
 */
let rankingsCache: { filePath: string; mtimeMs: number; data: DisciplineRankings | null } | null = null

/** 读取 JSON 文件；不存在或损坏时返回 fallback */
function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf-8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export class StoreService {
  private readonly dir: string
  private packagedCatalog?: DisciplineCatalog

  constructor() {
    this.dir = path.join(app.getPath('userData'), 'data')
    if (!fs.existsSync(this.dir)) {
      fs.mkdirSync(this.dir, { recursive: true })
    }
  }

  /** 存储根目录（渲染层"打开存储位置"用） */
  getDataDir(): string {
    return this.dir
  }

  private plansPath(): string {
    return path.join(this.dir, 'plans.json')
  }
  private coursesPath(): string {
    return path.join(this.dir, 'courses.json')
  }
  private daysPath(): string {
    return path.join(this.dir, 'important-days.json')
  }
  private settingsPath(): string {
    return path.join(this.dir, 'settings.json')
  }
  private firedLogPath(): string {
    return path.join(this.dir, 'reminder-log.json')
  }
  private favoritesPath(): string {
    return path.join(this.dir, 'favorites.json')
  }

  // ===== V3：universities / university-state / term（V4：按专业分文件）=====

  /**
   * 某 code 是否「归属 legacy 旧命名」。
   *
   * legacy 三个文件（`universities.json` / `university-state.json` /
   * `university-brand-overrides.json`）是 V3 时代的**单一**全局文件，V3 没有专业概念，
   * 所以它们天然归属于 V4 的**默认专业**（目录 `defaultCode`，实测 0810）。
   * 因此「哪些专业有资格回退读 legacy」的判据是「该 code 就是默认专业」。
   */
  private isLegacyOwnerCode(code: string): boolean {
    // 目录损坏时 defaultCode 会回落成 DEFAULT_DISCIPLINE_CODE('0000')，
    // 此时 readCurrentDisciplineCode() 也只会返回 '0000'，两者天然自洽；
    // 故 '0000' 显式列出即可覆盖「目录损坏」这条兜底路径（沿用 V3 旧行为）。
    if (code === DEFAULT_DISCIPLINE_CODE) return true
    return code === this.readDisciplineCatalog().defaultCode
  }

  /**
   * V4 · 按专业分文件的候选链。
   *
   * `[0]` 恒为**新命名**（唯一写入目标）；`[1]` 为 legacy 旧命名，**只读不写、
   * 永不删除、永不产 .bak**。
   *
   * ★★ legacy 进链是一个**合取条件**，两个条件缺一不可：
   *
   *   ① 当前专业的新命名文件**尚不存在**（这个专业还没有自己的数据文件）
   *   ② 该 code 是**目录默认专业**（`isLegacyOwnerCode`，见上）
   *
   * **为什么不能只看条件 ①**：`readCurrentDisciplineCode()` 在任何正常情况下都返回
   * 0810/0812/0816/0839 之一（目录里根本没有 '0000' 条目），而新用户首次运行 V4 时
   * **任何专业的**新命名文件都不存在。若只判 ①，则 0812/0816/0839 用户也会去读
   * V3 的全局 legacy 文件 —— 那份数据属于默认专业，会跨专业污染别人的院校库，
   * 直接破坏「按专业隔离」这条硬约束。
   *
   * **为什么 V3 老用户升级时这个条件恰好成立**：V3 老用户的 userData/data/ 下只有
   * legacy 三件套，**既没有 `discipline.json`（`readCurrentDisciplineCode()` 回落到
   * 目录 defaultCode = 0810），也没有 `universities-0810.json`**（那是 V4 首次写时才
   * 物化出来的）。于是 code=0810 同时满足 ①② → 能读到自己的 pin / 手填配色 / 自建院校。
   * 而一旦他执行任意写操作，`writeUniversities` 等只写 `paths[0]`（新命名），
   * `universities-0810.json` 出现 → 条件 ① 不再成立 → 此后**不再读旧文件**，
   * 「读旧写新」的平滑迁移就此自然完成，且全程不删旧文件、不产 .bak。
   */
  private disciplineAware(base: string, code: string, legacy: string): string[] {
    const primary = path.join(this.dir, `${base}-${code}.json`)
    // 条件 ①：新命名文件尚不存在（已存在 → 该专业已迁移过，不再读旧文件）
    if (fs.existsSync(primary) || !this.isLegacyOwnerCode(code)) return [primary]
    return [primary, path.join(this.dir, legacy)]
  }

  /**
   * 写入目标：**恒为**新命名的 `paths[0]`，与读候选链是否含 legacy 无关。
   *
   * 单独抽出来的目的是把「读」与「写」的语义钉死：读可以回退，写绝不回退。
   * 任何时候都不写 legacy 文件、不删 legacy 文件、不产 .bak（零迁移铁律）。
   */
  private disciplineWritePath(base: string, code: string): string {
    return path.join(this.dir, `${base}-${code}.json`)
  }

  /** 院校库候选链（ universities-<code>.json → 仅 DEFAULT 时 universities.json ） */
  private universityLibraryPaths(code: string): string[] {
    return this.disciplineAware('universities', code, 'universities.json')
  }
  /** 院校状态候选链（ university-state-<code>.json → 仅 DEFAULT 时 university-state.json ） */
  private universityStatePaths(code: string): string[] {
    return this.disciplineAware('university-state', code, 'university-state.json')
  }
  /** 手填配色覆盖层候选链（ university-brand-overrides-<code>.json → 仅 DEFAULT 时 university-brand-overrides.json ） */
  private brandOverridePaths(code: string): string[] {
    return this.disciplineAware('university-brand-overrides', code, 'university-brand-overrides.json')
  }
  /** 当前专业：唯一文件，不按学科分 */
  private disciplineCodePath(): string {
    return path.join(this.dir, 'discipline.json')
  }

  private termPath(): string {
    return path.join(this.dir, 'term.json')
  }
  /**
   * V4：用户节假日覆盖文件 userData/data/holidays.json。
   * 设计铁律：**开箱即用时不存在** —— 只读种子、零拷贝、零写盘；
   * 仅当用户改动（setHolidayOverride）时才创建，避免「首次读取即冻结快照」，
   * 否则种子升级（新版带来 2027 数据）会被旧文件里的空 years 永久盖住。
   */
  private holidaysPath(): string {
    return path.join(this.dir, 'holidays.json')
  }

  /**
   * 院校库（含 version / displayRules / rotation / discipline / scope / fieldDirections 元信息）。
   *
   * 候选链（首个「归一化后 universities.length > 0」者胜出）：
   *   ① userData/data/universities-<code>.json
   *   ② userData/data/universities.json（**仅当** ① 不存在**且** code 是目录默认专业，见 disciplineAware）
   *   ③ public/universities-<code>.json（种子）
   *   ④ public/universities.json（种子，仅 code === DEFAULT）
   * 命中 ①② → 直接返回，不写盘；命中 ③④ → 照原实现物化到 ①；四个候选全空 → 空壳，不写盘、不抛错。
   *
   * ## V4.2 · 种子版本更高时自动迁移（本次新增）
   *
   * 原来「命中 ①② 就永远返回那份文件」导致**改 public 种子对老用户 0 生效**：
   * 种子只在首次读取时被物化一次，之后再不参与判断。
   * 现在命中 ① 时会比对`libRevision`：
   *   -种子版本更高 → 用种子覆盖 ①，并**合并保留**用户自建院校（`userAdded`）+重算 rotation
   *   - 否则 → 维持原样返回（用户自己拨过开关的库不能被种子冲掉）
   * 比较逻辑见 src/lib/universityRevision.ts的 `shouldUpgradeLibrary`。
   *
   * ★ **只在候选 ① 上迁移，候选 ②（legacy）绝不迁移**。两个理由：
   *   ① 零迁移铁律：legacy 是 V3 时代的文件，「读 legacy 只读不写、不建新命名文件」有冻结断言
   *      （tests/qa/qa-v4-legacy-real-entry.test.ts）。在这里写盘会直接把它打红。
   *   ② legacy 与新命名文件是两条不同的血脉；V3 老用户会在**首次写操作**时由
   *      `writeUniversities` 平滑迁移到 ①，此后 ① 上的版本比较自然接管。
   *   —— 即：V3 老用户要「先写一次」才开始享受种子升级，这是既有设计的延续，不在本轮改动范围。
   *
   * ★ pin 锁定不受影响：pin 存在另一个文件（university-state-<code>.json），
   *   本方法只写院校库文件，绝不碰 state。
   */
  readUniversityLibrary(code?: string): UniversityLibrary {
    const c = code ?? this.readCurrentDisciplineCode()
    const paths = this.universityLibraryPaths(c)
    for (let i = 0; i < paths.length; i += 1) {
      const raw = readJson<unknown>(paths[i], null)
      if (raw === null) continue
      const parsed = normalizeLibrary(raw)
      if (parsed.universities.length === 0) continue
      // 候选 ①：唯一允许触发种子覆盖的候选（legacy 见上方说明）
      if (i === 0) {
        const migrated = this.migrateLibraryFromSeedIfNewer(c, parsed)
        if (migrated) return migrated
      }
      return parsed
    }
    const seed = readSeedLibrary(c)
    if (seed) {
      // 种子物化恒写新命名（绝不写 legacy）
      writeJsonAtomic(this.disciplineWritePath('universities', c), seed)
      return seed
    }
    return { version: '', updatedAt: '', universities: [] }
  }

/**
   * V4.2 · 该用户库能否被种子安全覆盖（迁移前的**安全闸门**）。
   *
   * 判据：库里**不存在**「种子里没有、且又没打 `userAdded` 标」的条目。
   * 换句话说，只有「这份库完全由种子物化而来（外加用户自建条目）」时才允许覆盖。
   *
   * ★ 为什么必须有这道闸门（这是实测踩到的坑，不是假想）：
   *   用户可以走 `uni:replaceAll` 导入一整套外来 JSON，或手工编辑院校库。
   *   那种库里必然含有种子从未收录的院校（既无 `userAdded` 标，也不属于任何种子专业库）。
   *   若无差别覆盖，用户这批数据会被**静默删除** —— 而且本项目最忌讳的就是「静默丢数据」。
   *   这类库我们无法与「老用户从旧种子物化出来的库」区分开，所以一律**保守放行 = 不覆盖**。
   *
   * 宁可漏覆盖（用户手动重装一次即可）也不能误删用户数据：这两个错误不对称。
   *
   * @param userList 用户库条目
   * @param seedIdSet 种子条目 id 集合
   */
  private isLibraryOverwritableBySeed(userList: University[], seedIdSet: ReadonlySet<string>): boolean {
    return !userList.some(
      (u) => u && typeof u.id === 'string' && u.userAdded !== true && !seedIdSet.has(u.id)
    )
  }

  /**
   * V4.2 · 种子 libRevision 更高时用种子覆盖用户库，返回合并后的新库（不覆盖则返回 null）。
   *
   * 覆盖时**显式重算 rotation** 并直接写盘，而不是走 `writeUniversities`：
   * 后者的 meta 来自 `readLibraryMeta`，会把用户库的旧 meta（含旧 rotation）当基底，
   * 只有显式传第三参才能压住 —— 这正是 `setUniversityRotation` 用的同一个机制。
   *
   * 三道闸门任一不通过即放弃覆盖（返回 null，调用方维持返回 userLib）：
   *   ① 种子读不到 / 没有可比较的 libRevision
   *   ② 种子版本不高于用户库版本
   *   ③ `isLibraryOverwritableBySeed` 判定库里含有「非种子且未打标」的条目（用户自己写的库）
   *
   * @param code 当前专业
   * @param userLib 用户库（候选① 的内容）
   * @returns 合并后的库；若不需要迁移返回 null（调用方维持返回 userLib）
   */
  private migrateLibraryFromSeedIfNewer(code: string, userLib: UniversityLibrary): UniversityLibrary | null {
    const seed = readSeedLibrary(code)
    if (!seed) return null
    if (!shouldUpgradeLibrary(seed.libRevision, userLib.libRevision)) return null

    // 闸门③：库里含有「种子没有、用户也没打 userAdded 标」的条目 → 那是用户自己写的库，不动
    const seedIds = new Set(seed.universities.map((u) => u.id))
    // 测绘旧种子的 ecust 对应东华理工，仅匹配该专业的原校名。
    const previous = code === '0816' ? userLib.universities.map(u =>
      !u.userAdded && u.id === 'ecust' && u.name === '东华理工大学' ? { ...u, id: 'ecut' } : u
    ) : userLib.universities
    if (new Set(previous.map(u => u.id)).size !== previous.length) return null
    if (!this.isLibraryOverwritableBySeed(previous, seedIds)) return null

    // Never discard a custom record to make room for a new built-in ID.
    if (previous.some(u => u.userAdded === true && seedIds.has(u.id))) return null
    const prior = new Map(previous.map(u => [u.id, u]))
    const refreshed = seed.universities.map(u => {
      const choice = prior.get(u.id)?.inRotation
      return typeof choice === 'boolean' ? { ...u, inRotation: choice && !isBelowRotationGate(u) } : u
    })
    const merged = mergeUserAddedUniversities(refreshed, previous)
    if (!preserveLibraryBeforeUpgrade(this.disciplineWritePath('universities', code), userLib)) {
      console.warn('[uni] 院校库原件无法安全备份，已保留原库并暂停本次升级')
      return null
    }
    // 兜底色沿用用户库里既有的值（用户可能通过 uni:importFile 导入过自定义兜底色）
    const rotation = computeRotation(merged, userLib.rotation?.fallbackBrand)
    const next: UniversityLibrary = {
      ...seed,
      updatedAt: new Date().toISOString().slice(0, 10),
      rotation,
      // stripTransientFields：deletable 是 ui 层注入的瞬态字段，绝不能随覆盖写进磁盘
      universities: merged.map(stripTransientFields)
    }
    if (previous.some((u, i) => u.id !== userLib.universities[i].id)) {
      const state = this.readUniversityState(code)
      if (state.pin.universityId === 'ecust') state.pin.universityId = 'ecut'
      for (const photo of state.photos) if (photo.universityId === 'ecust') photo.universityId = 'ecut'
      for (const index of [state.photoIndex, state.lastPhotoAttemptOn]) {
        if ('ecust' in index) {
          index.ecut ??= index.ecust
          delete index.ecust
        }
      }
      this.writeUniversityState(state, code)
    }
    writeJsonAtomic(this.disciplineWritePath('universities', code), next)
    console.info(
      `[uni] 院校库已从种子升级：专业 ${code} libRevision ${String(userLib.libRevision)} → ${String(seed.libRevision)}，` +
        `院校 ${userLib.universities.length} → ${next.universities.length}（保留自建 ${next.universities.length - seed.universities.length} 所）`
    )
    return next
  }

  /**
   * 取「元信息」用于写盘合并：只看**首个存在且可解析**的候选（不看是否为空库），
   * 保证即使用户刚把库清空（universities: []），meta（含 discipline / scope / fieldDirections）也不丢。
   */
  private readLibraryMeta(code: string): UniversityLibrary {
    for (const p of this.universityLibraryPaths(code)) {
      const raw = readJson<unknown>(p, null)
      if (raw === null) continue
      return normalizeLibrary(raw)
    }
    return readSeedLibrary(code) ?? { version: '', updatedAt: '', universities: [] }
  }

  /** 院校列表（设置页表格数据源：当前专业全库，含 inRotation=false） */
  readUniversities(code?: string): University[] {
    return this.readUniversityLibrary(code).universities
  }

  /**
   * 整体替换院校列表（保留 version / displayRules / rotation / discipline / scope / fieldDirections 元信息）。
   * 一律写新命名（候选①）。
   *
   * @param rotationOverride 仅 `setUniversityRotation` 传入：用户显式改轮换开关时，
   *   rotation 元信息（poolSize / libraryOnly / excluded）必须跟着变，否则主界面
   *   `TodayUniversity.poolSize` 会显示过期数字。**默认 undefined = 沿用磁盘 meta**，
   *   这样 `uni:importFile` 导入外来 JSON 时不会把导入方的池规模口径覆盖成本地口径。
   */
  writeUniversities(
    list: University[],
    code?: string,
    rotationOverride?: NonNullable<UniversityLibrary['rotation']>
  ): void {
    const c = code ?? this.readCurrentDisciplineCode()
    const meta = this.readLibraryMeta(c)
    const previousById = new Map(
      (Array.isArray(meta.universities) ? meta.universities : [])
        .filter((item) => item && typeof item.id === 'string')
        .map((item) => [item.id, item] as const)
    )
    const source = Array.isArray(list) ? list : []
    const brandOverrides = this.readBrandOverrides(c)
    const safeList = source.map((item) => {
      const previous = previousById.get(item.id)
      if (!previous) return reconcileFieldStatusOnWrite(undefined, item)
      // 设置页拿到的列表已套用品牌覆盖层，而内部写回（轮换/增删）拿的是库内原值。
      // 两种来源中只要有一种与入参品牌一致，就视为用户未改品牌，避免整库回存时误失效。
      const comparablePrevious = trackedFieldValuesEqual(previous, item, 'brand')
        ? previous
        : applyBrandOverride(previous, brandOverrides)
      return reconcileFieldStatusOnWrite(comparablePrevious, item)
    })
    this.persistUniversityList(safeList, c, meta, rotationOverride)
  }

  /** 仅系统维护动作可绕过对账（例如人工配色覆盖后主动将品牌声明降级）。 */
  private persistUniversityList(
    list: University[],
    c: string,
    meta: UniversityLibrary,
    rotationOverride?: NonNullable<UniversityLibrary['rotation']>
  ): void {
    const next: UniversityLibrary = {
      ...meta,
      ...(rotationOverride ? { rotation: rotationOverride } : {}),
      updatedAt: new Date().toISOString().slice(0, 10),
      universities: (Array.isArray(list) ? list : []).map(stripTransientFields)
    }
    writeJsonAtomic(this.disciplineWritePath('universities', c), next)
  }

  /** 院校状态（pin / 图片缓存索引 / 年度更新标记）；候选链首个存在且可解析者胜出，全缺/损 → 默认值 */
  /**
   * V3.4 · 追加一所院校到当前专业的用户库。
   *
   * 为什么是 StoreService 的方法而不是散在 ipc.ts：这一步需要
   *   「读库存 → 生成唯一 id → 补齐全字段 → 整体写回」的原子序列，
   *   拆到 IPC 层容易让事务性丢失（例如读到旧库后被别的操作覆盖）。
   *
   * ★ 必须先 `readUniversities()`：它会在命中种子时把种子**物化**到用户库，
   *   保证我们基于一个"真实存在的库"做追加，而不是空中楼阁式的内存数据。
   *
   * id 冲突**不报错**，自动加 -2 / -3 后缀（见 ensureUniqueId），
   * 最终 id 通过返回值回给界面明确展示。
   *
   * @returns 实际落库的完整院校对象（含最终 id）
   * @throws 中文错误：院校名称不能为空 / 缺少英文名称 / id 形态非法 / id 超长
   */
  addUniversity(input: NewUniversityInput, code?: string): University {
    if (!input || typeof input !== 'object') throw new Error('院校数据不能为空')
    const name = String(input.name ?? '').trim()
    if (name === '') throw new Error('院校名称不能为空')

    // 生成一个形态合法的候选 id（手填优先 → 英文名派生；缺失时抛中文错误）
    const baseId = buildIdCandidate({ id: input.id, enName: input.enName })
    if (!isValidUniversityId(baseId)) {
      throw new Error(
        '院校 id 只允许英文字母开头，且只能包含字母 / 数字 / 连字符（用于图片文件名 <id>-photo-1.jpg）'
      )
    }

    const c = code ?? this.readCurrentDisciplineCode()
    const list = this.readUniversities(c) // ★ 必要：触发种子物化到用户库
    const id = ensureUniqueId(
      baseId,
      new Set(list.map((u) => (u && typeof u.id === 'string' ? u.id : '')))
    )

    const primary = typeof input.brandPrimary === 'string' ? input.brandPrimary.trim() : ''
    const university: University = {
      id,
      name,
      enName: String(input.enName ?? '').trim(),
      motto: typeof input.motto === 'string' && input.motto.trim() !== '' ? input.motto.trim() : null,
      location: String(input.location ?? '').trim(),
      // ★ 默认不进轮换池：保护既有每日轮换结果不被"加了一所院校"整体打乱
      inRotation: input.inRotation === true,
      disciplineLevel: null,
      qsRank: null,
      qsRankBand: null,
      brand:
        primary !== ''
          ? { primary, secondary: null, tint: null, deep: null }
          : null,
      colorSource: primary !== '' ? '用户手工填写' : '',
      colorCalibrated: false,
      intro: '',
      strengths: [],
      links: [],
      ruanke: null,
      // V4.1：标记为用户自建 → 设置页允许删除（种子条目没有这个字段，故不可删）
      userAdded: true
    }

    this.writeUniversities([...list, university], c) // 内部保留 meta，原子写
    return university
  }

  /**
   * V4.1 · 切换某所院校是否参与每日轮换池（inRotation）。
   *
   * 为什么必须**同时重算 rotation 元信息**：`buildTodayUniversity` 用
   * `library.rotation?.poolSize` 作为 `TodayUniversity.poolSize` 显示给用户，
   * 开关一改，池规模就变了，元信息不跟着变就会显示过期数字。
   *
   * ★ 重算只发生在本方法内部（通过 writeUniversities 的可选第三参），
   *   绝不塞进 writeUniversities 本身 —— 否则 `uni:importFile` 导入外来 JSON 时
   *   会把导入方的池规模口径覆盖成本地口径，且没有任何测试能发现。
   *
   * @returns 最新全库（已剥离瞬态字段）
   * @throws 中文错误：院校不存在或已被删除 / 低于轮播门槛的院校不允许开启
   */
  setUniversityRotation(universityId: string, inRotation: boolean, code?: string): University[] {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('院校 id 不能为空')

    const c = code ?? this.readCurrentDisciplineCode()
    const list = this.readUniversities(c) // ★ 原始读取，不带 ui 层注入的 deletable
    const target = list.find((u) => u && u.id === id)
    if (!target) throw new Error('院校不存在或已被删除')

    // 2026-10-03 轮播门槛守卫：第四轮学科评估 C / C- 档的院校不允许被勾进轮播池。
    // 为什么要在这里挡：数据文件里已把这类院校的 inRotation 置为 false，但用户可以在
    // 设置页手动把开关打开 —— 不设守卫就等于数据层的口径形同虚设。
    // 移出池（inRotation === false）永远放行：那本来就是门槛的预期行为。
    if (inRotation === true && isBelowRotationGate(target)) {
      throw new Error(
        `${target.name} 的第四轮学科评估为 ${target.disciplineLevel} 档，` +
          '低于每日轮播的门槛，不参与自动轮换。它仍保留在院校库中，可随时手动「设为当前」。'
      )
    }

    const next = list.map((u) => (u.id === id ? { ...u, inRotation: inRotation === true } : u))
    // V4.2：重算走computeRotation —— 与「种子覆盖迁移」共用同一份算法，避免两处口径漂移
    const rotation = computeRotation(next, this.readLibraryMeta(c).rotation?.fallbackBrand)

    this.writeUniversities(next, c, rotation)
    return this.readUniversities(c)
  }

  /**
   * V4.1 · 删除一所院校（**仅限用户自建 / 导入的**，内置种子院校受保护）。
   *
   * 语义边界（用户明确要求）：**只删院校条目**，磁盘上的校徽与背景图文件一律保留。
   * 那些文件会成为孤儿（裁切工具刷新后不再列出该院校），确认框会提示用户手动清理。
   *
   * 同时清理 UniversityState 里**所有**按院校 id 索引的结构，否则会留下悬空引用：
   *   pin（resolveCurrentUniversity 会静默跳过已不在库的 id，用户看不出为什么换了学校）
   *   dayPick（buildTodayUniversity 的自愈只在 dayPick === null 时触发，不会因院校消失而清）
   *   photoIndex / lastPhotoAttemptOn / photos（图片缓存索引）
   *
   * @returns 剩余院校列表
   * @throws 中文错误：院校不存在或已被删除 / 内置院校不可删除 / 院校库至少要保留一所
   */
  removeUniversity(universityId: string, code?: string): University[] {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('院校 id 不能为空')

    const c = code ?? this.readCurrentDisciplineCode()
    const list = this.readUniversities(c)
    const target = list.find((u) => u && u.id === id)
    if (!target) throw new Error('院校不存在或已被删除')
    if (!isDeletable(target, readSeedUniversityIds(c))) {
      throw new Error('内置院校不可删除，只能删除你手动添加的院校')
    }
    // 防呆：readUniversityLibrary 遇到空数组会跳过该候选、继续回退种子并重新物化，
    // 等于把用户的删除操作整体撤销 —— 所以必须在写盘前拦下。
    if (list.length <= 1) throw new Error('院校库至少要保留一所院校')

    this.writeUniversities(
      list.filter((u) => u.id !== id),
      c
    )

    // ★ 用 readUniversityState 起步，绝不能用 defaultUniversityState() 重建（会丢 photos 等字段）
    const state = this.readUniversityState(c)
    const nextState: UniversityState = {
      ...state,
      ...(state.pin?.universityId === id ? { pin: { ...EMPTY_PIN } } : {}),
      ...(state.dayPick?.universityId === id ? { dayPick: null } : {}),
      lastPhotoAttemptOn: omitKey(state.lastPhotoAttemptOn, id),
      photoIndex: omitKey(state.photoIndex, id),
      photos: state.photos.filter((p) => p.universityId !== id)
    }
    this.writeUniversityState(nextState, c)
    this.clearBrandOverride(id, c) // 幂等：没有覆盖时零写盘

    return this.readUniversities(c)
  }

  readUniversityState(code?: string): UniversityState {
    const c = code ?? this.readCurrentDisciplineCode()
    for (const p of this.universityStatePaths(c)) {
      const raw = readJson<unknown>(p, null)
      if (raw === null) continue
      return normalizeUniversityState(raw)
    }
    return defaultUniversityState()
  }
  writeUniversityState(state: UniversityState, code?: string): void {
    const c = code ?? this.readCurrentDisciplineCode()
    writeJsonAtomic(this.disciplineWritePath('university-state', c), normalizeUniversityState(state))
  }

  /** 学期设置 */
  readTerm(): TermSettings {
    return normalizeTerm(readJson<unknown>(this.termPath(), null))
  }
  writeTerm(term: TermSettings): void {
    writeJsonAtomic(this.termPath(), normalizeTerm(term))
  }

  // ===== V3 增量：院校配色覆盖层（手填色号，独立 JSON，最高优先级）=====

  /** 读取全部手填配色覆盖；候选链首个存在且可解析者胜出，全缺/损 → 归一化后的干净对象 */
  readBrandOverrides(code?: string): UniversityBrandOverrides {
    const c = code ?? this.readCurrentDisciplineCode()
    for (const p of this.brandOverridePaths(c)) {
      const raw = readJson<unknown>(p, null)
      if (raw === null) continue
      return normalizeBrandOverrides(raw)
    }
    return {}
  }

  /**
   * 写入单校手填配色：读现有 → 合并该校 → 归一化 → 原子写盘 → 返回最新全量。
   * primary / secondary 传 undefined 表示「该字段不变更」，传 null 表示「清除该字段的手填值」。
   * 两个字段都无有效值时不落盘（保留原文件），避免产生 { primary: null, secondary: null } 这类空条目。
   */
  writeBrandOverride(
    universityId: string,
    override: { primary?: string | null; secondary?: string | null },
    code?: string
  ): UniversityBrandOverrides {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('universityId 不能为空')

    const c = code ?? this.readCurrentDisciplineCode()
    const current = this.readBrandOverrides(c)
    const prev = current[id] ?? { primary: null, secondary: null }
    const next: UniversityBrandOverrides = { ...current }
    next[id] = {
      primary: override.primary === undefined ? prev.primary : override.primary,
      secondary: override.secondary === undefined ? prev.secondary : override.secondary
    }
    const normalized = normalizeBrandOverrides(next)
    this.invalidateBrandDeclarationIfChanged(c, id, current, normalized)
    writeJsonAtomic(this.disciplineWritePath('university-brand-overrides', c), normalized)
    return normalized
  }

  /** 清除单校全部手填配色（回落到库内官方色）；幂等，返回最新全量 */
  clearBrandOverride(universityId: string, code?: string): UniversityBrandOverrides {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('universityId 不能为空')
    const c = code ?? this.readCurrentDisciplineCode()
    const current = this.readBrandOverrides(c)
    if (!(id in current)) return current
    const next: UniversityBrandOverrides = { ...current }
    delete next[id]
    this.invalidateBrandDeclarationIfChanged(c, id, current, next)
    writeJsonAtomic(this.disciplineWritePath('university-brand-overrides', c), next)
    return next
  }

  /**
   * 手填配色改变实际展示的品牌色时，原 brand 核验声明必须失效。
   * 先落盘失效声明，再写覆盖层：即使第二步失败，也只会多重置一次核验状态，
   * 不会留下「值已变、声明仍显示已核实」的窗口。
   */
  private invalidateBrandDeclarationIfChanged(
    c: string,
    id: string,
    beforeOverrides: UniversityBrandOverrides,
    afterOverrides: UniversityBrandOverrides
  ): void {
    const meta = this.readLibraryMeta(c)
    const list = Array.isArray(meta.universities) ? meta.universities : []
    const index = list.findIndex((item) => item && item.id === id)
    if (index < 0) return
    const before = applyBrandOverride(list[index], beforeOverrides).brand
    const after = applyBrandOverride(list[index], afterOverrides).brand
    const sameBrand =
      (before?.primary ?? null) === (after?.primary ?? null) &&
      (before?.secondary ?? null) === (after?.secondary ?? null) &&
      (before?.tint ?? null) === (after?.tint ?? null) &&
      (before?.deep ?? null) === (after?.deep ?? null)
    if (sameBrand) return
    const invalidated = list.map((item, i) =>
      i === index ? invalidateFieldDeclarations(item, ['brand']) : item
    )
    // 绕过普通写入对账：对账保留旧状态，而这里必须将系统产生的 unchecked 落盘。
    this.persistUniversityList(invalidated, c, meta)
  }

  // ===== V4：多专业（种子 disciplines.json + 当前选择 discipline.json + 证据库）=====

  /**
   * 专业目录（种子 public/disciplines.json，只读）。
   * 文件缺失或脏数据 → `normalizeDisciplineCatalog` 内置最小目录（只含中性兜底 0000）；**永不抛错**。
   */
  readDisciplineCatalog(): DisciplineCatalog {
    try {
      // 仅缓存只读的 asar 内置目录。开发目录和磁盘回退始终重读。
      if (this.packagedCatalog) return structuredClone(this.packagedCatalog)
      const seedPath = getSeedPath('disciplines.json')
      if (!fs.existsSync(seedPath)) return normalizeDisciplineCatalog(null)
      const catalog = normalizeDisciplineCatalog(JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as unknown)
      if (app.isPackaged && app.getAppPath().endsWith('.asar') &&
          seedPath === path.join(app.getAppPath(), 'dist', 'disciplines.json')) {
        this.packagedCatalog = structuredClone(catalog)
      }
      return catalog
    } catch {
      return normalizeDisciplineCatalog(null)
    }
  }

  /** 当前专业代码（userData/data/discipline.json，唯一、不分学科）；非法或未启用 → defaultCode → 中性兜底 '0000' */
  readCurrentDisciplineCode(): string {
    const catalog = this.readDisciplineCatalog()
    const raw = readJson<unknown>(this.disciplineCodePath(), null)
    const current = raw && typeof raw === 'object' ? (raw as { current?: unknown }).current : undefined
    if (typeof current === 'string' && current !== '') {
      const hit = findDiscipline(catalog, current)
      if (hit && hit.enabled === true) return hit.code
    }
    const def = findDiscipline(catalog, catalog.defaultCode)
    if (def && def.enabled === true) return def.code
    return DEFAULT_DISCIPLINE_CODE
  }

  /** 写当前专业：校验「目录内存在 + enabled」后原子写 { schemaVersion:1, current, updatedAt:ISO } */
  writeCurrentDisciplineCode(code: string): void {
    const target = typeof code === 'string' ? code.trim() : ''
    if (target === '') throw new Error('专业代码不能为空')
    const hit = findDiscipline(this.readDisciplineCatalog(), target)
    if (!hit) throw new Error(`专业不存在（code=${target}）`)
    if (hit.enabled !== true) throw new Error(`该专业暂未开放（${hit.name}）`)
    writeJsonAtomic(this.disciplineCodePath(), {
      schemaVersion: 1,
      current: hit.code,
      updatedAt: new Date().toISOString()
    })
  }

  /** code 给定且「目录内存在 + enabled」→ 它；否则回落 discipline.json → defaultCode → '0810' */
  resolveDisciplineCode(code?: string | null): string {
    if (typeof code === 'string' && code !== '') {
      const hit = findDiscipline(this.readDisciplineCatalog(), code)
      if (hit && hit.enabled === true) return hit.code
    }
    return this.readCurrentDisciplineCode()
  }

  /**
   * 证据库（public/discipline-rankings.json，只读）。按 mtimeMs 失效的内存缓存。
   *
   * ★ V4.19：读取链改为 `resolveReadablePath` —— **userData 覆盖层优先**，
   *   用户确认写入过的数据（软科榜单同步的落盘结果）优先于随包种子；
   *   覆盖层不存在时干净回退种子。缓存键含 filePath，种子→覆盖层的切换会自动失效重解析。
   *   缺失 / 损坏 / 结构非法 → null（tierOf 对 null 一律返回 null，绝不猜档）。
   */
  readDisciplineRankings(): DisciplineRankings | null {
    const filePath = resolveReadablePath('discipline-rankings.json')
    let mtimeMs = -1
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs
    } catch {
      rankingsCache = null
      return null
    }
    if (rankingsCache && rankingsCache.filePath === filePath && rankingsCache.mtimeMs === mtimeMs) {
      return rankingsCache.data
    }
    let data: DisciplineRankings | null = null
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as unknown
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { disciplines?: unknown }).disciplines)) {
        data = parsed as DisciplineRankings
      }
    } catch {
      data = null
    }
    rankingsCache = { filePath, mtimeMs, data }
    return data
  }

  /** 某院校在某专业的档位（**派生值**，绝不写进院校库）；匹配不到 → null（界面显示「未入选」） */
  tierForUniversity(code: string, universityName: string | null | undefined): DisciplineTier | null {
    return tierOf(this.readDisciplineRankings(), code, universityName)
  }

  /** 图片缓存目录 userData/uni-cache/（不存在则递归创建） */
  ensureUniCacheDir(): string {
    const dir = path.join(app.getPath('userData'), 'uni-cache')
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    return dir
  }

  /**
   * 用户自定义院校图片目录 userData/uni-images/ 的路径。
   * 只求路径、不创建 —— 读取链路靠 fs.existsSync 判空，避免每次取图都产生副作用。
   */
  getUniImagesDir(): string {
    return path.join(app.getPath('userData'), 'uni-images')
  }

  /** 确保并返回用户自定义院校图片目录（仅「打开目录」时创建） */
  ensureUniImagesDir(): string {
    const dir = this.getUniImagesDir()
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    return dir
  }

  // ===== V4：节假日与调休（种子 public/holidays-cn.json + 用户覆盖 holidays.json）=====

  /**
   * 读取节日种子原文（public/holidays-cn.json；打包态 dist/holidays-cn.json）。
   * 参照 readSeedLibrary 的写法：existsSync + JSON.parse，任何异常 → null。
   */
  private readSeedHolidaysRaw(): unknown {
    try {
      const seedPath = getSeedPath('holidays-cn.json')
      if (!fs.existsSync(seedPath)) return null
      return JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as unknown
    } catch {
      return null
    }
  }

  /** 读取用户节假日文件（缺失 / 脏数据 → 归一化空文件对象；不写盘） */
  readHolidayFile(): HolidayFile {
    return normalizeHolidayFile(readJson<unknown>(this.holidaysPath(), null))
  }

  /**
   * 最终快照：种子 ∪ 用户文件 ∪ 兜底规则（主进程合并完毕，渲染层零判断）。
   * 学期跨度由 term.json 现算（termWeekBounds），据此判定 fallbackYears（无官方数据的年份）。
   */
  readHolidaySnapshot(): HolidaySnapshot {
    const term = this.readTerm()
    const bounds = termWeekBounds(term.startDate, term.weeks)
    // P0-①：校级假日层按用户所在学校生效（ui-prefs.school；缺省为空 → 仅展示国家统一节假日）
    return composeHolidaySnapshot(
      this.readSeedHolidaysRaw(),
      readJson<unknown>(this.holidaysPath(), null),
      bounds.start,
      bounds.end,
      readUiPrefs().school
    )
  }

  /** 稀疏日期表（提醒链路 / 今日视图唯一消费入口） */
  readHolidayDays(): Record<string, HolidayDay> {
    return this.readHolidaySnapshot().days
  }

  /**
   * 单日覆盖（写入 holidays.json 的 overrides，最高优先级）：
   * - 校验日期；非法 throw（中文消息）
   * - 移除同 date 旧条目后 push 新条目（origin:'user'）→「后者胜」且同值重复调用字节一致（幂等）
   * - 用户文件不存在时**此时才创建**（schemaVersion:1 / version:'' / years:{}）
   * - 原子落盘后返回最新全量快照
   */
  setHolidayOverride(input: { date: string; kind: HolidayKind; name?: string; asWeekday?: Weekday }): HolidaySnapshot {
    if (!isValidDateStr(input.date)) throw new Error('日期必须为 YYYY-MM-DD 格式')
    const file = this.readHolidayFile()
    const overrides = file.overrides.filter((o) => o.date !== input.date)
    const entry: HolidayDay = { date: input.date, kind: input.kind, origin: 'user' }
    if (typeof input.name === 'string' && input.name !== '') entry.name = input.name
    if (typeof input.asWeekday === 'number') entry.asWeekday = input.asWeekday
    overrides.push(entry)
    const next: HolidayFile = {
      schemaVersion: 1,
      version: file.version,
      updatedAt: new Date().toISOString().slice(0, 10),
      years: file.years,
      overrides
    }
    writeJsonAtomic(this.holidaysPath(), next)
    return this.readHolidaySnapshot()
  }

  /** 清除某日覆盖（恢复官方数据）；overrides 内无该 date → 直接返回快照、不写盘（幂等） */
  clearHolidayOverride(date: string): HolidaySnapshot {
    const file = this.readHolidayFile()
    if (!file.overrides.some((o) => o.date === date)) return this.readHolidaySnapshot()
    const next: HolidayFile = {
      schemaVersion: 1,
      version: file.version,
      updatedAt: new Date().toISOString().slice(0, 10),
      years: file.years,
      overrides: file.overrides.filter((o) => o.date !== date)
    }
    writeJsonAtomic(this.holidaysPath(), next)
    return this.readHolidaySnapshot()
  }

  // ===== plans =====
  readPlans(): PlanEntry[] {
    const wrapper = readJson<{ version: number; entries: PlanEntry[] }>(this.plansPath(), {
      version: DATA_VERSION,
      entries: []
    })
    return Array.isArray(wrapper.entries) ? wrapper.entries : []
  }
  writePlans(entries: PlanEntry[]): void {
    writeJsonAtomic(this.plansPath(), { version: DATA_VERSION, entries })
  }

  // ===== courses =====
  readCourses(): CourseEntry[] {
    const wrapper = readJson<{ version: number; entries: CourseEntry[] }>(this.coursesPath(), {
      version: DATA_VERSION,
      entries: []
    })
    return Array.isArray(wrapper.entries) ? wrapper.entries : []
  }
  writeCourses(entries: CourseEntry[]): void {
    writeJsonAtomic(this.coursesPath(), { version: DATA_VERSION, entries })
  }

  // ===== important days =====
  readDays(): ImportantDay[] {
    const wrapper = readJson<{ version: number; days: ImportantDay[] }>(this.daysPath(), {
      version: DATA_VERSION,
      days: []
    })
    return Array.isArray(wrapper.days) ? wrapper.days : []
  }
  writeDays(days: ImportantDay[]): void {
    writeJsonAtomic(this.daysPath(), { version: DATA_VERSION, days })
  }

  // ===== V4.16 专注时长（focus-days.json，按天累计秒数的稀疏表）=====
  private focusDaysPath(): string {
    return path.join(this.dir, 'focus-days.json')
  }
  /** 读取专注时长全表；文件缺失 / 解析失败 / 结构非法一律返回 {}（范本同 readDays） */
  readFocusLog(): FocusDayLog {
    const wrapper = readJson<{ version: number; log: FocusDayLog }>(this.focusDaysPath(), {
      version: DATA_VERSION,
      log: {}
    })
    if (!wrapper.log || typeof wrapper.log !== 'object' || Array.isArray(wrapper.log)) return {}
    return wrapper.log
  }
  writeFocusLog(log: FocusDayLog): void {
    writeJsonAtomic(this.focusDaysPath(), { version: DATA_VERSION, log })
  }
  /** 累加某日专注秒数：读全表 → 累加 → 原子写盘 → 返回全表（调用方拿当日新累计值） */
  addFocusSeconds(dateKey: string, seconds: number): FocusDayLog {
    const log = this.readFocusLog()
    log[dateKey] = (log[dateKey] ?? 0) + seconds
    this.writeFocusLog(log)
    return log
  }

  // ===== settings =====
  readSettings(): Settings {
    const s = readJson<Partial<Settings> | null>(this.settingsPath(), null)
    if (s === null) {
      // 首次启动：写入默认值
      this.writeSettings(DEFAULT_SETTINGS)
      return { ...DEFAULT_SETTINGS, theme: { ...DEFAULT_SETTINGS.theme } }
    }
    // 逐字段兜底合并（防止旧文件缺字段）
    return {
      remindAdvanceMinutes:
        typeof s.remindAdvanceMinutes === 'number' && Number.isFinite(s.remindAdvanceMinutes)
          ? Math.round(Math.min(120, Math.max(0, s.remindAdvanceMinutes)) / 5) * 5
          : DEFAULT_SETTINGS.remindAdvanceMinutes,
      soundEnabled: typeof s.soundEnabled === 'boolean' ? s.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
      soundId:
        s.soundId === 'ding' ||
        s.soundId === 'bell' ||
        s.soundId === 'chime' ||
        s.soundId === 'sunrise' ||
        s.soundId === 'harp' ||
        s.soundId === 'marimba' ||
        s.soundId === 'glass' ||
        s.soundId === 'warm'
          ? s.soundId
          : DEFAULT_SETTINGS.soundId,
      trayEnabled: typeof s.trayEnabled === 'boolean' ? s.trayEnabled : DEFAULT_SETTINGS.trayEnabled,
      // V3.2 终审 A：一次性值迁移 —— 存量 periodTimes 不是 7 段（旧 5 段默认）即用确认值覆盖；
      // 字段集不变（硬约束 C1 仍是 6 个字段），只改值。
      // QA DEFECT-2：再做元素级校验（null / 非对象 / 缺 start|end / periods 非法 → 整体回落默认 7 段）。
      periodTimes: normalizePeriodTimes(s.periodTimes),
      theme: normalizeTheme(s.theme)
    }
  }
  writeSettings(s: Settings): void {
    writeJsonAtomic(this.settingsPath(), s)
  }

  // ===== favorites（V2 F22 格言收藏）=====
  readFavorites(): FavoriteRecord[] {
    const wrapper = readJson<{ version: number; favorites: FavoriteRecord[] }>(this.favoritesPath(), {
      version: DATA_VERSION,
      favorites: []
    })
    return Array.isArray(wrapper.favorites) ? wrapper.favorites.filter((f) => typeof f?.quoteId === 'number') : []
  }
  writeFavorites(favorites: FavoriteRecord[]): void {
    writeJsonAtomic(this.favoritesPath(), { version: DATA_VERSION, favorites })
  }
  /** 追加收藏（幂等：已存在则原样返回） */
  addFavorite(quoteId: number): FavoriteRecord[] {
    const favorites = this.readFavorites()
    if (favorites.some((f) => f.quoteId === quoteId)) return favorites
    favorites.push({ quoteId, createdAt: new Date().toISOString() })
    this.writeFavorites(favorites)
    return favorites
  }
  /** 取消收藏（幂等：不存在则原样返回） */
  removeFavorite(quoteId: number): FavoriteRecord[] {
    const favorites = this.readFavorites()
    const next = favorites.filter((f) => f.quoteId !== quoteId)
    if (next.length === favorites.length) return favorites
    this.writeFavorites(next)
    return next
  }

  // ===== theme 目录（V2 F21：userData/theme/ 存放背景图与校徽）=====
  /** 确保并返回 userData/theme 目录路径 */
  ensureThemeDir(): string {
    const dir = path.join(app.getPath('userData'), 'theme')
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    return dir
  }

  // ===== reminder fired log =====
  loadFiredLog(): FiredRecord[] {
    const wrapper = readJson<{ fired: FiredRecord[] }>(this.firedLogPath(), { fired: [] })
    return Array.isArray(wrapper.fired) ? wrapper.fired : []
  }
  appendFiredKeys(keys: string[]): void {
    if (keys.length === 0) return
    const now = Date.now()
    const fired = this.loadFiredLog().filter((f) => now - f.ts < 48 * 3600 * 1000)
    fired.push(...keys.map((key) => ({ key, ts: now })))
    writeJsonAtomic(this.firedLogPath(), { fired })
  }
  /** 清理 beforeTs 之前的记录（默认保留 48h） */
  pruneFiredLog(beforeTs: number = Date.now() - 48 * 3600 * 1000): void {
    const fired = this.loadFiredLog().filter((f) => f.ts >= beforeTs)
    writeJsonAtomic(this.firedLogPath(), { fired })
  }
}
