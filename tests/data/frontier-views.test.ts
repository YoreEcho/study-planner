/**
 * 前沿卡 · 视图派生与内置批次护栏
 *
 * 覆盖两组：
 *  A. 内置批次 `src/data/frontier-updates/2026-11-26.json` 必须过 schema v1 校验、
 *     外链全为 https、id 唯一、日期不晚于批次 —— 数据坏了要在 CI 就红，不能等到界面空列表。
 *  B. 视图派生纯函数（`pickUpdatesForDiscipline` / `countNewSinceViewed` /
 *     `formatFrontierRailValue`）与陈旧判定 —— 这些是界面文案的唯一来源，
 *     口径改了必须有一条用例跟着改，不能只改 JSX。
 *
 * ★ 全部离线：不发任何网络请求；外链只断言协议，不断言"页面仍存在"（那只能人工核）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import {
  FRONTIER_STALE_DAYS,
  computeFreshness,
  countNewSinceViewed,
  formatFrontierRailValue,
  pickUpdatesForDiscipline,
  validateFrontierDataset
} from '../../src/lib/frontierUpdates'
import { FRONTIER_DATASET, frontierEdition, frontierUpdates } from '../../src/data/frontierUpdates'
import { REPO_ROOT } from '../paths'
import { normalizeUiPrefs } from '../../electron/uiPrefs'

const DISCIPLINES = path.join(REPO_ROOT, 'public', 'disciplines.json')
/** 合法专业代码：读真实目录，新增专业时自动跟进，不在测试里手抄 */
const CODES: string[] = (
  JSON.parse(fs.readFileSync(DISCIPLINES, 'utf-8')).disciplines as { code: string }[]
).map((d) => d.code)

const utc = (s: string): Date => new Date(`${s}T00:00:00Z`)

