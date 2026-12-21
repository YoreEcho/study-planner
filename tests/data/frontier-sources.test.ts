/**
 * v2 多源前沿更新：解析、过滤、URL 构造、跨源去重与配额选择（全部离线）。
 */
import { describe, expect, it } from 'vitest'
import {
  abstractFromInvertedIndex,
  buildFrontierSourceUrl,
  buildPubMedFetchUrl,
  filterEntriesByInclude,
  matchesIncludeTitle,
  parseCrossrefWorks,
  parseFrontierSourceResponse,
  parseIeeeArticles,
  parseOpenAlexWorks,
  parsePubMedArticles,
  parsePubMedSearchIds,
  parseSemanticScholarPapers,
  selectFrontierUpdates,
  validateFrontierSourcesConfig,
  type FrontierEntry
} from '../../src/lib/frontierSources'
import { SUMMARY_MAX_CHARS, TITLE_MAX_CHARS, validateFrontierDataset } from '../../src/lib/frontierUpdates'
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../paths'

function entry(over: Partial<FrontierEntry> = {}): FrontierEntry {
  return {
    provider: 'openalex',
    doi: '10.1234/demo.1',
    externalId: '10.1234/demo.1',
    title: 'A demonstration paper',
    abstract: 'A useful abstract about testing.',
    publishedAt: '2026-12-18',
    url: 'https://doi.org/10.1234/demo.1',
    ...over
  }
}

describe('OpenAlex 解析', () => {
  it('从倒排索引重建摘要并忽略非法位置', () => {
    const text = abstractFromInvertedIndex({ Deep: [0], 'learning,': [1], works: [2, 99999] , bad: ['x', -1, 1.5] })
    expect(text).toBe('Deep learning, works')
    expect(abstractFromInvertedIndex(null)).toBe('')
    expect(abstractFromInvertedIndex({ onlyBad: [10000] })).toBe('')
    const densePositions = Array.from({ length: 5001 }, (_, i) => i)
    expect(abstractFromInvertedIndex({ a: densePositions, b: densePositions, c: densePositions })).toBe('')
  })

  it('只接受带摘要、有效日期与 DOI/URL 的 journal article，并规范 DOI', () => {
    const payload = {
      results: [
        {
          id: 'https://openalex.org/W123',
          doi: 'https://doi.org/10.1234/ABC.Def',
          title: '  Robust <i>wireless</i> links  ',
          publication_date: '2026-12-17',
          abstract_inverted_index: { Good: [0], paper: [1], here: [2] },
          primary_location: { source: { type: 'journal' }, landing_page_url: 'https://example.org/a' }
        },
        { id: 'https://openalex.org/W2', title: 'No abstract', publication_date: '2026-12-17', abstract_inverted_index: {} },
        { id: 'https://openalex.org/W3', title: 'Bad date', publication_date: '2026-02-31', abstract_inverted_index: { a: [0] } },
        { title: 'No id', publication_date: '2026-12-17', abstract_inverted_index: { a: [0] } }
      ]
    }
    const parsed = parseOpenAlexWorks(payload)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      provider: 'openalex',
      doi: '10.1234/abc.def',
      externalId: '10.1234/abc.def',
      title: 'Robust wireless links',
      abstract: 'Good paper here',
      publishedAt: '2026-12-17',
      url: 'https://doi.org/10.1234/abc.def'
    })
    expect(() => parseOpenAlexWorks('{"results":{}}')).toThrow('OpenAlex')
  })
})

