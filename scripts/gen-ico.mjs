/**
 * 构建期脚本：public/icon.png → build/icon.ico（V21/F20）
 * 使用 png-to-ico（纯 JS 零原生依赖）；前提：icon.png 为 ≥256×256 正方形（由 gen-assets.mjs 保证）
 * 运行：node scripts/gen-ico.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pngToIco from 'png-to-ico'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const buf = await pngToIco([path.join(ROOT, 'public', 'icon.png')])
fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true })
fs.writeFileSync(path.join(ROOT, 'build', 'icon.ico'), buf)
console.log('[gen-ico] build/icon.ico generated from public/icon.png')
