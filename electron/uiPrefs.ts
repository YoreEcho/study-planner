/**
 * V3 UI 偏好持久化（electron/uiPrefs.ts）
 *
 * 硬约束 C1：所有新配置独立 JSON（userData/ui-prefs.json），绝不进 settings.json。
 * 该文件 1:1 复用 electron/store.ts 的覆盖层模式（university-brand-overrides.json + normalizeBrandOverrides）：
 *   - 原子写盘：复用 store.ts 的 writeJsonAtomic（先写 *.tmp 再 rename）
 *   - 脏数据兜底：normalizeUiPrefs() 逐字段校验类型 / 取值范围，异常一律回落默认值，绝不抛错
 *
 * 取值契约（min/max/默认值）逐条来自设计稿 docs/v3-preview/settings-preview.html:436-455，未自造。
 */
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type { ColorMode, UiColorCard, UiPrefs, WidgetSections } from '../src/types'
import { normalizeWidgetBounds, reconcileWidgetCollapsed } from '../src/lib/widgetBounds'
import { normalizeWidgetDock } from '../src/lib/widgetDock'
import { normalizeThemeMode } from '../src/lib/themeMode'
import { writeJsonAtomic } from './store'

/** UI 偏好契约版本 */
const UI_PREFS_VERSION = 1

/** 四个滑块的取值范围（与设计稿 settings-preview.html:436-455 逐条对应） */
export const UI_PREFS_RANGES = {
  cardAlpha: { min: 60, max: 100 },
  blurPx: { min: 0, max: 24 },
  maskDepth: { min: 40, max: 95 },
  widgetAlpha: { min: 50, max: 100 },
  /** 同校多背景自动轮播间隔（秒）：下限 10s 防抖，上限 10min */
  carouselSeconds: { min: 10, max: 600 },
  /** 导入课表的课程提醒提前量（分钟）：clamp 后 snap 到 5 的倍数，见 snapAdvance5 */
  courseAdvance: { min: 0, max: 120 },
  /** 挂件专注计时时长（分钟）：下限 5 防设成 0，上限 120（2 小时）足够一轮学习；步长 5 */
  focusMinutes: { min: 5, max: 120 }
} as const

/** 默认 UI 偏好（字段与设计稿默认 value 一致） */
export const DEFAULT_UI_PREFS: UiPrefs = {
  version: 1,
  colorMode: 'follow',
  fixedColor: null,
  themeMode: 'light',
  cardAlpha: 92,
  blurPx: 10,
  maskDepth: 78,
  widgetAlpha: 92,
  /** 减少透明效果：默认关闭（保留默认的毛玻璃观感），用户可在设置页显式开启 */
  reduceTransparency: false,
  bgImageEnabled: true,
  customBgPath: null,
  bgAutoCarousel: false,
  bgCarouselSeconds: 60,
  /** 默认提前 10 分钟：与用户对「上课前提醒」的直觉一致 */
  courseAdvanceMinutes: 10,
  /** 裁切工具目录：null = 未指定，启动时自动解析（见 electron/cropper.ts） */
  cropperPath: null,
  /** 默认所在学校：空 = 未选择（首次启动引导用户选择；留空则仅展示国家统一节假日，不套用任何校级假日） */
  school: '',
  /** 首次启动院校引导是否已处理（选过或跳过）；用于避免每次启动都弹引导 */
  schoolGuideDone: false,
  /** V4.1 阶段 4：桌面挂件默认开启 */
  widgetEnabled: true,
  /** V4.1 阶段 4：默认不折叠（综合态420px 高） */
  widgetCollapsed: false,
  /** V5.3：默认自由悬浮；贴边后记住方向 */
  widgetDock: null,
  /** V4.1 阶段 4：位置/尺寸记忆；null = 首次启动，用视觉稿默认位置 */
  widgetPos: null,
  /** V4.1 阶段 4：三模块默认全开 */
  widgetSections: { schedule: true, countdown: true, focus: true },
  /**
   * V4.1 阶段 4 · 桌面挂件专注时长（分钟）：默认 25（番茄钟的经典值，也是上一版硬编码值）。
   * 合法区间 [5, 120]、步长 5，详见悬浮窗视觉稿第 2 节「专注时长轮盘」。
   */
  widgetFocusMinutes: 25,
  /** 近期动态已读基线（按专业）：空映射 = 从未查看，本专业全部算「新」 */
  frontierLastViewedByCode: {}
}

