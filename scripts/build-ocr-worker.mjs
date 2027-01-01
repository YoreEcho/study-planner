import { build } from 'esbuild'

await build({
  entryPoints: ['electron/parser/gridWorker.ts'],
  outfile: 'dist-electron/grid-worker.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs'
})

// Node worker_threads loads this file from app.asar.unpacked. Keep the WASM
// package external so its loader can locate the adjacent CPU-specific binaries.
await build({
  entryPoints: ['node_modules/tesseract.js/src/worker-script/node/index.js'],
  outfile: 'dist-electron/ocr-worker.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['tesseract.js-core/*']
})
