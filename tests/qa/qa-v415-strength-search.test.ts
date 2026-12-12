/**
 * V4.15 · 优势学科词条「点击跳搜索引擎检索」验收护栏
 *
 * 背景：`strengths` 的 343 个词条是各校**自述研究特色**，客观上配不到可核查的官方链接
 * （三榜只评一级学科，不存在方向级官方页面；数据也没存出处 URL）。
 * 完整核查见 `docs/优势学科可点击跳转-核查清单.html`。
 * ⇒ 用户拍板走「方案 B」：点击 → 搜索引擎检索「校名 + 词条」。
 *
 * 本护栏守三件事：
 *   ① URL 构造正确（编码、默认引擎、脏数据兜底）
 *   ② hero 把词条渲染成可点按钮，且 **title 必须写明「非官方」**（不得让人误以为是官网）
 *   ③ 不新增 IPC 通道（复用现成 uniOpenLink），不动 .chip 基础样式
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { buildStrengthSearchUrl, DEFAULT_STRENGTH_SEARCH_ENGINE } from '../../src/lib/strengthSearch'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

/** 剥注释：避免把「解释为什么不能写死」的注释本身当成违规 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

describe('URL 构造', () => {
  it('默认走 cn.bing.com，且 query 中文已被编码（不得出现裸中文）', () => {
    const url = buildStrengthSearchUrl('北京交通大学', '轨道交通专用通信与列控')
    expect(url.startsWith('https://cn.bing.com/search?q=')).toBe(true)
    expect(DEFAULT_STRENGTH_SEARCH_ENGINE).toBe('bing-cn')
    // 编码后不应残留任何中文字符
    expect(url.slice(url.indexOf('=') + 1)).not.toMatch(/[一-龥]/)
    expect(decodeURIComponent(url.split('=')[1])).toBe('北京交通大学 轨道交通专用通信与列控')
  })

  it('特殊字符（括号 / 斜杠 / 空格 / & ? #）全部被 encodeURIComponent 吃掉', () => {
    // 「移动通信（4G/5G/6G）」「3S 集成与气象应用」这类词条是真实存在的
    const url = buildStrengthSearchUrl('电子科技大学', '移动通信（4G/5G/6G）')
    const raw = url.slice(url.indexOf('=') + 1)
    expect(raw).not.toMatch(/[()/ ]/)
    expect(raw).toBe(encodeURIComponent('电子科技大学 移动通信（4G/5G/6G）'))

    const u2 = buildStrengthSearchUrl('A&大学', 'C# / D?E')
    expect(u2.slice(u2.indexOf('=') + 1)).toBe(encodeURIComponent('A&大学 C# / D?E'))
  })

  it('词条为空 → 返回空串（脏数据不得拼出「只搜校名」的畸形链接）', () => {
    expect(buildStrengthSearchUrl('北京交通大学', '')).toBe('')
    expect(buildStrengthSearchUrl('北京交通大学', '   ')).toBe('')
  })

  it('可指定 baidu 引擎；未知引擎回落到默认（不得拼出 undefined）', () => {
    expect(buildStrengthSearchUrl('清华大学', '人工智能', 'baidu')).toMatch(/^https:\/\/www\.baidu\.com\/s\?wd=/)
    const bad = buildStrengthSearchUrl('清华大学', '人工智能', 'nope' as never)
    expect(bad).not.toMatch(/undefined/)
    expect(bad.startsWith('https://cn.bing.com/search?q=')).toBe(true)
  })
})

describe('hero 渲染：词条必须是可点按钮', () => {
  it('strengths 渲染成 <button class="chip strength-chip"> 并 onClick uniOpenLink', () => {
    const code = stripComments(read('src/components/v3/UniversityHeroCard.tsx'))
    expect(code).toMatch(/className="chip strength-chip"/)
    expect(code).toMatch(/onClick=\{\(\) => void uniOpenLink\(searchUrl\)\}/)
    expect(code).toMatch(/buildStrengthSearchUrl\(uni\.name, s\)/)
    // 旧的纯文本 span 必须已经不存在
    expect(code).not.toMatch(/<span key=\{i\} className="chip">/)
  })

  it('★ 底线：title 必须写明「非官方」，不得让用户误以为打开的是院校官网', () => {
    const code = stripComments(read('src/components/v3/UniversityHeroCard.tsx'))
    expect(code).toMatch(/非官方/)
    expect(code).toMatch(/搜索引擎/)
  })
})

describe('硬约束未被踩', () => {
  it('未新增 IPC 通道（复用现成 uniOpenLink；preload 里不得出现 strength 类通道）', () => {
    const hero = stripComments(read('src/components/v3/UniversityHeroCard.tsx'))
    expect(hero).not.toMatch(/'strength:search'|"strength:search"/)
    const pre = stripComments(read('electron/preload.ts'))
    expect(pre).not.toMatch(/'strength:search'|"strength:search"|'uni:search'|"uni:search"/)
    // 冻结契约仍在（C2）
    expect(pre).toMatch(/INVOKE_CHANNELS/)
    expect(pre).toMatch(/EVENT_CHANNELS/)
  })

  it('CSS 新增 .strength-chip 交互态，且不得写裸 px 字号（字号一律走 --fs-* 令牌）', () => {
    const css = read('src/theme/v3.css')
    const block = css.match(/button\.strength-chip \{[\s\S]*?\n\}\n[\s\S]*?focus-visible \{[\s\S]*?\n\}/)
    expect(block, '应存在 button.strength-chip 交互态样式').not.toBeNull()
    expect(block![0]).toMatch(/cursor: pointer/)
    expect(block![0]).toMatch(/:focus-visible/)
    expect(block![0]).not.toMatch(/font-size:/)
  })

  it('.chip 基础样式未被改动（它在 .skin-demo 里也用，改了会连带影响设置页预览）', () => {
    const css = read('src/theme/v3.css')
    const base = css.match(/^\.chip \{[\s\S]*?\n\}/m)
    expect(base).not.toBeNull()
    expect(base![0]).toMatch(/font-size: var\(--fs-micro\)/)
    expect(base![0]).toMatch(/color: #fff/)
  })
})
