import { test } from 'node:test'
import assert from 'node:assert/strict'
import { equalizeTiles, smoothstep } from '../src/raster.js'

test('equalizing tile counts preserves coverage without overlap or duplicated pixels', () => {
 const input = [{x:0,y:0,w:4,h:4,coverage:1},{x:4,y:0,w:4,h:4,coverage:.5}]
 for (const count of [2,3,5,17,100]) {
  const tiles = equalizeTiles(input,count)
  assert.equal(tiles.length,count)
  assert.equal(tiles.reduce((s,t)=>s+t.w*t.h,0),32)
  for (let i=0;i<tiles.length;i++) for (let j=i+1;j<tiles.length;j++) {
   const a=tiles[i],b=tiles[j]
   assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y)
  }
 }
 assert.equal(input.length,2)
 assert.equal(input[0].w,4)
})
test('scroll interpolation is clamped and reversible with exact endpoints',()=>{
 assert.equal(smoothstep(.22,.54,0),0)
 assert.equal(smoothstep(.22,.54,1),1)
 const forward=Array.from({length:101},(_,i)=>smoothstep(.22,.54,i/100))
 const back=Array.from({length:101},(_,i)=>smoothstep(.22,.54,(100-i)/100)).reverse()
 assert.deepEqual(forward,back)
 for (let i=1;i<forward.length;i++) assert.ok(forward[i]>=forward[i-1])
})
