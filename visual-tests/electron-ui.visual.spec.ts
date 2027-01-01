import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const screenshotDir = path.resolve('artifacts/ui-screenshots')
const capture = async (page: import('@playwright/test').Page, name: string): Promise<void> => {
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), animations: 'disabled' })
}

test('capture the desktop UI screens', async () => {
  fs.mkdirSync(screenshotDir, { recursive: true })
  const isolatedProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'study-planner-visual-'))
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

  try {
    await expect.poll(async () => (await app.windows()).some((candidate) => candidate.url().includes('index.html')), { timeout: 30_000 }).toBe(true)
    const page = (await app.windows()).find((candidate) => candidate.url().includes('index.html'))
    if (!page) throw new Error('Main window was not created')
    await page.setViewportSize({ width: 1180, height: 760 })
    await expect(page.locator('.action-bar')).toBeVisible({ timeout: 30_000 })
    // 首次启动引导弹窗要等主进程读完 ui-prefs 才会挂载（App.tsx:452-465），
    // 不能只做一次 isVisible() 瞬时判断，否则弹窗晚到时会被漏掉并遮住后面的点击。
    const firstRunGuide = page.getByRole('heading', { name: '选择你的就读院校' })
    await expect(firstRunGuide).toBeVisible({ timeout: 15_000 })
    await capture(page, '00-first-run-school-guide')
    await page.getByRole('button', { name: '暂不设置' }).click()
    await expect(firstRunGuide).toBeHidden()
    await page.waitForTimeout(800)
    await capture(page, '01-home-today')

    const create = page.locator('.action-bar .primary')
    await create.hover()
    await expect(create).not.toHaveCSS('transform', 'none', { timeout: 1500 })
    await expect(page.locator('.action-bar .btn svg')).toHaveCount(3)
    const quote = page.locator('.hq-text')
    const original = await quote.innerText()
    await page.locator('.hq-btn[title="换一条格言"]').click()
    await expect(quote).not.toHaveText(original)
    await expect(quote).toHaveCSS('animation-name', 'quote-arrive')
    const favorite = page.locator('.hq-btn[aria-pressed]')
    const pressed = await favorite.getAttribute('aria-pressed')
    await favorite.press('Enter')
    await expect(favorite).toHaveAttribute('aria-pressed', String(pressed !== 'true'))
    await favorite.press('Enter')
    await expect(favorite).toHaveAttribute('aria-pressed', pressed!)
    const today = page.getByRole('tab', { name: '今日' })
    const timetable = page.getByRole('tab', { name: '课程表' })
    await today.focus()
    await page.keyboard.press('ArrowRight')
    await expect(timetable).toBeFocused()
    await expect(timetable).toHaveAttribute('aria-selected', 'true')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('Home')
    await expect(today).toBeFocused()
    await page.keyboard.press('End')
    await expect(timetable).toBeFocused()
    await expect.poll(() => timetable.evaluate(el => {
      const pill = el.parentElement!.querySelector('.seg-pill')!
      return Math.abs(pill.getBoundingClientRect().left - el.getBoundingClientRect().left)
    })).toBeLessThan(2)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(page.getByText('课程表', { exact: true }).first()).toBeVisible()
    await capture(page, '02-home-timetable')
    await page.getByRole('tab', { name: '今日' }).click()

    const settingsButton = page.getByRole('button', { name: '设置', exact: true })
    const gear = settingsButton.locator('svg').first()
    await settingsButton.hover()
    await expect(gear).not.toHaveCSS('transform', 'none', { timeout: 1500 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await settingsButton.hover()
    await expect(gear).not.toHaveCSS('transform', 'none')
    await settingsButton.click()
    await expect(page.locator('.set-nav .active .ic')).toHaveCSS('animation-name', 'settings-select')
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-dialog')).toBeHidden()
    await expect(settingsButton).toBeFocused()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await settingsButton.press('Enter')
    await expect(page.locator('.set-nav')).toBeVisible()
    const first = page.locator('.set-nav [data-tab="general"]')
    const last = page.locator('.set-nav [data-tab="about"]')
    await expect(page.locator('#page-gen [data-pane="data"], #page-gen [data-pane="about"]')).toHaveCount(0)
    await first.focus()
    await page.keyboard.press('End')
    await expect(last).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(last).toHaveAttribute('aria-current', 'page')
    await expect(last.locator('.ic')).toHaveCSS('animation-name', 'settings-select')
    await page.keyboard.press('ArrowDown')
    await expect(first).toBeFocused()
    await page.keyboard.press('Space')
    await expect(first).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('#page-gen [data-pane="general"]')).toHaveCount(2)
    await capture(page, 'settings-keyboard')
    for (const [index, pane] of ['general', 'appearance', 'university', 'calendar', 'widget', 'data', 'about'].entries()) {
      const nav = page.locator(`.set-nav [data-tab="${pane}"]`)
      await nav.click()
      await expect(nav).toHaveAttribute('aria-current', 'page')
      await expect.poll(() => page.locator('[data-pane-content]').evaluate(el => el.scrollTop)).toBe(0)
      if (pane === 'appearance') {
        const light = page.locator('[data-theme-choice="light"]')
        const dark = page.locator('[data-theme-choice="dark"]')
        await light.focus()
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('#opt-fixed')).toBeVisible()
        await expect(page.locator('.skin-demo .r .chip').first()).toBeVisible()
        await expect(page.locator('.mat-preview-card')).toBeVisible()
        await expect(page.locator('#page-skin .sec')).toHaveCount(4)
        await expect(page.locator('#page-skin').getByText('指定目录…', { exact: true })).toBeVisible()
        await expect(dark).toBeFocused()
        await expect(dark.locator('.tp-dot')).toHaveCSS('animation-name', 'settings-select')
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect(dark.locator('.tp-dot')).toHaveCSS('animation-name', 'settings-select')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await expect(dark).toHaveAttribute('aria-checked', 'true')
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
        await capture(page, 'settings-dark-keyboard')
        await page.keyboard.press('ArrowLeft')
        await expect(light).toHaveAttribute('aria-checked', 'true')
        const carousel = page.locator('#page-skin .set-row').filter({ hasText: '自动轮播背景' }).locator('input')
        const interval = page.locator('.background-action[aria-pressed="false"]').first()
        await expect(interval).toBeDisabled()
        await carousel.press('Space')
        await expect(interval).toBeEnabled()
        const choice = page.getByRole('button', { name: (await interval.innerText()).trim(), exact: true })
        await choice.press('Enter')
        await expect(choice).toHaveAttribute('aria-pressed', 'true')
        await carousel.press('Space')
        await expect(choice).toBeDisabled()
        await light.focus()
        await page.locator('[data-pane-content]').evaluate(el => { el.scrollTop = 0 })
      }
      await page.waitForTimeout(150)
      await capture(page, `settings-${String(index + 1).padStart(2, '0')}-${pane}`)
      const content = page.locator('.settings-dialog .content')
      const metrics = await content.evaluate((el) => ({ height: el.clientHeight, scrollHeight: el.scrollHeight }))
      if (metrics.scrollHeight > metrics.height + 80) {
        for (const [position, ratio] of [['middle', 0.5], ['bottom', 1]] as const) {
          await content.evaluate((el, value) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * value }, ratio)
          await page.waitForTimeout(100)
          await capture(page, `settings-${String(index + 1).padStart(2, '0')}-${pane}-${position}`)
        }
        await content.evaluate((el) => { el.scrollTop = 0 })
      }
    }
    const library = page.locator('.set-nav [data-tab="university"]')
    await library.click()
    const search = page.getByLabel('搜索校名', { exact: true })
    await search.fill('清华')
    await first.click()
    await expect(search).toBeHidden()
    await library.click()
    await expect(search).toBeVisible()
    await expect(search).toHaveValue('清华')
    await page.getByRole('button', { name: '关闭' }).click()

    // 「新建计划 / 导入课表」同时出现在顶部操作条与左栏空状态里（见 TodaySchedulePane 的分层设计），
    // 把入口限定到 .action-bar，避免严格模式命中多个同名按钮。
    await expect(page.locator('.settings-dialog')).toBeHidden()
    await capture(page, 'settings-return')
    // 在独立用户目录核对落盘结果，避免乐观渲染掩盖重复提交。
    const savedHex = () => page.evaluate(async () => {
      const api = (window as unknown as { api: { invoke(channel: string): Promise<{fixedColor?: {hex: string}}> } }).api
      return (await api.invoke('ui:getPrefs')).fixedColor?.hex
    })
    await settingsButton.click()
    const appearance = page.locator('[data-tab="appearance"]')
    await appearance.click()
    const purple = page.locator('.sw-card[data-hex="#660874"]')
    const green = page.locator('.sw-card[data-hex="#4D7C2C"]')
    const sample = page.locator('.skin-demo')
    const previewColor = () => sample.evaluate(el => getComputedStyle(el).getPropertyValue('--brand').trim())
    await expect(purple).toBeVisible()
    const schoolColor = await previewColor()
    await purple.click()
    await expect.poll(savedHex).toBe('#660874')
    await expect(purple).toHaveAttribute('aria-pressed', 'true')
    expect(await previewColor()).toBe(schoolColor)
    await green.press('Space')
    await expect.poll(savedHex).toBe('#4D7C2C')
    await expect(green).toBeFocused()
    const fixed = page.getByRole('radio', { name: /固定色/ })
    const follow = page.getByRole('radio', { name: /跟随今日院校标准色/ })
    await fixed.press('ArrowUp')
    await expect(follow).toBeChecked()
    await follow.press('ArrowDown')
    await expect(fixed).toBeChecked()
    await expect(green).toHaveAttribute('aria-pressed', 'true')
    expect(await previewColor()).toBe(schoolColor)
    await sample.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await capture(page, 'settings-palette')
    await page.locator('#opt-fixed .btn-add').click()
    const selected = page.locator('.sw-card[aria-pressed="true"]')
    await expect.poll(savedHex).toBe(schoolColor)
    const customHex = await savedHex()
    await expect(selected).toHaveAttribute('data-hex', customHex!)
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-dialog')).toBeHidden()
    // 当天院校标准色可能与内置色相同，额外覆盖一个确定不在内置列表中的历史选择。
    await page.evaluate(async () => {
      const api = (window as unknown as { api: { invoke(channel: string, patch: unknown): Promise<unknown> } }).api
      await api.invoke('ui:setPrefs', {
        colorMode: 'fixed',
        fixedColor: { hex: '#146C61', deep: '#124D46', c2: '#378375', tint: '#E6F4F0', name: '测试青', src: '测试' }
      })
    })
    await settingsButton.click()
    await appearance.click()
    await expect(selected).toHaveAttribute('data-hex', '#146C61')
    await expect(selected).toContainText('测试青')
    await follow.check()
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-dialog')).toBeHidden()
    const actionBar = page.locator('.action-bar')
    await actionBar.getByRole('button', { name: /新建计划/ }).click()
    await expect(page.getByRole('heading', { name: '新建条目' })).toBeVisible()
    await capture(page, 'plan-create-weekly-default')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await capture(page, 'plan-create-validation-errors')
    await page.getByText('仅一次', { exact: true }).click()
    await capture(page, 'plan-create-once-date')
    await page.keyboard.press('Escape')

    await actionBar.getByRole('button', { name: '导入课表' }).click()
    await expect(page.getByText('导入课表 · 结构化解析')).toBeVisible()
    await capture(page, 'import-course-dialog')
    await page.keyboard.press('Escape')

    await actionBar.getByRole('button', { name: '导入日程' }).click()
    await expect(page.getByText('导入日程 · 提取时间安排')).toBeVisible()
    await capture(page, 'import-document-wizard')
    await page.keyboard.press('Escape')
    await expect(page.getByText('导入日程 · 提取时间安排')).toBeHidden()

    await page.evaluate(async () => {
      const api = (window as Window & {
        api?: { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> }
      }).api
      if (!api) throw new Error('The preload API is unavailable')
      await api.invoke('widget:show')
    })
    await expect.poll(async () => (await app.windows()).some((candidate) => candidate.url().includes('widget.html')), { timeout: 15_000 }).toBe(true)
    const widget = (await app.windows()).find((candidate) => candidate.url().includes('widget.html'))
    if (!widget) throw new Error('Widget window was not created')
    await widget.waitForLoadState('domcontentloaded')
    await widget.waitForTimeout(600)
    await widget.emulateMedia({ reducedMotion: 'reduce' })
    await expect(widget.locator('.w53-card')).toHaveCSS('animation-duration', '0.2s')
    await capture(widget, 'desktop-widget')

    const expandedCard = widget.locator('.w53-card')
    const collapsedCard = widget.locator('.w53-collapsed')
    await expandedCard.evaluate(el => el.setAttribute('data-test-prelaid', 'expanded'))
    await collapsedCard.evaluate(el => el.setAttribute('data-test-prelaid', 'collapsed'))
    await expect(collapsedCard).toBeHidden()
    await widget.getByRole('button', { name: '收起挂件', exact: true }).click()
    await expect(expandedCard).toBeHidden()
    await expect(collapsedCard).toBeVisible()
    await expect(collapsedCard).toHaveAttribute('data-test-prelaid', 'collapsed')
    await expect(expandedCard.locator('..')).toHaveAttribute('inert', '')
    await widget.getByRole('button', { name: '展开挂件', exact: true }).click()
    await expect(expandedCard).toBeVisible()
    await expect(collapsedCard).toBeHidden()
    await expect(expandedCard).toHaveAttribute('data-test-prelaid', 'expanded')
    await expect(expandedCard.getByRole('button', { name: '主界面' })).toBeInViewport()


    // 挂件发起的新请求应能重定向已打开的设置，不影响下次从主窗口进入。
    const widgetSettings = widget.getByRole('button', { name: '打开设置' })
    const pane = page.locator('[data-pane-content]')
    await widgetSettings.click()
    await expect(page.locator('#sec-widget')).toBeVisible()
    await appearance.click()
    await expect(pane).toHaveAttribute('data-active', 'appearance')
    await widgetSettings.click()
    await expect(pane).toHaveAttribute('data-active', 'widget')
    await library.click()
    await search.fill('清华')
    await widgetSettings.click()
    await expect(pane).toHaveAttribute('data-active', 'widget')
    await library.click()
    await expect(search).toHaveValue('清华')
    await page.locator('.set-close').click()
    await expect(page.locator('.settings-dialog')).toBeHidden()
    await settingsButton.click()
    await expect(pane).toHaveAttribute('data-active', 'general')
    await page.locator('.set-close').click()
    await expect(page.locator('.settings-dialog')).toBeHidden()

    await widget.getByRole('button', { name: /快捷添加/ }).click()
    await widget.waitForTimeout(150)
    await capture(widget, 'desktop-widget-quick-add')
    await widget.keyboard.press('Escape')
    const collapse = widget.getByRole('button', { name: '收起挂件' })
    await collapse.click()
    await expect(widget.getByRole('button', { name: '展开挂件' })).toBeVisible()
    await expect(widget.locator('.w53-collapsed')).toHaveCSS('animation-duration', '0.12s')
    await capture(widget, 'desktop-widget-collapsed')

    await app.evaluate(({ BrowserWindow }) => {
      const reminder = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().includes('reminder.html'))
      if (!reminder) throw new Error('Reminder window was not created')
      reminder.setContentSize(380, 110)
      reminder.showInactive()
      reminder.webContents.send('reminder:show', {
        id: 'visual-review-reminder',
        firedAt: new Date().toISOString(),
        lines: [{
          entryId: 'visual-review-entry',
          title: '视觉审查示例课程',
          timeText: '14:00-16:00（10 分钟后开始）',
          kind: 'advance',
          startTime: '14:00',
          endTime: '16:00',
          leadText: '10 分钟后'
        }]
      })
    })
    const reminder = (await app.windows()).find((candidate) => candidate.url().includes('reminder.html'))
    if (!reminder) throw new Error('Reminder window was not found')
    await reminder.waitForTimeout(500)
    await capture(reminder, 'reminder-window')
  } finally {
    await app.close()
    fs.rmSync(isolatedProfile, { recursive: true, force: true })
  }
})

test('capture the university image cropper', async () => {
  fs.mkdirSync(screenshotDir, { recursive: true })
  const isolatedProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'study-planner-cropper-visual-'))
  const repoRoot = process.cwd()
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + isolatedProfile, '--host-resolver-rules=MAP * ~NOTFOUND'],
    cwd: path.join(repoRoot, 'uni-image-cropper'),
    env: {
      ...process.env,
      APPDATA: isolatedProfile,
      LOCALAPPDATA: isolatedProfile,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true'
    },
    timeout: 60_000
  })

  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '院校图片裁切工具' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#steps')).toBeVisible()
    await page.waitForTimeout(500)
    await capture(page, 'university-image-cropper')
  } finally {
    await app.close()
    fs.rmSync(isolatedProfile, { recursive: true, force: true })
  }
})

