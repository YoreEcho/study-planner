/**
 * 图片 OCR 解析器（V2 F23 / 架构 v2 §4）—— tesseract.js v7 纯离线
 * - 单例 worker 懒创建（首次 ~1-2s，后续识别复用；取消后重建）
 * - 只产 textLines: string[]，与 pdfParser 同构；业务解析归 RuleEngine（共享知识 §8.3）
 * - 词元：v6+ 移除了 data.words，改为在 recognize 时请求 blocks 输出再展平（flattenBlockWords）
 * - 禁止 import electron：langPath / workerPath / corePath 由调用方（ipc.ts）注入
 * - 禁 CDN：langPath 显式指向本地 tessdata，workerPath/corePath 打包态显式指向 asar.unpacked
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import type { OcrProgressEvent } from '../../src/types'
import { OCR_RECOGNIZE_TIMEOUT_MS, baseName, checkImportFileSize } from './limits'
import { Worker } from 'node:worker_threads'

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
  /**
   * v6+ 起 recognize 的 output 参数显式声明要哪些输出格式（除 text 外默认全关），
   * 读 blocks 必须传第三个参数，否则拿不到任何带坐标的结构。
   */
  recognize(
    image: string | Buffer | Uint8Array,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean }
  ): Promise<{ data: TesseractData }>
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
  /**
   * ★ v5 直接给 words；v6+ 移除该字段，改为 blocks 树（page→block→paragraph→line→words），
   * 未显式请求 blocks 输出时为 null/undefined。词元需由 flattenBlockWords 展平得到。
   */
  blocks?: TesseractBlock[] | null
}
export interface TesseractLine { words?: TesseractWord[] }
export interface TesseractParagraph { lines?: TesseractLine[] }
export interface TesseractBlock { paragraphs?: TesseractParagraph[] }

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
/**
 * 是否因超时而中止（与「用户取消」分开记，否则超时会被下面的 catch 误报成「已取消」）。
 * 根因：超时处理内部会调用 cancelOcr() 把 worker 杀掉，而 cancelOcr 会把 cancelled 置 true；
 * 若不复用这个独立标记，`if (cancelled) throw new Error('已取消')` 会先命中，
 * 用户看到的就变成「已取消」—— 而他并没有取消，是识别卡住了。
 */
let timedOut = false
let rejectActive: ((reason: Error) => void) | undefined
let activeGrid: Worker | undefined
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
      if (cancelled) {
        await w.terminate().catch(() => {})
        throw new Error('已取消')
      }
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
  // Tesseract terminates its thread without settling outstanding recognize calls.
  rejectActive?.(new Error('已取消'))
  if (activeGrid) void activeGrid.terminate()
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
  table?: string[][]
  spans?: [number,number,number][]
  gridReview?: string
  textLines: string[]
  /** ★ 带bbox 的词元；tesseract 无 words 字段时为 undefined（调用方须降级） */
  words?: TesseractWord[]
}

type GridResult = Pick<OcrImageResult, 'table' | 'gridReview'>

async function runGridWorker(
  input: Buffer, words: TesseractWord[], workerPath: string | undefined,
  engine: TesseractWorkerLike
): Promise<GridResult> {
  const folder = workerPath ? path.dirname(workerPath) : __dirname
  const thread = new Worker(path.join(folder, 'grid-worker.cjs'), {
    workerData: { bytes: input, words }
  })
  activeGrid = thread
  try {
    return await new Promise<GridResult>((resolve, reject) => {
      thread.once('exit', () => resolve({}))
      thread.once('error', reject)
      thread.on('message', (msg: { result?: GridResult; retry?: Uint8Array }) => {
        if (msg.result) return resolve(msg.result)
        if (!msg.retry || cancelled || engine !== worker) return resolve({})
        const image = Buffer.from(msg.retry.buffer, msg.retry.byteOffset, msg.retry.byteLength)
        // Per-call mode 11 handles sparse text and is restored by Tesseract.
        engine.recognize(image, { tessedit_pageseg_mode: '11' }, { blocks: true })
          .then(({ data }) => thread.postMessage(flattenBlockWords(data)))
          .catch(reject)
      })
    })
  } finally {
    if (activeGrid === thread) activeGrid = undefined
    void thread.terminate()
  }
}

