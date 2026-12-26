import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boot, client } from './helpers.mjs'
import { openStore } from '../lib/store.mjs'
import { createLibrary } from '../lib/library.mjs'
import { compareEntry, createBibAudit } from '../lib/bibaudit.mjs'
import { citationsIn } from '../lib/citecheck.mjs'
import { newWords } from '../lib/aiuse.mjs'
import { parseRunLog } from '../shared/runlog.js'
import { statementsIn } from '../shared/wordcount.js'

/**
 * What agents doing research need from the paper's side: a record of AI use
 * and the statement drafted from it, every .bib entry held to where its paper
 * is recorded, cited works held to the sentences citing them, experiment logs
 * in the paper's experiment graph with claims that only a person confirms, and
 * files an agent's code made offered for a person to accept.
 */

const upload = (user, projectId, file, text) => user.post(`/api/projects/${projectId}/files?path=${encodeURIComponent(file)}`, Buffer.from(text))
const fileText = async (user, projectId, file) => {
  const { data: project } = await user.get(`/api/projects/${projectId}`)
  return (await user.get(`/api/projects/${projectId}/files/${project.files.find(entry => entry.path === file).id}/raw`)).data.toString()
}
const toolCaller = (app, projectId, token, headers = {}) => async (tool, body = {}) => {
  const response = await fetch(`${app.base}/api/sdk/projects/${projectId}/tools/${tool}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  return { status: response.status, data: await response.json() }
}

const PAPER = `\\documentclass{article}
\\begin{document}
\\section{Introduction}
Masked patch recovery learns strong visual features~\\cite{ito2022mpr}. Transformers dominate language modelling \\cite{brandao2017translation}.

\\section{Results}
Our method reaches 68.4\\% accuracy on the benchmark, a gain of 2.1 points over the baseline.

\\section{Discussion}
We leave larger models to future work.
\\bibliographystyle{plain}
\\bibliography{refs}
\\end{document}
`
const REFS = `@inproceedings{ito2022mpr,
  title = {Masked Patch Recovery Scales Visual Pretraining},
  author = {Ito, Hanae and Albers, Corin},
  booktitle = {CVPR},
  year = {2022}
}

@article{brandao2017translation,
  title = {Translation Without Recurrence},
  author = {Brand{\\~a}o, Mateus},
  journal = {Advances in Neural Information Processing Systems},
  year = {2017}
}
`

test('words written anew, statements named, run logs and citations read', () => {
  assert.equal(newWords('The model is good.', 'The model is very good and fast.'), 3)
  assert.equal(newWords('', '我们提出了新方法'), 8)
  assert.deepEqual(statementsIn('Use of generative AI'), ['aiUse'])
  assert.deepEqual(statementsIn('人工智能使用声明'), ['aiUse'])

  // An autoresearch loop's results.tsv: kept runs carry their commit, discarded and crashed ones keep it as a setting.
  const tsv = 'commit\tval_bpb\tmemory_gb\tstatus\tdescription\na1b2c3d\t0.9979\t44.0\tkeep\tbaseline\nb2c3d4e\t0.9932\t44.2\tkeep\tincrease LR to 0.04\nc3d4e5f\t1.0050\t44.0\tdiscard\tswitch to GeLU\nd4e5f6a\t0.0000\t0.0\tcrash\tdouble the model width (OOM)\n'
  const runs = parseRunLog(tsv, 'results.tsv')
  assert.deepEqual(runs.map(run => [run.runId, run.status, run.commit?.commit, run.config.commit, run.metrics.val_bpb]), [
    ['results#1', 'keep', 'a1b2c3d', undefined, 0.9979], ['results#2', 'keep', 'b2c3d4e', undefined, 0.9932],
    ['results#3', 'discard', undefined, 'c3d4e5f', 1.005], ['results#4', 'crash', undefined, 'd4e5f6a', 0],
  ])
  assert.equal(runs[1].summary, 'increase LR to 0.04')
  const jsonl = '{"run_id":"exp-7","metrics":{"acc":0.71},"config":{"lr":0.001},"status":"keep"}\n{"name":"exp-8","acc":0.69,"optimizer":"adam"}\n'
  assert.deepEqual(parseRunLog(jsonl, 'log.jsonl').map(run => [run.runId, run.metrics.acc, run.config.lr ?? run.config.optimizer]), [['exp-7', 0.71, 0.001], ['exp-8', 0.69, 'adam']])

  // A citation and its sentence; the key a verdict is kept by leaves citations out.
  const found = citationsIn('Intro.\n\nWe follow prior work~\\cite{a,b}. As shown by \\citet{c}, it works.\n% \\cite{hidden}\n')
  assert.deepEqual(found.map(item => [item.keys, item.sentence]), [[['a', 'b'], 'We follow prior work~\\cite{a,b}.'], [['c'], 'As shown by \\citet{c}, it works.']])
  assert.equal(citationsIn('We follow prior work.')[0], undefined)
  assert.equal(found[0].hash, citationsIn('We follow prior work~\\cite{a,b,d}.')[0].hash)

  // An entry against its record.
  assert.deepEqual(compareEntry({ title: 'Translation without recurrence', authors: ['Mateus Brandão'], date: '2017' }, { title: 'Translation Without Recurrence', authors: ['Mateus Brandão', 'Ingrid Solheim'], date: '2017' }), { fields: [], notes: [] })
  assert.deepEqual(compareEntry({ title: 'Layered Inference', authors: ['Jane Smith'], date: '2010' }, { title: 'Layered Inference', authors: ['Yara Lecomte'], date: '2015' }).fields.map(field => field.field), ['authors', 'year'])
})

test('the AI-use record of a database from before it began', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-aiuse-'))
  try {
    const sql = openStore(dir)
    const user = sql.addUser({ email: 'old@example.com', name: 'Old' })
    sql.run("INSERT INTO projects (id,name,owner,main,created,updated) VALUES ('p1','P',?,'main.tex','2026-01-01','2026-01-01')", user.id)
    sql.run("INSERT INTO files (id,project_id,path,type,state,size,updated) VALUES ('f1','p1','main.tex','text',x'00',0,'2026-01-01')")
    sql.run("INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,source,status,created,updated,applied) VALUES ('x1','p1',?,'f1','a','b','agent','done','2026-01-02','2026-01-03',1)", user.id)
    sql.run("INSERT INTO comments (id,project_id,author,by_agent,content,created) VALUES ('c1','p1',?,1,'【R1 Rigor】 weak baseline','2026-01-04')", user.id)
    sql.close()
    // As a revision from before the record left it.
    const raw = new DatabaseSync(path.join(dir, 'miraleaf.sqlite'))
    raw.exec('DROP TABLE ai_use; ALTER TABLE proposals DROP COLUMN agent; ALTER TABLE comments DROP COLUMN agent; ALTER TABLE tokens DROP COLUMN client;')
    raw.close()
    const again = openStore(dir)
    assert.deepEqual(again.all('SELECT action, purpose, agent FROM ai_use ORDER BY created').map(row => [row.action, row.purpose, JSON.parse(row.agent).kind]), [['proposed', 'editing', 'unrecorded'], ['accepted', 'editing', 'unrecorded'], ['commented', 'review', 'unrecorded']])
    again.close()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('research tools: AI use, bibliography audit, citation checks, runs and claims, files offered', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const alice = client(app.base)
  await alice.register('alice-research@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Research', template: 'blank' })
  await upload(alice, projectId, 'main.tex', PAPER)
  await upload(alice, projectId, 'refs.bib', REFS)
  const { data: { token } } = await alice.post('/api/tokens', { name: 'Claude Code', projectId, scope: 'agent' })
  const { data: { token: full } } = await alice.post('/api/tokens', { name: 'script', projectId, scope: 'full' })
  const call = toolCaller(app, projectId, token)

  await t.test('the agent names itself, its edits are recorded, and a statement is drafted', async () => {
    // A client names itself when it connects over MCP.
    const init = await fetch(`${app.base}/api/sdk/projects/${projectId}/mcp`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.316' } } }),
    })
    assert.equal(init.status, 200)
    assert.deepEqual((await call('identify_agent', { model: 'claude-opus-5-5' })).data, { recordedAs: 'Claude Code 2.1.316 (claude-opus-5-5)' })

    const edit = await call('propose_edit', { path: 'main.tex', rationale: 'clearer', edits: [{ old_text: 'We leave larger models to future work.', new_text: 'We leave larger models and longer schedules to future work.' }] })
    assert.equal(edit.status, 200)
    const other = await call('propose_edit', { path: 'main.tex', rationale: 'bolder', edits: [{ old_text: 'Masked patch recovery learns strong', new_text: 'Masked patch recovery always learns the strongest' }] })
    const { data: open } = await alice.get(`/api/projects/${projectId}/proposals?status=open`)
    assert.deepEqual(open.map(proposal => proposal.agentLabel), ['Claude Code 2.1.316 (claude-opus-5-5)', 'Claude Code 2.1.316 (claude-opus-5-5)'])
    // Proposed and not yet accepted is AI use too: the draft names it, and says to draft again before submitting.
    const early = (await alice.get(`/api/projects/${projectId}/ai-use/statement?style=venue`)).data
    assert.match(early.text, /^The authors used Claude Code 2\.1\.316 \(claude-opus-5-5\) while preparing this paper \([\d-]+\), for editing and polishing the text\./)
    assert.ok(early.notes.some(note => /No AI suggestion has been accepted yet/.test(note)))
    await alice.post(`/api/projects/${projectId}/proposals/${edit.data.proposalId}/accept`, { hunk: 'all' })
    await alice.post(`/api/projects/${projectId}/proposals/${other.data.proposalId}/reject`, { hunk: 'all' })
    await call('add_comment', { path: 'main.tex', quote: 'a gain of 2.1 points', text: 'Which baseline?' })

    const { data: summary } = await alice.get(`/api/projects/${projectId}/ai-use`)
    assert.deepEqual(summary.totals, { proposed: 2, accepted: 1, rejected: 1, acceptedWords: 3, comments: 1 })
    assert.deepEqual(summary.agents.map(agent => [agent.label, agent.accepted, agent.client]), [['Claude Code 2.1.316 (claude-opus-5-5)', 1, 'claude-code']])
    assert.deepEqual(summary.purposes.editing.sections, ['Discussion'])

    const { data: venue } = await alice.get(`/api/projects/${projectId}/ai-use/statement?style=venue&language=en`)
    assert.match(venue.text, /^The authors used Claude Code 2\.1\.316 \(claude-opus-5-5\) while preparing this paper \(\d{4}-\d\d-\d\d\), for editing and polishing the text \(section “Discussion”\) and commenting on the draft\. Every suggestion was reviewed by an author and accepted or rejected \(1 accepted, about 3 words\); the authors take full responsibility for the content\.$/)
    assert.ok(venue.notes.some(note => /Import missing external messages from JSON/.test(note)))
    const { data: guide } = await alice.get(`/api/projects/${projectId}/ai-use/statement?style=guide`)
    assert.match(guide.text, /^AI 使用声明：本文在写作过程中使用了Claude Code 2\.1\.316 \(claude-opus-5-5\)（使用时间：[\d-]+），用于文字修改与润色（涉及：Discussion）和对草稿提出意见。作者审阅了全部 AI 修改建议，接受其中 1 条（约 3 字）/)

    // Accepted AI suggestions and no statement in the paper: the Submit checks say so, until one is there.
    const finding = async () => (await alice.get(`/api/projects/${projectId}/submission`)).data.findings.find(item => item.id === 'statement.aiUse')
    assert.equal((await finding()).level, 'warn')
    await upload(alice, projectId, 'main.tex', (await fileText(alice, projectId, 'main.tex')).replace('\\bibliographystyle', '\\section*{Use of AI}\nWe used Claude Code for editing.\n\n\\bibliographystyle'))
    assert.equal((await finding()).level, 'ok')
  })

  await t.test('every .bib entry held to its record', async () => {
    await upload(alice, projectId, 'refs.bib', `${REFS}
@article{smith2020wrong,
  title = {A Study of Graph Neural Networks},
  author = {Smith, Jane},
  journal = {Journal of Examples},
  year = {2020},
  doi = {10.5555/borrowed}
}

@article{ghost2021,
  title = {A Paper That Nobody Ever Wrote About Anything},
  author = {Ghost, Casper},
  journal = {Imaginary Letters},
  year = {2021}
}

@article{wang2019zh,
  title = {深度学习方法综述},
  author = {王, 伟},
  journal = {计算机学报},
  year = {2019}
}

@misc{fake2023arxiv,
  title = {Something on arXiv},
  author = {Doe, John},
  eprint = {2399.99999},
  year = {2023}
}
`)
    const atom = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>'
    const work = (title, authors, year, doi, venue) => ({ DOI: doi, title: [title], author: authors.map(([given, family]) => ({ given, family })), 'container-title': [venue], issued: { 'date-parts': [[year]] }, type: 'journal-article' })
    const stubFetch = async address => {
      const url = String(address)
      if (url.includes('api.crossref.org/works/10.5555%2Fborrowed')) return Response.json({ message: work('Protein Folding in Crowded Cells', [['Ann', 'Other']], 2019, '10.5555/borrowed', 'Biophysics') })
      if (url.includes('export.arxiv.org/api/query?id_list=2399.99999')) return new Response(atom)
      if (url.includes('arxiv.org/abs/2399.99999')) return new Response('not found', { status: 404 })
      if (url.includes('api.crossref.org/works?query.bibliographic=Masked')) return Response.json({ message: { items: [work('Masked Patch Recovery Scales Visual Pretraining', [['Hanae', 'Ito'], ['Corin', 'Albers']], 2022, '10.5555/cvpr.2022.01553', 'CVPR')] } })
      // The entry's year is 2017; the record (a journal reprint) says 2020: three years apart.
      if (url.includes('api.crossref.org/works?query.bibliographic=Translation')) return Response.json({ message: { items: [work('Translation Without Recurrence', [['Mateus', 'Brandão']], 2020, '10.5555/example', 'Advances in Neural Information Processing Systems')] } })
      if (url.includes('export.arxiv.org/api/query?search_query')) return new Response(atom)
      if (url.includes('api.crossref.org')) return Response.json({ message: { items: [] } })
      if (url.includes('sparql.dblp.org')) return Response.json({ results: { bindings: [] } })
      if (url.includes('openreview.net')) return Response.json({ notes: [] })
      return new Response('not found', { status: 404 })
    }
    const library = createLibrary(app.sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch: stubFetch, projects: app.projects, lookupGap: 0 })
    const audit = createBibAudit({ sql: app.sql, docs: app.docs, projects: app.projects, library })
    const user = app.sql.get('SELECT id, name FROM users WHERE email=?', 'alice-research@example.com')
    const result = await audit.run(user, projectId, {})
    const status = Object.fromEntries(result.entries.map(entry => [entry.key, entry.status]))
    assert.deepEqual(status, { ito2022mpr: 'verified', brandao2017translation: 'mismatch', smith2020wrong: 'hijacked', ghost2021: 'not-found', wang2019zh: 'unverifiable', fake2023arxiv: 'not-found' })
    const brandao = result.entries.find(entry => entry.key === 'brandao2017translation')
    assert.deepEqual(brandao.fields.map(field => [field.field, field.entry, field.record]), [['year', '2017', '2020']])
    assert.match(brandao.fix, /^@article\{brandao2017translation,[\s\S]*year +=\s\{2020\}/)
    assert.match(result.entries.find(entry => entry.key === 'smith2020wrong').reason, /Protein Folding in Crowded Cells/)

    // The Submit checks carry the audit; a person confirms the Chinese entry by hand.
    const ids = async () => (await alice.get(`/api/projects/${projectId}/submission`)).data.findings.filter(item => item.id.startsWith('bibaudit')).map(item => [item.id, item.level])
    assert.deepEqual(await ids(), [['bibaudit.hijacked.smith2020wrong', 'error'], ['bibaudit.mismatch.brandao2017translation', 'warn'], ['bibaudit.notfound.ghost2021', 'warn'], ['bibaudit.notfound.fake2023arxiv', 'warn'], ['bibaudit.unverifiable', 'info']])
    // Confirming is a person's: an agent token cannot reach the route.
    assert.equal((await fetch(`${app.base}/api/projects/${projectId}/bibliography/audit/confirm`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'wang2019zh' }) })).status, 403)
    const confirmed = (await alice.post(`/api/projects/${projectId}/bibliography/audit/confirm`, { key: 'wang2019zh', note: 'CNKI' })).data
    assert.equal(confirmed.entries.find(entry => entry.key === 'wang2019zh').status, 'confirmed')
    assert.ok(!(await ids()).some(([id]) => id === 'bibaudit.unverifiable'))
    // An entry that changes is not verified any more until it is checked again.
    await upload(alice, projectId, 'refs.bib', (await fileText(alice, projectId, 'refs.bib')).replace('Ito, Hanae and Albers, Corin', 'Ito, Hanae'))
    assert.equal((await alice.get(`/api/projects/${projectId}/bibliography/audit`)).data.entries.find(entry => entry.key === 'ito2022mpr').status, 'unchecked')
    // The tool is offered to agents.
    assert.ok((await (await fetch(`${app.base}/api/sdk/projects/${projectId}/tools`, { headers: { authorization: `Bearer ${token}` } })).json()).some(tool => tool.name === 'bib_audit'))
  })

  await t.test('cited works held to the sentences that cite them', async () => {
    const { data: contexts } = await call('citation_contexts', {})
    assert.deepEqual(contexts.citations.map(item => [item.line, item.works.map(work => work.key), item.sentence]), [
      [4, ['ito2022mpr'], 'Masked patch recovery learns strong visual features~\\cite{ito2022mpr}.'],
      [4, ['brandao2017translation'], 'Transformers dominate language modelling \\cite{brandao2017translation}.'],
    ])
    assert.equal(contexts.citations[0].works[0].title, 'Masked Patch Recovery Scales Visual Pretraining')
    // A verdict needs the passage; the passage is checked against the pages that were read.
    assert.equal((await call('citation_record', { path: 'main.tex', key: 'ito2022mpr', verdict: 'supported' })).status, 400)
    const page = 'Abstract. This paper shows that masked patch recovery (MPR) is a scalable self-supervised objective for visual pretraining and yields strong visual representations.'
    const supported = await call('citation_record', { path: 'main.tex', key: 'ito2022mpr', verdict: 'supported', quote: 'masked patch recovery (MPR) is a scalable self-supervised objective for visual pretraining', page: 1, pages: [page] })
    assert.deepEqual([supported.data.verdict, supported.data.quoteFound], ['supported', 'exact'])
    const doubt = await call('citation_record', { path: 'main.tex', key: 'brandao2017translation', verdict: 'unsupported', note: 'The paper is about machine translation; it says nothing about dominance in language modelling.' })
    assert.ok(doubt.data.commentId)
    const { data: threads } = await alice.get(`/api/projects/${projectId}/comments`)
    const thread = threads.find(comment => comment.id === doubt.data.commentId)
    assert.match(thread.content, /Citation check · brandao2017translation: 不支持 \/ not supported/)
    assert.equal(thread.agentLabel, 'Claude Code 2.1.316 (claude-opus-5-5)')
    const findings = async () => (await alice.get(`/api/projects/${projectId}/submission`)).data.findings.filter(item => item.id.startsWith('citecheck'))
    assert.deepEqual((await findings()).map(item => [item.id, item.level]), [['citecheck.brandao2017translation.4', 'warn'], ['citecheck.summary', 'info']])
    // The authors settle it by resolving the thread.
    await alice.patch(`/api/projects/${projectId}/comments/${doubt.data.commentId}`, { resolved: true })
    assert.deepEqual((await findings()).map(item => item.id), ['citecheck.summary'])
    // A citation added to the sentence keeps its verdict; changed words lose it.
    let source = await fileText(alice, projectId, 'main.tex')
    await upload(alice, projectId, 'main.tex', source.replace('~\\cite{ito2022mpr}', '~\\cite{ito2022mpr,brandao2017translation}'))
    assert.equal((await call('citation_contexts', { key: 'ito2022mpr' })).data.citations[0].works[0].verdict.verdict, 'supported')
    source = await fileText(alice, projectId, 'main.tex')
    await upload(alice, projectId, 'main.tex', source.replace('learns strong visual features', 'learns useful visual features'))
    assert.equal((await call('citation_contexts', { key: 'ito2022mpr' })).data.citations[0].works[0].verdict, undefined)
  })

  await t.test('runs of an experiment loop in the graph; claims checked by agents, confirmed by people', async () => {
    const { data: { token: ontologyToken } } = await alice.post('/api/tokens', { name: 'trainer', projectId, scope: 'ontology' })
    const runs = parseRunLog('commit\tacc\tstatus\tdescription\nabc1234\t0.661\tkeep\tbaseline\nbcd2345\t0.684\tkeep\tmasking 75%\ncde3456\t0.650\tdiscard\tmasking 90%\n', 'results.tsv')
    const logged = await fetch(`${app.base}/api/projects/${projectId}/ontology/runs`, { method: 'POST', headers: { authorization: `Bearer ${ontologyToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ runs }) })
    assert.equal(logged.status, 201)
    assert.equal((await logged.json()).runs.length, 3)
    // The agent logs one run itself, and registers a claim.
    const own = await call('ontology_log_run', { runs: [{ runId: 'agent-1', status: 'keep', metrics: { acc: 0.684, baseline: 0.663 }, commit: { commit: 'def4567' } }] })
    assert.equal(own.data.logged, 1)
    const claim = await call('ontology_add_claim', { path: 'main.tex', quote: 'Our method reaches 68.4\\% accuracy on the benchmark, a gain of 2.1 points over the baseline.', title: 'Main result' })
    const { data: graph } = await alice.get(`/api/projects/${projectId}/ontology`)
    const run = graph.nodes.find(node => node.runId === 'agent-1')
    const artifact = (await alice.post(`/api/projects/${projectId}/ontology/nodes`, { kind: 'artifact', title: 'Main table', metrics: {} })).data
    await alice.post(`/api/projects/${projectId}/ontology/edges`, { kind: 'produces', from: run.id, to: artifact.id })
    await alice.post(`/api/projects/${projectId}/ontology/edges`, { kind: 'supports', from: artifact.id, to: claim.data.id })
    const lint = async () => (await alice.get(`/api/projects/${projectId}/ontology`)).data.lint
    // A discarded run is not asked for a commit; the numbers of the claim are among the metrics.
    let state = await lint()
    assert.equal(state.issues.filter(issue => issue.rule === 'run-no-commit').length, 0)
    assert.equal(state.stats.runsDropped, 1)
    assert.deepEqual(state.issues.filter(issue => issue.node === claim.data.id).map(issue => issue.rule), [])

    // The agent's check: recorded as agent-checked; the agent cannot confirm, the person can.
    assert.equal((await call('claim_check', { claim_id: claim.data.id, outcome: 'consistent', note: '68.4 = acc of agent-1 ×100; 2.1 = 68.4 − 66.3 (baseline).' })).data.state, 'agent-checked')
    assert.equal((await fetch(`${app.base}/api/projects/${projectId}/ontology/nodes/${claim.data.id}/confirm`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })).status, 403)
    // Nor can the graph's own routes set it.
    await alice.patch(`/api/projects/${projectId}/ontology/nodes/${claim.data.id}`, { verification: { state: 'confirmed' }, title: 'Main result (CVPR)' })
    let node = (await alice.get(`/api/projects/${projectId}/ontology`)).data.nodes.find(entry => entry.id === claim.data.id)
    assert.deepEqual([node.title, node.verification.state, node.verification.outcome], ['Main result (CVPR)', 'agent-checked', 'consistent'])
    const confirmed = (await alice.post(`/api/projects/${projectId}/ontology/nodes/${claim.data.id}/confirm`, {})).data
    assert.deepEqual([confirmed.verification.state, confirmed.verification.by, confirmed.verification.checked.outcome], ['confirmed', 'Alice', 'consistent'])
    // An agent checking the same text again does not undo the person's confirmation: its finding stands beside it.
    assert.deepEqual((await call('claim_check', { claim_id: claim.data.id, outcome: 'unbacked', note: 'No metric gives 2.1.' })).data, { claim: claim.data.id, state: 'confirmed', outcome: 'unbacked', note: 'Recorded beside the confirmation a person gave this text, which stands.' })
    node = (await alice.get(`/api/projects/${projectId}/ontology`)).data.nodes.find(entry => entry.id === claim.data.id)
    assert.deepEqual([node.verification.state, node.verification.by, node.verification.checked.outcome], ['confirmed', 'Alice', 'unbacked'])
    assert.ok((await lint()).issues.some(issue => issue.node === claim.data.id && issue.rule === 'claim-check-failed'))
    await call('claim_check', { claim_id: claim.data.id, outcome: 'consistent', note: '68.4 and 2.1 are among the linked metrics.' })
    // Changed afterwards: no longer confirmed for the text as it stands.
    await upload(alice, projectId, 'main.tex', (await fileText(alice, projectId, 'main.tex')).replace('a gain of 2.1 points', 'a gain of 2.3 points'))
    state = await lint()
    assert.deepEqual(state.issues.filter(issue => issue.node === claim.data.id).map(issue => issue.rule).sort(), ['claim-confirmed-changed', 'claim-drift', 'number-mismatch'])
    // An agent that finds a claim inconsistent says so in the lint.
    await call('claim_check', { claim_id: claim.data.id, outcome: 'inconsistent', note: '2.3 is not a difference of linked metrics.' })
    node = (await alice.get(`/api/projects/${projectId}/ontology`)).data
    assert.ok(node.lint.issues.some(issue => issue.rule === 'claim-check-failed' && /2\.3 is not/.test(issue.message)))
  })

  await t.test('files the agent\'s code made, offered and accepted by a person', async () => {
    // A 1×1 PNG.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const offered = await call('put_file', { path: 'figures/curve.png', data_base64: png.toString('base64'), rationale: 'Accuracy over masking ratio', run: 'agent-1' })
    assert.equal(offered.status, 200)
    assert.match(offered.data.diff, /^diff --git a\/figures\/curve\.png b\/figures\/curve\.png\nnew file mode 100644\n[\s\S]*Binary files \/dev\/null and b\/figures\/curve\.png differ/)
    // Nothing is in the project until a person accepts; an agent token cannot accept.
    assert.ok(!(await alice.get(`/api/projects/${projectId}`)).data.files.some(file => file.path === 'figures/curve.png'))
    const listed = (await call('list_proposals', {})).data.find(item => item.kind === 'file')
    assert.deepEqual([listed.path, listed.by, listed.run], ['figures/curve.png', 'Claude Code 2.1.316 (claude-opus-5-5)', 'agent-1'])
    assert.equal((await call('accept_proposal', { proposal_id: offered.data.proposalId })).status, 403)
    const shown = await alice.get(`/api/projects/${projectId}/file-proposals/${offered.data.proposalId}/file`)
    assert.deepEqual([shown.headers.get('content-type'), Buffer.compare(shown.data, png)], ['image/png', 0])
    await alice.post(`/api/projects/${projectId}/file-proposals/${offered.data.proposalId}/accept`)
    assert.ok((await alice.get(`/api/projects/${projectId}`)).data.files.some(file => file.path === 'figures/curve.png'))
    // The run that made it now produced it.
    const { data: graph } = await alice.get(`/api/projects/${projectId}/ontology`)
    const artifact = graph.nodes.find(node => node.kind === 'artifact' && node.file === 'figures/curve.png')
    const run = graph.nodes.find(node => node.runId === 'agent-1')
    assert.ok(graph.edges.some(edge => edge.kind === 'produces' && edge.from === run.id && edge.to === artifact.id))

    // A generated table, accepted by a signed-in editor; edited by hand afterwards, the Submit checks point it out.
    const table = await call('put_file', { path: 'tables/main.tex', text: '\\begin{tabular}{lr}\nOurs & 68.4\\\\\n\\end{tabular}\n', run: 'agent-1' })
    assert.equal((await toolCaller(app, projectId, full)('accept_proposal', { proposal_id: table.data.proposalId })).status, 403)
    assert.equal((await alice.post(`/api/projects/${projectId}/file-proposals/${table.data.proposalId}/accept`, {})).data.status, 'accepted')
    const late = await call('put_file', { path: 'tables/main.tex', text: 'new\n' })
    assert.equal(late.status, 200)
    await upload(alice, projectId, 'tables/main.tex', '\\begin{tabular}{lr}\nOurs & 69.0\\\\\n\\end{tabular}\n')
    assert.ok((await alice.get(`/api/projects/${projectId}/submission`)).data.findings.some(item => item.id === 'generated.edited.tables/main.tex'))
    // An offer for a file someone changed meanwhile is refused at accept.
    assert.equal((await call('put_file', { path: 'tables/main.tex', text: 'another change\n' })).status, 409)
    assert.equal((await alice.post(`/api/projects/${projectId}/file-proposals/${late.data.proposalId}/accept`)).status, 409)

    // All of it is in the record of AI use.
    const { data: summary } = await alice.get(`/api/projects/${projectId}/ai-use`)
    assert.equal(summary.purposes.figures.accepted, 2)
  })
})
