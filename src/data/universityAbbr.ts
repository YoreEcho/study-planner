/**
 * 院校英文简称映射表（渲染层按 id 查表）
 *
 * 为什么简称不写进院校库 JSON（数据文件）：
 *   简称不是院校库的数据字段，渲染层（SettingsView 搜索）只需按 id 取简称；
 *   在渲染层按 `id` 查表可即时生效、零迁移成本。
 *   （2026-12 起 electron/store.ts 的 `readUniversityLibrary` 已具备 libRevision 种子升级通道，
 *   但那用于院校库字段；简称仍保留在本表，不占库字段。）
 *
 * 口径：截至 2026-12-23，九个种子库（0802/0808/0810/0811/0812/0814/0816/0839/1401）
 *   共 101 所院校 id 全部显式写全（当前 101 条 + 6 条历史条目，共 107 条）。
 *   - 原 63 条为早期口径；其中 nudt/ucas/ruc/upc/plsie/xust 已不在当前九个种子库中，
 *     作为历史条目保留不删（可能被其他模块或旧库引用）。
 *   - 2026-12-23 新增 44 条补齐其余院校，按官方英文简称 / 英文品牌登记
 *     （其中 guet、sttdu、sdau 三所仅按官网域名与通行写法，依据强度见证据文档 §4.2）。
 *   多数 id.toUpperCase() 恰好等于简称，但仍逐条显式列出，便于人工复核与后续校对。
 *
 * id 与简称不同者（含需要留意者）：
 *   - tsinghua → THU
 *   - xidian   → XDU
 *   - beihang  → BUAA
 *   - tongji   → TONGJI（注意：'TJU' 已被天津大学占用，故同济不取 TJU）
 *   - plsie    → IEU（解放军信息工程大学，英文通称 PLA Information Engineering University）
 *   - ujs → JSU（江苏大学）；sdau → SDJZU（id 旧称，学校为山东建筑大学）；glut → GUT（桂林理工大学）
 *   - kmust → KUST（昆明理工大学）；fjnu → FNU（福建师范大学）；jiangnan → JU（江南大学）
 *   - qtech → QUT（青岛理工大学）；shiep → SUEP（上海电力大学）；cqjtu → CQJTU（重庆交通大学）
 *   - nanjing-tech → NJTech（南京工业大学）；sustech → SUSTech（南方科技大学）
 *   - hainu → HNU（与 hnu 湖南大学同为官方 HNU）；hrbust → HUST（与 hust 华中科技大学同为官方 HUST）
 *
 * 2026-12-23 补全的院校英文名 / 校训 / 简称核校证据：
 *   docs/evidence/university-identity-audit-20261223.md
 * 简写与学科无关，故各学科院校库共用本表。
 */

