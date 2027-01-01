import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

// 与 gen-frontier-feed.mjs 同步选择最新发布批次。懒加载单个文件，避免引入所有历史数据。
const frontierDir = path.join(rootDir, 'src/data/frontier-updates')
const latestFrontier = readdirSync(frontierDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)
if (!latestFrontier) throw new Error('缺少离线前沿批次')

/**
 * ★ V4.13（U1 修）：把 package.json 的 version 编译期注入为 `__APP_VERSION__`。
 *
 * 为什么用 define 而不是加一条 `app:getVersion` IPC 通道：
 *   ① 通道数是冻结契约（`INVOKE_CHANNELS` 25 / `EVENT_CHANNELS` 3 由 qa-v2-ipc 钉死，
 *      `V3_INVOKE_CHANNELS` 的具体数字由 qa-v4-ipc-disc 逐个断言）—— 为一行展示文本
 *      新增通道，等于让一处 UI 文案去驱动 IPC 契约的版本，是本末倒置；
 *   ② 版本号是**构建期常量**，不是运行期状态。electron-builder 打包时也读同一个
 *      package.json.version，所以「安装包版本」与「界面显示版本」天然同源，
 *      不存在主进程与渲染进程读到两个版本的可能。
 *
 * 代价：`vitest` 也走本配置，故测试环境下该常量同样可读（这也是护栏能断言它的原因）。
 * 类型声明见 `src/globals.d.ts`。
 */
const appVersion: string = (JSON.parse(readFileSync(path.resolve(rootDir, 'package.json'), 'utf8')) as { version: string }).version

/**
 * Vite 配置：三页入口（index.html 主窗口 + reminder.html 提醒小窗 + widget.html 桌面挂件）
 * base:'./' 保证 Electron loadFile 相对路径加载
 * vitest 配置内嵌：electron 模块在测试中别名到 tests/electron-stub.ts
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion)
  },
  build: {
    outDir: 'dist',
    manifest: true,
    rollupOptions: {
      input: {
        index: path.resolve(rootDir, 'index.html'),
        reminder: path.resolve(rootDir, 'reminder.html'),
        // V4.1 阶段 1：桌面挂件（透明置顶小窗）。产物 dist/widget.html 已被
        // electron-builder.yml 的 `dist/**` 白名单覆盖，无需额外配置。
        widget: path.resolve(rootDir, 'widget.html')
      }
    }
  },
  resolve: {
    alias: [
      { find: 'virtual:frontier-latest', replacement: path.join(frontierDir, latestFrontier) },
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