/** 合法 6 位 hex 色号 */
const HEX_RE = /^#[0-9a-fA-F]{6}$/

/** 将未知数值收敛到 [min, max] 的整数；非法（非有限数）回落到 fallback */
function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  const n = Math.round(v)
  if (n < min) return min
  if (n > max) return max
  return n
}

/**
 * 课程提醒提前量归一化：先 clamp 到 [0, 120]，再 snap 到 5 的倍数。
 * 公式与 electron/scheduler.ts 的 clampAdvance 完全一致，保证「设置页取值 == 提醒引擎取值」。
 * 非法（非 number / NaN / Infinity）→ 回落 fallback（默认 10）。
 *
 * @param v 原始值（类型不可信，落盘可能被手工编辑）
 * @param fallback 非法输入时的回落值
 */
function snapAdvance5(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  const { min, max } = UI_PREFS_RANGES.courseAdvance
  return Math.round(Math.min(max, Math.max(min, v)) / 5) * 5
}

/**
 * 挂件专注时长归一化：先 clamp 到 [5, 120]，再 snap 到 5 的倍数。
 *
 * 与 snapAdvance5 同公式、不同区间，故单独一份（不合并）以保持各自的语义边界清晰。
 * 非法（非 number / NaN / Infinity）→ 回落 fallback（默认 25）。
 *
 * @param v 原始值（类型不可信，ui-prefs.json 可被手工编辑）
 * @param fallback 非法输入时的回落值
 */
function snapFocusMinutes5(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  const { min, max } = UI_PREFS_RANGES.focusMinutes
  return Math.round(Math.min(max, Math.max(min, v)) / 5) * 5
}

/** 专业代码格式：4 位数字（0000 / 0810 / 0839 …）。同时挡掉 `__proto__` 之类的原型污染键。 */
const DISCIPLINE_CODE_RE = /^\d{4}$/

/**
 * 近期动态「已读基线」归一化：键=专业代码，值=可解析的 ISO 时间戳。
 *
 * ui-prefs.json 可被手工编辑，且这份映射会随每次切视图增长，脏数据概率高于标量字段，
 * 所以逐条校验：**非法条目只丢弃自己，不影响其他专业**（Codex 二次复审要求按专业隔离，
 * 归一化层同样不能让一个专业的脏值污染另一个专业）。
 *
 * @returns 恒为普通对象；无合法条目时为 `{}`（该专业算「从未查看」→ 全部算新）
 */
function normalizeFrontierViewedByCode(v: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [code, stamp] of Object.entries(v)) {
    if (!DISCIPLINE_CODE_RE.test(code)) continue
    if (typeof stamp !== 'string' || Number.isNaN(Date.parse(stamp))) continue
    out[code] = stamp
  }
  return out
}

/** 归一化单个固定色卡；任一必填字段非法则整体丢弃（返回 null） */
function normalizeColorCard(raw: unknown): UiColorCard | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const c = raw as Partial<UiColorCard>
  if (typeof c.hex !== 'string' || !HEX_RE.test(c.hex)) return null
  if (typeof c.deep !== 'string' || !HEX_RE.test(c.deep)) return null
  if (typeof c.c2 !== 'string' || !HEX_RE.test(c.c2)) return null
  if (typeof c.tint !== 'string' || !HEX_RE.test(c.tint)) return null
  if (typeof c.name !== 'string' || c.name.trim() === '') return null
  return {
    hex: c.hex,
    deep: c.deep,
    c2: c.c2,
    tint: c.tint,
    name: c.name.trim(),
    src: typeof c.src === 'string' && c.src.trim() !== '' ? c.src.trim() : undefined
  }
}

