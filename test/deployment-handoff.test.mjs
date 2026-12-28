import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFile, execFileSync, fork, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import { createGate, healthy } from '../deploy/handoff.mjs'
import { startServer } from '../lib/server.mjs'
import { readConfig } from '../lib/config.mjs'
import { boot, client, waitFor } from './helpers.mjs'

const host='127.0.0.1'
async function front(t,port,options) {
  const gate=createGate({host,port,...options})
  gate.server.listen(0,host)
  await once(gate.server,'listening')
  t.after(()=>gate.server.close())
  return {gate,url:`http://${host}:${gate.server.address().port}`}
}

test('候选服务独立验证。旧连接自然结束后排队，接管期间的写入只执行一次，登录和文档保留', {timeout:15000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handoff-test-'))
  const config=readConfig({MIRALEAF_DATA_DIR:dir,HOST:host,PORT:'0',MIRALEAF_AI_BACKEND:'off',MIRALEAF_SNIPPETS:'off'})
  let current=await startServer(config)
  t.after(async()=>{await current?.close(); fs.rmSync(dir,{force:true,recursive:true})})
  const {gate,url}=await front(t,config.port)
  const user=client(url)
  const account=await user.register('wave@example.test')
  const project=(await user.post('/api/projects',{name:'Wave',template:'blank'})).data.id
  const ws=new WebSocket(url.replace('http:','ws:')+'/events/'+project,{headers:{cookie:user.cookie}})
  t.after(()=>ws.terminate())
  await once(ws,'open')
  const candidate=await boot()
  try {
    assert.equal(await healthy(host,candidate.config.port),true)
    assert.equal(candidate.sql.hasAccounts(),false)
    assert.equal(gate.hold(),'busy')
    assert.equal((await user.get('/api/me')).data.user.id,account.id)
    assert.equal(ws.readyState,WebSocket.OPEN)
  } finally {await candidate.stop()}
  ws.close()
  await once(ws,'close')
  await waitFor(()=>gate.status().forwarding===0,6000)
  assert.equal(gate.hold(),'held')
  await current.close()
  current=null
  const action=user.post('/api/projects',{name:'Tide',template:'blank'})
  const reads=Array.from({length:8},()=>user.get('/api/me'))
  await waitFor(()=>gate.status().queued>=2)
  assert.equal(await gate.release(),'unready')
  current=await startServer(config)
  assert.equal(await gate.release(),'open')
  assert.equal((await action).status,201)
  for (const result of await Promise.all(reads)) assert.equal(result.data.user.id,account.id)
  assert.equal(current.sql.get('SELECT count(*) n FROM projects WHERE owner=?',account.id).n,2)
  assert.equal(current.sql.get('SELECT name FROM projects WHERE id=?',project).name,'Wave')
  assert.equal(gate.status().queued,0)
})

test('等待有上限，超过容量或时限后明确要求重试，不重放过期请求',async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const {gate,url}=await front(t,app.config.port,{limit:1,timeout:500})
  assert.equal(gate.hold(),'held')
  const pending=fetch(url+'/healthz')
  await waitFor(()=>gate.status().queued===1)
  const response=await fetch(url+'/healthz')
  assert.equal(response.status,503)
  assert.ok(response.headers.has('retry-after'))
  assert.equal((await pending).status,503)
  assert.equal(gate.status().queued,0)
  assert.equal(await gate.release(),'open')
})

test('独立中转进程只能从本地控制套接字切换。探活通过后才放行等待请求', {skip:process.platform==='win32',timeout:12000},async t=>{
  const app=await boot()
  t.after(()=>app.stop())
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gate-'))
  const env={...process.env,HANDOFF_SOCKET:path.join(dir,'cmd'),HANDOFF_HOST:host,HANDOFF_PORT:String(app.config.port),
    HANDOFF_BIND:host,HANDOFF_LISTEN:'0'}
  const pathToGate=path.resolve('deploy/handoff.mjs')
  const proc=fork(pathToGate,['serve'],{env})
  t.after(()=>{proc.kill();fs.rmSync(dir,{force:true,recursive:true})})
  const [port]=await once(proc,'message',{signal:AbortSignal.timeout(5000)})
  const command=async name=>(await promisify(execFile)(process.execPath,[pathToGate,name],{env})).stdout
  assert.equal(await command('hold'),'held')
  const pending=fetch(`http://127.0.0.1:${port}/healthz`)
  await waitFor(async()=>JSON.parse(await command('status')).queued===1)
  assert.equal(await command('open'),'open')
  assert.equal((await (await pending).json()).ok,true)
})

test('部署命令在繁忙时推迟，健康检查失败时不替换旧版', {skip:process.platform==='win32'},()=>{
  const script=fs.readFileSync('deploy/deploy-remote.sh','utf8')
  execFileSync('bash',['-n','deploy/deploy-remote.sh'])
  execFileSync('bash',['-n'],{input:script.split("<<'REMOTE'\n")[1].split('\nREMOTE')[0]})
  const run=cmd=>spawnSync('bash',['-c',`set -eu
    source deploy/rolling.sh
    DRAIN_SECONDS=0; DOCKER=stub; DC=stub; IMAGE=trial; VERIFIED_ID=artifact; APP_MODE=selfhost; PULL_ARGS=(--pull never)
    stub() { if [ "$1" = up ]; then echo "SWITCH"; elif [ "$1" = image ]; then echo artifact; elif [ "$1" = run ]; then echo "trial"; else return 1; fi; }
    sleep() { :; }
    gate_command() { echo busy; }
    ${cmd}`],{encoding:'utf8'})
  const busy=run('replace_backend serving')
  assert.equal(busy.status,75)
  assert.doesNotMatch(busy.stdout,/SWITCH/)
  const failed=run('prepare_candidate; replace_backend serving')
  assert.equal(failed.status,1)
  assert.match(failed.stderr,/failed readiness/)
  assert.doesNotMatch(failed.stdout,/SWITCH/)
  const changed=run('VERIFIED_ID=different; start_verified')
  assert.equal(changed.status,1)
  assert.doesNotMatch(changed.stdout,/SWITCH/)
  const race=run('legacy_idle(){ return 0; }; gate_command(){ echo "$1-checked" >&2; if [ "$1" = hold ]; then echo held; else echo open; fi; }; replace_backend serving')
  assert.equal(race.status,0)
  assert.equal(race.stdout.trim(),'SWITCH')
  assert.match(race.stderr,/hold-checked\nopen-checked/)
})
