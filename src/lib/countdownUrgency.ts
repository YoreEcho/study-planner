/**
 * 倒计日紧急度分档（V3.2 F4 · 纯函数，便于单测）
 *
 * 终审决策：倒计日卡片**去掉进度条**，改用颜色三重编码表达紧急程度
 * （左侧色条 + 数字色 + 徽章）。中文语境下红色 = 紧急 / 警示，故红色表紧急正确。
 */
import type { ImportantDay, ImportantDayKind } from '../types'
import { countdownTarget, diffDays, todayStr } from './dateUtils'

/** 紧急度档位 */
export type CountdownTier = 'past' | 'today' | 'urgent' | 'warn' | 'calm' | 'event'

/** 紧急（红）上界：remain ≤ 3 天（V5.7 收紧，原为 7 天） */
export const URGENT_MAX_DAYS = 3
/** 临近（橙）上界：4 ≤ remain ≤ 7 天（V5.7 收紧，原为 30 天） */
export const WARN_MAX_DAYS = 7

/** 名称里出现这些词 → 归为任务（考试、截止、提交等，需要冲刺提醒） */
const TASK_HINTS = [
  '考试', '四级', '六级', '考研', '考公', '面试', '笔试', '复试', '初试', '补考', '缓考', '体测',
  '报名', '截止', '提交', '交表', '交稿', '作业', '论文', '开题', '答辩', '实验', '报告',
  '竞赛', '比赛', '选课', '缴费', '申请', '办理', '预约', '复习', '测验', '期中', '期末',
  '随堂', '展示', '汇报', '评审', '审核',
]

/** 名称里出现这些词 → 归为生活日子（假期、节日、生日等，不红不黄） */
const EVENT_HINTS = [
  '寒假', '暑假', '放假', '假期', '开学', '春节', '除夕', '过年', '新年', '元旦', '元宵',
  '清明', '端午', '中秋', '国庆', '重阳', '七夕', '圣诞', '妇女', '劳动', '青年', '儿童',
  '母亲', '父亲', '感恩', '情人节', '生日', '纪念日', '校庆', '周年', '聚会', '聚餐',
  '旅行', '出行', '回家', '返乡', '出发', '演出', '演唱会', '音乐节', '电影', '展览', '展会',
]

/**
 * 按名称推断类别（V5.7）：旧数据没有 kind 字段时用。
 * - 每年重复（生日/纪念日）一律 event；
 * - 先看任务词再看生活词：'寒假作业提交' 命中「作业/提交」→ task；'国庆旅行' → event；
 * - 都不命中默认 task（敏感方向：宁可提醒，不让真正的截止悄悄变灰）。
 */
export function inferImportantDayKind(name: string, repeatYearly: boolean): ImportantDayKind {
  if (repeatYearly) return 'event'
  const text = (name || '').replace(/\s+/g, '')
  if (TASK_HINTS.some((word) => text.includes(word))) return 'task'
  if (EVENT_HINTS.some((word) => text.includes(word))) return 'event'
  return 'task'
}

/** 统一解析类别：显式 kind 优先，旧数据按名称推断 */
export function resolveImportantDayKind(
  day: Pick<ImportantDay, 'name' | 'repeatYearly' | 'kind'>,
): ImportantDayKind {
  if (day.kind === 'task' || day.kind === 'event') return day.kind
  return inferImportantDayKind(day.name, day.repeatYearly)
}

/**
 * 剩余天数 → 档位
 * | remain      | 档位     | 语义                     |
 * |-------------|----------|--------------------------|
 * | < 0         | past     | 已过期（灰显 + 「已过」）|
 * | = 0         | today    | 今天（品牌渐变实底）     |
 * | 1 ~ 3       | urgent   | 紧急（红，仅任务/未分类） |
 * | 4 ~ 7       | warn     | 临近（琥珀，仅任务/未分类）|
 * | > 7         | calm     | 充裕（品牌色，仅任务）    |
 * | 任意        | event    | 生活日子（蓝灰，不红不黄）|
 */
export function resolveCountdownTier(remain: number, kind: ImportantDayKind = 'task'): CountdownTier {
  const n = Number(remain)
  if (!Number.isFinite(n)) return 'past'
  if (n < 0) return 'past'
  // 生活日子（生日/寒假等）不参与紧急/临临界：今天也统一走蓝灰 event 档
  if (kind === 'event') return 'event'
  if (n === 0) return 'today'
  if (n <= URGENT_MAX_DAYS) return 'urgent'
  if (n <= WARN_MAX_DAYS) return 'warn'
  return 'calm'
}

