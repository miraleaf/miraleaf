import { execFile } from 'node:child_process'
import { normalizeArxiv, normalizeDoi, normalizePmcid, normalizePmid, webUrl } from '../shared/capture.js'
import { htmlInstitutions, pdfInstitutions } from './subscription-institutions.mjs'
import { firstPage, limited } from './subscription-verification.mjs'

// 不允许检索结果指定下载主机。预印本必须对版本，PMC 配图必须属于同一个存档号。
async function paperUrl({item, version, material},read) {
  const arxiv = normalizeArxiv(item.ids?.arxiv)
  if (arxiv && Number.isSafeInteger(version) && version > 0) return 'https://arxiv.org/html/' + arxiv + 'v' + version
  let pmc = normalizePmcid(item.ids?.pmcid)
  if (!pmc && !['dataset','book','chapter','dissertation'].includes(material)) {
    const pmid = normalizePmid(item.ids?.pmid), doi = normalizeDoi(item.ids?.doi)
    const id = pmid || doi
    if (!id || id.includes(',') || id.length>200) return null
    const params = new URLSearchParams({ids:id,format:'json',tool:'Miraleaf'})
    const response = await read('https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?'+params,1,8000)
    const records = JSON.parse(response.toString()).records
    const match = records?.find(r=>(!pmid || String(r.pmid)===pmid) && (!doi || normalizeDoi(r.doi)===doi))
    pmc = normalizePmcid(match?.pmcid)
  }
  return pmc && 'https://pmc.ncbi.nlm.nih.gov/articles/' + pmc + '/'
}

