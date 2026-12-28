import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { createFileProposals } from '../lib/generated.mjs'

async function setup(t, text) {
  const app = await boot()
  t.after(() => app.stop())
  const api = client(app.base)
  const user = await api.register('fern-lab@example.test')
  const project = app.projects.create(user, { name: 'Fern plots', files: [{ path: 'field.tex', type: 'text', text }] })
  const fileId = app.projects.listFiles(project)[0].id
  const root = '/api/projects/' + project
  const history = async () => (await api.get(root + '/history')).data
  const diff = async event => {
    const result = await api.get(root + '/history/' + event.seq + '/diff')
    assert.equal(result.status, 200)
    return result.data
  }
  return { app, api, user, project, fileId, root, history, diff }
}

test('history keeps each suggestion, amendment, acceptance and rejection after the file goes away', async t => {
  const text = 'Day one\n\nDay two'
  const { app, api, user, project, fileId, root, history, diff } = await setup(t, text)
  const { data: first } = await api.post(root + '/proposals', { fileId, proposed: 'Morning\n\nDay two' })
  const { data: next } = await api.post(root + '/proposals', { fileId, proposed: 'Day one\n\nEvening' })
  assert.equal(first.id, next.id)
  const url = root + '/proposals/' + first.id
  assert.equal((await api.put(url, { proposed: 'Dawn\n\nEvening' })).status, 200)
  assert.equal((await api.post(url + '/accept', { hunk: 0 })).status, 200)
  assert.equal((await api.post(url + '/reject', { hunk: 0 })).status, 200)
  app.projects.renameFile(project, user, fileId, 'notes.tex')
  app.projects.deleteFile(project, user, fileId)
  const events = await history()
  assert.doesNotMatch(JSON.stringify(events), /Evening|Dawn|Morning|Day two/)
  const edits = events.filter(e => e.action.startsWith('proposal.')).reverse()
  assert.ok(edits.every(e => e.expandable))
  assert.deepEqual(edits.map(e => e.action), ['proposal.create', 'proposal.amend', 'proposal.amend', 'proposal.accept', 'proposal.reject'])
  const diffs = await Promise.all(edits.map(diff))
  assert.ok(diffs.every(d => d.path === 'field.tex'))
  assert.deepEqual(diffs.map(d => d.changes), [
    [{ line: 1, removed: 'Day one', added: 'Morning' }],
    [{ line: 3, removed: 'Day two', added: 'Evening' }],
    [{ line: 1, removed: 'Morning', added: 'Dawn' }],
    [{ line: 1, removed: 'Day one', added: 'Dawn' }],
    [{ line: 3, removed: 'Day two', added: 'Evening' }],
  ])
  assert.deepEqual((await diff(events[0])).changes, [{ line: 1, removed: 'Dawn\n\nDay two', added: null }])
  assert.equal(events[1].expandable, false)
})

test('an accepted diff quotes the live merge and leaves conflicts and already-applied changes out', async t => {
  const text = 'We counted six plants on a sunny day.\n\nCold'
  const { app, user, project, fileId, history, diff } = await setup(t, text)
  const proposal = app.proposals.suggest(project, user, { fileId, proposed: text.replace('six', 'nine').replace('Cold', 'Warm') })
  app.docs.replace(fileId, text.replace('sunny', 'misty').replace('Cold', 'Windy'), user.id)
  const { outcomes } = app.proposals.accept(project, user, proposal.id)
  assert.deepEqual(outcomes.map(o => o.ok), [true, false])
  const [event] = await history()
  assert.equal(event.detail.conflicts, 1)
  assert.deepEqual((await diff(event)).changes, [
    { line: 1, removed: 'We counted six plants on a misty day.', added: 'We counted nine plants on a misty day.' },
  ])
  app.proposals.accept(project, user, proposal.id, 0)
  const [failed] = await history()
  assert.equal(failed.detail.applied, 0)
  assert.deepEqual((await diff(failed)).changes, [])
  app.docs.replace(fileId, app.docs.text(fileId).replace('Windy', 'Warm'), user.id)
  app.proposals.accept(project, user, proposal.id)
  assert.deepEqual((await diff((await history())[0])).changes, [])
})

