import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { boot, client } from './helpers.mjs'
import { grantFolder, openWritingMcp } from '../desktop/writing-mcp.mjs'
import { createWritingBridge } from '../desktop/writing-bridge.mjs'
import { streamReader } from '../desktop/writing-cli.mjs'
import { writingClients, writingTools } from '../shared/writing-cli.js'

const rpc = (method, params = {}) => ({ jsonrpc: '2.0', method, id: 1, params })
const call = (name, args) => rpc('tools/call', { name, arguments: args })
const accept = { accept: 'application/json, text/event-stream' }
const resultOf = reply => JSON.parse(reply.result.content[0].text)

test('desktop writing uses the current editor session, scoped tools and manual review for all native providers', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const editor = client(app.base)
  const viewer = client(app.base)
  await editor.register('editor-write@example.org')
  await viewer.register('viewer-write@example.org')
  const { data: { id } } = await editor.post('/api/projects', { name: 'Waves', template: 'blank' })
  const project = '/api/projects/' + id
  const { data: { token } } = await editor.post(project + '/invites', { role: 'viewer' })
  await viewer.post('/api/invites/' + token + '/accept')
  const endpoint = name => project + '/agent/cli/' + name + '/mcp'
  const tools = rpc('tools/list')
  assert.equal((await viewer.post(endpoint('claude'), tools, accept)).status, 403)
  assert.equal((await editor.post(endpoint('other'), tools, accept)).status, 403)
  assert.equal((await editor.post(endpoint('codex'), tools, { ...accept, 'x-csrf-token': 'bad' })).status, 403)
  const file = (await editor.get(project)).data.files.find(f => f.path === 'main.tex')
  const read = async () => String((await editor.get(project + '/files/' + file.id + '/raw')).data)
  const original = await read()
  for (const [name, label] of Object.entries(writingClients)) {
    const request = async body => (await editor.post(endpoint(name), body, accept)).data
    assert.deepEqual(new Set((await request(tools)).result.tools.map(t => t.name)), writingTools)
    for (const denied of ['accept_proposal', 'library_search', 'project_create', 'add_comment']) {
      const reply = await request(call(denied, {}))
      assert.equal(reply.result.isError, true)
      assert.match(reply.result.content[0].text, /unavailable in this session/)
    }
    const change = await request(call('propose_edit', { path: 'main.tex', rationale: 'Signal check',
      edits: [{ old_text: 'Start writing here.', new_text: 'Measured frequency is 8 Hz.' }] }))
    assert.equal(change.result.isError, false)
    const [proposal] = (await editor.get(project + '/proposals?status=open')).data
    assert.equal(proposal.agentLabel, label)
    assert.equal(await read(), original)
    await editor.post(project + '/proposals/' + proposal.id + '/reject', { hunk: 'all' })
  }
  assert.equal(await read(), original)
  assert.equal((await editor.get('/api/tokens')).data.length, 0)
  assert.equal((await editor.get(project + '/agent')).data.requests.length, 0)
})

test('长稿可跨文件搜索首次读取范围外的证据，并只对主文件提交待审改稿',async t=>{
  const app=await boot()
  const controller=new AbortController()
  t.after(async()=>{controller.abort();await app.stop()})
  const author=client(app.base)
  const user=await author.register('river-writer@example.test')
  const phrase='Larkspur field observation'
  const lines=Array.from({length:5000},(_,i)=>i===4572 ? phrase+' averaged 168 units.' : 'Simulated record '+(i+1)+'.')
  const id=app.projects.create(user,{name:'River',main:'main.tex',files:[
    {path:'main.tex',type:'text',text:'\\documentclass{article}\n\\begin{document}\n\\input{records}\nResults pending.\n\\end{document}'},
    {path:'records.tex',type:'text',text:lines.join('\n')},
  ]})
  const project='/api/projects/'+id
  const forward=async body=>(await author.post(project+'/agent/cli/codex/mcp',body,accept)).data
  const bridge=await openWritingMcp({signal:controller.signal,folders:[],forward,report(){}})
  const invoke=async(name,args)=>{
    const res=await fetch(bridge.url,{method:'POST',headers:{authorization:'Bearer '+bridge.secret,'content-type':'application/json'},
      body:JSON.stringify(call(name,args))})
    const reply=await res.json()
    assert.equal(reply.result.isError,false)
    return reply
  }
  const first=resultOf(await invoke('read_file',{path:'records.tex'}))
  assert.equal(first.totalLines,5000)
  assert.ok(first.to<4573 && !first.content.includes(phrase))
  const {matches}=resultOf(await invoke('search_project',{query:phrase}))
  assert.equal(matches.length,1)
  const [file,line]=matches[0].split(':')
  assert.equal(line,'4573')
  const part=resultOf(await invoke('read_file',{path:file,start_line:Number(line)-1,end_line:Number(line)+1}))
  assert.match(part.content,/averaged 168 units/)
  const main=async()=>resultOf(await invoke('read_file',{path:'main.tex'})).content
  const original=await main()
  await invoke('propose_edit',{path:'main.tex',edits:[{old_text:'Results pending.',new_text:'Larkspur averaged 168 units.'}],
    rationale:'See records.tex, line 4573.'})
  const edits=(await author.get(project+'/proposals?status=open')).data
  assert.equal(edits.length,1)
  assert.equal(edits[0].path,'main.tex')
  assert.equal(await main(),original)
})

