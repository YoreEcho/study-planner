/**
 * CSP 静态守卫（node:test，零第三方依赖）
 *
 * 为什么需要这个测试：渲染层加载图片走的是
 *     createImageBitmap(await (await fetch(cropimg://…)).blob())
 * 而 **`fetch()` 受 `connect-src` 管辖，不受 `img-src` 管辖**。
 * 早期版本把 `cropimg:` 只写进了 `img-src`，`connect-src` 缺失 → 回退 `default-src 'self'`
 * → 所有 `cropimg://` 请求在协议层之前就被拒 → **工具完全无法加载任何图片**（E-4）。
 * 这个缺陷只在真实启动 + 真实加载图片时才暴露，光看"窗口起没起来"的冒烟查不出来，
 * 因此用静态断言把它钉住。
 *
 * 运行：
 *   C:\Users\32573\.workbuddy\binaries\node\versions\22.22.2-3\node.exe --test <本文件>
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
const RENDERER = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8')

/** 解析 CSP 字符串 → { 指令名: [值...] } */
function parseCsp(csp) {
  const out = {}
  for (const part of csp.split(';')) {
    const bits = part.trim().split(/\s+/).filter(Boolean)
    if (bits.length) out[bits[0].toLowerCase()] = bits.slice(1)
  }
  return out
}

const metaRe = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i
const m = metaRe.exec(HTML)

test('index.html 声明了 CSP，且包含 connect-src', () => {
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  assert.ok(csp['connect-src'], 'CSP 缺少 connect-src（会回退到 default-src）')
})

test('CSP 的 connect-src 显式允许 cropimg:（fetch 加载图片的唯一通道 · E-4 回归）', () => {
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  const connect = csp['connect-src'] || []
  assert.ok(
    connect.includes('cropimg:'),
    `connect-src 必须显式包含 cropimg:，当前为 [${connect.join(' ')}]；` +
      '注意 img-src 不覆盖 fetch()，只写 img-src 会导致图片完全无法加载'
  )
})

test('CSP 的 img-src 仍允许 cropimg:（<img> 路径同样需要）', () => {
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  assert.ok((csp['img-src'] || []).includes('cropimg:'))
})

test('渲染层仍用 fetch 加载图片 → 上面对 connect-src 的断言不可删', () => {
  // 若将来改为 <img src> / createImageBitmap(file) 等不经 fetch 的路径，这条会失败，
  // 提醒维护者重新评估 connect-src 是否仍必需（而不是把断言删掉就当没事）。
  assert.match(
    RENDERER,
    /await fetch\(\s*api\.toCropUrl\(/,
    'renderer.js 应仍通过 fetch(api.toCropUrl(...)) 加载图片'
  )
})

test('CSP script-src 仍不含通配符 / unsafe-inline（保持最小权限）', () => {
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  const script = csp['script-src'] || []
  assert.ok(!script.includes('*'), 'script-src 不应包含通配符')
  assert.ok(!script.includes("'unsafe-inline'"), "script-src 不应包含 'unsafe-inline'")
})

test('CSP 已回收 AI 抠图时期的放松项（抠图功能已下线，留着就是无谓攻击面）', () => {
  // 这些项当初是为 onnxruntime-web / protobufjs 开的：wasm 编译要 wasm-unsafe-eval、
  // protobufjs 用 new Function 要 unsafe-eval、worker 与动态模块要 blob:。
  // 功能下线后必须同步回收 —— 断言写成"必须不存在"，防止将来有人手滑加回来。
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  const script = csp['script-src'] || []
  assert.ok(!script.includes("'wasm-unsafe-eval'"), 'script-src 不应再含 wasm-unsafe-eval')
  assert.ok(!script.includes("'unsafe-eval'"), 'script-src 不应再含 unsafe-eval')
  for (const d of ['script-src', 'img-src', 'connect-src', 'worker-src', 'child-src']) {
    assert.ok(!(csp[d] || []).includes('blob:'), `${d} 不应再含 blob:`)
  }
  assert.ok(!(csp['connect-src'] || []).includes('rmbg:'), 'connect-src 不应再含 rmbg:')
  assert.ok(!csp['worker-src'], 'worker-src 指令应整条移除')
  assert.ok(!csp['child-src'], 'child-src 指令应整条移除')
})

test('index.html 不再加载 AI 抠图相关脚本（assets/rmbg.bundle.js）', () => {
  // 注意：lib/autoCrop.js 是纯本地算法（自动框选），与 AI 抠图无关，允许加载 —— 不在禁用范围
  assert.doesNotMatch(HTML, /rmbg\.bundle\.js/, 'index.html 不应再引用 assets/rmbg.bundle.js')
  assert.doesNotMatch(HTML, /id="btnRmbg"/, 'index.html 不应再有 AI 抠图按钮')
})

test('渲染层不再引用 AI 抠图（window.__RMbg / rmbgOverlay / rmbg 状态）', () => {
  // window.AutoCrop 是自动框选（纯本地算法），允许引用 —— 不在禁用范围
  for (const pat of [/__RMbg/, /rmbgOverlay/, /state\.rmbg/]) {
    assert.doesNotMatch(RENDERER, pat, `renderer.js 不应再出现 ${pat}`)
  }
})

test('渲染层已提供删除通道：调用 api.deleteImage 且带 id/kind/file', () => {
  assert.match(RENDERER, /api\.deleteImage\(/, 'renderer.js 应调用 api.deleteImage 删除已保存图片')
  assert.match(RENDERER, /renderSavedList/, 'renderer.js 应渲染「已保存到主应用的图」列表')
})

test('CSP 仍未放开任何 http(s) 远端 / script unsafe-inline（最小权限不回归）', () => {
  assert.ok(m, '未找到 Content-Security-Policy meta')
  const csp = parseCsp(m[1])
  const script = csp['script-src'] || []
  assert.ok(!script.includes("'unsafe-inline'"), "script-src 不应含 'unsafe-inline'")
  for (const [directive, values] of Object.entries(csp)) {
    for (const v of values) {
      assert.ok(!/^https?:/i.test(v), `${directive} 不应含 http(s) 远端：${v}`)
    }
  }
})
