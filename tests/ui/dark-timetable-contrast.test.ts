/**
 * V5.9 深色课表配色回归（用户确认的方案 A：石墨中性 + 品牌色点睛）。
 *
 * 设计稿：docs/design/timetable-dark-v59-options.html。
 * 与 V5.8 的蓝石板/多彩课程底不同：空格、表头、时间列都是中性石墨；本周课程
 * 统一中性卡 + 左侧品牌竖条；今天整列淡染 4.5% 主色；周次/教师/地点全部中性字，
 * 不再用橙色 --tt-warn；所有低对比风险颜色都要有 ≥4.5:1 的静态护栏。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'
import { contrastRatio } from '../../src/lib/brand'
import { formatWeeksShort } from '../../src/components/v3/TimetableMatrix'

const read = (rel: string): string => fs.readFileSync(path.resolve(REPO_ROOT, rel), 'utf-8')
const modes = read('src/theme/modes.css')
const darkTimetable = modes.slice(
  modes.indexOf('V5.9 方案 A：石墨中性'),
  modes.indexOf('倒计日 · 方案 C')
)

describe('深色课表 · 方案 A（石墨中性）', () => {
  it('石墨令牌：空网格/表头/时间列/分隔线/课程卡都用中性灰，不再用蓝石板', () => {
    expect(darkTimetable).toMatch(/--tt-cell:\s*#17191F;/)
    expect(darkTimetable).toMatch(/--tt-head:\s*#20232B;/)
    expect(darkTimetable).toMatch(/--tt-time:\s*#1B1D24;/)
    expect(darkTimetable).toMatch(/--tt-line:\s*#292C35;/)
    expect(darkTimetable).toMatch(/--tt-slot:\s*#252832;/)
    expect(darkTimetable).not.toMatch(/#202b3a|#2b394d|#2d3b4f|#45566e/i)
    expect(darkTimetable).toMatch(/\.tt-slot-cell\s*\{\s*background:\s*var\(--tt-cell\);\s*padding:\s*4px;/)
    expect(darkTimetable).toMatch(/\.tt-head-cell\s*\{\s*background:\s*var\(--tt-head\);/)
    expect(darkTimetable).toMatch(/\.tt-time-cell\s*\{\s*background:\s*var\(--tt-time\);/)
  })

  it('三类课程在深色里统一为同一块中性卡 + 品牌竖条，不再按类型染紫/粉/蓝底', () => {
    expect(darkTimetable).toMatch(/\.tt-grid \.slot\s*\{[^}]*background:\s*var\(--tt-slot\);[^}]*border-left:\s*3px solid var\(--brand\);/)
    expect(darkTimetable).toMatch(/\.slot\.a,\s*html\[data-theme="dark"\] \.tt-grid \.slot\.b,\s*html\[data-theme="dark"\] \.tt-grid \.slot\.c\s*\{\s*background:\s*var\(--tt-slot\);\s*border-left-color:\s*var\(--brand\);\s*\}/)
    expect(darkTimetable).not.toMatch(/background:\s*color-mix\(in srgb, var\(--brand\)/)
    expect(darkTimetable).not.toMatch(/var\(--brand-2\)|var\(--brand-accent\)/)
    expect(darkTimetable).not.toMatch(/linear-gradient/)
  })

  it('文字层级全用中性色：课程名最亮，周次/教师次之，地点再弱一档；周次不再用橙色警告色', () => {
    expect(darkTimetable).toMatch(/\.slot \.s-name\s*\{\s*color:\s*var\(--tt-name\);/)
    expect(darkTimetable).toMatch(/\.s-wkt \.wk\s*\{\s*color:\s*var\(--tt-meta\);/)
    expect(darkTimetable).toMatch(/\.s-wkt \.tc\s*\{\s*color:\s*var\(--tt-teacher\);/)
    expect(darkTimetable).toMatch(/\.slot \.s-loc\s*\{\s*color:\s*var\(--tt-loc\);\s*opacity:\s*1;/)
    expect(darkTimetable).not.toContain('--tt-warn')
    expect(darkTimetable).not.toMatch(/\.s-loc\s*\{\s*color:\s*var\(--muted\)/)
    // 放大浮层底部图例/脚注/日期范围叠在页面上会透出品牌暖色，不能用更暗的 --tt-time-sub
    expect(darkTimetable).toMatch(/\.tt-zoom-legend\s*\{\s*color:\s*var\(--tt-loc\);\s*\}/)
    expect(darkTimetable).toMatch(/\.tt-zoom-note\s*\{\s*color:\s*var\(--tt-loc\);\s*\}/)
    expect(darkTimetable).toMatch(/\.tt-zoom-range\s*\{\s*color:\s*var\(--tt-loc\);\s*\}/)
  })

  it('今天表头染 24% 主色 + 2px 品牌下划条 + 今天胶囊；表体今天整列只淡染 4.5% 主色（7 列都有规则）', () => {
    expect(darkTimetable).toMatch(/\.tt-head-cell\.today\s*\{[^}]*background:\s*var\(--tt-today-head\);/)
    expect(darkTimetable).toMatch(/\.tt-head-cell\.today::after\s*\{[^}]*background:\s*var\(--brand\);/)
    expect(darkTimetable).toMatch(/\.tt-head-cell\.today \.wd::after\s*\{[^}]*content:\s*"今天";/)
    for (let col = 0; col < 7; col++) {
      expect(darkTimetable).toMatch(new RegExp(`\\.tt-grid\\[data-today-col="${col}"\\] \\.tt-slot-cell:nth-child\\(8n\\+${col + 2}\\)`))
    }
    expect(darkTimetable).toMatch(/background:\s*var\(--tt-today-cell\);/)
    expect(darkTimetable).toMatch(/--tt-today-head:\s*color-mix\(in srgb, var\(--brand\) 24%, #20232B\);/)
    expect(darkTimetable).toMatch(/--tt-today-cell:\s*color-mix\(in srgb, var\(--brand\) 4\.5%, #17191F\);/)
  })

  it('非本周/停课卡片回到中性石墨 + 灰条 + 灰字，保留灰显语义但不靠 filter/opacity 压暗文字', () => {
    expect(darkTimetable).toMatch(/\.slot\.offweek,\s*html\[data-theme="dark"\] \.tt-grid \.slot\.offday\s*\{[^}]*background:\s*var\(--tt-off\);[^}]*filter:\s*none;\s*opacity:\s*1;/)
    expect(darkTimetable).toMatch(/--tt-off:\s*#1D2028;/)
    expect(darkTimetable).toMatch(/--tt-off-name:\s*#AFB5C4;/)
    expect(darkTimetable).toMatch(/--tt-off-meta:\s*#9198AA;/)
    expect(darkTimetable).toMatch(/\.slot\.offweek \.s-name,\s*html\[data-theme="dark"\] \.tt-grid \.slot\.offday \.s-name\s*\{\s*color:\s*var\(--tt-off-name\);/)
    expect(darkTimetable).toMatch(/\.slot\.offweek \.s-loc,\s*html\[data-theme="dark"\] \.tt-grid \.slot\.offday \.s-loc\s*\{\s*color:\s*var\(--tt-off-meta\);/)
  })

  it('静态对比度验收：所有代表色在各自底色上均达 AA（≥4.5:1），含最亮品牌色淡染的今天表头/今天格子', () => {
    const pairs: Array<[string, string, string]> = [
      ['#F4F5F9', '#252832', '课程名 / 卡片'],
      ['#C7CBD7', '#252832', '周次 / 卡片'],
      ['#BEC3D0', '#252832', '教师 / 卡片'],
      ['#ABB1C1', '#252832', '地点 / 卡片'],
      ['#AFB5C4', '#1D2028', '非本周课程名'],
      ['#9198AA', '#1D2028', '非本周周次/教师/地点'],
      ['#EFF1F6', '#20232B', '普通表头星期'],
      ['#9DA4B5', '#20232B', '普通表头日期'],
      ['#D4D8E2', '#1B1D24', '时间列节次'],
      ['#8E94A6', '#1B1D24', '时间列时间'],
      // 今天淡染底的最亮情况：假设品牌色为纯白，4.5% / 24% 混入石墨色（#212329 / #56585E）
      ['#ABB1C1', '#212329', '今天列·地点（最亮品牌淡染）'],
      ['#FFFFFF', '#56585E', '今天表头·星期（最亮品牌淡染）'],
      ['#ECEAF8', '#56585E', '今天表头·日期（最亮品牌淡染）'],
      ['#ABB1C1', '#2F2F2C', '放大浮层图例/脚注（暖色透出的最坏情况）']
    ]
    for (const [fg, bg, label] of pairs) {
      expect(contrastRatio(fg, bg), `${label}：${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('课表周次短文案（设计稿中的干净版式）', () => {
  it('单双周枚举/区间压缩成「单周 1–15周」「双周 2–16周」；普通区间用 en dash', () => {
    expect(formatWeeksShort('第01,03,05,07,09,11,13,15周', 18)).toBe('单周 1–15周')
    expect(formatWeeksShort('第01-16周(单)', 18)).toBe('单周 1–15周')
    expect(formatWeeksShort('1-16周(双)', 18)).toBe('双周 2–16周')
    expect(formatWeeksShort('单周', 18)).toBe('单周 1–17周')
    expect(formatWeeksShort('双周', 18)).toBe('双周 2–18周')
    expect(formatWeeksShort('1-16周', 18)).toBe('1–16周')
    expect(formatWeeksShort('3', 18)).toBe('3周')
  })

  it('无法解析的原文原样保留，不编造；空值返回空串', () => {
    expect(formatWeeksShort('待教务排课', 18)).toBe('待教务排课')
    expect(formatWeeksShort('', 18)).toBe('')
    expect(formatWeeksShort(undefined, 18)).toBe('')
  })

  it('不规则枚举不硬凑连续区间，用顿号列出', () => {
    expect(formatWeeksShort('1,4,7周', 18)).toBe('1、4、7周')
  })
})
