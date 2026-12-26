import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { zipSync, strToU8 } from 'fflate'
import { boot, client } from './helpers.mjs'
import { startMockSmtp } from './mock-smtp.mjs'

async function bridge(t, app, user, scope = 'full', projectId) {
  const { data: { token }, status } = await user.post('/api/tokens', { scope, projectId, name: 'Temporary test connection' })
  assert.equal(status, 201)
  const mcp = new Client({ name: 'project-tools-test', version: '1' })
  t.after(() => mcp.close())
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('bin/miraleaf-project-mcp.mjs')],
    env: { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token, MIRALEAF_PROJECT_IMPORT_DIR: app.dataDir, MIRALEAF_LOCAL_COMPILE: '1' } }))
  const names = new Set((await mcp.listTools()).tools.map(t => t.name))
  async function call(name, args = {}) {
    const r = await mcp.callTool({ name, arguments: args })
    if (r.isError) throw Error(r.content[0].text)
    const text = r.content[0].text
    try { return JSON.parse(text.split('\n\ndiff --git ')[0]) } catch { return text }
  }
  return { names, call }
}

export async function exerciseProjectMcp(t, env = {}) {
  const mail = await startMockSmtp()
  const app = await boot({ ...env, MIRALEAF_SMTP_URL: mail.url, MIRALEAF_MAIL_FROM: 'Demo <no-reply@example.test>' })
  t.after(async () => { await app.stop(); await mail.close() })
  const owner = client(app.base)
  const expected_email = 'grove-owner@example.test'
  await owner.register(expected_email, 'Grove', randomUUID())
  const { call, names } = await bridge(t, app, owner)
  assert.ok(names.has('project_import_preview') && !names.has('project_invite_email'))
  const file = 'field.zip'
  const source = strToU8('\\documentclass{article}\n\\begin{document}\nField sample.\n\\end{document}\n')
  const zip = data => zipSync({ 'main.tex': source, 'data.csv': strToU8(data) })
  await writeFile(path.join(app.dataDir, file), zip('site,count\nwest,4'))
  await writeFile(path.join(app.dataDir, 'multiple.zip'), zipSync({ 'one/main.tex': source, 'two/main.tex': source }))
  await assert.rejects(call('project_import_preview', { file: '../field.zip' }))
  if (process.platform !== 'win32') {
    await symlink(file, path.join(app.dataDir, 'linked.zip'))
    await assert.rejects(call('project_import_preview', { file: 'linked.zip' }))
  }
  await assert.rejects(call('project_import_preview', { file: 'multiple.zip' }), /one project/)
  const preview = await call('project_import_preview', { file })
  assert.equal(preview.email, expected_email)
  const input = { file, expected_email, name: 'Wetland field notes', sha256: preview.sha256, confirm: true }
  await assert.rejects(call('project_import_zip', { ...input, expected_email: 'wrong@example.test' }), /Account mismatch/)
  await assert.rejects(call('project_import_zip', { ...input, confirm: false }))
  await assert.rejects(call('project_import_zip', { ...input, sha256: 'a'.repeat(64) }), /hash mismatch/)
  const { projectId, files, reused } = await call('project_import_zip', input)
  assert.equal(files, 2)
  assert.equal(reused, false)
  assert.equal((await call('project_import_zip', input)).reused, true)
  await writeFile(path.join(app.dataDir, file), zip('site,count\nwest,9'))
  const changed = await call('project_import_preview', { file })
  await assert.rejects(call('project_import_zip', { ...input, sha256: changed.sha256 }), /No overwrite/)
  const agent = await bridge(t, app, owner, 'agent', projectId)
  assert.ok(agent.names.has('propose_edit') && !agent.names.has('project_collaborators') && !agent.names.has('project_import_zip'))
  const lead = await bridge(t, app, owner, 'full', projectId)
  assert.ok(!lead.names.has('project_import_zip') && lead.names.has('project_invite_email'))
  const save = { label: 'Field baseline', confirm: true }
  assert.equal((await lead.call('project_save_version', save)).label, save.label)
  await assert.rejects(lead.call('project_save_version', save), /already exists/)
  await lead.call('project_settings', { enable_pdf_sharing: true, confirm: true })
  const before = await lead.call('project_collaborators')
  const build = { share: true, confirm: true, fingerprint: before.fingerprint }
  if (['pdflatex', 'latexmk'].every(cmd => spawnSync(cmd, ['-version']).status === 0)) {
    const compiled = await lead.call('project_compile_local', build)
    assert.equal(compiled.primary.status, 'success')
    assert.equal(compiled.shared, true)
    assert.equal((await lead.call('project_collaborators')).pdfCurrent, true)
  }
  const editors = []
  let phrase = 'Field sample.'
  for (const person of ['Cedar', 'Ash']) {
    const email = person.toLowerCase() + '@example.test'
    const invite = { email, role: 'editor', confirm: true }
    await assert.rejects(lead.call('project_invite_email', { ...invite, confirm: false }))
    assert.equal((await lead.call('project_invite_email', invite)).mailed, true)
    await assert.rejects(lead.call('project_invite_email', invite), /already exists/)
    const message = await mail.next()
    assert.deepEqual(message.to, [email])
    assert.match(message.text, /Can edit/)
    const token = message.text.match(/\/invite\/([\w-]+)/)[1]
    const u = client(app.base)
    assert.equal((await u.post('/api/auth/register', { email, name: person, invite: token, password: randomUUID() })).status, 201)
    const account = await bridge(t, app, u)
    assert.equal((await account.call('project_join', { token, confirm: true })).projectId, projectId)
    const editor = await bridge(t, app, u, 'full', projectId)
    editors.push(editor)
    assert.ok(!editor.names.has('project_invite_email') && !editor.names.has('project_set_member_role'))
    assert.equal((await editor.call('project_collaborators')).role, 'editor')
    const next = phrase + ' Recorded by ' + person + '.'
    const change = await editor.call('propose_edit', { path: 'main.tex', rationale: 'Attribute observations.', edits: [{ old_text: phrase, new_text: next }] })
    assert.ok(!editor.names.has('accept_proposal'))
    await assert.rejects(editor.call('accept_proposal', { proposal_id: change.proposalId }), /Human review/)
    assert.ok(!(await editor.call('read_file', { path: 'main.tex' })).content.includes(next))
    const accepted = await u.post(`/api/projects/${projectId}/proposals/${change.proposalId}/accept`, { hunk: 0 })
    assert.equal(accepted.data.outcomes[0].ok, true)
    phrase = next
    for (const member of [lead, ...editors]) assert.ok(JSON.stringify(await member.call('read_file', { path: 'main.tex' })).includes(next))
  }
  await assert.rejects(lead.call('project_compile_local', build), /Source changed/)
  const state = await lead.call('project_collaborators')
  assert.deepEqual(state.members.map(m => m.role).sort(), ['editor', 'editor', 'owner'])
  assert.equal(state.pdfCurrent, false)
  assert.equal(mail.messages.length, 2)
  const member = state.members.find(m => m.role === 'editor')
  for (const role of ['viewer', 'editor']) {
    const updated = await lead.call('project_set_member_role', { user_id: member.id, expected_email: member.email, role, confirm: true })
    assert.equal(updated.role, role)
  }
  assert.equal((await lead.call('project_revoke_invite', { invite_id: state.invites[0].id, confirm: true })).revoked, true)
  assert.equal((await lead.call('project_collaborators')).members.length, 3)
}
