import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptHunk, hunks, rejectHunk } from '../shared/hunks.js'
import { placeProposals } from '../shared/proposal-place.js'
import { rangeThrough } from '../shared/texedit.js'
import { boot, client } from './helpers.mjs'

const table = [
  '\\begin{table*}[t]', '\\caption{Wind samples}', '\\label{tab:wind}', '\\small',
  '\\setlength{\\tabcolsep}{6pt}', '\\begin{tabular}{lr}', '\\toprule',
  'Hour & Speed \\\\', '\\midrule', 'Dawn & 12 \\\\', 'Noon & 15 \\\\',
  '\\bottomrule', '\\end{tabular}', '\\end{table*}',
].join('\n')
const edited = table.replace('6pt', '5pt').replace('{lr}', '{@{}lr@{}}')
  .replace('Speed', 'Knots').replace('Noon & 15', 'Night & 17 \\\\\nNoon & 18')

test('one decision covers table settings, header and rows, leaving prose and the next table pending', () => {
  const base = ['Before', table, table.replace('wind', 'gust'), 'After'].join('\n')
  const next = ['Opening', edited, edited.replace('wind', 'gust'), 'Closing'].join('\n')
  const list = hunks(base, next)
  assert.equal(list.length, 4)
  assert.equal(acceptHunk(base, next, 1), base.replace(table, edited))
  assert.equal(rejectHunk(base, next, 1), next.replace(edited, table))
  assert.deepEqual(list[1].before, ['\\label{tab:wind}', '\\small'])
  assert.deepEqual(list[1].after, ['\\bottomrule', '\\end{tabular}'])
  assert.equal(hunks(table, edited).length, 1)
  assert.equal(acceptHunk(table, edited, 0), edited)
  assert.equal(rejectHunk(table, edited, 0), table)
})

test('standalone tables keep insertions and deletions together even across blank lines', () => {
  for (const env of ['tabular', 'tabular*', 'tabularx', 'longtable', 'tblr']) {
    const base = ['\\begin{' + env + '}{lr}', 'A & 4 \\\\', '\\hline', 'B & 7 \\\\', '\\end{' + env + '}'].join('\n')
    const next = base.replace('A &', 'X & 1 \\\\\n\nY & 2 \\\\\nA &').replace('B &', 'Z & 3 \\\\\nB &')
    for (const [a, b] of [[base, next], [next, base]]) {
      assert.equal(hunks(a, b).length, 1, env)
      assert.equal(acceptHunk(a, b, 0), b)
      assert.equal(rejectHunk(a, b, 0), a)
    }
  }
})

test('a single decision across a long table keeps individual cells editable', () => {
  const rows = Array.from({ length: 650 }, (_, i) => 'Row' + i + ' & ' + i + ' \\\\')
  const base = ['\\setlength{\\tabcolsep}{6pt}', '\\begin{tabular}{lr}', ...rows, '\\end{tabular}'].join('\n')
  const next = base.replace('6pt', '4pt').replace('Row649', 'Finish')
  const list = hunks(base, next)
  assert.equal(list.length, 1)
  const cell = base.indexOf('Row326')
  const [start, end] = rangeThrough(base, next, list, cell, cell + 6)
  assert.equal(next.slice(start, end), 'Row326')
})

test('table boundaries separate even adjacent changes and whole table additions', () => {
  const base = 'Before\n' + table + '\nAfter'
  const changed = edited.replaceAll('table*', 'table')
  const next = 'Opening\n' + changed + '\nClosing'
  assert.equal(acceptHunk(base, next, 1), 'Before\n' + changed + '\nAfter')
  const pair = 'Before\n' + table + '\n' + changed + '\nAfter'
  assert.equal(hunks('Before\nAfter', pair).length, 2)
  assert.equal(acceptHunk('Before\nAfter', pair, 0), base)
  assert.equal(rejectHunk(pair, 'Before\nAfter', 0), base)
  for (const [a, b] of [['', table], ['A\nB', 'A\n\n' + table + '\n\nB']]) {
    assert.equal(hunks(a, b).length, 1)
    assert.equal(hunks(b, a).length, 1)
    assert.equal(acceptHunk(a, b, 0), b)
    assert.equal(rejectHunk(a, b, 0), a)
  }
})

test('adding a similar table next to a revised one cannot pair up their identical rows', () => {
  const extra = table.replace('tab:wind', 'tab:gust').replace('Noon', 'Sunset')
  const next = extra + '\n' + edited
  assert.equal(hunks(table, next).length, 2)
  assert.equal(acceptHunk(table, next, 0), extra + '\n' + table)
  assert.equal(acceptHunk(table, next, 1), edited)
  assert.equal(rejectHunk(next, table, 0), extra + '\n' + table)
})

test('comments, examples and unfinished environments cannot group unrelated paragraphs', () => {
  for (const [start, end] of [
    ['% \\begin{table}', '% \\end{table}'],
    ['\\begin{verbatim}\n\\begin{table}', '\\end{table}\n\\end{verbatim}'],
    ['\\begin{table}', '\\end{figure}'],
  ]) {
    const base = [start, 'One', '', 'Two', end].join('\n')
    assert.equal(hunks(base, base.replace('One', 'First').replace('Two', 'Second')).length, 2)
  }
})

test('unchanged rows inside a table decision do not supersede other suggestions', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = await client(app.base).register('wind-edits@example.test')
  const project = app.projects.create(user, { name: 'Wind edits', files: [{ path: 'main.tex', type: 'text', text: table }] })
  const fileId = app.projects.readText(project, 'main.tex').id
  const propose = proposed => app.proposals.create(project, user, { fileId, proposed })
  const first = propose(edited)
  const another = propose(table.replace('Dawn', 'Morning'))
  assert.equal(another.replaces, undefined)
  const placed = placeProposals([another, first], table, 'main.tex')
  assert.equal(placed.some(item => item.hidden), false)
  assert.deepEqual([...new Set(placed.filter(item => item.proposal === first).map(item => item.key))], [first.id + ':0'])
  propose(table.replace('Speed', 'Velocity'))
  const remaining = app.proposals.get(project, first.id)
  assert.equal(remaining.status, 'open')
  assert.equal(remaining.proposed, edited.replace('Knots', 'Speed'))
  assert.equal(remaining.hunks.length, 1)
})

test('a conflict in one cell leaves the entire table pending and a concurrent edit elsewhere survives', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const author = client(app.base)
  await author.register('wind-review@example.test')
  const { data: { id } } = await author.post('/api/projects', { name: 'Wind log', template: 'blank' })
  const root = '/api/projects/' + id
  const write = content => author.post(root + '/files', { path: 'wind.tex', content })
  const { data: { id: fileId } } = await write(table)
  const read = async () => (await author.get(root + '/files/' + fileId + '/raw')).data.toString()
  const { data: proposal } = await author.post(root + '/proposals', { fileId, proposed: edited })
  const accept = async () => (await author.post(root + '/proposals/' + proposal.id + '/accept', { hunk: 0 })).data
  const conflict = table.replace('Noon & 15', 'Noon & 22')
  await write(conflict)
  const blocked = await accept()
  assert.deepEqual(blocked.outcomes, [{ hunk: 0, ok: false, reason: 'overlap' }])
  assert.equal(blocked.proposal.status, 'open')
  assert.equal(await read(), conflict)
  await write(table.replace('Dawn', 'Morning'))
  const accepted = await accept()
  assert.equal(accepted.proposal.status, 'done')
  assert.equal(await read(), edited.replace('Dawn', 'Morning'))
})
