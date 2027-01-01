/**
 * 每日前沿动态自动入库 · 纯函数与数据源配置护栏（全部离线，不发起网络请求）。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import {
  calendarDaysBetween,
  decodeXmlEntities,
  editionDateInTimeZone,
  fitText,
  mergeRollingUpdates,
  normalizeArxivId,
  parseArxivAtom,
  selectArxivUpdates,
  type ArxivEntry
} from '../../src/lib/frontierDaily'
import type { FrontierUpdate } from '../../src/types'
import { SUMMARY_MAX_CHARS, TITLE_MAX_CHARS } from '../../src/lib/frontierUpdates'
import { validateFrontierSourcesConfig } from '../../src/lib/frontierSources'
import { REPO_ROOT } from '../paths'

function entry(over: Partial<ArxivEntry> = {}): ArxivEntry {
  return {
    arxivId: '2612.10001',
    title: 'Example paper',
    abstract: 'Example abstract',
    categories: ['cs.LG'],
    publishedAt: '2026-12-17',
    ...over
  }
}

function update(id: string, publishedAt: string, over: Partial<FrontierUpdate> = {}): FrontierUpdate {
  return {
    id,
    disciplineCodes: ['0812'],
    title: '示例标题',
    summary: '示例摘要',
    summaryKind: 'source',
    publishedAt,
    sourceName: 'arXiv',
    sourceUrl: 'https://arxiv.org/abs/2612.10001',
    contentType: 'paper',
    licenseNote: 'arXiv 元数据节选，原文版权归原作者',
    ...over
  }
}

describe('arXiv Atom 解析与文本归一', () => {
  it('单遍解码 XML 实体，不把 &amp;lt; 二次解码成尖括号', () => {
    expect(decodeXmlEntities('A &amp; B &lt; C &#20320; &#x597D; &amp;lt;')).toBe('A & B < C 你 好 &lt;')
  })

  it('规范化 abs 链接与旧式编号，去掉版本号并拒绝非法 id', () => {
    expect(normalizeArxivId('http://arxiv.org/abs/2612.12345v2')).toBe('2612.12345')
    expect(normalizeArxivId('https://arxiv.org/abs/hep-th/9901001v1')).toBe('hep-th/9901001')
    expect(normalizeArxivId('2612.12345v3')).toBe('2612.12345')
    expect(normalizeArxivId('not a valid/id')).toBeNull()
    expect(normalizeArxivId('')).toBeNull()
  })

  it('解析真实风格的 Atom 响应：去标签、合并空白、收集分类、跳过无效 entry', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>arXiv Query</title>
        <entry>
          <id>http://arxiv.org/abs/2612.12345v2</id>
          <published>2026-12-17T18:30:00Z</published>
          <title>  Spectral &amp; Graph
               <b>Methods</b>  </title>
          <summary>
            We study &lt;tag&gt; and &amp;amp; with
            &nbsp;  spacing.
          </summary>
          <category term="cs.LG"/>
          <category term="cs.CR"/>
          <category term="cs.LG"/>
        </entry>
        <entry>
          <id>http://arxiv.org/abs/2612.99999v1</id>
          <published>2026-02-31T00:00:00Z</published>
          <title>Invalid date should be skipped</title>
          <summary>No.</summary>
        </entry>
        <entry>
          <id>bad id with spaces</id>
          <published>2026-12-17T00:00:00Z</published>
          <title>Bad id</title>
          <summary>No.</summary>
        </entry>
      </feed>`
    const parsed = parseArxivAtom(xml)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toEqual({
      arxivId: '2612.12345',
      title: 'Spectral & Graph Methods',
      abstract: 'We study <tag> and &amp; with spacing.',
      categories: ['cs.LG', 'cs.CR'],
      publishedAt: '2026-12-17'
    })
  })

  it('没有 entry 的合法 feed 返回空数组；不是 feed 的响应直接抛错', () => {
    expect(parseArxivAtom('<feed xmlns="http://www.w3.org/2005/Atom"></feed>')).toEqual([])
    expect(() => parseArxivAtom('<html>error</html>')).toThrow('Atom feed')
  })

  it('fitText 按 Unicode 码点截断，省略号占一位', () => {
    expect(fitText('一二三四五六', 5)).toBe('一二三四…')
    expect(fitText('😀😀😀', 2)).toBe('😀…')
    expect(fitText(' short ', 10)).toBe('short')
  })

  it('日历日差与按上海时区计算批次日期', () => {
    expect(calendarDaysBetween('2026-12-17', '2026-12-20')).toBe(3)
    expect(calendarDaysBetween('2026-12-20', '2026-12-17')).toBe(-3)
    expect(calendarDaysBetween('2026-02-30', '2026-03-01')).toBeNull()
    expect(editionDateInTimeZone(new Date('2026-12-20T15:59:59Z'))).toBe('2026-12-20')
    expect(editionDateInTimeZone(new Date('2026-12-20T16:00:00Z'))).toBe('2026-12-21')
  })
})

describe('按专业选稿与跨学科合并', () => {
  it('每个专业只取最新 N 条；同一论文跨专业只保留一条并合并 disciplineCodes', () => {
    const shared = entry({ arxivId: '2612.10001', publishedAt: '2026-12-17', title: 'Shared paper' })
    const newestForAi = entry({ arxivId: '2612.10002', publishedAt: '2026-12-16', title: 'AI second' })
    const droppedByLimit = entry({ arxivId: '2612.10003', publishedAt: '2026-12-15', title: 'AI third' })
    const securityOnly = entry({ arxivId: '2612.20001', publishedAt: '2026-12-18', title: 'Security paper' })
    const unknownCode = entry({ arxivId: '2612.30001', publishedAt: '2026-12-19', title: 'Unknown major' })
    const result = selectArxivUpdates(
      {
        '0812': [droppedByLimit, shared, newestForAi, shared],
        '0839': [securityOnly, shared],
        '9999': [unknownCode]
      },
      { allowedCodes: ['0812', '0839'], perDisciplineLimit: 2, edition: '2026-12-20', maxAgeDays: 14 }
    )
    expect(result.map((it) => it.id)).toEqual(['arxiv-2612.20001', 'arxiv-2612.10001', 'arxiv-2612.10002'])
    expect(result.map((it) => it.id)).not.toContain('arxiv-2612.10003')
    expect(result.map((it) => it.id)).not.toContain('arxiv-2612.30001')
    const sharedUpdate = result.find((it) => it.id === 'arxiv-2612.10001')
    expect(sharedUpdate?.disciplineCodes).toEqual(['0812', '0839'])
    expect(sharedUpdate?.crossDiscipline).toBe(true)
    expect(result.find((it) => it.id === 'arxiv-2612.10002')?.crossDiscipline).toBe(false)
  })

  it('只纳入已启用专业；超过时效窗口或日期晚于批次的论文不进入候选', () => {
    const result = selectArxivUpdates(
      {
        '0812': [
          entry({ arxivId: '2612.10001', publishedAt: '2026-12-01' }), // 19 天前，超出 14 天
          entry({ arxivId: '2612.10002', publishedAt: '2026-12-21' }), // 未来，拒绝
          entry({ arxivId: '2612.10003', publishedAt: '2026-12-06' }) // 恰好 14 天，纳入
        ],
        '0839': [entry({ arxivId: '2612.20001', publishedAt: '2026-12-17' })]
      },
      { allowedCodes: ['0812'], perDisciplineLimit: 3, edition: '2026-12-20', maxAgeDays: 14 }
    )
    expect(result.map((it) => it.id)).toEqual(['arxiv-2612.10003'])
  })

  it('同一天的论文保持数据源返回顺序（最新提交优先），不按 id 升序误选更早的条目', () => {
    const firstReturned = entry({ arxivId: '2612.90002', publishedAt: '2026-12-17', title: 'Newest submitted first' })
    const secondReturned = entry({ arxivId: '2612.10001', publishedAt: '2026-12-17', title: 'Older but smaller id' })
    const result = selectArxivUpdates(
      { '0812': [firstReturned, secondReturned] },
      { allowedCodes: ['0812'], perDisciplineLimit: 1, edition: '2026-12-20', maxAgeDays: 14 }
    )
    expect(result.map((it) => it.id)).toEqual(['arxiv-2612.90002'])
  })

  it('生成的动态条目符合客户端校验 schema 字段规则', () => {
    const result = selectArxivUpdates(
      { '0839': [entry({ arxivId: '2612.12345', title: 'A'.repeat(85), abstract: 'B'.repeat(600) })] },
      { allowedCodes: ['0839'], perDisciplineLimit: 3, edition: '2026-12-20', maxAgeDays: 14 }
    )
    expect(result).toHaveLength(1)
    const item = result[0]
    expect(item.id).toBe('arxiv-2612.12345')
    expect(item.disciplineCodes).toEqual(['0839'])
    expect(item.summaryKind).toBe('source')
    expect(item.contentType).toBe('paper')
    expect(item.sourceUrl).toBe('https://arxiv.org/abs/2612.12345')
    expect(item.sourceUrl.startsWith('https://')).toBe(true)
    expect([...item.title].length).toBeLessThanOrEqual(TITLE_MAX_CHARS)
    expect([...item.summary].length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS)
    expect(item.title.endsWith('…')).toBe(true)
    expect(item.summary.endsWith('…')).toBe(true)
  })
})

describe('滚动批次合并', () => {
  it('某专业来源全部失败时保留该专业旧数据，不把同条过期数据带回其他专业', () => {
    const previous = [
      update('legacy', '2026-10-01', { disciplineCodes: ['0812', '0810'], crossDiscipline: true }),
      update('expired', '2026-10-01', { disciplineCodes: ['0810'] }),
      update('invalid', '2026-12-21')
    ]
    const options = { edition: '2026-12-20', retentionDays: 30 }
    const merged = mergeRollingUpdates(previous, [], { ...options, failedCodes: new Set(['0812']) })
    expect(merged.items).toEqual([{ ...previous[0], disciplineCodes: ['0812'], crossDiscipline: false }])
    expect(merged.droppedIds).toEqual(['expired', 'invalid'])
    expect(previous[0].disciplineCodes).toEqual(['0812', '0810'])
    expect(mergeRollingUpdates(merged.items, [], options).items).toEqual([])
  })

  it('其他专业再次收录同一论文时保留失败专业已有的归属，不重复记录', () => {
    const previous = update('paper', '2026-12-15')
    const incoming = update('paper', '2026-12-15', { title: '新标题', disciplineCodes: ['0810'] })
    const r = mergeRollingUpdates([previous], [incoming], {
      edition: '2026-12-20', retentionDays: 30, failedCodes: new Set(['0812'])
    })
    expect(r.items).toEqual([{ ...incoming, disciplineCodes: ['0810', '0812'], crossDiscipline: true }])
    expect(r.addedIds).toEqual([])
  })

  it('保留窗口内的旧条目与人工整理条目；丢弃过旧项；新条目按日期倒序', () => {
    const previous = [
      update('curated-stable', '2026-11-26', { disciplineCodes: ['0810', '0839'], crossDiscipline: true }),
      update('old-retained', '2026-12-01', { title: '旧标题' }),
      update('old-expired', '2026-10-01')
    ]
    const incoming = [
      update('old-retained', '2026-12-01', { title: '更新后的标题' }),
      update('new-paper', '2026-12-18', { disciplineCodes: ['0839'] })
    ]
    const merged = mergeRollingUpdates(previous, incoming, { edition: '2026-12-20', retentionDays: 30 })
    expect(merged.items.map((it) => it.id)).toEqual(['new-paper', 'old-retained', 'curated-stable'])
    expect(merged.items.find((it) => it.id === 'old-retained')?.title).toBe('更新后的标题')
    expect(merged.items.find((it) => it.id === 'curated-stable')?.sourceName).toBe('arXiv') // 旧条目内容原样保留（示例）
    expect(merged.addedIds).toEqual(['new-paper'])
    expect(merged.droppedIds).toEqual(['old-expired'])
  })

  it('仅重复命中已有条目时 addedIds 为空（触发“无新内容不发布”）', () => {
    const prev = [update('a', '2026-12-17')]
    const merged = mergeRollingUpdates(prev, [update('a', '2026-12-17', { title: '元数据稍变' })], {
      edition: '2026-12-20',
      retentionDays: 30
    })
    expect(merged.addedIds).toEqual([])
    expect(merged.items).toHaveLength(1)
  })
})

describe('每日数据源配置', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'public', 'disciplines.json'), 'utf-8'))
  const codes: string[] = catalog.disciplines.map((d: { code: string }) => d.code)
  const config = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'config', 'frontier-daily-sources.json'), 'utf-8'))

  it('v2 多源配置：全部真实专业都有可用来源，HTTP/字段约束自洽', () => {
    expect(config.version).toBe(2)
    expect(config.userAgent.length).toBeGreaterThan(0)
    expect(Object.keys(config.disciplines).sort()).toEqual([...codes].sort())
    expect(Object.keys(config.sources).sort()).toEqual(['arxiv', 'crossref', 'ieee', 'openalex', 'pubmed', 'semantic'])
    for (const code of codes) {
      const sources = config.disciplines[code].sources
      expect(Object.keys(sources).sort()).toEqual(['arxiv', 'crossref', 'ieee', 'openalex', 'pubmed', 'semantic'])
      const enabled = Object.entries(sources).filter(([, src]) => (src as { enabled?: boolean }).enabled === true)
      expect(enabled.length).toBeGreaterThanOrEqual(2)
      for (const [, src] of enabled) {
        expect((src as { query: string }).query.trim().length).toBeGreaterThan(0)
      }
      expect(sources['openalex'].enabled).toBe(true)
      expect(sources['crossref'].enabled).toBe(true)
      expect(Array.isArray(sources['crossref'].include)).toBe(true)
      expect(sources['crossref'].include.length).toBeGreaterThan(0)
      expect(sources['semantic'].enabled).toBe(true)
      expect(sources['ieee'].enabled).toBe(/^(08|14)/.test(code))
    }
    expect(config.disciplines['0802'].sources.arxiv.enabled).toBe(false)
    expect(config.disciplines['0814'].sources.arxiv.enabled).toBe(false)
    expect(config.disciplines['0712'].sources.arxiv.enabled).toBe(false)
    expect(config.disciplines['0831'].sources.pubmed.enabled).toBe(true)
    expect(config.disciplines['0701'].sources.pubmed.enabled).toBe(false)
    expect(codes.filter((code: string) => config.disciplines[code].sources.arxiv.enabled).length).toBeGreaterThan(20)
    for (const src of Object.values(config.sources) as Array<{ endpoint: string; perDisciplineLimit: number; request: { pageSize: number; requestGapMs: number; maxResponseBytes: number; timeoutMs: number } }>) {
      expect(src.endpoint.startsWith('https://')).toBe(true)
      expect(src.perDisciplineLimit).toBeGreaterThan(0)
      expect(src.perDisciplineLimit).toBeLessThanOrEqual(src.request.pageSize)
      expect(src.request.timeoutMs).toBeGreaterThan(0)
      expect(src.request.maxResponseBytes).toBeGreaterThan(0)
    }
    expect(config.sources.arxiv.request.requestGapMs).toBeGreaterThanOrEqual(3000) // arXiv API 礼仪要求每次请求间隔 3 秒
    expect(config.maxAgeDays).toBeGreaterThan(0)
    expect(config.maxAgeDays).toBeLessThanOrEqual(config.retentionDays)
  })

  it('validateFrontierSourcesConfig 会拒绝禁用来源、缺专业、非 HTTPS 与不合法限额', () => {
    const broken = structuredClone(config)
    broken.version = 1
    broken.sources.openalex.endpoint = 'http://api.openalex.org/works'
    broken.sources.openalex.perDisciplineLimit = 999
    delete broken.disciplines['0810'].sources.crossref.include
    delete broken.disciplines['0814']
    const result = validateFrontierSourcesConfig(broken, codes)
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('version'))).toBe(true)
    expect(result.errors.some((e) => e.includes('HTTPS'))).toBe(true)
    expect(result.errors.some((e) => e.includes('perDisciplineLimit'))).toBe(true)
    expect(result.errors.some((e) => e.includes('include'))).toBe(true)
    expect(result.errors.some((e) => e.includes('0814'))).toBe(true)
  })
})
