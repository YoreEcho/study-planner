import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  disciplineLabel,
  enabledDisciplines,
  findDiscipline,
  grasNotice,
  isDisciplineDataReady,
  normalizeDiscipline,
  normalizeDisciplineCatalog,
  searchDisciplines
} from '../../src/lib/discipline'
import { PUBLIC_DIR } from '../helpers/discipline-expectations'

const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'disciplines.json'), 'utf-8'))
const catalog = normalizeDisciplineCatalog(raw)
const enabled = enabledDisciplines(catalog)

describe('V5.2 discipline catalog and search', () => {
  it('收录 56 个理工一级学科，旧 9 专业仍全部启用并保留证据口径', () => {
    expect(enabled).toHaveLength(56)
    expect(enabled.map((d) => d.code)).toContain('0701')
    expect(enabled.map((d) => d.code)).toContain('0839')
    expect(enabled.map((d) => d.code)).toContain('1406')
    expect(enabled.map((d) => d.code)).not.toContain('0834')
    expect(new Set(enabled.map((d) => d.code)).size).toBe(56)
    expect(findDiscipline(catalog, '0810')?.isDefault).toBe(true)
    expect(isDisciplineDataReady(findDiscipline(catalog, '0810'))).toBe(true)
    expect(isDisciplineDataReady(findDiscipline(catalog, '0701'))).toBe(false)
    expect(normalizeDiscipline({ ...raw.disciplines[0] })?.ruankeSource).toBe('bcsr')
  })

  it('显示标签统一为 (代码)常用专业名', () => {
    expect(disciplineLabel(findDiscipline(catalog, '0810'))).toBe('(0810)通信工程')
    expect(disciplineLabel(findDiscipline(catalog, '0701'))).toBe('(0701)数学')
    expect(disciplineLabel(findDiscipline(catalog, '1401'))).toBe('(1401)集成电路科学与工程')
  })

  it('按代码精确/前缀检索，并高亮命中片段', () => {
    const r = searchDisciplines(catalog, '0810')
    expect(r[0]?.discipline.code).toBe('0810')
    expect(r[0]?.labelSegments.filter((s) => s.match).map((s) => s.text).join('')).toBe('0810')
    expect(searchDisciplines(catalog, '081')[0]?.discipline.code).toBe('0810')
  })

  it('按专业名与一级学科名检索，支持空格分词和子序列模糊匹配', () => {
    expect(searchDisciplines(catalog, '通信工程')[0]?.discipline.code).toBe('0810')
    expect(searchDisciplines(catalog, '通信 工程')[0]?.discipline.code).toBe('0810')
    expect(searchDisciplines(catalog, '计科')[0]?.discipline.code).toBe('0812')
    const xintong = searchDisciplines(catalog, '信通')[0]
    expect(xintong?.discipline.code).toBe('0810')
    expect(xintong?.secondarySegments.filter((s) => s.match).length).toBeGreaterThan(0)
    expect(searchDisciplines(catalog, '不存在的专业')).toEqual([])
  })

  it('无查询返回全部启用专业；新专业不显示已核实缺项的 GRAS 说明', () => {
    expect(searchDisciplines(catalog, '')).toHaveLength(56)
    expect(grasNotice(findDiscipline(catalog, '0839'), catalog)).toContain('不在世界一流学科排名的 57 个学科之列')
    expect(grasNotice(findDiscipline(catalog, '0701'), catalog)).toBeNull()
  })

  it('长列表与同分命中均按专业代码升序，不再把旧 9 项排在最前', () => {
    const allCodes = searchDisciplines(catalog, '').map((r) => r.discipline.code)
    expect(allCodes).toEqual([...allCodes].sort((a, b) => a.localeCompare(b, 'en')))
    expect(allCodes[0]).toBe('0701')
    expect(allCodes.indexOf('0839')).toBeLessThan(allCodes.indexOf('1401'))
    expect(allCodes.slice(-3)).toEqual(['1404', '1405', '1406'])

    // '081' 对 0810–0819 同为前缀命中；同分时必须按代码而非旧写入顺序排列。
    // 0801/0821/0831 只是低分模糊命中，排在所有前缀命中之后。
    const prefixCodes = searchDisciplines(catalog, '081').map((r) => r.discipline.code)
    expect(prefixCodes.slice(0, 10)).toEqual([
      '0810',
      '0811',
      '0812',
      '0813',
      '0814',
      '0815',
      '0816',
      '0817',
      '0818',
      '0819'
    ])
  })
})