describe('Crossref 解析', () => {
  it('去除 JATS 标签、解码实体、选最早可用的完整发布日期', () => {
    const items = [
      {
        DOI: '10.5555/JSTS.2026.1',
        title: ['Energy &amp; <b>control</b>'],
        abstract: '<jats:p>We study &quot;adaptive&quot; control.</jats:p>',
        'published-online': { 'date-parts': [[2026, 12, 19]] },
        published: { 'date-parts': [[2026, 12, 1]] },
        URL: 'https://doi.org/10.5555/jsts.2026.1'
      },
      {
        DOI: '10.5555/incomplete',
        title: ['Only year and month'],
        abstract: 'Abstract',
        published: { 'date-parts': [[2026, 12]] }
      },
      { DOI: 'not-a-doi', title: ['Invalid'], abstract: 'x', published: { 'date-parts': [[2026, 12, 1]] } }
    ]
    const parsed = parseCrossrefWorks({ message: { items } })
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      provider: 'crossref',
      doi: '10.5555/jsts.2026.1',
      title: 'Energy & control',
      abstract: 'We study "adaptive" control.',
      publishedAt: '2026-12-19'
    })
    expect(() => parseCrossrefWorks('{}')).toThrow('Crossref')
  })

  it('标题关键词过滤忽略大小写，未配置 include 时全部保留', () => {
    expect(matchesIncludeTitle('Large Language Models for Software Testing', ['large language model', 'testing'])).toBe(true)
    expect(matchesIncludeTitle('A study of medieval architecture', ['large language model', 'testing'])).toBe(false)
    const kept = filterEntriesByInclude([entry({ title: 'LLM agents' }), entry({ title: 'Cooking recipes' })], ['llm'])
    expect(kept.map((e) => e.title)).toEqual(['LLM agents'])
    expect(filterEntriesByInclude([entry()], undefined)).toHaveLength(1)
  })
})

describe('PubMed / Semantic Scholar / IEEE 解析', () => {
  it('PubMed esearch 只接受数字 PMID，并能拼出 efetch XML 地址', () => {
    expect(parsePubMedSearchIds('{"esearchresult":{"idlist":["39680001","39680002","bad"]}}')).toEqual(['39680001', '39680002'])
    expect(() => parsePubMedSearchIds('{"esearchresult":{}}')).toThrow('PubMed')
    const fetchUrl = new URL(buildPubMedFetchUrl('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/', ['39680001', '39680002']))
    expect(fetchUrl.pathname.endsWith('/entrez/eutils/efetch.fcgi')).toBe(true)
    expect(fetchUrl.searchParams.get('db')).toBe('pubmed')
    expect(fetchUrl.searchParams.get('id')).toBe('39680001,39680002')
    expect(fetchUrl.searchParams.get('retmode')).toBe('xml')
  })

  it('PubMed efetch 保留来源摘要、真实日期与 DOI，跳过缺摘要或缺完整日期的记录', () => {
    const xml = `<PubmedArticleSet>
      <PubmedArticle>
        <MedlineCitation>
          <PMID>39680001</PMID>
          <Article>
            <ArticleTitle>Deep &amp; <i>learning</i> in medicine</ArticleTitle>
            <Abstract><AbstractText Label="BACKGROUND">AI &lt;helps&gt;</AbstractText><AbstractText>More evidence.</AbstractText></Abstract>
            <ArticleDate><Year>2026</Year><Month>Dec</Month><Day>18</Day></ArticleDate>
          </Article>
        </MedlineCitation>
        <PubmedData><ArticleIdList><ArticleId IdType="doi">10.1000/ABC.1</ArticleId></ArticleIdList></PubmedData>
      </PubmedArticle>
      <PubmedArticle>
        <MedlineCitation><PMID>39680002</PMID><Article><ArticleTitle>No abstract</ArticleTitle><Journal><JournalIssue><PubDate><Year>2026</Year><Month>Dec</Month><Day>18</Day></PubDate></JournalIssue></Journal></Article></MedlineCitation>
      </PubmedArticle>
      <PubmedArticle>
        <MedlineCitation><PMID>39680003</PMID><Article><ArticleTitle>Month only</ArticleTitle><Abstract><AbstractText>Abstract</AbstractText></Abstract><Journal><JournalIssue><PubDate><Year>2026</Year><Month>Dec</Month></PubDate></JournalIssue></Journal></Article></MedlineCitation>
      </PubmedArticle>
    </PubmedArticleSet>`
    const parsed = parsePubMedArticles(xml)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      provider: 'pubmed',
      doi: '10.1000/abc.1',
      externalId: '39680001',
      title: 'Deep & learning in medicine',
      abstract: 'AI <helps> More evidence.',
      publishedAt: '2026-12-18',
      url: 'https://doi.org/10.1000/abc.1'
    })
    expect(() => parsePubMedArticles('<html/>')).toThrow('PubMed')
  })

  it('Semantic Scholar 使用真实 publicationDate 与 DOI，缺摘要的记录跳过', () => {
    const parsed = parseSemanticScholarPapers({
      data: [
        {
          paperId: 'abc123',
          title: 'Graph agents',
          abstract: 'An abstract from Semantic Scholar.',
          publicationDate: '2026-12-17',
          externalIds: { DOI: '10.5555/SEM.1' },
          url: 'https://www.semanticscholar.org/paper/abc123'
        },
        { paperId: 'no-abstract', title: 'Skip me', publicationDate: '2026-12-17' },
        { paperId: 'no-date', title: 'Skip date', abstract: 'x', publicationDate: null }
      ]
    })
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      provider: 'semantic',
      doi: '10.5555/sem.1',
      publishedAt: '2026-12-17',
      url: 'https://doi.org/10.5555/sem.1'
    })
    expect(() => parseSemanticScholarPapers('{}')).toThrow('Semantic Scholar')
  })

  it('IEEE Xplore 接受真实完整发布日期并规范化 DOI，缺摘要记录跳过', () => {
    const parsed = parseIeeeArticles({
      articles: [
        {
          article_number: '11000001',
          title: 'Reliable edge inference',
          abstract: 'An IEEE abstract.',
          publication_date: '18 December 2026',
          doi: '10.1109/TPEL.2026.1234567'
        },
        { article_number: '11000002', title: 'No abstract', publication_date: '2026-12-18' }
      ]
    })
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      provider: 'ieee',
      doi: '10.1109/tpel.2026.1234567',
      publishedAt: '2026-12-18',
      url: 'https://doi.org/10.1109/tpel.2026.1234567'
    })
    expect(() => parseIeeeArticles('{}')).toThrow('IEEE Xplore')
  })
})

