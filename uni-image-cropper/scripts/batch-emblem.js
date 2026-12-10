/**
 * 批量校徽导入：识别结果由主理人人工读图给出（含中文校名文字），
 * 本脚本只负责「自动框选 → 导出 512×512 PNG → 写入主应用生效目录」。
 *
 * 管线（与 GUI 的「自动框选」完全同源）：
 *   nativeImage 解码 → toBitmap()(BGRA) → AutoCrop.alphaFromImage(掩膜)
 *   → AutoCrop.autoCrop(1:1 框) → img.crop → resize(512²) → toPNG → 落盘
 *
 * BGRA 直传 alphaFromImage 的正确性：alpha 恒在第 4 字节；RGB 欧氏距离在
 * R/B **整体互换**下不变（背景采样与前景像素同步互换），掩膜结果与 RGBA 口径完全一致。
 *
 * 落盘规则与 main.js#tool:saveCrop 逐条一致：
 *   resolveSaveTarget 白名单校验 → mkdir → 清同 stem 残留 → .tmp 原子写 → rename。
 *
 * 运行（无窗口，跑完自动退出）：
 *   unset ELECTRON_RUN_AS_NODE; electron.exe --disable-gpu scripts/batch-emblem.js
 */
'use strict'

const { app, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const AutoCrop = require(path.join(__dirname, '..', 'lib', 'autoCrop'))
const { resolveSaveTarget } = require(path.join(__dirname, '..', 'lib', 'saveTarget'))

const APP_DIR = path.resolve(__dirname, '..')
const UNI_JSON = path.resolve(APP_DIR, '..', 'public', 'universities.json')
const APPDATA_DIR = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming')
const UNI_IMAGES_DIR = path.join(APPDATA_DIR, 'study-planner', 'uni-images')
const SRC_DIR = path.join(APP_DIR, '图片上传')

/** [文件名, 院校id, 校名]——id 必须命中主应用清单（resolveSaveTarget 白名单会再校验一次） */
const JOBS = [
  ['2F02A66E31BF084FE340463BB47_B9A95F73_185BC.jpg', 'tsinghua', '清华大学'],
  ['57D27904249F54AA06F37303250_0A1A9446_D3C7.jpg', 'beihang', '北京航空航天大学'],
  ['62D33DC991763E1D2AA3C651788_90FB792A_AD29.jpg', 'ustc', '中国科学技术大学'],
  ['05815E603799A29D53DDB1E0FAF_557A7220_102AD.png', 'bupt', '北京邮电大学'],
  ['logo.e85b920df15a055ad9bc.png', 'zju', '浙江大学'],
  ['QQ20261001-210724.png', 'xidian', '西安电子科技大学'],
  ['QQ20261001-211116.png', 'nudt', '国防科技大学'],
  ['QQ20261001-211451.png', 'seu', '东南大学'],
  ['QQ20261001-211900.png', 'bit', '北京理工大学'],
  ['QQ20261001-212941.png', 'ucas', '中国科学院大学'],
  ['ecc8f7fc7d21e90ce32a95f234a05a7f1488504649.png', 'uestc', '电子科技大学']
]

/** 取 `<stem>.<ext>` 的归一化 stem（剥 .tmp），与 main.js#stemOf 一致 */
function stemOf(fileName) {
  const base = fileName.toLowerCase().endsWith('.tmp') ? fileName.slice(0, -4) : fileName
  return path.basename(base, path.extname(base)).toLowerCase()
}

/** 主应用院校 id 集合（每次现读，与 main.js#knownUniversityIds 一致） */
function knownIds() {
  const raw = JSON.parse(fs.readFileSync(UNI_JSON, 'utf8'))
  const arr = Array.isArray(raw) ? raw : raw.universities || []
  return new Set(arr.map((u) => u && u.id).filter(Boolean))
}

function processOne(srcPath, id) {
  const img = nativeImage.createFromPath(srcPath)
  if (img.isEmpty()) throw new Error('解码失败（nativeImage 仅支持 PNG/JPG）')
  const { width: w, height: h } = img.getSize()

  // 自动框选（与 GUI「自动框选」同一纯函数）
  const px = img.toBitmap()
  const alpha = AutoCrop.alphaFromImage(px, w, h)
  const crop = AutoCrop.autoCrop(alpha, w, h)
  if (!(crop.w >= 1)) throw new Error('自动框选失败（无前景或尺寸为 0）')

  // 裁切 + 缩放 + 编码
  const cropped = img.crop({ x: crop.x, y: crop.y, width: crop.w, height: crop.h })
  const out = cropped.resize({ width: 512, height: 512 }, { quality: 'best' })
  const png = out.toPNG()
  if (!png.length) throw new Error('PNG 编码失败')

  // 落盘：校验 → mkdir → 清同 stem 残留 → 原子写（顺序与 saveCrop 一致，先校验后碰磁盘）
  const { stem, target } = resolveSaveTarget(UNI_IMAGES_DIR, id, 'emblem', 'png', knownIds())
  fs.mkdirSync(UNI_IMAGES_DIR, { recursive: true })
  for (const f of fs.readdirSync(UNI_IMAGES_DIR)) {
    if (stemOf(f) === stem) {
      try { fs.unlinkSync(path.join(UNI_IMAGES_DIR, f)) } catch { /* 占用则交给 rename 覆盖 */ }
    }
  }
  const tmp = `${target}.tmp`
  fs.writeFileSync(tmp, png)
  fs.renameSync(tmp, target)

  return { srcW: w, srcH: h, crop, bytes: png.length, target }
}

app.whenReady().then(() => {
  const lines = []
  let fail = 0
  for (const [file, id, name] of JOBS) {
    const src = path.join(SRC_DIR, file)
    if (!fs.existsSync(src)) {
      fail++
      lines.push(`✗ ${name}(${id})：源文件不存在 ${file}`)
      continue
    }
    try {
      const r = processOne(src, id)
      const ratio = Math.round((r.crop.w / Math.min(r.srcW, r.srcH)) * 100)
      lines.push(
        `✓ ${name}(${id}) 源 ${r.srcW}×${r.srcH} → 框 (${r.crop.x},${r.crop.y}) ${r.crop.w}×${r.crop.h} [占短边 ${ratio}%] → ${(r.bytes / 1024).toFixed(0)}KB`
      )
    } catch (e) {
      fail++
      lines.push(`✗ ${name}(${id})：${e.message}`)
    }
  }
  console.log(lines.join('\n'))
  console.log(fail ? `\n完成：${JOBS.length - fail}/${JOBS.length} 成功，${fail} 失败` : `\n完成：全部 ${JOBS.length} 张成功 → ${UNI_IMAGES_DIR}`)
  app.exit(fail ? 1 : 0)
})
