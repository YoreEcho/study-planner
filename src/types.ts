/**
 * 学习计划助手 —— 唯一类型源
 * 主进程 / 渲染进程 / 测试三方共享（见 ARCHITECTURE.md §3.1）
 * 日期时间铁律：一律字符串 'YYYY-MM-DD' / 'HH:mm'，跨 IPC 不传 Date 对象
 */

// ===== 基础 =====
import type { WidgetDockSide } from './lib/widgetDock'
import type { FieldStatusMap } from './lib/universityFieldStatus'

export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7 // 1=周一 … 7=周日
export type EntryType = 'course' | 'exam' | 'study' | 'custom'
export type EntrySource = 'manual' | 'doc-import' | 'schedule-import'
export type SoundId = 'ding' | 'bell' | 'chime' | 'sunrise' | 'harp' | 'marimba' | 'glass' | 'warm'

export interface RemindConfig {
  enabled: boolean
  advanceMinutes?: number // 缺省用 Settings.remindAdvanceMinutes
}

// ===== 周时间表条目（提醒数据源之一，另一为导入课表 courses）=====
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

// ===== 课表条目（课表网格展示 + 参与提醒，按周次过滤后与 plans 合并）=====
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
/** 重要日子的类别：task=要冲刺/完成的任务，event=寒假、生日等生活日子（不报警） */
export type ImportantDayKind = 'task' | 'event'

export interface ImportantDay {
  id: string
  name: string // 如 '四级考试'
  date: string // 'YYYY-MM-DD'
  repeatYearly: boolean // true=按未来最近周年日计算
  /** V5.7：可选仅为兼容旧数据；缺省时由 resolveImportantDayKind 按名称推断 */
  kind?: ImportantDayKind
  createdAt: string
}

/**
 * 专注时长按天累计（秒）。键 'YYYY-MM-DD'，稀疏表（无记录的日期不出现在表里）。
 * 范式同 HolidaySnapshot.days。落 userData/data/focus-days.json。
 */
export type FocusDayLog = Record<string, number>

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
/** 界面明暗主题；默认 light（保留既有外观），system 跟随操作系统 */
export type ThemeMode = 'light' | 'dark' | 'system'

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
 * V4.1阶段 2~4 · 桌面挂件窗口几何。
 * 与 src/lib/widgetBounds.ts 的 WidgetBounds 同形（此处声明以避免 types.ts 反向依赖 lib）。
 */
export interface WidgetBounds {
  x: number
  y: number
  w: number
  h: number
}

/**
 * V4.1 阶段 4 · 桌面挂件三模块显示勾选（用户决策②：内容可勾选）。
 * 默认全true；关闭的模块在渲染层**整块不渲染**（不是隐藏成空壳）。
 */
export interface WidgetSections {
  /** 模块1：下一节 */
  schedule: boolean
  /** 模块2：倒计日 */
  countdown: boolean
  /** 模块3：专注计时 */
  focus: boolean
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
  // —— 外观 · 明暗主题（与品牌配色正交） ——
  themeMode: ThemeMode // 默认 'light'；可在设置或标题栏即时切换

  // —— 外观 · 卡片与背景（4 个滑块） ——
  cardAlpha: number // 卡片不透明度 %   min60 max100 默认92 step1
  blurPx: number // 毛玻璃模糊强度 px min0  max24  默认10 step1
  maskDepth: number // 背景图遮罩深度 %  min40 max95  默认78 step1
  widgetAlpha: number // 挂件透明度 %      min50 max100 默认92 step1
  /**
   * 减少透明效果（默认 false）。
   *
   * true 时：`<html>` 上出现 `data-reduce-transparency` 属性，卡片与功能层
   * （标题栏 / 工具条 / Dialog / 分段控件 / 挂件根）退回实底并关闭 backdrop-filter。
   *
   * 为什么要有应用内开关而不只靠媒体查询：`prefers-reduced-transparency`
   * 在 Windows/Electron 上并不可靠触发（用户也可能根本找不到系统开关），
   * 而「半透明文字看不清」「低性能设备掉帧」是真实诉求，必须有可点的出口。
   * 系统层面的 `prefers-reduced-transparency` / `forced-colors` 仍然生效（CSS 双路径）。
   */
  reduceTransparency: boolean

  // —— 外观 · 背景图 ——
  bgImageEnabled: boolean // 「使用今日院校校园图作为背景图」默认 true
  customBgPath: string | null // 自定义背景图绝对路径；null = 未设置（沿用校园图）
  /** 同校多背景自动轮播：开启后每隔 bgCarouselSeconds 秒切到下一张上传的背景 */
  bgAutoCarousel: boolean
  /** 自动轮播间隔（秒），合法区间 [10, 600] */
  bgCarouselSeconds: number

