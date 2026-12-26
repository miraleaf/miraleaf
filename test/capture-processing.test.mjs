import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Readable } from 'node:stream'
import { serveMcp } from '../sdk/miraleaf.mjs'
import { documentDraft, mathTex, meetingDraft } from '../shared/capture-processing.js'

const page = (...lines) => ({ lines:lines.map(text=>typeof text==='string'?{text}:text) })
const example = documentDraft([
  page('1. Drift & lift', 'A 15% change #4', 'a = 1/2', 'x² + y² = z²', 'σ₁ = √(x+1)', 'At $t_2$ we measured lift.'),
  page('2. Second trial', 'y = (a+b)/(c+d)', '∑_1^5 x = 15', {text:'f(x) = 1', formula:'f(x) = \\frac{1}{x^2}'}, {text:'cloud',confidence:0.3}),
])
test('photo lines become an escaped, editable LaTeX document, with unsupported input left for review',()=>{
  assert.equal(example.count,7)
  assert.equal(example.incomplete,false)
  assert.equal(documentDraft([page('Paper'),page()]).incomplete,true)
  assert.equal(documentDraft([page({text:'x = {',formula:'x = {'})]).incomplete,true)
  assert.equal(example.enhanced,1)
  assert.ok(example.source.includes('\\frac{a+b}{c+d}'))
  assert.ok(example.source.includes('\\sigma _{1} = \\sqrt{x+1}'))
  assert.ok(example.source.includes('x^{2} + y^{2} = z^{2}'))
  assert.ok(example.source.includes('\\(t_{2}\\)'))
  assert.deepEqual(example.review,[{page:2,line:5,text:'cloud'}])
  assert.ok(example.source.includes('15\\% change \\#4'))
  assert.ok(example.source.includes('\\newpage'))
  for (const input of ['\\input{other}','x=\\write18{echo}','{','x^','\\foo','x=\\end{document}','x=^^12']) assert.equal(mathTex(input),null)
  const unsafe = documentDraft([page({text:'y = 4',formula:'\\input{other}'},'\\include{oops}')])
  assert.equal(unsafe.enhanced,0)
  assert.equal(unsafe.review.length,1)
  assert.ok(!unsafe.source.includes('\\include'))
})
test('spatial math requires a fraction rule and neighboring aligned terms, prose keeps inline math',()=>{
  const row=(text,x,y,w,h=20)=>({text,box:{x,y,w,h}})
  const scan=page(row('y=',50,60,40),row('a+b',125,40,60),row('c+d',125,80,60),row('2',93,140,8,12),row('E=mc',50,151,70))
  assert.ok(!documentDraft([scan]).source.includes('\\frac'))
  const {source,count}=documentDraft([{...scan,rules:[[85,60,80],[85,61,80]]}])
  assert.equal(count,2)
  assert.ok(source.includes('y=\\frac{a+b}{c+d}'))
  assert.ok(source.includes('E=mc^{2}'))
  const prose=documentDraft([page('假设 x²+y²=z²。','Use σ₁ for this test.','2026/12/11','Experiment_3')])
  assert.equal(prose.count,2)
  assert.ok(prose.source.includes('假设 \\(x^{2}+y^{2}=z^{2}\\)。'))
  assert.ok(prose.source.includes('Experiment\\_3'))
})
test('meeting and lecture notes keep evidence, timestamps, questions and later chapters',()=>{
  const source='[00:03] 我们决定采用纸翼。小林负责周五前整理飞行记录。预算是否足够？\n[1:20:10] 重点是验证风速。'
  const notes=meetingDraft(source)
  assert.match(notes,/## 结论与决定\n- \[00:03\] 我们决定采用纸翼。/)
  assert.ok(notes.includes('- [ ] [00:03] 小林负责周五前整理飞行记录。'))
  assert.ok(notes.includes('## 待确认\n- [00:03] 预算是否足够？'))
  assert.ok(notes.includes('[1:20:10] 重点是验证风速。'))
  const lecture=meetingDraft('[05:11] 升力是指气流的作用力。例如纸翼。为什么能保持高度？','lecture')
  for (const label of ['概念与定义','例子与推导','复习问题']) assert.ok(lecture.includes('## '+label))
  const voice=meetingDraft('[00:00:08.000 --> 00:00:15.040] 今天觀察飛行,我們決定改變折角,小林負責記錄距離,下一步,重新測試')
  assert.ok(voice.includes('## 结论与决定\n- [00:00:08] 我們決定改變折角'))
  assert.ok(voice.includes('- [ ] [00:00:08] 小林負責記錄距離'))
  assert.equal(meetingDraft(''),'')
  assert.ok(!meetingDraft('[00:00] Should we approve the design?', 'meeting','en').includes('## Decisions'))
})
function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-check-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
const installed = (name,args) => { try {execFileSync(name,args,{stdio:'ignore'});return true} catch {return false} }
function compile(root,engine,source) {
  fs.writeFileSync(path.join(root,'draft.tex'),source)
  // LuaTeX 字体缓存随临时工程清理，测试也能在只读的用户目录下运行。
  const env = engine === 'lualatex' ? {...process.env, TEXMFCACHE:root} : process.env
  execFileSync(engine,['-no-shell-escape','-halt-on-error','-interaction=nonstopmode','draft.tex'],{cwd:root,env,stdio:'pipe'})
  assert.ok(fs.statSync(path.join(root,'draft.pdf')).size>100)
}
test('standalone English and Chinese capture files compile locally',async t=>{
  if (!installed('pdflatex',['--version'])) return t.skip('No TeX installation')
  const root=temp(t)
  compile(root,'pdflatex',example.source)
  if (installed('kpsewhich',['ctexart.cls'])) {
    const draft=documentDraft([page('第一节 纸翼观测','速度与时间','假设 x²+y²=z²。','α = 1/2')])
    assert.match(draft.source,/^% !TeX program = lualatex/)
    if (installed('xelatex',['--version'])) compile(root,'xelatex',draft.source)
    if (installed('lualatex',['--version'])) {
      compile(root,'lualatex',draft.source)
      // 不传 CMap，验证新生成的中文文档在独立阅读器中也具备可用的文字层。
      const {getDocument} = await import('pdfjs-dist/legacy/build/pdf.mjs')
      const task = getDocument({data:new Uint8Array(fs.readFileSync(path.join(root,'draft.pdf'))),useSystemFonts:false})
      try {
        const doc = await task.promise
        const first = await doc.getPage(1)
        const content = (await first.getTextContent()).items.map(i=>i.str).join('').replace(/\s/g,'')
        assert.match(content,/纸翼观测/)
        assert.match(content,/速度与时间/)
      } finally { await task.destroy() }
    }
  }
})

test('the signed-in bridge keeps local capture calls out of network requests even when disabled', async t=>{
  const traffic=[]
  const client={url:'https://fictional.example.test',library:{local:{}},headers:{},fetch:async (url,options)=>{
    traffic.push(JSON.parse(options.body))
    return new Response(JSON.stringify({jsonrpc:'2.0',id:1,result:{tools:[]}}))
  }}
  for (const captureDir of [null,temp(t)]) {
    const list={jsonrpc:'2.0',id:1,method:'tools/list'}
    const write={jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'capture_result',arguments:{id:'invalid',content:'Fictional glider notes'}}}
    const replies=[]
    await serveMcp(client,null,{
      captureDir,input:Readable.from([list,write,[write]].map(item=>JSON.stringify(item)+'\n')),
      output:{write:line=>replies.push(JSON.parse(line))},
    })
    assert.equal(replies.find(r=>r.id===1).result.tools.filter(row=>row.name.startsWith('capture_')).length,captureDir ? 3 : 0)
    assert.ok(replies.some(r=>r.result?.isError))
    assert.ok(replies.some(r=>r.error))
    assert.deepEqual(traffic.splice(0),[list])
  }
})

