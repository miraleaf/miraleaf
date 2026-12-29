import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dispatch } from './client.mjs'
import { handlers } from './handlers.mjs'
import { endpointPath, probe, validId } from './wire.mjs'

export function selected(root,name='current') {
  try {
    const value=readFileSync(join(root,name),'utf8').trim()
    if (!validId(value)) throw Error('Invalid API pointer')
    return value
  } catch (error) { if (error.code!=='ENOENT') throw error }
}

// 探针使用虚构请求和内存回调，不建用户、不连数据库，也不允许兼容回退掩盖错误。
export async function check(root,id) {
  const status=await probe(endpointPath(root,id),id)
  assert.deepEqual(status.actions,Object.keys(handlers).sort())
  assert.equal(status.draining,false)
  const result=await dispatch(root,'createProject',{body:{name:'  Probe  '}},input=>{
    assert.equal(input.name,'Probe')
    return {project:'test'}
  },id)
  assert.deepEqual(result,{id,status:201,data:{project:'test'}})
  await assert.rejects(dispatch(root,'createProject',{body:{name:''}},()=>assert.fail(),id),{status:400})
  return {id,protocol:status.protocol,actions:status.actions.length,active:status.active}
}

// 部署程序持独占锁。指针用同目录原子替换，读取方只能看到两个完整版本之一。
function replace(root,name,id) {
  const tmp=join(root,'.'+randomUUID())
  writeFileSync(tmp,id+'\n',{flag:'wx',mode:0o600,flush:true})
  renameSync(tmp,join(root,name))
}

export async function activate(root,id) {
  const before=selected(root)
  const status=await check(root,id)
  if (before!==id) {
    if (before) replace(root,'previous',before)
    replace(root,'current',id)
  }
  return {...status,previous:selected(root,'previous')}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [mode,root,id]=process.argv.slice(2)
  if (mode==='check') console.log(JSON.stringify(await check(root,id||selected(root))))
  else if (mode==='activate') console.log(JSON.stringify(await activate(root,id)))
  else if (mode==='rollback') console.log(JSON.stringify(await activate(root,selected(root,'previous'))))
  else throw Error('Use check, activate or rollback')
}
