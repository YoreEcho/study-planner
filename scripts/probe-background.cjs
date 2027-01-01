// Run after building an isolated copy: node scripts/probe-background.cjs
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { _electron } = require('playwright')

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-background-'))
  console.log(dir)
  const app = await _electron.launch({
    args: ['.', '--user-data-dir=' + dir, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: dir, LOCALAPPDATA: dir, TMP: dir, TEMP: dir }
  })
  try {
    const page = await app.firstWindow()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
    page.setDefaultTimeout(8000)
    await page.getByText('暂不设置', { exact: true }).click()
    await page.evaluate(() => window.api.invoke('ui:setPrefs', {widgetDock:'right'}))
    await page.evaluate(() => window.api.invoke('widget:show'))
    await wait(1600)
    const width = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .find(w => w.webContents.getURL().includes('widget.html')).getContentSize()[0])
    const rail = await width()
    assert(rail < 100)
    const hover = inside => app.evaluate(({screen, BrowserWindow}, inside) => {
      const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('widget.html'))
      screen.getCursorScreenPoint = () => {
        const {x,y,width,height} = w.getBounds()
        return inside ? {x:x+Math.floor(width/2),y:y+Math.floor(height/2)} : {x:x-500,y:y-500}
      }
    }, inside)
    await hover(false)
    const reads = await app.evaluate(async () => {
      const fs = process.getBuiltinModule('fs')
      const read = fs.readFileSync
      let count = 0
      fs.readFileSync = function(file,...args) {
        if (String(file).endsWith('ui-prefs.json')) count++
        return read.call(this,file,...args)
      }
      try { await new Promise(done => setTimeout(done,5000)); return count }
      finally { fs.readFileSync = read }
    })
    await hover(true)
    await wait(1250)
    assert(await width() > rail)
    await hover(false)
    await wait(1450)
    assert.equal(await width(),rail)
    await page.evaluate(() => window.api.invoke('widget:hide'))
    await page.locator('button.settings-trigger').first().click()
    await page.locator('.set-nav [data-tab="appearance"]').click()
    const toggle = page.locator('#page-skin .set-row').filter({hasText:'自动轮播背景'}).locator('input')
    await toggle.waitFor({state:'attached'})
    const ms = await page.evaluate(async () => {
      const ms = (await window.api.invoke('ui:getPrefs')).bgCarouselSeconds * 1000
      const active = new Set()
      const start = window.setInterval.bind(window), stop = window.clearInterval.bind(window)
      window.setInterval = (fn, delay, ...args) => {
        const id = start(fn,delay,...args)
        if (delay === ms) active.add(id)
        return id
      }
      window.clearInterval = id => {active.delete(id);stop(id)}
      window.countCarousel = () => active.size
      return ms
    })
    await toggle.press('Space')
    const counts = []
    const sample = async hidden => {
      await wait(350)
      const state = await page.evaluate(() => [document.hidden,window.countCarousel()])
      const nativeHidden = await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().includes('index.html') && (!w.isVisible() || w.isMinimized())))
      console.log({hidden,nativeHidden,state})
      assert.equal(nativeHidden,hidden)
      counts.push(state[1])
    }
    await sample(false)
    for (const hidden of [true,false,true,false]) {
      await app.evaluate(({BrowserWindow},hidden) => {
        const main = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html'))
        if (hidden) main.hide()
        else main.show()
      },hidden)
      await sample(hidden)
    }
    for (const minimize of [true,false]) {
      await app.evaluate(({BrowserWindow},value) => {
        const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('index.html'))
        if (value) win.minimize()
        else win.restore()
      },minimize)
      await sample(minimize)
    }
    await toggle.press('Space')
    await sample(false)
    console.log({reads,rail,ms,counts})
    assert.deepEqual(counts,[1,0,1,0,1,0,1,0])
    assert.equal(reads,0)
  } finally {
    await app.close()
  }
}
run().catch(err=>{console.error(err);process.exitCode=1})
