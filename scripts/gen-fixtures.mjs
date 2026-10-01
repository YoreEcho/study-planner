/**
 * 测试样例生成脚本：构造最小 docx / xlsx / pdf 样例（tests/fixtures/）
 * - sample-grid.xlsx：教务网格课表 + 列表模板（两个 sheet）
 * - sample-text.xlsx：纯文本时间安排（通用导入用）
 * - sample-doc.docx：含表格与段落的培养方案（手工 ZIP 构造 WordprocessingML）
 * - sample-text.pdf：纯 ASCII 文本层 PDF（含日期/时间行，供解析链路冒烟）
 *
 * 运行：node scripts/gen-fixtures.mjs（package.json postinstall 自动执行）
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURES_DIR = path.join(ROOT, 'tests', 'fixtures')
fs.mkdirSync(FIXTURES_DIR, { recursive: true })

// ================= 最小 ZIP 构造器（docx 用） =================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** files: [{name, data(Buffer)}] → zip Buffer（全部 DEFLATE） */
function makeZip(files) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf-8')
    const crc = crc32(f.data)
    const compressed = zlib.deflateRawSync(f.data, { level: 9 })

    // Local file header
    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0) // signature
    lfh.writeUInt16LE(20, 4) // version needed
    lfh.writeUInt16LE(0x0800, 6) // flags: UTF-8
    lfh.writeUInt16LE(8, 8) // method: deflate
    lfh.writeUInt16LE(0, 10) // mod time
    lfh.writeUInt16LE(0x21, 12) // mod date
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(compressed.length, 18)
    lfh.writeUInt32LE(f.data.length, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28) // extra len
    localParts.push(lfh, nameBuf, compressed)

    // Central directory header
    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(0x02014b50, 0)
    cdh.writeUInt16LE(20, 4) // version made by
    cdh.writeUInt16LE(20, 6) // version needed
    cdh.writeUInt16LE(0x0800, 8) // flags
    cdh.writeUInt16LE(8, 10) // method
    cdh.writeUInt16LE(0, 12)
    cdh.writeUInt16LE(0x21, 14)
    cdh.writeUInt32LE(crc, 16)
    cdh.writeUInt32LE(compressed.length, 20)
    cdh.writeUInt32LE(f.data.length, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt16LE(0, 30) // extra
    cdh.writeUInt16LE(0, 32) // comment
    cdh.writeUInt16LE(0, 34) // disk
    cdh.writeUInt16LE(0, 36) // internal attrs
    cdh.writeUInt32LE(0, 38) // external attrs
    cdh.writeUInt32LE(offset, 42)
    centralParts.push(cdh, nameBuf)

    offset += 30 + nameBuf.length + compressed.length
  }

  const central = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4) // disk
  eocd.writeUInt16LE(0, 6) // cd disk
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(central.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, central, eocd])
}

