import { parentPort, workerData } from 'node:worker_threads'
import { recognizeGrid } from './gridRetry'
import type { TesseractWord } from './imageParser'

const port = parentPort!
const { bytes, words } = workerData as { bytes: Uint8Array; words: TesseractWord[] }

// The parent owns the existing Tesseract instance. Only decoding, line detection
// and resampling run here. Terminating this short-lived thread cancels all three.
recognizeGrid(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), words, () => false,
  buffer => new Promise(resolve => {
    port.once('message', resolve)
    port.postMessage({ retry: buffer }, [buffer.buffer as ArrayBuffer])
  })
).then(result => port.postMessage({ result }), () => port.postMessage({ result: {} }))
