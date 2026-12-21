// One-off provenance patch for the 2026-12-21 official-site verification pass.
// Each URL below was fetched on 2026-12-21 and returned HTTP 200 with the
// page title recorded here. We only record facts visible on the cited page.
// Full evidence table: docs/data-verification-20261221.md
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const publicDir = path.join(root, 'public')
const verifiedAt = '2026-12-21'

const verified = [
  { name: '华北电力大学', url: 'https://www.ncepu.edu.cn/', title: '华北电力大学', motto: '团结、勤奋、求实、创新', mottoSource: 'https://www.ncepu.edu.cn/xxgk/xxjj/index.htm' },
  { name: '河北工业大学', url: 'https://www.hebut.edu.cn/', title: '河北工业大学' },
  { name: '上海电力大学', url: 'https://www.shiep.edu.cn/', title: '上海电力大学 Shanghai University of Electric Power', enName: 'Shanghai University of Electric Power' },
  { name: '东北电力大学', url: 'https://www.neepu.edu.cn/', title: '东北电力大学' },
  { name: '三峡大学', url: 'https://www.ctgu.edu.cn/', title: '三峡大学' },
  { name: '广西大学', url: 'https://www.gxu.edu.cn/', title: '广西大学' },
  { name: '福州大学', url: 'https://www.fzu.edu.cn/', title: '福州大学' },
  { name: '华东理工大学', url: 'https://www.ecust.edu.cn/', title: '华东理工大学' },
  { name: '江南大学', url: 'https://www.jiangnan.edu.cn/', title: '江南大学主页' },
  { name: '西安理工大学', url: 'https://www.xaut.edu.cn/', title: '欢迎访问西安理工大学' },
  { name: '北京化工大学', url: 'https://www.buct.edu.cn/main.htm', title: '北京化工大学' },
  { name: '浙江工业大学', url: 'https://www.zjut.edu.cn/', title: '浙江工业大学' },
  { name: '南方科技大学', url: 'https://www.sustech.edu.cn/', title: '南方科技大学' },
  { name: '江苏大学', url: 'https://www.ujs.edu.cn/', title: '江苏大学欢迎您！' },
  { name: '长春理工大学', url: 'https://www.cust.edu.cn/', title: '长春理工大学' },
  { name: '沈阳工业大学', url: 'https://www.sut.edu.cn/', title: '沈阳工业大学官方网站' },
  { name: '青岛大学', url: 'https://www.qdu.edu.cn/', title: '青岛大学 QINGDAO UNIVERSITY', enName: 'Qingdao University' },
  { name: '燕山大学', url: 'https://www.ysu.edu.cn/', title: '燕山大学' },
  { name: '武汉科技大学', url: 'https://www.wust.edu.cn/', title: '武汉科技大学' },
  { name: '东华大学', url: 'https://www.dhu.edu.cn/', title: '东华大学' },
  { name: '华侨大学', url: 'https://www.hqu.edu.cn/', title: '华侨大学' },
  { name: '天津工业大学', url: 'https://www.tiangong.edu.cn/', title: '天津工业大学' },
  { name: '浙江理工大学', url: 'https://www.zstu.edu.cn/', title: '浙江理工大学' },
  { name: '西安建筑科技大学', url: 'https://www.xauat.edu.cn/', title: '西安建筑科技大学' },
  { name: '青岛理工大学', url: 'https://www.qut.edu.cn/', title: '青岛理工大学' },
  { name: '郑州大学', url: 'https://www.zzu.edu.cn/', title: '郑州大学' },
  { name: '石家庄铁道大学', url: 'https://www.stdu.edu.cn/', title: '石家庄铁道大学' },
]

const byName = new Map(verified.map((item) => [item.name, item]))
const changed = []

