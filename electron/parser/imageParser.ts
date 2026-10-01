/**
 * 图片 OCR 解析器（V2 F23 / 架构 v2 §4）—— tesseract.js v5 纯离线
 * - 单例 worker 懒创建（首次 ~1-2s，后续识别复用；取消后重建）
 * - 只产 textLines: string[]，与 pdfParser 同构；业务解析归 RuleEngine（共享知识 §8.3）
 * - 禁止 import electron：langPath / workerPath / corePath 由调用方（ipc.ts）注入
 * - 禁 CDN：langPath 显式指向本地 tessdata，workerPath/corePath 打包态显式指向 asar.unpacked
 */
import fs from 'node:fs'
import type { OcrProgressEvent } from '../../src/types'

/** OCR 运行时配置（由 ipc 层从 main.ts 注入，保持本模块 electron-free） */
export interface OcrRuntimeOptions {
  /** chi_sim traineddata 所在目录（真实磁盘路径，gzip:true 加载 .traineddata.gz） */
  langPath: string
  /** 打包态：tesseract.js/dist/worker.js 真实路径（asar.unpacked）；dev 留空走默认解析 */
  workerPath?: string
  /** 打包态：tesseract.js-core wasm 目录（asar.unpacked）；dev 留空走默认解析 */
  corePath?: string
  /** 进度回调（tesseract logger 直通，节流由 ipc 层负责） */
  onProgress?: (stage: OcrProgressEvent['stage'], progress: number, message?: string) => void
}

/** tesseract.js Worker 的最小类型面（避免在类型层引入整包依赖树） */
interface TesseractWorkerLike {
  recognize(image: string): Promise<{ data: { text: string } }>
  terminate(): Promise<unknown>
}

interface LoggerMessageLike {
  status: string
  progress?: number
}

interface CreateWorkerFn {
  (
    langs: string,
    oem: number,
    options: {
      langPath: string
      gzip: boolean
      workerPath?: string
      corePath?: string
      logger?: (m: LoggerMessageLike) => void
    }
  ): Promise<TesseractWorkerLike>
}

// ===== 单例 worker 状态 =====
let worker: TesseractWorkerLike | null = null
let workerPromise: Promise<TesseractWorkerLike> | null = null
let busy = false
let cancelled = false
/** 当前活跃回调（logger 在 worker 创建时闭包绑定，per-call 回调经由此转发） */
let activeOnProgress: ((stage: OcrProgressEvent['stage'], progress: number, message?: string) => void) | null = null

/** tesseract logger status → OcrProgressEvent.stage */
function mapStage(status: string): OcrProgressEvent['stage'] {
  if (status.includes('recognizing')) return 'recognize'
  if (status.includes('loading language') || status.includes('initializing api')) return 'load-lang'
  return 'init'
}

/** 懒创建单例 worker（chi_sim + LSTM；显式 langPath 禁 CDN） */
async function ensureWorker(opts: OcrRuntimeOptions): Promise<TesseractWorkerLike> {
  if (worker) return worker
  if (!workerPromise) {
    workerPromise = (async (): Promise<TesseractWorkerLike> => {
      const mod = (await import('tesseract.js')) as { createWorker: CreateWorkerFn }
      const createWorker = mod.createWorker
      const w = await createWorker('chi_sim', 1, {
        langPath: opts.langPath,
        gzip: true,
        ...(opts.workerPath ? { workerPath: opts.workerPath } : {}),
        ...(opts.corePath ? { corePath: opts.corePath } : {}),
        logger: (m: LoggerMessageLike) => {
          activeOnProgress?.(mapStage(m.status), typeof m.progress === 'number' ? m.progress : 0, m.status)
        }
      })
      worker = w
      return w
    })()
    // 创建失败：清空缓存，允许下次重试
    workerPromise.catch(() => {
      workerPromise = null
      worker = null
    })
  }
  return workerPromise
}

/**
 * 取消当前识别：terminate 并置空单例（简单正确）；下次 ocrImage 自动重建。
 * 取消后进行中的 recognize 以 Error('已取消') 失败（预期流程，渲染层不得当错误弹窗）。
 */
export async function cancelOcr(): Promise<void> {
  cancelled = true
  const w = worker
  worker = null
  workerPromise = null
  if (w) {
    try {
      await w.terminate()
    } catch {
      // terminate 失败不阻断（worker 随 GC 回收）
    }
  }
}

/**
 * OCR 一张图片 → 文本行（只出 textLines，不做业务解析）
 * @param filePath jpg/jpeg/png 绝对路径
 * @param opts langPath 必填（禁 CDN）；taskId 用于取消语义
 * @throws Error('图片文件不存在：…') / Error('不支持的图片格式 …') / Error('已取消') / Error('已有图片识别任务进行中…')
 */
export async function ocrImage(filePath: string, opts: OcrRuntimeOptions): Promise<string[]> {
  if (busy) throw new Error('已有图片识别任务进行中，请稍后再试')
  const ext = filePath.toLowerCase().split('.').pop() ?? ''
  if (!['jpg', 'jpeg', 'png'].includes(ext)) {
    throw new Error(`不支持的图片格式 .${ext}（仅支持 .jpg / .jpeg / .png）`)
  }
  if (!fs.existsSync(filePath)) {
    throw new Error(`图片文件不存在：${filePath}`)
  }

  busy = true
  cancelled = false
  activeOnProgress = opts.onProgress ?? null
  try {
    const w = await ensureWorker(opts)
    if (cancelled) throw new Error('已取消')
    let text: string
    try {
      const { data } = await w.recognize(filePath)
      text = data.text
    } catch (err) {
      // 取消导致的 recognize 失败统一为『已取消』（预期流程）
      if (cancelled) throw new Error('已取消')
      throw err
    }
    if (cancelled) throw new Error('已取消')
    return splitTextLines(text)
  } finally {
    activeOnProgress = null
    busy = false
  }
}

/**
 * OCR 原文 → 文本行（纯函数，可单测）：按换行拆分、逐行 trim、丢弃空行
 */
export function splitTextLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
}
