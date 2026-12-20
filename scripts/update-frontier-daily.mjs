#!/usr/bin/env node
/**
 * 每日前沿动态自动入库（GitHub Actions / 手动均可运行）。
 *
 * 流程：
 *   1. 读取 config/frontier-daily-sources.json（arXiv 各专业检索式、限额、保留窗口）；
 *   2. 抓取 arXiv Atom 元数据（超时 + 响应大小上限 + 重试 + 请求间隔）；
 *   3. 按专业取最新 N 条，合并上一批次保留窗口内的条目；
 *   4. 仅在有“此前批次没有的新条目”时写入 src/data/frontier-updates/<edition>.json。
 *
 * 之后由 `npm run gen:frontier-feed` 生成公开数据包并校验；本脚本自身不 push、不改 public。
 * 失败时退出码非 0、不写任何文件，线上 feed 与客户端旧缓存不受影响。
 *
 * 用法：
 *   npm run update:frontier-daily -- --dry-run
 *   npm run update:frontier-daily
 * 环境变量 FRONTIER_DAILY_CONFIG 可指定另一份同结构配置。
 */
import fs from 'node:fs'
import path from 'node:path'
import { REPO_ROOT, loadLibModule } from './load-ts-module.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const printJson = args.includes('--json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const BATCH_DIR = path.join(REPO_ROOT, 'src', 'data', 'frontier-updates')
const CATALOG_PATH = path.join(REPO_ROOT, 'public', 'disciplines.json')
const CONFIG_PATH = path.resolve(
  REPO_ROOT,
  process.env.FRONTIER_DAILY_CONFIG || path.join('config', 'frontier-daily-sources.json')
)

function requireNumber(value, name, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`配置 ${name} 必须是 ${min}–${max} 之间的数字`)
  }
  return value
}

function validateConfig(config, allowedCodes) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('配置必须是 JSON 对象')
  if (config.version !== 1) throw new Error('配置 version 必须为 1')
  if (config.provider !== 'arxiv') throw new Error('当前每日源配置 provider 必须为 arxiv')
  let endpoint
  try {
    endpoint = new URL(config.endpoint)
  } catch {
    throw new Error('配置 endpoint 不是有效 URL')
  }
  if (endpoint.protocol !== 'https:') throw new Error('配置 endpoint 必须使用 HTTPS')
  if (typeof config.userAgent !== 'string' || config.userAgent.trim() === '') {
    throw new Error('配置 userAgent 不能为空')
  }
  const req = config.request
  if (!req || typeof req !== 'object') throw new Error('配置 request 必须是对象')
  requireNumber(req.timeoutMs, 'request.timeoutMs', 1000, 120000)
  requireNumber(req.maxAttempts, 'request.maxAttempts', 1, 5)
  requireNumber(req.requestGapMs, 'request.requestGapMs', 0, 60000)
  requireNumber(req.pageSize, 'request.pageSize', 1, 200)
  requireNumber(req.maxResponseBytes, 'request.maxResponseBytes', 1024, 20 * 1024 * 1024)
  requireNumber(config.perDisciplineLimit, 'perDisciplineLimit', 1, 20)
  requireNumber(config.retentionDays, 'retentionDays', 1, 365)
  requireNumber(config.maxAgeDays, 'maxAgeDays', 1, 365)
  if (config.maxAgeDays > config.retentionDays) throw new Error('maxAgeDays 不能大于 retentionDays')
  if (config.perDisciplineLimit > req.pageSize) throw new Error('perDisciplineLimit 不能大于 request.pageSize')

  if (!config.disciplines || typeof config.disciplines !== 'object' || Array.isArray(config.disciplines)) {
    throw new Error('配置 disciplines 必须是对象')
  }
  let enabledCount = 0
  for (const [code, source] of Object.entries(config.disciplines)) {
    if (!allowedCodes.includes(code)) throw new Error(`配置含未知专业代码 ${code}`)
    if (!source || typeof source !== 'object') throw new Error(`disciplines.${code} 必须是对象`)
    if (typeof source.enabled !== 'boolean') throw new Error(`disciplines.${code}.enabled 必须是布尔值`)
    if (source.enabled) {
      enabledCount += 1
      if (typeof source.query !== 'string' || source.query.trim() === '') {
        throw new Error(`disciplines.${code}.query 不能为空`)
      }
    }
  }
  if (enabledCount === 0) throw new Error('没有任何启用的专业数据源')
}

function latestBatchFile() {
  if (!fs.existsSync(BATCH_DIR)) return null
  const names = fs
    .readdirSync(BATCH_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
  return names.length > 0 ? { name: names[names.length - 1], file: path.join(BATCH_DIR, names[names.length - 1]) } : null
}

async function fetchText(url, config) {
  const { timeoutMs, maxResponseBytes, maxAttempts, requestGapMs } = config.request
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs)
    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': config.userAgent,
          Accept: 'application/atom+xml, application/xml;q=0.9',
          'Accept-Language': 'en'
        },
        signal: controller.signal,
        redirect: 'follow'
      })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim())
      const declared = Number(res.headers.get('content-length') || '0')
      if (Number.isFinite(declared) && declared > maxResponseBytes) {
        throw new Error(`响应过大（${declared} 字节，上限 ${maxResponseBytes}）`)
      }
      const text = await res.text()
      const bytes = Buffer.byteLength(text, 'utf8')
      if (bytes > maxResponseBytes) throw new Error(`响应过大（${bytes} 字节，上限 ${maxResponseBytes}）`)
      return text
    } catch (error) {
      lastError = error
      const reason = error instanceof Error ? error.message : String(error)
      console.error(`[frontier-daily] 请求失败（第 ${attempt}/${maxAttempts} 次）：${reason}`)
      if (attempt < maxAttempts) await sleep(Math.max(requestGapMs, attempt * 2000))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('网络请求失败')
}

