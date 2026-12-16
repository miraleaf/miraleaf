import test from 'node:test'
import assert from 'node:assert/strict'
import { createDiscovery, paperFigure } from '../lib/discovery.mjs'
import { pdfFigureBox } from '../lib/subscription-figures.mjs'
import { sampleFigure } from './paper-figure.mjs'

const url = 'https://arxiv.org/html/2601.99123v2'
const boat = {version:2,item:{title:'Paper sail in motion',ids:{arxiv:'2601.99123'}}}
const tag = (id,caption,image='boat')=>'<figure class="ltx_figure" id="F'+id+'"><img src="2601.99123v2/'+image+'.png"><figcaption>Figure '+id+': '+caption+'</figcaption></figure>'

test('prefer the method over the first image, ablations and fragments of a composite figure',()=>{
  const html = tag(1,'Paper sail ablation') + tag(2,'Architecture of our proposed sail') + tag(3,'Wave motion')
  assert.equal(paperFigure(html,url,boat.item.title).source,url+'#F2')
  assert.equal(paperFigure(tag(1,'overview').replace('<img','<svg><img').replace('<figcaption>','</svg><figcaption>'),url),null)
  assert.equal(paperFigure(tag(1,'overview').replace('<img','<img src="2601.99123v2/other.png"><img'),url),null)
  assert.equal(paperFigure(tag(1,'Method').replace('v2/boat','v2/../2601.99123v1/boat'),url),null)
  assert.equal(paperFigure(tag(1,'Method'),url.replace('arxiv.org','images.example.test')),null)
})

test('a broken or oversized image falls through to another captioned image, never to an arbitrary URL',async()=>{
  const requests=[]
  const {figure} = createDiscovery(async (address,options)=>{
    requests.push([address,options.redirect])
    if(address===url) return new Response(tag(1,'Overview','bad')+tag(2,'Paper sail'))
    if(address.endsWith('bad.png')) return new Response('bad',{headers:{'content-length':'99999999'}})
    return sampleFigure(address)
  },{gap:0})
  const result = await figure(boat)
  assert.equal(result.figure.source,url+'#F2')
  assert.equal(await figure({item:{url:'https://pond.example.test',pdfUrl:'https://pond.example.test/sail.pdf'}}),null)
  assert.deepEqual(requests,[url,url+'/bad.png',url+'/boat.png'].map(link=>[link,'error']))
})

test('PMC archive resolution requires the same DOI and rejects images of another article',async()=>{
  const source='https://pmc.ncbi.nlm.nih.gov/articles/PMC9912345/'
  const image='https://cdn.ncbi.nlm.nih.gov/pmc/blobs/ab15/9912345/fe01/method.png'
  const html='<figure class="fig xbox" id="fig2"><h4>Figure 2. Paper sail.</h4><img src="'+image+'"><figcaption>Method.</figcaption></figure>'
  assert.equal(paperFigure(html.replace('9912345','9912346'),source),null)
  const row={item:{title:'Paper sail',ids:{doi:'10.9999/toy.pond'}}}
  let doi='10.9999/other'
  const {figure}=createDiscovery(async address=>{
    if(address.includes('/idconv/')) return Response.json({records:[{doi,pmcid:'PMC9912345'}]})
    if(address===source) return new Response(html)
    if(address===image) return sampleFigure(url+'/boat.png')
    throw Error()
  },{gap:0})
  assert.equal(await figure(row),null)
  doi='10.9999/TOY.POND'
  assert.deepEqual((await figure(row)).figure,{image,source:source+'#fig2',caption:'Figure 2. Paper sail. Method.'})
})

test('PDF fallback uses its own page and legend, and skips a figure preceded by prose',()=>{
  const block=(top,text)=>'<block xMin="60" yMin="'+top+'" xMax="520" yMax="'+(top+20)+'"><line><word>'+text+'</word></line></block>'
  const page=content=>'<page width="600" height="800">'+content+'</page>'
  const first=page(block(100,'Abstract. A sailboat.')+block(380,'Figure 1: Overview of the sail.'))
  const second=page(block(300,'Fig. 2: Paper sail workflow.'))
  assert.equal(pdfFigureBox(first),undefined)
  const box=pdfFigureBox(first+second)
  assert.equal(box.page,2)
  assert.equal(box.caption,'Fig. 2: Paper sail workflow.')
  assert.ok(box.crop[1]+box.crop[3]<300*2200/800)
})
