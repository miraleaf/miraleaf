import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { boot, client, run } from './helpers.mjs'
import { builtinSchemas, callBuiltin, externalTools, schemasFor } from '../lib/agent/external.mjs'
import { INSTRUCTIONS, guideIndex, playbooks } from '../lib/agent/playbooks.mjs'
import { LOCAL_TOOL_NAMES, Miraleaf } from '../sdk/miraleaf.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const sdkFile = path.join(root, 'sdk/miraleaf.mjs')
const NAMES = ['polish', 'comments', 'cite', 'review', 'revise', 'submit', 'library', 'read', 'requests', 'verify', 'results', 'subscriptions', 'survey']

test('playbooks: one file each, and they name only tools and arguments that exist', () => {
  assert.deepEqual(playbooks.map(entry => entry.name), NAMES)
  assert.deepEqual(fs.readdirSync(path.join(root, 'agent/plugins/miraleaf/skills')).sort(), [...NAMES].sort(), 'every playbook of the official plugin is offered')
  const tools = new Set([...externalTools.map(tool => tool.name), ...LOCAL_TOOL_NAMES, 'library_import_reference_file', 'library_import_zotero'])
  const known = new Set(tools)
  for (const tool of schemasFor({ projectId: 'p', role: 'owner', scope: 'full' })) for (const name of Object.keys(tool.inputSchema.properties ?? {})) known.add(name)
  for (const entry of playbooks) {
    assert.ok(entry.title && entry.when.endsWith('.') && entry.body.startsWith('1. '), entry.name)
    assert.ok(entry.body.length < 2000, `${entry.name} stays a page`)
    // `tool_name`, `argument_name`, `argument: value` in backticks: all of them must exist, or the playbook sends an agent nowhere.
    const named = [...entry.body.matchAll(/`([a-z]+(?:_[a-z]+)+)(?::[^`]*)?`/g)].map(match => match[1])
    assert.ok(named.length >= 3, entry.name)
    for (const name of named) assert.ok(known.has(name), `${entry.name}.md names \`${name}\`, which is neither a tool nor an argument of one`)
    // A playbook that sends the agent to another one names one that exists.
    for (const [, other] of entry.body.matchAll(/`(polish|comments|cite|review|revise|submit|library|read|requests|verify|results|subscriptions|survey)`/g)) assert.ok(NAMES.includes(other))
    assert.ok([...entry.body.matchAll(/`([a-z]+(?:_[a-z]+)+)/g)].some(match => tools.has(match[1])), `${entry.name} names a tool`)
  }
})

test('instructions: within what clients keep, the rules first, every playbook named', () => {
  // Claude Code keeps 4,096 characters of a server's instructions and cuts the rest.
  assert.ok(INSTRUCTIONS.length <= 4096, `${INSTRUCTIONS.length} characters`)
  assert.ok(INSTRUCTIONS.length <= 3200, 'room is left for a playbook or two more')
  const firstPlaybook = INSTRUCTIONS.indexOf('- polish:')
  assert.ok(INSTRUCTIONS.indexOf('make proposals') > 0 && INSTRUCTIONS.indexOf('make proposals') < firstPlaybook)
  for (const name of NAMES) assert.match(INSTRUCTIONS, new RegExp(`^- ${name}: `, 'm'))
  for (const name of NAMES) assert.match(guideIndex, new RegExp(`^- ${name} — `, 'm'))
  // The tools the rules name exist.
  const tools = new Set(externalTools.map(tool => tool.name))
  for (const [name] of INSTRUCTIONS.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)) assert.ok(tools.has(name), name)
})

test('guide: over HTTP, as MCP prompts, through the stdio server and the command line', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const user = await alice.register('alice-guide@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const { data: { token } } = await alice.post('/api/tokens', { name: 'claude', projectId, scope: 'agent' })
    const unbound = (await alice.post('/api/tokens', { name: 'library only', scope: 'agent' })).data.token
    const miraleaf = new Miraleaf({ url: app.base, token })

    // The index, one playbook, and what is said at the handshake.
    const index = await miraleaf.guide()
    assert.match(index, /^How to work in Miraleaf\.\n\n- You never write to a file of the paper\./)
    for (const name of NAMES) assert.ok(index.includes(`- ${name} — `), name)
    assert.match(await miraleaf.guide('review'), /^# Simulated peer review\n\nWhen: [^\n]+\n\n1\. `review_start`/)
    await assert.rejects(miraleaf.guide('nothing'), error => error.status === 400 && /topic/.test(error.message))
    const who = await miraleaf.whoami()
    assert.deepEqual(who.playbooks.map(entry => entry.name), NAMES)
    assert.equal(who.instructions, INSTRUCTIONS)
    // It needs no project, and a token without one has it too.
    assert.match(await new Miraleaf({ url: app.base, token: unbound }).guide('library'), /^# Keep the library in order/)

    // The first call most agents make says where the playbooks are; the built-in agent has its own prompt and is not told.
    const overview = await miraleaf.project().overview()
    assert.match(overview.playbooks, /guide tool \(topics: polish, comments, cite, review, revise, submit, library, read, requests, verify, results, subscriptions, survey\)/)
    const ctx = { projectId, user, services: app.services, context: () => null, thread: () => null }
    assert.equal(JSON.parse((await callBuiltin('project_overview', {}, ctx)).text).playbooks, undefined)
    // Nor is it offered the guide: without plugins of the person's there is nothing in it that its prompt does not say.
    assert.ok(!builtinSchemas(ctx).some(tool => tool.name === 'guide'))

    // MCP: the tool, and the playbooks as prompts (commands in clients that show prompts to people).
    const http = new Client({ name: 'test', version: '0' })
    await http.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/api/sdk/projects/${projectId}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
    assert.equal(http.getInstructions(), INSTRUCTIONS)
    assert.match((await http.callTool({ name: 'guide', arguments: { topic: 'requests' } })).content[0].text, /^# Work through what was asked in Miraleaf/)
    const [guide] = (await http.listResources()).resources
    assert.equal(guide.uri, 'miraleaf://guide')
    assert.deepEqual((await http.listResourceTemplates()).resourceTemplates, [])
    assert.equal((await http.readResource({ uri: guide.uri })).contents[0].text, guideIndex)
    await assert.rejects(http.readResource({ uri: 'miraleaf://other' }), /Unknown Miraleaf resource/)
    const prompts = (await http.listPrompts()).prompts
    assert.deepEqual(prompts.map(prompt => prompt.name), NAMES)
    assert.deepEqual([prompts[2].title, prompts[2].description, prompts[2].arguments], ['Find a source and cite it', playbooks[2].when, [{ name: 'request', description: 'What you want, in your own words (optional).', required: false }]])
    const cite = await http.getPrompt({ name: 'cite', arguments: { request: 'Cite the attention paper in the introduction.' } })
    assert.deepEqual(cite.messages.map(message => message.role), ['user'])
    assert.match(cite.messages[0].content.text, /^Cite the attention paper in the introduction\.\n\nDo this in my Miraleaf project with the miraleaf tools, following this playbook\.\n\n# Find a source and cite it\n/)
    assert.match((await http.getPrompt({ name: 'review' })).messages[0].content.text, /^Do this in my Miraleaf project[^]*# Simulated peer review/)
    await assert.rejects(http.getPrompt({ name: 'nothing' }), /no such prompt/)
    await http.close()

    // The stdio server passes prompts on and has the guide next to its own tools.
    const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token }
    const stdio = new Client({ name: 'test', version: '0' })
    await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [sdkFile, 'mcp'], env: { ...process.env, ...env } }))
    assert.deepEqual((await stdio.listPrompts()).prompts.map(prompt => prompt.name), NAMES)
    assert.match((await stdio.getPrompt({ name: 'library' })).messages[0].content.text, /library_import/)
    assert.deepEqual((await stdio.listResources()).resources, [guide])
    assert.equal((await stdio.readResource({ uri: guide.uri })).contents[0].text, guideIndex)
    const tools = (await stdio.listTools()).tools.map(tool => tool.name)
    assert.ok(tools.includes('guide') && LOCAL_TOOL_NAMES.every(name => tools.includes(name)))
    await stdio.close()

    // The command line.
    const listed = await run([sdkFile, 'guide'], { env })
    assert.equal(listed.code, 0, listed.stderr)
    assert.equal(listed.stdout, `${index}\n`)
    assert.match((await run([sdkFile, 'guide', 'cite'], { env })).stdout, /^# Find a source and cite it\n/)
    assert.match((await run([sdkFile, 'guide', 'nothing'], { env })).stderr, /^miraleaf-sdk: invalid arguments: topic/)
  } finally {
    await app.stop()
  }
})
