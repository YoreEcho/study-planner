/**
 * V4.14 P1 · 需求 R1「点击进入查看」验收护栏 —— **2026-10-06 用户两轮拍板后的最终口径**
 *
 * ⚠️ 口径变更史（护栏跟着口径走，勿改错方向）：
 *   当晚第一版做成了「方向卡 / 院校名点击 → 弹应用内详情层」，用户立即否决两处：
 *     ① 方向卡点击 = **直接 uniOpenLink 跳浏览器**（权威来源页），不弹层；
 *        `FieldDirectionDetailDialog` 已删除 —— 本文件断言它**不得再出现**。
 *     ② hero 院校名 = **纯文本**，不弹详情（hero 已展示简介/优势学科/官方入口，再弹是重复）。
 *   第二轮指示又把唯一剩下的入口也删了：
 *     ③ 设置页院校库表格行院校名 = **纯文本**，不开弹层
 *        ⇒ `UniversityDetailDialog` 至此**无任何入口**，组件本身随之删除，
 *          连带 `.uls-uni-name` 与整套 `.ud-*` 样式一并清掉（不留死代码、不留孤儿 CSS）。
 *
 * 复盘（写给未来的自己）：用户要的是**最短路径**。「可点击查看」≠「弹应用内详情」；
 * 权威来源页直接跳浏览器比在应用里再糊一层只读弹层更有价值，交互密度宁少勿多。
 *
 * 另守住「不编造」底线：FieldDirection 仍恒 6 字段，不扩推断性字段。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { describe, it, expect } from 'vitest'

import { REPO_ROOT } from '../paths'
const ROOT = REPO_ROOT
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8')

/** 剥注释：块注释 + 行注释。护栏扫源码时先剥，避免把「解释为什么不能写死」的注释本身当成违规 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** 递归收集 src 下所有 .ts / .tsx（不含 .d.ts 声明文件之外的一切都可以扫） */
function collectSrc(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, name.name)
    if (name.isDirectory()) collectSrc(full, acc)
    else if (/\.(ts|tsx)$/.test(name.name)) acc.push(full)
  }
  return acc
}

describe('口径① · 方向卡点击 = 直接跳浏览器（不弹层）', () => {
  it('FieldDirectionCard 点击调用 uniOpenLink(f.url)', () => {
    const code = stripComments(read('src/components/v3/FieldDirectionCard.tsx'))
    expect(code).toMatch(/onClick=\{\(\)\s*=>\s*void uniOpenLink\(f\.url\)\}/)
  })

  it('FieldDirectionDetailDialog 不得再出现（已随口径删除）', () => {
    expect(existsSync(resolve(ROOT, 'src/components/v3/FieldDirectionDetailDialog.tsx'))).toBe(false)
    // 引用处也不得残留
    for (const rel of ['src/App.tsx', 'src/components/v3/FieldDirectionCard.tsx']) {
      const code = stripComments(read(rel))
      expect(code, `${rel} 不得 import 已删除的弹层`).not.toMatch(/FieldDirectionDetailDialog/)
    }
  })

  it('方向卡不再有 onOpenDetail prop（防止未来又包一层弹层）', () => {
    const code = stripComments(read('src/components/v3/FieldDirectionCard.tsx'))
    expect(code).not.toMatch(/onOpenDetail/)
  })
})

describe('口径② · hero 院校名 = 纯文本（不弹详情）', () => {
  it('UniversityHeroCard 不再有 onOpenDetail / uni-name-btn', () => {
    const code = stripComments(read('src/components/v3/UniversityHeroCard.tsx'))
    expect(code).not.toMatch(/onOpenDetail/)
    expect(code).not.toMatch(/uni-name-btn/)
    // 校名必须是纯文本 Box（不是 button）
    expect(code).toMatch(/<Box className="cn">\{uni\.name\}<\/Box>/)
  })

  it('App 传给 UniversityHeroCard 的 props 里没有 onOpenDetail', () => {
    const app = stripComments(read('src/App.tsx'))
    // hero 调用块内不得出现 onOpenDetail
    const heroCall = app.match(/<UniversityHeroCard[\s\S]*?\/>/)
    expect(heroCall).not.toBeNull()
    expect(heroCall![0]).not.toMatch(/onOpenDetail/)
  })
})

