/**
 * 课表条目（CourseEntry）输入校验与归一化 —— IPC 边界的唯一裁决点
 * =============================================================================
 * ★ 为什么补这个模块（外部代码审查结论）
 * -----------------------------------------------------------------------------
 * `course:replaceAll` 曾是全项目**最脏的输入边界却校验最弱**的通道：
 *
 *   const entries = raw as CourseEntry[]        // ← 裸断言，e 的每个字段都不可信
 *   id: e.id || crypto.randomUUID(),            // ← truthy 的非字符串 id（数字 123 / 对象…）
 *                                               //    会绕过 UUID 重生成并被原样写盘
 *   weekday: e.weekday                          // ← 可为 0 / 8 / 99 / -1 / 'x'
 *                                               //    → 条目永不匹配任何一天，静默丢失
 *
 * 其它字段（startTime / endTime / courseName / location / teacher /
 * periodRaw / weeksRaw）此前也全无约束，渲染层传什么就写什么。
 * 渲染层这一跳是「用户点导入 → 整表覆盖」，一条脏数据即可毁掉整张课表，
 * 且脏值一旦落盘，后续只表现为「课不见了」，极难定位。
 *
 * 本模块把「渲染层 → 主进程」这一跳收紧到：
 *   ① 类型边界：每个字段的**类型**必须明确（不合法即报错，不静默转）；
 *   ② 值域边界：weekday 必须落在 1-7；字符串长度有上限；
 *   ③ 归一化边界：可安全补齐的字段（id / createdAt / updatedAt）由主进程补，
 *      **绝不**把渲染层的脏值原样写盘。
 *
 * ★ 硬约束 C3（周次铁律）—— 本模块严格遵守
 * -----------------------------------------------------------------------------
 * `CourseEntry` 的周次**只允许 `weeksRaw?: string` 一个字段**：
 *   - 本模块只把 `weeksRaw` 当**不透明字符串**原样透传；
 *   - **不解析**周次、不改写周次、不新增任何周次字段（weeks / weekList / parsedWeeks…）；
 *   - 周次解释只在渲染层现算，绝不写回数据文件。
 * 为此本模块**显式逐字段构造**输出对象（而不是 `{...e}` 展开）：
 * 展开会把渲染层夹带的任何未知键（哪怕叫 `weeks`）一起写进 courses.json，
 * 从**数据文件层面**破坏 C3。逐字段构造 = 白名单，未知键一律丢弃。
 *
 * ★ 依赖边界（为什么本文件放在 src/lib/ 却可以 import node:crypto）
 * -----------------------------------------------------------------------------
 * `src/lib/` 下的模块**只有被渲染层 import 的**才会进渲染层 bundle。
 * 本模块**只被 electron/ipc.ts import**，渲染层没有任何入口引用它，
 * 因此 `node:crypto` 的用法是安全的（渲染层 bundle 里不会出现它）。
 * 反过来说：**若将来渲染层要复用本模块，必须先把它拆成无 node 依赖的纯函数**
 * （UUID 生成改为注入），否则渲染层构建会因 node: 内置模块而失败。
 *
 * 本模块是**纯函数**：无 electron 依赖、无 IO、无全局可变状态，
 * 因此可以被单测直接真跑（见 tests/v4-28-course-validation.test.ts）。
 */
import { randomUUID } from 'node:crypto'
import type { CourseEntry, Weekday } from '../types'

// ===== 判定阈值（全部为「课表实际规模」的宽松上界，不是业务硬约束）=====

