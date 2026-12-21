// 2026-12-21 校训补证：逐校从学校官网/学校章程/学校简介抓取原文后回填。
// 华北电力大学已在 verify-official-links-20261221.mjs 中补入，不在此重复。
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const publicDir = path.join(root, 'public')
const verifiedAt = '2026-12-21'

const verified = [
  { name: '河北工业大学', motto: '勤慎公忠', url: 'https://www.hebut.edu.cn/gdgk/xxjj/index.htm', quote: '秉承“勤慎公忠”校训精神' },
  { name: '上海电力大学', motto: '爱国、勤学、务实、奋进', url: 'https://www.shiep.edu.cn/about_suep/list.htm', quote: '学校的校训是“爱国、勤学、务实、奋进”' },
  { name: '三峡大学', motto: '求索', url: 'https://www.ctgu.edu.cn/xxgk2/dxzc.htm', quote: '第八十二条 校训为“求索”' },
  { name: '广西大学', motto: '勤恳朴诚，厚学致新', url: 'https://www.gxu.edu.cn/xdgl1/xxbs1.htm', quote: '广西大学校训 / 校训释义：勤恳朴诚；厚学致新' },
  { name: '福州大学', motto: '明德至诚，博学远志', url: 'https://www.fzu.edu.cn/xxgk/xxzc.htm', quote: '第一百一十六条 学校校训是“明德至诚，博学远志”' },
  { name: '华东理工大学', motto: '勤奋求实，励志明德', url: 'https://www.ecust.edu.cn/2022/1012/c617a168667/page.htm', quote: '逐步形成了“勤奋求实，励志明德”的校训' },
  { name: '江南大学', motto: '笃学尚行，止于至善', url: 'https://www.jiangnan.edu.cn/info/1906/11172.htm', quote: '江南大学校训：笃学尚行 止于至善' },
  { name: '西安理工大学', motto: '祖国、荣誉、责任', url: 'https://www.xaut.edu.cn/xxgk/xxxf.htm', quote: '校 训：祖国 荣誉 责任；“祖国、荣誉、责任”' },
  { name: '北京化工大学', motto: '宏德博学，化育天工', url: 'https://www.buct.edu.cn/xx/list.htm', quote: '校训释义：“宏德博学”“化育天工”' },
  { name: '浙江工业大学', motto: '厚德健行', url: 'https://www.zjut.edu.cn/4471/list.htm', quote: '秉承“厚德健行”的校训' },
  { name: '南方科技大学', motto: '明德求是、日新自强', url: 'https://www.sustech.edu.cn/zh/about.html', quote: '践行“明德求是、日新自强”的校训精神' },
  { name: '江苏大学', motto: '博学、求是、明德', url: 'https://www.ujs.edu.cn/xxgk/xxgk.htm', quote: '秉承“博学、求是、明德”校训' },
  { name: '长春理工大学', motto: '明德、博学、求是、创新', url: 'https://www.cust.edu.cn/xxgk2026/xxjj2026/index.htm', quote: '在“明德、博学、求是、创新”的校训……引领下' },
  { name: '沈阳工业大学', motto: '自强、笃行', url: 'https://www.sut.edu.cn/info/1008/1503.htm', quote: '“自强、笃行”校训' },
  { name: '青岛大学', motto: '明德，博学，守正，出奇', url: 'https://www.qdu.edu.cn/xxgk/xhxx.htm', quote: '青岛大学的校训：明德，博学，守正，出奇' },
  { name: '燕山大学', motto: '厚德、博学、求是', url: 'https://www.ysu.edu.cn/xxgk/xxzc1.htm', quote: '第四十六条 校训为“厚德、博学、求是”' },
  { name: '武汉科技大学', motto: '厚德博学、崇实去浮', url: 'https://www.wust.edu.cn/xxgk/xxjj.htm', quote: '始终秉持“厚德博学、崇实去浮”的校训精神' },
  { name: '东华大学', motto: '崇德博学，砺志尚实', url: 'https://www.dhu.edu.cn/xxzc/list.htm', quote: '第十条 学校的校训：崇德博学，砺志尚实' },
  { name: '华侨大学', motto: '会通中外、并育德才', url: 'https://www.hqu.edu.cn/whcc/xmxb.htm', quote: '华侨大学校训：会通中外、并育德才' },
  { name: '浙江理工大学', motto: '厚德致远、博学敦行', url: 'https://www.zstu.edu.cn/xxgk/xxjj.htm', quote: '践行“厚德致远、博学敦行”的校训精神' },
  { name: '西安建筑科技大学', motto: '自强、笃实、求源、创新', url: 'https://www.xauat.edu.cn/jdgk/xxjj.htm', quote: '凝练了“自强、笃实、求源、创新”的校训' },
  { name: '郑州大学', motto: '求是 担当', url: 'https://www.zzu.edu.cn/xxgk/xxjj.htm', quote: '以“求是 担当”校训' },
  { name: '石家庄铁道大学', motto: '慎思明辨、知行合一', url: 'https://www.stdu.edu.cn/index.php/about/xxjj.html', quote: '形成了“慎思明辨、知行合一”的校训' },
]