/**
 * 挂件三模块勾选归一化：逐字段独立回落。
 * 单个字段非法（缺省 / 非布尔）→ 用默认值 true（用户决策②：默认全开），
 * 而不是整体丢弃 —— 否则用户勾掉一个模块后重启，另外两个会被意外重置。
 */
function normalizeWidgetSections(raw: unknown): WidgetSections {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_UI_PREFS.widgetSections }
  }
  const s = raw as Partial<WidgetSections>
  const pick = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  return {
    schedule: pick(s.schedule, DEFAULT_UI_PREFS.widgetSections.schedule),
    countdown: pick(s.countdown, DEFAULT_UI_PREFS.widgetSections.countdown),
    focus: pick(s.focus, DEFAULT_UI_PREFS.widgetSections.focus)
  }
}

/**
 * UI 偏好归一化：脏数据一律回落默认值，绝不抛出。
 * - 缺失 / 非对象 → 整体默认
 * - 逐字段：类型错误 / 超范围 → 各自回落（滑块 clamp 到区间，布尔/字符串严格校验）
 * - fixedColor：非法色卡 → null
 */
export function normalizeUiPrefs(raw: unknown): UiPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_UI_PREFS }
  }
  const p = raw as Partial<UiPrefs>
  const colorMode: ColorMode = p.colorMode === 'fixed' ? 'fixed' : 'follow'
  // ★ 归一化必须**先于**折叠态纠正：reconcileWidgetCollapsed 以「归一化后的尺寸」
  //   为权威去判 flag（见 widgetBounds.ts 的说明）。顺序反了就会拿未夹过的旧高度
  //   去判折叠态，脏数据纠正就失效了。
  const widgetPos = normalizeWidgetBounds(p.widgetPos)
  return {
    version: UI_PREFS_VERSION,
    colorMode,
    fixedColor: normalizeColorCard(p.fixedColor),
    themeMode: normalizeThemeMode(p.themeMode),
    cardAlpha: clampInt(p.cardAlpha, UI_PREFS_RANGES.cardAlpha.min, UI_PREFS_RANGES.cardAlpha.max, DEFAULT_UI_PREFS.cardAlpha),
    blurPx: clampInt(p.blurPx, UI_PREFS_RANGES.blurPx.min, UI_PREFS_RANGES.blurPx.max, DEFAULT_UI_PREFS.blurPx),
    maskDepth: clampInt(p.maskDepth, UI_PREFS_RANGES.maskDepth.min, UI_PREFS_RANGES.maskDepth.max, DEFAULT_UI_PREFS.maskDepth),
    widgetAlpha: clampInt(
      p.widgetAlpha,
      UI_PREFS_RANGES.widgetAlpha.min,
      UI_PREFS_RANGES.widgetAlpha.max,
      DEFAULT_UI_PREFS.widgetAlpha
    ),
    // 减少透明效果：老 ui-prefs.json 没有该字段 → 补默认 false（不改变既有观感）
    reduceTransparency:
      typeof p.reduceTransparency === 'boolean' ? p.reduceTransparency : DEFAULT_UI_PREFS.reduceTransparency,
    bgImageEnabled: typeof p.bgImageEnabled === 'boolean' ? p.bgImageEnabled : DEFAULT_UI_PREFS.bgImageEnabled,
    customBgPath:
      typeof p.customBgPath === 'string' && p.customBgPath.trim() !== '' ? p.customBgPath.trim() : null,
    bgAutoCarousel: typeof p.bgAutoCarousel === 'boolean' ? p.bgAutoCarousel : DEFAULT_UI_PREFS.bgAutoCarousel,
    bgCarouselSeconds: clampInt(
      p.bgCarouselSeconds,
      UI_PREFS_RANGES.carouselSeconds.min,
      UI_PREFS_RANGES.carouselSeconds.max,
      DEFAULT_UI_PREFS.bgCarouselSeconds
    ),
    courseAdvanceMinutes: snapAdvance5(p.courseAdvanceMinutes, DEFAULT_UI_PREFS.courseAdvanceMinutes),
    // ★ 不做 existsSync 校验：归一化必须是纯函数、不碰 fs（与此文件既有风格一致）。
    //   目录是否存在由 electron/cropper.ts 解析时判断，失效路径会自动回落到同级目录。
    cropperPath: typeof p.cropperPath === 'string' && p.cropperPath.trim() !== '' ? p.cropperPath.trim() : null,
    // 所在学校：空 / 非法 → 回落默认（空 = 未选）。仅与 schoolLayer.school 比对时消费。
    school:
      typeof p.school === 'string' && p.school.trim() !== '' ? p.school.trim() : DEFAULT_UI_PREFS.school,
    // 院校引导标记：缺省回落 false（未处理）
    schoolGuideDone: typeof p.schoolGuideDone === 'boolean' ? p.schoolGuideDone : DEFAULT_UI_PREFS.schoolGuideDone,
    // —— V4.1 阶段 4 · 桌面挂件（硬约束 C1：全部落 ui-prefs.json，不进恒 6 字段的 Settings）——
    widgetEnabled: typeof p.widgetEnabled === 'boolean' ? p.widgetEnabled : DEFAULT_UI_PREFS.widgetEnabled,
    // ★ 不再直接回落：旧版persistWidgetBounds 用窗口高度反推过这个 flag，
    //   「用户在折叠态拖了一下窗口」就会把它误写成 false（实测脏数据）。
    //   改为由归一化后的尺寸纠正 —— 尺寸是权威，flag 只是线索。
    widgetCollapsed: reconcileWidgetCollapsed(p.widgetCollapsed, widgetPos),
    widgetDock: normalizeWidgetDock(p.widgetDock),
    // ★ 越界校验不在此处做：normalizeUiPrefs 是纯函数、不碰 electron/screen。
    //   workArea 包含判定由 main.ts 的 ensureWidgetWindow 在真正建窗时用
    //   resolveWidgetBounds() 完成（换显示器 / 拔外设的越界场景由那个函数回落默认）。
    widgetPos,
    widgetSections: normalizeWidgetSections(p.widgetSections),
    // 老档（阶段 4 之前写的 ui-prefs.json）没有这个字段 → undefined → 回落默认 25。
    // 非法值（负数 / NaN / 字符串）同样回落 25，保证渲染层拿到的恒为合法的 5 的倍数。
    widgetFocusMinutes: snapFocusMinutes5(p.widgetFocusMinutes, DEFAULT_UI_PREFS.widgetFocusMinutes),
    // 已读基线（按专业）：逐条校验，非法时间戳/非法 code 只丢自己。
    // 绝不能把非法字符串传进 countNewSinceViewed —— 字符串比较会把所有条目判成「新」。
    frontierLastViewedByCode: normalizeFrontierViewedByCode(p.frontierLastViewedByCode)
  }
}

/** ui-prefs.json 绝对路径（userData 根，与 store.ts 的 data/ 子目录同级独立） */
export function getUiPrefsPath(): string {
  return path.join(app.getPath('userData'), 'ui-prefs.json')
}

/** 读取 UI 偏好；文件缺失或损坏 → 归一化后的默认值 */
export function readUiPrefs(): UiPrefs {
  try {
    const filePath = getUiPrefsPath()
    if (!fs.existsSync(filePath)) return { ...DEFAULT_UI_PREFS }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as unknown
    return normalizeUiPrefs(parsed)
  } catch {
    return { ...DEFAULT_UI_PREFS }
  }
}

/**
 * 写入 UI 偏好：先归一化（保证落盘内容干净）→ 原子写盘 → 返回实际写入值。
 * @param prefs 待写入的偏好（可含脏数据，写前统一归一化）
 * @returns 归一化后真正落盘的对象
 */
export function writeUiPrefs(prefs: unknown): UiPrefs {
  const normalized = normalizeUiPrefs(prefs)
  writeJsonAtomic(getUiPrefsPath(), normalized)
  return normalized
}
