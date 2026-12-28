import { _electron as electron, expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const waitForTransition = (page: Page) => page.waitForTimeout(260)

const parseCssMatrix = (transform: string) => {
  const values = /^matrix\(([^)]+)\)$/.exec(transform)?.[1].split(',').map(Number)
  if (!values || values.length !== 6 || values.some((value) => !Number.isFinite(value))) {
    throw new Error(`Expected a 2D CSS transform matrix, received: ${transform}`)
  }
  const [a, b, c, d, e, f] = values
  return { a, b, c, d, e, f }
}

const readControlGeometry = (page: Page) => page.evaluate(() => {
  const read = (selector: string) => {
    const svg = document.querySelector<SVGSVGElement>(selector)!
    const button = svg.closest('button')!
    const b = button.getBoundingClientRect()
    const s = svg.getBoundingClientRect()
    const style = getComputedStyle(button)
    const svgStyle = getComputedStyle(svg)
    const box = svg.getBBox()
    return {
      button: { x: b.x, y: b.y, width: b.width, height: b.height },
      svg: { x: s.x, y: s.y, width: s.width, height: s.height },
      padding: style.padding,
      fontSize: svgStyle.fontSize,
      iconWidth: svgStyle.width,
      iconHeight: svgStyle.height,
      transform: svgStyle.transform,
      transformOrigin: svgStyle.transformOrigin,
      background: style.backgroundColor,
      bboxCenter: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      viewBoxCenter: { x: svg.viewBox.baseVal.x + svg.viewBox.baseVal.width / 2, y: svg.viewBox.baseVal.y + svg.viewBox.baseVal.height / 2 }
    }
  }
  const titlebar = document.querySelector('.v3-titlebar')!.getBoundingClientRect()
  return {
    theme: document.documentElement.getAttribute('data-theme'),
    titlebar: { x: titlebar.x, y: titlebar.y, width: titlebar.width, height: titlebar.height },
    moon: read('.tb-theme-toggle svg'),
    gear: read('.settings-trigger svg')
  }
})

type ControlGeometry = Awaited<ReturnType<typeof readControlGeometry>>

const expectCentered = async (page: Page, state: string) => {
  const geometry = await readControlGeometry(page)
  for (const control of [geometry.moon, geometry.gear]) {
    const buttonCenterX = control.button.x + control.button.width / 2
    const buttonCenterY = control.button.y + control.button.height / 2
    const svgCenterX = control.svg.x + control.svg.width / 2
    const svgCenterY = control.svg.y + control.svg.height / 2
    expect(Math.abs(svgCenterX - buttonCenterX), `${state}: icon X center`).toBeLessThan(0.05)
    expect(Math.abs(svgCenterY - buttonCenterY), `${state}: icon Y center`).toBeLessThan(0.05)
    expect(Math.abs(control.bboxCenter.x - control.viewBoxCenter.x), `${state}: glyph bbox X center`).toBeLessThan(0.05)
    expect(Math.abs(control.bboxCenter.y - control.viewBoxCenter.y), `${state}: glyph bbox Y center`).toBeLessThan(0.05)
  }
  return geometry
}

const expectSameTitlebarLayout = (before: ControlGeometry, after: ControlGeometry, state: string) => {
  for (const key of ['moon', 'gear'] as const) {
    expect(after[key].button.x, `${state}: ${key} button X`).toBeCloseTo(before[key].button.x, 3)
    expect(after[key].button.y, `${state}: ${key} button Y`).toBeCloseTo(before[key].button.y, 3)
    expect(after[key].button.width, `${state}: ${key} button width`).toBeCloseTo(before[key].button.width, 3)
    expect(after[key].button.height, `${state}: ${key} button height`).toBeCloseTo(before[key].button.height, 3)
  }
  expect(after.titlebar).toEqual(before.titlebar)
}

