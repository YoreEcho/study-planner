import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './visual-tests',
  testMatch: '**/*.visual.spec.ts',
  outputDir: './artifacts/playwright-results',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: 'list',
  use: {
    trace: 'retain-on-failure'
  }
})
