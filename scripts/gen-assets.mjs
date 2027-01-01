/**
 * 资源生成脚本：用代码生成提示音（wav）
 * - public/sounds/ding.wav ：880Hz 短哔声（清脆）
 * - public/sounds/bell.wav ：523Hz 铃声（基频+泛音，指数衰减）
 * - public/sounds/chime.wav：660Hz→880Hz 双音钟声
 * - public/icon.png        ：循光序品牌原图由仓库维护，勿在安装时覆盖
 *
 * 运行：node scripts/gen-assets.mjs
 */
import fs from 'node:fs'
import path from 'node:path'

import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOUNDS_DIR = path.join(ROOT, 'public', 'sounds')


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