test('title-bar moon and settings controls stay centered across themes and interaction states', async () => {
  const isolatedProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'study-planner-titlebar-'))
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + isolatedProfile, '--host-resolver-rules=MAP * ~NOTFOUND'],
    cwd: process.cwd(),
    env: {
      ...process.env,
      APPDATA: isolatedProfile,
      LOCALAPPDATA: isolatedProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: 60_000
  })

  const neutral = { x: 8, y: 20 }
  try {
    await expect.poll(async () => (await app.windows()).some((candidate) => candidate.url().includes('index.html')), { timeout: 30_000 }).toBe(true)
    const page = (await app.windows()).find((candidate) => candidate.url().includes('index.html'))
    if (!page) throw new Error('Main window was not created')
    await page.setViewportSize({ width: 1180, height: 760 })
    await expect(page.locator('.action-bar')).toBeVisible({ timeout: 30_000 })
    const firstRunGuide = page.getByRole('heading', { name: '选择你的就读院校' })
    await expect(firstRunGuide).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: '暂不设置' }).click()
    await expect(firstRunGuide).toBeHidden()

    const html = page.locator('html')
    const themeButton = page.locator('.tb-theme-toggle')
    const settingsButton = page.locator('.settings-trigger')
    if ((await html.getAttribute('data-theme')) !== 'light') {
      await themeButton.click()
      await expect(html).toHaveAttribute('data-theme', 'light')
    }
    await page.mouse.move(neutral.x, neutral.y)
    await waitForTransition(page)

    for (const theme of ['light', 'dark'] as const) {
      if (theme === 'dark') {
        await themeButton.click()
        await expect(html).toHaveAttribute('data-theme', 'dark')
        await page.mouse.move(neutral.x, neutral.y)
        await waitForTransition(page)
      }

      const normal = await expectCentered(page, `${theme}-normal`)
      expect(normal.theme).toBe(theme)
      expect(Math.abs(normal.moon.button.x + normal.moon.button.width - normal.gear.button.x)).toBeCloseTo(4, 3)
      for (const control of [normal.moon, normal.gear]) {
        expect(control.button.width).toBe(30)
        expect(control.button.height).toBe(30)
        expect(control.padding).toBe('0px')
        expect(control.svg.width).toBe(20)
        expect(control.svg.height).toBe(20)
        expect(control.fontSize).toBe('20px')
        expect(control.iconWidth).toBe('20px')
        expect(control.iconHeight).toBe('20px')
      }
      expect(normal.moon.transform).toBe('none')
      expect(normal.gear.transform).toBe('none')
      expect(normal.gear.transformOrigin).toBe('10px 10px')

      // Theme button: real hover and real mouse-down without triggering its click handler.
      await themeButton.hover()
      await waitForTransition(page)
      const themeHover = await expectCentered(page, `${theme}-theme-hover`)
      expectSameTitlebarLayout(normal, themeHover, `${theme}-theme-hover`)
      expect(themeHover.moon.background).toBe('rgba(255, 255, 255, 0.16)')
      expect(themeHover.moon.transform).toBe('none')
      const themeBox = await themeButton.boundingBox()
      await page.mouse.move(themeBox!.x + themeBox!.width / 2, themeBox!.y + themeBox!.height / 2)
      await page.mouse.down()
      await waitForTransition(page)
      const themePressed = await expectCentered(page, `${theme}-theme-pressed`)
      expectSameTitlebarLayout(normal, themePressed, `${theme}-theme-pressed`)
      expect(themePressed.moon.background).toBe('rgba(255, 255, 255, 0.16)')
      expect(themePressed.moon.transform).toBe('none')
      await page.mouse.move(neutral.x, neutral.y)
      await page.mouse.up()
      await waitForTransition(page)
      await expect(html).toHaveAttribute('data-theme', theme)

      // Settings button: hover rotates in place, mouse-down rotates and scales in place.
      await settingsButton.hover()
      await waitForTransition(page)
      const gearHover = await expectCentered(page, `${theme}-gear-hover`)
      expectSameTitlebarLayout(normal, gearHover, `${theme}-gear-hover`)
      expect(gearHover.gear.background).toBe('rgba(255, 255, 255, 0.16)')
      expect(gearHover.gear.transform).not.toBe('none')
      expect(gearHover.gear.transformOrigin).toBe('10px 10px')
      const hoverMatrix = parseCssMatrix(gearHover.gear.transform)
      expect(Math.atan2(hoverMatrix.b, hoverMatrix.a) * 180 / Math.PI).toBeCloseTo(24, 1)
      expect(Math.hypot(hoverMatrix.a, hoverMatrix.b)).toBeCloseTo(1, 3)
      expect(hoverMatrix.e).toBeCloseTo(0, 4)
      expect(hoverMatrix.f).toBeCloseTo(0, 4)

      const gearBox = await settingsButton.boundingBox()
      await page.mouse.move(gearBox!.x + gearBox!.width / 2, gearBox!.y + gearBox!.height / 2)
      await page.mouse.down()
      await waitForTransition(page)
      const gearPressed = await expectCentered(page, `${theme}-gear-pressed`)
      expectSameTitlebarLayout(normal, gearPressed, `${theme}-gear-pressed`)
      expect(gearPressed.gear.background).toBe('rgba(255, 255, 255, 0.16)')
      expect(gearPressed.gear.transformOrigin).toBe('10px 10px')
      const pressedMatrix = parseCssMatrix(gearPressed.gear.transform)
      expect(Math.atan2(pressedMatrix.b, pressedMatrix.a) * 180 / Math.PI).toBeCloseTo(32, 1)
      expect(Math.hypot(pressedMatrix.a, pressedMatrix.b)).toBeCloseTo(0.9, 3)
      expect(pressedMatrix.e).toBeCloseTo(0, 4)
      expect(pressedMatrix.f).toBeCloseTo(0, 4)
      await page.mouse.move(neutral.x, neutral.y)
      await page.mouse.up()
      await waitForTransition(page)
      await expect(page.locator('.settings-dialog')).toHaveCount(0)
    }

    // Both controls still perform their original clicks.
    await settingsButton.click()
    await expect(page.locator('.settings-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-dialog')).toBeHidden()
    await themeButton.click()
    await expect(html).toHaveAttribute('data-theme', 'light')
  } finally {
    await app.close().catch(() => {})
  }
})
