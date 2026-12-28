// 发布期间暂停接收新连接的上游转发。只转发 TCP 字节流，不解析或重放业务请求。
import net from 'node:net'
import { unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export async function healthy(host, port) {
  try {
    for (const path of ['/healthz','/api/config']) {
      const r = await fetch(`http://${host}:${port}${path}`, {
        signal:AbortSignal.timeout(2000), redirect:'error', headers:{connection:'close'},
      })
      if (!r.ok) return false
      const data = await r.json()
      if (path === '/healthz' ? data?.ok !== true : !data?.version || !Array.isArray(data.plugins)) return false
    }
    return true
  } catch { return false }
}

export function createGate({host,port,limit=512,timeout=45000}) {
  let held = false, forwarding = 0, rescue, epoch = 0
  const queue = new Set()
  const reject = socket => socket.end('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 3\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',()=>socket.destroy())
  function forward(socket) {
    if (socket.destroyed) return
    forwarding++
    const upstream = net.connect({host,port})
    let connected = false
    upstream.setTimeout(4000,()=>upstream.destroy(new Error('Connect timeout')))
    upstream.on('connect',()=>{
      upstream.setTimeout(0)
      connected = true
      socket.pipe(upstream).pipe(socket)
    })
    upstream.on('error',()=>connected ? socket.destroy() : reject(socket))
    // 一旦开始转发，即使写入失败也不向另一个实例重放请求。
    upstream.on('close',()=>{ forwarding-- })
    socket.on('close',()=>upstream.destroy())
  }
  const server = net.createServer({pauseOnConnect:true},socket=>{
    socket.on('error',()=>socket.destroy())
    if (!held) return forward(socket)
    if (queue.size >= limit) return reject(socket)
    queue.add(socket)
    const timer = setTimeout(()=>{ if (queue.delete(socket)) reject(socket) },timeout)
    socket.on('close',()=>{ clearTimeout(timer); queue.delete(socket) })
    socket.once('release',()=>{ clearTimeout(timer); forward(socket) })
  })
  async function release() {
    const current = epoch
    if (!await healthy(host,port) || current !== epoch) return 'unready'
    held = false
    clearInterval(rescue)
    for (const socket of queue) { queue.delete(socket); socket.emit('release') }
    return 'open'
  }
  function hold() {
    if (held) return 'busy'
    if (forwarding) return 'busy'
    held = true
    epoch++
    // 管理进程意外退出时，仍只向通过在线健康检查的实例恢复转发。
    // 救援检查频率不能长于排队时限，否则恰逢首次探测失败会使整批请求超时。
    const deadline = Date.now()+Math.floor(timeout*0.65)
    rescue = setInterval(()=>{ if (Date.now()>=deadline) void release() },1000)
    rescue.unref()
    return 'held'
  }
  return {server,hold,release,status:()=>({held,forwarding,queued:queue.size})}
}

// 控制面仅在中转容器内通过本地套接字访问，公网无切换接口。
const control = process.env.HANDOFF_SOCKET || '/tmp/miraleaf-handoff.sock'
async function main(mode) {
  if (mode === 'probe') {
    if (!await healthy('127.0.0.1',3000)) process.exitCode = 1
  } else if (mode === 'serve') {
    const gate = createGate({host:process.env.HANDOFF_HOST || 'superleaf',port:Number(process.env.HANDOFF_PORT || 3000)})
    try { unlinkSync(control) } catch (err) { if (err.code !== 'ENOENT') throw err }
    net.createServer(socket=>{
      socket.on('error',()=>socket.destroy())
      socket.once('data',async input=>{
        const command = input.toString()
        socket.end(command === 'hold' ? gate.hold() : command === 'open' ? await gate.release() : JSON.stringify(gate.status()))
      })
    }).listen(control)
    gate.server.listen(Number(process.env.HANDOFF_LISTEN || 3000),process.env.HANDOFF_BIND || '0.0.0.0',()=>{
      process.send?.(gate.server.address().port)
    })
  } else if (['hold','open','status'].includes(mode)) {
    const socket = net.connect(control,()=>socket.write(mode))
    socket.setTimeout(6000,()=>socket.destroy(new Error('Gate timeout')))
    socket.pipe(process.stdout)
  } else throw new Error('Unknown handoff command')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2])
