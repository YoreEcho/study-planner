/**
 * V4 · 院校 id 生成与校验
 *
 * 重点：**跨程序契约**。这里的正则决定了 `<id>-photo-1.jpg` 能不能写盘 ——
 * 一旦与裁切工具 lib/saveTarget.js 的 ID_RE 不一致，就会出现
 * 「院校加得进库，但图片死活传不上去」这种两头都对、合起来崩的隐性故障。
 *
 * 隔离：纯函数测试，不需要 STUDY_PLANNER_TEST_ROOT（不碰 StoreService）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  UNIVERSITY_ID_RE,
  MAX_ID_LEN,
  isValidUniversityId,
  sanitizeIdPart,
  buildIdCandidate,
  ensureUniqueId
} from '../../src/lib/universityId'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))

describe('T1 跨程序契约：本文件正则必须与裁切工具 saveTarget.js 的 ID_RE 逐字一致', () => {
  it('两侧正则完全相同（防止单边修改导致 id 合法但写不了图）', () => {
    const cropperSrc = fs.readFileSync(
      path.resolve(HERE, '../../uni-image-cropper/lib/saveTarget.js'),
      'utf8'
    )
    const m = cropperSrc.match(/const ID_RE = (\/\^\[a-z\].*?\/i)/)
    expect(m, '未能在 uni-image-cropper/lib/saveTarget.js 中找到 ID_RE').not.toBeNull()
    expect(UNIVERSITY_ID_RE.source).toBe(m![1]!.replace(/^\//, '').replace(/\/i$/, ''))
    expect(UNIVERSITY_ID_RE.flags).toBe('i')
  })
})

describe('T2 isValidUniversityId：形态与长度', () => {
  it('合法 id 通过（含既有院校的真实取值）', () => {
    for (const id of ['tsinghua', 'bupt', 'njupt', 'bjtu', 'xidian', 'nudt', 'a', 'a1', 'qing-hua-2']) {
      expect(isValidUniversityId(id), id).toBe(true)
    }
  })

  it('非法形态一律拒绝：大写enic、数字开头、含点/斜杠/空格/下划线', () => {
    for (const id of ['1abc', '.abc', 'a.b', 'a/b', 'a b', 'a_b', '', '-abc', 'abc-']) {
      expect(isValidUniversityId(id), JSON.stringify(id)).toBe(false)
    }
  })

  it('非字符串（null / undefined / number / object）安全返回 false', () => {
    expect(isValidUniversityId(null)).toBe(false)
    expect(isValidUniversityId(undefined)).toBe(false)
    expect(isValidUniversityId(123)).toBe(false)
    expect(isValidUniversityId({})).toBe(false)
  })

  it('超过 32 字符被拒', () => {
    expect(isValidUniversityId('a'.repeat(MAX_ID_LEN))).toBe(true)
    expect(isValidUniversityId('a'.repeat(MAX_ID_LEN + 1))).toBe(false)
  })
})

describe('T3 sanitizeIdPart：脏输入清洗', () => {
  it('空格 / 下划线转连字符，多余连字符合并，首尾连字符去除', () => {
    expect(sanitizeIdPart('Beijing  Normal   University')).toBe('beijing-normal-university')
    expect(sanitizeIdPart('shanghai_jiao_tong')).toBe('shanghai-jiao-tong')
    expect(sanitizeIdPart('--abc--')).toBe('abc')
  })

  it('剔除中文、点、斜杠等一切非法字符', () => {
    expect(sanitizeIdPart('清华大学')).toBe('')
    expect(sanitizeIdPart('Qinghua.University')).toBe('qinghuauniversity')
    expect(sanitizeIdPart('../../etc/passwd')).toBe('etcpasswd')
  })

  it('数字开头时补前缀 u，保证正则要求的「字母开头」', () => {
    expect(sanitizeIdPart('211 University')).toBe('u211-university')
  })

  it('超长输入截断且不残留尾连字符', () => {
    const long = 'a'.repeat(40)
    const got = sanitizeIdPart(long)
    expect(got.length).toBeLessThanOrEqual(MAX_ID_LEN)
    expect(got.endsWith('-')).toBe(false)
  })

  it('空 / 空白输入返回空串，不抛', () => {
    expect(sanitizeIdPart('')).toBe('')
    expect(sanitizeIdPart('   ')).toBe('')
  })
})

describe('T4 buildIdCandidate：手填优先，否则英文名派生', () => {
  it('① 手填 id 优先于英文名', () => {
    expect(buildIdCandidate({ id: 'my-univ', enName: 'Test University' })).toBe('my-univ')
  })

  it('② 英文名 ≥2 词取首字母缩写（与既有 bupt / sjtu / nudt 同风格）', () => {
    expect(buildIdCandidate({ enName: 'Beijing University of Posts and Telecommunications' })).toBe('bupt')
    expect(buildIdCandidate({ enName: 'Shanghai Jiao Tong University' })).toBe('sjtu')
    expect(buildIdCandidate({ enName: 'National University of Defense Technology' })).toBe('nudt')
  })

  it('② 英文名仅 1 个有效词时取全拼', () => {
    expect(buildIdCandidate({ enName: 'Xidian' })).toBe('xidian')
    expect(buildIdCandidate({ enName: 'Tsinghua' })).toBe('tsinghua')
  })

  it('③ 既无手填也无可用英文名 → 抛中文错误，要求补填', () => {
    expect(() => buildIdCandidate({})).toThrow(/缺少英文名称/)
    expect(() => buildIdCandidate({ enName: '' })).toThrow(/缺少英文名称/)
    expect(() => buildIdCandidate({ enName: '清华大学' })).toThrow(/缺少英文名称/)
  })

  it('手填但清洗后为空 → 抛「只允许字母开头」的指导性错误', () => {
    expect(() => buildIdCandidate({ id: '清华大学' })).toThrow(/只允许英文字母开头/)
  })

  it('手填超长 → 抛长度错误', () => {
    expect(() => buildIdCandidate({ id: 'a'.repeat(40) })).toThrow(/不能超过 32 个字符/)
  })

  it('生成的 id 必然能通过形态校验（自洽性）', () => {
    for (const en of [
      'Beijing Institute of Technology',
      'University of Electronic Science and Technology of China',
      'Harbin Institute of Technology',
      'Zhejiang'
    ]) {
      const id = buildIdCandidate({ enName: en })
      expect(isValidUniversityId(id), `${en} → ${id}`).toBe(true)
    }
  })
})

describe('T5 ensureUniqueId：冲突不报错，自动加后缀', () => {
  it('未冲突时原样返回', () => {
    expect(ensureUniqueId('qinghua', ['tsinghua', 'bupt'])).toBe('qinghua')
  })

  it('冲突依次尝试 -2 … -9', () => {
    expect(ensureUniqueId('bupt', ['bupt'])).toBe('bupt-2')
    expect(ensureUniqueId('bupt', ['bupt', 'bupt-2'])).toBe('bupt-3')
    expect(ensureUniqueId('bupt', ['bupt', 'bupt-2', 'bupt-3'])).toBe('bupt-4')
  })

  it('用尽 -2…-9 后落到时间戳后缀，且该结果一定合法', () => {
    const taken = ['bupt', ...Array.from({ length: 8 }, (_, i) => `bupt-${i + 2}`)]
    const got = ensureUniqueId('bupt', taken)
    expect(got).toMatch(/^bupt-\d{4}$/)
    expect(isValidUniversityId(got)).toBe(true)
  })

  it('空集合 / 空字符串 base 也能工作', () => {
    expect(ensureUniqueId('x', [])).toBe('x')
  })
})
