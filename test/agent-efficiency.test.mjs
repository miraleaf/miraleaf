import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { boot, client } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { callBuiltin, schemasFor } from '../lib/agent/external.mjs'
import { captureSelection } from '../lib/agent/selection.mjs'
import { dshAvailable } from '../lib/agent/dsh.mjs'
import { readConfig } from '../lib/config.mjs'

const path = 'sections/method.tex'
const rationale = 'Clarify the parameter choice.'
const report = { summary: 'The evaluation needs details.', scores: { rating: 5, confidence: 4 }, recommendation: 'Report the evaluation protocol.' }

async function setup(t, backend) {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const app = await boot({ MIRALEAF_AI_BACKEND: backend, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  t.after(() => app.stop())
  const author = client(app.base)
  const user = await author.register('reader@example.org', 'Reader')
  const { data: { id: projectId } } = await author.post('/api/projects', { template: 'paper', name: 'Draft' })
  const file = app.projects.readText(projectId, path)
  const selection = { file: path, text: file.text.split('\n').slice(10, 13).join('\n'), fromLine: 11, toLine: 13 }
  return { app, author, llm, file, selection, user, projectId, ctx: { projectId, user, services: app.services } }
}

for (const backend of ['direct', 'dsh']) {
  test(`${backend}: a local rewrite and a full panel finish with short tool exchanges`, { timeout: 120_000 }, async t => {
    if (backend === 'dsh') {
      const support = await dshAvailable(readConfig({}))
      if (!support.ok) return t.skip(support.reason)
    }
    const { app, author, user, projectId, llm, selection, file, ctx } = await setup(t, backend)
    const next = selection.text.replace('We use a masking ratio of', 'We set the masking ratio to')
    assert.notEqual(next, selection.text)
    app.agent.setContext(projectId, user, { file: path, selection })
    llm.queue({ quiet: true, steps: [{ tool: 'propose_edit', input: { path, rationale, replace_selection: next } }], final: 'Proposed.' })
    const pending = app.agent.send(projectId, user, { text: 'Rephrase this paragraph.' })
    app.agent.setContext(projectId, user, { file: 'main.tex', selection: null })
    await pending
    const [proposal] = app.proposals.list(projectId, { status: 'open' })
    assert.equal(proposal?.proposed, file.text.replace(selection.text, next))
    assert.equal(app.docs.text(file.id), file.text)
    const edit = llm.requests.splice(0)
    assert.equal(edit.length, 2)
    assert.match(JSON.stringify(edit[0].body.messages), /Verified source selection/)
    const receipt = JSON.stringify(edit[1].body.messages.at(-1))
    assert.match(receipt, /preservationChecks/)
    assert.doesNotMatch(receipt, /diff --git|Clarify the parameter/)
    assert.match((await callBuiltin('get_diff', { proposal_id: proposal.id }, ctx)).text, /diff --git/)
    assert.ok([...app.mcp.grants.values()].every(grant => !grant.editSelection))
    const external = schemasFor({ projectId, role: 'editor', scope: 'agent' })
    assert.ok(!external.find(tool => tool.name === 'propose_edit').inputSchema.properties.replace_selection)

    const paths = ['main.tex', 'sections/introduction.tex', path, 'sections/experiments.tex', 'figures/mask-ratio.tex']
    const comments = [
      [0, 'adding no inference cost', 'Where is the runtime comparison?'],
      [1, 'reproduced on one GPU', 'Specify the memory budget.'],
      [2, 'a prototype classifier', 'Define the similarity function.'],
      [3, 'the unlabelled split', 'Identify the split.'],
      [3, 'accuracy peaks', 'Explain how the ratio was selected.'],
    ].map(([index, quote, text]) => ({ path: paths[index], quote, text, severity: 'major', category: 'evaluation', needs_experiment: index === 0 }))
    const actions = [{ priority: 'must', text: 'Document the evaluation split.' }]
    llm.queue(request => ({
      quiet: true,
      steps: JSON.stringify(request.messages[0]).includes('<reviews>')
        ? [{ tool: 'submit_review', input: { ...report, actions } }]
        : [
            { tool: 'project_overview' },
            { tool: 'read_files', input: { paths } },
            { tool: 'review_comments', input: { comments } },
            { tool: 'submit_review', input: { ...report, weakness_comments: [1, 2, 3, 4, 5] } },
          ],
      final: 'Filed.',
    }))
    await app.agent.review(projectId, user, { venue: 'aaai' }).done
    const [round] = app.agent.rounds(projectId)
    assert.equal(round.status, 'done', round.error)
    assert.equal(round.reviewers.length, 3)
    for (const reviewer of round.reviewers) {
      assert.equal(reviewer.comments.length, 5)
      assert.deepEqual(reviewer.review.weaknesses, comments.map(({ path, quote, ...point }) => point))
      assert.ok(!('weakness_comments' in reviewer.review))
    }
    assert.deepEqual(round.meta.review.actions, actions)
    assert.equal(llm.requests.length, backend === 'direct' ? 13 : 17)
    // 模拟模型固定报告 100 输入、20 输出。用它检查计费完整性，不据此估算真实节省比例。
    const account = (await author.get('/api/account')).data
    assert.equal(account.usage.aiTokens, (edit.length + llm.requests.length) * (100 + 4 * 20))
    assert.ok(llm.requests.every(({ body }) => !body.tools.some(tool => /propose_edit|list_comments/.test(tool.name))))
    const chair = llm.requests.find(({ body }) => JSON.stringify(body.messages[0]).includes('<reviews>'))
    assert.match(JSON.stringify(chair.body.messages[0]), /Define the similarity function/)
  })
}

test('a verified selection expires on source changes or a collaborator proposal', async t => {
  const { app, author, projectId, file, selection, ctx } = await setup(t, 'direct')
  const capture = fields => captureSelection(app.services, projectId, { ...selection, ...fields })
  for (const fields of [{ fromLine: 1 }, { file: 'missing.tex' }, { text: 'x'.repeat(6001) }, { text: 'decoder', fromLine: 5, toLine: 5 }]) {
    assert.equal(capture(fields), null)
  }
  ctx.editSelection = capture()
  assert.ok(ctx.editSelection)
  const edit = fields => callBuiltin('propose_edit', { path, rationale, replace_selection: 'A replacement.', ...fields }, ctx)
  assert.equal((await edit({ content: 'Mixed.' })).isError, true)
  assert.equal((await edit({ path: 'main.tex' })).isError, true)
  app.docs.replace(file.id, file.text + '\n% more context\n')
  assert.equal((await edit()).isError, true)
  assert.equal(app.proposals.list(projectId, { status: 'open' }).length, 0)
  ctx.editSelection = capture()
  assert.ok(ctx.editSelection)
  const other = client(app.base)
  await other.register('editor@example.org', 'Editor')
  const { data: { token } } = await author.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
  await other.post(`/api/invites/${token}/accept`)
  const pending = await other.post(`/api/projects/${projectId}/proposals`, { fileId: file.id, proposed: file.text.replace('masking ratio', 'mask ratio') })
  assert.equal(pending.status, 201)
  assert.equal(capture(), null)
  assert.match((await edit()).text, /list_proposals/)
  assert.deepEqual(app.proposals.list(projectId, { status: 'open' }).map(p => p.id), [pending.data.id])
})

test('batch reading reports omissions, partial files and missing paths', async t => {
  const { app, projectId, file, ctx } = await setup(t, 'direct')
  ctx.review = { reviewer: 'rigor', comments: [] }
  app.docs.replace(file.id, 'Line\n'.repeat(1501))
  app.docs.replace(app.projects.fileByPath(projectId, 'main.tex').id, 'x'.repeat(50_000))
  app.docs.flushProject(projectId)
  await setImmediate()
  const result = await callBuiltin('read_files', { paths: [path, path, 'main.tex', 'missing.tex', 'sections/introduction.tex'] }, ctx)
  const files = JSON.parse(result.text)
  assert.equal(files.length, 4)
  assert.equal(files[0].next_line, 1501)
  assert.equal(files[0].totalLines, 1502)
  assert.match(files[1].omitted, /read_file/)
  assert.match(files[2].error, /no such file/)
  assert.match(files[3].content, /one GPU/)
})

test('a batch retries missing anchors without duplicates and validates references within the same seat', async t => {
  const { ctx } = await setup(t, 'direct')
  ctx.review = { reviewer: 'rigor', venue: 'aaai', language: 'en', comments: [] }
  const point = { path, quote: 'a prototype classifier', severity: 'minor', category: 'clarity', text: 'Define this term.' }
  const batch = comments => callBuiltin('review_comments', { comments }, ctx).then(r => JSON.parse(r.text))
  const first = await batch([point, { ...point, quote: 'not a real quote' }])
  assert.equal(first[0], 1)
  assert.match(first[1].error, /quote not found/)
  assert.deepEqual(await batch([point, { ...point, quote: 'a light decoder' }]), [1, 2])
  assert.equal(ctx.review.comments.length, 2)
  const submit = fields => callBuiltin('submit_review', { ...report, ...fields }, ctx)
  assert.match((await submit({ weakness_comments: [3] })).text, /No successful comment/)
  assert.match((await submit({ weakness_comments: [1], weaknesses: Array(20).fill(point) })).text, /At most 20/)
  assert.equal(ctx.review.submitted, undefined)
  const more = await batch(Array.from({ length: 13 }, (_, index) => ({ ...point, text: `Question ${index}` })))
  assert.equal(more[11], 14)
  assert.match(more[12].error, /comment limit/)
  assert.deepEqual(await batch([point]), [1])
  assert.equal(ctx.review.comments.length, 14)
  assert.equal((await submit({ weakness_comments: [1, 1], weaknesses: [{ severity: 'minor', text: 'One more.' }] })).isError, false)
  assert.deepEqual(ctx.review.submitted.weaknesses.map(p => p.text), [point.text, 'One more.'])
  ctx.review = { reviewer: 'chair', venue: 'aaai', comments: [] }
  assert.equal((await submit({ weakness_comments: [1] })).isError, true)
  assert.equal((await callBuiltin('review_comments', { comments: [point] }, ctx)).isError, true)
})
