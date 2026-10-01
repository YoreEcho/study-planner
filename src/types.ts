/**
 * 学习计划助手 —— 唯一类型源
 * 主进程 / 渲染进程 / 测试三方共享（见 ARCHITECTURE.md §3.1）
 * 日期时间铁律：一律字符串 'YYYY-MM-DD' / 'HH:mm'，跨 IPC 不传 Date 对象
 */

// ===== 基础 =====
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7 // 1=周一 … 7=周日
export type EntryType = 'course' | 'exam' | 'study' | 'custom'
export type EntrySource = 'manual' | 'doc-import' | 'schedule-import'
export type SoundId = 'ding' | 'bell' | 'chime'

export interface RemindConfig {
  enabled: boolean
  advanceMinutes?: number // 缺省用 Settings.remindAdvanceMinutes
}

// ===== 周时间表条目（提醒的唯一数据源）=====
export interface PlanEntry {
  id: string // crypto.randomUUID()
  title: string
  type: EntryType
  repeat: 'weekly' | 'once' // 二选一
  weekday?: Weekday // repeat=weekly 时必填
  specificDate?: string // 'YYYY-MM-DD'，repeat=once 时必填
  startTime: string // 'HH:mm'；跨零点条目 endTime<startTime，归属开始日
  endTime: string
  location?: string
  teacher?: string
  weeksRaw?: string // 单双周/周次原文存档，本期不过滤
  source: EntrySource
  remind: RemindConfig
  createdAt: string // ISO 8601
  updatedAt: string
}
export type PlanInput = Omit<PlanEntry, 'id' | 'createdAt' | 'updatedAt' | 'source'> & {
  source?: EntrySource
}

// ===== 课表条目（网格视图用，不直接参与提醒）=====
export interface CourseEntry {
  id: string
  weekday: Weekday
  periodRaw?: string // '第1-2节' 原文保留
  startTime: string // 节次映射或单元格明文时间
  endTime: string
  courseName: string
  location?: string
  teacher?: string
  weeksRaw?: string
  createdAt: string
  updatedAt: string
}

// ===== 每日格言（V2 F22：五主题标签，收藏管理分组展示用）=====
export type QuoteTopic = 'study' | 'time' | 'persist' | 'method' | 'life'
export interface Quote {
  id: number
  text: string
  author?: string
  topic?: QuoteTopic
}

// ===== 重要日子倒计日（增量 v1.1）=====
export interface ImportantDay {
  id: string
  name: string // 如 '四级考试'
  date: string // 'YYYY-MM-DD'
  repeatYearly: boolean // true=按未来最近周年日计算
  createdAt: string
}

// ===== 节次映射与设置 =====
export interface PeriodMapping {
  periods: [number, number] // [1,2]='第1-2节'
  start: string
  end: string
}
// ===== V2 F21 主题系统 =====
export type GradientId = 'g1' | 'g2' | 'g3' | 'g4' | 'g5' | 'g6'
export interface GradientDef {
  id: GradientId
  name: string // 展示名（如 '晨雾蓝'）
  css: string // 完整 background 值（linear-gradient(...)）
  dark: boolean // 深色系标记（决定毛玻璃 light/dark 参数组）
}
export interface ThemeSettings {
  bgType: 'gradient' | 'image' // 背景类型：内置渐变 / 自定义图片
  gradientId: GradientId // bgType=gradient 时生效
  customBgPath?: string // 自定义背景图绝对路径（userData/theme/ 内）
  customBgDark: boolean // 自定义图片是否按深色毛玻璃渲染
  motto: string // 校训/座右铭（默认「知行」）
  logoPath?: string // 校徽 logo 绝对路径（userData/theme/ 内）
}
export interface Settings {
  remindAdvanceMinutes: number // 默认 10
  soundEnabled: boolean // 默认 true
  soundId: SoundId // 默认 'ding'
  trayEnabled: boolean // 关闭窗口最小化到托盘，默认 true
  // 节次-时间映射（V3.2 终审 A：默认 7 大节，含第⑦节 21:00-21:50）
  periodTimes: PeriodMapping[]
  theme: ThemeSettings // V2：主题（整体读写，避免嵌套 Partial 合并歧义）
}

// ===== V3 UI 偏好（独立 ui-prefs.json；硬约束 C1：绝不进 settings.json，Settings 保持恰好 6 字段）=====

/** 配色方案：follow=跟随今日院校标准色；fixed=固定手选色卡 */
export type ColorMode = 'follow' | 'fixed'

