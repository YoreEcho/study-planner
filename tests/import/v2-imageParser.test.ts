/**
 * V2 增量测试：图片 OCR 管线可测部分（F23）
 * 覆盖：splitTextLines 纯函数、ocrImage 参数校验（格式/存在性，不触发 tesseract）、
 *       cancelOcr 空任务 no-op、parseByExt 路由（图片缺 OCR 配置 / 不支持扩展名）
 * 说明：真实 OCR 端到端（tesseract worker + chi_sim）不进单测——由 QA 在 dev 环境人工验收（架构 v2 §9.2）
 */
import { describe, expect, it } from 'vitest'
import { cancelOcr, ocrImage, splitTextLines } from '../../electron/parser/imageParser'
import { parseByExt } from '../../electron/parser'

describe('V2-imageParser splitTextLines（OCR 原文 → 文本行）', () => {
  it('按换行拆分、逐行 trim、丢弃空行', () => {
    expect(splitTextLines('周一 8:00-10:00 高等数学\r\n\r\n  周三 14:00-16:00 大学英语  \n\n')).toEqual([
      '周一 8:00-10:00 高等数学',
      '周三 14:00-16:00 大学英语'
    ])
  })

  it('行内连续空白折叠为单空格（OCR 常见多空格）', () => {
    expect(splitTextLines('周一    8:00   高数')).toEqual(['周一 8:00 高数'])
  })

  it('空文本 → 空数组', () => {
    expect(splitTextLines('')).toEqual([])
    expect(splitTextLines('\n\n  \r\n')).toEqual([])
  })
})

describe('V2-imageParser ocrImage 参数校验（不触发 tesseract）', () => {
  it('不支持的图片格式 → 明确中文错误', async () => {
    await expect(ocrImage('D:/img/表.gif', { langPath: 'X' })).rejects.toThrow('不支持的图片格式 .gif')
    await expect(ocrImage('D:/img/表.bmp', { langPath: 'X' })).rejects.toThrow(/仅支持 \.jpg \/ \.jpeg \/ \.png/)
  })

  it('文件不存在 → 明确中文错误', async () => {
    await expect(ocrImage('D:/nonexistent-dir-xyz/kb.png', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
  })

  it('jpeg 大小写不敏感（.JPG/.Png 亦可路由）', async () => {
    // 大写扩展名校验通过格式关 → 落到存在性检查的报错，证明格式未被拒
    await expect(ocrImage('D:/nonexistent-dir-xyz/A.JPG', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
    await expect(ocrImage('D:/nonexistent-dir-xyz/B.Png', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
  })
})

describe('V2-imageParser cancelOcr 语义', () => {
  it('无进行中任务时 cancelOcr 为 no-op（不抛异常）', async () => {
    await expect(cancelOcr()).resolves.toBeUndefined()
  })
})

describe('V2-parseByExt 图片路由', () => {
  it('图片缺 OCR 配置（无 langPath）→ 明确中文错误', async () => {
    await expect(parseByExt('D:/x/课表.png')).rejects.toThrow('图片解析缺少 OCR 配置')
  })

  // ★ 这里刻意用 .txt 而不是 .bmp —— 图片扩展名已扩到 bmp/gif/webp/svg，
  //拿一个**合法**图片扩展名去断言"不支持"本身就是自相矛盾的用例。
  it('不支持的扩展名 → 报错文案列出全部合法扩展名（含图片类）', async () => {
    await expect(parseByExt('D:/x/课表.txt')).rejects.toThrow(
      /\.docx \/ \.xlsx \/ \.xls \/ \.xlsm \/ \.csv \/ \.pdf \/ \.jpg \/ \.png/
    )
  })

  it('图片走 ocrImage 校验链：不存在的 jpg → 图片文件不存在（不触 tesseract）', async () => {
    await expect(parseByExt('D:/nonexistent-dir-xyz/kb.jpg', { langPath: 'X' })).rejects.toThrow('图片文件不存在')
  })
})
