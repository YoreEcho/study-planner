// scripts/gen-sounds.mjs
// 零依赖 Node 提示音合成器：输出 16-bit PCM 单声道 44100Hz 的 WAV。
// 音色 = 正弦 + 谐波 + 指数包络 + 末尾淡出。不引入任何 npm 依赖。
// 生成 5 个 4~8 秒新提示音到 public/sounds/：sunrise / harp / marimba / glass / warm
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SR = 44100
const FADE_SEC = 0.4 // 末尾淡出时长
const PEAK = 0.85 // 归一化峰值

// 各音色时长（秒）
const DURATION = { sunrise: 5.0, harp: 4.0, marimba: 6.0, glass: 5.0, warm: 8.0 }

// 等音律频率（A4 = 440Hz）
const NOTE = {
  C4: 261.63, E4: 329.63, G4: 392.0,
  C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880.0,
  C6: 1046.5, D6: 1174.66,
  C7: 2093.0, C8: 4186.0
}

/** 一次击音：从 t0 起、持续 dur、指数衰减 decay、含一组谐波 partials=[[倍频,振幅]...] */
function strike(freq, t0, dur, decay, partials) {
  return { freq, t0, dur, decay, partials }
}

function makeSpec(id) {
  switch (id) {
    case 'sunrise':
      // 上行大三和弦琶音 C5-E5-G5-C6，约 5s
      return {
        duration: DURATION.sunrise,
        strikes: [
          strike(NOTE.C5, 0.0, 1.4, 0.6, [[1, 1], [2, 0.5], [3, 0.28]]),
          strike(NOTE.E5, 1.1, 1.4, 0.6, [[1, 1], [2, 0.5], [3, 0.28]]),
          strike(NOTE.G5, 2.2, 1.4, 0.6, [[1, 1], [2, 0.5], [3, 0.28]]),
          strike(NOTE.C6, 3.3, 1.7, 0.7, [[1, 1], [2, 0.5], [3, 0.28]])
        ]
      }
    case 'harp': {
      // 竖琴式滑奏：五声音阶上下行，15 个快拨音，约 4s
      const scale = [
        NOTE.C5, NOTE.D5, NOTE.E5, NOTE.G5, NOTE.A5, NOTE.C6, NOTE.D6,
        NOTE.C6, NOTE.A5, NOTE.G5, NOTE.E5, NOTE.D5, NOTE.C5, NOTE.G5, NOTE.C5
      ]
      const strikes = scale.map((f, i) => strike(f, i * 0.27, 0.38, 0.16, [[1, 1], [2, 0.45], [3, 0.22]]))
      return { duration: DURATION.harp, strikes }
    }
    case 'marimba': {
      // 木琴短动机 E5-G5-C6-G5 重复 4 次（每次 1.36s），约 6s
      const motif = [NOTE.E5, NOTE.G5, NOTE.C6, NOTE.G5]
      const strikes = []
      for (let r = 0; r < 4; r++) {
        motif.forEach((f, i) => strikes.push(strike(f, r * 1.5 + i * 0.34, 0.28, 0.1, [[1, 1], [2, 0.4], [3, 0.18]])))
      }
      return { duration: DURATION.marimba, strikes }
    }
    case 'glass':
      // 玻璃铃音：高频泛音（非谐波）双击音，约 5s
      return {
        duration: DURATION.glass,
        strikes: [
          strike(NOTE.C7, 0.0, 5.0, 1.1, [[1, 1], [2.76, 0.55], [5.4, 0.3], [8.93, 0.16], [11.34, 0.1]]),
          strike(NOTE.C8, 1.6, 3.4, 0.9, [[1, 1], [2.4, 0.5], [4.1, 0.3]])
        ]
      }
    case 'warm':
      // 暖和弦铺底（C4-E4-G4-C5）长衰减渐弱，约 8s
      return {
        duration: DURATION.warm,
        strikes: [
          strike(NOTE.C4, 0.0, 8.0, 2.6, [[1, 1], [2, 0.35], [3, 0.18]]),
          strike(NOTE.E4, 0.0, 8.0, 2.6, [[1, 1], [2, 0.35], [3, 0.18]]),
          strike(NOTE.G4, 0.0, 8.0, 2.6, [[1, 1], [2, 0.35], [3, 0.18]]),
          strike(NOTE.C5, 0.0, 8.0, 2.6, [[1, 1], [2, 0.35], [3, 0.18]])
        ]
      }
    default:
      throw new Error('unknown sound id: ' + id)
  }
}

/** 渲染所有击音为单声道浮点样本（未归一化） */
function render(spec) {
  const n = Math.floor(spec.duration * SR)
  const data = new Float32Array(n)
  for (const s of spec.strikes) {
    const startS = Math.floor(s.t0 * SR)
    const endS = Math.min(n, Math.floor((s.t0 + s.dur) * SR))
    if (endS <= startS) continue
    for (let i = startS; i < endS; i++) {
      const t = (i - startS) / SR
      let a = Math.exp(-t / s.decay) * Math.min(1, t / 0.008) // 指数衰减 + 8ms 起音
      let v = 0
      for (const [mult, amp] of s.partials) {
        v += amp * Math.sin(2 * Math.PI * s.freq * mult * t)
      }
      data[i] += a * v
    }
  }
  // 归一化到目标峰值
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(data[i]))
  const norm = peak > 0 ? PEAK / peak : 1
  // 末尾淡出 + 量化
  const fadeStart = n - Math.floor(FADE_SEC * SR)
  const buf = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) {
    let a = norm * data[i]
    if (i > fadeStart && fadeStart < n) a *= (n - i) / (n - fadeStart)
    const s16 = Math.max(-1, Math.min(1, a))
    buf.writeInt16LE(Math.round(s16 * 32767), i * 2)
  }
  return buf
}

/** 封装标准 WAV（RIFF + fmt + data），dataSize 写对 */
function encodeWav(pcm) {
  const dataSize = pcm.length
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16) // fmt 块大小
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // 单声道
  buf.writeUInt32LE(SR, 24) // 采样率
  buf.writeUInt32LE(SR * 2, 28) // 字节率 = SR * 通道 * 字节/样本
  buf.writeUInt16LE(2, 32) // block align = 通道 * 字节/样本
  buf.writeUInt16LE(16, 34) // 位深
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  pcm.copy(buf, 44)
  return buf
}

const outDir = path.resolve(fileURLToPath(import.meta.url), '..', '..', 'public', 'sounds')
fs.mkdirSync(outDir, { recursive: true })

const ids = ['sunrise', 'harp', 'marimba', 'glass', 'warm']
for (const id of ids) {
  const wav = encodeWav(render(makeSpec(id)))
  const outPath = path.join(outDir, `${id}.wav`)
  fs.writeFileSync(outPath, wav)
  console.log(`wrote ${outPath} (${(wav.length / 1024).toFixed(1)} KB, ${(wav.length / SR / 2).toFixed(2)}s)`)
}