describe('口径③ · 设置页表格行院校名 = 纯文本（弹层整体删除）', () => {
  it('UniversityDetailDialog 文件已删除（无入口的组件不留死代码）', () => {
    expect(existsSync(resolve(ROOT, 'src/components/v3/UniversityDetailDialog.tsx'))).toBe(false)
  })

  it('src 下任何文件都不得再引用 UniversityDetailDialog', () => {
    const offenders = collectSrc(resolve(ROOT, 'src')).filter((f) =>
      stripComments(readFileSync(f, 'utf8')).includes('UniversityDetailDialog')
    )
    expect(offenders, `残留引用：${offenders.join(', ')}`).toEqual([])
  })

  it('表格行院校名是纯文本 Box，不是按钮（无 uls-uni-name / 无 onOpenDetail）', () => {
    const table = stripComments(read('src/components/v3/UniversityLibrarySettings.tsx'))
    expect(table).not.toMatch(/uls-uni-name/)
    expect(table).not.toMatch(/onOpenDetail/)
    expect(table).toMatch(/<Box sx=\{\{ fontWeight: 600, fontSize: 13 \}\}>\{uni\.name\}<\/Box>/)
  })

  it('SettingsView 已断掉弹层接线（无 uniDetailTarget / 无挂载）', () => {
    const sv = stripComments(read('src/components/SettingsView.tsx'))
    expect(sv).not.toMatch(/uniDetailTarget/)
    expect(sv).not.toMatch(/<UniversityDetailDialog/)
  })

  it('App 已断掉弹层接线（无 uniDetailTarget / 无 tierMap / 无挂载）', () => {
    const app = stripComments(read('src/App.tsx'))
    expect(app).not.toMatch(/uniDetailTarget/)
    // tierMap 是只为弹层四宫格服务的 state，弹层删了它还留着就是死 state
    expect(app).not.toMatch(/tierMap/)
    expect(app).not.toMatch(/<UniversityDetailDialog/)
  })

  it('v3.css 不留孤儿样式（无 .uls-uni-name / .ud-* / .fd-*）', () => {
    const css = stripComments(read('src/theme/v3.css'))
    expect(css).not.toMatch(/\.uls-uni-name/)
    expect(css).not.toMatch(/\.ud-[a-z]/)
    expect(css).not.toMatch(/\.fd-[a-z]/)
    expect(css).not.toMatch(/uni-detail-dialog/)
  })
})

describe('不编造底线 · FieldDirection 恒 6 字段', () => {
  it('types.ts 的 FieldDirection 未擅自扩字段', () => {
    const src = read('src/types.ts')
    const m = src.match(/export interface FieldDirection \{([\s\S]*?)\n\}/)
    expect(m).not.toBeNull()
    const fields = [...m![1].matchAll(/^\s{2}(\w+)[?]?:/gm)].map((x) => x[1])
    expect(fields).toEqual(['id', 'index', 'name', 'desc', 'sourceLabel', 'url'])
  })
})

describe('硬约束未被踩', () => {
  it('未新增 IPC 通道（App 不得残留 uni:detail 类通道名形态）', () => {
    const app = stripComments(read('src/App.tsx'))
    // 只抓通道名形态（'uni:detail' 带引号），不抓本地 state（uniDetailTarget 是合法命名）。
    // ⚠️ 第一版正则写了裸 uniDetail，被 uniDetailTarget 误伤 —— 护栏自己也需要精选断言面。
    expect(app).not.toMatch(/'uni:detail'|'field:detail'|"uni:detail"|"field:detail"/)
    const pre = stripComments(read('electron/preload.ts'))
    expect(pre).toMatch(/INVOKE_CHANNELS/)
    expect(pre).toMatch(/EVENT_CHANNELS/)
  })
})