/** universityId → 英文简称（107 条：当前 101 所全量 + 6 条历史保留，逐条显式声明） */
export const UNIVERSITY_ABBR: Record<string, string> = {
  tsinghua: 'THU', // 例外：id 非简称
  bupt: 'BUPT',
  sjtu: 'SJTU',
  uestc: 'UESTC',
  xidian: 'XDU', // 例外：id 非简称
  nudt: 'NUDT',
  bjtu: 'BJTU',
  seu: 'SEU',
  bit: 'BIT',
  hit: 'HIT',
  beihang: 'BUAA', // 例外：id 非简称
  ucas: 'UCAS',
  zju: 'ZJU',
  pku: 'PKU',
  ustc: 'USTC',
  hust: 'HUST',
  njupt: 'NJUPT',
  whu: 'WHU',
  tju: 'TJU',
  sysu: 'SYSU',
  // ↓ 0812 计算机科学与技术库新建 6 所
  nju: 'NJU',
  tongji: 'TONGJI', // 例外：'TJU' 已被天津大学占用
  xjtu: 'XJTU',
  scut: 'SCUT',
  hnu: 'HNU',
  ruc: 'RUC',
  // ↓ 0839 网络空间安全库新建 7 所
  fudan: 'FDU',
  nankai: 'NKU',
  csu: 'CSU', // 0839 / 0816 两库共有，只登记一次
  gzhu: 'GZHU',
  sdu: 'SDU',
  jnu: 'JNU',
  scu: 'SCU',
  // ↓ 0816 测绘科学与技术库新建 14 所（csu 见上，不重复）
  cumt: 'CUMT',
  cumtb: 'CUMTB',
  swjtu: 'SWJTU',
  cug: 'CUG',
  cugb: 'CUGB',
  chd: 'CHD',
  sdust: 'SDUST',
  nuist: 'NUIST',
  hhu: 'HHU',
  upc: 'UPC',
  lzjtu: 'LZJTU',
  jlu: 'JLU',
  hpu: 'HPU',
  plsie: 'IEU', // 例外：id 非简称
  // ↓ 2026-10-02 名次线放宽到 20 后新增 16 所
  cqupt: 'CQUPT', // 重庆邮电大学
  whut: 'WHUT', // 武汉理工大学
  shu: 'SHU', // 上海大学
  njust: 'NJUST', // 南京理工大学
  cqu: 'CQU', // 重庆大学
  nuaa: 'NUAA', // 南京航空航天大学
  szu: 'SZU', // 深圳大学
  cuhksz: 'CUHKSZ', // 香港中文大学（深圳）；官方英文作 CUHK-Shenzhen，此处取无连字符写法
  dlut: 'DLUT', // 大连理工大学
  ecnu: 'ECNU', // 华东师范大学
  hdu: 'HDU', // 杭州电子科技大学
  nnu: 'NNU', // 南京师范大学（与 nju 南京大学 NJU 区分）
  xust: 'XUST', // 西安科技大学
  neu: 'NEU', // 东北大学
  bucea: 'BUCEA', // 北京建筑大学
  hnust: 'HNUST', // 湖南科技大学
  // ↓ 2026-12-23 补齐其余 44 所（官方英文简称 / 英文品牌；按 id 字母序）
  ahu: 'AHU', // 安徽大学
  bjut: 'BJUT', // 北京工业大学
  cdut: 'CDUT', // 成都理工大学
  cqjtu: 'CQJTU', // 重庆交通大学
  csust: 'CSUST', // 长沙理工大学
  ctgu: 'CTGU', // 三峡大学
  cuc: 'CUC', // 中国传媒大学
  ecjtu: 'ECJTU', // 华东交通大学
  ecut: 'ECUT', // 东华理工大学
  ecust: 'ECUST', // 华东理工大学
  fjnu: 'FNU', // 福建师范大学
  fzu: 'FZU', // 福州大学
  gdut: 'GDUT', // 广东工业大学
  glut: 'GUT', // 桂林理工大学（官方缩写 GUT，不是 GLUT）
  gxu: 'GXU', // 广西大学
  gzu: 'GZU', // 贵州大学
  guet: 'GUET', // 桂林电子科技大学
  hainu: 'HNU', // 海南大学（官方 HNU；与 hnu 湖南大学同名，按官方写法保留）
  hebut: 'HEBUT', // 河北工业大学
  heu: 'HEU', // 哈尔滨工程大学
  hfut: 'HFUT', // 合肥工业大学
  hrbust: 'HUST', // 哈尔滨理工大学（官方 HUST；与 hust 华中科技大学同名，按官方写法保留）
  jiangnan: 'JU', // 江南大学（官方英文品牌 JU）
  kmust: 'KUST', // 昆明理工大学（官方缩写 KUST，不是 KMUST）
  lntu: 'LNTU', // 辽宁工程技术大学
  'nanjing-tech': 'NJTech', // 南京工业大学（id 带连字符，须加引号）
  ncepu: 'NCEPU', // 华北电力大学
  neepu: 'NEEPU', // 东北电力大学
  njfu: 'NJFU', // 南京林业大学
  nwpu: 'NPU', // 西北工业大学（官方 NPU，不是 NWPU）
  qtech: 'QUT', // 青岛理工大学（官方英文缩写 QUT）
  qlu: 'QLU', // 齐鲁工业大学
  sdau: 'SDJZU', // 山东建筑大学（id 为旧称，学校不是山东农业大学）
  shiep: 'SUEP', // 上海电力大学
  sttdu: 'STDU', // 石家庄铁道大学
  sustech: 'SUSTech', // 南方科技大学（官方英文品牌 SUSTech）
  sut: 'SUT', // 沈阳工业大学
  tyut: 'TYUT', // 太原理工大学
  ujs: 'JSU', // 江苏大学（官方缩写 JSU，不是 UJS）
  ustb: 'USTB', // 北京科技大学
  xauat: 'XAUAT', // 西安建筑科技大学
  xmu: 'XMU', // 厦门大学
  ysu: 'YSU', // 燕山大学
  zjut: 'ZJUT', // 浙江工业大学
  zstu: 'ZSTU', // 浙江理工大学
}

/**
 * 按院校 id 取英文简称。
 * 表内缺失时兜底为 `id.toUpperCase()`（保证任何未知 / 新增院校都有可见简称，不渲染 undefined）。
 *
 * @param id 院校 id（如 `tsinghua` / `xidian` / `beihang`）
 * @returns 英文简称（如 `THU` / `XDU` / `BUAA`）
 */
export function universityAbbr(id: string): string {
  return UNIVERSITY_ABBR[id] ?? id.toUpperCase()
}

export default UNIVERSITY_ABBR