/** 档位 → 徽章文案（today 不渲染徽章，卡片整块品牌实底已足够表意） */
export function countdownTierLabel(tier: CountdownTier): string {
  switch (tier) {
    case 'past':
      return '已过'
    case 'urgent':
      return '紧急'
    case 'warn':
      return '临近'
    case 'calm':
      return '充裕'
    case 'event':
      return '重要日子'
    default:
      return '今天'
  }
}

export interface CountdownItem {
  day: ImportantDay
  /** 倒计目标日（年度重复已滚动到未来最近周年日） */
  target: string
  /** 剩余天数；负数 = 已过期 */
  remain: number
  tier: CountdownTier
  kind: ImportantDayKind
}

/**
 * 倒计日列表：计算目标日 / 剩余天数 / 档位，并排序。
 *
 * ★ 已过期条目（remain < 0）在此**直接过滤掉**，不进入结果。━━━━━━━━━━━━━━━━━
 *   历史行为是「算出后排到最后再 slice(0, limit)」，于是已过条目会占满 limit
 *   名额、把真正的未来条目挤出视图；且 limit 越小挤得越干净（limit=5 时有 1 条
 *   已过就少看 1 条未来）。改为在此统一过滤后：
 *     · 主界面 CountdownSection 的 upcoming 只含未过期条目；
 *     · 挂件 pickCountdown 同样受益（单一来源，无需各自过滤）。
 *
 *   ⚠️ 「已过」并非从产品里消失：管理弹窗（CountdownSection 的「已过期 N 项」区）
 *     仍完整列出它们并保留删除/编辑入口 —— 那个弹窗是删除倒计日的唯一入口，
 *     若这里连根拔掉，用户将永远删不掉累积的已过条目。两处是**不同的视图职责**：
 *     本函数服务「还有多少天」的倒计展示，管理弹窗服务「数据清理」。
 *
 *   ⚠️ 'past' 档位仍然保留并被消费：管理弹窗的 renderDayRow 自己算 remain 并调
 *     resolveCountdownTier，已过条目在那里走 'past' → 灰显 + 「已过」徽章。
 *     所以 resolveCountdownTier / countdownTierLabel 一行未动。
 *
 * 排序：今天置顶（rank -1）→ 未来按剩余天数升序。
 */
export function buildCountdownItems(
  days: ImportantDay[],
  today: string = todayStr(),
  limit = Number.POSITIVE_INFINITY,
): CountdownItem[] {
  const items: CountdownItem[] = []
  for (const day of days) {
    const target = countdownTarget(day, today)
    if (!target) continue
    const remain = diffDays(target, today)
    if (!Number.isFinite(remain)) continue
    // ★ 已过条目不进列表（见上方 docstring）。判据用 remain < 0 而非 tier==='past'：
    //   tier 由 resolveCountdownTier 派生，多绕一层函数；且此处 remain 刚算出来，
    //   直接比较最直白。注意 remain === 0（今天）**不是**已过，必须放行。
    if (remain < 0) continue
    const kind = resolveImportantDayKind(day)
    items.push({ day, target, remain, tier: resolveCountdownTier(remain, kind), kind })
  }
  items.sort((a, b) => rankOf(a.remain) - rankOf(b.remain))
  return Number.isFinite(limit) ? items.slice(0, Math.max(0, limit)) : items
}

/**
 * 排序权重：今天最小（-1）→ 未来按天数。
 *
 * ★ `remain < 0` 分支为**防御性保留，当前永不可达**：已过条目已在
 *   buildCountdownItems 里 `if (remain < 0) continue` 滤掉，能走到这里的 remain
 *   必然 ≥ 0。保留而非删除的两个理由：
 *     ① 本函数是纯函数、不依赖调用方先过滤；万一将来有人在别处复用 rankOf
 *        （或给 buildCountdownItems 加「含已过」的参数），负值仍有确定的下场，
 *        不会悄悄排到正数前面造成「已过条目看起来比 3 天后更近」。
 *     ② 删掉分支会让 `remain < 0` 落进 else 返回 remain 本身（负数），
 *        排序结果从「垫底」变成「置顶」，是更难察觉的回归。
 *   故：分支留着，但读代码的人必须知道它现在跑不到。
 */
function rankOf(remain: number): number {
  return remain === 0 ? -1 : remain < 0 ? 1e9 : remain
}