describe('来源 URL 构造', () => {
  const options = { edition: '2026-12-20', maxAgeDays: 7, pageSize: 20 }

  it('arXiv 保持旧参数，不接受非法 edition', () => {
    const url = new URL(buildFrontierSourceUrl('arxiv', 'https://export.arxiv.org/api/query', 'cat:cs.LG', options))
    expect(url.searchParams.get('search_query')).toBe('cat:cs.LG')
    expect(url.searchParams.get('max_results')).toBe('20')
    expect(url.searchParams.get('sortBy')).toBe('submittedDate')
    expect(() => buildFrontierSourceUrl('arxiv', 'https://export.arxiv.org/api/query', 'x', { ...options, edition: '2026-02-30' })).toThrow('edition')
  })

  it('OpenAlex 使用主主题筛选、摘要与开放获取日期间约束', () => {
    const url = new URL(buildFrontierSourceUrl('openalex', 'https://api.openalex.org/works', 'primary_topic.subfield.id:1702|1707', options))
    const filter = url.searchParams.get('filter') ?? ''
    expect(filter).toContain('primary_topic.subfield.id:1702|1707')
    expect(filter).toContain('has_abstract:true')
    expect(filter).toContain('from_publication_date:2026-12-13')
    expect(filter).toContain('to_publication_date:2026-12-20')
    expect(url.searchParams.get('per-page')).toBe('20')
    expect(url.searchParams.get('select')).toContain('abstract_inverted_index')
  })

  it('Crossref 使用 title 检索、日期范围、期刊文章与摘要过滤器', () => {
    const url = new URL(buildFrontierSourceUrl('crossref', 'https://api.crossref.org/works', 'machine learning', options))
    expect(url.searchParams.get('query.title')).toBe('machine learning')
    expect(url.searchParams.get('filter')).toBe('from-pub-date:2026-12-13,until-pub-date:2026-12-20,type:journal-article,has-abstract:true')
    expect(url.searchParams.get('rows')).toBe('20')
    expect(url.searchParams.get('select')).toContain('DOI,title,abstract')
  })

  it('PubMed 构造 esearch JSON，Semantic Scholar 限定年份与字段', () => {
    const pubMed = new URL(buildFrontierSourceUrl('pubmed', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/', 'biomedical engineering', options))
    expect(pubMed.pathname.endsWith('/entrez/eutils/esearch.fcgi')).toBe(true)
    expect(pubMed.searchParams.get('db')).toBe('pubmed')
    expect(pubMed.searchParams.get('term')).toBe('biomedical engineering')
    expect(pubMed.searchParams.get('retmode')).toBe('json')
    expect(pubMed.searchParams.get('retmax')).toBe('20')
    const semantic = new URL(buildFrontierSourceUrl('semantic', 'https://api.semanticscholar.org/graph/v1/paper/search', 'remote sensing', options))
    expect(semantic.searchParams.get('query')).toBe('remote sensing')
    expect(semantic.searchParams.get('limit')).toBe('20')
    expect(semantic.searchParams.get('fields')).toContain('publicationDate')
    expect(semantic.searchParams.get('year')).toBe('2026-2026')
  })

  it('IEEE 仅在传入 apiKey 时构造检索地址，密钥不会出现在配置中', () => {
    expect(() => buildFrontierSourceUrl('ieee', 'https://ieeexploreapi.ieee.org/api/v1/search/articles', 'control systems', options)).toThrow('IEEE_API_KEY')
    const ieee = new URL(buildFrontierSourceUrl('ieee', 'https://ieeexploreapi.ieee.org/api/v1/search/articles', 'control systems', { ...options, apiKey: 'test-key' }))
    expect(ieee.searchParams.get('apikey')).toBe('test-key')
    expect(ieee.searchParams.get('querytext')).toBe('control systems')
    expect(ieee.searchParams.get('max_records')).toBe('20')
  })
})

describe('统一响应解析', () => {
  it('按 provider 分发到 arXiv / OpenAlex / Crossref', () => {
    const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2612.12345v1</id>
    <updated>2026-12-17T10:00:00Z</updated>
    <published>2026-12-17T10:00:00Z</published>
    <title>Atom sample</title>
    <summary>An abstract.</summary>
    <author><name>A</name></author>
    <category term="cs.LG"/>
  </entry>
</feed>`
    const arxiv = parseFrontierSourceResponse('arxiv', atom)
    expect(arxiv).toHaveLength(1)
    expect(arxiv[0]).toMatchObject({ provider: 'arxiv', externalId: '2612.12345', publishedAt: '2026-12-17' })
    expect(parseFrontierSourceResponse('openalex', '{"results":[]}')).toEqual([])
    expect(parseFrontierSourceResponse('crossref', '{"message":{"items":[]}}')).toEqual([])
  })
})

describe('多源选择、去重与配额', () => {
  const base = { allowedCodes: ['0810', '0812'], edition: '2026-12-20', maxAgeDays: 7 }

  it('每来源每专业独立限额、只看时效窗口内条目、优先配置顺序靠前来源的元数据', () => {
    const result = selectFrontierUpdates(
      [
        {
          sourceId: 'arxiv', provider: 'arxiv', perDisciplineLimit: 1,
          entriesByCode: {
            '0810': [entry({ provider: 'arxiv', doi: null, externalId: '2612.11111', title: 'arXiv older', publishedAt: '2026-12-17', url: 'https://arxiv.org/abs/2612.11111' })],
            '0812': []
          }
        },
        {
          sourceId: 'openalex', provider: 'openalex', perDisciplineLimit: 2,
          entriesByCode: {
            '0810': [
              entry({ title: 'OpenAlex newer', publishedAt: '2026-12-19' }),
              entry({ doi: '10.1234/demo.2', externalId: '10.1234/demo.2', title: 'Second OpenAlex', publishedAt: '2026-12-18', url: 'https://doi.org/10.1234/demo.2' }),
              entry({ doi: '10.1234/demo.3', externalId: '10.1234/demo.3', title: 'Over limit', publishedAt: '2026-12-18', url: 'https://doi.org/10.1234/demo.3' }),
              entry({ doi: '10.1234/old', externalId: '10.1234/old', title: 'Too old', publishedAt: '2026-12-01', url: 'https://doi.org/10.1234/old' })
            ],
            '0812': []
          }
        },
        {
          sourceId: 'crossref', provider: 'crossref', perDisciplineLimit: 1,
          entriesByCode: {
            '0812': [entry({ provider: 'crossref', doi: '10.1234/demo.2', externalId: '10.1234/demo.2', title: 'Crossref same DOI', publishedAt: '2026-12-19', url: 'https://doi.org/10.1234/demo.2' })]
          }
        }
      ],
      base
    )
    expect(result.map((r) => r.title)).toEqual(['OpenAlex newer', 'Second OpenAlex', 'arXiv older'])
    expect(result.filter((r) => r.title === 'OpenAlex newer')).toHaveLength(1)
    expect(result.find((r) => r.title === 'OpenAlex newer')?.sourceName).toBe('OpenAlex')
    expect(result.some((r) => r.title === 'Over limit')).toBe(false)
    expect(result.some((r) => r.title === 'Too old')).toBe(false)
    // crossref 命中的 DOI 与 OpenAlex demo.2 相同，合并专业并保留先出现来源 OpenAlex 的元数据
    const merged = result.find((r) => r.title === 'Second OpenAlex')
    expect(merged).toMatchObject({ sourceName: 'OpenAlex', publishedAt: '2026-12-18' })
    expect(merged?.disciplineCodes).toEqual(['0810', '0812'])
    expect(merged?.crossDiscipline).toBe(true)
    expect(result.filter((r) => r.id === merged?.id)).toHaveLength(1)
    expect(result.some((r) => r.title === 'Crossref same DOI')).toBe(false)
  })

  it('非 DOI 条目按归一化标题+日期去重；截断标题与摘要到上限；输出通过数据校验', () => {
    const longTitle = 'T'.repeat(120)
    const longAbstract = 'A'.repeat(SUMMARY_MAX_CHARS + 50)
    const result = selectFrontierUpdates(
      [
        {
          sourceId: 'openalex', provider: 'openalex', perDisciplineLimit: 2,
          entriesByCode: {
            '0810': [entry({ doi: null, externalId: 'W1', title: longTitle, abstract: longAbstract, url: 'https://openalex.org/W1' })],
            '0812': [entry({ doi: null, externalId: 'W2', title: longTitle, abstract: longAbstract, url: 'https://openalex.org/W2' })]
          }
        }
      ],
      base
    )
    expect(result).toHaveLength(1)
    expect([...result[0].title]).toHaveLength(TITLE_MAX_CHARS)
    expect([...result[0].summary]).toHaveLength(SUMMARY_MAX_CHARS)
    expect(result[0].disciplineCodes).toEqual(['0810', '0812'])
    const check = validateFrontierDataset({ schemaVersion: 1, edition: '2026-12-20', generatedAt: '2026-12-20T00:00:00.000Z', items: result }, base.allowedCodes)
    expect(check.ok).toBe(true)
  })

  it('同一来源重复条目只计一次；未知专业不被输出', () => {
    const result = selectFrontierUpdates(
      [
        {
          sourceId: 'openalex', provider: 'openalex', perDisciplineLimit: 5,
          entriesByCode: {
            '0810': [entry({ title: 'Same' }), entry({ title: 'Same', abstract: 'Different metadata' })],
            '9999': [entry({ doi: '10.9999/x', externalId: '10.9999/x', title: 'Unknown code', url: 'https://doi.org/10.9999/x' })]
          }
        }
      ],
      base
    )
    expect(result.map((r) => r.title)).toEqual(['Same'])
    expect(result[0].disciplineCodes).toEqual(['0810'])
  })
})

describe('配套配置为 v2 且通过校验', () => {
  it('所有允许专业都有 OpenAlex + Crossref，并保留 2 个 arXiv 覆盖的专业', () => {
    const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'public', 'disciplines.json'), 'utf-8')) as { disciplines: Array<{ code: string }> }
    const config = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'config', 'frontier-daily-sources.json'), 'utf-8'))
    const codes = catalog.disciplines.map((d) => d.code)
    expect(validateFrontierSourcesConfig(config, codes)).toEqual({ ok: true, errors: [] })
    expect(config.disciplines['0802'].sources.arxiv.enabled).toBe(false)
    expect(config.disciplines['0814'].sources.arxiv.enabled).toBe(false)
    expect(config.disciplines['0802'].sources.openalex.enabled).toBe(true)
    expect(config.disciplines['0802'].sources.crossref.enabled).toBe(true)
    for (const code of codes) {
      expect(config.disciplines[code].sources.openalex.enabled).toBe(true)
      expect(config.disciplines[code].sources.crossref.enabled).toBe(true)
    }
  })
})
