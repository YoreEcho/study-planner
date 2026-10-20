/**
 * 实机验证脚本（V4.2 院校库版本迁移）
 *
 * 用法： ELECTRON_RUN_AS_NODE 未设置 + 传入 --user-data-dir=<临时目录> 启动 electron，
 *主进程会跑本脚本（见 electron/verify-migration.ts 的调用说明）。
 *
 * 本脚本**不依赖 vitest / electron-stub**，跑的是真实 Electron 主进程 + 真实种子文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { StoreService } from '../electron/store'
import { evaluateScenarioA, evaluateScenarioB, evaluateScenarioC, evaluateScenarioD } from '../src/lib/migrationChecks'

const CODE = '0810'

function line(s: string): void {
  process.stdout.write(`\n=== ${s}\n`)
}

function readJson(p: string): Record<string, unknown> | null {
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, 'utf-8')) as Record<string, unknown>
}

app.whenReady().then(() => {
  const store = new StoreService()
  const libPath = path.join(store.getDataDir(), `universities-${CODE}.json`)
  const seedPath = path.join(app.getAppPath(), 'public', `universities-${CODE}.json`)
  const seed = readJson(seedPath)!
  const seedIds = new Set((seed.universities as Array<{ id: string }>).map((u) => u.id))
  const seedCount = seedIds.size

  line('环境')
  process.stdout.write(`userData     = ${app.getPath('userData')}\n`)
  process.stdout.write(`院校库文件   = ${libPath}\n`)
  process.stdout.write(`种子 libRevision = ${String(seed.libRevision)}  种子院校数 = ${seedCount}\n`)

  const statePath = path.join(store.getDataDir(), `university-state-${CODE}.json`)
  const pinBefore = readJson(statePath)?.pin as { universityId?: string } | undefined

  // ---------- 场景 A：老库（有 userAdded + 旧 revision 缺失）→ 应触发迁移 ----------
  line('场景 A · 老库（无 libRevision + 含 userAdded + 含 pin）→ 首次启动')
  fs.writeFileSync(
    libPath,
    JSON.stringify(
      {
        version: '2026.10-0810 r2',
        updatedAt: '2026-10-02',
        //故意无 libRevision（老用户库形态），rotation 是过期快照
        rotation: { poolSize: 999, libraryOnly: 1, excluded: ['ghost'], fallbackBrand: '#2e5aac' },
        universities: [
          ...(JSON.parse(fs.readFileSync(seedPath, 'utf-8')) as { universities: Array<{ id: string }> }).universities
            .slice(0, 2)
            .map((u) => ({ ...u, inRotation: false })),
          {
            id: 'my-own-school',
            name: '我的自建院校',
            enName: 'My Own School',
            inRotation: false,
            userAdded: true
          }
        ]
      },
      null,
      2
    ),
    'utf-8'
  )
  fs.writeFileSync(
    statePath,
    JSON.stringify({ version: 1, pin: { universityId: 'tsinghua', duration: 'forever' } }, null, 2),
    'utf-8'
  )

  const a = store.readUniversityLibrary(CODE)
  const aDisk = readJson(libPath)!
  const aList = a.universities as Array<{ id: string; userAdded?: boolean; inRotation: boolean }>
  const expectedPool = aList.filter((u) => u.inRotation === true).length

  process.stdout.write(`读回 libRevision        = ${String(a.libRevision)}\n`)
  process.stdout.write(`院校总数= ${aList.length}（期望 ${seedCount + 1} = 种子 ${seedCount} + 自建 1）\n`)
  process.stdout.write(`种子条目是否全在场     = ${[...seedIds].every((id) => aList.some((u) => u.id === id))}\n`)
  process.stdout.write(`userAdded 条目是否保留 = ${aList.some((u) => u.id === 'my-own-school' && u.userAdded === true)}\n`)
  process.stdout.write(`rotation.poolSize      = ${String(a.rotation?.poolSize)}（按合并后全库重算，期望 ${expectedPool}；旧快照是 999）\n`)
  process.stdout.write(`rotation.libraryOnly   = ${String(a.rotation?.libraryOnly)}\n`)
  process.stdout.write(`rotation.excluded 数= ${String(a.rotation?.excluded.length)}\n`)
  process.stdout.write(`自洽性 poolSize+libraryOnly === 总数 : ${(a.rotation?.poolSize ?? 0) + (a.rotation?.libraryOnly ?? 0) === aList.length}\n`)
  process.stdout.write(`落盘 libRevision       = ${String(aDisk.libRevision)}\n`)
  process.stdout.write(`落盘院校数             = ${(aDisk.universities as unknown[]).length}\n`)

  const pinAfter = readJson(statePath)?.pin as { universityId?: string } | undefined
  process.stdout.write(`pin 锁定仍在= ${pinAfter?.universityId === 'tsinghua'}（${String(pinAfter?.universityId)}）\n`)
  process.stdout.write(`首轮 pin= ${String(pinBefore?.universityId ?? '(写入前无)')}\n`)

  // ★ 判定规则本身在 src/lib/migrationChecks.ts（纯函数，可单测穷举真值表）；
  //   本脚本只负责造场景与打印。改判定规则要同时改那两处。
  const resA = evaluateScenarioA({
    libRevision: a.libRevision,
    seedRevision: typeof seed.libRevision === 'string' ? seed.libRevision : undefined,
    list: aList,
    seedIds: [...seedIds],
    rotation: a.rotation,
    pinUniversityId: pinAfter?.universityId,
    userAddedCount: 1
  })
  const okA = resA.ok

  // ---------- 场景 B：再次启动 → 幂等，绝不重复覆盖 ----------
  line('场景 B · 再次启动（幂等性）')
  const bytesBefore = fs.readFileSync(libPath, 'utf-8')
  const b = store.readUniversityLibrary(CODE)
  const bytesAfter = fs.readFileSync(libPath, 'utf-8')
  const bList = b.universities as Array<{ id: string }>
  process.stdout.write(`院校总数   = ${bList.length}（应仍为 ${seedCount + 1}）\n`)
  process.stdout.write(`libRevision= ${String(b.libRevision)}\n`)
  process.stdout.write(`磁盘字节完全一致（未重写） = ${bytesBefore === bytesAfter}\n`)
  const okB = evaluateScenarioB({
    listLength: bList.length,
    expectedLength: seedCount + 1,
    bytesUnchanged: bytesBefore === bytesAfter
  }).ok

  // ---------- 场景 C：用户自写库（导入外来JSON）→ 闸门必须拒绝覆盖 ----------
  line('场景 C · 用户导入的库（含种子没有的院校）→ 必须拒绝覆盖')
  const cBefore = (readJson(libPath)!.universities as Array<{ id: string }>).map((u) => u.id)
  fs.writeFileSync(
    libPath,
    JSON.stringify(
      {
        version: 'imported-by-user',
        updatedAt: '2026-10-04',
        libRevision: '1',
        universities: [
          ...(readJson(libPath)!.universities as unknown[]),
          { id: 'imported-college', name: '用户导入的院校', enName: 'Imported College', inRotation: false }
        ]
      },
      null,
      2
    ),
    'utf-8'
  )
  const cBytes = fs.readFileSync(libPath, 'utf-8')
  const c = store.readUniversityLibrary(CODE)
  const cList = c.universities as Array<{ id: string }>
  process.stdout.write(`导入前院校数 = ${cBefore.length}\n`)
  process.stdout.write(`读回院校数   = ${cList.length}\n`)
  process.stdout.write(`导入的院校仍在 = ${cList.some((u) => u.id === 'imported-college')}\n`)
  process.stdout.write(`磁盘一字节未改 = ${fs.readFileSync(libPath, 'utf-8') === cBytes}\n`)
  const okC = evaluateScenarioC({
    list: cList,
    importedId: 'imported-college',
    bytesUnchanged: fs.readFileSync(libPath, 'utf-8') === cBytes
  }).ok

  // ---------- 场景 D：种子版本更高（模拟下次扩充 +30 所）→ 应再次迁移 ----------
  line('场景 D · 种子升版（模拟「每专业 +30 所」）→ 应触发迁移并保留 userAdded')
  // 把用户库改回「纯种子 + 自建」形态，且版本号落后
  const seedEntries = (readJson(seedPath)!.universities as unknown[])
  fs.writeFileSync(
    libPath,
    JSON.stringify(
      {
        version: 'old',
        updatedAt: '2026-10-02',
        libRevision: '1',
        universities: [...seedEntries.slice(0, 3), { id: 'my-own-school', name: '我的自建院校', userAdded: true, inRotation: false }]
      },
      null,
      2
    ),
    'utf-8'
  )
  // 临时把种子抬到 r2（验证完还原）
  const seedRaw = fs.readFileSync(seedPath, 'utf-8')
  fs.writeFileSync(seedPath, seedRaw.replace('"libRevision": "1"', '"libRevision": "2"'), 'utf-8')

  const d = store.readUniversityLibrary(CODE)
  const dList = d.universities as Array<{ id: string; userAdded?: boolean }>
  process.stdout.write(`读回 libRevision = ${String(d.libRevision)}（期望 2）\n`)
  process.stdout.write(`院校数= ${dList.length}（期望 ${seedCount + 1}）\n`)
  process.stdout.write(`userAdded 仍在  = ${dList.some((u) => u.id === 'my-own-school' && u.userAdded === true)}\n`)
  const okD = evaluateScenarioD({
    libRevision: d.libRevision,
    seedRevision: '2',
    list: dList,
    seedIds: [...seedIds],
    userAddedCount: 1
  }).ok

  fs.writeFileSync(seedPath, seedRaw, 'utf-8') // 还原种子

  line('结论')
  process.stdout.write(`A老用户自动升级 = ${okA}\n`)
  process.stdout.write(`B 幂等（不重复覆盖） = ${okB}\n`)
  process.stdout.write(`C 保护用户导入数据   = ${okC}\n`)
  process.stdout.write(`D 种子升版再迁移     = ${okD}\n`)
  process.stdout.write(`ALL = ${okA && okB && okC && okD}\n`)

  app.exit(okA && okB && okC && okD ? 0 : 1)
})