for (const file of fs.readdirSync(publicDir).filter((name) => /^universities-\d{4}\.json$/.test(name))) {
  const fullPath = path.join(publicDir, file)
  const library = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
  let fileChanged = false

  for (const uni of library.universities ?? []) {
    const source = byName.get(uni.name)
    if (!source) continue
    const before = { links: uni.links, enName: uni.enName, motto: uni.motto, notes: uni.notes }
    const proofs = []

    if (!Array.isArray(uni.links) || uni.links.length === 0) {
      uni.links = [{ label: '学校官网', url: source.url }]
      proofs.push(`学校官网 ${source.url}`)
    }
    if (source.enName && !uni.enName) {
      uni.enName = source.enName
      proofs.push(`官网页面标题所载英文名「${source.enName}」`)
    }
    if (source.motto && !uni.motto) {
      uni.motto = source.motto
      proofs.push(`学校简介所载校训「${source.motto}」`)
    }
    if (proofs.length === 0) continue

    const detail = source.motto
      ? `校训摘自 ${source.mottoSource}（学校简介）、校训栏“${source.motto}”`
      : `官网首页 HTTP 200，页面标题「${source.title}」`
    const stamp = `[${verifiedAt} 官网核验] ${detail}。依此补${proofs.join('、')}；仅补上述字段，未据此推断其他字段。`
    uni.notes = uni.notes ? `${uni.notes} ${stamp}` : stamp
    changed.push({
      file,
      code: library.discipline?.code ?? file.match(/\d{4}/)?.[0],
      name: uni.name,
      fields: [
        before.links?.length === 0 ? 'links' : null,
        !before.enName && uni.enName ? 'enName' : null,
        !before.motto && uni.motto ? 'motto' : null,
      ].filter(Boolean),
      proofs,
    })
    fileChanged = true
  }

  if (fileChanged) fs.writeFileSync(fullPath, `${JSON.stringify(library, null, 2)}\n`, 'utf8')
}

const reportPath = path.join(root, 'docs', 'data-verification-20261221.md')
const lines = [
  '# 官方来源核验记录 · 2026-12-21',
  '',
  '本次只登记能在学校官网直接看到的院校身份字段。没有新增或推断录取数据、排名、优势方向、主色或其它未核实字段。以下逐个 URL 均在 2026-12-21 抓取并返回 HTTP 200；页面标题以抓取时为准。数据文件里对应的院校 `notes` 也追加了核验戳。',
  '',
  '| 学校 | 官方 URL（HTTP 200） | 页面标题 | 本次补入 | 证据页面 / 备注 |',
  '| --- | --- | --- | --- | --- |',
  ...verified.map((item) => {
    const fields = Object.entries(changed).length === 0 ? '' : changed.filter((c) => c.name === item.name).flatMap((c) => c.fields).filter((v, i, a) => a.indexOf(v) === i).map((f) => ({ links: '学校官网链接', enName: `英文名 ${item.enName ?? ''}`, motto: `校训 ${item.motto ?? ''}` })[f]).join('；')
    const evidence = item.motto ? `${item.mottoSource}（“校训：${item.motto}”）` : '官网首页'
    return `| ${item.name} | ${item.url} | ${item.title} | ${fields || '—'} | ${evidence} |`
  }),
  '',
  '## 操作影响汇总',
  '',
  `- 本次补入学校官网链接的院校记录：${changed.filter((c) => c.fields.includes('links')).length} 条（对应 ${new Set(changed.filter((c) => c.fields.includes('links')).map((c) => c.name)).size} 所学校）。`,
  `- 本次补入英文名的院校记录：${changed.filter((c) => c.fields.includes('enName')).length} 条。`,
  `- 本次补入校训的院校记录：${changed.filter((c) => c.fields.includes('motto')).length} 条。`,
  '',
  '## 明确未补的字段',
  '',
  '- 哈尔滨理工大学、兰州理工大学：官网在本次抓取中超时 / 返回 HTTP 412，未写入链接。',
  '- 中国人民解放军海军工程大学、海军大连舰艇学院：未找到可核实的公开学校官网，保持 `links: []`。',
  '- 学校主色、软科名次、QS、学科评估、优势方向、前言/简介等未在本次核验范围内，不因确认官网而补写或推断。',
  '- 英文名仅补齐在官网首页标题中直接出现的上海电力大学、青岛大学两校；其余仍保持 `null`，避免用非官方译名填充。',
  '',
  '## 产物',
  '',
  '- 本记录由 `scripts/verify-official-links-20261221.mjs` 根据同一批 HTTP 200 抓取结果生成，数据文件的修改也由该脚本落盘。',
  '- 缺口清单以更新后的数据重新生成：`node scripts/audit-data-gaps.mjs`。',
  '',
]
fs.writeFileSync(reportPath, lines.join('\n'), 'utf8')

console.log(JSON.stringify({ changedRecords: changed.length, changedSchools: new Set(changed.map((c) => c.name)).size, links: changed.filter((c) => c.fields.includes('links')).length, enName: changed.filter((c) => c.fields.includes('enName')).length, motto: changed.filter((c) => c.fields.includes('motto')).length, reportPath }, null, 2))