  // —— 提醒 · 导入课表的课程提前量 ——
  /**
   * V3.3 导入课表的课程提醒提前量（分钟）。
   * 0 = 只在上课时刻提醒一次；合法区间 [0, 120]，落盘归一化 snap 到 5 的倍数。
   * 独立于 Settings.remindAdvanceMinutes（全局提前量）：手动计划仍用全局值，
   * 本字段仅作用于 coursesAsReminderPlans 现算出的课程提醒。
   */
  courseAdvanceMinutes: number

  // —— 外观 · 外部工具 ——
  /**
   * V3.4 院校图片裁切工具（uni-image-cropper）的应用根目录绝对路径。
   *
   * null = 未指定 → 启动时按「同级目录 → 安装根目录」自动解析（见 electron/cropper.ts）。
   * 用户手动指定一次后长期记住。
   *
   * ★ 与 customBgPath 同口径：一律走 ui-prefs.json，**绝不写入 settings.json**（硬约束 C1）。
   */
  cropperPath: string | null

  // —— 院校归属（P0-①：校级假日层按校名生效）——
  /**
   * 用户就读学校（中文校名，如「北京交通大学」）。
   * 空 / 缺省 = 未选择（首次启动引导选择；留空则仅展示国家统一节假日，不套用任何校级假日）。
   * 仅当与 public/holidays-cn.json 的 schoolLayer.school 完全一致时，
   * 该院校专属校级假日（秋假 / 校庆停课 / 国庆不补课等）才会并入节假日快照；
   * 选其他学校则只展示国家统一节假日，避免把某校的假期误套到他人课表上。
   * 独立落盘 userData/ui-prefs.json（不进 settings.json，不违反 C1）。
   * schoolLayer 缺省 school 字段（旧数据）时向后兼容：无条件生效。
   */
  school?: string
  /**
   * 首次启动院校引导是否已处理（选过或跳过）。用于避免每次启动都弹引导。
   * 独立落盘 userData/ui-prefs.json（不进 settings.json，不违反 C1）。
   */
  schoolGuideDone?: boolean

  // —— V4.1 阶段 2~4 · 桌面挂件（全部落 ui-prefs.json，绝不进恒6 字段的 Settings）——

  /**
   * 挂件窗口位置 + 尺寸记忆。
   * null = 首次启动（或数据非法 / 越界回落）→ 用视觉稿默认位置（右下角距边 24px）。
   * 恢复时**必须**校验该矩形是否完整落在当前显示器 workArea 内，
   * 否则（换过显示器 / 拔掉外设）回落默认，避免挂件彻底看不见。
   */
  widgetPos: WidgetBounds | null
  /** 挂件是否处于折叠态（决定窗口高度 420 ↔ 56） */
  widgetCollapsed: boolean
  /**
   * V5.3：贴边方向；null = 自由悬浮卡片。
   * 贴边时 widgetPos 仍是 320×展开高 卡片锚点，actual rail/peek 矩形由主进程实时推导。
   */
  widgetDock?: WidgetDockSide | null
  /** 挂件总开关（设置页「常规」区；false = 托盘菜单项禁用且不自动显示） */
  widgetEnabled: boolean
  /** 挂件三模块显示勾选；默认全开。关闭的模块**整块不渲染**。 */
  widgetSections: WidgetSections

  /**
   * 挂件专注计时的时长（分钟）。
   *
   * 取代原先硬编码的 25 分钟，由折叠态 / 展开态的「轮盘选择器」修改。
   * 合法区间 [5, 120]，落盘归一化 snap 到 **5 的倍数**（与 courseAdvanceMinutes 同口径）。
   * 取值来自悬浮窗视觉稿第 2 节「专注时长轮盘」：范围 5–120 分钟、步长 5（共 24 档）。
   *
   * ★ 硬约束 C1：与挂件其他字段一样落 ui-prefs.json，**绝不进恒 6 字段的 Settings**。
   * ★ 老的 ui-prefs.json 没有这个字段 → normalizeUiPrefs 会补 DEFAULT_UI_PREFS 的 25，
   *   渲染层拿到的一定是合法 number，不需要自己兜 `?? 25` 之外的额外防御。
   */
  widgetFocusMinutes: number

  // —— V4.x · 近期动态已读基线（Codex 复审 R1 + 二次复审：按专业隔离）——
  /**
   * 各专业「上次切换到动态视图」的时刻，键为专业代码（如 '0810'），值为 ISO 8601。
   *
   * 「N 新」= 发布日期晚于**本专业**基线的条目数，**不是**近 7 天、更不是逐条已读标记：
   *   · 缺失该专业键 = 从未查看过 → 本专业当前批次全部算新（首屏就能看到增量）；
   *   · 切回动态视图时只写当前专业的键，其他专业原样保留；
   *   · 新批次进来后，发布日期晚于基线的条目重新显示「N 新」。
   *
   * ★ 为什么按专业隔离（Codex 二次复审阻塞项）：动态列表本身按当前专业过滤，
   *   若基线只有一个全局时间戳，看过 A 专业再切到 B，B 从未看过的动态会被
   *   误判为已读——「N 新」的语义与列表的过滤口径直接冲突。
   * ★ 为什么持久化而不存 state：state 在重装 / 换 profile / 重启后丢失，
   *   「N 新」会在不该出现时重新出现，且无法用测试复现（Codex 复审 R1 阻塞项）。
   * ★ 落 ui-prefs.json（硬约束 C1），复用既有 ui:getPrefs / ui:setPrefs 通道。
   */
  frontierLastViewedByCode?: Record<string, string>
}

