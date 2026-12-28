// Windows x64: node scripts/smoke-packaged.cjs <extracted application directory>
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron: electron } = require('playwright')

async function run() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-smoke-'))
  const online = process.argv.includes('--online')
  const networkFlags = online ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND']
  const app = await electron.launch({
    executablePath: path.resolve(process.argv[2], '学习计划助手.exe'),
    env: { ...process.env, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home },
    args: ['--user-data-dir=' + home, ...networkFlags]
  })
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), home)
    const page = await app.firstWindow()
    await page.waitForFunction(() => !!window.api)
    const check = await page.evaluate(() => window.api.invoke('online:checkAppUpdate'))
    console.log('Update check', check.appUpdate.status, check.appUpdate.currentVersion)
    if (online) assert.ok(['up-to-date', 'available'].includes(check.appUpdate.status), check.appUpdate.error)
    else assert.equal(check.appUpdate.status, 'error')

    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 1800
      canvas.height = 200
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.font = '64px Microsoft YaHei'
      ctx.fillStyle = 'black'
      ctx.fillText('2026-10-15 09:00-11:00 高等数学', 20, 100)
      return canvas.toDataURL().split(',')[1]
    })
    const file = path.join(home, '课程.png')
    fs.writeFileSync(file, Buffer.from(image, 'base64'))
    const result = await page.evaluate(filePath => window.api.invoke('import:extractDoc', { filePath }), file)
    assert.ok(result.items.some(item => item.title.replace(/\s/g, '').includes('高等数学') &&
      item.specificDate === '2026-10-15' && item.startTime === '09:00' && item.endTime === '11:00'))
    console.log('Chinese OCR passed')

    await page.evaluate(() => window.api.invoke('widget:show'))
    const widget = app.windows().find(w => w.url().includes('widget.html')) ??
      await app.waitForEvent('window', { timeout: 10000 })
    widget.setDefaultTimeout(8000)
    await widget.emulateMedia({ reducedMotion: 'reduce' })
    await widget.locator('[aria-label="收起挂件"]').click()
    await widget.locator('[aria-label="展开挂件"]').click()
    const card = widget.locator('.w53-card')
    await card.waitFor()
    assert.equal(await card.evaluate(el => getComputedStyle(el).animationName), 'none')
    console.log('Reduced motion and widget collapse/expand passed')
  } finally {
    await app.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