describe('内置批次（src/data/frontier-updates）', () => {
  it('过 schema v1 校验，零 error', () => {
    const r = validateFrontierDataset(FRONTIER_DATASET, CODES)
    expect(r.issues.filter((x) => x.severity === 'error')).toEqual([])
    expect(r.ok).toBe(true)
  })

  it('批次非空（空批次会让界面只剩空态，D 级事故但校验器只告警）', () => {
    expect(frontierUpdates.length).toBeGreaterThan(0)
  })

  it('每条外链都是 https（明文 http 在校验器里已是 error，这里再钉一次发布口径）', () => {
    for (const it of frontierUpdates) {
      expect(it.sourceUrl.startsWith('https://')).toBe(true)
    }
  })

  it('条目发布日不晚于批次发布日', () => {
    for (const it of frontierUpdates) {
      expect(it.publishedAt <= frontierEdition).toBe(true)
    }
  })

  it('id 全局唯一，且同一条不在多专业下复制成多条', () => {
    const ids = frontierUpdates.map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('数据文件与客户端读的是同一份（防止有人改了 JSON 却忘了被 import）', () => {
    expect(FRONTIER_DATASET.items.length).toBe(frontierUpdates.length)
    expect(frontierEdition).toBe(FRONTIER_DATASET.edition)
  })
})

describe('pickUpdatesForDiscipline', () => {
  it('0810 命中本专业全部条目，按发布日期降序', () => {
    const list = pickUpdatesForDiscipline(frontierUpdates, '0810')
    expect(list.length).toBe(frontierUpdates.length)
    const dates = list.map((x) => x.publishedAt)
    expect(dates).toEqual([...dates].sort().reverse())
  })

  it('跨学科条目在 0839 下也命中，且是**同一个 id**（不是复制品）', () => {
    const in0810 = pickUpdatesForDiscipline(frontierUpdates, '0810')
    const in0839 = pickUpdatesForDiscipline(frontierUpdates, '0839')
    expect(in0839.length).toBeGreaterThan(0)
    const cross = in0839[0]
    const same = in0810.find((x) => x.id === cross.id)
    expect(same).toBeDefined()
    expect(same?.disciplineCodes).toEqual(cross.disciplineCodes)
  })

  it('0811 不命中任何通信条目（不把别的专业内容塞过来）', () => {
    expect(pickUpdatesForDiscipline(frontierUpdates, '0811')).toEqual([])
  })

  it('未知代码返回空数组，不抛错', () => {
    expect(pickUpdatesForDiscipline(frontierUpdates, '9999')).toEqual([])
  })

  it('返回新数组，不改动入参顺序', () => {
    const before = frontierUpdates.map((x) => x.id)
    const out = pickUpdatesForDiscipline(frontierUpdates, '0810')
    expect(out).not.toBe(frontierUpdates)
    expect(frontierUpdates.map((x) => x.id)).toEqual(before)
  })
})

describe('countNewSinceViewed（「N 新」= 晚于上次查看日的条目；R1 阻塞项修复）', () => {
  it('从未查看（null / undefined）→ 当前批次全部算新', () => {
    expect(countNewSinceViewed(frontierUpdates, null, utc('2026-12-14'))).toBe(3)
    expect(countNewSinceViewed(frontierUpdates, undefined, utc('2026-12-14'))).toBe(3)
  })

  it('基线 11-25 → 11-24 与 11-26 中只有 11-26 算新；09-14 不算', () => {
    // 3 条：11-26 / 11-24 / 09-14
    expect(countNewSinceViewed(frontierUpdates, '2026-11-25T10:00:00Z', utc('2026-12-14'))).toBe(1)
  })

  it('同日不算新：基线 11-26 的任意时刻 → 11-26 那条也不再算', () => {
    expect(countNewSinceViewed(frontierUpdates, '2026-11-26T23:59:59Z', utc('2026-12-14'))).toBe(0)
  })

  it('基线晚于所有条目 → 0 新（看完后再进来不应该重复提示）', () => {
    expect(countNewSinceViewed(frontierUpdates, '2026-12-14T00:00:00Z', utc('2026-12-14'))).toBe(0)
  })

  it('非法基线 → 当作从未查看（脏数据不能把全部条目静默判成 0）', () => {
    expect(countNewSinceViewed(frontierUpdates, 'not-a-date', utc('2026-12-14'))).toBe(3)
  })

  it('晚于今天的日期不计入「新」（批次日期填错时不能伪装成刚发的）', () => {
    const future = [{ ...frontierUpdates[0], publishedAt: '2026-12-30' }]
    expect(countNewSinceViewed(future, null, utc('2026-12-14'))).toBe(0)
  })

  it('空数组 → 0', () => {
    expect(countNewSinceViewed([], null, utc('2026-12-14'))).toBe(0)
  })
})

describe('formatFrontierRailValue（折叠头条的 44px 文案）', () => {
  it('有新增时：常量 + 增量两段', () => {
    expect(formatFrontierRailValue(6, 3)).toBe('6 个 · 3 新')
  })

  it('没有新增时只留常量（「6 个 · 0 新」是噪声）', () => {
    expect(formatFrontierRailValue(6, 0)).toBe('6 个')
  })

  it('方向为空时不出现「· 0 新」', () => {
    expect(formatFrontierRailValue(0, 0)).toBe('0 个')
  })
})

describe('陈旧判定（FRONTIER_STALE_DAYS）', () => {
  it('批次发布日 2026-11-26、now=2026-12-14 → 18 天，已陈旧', () => {
    const f = computeFreshness(frontierEdition, FRONTIER_STALE_DAYS, utc('2026-12-14'))
    expect(f.days).toBe(18)
    expect(f.stale).toBe(true)
  })

  it('now=2026-12-01 → 5 天，未陈旧', () => {
    const f = computeFreshness(frontierEdition, FRONTIER_STALE_DAYS, utc('2026-12-01'))
    expect(f.days).toBe(5)
    expect(f.stale).toBe(false)
  })

  it('阈值是 14 天：第 14 天不陈旧，第 15 天才陈旧', () => {
    expect(computeFreshness('2026-11-26', 14, utc('2026-12-10')).stale).toBe(false)
    expect(computeFreshness('2026-11-26', 14, utc('2026-12-11')).stale).toBe(true)
  })

  it('无基线 → stale=true（没有记录就不得声称最新）', () => {
    expect(computeFreshness(undefined, 14, utc('2026-12-14'))).toEqual({ days: null, stale: true })
  })
})


// ============================================================================
// Codex 二次复审（阻塞项）：已读基线必须按专业隔离
// 端到端串联 normalizeUiPrefs（落盘归一化）→ pickUpdatesForDiscipline（按专业过滤）
// → countNewSinceViewed（按该专业基线计新）。这是 App.tsx 两处 useMemo 的真实链路，
// 不依赖 Electron 主进程重建（本机沙箱拦 dist-electron 写入，交 CI 补验）。
// ============================================================================
describe('已读基线按专业隔离（端到端串联，Codex 二次复审阻塞项）', () => {
  /** 模拟「切回动态视图只写当前专业键」：合并进已有映射，不替换整字段 */
  const markViewed = (prev: Record<string, string>, code: string, stamp: string) =>
    normalizeUiPrefs({ frontierLastViewedByCode: { ...prev, [code]: stamp } })
      .frontierLastViewedByCode!

  /** 与 App.tsx 的 fieldRecentCount 同源：按专业取基线再计新 */
  const newCountFor = (
    byCode: Record<string, string> | undefined,
    code: string,
    now: Date
  ): number => {
    const items = pickUpdatesForDiscipline(frontierUpdates, code)
    return countNewSinceViewed(items, byCode?.[code], now)
  }

  const NOW = utc('2026-12-14') // 批次 11-26，均晚于「今天看过」的时间戳，不会算新

  it('首屏（无基线）：0810 有 3 条新、0839 有 1 条新', () => {
    expect(newCountFor(undefined, '0810', NOW)).toBe(3)
    expect(newCountFor(undefined, '0839', NOW)).toBe(1)
  })

  it('★ 看过 0810 后只清 0810：0839 仍显示 1 新（Codex 指出的串味场景）', () => {
    const after0810 = markViewed({}, '0810', '2026-12-14T09:00:00.000Z')
    expect(newCountFor(after0810, '0810', NOW)).toBe(0)
    expect(newCountFor(after0810, '0839', NOW)).toBe(1) // 0839 键不存在 → 全算新
  })

  it('★ 再看过 0839 后两者都为 0，且 0810 的基线未被回退', () => {
    const after0810 = markViewed({}, '0810', '2026-12-14T09:00:00.000Z')
    const afterBoth = markViewed(after0810, '0839', '2026-12-14T10:00:00.000Z')
    expect(afterBoth['0810']).toBe('2026-12-14T09:00:00.000Z')
    expect(afterBoth['0839']).toBe('2026-12-14T10:00:00.000Z')
    expect(newCountFor(afterBoth, '0810', NOW)).toBe(0)
    expect(newCountFor(afterBoth, '0839', NOW)).toBe(0)
  })

  it('脏值只影响本专业：0812 写入非法时间戳，0810 基线仍生效', () => {
    const byCode = normalizeUiPrefs({
      frontierLastViewedByCode: {
        '0810': '2026-12-14T09:00:00.000Z',
        '0812': 'not-a-date'
      }
    }).frontierLastViewedByCode!
    expect(byCode['0812']).toBeUndefined()
    expect(newCountFor(byCode, '0810', NOW)).toBe(0)
    expect(newCountFor(byCode, '0839', NOW)).toBe(1)
  })
})
