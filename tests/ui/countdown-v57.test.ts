/**
 * V5.7 倒计日改版回归（用户 2026-12-21 口径）
 * ============================================================
 * ① 去掉上限：不再固定最多 4 条 / 不收起，有几条显示几条；
 * ② 卡片随内容自适应高度，超出右栏再由 .card-bd 滚动（见 ui-prefs / right-rail 静态护栏）；
 * ③ 临近/紧急收紧：任务 ≤3 天紧急（红）、4–7 天临近（黄/橙）、>7 天充裕；
 * ④ 生日、寒假等生活日子（kind=event）不参与红黄警示，与普通卡片同用学校主色（不再蓝灰）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../paths'
import {
  URGENT_MAX_DAYS,
  WARN_MAX_DAYS,
  buildCountdownItems,
  countdownTierLabel,
  inferImportantDayKind,
  resolveCountdownTier,
  resolveImportantDayKind
} from '../../src/lib/countdownUrgency'
import type { ImportantDay } from '../../src/types'
import { todayStr } from '../../src/lib/dateUtils'

const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')

const day = (over: Partial<ImportantDay> = {}): ImportantDay => ({
  id: 'd1',
  name: '期末考试',
  date: '2099-01-01',
  repeatYearly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over
})

describe('V5.7 紧急/临近阈值收紧', () => {
  it('常量：紧急 ≤3 天、临近 ≤7 天（原为 7 / 30）', () => {
    expect(URGENT_MAX_DAYS).toBe(3)
    expect(WARN_MAX_DAYS).toBe(7)
  })

  it('任务分档：≤0 今天 / 1–3 紧急 / 4–7 临近 / ≥8 充裕', () => {
    expect(resolveCountdownTier(-1)).toBe('past')
    expect(resolveCountdownTier(0)).toBe('today')
    for (const n of [1, 2, 3]) expect(resolveCountdownTier(n), `remain=${n}`).toBe('urgent')
    for (const n of [4, 5, 6, 7]) expect(resolveCountdownTier(n), `remain=${n}`).toBe('warn')
    for (const n of [8, 9, 30, 200]) expect(resolveCountdownTier(n), `remain=${n}`).toBe('calm')
  })

  it('非数字/负数的防御性兜底', () => {
    expect(resolveCountdownTier(Number.NaN)).toBe('past')
    expect(resolveCountdownTier(-5, 'event')).toBe('past')
  })

  it('生活日子不参与红黄：任意天数（含今天/紧急区）都是 event', () => {
    for (const n of [0, 1, 2, 3, 4, 7, 30, 200]) {
      expect(resolveCountdownTier(n, 'event'), `remain=${n}`).toBe('event')
    }
    expect(countdownTierLabel('event')).toBe('重要日子')
    expect(countdownTierLabel('urgent')).toBe('紧急')
    expect(countdownTierLabel('warn')).toBe('临近')
    expect(countdownTierLabel('calm')).toBe('充裕')
    expect(countdownTierLabel('today')).toBe('今天')
    expect(countdownTierLabel('past')).toBe('已过')
  })
})

describe('V5.7 任务 / 生活日子分类', () => {
  it('每年重复一律生日类（event），即使名字含考试词', () => {
    expect(inferImportantDayKind('期末考试', true)).toBe('event')
    expect(inferImportantDayKind('生日', true)).toBe('event')
    expect(inferImportantDayKind('我们的纪念日', true)).toBe('event')
  })

  it('任务词优先于生活词：「寒假作业提交」仍是任务', () => {
    expect(inferImportantDayKind('寒假作业提交', false)).toBe('task')
    expect(inferImportantDayKind('期末汇报', false)).toBe('task')
    expect(inferImportantDayKind('考研初试', false)).toBe('task')
    expect(inferImportantDayKind('补考', false)).toBe('task')
  })

  it('生活词：寒假 / 生日 / 国庆旅行 / 校庆 → event', () => {
    expect(inferImportantDayKind('寒假', false)).toBe('event')
    expect(inferImportantDayKind('考试后的生日', false)).toBe('task') // 先看任务词：保守提醒
    expect(inferImportantDayKind('生日', false)).toBe('event')
    expect(inferImportantDayKind('国庆旅行', false)).toBe('event')
    expect(inferImportantDayKind('校庆', false)).toBe('event')
  })

  it('无法判断的默认 task（宁可提醒，不让真正截止静默变灰）', () => {
    expect(inferImportantDayKind('朋友来访', false)).toBe('task')
    expect(inferImportantDayKind('', false)).toBe('task')
  })

  it('resolveImportantDayKind：显式 kind 优先，旧数据无 kind 时按名称推断', () => {
    expect(resolveImportantDayKind(day({ name: '期末考试', kind: 'event' }))).toBe('event')
    expect(resolveImportantDayKind(day({ name: '生日', kind: 'task' }))).toBe('task')
    expect(resolveImportantDayKind(day({ name: '寒假', kind: undefined }))).toBe('event')
    expect(resolveImportantDayKind(day({ name: '寒假', kind: undefined, repeatYearly: true }))).toBe('event')
  })
})

describe('V5.7 列表不再限 4 条', () => {
  const today = '2026-12-21'
  const base = new Date(`${today}T00:00:00`)
  const make = (i: number): ImportantDay => {
    const d = new Date(base.getTime() + i * 86_400_000)
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    return day({ id: `d${i}`, name: `任务${i}`, date: `${y}-${m}-${dd}` })
  }

  it('buildCountdownItems 不传 limit 返回全部未过期条目，仍按今天/未来升序', () => {
    const days = [make(5), make(1), make(0), make(4), make(2), make(3), make(8), make(7), make(6)]
    const items = buildCountdownItems(days, today)
    expect(items).toHaveLength(9)
    expect(items.map((it) => it.remain)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('传入 limit 时仍截断（挂件/右栏摘要可只要前 5 条），且先滤过期再截断', () => {
    const past = day({ id: 'past', name: '已过', date: '2020-01-01' })
    const items = buildCountdownItems([past, ...Array.from({ length: 8 }, (_, idx) => make(idx + 1))], today, 5)
    expect(items).toHaveLength(5)
    expect(items.every((it) => it.remain >= 0)).toBe(true)
    expect(items.map((it) => it.remain)).toEqual([1, 2, 3, 4, 5])
  })

  it('每个条目带上与分档一致的 kind/tier（event 恒 event）', () => {
    const items = buildCountdownItems(
      [
        day({ id: 'exam', name: '期末考试', date: '2026-12-22' }),
        day({ id: 'winter', name: '寒假', date: '2026-12-23' }),
        day({ id: 'bday', name: '生日', date: '2026-12-24', repeatYearly: true })
      ],
      today
    )
    expect(items.map((it) => [it.remain, it.kind, it.tier])).toEqual([
      [1, 'task', 'urgent'],
      [2, 'event', 'event'],
      [3, 'event', 'event']
    ])
  })

  it('todayStr 默认参数返回 YYYY-MM-DD，显式传入 today 时结果确定', () => {
    expect(todayStr()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('V5.7 组件/样式静态契约', () => {
  const component = read('src/components/CountdownSection.tsx')
  const v3Css = read('src/theme/v3.css')
  const app = read('src/App.tsx')

  it('倒计日主卡全量渲染：不传 limit、不 slice、不再出现查看全部/收起', () => {
    expect(component).toContain('buildCountdownItems(days, today)')
    expect(component).not.toMatch(/\.slice\(\s*0\s*,\s*4\s*\)/)
    expect(component).not.toMatch(/buildCountdownItems\(days,\s*today,\s*4\)/)
  })

  it('主列表底部改为「管理重要日子」入口；旧独立管理按钮不再存在', () => {
    expect(component).toContain('管理重要日子')
    expect(component).not.toContain('查看全部')
  })

  it('表单有任务/日子类别选择与每年重复；保存时把 kind 交给 IPC', () => {
    expect(component).toContain('role="radio"')
    expect(component).toMatch(/value:\s*'task'[^\n]*label:\s*'任务'/)
    expect(component).toMatch(/value:\s*'event'[^\n]*label:\s*'日子'/)
    expect(component).toContain('daysCreate(')
    expect(component).toContain('daysUpdate(')
  })

  it('倒计日卡片 CSS：自适应 min-height:0、奇数末卡跨双列、日子与普通卡片同色', () => {
    const cardRule = v3Css.match(/\.cd-card\s*\{[^}]*\}/)![0]
    expect(cardRule).toContain('min-height: 0')
    expect(v3Css).toMatch(/\.cd-wrap\s*>\s*\.cd-card:last-child:nth-child\(odd\)\s*\{[^}]*grid-column: 1 \/ -1/)
    const eventRule = v3Css.match(/\.cd-card\.event\s*\{[^}]*\}/)![0]
    expect(eventRule).toContain('var(--brand)')
    expect(eventRule).not.toContain('var(--event)')
    // V5.10：右栏外卡铺满，但内部小卡统一固定高度（不随条目数拉伸）；默认 116px，rail 80px
    expect(v3Css).toMatch(/\.cd-wrap\s*\{[^}]*grid-auto-rows:\s*116px/)
    expect(v3Css).toMatch(/\.cd-wrap\s*\{[^}]*flex:\s*0 0 auto/)
  })

  it('App 右栏：V5.10 rail 态倒计日铺满剩余高度、非 rail 态仍按内容自适应；头条仍只取前 5 条', () => {
    expect(app).toContain('buildCountdownItems(days, today, 5)[0]')
    expect(app).toContain("flex: railMode ? '1 1 0' : '0 1 auto'")
    expect(app).toContain('card-bd scroll cd-body')
    // 生活日子今天/非今天均 brand（与普通卡片同色），仍不红不黄
    expect(app).toContain("next.kind === 'event'")
    expect(app).toMatch(/next\.kind === 'event'\s*\?\s*'brand'/)
  })
})