const byName = new Map(verified.map((item) => [item.name, item]))
const changed = []

for (const file of fs.readdirSync(publicDir).filter((name) => /^universities-\d{4}\.json$/.test(name))) {
  const fullPath = path.join(publicDir, file)
  const library = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
  let fileChanged = false
  for (const uni of library.universities ?? []) {
    const source = byName.get(uni.name)
    if (!source || uni.motto) continue
    uni.motto = source.motto
    const stamp = `[${verifiedAt} 官网核验] 校训摘自 ${source.url}（原文：“${source.quote}”）。依此补 motto；仅补上述字段，未据此推断其他字段。`
    uni.notes = uni.notes ? `${uni.notes} ${stamp}` : stamp
    changed.push({ file, code: library.discipline?.code ?? file.match(/\d{4}/)?.[0], name: uni.name, motto: source.motto, url: source.url, quote: source.quote })
    fileChanged = true
  }
  if (fileChanged) fs.writeFileSync(fullPath, `${JSON.stringify(library, null, 2)}\n`, 'utf8')
}

const lines = [
  '# 校训官方来源核验记录 · 2026-12-21',
  '',
  '本轮只补 `motto`：逐校抓取学校官网的学校简介、学校章程、大学文化或校训释义页面，下载返回 HTTP 200 后再登记。没有据此推断英文名、主色、优势方向、排名或录取数据。每条被修改的院校记录都在 `notes` 追加了核验戳；同一学校出现在多个专业库时同步写入并在下方标明记录数。',
  '',
  '| 学校 | 写入校训 | 官网证据 URL（HTTP 200） | 官网原文摘录 | 写入记录数 |',
  '| --- | --- | --- | --- | --- |',
  ...verified.map((item) => {
    const count = changed.filter((c) => c.name === item.name).length
    return `| ${item.name} | ${item.motto} | ${item.url} | ${item.quote} | ${count} |`
  }),
  '',
  '## 汇总与明确未补',
  '',
  `- 本轮写入校训的院校记录：${changed.length} 条，覆盖 ${new Set(changed.map((c) => c.name)).size} 所学校；加上第一轮已写入的华北电力大学，共 24 所学校。`,
  '- 东北电力大学、天津工业大学、青岛理工大学：本次抓到的官网首页/学校概况/文化栏目或学校简介页面中没有可核实的校训原文，保持 `motto: null`，不根据记忆或第三方资料补写。',
  '',
  '## 相关产物',
  '',
  '- 本记录与数据写入由 `scripts/verify-mottos-20261221.mjs` 生成；首轮链接/英文名/华北电力校训见 `docs/data-verification-20261221.md`。',
  '- 缺口清单：`node scripts/audit-data-gaps.mjs`。',
  '',
]
fs.writeFileSync(path.join(root, 'docs', 'data-verification-20261221-mottos.md'), lines.join('\n'), 'utf8')

console.log(JSON.stringify({ changedRecords: changed.length, changedSchools: new Set(changed.map((c) => c.name)).size, changedBySchool: Object.fromEntries([...new Set(changed.map((c) => c.name))].map((name) => [name, changed.filter((c) => c.name === name).length])) }, null, 2))
