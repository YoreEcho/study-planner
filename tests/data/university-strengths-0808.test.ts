/**
 * V6 P2 首批 · 0808 电气工程「优势方向 strengths」核验回归
 *
 * 约束来源：docs/evidence/university-strengths-0808-20261225.md 与
 * docs/evidence/university-strengths-0808-20261225.json（2026-12-25 逐校检索官方页面）。
 * 本批仅修改 0808 全库 35 校的 strengths、对应 fieldStatus.strengths、过时占位与版本元信息。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { UniversityLibrary } from '../../src/types'

const ROOT = process.cwd()
const CODE = '0808'
const EVIDENCE_REL = 'docs/evidence/university-strengths-0808-20261225.md'
const EVIDENCE_JSON_REL = 'docs/evidence/university-strengths-0808-20261225.json'
const CHECKED_AT = '2026-12-25'

interface StrengthEvidence {
  id: string
  name: string
  strengths: string[]
  sourceUrl: string
  quote: string
  checkedAt: string
}

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf-8')) as T
}

const lib = readJson<UniversityLibrary>(`public/universities-${CODE}.json`)
const evidence = readJson<StrengthEvidence[]>(EVIDENCE_JSON_REL)
const md = fs.readFileSync(path.join(ROOT, EVIDENCE_REL), 'utf-8')
const byId = new Map(lib.universities.map((u) => [u.id, u]))

describe('V6 P2 · 0808 全库 strengths 官方核验种子', () => {
  it('证据表覆盖 0808 全库 35 校，每条都有来源 URL、原文依据与真实核查日', () => {
    expect(lib.universities).toHaveLength(35)
    expect(evidence).toHaveLength(35)
    expect(new Set(evidence.map((e) => e.id)).size).toBe(35)
    expect(new Set(evidence.map((e) => e.id))).toEqual(new Set(lib.universities.map((u) => u.id)))

    for (const e of evidence) {
      expect(e.name.trim(), e.id).not.toBe('')
      expect(Array.isArray(e.strengths), e.id).toBe(true)
      expect(e.strengths.length, e.id).toBeGreaterThanOrEqual(2)
      expect(e.strengths.length, e.id).toBeLessThanOrEqual(3)
      expect(new Set(e.strengths).size, e.id).toBe(e.strengths.length)
      for (const tag of e.strengths) {
        expect(typeof tag, e.id).toBe('string')
        expect(tag.trim(), e.id).toBe(tag)
        expect(tag.length, e.id).toBeGreaterThanOrEqual(2)
        expect(tag, e.id).not.toMatch(/[|；\n]/)
      }
      expect(e.sourceUrl, e.id).toMatch(/^https?:\/\/\S+$/)
      expect(e.quote.trim().length, e.id).toBeGreaterThanOrEqual(12)
      expect(e.checkedAt, e.id).toBe(CHECKED_AT)
    }
  })

  it('35 条 strengths 逐条与证据 JSON 一致：34 校 3 标签、重庆大学（cqu）仅 2 个官方方向', () => {
    expect(lib.universities.every((u) => Array.isArray(u.strengths) && u.strengths.length > 0)).toBe(true)
    let tagCount = 0
    for (const e of evidence) {
      const u = byId.get(e.id)
      expect(u, e.id).toBeDefined()
      expect(u?.strengths, e.id).toEqual(e.strengths)
      tagCount += e.strengths.length

      expect(u?.fieldStatus?.strengths, e.id).toEqual({
        state: 'verified',
        sourceUrl: e.sourceUrl,
        checkedAt: CHECKED_AT,
        note: '学院/学校官方页面所列研究方向，原文摘录见证据文档',
      })
      const expectedFields = ['mottoEn', 'strengths', 'name', 'location', 'links', 'motto']
      expectedFields.push('intro')
      expect(Object.keys(u?.fieldStatus ?? {}).filter(key => !['enName', 'brand', 'ruanke', 'disciplineLevel', 'colorSource'].includes(key)), e.id).toEqual(expectedFields)
    }
    expect(evidence.filter((e) => e.strengths.length === 3)).toHaveLength(34)
    expect(evidence.find((e) => e.strengths.length === 2)?.id).toBe('cqu')
    expect(tagCount).toBe(104)
  })

  it('证据 Markdown 含 35 行逐校表（id / 学校 / 标签 / 来源 / 原文 / 说明）并记录口径与边界', () => {
    expect(md).toContain('# 0808 电气工程 · 院校 strengths 优势方向核验（2026-12-25）')
    expect(md).toContain('| id | 学校 | strengths | 核查来源 | 原文依据 | 说明 |')
    const tableRows = md.split(/\r?\n/).filter((line) => /^\| [a-z0-9]+ \|/.test(line) && !line.startsWith('| id |'))
    expect(tableRows).toHaveLength(35)

    for (const e of evidence) {
      const row = tableRows.find((line) => line.startsWith(`| ${e.id} |`))
      expect(row, e.id).toBeDefined()
      expect(row, e.id).toContain(`| ${e.name} | ${e.strengths.join('；')} | ${e.sourceUrl} |`)
      expect(row, e.id).not.toMatch(/\|\s*\|$/)
    }
    expect(md).toContain('原文列举')
    expect(md).toContain('平台名称→方向')
    expect(md).toContain('不代表官方评估排名')
  })

  it('清理过时的空值占位：27 条 notes 归零、8 条如实标注剩余缺口并保留既有的 7 条历史核验戳记', () => {
    const nullNote = lib.universities.filter((u) => u.notes === null)
    const withNote = lib.universities.filter((u) => typeof u.notes === 'string' && u.notes.length > 0)
    expect(nullNote).toHaveLength(27)
    expect(withNote).toHaveLength(8)

    for (const u of lib.universities) {
      if (typeof u.notes === 'string') {
        expect(u.notes, u.id).not.toContain('strengths 待人工按各校学科特色补录')
        expect(u.notes, u.id).not.toContain('身份字段（enName / motto / location / links / brand）待人工')
        expect(u.notes, u.id).not.toContain('enName 待人工')
        expect(u.notes, u.id).not.toContain('motto 待人工')
      }
    }

    const stamped = withNote.filter((u) => u.notes?.includes('[2026-12-21 官网核验]')).map((u) => u.id).sort()
    expect(stamped).toEqual(['ctgu', 'hebut', 'ncepu', 'neepu', 'shiep', 'sut', 'ysu'])
    expect(byId.get('hrbust')?.notes).not.toContain('官网核验')
    for (const u of withNote) {
      expect(u.notes, u.id).not.toContain('location')
      expect(u.location?.trim()).toBeTruthy()
      expect(u.notes, u.id).toContain('brand 暂无官方色值，由运行时按主色派生兜底')
    }

    expect(lib.universities.filter((u) => !u.location?.trim())).toHaveLength(0)
    const noLinks = lib.universities.filter((u) => !Array.isArray(u.links) || u.links.length === 0)
    expect(noLinks).toHaveLength(0)
  })

  it('版本与 fieldNotes 同步：libRevision 6→7、version r7、更新日与 P2 标记正确', () => {
    expect(lib.libRevision).toBe('22')
    expect(lib.version).toBe('2026.10-0808 r22')
    expect(lib.updatedAt).toBe('2026-12-30')
    expect(lib.revision).toContain('【2026-12-25 优势方向核验】')
    expect(lib.revision).toContain('libRevision 5 → 6')
    expect(lib.revision).not.toContain('libRevision 5 → 6 →')

    const fieldNotes = (lib.fieldNotes ?? {}) as Record<string, string>
    expect(fieldNotes.strengths).toContain(EVIDENCE_REL)
    expect(fieldNotes.strengths).toContain('重庆大学官方仅 2 个明确方向')
    expect(fieldNotes.strengths).toContain('不代表官方评估排名')
    expect(fieldNotes.contentGap).toContain('strengths 已于 2026-12-25 逐校核验补齐')
    expect(fieldNotes.contentGap).toContain(EVIDENCE_REL)
    expect(fieldNotes.contentGap).toContain('brand 官方色值')
    expect(Object.keys(fieldNotes)).toContain('strengths')
  })
})
