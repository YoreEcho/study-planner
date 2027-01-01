import { it, expect } from 'vitest'
import {parseCourseTable, splitCell} from '../../electron/courseTableParser'
import {extractTablesFromHtml} from '../../electron/parser/docxParser'
import {parseCsv} from '../../electron/parser/csvParser'
import {writeFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const times=[{periods:[1,2] as [number,number],start:'08:00',end:'09:50'},{periods:[3,4] as [number,number],start:'10:10',end:'12:00'}]
it('period column accepts a range without 第',()=>{
 expect(parseCourseTable([['节次','周一','周二','周三'],['1-2节','图形学','','']],times,'a.xlsx').entries[0]?.endTime).toBe('09:50')
})
it('preserves parity parentheses and nonnumeric lab location',()=>{
 expect(splitCell('岩石学\n南区实验楼\n3-15周(单周)')).toMatchObject({courseName:'岩石学',location:'南区实验楼',weeksRaw:'3-15周(单周)'})
})
it('uses vertical span only for the merged course and keeps day columns',()=>{
 const [t]=extractTablesFromHtml('<table><tr><td>节次</td><td>周二</td><td>周三</td><td>周四</td></tr><tr><td>第1-2节</td><td rowspan="2">实验课</td><td>物理学</td><td></td></tr><tr><td>第3-4节</td><td>几何学</td><td></td></tr></table>')
 expect(parseCourseTable(t!,times,'a.docx').entries.map(e=>[e.weekday,e.endTime])).toEqual([[2,'12:00'],[3,'09:50'],[3,'12:00']])
})
it('GBK CSV is decoded before parsing',async()=>{
 const f=join(mkdtempSync(join(tmpdir(),'csv-')),'t.csv')
 writeFileSync(f,Buffer.from('d6dcc3fc2cd6dcd2bb','hex'))
 expect((await parseCsv(f)).sheets[0]?.rows[0]?.[1]).toBe('周一')
})
