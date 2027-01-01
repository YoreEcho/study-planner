import { _electron as electron, test, expect } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('右栏三卡切换时外框和按钮不跳动，连点、键盘和滚轮可中断动效', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-rail-'))
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + root, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root }
  })
  try {
    const page = await app.firstWindow()
    await page.getByText('暂不设置', { exact: true }).click()
    await page.setViewportSize({width: 1080, height: 730})
    const rail = page.locator('.col-right.rail')
    const strips = rail.locator('.rail-strip')
    const active = rail.locator(':scope > .card:not([inert]):visible')
    const box = await active.boundingBox()
    const bottom = await strips.last().boundingBox()
    await strips.last().focus()
    await page.keyboard.press('Enter')
    await expect(active.locator('h3')).toContainText('前沿')
    await expect(strips.last()).toBeFocused()
    const running = await rail.evaluate(el => el.getAnimations({subtree:true}).filter(a => a.id.startsWith('rail-')).length)
    expect(running).toBeGreaterThan(0)
    expect(await active.boundingBox()).toEqual(box)
    expect(await strips.last().boundingBox()).toEqual(bottom)
    await rail.evaluate(async el => {
      const buttons = () => el.querySelectorAll<HTMLButtonElement>('.rail-strip')
      for (const i of [0,1,0,1,0,0]) {
        buttons()[i].click()
        await new Promise(resolve => requestAnimationFrame(resolve))
      }
    })
    await expect(rail.locator('[data-rail-exit]')).toHaveCount(0)
    await expect(rail.locator(':scope > .card:visible')).toHaveCount(1)
    await expect(active.locator('h3')).toContainText('倒计日')
    await rail.dispatchEvent('wheel', {deltaY: 450})
    await expect(active.locator('h3')).toContainText('倒计日')
    await page.waitForTimeout(130)
    await rail.dispatchEvent('wheel', {deltaY: 40})
    await expect(active.locator('h3')).toContainText('前沿')
    await expect(rail.locator('[data-rail-exit]')).toHaveCount(0)
    const list = active.locator('.card-bd')
    const position = await list.evaluate(el => (el.scrollTop = 72, el.scrollTop))
    expect(position).toBeGreaterThan(0)
    await rail.dispatchEvent('wheel', {deltaY: -100})
    await expect(active.locator('h3')).toContainText('前沿')
    await strips.first().click()
    await expect(active.locator('h3')).toContainText('专注')
    await strips.last().click()
    await expect(active.locator('h3')).toContainText('前沿')
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(position)
    // 用 Chromium 输入事件验证最后一格仍然原生滚动，惯性不会直接跳卡。
    await page.waitForTimeout(850)
    await list.hover()
    await page.mouse.wheel(0, 6000)
    await expect.poll(() => list.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(1)
    await expect(active.locator('h3')).toContainText('前沿')
    await page.waitForTimeout(260)
    await page.mouse.wheel(0, 120)
    await expect(active.locator('h3')).toContainText('专注')
    await page.setViewportSize({width: 850, height: 730})
    await expect(page.locator('.col-right > .card:visible')).toHaveCount(3)
    await expect(page.locator('.col-right > [inert], [data-rail-exit]')).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(root, {recursive:true,force:true})
  }
})

