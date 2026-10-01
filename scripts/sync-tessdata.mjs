/**
 * 构建期脚本：chi_sim 语言包（tessdata_fast）同步到 assets/tessdata/（V21/F23）
 * 来源：devDependency @tesseract.js-data/chi_sim（npm 镜像可达，不走 GitHub）
 * 已存在则跳过（幂等，可重复运行）
 * 运行：node scripts/sync-tessdata.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// 包内实际布局：版本子目录（4.0.0=tessdata_fast / 4.0.0_best_int=整数最优），spec 指定 tessdata_fast
const SRC = path.join(ROOT, 'node_modules', '@tesseract.js-data', 'chi_sim', '4.0.0', 'chi_sim.traineddata.gz')
const DEST_DIR = path.join(ROOT, 'assets', 'tessdata')
const DEST = path.join(DEST_DIR, 'chi_sim.traineddata.gz')

if (!fs.existsSync(SRC)) {
  console.error(`[sync-tessdata] 语言包不存在：${SRC}（请先 npm install）`)
  process.exit(1)
}
if (fs.existsSync(DEST)) {
  console.log(`[sync-tessdata] 已存在，跳过：${DEST}`)
} else {
  fs.mkdirSync(DEST_DIR, { recursive: true })
  fs.copyFileSync(SRC, DEST)
  console.log('[sync-tessdata] chi_sim.traineddata.gz → assets/tessdata/ 同步完成')
}
