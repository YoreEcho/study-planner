/**
 * 扫描「图片上传/」下所有图片的分辨率与文件大小（客观画质指标，不读像素内容）。
 * 运行：unset ELECTRON_RUN_AS_NODE; electron.exe --disable-gpu scripts/scan-images.js
 */
'use strict'
const { app, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const SRC = path.join(__dirname, '..', '图片上传')

app.whenReady().then(() => {
  const files = fs.readdirSync(SRC).filter((f) => !f.toLowerCase().endsWith('.tmp'))
  files.sort()
  let total = 0
  for (const f of files) {
    const p = path.join(SRC, f)
    const st = fs.statSync(p)
    const kb = (st.size / 1024).toFixed(0)
    const img = nativeImage.createFromPath(p)
    const dim = img.isEmpty() ? '???' : `${img.getSize().width}×${img.getSize().height}`
    console.log(`${kb.padStart(5)} KB  ${dim.padEnd(12)}  ${f}`)
    total++
  }
  console.log(`\n共 ${total} 个文件`)
  app.exit(0)
})
