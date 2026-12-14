/**
 * 近期动态 · schema v1 校验器护栏
 *
 * 覆盖（对应计划文档 §六「测试与发布门禁」的 1–5 条）：
 *   ① `disciplineCodes` 空数组 / 未知代码 → 失败；
 *   ② `id` 重复（即使挂在不同专业下）→ 失败，且文案指明"跨学科条目必须复用同一 id"；
 *   ③ `summary` 超 200 字、出现 `content`/`fullText` → 失败；
 *   ④ `publishedAt` 晚于批次 `edition`、`2026-02-31` 这类假日期 → 失败；
 *   ⑤ `sourceUrl` 明文 http → 失败（远端数据不接受明文）；
 *   ⑥ 空 batches 只告警不阻塞；跨学科条目一条挂两专业，两个专业视图命中同一条；
 *   ⑦ `computeFreshness` 的陈旧判定边界。
 *
 * ★ 全部离线：夹具在 tests/fixtures/frontier/，不发起任何网络请求。
 * ★ 规则与 schema/frontier-updates.schema.json 必须同步——最后一条用例比对两者必填项，
 *   任何一边加字段而另一边没跟，测试立刻红。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import {
  FRONTIER_DATASET_KEYS,
  FRONTIER_SCHEMA_VERSION,
  SUMMARY_MAX_CHARS,
  belongsToDiscipline,
  computeFreshness,
  isRealDateStr,
  validateFrontierDataset,
  type FrontierUpdate
} from '../../src/lib/frontierUpdates'
import { REPO_ROOT, TESTS_DIR } from '../paths'

const FIXTURE = path.join(TESTS_DIR, 'fixtures', 'frontier', 'edition-2026-12-14.json')
const DISCIPLINES = path.join(REPO_ROOT, 'public', 'disciplines.json')
const SCHEMA = path.join(REPO_ROOT, 'schema', 'frontier-updates.schema.json')

/** 合法专业代码：读真实目录，新增专业时测试自动跟进，不在测试里手抄 9 个 */
const CODES: string[] = (JSON.parse(fs.readFileSync(DISCIPLINES, 'utf-8')).disciplines as { code: string }[]).map(
  (d) => d.code
)

/** 造一条最小合法条目；用 `over` 精准破坏某一项 */
function item(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '2026-12-11-demo',
    disciplineCodes: ['0810'],
    title: '示例标题',
    summary: '示例摘要',
    summaryKind: 'source',
    publishedAt: '2026-12-11',
    sourceName: '示例来源',
    sourceUrl: 'https://example.org/a',
    contentType: 'paper',
    ...over
  }
}

/** 造一份数据集 */
function dataset(items: unknown[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: FRONTIER_SCHEMA_VERSION,
    edition: '2026-12-14',
    generatedAt: '2026-12-14T08:00:00Z',
    items,
    ...over
  }
}

/** 断言"这条错误存在"，返回所有错误文案拼接，便于同时检查提示措辞 */
function errorsOf(input: unknown): string {
  const r = validateFrontierDataset(input, CODES)
  expect(r.ok).toBe(false)
  const errors = r.issues.filter((x) => x.severity === 'error')
  expect(errors.length).toBeGreaterThan(0)
  return errors.map((x) => `${x.path} ${x.message}`).join('\n')
}

describe('夹具与真实目录', () => {
  it('示例批次通过校验，且 3 条覆盖单专业 / 跨学科 / 可选字段缺省', () => {
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'))
    const r = validateFrontierDataset(raw, CODES)
    expect(r.issues).toEqual([])
    expect(r.ok).toBe(true)
    expect((raw.items as unknown[]).length).toBe(3)
  })

  it('专业代码来自真实目录且不含空值', () => {
    expect(CODES.length).toBeGreaterThanOrEqual(9)
    expect(CODES.every((c) => typeof c === 'string' && c.trim() !== '')).toBe(true)
  })
})

describe('disciplineCodes', () => {
  it('空数组 → 失败', () => {
    const msg = errorsOf(dataset([item({ disciplineCodes: [] })]))
    expect(msg).toContain('disciplineCodes')
    expect(msg).toContain('至少含 1 个专业代码')
  })

  it('未知专业代码 → 失败并指明不在目录中', () => {
    const msg = errorsOf(dataset([item({ disciplineCodes: ['9999'] })]))
    expect(msg).toContain('9999')
    expect(msg).toContain('未知专业代码')
  })

  it('同一代码重复出现 → 失败', () => {
    const msg = errorsOf(dataset([item({ disciplineCodes: ['0810', '0810'] })]))
    expect(msg).toContain('重复出现')
  })

  it('一条挂两个专业是合法的，且两个专业视图都命中同一条', () => {
    const duel = item({ id: 'ai-sec', disciplineCodes: ['0812', '0839'], crossDiscipline: true })
    const r = validateFrontierDataset(dataset([duel]), CODES)
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])

    const typed = duel as unknown as FrontierUpdate
    expect(belongsToDiscipline(typed, '0812')).toBe(true)
    expect(belongsToDiscipline(typed, '0839')).toBe(true)
    expect(belongsToDiscipline(typed, '0810')).toBe(false)
  })

  it('挂多专业但未标注 crossDiscipline → 只告警，不阻塞', () => {
    const r = validateFrontierDataset(dataset([item({ disciplineCodes: ['0812', '0839'] })]), CODES)
    expect(r.ok).toBe(true)
    expect(r.errorCount).toBe(0)
    expect(r.warnCount).toBe(1)
    expect(r.issues[0].message).toContain('crossDiscipline')
  })
})