/** 固定色卡（来自设计稿 .sw-card 的 data-* 四值；用于 colorMode==='fixed' 时注入 CSS 变量） */
export interface UiColorCard {
  hex: string // 主色，如 #660874
  deep: string // 深色（遮罩），如 #3A0644
  c2: string // 第二色/辅助色，如 #D93379
  tint: string // 浅色底，如 #F3E6F7
  name: string // 显示名，如「清华紫」
  src?: string // 来源小字，如「章程附件三 · 已校准」
}

/**
 * V3 新增 UI 偏好契约。独立落盘 userData/ui-prefs.json（原子写）。
 * 取值范围 / 默认值逐条来自设计稿 settings-preview.html:436-455。
 */
export interface UiPrefs {
  /** 契约版本，便于后续迁移 */
  version: 1

  // —— 外观 · 配色方案 ——
  colorMode: ColorMode // 默认 'follow'
  fixedColor: UiColorCard | null // 默认 null；colorMode==='fixed' 时生效

  // —— 外观 · 卡片与背景（4 个滑块） ——
  cardAlpha: number // 卡片不透明度 %   min60 max100 默认92 step1
  blurPx: number // 毛玻璃模糊强度 px min0  max24  默认10 step1
  maskDepth: number // 背景图遮罩深度 %  min40 max95  默认78 step1
  widgetAlpha: number // 挂件透明度 %      min50 max100 默认92 step1

  // —— 外观 · 背景图 ——
  bgImageEnabled: boolean // 「使用今日院校校园图作为背景图」默认 true
  customBgPath: string | null // 自定义背景图绝对路径；null = 未设置（沿用校园图）
}

// ===== 通用文档导入（F03/F04）=====
export interface ExtractedSchedule {
  tempId: string // 预览行标识（渲染层生成）
  kind: 'weekly' | 'once'
  title: string
  weekday?: Weekday
  specificDate?: string // 缺年份时补当前年份
  startTime?: string // 节次型经映射补全后填入
  endTime?: string
  location?: string
  type: EntryType // 关键词推断（考试/答辩/截止→exam 等）
  confidence: number // 0~1，阈值 0.60 以下默认不勾选
  sourceLine: string // 命中原文片段（预览可"查看原文"）
  sourceFile: string // 来源文件名
  weeksRaw?: string
}
export interface ImportResult {
  items: ExtractedSchedule[]
  unrecognized: { sourceLine: string; reason: string }[]
  sourceFile: string
}

// ===== 课表解析（F05）=====
export interface CourseParseResult {
  entries: CourseEntry[] // 含置信度见架构 §5.3（warnings 记录低置信原因）
  warnings: string[] // 无法映射节次/空壳单元格/降级行为说明
  sourceFile: string
}

// ===== 提醒 =====
export interface ReminderLine {
  entryId: string
  title: string
  timeText: string // '14:00-16:00（10 分钟后开始）' / '14:00-16:00（现在开始）'
  location?: string
  kind: 'advance' | 'start'
}
export interface ReminderPayload {
  id: string
  firedAt: string
  lines: ReminderLine[]
}

// ===== 解析器输出（主进程内部）=====
export interface DocxParseResult {
  textLines: string[]
  tables: string[][][]
}
export interface XlsxParseResult {
  sheets: { name: string; rows: string[][] }[]
}
export interface PdfParseResult {
  textLines: string[]
}
/** 图片 OCR 解析结果（V2 F23，与 pdfParser 同构：只出文本行） */
export interface ImageParseResult {
  textLines: string[]
}

// ===== 文件选择 =====
export interface SelectFileResult {
  canceled: boolean
  filePath?: string
}

// ===== V2 F22 格言收藏 =====
export interface FavoriteRecord {
  quoteId: number
  createdAt: string // ISO 8601
}

// ===== V2 F23 图片导入（app:importImage）=====
export interface ImageImportResult {
  canceled: boolean
  savedPath?: string // 复制到 userData/theme/ 后的绝对路径
  error?: string
}

// ===== V2 F23 OCR 进度事件（M→R：ocr:progress，主进程节流 ≤10 次/秒）=====
export interface OcrProgressEvent {
  taskId: string
  stage: 'init' | 'load-lang' | 'recognize' | 'done'
  progress: number // 0~1
  message?: string
}

// ===== V2 F22 格言收藏 =====
export interface FavoriteRecord {
  quoteId: number
  createdAt: string // ISO 8601
}

// ===== V2 F23 图片导入（app:importImage）=====
export interface ImageImportResult {
  canceled: boolean
  savedPath?: string // 复制到 userData/theme/ 后的绝对路径
  error?: string
}

// ===== V2 F23 OCR 进度事件（M→R：ocr:progress，主进程节流 ≤10 次/秒）=====
export interface OcrProgressEvent {
  taskId: string
  stage: 'init' | 'load-lang' | 'recognize' | 'done'
  progress: number // 0~1
  message?: string
}