/** 课表条目数上限：一学期课表实际只有几十条，500 已远超正常规模 */
export const MAX_COURSE_ENTRIES = 500
/** 课程名长度上限 */
export const MAX_COURSE_NAME_LENGTH = 100
/** 起止时间字符串长度上限（'HH:mm' 只需 5，留足余量给 '上午 08:00' 之类） */
export const MAX_TIME_LENGTH = 20
/** 地点 / 教师 / 节次原文 长度上限 */
export const MAX_SHORT_TEXT_LENGTH = 100
/** 周次原文长度上限（'第1-16周(单)' 之类） */
export const MAX_WEEKS_RAW_LENGTH = 200
/** id 长度上限：正常 id 是 UUID(36) 或 'manual-<ts>-<rand>'，128 足够 */
export const MAX_ID_LENGTH = 128
/** createdAt 长度上限：ISO 8601 是 24 字符，64 已远超正常值 */
export const MAX_CREATED_AT_LENGTH = 64

/**
 * 起止时间格式：`H:mm` / `HH:mm`。
 *
 * ★ 依据（实测自 electron/courseTableParser.ts 的真实产出，而非凭空定格式）：
 *   ① grid 布局：`start = times?.start ?? ''`，times 来自
 *      - `mapPeriodsToTimes()` → 取自用户作息配置 `settings.periodTimes`
 *        （该配置在 electron/store.ts 里由 `TIME_HHMM_RE = /^\d{1,2}:\d{2}$/` 约束形状，
 *          在设置页由 `isValidHM` 约束取值范围）；
 *      - `parsePeriodColumn().explicitTime` → `normHMStr()` 补零后形如 '08:00'
 *        （`normHMStr` 自身对 h>23 / m>59 返回 ''）。
 *   ② list 布局：同上（`normHMStr` / `mapPeriodsToTimes`）。
 *   ③ **两处布局都允许 startTime / endTime 为空串 ''**：
 *      节次映射表未覆盖时解析器给出 warning「缺起止时间，请手动校对」，
 *      但**仍然把该条目 push 进结果**（courseTableParser.ts 的 parseGrid / parseList）。
 *      → 此处**必须放行空串**，否则会把合法导入判死（课表某行没配时间很常见）。
 *   ④ 渲染层手动新增行（ScheduleImport.tsx）产出 '08:00' / '09:50'。
 *   ⑤ 消费侧 src/lib/dateUtils.ts 的 `hmToMinutes` 用的是同一个
 *      `/^(\d{1,2}):(\d{2})$/`，并额外要求 h≤23 / m≤59 —— 本模块与之同源，
 *      不另立一套标准（不另立标准 = 不会出现「校验放行但渲染层算不出」的两套真相）。
 *
 * 结论：**放行空串；非空时必须是 `H:mm` / `HH:mm`，且取值落在 00:00-23:59**。
 */
const TIME_SHAPE_RE = /^(\d{1,2}):(\d{2})$/

export interface CourseEntryValidationOk {
  ok: true
  entries: CourseEntry[]
}

export interface CourseEntryValidationError {
  ok: false
  error: string
}

export type CourseEntryValidationResult = CourseEntryValidationOk | CourseEntryValidationError

/** 错误信息里回显的「收到值」最大长度，避免把整段脏数据糊进报错 */
const MAX_ECHO_LENGTH = 40

/** 把任意值压成可安全回显的短描述（不泄露整段无关内容） */
function echo(value: unknown): string {
  if (typeof value === 'string') {
    const clipped = value.length > MAX_ECHO_LENGTH ? `${value.slice(0, MAX_ECHO_LENGTH)}…` : value
    return `"${clipped}"`
  }
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '数组'
  return '对象'
}

/** 普通对象判定：非 null、typeof object、非数组，且原型是 Object.prototype 或 null */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** 必填字符串字段：必须是字符串（是否允许空串由调用方决定），且不超长 */
function requireStringField(
  value: unknown,
  field: string,
  index: number,
  maxLength: number,
  allowEmpty: boolean
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== 'string') {
    return { ok: false, error: `第 ${index} 条课表的 ${field} 必须是字符串，收到 ${echo(value)}` }
  }
  if (!allowEmpty && value.length === 0) {
    return { ok: false, error: `第 ${index} 条课表的 ${field} 不能为空` }
  }
  if (value.length > maxLength) {
    return {
      ok: false,
      error: `第 ${index} 条课表的 ${field} 长度不能超过 ${maxLength}，收到 ${value.length} 个字符`
    }
  }
  return { ok: true, value }
}

