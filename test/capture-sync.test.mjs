import test from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createECDH,createCipheriv,createDecipheriv,hkdfSync,randomBytes,randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { client,boot,textPdf } from './helpers.mjs'
import { captureRuntime, receiveCapture } from '../desktop/captures.mjs'
import { expireCaptures } from '../lib/routes/captures.mjs'

async function sessions(t) {
  const app=await boot()
  t.after(()=>app.stop())
  const phone=client(app.base), desktop=client(app.base), other=client(app.base)
  const user=await phone.register('pilot-inbox@example.test')
  await desktop.post('/api/auth/login',{email:user.email,password:'correct horse battery'})
  await other.register('second-pilot@example.test')
  const receive=()=>receiveCapture({origin:app.base,dataDir:app.dataDir,
    fetch:(url,o)=>fetch(url,{...o,headers:{...o.headers,cookie:desktop.cookie}})})
  return {app,phone,desktop,other,user,receive}
}

const pk=()=>createECDH('prime256v1').generateKeys('base64')
const base='/api/captures'
const start=(recipient)=>({sender:pk(),recipient,kind:'photo',parts:2})

test('capture queue restricts sessions, resumes uploads, expires leases and removes ciphertext after receipt',async t=>{
  const {app,phone,desktop,other}=await sessions(t)
  const recipient=pk(),meta=start(recipient),endpoint=base+'/'+randomUUID()
  const claim=async()=> (await desktop.post(base+'/desktop',{recipient,kinds:['photo']})).data.job
  assert.equal(await claim(),null)
  assert.equal((await other.get(base+'/desktops')).data.length,0)
  const token=(await phone.post('/api/tokens',{scope:'full',name:'script'})).data.token
  assert.ok(token)
  assert.equal((await fetch(app.base+base+'/desktops',{headers:{authorization:'Bearer '+token}})).status,403)
  assert.equal((await phone.post(endpoint,meta)).status,200)
  assert.equal((await other.get(endpoint)).status,404)
  const block=randomBytes(100)
  const put=(route,headers={})=>phone.call('PUT',endpoint+route,block,{'content-type':'application/octet-stream',...headers})
  assert.equal((await put('/parts/1')).status,409)
  const full=t.mock.method(fs,'statfsSync',()=>({bsize:4096,bavail:64}))
  try {
    assert.equal((await put('/parts/0')).status,507)
    assert.equal((await phone.get(endpoint)).data.received,0)
  } finally { full.mock.restore() }
  assert.equal((await put('/parts/0')).data.received,1)
  assert.equal((await put('/parts/0')).data.received,1)
  assert.equal((await phone.post(endpoint,meta)).data.received,1)
  assert.equal(await claim(),null)
  assert.equal((await put('/parts/1')).data.state,'queued')
  const first=await claim()
  assert.ok(first.lease)
  assert.equal(await claim(),null)
  assert.equal((await other.call('GET',endpoint+'/parts/0',undefined,{'x-capture-lease':first.lease})).status,404)
  assert.equal((await phone.get(endpoint+'/parts/0')).status,409)
  app.sql.run('UPDATE capture_jobs SET deadline=0')
  const second=await claim()
  assert.notEqual(first.lease,second.lease)
  assert.equal((await put('/result',{'x-capture-lease':first.lease})).status,409)
  assert.equal((await put('/result',{'x-capture-lease':second.lease})).status,200)
  assert.deepEqual((await phone.get(endpoint+'/result')).data,block)
  assert.equal(app.sql.get('SELECT count(*) n FROM capture_parts').n,0)
  assert.equal((await other.get(endpoint+'/result')).status,404)
  await phone.del(endpoint)
  assert.equal((await phone.get(endpoint)).status,404)
  await phone.post(endpoint,meta)
  await put('/parts/0')
  app.sql.run('UPDATE capture_jobs SET updated=0')
  expireCaptures(app.sql)
  assert.equal(app.sql.get('SELECT count(*) n FROM capture_jobs').n,0)
  assert.equal(app.sql.get('SELECT count(*) n FROM capture_parts').n,0)
})

test('actual end-to-end encrypted desktop MCP OCR, result authentication and invalid ciphertext',async t=>{
  if (!captureRuntime('/nonexistent').kinds.includes('pdf')) return t.skip('requires tesseract and poppler')
  const {phone,app,receive}=await sessions(t)
  const pdf=textPdf([['Paper glider experiment','Theory and practice'],[],['Second flight','Paper airplane']])
  const jpeg=execFileSync('pdftoppm',['-jpeg','-scale-to','1800','-singlefile','-'],{input:pdf})
  await receive()
  const [{recipient}]=(await phone.get(base+'/desktops')).data
  for (const kind of ['photo','pdf','tamper']) {
    const id=randomUUID(),route=base+'/'+id
    const fixture=kind==='pdf'?pdf:jpeg
    const ecdh=createECDH('prime256v1')
    const meta={sender:ecdh.generateKeys('base64'),recipient,kind:kind==='pdf'?'pdf':'photo',parts:2}
    const key=hkdfSync('sha256',ecdh.computeSecret(Buffer.from(recipient,'base64')),id,'Miraleaf capture v1',32)
    const aad=index=>Buffer.from([id,meta.kind,2,index].join('/'))
    assert.equal((await phone.post(route,meta)).status,200)
    const files=[Buffer.from(JSON.stringify({sizes:[fixture.length],pages:kind==='pdf'?3:1,language:'en',notes:'Private note'})),fixture]
    for (const [i,bytes] of files.entries()) {
      const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce)
      cipher.setAAD(aad(i))
      const data=Buffer.concat([nonce,cipher.update(bytes),cipher.final(),cipher.getAuthTag()])
      if (kind==='tamper') data[0]^=1
      assert.equal((await phone.call('PUT',route+'/parts/'+i,data,{'content-type':'application/octet-stream'})).status,200)
    }
    assert.ok(!Buffer.from(app.sql.get('SELECT data FROM capture_parts WHERE job=? AND position=0',id).data).includes('Private note'))
    assert.equal(await receive(),true)
    const status=(await phone.get(route)).data
    if (kind==='tamper') {
      assert.equal(status.state,'failed')
      assert.equal((await phone.get(route+'/result')).status,409)
      continue
    }
    assert.equal(status.state,'done',JSON.stringify(status))
    const output=(await phone.get(route+'/result')).data
    const decipher=createDecipheriv('aes-256-gcm',key,output.subarray(0,12))
    decipher.setAAD(aad('result'))
    decipher.setAuthTag(output.subarray(-16))
    const result=JSON.parse(Buffer.concat([decipher.update(output.subarray(12,-16)),decipher.final()]))
    assert.match(result.draft.content,/Paper/i)
    assert.match(result.draft.content,/\\begin\{document\}/)
    if (kind==='pdf') {
      assert.equal(result.draft.content.split('\\newpage').length,3)
      assert.ok(result.draft.review.some(line=>line.startsWith('P2 · 0')))
      assert.match(result.draft.original,/Second flight/i)
    }
  }
})