/** electron/cropper.ts 解析裁切工具目录的结果（渲染层共用，不 import electron） */
export interface CropperPathInfo {
  /** 解析到的绝对路径；null = 没找到 */
  path: string | null
  /** 命中来源：用户记住的路径 > 同级目录 > 安装根目录 > 未找到 */
  source: 'pref' | 'bundled' | 'sibling' | 'resources' | 'none'
  /** path 非 null 且确实存在于磁盘 */
  exists: boolean
  /** 失败原因（可选），用于界面提示 */
  reason?: string
}

/** electron/cropper.ts 启动裁切工具的结果 */
export interface CropperLaunchResult {
  notice?: string
  ok: boolean
  path: string | null
  source: CropperPathInfo['source']
  /** 已真的 spawn 出进程 */
  started: boolean
  /**
   * 是否原本已有实例在运行。
   * ★ 宿主无从得知（单实例锁在 cropper 侧），**恒为 false** —— 宁可少说，不可谎报。
   */
  alreadyRunning: boolean
  error?: string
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
  timeText: string // '14:00-16:00（10 分钟后开始）' / '14:00-16:00（现在开始）' ← 格式冻结，系统通知与测试依赖
  location?: string
  kind: 'advance' | 'start'
  // ===== V4.14 方案 C（提醒小窗时间轴卡片）新增：结构化字段 =====
  // 为什么不复用 timeText：卡片左栏要把「14:10」（21px 大字）与「10 分钟后」（11px 小字）
  // 拆成两处独立文本，而 timeText 是给系统通知用的冻结字符串，不能拆也不能改。
  /** 开始时间 'HH:MM'，供卡片左栏大字显示。 */
  startTime?: string
  /** 结束时间 'HH:MM'，供卡片左栏大字下方/次要信息使用。 */
  endTime?: string
  /** 相对时间短文案：'10 分钟后' / '现在'，供卡片左栏第二行。 */
  leadText?: string
  /**
   * ★ V4.30：课程归属日 'YYYY-MM-DD'（周次日期；跨零点条目归属开始日）。
   *
   * 为什么需要它：自动退场要算「这一行到点该退场了」，必须知道是哪一天——
   * `startTime`/`endTime` 只有 'HH:mm'，跨零点条目（23:00-01:00）的下课
   * 时刻属**次日**，没有日期就无从判定。
   *
   * 为什么用字符串而不是 Date：类型铁律「跨 IPC 不传 Date 对象，
   * 一律字符串 'YYYY-MM-DD' / 'HH:mm'」。
   */
  courseDate?: string
}
export interface ReminderPayload {
  id: string
  firedAt: string
  lines: ReminderLine[]
  /**
   * ★ V4.30：本次推送是否**静音**。
   *
   * 自动退场时会「裁剪掉已过期的行」并把剩余行重新推给渲染层重绘。
   * 那不是新提醒（不该再「叮」一声），故用此标记让渲染层跳过播声。
   */
  noSound?: boolean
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

/**
 * 教育部第四轮学科评估档位；null = 未出现在该学科的官方名单中。
 *
 * ★ C 档（'C+' / 'C' / 'C-'）是真实存在于数据中的：
 *   - 0810 复旦大学 = 'C'（第四轮位次 73/95）
 *   - 0816 东北大学 = 'C'、西安科技大学 = 'C+'、北京建筑大学 = 'C+'
 *   此前本类型只声明到 'B-'，属既有类型违规（数据里的 C 档值无法通过类型检查），
 *   已于 2026-10-03 补齐。
 *
 * 与轮播池的关系（2026-10-03 起）：C / C- 档院校一律不参与每日自动轮换，
 * C+ 及以上不受影响。判定逻辑见 electron/store.ts 的 setUniversityRotation。
 */
export type DisciplineLevel = 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | 'C+' | 'C' | 'C-' | null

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
  /** 学校公布的校风或学风，含类别标签。 */
  schoolCulture?: string
  motto: string | null
  /**
   * 官方英文校训原文。官方英文站未刊载或无官方校训者为 null（不自行翻译），
   * 核查来源与逐校说明见 docs/evidence/university-english-motto-20261223.md。
   */
  mottoEn?: string | null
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
  /**
   * V4.1：由用户手动新增 / 导入的院校（内置种子条目无此字段）。
   * 落库持久化，仅用于「可否删除」判定 —— 见 electron/store.ts `isDeletable`。
   */
  userAdded?: boolean
  /**
   * V4.1：**瞬态**标记，由主进程 `uni:list` 在内存中注入表示该行可否删除。
   * ⚠️ 绝不落盘：`writeUniversities` 写盘前会主动剥离此字段。
   */
  deletable?: boolean
  /**
   * V6 P1：字段三态台账（verified / officially_absent / unchecked）。
   * 可选：缺省时所有受控字段按 unchecked 处理；声明与校验见 src/lib/universityFieldStatus.ts。
   * 用户新增的记录暂不写该字段；任何字段值被人工改动后，对应声明必须失效为 unchecked。
   */
  fieldStatus?: FieldStatusMap
}

