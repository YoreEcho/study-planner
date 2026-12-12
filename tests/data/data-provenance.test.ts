/**
 * 数据来源台账的机器校验（对应 2026-12 静态审查第 6 条）
 *
 * ── 为什么要有这个文件 ──────────────────────────────────────────────────
 * `docs/data-provenance.md` 是人工台账。人工台账的通病是：**文档写了，数据漂移了**，
 * 或者反过来说「此项未登记」，而数据里其实早就登记了 —— 2026-12-12 复查就发生了后者：
 * 台账把 `university-photos.json` 记成「来源记录位置：无」「授权未逐张登记」，
 * 实际 40 条记录逐条都有 `attribution` + `license`。
 *
 * 这类偏差没法靠「写得更认真」避免，只能让数据自己说话：本文件把台账里
 * **可判定的三条**变成断言 ——
 *   ① 专业目录的来源链接：`urlStatus` 一旦标 `verified`，`url` 就必须非空且为 https；
 *   ② 榜单来源：每个数据集条目必须有 `url` / `publishedAt` / `usage`（使用限制声明）；
 *   ③ 院校图片索引：每条记录必须有 `attribution` + `license`，且 URL 为 https。
 *
 * 不检查的部分（说明清楚，避免误以为全覆盖）：
 *   - 不校验 URL 是否真的能打开（那是联网行为，交给人工验收清单）；
 *   - 不校验 §5 缺口表的文案（措辞会变，断言文案只会制造假红）；
 *   - 不校验授权条款的**充分性** —— 「校方官网」是出处标注，不是许可，机器判断不了。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'

import { repoPath } from '../paths'

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(repoPath(rel), 'utf-8')) as T
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface DisciplinesSource {
  publisher?: string
  document?: string
  collectedAt?: string | null
  url?: string | null
  urlStatus?: string
  urlCheckedAt?: string
}

interface RankingSource {
  name?: string
  publisher?: string
  publishedAt?: string
  url?: string
  collectedAt?: string | null
  usage?: string
}

interface PhotoEntry {
  universityId?: string
  kind?: string
  sources?: { url?: string; attribution?: string; license?: string }[]
}

describe('专业目录：来源链接可核验', () => {
  const data = readJson<{ source: DisciplinesSource }>('public/disciplines.json')
  const source = data.source

  it('publisher / document / collectedAt 三件套齐全', () => {
    expect(source.publisher, 'disciplines.json 缺 source.publisher').toBeTruthy()
    expect(source.document, 'disciplines.json 缺 source.document').toBeTruthy()
    expect(source.collectedAt).toMatch(DATE_RE)
  })

  it('★ urlStatus = verified 时 url 必须非空且为 https（禁止「标了已核验却是空链」）', () => {
    if (source.urlStatus !== 'verified') return
    expect(source.url, 'urlStatus 标了 verified，url 却是空').toBeTruthy()
    expect(source.url!.startsWith('https://')).toBe(true)
  })

  it('标过 verified 就必须留下核验日期（否则无法判断链接是何时还活的）', () => {
    if (source.urlStatus !== 'verified') return
    expect(source.urlCheckedAt, '缺 urlCheckedAt').toMatch(DATE_RE)
  })
})

describe('榜单证据库：每个数据集都有来源与使用限制', () => {
  const data = readJson<{ sources: Record<string, unknown> }>('public/discipline-rankings.json')

  /**
   * `sources` 里混了三类键，不能一视同仁：
   *   · 数据集（有 publisher）→ 必须有 url / publishedAt / usage；
   *   · 待发布占位（`status: 'pending-release'`，如 bcsr2026）→ publishedAt 必须为 null，
   *     不得沿用旧版日期，否则「尚未发布」会在 UI 上变成「已发布」；
   *   · 说明性键（rejected / bcsrUpdateCalendar / bcsrSwapSOP）→ 没有 publisher，不参与断言。
   */
  const withPublisher = Object.entries(data.sources).filter(
    (entry): entry is [string, RankingSource & { status?: string }] => {
      const v = entry[1]
      return typeof v === 'object' && v !== null && 'publisher' in v
    }
  )
  const datasets = withPublisher.filter(([, s]) => s.status !== 'pending-release')
  const pending = withPublisher.filter(([, s]) => s.status === 'pending-release')

  it('至少有三个已发布数据集（GRAS / BCMR / BCSR）', () => {
    expect(datasets.length).toBeGreaterThanOrEqual(3)
  })

  it('★ 每个已发布数据集都有 url / publishedAt / usage', () => {
    const bad = datasets
      .filter(([, s]) => !s.url || !s.publishedAt || !s.usage)
      .map(([k, s]) => `${k}（缺 ${[!s.url && 'url', !s.publishedAt && 'publishedAt', !s.usage && 'usage'].filter(Boolean).join('/')}）`)
    expect(bad, `以下榜单来源记录不完整：\n${bad.join('\n')}`).toEqual([])
  })

  it('url 一律 https，publishedAt 为 YYYY-MM-DD', () => {
    for (const [key, s] of datasets) {
      expect(typeof s.url, `${key} 的 url 不是字符串`).toBe('string')
      expect(s.url!.startsWith('https://'), `${key} 的 url 不是 https`).toBe(true)
      expect(typeof s.publishedAt, `${key} 的 publishedAt 不是字符串`).toBe('string')
      expect(s.publishedAt, `${key} 的 publishedAt 格式不对`).toMatch(DATE_RE)
    }
  })

  it('待发布占位不得带 publishedAt（避免把旧版日期冒充新版发布日）', () => {
    for (const [key, s] of pending) {
      expect(s.publishedAt, `${key} 标了 pending-release 却填了 publishedAt`).toBeNull()
    }
  })
})

describe('院校图片索引：来源与授权逐条登记', () => {
  const entries = readJson<PhotoEntry[]>('public/university-photos.json')

  it('索引非空，且条目结构完整（universityId / kind / sources）', () => {
    expect(entries.length).toBeGreaterThan(0)
    const bad = entries
      .filter((e) => !e.universityId || !e.kind || !Array.isArray(e.sources) || e.sources.length === 0)
      .map((e) => JSON.stringify(e).slice(0, 80))
    expect(bad, `结构不完整：\n${bad.join('\n')}`).toEqual([])
  })

  it('kind 只能是 photo / emblem', () => {
    const bad = entries.filter((e) => e.kind !== 'photo' && e.kind !== 'emblem').map((e) => e.universityId!)
    expect(bad).toEqual([])
  })

  it('★ 每个 source 都有 attribution + license + https url（台账「未逐张登记」的说法必须持续为假）', () => {
    const bad: string[] = []
    for (const e of entries) {
      for (const s of e.sources!) {
        const missing = [!s.url && 'url', !s.attribution && 'attribution', !s.license && 'license'].filter(
          Boolean
        )
        if (missing.length) bad.push(`${e.universityId}/${e.kind} 缺 ${missing.join('/')}`)
        if (s.url && !s.url.startsWith('https://')) bad.push(`${e.universityId}/${e.kind} url 非 https`)
      }
    }
    expect(bad, `以下图片记录来源字段不全：\n${bad.join('\n')}`).toEqual([])
  })
})
