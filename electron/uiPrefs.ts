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
import type { ColorMode, UiColorCard, UiPrefs } from '../src/types'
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
  courseAdvance: { min: 0, max: 120 }
} as const

/** 默认 UI 偏好（字段与设计稿默认 value 一致） */
export const DEFAULT_UI_PREFS: UiPrefs = {
  version: 1,
  colorMode: 'follow',
  fixedColor: null,
  cardAlpha: 92,
  blurPx: 10,
  maskDepth: 78,
  widgetAlpha: 92,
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
  schoolGuideDone: false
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
  return {
    version: UI_PREFS_VERSION,
    colorMode,
    fixedColor: normalizeColorCard(p.fixedColor),
    cardAlpha: clampInt(p.cardAlpha, UI_PREFS_RANGES.cardAlpha.min, UI_PREFS_RANGES.cardAlpha.max, DEFAULT_UI_PREFS.cardAlpha),
    blurPx: clampInt(p.blurPx, UI_PREFS_RANGES.blurPx.min, UI_PREFS_RANGES.blurPx.max, DEFAULT_UI_PREFS.blurPx),
    maskDepth: clampInt(p.maskDepth, UI_PREFS_RANGES.maskDepth.min, UI_PREFS_RANGES.maskDepth.max, DEFAULT_UI_PREFS.maskDepth),
    widgetAlpha: clampInt(
      p.widgetAlpha,
      UI_PREFS_RANGES.widgetAlpha.min,
      UI_PREFS_RANGES.widgetAlpha.max,
      DEFAULT_UI_PREFS.widgetAlpha
    ),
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
    schoolGuideDone: typeof p.schoolGuideDone === 'boolean' ? p.schoolGuideDone : DEFAULT_UI_PREFS.schoolGuideDone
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
