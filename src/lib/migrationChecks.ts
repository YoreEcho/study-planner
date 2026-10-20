/**
 * 院校库版本迁移的**判定纯函数**（V4.19 抽出，供单测覆盖）
 *
 * ## 为什么要抽出来
 *
 * `electron/verify-migration.ts` 是个实机验证脚本：它在模块顶层就
 * `app.whenReady().then(...)`，一 import 就会真的读种子、写用户库、调 app.exit。
 * 这种「一 import 就有副作用」的模块**没法写单测** —— 断言只能靠人肉看它打印的
 * `ALL = true`。
 *
 * 于是把四个场景的**判定规则**抽到这里（纯函数、无 IO），脚本只负责
 * 「造场景 → 调判定 → 打印」。这样：
 *   - 判定规则（真值表）可以被穷举单测；
 *   - 脚本的 IO 部分保持原样，不改变实机验证行为。
 *
 * ★ 判定必须**逐字对应**脚本里的 okA / okB / okC / okD —— 改这里就要同步改脚本。
 */

/** 迁移判定需要的院校条目最小形状 */
export interface MigrationUniversity {
  id: string
  tier?: string
  inRotation?: boolean
  /** 用户自建/导入标记；**持久化真值**，迁移时绝不能丢 */
  userAdded?: boolean
}

/** 派生的轮换快照 */
export interface MigrationRotation {
  poolSize?: number
  libraryOnly?: number
  excluded?: string[]
}

/** 场景 A：老库（无 libRevision + 含 userAdded + 含 pin）→ 首次启动应触发迁移 */
export interface ScenarioAInput {
  /** 读回的 libRevision */
  libRevision: string | undefined
  /** 种子的 libRevision */
  seedRevision: string | undefined
  /** 合并后的院校列表 */
  list: MigrationUniversity[]
  /** 种子里的全部院校 id */
  seedIds: string[]
  /** 读回的轮换快照 */
  rotation: MigrationRotation | undefined
  /** 读回的 pin（应仍在） */
  pinUniversityId: string | undefined
  /** 期望的自建院校条数（脚本里恒为 1） */
  userAddedCount: number
}

/** 场景 A 的逐项判定结果（供脚本打印 + 单测断言） */
export interface ScenarioAResult {
  /** 种子条目是否全部在场 */
  seedAllPresent: boolean
  /** userAdded 条目是否保留 */
  userAddedKept: boolean
  /** poolSize 是否等于「合并后全库中 inRotation=true 的条数」 */
  poolSizeConsistent: boolean
  /** libRevision 是否已升到种子版本 */
  revisionUpgraded: boolean
  /** pin 是否仍在 */
  pinKept: boolean
  /** 院校总数是否为「种子数 + 自建数」 */
  countMatches: boolean
  /** 总体是否通过 */
  ok: boolean
}

export function evaluateScenarioA(input: ScenarioAInput): ScenarioAResult {
  const seedAllPresent = input.seedIds.every((id) => input.list.some((u) => u.id === id))
  const userAddedKept = input.list.filter((u) => u.userAdded === true).length >= input.userAddedCount
  const expectedPool = input.list.filter((u) => u.inRotation === true).length
  const poolSizeConsistent = input.rotation?.poolSize === expectedPool
  const revisionUpgraded = input.libRevision === input.seedRevision
  const pinKept = input.pinUniversityId === 'tsinghua'
  const countMatches = input.list.length === input.seedIds.length + input.userAddedCount
  return {
    seedAllPresent,
    userAddedKept,
    poolSizeConsistent,
    revisionUpgraded,
    pinKept,
    countMatches,
    ok: seedAllPresent && userAddedKept && poolSizeConsistent && revisionUpgraded && pinKept && countMatches
  }
}

/** 场景 B：再次启动 → 幂等，绝不重复覆盖 */
export interface ScenarioBInput {
  /** 二次读回的院校数 */
  listLength: number
  /** 期望的院校数 */
  expectedLength: number
  /** 二次读取前后的磁盘字节是否完全一致 */
  bytesUnchanged: boolean
}

export interface ScenarioBResult {
  countMatches: boolean
  bytesUnchanged: boolean
  ok: boolean
}

export function evaluateScenarioB(input: ScenarioBInput): ScenarioBResult {
  const countMatches = input.listLength === input.expectedLength
  return {
    countMatches,
    bytesUnchanged: input.bytesUnchanged,
    ok: countMatches && input.bytesUnchanged
  }
}

/** 场景 C：用户自写库（导入外来 JSON）→ 闸门必须拒绝覆盖 */
export interface ScenarioCInput {
  /** 读回的院校列表 */
  list: MigrationUniversity[]
  /** 用户导入的那所院校 id */
  importedId: string
  /** 读取前后磁盘字节是否完全一致 */
  bytesUnchanged: boolean
}

export interface ScenarioCResult {
  importedKept: boolean
  bytesUnchanged: boolean
  ok: boolean
}

export function evaluateScenarioC(input: ScenarioCInput): ScenarioCResult {
  const importedKept = input.list.some((u) => u.id === input.importedId)
  return {
    importedKept,
    bytesUnchanged: input.bytesUnchanged,
    ok: importedKept && input.bytesUnchanged
  }
}

/** 场景 D：种子版本更高（模拟下次扩充）→ 应再次迁移并保留 userAdded */
export interface ScenarioDInput {
  /** 读回的 libRevision */
  libRevision: string | undefined
  /** 抬升后的种子 libRevision */
  seedRevision: string | undefined
  /** 读回的院校列表 */
  list: MigrationUniversity[]
  /** 种子里的全部院校 id */
  seedIds: string[]
  /** 期望的自建院校条数 */
  userAddedCount: number
}

export interface ScenarioDResult {
  revisionUpgraded: boolean
  countMatches: boolean
  userAddedKept: boolean
  ok: boolean
}

export function evaluateScenarioD(input: ScenarioDInput): ScenarioDResult {
  const revisionUpgraded = input.libRevision === input.seedRevision
  const countMatches = input.list.length === input.seedIds.length + input.userAddedCount
  const userAddedKept = input.list.some((u) => u.userAdded === true)
  return {
    revisionUpgraded,
    countMatches,
    userAddedKept,
    ok: revisionUpgraded && countMatches && userAddedKept
  }
}
