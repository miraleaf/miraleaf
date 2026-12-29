import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from '../model.mjs'
import { handlers } from './handlers.mjs'
import { connect, endpointPath, protocol } from './wire.mjs'

const unavailable = () => new HttpError(503,'请求未能确认，请刷新核对结果 / Unable to confirm the request. Check its status before retrying.')

// 主服务只给出本次请求绑定的一项操作，用户身份、路由参数、凭据和 SQL 从未交给 API 选择。
export async function dispatch(root,action,request,invoke,pinned) {
  const embedded=async()=>({ ...await handlers[action](request,invoke), id:'embedded' })
  if (!root) return embedded()
  let id, link
  try {
    id=pinned ?? readFileSync(join(root,'current'),'utf8').trim()
    link=await connect(endpointPath(root,id))
  } catch (error) {
    if (pinned) throw error
    // 尚未发送请求才允许走内置兼容实现。连接建立后即使回复丢失也绝不重放。
    return embedded()
  }
  const {socket,send,read}=link
  let applicationError
  try {
    send({protocol,id,action,body:request.body,query:request.query})
    const command=await read(8000,16*1024*1024)
    if (command.type==='invalid' && Number.isInteger(command.status) && command.status>=400 && command.status<500) {
      throw new HttpError(command.status,String(command.message).slice(0,4096),command.code)
    }
    if (command.type!=='invoke') throw unavailable()
    let data
    try { data=await invoke(command.input) } catch (error) { applicationError=error; throw error }
    send({type:'value',data})
    const result=await read()
    if (result.type!=='reply' || ![200,201,202].includes(result.status)) throw unavailable()
    return {id,status:result.status,data:result.data}
  } catch (error) {
    if (applicationError || error instanceof HttpError) throw error
    throw unavailable()
  } finally { socket.destroy() }
}