// ================= docx 构造 =================

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 段落 XML */
function paraXml(text) {
  return `<w:p><w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
}

/** 表格 XML（rows: string[][]） */
function tableXml(rows) {
  const trs = rows
    .map(
      (row) =>
        `<w:tr>${row
          .map((cell) => `<w:tc><w:tcPr/><w:p><w:r><w:t xml:space="preserve">${esc(cell)}</w:t></w:r></w:p></w:tc>`)
          .join('')}</w:tr>`
    )
    .join('')
  return `<w:tbl><w:tblPr/><w:tblGrid>${rows[0].map(() => '<w:gridCol/>').join('')}</w:tblGrid>${trs}</w:tbl>`
}

function makeDocx(paragraphs, tables) {
  const bodyParts = []
  for (const p of paragraphs) bodyParts.push(paraXml(p))
  for (const t of tables) bodyParts.push(tableXml(t))

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyParts.join(
    ''
  )}<w:sectPr/></w:body></w:document>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`

  const wordRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`

  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf-8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf-8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf-8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(wordRels, 'utf-8') }
  ])
}

// ================= PDF 构造（ASCII 文本层） =================

function makePdf(lines) {
  // 内容流：每行 text（Helvetica）
  const textOps = lines
    .map((l, i) => {
      const escaped = l.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
      return `BT /F1 12 Tf 50 ${760 - i * 24} Td (${escaped}) Tj ET`
    })
    .join('\n')

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(textOps, 'ascii')} >>\nstream\n${textOps}\nendstream`
  ]

  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((obj, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'))
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xrefPos = Buffer.byteLength(pdf, 'ascii')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  return Buffer.from(pdf, 'ascii')
}

// ================= 生成样例 =================

// 1) 培养方案 docx（段落 + 课表表格）
const docxBuffer = makeDocx(
  [
    '2026级信息类培养方案（节选）',
    '第一章 课程安排说明',
    '本方案适用于2026级信息大类学生，含以下课程安排与考试安排。',
    '9月30日 期末考试',
    '2026-10-15 09:00-11:00 期中考试'
  ],
  [
    [
      ['节次', '周一', '周二', '周三', '周四', '周五'],
      ['第1-2节', '高等数学 思源302 张老师', '线性代数 思源108 李老师', '高等数学 思源302 张老师', '大学英语 思源206 王老师', '数据结构 思西201 赵老师'],
      ['第3-4节', '', '', '', '', ''],
      ['第5-6节', '大学物理 东区101 刘老师', '', '数据结构实验 XG402 赵老师', '', '']
    ],
    [['考试名称', '日期', '时间'], ['期中考试', '10月15日', '09:00-11:00'], ['期末考试', '12月30日', '14:00-16:00']]
  ]
)
fs.writeFileSync(path.join(FIXTURES_DIR, 'sample-doc.docx'), docxBuffer)
console.log('fixture: sample-doc.docx')

// 2) xlsx（用 SheetJS，在依赖安装后运行；若未安装则跳过）
try {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()

  // 教务网格（含"垂直合并单元格"：首列留空继承上一行）
  const grid = [
    ['节次', '周一', '周二', '周三', '周四', '周五'],
    ['第1-2节\n08:00-09:50', '高等数学\n思源302\n张老师', '线性代数\n思源108\n李老师', '高等数学\n思源302\n张老师', '大学英语\n思源206\n王老师', '数据结构\n思西201\n赵老师'],
    ['第3-4节\n10:00-11:50', '', '', '', '', ''],
    ['第5-6节\n14:00-15:50', '大学物理\n东区101\n刘老师', '', '数据结构实验\nXG402\n赵老师', '', ''],
    ['第7-8节', '', '体育\n东操场', '', '', '']
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), '课表')

  // 列表模板
  const list = [
    ['星期', '节次', '课程', '教室', '教师', '周次'],
    ['周一', '第1-2节', '高等数学', '思源302', '张老师', '1-16周'],
    ['周一', '第3-4节', '线性代数', '思源108', '李老师', ''],
    ['周三', '第5-6节', '数据结构', '思西201', '赵老师', '1-8周'],
    ['周五', '第9-10节', '程序设计基础', 'XG402', '钱老师', '']
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(list), '列表模板')

  XLSX.writeFile(wb, path.join(FIXTURES_DIR, 'sample-grid.xlsx'))
  console.log('fixture: sample-grid.xlsx')

  // 纯文本时间安排表（通用导入用）
  const doc = [
    ['安排'],
    ['周一 8:00-10:00 高等数学 思源302'],
    ['周三 14:00-15:50 大学英语 思西104'],
    ['10月15日 09:00-11:00 期中考试'],
    ['9月30日 期末考试']
  ]
  const wb2 = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet(doc), '安排')
  XLSX.writeFile(wb2, path.join(FIXTURES_DIR, 'sample-text.xlsx'))
  console.log('fixture: sample-text.xlsx')
} catch (err) {
  console.warn('xlsx fixtures skipped（SheetJS 未安装）：', err instanceof Error ? err.message : err)
}

// 3) PDF（ASCII 文本层）
fs.writeFileSync(
  path.join(FIXTURES_DIR, 'sample-text.pdf'),
  makePdf([
    'Study Plan (sample)',
    'Monday 08:00-09:50 Linear Algebra review',
    '2026-10-15 09:00-11:00 Midterm Exam',
    '2026-12-19 CET-4 Examination'
  ])
)
console.log('fixture: sample-text.pdf')

console.log('fixtures generated at tests/fixtures/')