/** 院校库文件（public/universities.json 种子 与 userData/data/universities.json 同构） */
export interface UniversityLibrary {
  version: string
  updatedAt: string
  /**
   * V4.2：**可比较**的库版本号（纯 token，如 `"1"` / `"2026.10.1"`）。
   *
   * ⚠️ 不要用 `version` / `revision` 做版本比较：前者在种子里是 `"2026.10-0810 r2"` 这类
   * 人读标签，后者是一整段变更日志散文，两者都不可排序。
   *
   * 用途：种子版本更高时`readUniversityLibrary` 用种子覆盖 userData 的库
   * （合并保留 `userAdded` 条目 + 重算 rotation），从而让「改种子对老用户生效」。
   * 比较逻辑见 src/lib/universityRevision.ts 的 `shouldUpgradeLibrary`。
   */
  libRevision?: string
  /** 自由文本变更日志（仅供人阅读，**不可**用于比较） */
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
    /**
     * ★ V4.32：软科名次口径（决定徽章文案与表格列头）。
     * - `'bcsr'` → 「软科第 N · 前 X%」（BCSR2025 学科榜，year 2025）
     * - `'bcmr'` → 「软科专业榜第 N」（BCMR2026 专业榜，year 2026，无百分位段）
     *
     * ⚠️ 缺省 = `'bcsr'`（与既有四专业一致）。旧库没有该字段时按 bcsr 显示。
     */
    ruankeSource?: 'bcsr' | 'bcmr'
    /** 表格列头用的榜单名（如「软科 2025」/「软科专业榜 2026」）；缺省由 ruankeSource 推导 */
    ruankeColumnLabel?: string
  }
  /** V4：本专业归属（每个 universities-<code>.json 自带，与文件名一致） */
  discipline?: { code: string; name: string; majorName: string }
  /** V4：收录口径声明（逐字取自 disciplines.json 的 rankingPolicy，可核查） */
  scope?: Record<string, unknown>
  /** V4：本专业前沿方向；缺失 → [] */
  fieldDirections?: FieldDirection[]
  universities: University[]
}

/**
 * V3.4 · 新增院校的输入（设置页「院校库 → 新增院校」表单提交）。
 *
 * 全部字段都做宽松处理：主进程会 trim、判空、生成 id、补齐 University 的必填字段，
 * 所以这里只约束"用户可能提供什么"，不约束"库里最终长什么样"。
 */
export interface NewUniversityInput {
  /** 中文名（必填） */
  name: string
  /** 英文名；留空且未手填 id 时无法自动生成 id，会报错提示补填 */
  enName?: string
  /** 院校 id；留空则按英文名自动生成（规则见 src/lib/universityId.ts） */
  id?: string
  location?: string
  motto?: string
  /** 主色 hex（如 #660874）；提供时写入 brand.primary，其余三色留 null 由渲染层回退 */
  brandPrimary?: string
  /**
   * 是否参与每日轮播池。
   * ★ 默认 false：新增院校不能悄悄改变既有轮播池大小，否则每日轮换的整体结果都会漂移。
   */
  inRotation?: boolean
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
  /** uniId → 'YYYY-MM-DD'，24h 联网节流（背景/校徽已改为仅上传，不再联网，此字段保留向后兼容） */
  lastPhotoAttemptOn: Record<string, string>
  /**
   * 同校多背景当前显示序号：universityId → 第几张（0 起，越界由取图逻辑回绕）。
   * 切院校 / 跨日均不重置（持久保持用户停留的某一张）。
   */
  photoIndex: Record<string, number>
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
  /**
   * V3.3：true = 来自用户自定义图片目录（userData/uni-images/），
   * 优先级高于下载缓存与联网白名单。可选字段，缺省视为 false。
   */
  fromUser?: boolean
}

/** V3.3 用户自定义图片：某院校两类图的命中情况（仅上传，不联网） */
export interface UniversityCustomImageEntry {
  /** 校徽命中文件名（basename），null = 用户未提供 */
  emblem: string | null
  /** 校徽可直接加载的 themeimg:// URL（带 mtime）；null = 用户未提供 */
  emblemUrl: string | null
  /** 背景图命中文件名数组（按序号升序的 basename），空数组 = 用户未提供 */
  photos: string[]
}

