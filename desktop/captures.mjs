import fs from 'node:fs/promises'
import { constants, accessSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import { createHash, createECDH, hkdfSync, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { serveMcp } from '../sdk/miraleaf.mjs'
import { meetingDraft, documentDraft } from '../shared/capture-processing.js'
import { transcribeCapture, organizeRecording, chineseSpeech } from './recording.mjs'

const chunkSize = 2 * 1024 * 1024
const assert = ok => { if (!ok) throw new Error('invalid') }
const exists = (name, mode) => { try { accessSync(name,mode); return true } catch { return false } }

export function captureRuntime(dataDir, env = process.env, bundled) {
  const local = path.join(dataDir,'speech')
  const dirs = [local,...(bundled?[bundled]:[]),...(env.PATH || '').split(path.delimiter),...(
    process.platform==='win32' ? [] : ['/opt/homebrew/bin','/usr/local/bin','/usr/bin']
  )].filter(d=>path.isAbsolute(d))
  const programs = {}
  for (const name of ['whisper-cli','ffmpeg','pdftoppm','tesseract','miraleaf-speech']) {
    const file=dirs.map(d=>path.join(d,name+(process.platform==='win32'?'.exe':''))).find(p=>exists(p,constants.X_OK))
    if (file) programs[name]=file
  }
  const model = names=>names.flatMap(name=>[local,bundled].filter(Boolean).map(dir=>path.join(dir,name))).find(file=>exists(file,constants.R_OK))
  const whisperModel=env.MIRALEAF_WHISPER_MODEL || model(['ggml-large-v3.bin','ggml-large-v3-turbo.bin','ggml-large-v3-turbo-q5_0.bin','ggml-medium.bin','ggml-small.bin','ggml-base.bin','ggml-tiny.bin'])
  const sense=path.join(local,'sensevoice')
  const native=programs['miraleaf-speech'] && ['model.int8.onnx','tokens.txt'].every(f=>exists(path.join(sense,f),constants.R_OK))
  const localSpeech=native && !env.MIRALEAF_WHISPER_MODEL ?
    chineseSpeech(programs['miraleaf-speech'],sense) : undefined
  const kinds=[]
  if (programs.tesseract) {
    kinds.push('photo')
    if (programs.pdftoppm) kinds.push('pdf')
  }
  if (programs['whisper-cli'] && programs.ffmpeg && whisperModel && exists(whisperModel,constants.R_OK)) kinds.push('audio')
  return {programs,whisperModel,kinds,localSpeech}
}

// 以服务器及账号分开保存本机接收密钥。手机为每个任务生成新的临时密钥。
async function receiver(folder, origin, user) {
  const name=createHash('sha256').update(origin+'\n'+user).digest('hex')
  await fs.mkdir(folder,{recursive:true,mode:0o700})
  const file=path.join(folder,name+'.key')
  const key=createECDH('prime256v1')
  key.generateKeys()
  try { await fs.writeFile(file,key.getPrivateKey(),{flag:'wx',mode:0o600}) }
  catch (error) {
    if (error.code!=='EEXIST') throw error
    key.setPrivateKey(await fs.readFile(file))
  }
  return key
}

function channel(receiver,job) {
  const shared=receiver.computeSecret(Buffer.from(job.sender,'base64'))
  const key=hkdfSync('sha256',shared,job.id,'Miraleaf capture v1',32)
  const context=index=>Buffer.from([job.id,job.kind,job.parts,index].join('/'))
  return {
    open(index,data) {
      assert(data.length>28 && data.length<=chunkSize+28)
      const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
      decipher.setAAD(context(index))
      decipher.setAuthTag(data.subarray(-16))
      return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()])
    },
    seal(result) {
      const nonce=randomBytes(12)
      const cipher=createCipheriv('aes-256-gcm',key,nonce)
      cipher.setAAD(context('result'))
      const bytes=Buffer.from(JSON.stringify(result))
      assert(bytes.length<8*1024*1024-28)
      return Buffer.concat([nonce,cipher.update(bytes),cipher.final(),cipher.getAuthTag()])
    },
  }
}

// 在主进程内给独立的本地 MCP 服务发送 JSON-RPC。既不依赖另一个 Node 安装，也不转发给远端模型。
function mcp(root,runtime) {
  return async (name,args)=>{
    const request={jsonrpc:'2.0',method:'tools/call',id:1,params:{name,arguments:args}}
    let answer
    await serveMcp(null,null,{captureDir:root,captureRuntime:runtime,
      input:Readable.from([JSON.stringify(request)+'\n']),output:{write:line=>{answer=JSON.parse(line).result}}})
    if (!answer || answer.isError) throw new Error(args.format==='transcribe'?'audio':'ocr')
    return JSON.parse(answer.content[0].text)
  }
}

