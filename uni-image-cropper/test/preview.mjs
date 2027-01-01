import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const text=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8')
test('live preview uses full resolution canvases without repeated encoding',()=>{
 const code=text('renderer.js'),html=text('index.html')
 assert(!code.includes('.toDataURL('),'no data URL churn')
 assert(html.includes('connect-src \'self\' cropimg:'))
 for(const [k,w,h] of [['plateBigImg',256,256],['plateSmallImg',256,256],['heroImg',1180,268]]){
  const tag=html.split('<canvas ').find(s=>s.split('>')[0].includes('id="'+k+'"'))?.split('>')[0]
  assert(tag&&tag.includes('width="'+w+'"')&&tag.includes('height="'+h+'"')&&tag.includes('aria-label'))
 }
})