/** V3.3 用户自定义图片扫描结果：universityId → 命中文件名 */
export type UniversityCustomImages = Record<string, UniversityCustomImageEntry>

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
  /**
   * 院校数据上次更新日期（university-state 的 lastLibraryUpdatedAt，'YYYY-MM-DD'）；
   * 从未更新过为 null。可选字段：老调用方不读它，缺省视为 null。
   */
  lastLibraryUpdatedAt?: string | null
  /**
   * 榜单证据库版本号（`discipline-rankings.json` 的 version，如 '2026.10-r3'）。
   * 可选：读不到（文件缺失 / 老版本不返回）时为 null 或省略，UI 据此整行不显示。
   */
  libraryDataVersion?: string | null
  /** 榜单证据库内容定稿日（'YYYY-MM-DD'）；含义与「应用何时同步过」不同 */
  libraryDataUpdatedAt?: string | null
  /** 应用侧最近一次成功同步榜单的时间戳（ISO）；从未同步过为 null */
  libraryLastSyncedAt?: string | null
}

// ===================== 软科三榜年度同步（主进程 net.fetch；IPC 结果契约）=====================

/**
 * 单个专业的 diff 明细（V4.19：随同步结果返回，供渲染层「人工确认」步骤展示核对清单）。
 * 与主进程 electron/rankingSync.ts 的 diffSchools 输出逐字段对应。
 */
export interface DisciplineDiff {
  /** 专业代码（如 0810 / 0839） */
  code: string
  /** 专业名称（用于 UI 展示） */
  name: string
  /** 新增院校（重算后有、旧数据没有） */
  added: string[]
  /** 移除院校（旧数据有、重算后没有） */
  removed: string[]
  /** 档位变化，形如「校名: 旧档 → 新档」 */
  tierChanged: string[]
}

/**
 * 软科三榜（BCMR / BCSR / GRAS）一次同步的结果。
 * 主进程 electron/rankingSync.ts 的 runRankingSync 返回，渲染层直出。
 */
export interface RankingSyncResult {
  /** 全程无失败（抓取 / 归一化 / 名单重算 / 落盘） */
  ok: boolean
  /** 本次是否落盘（dry-run、拒绝写入或落盘失败均为 false） */
  wrote: boolean
  /** 名单 diff 计数；同步整体失败（未走完）时为 null —— 与「零变化」明确区分，不混淆 */
  added: number | null
  removed: number | null
  tierChanged: number | null
  /**
   * V4.19：逐专业 diff 明细。**「人工确认写入」的第二步靠它展示核对清单**——
   * 没有明细用户就是在盲写，守卫的意义（变动必须人工确认）也就落空了。
   */
  details: DisciplineDiff[]
  /** 可读错误信息（网络失败 / 参数配错 / 结构异常 / 落盘失败；成功时为空数组） */
  errors: string[]
  /** 完成时间（ISO 8601） */
  finishedAt: string
  /** 给人看的一句话结论（snackbar 直出） */
  message: string
  /**
   * true = 按守卫**拒绝写入**，原数据文件未动。两种成因：
   *   ① 名单有变动（added/removed/tierChanged 非零）—— 变动必须人工确认（第 1 期纪律）；
   *   ② 重算结果与本地数据不是逐字节一致（名次列有差异）—— 防止 gras 列被静默改写。
   * 此时 ok 仍为 true（核对本身成功了），wrote 为 false；IPC 侧据此**不关**过期提示条。
   * ★ V4.19：用户看过 details 并显式确认后会再发一次 `confirmed: true`，守卫放行。
   */
  blockedByDiff: boolean
}

