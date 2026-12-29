import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { boot, client } from './helpers.mjs'
import { apiWorkers } from './api-workers.mjs'
import { selected } from '../lib/ordinary/control.mjs'
import { dispatch } from '../lib/ordinary/client.mjs'

test('API handover drains in-flight work, preserves event and document sockets, authentication and CSRF',async t=>{
  const {root,a,b,workers,select,close,env}=await apiWorkers()
  t.after(close)
  const app=await boot(env)
  t.after(()=>app.stop())
  const user=client(app.base)
  assert.equal((await user.get('/api/projects')).status,401)
  await user.register('willow@example.test')
  const project=await user.post('/api/projects',{name:'New leaves'})
  assert.equal(project.status,201)
  assert.equal(project.headers.get('x-miraleaf-api'),a)
  const id=(await user.get('/api/projects')).data[0].id
  const file=(await user.get('/api/projects/'+id)).data.files.find(f=>f.type==='text')
  const sockets=[]
  for (const path of ['/events/me','/events/'+id,'/collab/'+file.id]) {
    const socket=new WebSocket(app.base.replace('http:','ws:')+path,{headers:{cookie:user.cookie}})
    sockets.push(socket)
    await once(socket,'open')
  }
  await assert.rejects(select('../bad'))
  await assert.rejects(select('0'.repeat(16)))
  assert.equal(selected(root),a)
  const started=Promise.withResolvers(),resume=Promise.withResolvers()
  const old=dispatch(root,'projects',{},async()=>{ started.resolve(); await resume.promise; return ['old'] })
  await started.promise
  try {
    assert.equal((await select(b)).previous,a)
    workers[0].kill('SIGTERM')
    for (const path of ['/api/projects','/api/account','/api/templates','/api/library','/api/subscriptions']) {
      const res=await user.get(path)
      assert.equal(res.status,200,path)
      assert.equal(res.headers.get('x-miraleaf-api'),b)
    }
    assert.equal((await user.post('/api/projects',{name:'   '})).status,400)
    assert.equal((await user.post('/api/projects',{name:'No'},{'x-csrf-token':'wrong'})).status,403)
    assert.equal((await user.get('/api/projects')).data.length,1)
    assert.equal(workers[0].exitCode,null)
    for (const socket of sockets) {
      assert.equal(socket.readyState,WebSocket.OPEN)
      socket.ping()
      await once(socket,'pong')
    }
  } finally { resume.resolve() }
  assert.deepEqual(await old,{status:200,id:a,data:['old']})
  if (workers[0].exitCode===null) await once(workers[0],'exit')
  assert.equal(workers[0].exitCode,0)
  for (const socket of sockets) socket.close()
})

test('lost API reply never replays a write, later requests work during a worker outage',async t=>{
  const {root,workers,close}=await apiWorkers()
  t.after(close)
  let writes=0
  await assert.rejects(dispatch(root,'createProject',{body:{name:'Once'}},async()=>{
    writes++
    workers[0].kill('SIGKILL')
    await once(workers[0],'exit')
    return {id:123}
  }),{status:503})
  assert.equal(writes,1)
  assert.deepEqual(await dispatch(root,'projects',{},()=>['ok']),{status:200,id:'embedded',data:['ok']})
})

test('a new API response is observable and revoking the session during validation prevents the write',async t=>{
  const {mkdirSync}=await import('node:fs')
  const {startApi}=await import('../lib/ordinary/worker.mjs')
  const {handlers}=await import('../lib/ordinary/handlers.mjs')
  const {endpointPath}=await import('../lib/ordinary/wire.mjs')
  const {root,select,env,close}=await apiWorkers()
  t.after(close)
  const app=await boot(env)
  t.after(()=>app.stop())
  const user=client(app.base)
  await user.register('winter@example.test')
  const started=Promise.withResolvers(),resume=Promise.withResolvers()
  const id='c'.repeat(16)
  mkdirSync(root+'/'+id)
  const api=await startApi(endpointPath(root,id),id,{
    ...handlers,
    projects:async(req,invoke)=>({...await handlers.projects(req,invoke),data:['new format']}),
    createProject:async(req,invoke)=>{
      if (req.body?.name==='Paused') { started.resolve(); await resume.promise }
      return handlers.createProject(req,invoke)
    },
  })
  t.after(()=>api.drain())
  await select(id)
  assert.deepEqual((await user.get('/api/projects')).data,['new format'])
  const write=user.post('/api/projects',{name:'Paused'})
  await started.promise
  try { assert.equal((await user.post('/api/auth/logout')).status,200) }
  finally { resume.resolve() }
  assert.equal((await write).status,401)
  assert.equal(app.sql.get("SELECT count(*) AS n FROM projects WHERE name='Paused'").n,0)
})
