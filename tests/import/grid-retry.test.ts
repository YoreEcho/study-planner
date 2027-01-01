import { it, expect } from 'vitest'
import { prepareGridRetry } from '../../electron/parser/gridRetry'
import { parseCourseTable } from '../../electron/courseTableParser'

it('detects lines without assuming offsets and removes them on the retry copy', async () => {
  const width = 602, height = 411
  const gray = new Uint8Array(width*height).fill(255)
  const vLines = [8, 112, 256, 421, 590]
  const hLinesPerCol = vLines.slice(1).map(()=>[3, 82, 190, 398])
  for (const x of vLines) for(let y=0;y<height;y++)gray[y*width+x]=0
  for(const y of hLinesPerCol[0]!)gray.fill(0,y*width,(y+1)*width)
  gray[50*width+66]=10
  const r=await prepareGridRetry({gray,width,height},{vLines,hLinesPerCol,masterRows:[]},()=>false)
  expect(r).toBeDefined()
  const body=r!.buffer.subarray(-width*height)
  expect(body[50*width+66]).toBe(10)
  expect(body[50*width+112]).toBe(255)
  expect(body[190*width+124]).toBe(255)
  expect(r!.grid.vLines).toEqual(vLines)
})
it('does not retry plain non-grid images or cancelled work', async()=>{
 const img={gray:new Uint8Array(80000),width:400,height:200}
 const grid={vLines:[0,100,200,300,399],hLinesPerCol:Array.from({length:4},()=>[0,50,100,199]),masterRows:[]}
 expect(await prepareGridRetry(img,{...grid,vLines:[0,399]},()=>false)).toBeUndefined()
 expect(await prepareGridRetry(img,grid,()=>true)).toBeUndefined()
})
it('unknown weekdays stay unknown even between valid columns',()=>{
 const rows=[['时间','星期一','星期失','星期三','星期四'],['08:00-09:50','大学英语','未知课程','线性代数','大学物理']]
 const {entries}=parseCourseTable(rows,[],'grid.png')
 expect(entries.map(e=>e.weekday)).toEqual([1,3,4])
 expect(entries.some(e=>e.courseName==='未知课程')).toBe(false)
})