test('folder tools stay local, validate the grant and paginate multibyte files. Stopping closes the listener', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-folder-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const dir = path.join(root, 'samples')
  await fs.mkdir(path.join(dir, 'run'), { recursive: true })
  const text = 'a'.repeat(65535) + '实验数据'
  await fs.writeFile(path.join(dir, 'run', 'curve.csv'), text)
  await fs.writeFile(path.join(dir, '.hidden'), 'hidden')
  await fs.writeFile(path.join(dir, 'data.bin'), Buffer.from([0, 1]))
  await fs.writeFile(path.join(root, 'other'), 'private')
  await fs.link(path.join(root, 'other'), path.join(dir, 'hard-link'))
  if (process.platform !== 'win32') await fs.symlink(root, path.join(dir, 'external'))
  const folder = await grantFolder(dir)
  const signal = new AbortController()
  const requests = []
  const tools = [{ name: 'propose_edit' }, { name: 'accept_proposal' }]
  const bridge = await openWritingMcp({
    folders: [folder], report() {}, signal: signal.signal,
    forward: async body => { requests.push(body); return { result: { tools } } },
  })
  t.after(() => bridge.close())
  const post = (body, headers = {}) => fetch(bridge.url, {
    method: 'POST', headers: { authorization: 'Bearer ' + bridge.secret, ...headers }, body: JSON.stringify(body),
  })
  const ask = async body => (await post(body)).json()
  assert.equal((await post(rpc('tools/list'), { authorization: '' })).status, 403)
  assert.equal((await post(rpc('tools/list'), { origin: 'https://example.org' })).status, 403)
  assert.ok(!(JSON.stringify(await ask(rpc('tools/list'))).includes(root)))
  assert.equal((await ask(call('accept_proposal', {}))).error.code, -32601)
  const list = await ask(call('list_experiment_files', { folder: folder.id, path: 'run' }))
  assert.deepEqual(resultOf(list).entries, ['curve.csv'])
  const read = (path, offset = 0, id = folder.id) => ask(call('read_experiment_file', { folder: id, path, offset }))
  const first = resultOf(await read('run/curve.csv'))
  assert.equal(first.nextOffset, 65535)
  assert.equal(first.text + resultOf(await read('run/curve.csv', first.nextOffset)).text, text)
  for (const invalid of ['../other', '/other', '.hidden', 'data.bin', 'hard-link', 'external/other', 'run/../../other', 'run\\..\\other']) {
    assert.equal((await read(invalid)).result.isError, true, invalid)
  }
  assert.equal((await read('run/curve.csv', 0, 'not-shared')).result.isError, true)
  await fs.rename(dir, path.join(root, 'old'))
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'new'), 'replaced')
  assert.equal((await read('new')).result.isError, true)
  assert.deepEqual(requests, [{ jsonrpc: '2.0', method: 'tools/list', id: 0 }])
  signal.abort()
  await assert.rejects(post(rpc('tools/list')))
})

test('only a native choice grants access. Refusal, revocation, account change and closing the project stop access', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'writing-bridge-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  let confirm = false
  let started = 0
  let last
  let unblock
  const running = new Promise(resolve => { unblock = resolve })
  const bridge = createWritingBridge({
    fetch: async url => Response.json(url.endsWith('/me') ? { user: { id: 'a' }, csrf: 'check' } : { id: 'paper', role: 'editor' }),
    pick: async () => [dir, dir], discover: () => ({ codex: {} }), confirm: async () => confirm,
    run: async ({ prompt, folders, signal }) => {
      started++
      last = { prompt, folders }
      if (started === 2) {
        unblock()
        await new Promise(resolve => signal.addEventListener('abort', resolve))
      }
      return 'done'
    },
  })
  const request = (action, data, userId = 'a') => bridge.request({ origin: 'https://example.org', projectId: 'paper', userId, action, data })
  const input = { name: 'codex', text: 'Check my selection.', context: { file: 'a.tex', selection: { text: '12.0' } },
    history: [{ role: 'assistant', text: 'Prior reply' }], folders: ['/untrusted'] }
  const { folders } = await request('pick')
  assert.deepEqual(folders, [{ id: folders[0].id, name: path.basename(dir) }])
  assert.equal((await request('send', input)).status, 'cancelled')
  assert.equal(started, 0)
  confirm = true
  assert.equal((await request('send', { ...input, name: 'constructor' })).status, 'missing')
  assert.equal((await request('send', input)).status, 'done')
  assert.equal(last.folders[0].id, folders[0].id)
  assert.match(last.prompt, /Prior reply/)
  assert.match(last.prompt, /12\.0/)
  assert.ok(!last.prompt.includes('/untrusted'))
  await request('remove', folders[0].id)
  const job = request('send', input)
  await running
  assert.equal(last.folders.length, 0)
  assert.equal((await request('send', input)).status, 'busy')
  bridge.clear()
  assert.equal((await job).status, 'stopped')
  await request('pick')
  assert.equal((await request('send', input, 'b')).status, 'account')
  assert.equal((await request('send', input)).status, 'done')
  assert.equal(last.folders.length, 0)
})

test('CLI output is streamed once, without tool inputs, internal reasoning, diagnostics or provider credentials', () => {
  for (const name of ['codex','claude','gemini']) {
    let output = ''
    const reader = streamReader(name, text => { output += text })
    const feed = data => reader.line(JSON.stringify(data))
    reader.line('not json')
    feed({ type: 'item.completed', item: { type: 'reasoning', text: 'private' } })
    if (name === 'codex') feed({ type: 'item.completed', item: { type: 'agent_message', text: 'Hello' } })
    if (name === 'gemini') {
      feed({ type: 'message', role: 'user', content: 'question' })
      feed({ type: 'message', role: 'assistant', content: 'Hello', delta: true })
    }
    if (name === 'claude') {
      for (const text of ['He', 'llo']) feed({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } })
      feed({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } })
      feed({ type: 'result', result: 'Hello' })
    }
    assert.equal(output, 'Hello')
    assert.equal(reader.finish(0, ''), 'done')
    assert.equal(reader.finish(1, '401: API key example'), 'login')
  }
})
