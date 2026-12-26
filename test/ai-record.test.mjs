import { execFile } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Miraleaf } from '../sdk/miraleaf.mjs'

/*
 * The process record of AI use (lib/aiuse.mjs, lib/routes/aiuse.mjs) against what rules on AI in a thesis or a
 * submission ask an author to be able to hand over:
 *  - a statement naming each tool, its version, official address, purpose, stage, settings and how it was verified;
 *  - the prompts, the generated content and the material from before the tool was used, kept through the whole work;
 *  - the use marked in footnotes where it happened;
 *  - traceable evidence for questions at a defence;
 *  - for a venue: the paper before the AI edits, right after the last of them, and as submitted, with what lies between.
 */

const edit = (from, to) => ({ steps: [{ tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Clearer verb.', edits: [{ old_text: from, new_text: to }] } }], final: `Proposed: ${to}.` })

async function turn(user, projectId, text, final) {
  const sent = await user.post(`/api/projects/${projectId}/agent/messages`, { text })
  assert.equal(sent.status, 202, JSON.stringify(sent.data))
  await waitFor(async () => {
    const state = (await user.get(`/api/projects/${projectId}/agent`)).data
    const last = state.messages.at(-1)
    if (last?.role === 'error') throw new Error(last.content.text)
    return !state.busy && last?.content?.text === final
  }, 60_000, 100)
}

test('the record keeps prompts, generated content, the text from before and who took what', { timeout: 180_000 }, async () => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, MIRALEAF_PUBLIC_URL: 'https://papers.example.org' })
  try {
    const alice = client(app.base)
    await alice.register('alice-record@example.com', 'Alice Record')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Thesis <draft>', template: 'paper' })
    const read = async (path = 'sections/method.tex') => {
      const file = (await alice.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === path)
      return (await alice.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data.toString()
    }
    const open = async () => (await alice.get(`/api/projects/${projectId}/proposals?status=open`)).data
    const record = async (who = alice) => (await who.get(`/api/projects/${projectId}/ai-use/record`)).data
    const page = async (query, who = alice) => {
      const answer = await who.get(`/api/projects/${projectId}/ai-use/record?format=html&${query}`)
      return { html: answer.data.toString(), headers: answer.headers }
    }

    // Nothing yet: no versions kept, an empty record.
    assert.deepEqual((await record()).entries, [])
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/ai-use/disclosure`)).data.checkpoints, { pre: null, post: null, missed: false })

    /* A selection, a request that ends in a proposal, a plain question, a second proposal that is rejected. */
    await alice.post(`/api/projects/${projectId}/agent/context`, { file: 'sections/method.tex', line: 9, selection: { file: 'sections/method.tex', fromLine: 9, toLine: 9, text: 'We use a masking ratio of' } })
    const first = edit('We use a masking ratio of', 'We adopt a masking ratio of')
    await turn(alice, projectId, `Polish this <script>alert(1)</script>. MOCK:${JSON.stringify(first)}`, first.final)
    const before = await read()
    assert.match(before, /We use a masking ratio of/)
    await alice.post(`/api/projects/${projectId}/agent/context`, { file: 'sections/method.tex', line: 1 })
    await alice.post(`/api/projects/${projectId}/proposals/${(await open())[0].id}/accept`, { hunk: 'all' })
    assert.match(await read(), /We adopt a masking ratio of/)
    const question = { steps: [], final: 'A masking ratio is the share of patches hidden.' }
    await turn(alice, projectId, `What is a masking ratio? MOCK:${JSON.stringify(question)}`, question.final)
    const second = edit('We adopt a masking ratio of', 'We choose a masking ratio of')
    await turn(alice, projectId, `Another verb. MOCK:${JSON.stringify(second)}`, second.final)
    await alice.post(`/api/projects/${projectId}/proposals/${(await open())[0].id}/reject`, { hunk: 0 })

    /* Clearing the conversation does not clear the record. */
    assert.equal((await alice.del(`/api/projects/${projectId}/agent`)).status, 200)
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/agent`)).data.messages, [])
    const kept = await record()
    const of = action => kept.entries.filter(entry => entry.action === action)
    // In the order it happened (the model also says a word before it uses a tool: that is generated content too).
    assert.deepEqual(kept.entries.map(entry => entry.action).filter(action => action !== 'answered' && action !== 'called'), ['asked', 'proposed', 'accepted', 'asked', 'asked', 'proposed', 'rejected'])
    // Each tool the server's own agent called, with what it was called with.
    assert.deepEqual(of('called').map(entry => [entry.name, entry.ok, entry.tool.startsWith('Miraleaf agent')]), [['propose_edit', true, true], ['propose_edit', true, true]])
    assert.match(of('called')[0].text, /"path":"sections\/method\.tex"/)
    assert.deepEqual(kept.entries.map(entry => entry.at), kept.entries.map(entry => entry.at).toSorted())
    // The prompts, with the text that was selected when they were put (the material given to the tool).
    assert.match(of('asked')[0].text, /^Polish this <script>alert\(1\)<\/script>\./)
    assert.deepEqual(of('asked')[0].selection, { file: 'sections/method.tex', text: 'We use a masking ratio of' })
    assert.match(of('asked')[1].text, /^What is a masking ratio\?/)
    // The generated content: answers, and every proposed change with the text it would replace.
    for (const final of [first.final, question.final, second.final]) assert.ok(of('answered').some(entry => entry.text === final), final)
    const answers = of('answered').length
    assert.equal(of('proposed')[0].rationale, 'Clearer verb.')
    assert.equal(of('proposed')[0].changes.length, 1)
    assert.match(of('proposed')[0].changes[0].removed, /We use a masking ratio of/)
    assert.match(of('proposed')[0].changes[0].added, /We adopt a masking ratio of/)
    assert.match(of('proposed')[1].changes[0].added, /We choose a masking ratio of/)
    // Who decided, on what, where; and with which tool, named with its model.
    assert.deepEqual([of('accepted')[0].person, of('accepted')[0].path, of('accepted')[0].section, of('rejected')[0].person], ['Alice Record', 'sections/method.tex', 'Method', 'Alice Record'])
    assert.ok(of('accepted')[0].words >= 1)
    for (const entry of kept.entries) assert.match(entry.at, /^\d{4}-\d\d-\d\dT/)
    for (const entry of [...of('proposed'), ...of('answered')]) assert.match(entry.tool, /^Miraleaf agent \(/)
    assert.deepEqual([kept.totals.proposed, kept.totals.accepted, kept.totals.rejected, kept.conversation], [2, 1, 1, { asked: 3, answered: answers, called: 2 }])
    // The summary's figures and the three earlier statements are about changes, as before; the questions are noted.
    const summary = (await alice.get(`/api/projects/${projectId}/ai-use`)).data
    assert.deepEqual([summary.events, summary.totals.accepted, summary.conversation.answered], [4, 1, answers])
    const venue = (await alice.get(`/api/projects/${projectId}/ai-use/statement?style=venue`)).data
    assert.match(venue.text, /editing and polishing the text/)
    assert.ok(venue.notes.some(note => note.includes(`${answers} answers`)))

    /* The versions kept around the AI change. */
    const { checkpoints } = (await alice.get(`/api/projects/${projectId}/ai-use/disclosure`)).data
    assert.ok(checkpoints.pre && checkpoints.post && !checkpoints.missed)
    const versions = (await alice.get(`/api/projects/${projectId}/versions`)).data
    assert.deepEqual(versions.filter(version => !version.auto).map(version => version.label).sort(), ['AI 修改之后 / after the latest AI edit', 'AI 修改前 / before the first AI edit'])
    const changed = (await alice.get(`/api/projects/${projectId}/versions/${checkpoints.pre.id}/diff`)).data
    assert.deepEqual(changed.map(file => file.path), ['sections/method.tex'])
    assert.deepEqual((await alice.get(`/api/projects/${projectId}/versions/${checkpoints.post.id}/diff`)).data, [])

    /* The statement of a thesis: seven fields, and what the record cannot know asked of the author. */
    const statement = async () => (await alice.get(`/api/projects/${projectId}/ai-use/statement?style=thesis`)).data
    let thesis = await statement()
    for (const field of ['工具名称与版本号', '官方网址', '具体用途', '具体环节', '参数设置', '验证过程']) assert.ok(thesis.text.includes(field), field)
    assert.match(thesis.text, /一、工具名称与版本号：Miraleaf agent \([^)]+\)。/)
    // The site's own agent: this server's address, and no settings a person could have changed.
    assert.match(thesis.text, /二、官方网址：Miraleaf agent \([^)]+\)：https:\/\/papers\.example\.org。/)
    assert.match(thesis.text, /五、参数设置：Miraleaf agent \([^)]+\)：默认设置。/)
    assert.match(thesis.text, /四、具体环节：论文撰写与修改（\d{4}-\d\d-\d\d），涉及：Method。/)
    assert.match(thesis.text, /六、验证过程：人工智能工具提出的修改建议共 2 条，本人逐条审阅，接受 1 条（约 \d+ 字）、拒绝 1 条；/)
    assert.match(thesis.text, /七、在 Miraleaf 之外的使用：（[^）]*请在此如实补充/)
    assert.ok(thesis.notes.some(note => /第七项要由你自己写/.test(note)))
    const saved = await alice.put(`/api/projects/${projectId}/ai-use/disclosure`, { elsewhere: '用某聊天助手翻译过摘要初稿，译文经本人逐句核对。', tools: { [summary.agents[0].key]: { url: 'https://tool.example.org', params: 'temperature 0.2' } } })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.data.tools.map(tool => [tool.builtin, tool.url, tool.params]), [[true, 'https://tool.example.org', 'temperature 0.2']])
    thesis = await statement()
    assert.match(thesis.text, /二、官方网址：[^。]*https:\/\/tool\.example\.org。/)
    assert.match(thesis.text, /五、参数设置：[^。]*temperature 0\.2。/)
    assert.match(thesis.text, /七、在 Miraleaf 之外的使用：用某聊天助手翻译过摘要初稿/)
    assert.ok(!thesis.notes.some(note => /第七项要由你自己写/.test(note)))
    // The footnote of the section the change was taken in.
    const { footnotes } = saved.data
    assert.deepEqual(footnotes.map(note => note.section), ['Method'])
    assert.match(footnotes[0].text, /^本节撰写中使用了Miraleaf agent \([^)]+\)进行文字修改与润色，/)
    assert.match(footnotes[0].latex, /^\\footnote\{本节撰写中使用了/)

    /* The pages: a file to keep, with every text written as text. */
    const plain = await page('kind=record&language=zh')
    assert.match(plain.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''/)
    assert.match(plain.headers.get('content-security-policy'), /^sandbox;/)
    assert.match(plain.html, /<h1>AI 使用过程记录<\/h1>/)
    assert.ok(!plain.html.includes('<script>'), 'a prompt is never written as markup')
    assert.ok(plain.html.includes('Polish this &lt;script&gt;alert(1)&lt;/script&gt;.'))
    assert.ok(plain.html.includes('项目：Thesis &lt;draft&gt;'))
    for (const label of ['提示词', '生成内容', '选中的文字（sections/method.tex）', '原文', '改为', '理由', 'Alice Record']) assert.ok(plain.html.includes(label), label)
    const forThesis = await page('kind=thesis')
    for (const part of ['一、人工智能使用声明', '二、按章节的脚注', '三、使用前的材料', '四、各项要求在本材料中的位置', '过程记录', '版本“AI 修改前”', '\\footnote{本节撰写中使用了']) assert.ok(forThesis.html.includes(part), part)
    assert.ok(forThesis.html.includes('用某聊天助手翻译过摘要初稿'))
    const dossier = await page('kind=dossier&language=en')
    for (const part of ['1. AI-use statement', '(1) Pre-AI', '(2) Post-AI', '(3) Final', '3. From (1) to (2): the span of the AI edits', '4. From (2) to (3): the edits after', '5. Left for the authors to write', `https://papers.example.org/project/${projectId}`]) assert.ok(dossier.html.includes(part), part)
    // Between the first two checkpoints: the one line the accepted change rewrote. After them nothing was taken.
    assert.match(dossier.html, /<td>sections\/method\.tex<\/td><td>modified<\/td><td>1<\/td><td>1<\/td>/)
    assert.match(dossier.html, /AI changes accepted in this span: 1,/)
    assert.match(dossier.html, /No AI change was accepted after \(2\)/)

    /* Another member sees the changes, not this member's questions and answers; a viewer adds nothing to the statement. */
    const bea = client(app.base)
    await bea.register('bea-record@example.com', 'Bea')
    await bea.post(`/api/invites/${(await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })).data.token}/accept`)
    const hers = await record(bea)
    assert.equal(hers.hidden, 3 + answers)
    assert.deepEqual(hers.entries.map(entry => entry.action), ['called', 'proposed', 'accepted', 'called', 'proposed', 'rejected'])
    // Which tool was called she sees; what it was called with is its person's.
    assert.deepEqual(hers.entries.filter(entry => entry.action === 'called').map(entry => [entry.name, entry.text]), [['propose_edit', undefined], ['propose_edit', undefined]])
    assert.ok(!(await page('kind=record', bea)).html.includes('What is a masking ratio'))
    assert.equal((await bea.put(`/api/projects/${projectId}/ai-use/disclosure`, { elsewhere: 'x' })).status, 403)
    const outsider = client(app.base)
    await outsider.register('out-record@example.com', 'Out')
    assert.equal((await outsider.get(`/api/projects/${projectId}/ai-use/record`)).status, 404)
  } finally { await app.stop(); await llm.close?.() }
})

