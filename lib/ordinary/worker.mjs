import fs from 'node:fs'
import net from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { HttpError } from '../model.mjs'
import { handlers } from './handlers.mjs'
import { channel, protocol, validId, probe } from './wire.mjs'

export async function startApi(path, id, actions=handlers) {
  if (!validId(id)) throw Error('Invalid API id')
  const manifest={protocol,id,actions:Object.keys(actions).sort()}
  let draining=false
  let active=0
  const server=net.createServer(async socket=>{
    const {read,send}=channel(socket)
    active++
    try {
      const req=await read(4000,16*1024*1024)
      if (req.protocol!==protocol || req.id!==id) throw Error('Wrong API version')
      if (req.probe) return send({...manifest,active:active-1,draining})
      if (!Object.hasOwn(actions,req.action)) throw Error('Unknown API action')
      let called=false
      const reply=await actions[req.action]({body:req.body,query:req.query},async input=>{
        if (called) throw Error('Only one command per request')
        called=true
        send({type:'invoke',input})
        const answer=await read(0)
        if (answer.type!=='value') throw Error('Invalid service response')
        return answer.data
      })
      if (!called) throw Error('Missing authorization')
      send({type:'reply',...reply})
    } catch (error) {
      if (error instanceof HttpError && error.status>=400 && error.status<500 && !socket.destroyed) {
        send({type:'invalid',status:error.status,message:error.message,code:error.code})
      }
      // 不记录请求正文、令牌、搜索条件或异常中的文献内容。
    } finally {
      active--
      socket.end()
    }
  })
  if (fs.existsSync(path)) {
    if (!fs.lstatSync(path).isSocket()) throw Error('Unexpected API socket path')
    // 仅在独占目录中恢复非正常退出留下的 socket。
    try { await probe(path,id); throw Error('API already serving') }
    catch (error) { if (error.code!=='ECONNREFUSED') throw error }
    fs.unlinkSync(path)
  }
  server.listen(path)
  await once(server,'listening')
  fs.chmodSync(path,0o600)
  return { server, get active(){return active}, drain() {
    draining=true
    return new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
  } }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [path,id]=process.argv.slice(2)
  const api=await startApi(path,id)
  console.log('API ready',id)
  let retiring=false
  const retire=async()=>{
    if (retiring) return
    retiring=true
    await api.drain()
    console.log('API drained',id)
  }
  process.on('SIGTERM',retire)
  process.on('SIGINT',retire)
}
