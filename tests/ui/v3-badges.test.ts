/**
 * V3 §T02：徽章规则（§2.5）—— 顺序 ①学科评估 ②软科 ③QS(≤300)
 * 三态 QS：精确名次 number / 区间字符串 qsRankBand / 两者皆 null
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { University, UniversityLibrary } from '../../src/types'
import { buildBadges } from '../../electron/universityService'

const here = path.dirname(fileURLToPath(import.meta.url))
const raw = fs.readFileSync(path.resolve(here, '../../public/universities.json'), 'utf-8')
const lib = JSON.parse(raw) as UniversityLibrary

const byId = (id: string): University => {
  const u = lib.universities.find((x) => x.id === id)
  if (!u) throw new Error(`fixture 缺少院校 ${id}`)
  return u
}

describe('v3-badges 种子数据基准（rev.4）', () => {
  it('20 所 / 轮播池 18 所 / 阈值 300 / 中国科学院大学为 A', () => {
    expect(lib.universities).toHaveLength(20)
    expect(lib.universities.filter((u) => u.inRotation)).toHaveLength(18)
    expect(lib.rotation?.poolSize).toBe(18)
    expect(lib.displayRules?.qsBadgeThreshold).toBe(300)
    expect(byId('ucas').disciplineLevel).toBe('A')
  })

  // rev.4（2026-09-30）：按「信息与通信工程」第四轮评估 A- 及以上补齐配色，
  // 并顺带补齐北大/天大/南邮 3 所 B+，共 16 所有主色；仅 ustc/hust/whu/sysu 仍为 null。
  it('16 所院校有主色（brand.primary 非空），4 所待补', () => {
    const withBrand = lib.universities.filter((u) => typeof u.brand?.primary === 'string')
    expect(withBrand).toHaveLength(16)
    expect(withBrand.map((u) => u.id).sort()).toEqual(
      [
        'beihang', 'bit', 'bjtu', 'bupt', 'hit', 'njupt', 'nudt', 'pku',
        'seu', 'sjtu', 'tju', 'tsinghua', 'ucas', 'uestc', 'xidian', 'zju'
      ].sort()
    )
    const withoutBrand = lib.universities.filter((u) => typeof u.brand?.primary !== 'string')
    expect(withoutBrand.map((u) => u.id).sort()).toEqual(['hust', 'sysu', 'ustc', 'whu'])
  })

  it('A- 及以上 13 所全部有主色，且每所都标注了 colorSource', () => {
    const targets = ['tsinghua', 'bupt', 'sjtu', 'uestc', 'xidian', 'nudt', 'ucas', 'bjtu', 'seu', 'bit', 'hit', 'beihang', 'zju']
    for (const id of targets) {
      const u = byId(id)
      expect(typeof u.brand?.primary, `${id} 应有主色`).toBe('string')
      expect(typeof u.colorSource, `${id} 应有来源说明`).toBe('string')
      expect((u.colorSource ?? '').length).toBeGreaterThan(0)
    }
  })

  it('四种品牌色齐备且均为合法 hex；仅西电为官方双标准色（辅色非派生）', () => {
    const HEX = /^#[0-9a-fA-F]{6}$/
    for (const u of lib.universities) {
      if (typeof u.brand?.primary !== 'string') continue
      for (const key of ['primary', 'secondary', 'tint', 'deep'] as const) {
        expect(HEX.test(u.brand[key] ?? ''), `${u.id}.${key}=${u.brand[key]}`).toBe(true)
      }
    }
    // 西电：章程第 109 条明写「西电红、西电蓝两种」，是唯一官方双标准色
    expect(byId('xidian').brand).toMatchObject({ primary: '#AF2125', secondary: '#004182' })
  })
})

describe('v3-badges 单个院校案例', () => {
  it('清华大学：三徽章齐全（学科评估 A / 软科第 6 · 前7% / QS #14）', () => {
    const badges = buildBadges(byId('tsinghua'), lib.displayRules)
    expect(badges.map((b) => b.text)).toEqual(['学科评估 A', '软科第 6 · 前7%', 'QS #14'])
    expect(badges.map((b) => b.tone)).toEqual(['ghost', 'solid', 'tint'])
  })

  it('北京邮电大学：无 QS 徽章（qsRankBand = 1001-1200）', () => {
    const uni = byId('bupt')
    expect(uni.qsRank).toBeNull()
    expect(uni.qsRankBand).toBe('1001-1200')
    const badges = buildBadges(uni, lib.displayRules)
    expect(badges.map((b) => b.text)).toEqual(['学科评估 A+', '软科第 3 · 前3%'])
    expect(badges.some((b) => b.kind === 'qs')).toBe(false)
  })

  it('中国科学院大学：只有「学科评估 A」（notRanked → 无软科；qsRank 360 > 300 → 无 QS）', () => {
    const uni = byId('ucas')
    expect(uni.ruanke?.notRanked).toBe(true)
    expect(uni.qsRank).toBe(360)
    const badges = buildBadges(uni, lib.displayRules)
    expect(badges).toHaveLength(1)
    expect(badges[0]).toEqual({ kind: 'discipline', text: '学科评估 A', tone: 'ghost' })
  })

  it('天津大学：软科带 * 号并附推算提示（percentileInferred）', () => {
    const badges = buildBadges(byId('tju'), lib.displayRules)
    const ruanke = badges.find((b) => b.kind === 'ruanke')
    expect(ruanke?.text).toBe('软科第 41 · 前30% *')
    expect(ruanke?.title).toBe('百分位段为推算值待复核')
  })

  it('东南大学 / 华中科大 / 北航 / 电子科大：名次 > 300 不产 QS 徽章', () => {
    for (const id of ['seu', 'hust', 'beihang', 'uestc']) {
      const badges = buildBadges(byId(id), lib.displayRules)
      expect(badges.some((b) => b.kind === 'qs')).toBe(false)
    }
  })

  it('国防科技大学 / 南京邮电大学：QS 两者皆 null（不参与 / 未上榜）→ 无 QS 徽章', () => {
    for (const id of ['nudt', 'njupt']) {
      const uni = byId(id)
      expect(uni.qsRank).toBeNull()
      expect(uni.qsRankBand).toBeNull()
      expect(buildBadges(uni, lib.displayRules).some((b) => b.kind === 'qs')).toBe(false)
    }
  })
})

describe('v3-badges 全库规则一致性', () => {
  it('恰好 10 所产出 QS 徽章（qsRank 为数字且 <= 300）', () => {
    const withQs = lib.universities.filter((u) => buildBadges(u, lib.displayRules).some((b) => b.kind === 'qs'))
    expect(withQs).toHaveLength(10)
    expect(withQs.map((u) => u.id).sort()).toEqual(
      ['bit', 'hit', 'pku', 'sjtu', 'sysu', 'tju', 'tsinghua', 'ustc', 'whu', 'zju'].sort()
    )
  })

  it('徽章顺序恒为 学科评估 → 软科 → QS，且绝不出现 undefined / null 文案', () => {
    const order = ['discipline', 'ruanke', 'qs']
    for (const u of lib.universities) {
      const badges = buildBadges(u, lib.displayRules)
      const kinds = badges.map((b) => b.kind)
      expect(kinds).toEqual([...kinds].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
      for (const b of badges) {
        expect(typeof b.text).toBe('string')
        expect(b.text.length).toBeGreaterThan(0)
        expect(b.text).not.toContain('undefined')
        expect(b.text).not.toContain('null')
        expect(['ghost', 'solid', 'tint', 'gray']).toContain(b.tone)
      }
    }
  })

  it('disciplineLevel 为 null 的院校不产学科评估徽章（全库当前均有评级，构造用例验证）', () => {
    const uni: University = { ...byId('tsinghua'), disciplineLevel: null }
    const badges = buildBadges(uni, lib.displayRules)
    expect(badges.some((b) => b.kind === 'discipline')).toBe(false)
    expect(badges).toHaveLength(2)
  })

  it('ruanke 为 null / rank 为 null 时不产软科徽章', () => {
    expect(buildBadges({ ...byId('tsinghua'), ruanke: null }, lib.displayRules).some((b) => b.kind === 'ruanke')).toBe(false)
    const noRank: University = { ...byId('tsinghua'), ruanke: { rank: null, percentile: null, year: 2025 } }
    expect(buildBadges(noRank, lib.displayRules).some((b) => b.kind === 'ruanke')).toBe(false)
  })

  it('displayRules 缺失时用 300 兜底阈值', () => {
    const badges = buildBadges(byId('tsinghua'), undefined)
    expect(badges.some((b) => b.kind === 'qs')).toBe(true)
    expect(buildBadges(byId('hust'), undefined).some((b) => b.kind === 'qs')).toBe(false)
  })

  it('percentile 缺失时软科文案退化为「软科第 N」', () => {
    const uni: University = { ...byId('tsinghua'), ruanke: { rank: 6, percentile: null, year: 2025 } }
    expect(buildBadges(uni, lib.displayRules).find((b) => b.kind === 'ruanke')?.text).toBe('软科第 6')
  })
})
