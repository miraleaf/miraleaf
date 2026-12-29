import { parentPort, workerData } from 'node:worker_threads'
import { openArxivIndex } from './arxiv-index.mjs'

// 解析、建索引和检索均不占用协作服务器的事件循环。
const store=openArxivIndex(workerData.file,workerData.days)
parentPort.on('message',({id,op,args})=>{
  try {
    parentPort.postMessage({id,value:store[op](...args)})
  } catch (error) {
    const reason=['expired_lease','bad_token','invalid_oai','oai_error'].includes(error.message) ? error.message : 'index_error'
    parentPort.postMessage({id,error:reason})
  }
  if (op==='close') parentPort.close()
})
