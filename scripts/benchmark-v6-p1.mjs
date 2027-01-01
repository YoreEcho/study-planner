#!/usr/bin/env node
/**
 * V6 P1 可复现的纯函数微基准（只读 public/，仅写 --json/--md 指定的结果文件）。
 *
 * 测的是当前机器上「真实目录、真实院校库、真实 feed → 覆盖报告 → Markdown」
 * 两段同步 CPU 耗时，不是 Electron 启动、用户交互或安装包大小的性能声明。
 * 默认 1 次预热 + 15 次独立测量；不删除任何样本，不调用网络。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { loadLibModule } from './load-ts-module.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const arg = (name, fallback) => {
  const hit = process.argv.slice(2).find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const runs = Number(arg('runs', '15'))
if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
  throw new Error('--runs 必须是 1–100 的整数')
}
const jsonOut = path.resolve(root, arg('json', 'docs/v6-p1-performance-results.json'))
const mdOut = path.resolve(root, arg('md', 'docs/v6-p1-performance-results.md'))

const COVERAGE = await loadLibModule('universityCoverage')
const catalog = readJson(path.join(root, 'public', 'disciplines.json'))
const feed = readJson(path.join(root, 'public', 'frontier-feed.json'))
const updates = feed.updates?.items ?? []
const directions = feed.directions ?? {}

const dataset = []
for (const discipline of catalog.disciplines) {
  const libPath = path.join(root, 'public', discipline.library || '')
  const hasLibrary = Boolean(discipline.library) && fs.existsSync(libPath)
  const dynamicUpdateCount = updates.filter((item) =>
    (item.disciplineCodes ?? []).includes(discipline.code)).length
  dataset.push({
    code: discipline.code,
    name: discipline.name,
    majorName: discipline.majorName || '',
    majorCode: discipline.majorCode || '',
    library: discipline.library || '',
    hasLibrary,
    ...(hasLibrary ? { libraryData: readJson(libPath) } : {}),
    staticDirectionCount: directions[discipline.code]?.length ?? 0,
    dynamicUpdateCount,
  })
}

const meta = {
  asOf: new Date().toISOString().slice(0, 10),
  generatedAt: new Date().toISOString(),
  catalogVersion: catalog.version,
}

function once() {
  const start = performance.now()
  const report = COVERAGE.buildCoverageReport(dataset, meta)
  const built = performance.now()
  const markdown = COVERAGE.formatCoverageMarkdown(report)
  const end = performance.now()
  if (report.rows.length !== catalog.disciplines.length) {
    throw new Error('覆盖报告行数与目录不一致，停止计时')
  }
  return { buildMs: built - start, formatMs: end - built, totalMs: end - start, report, markdown }
}

// 预热一次（不计入样本）：让 V8 完成首次 JIT、字符串/Latin1 切换等固定成本。
const warm = once()
const samples = []
for (let index = 0; index < runs; index += 1) {
  const measured = once()
  samples.push({
    index: index + 1,
    buildMs: Number(measured.buildMs.toFixed(3)),
    formatMs: Number(measured.formatMs.toFixed(3)),
    totalMs: Number(measured.totalMs.toFixed(3)),
  })
}

function summarize(key) {
  const sorted = samples.map((sample) => sample[key]).sort((a, b) => a - b)
  const at = (fraction) => sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)]
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length
  return {
    meanMs: Number(mean.toFixed(3)),
    minMs: sorted[0],
    medianMs: Number(at(0.5).toFixed(3)),
    p95Ms: Number(at(0.95).toFixed(3)),
    maxMs: sorted[sorted.length - 1],
  }
}

const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  scope: '纯函数微基准：真实 public/ 目录、已建院校库与 feed 输入 → buildCoverageReport → formatCoverageMarkdown。同步单线程，无网络/子进程/打包应用，不是用户交互延迟或包体指标。',
  environment: {
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    logicalCpus: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
  },
  dataset: {
    catalogVersion: catalog.version,
    disciplines: catalog.disciplines.length,
    feedGeneratedAt: feed.generatedAt ?? null,
    feedUpdateCount: updates.length,
    builtLibraries: warm.report.totals.builtLibraries,
    missingLibraries: warm.report.totals.missingLibraries,
    universityRecords: warm.report.totals.universityRecords,
    fieldSlots: warm.report.totals.fieldSlots,
    markdownBytes: Buffer.byteLength(warm.markdown, 'utf8'),
    reportJsonBytes: Buffer.byteLength(JSON.stringify(warm.report), 'utf8'),
    mdSha256: (await import('node:crypto')).createHash('sha256').update(warm.markdown).digest('hex'),
  },
  protocol: {
    warmupRuns: 1,
    measuredRuns: runs,
    timer: process.platform === 'win32' && typeof performance.now === 'function' ? 'node:perf_hooks performance.now' : 'node:perf_hooks performance.now',
    retention: '保留全部独立样本；不剔除异常值；后台任务未受控，因此数值只代表本次记录。',
  },
  summary: {
    buildMs: summarize('buildMs'),
    formatMs: summarize('formatMs'),
    totalMs: summarize('totalMs'),
  },
  samples,
}

const fmt = (num) => num.toFixed(3)
const md = [
  '# V6 P1 可实测性能基线（纯函数）',
  '',
  `> 自动生成：\`scripts/benchmark-v6-p1.mjs --runs=${runs}\`。生成时间：\`${result.generatedAt}\`；只读 \`public/\`，仅写结果文件。`,
  '',
  '## 范围与读法',
  '',
  '- 本报告实测 **真实目录（' + result.dataset.disciplines + ' 专业）+ 当前 ' + result.dataset.builtLibraries + ' 个院校库 + 当前前沿 feed** 进入 `buildCoverageReport`、再渲染 Markdown 的同步 CPU 耗时；不是 Electron 启动、交互延迟或体量对比，也不声称前后版本提升。',
  '- 1 次预热不计入；随后按顺序跑完全部样本、不删异常值。中位数对单次抖动更稳健，P95 按最近秩计算。后台负载未隔离，数值只对应本次留档；结果 JSON 保留每次原始样本。',
  `- 环境：${result.environment.platform}；${result.environment.cpu}；${result.environment.logicalCpus} 逻辑核；Node ${result.environment.node}；内存 ${(result.environment.totalMemoryBytes / 1024 ** 3).toFixed(1)} GiB。`,
  `- 数据：目录 \`${catalog.version}\`，${result.dataset.disciplines} 专业，已建库 ${result.dataset.builtLibraries}、未建库 ${result.dataset.missingLibraries}，${result.dataset.universityRecords} 条记录 / ${result.dataset.fieldSlots} 槽位，feed 生成于 \`${result.dataset.feedGeneratedAt}\`（${result.dataset.feedUpdateCount} 条更新）。`,
  '',
  '## 实测结果（毫秒）',
  '',
  '| 阶段 | n | 均值 | 最小 | 中位数 | P95 | 最大 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...['buildMs', 'formatMs', 'totalMs'].map((key, i) => {
    const s = result.summary[key]
    return `| ${['构建覆盖报告', '渲染 Markdown', '合计（两段）'][i]} | ${runs} | ${fmt(s.meanMs)} | ${fmt(s.minMs)} | ${fmt(s.medianMs)} | ${fmt(s.p95Ms)} | ${fmt(s.maxMs)} |`
  }),
  '',
  `- 输出体量：Markdown ${result.dataset.markdownBytes.toLocaleString('en-US')} 字节，压缩 JSON ${result.dataset.reportJsonBytes.toLocaleString('en-US')} 字节；Markdown SHA-256 \`${result.dataset.mdSha256}\`。`,
  `- 所有原始样本时间戳/次序与哈希：见 \`${path.relative(root, jsonOut).split(path.sep).join("/")}\`（共 ${runs} 个样本，未删样）。`,
  '',
  '## 能得出与不能得出的结论',
  '',
  '- **能**：本机当前工作树，用本轮专业数据生成覆盖看板与门禁 JSON 的纯函数开销处于毫秒级（以表中中位数/P95 为准），适合离线审计和按需重算。',
  '- **不能**：不能外推到低配机、安装后首次启动、UI 端到端延迟、其他提交或不同数据集；没有对照旧实现，因此不被称为回退/加速比例。',
  '- 若需界面或启动结论，应另跑打包候选的可交互启动与渲染矩阵；历史 P4/P5 数字见 `docs/v6-p1-performance-evidence-gap.md`（仅历史参考，不代表当前结果）。',
  '',
].join('\n')

fs.mkdirSync(path.dirname(jsonOut), { recursive: true })
fs.mkdirSync(path.dirname(mdOut), { recursive: true })
fs.writeFileSync(jsonOut, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
fs.writeFileSync(mdOut, md, 'utf8')
console.log(JSON.stringify({ runs, summary: result.summary, dataset: result.dataset, json: jsonOut, md: mdOut }, null, 2))
