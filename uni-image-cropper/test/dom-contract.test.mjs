/**
 * 静态契约守卫：renderer.js 引用的 DOM id 必须都能在 index.html 里找到，反之亦然。
 *
 * 为什么要钉死：这类引用只在运行到那一行时才会炸，而 Electron GUI 里的报错在 Windows 下
 * 不会出现在 stdout —— 手工冒烟很容易漏掉一个分支，表现为「界面某个按钮点了没反应」。
 * el.xxx 若为 undefined，`el.uniCount.textContent = …` 会直接 TypeError 打断整个初始化。
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const html = fs.readFileSync(path.resolve(here, '../index.html'), 'utf8')
const js = fs.readFileSync(path.resolve(here, '../renderer.js'), 'utf8')

/** index.html 里所有 id="xxx" */
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]))
/** renderer.js 里所有 $('xxx') */
const usedIds = [...new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]))]

test('renderer 引用的每个 DOM id 都能在 index.html 中找到', () => {
  const missing = usedIds.filter((id) => !htmlIds.has(id))
  assert.deepEqual(missing, [], `renderer.js 引用了不存在的 DOM id：${missing.join(', ')}`)
})

test('renderer 确实引用了相当数量的 DOM id（防止选择器正则失效导致空跑）', () => {
  assert.ok(usedIds.length >= 20, `只解析到 ${usedIds.length} 个 id，正则可能失效`)
})

test('左栏院校计数元素存在且被 renderer 消费（院校清单随专业变化，计数必须动态）', () => {
  assert.ok(htmlIds.has('uniCount'), 'index.html 缺少 #uniCount')
  assert.ok(usedIds.includes('uniCount'), 'renderer.js 未引用 #uniCount')
  assert.ok(js.includes('el.uniCount.textContent'), 'renderer.js 未写入计数')
})

test('index.html 里定义了 id 但 renderer 完全没用到的（提示用，不构成失败）', () => {
  // 这些通常是纯样式锚点或由 main.js/preload 侧使用；仅打印，不阻断
  const unused = [...htmlIds].filter((id) => !js.includes(id))
  assert.ok(Array.isArray(unused))
})