const plain = html => html.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi,'').replace(/<[^>]*>/g,'')
  .replace(/&(?:nbsp|#160);/g,' ').replace(/&quot;/g,'"').replace(/&(?:apos|#39);/g,"'").replace(/&amp;/g,'&')
  .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim()
const attr = (tag,key) => tag.match(new RegExp('\\s'+key+'\\s*=\\s*["\']([^"\']+)["\']','i'))?.[1]
const number = text => text.match(/^(?:fig(?:ure)?\.?|图)\s*(\d{1,3})\b/i)?.[1]

// 图号只是弱信号。优先论文中的总体方案和方法，降低局部对照、消融和附录图的权重。
function score(caption,title) {
  const lead = caption.toLowerCase().slice(0,155)
  const words = new Set(title.toLowerCase().match(/[\p{L}\d-]{4,}/gu))
  const common = [...words].filter(w => lead.includes(w)).length
  return (number(caption)==='1' ? 5 : 0) + Math.min(4,common) +
    (/\b(overview|pipeline|architecture|framework|workflow|schematic|graphical abstract)\b|总览|架构|流程/.test(lead) ? 10 : 0) +
    (/\b(proposed|our method|system design|approach|architecture|pipeline)\b/.test(lead) ? 4 : 0) -
    (/\b(ablation|supplementary|hyperparameters?|appendix|sensitivity analysis|failure cases?)\b/.test(lead) ? 12 : 0)
}

function candidates(html,url,title) {
  const pmc = url.match(/^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC(\d+)\/$/)?.[1]
  if (!pmc && !/^https:\/\/arxiv\.org\/html\/(?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})v[1-9]\d*$/i.test(url)) return []
  const found = []
  for (const block of html.split(/<figure\b/i).slice(1,81)) {
    const close = block.search(/<\/figure>/i)
    if (close < 0) continue
    const tag = block.slice(0,block.indexOf('>'))
    const body = block.slice(tag.length+1,close)
    const classes = attr(tag,'class')?.split(/\s+/)
    if (!classes?.includes(pmc ? 'fig' : 'ltx_figure') || /ltx_figure_(?:panel|subfigure)/.test(tag)) continue
    const heading = pmc && body.match(/<h[2-6]\b[^>]*>([\s\S]*?)<\/h[2-6]>/i)?.[1]
    const legend = body.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i)?.[1]
    const caption = plain([heading,legend].filter(Boolean).join(' ')).slice(0,1500)
    if (!caption || /^(?:table|algorithm|listing|supplementary|fig(?:ure)?\.?\s*S\d|\([a-z]\))/i.test(caption)) continue
    const id = attr(tag,'id')
    const source = id && /^[\w.-]+$/.test(id) ? url+'#'+id : url
    // SVG 中的 <img> 可能只是一个零件，多个面板也不能只截第一格。
    const visual = body.split(/<figcaption\b/i,1)[0]
    const images = visual.match(/<img\b[^>]*>/gi) || []
    const rank = score(caption,title)
    if (images.length > 1 || /<svg\b/i.test(visual)) {
      if (!pmc) found.push({rank,composite:true})
      continue
    }
    if (!images.length) continue
    const image = webUrl(attr(images[0],'src'),url)
    if (!image || !/\.(?:png|jpe?g|webp)$/i.test(image) || /[?#]|%2f|%5c/i.test(image)) continue
    if (pmc ? !new RegExp('^https://cdn\\.ncbi\\.nlm\\.nih\\.gov/pmc/blobs/[a-f0-9]+/'+pmc+'/[a-f0-9]+/[^/]+$','i').test(image)
      : !image.startsWith(url+'/')) continue
    found.push({rank,figure:{image,caption,source}})
  }
  return found.sort((a,b)=>b.rank-a.rank)
}

export function paperFigure(html,url,title='') {
  return candidates(html,url,title).find(f=>f.figure)?.figure ?? null
}

function poppler(command,args,bytes,signal) {
  return new Promise((resolve,reject)=>{
    const child = execFile(command,args,{signal,timeout:9000,maxBuffer:12*1024*1024,encoding:'buffer'},
      (err,out)=>err ? reject(err) : resolve(out))
    child.stdin.on('error',reject)
    child.stdin.end(bytes)
  })
}

// 组合图使用 PDF 自己的图注和页码。HTML 可能漏排整幅图，不能套用 HTML 图号。
// 仅取页首（或单栏顶部）有独立图注且边界明确的图，遇到正文、另一幅图等放弃截取。
export function pdfFigureBox(xml,title='') {
  const boxes = []
  let page = 0
  for (const match of xml.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    page++
    const w = +match[1], h = +match[2]
    if (!(w>0 && h>0)) continue
    const blocks = [...match[3].matchAll(/<block xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/block>/g)]
      .map(([,l,t,r,b,body])=>({l:+l,t:+t,r:+r,b:+b,text:plain(body)}))
    for (const b of blocks) {
      if (!number(b.text) || b.text.length<18 || b.t<h*.18 || b.t>h*.74 || b.r-b.l<w*.25 ||
          /^(?:figure|fig\.?)\s*\d+\s+(?:shows|illustrates|presents|depicts|reports|compares)\b/i.test(b.text)) continue
      const left = b.l>w*.49 ? w*.51 : Math.max(w*.07,b.l-14)
      const right = b.r<w*.51 ? w*.49 : Math.min(w*.95,b.r+14)
      if (blocks.some(o=>o.t<b.t-1 && o.b>h*.075 && o.r>left+3 && o.l<right-3 &&
          (o.text.length>115 || number(o.text) || /^abstract\b/i.test(o.text)))) continue
      const scale = 2200/Math.max(w,h)
      const top = h*.055
      boxes.push({page,caption:b.text.slice(0,1500),rank:score(b.text,title),
        crop:[left,top,right-left,b.t-top-3].map(v=>Math.floor(v*scale))})
    }
  }
  return boxes.sort((a,b)=>b.rank-a.rank)[0]
}

async function fromPdf(bytes,url,title,signal) {
  if (bytes.subarray(0,5).toString()!=='%PDF-') return null
  const xml = await poppler('pdftotext',['-bbox-layout','-l','6','-','-'],bytes,signal)
  const box = pdfFigureBox(xml.toString(),title)
  if (!box) return null
  const [x,y,w,h] = box.crop
  const image = await poppler('pdftoppm',['-singlefile','-f',String(box.page),'-scale-to','2200',
    '-x',String(x),'-y',String(y),'-W',String(w),'-H',String(h),'-png','-'],bytes,signal)
  return {source:url+'#page='+box.page,caption:box.caption,bytes:image}
}

let renderer
async function preview(bytes,trim) {
  renderer ??= import('sharp').then(m=>m.default).catch(()=>null)
  const sharp = await renderer
  const head = bytes.subarray(0,12).toString('hex')
  if (!/^(?:89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/.test(head)) throw Error('Unsupported figure')
  if (!sharp) return null
  const input = sharp(bytes,{limitInputPixels:32000000}).flatten({background:'#fff'})
  if (trim) input.trim({background:'#fff',threshold:12})
  const full = await input.resize({width:1800,height:1600,fit:'inside',withoutEnlargement:true})
    .webp({quality:90}).toBuffer({resolveWithObject:true})
  if (full.data.length>1400000 || full.info.width<160 || full.info.height<70) throw Error('Invalid figure size')
  const thumb = await sharp(full.data).resize({width:240,height:168,fit:'inside'}).webp({quality:80}).toBuffer()
  return {preview:full.data,thumb}
}

export function createFigureReader(fetch,pace) {
  return async function readFigure(row,signal=AbortSignal.timeout(65000),requested=()=>{},paperBytes) {
    const title = row.item.title || ''
    const read = (target,mb,timeout=16000) => pace(signal,async()=>{
      requested()
      const response = await fetch(target,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(timeout)]),
        headers:{'user-agent':'Miraleaf library'}})
      return limited(response,mb*1024*1024)
    })
    const url = await paperUrl(row,read).catch(()=>null)
    if (!url) return null
    const html = await read(url,6).catch(()=>null)
    const markup=html?.toString()
    const choices = markup ? candidates(markup,url,title) : []
    const pdf = url.startsWith('https://arxiv.org/') && url.replace('/html/','/pdf/')
    // 在筛选之后复用同版本的题头、核验 PDF 和配图下载。论文无图也能保留署名机构。
    if (!row.institutions?.length && markup) {
      const names=htmlInstitutions(markup,row.item)
      if(names.length) { row.institutions=names; row.institutionSource='html' }
    }
    let bytesPromise
    async function paper() {
      bytesPromise ??= Promise.resolve(paperBytes || read(pdf,20,40000)).then(async bytes=>{
        if(!row.institutions?.length && bytes.subarray(0,5).toString()==='%PDF-') {
          const page=await firstPage(bytes,signal).catch(()=>'')
          const names=pdfInstitutions(page,row.item)
          if(names.length) { row.institutions=names; row.institutionSource='pdf' }
        }
        return bytes
      })
      return bytesPromise
    }
    let triedPdf = false
    for (const choice of [...choices.filter(c=>c.figure || c===choices[0]).slice(0,3),{composite:true}]) {
      if (signal.aborted) break
      try {
        if (choice.composite) {
          if (!pdf || triedPdf) continue
          triedPdf = true
          const result = await fromPdf(await paper(),pdf,title,signal)
          if (!result) continue
          const {bytes,...figure} = result
          const files = await preview(bytes,true)
          if (files) return {figure,...files}
        } else {
          const {figure} = choice
          const files = await preview(await read(figure.image,12),false)
          // 排版系统有时漏掉脚注，仅在题头没有署名单位时才尝试首页。
          if(pdf && !row.institutions?.length && (paperBytes || /ltx_(?:authors|role_author)/.test(markup))) await paper().catch(()=>{})
          return {figure,...files}
        }
      } catch { /* 图源缺失或转换失败，尝试下一幅可验证的图。 */ }
    }
    return null
  }
}
