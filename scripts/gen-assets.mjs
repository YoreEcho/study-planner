/**
 * 资源生成脚本：用代码生成提示音（wav）与应用图标（png）
 * - public/sounds/ding.wav ：880Hz 短哔声（清脆）
 * - public/sounds/bell.wav ：523Hz 铃声（基频+泛音，指数衰减）
 * - public/sounds/chime.wav：660Hz→880Hz 双音钟声
 * - public/icon.png        ：64x64 蓝底书本图标（托盘/窗口）
 *
 * 运行：node scripts/gen-assets.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOUNDS_DIR = path.join(ROOT, 'public', 'sounds')
const PUBLIC_DIR = path.join(ROOT, 'public')

fs.mkdirSync(SOUNDS_DIR, { recursive: true })

const SAMPLE_RATE = 44100

/** 生成 16bit PCM 单声道 WAV 文件的 Buffer */
function makeWav(samples) {
  const dataLen = samples.length * 2
  const buf = Buffer.alloc(44 + dataLen)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataLen, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16) // PCM chunk size
  buf.writeUInt16LE(1, 20) // PCM format
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28) // byte rate
  buf.writeUInt16LE(2, 32) // block align
  buf.writeUInt16LE(16, 34) // bits per sample
  buf.write('data', 36)
  buf.writeUInt32LE(dataLen, 40)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  return buf
}

/** ding：880Hz 短哔声（0.25s，快攻击慢衰减） */
function genDing() {
  const dur = 0.25
  const n = Math.floor(SAMPLE_RATE * dur)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE
    const env = Math.exp(-t * 14) * (1 - Math.exp(-t * 400)) // 攻击+衰减
    out[i] = 0.6 * env * Math.sin(2 * Math.PI * 880 * t)
  }
  return makeWav(out)
}

/** bell：523Hz 铃声（基频+2 次泛音，0.9s 指数衰减） */
function genBell() {
  const dur = 0.9
  const n = Math.floor(SAMPLE_RATE * dur)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE
    const env = Math.exp(-t * 4)
    const attack = 1 - Math.exp(-t * 300)
    out[i] =
      0.45 *
      env *
      attack *
      (Math.sin(2 * Math.PI * 523.25 * t) + 0.4 * Math.sin(2 * Math.PI * 1046.5 * t) + 0.2 * Math.sin(2 * Math.PI * 1569.75 * t))
  }
  return makeWav(out)
}

/** chime：660Hz→880Hz 双音钟声（各 0.3s，柔和衔接） */
function genChime() {
  const seg = 0.3
  const n = Math.floor(SAMPLE_RATE * seg * 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE
    const local = t < seg ? t : t - seg
    const freq = t < seg ? 659.25 : 880
    const env = Math.exp(-local * 8) * (1 - Math.exp(-local * 500))
    out[i] = 0.5 * env * Math.sin(2 * Math.PI * freq * local)
  }
  return makeWav(out)
}

fs.writeFileSync(path.join(SOUNDS_DIR, 'ding.wav'), genDing())
fs.writeFileSync(path.join(SOUNDS_DIR, 'bell.wav'), genBell())
fs.writeFileSync(path.join(SOUNDS_DIR, 'chime.wav'), genChime())
console.log('sounds: ding.wav / bell.wav / chime.wav generated')

// ================= PNG 图标 =================

/** CRC32（PNG chunk 用） */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/** 64x64 RGBA 像素 → PNG Buffer */
function makePng(w, h, pixels) {
  // IHDR：宽、高、8bit、RGBA(6)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type RGBA
  // 每行前加 filter byte 0
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    Buffer.from(pixels.buffer, pixels.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/** 256x256 图标：蓝底圆角 + 白色翻开书本（V2：尺寸提升至 256，满足 png-to-ico 生成 Windows .ico 的前提） */
function genIcon() {
  const SC = 4 // v1 为 64x64，坐标整体 ×4 → 256x256
  const S = 64 * SC
  const px = new Uint8Array(S * S * 4)

  const inRounded = (x, y) => {
    const r = 12 * SC
    const x0 = r, y0 = r, x1 = S - r, y1 = S - r
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return true
    const cx = x < x0 ? x0 : x > x1 ? x1 : x
    const cy = y < y0 ? y0 : y > y1 ? y1 : y
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
  }

  // 书本：两页白色梯形 + 中缝
  const bookPage = (x, y, left) => {
    if (y < 22 * SC || y > 46 * SC) return false
    const cx = 32 * SC
    const topW = 11 * SC // 页顶半宽
    const botW = 17 * SC // 页底半宽
    const rel = (y - 22 * SC) / (24 * SC) // 0→1
    const halfW = topW + (botW - topW) * rel
    if (left) {
      return x >= cx - 1 * SC - halfW && x <= cx - 1 * SC
    }
    return x >= cx + 1 * SC && x <= cx + 1 * SC + halfW
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4
      if (!inRounded(x, y)) {
        px[i + 3] = 0 // 圆角外透明
        continue
      }
      const isBook = bookPage(x, y, true) || bookPage(x, y, false)
      // 中缝
      const isSpine = x >= 31 * SC && x <= 32 * SC && y >= 21 * SC && y <= 47 * SC
      if (isSpine) {
        px[i] = 26; px[i + 1] = 90; px[i + 2] = 170; px[i + 3] = 255 // 深蓝缝
      } else if (isBook) {
        px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = 255 // 白页
      } else {
        px[i] = 26; px[i + 1] = 115; px[i + 2] = 232; px[i + 3] = 255 // 主蓝 #1a73e8
      }
    }
  }
  return makePng(S, S, px)
}

fs.writeFileSync(path.join(PUBLIC_DIR, 'icon.png'), genIcon())
console.log('icon: icon.png generated')
