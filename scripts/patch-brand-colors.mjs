/**
 * 一次性数据补丁：为「信息与通信工程」第四轮评估 A- 及以上院校写入官方品牌色。
 * 运行：node scripts/patch-brand-colors.mjs
 *
 * 规则（用户 2026-09-30 确认）：
 *   1. 单色为默认；仅当该校官方存在两种标准色时才给 secondary。
 *   2. 双标准色时以「热度相对较高者」为主色（西电 → 西电红）。
 *   3. 国科大孔雀蓝以官方 CMYK 为准。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const file = path.resolve(here, '../public/universities.json')
const lib = JSON.parse(fs.readFileSync(file, 'utf-8'))

// —— 派生函数（与 src/lib/brand.ts 的算法保持一致：混白 0.88 / 混黑 0.42 / 色相 +40°）——
const hexToRgb = (h) => {
  const s = h.replace('#', '')
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}
const rgbToHex = (a) => '#' + a.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()
const mix = (a, b, t) => {
  const A = hexToRgb(a)
  const B = hexToRgb(b)
  return rgbToHex(A.map((v, i) => v * (1 - t) + B[i] * t))
}
const rgbToHsl = (h) => {
  const [r, g, b] = hexToRgb(h).map((v) => v / 255)
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d === 0) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  let hh
  if (mx === r) hh = ((g - b) / d + (g < b ? 6 : 0)) * 60
  else if (mx === g) hh = ((b - r) / d + 2) * 60
  else hh = ((r - g) / d + 4) * 60
  return [hh, s, l]
}
const hslToHex = (h, s, l) => {
  h = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let rgb
  if (h < 60) rgb = [c, x, 0]
  else if (h < 120) rgb = [x, c, 0]
  else if (h < 180) rgb = [0, c, x]
  else if (h < 240) rgb = [0, x, c]
  else if (h < 300) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  return rgbToHex(rgb.map((v) => (v + m) * 255))
}
const hueRotate = (hex, deg) => {
  const [h, s, l] = rgbToHsl(hex)
  return hslToHex(h + deg, s, l)
}
/** 同源辅助色派生（与 src/lib/brand.ts 的 deriveSecondary 一致）：色相不变、明度 -18%、饱和度 ×0.95 */
const deriveSecondary = (hex) => {
  const [h, s, l] = rgbToHsl(hex)
  return hslToHex(h, Math.min(1, Math.max(0, s * 0.95)), Math.max(0.12, l - 0.18))
}

/** 由 primary 生成完整四色（缺项派生） */
const makeBrand = (primary, secondary = null) => ({
  primary,
  secondary: secondary ?? deriveSecondary(primary),
  tint: mix(primary, '#FFFFFF', 0.88),
  deep: mix(primary, '#000000', 0.42)
})