describe('id 唯一性（去重键，不是 (code,title)）', () => {
  it('跨专业复制成两条 → 失败，并指向首现位置', () => {
    const msg = errorsOf(
      dataset([
        item({ id: 'dup-1', disciplineCodes: ['0812'] }),
        item({ id: 'dup-1', disciplineCodes: ['0839'] })
      ])
    )
    expect(msg).toContain('items[1].id')
    expect(msg).toContain('首见于 items[0]')
    expect(msg).toContain('不得复制成多条')
  })

  it('标题相同但 id 不同 → 合法（判重只看 id）', () => {
    const r = validateFrontierDataset(
      dataset([item({ id: 'a' }), item({ id: 'b' })]),
      CODES
    )
    expect(r.ok).toBe(true)
  })
})

describe('摘要与版权边界', () => {
  it(`summary 超过 ${SUMMARY_MAX_CHARS} 字 → 失败`, () => {
    const msg = errorsOf(dataset([item({ summary: '字'.repeat(SUMMARY_MAX_CHARS + 1) })]))
    expect(msg).toContain('summary')
    expect(msg).toContain(String(SUMMARY_MAX_CHARS))
  })

  it(`summary 恰好 ${SUMMARY_MAX_CHARS} 字 → 通过（边界不多不少）`, () => {
    const r = validateFrontierDataset(dataset([item({ summary: '字'.repeat(SUMMARY_MAX_CHARS) })]), CODES)
    expect(r.ok).toBe(true)
  })

  it('出现 content 字段 → 失败，文案指向"不存全文"', () => {
    const msg = errorsOf(dataset([item({ content: '整篇论文正文' })]))
    expect(msg).toContain('content')
    expect(msg).toContain('不存论文/文章全文')
  })

  it('出现 freeText 这类未知字段 → 失败（schema v1 不接受额外字段）', () => {
    const msg = errorsOf(dataset([item({ freeText: 'x' })]))
    expect(msg).toContain('未知字段 freeText')
  })

  it('licenseNote 写空串 → 失败（缺失就该整个字段不写）', () => {
    const msg = errorsOf(dataset([item({ licenseNote: '   ' })]))
    expect(msg).toContain('licenseNote')
  })
})

describe('日期', () => {
  it('2026-02-31 不是真实日期 → 失败（正则与 Date.parse 都会放过它）', () => {
    expect(isRealDateStr('2026-02-31')).toBe(false)
    expect(isRealDateStr('2026-02-28')).toBe(true)
    const msg = errorsOf(dataset([item({ publishedAt: '2026-02-31' })]))
    expect(msg).toContain('真实存在的')
  })

  it('发布日期晚于批次发布日 → 失败（"未来新闻"几乎必然是填错）', () => {
    const msg = errorsOf(dataset([item({ publishedAt: '2026-12-20' })]))
    expect(msg).toContain('晚于批次发布日')
  })

  it('edition 非法 → 失败', () => {
    const msg = errorsOf(dataset([item()], { edition: '2026/12/14' }))
    expect(msg).toContain('edition')
  })

  it('generatedAt 不可解析 → 失败', () => {
    const msg = errorsOf(dataset([item()], { generatedAt: '昨天' }))
    expect(msg).toContain('generatedAt')
  })
})

describe('链接与枚举', () => {
  it('sourceUrl 用 http → 失败（远端数据不接受明文）', () => {
    const msg = errorsOf(dataset([item({ sourceUrl: 'http://example.org/a' })]))
    expect(msg).toContain('https://')
  })

  it('contentType 不在闭集 → 失败', () => {
    const msg = errorsOf(dataset([item({ contentType: 'blog' })]))
    expect(msg).toContain('contentType')
  })

  it('summaryKind 不在闭集 → 失败', () => {
    const msg = errorsOf(dataset([item({ summaryKind: 'copied' })]))
    expect(msg).toContain('summaryKind')
  })
})

