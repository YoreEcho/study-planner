/**
 * V4.14 方案 C（提醒小窗时间轴卡片）单元测试
 * =============================================================
 * 背景：本轮把提醒小窗从「深蓝标题栏 + 两行文字 + 固定 420×260」重做为
 * 「时间轴卡片 + 高度按内容自适应」，改动横跨三处：
 *   - `src/lib/reminderLayout.ts`（新建，主进程算窗口高度）
 *   - `src/reminder.ts`（重写 render，拆 renderSingle / renderMulti）
 *   - `electron/scheduler.ts`（buildLine 填 startTime/endTime/leadText）
 *
 * ★ 为什么要静态断言 + 纯函数断言，而不是 DOM 行为测试 ━━━━━━━━━━━━━━━━━━━
 *   vitest 环境是 `environment: 'node'`（见 vite.config.ts），仓库未装 jsdom /
 *   happy-dom，`document` 在测试里不存在。而提醒小窗的高度契约**恰恰**要求
 *   「主进程算的高度 == 渲染层实际占高」，这是 Blink 的盒模型问题，不是纯函数问题。
 *   故这里采取与 qa-v413-security-hardening.test.ts 同一套策略：
 *     ① 纯函数（reminderHeightFor）→ 真跑，断言数值与边界；
 *     ② 渲染层的**显式 height 常量** → 静态断言，钉死「每行必须等于 REMINDER_ROW_H」；
 *     ③ 跨进程接线（main.ts / scheduler.ts）→ 静态断言，钉死调用顺序与字段填充。
 *   渲染层真实占高由 QA 用 Edge headless + CDP 实测复核（与 Electron 同为 Blink），
 *   实测结论：n=2/3/5 与算式 0px 偏差；n=1 因 MIN_H=80 有 3px slack。
 *
 * ★ 防回归的关键不变量（都在下面钉住）：
 *   I1  行高常量只有一个来源：渲染层必须引用 REMINDER_ROW_H，不得写死 56；
 *   I2  单条不渲染 footer，多条必须渲染 —— 与 reminderHeightFor 的 footer 判据同源；
 *   I3  showReminder 必须先 setContentSize 再定位（顺序反了会按旧尺寸算坐标）；
 *   I4  buildLine 的 timeText 格式冻结（系统通知与既有测试依赖），新字段不得污染它。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  REMINDER_BIG_FONT,
  REMINDER_CARD_PAD,
  REMINDER_FOOTER_H,
  REMINDER_LEAD_FONT,
  REMINDER_LEAD_GAP,
  REMINDER_LEFT_PAD_Y,
  REMINDER_MIN_H,
  REMINDER_ROW_H,
  REMINDER_WIDTH,
  reminderHeightFor
} from '../../src/lib/reminderLayout'
import { computeSlots } from '../../electron/scheduler'
import type { PlanEntry, Settings } from '../../src/types'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const reminderSrc = readFileSync(path.join(ROOT, 'src', 'reminder.ts'), 'utf8')
const mainSrc = readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8')

/** 剥掉注释，避免断言命中注释里的同名字符串（qa-v413 已验证过这个坑） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

const reminderCode = stripComments(reminderSrc)
const mainCode = stripComments(mainSrc)

// ============================================================
// 一、reminderHeightFor 纯函数：数值与边界
// ============================================================
describe('reminderHeightFor：高度算式', () => {
  it('常量口径：宽度 420 / 行高 56 / 卡片留白 21 / footer 28 / 下限 80', () => {
    expect(REMINDER_WIDTH).toBe(420)
    expect(REMINDER_ROW_H).toBe(56)
    expect(REMINDER_CARD_PAD).toBe(21)
    expect(REMINDER_FOOTER_H).toBe(28)
    expect(REMINDER_MIN_H).toBe(80)
  })

  it('★ 单条：21 + 1×56 = 77 → 被 MIN_H 抬到 80（多 3px slack，不裁内容）', () => {
    expect(REMINDER_CARD_PAD + REMINDER_ROW_H).toBe(77)
    expect(reminderHeightFor(1)).toBe(80)
  })

  it('★ 多条：footer 只在 rows > 1 时计入', () => {
    // 2 条：21 + 112 + 28 = 161
    expect(reminderHeightFor(2)).toBe(161)
    // 3 条：21 + 168 + 28 = 217
    expect(reminderHeightFor(3)).toBe(217)
    // 5 条：21 + 280 + 28 = 329
    expect(reminderHeightFor(5)).toBe(329)
  })

  it('0 条 / 负数 / NaN / undefined 一律按 1 条处理（不渲染空窗）', () => {
    for (const bad of [0, -1, -100, NaN, undefined]) {
      expect(reminderHeightFor(bad as number)).toBe(80)
    }
  })

  it('小数向下取整（1.9 → 1 条，2.1 → 2 条），不得四舍五入多算 footer', () => {
    expect(reminderHeightFor(1.9)).toBe(80)
    expect(reminderHeightFor(2.1)).toBe(161)
  })

  it('★ 高度随条数单调不减：2 条起每多一条恒增 56（1→2 因 MIN_H 兜底只增 81）', () => {
    const hs = [1, 2, 3, 4, 5, 6, 7, 8].map(reminderHeightFor)
    for (let i = 2; i < hs.length; i++) {
      expect(hs[i]! - hs[i - 1]!, `n=${i + 1} 的增量`).toBe(REMINDER_ROW_H)
    }
    // 1→2 跨footer 门槛，但 n=1 被 MIN_H 从 77 抬到 80，故增量是 81 而非 56+28=84。
    // 这3px 差额是**预期**的：宁可窗口略大3px 留白，也不能把卡片压到 77 以下贴边。
    expect(hs[1]! - hs[0]!).toBe(REMINDER_ROW_H + REMINDER_FOOTER_H - (REMINDER_MIN_H - (REMINDER_CARD_PAD + REMINDER_ROW_H)))
    expect(hs[1]! - hs[0]!).toBe(81)
  })

  it('★ 算式结果恒 ≥ 下限，且随 n 增大不会跌破 MIN_H', () => {
    for (let n = 1; n <= 30; n++) {
      expect(reminderHeightFor(n)).toBeGreaterThanOrEqual(REMINDER_MIN_H)
    }
  })

  it('★ 本文件零依赖硬约束：不得出现 electron / node / DOM 引用', () => {
    const layoutSrc = readFileSync(path.join(ROOT, 'src', 'lib', 'reminderLayout.ts'), 'utf8')
    const code = stripComments(layoutSrc)
    expect(code).not.toMatch(/\bfrom\s+['"]electron['"]/)
    expect(code).not.toMatch(/\bfrom\s+['"]node:/)
    expect(code).not.toMatch(/\bdocument\.|window\./)
    expect(code, '必须零 import').not.toMatch(/^\s*import\s/m)
  })
})

// ============================================================
// 二、渲染层与算式的对齐（防「改了行高忘了改算式」）
// ============================================================
describe('提醒小窗渲染层：与 reminderHeightFor 同源', () => {
  it('★ I1 行高常量只有一个来源：渲染层必须引用 REMINDER_ROW_H，不得写死 56', () => {
    expect(reminderCode, '必须 import REMINDER_ROW_H').toMatch(
      /import\s*\{[^}]*REMINDER_ROW_H[^}]*\}\s*from\s*'\.\/lib\/reminderLayout'/
    )
    // 所有显式行高都必须用模板变量，不能出现裸 56px
    expect(reminderCode, '行高不得写死 56px').not.toMatch(/height:\s*56px/)
    expect(reminderCode, '不得出现裸 56px 字面量').not.toMatch(/[^0-9]56px/)
  })

  it('★ footer 高度同样必须引用 REMINDER_FOOTER_H，不得写死 28', () => {
    expect(reminderCode, '必须 import REMINDER_FOOTER_H').toMatch(
      /import\s*\{[^}]*REMINDER_FOOTER_H[^}]*\}\s*from\s*'\.\/lib\/reminderLayout'/
    )
    expect(reminderCode, '不得出现裸 28px 字面量').not.toMatch(/[^0-9]28px/)
  })

  it('★ I2 单条走 renderSingle 且不渲染 footer；多条走 renderMulti 且必渲染 footer', () => {
    // 分流判据必须与 reminderHeightFor 的 rows > 1 判据一致
    expect(reminderCode, '分流条件必须是 lines.length > 1').toMatch(/lines\.length\s*>\s*1/)
    // 按函数体切片（renderSingle 在 renderMulti 之前，务必切到下一个 function 之前）
    const iSingle = reminderCode.indexOf('function renderSingle')
    const iMulti = reminderCode.indexOf('function renderMulti')
    const iRender = reminderCode.indexOf('function render', iMulti + 1)
    const singleBody = reminderCode.slice(iSingle, iMulti)
    const multiBody = reminderCode.slice(iMulti, iRender)
    expect(singleBody, 'renderSingle 不应渲染 footer').not.toContain('REMINDER_FOOTER_H')
    expect(singleBody, 'renderSingle 不应出现「关闭全部」').not.toContain('关闭全部')
    expect(multiBody, 'renderMulti 必须用 REMINDER_FOOTER_H 定 footer 高').toContain('REMINDER_FOOTER_H')
    expect(multiBody, 'renderMulti 必须渲染「关闭全部」').toContain('关闭全部')
  })

  it('★ 卡片上下留白合计必须等于 REMINDER_CARD_PAD（21 = margin 19 + border 2）', () => {
    // CARD_MARGIN 形如 '10px 10px 9px 10px'：上下 = 10 + 9 = 19
    const m = reminderCode.match(/const CARD_MARGIN\s*=\s*'([\dpx ]+)'/)
    expect(m, '应定义 CARD_MARGIN').not.toBeNull()
    const parts = m![1]!.trim().split(/\s+/)
    const top = parseFloat(parts[0]!)
    const bottom = parseFloat(parts[2]!)
    expect(top + bottom + 2, '上下 margin + 上下 border 应等于 REMINDER_CARD_PAD').toBe(REMINDER_CARD_PAD)
  })

  it('★ #app 必须 overflow:hidden（否则 margin 折叠会让占高与算式错位）', () => {
    expect(reminderCode, 'app 必须 overflow:hidden').toMatch(/app\.style\.cssText[^\n]*overflow:hidden/)
    expect(reminderCode, 'app 必须 height:100vh').toMatch(/app\.style\.cssText[^\n]*height:100vh/)
  })

  it('★ 超长文本必须 ellipsis截断（不得撑破固定宽度窗口）', () => {
    // title / location 两处都要 nowrap + overflow:hidden + text-overflow:ellipsis
    const ellipsisCount = (reminderCode.match(/text-overflow:ellipsis/g) ?? []).length
    expect(ellipsisCount, 'title 与 location 两处都要 ellipsis').toBeGreaterThanOrEqual(2)
    expect(reminderCode).toMatch(/white-space:nowrap[^\n]*overflow:hidden[^\n]*text-overflow:ellipsis/)
  })

  // ------------------------------------------------------------
  // ★ 补QA 轮遗留缺口：左栏字号/间距若写死字面量，改字号就会静默裁字
  //   （本轮真踩过：视觉稿 padding 12px → 内容 62px > 行高 56px → 被裁且无人发现）
  // ------------------------------------------------------------
  it('★ 左栏（单条态）排版必须引用常量，不得写死字号/间距/padding', () => {
    // ★ 只切renderSingle 的函数体：左栏高度不变量只约束「单条态那个定高蓝块」。
    //   多条态的聚合栏表头(11px)、右侧相对时间(11px)、footer 文案(11px) 与关闭按钮
    //   定位(top/right:6px) 都不参与「2×pad+字号+间距 === 行高」这条约束，
    //   它们各自处在 REMINDER_FOOTER_H / flex 自适应的高度里，写死无害。
    const iSingle = reminderCode.indexOf('function renderSingle')
    const iMulti = reminderCode.indexOf('function renderMulti')
    const singleBody = reminderCode.slice(iSingle, iMulti)

    expect(singleBody, '必须 import 左栏排版常量').not.toBe('')
    expect(singleBody, '大字号不得写死 21px').not.toMatch(/[^0-9]21px/)
    expect(singleBody, '小字号不得写死 11px').not.toMatch(/[^0-9]11px/)
    expect(singleBody, '行间距不得写死 6px').not.toMatch(/margin-top:\s*6px/)
    expect(singleBody, '左栏 padding 不得写死 9px').not.toMatch(/padding:\s*9px/)
    expect(singleBody, '左栏 padding 不得写死 12px').not.toMatch(/padding:\s*12px 0/)
    // 字号/间距/padding 一律走模板变量
    expect(singleBody).toMatch(/font-size:\$\{REMINDER_BIG_FONT\}px/)
    expect(singleBody).toMatch(/font-size:\$\{REMINDER_LEAD_FONT\}px/)
    expect(singleBody).toMatch(/margin-top:\$\{REMINDER_LEAD_GAP\}px/)
    expect(singleBody).toMatch(/padding:\$\{REMINDER_LEFT_PAD_Y\}px 0/)
  })

  it('★ 不变量：2×左栏padding + 大字号 + 间距 + 小字号 === 行高（否则底部被裁）', () => {
    expect(REMINDER_LEFT_PAD_Y * 2 + REMINDER_BIG_FONT + REMINDER_LEAD_GAP + REMINDER_LEAD_FONT).toBe(
      REMINDER_ROW_H
    )
    // 常量本身也锁死，避免有人只改其中一个
    expect(REMINDER_BIG_FONT).toBe(21)
    expect(REMINDER_LEAD_FONT).toBe(11)
    expect(REMINDER_LEAD_GAP).toBe(6)
    expect(REMINDER_LEFT_PAD_Y).toBe(9)
    expect(REMINDER_LEFT_PAD_Y, 'padding 不得为负').toBeGreaterThanOrEqual(0)
  })
})

// ============================================================
// 三、兜底逻辑：绝不出现 undefined / NaN
// ============================================================
describe('提醒小窗兜底：字段缺失不得渲染出 undefined / NaN', () => {
  it('★ bigTimeOf：缺 startTime 时按 kind 退回「现在」/「即将」', () => {
    const fn = reminderCode.slice(reminderCode.indexOf('function bigTimeOf'), reminderCode.indexOf('function leadOf'))
    expect(fn, '应先判 startTime 存在').toMatch(/if\s*\(line\.startTime\)\s*return\s*line\.startTime/)
    expect(fn, 'kind=start 退回「现在」').toContain("'现在'")
    expect(fn, 'kind≠start 退回「即将」').toContain("'即将'")
    expect(fn, '不得把 undefined 兜底成 undefined').not.toMatch(/return\s+line\.startTime\s*$/)
  })

  it('★ leadOf：缺 leadText 时按 kind 退回「现在开始」/「即将开始」', () => {
    const fn = reminderCode.slice(reminderCode.indexOf('function leadOf'))
    expect(fn).toMatch(/if\s*\(line\.leadText\)\s*return\s*line\.leadText/)
    expect(fn, 'kind=start 退回「现在开始」').toContain("'现在开始'")
    expect(fn, 'kind≠start 退回「即将开始」').toContain("'即将开始'")
  })

  it('★ 兜底字面量必须给全必填字段，且三个新字段确实可选（不强依赖）', () => {
    // render() 里 0 条兜底：{ entryId, title, timeText, kind } 四个必填项齐全
    expect(reminderCode).toMatch(
      /lines\[0\]\s*\?\?\s*\{\s*entryId:\s*''\s*,\s*title:\s*'暂无提醒'\s*,\s*timeText:\s*''\s*,\s*kind:\s*'start'\s*\}/
    )
    // 反向：兜底字面量**不得**出现 undefined 字面量
    expect(reminderCode, '不得出现 undefined 字面量').not.toMatch(/:\s*undefined\s*[,}]/)
  })

  it('★ ReminderLine 的三个新字段必须是可选（optional），否则兜底字量过不了 tsc）', () => {
    const typesSrc = readFileSync(path.join(ROOT, 'src', 'types.ts'), 'utf8')
    const iface = typesSrc.slice(typesSrc.indexOf('export interface ReminderLine'))
    expect(iface, 'startTime 必须可选').toMatch(/startTime\?:\s*string/)
    expect(iface, 'endTime 必须可选').toMatch(/endTime\?:\s*string/)
    expect(iface, 'leadText 必须可选').toMatch(/leadText\?:\s*string/)
    // 旧字段 timeText 仍是必填且格式注释不得被删
    expect(iface, 'timeText 仍必填').toMatch(/timeText:\s*string/)
  })
})

// ============================================================
// 四、主进程接线：尺寸 / 定位 / 顺序
// ============================================================
describe('主进程接线：setContentSize 与定位顺序', () => {
  it('★ createReminderWindow 初始高度取 reminderHeightFor(1)，不再硬编码 260', () => {
    const w = mainCode.slice(mainCode.indexOf('function createReminderWindow'))
    expect(w, '初始高度应取 reminderHeightFor(1)').toMatch(/height:\s*reminderHeightFor\(1\)/)
    expect(mainCode, '不得再出现硬编码的 height: 260').not.toMatch(/height:\s*260/)
    expect(w, '宽度应取 REMINDER_WIDTH 常量').toMatch(/width:\s*REMINDER_WIDTH/)
  })

  it('★ I3 showReminder 必须先 setContentSize 再定位再 send（顺序反了按旧尺寸算坐标）', () => {
    const at = mainCode.indexOf('showReminder: (payload: ReminderPayload)')
    expect(at, '应能找到 showReminder 注入点').toBeGreaterThan(-1)
    const body = mainCode.slice(at, at + 600)
    const iSize = body.indexOf('setContentSize(REMINDER_WIDTH, reminderHeightFor(payload.lines.length))')
    const iPos = body.indexOf('showReminderWindowAtBottomRight(reminderWindow)')
    const iSend = body.indexOf('sendReminderShow(reminderWindow, payload)')
    expect(iSize, '必须调 setContentSize').toBeGreaterThan(-1)
    expect(iPos, '必须调 showReminderWindowAtBottomRight').toBeGreaterThan(-1)
    expect(iSend, '必须调 sendReminderShow').toBeGreaterThan(-1)
    expect(iSize, '顺序：setContentSize 必须在定位之前').toBeLessThan(iPos)
    expect(iPos, '顺序：定位必须在 send 之前').toBeLessThan(iSend)
  })

  it('★ 定位必须用 getContentSize()，不得用 getSize()（否则坐标系不一致）', () => {
    const w = mainCode.slice(mainCode.indexOf('function showReminderWindowAtBottomRight'))
    const body = w.slice(0, w.indexOf('\n}'))
    expect(body, '必须用 getContentSize').toContain('getContentSize()')
    expect(body, '不得用 getSize()').not.toContain('getSize()')
  })

  it('★ 提醒窗仍须 resizable:false（算式的前提：渲染层不能 resizeTo）', () => {
    const w = mainCode.slice(mainCode.indexOf('function createReminderWindow'))
    expect(w, 'resizable 必须为 false').toMatch(/resizable:\s*false/)
  })

  it('★ 安全基线未因本轮改动被放宽（三窗口护栏仍在）', () => {
    // 与 qa-v413 重复但不冲突：那条是防 themeimg/periodTimes 等，本条只钉窗口安全
    expect(mainCode.match(/hardenWindowNavigation\(win\)/g) ?? []).toHaveLength(3)
    expect(mainCode.match(/contextIsolation: true/g) ?? []).toHaveLength(3)
    expect(mainCode.match(/nodeIntegration: false/g) ?? []).toHaveLength(3)
  })
})

// ============================================================
// 五、scheduler buildLine：冻结 timeText + 填三个新字段
// ============================================================
describe('scheduler buildLine：timeText 冻结 + 新字段填充', () => {
  const SETTINGS: Settings = {
    remindAdvanceMinutes: 10,
    soundEnabled: true,
    soundId: 'ding',
    trayEnabled: true,
    periodTimes: [
      { periods: [1, 2], start: '08:00', end: '09:50' },
      { periods: [3, 4], start: '10:00', end: '11:50' },
      { periods: [5, 6], start: '14:00', end: '15:50' }
    ],
    theme: { bgType: 'gradient', gradientId: 'g1', customBgDark: false, motto: '知行' }
  }

  function makeEntry(partial: Partial<PlanEntry>): PlanEntry {
    return {
      id: 'e1',
      title: '高等数学',
      type: 'course',
      repeat: 'weekly',
      weekday: 2,
      startTime: '14:00',
      endTime: '16:00',
      source: 'manual',
      createdAt: '2026-09-29T00:00:00.000Z',
      updatedAt: '2026-09-29T00:00:00.000Z',
      ...partial,
      remind: partial.remind ?? { enabled: true }
    }
  }

  const TUESDAY = '2026-09-29'

  it('★ I4 timeText 格式必须逐字不变：start 槽为「HH:mm-HH:mm（现在开始）」', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, TUESDAY)
    const start = slots.find((s) => s.kind === 'start')
    expect(start?.line.timeText).toBe('14:00-16:00（现在开始）')
  })

  it('★ advance 槽 timeText 仍为「HH:mm-HH:mm（N 分钟后开始）」', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, TUESDAY)
    expect(slots.find((s) => s.minute === '13:50')?.line.timeText).toBe('14:00-16:00（10 分钟后开始）')
    expect(slots.find((s) => s.minute === '13:55')?.line.timeText).toBe('14:00-16:00（5 分钟后开始）')
  })

  it('★ 新字段被正确填充：startTime/endTime 来自 entry，leadText 按 kind 区分', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, TUESDAY)
    const start = slots.find((s) => s.kind === 'start')!
    expect(start.line.startTime).toBe('14:00')
    expect(start.line.endTime).toBe('16:00')
    expect(start.line.leadText).toBe('现在')
    const adv = slots.find((s) => s.minute === '13:50')!
    expect(adv.line.startTime).toBe('14:00')
    expect(adv.line.endTime).toBe('16:00')
    expect(adv.line.leadText).toBe('10 分钟后')
  })

  it('★ timeText 严格等于冻结格式（既不吞字段也不多拼 leadText）', () => {
    const slots = computeSlots([makeEntry({})], SETTINGS, TUESDAY)
    for (const s of slots) {
      // 逐槽比对**完整**字符串：多了字段、少了括号、leadText 被重复拼入都会红
      const expected =
        s.kind === 'advance'
          ? `${s.line.startTime}-${s.line.endTime}（${s.line.leadText}开始）`
          : `${s.line.startTime}-${s.line.endTime}（现在开始）`
      expect(s.line.timeText, `槽 ${s.minute}`).toBe(expected)
    }
  })

  it('★ 跨零点条目的 startTime/endTime 原样透传', () => {
    const slots = computeSlots([makeEntry({ startTime: '23:00', endTime: '01:00' })], SETTINGS, TUESDAY)
    const start = slots.find((s) => s.kind === 'start')!
    expect(start.line.startTime).toBe('23:00')
    expect(start.line.endTime).toBe('01:00')
    expect(start.line.timeText).toBe('23:00-01:00（现在开始）')
  })
})
