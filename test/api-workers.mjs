import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { endpointPath } from '../lib/ordinary/wire.mjs'
import { activate } from '../lib/ordinary/control.mjs'

export async function apiWorkers() {
  const root=mkdtempSync(join(tmpdir(),'ma-'))
  const workers=[]
  const close=async()=>{
    for (const worker of workers) {
      if (worker.exitCode!==null || worker.signalCode!==null) continue
      const done=once(worker,'exit')
      worker.kill('SIGTERM')
      await done
    }
    rmSync(root,{recursive:true,force:true})
  }
  try {
    const [a,b]=['a'.repeat(16),'b'.repeat(16)]
    for (const id of [a,b]) {
      mkdirSync(join(root,id))
      const child=spawn(process.execPath,['lib/ordinary/worker.mjs',endpointPath(root,id),id],{stdio:['ignore','pipe','inherit']})
      workers.push(child)
      const [message]=await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)})
      if (!String(message).includes('API ready')) throw Error('Worker did not start')
    }
    const select=id=>activate(root,id)
    await select(a)
    return {root,a,b,workers,select,close,env:{MIRALEAF_API_SOCKET_DIR:root}}
  } catch (error) { await close(); throw error }
}
