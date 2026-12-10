/**
 * 批量背景图导入：4.4:1 居中最大化裁切 → 2360×536 JPEG(0.9) 铺白 → 写入主应用生效目录。
 *
 * 裁切口径与 lib/cropMath.js#initialCrop(PHOTO_RATIO) 一致：先按 4.4:1 取宽、
 * 高超限则按高反推宽，居中。photo 输出铺白底（JPEG 无透明，守 README 硬约定）。
 *
 * 落盘规则与 main.js#tool:saveCrop 逐条一致（先校验后碰磁盘 + 清同 stem 残留 + .tmp 原子写）。
 *
 * ===== 两种用法 =====
 *
 * A. 同一院校多张背景（推荐，配合主应用「刷新背景」轮播）：
 *      electron.exe --disable-gpu scripts/batch-photo.js <院校id> <图片文件夹>
 *    例：electron.exe --disable-gpu scripts/batch-photo.js bjtu "D:\背景\bjtu"
 *    → 文件夹内所有图片按文件名字母序依次导出为 <id>-photo-1.jpg / -2.jpg …
 *    → 序号从「该校已有最大序号 + 1」开始，绝不覆盖既有背景。
 *
 * B. 沿用内置 JOBS 表（每校一张，追加到该校下一序号）：
 *      electron.exe --disable-gpu scripts/batch-photo.js
 *
 * 运行（无窗口，跑完自动退出）：
 *   unset ELECTRON_RUN_AS_NODE; electron.exe --disable-gpu scripts/batch-photo.js ...
 */
'use strict'

const { app, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const { resolveSaveTarget, USER_IMAGE_EXTS, nextPhotoSeq } = require(path.join(__dirname, '..', 'lib', 'saveTarget'))

const APP_DIR = path.resolve(__dirname, '..')
const UNI_JSON = path.resolve(APP_DIR, '..', 'public', 'universities.json')
const APPDATA_DIR = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming')
const UNI_IMAGES_DIR = path.join(APPDATA_DIR, 'study-planner', 'uni-images')
const SRC_DIR = path.join(APP_DIR, '图片上传')

const PHOTO_RATIO = 1180 / 268 // 4.402985…
const OUT_W = 2360
const OUT_H = 536

/** 内置 JOBS（模式 B）：[文件名, 院校id, 说明] */
const JOBS = [
  ['3.jpg', 'sjtu', '交大门楼'],
  ['5F45BD11FD6D7E800A0546C8C58_CE6F38FD_1AB75.jpg', 'tsinghua', '二校门晚霞'],
  ['5FF3ADE4FEABE9E4895CE9824B0_C1C628CC_2F99F.jpg', 'beihang', '北航主楼'],
  ['9f28c224d8384f04a9f67348fdf80e83.jpg', 'hit', '哈工大门楼'],
  ['QQ20261001-213624.png', 'pku', '北大西门'],
  ['w700d1q75cms.jpg', 'zju', '浙大校门'],
  ['6e11767824144d4ab958d1c800d44d08.jpg', 'nudt', '国防科大校门'],
  ['QQ20261001-214541.png', 'bit', '北理工文体中心（据地标判断）'],
  ['v2-ddf1b5ac11c0c50959d20fd099f68eec_1440w.jpg', 'seu', '九龙湖图书馆折线桥（据地标判断）']
]

/** 归一化 stem（剥 .tmp），与 main.js#stemOf 一致 */
function stemOf(fileName) {
  const base = fileName.toLowerCase().endsWith('.tmp') ? fileName.slice(0, -4) : fileName
  return path.basename(base, path.extname(base)).toLowerCase()
}

function knownIds() {
  const raw = JSON.parse(fs.readFileSync(UNI_JSON, 'utf8'))
  const arr = Array.isArray(raw) ? raw : raw.universities || []
  return new Set(arr.map((u) => u && u.id).filter(Boolean))
}

/** 当前生效目录里的图片文件名（用于算下一序号；目录不存在返回空） */
function listDirImages() {
  if (!fs.existsSync(UNI_IMAGES_DIR)) return []
  return fs.readdirSync(UNI_IMAGES_DIR).filter((f) => !f.toLowerCase().endsWith('.tmp'))
}

/** 4.4:1 居中最大化裁切框（与 initialCrop 口径一致，整数化） */
function initialPhotoCrop(w, h) {
  let cw = w
  let ch = cw / PHOTO_RATIO
  if (ch > h) {
    ch = h
    cw = ch * PHOTO_RATIO
  }
  cw = Math.max(1, Math.floor(cw))
  ch = Math.max(1, Math.floor(ch))
  return { x: Math.floor((w - cw) / 2), y: Math.floor((h - ch) / 2), width: cw, height: ch }
}

/**
 * 处理并落盘一张。
 * @param {string} srcPath 源图绝对路径
 * @param {string} id 院校 id
 * @param {number|null} seq 背景序号（>=1 → <id>-photo-<seq>；null → 旧命名 <id>-photo）
 */
function processOne(srcPath, id, seq) {
  const img = nativeImage.createFromPath(srcPath)
  if (img.isEmpty()) throw new Error('解码失败（nativeImage 仅支持 PNG/JPG）')
  const { width: w, height: h } = img.getSize()
  const c = initialPhotoCrop(w, h)
  const cropped = img.crop(c)
  const out = cropped.resize({ width: OUT_W, height: OUT_H }, { quality: 'best' })
  const jpg = out.toJPEG(90)
  if (!jpg.length) throw new Error('JPEG 编码失败')

  const { stem, target } = resolveSaveTarget(UNI_IMAGES_DIR, id, 'photo', 'jpg', knownIds(), seq)
  fs.mkdirSync(UNI_IMAGES_DIR, { recursive: true })
  // 只清理「该序号」的其它扩展名残留 —— 绝不误删同校其它张背景
  for (const f of fs.readdirSync(UNI_IMAGES_DIR)) {
    if (stemOf(f) === stem) {
      try {
        fs.unlinkSync(path.join(UNI_IMAGES_DIR, f))
      } catch {
        /* 占用则交给 rename 覆盖 */
      }
    }
  }
  const tmp = `${target}.tmp`
  fs.writeFileSync(tmp, jpg)
  fs.renameSync(tmp, target)
  return { srcW: w, srcH: h, crop: c, bytes: jpg.length, target, fileName: path.basename(target) }
}

/** 文件夹内的图片文件（按字母序，保证多张导出顺序稳定可复现） */
function imagesIn(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => USER_IMAGE_EXTS.indexOf(path.extname(f).toLowerCase()) >= 0)
    .sort((a, b) => a.localeCompare(b))
}

