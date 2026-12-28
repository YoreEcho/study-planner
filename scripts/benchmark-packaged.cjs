// Run twice with the same desktop and power settings. Output must be a new directory.
const { _electron: electron } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const [bundle, output] = process.argv.slice(2)
if (!output) throw Error('Usage: node scripts/benchmark-packaged.cjs <win-unpacked> <new-output-dir>')
const root = path.resolve(output)
fs.mkdirSync(root)
const env = { ...process.env }
for (const key of ['APPDATA', 'LOCALAPPDATA', 'TEMP']) {
  env[key] = path.join(root, key)
  fs.mkdirSync(env[key])
}
env.TMP = env.TEMP
const profile = path.join(root, 'profile')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function findPage(app, file) {
  for (let i = 0; i < 200; i++) {
    const page = app.windows().find(p => p.url().split('?')[0].endsWith('/' + file))
    if (page) return page
    await sleep(50)
  }
  throw Error('Window did not open: ' + file)
}

async function idle(app, duration = 5000) {
  const sample = () => app.evaluate(({ app }) => app.getAppMetrics().map(p => ({
    pid: p.pid, seconds: p.cpu.cumulativeCPUUsage, privateKiB: p.memory.privateBytes, kib: p.memory.workingSetSize
  })))
  const before = await sample()
  const start = performance.now()
  await sleep(duration)
  const after = await sample()
  const elapsed = performance.now() - start
  const cpu = after.reduce((sum, p) => sum + Math.max(0, p.seconds -
    (before.find(b => b.pid === p.pid)?.seconds ?? p.seconds)), 0)
  const ids = after.map(p => Number(p.pid)).join(',')
  const cmd = `$ids=@(${ids}); $total=0; Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop | ForEach-Object { if ($_.Name -match '^pid_(\\d+)_.*engtype_3D$' -and $ids -contains [int]$Matches[1]) { $total+=$_.UtilizationPercentage } }; Write-Output $total`
  let gpu3D = null
  try {
    gpu3D = Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', timeout: 15000 }).trim())
  } catch { /* Some Windows drivers do not expose per-process counters. */ }
  return { privateMiB: after.reduce((sum, p) => sum + p.privateKiB, 0) / 1024, cpuPercent: cpu * 100000 / elapsed, workingSetMiB: after.reduce((sum, p) => sum + p.kib, 0) / 1024, gpu3D }
}

async function run() {
  const start = performance.now()
  const app = await electron.launch({
    executablePath: path.resolve(bundle, '学习计划助手.exe'), env,
    args: ['--user-data-dir=' + profile, '--lang=zh-CN', '--host-resolver-rules=MAP * ~NOTFOUND']
  })
  try {
    if (await app.evaluate(({ app }) => app.getPath('userData')) !== profile) throw Error('Unexpected profile')
    const page = await findPage(app, 'index.html')
    await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => {
      const rect = button.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return rect.width > 0 && rect.height > 0 && !button.disabled && button.contains(hit)
    }))
    await page.evaluate(() => window.api.invoke('cropper:getPath'))
    const readyMs = performance.now() - start
    if (process.argv.includes('--startup-only')) {
      const reminder = await findPage(app, 'reminder.html')
      await reminder.waitForLoadState('load')
      return { readyMs, reminderMs: performance.now() - start }
    }
    if (process.argv.includes('--resident')) {
      await page.getByText('暂不设置', { exact: true }).click({ timeout: 3000 }).catch(() => {})
      await sleep(500)
      await page.evaluate(() => {
        window.frameTimes = []
        window.longTasks = []
        new PerformanceObserver(list => window.longTasks.push(...list.getEntries().map(e => e.duration)))
          .observe({ entryTypes: ['longtask'] })
        function measure(now) {
          window.frameTimes.push(now)
          if (now - window.frameTimes[0] < 1200) requestAnimationFrame(measure)
        }
        requestAnimationFrame(measure)
      })
      await page.locator('[title="设置"]').click({ timeout: 5000 })
      await page.locator('.v3-settings').waitFor({ timeout: 5000 })
      await sleep(1300)
      const interaction = await page.evaluate(() => ({
        frames: window.frameTimes.length - 1,
        elapsed: window.frameTimes.at(-1) - window.frameTimes[0],
        longTasks: window.longTasks
      }))
      await page.screenshot({ path: path.join(root, 'settings.png') })
      await page.getByText('关闭', { exact: true }).first().click()
      await sleep(500)
      await page.evaluate(() => window.api.invoke('widget:show'))
      const widget = await findPage(app, 'widget.html')
      await widget.locator('#app > *').first().waitFor()
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(w => w.webContents.getURL().includes('index.html')).hide())
      await sleep(1000)
      await widget.screenshot({ path: path.join(root, 'widget.png') })
      const resident = await idle(app, 60000)
      return { readyMs, interaction, resident }
    }
    const widgetStart = performance.now()
    await page.evaluate(() => window.api.invoke('widget:show'))
    const widget = await findPage(app, 'widget.html')
    await widget.locator('#app > *').first().waitFor()
    const widgetMs = performance.now() - widgetStart
    await page.evaluate(() => window.api.invoke('widget:hide'))
    const frames = await page.evaluate(() => new Promise(resolve => {
      let first, count = 0, longTasks = 0
      const obs = new PerformanceObserver(list => { longTasks += list.getEntries().length })
      obs.observe({ entryTypes: ['longtask'] })
      function frame(now) {
        first ??= now
        if (now - first < 2000) { count++; requestAnimationFrame(frame); return }
        longTasks += obs.takeRecords().length
        obs.disconnect()
        resolve({ fps: count * 1000 / (now - first), longTasks })
      }
      requestAnimationFrame(frame)
    }))
    const visible = await idle(app)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(w => w.webContents.getURL().includes('index.html')).hide())
    return { readyMs, widgetMs, frames, visible, hidden: await idle(app) }
  } finally { await app.close() }
}
;(async () => {
  const runs = []
  for (let i = 0; i < (process.argv.includes('--resident') || process.argv.includes('--startup-only') ? 1 : 3); i++) {
    runs.push(await run())
    fs.writeFileSync(path.join(root, 'metrics.json'), JSON.stringify(runs, null, 2) + '\n')
  }
})().catch(e => { console.error(e); process.exitCode = 1 })
