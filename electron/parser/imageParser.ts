/**
 * 图片 OCR 解析器（V2 F23 / 架构 v2 §4）—— tesseract.js v5 纯离线
 * - 单例 worker 懒创建（首次 ~1-2s，后续识别复用；取消后重建）
 * - 只产 textLines: string[]，与 pdfParser 同构；业务解析归 RuleEngine（共享知识 §8.3）
 * - 禁止 import electron：langPath / workerPath / corePath 由调用方（ipc.ts）注入
 * - 禁 CDN：langPath 显式指向本地 tessdata，workerPath/corePath 打包态显式指向 asar.unpacked
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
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
  recognize(image: string | Buffer | Uint8Array): Promise<{ data: TesseractData }>
  terminate(): Promise<unknown>
}

/** tesseract 识别结果的最小类型面（只声明本模块实际读取的字段） */
export interface TesseractBox { x0: number; y0: number; x1: number; y1: number }
export interface TesseractWord {
  text: string
  bbox: TesseractBox
  confidence: number
}
export interface TesseractData {
  text: string
  /** ★ v5 才有 words；缺失时降级为纯文本行（表格重建不可用） */
  words?: TesseractWord[]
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
      cachePath?: string
      cacheMethod?: 'read' | 'write' | 'refresh' | 'none'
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

/**
 * 把 langPath 里的 `chi_sim.traineddata.gz` 解压成未压缩的 `chi_sim.traineddata`，
 * 放进本应用专属的缓存目录，作为 tesseract 的 cachePath 供其用 fs 读取。
 *
 * 背景（关键 bug 修复）：tesseract.js 在 Electron 主进程的 worker_threads 里，
 * `is-electron()` 因 `process.versions.electron` 存在而返回 true → 把运行环境误判为
 * 'electron'（而非 'node'）→ 语言包加载逻辑把本地 langPath 当 URL 交给 node-fetch
 * → 抛 "Only absolute URLs are supported"。
 * 强制走「文件缓存优先」路径（cachePath + cacheMethod:'read'）可让 tesseract 直接用
 * fs.readFile 读语言包，完全绕开 fetch/URL 分支，环境误判不再触发崩溃。
 * 缓存文件存在则复用，不重复解压。
 */
function ensureTessCache(langDir: string): string {
  const cacheDir = path.join(os.tmpdir(), 'study-planner', 'tessdata-cache')
  fs.mkdirSync(cacheDir, { recursive: true })
  const out = path.join(cacheDir, 'chi_sim.traineddata')
  if (!fs.existsSync(out)) {
    const gz = path.join(langDir, 'chi_sim.traineddata.gz')
    if (!fs.existsSync(gz)) {
      throw new Error(`未找到 OCR 语言包：${gz}（请先执行 npm run sync:tessdata）`)
    }
    fs.writeFileSync(out, zlib.gunzipSync(fs.readFileSync(gz)))
  }
  return cacheDir
}

/** 懒创建单例 worker（chi_sim + LSTM；显式 langPath 禁 CDN） */
async function ensureWorker(opts: OcrRuntimeOptions): Promise<TesseractWorkerLike> {
  if (worker) return worker
  if (!workerPromise) {
    workerPromise = (async (): Promise<TesseractWorkerLike> => {
      const cachePath = ensureTessCache(opts.langPath)
      const mod = (await import('tesseract.js')) as { createWorker: CreateWorkerFn }
      const createWorker = mod.createWorker
      const w = await createWorker('chi_sim', 1, {
        langPath: opts.langPath,
        cachePath,
        cacheMethod: 'read',
        gzip: false,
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

/** OCR 一张图片的结果：文本行 +（若可得）带坐标的词元 */
export interface OcrImageResult {
  textLines: string[]
  /** ★ 带bbox 的词元；tesseract 无 words 字段时为 undefined（调用方须降级） */
  words?: TesseractWord[]
}

/**
 * OCR 一张图片 → 文本行（+ 带坐标的词元）
 * @param filePath jpg/jpeg/png 绝对路径
 * @param opts langPath 必填（禁 CDN）；taskId 用于取消语义
 * @throws Error('图片文件不存在：…') / Error('不支持的图片格式 …') / Error('已取消') / Error('已有图片识别任务进行中…')
 */
export async function ocrImage (filePath: string, opts: OcrRuntimeOptions): Promise<OcrImageResult> {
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
    let data: TesseractData
    try {
      // 读取为 Buffer 再识别：tesseract 的 loadImage 对 Buffer 直接走内存分支，
      // 不会因 is-url 把本地路径 / file:// URL 误判为 URL 再交给 node-fetch
      // （否则会抛 "Only absolute URLs are supported"，Electron 端实际触发过的崩溃）。
      const imgBuf = fs.readFileSync(filePath)
      const r = await w.recognize(imgBuf)
      data = r.data
    } catch (err) {
      // 取消导致的 recognize 失败统一为『已取消』（预期流程）
      if (cancelled) throw new Error('已取消')
      throw err
    }
    if (cancelled) throw new Error('已取消')
    // ★ 只保留有坐标的词元：置信度过低的（表格线、边框被当成字）留在这里只会
    //   污染列聚类。阈值 30 与 tesseract 默认可用下限一致。
    const words = (data.words ?? [])
      .filter((x) => x.text.trim() !== '' && typeof x.bbox?.x0 === 'number')
      .map((x) => ({ text: x.text, bbox: x.bbox, confidence: x.confidence }))
    return { textLines: splitTextLines(data.text), words }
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