test('local stdio MCP reads only exported captures, returns media and creates a result without overwrite', async t=>{
  const root=temp(t)
  const folder=(id,kind)=>{
    const dir=path.join(root,id)
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir,'capture.json'),JSON.stringify({version:1,kind,title:'Wind',parts:1,pages:kind==='pdf'?2:undefined,speechLanguage:kind==='audio'?'zh':'invalid'}))
    return dir
  }
  const id='capture-ffeeddccbbaa-aabbccdd'
  const dir=folder(id,'pdf')
  fs.writeFileSync(path.join(dir,'source.txt'),'a = 1/2')
  const audio='capture-100000000000-12345678'
  const sound=folder(audio,'audio')
  const app=new Client({name:'capture-test',version:'1'})
  await app.connect(new StdioClientTransport({ command:process.execPath,args:[path.resolve('sdk/miraleaf.mjs'),'mcp','--captures-only','--dir',root] }))
  try {
    const call = (name,args)=>app.callTool({name,arguments:args})
    assert.deepEqual((await app.listTools()).tools.map(t=>t.name),['capture_list','capture_read','capture_result'])
    const list=JSON.parse((await call('capture_list',{})).content[0].text)
    assert.equal(list.length,2)
    assert.equal(list.find(item=>item.id===id).pages,2)
    assert.equal(list.find(item=>item.id===audio).speechLanguage,'zh')
    assert.equal(list.find(item=>item.id===id).speechLanguage,undefined)
    assert.ok((await call('capture_read',{id,format:'media',part:3})).isError)
    assert.equal(JSON.parse((await call('capture_read',{id,format:'text'})).content[0].text).text,'a = 1/2')
    assert.ok((await call('capture_read',{id:'../'+id,format:'text'})).isError)
    fs.writeFileSync(path.join(sound,'source.txt'),'x'.repeat(15999)+'🍃 second')
    const first = JSON.parse((await call('capture_read',{id:audio,format:'text'})).content[0].text)
    assert.equal(first.nextOffset,15999)
    const next = JSON.parse((await call('capture_read',{id:audio,format:'text',offset:first.nextOffset})).content[0].text)
    assert.equal(next.text,'🍃 second')
    if (process.platform!=='win32') {
      fs.symlinkSync(path.join(dir,'source.txt'),path.join(dir,'draft.tex'))
      assert.ok((await call('capture_read',{id,format:'draft'})).isError)
    }
    if (installed('pdflatex',['--version']) && installed('pdftoppm',['-v'])) {
      compile(root,'pdflatex',example.source)
      fs.copyFileSync(path.join(root,'draft.pdf'),path.join(dir,'source.pdf'))
      const image=await call('capture_read',{id,format:'media',part:2})
      assert.equal(image.content[0].type,'image',image.content[0].text)
      assert.equal(Buffer.from(image.content[0].data,'base64')[0],255)
    }
    if (installed('ffmpeg',['-version'])) {
      execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=350:duration=1','-c:a','aac',path.join(sound,'00000000.m4a')])
      const response=await call('capture_read',{id:audio,format:'media'})
      assert.equal(response.content[1]?.type,'audio',response.content[0].text)
      const wav=Buffer.from(response.content[1].data,'base64')
      assert.equal(wav.toString('ascii',0,4),'RIFF')
      assert.equal(wav.readUInt32LE(40),wav.length-44)
    }
    assert.ok(!(await call('capture_result',{id,content:example.source})).isError)
    assert.ok((await call('capture_result',{id,content:example.source})).isError)
    assert.equal(fs.readFileSync(path.join(dir,'result.tex'),'utf8'),example.source)
    assert.ok(!(await call('capture_result',{id:audio,content:'## Review\n- [00:02] Flight'})).isError)
  } finally {await app.close()}
})
