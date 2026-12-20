#!/usr/bin/env node
/**
 * 生成公开前沿数据包 public/frontier-feed.json（在线更新默认源）。
 *
 * 数据来源：
 *  - directions：各专业院校库文件 public/universities-<code>.json 的 fieldDirections
 *  - updates：src/data/frontier-updates/ 下最新一个 YYYY-MM-DD.json 批次
 *
 * 客户端（electron/onlineUpdates.ts）会用同一套 schema 校验这个文件，因此发布前
 * 应运行本脚本并提交产物；数据内容有变化时更新时间戳即可让客户端自动拉取新版本。
 *
 * 用法：npm run gen:frontier-feed
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadLibModule } from './load-ts-module.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = path.join(root, 'public')
const updatesDir = path.join(root, 'src', 'data', 'frontier-updates')

const catalog = JSON.parse(fs.readFileSync(path.join(publicDir, 'disciplines.json'), 'utf-8'))
const directions = {}
for (const d of catalog.disciplines ?? []) {
  if (!d || typeof d.code !== 'string' || d.enabled === false) continue
  const libPath = path.join(publicDir, `universities-${d.code}.json`)
  if (!fs.existsSync(libPath)) continue
  const lib = JSON.parse(fs.readFileSync(libPath, 'utf-8'))
  if (Array.isArray(lib.fieldDirections) && lib.fieldDirections.length > 0) {
    directions[d.code] = lib.fieldDirections
  }
}
if (Object.keys(directions).length === 0) {
  console.error('[gen-frontier-feed] 未找到任何专业的 fieldDirections')
  process.exit(1)
}

const batches = fs
  .readdirSync(updatesDir)
  .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
  .sort()
if (batches.length === 0) {
  console.error('[gen-frontier-feed] 未找到 frontier-updates 批次文件')
  process.exit(1)
}
const latestBatch = batches[batches.length - 1]
const updates = JSON.parse(fs.readFileSync(path.join(updatesDir, latestBatch), 'utf-8'))

// 批次的 generatedAt 用“数据批次自己的生成时间”，而不是每次运行生成器的当前时间。
// 这样“没有新内容 → 不写新批次”时重跑生成器不会产生无意义的时间戳 diff，
// 工作流可以据此跳过提交；有新增条目时批次会带着新 generatedAt 让客户端刷新。
const feed = {
  schemaVersion: 1,
  generatedAt: typeof updates.generatedAt === 'string' ? updates.generatedAt : new Date().toISOString(),
  directions,
  updates
}

const { validateFrontierFeed } = await loadLibModule('frontierFeed')
const codes = (catalog.disciplines ?? []).map((d) => d?.code).filter((c) => typeof c === 'string')
const checked = validateFrontierFeed(feed, codes)
if (!checked.ok) {
  console.error('[gen-frontier-feed] 生成的 feed 未通过客户端同款校验，拒绝写入：')
  for (const issue of checked.errors) console.error(`  - ${issue}`)
  process.exit(1)
}

const outPath = path.join(publicDir, 'frontier-feed.json')
fs.writeFileSync(outPath, `${JSON.stringify(feed, null, 2)}\n`, 'utf-8')
console.log(
  `[gen-frontier-feed] wrote public/frontier-feed.json · ${Object.keys(directions).length} 个专业 · ${updates.items?.length ?? 0} 条动态 · 批次 ${latestBatch}`
)
