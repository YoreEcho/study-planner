import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FrontierUpdateDataset } from '../src/types'

test('离线前沿按当前专业读取发行快照，切换后不显示上一专业的内容', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-frontier-'))
  const batch: FrontierUpdateDataset = JSON.parse(fs.readFileSync('public/frontier-feed.json', 'utf8')).updates
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + root, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TMP: root, TEMP: root }
  })
  try {
    const page = await app.firstWindow()
    await page.getByText('暂不设置', { exact: true }).click()
    await page.setViewportSize({ width: 1050, height: 680 })
    const rail = page.getByRole('button', { name: '切换到前沿方向卡' })
    await rail.click()
    for (const code of ['0810', '0811', '0804', '0803', '0805', '0809', '0835', '1405', '0810']) {
      await page.evaluate(code => {
        const api = (window as unknown as { api: { invoke(channel: string, arg: unknown): Promise<unknown> } }).api
        return api.invoke('disc:switch', { code })
      }, code)
      await expect(page.locator('h3').filter({ hasText: '领域前沿方向' })).toContainText(code)
      if (['0803', '0805', '0809', '0835', '1405'].includes(code)) {
        const lib = JSON.parse(fs.readFileSync('public/universities-' + code + '.json', 'utf8'))
        type PilotRow = { id: string; strengths: string[]; fieldStatus: { strengths: unknown } }
        const rows = await page.evaluate(async () => {
          const api = (window as unknown as { api: { invoke(channel: string): Promise<PilotRow[]> } }).api
          return (await api.invoke('uni:list')).map(({ id, strengths, fieldStatus }) =>
            ({ id, strengths, proof: fieldStatus.strengths }))
        })
        expect(rows).toEqual(lib.universities.map(({ id, strengths, fieldStatus }: PilotRow) =>
          ({ id, strengths, proof: fieldStatus.strengths })))
        const buttons = page.locator('.fr-seg button')
        await expect(buttons.last()).toHaveText('方向 3')
        await buttons.last().click()
        for (const dir of lib.fieldDirections) await expect(page.getByText(dir.name, { exact: true }).first()).toBeVisible()
        await buttons.first().click()
        if (code === '1405') {
          await page.getByRole('button', { name: '设置', exact: true }).click()
          await page.locator('.set-nav [data-tab="university"]').click()
          const pane = page.locator('#page-lib')
          await expect(pane.getByText('软科 2026', { exact: true }).first()).toBeVisible()
          await expect(pane.locator('tbody').first()).toContainText('待核实')
          await expect(pane.locator('tbody').first()).not.toContainText('不参与')
          await expect(pane.locator('tbody').first()).not.toContainText('未参评')
          await expect(pane.locator('tbody').first().getByText('未公布或不适用', { exact: true })).toHaveCount(lib.universities.length)
          await expect(pane.getByText(/试点库/).first()).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(page.locator('.settings-dialog')).toBeHidden()
        }
      }
      const expected = batch.items.filter(row => row.disciplineCodes.includes(code))
      const links = page.locator('.fr-title')
      await expect(links).toHaveCount(expected.length)
      expect((await links.allTextContents()).sort()).toEqual(expected.map(row => row.title).sort())
      if (expected.length) {
        const newest = expected.map(row => row.publishedAt).sort().at(-1)!
        await expect(page.locator('.fr-latest, .fr-stale')).toHaveAttribute('title', '内置数据 · 最新发表 ' + newest)
      } else await expect(page.locator('.fr-empty')).toHaveText('本期暂无更新')
      expect(await page.locator('.fr-head').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: 'artifacts/ui-screenshots/frontier-offline.png' })
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