describe('结构版本与空批次', () => {
  it('schemaVersion 2 → 失败并明确"不支持的结构版本"', () => {
    const msg = errorsOf(dataset([item()], { schemaVersion: 2 }))
    expect(msg).toContain('不支持的结构版本')
  })

  it('items 为空 → 通过但告警（"这周确实没内容"不该阻塞发布，但必须被看见）', () => {
    const r = validateFrontierDataset(dataset([]), CODES)
    expect(r.ok).toBe(true)
    expect(r.warnCount).toBe(1)
    expect(r.issues[0].message).toContain('空列表')
  })

  it('顶层不是对象 → 单条错误，不抛异常', () => {
    const r = validateFrontierDataset('not-an-object', CODES)
    expect(r.ok).toBe(false)
    expect(r.errorCount).toBe(1)
  })

  it('顶层出现未知字段 → 失败（Codex 复审漏项：schema 封了但 TS 校验器没封）', () => {
    const errs = errorsOf(dataset([item()], { surprise: 1 }))
    expect(errs).toContain('$.surprise')
    expect(errs).toContain('未知顶层字段')
  })

  it('顶层出现 fullText → 失败，且文案指向版权边界（不是笼统的"未知字段"）', () => {
    const errs = errorsOf(dataset([item()], { fullText: '整篇文章' }))
    expect(errs).toContain('$.fullText')
    expect(errs).toContain('禁止字段 fullText')
    expect(errs).toContain('不存全文')
  })
})

describe('computeFreshness（陈旧提示的唯一判定）', () => {
  const now = new Date('2026-12-14T12:00:00Z')

  it('13 天前 → 未陈旧', () => {
    expect(computeFreshness('2026-12-01T00:00:00Z', 14, now).stale).toBe(false)
  })

  it('15 天前 → 陈旧，且给出天数', () => {
    const r = computeFreshness('2026-11-29T00:00:00Z', 14, now)
    expect(r.stale).toBe(true)
    expect(r.days).toBe(15)
  })

  it('从未成功更新（undefined）→ 视为陈旧，不伪装成"最新"', () => {
    expect(computeFreshness(undefined, 14, now)).toEqual({ days: null, stale: true })
  })

  it('时间戳不可解析 → 视为陈旧', () => {
    expect(computeFreshness('not-a-date', 14, now).stale).toBe(true)
  })
})

describe('schema 文件与 TS 校验器同步', () => {
  it('required 覆盖 TS 侧的全部必填项', () => {
    const schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf-8'))
    const required: string[] = schema.$defs.item.required
    for (const key of [
      'id',
      'disciplineCodes',
      'title',
      'summary',
      'summaryKind',
      'publishedAt',
      'sourceName',
      'sourceUrl',
      'contentType'
    ]) {
      expect(required).toContain(key)
    }
    // 可选字段不得进 required，否则会让既有合规数据突然非法
    expect(required).not.toContain('crossDiscipline')
    expect(required).not.toContain('licenseNote')
  })

  it('schemaVersion 常量为 1，且 schema 里的 const 与之一致', () => {
    const schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf-8'))
    expect(FRONTIER_SCHEMA_VERSION).toBe(1)
    expect(schema.properties.schemaVersion.const).toBe(FRONTIER_SCHEMA_VERSION)
  })

  it('条目 additionalProperties 为 false（否则"不存全文"只是口头约定）', () => {
    const schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf-8'))
    expect(schema.$defs.item.additionalProperties).toBe(false)
    expect(schema.properties.items.items.$ref).toBe('#/$defs/item')
  })

  it('**顶层** additionalProperties 为 false，且 TS 白名单与 schema properties 一一对应', () => {
    // Codex 复审漏项：schema 顶层 false，但 TS 校验器原本没拒绝未知顶层字段，
    // 于是 `fullText` 塞进数据集仍能通过 CLI。此用例把两边钉死同步。
    const schema = JSON.parse(fs.readFileSync(SCHEMA, 'utf-8'))
    expect(schema.additionalProperties).toBe(false)
    expect([...FRONTIER_DATASET_KEYS].sort()).toEqual(Object.keys(schema.properties).sort())
  })
})

describe('CI 门禁接线（Codex 复审 R5）', () => {
  const CI = path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml')
  const PKG = path.join(REPO_ROOT, 'package.json')
  const DATA_DIR = path.join(REPO_ROOT, 'src', 'data', 'frontier-updates')

  it('ci.yml 无参数执行 verify:frontier，且排在 Build 之前', () => {
    const ci = fs.readFileSync(CI, 'utf-8')
    // 必须精确匹配「无参数」：带 <file> 会变成只校验夹具，真实批次反而漏检
    expect(ci).toContain('run: npm run verify:frontier\n')
    expect(ci.indexOf('run: npm run verify:frontier')).toBeLessThan(ci.indexOf('run: npm run build'))
  })

  it('npm script 指向校验器，且默认校验的是仓库真实数据目录', () => {
    const pkg = JSON.parse(fs.readFileSync(PKG, 'utf-8'))
    expect(pkg.scripts['verify:frontier']).toContain('validate-frontier-updates.mjs')
    expect(fs.existsSync(DATA_DIR)).toBe(true)
    const batches = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'))
    expect(batches.length).toBeGreaterThan(0)
  })
})