// ===== 调度槽（scheduler 纯函数产物，主进程内部 + 单测）=====
export interface ReminderSlot {
  key: string // entryId|YYYY-MM-DD|advance|HH:mm
  entryId: string
  date: string // 'YYYY-MM-DD'
  minute: string // 'HH:mm' 槽触发的时刻
  kind: 'advance' | 'start'
  line: ReminderLine
}

// ===================== V3 · 院校模块 =====================

/** 教育部第四轮学科评估 0810 档位；null = 未参评（注意：中国科学院大学为 'A'） */
export type DisciplineLevel = 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | null

/** 院校品牌四色；任一色可能为 null，渲染前必须经 resolveBrand 回退 */
export interface BrandTheme {
  primary: string | null
  secondary: string | null
  tint: string | null
  deep: string | null
}

/**
 * 用户手工填写的院校配色覆盖（单校）。
 * - primary / secondary 为 null 表示「该字段不覆盖」，保留库内官方色
 * - 存储于 userData/data/university-brand-overrides.json（独立覆盖层，绝不写入 universities.json）
 */
export interface UniversityBrandOverride {
  primary: string | null
  secondary: string | null
}

/** 院校配色覆盖层：universityId → 覆盖项 */
export type UniversityBrandOverrides = Record<string, UniversityBrandOverride>

/** 经 resolveBrand 处理后的品牌色，四色必非空，渲染层只消费此类型 */
export interface ResolvedBrand {
  primary: string
  /**
   * 大面积第二色：用于 Hero 整块渐变、进度条整条、课表 C 档底色。
   * 若官方辅助色与主色撞色（色相夹角 > 60°），此处为「主色同源加深」派生值，
   * 而非官方辅助色原值 —— 避免红蓝对撞型渐变发脏。
   */
  secondary: string
  /**
   * 小面积点缀色：官方辅助色原值（无官方辅助色时为同源派生值）。
   * 只用于色点、徽标、motto 竖条、hover 描边等小面积场景 —— 这类场合
   * 异色相点缀本身是设计规范里的正确用法，不构成撞色。
   */
  accent: string
  tint: string
  deep: string
  /** true = 该校无官方配色，使用了 #003690 兜底 */
  isFallback: boolean
}

/** 软科中国最好学科排名（主展示指标） */
export interface RuankeRank {
  rank: number | null // 全国名次；未上榜为 null
  percentile: string | null // '前3%' / '前7%' / '前12%' / '前20%' / '前30%'
  year: number // 榜单年份，2025
  percentileInferred?: boolean // true = 百分位段为推算值待复核（天津大学 41 名）
  notRanked?: boolean // true = 该校未进入该榜（中国科学院大学）
}

export interface UniversityLink {
  label: string
  url: string
}

/** 单所院校（与 docs/data/universities.json rev.3 字段一一对应） */
export interface University {
  id: string
  name: string
  enName: string
  motto: string | null
  location: string
  /** true = 参与每日轮播池；false = 仅库内，可被手动设为当前 */
  inRotation: boolean
  disciplineLevel: DisciplineLevel
  /** QS 精确名次；区间名次时为 null；未参与/未上榜为 null */
  qsRank: number | null
  /** QS 区间名次字符串，如 '1001-1200' */
  qsRankBand: string | null
  brand: BrandTheme | null
  colorSource: string
  colorCalibrated: boolean
  intro: string
  strengths: string[]
  links: UniversityLink[]
  notes?: string
  ruanke: RuankeRank | null
}

/** 院校库文件（public/universities.json 种子 与 userData/data/universities.json 同构） */
export interface UniversityLibrary {
  version: string
  updatedAt: string
  revision?: string
  source?: Record<string, unknown>
  fieldNotes?: Record<string, unknown>
  rotation?: {
    poolSize: number
    libraryOnly: number
    excluded: string[]
    fallbackBrand: string
  }
  displayRules?: {
    primaryRanking: 'ruanke'
    qsBadgeThreshold: number
    note?: string
  }
  universities: University[]
}

// ===================== V3 · pin 与状态 =====================

/** 锁定期档位 */
export type PinDuration = '1d' | '3d' | '1w' | '1m' | 'forever'

export interface PinState {
  universityId: string | null
  duration: PinDuration | null
  /** 本地日期 'YYYY-MM-DD'；不用 UTC ISO，规避跨时区（R6） */
  pinnedOn: string | null
  /** 本地日期 'YYYY-MM-DD'（含当日）；'forever' 时为 null */
  expiresOn: string | null
}

/** 图片缓存索引条目 */
export interface PhotoCacheEntry {
  universityId: string
  kind: 'photo' | 'emblem'
  fileName: string
  absPath: string
  sourceUrl: string
  attribution: string
  license: string
  bytes: number
  savedAt: string
}

