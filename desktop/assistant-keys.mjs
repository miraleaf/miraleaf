import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {apiTargets} from './api-chat.mjs'

// 一个服务器、账号和助手共用一份本机配置，网页仅能查询是否已配置。
export function assistantKeys({directory,storage}) {
  const temporary=new Map()
  function file(origin,user,name) {
    if (typeof name!=='string' || !Object.hasOwn(apiTargets,name)) throw Error('unknown provider')
    const key=createHash('sha256').update(JSON.stringify([origin,user,name])).digest('hex')
    return path.join(directory,key+'.json')
  }
  async function persistent() {
    try {
      return !!await storage.isAsyncEncryptionAvailable() && storage.getSelectedStorageBackend?.()!=='basic_text'
    } catch { return false }
  }
  async function record(target) {
    if (temporary.has(target)) return temporary.get(target)
    try {
      const entry=JSON.parse(await fs.readFile(target,'utf8'))
      if (entry?.encrypted && entry.model && entry.revision) return entry
    } catch { /* 首次使用、文件已删除或不可用。 */ }
  }
  async function read(entry) {
    if (entry?.memory) return entry.memory
    if (!entry?.encrypted) return ''
    try { return (await storage.decryptStringAsync(Buffer.from(entry.encrypted,'base64'))).result }
    catch { return '' }
  }
  async function save(origin,user,name,{model,key,remember,remove}) {
    const target=file(origin,user,name)
    if (remove===true) {
      await fs.rm(target,{force:true})
      temporary.delete(target)
      return
    }
    if (typeof model!=='string' || model.includes('://') || !/^[\w][\w./:-]{0,127}$/.test(model) || typeof key!=='string') throw Error('invalid')
    const secret=key.trim() || await read(await record(target))
    if (!/^[\x21-\x7e]{6,4096}$/.test(secret)) throw Error('key')
    const revision=randomUUID()
    if (!remember) {
      await fs.rm(target,{force:true})
      temporary.set(target,{memory:secret,model,revision})
      return
    }
    if (!await persistent()) throw Error('storage')
    const encrypted=Buffer.from(await storage.encryptStringAsync(secret)).toString('base64')
    await fs.mkdir(directory,{recursive:true,mode:0o700})
    const temp=target+'.'+revision
    try {
      await fs.writeFile(temp,JSON.stringify({model,revision,encrypted}),{mode:0o600,flag:'wx'})
      await fs.rename(temp,target)
    } finally { await fs.rm(temp,{force:true}).catch(()=>{}) }
    temporary.delete(target)
  }
  async function info(origin,user,name) {
    const entry=await record(file(origin,user,name))
    return {model:entry?.model??apiTargets[name].model,configured:!!entry,persisted:!!entry?.encrypted,canSave:await persistent()}
  }
  async function client(origin,user,name) {
    const target=file(origin,user,name)
    const entry=await record(target)
    if (!entry) return null
    return {name,model:entry.model,revision:entry.revision,host:apiTargets[name].host,
      async readKey() {
        const fresh=await record(target)
        return fresh?.revision===entry.revision ? read(fresh) : ''
      }}
  }
  async function list(origin,user) {
    const names=await Promise.all(Object.keys(apiTargets).map(async name=>
      await record(file(origin,user,name)) ? name : null))
    return names.filter(Boolean)
  }
  return {info,save,client,list,clear(){temporary.clear()}}
}
