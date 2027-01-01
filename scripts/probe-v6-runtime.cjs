// node scripts/probe-v6-runtime.cjs <new-directory> [resident-minutes] [--resident-only]
// Test the production build with a new profile for each scenario. No installed app is started.
const fs = require('node:fs')
const path = require('node:path')
const { _electron } = require('playwright')
const { setTimeout: wait } = require('node:timers/promises')
const output = path.resolve(process.argv[2])
const minutes = Number(process.argv[3] ?? 0)
const residentOnly = process.argv.includes('--resident-only')
if (residentOnly && !minutes) throw Error('Specify a duration for resident-only sampling')
if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw Error('Invalid duration')
fs.mkdirSync(output)

async function metrics(app) {
  return app.evaluate(({ app }) => app.getAppMetrics().map(p => ({
    pid: p.pid, type: p.type, seconds: p.cpu.cumulativeCPUUsage, privateKiB: p.memory.privateBytes,
    workingKiB: p.memory.workingSetSize
  })))
}

async function run(id, mode, profile = id) {
  const dir = path.join(output, profile)
  if (profile === id) fs.mkdirSync(dir)
  const started = performance.now()
  const app = await _electron.launch({
    args: ['.', '--user-data-dir=' + dir, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: dir, LOCALAPPDATA: dir, TEMP: dir, TMP: dir }
  })
  try {
    const main = await app.firstWindow()
    const firstWindowMs = performance.now() - started
    const welcome = main.getByText('暂不设置', { exact: true })
    await main.locator('button.settings-trigger').first().waitFor({state:'visible'})
    const settingsVisibleMs = performance.now() - started
    if (profile === id || await welcome.isVisible()) await welcome.click()
    let widgetMs = null
    let page = main
    if (mode !== 'main') {
      const show = performance.now()
      await main.evaluate(() => window.api.invoke('widget:show'))
      for (let n = 0; n < 100; n++) {
        page = app.windows().find(w => w.url().includes('widget.html'))
        if (page) break
        await wait(100)
      }
      if (!page) throw Error('Widget unavailable')
      await page.locator('.w53-card').waitFor()
      widgetMs = performance.now() - show
      if (mode === 'collapsed') {
        await page.getByRole('button', { name: '收起挂件' }).click()
        await page.locator('.w53-collapsed').waitFor()
      }
      if (mode === 'hidden' || mode === 'resident') {
        await app.evaluate(({ BrowserWindow }) => {
          const main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html'))
          main.hide()
          if (main.isVisible()) throw Error('Main window visible')
        })
      }
    }
    if (mode === 'resident') {
      await wait(60000)
      const start = performance.now()
      let prev
      for (let n = 0; n <= minutes * 2; n++) {
        if (n) await wait(30000)
        const rows = await app.evaluate(({ app, BrowserWindow }) => {
          const wins = BrowserWindow.getAllWindows()
          const widget = wins.find(w => w.webContents.getURL().includes('widget.html'))
          const main = wins.find(w => w.webContents.getURL().includes('index.html'))
          if (!widget?.isVisible() || !main || main.isVisible()) throw Error('Resident window state changed')
          return app.getAppMetrics().map(p => ({
            pid: p.pid, type: p.type, seconds: p.cpu.cumulativeCPUUsage, privateKiB: p.memory.privateBytes, workingKiB: p.memory.workingSetSize
          }))
        })
        const elapsed = (performance.now() - start) / 1000
        const delta = prev ? elapsed - prev.elapsed : null
        const changed = prev && (rows.length !== prev.rows.length || rows.some(row => !prev.rows.some(p => p.pid === row.pid)))
        const cpu = !prev || changed ? null : rows.reduce((sum, row) =>
          sum + row.seconds - prev.rows.find(p => p.pid === row.pid).seconds, 0) * 100 / delta
        const sample = { wall: new Date().toISOString(), elapsed, delta, cpu, rows }
        fs.appendFileSync(path.join(output, 'resident.jsonl'), JSON.stringify(sample) + '\n')
        prev = sample
      }
      const rows = fs.readFileSync(path.join(output, 'resident.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      const validCpu = rows.map(row => row.cpu).filter(Number.isFinite).sort((a, b) => a - b)
      const memory = key => {
        const values = rows.map(row => row.rows.reduce((sum, process) => sum + process[key], 0) / 1024)
        return { startMiB: values[0], endMiB: values.at(-1), peakMiB: Math.max(...values) }
      }
      if (rows.length !== minutes * 2 + 1 || prev.elapsed < minutes * 60) throw Error('Incomplete resident sample')
      const largestGapSeconds = Math.max(...rows.map(row => row.delta ?? 0))
      fs.writeFileSync(path.join(output, 'resident-complete.json'), JSON.stringify({
        minutes, samples: rows.length, elapsedSeconds: prev.elapsed, largestGapSeconds,
        validCpuIntervals: validCpu.length,
        meanCpu: validCpu.length ? validCpu.reduce((sum, cpu) => sum + cpu, 0) / validCpu.length : null,
        p95Cpu: validCpu[Math.ceil(validCpu.length * 0.95) - 1] ?? null,
        privateMemory: memory('privateKiB'), workingSet: memory('workingKiB')
      }, null, 2) + '\n')
      return
    }
    await wait(700)
    const before = await metrics(app)
    const t0 = performance.now()
    await page.evaluate(() => {
      window.times = []
      window.tasks = []
      window.observer = new PerformanceObserver(list => window.tasks.push(...list.getEntries().map(e => e.duration)))
      window.observer.observe({ entryTypes: ['longtask'] })
      function tick(t) { window.times.push(t); window.frame = requestAnimationFrame(tick) }
      window.frame = requestAnimationFrame(tick)
    })
    if (mode === 'transition') {
      for (const name of ['收起挂件', '展开挂件']) {
        await page.getByRole('button', { name }).click()
        await wait(400)
      }
      await page.locator('.w53-card').waitFor()
    }
    await wait(2000)
    const data = await page.evaluate(() => {
      cancelAnimationFrame(window.frame)
      window.tasks.push(...window.observer.takeRecords().map(e => e.duration))
      window.observer.disconnect()
      return { times: window.times, tasks: window.tasks, hidden: document.hidden }
    })
    const gaps = data.times.slice(1).map((t, i) => t - data.times[i])
    if (!gaps.length || data.hidden) throw Error('Invalid sample ' + id)
    const after = await metrics(app)
    const elapsedMs = performance.now() - t0
    const sample = { id, firstWindowMs, settingsVisibleMs, widgetMs, elapsedMs, before, after, ...data, hz: gaps.length * 1000 / (data.times.at(-1) - data.times[0]), maxGap: Math.max(...gaps) }
    fs.writeFileSync(path.join(output, id + '.json'), JSON.stringify(sample))
    console.log(id, sample.hz.toFixed(1), sample.maxGap.toFixed(1), data.tasks)
  } finally {
    await app.close()
  }
}

async function measure() {
  for (let n = 1; !residentOnly && n <= 3; n++) {
    for (const mode of ['main', 'transition', 'collapsed', 'hidden']) await run(mode + n, mode)
    await run('warm' + n, 'main', 'main' + n)
  }
  if (minutes) await run('resident', 'resident')
}
measure().catch(error => { console.error(error); process.exitCode = 1 })