/**
 * 给 recognize 套一层超时闸。
 *
 * ★ 为什么必须自己实现而不是依赖 tesseract 的超时选项：worker 的 recognize 没有可用的
 *   timeout 参数，卡住时它会一直占着 worker 线程且**不报错**，UI 只能看到进度条不动。
 *   Promise.race 保证调用方一定能在有限时间内拿到结果或错误。
 * ★ 超时后**必须真的把 worker 杀掉**（cancelOcr → terminate）：只 reject 不终止的话，
 *   识别仍在后台吃 CPU，用户会看到「已中止」但风扇还在响，下次识别还会撞上 busy。
 * ★ 竞速失败的那一侧（recognize）之后仍可能 reject，先挂一个空 catch 防止
 *   unhandled rejection 把主进程进程级日志刷满。
 */
async function withOcrTimeout<T>(work: Promise<T>): Promise<T> {
  work.catch(() => {})
  const interrupted = new Promise<never>((_, reject) => { rejectActive = reject })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      void cancelOcr()
      reject(new Error('OCR 超时'))
    }, OCR_RECOGNIZE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, timeout, interrupted])
  } finally {
    rejectActive = undefined
    if (timer) clearTimeout(timer)
  }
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
  timedOut = false
  activeOnProgress = opts.onProgress ?? null
  try {
    const w = await ensureWorker(opts)
    if (cancelled) throw new Error('已取消')
    let data: TesseractData
    let grid: Pick<OcrImageResult, 'table' | 'gridReview'> = {}
    try {
      // 读取为 Buffer 再识别：tesseract 的 loadImage 对 Buffer 直接走内存分支，
      // 不会因 is-url 把本地路径 / file:// URL 误判为 URL 再交给 node-fetch
      // （否则会抛 "Only absolute URLs are supported"，Electron 端实际触发过的崩溃）。
      const imgBuf = fs.readFileSync(filePath)
      // ★ 图片体积也过一道闸：长截图常见 10~30 MB，超出后 OCR 会长时间无响应。
      //   这里用「已读入的 Buffer 长度」而不是再 stat 一次 —— 两者必然一致，少一次 IO。
      checkImportFileSize(imgBuf.length, baseName(filePath))
      // v6+：除 text 外的输出格式默认全关，必须显式请求 blocks 才能拿回词元坐标
      // Both attempts share the same worker, cancellation flag and timeout.
      data = await withOcrTimeout((async () => {
        const first = (await w.recognize(imgBuf, {}, { blocks: true })).data
        const stopped = () => cancelled || worker !== w
        if (ext === 'png' && !stopped()) {
          try {
            grid = await runGridWorker(imgBuf, flattenBlockWords(first), opts.workerPath, w)
          } catch (error) {
            if (cancelled) throw error
            // A failed optional pass must not discard the original text.
            console.warn('[OCR] 表格重建失败，保留首次识别文本')
          }
        }
        return first
      })())
    } catch (err) {
      // 顺序不能反：超时也会把 cancelled 置 true，必须让超时文案优先
      if (timedOut) {
        throw new Error(
          `图片识别超时（>${Math.round(OCR_RECOGNIZE_TIMEOUT_MS / 1000)}s），已中止。` +
            `请裁小图片范围或降低分辨率后重试。`
        )
      }
      // 取消导致的 recognize 失败统一为『已取消』（预期流程）
      if (cancelled) throw new Error('已取消')
      throw err
    }
    if (cancelled) throw new Error('已取消')
    // ★ 只保留有坐标的词元：置信度过低的（表格线、边框被当成字）留在这里只会
    //   污染列聚类。阈值 30 与 tesseract 默认可用下限一致。
    const words = flattenBlockWords(data)
    return { textLines: splitTextLines(data.text), words, ...grid }
  } finally {
    activeOnProgress = null
    busy = false
  }
}

/**
 * 把 v6+ 的 blocks 树（block → paragraph → line → words）展平成词元数组。
 *
 * 背景：v5 的 `data.words` 在 v6 被移除，官方改成「只返回 blocks 数组，其余层级由用户
 * 自行展开」。表格重建（ocrGrid.rebuildTimetableGrid）依赖 word 级 bbox，所以这里保持
 * 与 v5 相同的过滤口径：空文本丢弃、无 bbox 丢弃，confidence 原样透传。
 */
export function flattenBlockWords (page: Pick<TesseractData, 'blocks'>): TesseractWord[] {
  const out: TesseractWord[] = []
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        for (const w of line.words ?? []) {
          if (!w.text || w.text.trim() === '') continue
          if (typeof w.bbox?.x0 !== 'number') continue
          out.push({ text: w.text, bbox: w.bbox, confidence: w.confidence })
        }
      }
    }
  }
  return out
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
