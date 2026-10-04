/**
 * 院校库版本号（libRevision）比较纯函数。
 *
 * ## 为什么需要它
 *
 * `readUniversityLibrary` 命中 userData 里的库就永远返回那份文件（种子只被「物化」一次），
 * 于是改 `public/universities-*.json` 对老用户 0 生效。要打破这个死结，就必须有一个
 * **可比较**的版本号：种子版本更高时用种子覆盖用户库。
 *
 * ## 为什么不用 `version` / `revision`
 *
 * 这两个字段在本项目的种子里都是**自由文本**，不可比较：
 *   - `version`形如 `"2026.10-0810 r2"`（人读的标签）
 *   - `revision` 是一整段**变更日志散文**，例如
 *     `"2026.09 rev.4 — 2026-09-30：按「信息与通信工程」第四轮评估 A- 及以上范围补齐 7 所院校……"`
 * 拿散文做大小比较毫无意义。因此另立 `libRevision`（纯 token，如 `"1"` / `"2026.10.1"`），
 * `version` / `revision` 继续原样保留给人看。
 *
 * ★ 本文件里的函数决定「用户的数据会不会被覆盖」，逻辑错了会丢数据，
 *   所以全部写成**纯函数**放这里，便于单测穷举边界。
 */

/** 归一化后的版本号：切分出的数字段 + 非数字段（保持出现顺序） */
type RevisionSegment = { kind: 'num'; value: number } | { kind: 'str'; value: string }

/** `undefined` / 空串 / 纯空白 → null（视为「无版本信息」） */
function normalizeRevision(input: string | undefined | null): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * 把版本号切成分段序列。
 *
 * 规则：
 *   ① 允许的分隔符：`.` `-` `_` `+` 空格（即 `"2026.10.4"` / `"r2"` / `"v1-2"` 都能解析）
 *   ② 分隔符之间的**连续数字**合成一个数字段 → 这是「9 < 10」进位正确的关键：
 *      字符串比较会把 `"9" > "10"`（因为 '9' 的码位大于 '1'），数字比较才是 9 < 10
 *   ③ 连续非数字字母合成一个字符串段，用于 `"r"` 这种前缀；比较时排在同位置数字段之后
 *   ④ 结尾的单个 `r` / `v` / `rev` 前缀不计段（`"r2"` 与 `"2"` 等价）
 *
 * @returns 分段序列；无有效内容时返回空数组
 */
export function parseRevision(input: string | undefined | null): RevisionSegment[] {
  const norm = normalizeRevision(input)
  if (norm === null) return []
  const raw = norm.split(/[.\-_+\s]+/).filter((part) => part !== '')
  const segments: RevisionSegment[] = []
  for (const part of raw) {
    // 纯数字段：整段都是数字才成立（"2026"✓ / "r2"✗）
    if (/^\d+$/.test(part)) {
      segments.push({ kind: 'num', value: Number(part) })
      continue
    }
    // 数字+字母混合段（"r2" / "v3"）：拆成字符串段 + 数字段
    const m = /^([A-Za-z]+)(\d+)$/.exec(part)
    if (m) {
      // 首段的 r / v / rev 只是前缀标记，不参与比较（"r2" ≡ "2"）
      const isPrefixOnly = segments.length === 0&& /^(?:r|v|rev)$/i.test(m[1])
      if (!isPrefixOnly) segments.push({ kind: 'str', value: m[1].toLowerCase() })
      segments.push({ kind: 'num', value: Number(m[2]) })
      continue
    }
    segments.push({ kind: 'str', value: part.toLowerCase() })
  }
  return segments
}

/**
 * 全序比较两个版本号：a<b 返回 -1，a===b 返回 0，a>b 返回 1。
 *
 * 约定（缺失即最小）：
 *   - `undefined` / 空串视为**最小版本**。于是「种子有、用户库没有」自然得到 1（种子更新），
 *     不需要在这里写额外的特判。
 *   - 段数不同：逐段相同则**短的是小的**（`"1"` < `"1.0.1"`），
 *     避免 `"1"` 和 `"1.0"` 因为补位0 而被判成两个不同版本。
 *
 * 该函数是全序且传递的，可以安全用于排序。
 */
export function compareRevision(a: string | undefined | null, b: string | undefined | null): -1 | 0 | 1 {
  const sa = parseRevision(a)
  const sb = parseRevision(b)
  const len = Math.min(sa.length, sb.length)
  for (let i = 0; i < len; i += 1) {
    const x = sa[i]
    const y = sb[i]
    // 数字段 vs 字符串段：数字段视为更大（"r" < "2"）
    if (x.kind !== y.kind) return x.kind === 'num' ? 1 : -1
    if (x.kind === 'num' && y.kind === 'num') {
      if (x.value !== y.value) return x.value < y.value ? -1 : 1
      continue
    }
    if (x.kind === 'str' && y.kind === 'str') {
      if (x.value !== y.value) return x.value < y.value ? -1 : 1
      continue
    }
  }
  if (sa.length !== sb.length) return sa.length < sb.length ? -1 : 1
  return 0
}

/**
 * 是否应该用种子覆盖用户库（迁移判定的**唯一**入口）。
 *
 * 三种情形的走向：
 *   ① 种子有libRevision、用户库没有 → **true**（覆盖）。
 *      这正是老用户第一次升级该走通的路径：他的库是旧种子物化出来的，没有版本号，
 *      而新种子已经带版本号了 ⇒ 种子更新。若这里判false，改种子对老用户就永远 0 生效。
 *   ② 种子有、用户库也有 → compareRevision(seed, user) > 0 才覆盖（等于/更旧都不动）。
 *   ③ **种子没有 libRevision → 恒false**（保守）。
 *      种子没版本号就动用户数据，等于「拿一份不知新旧的文件覆盖用户文件」，
 *      一旦误判就是静默丢数据。这个方向上的错误不可逆，宁可不迁移。
 *
 * @param seedRevision 种子库的 libRevision
 * @param userRevision 用户库（userData 文件）的 libRevision
 */
export function shouldUpgradeLibrary(seedRevision: string | undefined | null, userRevision: string | undefined | null): boolean {
  if (parseRevision(seedRevision).length === 0) return false
  return compareRevision(seedRevision, userRevision) > 0
}