async function processFiles(job,read,root,runtime,check,requestMinutes) {
  const meta=JSON.parse((await read(0)).toString())
  const {sizes,pages,language,notes,style}=meta
  const audio=job.kind==='audio'
  assert(Array.isArray(sizes) && sizes.length>0 && sizes.every(n=>Number.isSafeInteger(n) && n>0 &&
    n<=(audio?32:job.kind==='photo'?16:96)*1024*1024))
  assert(sizes.reduce((n,s)=>n+Math.ceil(s/chunkSize),1)===job.parts)
  assert(audio || (sizes.length===1 && Number.isInteger(pages) && pages>=1 && pages<=2000 &&
    (job.kind==='pdf' || pages===1)))
  const id='capture-'+randomBytes(6).toString('hex')+'-'+randomBytes(4).toString('hex')
  const dir=path.join(root,id)
  await fs.mkdir(dir,{mode:0o700})
  let position=1
  for (const [i,size] of sizes.entries()) {
    const file=audio?String(i).padStart(8,'0')+'.m4a':job.kind==='pdf'?'source.pdf':'source.jpg'
    const out=await fs.open(path.join(dir,file),'wx',0o600)
    try {
      for (let offset=0;offset<size;offset+=chunkSize) {
        const bytes=await read(position++)
        assert(bytes.length===Math.min(chunkSize,size-offset))
        await out.writeFile(bytes)
      }
    } finally { await out.close() }
  }
  const speechLanguage=audio && ['zh','en'].includes(meta.speechLanguage) ? meta.speechLanguage :
    audio && runtime.localSpeech && language==='zh' ? 'zh' : undefined
  await fs.writeFile(path.join(dir,'capture.json'),JSON.stringify({version:1,kind:job.kind,parts:sizes.length,pages,title:'Capture',speechLanguage}))
  const call=mcp(root,runtime)
  const result={segments:[]}
  if (audio) {
    const {segments,lines} = await transcribeCapture(sizes.length, args=>call('capture_read',{id,...args}),check)
    result.segments=segments
    const original=[notes,...lines].filter(Boolean).join('\n')
    const draft=meetingDraft(original,style,language)
    let content=style==='lecture' ? draft : await organizeRecording(lines.join('\n'),draft,language,meta.minutesAI===false ? null : requestMinutes,check)
    if (style!=='lecture' && content===draft) {
      content=draft.replace(/^## 重点$/m,'## 本机摘要 · 转写摘录').replace(/^## Key points$/m,'## On-device summary · transcript excerpts')
    }
    result.draft={content,original,style,formulas:0,enhanced:0,review:[]}
  } else {
    const input=[]
    for (let part=1;part<=pages;part++) {
      check()
      const {text}=await call('capture_read',{id,part,format:'ocr'})
      input.push({lines:text.split(/\r?\n/).map(text=>({text}))})
    }
    const original=input.map(p=>p.lines.map(l=>l.text).join('\n')).join('\n\n')
    if (!original.trim()) throw new Error('empty')
    const draft=documentDraft(input)
    result.draft={content:draft.source,original,formulas:draft.count,enhanced:draft.enhanced,
      review:draft.review.map(r=>'P'+r.page+' · '+r.line+'   '+r.text)}
  }
  check()
  await call('capture_result',{id,content:result.draft.content})
  result.draft.content=await fs.readFile(path.join(dir,audio?'result.md':'result.tex'),'utf8')
  return result
}

// 一次处理一个任务。网络中断时不提交失败，租期过后自动恢复。
export async function receiveCapture({origin,dataDir,fetch,runtime=captureRuntime(dataDir),active=()=>true,minutesEnabled=()=>false}) {
  const call=async (method,route,body,lease,raw=false)=>{
    if (!active()) throw new Error('offline')
    const headers={}
    if (lease) headers['x-capture-lease']=lease
    if (method!=='GET') headers['x-csrf-token']=me.csrf
    if (body) headers['content-type']=Buffer.isBuffer(body)?'application/octet-stream':'application/json'
    const res=await fetch(origin+route,{method,headers,credentials:'include',redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(route==='/api/captures/minutes'?190000:60000),body:body&&!Buffer.isBuffer(body)?JSON.stringify(body):body}).catch(()=>null)
    if (!res?.ok) throw new Error('offline')
    return raw?Buffer.from(await res.arrayBuffer()):res.json()
  }
  const me=await call('GET','/api/me')
  if (!me.user || !me.csrf || !active()) return false
  const key=await receiver(path.join(dataDir,'capture-keys'),origin,me.user.id)
  const recipient=key.getPublicKey('base64')
  const {job}=await call('POST','/api/captures/desktop',{recipient,kinds:runtime.kinds})
  if (!job) return false
  assert(/^[0-9a-f-]{36}$/.test(job.id) && runtime.kinds.includes(job.kind) && Number.isInteger(job.parts) && job.parts<=4096)
  const base='/api/captures/'+job.id
  let lost=false
  const check=()=>{if(lost || !active()) throw new Error('offline')}
  const renew=setInterval(()=>call('POST',base+'/renew',{},job.lease).catch(()=>{lost=true}),40000)
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'miraleaf-job-'))
  try {
    const crypto=channel(key,job)
    const read=async i=>{
      check()
      return crypto.open(i,await call('GET',base+'/parts/'+i,undefined,job.lease,true))
    }
    const requestMinutes=body=>minutesEnabled(me.user.id) ? call('POST','/api/captures/minutes',body) : null
    const result=await processFiles(job,read,root,runtime,check,requestMinutes)
    check()
    await call('PUT',base+'/result',crypto.seal(result),job.lease)
  } catch (error) {
    if (error.message==='offline') throw error
    const code=['audio','ocr','empty'].includes(error.message)?error.message:'invalid'
    await call('POST',base+'/fail',{code},job.lease)
  } finally {
    clearInterval(renew)
    await fs.rm(root,{recursive:true,force:true})
  }
  return true
}