test('older records use only public changes for the matching decision, without guessing missing text', async t => {
  const text = 'Shore\n\nForest'
  const { app, project, user, fileId, history, diff } = await setup(t, text)
  const proposal = app.proposals.create(project, user, { fileId, proposed: 'Cliff\n\nGrove' })
  app.proposals.accept(project, user, proposal.id, 1)
  app.proposals.accept(project, user, proposal.id, 0)
  const human = app.proposals.suggest(project, user, { fileId, proposed: 'Ridge\n\nGrove' })
  app.proposals.accept(project, user, human.id)
  app.proposals.suggest(project, user, { fileId, proposed: 'Hill\n\nGrove' })
  app.sql.run("UPDATE history SET diff=NULL, detail=json_remove(detail,'$.path','$.applied') WHERE project_id=?", project)
  app.sql.run("UPDATE ai_use SET detail=json_set(detail,'$.text','hidden note') WHERE target=?", proposal.id)
  const [open, accepted, created, cliff, grove, original] = await history()
  assert.equal((await diff(open)).changes[0].added, 'Hill')
  assert.equal((await diff(accepted)).unavailable, true)
  assert.equal((await diff(created)).unavailable, true)
  assert.deepEqual((await diff(cliff)).changes, [{ removed: 'Shore', added: 'Cliff' }])
  assert.deepEqual((await diff(grove)).changes, [{ removed: 'Forest', added: 'Grove' }])
  const all = await diff(original)
  assert.deepEqual(all.changes.map(c => c.added), ['Cliff', 'Grove'])
  assert.doesNotMatch(JSON.stringify(all), /hidden note/)
})

test('project membership protects both history and individual diffs, even with a valid sequence number', async t => {
  const { app, user, project, fileId, api, root, history } = await setup(t, 'Fern')
  app.proposals.suggest(project, user, { fileId, proposed: 'Moss' })
  const [event] = await history()
  const path = '/history/' + event.seq + '/diff'
  const guest = client(app.base)
  assert.equal((await guest.get(root + path)).status, 401)
  await guest.register('observer-fern@example.test')
  assert.equal((await guest.get(root + path)).status, 404)
  const { data: other } = await guest.post('/api/projects', { name: 'Other grove', template: 'blank' })
  assert.equal((await guest.get('/api/projects/' + other.id + path)).status, 404)
  const { data: { token } } = await api.post(root + '/invites', { role: 'viewer' })
  await guest.post('/api/invites/' + token + '/accept')
  assert.equal((await guest.get(root + path)).data.changes[0].added, 'Moss')
  assert.equal((await guest.get(root + '/history/bad/diff')).status, 400)
  assert.equal((await history())[0].expandable, false)
})

test('text file offers, splices and bibliography imports keep the actual text at the time', async t => {
  const { app, user, project, fileId, api, root, history, diff } = await setup(t, 'Under a cedar.')
  const offers = createFileProposals(app.services)
  const file = offers.offer(project, user, { path: 'data.tex', data: Buffer.from('Plot 7') })
  offers.accept(project, user, file.id)
  app.projects.addFile(project, user, 'data.tex', Buffer.from('Plot 8'))
  const splice = await api.post(root + '/files/' + fileId + '/splice', { start: 8, end: 13, expected: 'cedar', text: 'spruce' })
  assert.equal(splice.status, 200)
  const { data: { personal } } = await api.get('/api/library')
  const { data: { item } } = await api.post('/api/library/collections/' + personal + '/items', { kind: 'paper', title: 'Plot sizes in imaginary valleys', authors: ['Maple Sample'], date: '2021' })
  const imported = await api.post(root + '/bibliography/import', { itemIds: [item.id], lookup: false })
  assert.equal(imported.status, 200)
  const events = await history()
  const byAction = action => diff(events.find(event => event.action === action))
  assert.deepEqual((await byAction('file-proposal.accept')).changes, [{ line: 1, removed: null, added: 'Plot 7' }])
  assert.deepEqual((await byAction('file.update')).changes, [{ line: 1, removed: 'Plot 7', added: 'Plot 8' }])
  assert.deepEqual((await byAction('file.visual-edit')).changes, [{ line: 1, removed: 'Under a cedar.', added: 'Under a spruce.' }])
  const references = await byAction('bibliography.import')
  assert.equal(references.path, 'references.bib')
  assert.match(references.changes[0].added, /Plot sizes in imaginary valleys/)
  app.sql.run("UPDATE history SET diff=NULL WHERE project_id=? AND action='bibliography.import'", project)
  const older = (await history()).find(event => event.action === 'bibliography.import')
  assert.equal(older.expandable, true)
  const keys = await diff(older)
  assert.equal(keys.keysOnly, true)
  assert.deepEqual(keys.changes, [{ removed: null, added: imported.data.results[0].key }])
})

