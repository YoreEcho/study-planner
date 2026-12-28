// node scripts/measure-ui.cjs <new-output-dir> [packaged-exe]
const { _electron } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

async function run() {
  const root = path.resolve(process.argv[2])
  fs.mkdirSync(root)
  const executablePath = process.argv[3]
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + root, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root }
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    await page.getByText('暂不设置', { exact: true }).click()
    await page.waitForTimeout(700)
    const rate = Number(process.env.PLANNER_CPU_RATE ?? 1)
    if (rate > 1) {
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setCPUThrottlingRate', { rate })
      await page.emulateMedia({ reducedMotion: process.env.PLANNER_KEEP_MOTION === '1' ? 'no-preference' : 'reduce' })
    }
    const reducedMotion = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
    const samples = []
    for (const compact of [false, true]) {
      await page.setViewportSize(compact ? { width: 960, height: 640 } : { width: 1280, height: 800 })
      if (compact) await page.locator('.tb-theme-toggle').click()
      await page.waitForTimeout(350)
      for (const action of ['dialog', 'switch', 'scroll']) {
        const metrics = await page.evaluate(async action => {
          const longTasks = []
          const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(e => e.duration)))
          observer.observe({ entryTypes: ['longtask'] })
          const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
          const start = await frame()
          const triggered = performance.now()
          let previous = start
          let contentDetectedMs = null
          let controlsMountedMs = null
          const gaps = []
          const pane = document.querySelector('[data-pane-content]')
          if (action === 'dialog') document.querySelector('[title="设置"]').click()
          if (action === 'switch') document.querySelector('[data-tab="appearance"]').click()
          while (previous - start < 800) {
            if (action === 'scroll') pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * (previous - start) / 800
            const now = await frame()
            gaps.push(now - previous)
            const paneReady = document.querySelector('[data-pane-content]')
            if (contentDetectedMs === null && paneReady && (action !== 'switch' || paneReady.dataset.active === 'appearance')) {
              contentDetectedMs = performance.now() - triggered
            }
            if (controlsMountedMs === null && paneReady && action !== 'scroll') {
              const ready = action === 'dialog'
                ? paneReady.querySelectorAll('#page-gen [data-pane="general"]').length === 2
                : paneReady.querySelectorAll('#page-skin .sec').length === 4 && paneReady.querySelector('#opt-fixed')
              if (ready) controlsMountedMs = performance.now() - triggered
            }
            previous = now
          }
          longTasks.push(...observer.takeRecords().map(e => e.duration))
          observer.disconnect()
          const content = document.querySelector('[data-pane-content]')
          return { action, contentDetectedMs, controlsMountedMs, fps: gaps.length * 1000 / (previous - start),
            maxGap: Math.max(...gaps), longTasks, scrollTop: content.scrollTop,
            overflow: content.scrollWidth - content.clientWidth, theme: document.documentElement.dataset.theme }
        }, action)
        samples.push({ rate, reducedMotion, compact, ...metrics })
        if (action === 'switch') await page.screenshot({ path: path.join(root, compact ? 'compact.png' : 'wide.png') })
      }
      await page.locator('[data-tab="general"]').click()
      await page.waitForTimeout(200)
      samples.at(-1).returnScroll = await page.locator('[data-pane-content]').evaluate(el => el.scrollTop)
      await page.keyboard.press('Escape')
      await page.locator('.settings-dialog').waitFor({ state: 'hidden' })
    }
    fs.writeFileSync(path.join(root, 'metrics.json'), JSON.stringify(samples, null, 2))
    console.table(samples)
    if (samples.some(s => s.longTasks.length || s.overflow > 0 ||
      (s.action === 'scroll' ? s.scrollTop <= 0 || s.returnScroll !== 0 : s.controlsMountedMs === null))) {
      throw new Error('UI acceptance failed; see metrics.json')
    }
  } finally {
    await app.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
