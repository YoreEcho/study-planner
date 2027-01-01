/**
 * 字段核验面板的真实 SSR 渲染断言（Vitest 跑在 node，无需浏览器）。
 * 纯函数/存储层的失效语义在 tests/data/university-field-evidence.test.ts；
 * 这里守住用户能看到的三态摘要、逐校 13 字段及证据详情。
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { University } from '../../src/types'
import UniversityFieldStatusPanel from '../../src/components/v3/UniversityFieldStatusPanel'

function fake(
  over: Partial<University> & { id: string; name: string },
): University {
  return {
    enName: `${over.id} university`,
    motto: '求真',
    mottoEn: 'Seek truth',
    location: '上海',
    inRotation: true,
    disciplineLevel: 'A+',
    qsRank: 20,
    qsRankBand: '20-30',
    brand: { primary: '#111111', secondary: '#222222', tint: null, deep: null },
    colorSource: '学校视觉识别手册',
    colorCalibrated: false,
    intro: '一所用于测试的大学',
    strengths: ['数学', '物理'],
    links: [{ label: '官网', url: 'https://alpha.example' }],
    ruanke: { rank: 5, percentile: '12.5%', year: 2025 },
    ...over,
  }
}

/** React 18 SSR 会在相邻文本节点间插入注释分隔符；仅去注释，不改可见文本。 */
function visibleText(html: string): string {
  return html.replace(/<!--.*?-->/g, '')
}

const alpha = fake({
  id: 'alpha',
  name: '甲大学',
  motto: '求真',
  mottoEn: 'Seek truth',
  fieldStatus: {
    motto: {
      state: 'verified',
      sourceUrl: 'https://source.example/motto',
      checkedAt: '2026-12-01',
      note: '官网校训页',
    },
  },
})

const beta = fake({
  id: 'beta',
  name: '乙大学',
  motto: '明德',
  mottoEn: 'Illuminate virtue',
  fieldStatus: {
    mottoEn: {
      state: 'verified',
      sourceUrl: 'https://beta.example/about',
      checkedAt: '2026-12-02',
    },
  },
})

describe('UniversityFieldStatusPanel', () => {
  it('默认收起：摘要常驻，三态同时可用文字辨认，明细不占位', () => {
    const html = renderToStaticMarkup(
      React.createElement(UniversityFieldStatusPanel, { universities: [alpha, beta] }),
    )
    const text = visibleText(html)

    expect(text).toContain('字段核验')
    expect(text).toContain('已核实 2')
    expect(text).toContain('官方未公布/不适用 0')
    expect(text).toContain('未核实 24')
    expect(text).toContain('2 所 × 13 项 = 26 项')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-controls="uni-field-status-details"')
    expect(html).not.toContain('id="uni-field-status-details"')
    expect(text).not.toContain('每所院校 13 个受核验字段')
    expect(html).not.toContain('aria-pressed=')
  })

  it('展开后逐校渲染 13 个字段按钮，选中字段显示来源/日期/备注且只选中一个', () => {
    const html = renderToStaticMarkup(
      React.createElement(UniversityFieldStatusPanel, {
        universities: [alpha, beta],
        defaultOpen: true,
        initialSelected: { uniId: 'alpha', field: 'motto' },
      }),
    )
    const text = visibleText(html)

    expect(text).toContain('甲大学')
    expect(text).toContain('乙大学')
    expect(text).toContain('每所院校 13 个受核验字段；点任一字段查看来源、核查日期与备注。')
    expect(html.match(/aria-pressed="(?:true|false)"/g)).toHaveLength(26)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(text).toContain('官方现行校训 · 已核实')
    expect(text).toContain('官方英文校训 · 已核实')
    expect(text).toContain('核查日期 2026-12-01')
    expect(text).toContain('备注：官网校训页')
    expect(html).toContain('href="https://source.example/motto"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noreferrer"')
    expect(html).toContain('role="region"')
    expect(html).toContain('aria-label="甲大学 字段核验详情"')
    expect(html).not.toContain('href="https://beta.example/about"')
  })

  it('非法声明降为未核实，摘要与详情都明示异常而不是伪装成已核实', () => {
    const broken = fake({
      id: 'broken',
      name: '异常大学',
      motto: '求真',
      fieldStatus: {
        // 缺少来源与日期：不能作为已核实证据展示。
        motto: { state: 'verified' },
      },
    })
    const closed = visibleText(
      renderToStaticMarkup(
        React.createElement(UniversityFieldStatusPanel, { universities: [broken] }),
      ),
    )
    expect(closed).toContain('已核实 0')
    expect(closed).toContain('未核实 13')
    expect(closed).toMatch(/声明异常\s+2\s+处/)

    const opened = visibleText(
      renderToStaticMarkup(
        React.createElement(UniversityFieldStatusPanel, {
          universities: [broken],
          defaultOpen: true,
          initialSelected: { uniId: 'broken', field: 'motto' },
        }),
      ),
    )
    expect(opened).toContain('官方现行校训 · 未核实')
    expect(opened).toContain('声明异常：')
    expect(opened).toContain('但缺少 sourceUrl')
    expect(opened).toContain('但缺少 checkedAt')
    expect(opened).not.toContain('来源 https://')
  })
})