/** userData/data/university-state.json */
/**
 * V3.2 终审 C：当日手动切换的院校（日作用域）
 * 与 pin 完全解耦 —— **不写锁定**，仅记录「今天展示这一所」；
 * 日期不等于今天即视为过期，次日由 pickForDate 的日期哈希自然恢复确定性轮换。
 */
export interface DayPickState {
  /** 生效日期 'YYYY-MM-DD'；与今天不同即失效 */
  date: string
  universityId: string
}

export interface UniversityState {
  version: number
  pin: PinState
  photos: PhotoCacheEntry[]
  /** uniId → 'YYYY-MM-DD'，24h 联网节流 */
  lastPhotoAttemptOn: Record<string, string>
  lastLibraryUpdatedAt: string | null
  /** 年度 QS 更新幂等标记 */
  lastQsRefreshedYear: number | null
  /** true = 数据可能过期，设置页显示提示条 */
  qsRefreshDue: boolean
  /** V3.2：当日手动切换的院校（日作用域，可选字段；缺省 = 无手动切换） */
  dayPick?: DayPickState | null
}

// ===================== V3 · 展示模型（主进程组装，渲染层直出） =====================

export interface UniversityImage {
  /** themeimg://local?path=... （CSP 只放行该协议） */
  url: string
  attribution: string
  license: string
  fromCache: boolean
}

export type BadgeTone = 'ghost' | 'solid' | 'tint' | 'gray'

export interface UniversityBadge {
  kind: 'discipline' | 'ruanke' | 'qs'
  text: string
  tone: BadgeTone
  /** 悬浮提示，如百分位段为推算值 */
  title?: string
}

/** uni:today 的返回值：渲染层零判断，直接渲染 */
export interface TodayUniversity {
  university: University
  brand: ResolvedBrand
  rotationIndex: number
  isPinned: boolean
  /** pin 到期日；非 pin 时为 null */
  pinExpiresOn: string | null
  /**
   * 当前真正被 pin 锁定的院校 id（V3.2 DEFECT-1 裁决后新增，可选字段）：
   * 当日 dayPick 优先于 pin 时，isPinned=false 但 pin 依然存在 ——
   * 设置页据此如实显示「已锁定」，避免用户误以为锁定丢了。无 pin 时为 null。
   */
  pinnedUniversityId?: string | null
  /**
   * 真实 pin 的到期日（与 isPinned 解耦；QA 复验提出的 cosmetic 缺口）：
   * 当日 dayPick 盖住 pin 时 isPinned=false、pinExpiresOn 为 null，
   * 但 pin 本身仍在且有到期日 —— 设置页据此显示「锁定至 X」而不是误显示「永久锁定」。
   * 无 pin / pin 为 forever 时为 null。
   */
  pinnedExpiresOn?: string | null
  /** 明日院校（按明日日期哈希轮换，不受 pin 影响） */
  next: University | null
  nextBrand: ResolvedBrand | null
  /** null = 走纯色渐变 + 校训回退 */
  image: UniversityImage | null
  emblem: UniversityImage | null
  badges: UniversityBadge[]
  /** 轮播池规模，卡片副标题用，如 '18 所轮播' */
  poolSize: number
  qsRefreshDue: boolean
}

// ===================== V3 · 通信前沿方向 =====================

export interface FieldDirection {
  id: string
  /** 展示序号 01..06 */
  index: number
  name: string
  desc: string
  /** 权威来源名，如 'IMT-2030' */
  sourceLabel: string
  /** 系统浏览器打开的外链 */
  url: string
}

// ===================== V3 · 学期与周次 =====================

export interface TermSettings {
  /** 开学日期，默认 '2026-09-07'（周一） */
  startDate: string
  /** 学期周数，默认 18 */
  weeks: number
  updatedAt: string
}

export type TermPhase = 'before' | 'in' | 'after'

export interface TermWeekInfo {
  phase: TermPhase
  /** before/after 时为 null */
  week: number | null
  totalWeeks: number
  termStart: string
}

/** 周次范围解释结果（渲染层现算，不落盘 CourseEntry —— 见硬约束 C2） */
export interface WeekRange {
  start: number
  end: number
  /** true = 单周/双周/逗号枚举等无法表达为连续范围，按全学期显示并在界面标注 */
  unsupported: boolean
  raw: string | null
}

// ===================== V3 · 主进程内部（不跨 IPC） =====================

export interface PhotoSource {
  url: string
  attribution: string
  license: string
}

export interface PhotoWhitelistItem {
  universityId: string
  kind: 'photo' | 'emblem'
  sources: PhotoSource[]
}
