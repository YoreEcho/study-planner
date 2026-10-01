/**
 * StoreService（架构 §3.2 + V2 增量）
 * - userData 下 6 个 JSON：plans.json / courses.json / important-days.json / settings.json / reminder-log.json / favorites.json
 * - 原子写：先写 *.tmp 再 fs.renameSync
 * - 人类可读 2 空格缩进；version 字段
 * - V2：settings.theme 主题字段（读取逐字段兜底）；favorites.json 格言收藏（原子写）
 */
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type {
  CourseEntry,
  DayPickState,
  FavoriteRecord,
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
  UniversityState
} from '../src/types'
import { isValidDateStr } from '../src/lib/dateUtils'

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

/** 院校库归一化：剔除结构非法的条目，保证 universities 一定是数组 */
function normalizeLibrary(raw: unknown): UniversityLibrary {
  const obj = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<UniversityLibrary>
  const list = Array.isArray(obj.universities) ? obj.universities : []
  const universities = list.filter(
    (u): u is University => !!u && typeof u === 'object' && typeof u.id === 'string' && typeof u.name === 'string'
  )
  return {
    version: typeof obj.version === 'string' ? obj.version : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    revision: typeof obj.revision === 'string' ? obj.revision : undefined,
    source: obj.source && typeof obj.source === 'object' ? obj.source : undefined,
    fieldNotes: obj.fieldNotes && typeof obj.fieldNotes === 'object' ? obj.fieldNotes : undefined,
    rotation: obj.rotation && typeof obj.rotation === 'object' ? obj.rotation : undefined,
    displayRules: obj.displayRules && typeof obj.displayRules === 'object' ? obj.displayRules : undefined,
    universities
  }
}

