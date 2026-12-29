import net from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'

// 每次请求独占一条 Unix 连接，整段请求固定在一个版本上。无公网监听、连接复用或写入重试。
export const protocol = 1
export const validId = value => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value)
export function endpointPath(root, id) {
  if (!validId(id)) throw Error('Invalid API release')
  const path = join(root,id,'api.sock')
  if (Buffer.byteLength(path)>100) throw Error('API socket path too long')
  return path
}

export function channel(socket) {
  socket.on('error',()=>{})
  const iterator = socket[Symbol.asyncIterator]()
  let rest = Buffer.alloc(0)
  async function read(timeout=8000, limit=96*1024*1024) {
    // 超时只覆盖协议交换，不截断正在执行的业务操作。
    const timer = timeout ? setTimeout(()=>socket.destroy(),timeout) : null
    try {
      let total=0
      const chunks=[]
      for (;;) {
        if (!rest.length) {
          const {done,value} = await iterator.next()
          if (done) throw Error('API stream closed')
          rest=value
        }
        const end=rest.indexOf(10)
        const part=end<0 ? rest : rest.subarray(0,end)
        total+=part.length
        if (total>limit) throw Error('API message too large')
        chunks.push(part)
        rest=end<0 ? Buffer.alloc(0) : rest.subarray(end+1)
        if (end>=0) return JSON.parse(Buffer.concat(chunks,total).toString())
      }
    } finally { clearTimeout(timer) }
  }
  const send = value => {
    if (socket.destroyed) throw Error('API stream closed')
    socket.write(JSON.stringify(value)+'\n')
  }
  return { read, send }
}

export async function connect(path) {
  const socket=net.createConnection(path)
  try {
    await once(socket,'connect',{signal:AbortSignal.timeout(1500)})
    return {socket,...channel(socket)}
  } catch (error) { socket.destroy(); throw error }
}

export async function probe(path, id) {
  const {socket,send,read}=await connect(path)
  try {
    send({protocol,id,probe:true})
    const reply=await read(3000,32768)
    if (reply.protocol!==protocol || reply.id!==id || !Array.isArray(reply.actions)) throw Error('API probe failed')
    return reply
  } finally { socket.destroy() }
}