/** 可选字符串字段：undefined → 不写该键；给了就必须是字符串且不超长 */
function optionalStringField(
  value: unknown,
  field: string,
  index: number,
  maxLength: number
): { ok: true; value?: string } | { ok: false; error: string } {
  if (value === undefined) return { ok: true }
  if (typeof value !== 'string') {
    return { ok: false, error: `第 ${index} 条课表的 ${field} 必须是字符串，收到 ${echo(value)}` }
  }
  if (value.length > maxLength) {
    return {
      ok: false,
      error: `第 ${index} 条课表的 ${field} 长度不能超过 ${maxLength}，收到 ${value.length} 个字符`
    }
  }
  return { ok: true, value }
}

/**
 * 校验并归一化课表条目数组。
 *
 * @param raw    渲染层传来的原始值（类型不可信）
 * @param nowIso 本次写入时间戳；缺省取当前时间。测试可注入固定值以获得确定性结果。
 * @returns ok=true 时 entries 为可直接落盘的 CourseEntry[]；ok=false 时 error 为中文错误信息
 */
export function validateCourseEntries(raw: unknown, nowIso?: string): CourseEntryValidationResult {
  if (!Array.isArray(raw)) {
    return { ok: false, error: '参数必须为 CourseEntry 数组' }
  }
  if (raw.length > MAX_COURSE_ENTRIES) {
    return {
      ok: false,
      error: `课表条目数不能超过 ${MAX_COURSE_ENTRIES} 条，收到 ${raw.length} 条`
    }
  }

  const now = nowIso ?? new Date().toISOString()
  const entries: CourseEntry[] = []

  for (let i = 0; i < raw.length; i++) {
    const index = i + 1
    const item: unknown = raw[i]

    if (!isPlainObject(item)) {
      return { ok: false, error: `第 ${index} 条课表必须是对象，收到 ${echo(item)}` }
    }

    // —— weekday：必须是 1-7 的整数 ——
    // ★ 不做字符串 → 数字的静默转换：'3' 说明上游有类型 bug（或恶意输入），
    //   静默转成 3 会把问题藏起来；且渲染层消费时按数值比较星期，
    //   字符串 '3' 会永不匹配 → 与 weekday=99 同样静默丢失。宁可当场报错。
    const weekdayRaw = item.weekday
    if (
      typeof weekdayRaw !== 'number' ||
      !Number.isInteger(weekdayRaw) ||
      weekdayRaw < 1 ||
      weekdayRaw > 7
    ) {
      return {
        ok: false,
        error: `第 ${index} 条课表的 weekday 必须是 1-7 的整数，收到 ${echo(weekdayRaw)}`
      }
    }

    // —— id：字符串则原样保留；缺失/空串/非字符串/超长 → 重新生成 UUID ——
    // ★ 修掉旧实现的洞：`e.id || crypto.randomUUID()` 对 truthy 的非字符串
    //   （数字 123、对象…）会原样保留并写盘。
    //   超长 id 一并重新生成：id 语义上是标识符（UUID / 'manual-<ts>-<rand>'），
    //   本应用自身产出的 id 恒在 128 字符内，超长必是脏数据；
    //   重新生成比原样写盘更安全（不会让 courses.json 里出现 1MB 的键）。
    let id: string
    if (
      typeof item.id === 'string' &&
      item.id.trim() !== '' &&
      item.id.length <= MAX_ID_LENGTH
    ) {
      id = item.id
    } else {
      id = randomUUID()
    }

    // —— courseName：必须是字符串；**允许空串** ——
    // ★ 允许空串的理由：
    //   ① 渲染层手动新增行（ScheduleImport.tsx）就是 courseName: '' 的草稿行，
    //      用户可能先留空再补 —— 拒绝空串会把一次合法的「先建后填」判死；
    //   ② 课程名缺失不影响课表定位（定位靠 weekday + 时间），
    //      真正致命的静默丢失来自 weekday 与时间，课程名空只是显示问题；
    //   ③ 空串不是「非法类型」，把它挡在边界外没有收益。
    const courseName = requireStringField(
      item.courseName,
      'courseName',
      index,
      MAX_COURSE_NAME_LENGTH,
      true
    )
    if (!courseName.ok) return { ok: false, error: courseName.error }

    // —— startTime / endTime：字符串 + 长度上限 + 形状校验（放行空串，见 TIME_SHAPE_RE 注释）——
    const startTime = requireStringField(item.startTime, 'startTime', index, MAX_TIME_LENGTH, true)
    if (!startTime.ok) return { ok: false, error: startTime.error }
    const endTime = requireStringField(item.endTime, 'endTime', index, MAX_TIME_LENGTH, true)
    if (!endTime.ok) return { ok: false, error: endTime.error }

    for (const [field, value] of [
      ['startTime', startTime.value],
      ['endTime', endTime.value]
    ] as const) {
      if (value === '') continue
      const m = TIME_SHAPE_RE.exec(value)
      if (!m) {
        return {
          ok: false,
          error: `第 ${index} 条课表的 ${field} 必须是 HH:mm 格式，收到 ${echo(value)}`
        }
      }
      const hours = Number(m[1])
      const minutes = Number(m[2])
      if (hours > 23 || minutes > 59) {
        return {
          ok: false,
          error: `第 ${index} 条课表的 ${field} 必须是 00:00-23:59 之间的 HH:mm 格式，收到 ${echo(value)}`
        }
      }
    }

    // —— 可选字符串字段 ——
    const location = optionalStringField(item.location, 'location', index, MAX_SHORT_TEXT_LENGTH)
    if (!location.ok) return { ok: false, error: location.error }
    const teacher = optionalStringField(item.teacher, 'teacher', index, MAX_SHORT_TEXT_LENGTH)
    if (!teacher.ok) return { ok: false, error: teacher.error }
    const periodRaw = optionalStringField(item.periodRaw, 'periodRaw', index, MAX_SHORT_TEXT_LENGTH)
    if (!periodRaw.ok) return { ok: false, error: periodRaw.error }

    // ★ weeksRaw：不透明字符串，原样透传（硬约束 C3 —— 不解析、不改写、不新增字段）
    const weeksRaw = optionalStringField(item.weeksRaw, 'weeksRaw', index, MAX_WEEKS_RAW_LENGTH)
    if (!weeksRaw.ok) return { ok: false, error: weeksRaw.error }

    // —— createdAt：字符串则原样保留；缺失/空串/非字符串/超长 → 补当前时间戳 ——
    let createdAt: string
    if (
      typeof item.createdAt === 'string' &&
      item.createdAt.trim() !== '' &&
      item.createdAt.length <= MAX_CREATED_AT_LENGTH
    ) {
      createdAt = item.createdAt
    } else {
      createdAt = now
    }

    // ★ 显式逐字段构造（白名单）：渲染层夹带的任何未知键一律丢弃，
    //   杜绝 'weeks' 之类的额外周次字段被写进数据文件（硬约束 C3）。
    const entry: CourseEntry = {
      id,
      weekday: weekdayRaw as Weekday,
      startTime: startTime.value,
      endTime: endTime.value,
      courseName: courseName.value,
      createdAt,
      updatedAt: now
    }
    if (location.value !== undefined) entry.location = location.value
    if (teacher.value !== undefined) entry.teacher = teacher.value
    if (periodRaw.value !== undefined) entry.periodRaw = periodRaw.value
    if (weeksRaw.value !== undefined) entry.weeksRaw = weeksRaw.value

    entries.push(entry)
  }

  return { ok: true, entries }
}
