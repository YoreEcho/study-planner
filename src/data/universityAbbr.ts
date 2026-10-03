/**
 * 院校英文简称映射表（渲染层按 id 查表）
 *
 * 为什么简称不写进 `public/universities.json`（数据文件）：
 *   `electron/store.ts:403` 的 `readUniversityLibrary` 逻辑为
 *   `if (parsed.universities.length > 0) return parsed` —— 运行库一旦非空就**永不回读**种子
 *   `public/universities.json`，且全仓**没有字段迁移通道**。因此即便在种子里补上简称字段，
 *   已安装用户的运行库（userData/data/universities.json）也不会被更新，简称永远读不到。
 *   在渲染层按 `id` 查表可即时生效、零迁移成本，是当前唯一可靠做法。
 *
 * 若将来要改为数据驱动（把简称下沉进数据文件），必须**另做主进程侧的一次性字段迁移**
 *   （读运行库 → 合并缺省字段 → 回写），否则老用户数据不会补齐。
 *
 * 口径：63 所全部显式写全（含 5 所 id 不等于简称的例外，见下）。
 *   - tsinghua → THU
 *   - xidian   → XDU
 *   - beihang  → BUAA
 *   - tongji   → TONGJI（注意：'TJU' 已被天津大学占用，故同济不取 TJU）
 *   - plsie    → IEU（解放军信息工程大学，英文通称 PLA Information Engineering University）
 *   其余 42 所 id.toUpperCase() 即为正确简称，但仍逐条显式列出，便于人工复核与后续校对。
 *
 * 63 所的来源：0810 库 20 所 ∪ 0812 库新建 6 所 ∪ 0839 库新建 7 所 ∪ 0816 库新建 15 所
 * （其中 `csu` 中南大学在 0839 / 0816 两库都有，只登记一次）
 * ∪ 2026-10-02 名次线放宽到 20 后新增 16 所。
 * 简写与学科无关，故各学科院校库共用本表。
 */

/** universityId → 英文简称（63 所全量，逐条显式声明） */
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
  hnust: 'HNUST' // 湖南科技大学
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