/** 读取种子院校库（public/universities.json）；缺失或损坏返回 null */
export function readSeedLibrary(): UniversityLibrary | null {
  try {
    const seedPath = getSeedPath('universities.json')
    if (!fs.existsSync(seedPath)) return null
    const parsed = JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as unknown
    const lib = normalizeLibrary(parsed)
    return lib.universities.length > 0 ? lib : null
  } catch {
    return null
  }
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

/** 默认主题（V2 F21：渐变晨雾蓝 + 校训「知行」） */
export const DEFAULT_THEME: ThemeSettings = {
  bgType: 'gradient',
  gradientId: 'g1',
  customBgPath: undefined,
  customBgDark: false,
  motto: '知行',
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
 * 节次映射数组归一化（QA DEFECT-2 入口校验）：
 * 长度不等于 7（终审 A 的作息 7 大节）或任一元素非法 → 整体回落 DEFAULT_PERIOD_TIMES。
 * 保证渲染层拿到的 periodTimes 一定是「7 段 × 元素完整」，脏数据根本到不了界面。
 */
export function normalizePeriodTimes(raw: unknown): Settings['periodTimes'] {
  if (!Array.isArray(raw) || raw.length !== DEFAULT_PERIOD_TIMES.length) return DEFAULT_PERIOD_TIMES
  const list: PeriodMapping[] = []
  for (const item of raw) {
    const pt = normalizePeriodTime(item)
    if (pt === null) return DEFAULT_PERIOD_TIMES
    list.push(pt)
  }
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

  // ===== V3：universities / university-state / term =====
  private universitiesPath(): string {
    return path.join(this.dir, 'universities.json')
  }
  private universityStatePath(): string {
    return path.join(this.dir, 'university-state.json')
  }
  private termPath(): string {
    return path.join(this.dir, 'term.json')
  }
  /** V3 增量：手填配色覆盖层（与 universities.json 同级，独立文件） */
  private universityBrandOverridesPath(): string {
    return path.join(this.dir, 'university-brand-overrides.json')
  }

  /**
   * 院校库（含 version / displayRules / rotation 元信息）：
   * 文件缺失或脏数据 → 读 public/universities.json 种子并写盘；种子也不可用 → 空库。
   */
  readUniversityLibrary(): UniversityLibrary {
    const raw = readJson<unknown>(this.universitiesPath(), null)
    const parsed = normalizeLibrary(raw)
    if (parsed.universities.length > 0) return parsed
    const seed = readSeedLibrary()
    if (seed) {
      writeJsonAtomic(this.universitiesPath(), seed)
      return seed
    }
    return parsed
  }

  /** 院校列表（设置页表格数据源：全 20 所，含 inRotation=false） */
  readUniversities(): University[] {
    return this.readUniversityLibrary().universities
  }

  /** 整体替换院校列表（保留 version / displayRules / rotation 元信息） */
  writeUniversities(list: University[]): void {
    const current = readJson<UniversityLibrary | null>(this.universitiesPath(), null)
    const meta = current && typeof current === 'object' ? normalizeLibrary(current) : (readSeedLibrary() ?? { version: '', updatedAt: '', universities: [] })
    const next: UniversityLibrary = {
      ...meta,
      updatedAt: new Date().toISOString().slice(0, 10),
      universities: Array.isArray(list) ? list : []
    }
    writeJsonAtomic(this.universitiesPath(), next)
  }

  /** 院校状态（pin / 图片缓存索引 / 年度更新标记） */
  readUniversityState(): UniversityState {
    return normalizeUniversityState(readJson<unknown>(this.universityStatePath(), null))
  }
  writeUniversityState(state: UniversityState): void {
    writeJsonAtomic(this.universityStatePath(), normalizeUniversityState(state))
  }

  /** 学期设置 */
  readTerm(): TermSettings {
    return normalizeTerm(readJson<unknown>(this.termPath(), null))
  }
  writeTerm(term: TermSettings): void {
    writeJsonAtomic(this.termPath(), normalizeTerm(term))
  }

  // ===== V3 增量：院校配色覆盖层（手填色号，独立 JSON，最高优先级）=====

  /** 读取全部手填配色覆盖；文件缺失或脏数据 → 归一化后的干净对象 */
  readBrandOverrides(): UniversityBrandOverrides {
    return normalizeBrandOverrides(readJson<unknown>(this.universityBrandOverridesPath(), null))
  }

  /**
   * 写入单校手填配色：读现有 → 合并该校 → 归一化 → 原子写盘 → 返回最新全量。
   * primary / secondary 传 undefined 表示「该字段不变更」，传 null 表示「清除该字段的手填值」。
   * 两个字段都无有效值时不落盘（保留原文件），避免产生 { primary: null, secondary: null } 这类空条目。
   */
  writeBrandOverride(
    universityId: string,
    override: { primary?: string | null; secondary?: string | null }
  ): UniversityBrandOverrides {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('universityId 不能为空')

    const current = this.readBrandOverrides()
    const prev = current[id] ?? { primary: null, secondary: null }
    const next: UniversityBrandOverrides = { ...current }
    next[id] = {
      primary: override.primary === undefined ? prev.primary : override.primary,
      secondary: override.secondary === undefined ? prev.secondary : override.secondary
    }
    const normalized = normalizeBrandOverrides(next)
    writeJsonAtomic(this.universityBrandOverridesPath(), normalized)
    return normalized
  }

  /** 清除单校全部手填配色（回落到库内官方色）；幂等，返回最新全量 */
  clearBrandOverride(universityId: string): UniversityBrandOverrides {
    const id = typeof universityId === 'string' ? universityId.trim() : ''
    if (id === '') throw new Error('universityId 不能为空')
    const current = this.readBrandOverrides()
    if (!(id in current)) return current
    const next: UniversityBrandOverrides = { ...current }
    delete next[id]
    writeJsonAtomic(this.universityBrandOverridesPath(), next)
    return next
  }

  /** 图片缓存目录 userData/uni-cache/（不存在则递归创建） */
  ensureUniCacheDir(): string {
    const dir = path.join(app.getPath('userData'), 'uni-cache')
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    return dir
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
          ? Math.max(0, Math.round(s.remindAdvanceMinutes))
          : DEFAULT_SETTINGS.remindAdvanceMinutes,
      soundEnabled: typeof s.soundEnabled === 'boolean' ? s.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
      soundId: s.soundId === 'ding' || s.soundId === 'bell' || s.soundId === 'chime' ? s.soundId : DEFAULT_SETTINGS.soundId,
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
