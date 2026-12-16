// 自制测试图，避免测试发出真实的论文或图片请求。
import { deflateSync, crc32 } from 'node:zlib'

function chunk(type,data) {
  const header = Buffer.alloc(8), checksum = Buffer.alloc(4)
  header.writeUInt32BE(data.length)
  header.write(type,4)
  checksum.writeUInt32BE(crc32(data,crc32(header.subarray(4))))
  return Buffer.concat([header,data,checksum])
}
const header = Buffer.alloc(13)
header.writeUInt32BE(480)
header.writeUInt32BE(240,4)
header[8] = 8
const pixels = Buffer.alloc(481*240,250)
for (let y=0;y<240;y++) {
  pixels[y*481] = 0
  if (y>40 && y<200) pixels.fill(80,y*481+50,y*481+50+y)
}
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
  chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))])

export function sampleFigure(url) {
  const match = String(url).match(/^https:\/\/arxiv\.org\/html\/(\d+\.\d+v\d+)(\/boat.png)?$/)
  if (!match) return new Response('',{status:404})
  if (match[2]) return new Response(png,{headers:{'content-type':'image/png'}})
  return new Response('<figure class="ltx_figure" id="F2"><img src="'+match[1]+'/boat.png">'+
    '<figcaption>Figure 2: Overview of the sail. The paper sail is folded once before entering the pool. The shaded portion shows the region monitored in the experiment.</figcaption></figure>')
}
