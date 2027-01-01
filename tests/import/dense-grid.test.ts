import { expect,it } from 'vitest'
import { parseCourseTable } from '../../electron/courseTableParser'
import {prepareGridRetry} from '../../electron/parser/gridRetry'
const rows=[['节次','星期一','星期二','星期三'],['第1节\n08:00-09:50','大学 英语\nAB123 01班\n第01,03,05,\n07,09周\n张老师\n待通知\n[置入]','物理实验\nKC1 02班\n第01.03,\n1113,15周\n张老师\n教学楼305\n[抽中]','']]
it('keeps course data separate from registration metadata and wrapped weeks',()=>{
 const {entries}=parseCourseTable(rows,[],'a.png')
 expect(entries[0]).toMatchObject({courseName:'大学英语',location:'待通知',weeksRaw:'第01,03,05,07,09周',startTime:'08:00',endTime:'09:50'})
 expect(entries[1]?.weeksRaw).toBeUndefined()
})
it('does not inherit or substitute a default for a damaged clock span',()=>{
 const {entries}=parseCourseTable([rows[0]!,['第1节\n08:00-09;50',...rows[1]!.slice(1)]],[{period:1,startTime:'08:00',endTime:'08:45'}] as never,'x.png')
 expect(entries[0]?.endTime).toBe('')
})
it('preserves small dense glyphs and keeps coordinates aligned',async()=>{
 const vLines=Array.from({length:9},(_,i)=>i*220)
 const r=await prepareGridRetry({width:1770,height:1200,gray:new Uint8Array(1770*1200)},{vLines,hLinesPerCol:vLines.slice(1).map(()=>[0,52,212,372,532,692,852,1012,1172]),masterRows:[]},()=>false)
 expect(r?.grid.vLines[1]).toBe(330)
})
