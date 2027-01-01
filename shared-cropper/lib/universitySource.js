/**
 * 院校来源解析纯函数（用户库 ∪ 种子库；零第三方依赖，不 import Electron）。
 *
 * 为什么单独成文件：与 `saveTarget.js` 同策略 —— `main.js` 在 import 期就 `require('electron')`，
 * 无法被 `node:test` 加载；而"院校清单怎么合并"恰恰是最需要被钉死的
 * （读错源 = 用户在主应用里新增的院校在工具里看不见，等于功能白做）。
 *
 * 来源优先级（由调用方 `main.js` 决定候选文件顺序，本模块只负责"先到先得"）：
 *   用户库 `%APPDATA%/study-planner/data/universities-<当前专业>.json`
 *   > 用户库 legacy `universities.json`
 *   > 其它专业的库（兜底）
 *   > 主应用种子 `public|dist/universities[-<code>].json`
 * 用户库覆盖种子库：用户在主应用里改过名称 / 配色，工具里应当一并生效。
 */
'use strict'

const fs = require('node:fs')

/**
 * 目录中形如 `universities-<code>.json` 的用户库文件名。
 * ★ 要求**以 .json 结尾** ⇒ 现存的 `universities-0810.json.bak-20261002b` 这类备份文件不会被命中。
 */
const USER_FILE_RE = /^universities-[A-Za-z0-9_-]+\.json$/

/**
 * 读单个候选文件 → 合法院校条目数组。
 *
 * 容错原则：**任何异常都静默降级为 []**，绝不让一个坏文件拖垮整次读取
 * （目录扫描场景下用户可能手改过文件，或存在半个写入残片）。
 *
 * 兼容两种形态：裸数组 `[{id,…}]` 与 `{ universities: [...] }`（种子库是后者）。
 * ★ 只读 `.universities` —— 专业库的 `fieldDirections`（研究方向）是与 `universities`
 *   并列的**另一个顶层数组**，读 `.universities` 天然不会把它混进来。
 *
 * @param {string} file
 * @param {(p: string, enc: string) => string} [readFileSync] 可注入，便于单测免落盘
 * @returns {Array<object>} 仅保留「对象 且 id 为非空字符串」的条目
 */
function readUnivFile(file, readFileSync) {
  const read = readFileSync || fs.readFileSync
  let raw
  try {
    raw = JSON.parse(read(file, 'utf8'))
  } catch {
    return []
  }
  const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.universities) ? raw.universities : []
  return arr.filter((u) => u && typeof u === 'object' && typeof u.id === 'string' && u.id !== '')
}

/** 数组去重并保持顺序（候选链里同一个文件可能被多条规则都推入） */
function dedupeStrings(list) {
  return [...new Set(list.filter((s) => typeof s === 'string' && s !== ''))]
}

/**
 * 按候选文件顺序合并院校，**以 id 去重，首次出现者胜出**。
 *
 * 返回顺序 = 首次出现顺序（UI 稳定；不会因为低优先级文件里多一所大学就整列跳动）。
 *
 * @param {string[]} files 候选文件路径，顺序即优先级
 * @param {(p: string, enc: string) => string} [readFileSync] 可注入
 * @returns {Array<object>} 去重后的院校数组
 */
function mergeUniversities(files, readFileSync) {
  const seen = new Set()
  const out = []
  for (const file of dedupeStrings(files || [])) {
    for (const u of readUnivFile(file, readFileSync)) {
      if (seen.has(u.id)) continue
      seen.add(u.id)
      out.push(u)
    }
  }
  return out
}

/**
 * 逐级回落：**首个能读出非空院校数组的候选胜出**，后面的不再参与。
 *
 * 与 `mergeUniversities` 的区别（很重要）：
 *   - `mergeUniversities` = 并集（会掺入低优先级源里多出来的条目）
 *   - `pickFirstNonEmpty` = 回落（赢家通吃，语义 = 「主应用当前生效的那一批院校」）
 *
 * 为什么主链要用回落而不是并集：裁剪工具的左栏应当与主应用的院校库**严格一致**。
 * 若做并集，用户切到 0812（计算机）后，仍会看到只属于 0810（通信）的 njupt 之类的院校
 * —— 给它传完图，在当前专业里根本不会显示，纯属干扰。
 *
 * @param {string[]} files 候选文件路径，顺序即优先级
 * @param {(p: string, enc: string) => string} [readFileSync] 可注入
 * @returns {Array<object>} 首个非空候选的院校数组；全部为空 → []
 */
function pickFirstNonEmpty(files, readFileSync) {
  for (const file of dedupeStrings(files || [])) {
    const list = readUnivFile(file, readFileSync)
    if (list.length > 0) return list
  }
  return []
}

/**
 * 枚举目录下的用户库文件名（不含路径），按文件名排序保证结果确定性。
 *
 * @param {string} dir
 * @param {(p: string) => string[]} [readdirSync] 可注入
 * @returns {string[]} 形如 `universities-0812.json`；目录不存在或读失败 → []
 */
function listUniversityFiles(dir, readdirSync) {
  const readdir = readdirSync || fs.readdirSync
  try {
    return readdir(dir).filter((f) => USER_FILE_RE.test(f)).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

module.exports = {
  USER_FILE_RE,
  readUnivFile,
  mergeUniversities,
  pickFirstNonEmpty,
  listUniversityFiles
}