async function main() {
  const daily = await loadLibModule('frontierDaily')
  const updatesLib = await loadLibModule('frontierUpdates')

  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'))
  const allowedCodes = (catalog.disciplines ?? [])
    .map((d) => d?.code)
    .filter((c) => typeof c === 'string' && c.trim() !== '')
  if (allowedCodes.length === 0) throw new Error('public/disciplines.json 没有专业代码')

  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
  validateConfig(config, allowedCodes)

  const now = new Date()
  const edition = daily.editionDateInTimeZone(now, 'Asia/Shanghai')
  const latest = latestBatchFile()
  if (latest && latest.name.slice(0, -5) > edition) {
    throw new Error(`已有更新的批次 ${latest.name}（当前上海日期 ${edition}），拒绝用旧日期覆盖`)
  }
  let previousItems = []
  if (latest) {
    const prev = JSON.parse(fs.readFileSync(latest.file, 'utf8'))
    const checkedPrev = updatesLib.validateFrontierDataset(prev, allowedCodes)
    if (!checkedPrev.ok) {
      throw new Error(`现有最新批次 ${latest.name} 未通过校验，拒绝在其上继续合并：\n${updatesLib.formatFrontierIssues(checkedPrev.issues)}`)
    }
    previousItems = prev.items
  }

  const enabled = Object.entries(config.disciplines).filter(([, source]) => source.enabled)
  const entriesByCode = {}
  let requestCount = 0
  for (const [code, source] of enabled) {
    if (requestCount > 0) await sleep(config.request.requestGapMs)
    const url = new URL(config.endpoint)
    url.searchParams.set('search_query', source.query)
    url.searchParams.set('start', '0')
    url.searchParams.set('max_results', String(config.request.pageSize))
    url.searchParams.set('sortBy', 'submittedDate')
    url.searchParams.set('sortOrder', 'descending')
    const xml = await fetchText(url, config)
    const entries = daily.parseArxivAtom(xml)
    entriesByCode[code] = entries
    requestCount += 1
    console.log(`[frontier-daily] ${code}: 抓取 ${entries.length} 条元数据`)
  }

  const incoming = daily.selectArxivUpdates(entriesByCode, {
    allowedCodes,
    perDisciplineLimit: config.perDisciplineLimit,
    edition,
    maxAgeDays: config.maxAgeDays
  })
  if (incoming.length === 0) {
    throw new Error(`未从数据源获得任何在 ${config.maxAgeDays} 天时效窗口内、可关联到已启用专业的条目；保留当前数据并中止`)
  }

  const merge = daily.mergeRollingUpdates(previousItems, incoming, {
    edition,
    retentionDays: config.retentionDays
  })
  if (merge.addedIds.length === 0) {
    console.log(`[frontier-daily] 数据源没有新增条目；批次保持 ${latest?.name ?? '（无）'} 不变，不写入新批次`)
    return
  }

  const batch = {
    schemaVersion: 1,
    edition,
    generatedAt: now.toISOString(),
    items: merge.items
  }
  const validation = updatesLib.validateFrontierDataset(batch, allowedCodes)
  if (!validation.ok) {
    throw new Error(`新批次校验失败，拒绝写入：\n${updatesLib.formatFrontierIssues(validation.issues)}`)
  }

  const added = new Set(merge.addedIds)
  console.log(
    `[frontier-daily] ${dryRun ? '试运行（不写文件）' : '写入新批次'}：edition=${edition}，新增 ${merge.addedIds.length} 条，共 ${merge.items.length} 条（原批次 ${previousItems.length} 条，移出保留窗口 ${merge.droppedIds.length} 条）`
  )
  for (const item of incoming) {
    if (added.has(item.id)) {
      console.log(`  + ${item.publishedAt} [${item.disciplineCodes.join(',')}] ${item.title} (${item.sourceUrl})`)
    }
  }
  if (printJson) console.log(JSON.stringify(batch, null, 2))
  if (dryRun) return

  fs.mkdirSync(BATCH_DIR, { recursive: true })
  const outFile = path.join(BATCH_DIR, `${edition}.json`)
  fs.writeFileSync(outFile, `${JSON.stringify(batch, null, 2)}\n`, 'utf8')
  console.log(`[frontier-daily] 已写入 ${path.relative(REPO_ROOT, outFile)}`)
  console.log('[frontier-daily] 下一步：npm run gen:frontier-feed，再运行测试/校验并提交公开数据包。')
}

main().catch((error) => {
  console.error('[frontier-daily] 更新失败：', error instanceof Error ? error.message : error)
  process.exit(1)
})
