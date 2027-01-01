import { _electron as electron, expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('更新弹窗支持取消和重试，二次确认前不请求安装', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-update-ui-'))
  const app = await electron.launch({
    args: [process.env.PLANNER_UPDATE_TEST_BUILD || '.', '--user-data-dir=' + root, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TMP: root, TEMP: root }
  })
  try {
    const page = await app.firstWindow()
    await page.getByText('暂不设置', { exact: true }).click()
    const digest = 'sha256:' + createHash('sha256').update('test-only').digest('hex')
    await app.evaluate(({ ipcMain, net }, digest) => {
      // 完全替换安装通道，即使误触也不启动系统进程。
      ipcMain.removeHandler('online:installAppUpdate')
      ipcMain.handle('online:installAppUpdate', () => {
        throw new Error('测试已拦截安装请求')
      })
      let count = 0
      net.fetch = async (input, init) => {
        if (String(input).endsWith('/releases/latest')) {
          return Response.json({
            tag_name: 'v99.0.0', html_url: 'https://github.com/YoreEcho/study-planner/releases/tag/v99.0.0',
            assets: [{ name: 'study-planner-setup-99.0.0.exe', size: 9, digest, browser_download_url: 'https://github.com/YoreEcho/study-planner/releases/download/v99.0.0/study-planner-setup-99.0.0.exe' }]
          })
        }
        if (String(input) !== 'https://github.com/YoreEcho/study-planner/releases/download/v99.0.0/study-planner-setup-99.0.0.exe') throw new Error('离线测试')
        if (count++) return new Response('test-only')
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('test'))
            init?.signal?.addEventListener('abort', () => controller.error(new Error('cancelled')))
          }
        }))
      }
      globalThis.fetch = net.fetch as unknown as typeof fetch
    }, digest)
    await page.evaluate(() => window.api!.invoke('online:checkAppUpdate'))
    const dialog = page.locator('.app-update-dialog')
    const button = (name: string) => dialog.getByRole('button', { name, exact: true })
    await button('下载更新').click()
    await expect(dialog).toContainText('44%')
    await button('取消下载').press('Enter')
    await button('下载更新').click()
    await button('安装更新').click()
    await expect(dialog).toContainText('即将退出应用')
    await expect(dialog).toContainText('尚未验证发布者的数字签名')
    await expect(dialog).not.toContainText('测试已拦截安装请求')
    await button('取消').click()
    await button('安装更新').click()
    await page.screenshot({ path: 'artifacts/ui-screenshots/update-confirmation.png', animations: 'disabled' })
    await button('确认安装并退出').press('Enter')
    await expect(dialog).toContainText('测试已拦截安装请求')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('设置页显示 GitHub 限流、重试时间与官方入口，退避时重复检查不出网', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-limited-'))
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + root, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: { ...process.env, APPDATA: root, LOCALAPPDATA: root, TMP: root, TEMP: root }
  })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ net, ipcMain }) => {
      ipcMain.removeHandler('online:installAppUpdate')
      ipcMain.removeHandler('online:downloadAppUpdate')
      process.env.SP_TEST_CALLS = '0'
      net.fetch = async (input) => {
        const url = typeof input === 'string' ? input : input.url
        if (url !== 'https://api.github.com/repos/YoreEcho/study-planner/releases/latest') throw Error('隔离环境离线')
        process.env.SP_TEST_CALLS = String(Number(process.env.SP_TEST_CALLS) + 1)
        return new Response('API rate limit exceeded', { status: 403, headers: { 'retry-after': '90' } })
      }
      globalThis.fetch = async () => { throw Error('附件通道离线') }
    })
    await page.getByText('暂不设置', { exact: true }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.set-nav [data-tab="about"]').click()
    const check = page.getByRole('button', { name: '检查更新', exact: true })
    await check.click()
    await expect(page.getByText(/GitHub 接口限流.*后重试/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: '打开官方发布页' })).toBeVisible()
    await check.click()
    expect(await app.evaluate(() => process.env.SP_TEST_CALLS)).toBe('1')
    await page.screenshot({ path: 'artifacts/ui-screenshots/update-rate-limit.png' })
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