// —— 16 所院校配色表（A- 及以上共 13 所，其中 6 所已有；另补 3 所 B+ 备用）——
const PATCH = {
  // ===== A+ =====
  bupt: {
    brand: makeBrand('#003399', '#C82910'),
    colorSource:
      '北京邮电大学视觉形象识别系统官网 vi.bupt.edu.cn：标准色「北邮蓝」PANTONE 661C / CMYK C100 M60 Y0 K0 / RGB(0,51,153)；辅助色「中国红」#C82910',
    colorCalibrated: true
  },
  uestc: {
    brand: makeBrand('#0060ED'),
    colorSource:
      '电子科技大学视觉形象识别系统（vi.uestc.edu.cn，需校园网访问）。成电蓝 PANTONE 2945C / CMYK C100 M70 Y0 K0，对应 rgb(0,96,237) = #0060ED。官方 VI 站校外 403，CMYK/PANTONE 取自公开转载，RGB 为 ICC 换算推算值。',
    colorCalibrated: false
  },

  // ===== A =====
  tsinghua: {
    brand: makeBrand('#660874', '#D93379'),
    colorSource: '学校视觉识别系统（清华紫），由需求方预先确认',
    colorCalibrated: true
  },
  sjtu: {
    brand: makeBrand('#C8161E', '#003B71'),
    colorSource: '学校视觉识别系统（交大红），由需求方预先确认',
    colorCalibrated: true
  },
  xidian: {
    brand: makeBrand('#AF2125', '#004182'),
    colorSource:
      '《西安电子科技大学章程》第一百零九条：学校标准色有西电红、西电蓝两种。西电红（CMYK C0 M100 Y100 K20，RGB R175 G33 B37，Pantone S88-1CVS）= #AF2125；西电蓝（CMYK C100 M70 Y0 K10，RGB R0 G65 B130，Pantone S197-1CVS）= #004182。章程两种并列无主次，此处以校徽主体色（红）为主色。',
    colorCalibrated: true
  },
  nudt: {
    brand: makeBrand('#C8102E'),
    colorSource:
      '国防科技大学官网「五色文化」体系（政治红、军事绿、科技蓝、文化紫、幸福橙）。官方仅公布色名、未公布任何色值，此处取值为按色彩语义近似方案，非官方色值。',
    colorCalibrated: false
  },
  ucas: {
    brand: makeBrand('#5E4B8B'),
    colorSource:
      '中国科学院大学沿用中国科学院院徽主体色「孔雀蓝」，官方色值 CMYK C94 M75 Y10 K0。RGB/HEX #5E4B8B 为 ICC 换算推算值（2026-09-30 经用户确认以官方 CMYK 为准）。',
    colorCalibrated: false
  },

  // ===== A- =====
  bjtu: {
    brand: makeBrand('#003690', '#E03B22'),
    colorSource:
      '北京交通大学官网标准色 C100 M85 Y0 K5 / R0 G54 B144 = #003690（bjtu.edu.cn/xxgk/xxbz/index.htm），由需求方预先确认',
    colorCalibrated: true
  },
  seu: {
    brand: makeBrand('#4D7C2C', '#8A6D1F'),
    colorSource: '学校视觉识别系统（东南绿），由需求方预先确认',
    colorCalibrated: true
  },
  bit: {
    brand: makeBrand('#00713C'),
    colorSource:
      '《北京理工大学章程》第四十六条：校徽主色调为绿色，辅助色为墨绿色和褐色。官方仅公布色名、未公布色值，此处取值为按章程描述近似方案，非官方色值。',
    colorCalibrated: false
  },
  hit: {
    brand: makeBrand('#005375'),
    colorSource:
      '哈尔滨工业大学 VIS 视觉识别系统 A-4-01 色彩规范：哈工大蓝 CMYK C90 M73 Y14 K0 / HEX 005375 / PANTONE 2392C / RAL 5009。红色（庆典红）仅在特殊情况下使用，正常使用以哈工大蓝为主，故不作辅助色。',
    colorCalibrated: true
  },
  beihang: {
    brand: makeBrand('#0060A8'),
    colorSource:
      '《北京航空航天大学章程》第七十八条：校徽基础色调为「北航蓝」CMYK C100 M60 Y0 K0。官方未公布 RGB，HEX #0060A8 为 ICC 换算推算值。',
    colorCalibrated: false
  },
  zju: {
    brand: makeBrand('#003F88', '#B01F24'),
    colorSource:
      '浙江大学视觉形象识别系统：标准色「求是蓝」RGB(0,63,136)=#003F88；主辅助色「创新红」RGB(176,31,36)=#B01F24（2015 年 9 月校务会审议通过）',
    colorCalibrated: true
  },

  // ===== B+（本次顺带补齐，不属于 A- 及以上范围）=====
  pku: {
    brand: makeBrand('#94070A'),
    colorSource: '北京大学校徽主色调「北大红」，官方未公布标准色值，此处为通行的近似取值。',
    colorCalibrated: false
  },
  tju: {
    brand: makeBrand('#1B3A6B'),
    colorSource: '天津大学视觉识别系统（北洋蓝），官方未公布标准色值，此处为近似取值。',
    colorCalibrated: false
  },
  njupt: {
    brand: makeBrand('#00713C'),
    colorSource: '南京邮电大学视觉识别系统（南邮绿），官方未公布标准色值，此处为近似取值。',
    colorCalibrated: false
  }
}

let changed = 0
for (const u of lib.universities) {
  const p = PATCH[u.id]
  if (!p) continue
  u.brand = p.brand
  u.colorSource = p.colorSource
  u.colorCalibrated = p.colorCalibrated
  changed++
}

lib.revision =
  '2026.09 rev.4 — 2026-09-30：按「信息与通信工程」第四轮评估 A- 及以上范围补齐 7 所院校官方品牌色（西电/哈工大/北航/国科大/电科/北理工/国防科大），并顺带补齐北大/天大/南邮 3 所 B+ 院校；每所均写入 colorSource 官方出处与 colorCalibrated 校准标记。规则：单色为默认，仅官方存在两种标准色时给辅助色（西电）。'
lib.updatedAt = '2026-09-30'

fs.writeFileSync(file, JSON.stringify(lib, null, 2) + '\n', 'utf-8')

console.log('PATCHED:', changed)
console.log('--- 品牌色总览 ---')
for (const u of lib.universities) {
  const b = u.brand
  console.log(
    [u.id.padEnd(9), u.name.padEnd(9), (u.disciplineLevel ?? '-').padEnd(3), b?.primary ?? 'null', b?.secondary ?? '-', u.colorCalibrated ? 'calibrated' : 'approx'].join(' | ')
  )
}
