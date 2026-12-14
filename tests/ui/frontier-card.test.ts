/**
 * 前沿卡（方向 + 近期动态）结构护栏
 *
 * 项目没有 @testing-library/react（devDependencies 里没有），UI 层一律走
 * 「源码扫描」断言结构契约 —— 与 tests/ui/right-rail.test.ts、badges.test.ts 同款。
 *
 * 钉死四件事：
 *  ① 双视图（动态 / 方向）与可访问的 tab 语义存在；
 *  ② 点条目标题 = `uniOpenLink(外链)`，**不许**再包一层详情弹层（T06 用户拍板口径）；
 *  ③ 空态口径：方向为空不回退内置 6 条；动态为空显示「本期暂无更新」；
 *  ④ 折叠头条的值必须走 `formatFrontierRailValue`，不许写回 `${n} 个方向`
 *    —— 那会让「N 新」这个增量提示静默消失，而界面看上去毫无异常。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../paths'

const read = (rel: string): string => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf-8')

const CARD = read('src/components/v3/FrontierCard.tsx')
const APP = read('src/App.tsx')
const CSS = read('src/theme/v3.css')

describe('FrontierCard：双视图', () => {
  it('两个视图常量都存在，且默认视图由调用方决定（受控）', () => {
    expect(CARD).toContain("export type FrontierView = 'updates' | 'directions'")
    expect(CARD).toContain("view: FrontierView")
    expect(CARD).toContain('onViewChange: (view: FrontierView) => void')
  })

  it('分段控件带 tablist / tab / aria-selected（键盘与读屏可用）', () => {
    expect(CARD).toContain('role="tablist"')
    expect(CARD.match(/role="tab"/g)?.length).toBe(2)
    expect(CARD.match(/aria-selected=/g)?.length).toBe(2)
  })

  it('计数写在标签里（右栏没有余量再放一行冗余计数）', () => {
    expect(CARD).toContain('动态 {updates.length}')
    expect(CARD).toContain('方向 {directions.length}')
  })
})

describe('FrontierCard：交互口径', () => {
  it('点标题直接打开外链', () => {
    expect(CARD).toContain('void uniOpenLink(u.sourceUrl)')
  })

  it('不引入任何弹层（详情弹层在 T06 已被用户否决）', () => {
    expect(CARD).not.toMatch(/\bDialog\b/)
    expect(CARD).not.toMatch(/\bModal\b/)
  })
})

describe('FrontierCard：空态与陈旧', () => {
  it('动态为空 → 本期暂无更新', () => {
    expect(CARD).toContain('本期暂无更新')
  })

  it('方向为空 → 待录入，而不是回退内置通信方向', () => {
    expect(CARD).toContain('本专业前沿方向待录入')
    expect(CARD).not.toContain('fallbackFieldDirections')
  })

  it('陈旧时显示天数，且不隐藏内容（只降级）', () => {
    expect(CARD).toContain('${freshness?.days} 天未更新')
    expect(CARD).toContain('fr-stale')
  })

  it('陈旧提示与分段控件同一行（不在列表滚动区里，方向视图溢出时仍可见）', () => {
    expect(CARD).toContain('className="fr-head"')
    expect(CARD.indexOf('className="fr-head"')).toBeLessThan(CARD.indexOf('className="fr-stale"'))
  })
})

describe('App：接线', () => {
  it('折叠头条的值走 formatFrontierRailValue（含「N 新」增量）', () => {
    expect(APP).toContain('formatFrontierRailValue(fieldDirections.length, fieldRecentCount)')
  })

  it('不再写回「N 个方向」这种只有常量的旧口径', () => {
    expect(APP).not.toContain('${fieldDirections.length} 个方向')
  })

  it('把陈旧判定传给卡片（否则提示永不出现）', () => {
    expect(APP).toContain('freshness={fieldFreshness}')
  })

  it('卡头计数随视图切换', () => {
    expect(APP).toContain("fieldView === 'updates'")
  })

  it('动态按当前专业过滤，且与方向列表同时同专业兜底', () => {
    expect(APP).toContain("currentDiscipline?.code ?? '0810'")
    expect(APP).toContain('pickUpdatesForDiscipline(frontierUpdates, fieldCode)')
  })
})

describe('CSS：只用语义令牌', () => {
  const start = CSS.indexOf('.fr-wrap {')
  const block = start >= 0 ? CSS.slice(start, CSS.indexOf('.fr-stale::before', start) + 200) : ''

  it('前沿卡样式段存在', () => {
    expect(start).toBeGreaterThan(-1)
    expect(block).toContain('.fr-title')
    expect(block).toContain('.fr-stale')
  })

  it('不出现裸十六进制色值（配色一律走令牌）', () => {
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('陈旧提示用 warn 语义色，与「橙色=过期」一对一', () => {
    expect(block).toContain('var(--warn-fg)')
    expect(block).toContain('var(--warn-edge)')
  })
})