test('table decisions show only the changed rows and keep the paired text intact', async t => {
  const text = ['\\begin{tabular}{ll}', 'Birch & 16', 'Ash & 21', 'Oak & 14', '\\end{tabular}'].join('\n')
  const { app, user, project, fileId, history, diff } = await setup(t, text)
  const proposal = app.proposals.create(project, user, { fileId, proposed: text.replace('16', '17').replace('14', '15') })
  assert.equal(proposal.hunks.length, 1)
  app.proposals.accept(project, user, proposal.id)
  const [accepted, suggested] = await history()
  const rows = [{ line: 2, removed: 'Birch & 16', added: 'Birch & 17' }, { line: 4, removed: 'Oak & 14', added: 'Oak & 15' }]
  assert.deepEqual((await diff(accepted)).changes, rows)
  assert.deepEqual((await diff(suggested)).changes, rows)
})

test('versions follow the last activity in the same project, including saves within a millisecond', async t => {
  const { app, api, user, project, fileId, root, history } = await setup(t, 'Three plots')
  const proposal = app.proposals.suggest(project, user, { fileId, proposed: 'Four plots' })
  const before = app.projects.saveVersion(project, null, 'Draft', true)
  app.proposals.accept(project, user, proposal.id)
  const after = app.projects.saveVersion(project, user, 'Reviewed')
  const automatic = app.projects.saveVersion(project, null, 'Second copy', true)
  app.sql.event(project, user.id, 'comment.add')
  const other = app.projects.create(user, { name: 'Other plots', files: [] })
  app.projects.saveVersion(other, user, 'Separate project')
  const stamp = '2026-01-01T00:00:00.000Z'
  app.sql.run('UPDATE history SET created=?', stamp)
  app.sql.run('UPDATE versions SET created=?', stamp)
  const original = await history()
  assert.ok(original.every(event => !event.versions))
  const { data } = await api.get(root + '/history?versions=1')
  assert.deepEqual(data.map(row => row.action), original.map(row => row.action))
  assert.deepEqual(data[1].versions.map(v => v.id), [automatic, after])
  assert.deepEqual(data[2].versions.map(v => v.id), [before])
  assert.ok(!data[0].versions && !data[3].versions)
  assert.doesNotMatch(JSON.stringify(data), /Separate project|Three plots|Four plots/)
})

test('a legacy version uses the last activity before its save, including anchors before the latest 200 rows', async t => {
  const { app, api, user, project, root } = await setup(t, 'Evergreen')
  const saved = app.projects.saveVersion(project, user, 'Original')
  const earlier = app.projects.saveVersion(project, null, 'Archive', true)
  app.sql.run('UPDATE history SET created=? WHERE project_id=?', '2025-02-07T01:00:00.000Z', project)
  app.sql.run('UPDATE versions SET history_seq=NULL, created=? WHERE id=?', '2025-02-07T02:00:00.000Z', saved)
  app.sql.run('UPDATE versions SET history_seq=NULL, created=? WHERE id=?', '2025-02-06T01:00:00.000Z', earlier)
  for (let i = 0; i < 203; i++) app.sql.event(project, user.id, 'comment.add')
  app.sql.run("UPDATE history SET created=? WHERE project_id=? AND action='comment.add'", '2025-02-07T03:00:00.000Z', project)
  const { data } = await api.get(root + '/history?versions=1')
  assert.equal(data.length, 202)
  assert.equal(data[200].action, 'project.create')
  assert.equal(data[200].versions[0].id, saved)
  assert.equal(data[201].action, 'version.save')
  assert.equal(data[201].versions[0].id, earlier)
  assert.equal(data.filter(row => row.versions).length, 2)
})

test('legacy file offers can recover missing changes only from verified versions of the same project', async t => {
  const { app, user, project, history, diff } = await setup(t, 'Pine ridge')
  const offers = createFileProposals(app.services)
  const data = Buffer.from('Rainfall on the ridge')
  const file = offers.offer(project, user, { path: 'rain.tex', data })
  offers.accept(project, user, file.id)
  app.sql.run("UPDATE history SET diff=NULL WHERE project_id=? AND action='file-proposal.create'", project)
  app.sql.run("UPDATE ai_use SET detail='{}' WHERE project_id=? AND target=?", project, file.id)
  const events = (await history()).filter(e => e.action.startsWith('file-proposal.'))
  assert.equal(events.length, 2)
  const other = app.projects.create(user, { name: 'Other notes', files: [{ path: 'rain.tex', type: 'text', text: data.toString() }] })
  app.projects.saveVersion(other, user, 'Same content elsewhere')
  for (const e of events) assert.equal((await diff(e)).unavailable, true)
  app.projects.saveVersion(project, user, 'Recorded rainfall')
  app.projects.addFile(project, user, 'rain.tex', Buffer.from('Updated after the proposal'))
  app.blobs.collect()
  for (const e of events) assert.deepEqual((await diff(e)).changes, [{ line: 1, removed: null, added: data.toString() }])
})