/** ranking:status 的返回。内存态：重启后 last 清空 */
export interface RankingSyncStatus {
  /** 是否正在同步（并发守卫：同步进行中再次触发会得到失败结果） */
  running: boolean
  /** 上次同步结果；本次进程还没同步过为 null */
  last: RankingSyncResult | null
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

// ===================== 近期动态（frontier updates）· schema v1 =====================

/**
 * 单条近期动态（论文 / 政策 / 报告 / 行业消息）。
 *
 * ★ 与「前沿方向」（`FieldDirection`）是两类内容，不要合并：
 *   方向 = 学科长期研究主题（按季度审核）；动态 = 带发布日期的单条事件（按批次发布）。
 *
 * ★ 为什么 `disciplineCodes` 是**数组**而不是单个 `disciplineCode`：
 *   现库里「具身智能」同时是 0811 与 0812 的方向，「AI 安全」同属 0812 与 0839。
 *   单值字段只有两种结局 —— 同一条内容复制成多份（`id` 撞车、去重失效），
 *   或只挂一个专业（其他专业永远看不到）。**去重键是 `id`（全局唯一），
 *   不是 `(code, title)`**，跨学科条目只存一条、挂多个代码。
 */
export interface FrontierUpdate {
  /** 全局唯一、稳定不变（去重与收藏的唯一依据）。建议 `<publishedAt>-<source>-<slug>` */
  id: string
  /** 所属专业代码，至少 1 个，按主次排序；须存在于 public/disciplines.json 的 code 集合 */
  disciplineCodes: string[]
  /** 显式跨学科标注（仅用于 UI 徽标）。`disciplineCodes.length > 1` 时语义上已跨学科 */
  crossDiscipline?: boolean
  title: string
  /** 摘要正文；上限 200 个中文字符，超长即校验失败 */
  summary: string
  /** 摘要性质：source = 来源原文摘要；editorial = 编辑概述（须据此署名） */
  summaryKind: 'source' | 'editorial'
  /** 内容发布日期 'YYYY-MM-DD'（**不是**抓取时间，不得晚于数据集 `edition`） */
  publishedAt: string
  sourceName: string
  /** 原始链接；只接受 https（远端数据不接受明文 http） */
  sourceUrl: string
  contentType: 'paper' | 'policy' | 'report' | 'news'
  /** 来源与转载说明（可选） */
  licenseNote?: string
}

/** 一份「近期动态」数据集 = 一个发布批次（schema v1） */
export interface FrontierUpdateDataset {
  /** 结构版本；不等于 1 时客户端必须拒绝读写，避免旧代码抹掉新字段 */
  schemaVersion: 1
  /** 批次发布日 'YYYY-MM-DD'（不是数据覆盖的日期范围） */
  edition: string
  /** 生成时间，ISO 8601 */
  generatedAt: string
  items: FrontierUpdate[]
}

/**
 * 单个专业的动态检查/缓存状态（路线 B 才用；路线 A 随版本发布不需要运行时写入）。
 * ★ `autoCheck` 必须是**持久化**字段而不是 UI 开关初值：否则重装、迁移、
 *   多 profile 场景会回到默认值，而用户以为已关闭。
 */
export interface FrontierUpdateState {
  disciplineCode: string
  /** 上次检查时间（无论成败） */
  lastCheckedAt?: string
  /** 上次成功更新时间（决定界面是否提示「内容已 N 天未更新」） */
  lastSuccessfulUpdateAt?: string
  /** 超过该天数未成功更新 → 界面显式提示陈旧（默认 14） */
  staleAfterDays: number
  /** 自动检查开关（持久化，默认 false） */
  autoCheck: boolean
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

// ===================== V4 · 节假日与调休 =====================

/** 日期性质。normal 不入表。 */
export type HolidayKind = 'holiday' | 'workday'

/** 单日性质记录 */
export interface HolidayDay {
  date: string                 // 'YYYY-MM-DD'
  kind: HolidayKind
  name?: string                // 展示名，如「国庆节」「国庆调休上班」
  asWeekday?: Weekday          // 仅 workday 有效；缺省 = 按自然星期
  origin: 'national' | 'school' | 'user' | 'rule' | 'import'
  /** 缺省 = confirmed；tentative 只影响界面角标，不改变任何判定 */
  confidence?: 'confirmed' | 'tentative'
  /** origin==='national' | 'school' 时的通知标题 */
  source?: string
}

/** 年度数据节 */
export interface HolidayYear {
  source: string
  days: HolidayDay[]
}

/** 用户文件 userData/data/holidays.json */
export interface HolidayFile {
  schemaVersion: 1
  version: string
  updatedAt: string
  years: Record<string, HolidayYear>
  overrides: HolidayDay[]
}

/** holiday:get 返回的最终快照（种子 ∪ 用户文件 ∪ 兜底 已合并完毕） */
export interface HolidaySnapshot {
  version: string
  updatedAt: string
  source: string
  /** 有官方数据的年份 */
  coveredYears: number[]
  /** 学期跨度内、但无官方数据的年份（非空 → 界面必须提示） */
  fallbackYears: number[]
  overrideCount: number
  /**
   * 校级假日层所归属的院校名（取自种子 `holidays-cn.json` 的 `schoolLayer.school`）。
   *
   * 存在的意义：「所在学校」是一个**按学校名匹配**的校级假日控件，**不受专业库成员资格限制** ——
   * 某校即便不在用户当前专业的院校库里，只要种子为它提供了校级假日差异，它也必须能出现在
   * 「所在学校」选项中，否则该校的校庆停课 / 秋假等差异永远无法生效。
   * 空串 = 种子未声明校级层（或该层未启用）。
   */
  schoolLayerSchool: string
  /** 稀疏表，键 'YYYY-MM-DD'；不含普通日；含兜底规则物化项 */
  days: Record<string, HolidayDay>
}

// ===================== V4 · 多专业（P2） =====================

/**
 * 院校在本学科的档位（五态，2026-10-02 新口径）。
 *
 * | 值          | 含义       | 判定                                                        |
 * |-------------|-----------|------------------------------------------------------------|
 * | `core`      | 核心       | BCMR2026 评级 = A+                                          |
 * | `standard`  | 标准       | BCMR2026 评级 = A                                           |
 * | `basic`     | 达标       | **有** BCMR2026 评级但低于 A（如 B+、B）                      |
 * | `program101`| 101 计划   | 入选教育部计算机领域「101 计划」33 所试点高校（仅对 0812 生效）|
 * | `extended`  | 扩展       | 无 BCMR 评级，但被 GRAS / BCSR 收录                           |
 *
 * ⚠️ 这是**派生值，不是数据字段** —— 由证据库 `discipline-rankings.json` 运行时推导
 * （见 src/lib/discipline.ts 的 tierOf），**绝不写进 universities-*.json**，
 * 也不进 `University` 类型，避免出现「数据文件里一份、代码里一份」的两套口径。
 */
export type DisciplineTier = 'core' | 'standard' | 'basic' | 'program101' | 'extended'

/** 单个专业（与 public/disciplines.json 的 disciplines[] 条目一一对应） */
export interface Discipline {
  /** 仅有部分排名和学科资料，需标明核验范围。 */
  pilot?: boolean
  /** 一级学科代码，如 '0810' */
  code: string
  /** 一级学科名，如 '信息与通信工程' */
  name: string
  /** 本科专业名，如 '通信工程' */
  majorName: string
  majorCode: string
  category: string
  /** 本专业院校库文件名，如 'universities-0810.json' */
  library: string
  /** null = 该学科不在 GRAS 的 57 个学科之列 */
  grasSubject: string | null
  grasSubjectAvailable: boolean
  order: number
  enabled: boolean
  isDefault?: boolean
  note?: string
  /**
   * ★ V4.32：软科名次口径（**专业目录是唯一真值源**）。
   *
   * - `'bcsr'` → 名次取自 BCSR2025 一级学科榜（year 2025，徽章含「· 前 X%」）
   * - `'bcmr'` → 该专业无 BCSR 学科榜，名次取自 BCMR2026 本科专业榜
   *   （year 2026，徽章**无**百分位段，文案须写明榜不同、不可横向比较）
   *
   * ⚠️ 缺省 = `'bcsr'`（与既有四专业一致）。
   * ⚠️ **不要在别处重复声明** —— assemble 脚本、设置页、徽章构造都从这里读，
   *    否则两处会各自漂移（这正是本轮反复出现的那类问题）。
   */
  ruankeSource?: 'bcsr' | 'bcmr'
  /**
   * ★ V4.32：是否豁免「有 BCMR 评级者须 ≥ B+」门槛（`rankingPolicy.selection` 的成文口径）。
   *
   * ⚠️ 豁免**必须显式声明在目录里**，不能只活在测试代码中 ——
   *   否则「规则与实现脱节」这个病根只是从代码挪到了测试，且无人能查。
   *
   * 现仅 `1401` 集成电路科学与工程豁免（单榜专业：BCSR 无交叉学科门类榜、
   *   GRAS 无集成电路学科，名单只能来自 BCMR 专业榜；该榜 67 所里 ≥B+ 仅 40 所）。
   * ⚠️ 豁免**可过期失效**：若将来该专业补上 BCSR/GRAS 榜、规模能过门槛，
   *   就应撤掉本豁免。判定依据见 `bPlusExemptReason`。
   */
  bPlusExempt?: boolean
  /** 豁免理由（人读，须写明「为什么该专业豁免」与「什么条件下应撤销」） */
  bPlusExemptReason?: string
}

/** public/disciplines.json（种子，只读） */
export interface DisciplineCatalog {
  schemaVersion: number
  version: string
  updatedAt: string
  defaultCode: string
  rankingPolicy: {
    primary: string[]
    crossCheck: string[]
    statement: string
    evidenceFile: string
    selection: string
    /**
     * 档位口径文案，键即 DisciplineTier 的五个取值：
     * core / standard / basic / program101 / extended（basic、program101 为 2026-10-02 新增）。
     * 用 Record<string, string> 而非固定键：新增档位时不必改类型，读取侧按键取值即可。
     */
    tier: Record<string, string>
    conflictHandling: string
  }
  disciplines: Discipline[]
  uiCopy: {
    switchTitle: string
    switchHint: string
    missingGras: string
  }
}

/** 证据库 selection.phase1.schools[] 的一条（档位的唯一权威来源） */
export interface DisciplineRankingSchool {
  school: string
  by: string[]
  gras: number | null
  bcmr: number | null
  bcsr: number | null
  /** 'core' | 'standard' | 'basic' | 'program101' | 'extended'；脏值时按「未入选」处理，绝不猜档 */
  tier: string
}

/** 证据库 bcmr.list[] 的一条（兜底：A+ → core、A → standard、其它非空评级 → basic） */
export interface DisciplineRankingBcmrEntry {
  rank: number
  school: string
  score: number | null
  tier: string | null
}

/**
 * public/discipline-rankings.json（证据库，只读）。
 * ⚠️ 实测结构：`selection.phase2` **只有 {cutoff, counts, deltaFromPhase1}，
 * 没有 schools 数组** —— 档位只能从 `selection.phase1.schools[]` 取。
 * phase1 规模随证据库口径调整（2026-10-02 起名次线放宽到 20），**不在此硬编码**。
 * 另有顶层 `program101`（101 计划名单，只对 appliesTo 内的学科生效）参与档位判定，
 * 优先级介于 phase1 与 bcmr 兜底之间（见 discipline.ts 的 tierOf）。
 * ★ V4.32 补声明了三榜字段（bcmr / bcsr / gras）—— 它们**参与派生**（不是纯展示），
 *   字段名一旦漂移会静默改写事实，故必须进类型系统受保护。
 */
export interface DisciplineRankings {
  schemaVersion?: number
  version?: string
  updatedAt?: string
  /** 101 计划（计算机领域）名单；只对 appliesTo 里的学科生效 */
  program101?: {
    name?: string
    abbr?: string
    appliesTo?: string[]
    schoolCount?: number
    schools?: string[]
    [key: string]: unknown
  }
  disciplines: Array<{
    code: string
    name?: string
    selection?: {
      phase1Cutoff?: number
      phase2Cutoff?: number
      phase1?: { cutoff?: number; schools?: DisciplineRankingSchool[] }
      phase2?: {
        cutoff?: number
        counts?: Partial<Record<'total' | DisciplineTier, number>>
        deltaFromPhase1?: number
      }
      rotation?: string[]
    }
    bcmr?: {
      schoolCount?: number
      aplusCutoff?: number
      list?: DisciplineRankingBcmrEntry[]
    }
    /**
     * BCSR（中国最好学科排名）名单 —— V4.32 补声明。
     * ⚠️ 只有 `rank` / `school` 两个有效字段（BCSR 不发评级）。
     * ⚠️ 1401 交叉学科门类（14xx）无榜 ⇒ 该字段可能为空数组。
     */
    bcsr?: {
      schoolCount?: number
      champion?: string | null
      list?: Array<{ rank?: number; school?: string }>
      listIsComplete?: boolean
    }
    /**
     * GRAS（世界一流学科排名）名单 —— V4.32 补声明。
     *
     * ★★ 字段名是**契约**：`chinaMainlandOrder`（中国内地序，按名次升序，下标即名次）。
     *   曾一度被写成 `list`（`scripts/merge-new-disciplines.mjs` 造成），
     *   而 `computePhase1` 只读 `chinaMainlandOrder` ⇒ 那个错名会让 GRAS 整条腿
     *   **静默丢失**（0811 曾因此复算只得 46 所，实为 51 所）。
     *   现已在 `src/lib/rankingSync.ts` 的 `computePhase1` 入口加**抛错式护栏**，
     *   并在这里声明字段名 —— 两道防线共同防止再次漂移。
     *
     * ⚠️ 0839 / 0816 / 0808 / 1401 无 GRAS 对应学科 ⇒ 该数组为空或整个字段缺失。
     */
    gras?: {
      subject?: string | null
      subjectCode?: string | null
      nearestSubject?: { subject: string; worldNo1_2026?: string | null } | null
      chinaMainlandOrder?: Array<{ order?: number; world?: string | null; school: string; province?: string | null }>
      note?: string
    }
  }>
}

/** disc:get / disc:switch 的返回快照。today 为 null = 该专业院校库尚无数据（空库降级，不抛错） */
export interface DisciplineSnapshot {
  current: Discipline
  today: TodayUniversity | null
  fieldDirections: FieldDirection[]
  /** universityId → 档位；null = 未入选（界面显示「未入选」，绝不猜档） */
  tierByUniversity: Record<string, DisciplineTier | null>
  /**
   * ★ V4.13：当前专业**实际加载到的**院校库版本（人读标签，如 `2026.10-0810 r2`）。
   *
   * 用途：设置页「院校数据版本」展示。⚠️ 此前该处是写死的 `'2026.09'`，
   * 与种子早已脱节。**新增字段、可选**，故不破坏既有解构与断言。
   *
   * ⚠️ 与 `libRevision` 语义不同，不可混用：
   *   - `version` 是人读标签（含专业码与修订号），**不可比较**，只用于显示；
   *   - `libRevision` 是纯 token，用于「种子是否比用户库新」的比较。
   */
  libraryVersion?: string
  /**
   * ★ V4.32：当前专业的软科名次口径（**可选**，不影响既有解构）。
   *
   * - `'bcsr'` → 名次取自 BCSR2025 一级学科榜（year 2025，徽章含「· 前 X%」）
   * - `'bcmr'` → 该专业无 BCSR 学科榜，名次取自 BCMR2026 本科专业榜
   *   （year 2026，徽章**无**百分位段）
   *
   * 用途：设置页的「数据说明」必须按当前专业显示真实口径 ——
   * 此前那里写死了「信息与通信工程学科」「2025 中国最好学科排名」，
   * 切到其它专业会显示错误的学科名与榜单年份。
   */
  ruankeSource?: 'bcsr' | 'bcmr'
}

export interface DisciplineSwitchResult extends DisciplineSnapshot {
  previousCode: string
}