test('what is asked of an agent outside the server, and what it answers, is in the record too', { timeout: 60_000 }, async () => {
  const app = await boot({ MIRALEAF_AI_BACKEND: 'off' })
  try {
    const alice = client(app.base)
    await alice.register('alice-outside@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const paper = new Miraleaf({ url: app.base, token: (await alice.post('/api/tokens', { name: 'Claude Code', projectId, scope: 'agent' })).data.token }).project()
    const entries = async () => (await alice.get(`/api/projects/${projectId}/ai-use/record`)).data.entries

    // Taken back before any agent had it: nothing was asked of an AI.
    await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Never mind this one.' })
    const waiting = (await alice.get(`/api/projects/${projectId}/agent`)).data.requests[0]
    assert.deepEqual((await entries()).map(entry => [entry.action, entry.text, entry.tool]), [['asked', 'Never mind this one.', null]])
    // An agent that looks at the queue and finds this still waiting has called a tool; one that finds nothing has not been noted.
    await paper.requests()
    await alice.del(`/api/projects/${projectId}/agent/requests/${waiting.id}`)
    assert.deepEqual((await entries()).map(entry => [entry.action, entry.name]), [['called', 'list_requests']])
    await paper.requests()
    assert.equal((await entries()).length, 1)

    await alice.post(`/api/projects/${projectId}/agent/messages`, { text: 'Is the abstract too long?' })
    const taken = await paper.takeRequest()
    await paper.finishRequest(taken.requestId, { text: 'It is 96 words: within most limits.' })
    const kept = (await entries()).slice(1)
    assert.deepEqual(kept.filter(entry => entry.action !== 'called').map(entry => [entry.action, entry.text]), [['asked', 'Is the abstract too long?'], ['answered', 'It is 96 words: within most limits.']])
    assert.deepEqual(kept.filter(entry => entry.action === 'called').map(entry => entry.name), ['take_request', 'finish_request'])
    assert.equal(kept[0].person, 'Alice')
    assert.match(kept.find(entry => entry.action === 'answered').tool, /Claude Code|Miraleaf SDK|Codex/)

    /* Over MCP: a call that only reads, one that fails, one that writes — each is in the record under the client that made it. */
    const mcp = new Client({ name: 'claude-code', version: '9.9.9' })
    await mcp.connect(new StreamableHTTPClientTransport(new URL(await paper.mcpUrl()), { requestInit: { headers: { authorization: `Bearer ${paper.client.token}` } } }))
    assert.equal((await mcp.callTool({ name: 'read_file', arguments: { path: 'sections/method.tex', start_line: 1, end_line: 3 } })).isError ?? false, false)
    assert.equal((await mcp.callTool({ name: 'read_file', arguments: { path: 'no/such/file.tex' } })).isError, true)
    assert.equal((await mcp.callTool({ name: 'add_comment', arguments: { path: 'sections/method.tex', quote: 'masking ratio', text: 'Say why 0.75.' } })).isError ?? false, false)
    const viaMcp = (await entries()).slice(-4)
    assert.deepEqual(viaMcp.map(entry => [entry.action, entry.name, entry.ok]), [['called', 'read_file', true], ['called', 'read_file', false], ['called', 'add_comment', true], ['commented', undefined, undefined]])
    for (const entry of viaMcp) assert.match(entry.tool, /^Claude Code 9\.9\.9/)
    assert.match(viaMcp[0].text, /"path":"sections\/method\.tex"/)
    assert.equal(viaMcp[3].text, 'Say why 0.75.')
    // The page names the client that only read among the tools, and lists its calls.
    const html = (await alice.get(`/api/projects/${projectId}/ai-use/record?format=html`)).data.toString()
    assert.match(html, /Tools: [^<]*Claude Code 9\.9\.9/)
    assert.ok(html.includes('<code>read_file</code> <span class="todo">failed</span>'))
    assert.match(html, /\d+ tool calls by AI/)

    const prompt = { event_id: 'external-1', turn_id: 'missing-answer', role: 'user', text: '  <script>no</script>' + '长'.repeat(21000) + ' END  ', usage: '检查术语', section: '方法' }
    const result = await mcp.callTool({ name: 'record_ai_message', arguments: prompt })
    await mcp.close()
    assert.equal(result.isError ?? false, false, JSON.stringify(result.content).slice(0, 250))
    assert.equal((await paper.recordAiMessage(prompt)).skipped, 1)
    assert.equal((await entries()).at(-1).text, prompt.text)
    assert.equal((await entries()).filter(e => e.name === 'record_ai_message').length, 0)
    const endpoint = `/api/projects/${projectId}/ai-use/import`
    const reply = { event_id: 'external-2', client: 'Other', role: 'assistant', text: '保留原词。', at: '2026-01-01T09:00:00+08:00' }
    assert.equal((await alice.post(endpoint, { messages: [reply, { ...reply, text: 'conflict' }] })).status, 409)
    assert.ok(!(await entries()).some(e => e.source === 'import'))
    assert.equal((await alice.post(endpoint, { messages: [reply, reply] })).data.inserted, 1)
    assert.equal((await entries()).find(e => e.source === 'import').at, '2026-01-01T01:00:00.000Z')
    for (const kind of ['record', 'thesis', 'dossier']) {
      const page = (await alice.get(`/api/projects/${projectId}/ai-use/record?format=html&kind=${kind}&language=zh`)).data.toString()
      if (kind === 'thesis') assert.match(page, /1 轮仅有单侧记录/)
      for (const token of ['&lt;script&gt;', '长 END', '检查术语', '保留原词。', '外部回传', '文件导入', 'Is the abstract too long?']) assert.ok(page.includes(token), token)
    }
    const viewer = client(app.base)
    await viewer.register('viewer-messages@example.com', 'Viewer')
    await viewer.post(`/api/invites/${(await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })).data.token}/accept`)
    assert.equal((await viewer.post(endpoint, { messages: [reply] })).status, 403)
    assert.ok(!(await viewer.get(`/api/projects/${projectId}/ai-use/record`)).data.entries.some(e => e.source))
    const hook = (agent, event) => new Promise((resolve, reject) => {
      const child = execFile(process.execPath, ['sdk/miraleaf.mjs', 'ai-hook', '--agent', agent, '--project', projectId, '--dir', process.cwd()], {
        env: { ...process.env, MIRALEAF_TOKEN: paper.client.token, MIRALEAF_URL: app.base },
      }, error => error ? reject(error) : resolve())
      child.stdin.end(JSON.stringify({ cwd: process.cwd(), turn_id: 't1', session_id: 's', ...event }))
    })
    const question = { hook_event_name: 'UserPromptSubmit', prompt: '  exact prompt  ' }
    for (const agent of ['codex', 'claude']) {
      await hook(agent, { ...question, cwd: '/' })
      await hook(agent, question)
      await hook(agent, question)
      await hook(agent, { hook_event_name: 'Stop', last_assistant_message: 'visible reply' })
    }
    assert.deepEqual((await entries()).filter(e => e.turnId === 't1').map(e => e.text), [question.prompt, 'visible reply', question.prompt, 'visible reply'])
  } finally { await app.stop() }
})

test('a project that took AI changes before versions were kept says so and makes none up', { timeout: 60_000 }, async () => {
  const app = await boot({ MIRALEAF_AI_BACKEND: 'off' })
  try {
    const alice = client(app.base)
    await alice.register('alice-early@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const paper = new Miraleaf({ url: app.base, token: (await alice.post('/api/tokens', { name: 'Codex', projectId, scope: 'agent' })).data.token }).project()
    // An acceptance from before this was kept: a record of it, no checkpoint.
    app.services.sql.run("INSERT INTO ai_use (id,project_id,user_id,agent,action,purpose,words,created) VALUES ('early',?,NULL,'{}','accepted','editing',12,'2026-11-01T00:00:00.000Z')", projectId)
    const made = await paper.edit('sections/method.tex', { edits: [{ oldText: 'We use a masking ratio of', newText: 'We adopt a masking ratio of' }], rationale: 'Verb.' })
    await alice.post(`/api/projects/${projectId}/proposals/${made.proposalId}/accept`, { hunk: 'all' })
    const { checkpoints } = (await alice.get(`/api/projects/${projectId}/ai-use/disclosure`)).data
    assert.deepEqual([checkpoints.pre, checkpoints.missed, Boolean(checkpoints.post)], [null, true, true])
    const html = (await alice.get(`/api/projects/${projectId}/ai-use/record?format=html&kind=dossier`)).data.toString()
    assert.ok(html.includes('None: AI changes were taken into this project before such versions were kept'))
    assert.ok(!html.includes('3. From (1) to (2)'))
  } finally { await app.stop() }
})

test('the version after AI edits follows the latest one; a long list of sections says how many there are', { timeout: 120_000 }, async () => {
  const app = await boot({ MIRALEAF_AI_BACKEND: 'off' })
  try {
    const alice = client(app.base)
    await alice.register('alice-latest@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Long', template: 'blank' })
    // Ten sections, a sentence each (made up).
    const body = Array.from({ length: 10 }, (_, index) => `\\section{Part ${index + 1}}\nSentence of part ${index + 1} reports a made-up value.`).join('\n\n')
    const added = await alice.post(`/api/projects/${projectId}/files`, { path: 'chapters.tex', content: body })
    assert.equal(added.status, 201)
    const paper = new Miraleaf({ url: app.base, token: (await alice.post('/api/tokens', { name: 'Codex', projectId, scope: 'agent' })).data.token }).project()
    const kept = async () => (await alice.get(`/api/projects/${projectId}/ai-use/disclosure`)).data.checkpoints
    const changedSince = async versionId => (await alice.get(`/api/projects/${projectId}/versions/${versionId}/diff`)).data.map(file => file.path)
    const take = async part => {
      const made = await paper.edit('chapters.tex', { edits: [{ oldText: `Sentence of part ${part} reports`, newText: `Sentence of part ${part} records` }] })
      assert.equal((await alice.post(`/api/projects/${projectId}/proposals/${made.proposalId}/accept`, { hunk: 'all' })).status, 200)
    }
    await take(1)
    const first = await kept()
    assert.deepEqual([await changedSince(first.pre.id), await changedSince(first.post.id)], [['chapters.tex'], []])
    for (let part = 2; part <= 9; part += 1) await take(part)
    const last = await kept()
    // The version before stays; the one after moved to the last change, and the earlier one is gone.
    assert.equal(last.pre.id, first.pre.id)
    assert.notEqual(last.post.id, first.post.id)
    assert.deepEqual(await changedSince(last.post.id), [])
    const versions = (await alice.get(`/api/projects/${projectId}/versions`)).data
    assert.deepEqual([versions.filter(version => !version.auto).length, versions.some(version => version.id === first.post.id)], [2, false])
    // The authors' own edit afterwards is what lies between that version and the paper as it stands.
    const file = (await alice.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === 'chapters.tex')
    assert.equal((await alice.post(`/api/projects/${projectId}/files/${file.id}/splice`, { start: 0, end: 0, expected: '', text: '% Checked by the author.\n' })).status, 200)
    assert.deepEqual(await changedSince(last.post.id), ['chapters.tex'])
    const dossier = (await alice.get(`/api/projects/${projectId}/ai-use/record?format=html&kind=dossier`)).data.toString()
    assert.match(dossier, /AI changes accepted in this span: 9,/)
    assert.match(dossier, /No AI change was accepted after \(2\): what changed since is the authors&#39; own\./)
    assert.match(dossier, /4\. From \(2\) to \(3\)[^]*<td>chapters\.tex<\/td><td>modified<\/td><td>1<\/td><td>0<\/td>/)

    // Nine sections: the statements name the first of them and say how many there are.
    const statement = async style => (await alice.get(`/api/projects/${projectId}/ai-use/statement?style=${style}`)).data.text
    assert.match(await statement('thesis'), /四、具体环节：论文撰写与修改（[^）]+），涉及：Part 1、Part 2、Part 3、Part 4、Part 5、Part 6、Part 7、Part 8 等共 9 个章节（逐章见脚注和过程记录）。/)
    assert.match(await statement('venue'), /\(sections “Part 1”, “Part 2”, “Part 3”, “Part 4”, “Part 5”, “Part 6” and 3 more\)/)
    assert.match(await statement('guide'), /（涉及：Part 1、Part 2、Part 3、Part 4、Part 5、Part 6 等 9 处）/)
    assert.match(await statement('journal'), /范围：Part 1、Part 2、Part 3、Part 4、Part 5、Part 6、Part 7、Part 8 等 9 处。/)
    assert.equal((await alice.get(`/api/projects/${projectId}/ai-use/disclosure`)).data.footnotes.length, 9)
  } finally { await app.stop() }
})
