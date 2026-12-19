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
    args: ['.'],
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

    await page.getByRole('tab', { name: '课程表' }).click()
    await expect(page.getByText('课程表', { exact: true }).first()).toBeVisible()
    await capture(page, '02-home-timetable')
    await page.getByRole('tab', { name: '今日' }).click()

    await page.getByRole('button', { name: '设置' }).click()
    await expect(page.locator('.set-nav')).toBeVisible()
    for (const [index, pane] of ['general', 'appearance', 'university', 'calendar', 'widget', 'data', 'about'].entries()) {
      const nav = page.locator(`.set-nav [data-tab="${pane}"]`)
      await nav.click()
      await expect(nav).toHaveAttribute('aria-current', 'page')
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
    await page.getByRole('button', { name: '关闭' }).click()

    // 「新建计划 / 导入课表」同时出现在顶部操作条与左栏空状态里（见 TodaySchedulePane 的分层设计），
    // 把入口限定到 .action-bar，避免严格模式命中多个同名按钮。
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
    await capture(widget, 'desktop-widget')
    await widget.getByRole('button', { name: /快捷添加/ }).click()
    await widget.waitForTimeout(150)
    await capture(widget, 'desktop-widget-quick-add')
    await widget.keyboard.press('Escape')
    const collapse = widget.getByRole('button', { name: '折叠挂件' })
    if (await collapse.isVisible().catch(() => false)) {
      await collapse.click()
      await widget.waitForTimeout(450)
      await capture(widget, 'desktop-widget-collapsed')
    }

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
    args: ['.'],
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

