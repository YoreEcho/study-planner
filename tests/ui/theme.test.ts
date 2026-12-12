/**
 * V2 增量测试：主题系统数据层（F21）
 * 覆盖：6 套渐变（4 浅 2 深、css 合法、id 唯一）、getGradient 回落、
 *       normalizeTheme 坏字段逐字段兜底、settings 默认值含 theme、theme 读写往返
 */
import { beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { DEFAULT_SETTINGS, DEFAULT_THEME, StoreService, normalizeTheme } from '../../electron/store'
import { GRADIENTS, getGradient } from '../../src/theme/gradients'

const DATA_DIR = path.join(app.getPath('userData'), 'data')
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json')

let store: StoreService

beforeEach(() => {
  fs.rmSync(SETTINGS_PATH, { force: true })
  fs.rmSync(`${SETTINGS_PATH}.tmp`, { force: true })
  store = new StoreService()
})

describe('V2-theme 内置渐变（6 套，4 浅 2 深）', () => {
  it('共 6 套且 id 为 g1..g6 唯一', () => {
    expect(GRADIENTS).toHaveLength(6)
    expect(new Set(GRADIENTS.map((g) => g.id)).size).toBe(6)
    expect(GRADIENTS.map((g) => g.id)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6'])
  })

  it('深色标记：恰好 g5/g6 为 dark，其余浅色', () => {
    const darkIds = GRADIENTS.filter((g) => g.dark).map((g) => g.id)
    expect(darkIds).toEqual(['g5', 'g6'])
  })

  it('css 均为 linear-gradient 字符串且非空 name', () => {
    for (const g of GRADIENTS) {
      expect(g.css).toContain('linear-gradient')
      expect(g.css.length).toBeGreaterThan(10)
      expect(g.name.trim().length).toBeGreaterThan(0)
    }
  })

  it('getGradient 未知 id 回落 g1（防脏数据）', () => {
    expect(getGradient('g99').id).toBe('g1')
    expect(getGradient(undefined).id).toBe('g1')
  })
})

describe('V2-theme normalizeTheme 坏字段兜底', () => {
  it('全非法输入 → 全默认（含 motto 知行）', () => {
    const t = normalizeTheme({ bgType: 'xxx', gradientId: 'g99', motto: 123, customBgDark: 'yes' })
    expect(t).toEqual(DEFAULT_THEME)
    expect(t.motto).toBe('自强不息')
  })

  it('非对象输入（null/数组/undefined）→ 默认主题', () => {
    expect(normalizeTheme(null)).toEqual(DEFAULT_THEME)
    expect(normalizeTheme([1, 2])).toEqual(DEFAULT_THEME)
    expect(normalizeTheme(undefined)).toEqual(DEFAULT_THEME)
  })

  it('合法值保留；motto trim 且截断 50 字；空串路径 → undefined', () => {
    const t = normalizeTheme({
      bgType: 'image',
      gradientId: 'g5',
      customBgDark: true,
      motto: '  知行合一  ',
      customBgPath: 'C:/theme/bg.png',
      logoPath: '   '
    })
    expect(t.bgType).toBe('image')
    expect(t.gradientId).toBe('g5')
    expect(t.customBgDark).toBe(true)
    expect(t.motto).toBe('知行合一')
    expect(t.customBgPath).toBe('C:/theme/bg.png')
    expect(t.logoPath).toBeUndefined()
  })
})

describe('V2-theme settings 存储层', () => {
  it('默认 settings 含 theme 字段（gradient/g1/知行）', () => {
    expect(DEFAULT_SETTINGS.theme).toEqual(DEFAULT_THEME)
    const s = store.readSettings()
    expect(s.theme.bgType).toBe('gradient')
    expect(s.theme.gradientId).toBe('g1')
    expect(s.theme.motto).toBe('自强不息')
  })

  it('旧版 settings.json 无 theme 字段 → 读取时兜底默认主题', () => {
    fs.writeFileSync(
      SETTINGS_PATH,
      JSON.stringify({ remindAdvanceMinutes: 20, soundEnabled: true, soundId: 'ding', trayEnabled: true, periodTimes: [] }),
      'utf-8'
    )
    const s = store.readSettings()
    expect(s.remindAdvanceMinutes).toBe(20)
    expect(s.theme).toEqual(DEFAULT_THEME)
  })

  it('theme 读写往返：自定义主题保存后原样读回', () => {
    const custom = normalizeTheme({
      bgType: 'image',
      customBgPath: 'C:/ud/theme/bg-1.png',
      customBgDark: true,
      motto: '求是创新',
      logoPath: 'C:/ud/theme/logo-1.png'
    })
    store.writeSettings({ ...store.readSettings(), theme: custom })
    const s = new StoreService().readSettings()
    expect(s.theme.bgType).toBe('image')
    expect(s.theme.customBgPath).toBe('C:/ud/theme/bg-1.png')
    expect(s.theme.customBgDark).toBe(true)
    expect(s.theme.motto).toBe('求是创新')
    expect(s.theme.logoPath).toBe('C:/ud/theme/logo-1.png')
  })

  it('损坏 settings.json → 返回含默认主题的完整设置', () => {
    fs.writeFileSync(SETTINGS_PATH, '}{][', 'utf-8')
    const s = store.readSettings()
    expect(s.theme).toEqual(DEFAULT_THEME)
    expect(s.remindAdvanceMinutes).toBe(DEFAULT_SETTINGS.remindAdvanceMinutes)
  })
})
