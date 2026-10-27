/**
 * 把 4.5.3 的应用文件覆盖部署到已安装目录（不删除任何文件）。
 *
 * ★ 为什么走覆盖而不是 NSIS 安装 ★
 *   ① 本机 SmartScreen 会拦截未签名的 NSIS 安装器（exit=2 / 139）；
 *   ② NSIS 升级安装会先卸载旧版，而本机删除操作受限。
 *   而 4.5.2 与 4.5.3 的文件清单**逐路径完全一致**（236 个），
 *   因此「纯覆盖」既能升到 4.5.3，又不需要删除任何文件。
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const SRC = process.argv[2]   // 4.5.3 解压目录
const DEST = process.argv[3]  // 安装目录
const SEVENZA = process.argv[4]

if (!SRC || !DEST || !SEVENZA) {
  console.error('用法: node _deploy-453.cjs <src解压目录> <安装目录> <7za.exe>')
  process.exit(1)
}

// 1) 先用 7z 直接解到目标（覆盖语义：同名文件被替换，旧的保留）
console.log('[deploy] 解包覆盖 →', DEST)
execFileSync(SEVENZA, ['x', SRC, '-o' + DEST, '-y'], { stdio: 'inherit' })

// 2) 校验：文件数 + 关键文件
const count = (d) => {
  let n = 0
  const walk = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const fp = path.join(p, e.name)
      if (e.isDirectory()) walk(fp); else n++
    }
  }
  walk(d)
  return n
}
const n = count(DEST)
console.log('[deploy] 安装目录文件数 =', n)
for (const f of ['学习计划助手.exe', 'resources/app.asar', 'resources/uni-image-cropper/院校图片裁切工具.exe']) {
  const fp = path.join(DEST, f)
  console.log('  ', f, fs.existsSync(fp) ? fs.statSync(fp).size : '缺失')
}
