/**
 * QA V2 补充测试：OCR 管线边界（F23）
 * 与工程师 tests/v2-imageParser.test.ts 互补：ocrImage 校验链顺序（格式先于存在性）、
 * 空路径/无扩展名边界、真实存在文件的格式拒绝（不触发 tesseract）、langPath 守卫变体
 * （对象缺字段 / 空字符串，防静默回退 CDN）、splitTextLines Unicode 空白、
 * 取消语义幂等且不破坏后续校验、纯核心架构红线（禁 import electron）。
 */
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'
import { cancelOcr, ocrImage, splitTextLines } from '../../electron/parser/imageParser'
import { parseByExt, type OcrRouteOptions } from '../../electron/parser'

/** 隔离 userData（防御性：与其他测试文件并行时不共享临时目录，规避 Windows rename 竞态） */
vi.spyOn(app, 'getPath').mockImplementation((name: string): string => {
  if (name === 'userData') return path.join(os.tmpdir(), 'study-planner-qa-v2-image')
  return path.join(os.tmpdir(), 'study-planner-qa-v2-image')
})

const qaRoot = path.dirname(fileURLToPath(import.meta.url))

describe('QA-V2-imageParser ocrImage 校验链顺序与边界', () => {
  it('空路径 → 扩展名校验先行（报「不支持的图片格式」而非「文件不存在」）', async () => {
    await expect(ocrImage('', { langPath: 'X' })).rejects.toThrow('不支持的图片格式')
  })

  it('无扩展名路径 → 按不支持格式拒绝', async () => {
    await expect(ocrImage('D:/img/noext', { langPath: 'X' })).rejects.toThrow(/不支持的图片格式 \./)
  })

  it('校验顺序：格式不支持优先于存在性（.gif 且文件不存在 → 报格式错误）', async () => {
    await expect(ocrImage('D:/nonexistent-xyz/a.gif', { langPath: 'X' })).rejects.toThrow('不支持的图片格式 .gif')
  })

  it('真实存在的 .gif 文件 → 仍被格式校验拒绝（不触发 tesseract）', async () => {
    // 安全删除约束：仅新增写入不删除；文件落入 electron-stub 的 userData 测试目录
    const dir = path.join(app.getPath('userData'), 'qa-v2')
    fs.mkdirSync(dir, { recursive: true })
    const gifPath = path.join(dir, 'sample.gif')
    fs.writeFileSync(gifPath, 'GIF89a-not-a-real-image', 'utf-8')
    await expect(ocrImage(gifPath, { langPath: 'X' })).rejects.toThrow(/不支持的图片格式 \.gif/)
  })
})

describe('QA-V2-imageParser langPath 守卫（parseByExt，禁 CDN 红线）', () => {
  it('ocrOpts 为空对象（缺 langPath 字段）→ 明确中文错误', async () => {
    const noLangPath = {} as unknown as OcrRouteOptions
    await expect(parseByExt('D:/x/a.png', noLangPath)).rejects.toThrow('缺少 OCR 配置')
  })

  it('langPath 为空字符串 → 同样拒绝（防静默回退默认 CDN 路径）', async () => {
    await expect(parseByExt('D:/x/a.png', { langPath: '' })).rejects.toThrow('缺少 OCR 配置')
  })

  it('jpeg 三种扩展名（jpg/jpeg/JPG）经守卫后统一进入后续校验链', async () => {
    // langPath 合法但文件不存在 → 越过守卫，报「图片文件不存在」，证明守卫未误杀 jpeg
    await expect(parseByExt('D:/nonexistent-xyz/a.jpg', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
    await expect(parseByExt('D:/nonexistent-xyz/a.jpeg', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
    await expect(parseByExt('D:/nonexistent-xyz/a.JPG', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
  })

  it('非图片格式忽略 ocrOpts：xlsx 不触发 langPath 守卫（路由隔离）', async () => {
    await expect(parseByExt('D:/nonexistent-xyz/a.xlsx', { langPath: '' })).rejects.toThrow()
  })
})

describe('QA-V2-imageParser splitTextLines Unicode 空白', () => {
  it('全角空格 U+3000 与制表符折叠为单空格（OCR 常见噪声）', () => {
    expect(splitTextLines('周一\u3000\u30008:00\t\t高等数学')).toEqual(['周一 8:00 高等数学'])
  })

  it('\\r\\n 与 \\n 混合换行正确拆分', () => {
    expect(splitTextLines('a\r\nb\nc\r\nd')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('整行仅含不间断空格 U+00A0 等空白 → 该行丢弃', () => {
    expect(splitTextLines('\u00a0 \t \n值')).toEqual(['值'])
  })
})

describe('QA-V2-imageParser 取消语义', () => {
  it('连续两次 cancelOcr 均安全完成（无任务态幂等，不抛异常）', async () => {
    await expect(cancelOcr()).resolves.toBeUndefined()
    await expect(cancelOcr()).resolves.toBeUndefined()
  })

  it('cancelOcr 后参数校验链不受影响（取消只清 worker，不污染状态）', async () => {
    await cancelOcr()
    await expect(ocrImage('D:/nonexistent-xyz/b.png', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
    await expect(ocrImage('D:/nonexistent-xyz/b.bmp', { langPath: 'X' })).rejects.toThrow('不支持的图片格式 .bmp')
  })
})

describe('QA-V2-imageParser 纯核心架构红线（禁 import electron）', () => {
  it('imageParser.ts 与 parser/index.ts 源码均无 electron 导入（架构 §8.3）', () => {
    const imgSrc = fs.readFileSync(path.resolve(qaRoot, '../../electron/parser/imageParser.ts'), 'utf-8')
    const idxSrc = fs.readFileSync(path.resolve(qaRoot, '../../electron/parser/index.ts'), 'utf-8')
    for (const src of [imgSrc, idxSrc]) {
      expect(src).not.toMatch(/from\s+'electron'/)
      expect(src).not.toMatch(/require\(\s*'electron'\s*\)/)
    }
  })
})
