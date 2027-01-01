#!/usr/bin/env node
/**
 * 每日前沿动态自动入库（GitHub Actions / 手动均可运行）。
 *
 * v2 多源流程：
 *   1. 读取 config/frontier-daily-sources.json（arXiv / OpenAlex / Crossref / PubMed /
 *      Semantic Scholar / 条件启用的 IEEE Xplore）；
 *   2. 每个来源按专业抓取近期论文元数据（超时 + 响应大小上限 + 重试 + 来源粒度请求间隔）；
 *   3. 单次来源请求失败只跳过该来源/专业，其余来源继续；全部失败或无可用数据才报错；
 *   4. 统一规范化、标题关键词过滤、按专业限额、跨源 DOI 去重、合并旧批次保留窗口；
 *   5. 仅在有“此前批次没有的新条目”时写入 src/data/frontier-updates/<edition>.json。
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

function latestBatchFile() {
  if (!fs.existsSync(BATCH_DIR)) return null
  const names = fs
    .readdirSync(BATCH_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
  return names.length > 0 ? { name: names[names.length - 1], file: path.join(BATCH_DIR, names[names.length - 1]) } : null
}

function acceptHeader(provider) {
  if (provider === 'arxiv') return 'application/atom+xml, application/xml;q=0.9'
  if (provider === 'pubmed') return 'application/xml, text/xml;q=0.9'
  return 'application/json'
}

async function fetchText(url, userAgent, provider, request, label, acceptType, extraHeaders = {}) {
  const { timeoutMs, maxResponseBytes, maxAttempts, requestGapMs } = request
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs)
    try {
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': userAgent,
          Accept: acceptType || acceptHeader(provider),
          'Accept-Language': 'en',
          ...extraHeaders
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
      console.error(`[frontier-daily] ${label} 请求失败（第 ${attempt}/${maxAttempts} 次）：${reason}`)
      if (attempt < maxAttempts) await sleep(Math.max(requestGapMs, attempt * 2000))
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error('网络请求失败')
}

async function main() {
  const daily = await loadLibModule('frontierDaily')
  const sourcesLib = await loadLibModule('frontierSources')
  const updatesLib = await loadLibModule('frontierUpdates')

  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'))
  const allowedCodes = (catalog.disciplines ?? [])
    .map((d) => d?.code)
    .filter((c) => typeof c === 'string' && c.trim() !== '')
  if (allowedCodes.length === 0) throw new Error('public/disciplines.json 没有专业代码')

  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
  const configCheck = sourcesLib.validateFrontierSourcesConfig(config, allowedCodes)
  if (!configCheck.ok) {
    throw new Error(`数据源配置校验失败，拒绝抓取：\n - ${configCheck.errors.join('\n - ')}`)
  }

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

  const collected = {}
  for (const sourceId of Object.keys(config.sources)) collected[sourceId] = {}
  const failedRequests = []
  const attemptedCodes = new Set()
  let okRequests = 0
  let collectedEntries = 0

  for (const [sourceId, sourceDef] of Object.entries(config.sources)) {
    if (sourceDef.provider === 'ieee' && !process.env.IEEE_API_KEY?.trim()) {
      console.warn(`[frontier-daily] ${sourceId}: 未配置 IEEE_API_KEY，本次未启用 IEEE Xplore（不是请求失败）`)
      continue
    }
    let requestsForSource = 0
    for (const code of allowedCodes) {
      const sourceForCode = config.disciplines[code]?.sources?.[sourceId]
      if (!sourceForCode?.enabled) continue
      if (requestsForSource > 0) await sleep(sourceDef.request.requestGapMs)
      requestsForSource += 1
      attemptedCodes.add(code)
      const label = `${sourceId}/${code}`
      try {
        const urlOptions = {
          edition,
          maxAgeDays: config.maxAgeDays,
          pageSize: sourceDef.request.pageSize,
          ...(sourceDef.provider === 'ieee' ? { apiKey: process.env.IEEE_API_KEY?.trim() } : {})
        }
        const url = sourcesLib.buildFrontierSourceUrl(sourceDef.provider, sourceDef.endpoint, sourceForCode.query, urlOptions)
        let parsed
        if (sourceDef.provider === 'pubmed') {
          const searchText = await fetchText(url, config.userAgent, sourceDef.provider, sourceDef.request, label, 'application/json')
          const ids = sourcesLib.parsePubMedSearchIds(searchText)
          if (ids.length === 0) {
            collected[sourceId][code] = []
            okRequests += 1
            console.log(`[frontier-daily] ${label}: PubMed 未返回 PMID，跳过`)
            continue
          }
          await sleep(sourceDef.request.requestGapMs)
          const fetchUrl = sourcesLib.buildPubMedFetchUrl(sourceDef.endpoint, ids)
          const xml = await fetchText(fetchUrl, config.userAgent, sourceDef.provider, sourceDef.request, label, 'application/xml, text/xml;q=0.9')
          parsed = sourcesLib.parseFrontierSourceResponse(sourceDef.provider, xml)
        } else {
          const semanticKey = process.env.SEMANTIC_SCHOLAR_API_KEY?.trim()
          const headers = sourceDef.provider === 'semantic' && semanticKey ? { 'x-api-key': semanticKey } : {}
          const text = await fetchText(url, config.userAgent, sourceDef.provider, sourceDef.request, label, undefined, headers)
          parsed = sourcesLib.parseFrontierSourceResponse(sourceDef.provider, text)
        }
        const filtered = sourcesLib.filterEntriesByInclude(parsed, sourceForCode.include)
        collected[sourceId][code] = filtered
        okRequests += 1
        collectedEntries += filtered.length
        console.log(`[frontier-daily] ${label}: ${sourceDef.provider} 返回 ${parsed.length} 条元数据，过滤后 ${filtered.length} 条`)
      } catch (error) {
        failedRequests.push(label)
        console.error(`[frontier-daily] ${label} 失败（已跳过，不中断其它来源）：${error instanceof Error ? error.message : error}`)
      }
    }
  }

  if (okRequests === 0) {
    throw new Error(`全部 ${failedRequests.length} 个来源请求失败，保留当前数据并中止`)
  }
  if (failedRequests.length > 0) {
    console.warn(`[frontier-daily] 部分来源失败（失败 ${failedRequests.length} 个、成功 ${okRequests} 个）：${failedRequests.join(', ')}；已用其余来源继续`)
  }

  const selectionSources = Object.entries(config.sources).map(([sourceId, sourceDef]) => ({
    sourceId,
    provider: sourceDef.provider,
    perDisciplineLimit: sourceDef.perDisciplineLimit,
    entriesByCode: collected[sourceId]
  }))
  const incoming = sourcesLib.selectFrontierUpdates(selectionSources, {
    allowedCodes,
    edition,
    maxAgeDays: config.maxAgeDays
  })
  if (incoming.length === 0) {
    throw new Error(`未从成功请求的数据源获得任何在 ${config.maxAgeDays} 天时效窗口内、可关联到已启用专业的条目（成功请求 ${okRequests} 个、失败 ${failedRequests.length} 个，解析后可用共 ${collectedEntries} 条）；保留当前数据并中止`)
  }

  // 成功请求即使结果为空也会落到 collected。缺键才表示该来源未成功。
  const failedCodes = new Set([...attemptedCodes].filter(code =>
    !Object.values(collected).some(byCode => Object.hasOwn(byCode, code))
  ))
  if (failedCodes.size) console.warn('[frontier-daily] 保留全部来源失败专业的上批动态', [...failedCodes])
  const merge = daily.mergeRollingUpdates(previousItems, incoming, {
    failedCodes,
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
      console.log(`  + ${item.publishedAt} [${item.sourceName}][${item.disciplineCodes.join(',')}] ${item.title} (${item.sourceUrl})`)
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
