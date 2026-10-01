import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Vite 配置：双页入口（index.html 主窗口 + reminder.html 提醒小窗）
 * base:'./' 保证 Electron loadFile 相对路径加载
 * vitest 配置内嵌：electron 模块在测试中别名到 tests/electron-stub.ts
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        index: path.resolve(rootDir, 'index.html'),
        reminder: path.resolve(rootDir, 'reminder.html')
      }
    }
  },
  resolve: {
    alias: [
      // 测试环境将 electron 指向替身，纯核心模块（ruleEngine/courseTableParser/scheduler）可被 vitest 加载
      { find: /^electron$/, replacement: path.resolve(rootDir, 'tests/electron-stub.ts') }
    ]
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
})
