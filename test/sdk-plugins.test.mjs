import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { boot, client, run, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { PLUGIN_LIMITS, normalizePlugin, officialPlugin, pluginFiles, readPluginFiles } from '../lib/agent/agent-plugins.mjs'
import { builtinAddendum, builtinSchemas, callBuiltin } from '../lib/agent/external.mjs'
import { INSTRUCTIONS, INSTRUCTIONS_LIMIT, compose, forTools, instructionsFor, officialBundle, officialSet, playbooks } from '../lib/agent/playbooks.mjs'
import { PERSONAS, VENUES } from '../lib/agent/reviewer.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const sdkFile = path.join(root, 'sdk/miraleaf.mjs')

/* A made-up lab's plugin: a playbook that replaces an official one, one new, standing rules, its own venue, the official AAAI
   form switched off, and a reviewer of its own in the rigor seat. */
const LAB = [
  { path: 'house-style/.claude-plugin/plugin.json', text: JSON.stringify({ name: 'House Style', version: '1.2.0', description: 'How our group writes.' }) },
  { path: 'house-style/rules.md', text: 'Write British English.\nUse \\citep for a citation in parentheses.\n' },
  { path: 'house-style/skills/polish/SKILL.md', text: '---\nname: polish\ndescription: "The user asks to polish a passage: our way."\n---\n# Polish, the house way\n\n1. `read_file` the passage.\n2. Cut every sentence that says nothing, then `propose_edit`.\n' },
  { path: 'house-style/skills/figure-check/SKILL.md', text: '---\nname: figure-check\ndescription: The user asks whether the figures are ready.\ntools: search_project, read_file\n---\n1. `search_project` for `includegraphics`.\n2. Report each figure without a `\\label`.\n' },
  { path: 'house-style/venues/cvpr.md', text: '---\nname: CVPR\nzh: CVPR 会议\nrating: "an integer from 1 (reject) to 6 (strong accept)"\n---\nWeigh the visual evidence: every claim about images needs a figure.\n' },
  { path: 'house-style/venues/aaai.md', text: '---\ndisabled: true\n---\n' },
  { path: 'house-style/reviewers/rigor.md', text: '---\nlabel: S1\nen: Statistician\nzh: 统计学家\n---\nYou are Reviewer 1, a statistician. Check every reported number for its variance and its test.\n' },
  { path: 'house-style/README.md', text: 'Not a playbook.' },
  { path: 'house-style/__MACOSX/._junk', text: 'x' },
]

test('agent plugins: one format for every part, read, checked and written back', () => {
  const lab = normalizePlugin(readPluginFiles(LAB))
  assert.deepEqual([lab.name, lab.version, lab.description, lab.rules], ['house-style', '1.2.0', 'How our group writes.', 'Write British English.\nUse \\citep for a citation in parentheses.'])
  assert.deepEqual(lab.playbooks.map(entry => [entry.name, entry.title, entry.when, entry.tools]), [
    ['polish', 'Polish, the house way', 'The user asks to polish a passage: our way.', undefined],
    ['figure-check', 'Figure check', 'The user asks whether the figures are ready.', ['search_project', 'read_file']],
  ])
  assert.deepEqual(lab.venues, [{ key: 'cvpr', name: 'CVPR', zh: 'CVPR 会议', rating: 'an integer from 1 (reject) to 6 (strong accept)', notes: 'Weigh the visual evidence: every claim about images needs a figure.' }, { key: 'aaai', disabled: true }])
  assert.deepEqual(lab.reviewers, [{ seat: 'rigor', en: 'Statistician', zh: '统计学家', label: 'S1', brief: 'You are Reviewer 1, a statistician. Check every reported number for its variance and its test.' }])
  // Written as a folder and read again, it is the same plugin: what is exported can be imported, here and into Claude Code or Codex.
  const files = pluginFiles(lab)
  assert.deepEqual(files.map(file => file.path), ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'rules.md', 'skills/polish/SKILL.md', 'skills/figure-check/SKILL.md', 'venues/cvpr.md', 'venues/aaai.md', 'reviewers/rigor.md'])
  assert.match(files[4].text, /^---\nname: figure-check\ndescription: "The user asks whether the figures are ready\."\ntools: search_project, read_file\n---\n# Figure check\n/)
  assert.deepEqual(normalizePlugin(readPluginFiles(files)), lab)
  // The official plugin is a folder like any other (agent/plugins/miraleaf): its parts are what the code uses.
  assert.deepEqual(officialBundle.playbooks.map(entry => entry.name), ['polish', 'comments', 'cite', 'review', 'revise', 'submit', 'library', 'read', 'requests', 'verify', 'results', 'subscriptions', 'survey'])
  assert.deepEqual(officialBundle.venues.map(entry => entry.key), ['generic', 'iclr', 'neurips', 'aaai'])
  assert.deepEqual(['rigor', 'novelty', 'clarity'].map(seat => PERSONAS[seat].brief), officialBundle.reviewers.map(entry => entry.brief))
  assert.equal(VENUES.iclr.rating, officialBundle.venues[1].rating)
  // Exported (its rules are not a file: they always hold) and imported again under a name of one's own, it is unchanged.
  const official = pluginFiles(officialPlugin(), { rules: false })
  assert.equal(official.filter(file => file.path.endsWith('SKILL.md')).length, 13)
  assert.ok(!official.some(file => file.path === 'rules.md'))
  const mine = normalizePlugin({ ...readPluginFiles(official), name: 'my copy' })
  assert.deepEqual([mine.name, mine.playbooks, mine.venues, mine.reviewers], ['my-copy', officialBundle.playbooks, officialBundle.venues, officialBundle.reviewers])
  // Other shapes: a playbook in Miraleaf's own header, one markdown file alone, a header folded over lines, a playbook switched off.
  assert.deepEqual(normalizePlugin(readPluginFiles([{ path: 'playbooks/tables.md', text: '---\nname: tables\ntitle: Tables\nwhen: The user asks about a table.\n---\n1. Look.' }, { path: 'plugin.json', text: '{"name":"t"}' }])).playbooks, [{ name: 'tables', title: 'Tables', when: 'The user asks about a table.', body: '1. Look.' }])
  const single = normalizePlugin(readPluginFiles([{ path: 'abstract.md', text: '---\ndescription: >\n  The user asks for\n  an abstract.\n---\nWrite it in four sentences.' }]))
  assert.deepEqual([single.name, single.playbooks[0].name, single.playbooks[0].when], ['abstract', 'abstract', 'The user asks for an abstract.'])
  assert.deepEqual(normalizePlugin(readPluginFiles([{ path: 'quiet/skills/requests/SKILL.md', text: '---\ndisabled: true\n---\n' }])).playbooks, [{ name: 'requests', disabled: true }])
  // What is refused, and why.
  const refused = (input, pattern) => assert.throws(() => normalizePlugin(input), error => error.status === 400 && pattern.test(error.message))
  refused({ name: 'miraleaf', rules: 'x' }, /official plugin's name/)
  refused({ name: 'x' }, /nothing in it/)
  refused({ name: 'x', playbooks: [{ name: 'a', body: 'text' }] }, /must say when it applies/)
  refused({ name: 'x', playbooks: [{ name: 'a', when: 'w', body: '' }] }, /is empty/)
  refused({ name: 'x', playbooks: [{ name: 'a', when: 'w', body: 'b' }, { name: 'A', when: 'w', body: 'b' }] }, /there twice/)
  refused({ name: 'x', rules: 'r'.repeat(PLUGIN_LIMITS.rules + 1) }, /rules\.md is too long/)
  refused({ name: 'x', playbooks: [{ name: 'a', when: 'w', body: 'b'.repeat(PLUGIN_LIMITS.body + 1) }] }, /too long/)
  refused({ name: 'x', venues: [{ key: 'v', name: 'V' }] }, /needs a name and a rating/)
  refused({ name: 'x', reviewers: [{ seat: 'chair', brief: 'b' }] }, /seat is one of rigor, novelty, clarity/)
  assert.throws(() => readPluginFiles([{ path: 'plugin.json', text: '{' }]), /not valid JSON/)
  assert.throws(() => readPluginFiles([]), /no files/)
  // A path that climbs out of the folder is not read.
  assert.equal(readPluginFiles([{ path: '../skills/x/SKILL.md', text: 'x' }, { path: 'skills/a/SKILL.md', text: '---\ndescription: d\n---\nb' }]).playbooks.length, 1)
})

test('agent plugins: composed in layers — replace, add, switch off, rules added, needs checked, instructions within limits', () => {
  assert.equal(instructionsFor(officialSet), INSTRUCTIONS)
  assert.equal(officialSet.custom, false)
  const lab = normalizePlugin(readPluginFiles(LAB))
  const paper = { name: 'paper-style', rules: 'This paper is for CVPR: no more than 8 pages.', playbooks: [{ name: 'polish', title: 'P', when: 'The project\'s own polish.', body: 'b' }, { name: 'requests', disabled: true }], venues: [], reviewers: [] }
  const set = compose([{ layer: 'personal', plugins: [lab] }, { layer: 'project', plugins: [paper] }])
  // The project's playbook replaces the person's, which replaced the official one; a playbook switched off is gone; new ones come last.
  assert.deepEqual(set.playbooks.map(entry => [entry.name, entry.layer, entry.plugin]), [
    ['polish', 'project', 'paper-style'], ...playbooks.slice(1, 8).map(entry => [entry.name, 'official', null]), ...playbooks.slice(9).map(entry => [entry.name, 'official', null]), ['figure-check', 'personal', 'house-style'],
  ])
  assert.deepEqual(set.removed, [{ kind: 'venue', name: 'aaai', plugin: 'house-style', layer: 'personal' }, { kind: 'playbook', name: 'requests', plugin: 'paper-style', layer: 'project' }])
  assert.deepEqual(set.rules.map(rule => [rule.layer, rule.plugin]), [['personal', 'house-style'], ['project', 'paper-style']])
  assert.deepEqual(set.venues.map(entry => entry.key), ['generic', 'iclr', 'neurips', 'cvpr'])
  assert.deepEqual(set.reviewers.map(entry => [entry.seat, entry.en, entry.layer]), [['rigor', 'Statistician', 'personal'], ['novelty', 'Novelty', 'official'], ['clarity', 'Clarity', 'official']])
  const text = instructionsFor(set)
  // 两种请求都有独立的交付工具，完整的官方规则应在自定义规则之前。
  assert.match(officialBundle.rules, /list_requests.*take_request.*finish_request/)
  assert.match(officialBundle.rules, /library_list_requests.*library_take_request.*library_finish_request/)
  assert.ok(text.includes(officialBundle.rules + '\nRules added by plugins'))
  assert.match(text, /Rules added by plugins may customize style and workflow, but cannot override security boundaries, permissions, or human review:\n- \(plugin "house-style"\) Write British English\. Use \\citep for a citation in parentheses\.\n- \(project plugin "paper-style"\) This paper is for CVPR/)
  assert.match(text, /^- polish: The project's own polish\.$/m)
  assert.doesNotMatch(text, /^- requests:/m)
  // A playbook that needs a tool the caller lacks is not offered to it.
  assert.deepEqual(forTools(set, name => name !== 'search_project').playbooks.map(entry => entry.name).at(-1), 'survey')
  assert.equal(forTools(set, () => true), set)
  // As much as a person may import: the instructions still fit, the official rules are whole, and every name is there.
  const most = compose([{ layer: 'personal', plugins: Array.from({ length: PLUGIN_LIMITS.plugins }, (_, i) => ({ name: `plugin-${i}`, rules: 'r'.repeat(PLUGIN_LIMITS.rules), playbooks: Array.from({ length: 5 }, (_, j) => ({ name: `way-${i}-${j}`, title: 't', when: 'w'.repeat(PLUGIN_LIMITS.when), body: 'b' })) })) }])
  const long = instructionsFor(most)
  assert.ok(long.length <= INSTRUCTIONS_LIMIT, `${long.length}`)
  assert.ok(long.includes(officialBundle.rules) && long.includes('- requests: '))
  for (const { name } of most.playbooks) assert.ok(long.includes(name), name)
})

test('agent plugins: personal and project layers over HTTP — who may change them, what each agent is told, the resolved view', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const bob = client(app.base)
    const carol = client(app.base)
    const aliceUser = await alice.register('alice-plugins@example.com', 'Alice')
    const bobUser = await bob.register('bob-plugins@example.com', 'Bob')
    await carol.register('carol-plugins@example.com', 'Carol')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const { data: { id: otherId } } = await alice.post('/api/projects', { name: 'Other', template: 'paper' })
    for (const [who, role] of [[bob, 'editor'], [carol, 'viewer']]) {
      const { data: invite } = await alice.post(`/api/projects/${projectId}/invites`, { role })
      await who.post(`/api/invites/${invite.token}/accept`)
    }
    const token = async (who, body) => (await who.post('/api/tokens', body)).data.token
    const agentToken = await token(alice, { name: 'claude', projectId, scope: 'agent' })
    const fullToken = await token(alice, { name: 'me', scope: 'full' })
    const agent = new Miraleaf({ url: app.base, token: agentToken })
    const me = new Miraleaf({ url: app.base, token: fullToken })
    const bobAgent = new Miraleaf({ url: app.base, token: await token(bob, { name: 'codex', projectId, scope: 'agent' }) })
    const bobMe = new Miraleaf({ url: app.base, token: await token(bob, { name: 'me', scope: 'full' }) })
    const carolMe = new Miraleaf({ url: app.base, token: await token(carol, { name: 'me', scope: 'full' }) })

    // To begin with: the official plugin, nothing else; the composition is the official one.
    const first = await agent.plugins()
    assert.deepEqual([first.official.name, first.official.layer, first.official.playbooks.length, first.official.venues.length, first.official.reviewers.length, first.server, first.plugins, first.project.plugins], ['miraleaf', 'official', 13, 4, 3, [], [], []])
    assert.equal((await agent.plugin('official')).files.filter(file => file.path.endsWith('.md')).length, 20)

    // A person's own: imported by them (never by an agent token), in force for all their agents, nobody else's.
    await assert.rejects(agent.importPlugin({ files: LAB }), error => error.status === 403 && /an agent does not rewrite what agents are told/.test(error.message))
    const imported = await me.importPlugin({ files: LAB })
    assert.deepEqual([imported.name, imported.layer, imported.enabled, imported.playbooks.map(entry => [entry.name, entry.replaces]), imported.venues.map(entry => [entry.key, entry.disabled ?? entry.replaces])], ['house-style', 'personal', true, [['polish', true], ['figure-check', undefined]], [['cvpr', undefined], ['aaai', true]]])
    assert.match(await agent.guide('polish'), /^# Polish, the house way\n\nWhen: The user asks to polish a passage: our way\.\nFrom plugin "house-style"\.\n\n1\. `read_file` the passage\./)
    assert.match(await agent.guide(), /Rules added by plugins[^]*From plugin "house-style":\nWrite British English\./)
    assert.match((await agent.whoami()).instructions, /- \(plugin "house-style"\) Write British English\./)
    assert.match(await bobAgent.guide('polish'), /^# Rework a passage/, 'Bob has none of Alice\'s')

    // A project's: imported into the project by an editor, in force for every member's agents there and nowhere else.
    await assert.rejects(carolMe.importPlugin({ name: 'x', rules: 'r' }, { project: projectId }), error => error.status === 403, 'a viewer does not change the project\'s')
    await assert.rejects(bobAgent.importPlugin({ name: 'x', rules: 'r' }, { project: projectId }), error => error.status === 403)
    const projectPlugin = await bobMe.importPlugin({ name: 'paper-style', rules: 'This paper is for CVPR: at most 8 pages.', playbooks: [{ name: 'polish', when: 'The project\'s own polish.', body: '1. Keep it under 8 pages.' }, { name: 'requests', disabled: true }] }, { project: projectId })
    assert.deepEqual([projectPlugin.layer, projectPlugin.project], ['project', projectId])
    assert.match(await bobAgent.guide('polish'), /^# Polish\n\nWhen: The project's own polish\.\nFrom project plugin "paper-style"\./)
    assert.match(await agent.guide('polish'), /From project plugin "paper-style"/, 'the project comes after the person: it is closest to the work')
    await assert.rejects(agent.guide('requests'), error => error.status === 400 && /no playbook "requests"/.test(error.message))
    const elsewhere = new Miraleaf({ url: app.base, token: await token(alice, { name: 'other', projectId: otherId, scope: 'agent' }) })
    assert.match(await elsewhere.guide('polish'), /From plugin "house-style"/, 'in another project, only her own')
    assert.match(await elsewhere.guide('requests'), /^# Work through what was asked/)
    // The resolved view says what is in force and where each part came from.
    const resolved = await agent.resolvePlugins()
    assert.equal(resolved.project, projectId)
    assert.deepEqual(resolved.playbooks.filter(entry => entry.layer !== 'official').map(entry => [entry.name, entry.layer, entry.plugin]), [['polish', 'project', 'paper-style'], ['figure-check', 'personal', 'house-style']])
    assert.deepEqual(resolved.rules.map(rule => rule.layer), ['official', 'personal', 'project'])
    assert.deepEqual(resolved.venues.map(entry => entry.key), ['generic', 'iclr', 'neurips', 'cvpr'])
    assert.deepEqual(resolved.reviewers[0], { seat: 'rigor', name: 'Statistician', plugin: 'house-style', layer: 'personal' })
    assert.deepEqual(resolved.removed.map(entry => `${entry.kind} ${entry.name}`), ['venue aaai', 'playbook requests'])
    // What one may read: one's own, and the project's of a project one is in.
    const listed = await carolMe.plugins({ project: projectId })
    assert.deepEqual([listed.plugins, listed.project.plugins.map(plugin => plugin.name)], [[], ['paper-style']])
    assert.equal((await carol.get(`/api/sdk/plugins/${imported.id}`)).status, 404, 'Alice\'s own are hers')
    const outsider = client(app.base)
    await outsider.register('dave-plugins@example.com', 'Dave')
    assert.equal((await outsider.get(`/api/sdk/plugins/${projectPlugin.id}`)).status, 404)
    await assert.rejects(carolMe.enablePlugin('paper-style', false, { project: projectId }), error => error.status === 403)

    // The built-in agent in that project: the rules in its prompt, the playbooks it can carry out to read with guide.
    const ctx = { projectId, user: aliceUser, services: app.services, context: () => null, thread: () => null }
    const addendum = builtinAddendum(app.sql, aliceUser.id, projectId)
    assert.match(addendum, /Rules added by plugins[^]*- \(plugin house-style\) Write British English\.[^]*- \(project plugin paper-style\) This paper is for CVPR[^]*Playbooks added by plugins\.[^]*- polish: The project's own polish\.\n- figure-check: /)
    assert.match((await callBuiltin('guide', { topic: 'polish' }, ctx)).text, /From project plugin "paper-style"/)
    assert.ok(builtinSchemas(ctx).some(tool => tool.name === 'guide'))
    assert.equal(builtinAddendum(app.sql, (await outsider.get('/api/me')).data.user.id), '')
    // MCP: the instructions and the prompts are the composition's.
    const mcp = new Client({ name: 'test', version: '0' })
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/api/sdk/projects/${projectId}/mcp`), { requestInit: { headers: { authorization: `Bearer ${agentToken}` } } }))
    assert.match(mcp.getInstructions(), /project plugin "paper-style"/)
    const prompts = (await mcp.listPrompts()).prompts.map(prompt => prompt.name)
    assert.ok(prompts.includes('figure-check') && !prompts.includes('requests'))
    await mcp.close()

    // Off, on, replaced, removed; and the project's go with the project.
    assert.equal((await me.enablePlugin('house-style', false)).enabled, false)
    assert.doesNotMatch(await agent.guide(), /house-style/)
    await me.enablePlugin('house-style')
    const again = await me.importPlugin({ files: [...LAB.slice(0, 2), { path: 'house-style/skills/figure-check/SKILL.md', text: '---\nname: figure-check\ndescription: Second version.\n---\nShorter.' }] })
    assert.deepEqual([again.replaced, again.playbooks.map(entry => entry.name), (await agent.plugins()).plugins.length], [true, ['figure-check'], 1])
    await assert.rejects(agent.removePlugin('house-style'), error => error.status === 403)
    await assert.rejects(me.removePlugin('official'), error => error.status === 404 || error.status === 403)
    assert.equal((await alice.del(`/api/projects/${projectId}`)).status, 200)
    assert.equal(app.sql.get("SELECT COUNT(*) AS n FROM agent_plugins WHERE scope LIKE 'project:%'").n, 0, 'a deleted project takes its plugins with it')
    assert.equal(bobUser.id.length, 36)
  } finally {
    await app.stop()
  }
})

test('agent plugins: a venue and a reviewer of one\'s own in review rounds — the outside agent\'s and the built-in one\'s', { timeout: 120_000 }, async () => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, MIRALEAF_OPENREVIEW_URL: 'http://127.0.0.1:1' })
  try {
    const alice = client(app.base)
    await alice.register('alice-venue@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const fullToken = (await alice.post('/api/tokens', { name: 'me', scope: 'full' })).data.token
    const agentToken = (await alice.post('/api/tokens', { name: 'claude', projectId, scope: 'agent' })).data.token
    await new Miraleaf({ url: app.base, token: fullToken }).importPlugin({ files: LAB })

    // The Reviewer panel offers her venues: her own CVPR, not the AAAI form she switched off.
    const panel = (await alice.get(`/api/projects/${projectId}/reviews`)).data
    assert.deepEqual(panel.venues.filter(venue => venue.kind === 'conference').map(venue => [venue.key, venue.plugin]), [['generic', undefined], ['iclr', undefined], ['neurips', undefined], ['cvpr', 'house-style']])
    assert.ok(panel.venues.some(venue => venue.kind === 'journal'))
    assert.equal((await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'aaai' })).status, 400)
    assert.equal((await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'nowhere' })).status, 400)

    // The outside agent's round: the venue's scale and form, and her reviewer in the rigor seat.
    const paper = new Miraleaf({ url: app.base, token: agentToken }).project()
    const round = await paper.startReview({ venue: 'cvpr', language: 'en' })
    assert.equal(round.venue, 'CVPR')
    assert.deepEqual(round.reviewers.map(slot => [slot.reviewer, slot.label, slot.name]), [['rigor', 'S1', 'Statistician'], ['novelty', 'R2', 'Novelty'], ['clarity', 'R3', 'Clarity']])
    assert.match(round.reviewers[0].instructions, /before its authors submit it to CVPR[^]*You are Reviewer 1, a statistician\.[^]*rating is an integer from 1 \(reject\) to 6 \(strong accept\)[^]*Weigh the visual evidence/)
    assert.match(round.reviewers[1].instructions, /You are Reviewer 2, a senior researcher/)
    const left = await paper.reviewComment(round.roundId, 'rigor', { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', severity: 'major', category: 'statistics', text: 'No variance.' })
    assert.equal(left.comments, 1)
    const [comment] = (await alice.get(`/api/projects/${projectId}/comments`)).data
    assert.match(comment.content, /^【S1 Statistician · major · statistics】/)
    // Read back later — after the plugin changed, or the server started again — the round keeps what it was held as.
    await new Miraleaf({ url: app.base, token: fullToken }).removePlugin('house-style')
    const { VENUES } = await import('../lib/agent/reviewer.mjs')
    const key = app.sql.get('SELECT venue FROM review_rounds WHERE id=?', round.roundId).venue
    assert.match(key, /^custom-cvpr-[0-9a-f]{10}$/)
    delete VENUES[key]
    const back = await paper.review(round.roundId)
    assert.deepEqual([back.venue, back.reviewers[0].name], ['CVPR', 'Statistician'])
    assert.match(back.reviewers[1].instructions, /submit it to CVPR/)
    await paper.submitReview(round.roundId, 'rigor', { summary: 's', scores: { rating: 3 }, recommendation: 'r' })
    await paper.submitReview(round.roundId, 'novelty', { summary: 's', scores: { rating: 3 }, recommendation: 'r' })
    await paper.submitReview(round.roundId, 'clarity', { summary: 's', scores: { rating: 3 }, recommendation: 'r' })
    await paper.submitReview(round.roundId, 'chair', { summary: 's', scores: { rating: 3 }, recommendation: 'r' })

    // The built-in agent's round with the same plugin: its reviewers are given her reviewer and her venue's form.
    await new Miraleaf({ url: app.base, token: fullToken }).importPlugin({ files: LAB })
    const review = { summary: 'Small study.', strengths: [], weaknesses: [], questions: [], scores: { rating: 3 }, recommendation: 'Borderline.' }
    const script = { steps: [{ tool: 'project_overview' }, { tool: 'submit_review', input: review }], final: 'Filed.' }
    const started = await alice.post(`/api/projects/${projectId}/reviews`, { venue: 'cvpr', language: 'en', note: `MOCK:${JSON.stringify(script)}` })
    assert.equal(started.status, 202, JSON.stringify(started.data))
    let built
    await waitFor(async () => { built = (await alice.get(`/api/projects/${projectId}/reviews`)).data.rounds[0]; return built.status !== 'running' }, 60_000, 100)
    assert.equal(built.status, 'done', JSON.stringify(built).slice(0, 400))
    assert.deepEqual([built.venueName, built.reviewers[0].label, built.reviewers[0].name], ['CVPR', 'S1', 'Statistician'])
    const systems = llm.requests.map(request => request.body.system)
    assert.ok(systems.some(system => system.includes('You are Reviewer 1, a statistician.') && system.includes('submit it to CVPR') && system.includes('1 (reject) to 6')))
    assert.ok(systems.some(system => system.includes('You are Reviewer 2, a senior researcher')))
  } finally {
    await app.stop()
    await llm.close()
  }
})

test('agent plugins: the server\'s own, the command line, import from git, and Miraleaf as a plugin of Claude Code or Codex', { timeout: 90_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-plugin-'))
  // A host gives every agent a plugin of its own: a folder of plugin folders.
  fs.mkdirSync(path.join(dir, 'server/lab-wide/skills/data-statement'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'server/lab-wide/rules.md'), 'Never upload data marked confidential.\n')
  fs.writeFileSync(path.join(dir, 'server/lab-wide/skills/data-statement/SKILL.md'), '---\ndescription: The user asks for a data availability statement.\n---\n1. `search_project` for "data".\n')
  const app = await boot({ MIRALEAF_AGENT_PLUGINS: path.join(dir, 'server') })
  try {
    const alice = client(app.base)
    await alice.register('alice-cli-plugins@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    // The person's own token: one bound to a project would import into that project, never as their own.
    const fullToken = (await alice.post('/api/tokens', { name: 'me', scope: 'full' })).data.token
    const agentToken = (await alice.post('/api/tokens', { name: 'claude', projectId, scope: 'agent' })).data.token
    const agent = new Miraleaf({ url: app.base, token: agentToken })
    const listed = await agent.plugins()
    assert.deepEqual(listed.server.map(plugin => [plugin.id, plugin.name, plugin.layer]), [['server:lab-wide', 'lab-wide', 'server']])
    assert.match(await agent.guide('data-statement'), /From server plugin "lab-wide"/)
    assert.match(await agent.guide(), /From server plugin "lab-wide":\nNever upload data marked confidential\./)
    await assert.rejects(new Miraleaf({ url: app.base, token: fullToken }).enablePlugin('lab-wide', false), error => error.status === 403 && /official and the server's/.test(error.message))

    // The command line: export the official plugin, change a page, import it as one's own, see it in force, and back.
    const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: fullToken, MIRALEAF_PROJECT: projectId }
    const cli = (args, extra = {}) => run([sdkFile, ...args], { env: { ...env, ...extra } })
    const exported = await cli(['plugin', 'export', 'official', path.join(dir, 'mine')])
    assert.equal(exported.code, 0, exported.stderr)
    assert.equal(JSON.parse(exported.stdout).files.length, 22)
    const page = path.join(dir, 'mine/skills/cite/SKILL.md')
    // 改写导出时的第一步，卸载后应恢复同一份原文。避免依赖旧版措辞。
    const officialCite = fs.readFileSync(page, 'utf8')
    const firstStep = officialCite.match(/^1\. .+$/m)?.[0]
    assert.match(firstStep, /library_search.*project_only: true/)
    fs.writeFileSync(page, officialCite.replace(firstStep, "1. Ask which paper is meant, then look in the user's library."))
    for (const folder of ['.claude-plugin', '.codex-plugin', 'venues', 'reviewers']) fs.rmSync(path.join(dir, 'mine', folder), { recursive: true })
    for (const name of fs.readdirSync(path.join(dir, 'mine/skills'))) if (name !== 'cite') fs.rmSync(path.join(dir, 'mine/skills', name), { recursive: true })
    const brought = await cli(['plugin', 'import', path.join(dir, 'mine')])
    assert.equal(brought.code, 0, brought.stderr)
    assert.deepEqual([JSON.parse(brought.stdout).name, JSON.parse(brought.stdout).playbooks.map(entry => [entry.name, entry.replaces])], ['mine', [['cite', true]]])
    assert.match(await agent.guide('cite'), /1\. Ask which paper is meant, then look in the user's library/)
    const shownList = (await cli(['plugin', 'list'])).stdout
    assert.match(shownList, /^miraleaf \S+ \(official\) · rules\n {4}polish — [^]*\n {4}venue iclr — ICLR\n[^]*\n {4}reviewer rigor — Rigor\n/)
    assert.match(shownList, /\nlab-wide 0\.1\.0 \(server\) · rules\n {4}data-statement — The user asks for a data availability statement\.\nmine 0\.1\.0 \(personal\)\n {4}cite \(replaces the official one\) — /)
    const resolvedText = (await cli(['plugin', 'resolve'])).stdout
    assert.match(resolvedText, /^Rules:\n {4}\(official\) - You never write[^\n]*\n {4}\(server lab-wide\) Never upload data marked confidential\.\nPlaybooks:\n {4}polish \(official\)\n {4}comments \(official\)\n {4}cite \(personal mine\)\n/)
    assert.match(resolvedText, /\nReview venues \(conference forms\):\n {4}generic — ML conference \(generic\) \(official\)\n/)
    // Into the project, for everyone in it.
    fs.writeFileSync(path.join(dir, 'tables.md'), '---\ndescription: The user asks about a table.\n---\nCheck that every table is referred to.')
    const toProject = JSON.parse((await cli(['plugin', 'import', path.join(dir, 'tables.md'), '--name', 'tables', '--to-project'])).stdout)
    assert.deepEqual([toProject.layer, toProject.project], ['project', projectId])
    assert.match(await agent.guide('tables'), /From project plugin "tables"/)
    // From a git repository, fetched where the command runs (the server fetches nothing): a folder in it, named after the folder.
    const repo = path.join(dir, 'repo')
    fs.mkdirSync(path.join(repo, 'plugins/review-cvpr/venues'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'plugins/review-cvpr/venues/cvpr.md'), '---\nname: CVPR\nrating: 1 to 6\n---\nFigures first.\n')
    const git = args => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
    git(['init', '-q'])
    git(['add', '.'])
    git(['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-q', '-m', 'plugin'])
    const fromGit = await cli(['plugin', 'import', `file://${repo}#plugins/review-cvpr`])
    assert.equal(fromGit.code, 0, fromGit.stderr)
    assert.deepEqual([JSON.parse(fromGit.stdout).name, JSON.parse(fromGit.stdout).venues.map(venue => venue.key)], ['review-cvpr', ['cvpr']])
    assert.match((await cli(['plugin', 'import', 'file:///no/such/repo'])).stderr, /git clone file:\/\/\/no\/such\/repo failed/)
    assert.match((await cli(['plugin', 'import', 'file://x#../up'])).stderr, /not a git address/)
    assert.equal(JSON.parse((await cli(['plugin', 'disable', 'mine'])).stdout).enabled, false)
    assert.ok((await agent.guide('cite')).includes(firstStep))
    assert.equal((await cli(['plugin', 'remove', 'mine'])).code, 0)
    assert.match((await cli(['plugin', 'import', path.join(dir, 'tables.md')], { MIRALEAF_TOKEN: agentToken })).stderr, /an agent does not rewrite what agents are told/)

    // This server as a plugin of Claude Code or Codex: a folder with the connection and one skill, and the agent's own commands.
    const folder = path.join(dir, 'agent-plugin')
    const shown = JSON.parse((await cli(['plugin', 'install', 'claude', '--dir', folder, '--print'], { MIRALEAF_TOKEN: agentToken })).stdout)
    assert.deepEqual([shown.installed, shown.server, shown.commands], [false, `${app.base}/api/sdk/projects/${projectId}/mcp`, [`claude plugin marketplace add ${folder}`, 'claude plugin install miraleaf@miraleaf']])
    const read = file => fs.readFileSync(path.join(folder, file), 'utf8')
    assert.deepEqual(JSON.parse(read('.claude-plugin/marketplace.json')).plugins.map(plugin => [plugin.name, plugin.source]), [['miraleaf', './plugins/miraleaf']])
    assert.deepEqual(JSON.parse(read('.agents/plugins/marketplace.json')).plugins[0].source, { source: 'local', path: './plugins/miraleaf' })
    assert.deepEqual(JSON.parse(read('plugins/miraleaf/.mcp.json')), { mcpServers: { miraleaf: { type: 'http', url: `${app.base}/api/sdk/projects/${projectId}/mcp`, headers: { Authorization: `Bearer ${agentToken}` } } } })
    assert.deepEqual(JSON.parse(read('plugins/miraleaf/.codex-mcp.json')).mcpServers.miraleaf.http_headers, { Authorization: `Bearer ${agentToken}` })
    const skill = read('plugins/miraleaf/skills/miraleaf/SKILL.md')
    assert.match(skill, /^---\nname: miraleaf\ndescription: "Work across subscriptions, the reference library, and LaTeX projects in Miraleaf[^\n]+"\n---\n# Working in Miraleaf\n/)
    assert.ok(skill.includes('call its `guide` tool') && skill.includes('From server plugin "lab-wide":'))
    assert.equal(fs.statSync(path.join(folder, 'plugins/miraleaf/.mcp.json')).mode & 0o077, 0, 'the file holds the token: the person\'s alone')
    const local = JSON.parse((await cli(['plugin', 'install', 'codex', '--dir', folder, '--print', '--pdfs'], { MIRALEAF_TOKEN: agentToken })).stdout)
    assert.deepEqual(local.commands, [`codex plugin marketplace add ${folder}`, 'codex plugin add miraleaf@miraleaf'])
    const server = JSON.parse(read('plugins/miraleaf/.codex-mcp.json')).mcpServers.miraleaf
    assert.deepEqual([server.args, server.env.MIRALEAF_URL, server.env.MIRALEAF_PROJECT], [[sdkFile, 'mcp'], app.base, projectId])
    assert.match((await cli(['plugin', 'install', 'cursor'])).stderr, /claude or codex/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    await app.stop()
  }
})

test('agent plugins: a server plugin folder that cannot be read stops the start with the reason', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-plugin-bad-'))
  fs.mkdirSync(path.join(dir, 'broken/skills/x'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'broken/skills/x/SKILL.md'), 'No header, so no description.')
  fs.writeFileSync(path.join(dir, 'broken/plugin.json'), '{"name":"broken"}')
  try {
    await assert.rejects(boot({ MIRALEAF_AGENT_PLUGINS: dir }), /agent plugin .*broken: .*the playbook "x" must say when it applies/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    const { setServerBundles } = await import('../lib/agent/playbooks.mjs')
    setServerBundles([])
  }
})

test('store: a database from before agent plugins gains the table in place', async () => {
  const app = await boot()
  app.sql.run('DROP TABLE agent_plugins')
  const dataDir = app.dataDir
  await app.close()
  const { openStore } = await import('../lib/store.mjs')
  const sql = openStore(dataDir)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_plugins').n, 0)
  sql.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})
