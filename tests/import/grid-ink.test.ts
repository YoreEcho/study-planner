import { it, expect } from 'vitest'
import { normalizeGridInk, prepareGridRetry } from '../../electron/parser/gridRetry'
import { detectBorders } from '../../electron/gridBorders'
for(const [bg,fg] of [[255,225],[32,104],[255,24],[255,255]] as const){
 it('handles grid gray levels '+bg+' '+fg,()=>{
 const gray=new Uint8Array(400*300).fill(bg)
 for(let i=0;i<gray.length;i++)if(i%80===0||Math.floor(i/400)%60===0)gray[i]=fg
 const image={width:400,height:300,gray}
 normalizeGridInk(image)
 expect(Boolean(detectBorders(image))).toBe(bg!==fg)
 expect(gray[401]).toBe(255)
 if(bg===255&&fg===24)expect(gray[0]).toBe(24)
 })
}
it('keeps image and border coordinates aligned on readable grids',async()=>{
 const img={width:1200,height:750,gray:new Uint8Array(1200*750).fill(255)}
 const grid={vLines:[0,240,480,720,960,1199],hLinesPerCol:Array.from({length:5},()=>[0,100,200,300,400]),masterRows:[]}
 const result=await prepareGridRetry(img,grid,()=>false)
 expect(result!.grid.vLines[1]).toBeGreaterThan(240)
 expect(result!.buffer.length).toBeLessThan(8000100)
 expect(await prepareGridRetry(img,grid,()=>true)).toBeUndefined()
})
it('ignores rows of disconnected glyphs in a solid ruled grid',()=>{
 const width=400, height=300, gray=new Uint8Array(width*height).fill(255)
 for(let i=0;i<gray.length;i++){
 const x=i%width,y=Math.floor(i/width)
 if(x%80===0||y%60===0||(y===90&&x%5<3))gray[i]=20
 }
 const grid=detectBorders({width,height,gray})!
 expect(grid.hLinesPerCol[1]).toEqual([0,60,120,180,240])
})