app.whenReady().then(() => {
  const args = process.argv.slice(2)
  const lines = []
  let fail = 0
  let count = 0

  // ===== 模式 A：<院校id> <图片文件夹> → 同一院校多张背景 =====
  if (args.length >= 2) {
    const id = args[0]
    const dir = args[1]
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      console.error(`✗ 文件夹不存在：${dir}`)
      app.exit(1)
      return
    }
    const files = imagesIn(dir)
    if (!files.length) {
      console.error(`✗ 文件夹内没有受支持的图片：${dir}`)
      app.exit(1)
      return
    }
    let seq = nextPhotoSeq(listDirImages(), id) // 从该校已有最大序号 +1 开始，绝不覆盖
    lines.push(`模式 A：${id} ← ${dir}（${files.length} 张，起始序号 ${seq}）`)
    for (const file of files) {
      const src = path.join(dir, file)
      try {
        const r = processOne(src, id, seq)
        lines.push(`  ✓ ${r.fileName} ← ${file}（源 ${r.srcW}×${r.srcH} → 2360×536 ${(r.bytes / 1024).toFixed(0)}KB）`)
        seq++
        count++
      } catch (e) {
        fail++
        lines.push(`  ✗ ${file}：${e.message}`)
      }
    }
  } else {
    // ===== 模式 B：内置 JOBS（每校一张，追加到该校下一序号） =====
    lines.push(`模式 B：内置 JOBS（${JOBS.length} 张，各追加到该校下一序号）`)
    for (const [file, id, name] of JOBS) {
      const src = path.join(SRC_DIR, file)
      if (!fs.existsSync(src)) {
        fail++
        lines.push(`✗ ${name}(${id})：源文件不存在 ${file}`)
        continue
      }
      try {
        const seq = nextPhotoSeq(listDirImages(), id)
        const r = processOne(src, id, seq)
        lines.push(`✓ ${name}(${id}-photo-${seq}) ← ${file}（源 ${r.srcW}×${r.srcH} → 2360×536 ${(r.bytes / 1024).toFixed(0)}KB）`)
        count++
      } catch (e) {
        fail++
        lines.push(`✗ ${name}(${id})：${e.message}`)
      }
    }
  }

  console.log(lines.join('\n'))
  console.log(
    fail
      ? `\n完成：${count} 成功，${fail} 失败`
      : `\n完成：全部 ${count} 张成功 → ${UNI_IMAGES_DIR}\n提示：主应用点「重新读取图片」后，用「刷新背景」逐张切换。`
  )
  app.exit(fail ? 1 : 0)
})
