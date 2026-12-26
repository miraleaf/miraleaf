import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { boot, client } from './helpers.mjs'
import { MAX_ENTRIES, createBibAudit, auditFindings } from '../lib/bibaudit.mjs'
import { bibSpans, citedKeys } from '../lib/bibfile.mjs'
import { FILE_LIMIT, PAGES_LIMIT, PROJECT_LIMIT, citationsIn, sentenceKey } from '../lib/citecheck.mjs'
import { paperIdentity } from '../lib/openreview.mjs'
import { fromText, normalizeArxiv, normalizePmid, quoteMatch } from '../shared/capture.js'
import { labelMap, proseNumbers, references } from '../shared/latex.js'
import { parseCitations, parseCitationsPaced } from '../shared/ris.js'
import { applyLocalEdit, diffLines, diffStats, tokenChecks } from '../shared/paper-collab.js'
import { changedSentences, headingBefore, joinLines, parseReviews, plainTex, responseTex } from '../shared/revision.js'
import * as Y from 'yjs'
import { mergedUpdate } from '../lib/collab.mjs'
import { MAX_COLUMNS, MAX_LINE, parseRunLog } from '../shared/runlog.js'
import { MAX_NESTING, floatCaption, parseBib, parseDocument, parsePreamble, parseTabular, theoremStyles } from '../shared/texdoc.js'
import { flowDocument } from '../shared/flowdoc.js'
import { analyzeProject, countText, summarize } from '../shared/wordcount.js'

/**
 * The server is one process and one thread: a scan that grows with the square
 * of a text a member controls stalls everyone. Each of these read a hostile
 * text for many seconds (the time before is noted at each case, as measured on
 * the development machine); here they must finish well inside a second and a
 * half, and ordinary input must read as it always did. All data is made up.
 */

const QUICK = 1500
/** What `action` returns, and that it took less than QUICK ms. */
function quick(label, action) {
  const started = performance.now()
  const result = action()
  const taken = performance.now() - started
  assert.ok(taken < QUICK, `${label}: ${Math.round(taken)} ms`)
  return result
}
async function quickly(label, action) {
  const started = performance.now()
  const result = await action()
  const taken = performance.now() - started
  assert.ok(taken < QUICK, `${label}: ${Math.round(taken)} ms`)
  return result
}

const PAPER = `\\section{Method}
Tidal mills were common on this coast~\\cite{marlow1987,quill1991}. As shown by \\citet[p.~12]{quill1991}, e.g. in Fig. 2, output rose by 3.5 percent \\citep[see][]{ashdown2003}.
% a comment with \\cite{hidden} in it

\\begin{itemize}
\\item The first wheel~\\cite{marlow1987} was wooden.
\\item Later ones were iron \\parencite*{ ashdown2003 , fenn2010 }
\\end{itemize}
\\caption{Yearly output \\cite{fenn2010}}
潮汐磨坊很常见\\cite{marlow1987}。后来改用铁轮\\cite{fenn2010}。
`

test('citations: an ordinary text reads as before', () => {
  // Recorded from the scanner as it was before it was made linear.
  assert.deepEqual(citationsIn(PAPER).map(found => [found.at, found.line, found.keys.join('+'), found.start, found.end, found.sentence, found.hash]), [
    [55, 2, 'marlow1987+quill1991', 16, 83, 'Tidal mills were common on this coast~\\cite{marlow1987,quill1991}.', '468ae76f005e8c4c7187aa1f'],
    [96, 2, 'quill1991', 83, 124, 'As shown by \\citet[p.~12]{quill1991}, e.', 'd8bf24a81ffd702973a8216c'],
    [165, 2, 'ashdown2003', 83, 192, 'As shown by \\citet[p.~12]{quill1991}, e.g. in Fig. 2, output rose by 3.5 percent \\citep[see][]{ashdown2003}.', '2fa82dca58ac7b734bb6b440'],
    [269, 6, 'marlow1987', 252, 298, 'The first wheel~\\cite{marlow1987} was wooden.', 'cf7e190f7cc7068f00d14714'],
    [326, 7, 'ashdown2003+fenn2010', 304, 364, 'Later ones were iron \\parencite*{ ashdown2003 , fenn2010 }', 'bfafb37a901c9fead3663126'],
    [401, 9, 'fenn2010', 377, 443, '\\caption{Yearly output \\cite{fenn2010}} 潮汐磨坊很常见\\cite{marlow1987}。', '1e3ba784f7bf548c7d77ca09'],
    [425, 10, 'marlow1987', 377, 443, '\\caption{Yearly output \\cite{fenn2010}} 潮汐磨坊很常见\\cite{marlow1987}。', '1e3ba784f7bf548c7d77ca09'],
    [449, 10, 'fenn2010', 377, 465, '\\caption{Yearly output \\cite{fenn2010}} 潮汐磨坊很常见\\cite{marlow1987}。后来改用铁轮\\cite{fenn2010}。', '74ed52feb2389cafdb7aa12c'],
  ])
  assert.equal(sentenceKey('Tidal mills were common~\\cite{a}.'), '4bf5f168d1145ec855d5791d')
  assert.equal(sentenceKey('Tidal mills   were common \\citep[see][p.~3]{a,b}.'), '4bf5f168d1145ec855d5791d', 'citations and spacing are left out of a sentence\'s key')
  // Only one work's citations, as filing a verdict asks for them.
  assert.deepEqual(citationsIn(PAPER, { key: 'fenn2010' }).map(found => found.line), [7, 9, 10])
  assert.equal(citationsIn(PAPER).more, undefined)
  // An \begin or \end without its {name} before a citation threw (a null match read as a list).
  assert.deepEqual(citationsIn('Intro. \\begin x \\cite{a}.').map(found => found.sentence), ['x \\cite{a}.'])
})

test('citations: hostile texts are read in one pass', () => {
  // 96 KB of citations in a text with no end of a sentence: 28 s (each citation read the text back to its start, and the lines before it again).
  const endless = quick('no sentence end', () => citationsIn('x \\cite{a} y'.repeat(8000)))
  assert.equal(endless.length, FILE_LIMIT)
  assert.equal(endless.more, true, 'the list says that the text has more citations than it holds')
  assert.equal(endless.at(-1).line, 1)
  // A sentence without an end is cut near its citation, not at the ends of the file: 450 characters either way
  // (what is shown of a sentence is 900), unless the start of the text is within 1,500.
  const command = '\\cite{a}'.length
  assert.ok(endless.every(found => found.end - found.start <= 1500 + command + 450 && found.start <= found.at && found.end >= found.at + command))
  assert.deepEqual([endless[1000].at - endless[1000].start, endless[1000].end - endless[1000].at], [450, command + 450])
  assert.equal(endless[0].start, 0)
  assert.equal(quick('no sentence end, all of them', () => citationsIn('x \\cite{a} y'.repeat(8000), { limit: Infinity })).length, 8000)
  // A megabyte of brackets and braces that never close: 2.3 s at 96 KB, by the square of the length.
  assert.equal(quick('unclosed [', () => citationsIn('\\cite['.repeat(170_000))).length, 0)
  assert.equal(quick('unclosed {', () => citationsIn('\\cite{'.repeat(170_000))).length, 0)
  // Many commands whose arguments run on to the same far bracket, and then lead nowhere.
  assert.equal(quick('shared ]', () => citationsIn(`${'\\cite['.repeat(50_000)}]${'[]'.repeat(200_000)}x`)).length, 0)
  assert.equal(quick('shared ] and spaces', () => citationsIn(`${'\\cite['.repeat(50_000)}]${' '.repeat(500_000)}x`)).length, 0)
  assert.equal(quick('[ … ]{ then unclosed {', () => citationsIn(`${'\\cite['.repeat(80_000)}]{${'\\cite{'.repeat(80_000)}`)).length, 0)
  // One line of a megabyte: line numbers are counted once, not per citation.
  const oneLine = quick('one long line', () => citationsIn(`${'a'.repeat(91)}\\cite{k} `.repeat(10_000), { limit: Infinity }))
  assert.deepEqual([oneLine.length, oneLine.at(-1).line], [10_000, 1])
  const lines = quick('many lines', () => citationsIn('Tide tables were kept~\\cite{k}.\n'.repeat(30_000), { limit: Infinity }))
  assert.deepEqual([lines.length, lines[0].line, lines.at(-1).line, lines.at(-1).sentence], [30_000, 1, 30_000, 'Tide tables were kept~\\cite{k}.'])
  // The key of a sentence takes citations out with the same scanner.
  assert.equal(quick('sentence key', () => sentenceKey('\\cite['.repeat(170_000))).length, 24)
  // Braces, backslashes and blank lines around the citations: each character is looked at a bounded number of times.
  for (const filler of ['}', '{}', '\\sub', '\n', '. ', '\\begin{', '\\item', '%\n']) quick(`filler ${JSON.stringify(filler)}`, () => citationsIn(`${filler.repeat(300)}\\cite{a}`.repeat(600), { limit: Infinity }))
})

const fakeServices = files => ({
  sql: { rows: new Map(), get(query, projectId, key) { const value = this.rows.get(`${projectId}|${key}`); return value === undefined ? undefined : { value } }, run(query, projectId, key, value) { this.rows.set(`${projectId}|${key}`, value) } },
  docs: { text: id => files[id] },
  projects: { listFiles: () => Object.keys(files).map(path => ({ id: path, path, type: 'text' })) },
  library: null,
})

const BIB = `% a made-up bibliography
@string{jtm = "Journal of Tidal Machines"}
@STRING{ proc = {Proceedings of the } }
@string{mill = proc # "Mill Symposium"}
@string{press = {Estuary {P}ress}}

@article{marlow1987,
  title = {Wheels of the {S}evern},
  author = {Marlow, Edith and Quill, Tobias},
  journal = jtm,
  year = 1987, month = mar,
  doi = {10.5555/tide.1987.001}
}

@inproceedings{quill1991,
  title = "Iron for Wood",
  author = "Tobias Quill and others",
  booktitle=mill,
  publisher = press # ", Saltmarsh",
  year = {1991}
}
% @article{commented, title={Out}}
@misc{fenn2010, title={Yearly Output, Revisited}, author={Fenn, Ida}, eprint={9903.01234}, archivePrefix={arXiv}, year={2010}}
`

test('bibliography audit: an ordinary file reads as before, a long one in one pass', async () => {
  const services = fakeServices({ 'refs.bib': BIB, 'notes.txt': '@article{not, title = {A bib}}' })
  // What each entry was looked up as: the @string names resolved, lines as in the file.
  const asked = []
  const library = { resolve: async ids => { asked.push(ids); throw Object.assign(new Error('not there'), { status: 404 }) }, search: async title => { asked.push(title); return [] }, lookupPublished: async item => { asked.push([item.venue, item.publisher, item.authors]); return { found: false } } }
  const audit = createBibAudit({ ...services, library })
  const report = audit.report('p')
  assert.deepEqual(report.entries.map(entry => [entry.key, entry.line, entry.status, entry.title]), [
    ['marlow1987', 7, 'unchecked', 'Wheels of the Severn'], ['quill1991', 15, 'unchecked', 'Iron for Wood'], ['fenn2010', 23, 'unchecked', 'Yearly Output, Revisited'],
  ])
  assert.equal(report.more, undefined)
  const done = await audit.run({ id: 'u', name: 'U' }, 'p', { keys: ['quill1991'] })
  assert.deepEqual(asked, ['Iron for Wood', ['Proceedings of the Mill Symposium', 'Estuary Press, Saltmarsh', ['Tobias Quill']]], 'an entry is read with the @string definitions it names')
  assert.equal(done.entries.find(entry => entry.key === 'quill1991').status, 'not-found')
  await audit.run({ id: 'u', name: 'U' }, 'p', { keys: ['marlow1987'] })
  assert.deepEqual(asked[2], { doi: '10.5555/tide.1987.001' })
  assert.equal(audit.report('p').entries.find(entry => entry.key === 'quill1991').status, 'not-found', 'results are kept between runs')

  // 35,000 entries in 390 KB: 17 to 39 s (the lines before each entry were split again for every entry).
  const many = fakeServices({ 'refs.bib': Array.from({ length: 35_000 }, (_, index) => `@misc{k${index},}`).join('\n') })
  const long = quick('35,000 entries', () => createBibAudit(many).report('p'))
  assert.equal(long.entries.length, MAX_ENTRIES)
  assert.equal(long.more, 35_000 - MAX_ENTRIES, 'the report says how many entries it left out')
  assert.deepEqual([long.entries[0].line, long.entries.at(-1).line, long.entries.at(-1).key], [1, MAX_ENTRIES, `k${MAX_ENTRIES - 1}`])
  many.sql.run('', 'p', 'bibaudit', JSON.stringify({ results: {}, confirmed: {} }))
  assert.ok(quick('findings of 35,000 entries', () => auditFindings(many, 'p')).some(finding => finding.id === 'bibaudit.more'))

  // Every entry was read after every @string of its file: 5,000 of each took 18 s, 2,500 of each 4 s. An entry is read with those it names.
  const strings = Array.from({ length: 2500 }, (_, index) => `@string{s${index} = "A Made-up Journal, Series ${index}"}`).join('\n')
  const users = Array.from({ length: 2500 }, (_, index) => `@article{u${index}, title = {Made-up Title ${index}}, journal = s${index}, year = 2020}`).join('\n')
  const named = []
  const reader = createBibAudit({ ...fakeServices({ 'refs.bib': `${strings}\n${users}` }), library: { resolve: async () => null, search: async () => [], lookupPublished: async item => { named.push(item.venue); return { found: false } } } })
  assert.equal(quick('2,500 strings and 2,500 entries', () => reader.report('p')).entries.length, 2500)
  await reader.run({ id: 'u', name: 'U' }, 'p', { keys: ['u2499'] })
  assert.deepEqual(named, ['A Made-up Journal, Series 2499'])
  // Definitions that name one another in a long chain, and thousands of one name: read within a budget, not per entry.
  const chain = Array.from({ length: 5000 }, (_, index) => `@string{c${index} = ${index ? `c${index - 1}` : '"x"'}}`).join('\n')
  quick('a chain of strings', () => createBibAudit(fakeServices({ 'refs.bib': `${chain}\n${Array.from({ length: 2000 }, (_, index) => `@article{u${index}, title = {T ${index}}, journal = c4999}`).join('\n')}` })).report('p'))
  quick('one name defined 20,000 times', () => createBibAudit(fakeServices({ 'refs.bib': `${'@string{a = "x"}\n'.repeat(20_000)}${Array.from({ length: 2000 }, (_, index) => `@article{u${index}, title = {T ${index}}, journal = a}`).join('\n')}` })).report('p'))
})

test('run logs: ordinary logs read as before, hostile ones are refused at once', () => {
  // Recorded from the reader as it was.
  const tsv = 'commit\tval_loss\tmemory_gb\tstatus\tdescription\n1a2b3c4\t0.412\t11.5\tkeep\tbaseline\n2b3c4d5\t0.398\t11.6\tkeep\twider layers\n3c4d5e6\t0.455\t11.5\tdiscard\tno warm-up\n'
  assert.deepEqual(parseRunLog(tsv, 'results.tsv', { maxRuns: 2000 }), [
    { runId: 'results#1', summary: 'baseline', status: 'keep', metrics: { val_loss: 0.412, memory_gb: 11.5 }, config: {}, commit: { commit: '1a2b3c4' } },
    { runId: 'results#2', summary: 'wider layers', status: 'keep', metrics: { val_loss: 0.398, memory_gb: 11.6 }, config: {}, commit: { commit: '2b3c4d5' } },
    { runId: 'results#3', summary: 'no warm-up', status: 'discard', metrics: { val_loss: 0.455, memory_gb: 11.5 }, config: { commit: '3c4d5e6' } },
  ])
  // Columns named by numbers come first, as the fields of an object do; quoted fields; an empty one left out.
  const csv = 'run_id,acc,10,2,optimizer,"note, long"\nexp-1,0.71,5,7,adam,"said ""fine"""\nexp-2,0.69,6,8,sgd,\n'
  assert.equal(JSON.stringify(parseRunLog(csv, 'sweep.csv')), '[{"runId":"exp-1","metrics":{"2":7,"10":5,"acc":0.71},"config":{"optimizer":"adam","note_long":"said \\"fine\\""}},{"runId":"exp-2","metrics":{"2":8,"10":6,"acc":0.69},"config":{"optimizer":"sgd"}}]')
  assert.deepEqual(parseRunLog('{"run":"exp-7","metrics":{"acc":0.71},"config":{"lr":0.001}}\n{"id":"exp-8","acc":0.69,"keep":false,"sha":"abcdef1"}\n', 'log.jsonl'), [
    { runId: 'exp-7', metrics: { acc: 0.71 }, config: { lr: 0.001 } }, { runId: 'exp-8', status: 'discard', metrics: { acc: 0.69 }, config: { commit: 'abcdef1' } },
  ])

  // One line of two million commas: 5 to 27 s (a row of two million fields).
  assert.throws(() => quick('a line of commas', () => parseRunLog(`a\n${','.repeat(1_999_000)}`, 'r.csv')), new RegExp(`line 2 is longer than ${MAX_LINE} characters`))
  assert.throws(() => quick('too many columns', () => parseRunLog(`${','.repeat(MAX_COLUMNS)}\n1\n`, 'r.csv')), new RegExp(`line 1 has more than ${MAX_COLUMNS} columns`))
  assert.throws(() => quick('a long row', () => parseRunLog(`a,b\n${','.repeat(MAX_COLUMNS)}\n`, 'r.csv')), /line 2 has more than/)
  assert.throws(() => quick('a wide JSON line', () => parseRunLog(`{${Array.from({ length: MAX_COLUMNS + 1 }, (_, index) => `"k${index}":1`).join(',')}}`, 'r.jsonl')), /line 1 has more than/)
  assert.throws(() => quick('wide settings', () => parseRunLog(`{"run":"a","config":{${Array.from({ length: MAX_COLUMNS + 1 }, (_, index) => `"k${index}":1`).join(',')}}}`, 'r.jsonl')), /line 1 has more than/)
  // More rows than the caller takes are refused before they are read (a million rows took 3 s to turn into runs).
  assert.throws(() => quick('a million rows', () => parseRunLog(`a\n${'1\n'.repeat(1_000_000)}`, 'r.csv', { maxRuns: 2000 })), /more than 2000 runs: send it in parts/)
  // The widest log there is, a megabyte of it: 1,000 rows of MAX_COLUMNS columns (1.3 s for 2,000 before; a wide object was made per row, three times).
  const wide = `${Array.from({ length: MAX_COLUMNS }, (_, index) => `c${index}`).join(',')}\n${`${Array.from({ length: MAX_COLUMNS }, () => '1').join(',')}\n`.repeat(1000)}`
  const runs = quick('the widest log', () => parseRunLog(wide, 'r.csv', { maxRuns: 2000 }))
  assert.deepEqual([runs.length, Object.keys(runs[0].metrics).length, runs.at(-1).runId], [1000, 120, 'r#1000'])
})

test('quotes: ordinary quotes are found as before, hostile ones in one pass', () => {
  const page = `The mill at Saltmarsh ran two wheels from 1791. Each wheel drove four pairs of stones through oak gear-
ing, and the miller kept a daily log of the tide and of the flour ground. In dry summers the pond was
filled twice a day; in winter the sluice was left open at night so that ice would not lift the gates.`
  assert.equal(quoteMatch(page, 'Each wheel drove four pairs of stones through oak gearing'), 'exact', 'hyphenation and line breaks do not matter')
  assert.equal(quoteMatch(page, 'The miller kept a daily log of the tide and the flour ground'), 'close', 'a dropped word')
  assert.equal(quoteMatch(page, 'In dry summers the large pond was filled twice a day; in winter the sluice was left open'), 'close', 'an added word')
  assert.equal(quoteMatch(page, 'Each wheel drove nine pairs of stones through iron shafts made in the town foundry'), null, 'a changed fact')
  assert.equal(quoteMatch(page, 'the miller kept a daily log so that ice would not lift the wheels from 1791'), null, 'pieces of two passages')
  assert.equal(quoteMatch(page, 'the tide'), null, 'too short to be a quote')

  // A quote that is not there, on 880 KB of pages: 20 to 34 s (each word triple was looked for from each passage to the end of the text).
  const pages = 'the quick brown fox jumps over the lazy dog '.repeat(20_000)
  const absent = 'the quick brown fox jumps over the lazy cat '.repeat(14).slice(0, 600)
  assert.equal(quick('a quote that is not there', () => quoteMatch(pages, absent)), null)
  assert.equal(quick('the same pages again', () => quoteMatch(pages, absent.replace(/cat/g, 'cow'))), null)
  assert.equal(quick('a quote that is there', () => quoteMatch(`${pages} ${page}`, 'the sluice was left open at night so that ice would not lift the gates')), 'exact')
  assert.equal(quick('a quote that is nearly there', () => quoteMatch(`${pages} ${page}`, 'The miller kept a daily log of the tide and the flour ground')), 'close')
  // The exact search too: a built-in substring search goes by the product of both lengths on texts like this one.
  assert.equal(quick('one letter, a break in the middle', () => quoteMatch('a'.repeat(5_000_000), `${'a'.repeat(300)}b${'a'.repeat(299)}`)), null)
  // One triple of the quote everywhere, the others nowhere; and every triple often, each in its own far place.
  const rest = Array.from({ length: 98 }, (_, index) => `w${index.toString(36)}`).join(' ')
  assert.equal(quick('one triple everywhere', () => quoteMatch('aaa bbb ccc '.repeat(80_000), `aaa bbb ccc ${rest}`.slice(0, 600))), null)
  const letters = Array.from({ length: 300 }, (_, index) => 'abcdefghijklmnopqrstuvwxyz'[(index * 7 + (index >> 3)) % 26])
  const triples = [...new Set(letters.slice(0, -2).map((letter, index) => letters.slice(index, index + 3).join('')))]
  const scattered = triples.map(triple => `${triple[0].repeat(450)} ${triple} ${triple[0].repeat(450)} `.repeat(20)).join('')
  assert.equal(quick('every triple, scattered', () => quoteMatch(scattered, letters.join(' '))), null)
})

test('over HTTP: a hostile file, log or page text does not hold the server', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const mallory = client(app.base)
  await mallory.register('mallory@example.com', 'Mallory')
  const { data: { id: projectId } } = await mallory.post('/api/projects', { name: 'Tides', template: 'blank' })
  const put = (path, content) => mallory.post(`/api/projects/${projectId}/files`, { path, content })
  const tool = (name, body = {}) => mallory.post(`/api/sdk/projects/${projectId}/tools/${name}`, body)

  await t.test('citation_contexts and the Submit report on a file of citations with no sentence end', async () => {
    assert.equal((await put('paper.tex', PAPER)).status, 201)
    assert.equal((await put('refs.bib', BIB)).status, 201)
    const { data: ordinary } = await tool('citation_contexts', {})
    assert.equal(ordinary.total, 8)
    assert.equal(ordinary.incomplete, undefined)
    assert.deepEqual(ordinary.citations[0], { path: 'paper.tex', line: 2, sentence: 'Tidal mills were common on this coast~\\cite{marlow1987,quill1991}.', works: [
      { key: 'marlow1987', title: 'Wheels of the Severn', authors: ['Edith Marlow', 'Tobias Quill'], year: '1987', inBibliography: true },
      { key: 'quill1991', title: 'Iron for Wood', authors: ['Tobias Quill'], year: '1991', inBibliography: true },
    ] })
    // 48 KB took 6 to 17 s; three such files, read first (files go by name), are past what one call reads of a project.
    for (const name of ['a.tex', 'b.tex', 'c.tex']) assert.equal((await put(name, 'x \\cite{marlow1987} y'.repeat(4000))).status, 201)
    const { status, data } = await quickly('citation_contexts', () => tool('citation_contexts', { limit: 1 }))
    assert.equal(status, 200)
    assert.equal(data.total, PROJECT_LIMIT)
    assert.match(data.incomplete, /Not read to the end: a\.tex, b\.tex, c\.tex, main\.tex, paper\.tex\./, 'the files cut short and those not reached')
    const one = await quickly('citation_contexts of one file', () => tool('citation_contexts', { path: 'c.tex', limit: 1 }))
    assert.equal(one.data.total, FILE_LIMIT)
    assert.match(one.data.incomplete, /Not read to the end: c\.tex\./)
    assert.equal((await quickly('Submit report', () => mallory.get(`/api/projects/${projectId}/submission`))).status, 200)
  })

  await t.test('citation_record: the pages a quote is checked against', async () => {
    const page = 'Marlow and Quill counted forty-one tidal mills on the estuary in 1790 and nine in 1890, most of them lost to silt.'
    const record = { path: 'paper.tex', key: 'marlow1987', line: 6, verdict: 'supported', quote: 'forty-one tidal mills on the estuary in 1790 and nine in 1890', page: 3 }
    const found = await tool('citation_record', { ...record, pages: ['An earlier page.', page] })
    assert.deepEqual([found.status, found.data.quoteFound, found.data.line], [200, 'exact', 6])
    // A quote that is not on 60 pages of 15,000 characters (900 KB): the search took half a minute.
    const filler = 'the quick brown fox jumps over the lazy dog '.repeat(340)
    const absent = await quickly('citation_record', () => tool('citation_record', { ...record, quote: 'the quick brown fox jumps over the lazy cat '.repeat(13), pages: Array.from({ length: 60 }, () => filler) }))
    assert.deepEqual([absent.status, absent.data.quoteFound], [200, 'not-found'])
    // More text than a work's pages: refused, and nothing filed.
    const over = await quickly('pages over the limit', () => tool('citation_record', { ...record, verdict: 'partial', pages: Array.from({ length: 10 }, () => 'y'.repeat(PAGES_LIMIT / 10 + 1)) }))
    assert.equal(over.status, 400)
    assert.match(over.data.error, /pages: \d+ characters, more than/)
    assert.equal((await tool('citation_contexts', { key: 'marlow1987', path: 'paper.tex' })).data.citations.find(citation => citation.line === 6).works[0].verdict.verdict, 'supported')
  })

  await t.test('the bibliography audit of a file of 20,000 entries', async () => {
    assert.equal((await put('long.bib', Array.from({ length: 20_000 }, (_, index) => `@misc{k${index},}`).join('\n'))).status, 201)
    const { status, data } = await quickly('GET bibliography/audit', () => mallory.get(`/api/projects/${projectId}/bibliography/audit`))
    assert.equal(status, 200)
    assert.deepEqual([data.entries.length, data.more], [MAX_ENTRIES, 20_003 - MAX_ENTRIES])
  })

  await t.test('runs logged by the thousand', async () => {
    const graph = async () => (await mallory.get(`/api/projects/${projectId}/ontology`)).data
    // 2,000 runs took 6 to 17 s and the next 2,000 on the same project 18 to 102 s: the graph was read again for every run.
    const rows = prefix => Array.from({ length: 2000 }, (_, index) => `${prefix}${index}\t0.${index}\tkeep\ttrial ${index}`).join('\n')
    for (const prefix of ['r', 's']) {
      const logged = await quickly(`ontology_log_run ${prefix}`, () => tool('ontology_log_run', { log: { text: `run\tacc\tstatus\tdescription\n${rows(prefix)}`, name: 'results.tsv' } }))
      assert.deepEqual([logged.status, logged.data.logged], [200, 2000])
    }
    const list = Array.from({ length: 2000 }, (_, index) => ({ runId: `t${index}`, metrics: { acc: index / 2000 }, status: 'keep' }))
    assert.equal((await quickly('POST ontology/runs', () => mallory.post(`/api/projects/${projectId}/ontology/runs`, { runs: list }))).data.runs.length, 2000)
    // Logged again: the same nodes, with the new numbers.
    const again = await quickly('the same runs again', () => mallory.post(`/api/projects/${projectId}/ontology/runs`, { runs: list.map(run => ({ ...run, metrics: { acc: 1 } })) }))
    assert.equal(again.status, 201)
    let nodes = (await graph()).nodes
    assert.equal(nodes.filter(node => node.kind === 'run').length, 6000)
    assert.deepEqual(nodes.find(node => node.runId === 't1999').metrics, { acc: 1 })

    // Results are matched as before: by file or by title, the first such node; a result logged again changes in place.
    const figure = { title: 'Yearly output', file: 'figs/output.pdf' }
    const first = (await mallory.post(`/api/projects/${projectId}/ontology/runs`, { runs: [
      { runId: 'fig-a', commit: { commit: 'ABC1234' }, datasets: [{ title: 'Tide tables', version: '1790' }], artifacts: [figure, { title: 'Table 2' }] },
      { runId: 'fig-b', commit: { commit: 'abc1234' }, datasets: [{ title: 'Tide tables', version: '1790' }], artifacts: [{ title: 'Output, redrawn', file: 'figs/output.pdf' }, { title: 'Yearly output' }] },
      { runId: 'fig-c', artifacts: [{ title: 'Output, redrawn' }] },
    ] })).data.runs
    assert.equal(first[0].commit, first[1].commit, 'one commit, however its hash is written')
    assert.deepEqual(first[0].datasets, first[1].datasets)
    assert.equal(first[1].artifacts[0], first[0].artifacts[0], 'the same file: the same result, under its new title')
    assert.equal(first[1].artifacts[1], first[0].artifacts[0], 'within a run a result is matched as it stood before the run')
    assert.notEqual(first[2].artifacts[0], first[0].artifacts[0], 'that second match left it without the file and under its old title')
    nodes = (await graph()).nodes
    assert.deepEqual(nodes.filter(node => node.kind === 'artifact').map(node => [node.title, node.file ?? null]), [['Yearly output', null], ['Table 2', null], ['Output, redrawn', null]])

    // One run that is refused: none of its batch is kept (the runs ahead of it used to be).
    const before = (await graph()).nodes.length
    const refused = await mallory.post(`/api/projects/${projectId}/ontology/runs`, { runs: [{ runId: 'kept?' }, { runId: '' }] })
    assert.equal(refused.status, 400)
    assert.equal((await graph()).nodes.length, before)
    // More nodes than one call writes.
    const heavy = await quickly('a batch over the node limit', () => mallory.post(`/api/projects/${projectId}/ontology/runs`, { runs: Array.from({ length: 2000 }, (_, index) => ({ runId: `h${index}`, artifacts: Array.from({ length: 6 }, (_, place) => ({ title: `Result ${index}.${place}` })) })) }))
    assert.equal(heavy.status, 400)
    assert.match(heavy.data.error, /send them in parts/)
    assert.equal((await graph()).nodes.length, before)
    // A log of more rows than one call takes, and a line no log has.
    assert.match((await tool('ontology_log_run', { log: { text: `run\tacc\n${'r\t1\n'.repeat(2001)}`, name: 'results.tsv' } })).data.error, /log: more than 2000 runs: send it in parts/)
    assert.match((await quickly('a line of commas', () => tool('ontology_log_run', { log: { text: `a\n${','.repeat(1_900_000)}`, name: 'r.csv' } }))).data.error, /log: line 2 is longer than/)
    assert.match((await tool('ontology_log_run', { log: { text: '# nothing yet\n', name: 'results.tsv' } })).data.error, /log: no runs in it/)
  })
})

/* ------------------------------------------------------------------ */
/* The same class in the code these paths stand on (second pass).      */

const SAMPLE = "\\documentclass[11pt,twocolumn]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage{graphicx,amsmath}\n\\newcommand{\\tide}[1]{\\textsc{#1}}\n\\title[Mills]{Tidal Mills of the Estuary}\n\\bibliographystyle{plainnat}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\nWe count 41 mills~\\cite{marlow1987} and measure $h = 3.5$ m of head.\n\\end{abstract}\n\\section{Method}\\label{sec:method}\nOutput rose by 12\\% in 1791 \\citep[see][p.~4]{quill1991,fenn2010}, as Fig.~\\ref{fig:wheel} shows.\n\\begin{figure}\n\\includegraphics[width=\\linewidth]{figs/wheel.pdf}\n\\caption{The wheel.}\\label{fig:wheel}\n\\end{figure}\n\\begin{equation}\\label{eq:power}\nP = \\rho g h Q\n\\end{equation}\nSee Eq.~\\eqref{eq:power} and \\[ Q = 2.5 \\] here.\\footnote{Measured twice.}\n\\input{appendix}\n\\bibliography{refs}\n\\end{document}\n"
// What the code answered before it was made linear, recorded from it.
const BEFORE = JSON.parse("{\"proseNumbers\": [{\"value\": 1, \"raw\": \"1\", \"percent\": false}, {\"value\": 1, \"raw\": \"1\", \"percent\": false}, {\"value\": 41, \"raw\": \"41\", \"percent\": false}, {\"value\": 12, \"raw\": \"12\", \"percent\": true}, {\"value\": 1791, \"raw\": \"1791\", \"percent\": false}, {\"value\": 2.5, \"raw\": \"2.5\", \"percent\": false}], \"references\": {\"graphics\": [\"figs/wheel.pdf\"], \"inputs\": [\"appendix\"], \"labels\": [\"sec:method\", \"fig:wheel\", \"eq:power\"]}, \"labelMap\": {\"sec:method\": \"§1\", \"fig:wheel\": \"Figure 1\", \"eq:power\": \"Eq. 1\"}, \"tokenChecks\": {\"ok\": false, \"groups\": {\"formulas\": {\"ok\": false, \"missing\": [\"$h = 3.5$\"], \"extra\": [\"$h = 3.6$\"]}, \"numbers\": {\"ok\": false, \"missing\": [\"41\"], \"extra\": [\"42\"]}, \"labels\": {\"ok\": true, \"missing\": [], \"extra\": []}, \"refs\": {\"ok\": false, \"missing\": [\"eq:power\"], \"extra\": [\"eq:energy\"]}, \"cites\": {\"ok\": false, \"missing\": [\"fenn2010\"], \"extra\": []}}}, \"plainTex\": \"Method\\nOutput rose by 12% in 1791 [Quill, 1991; Fenn, 2010], as Fig. 2 shows.\\n\\n\\\\includegraphics[width=\\\\linewidth]{figs/wheel.pdf}\\nThe wheel.\\n\\nP = \\\\rho g h Q\\nSee Eq. (1) and \\\\[ Q = 2.5 \\\\] here. (footnote: Measured twice.)\", \"responseTex\": \"We agree: see Fig.~2 and [Quill, 1991]; $h_0 = 3.5$ is 12\\\\% \\\\& more\\\\_or\\\\_less \\\\{fixed\\\\}.\", \"headingBefore\": [\"\", \"Method\", \"Method\"], \"joinLines\": \"one line and the next 潮汐磨坊  x\", \"changedSentences\": {\"before\": \"Output rose by 12\\\\% in 1791 \\\\citep[see][p.~4]{quill1991,fenn2010}, as Fig.~\\\\ref{fig:wheel} shows.\", \"after\": \"Output rose by 15\\\\% in 1791 \\\\citep[see][p.~4]{quill1991,fenn2010}, as Fig.~\\\\ref{fig:wheel} shows.\"}, \"parseReviews\": {\"letter\": \"Dear authors,\", \"reviewers\": [{\"name\": \"Reviewer 1\", \"points\": [{\"section\": \"\", \"text\": \"The head of water is not justified.\"}, {\"section\": \"\", \"text\": \"Add the 1791 figures.\"}]}, {\"name\": \"Reviewer 2\", \"points\": [{\"section\": \"\", \"text\": \"Fig. 2 is unreadable.\"}]}]}, \"paperIdentity\": {\"title\": \"Tidal Mills of the Estuary\", \"abstract\": \"We count 41 mills and measure h = 3.5 m of head.\"}, \"parsePreamble\": {\"cls\": \"article\", \"options\": [\"11pt\", \"twocolumn\"], \"packages\": [{\"name\": \"inputenc\", \"options\": [\"utf8\"]}, {\"name\": \"graphicx\", \"options\": []}, {\"name\": \"amsmath\", \"options\": []}], \"macros\": {\"tide\": {\"args\": 1, \"body\": \"\\\\textsc{#1}\"}}, \"bibstyle\": \"plainnat\", \"names\": {}}, \"parseDocument\": {\"citations\": [\"marlow1987\", \"quill1991\", \"fenn2010\", \"ashdown2003\"], \"labels\": {\"sec:method\": {\"kind\": \"section\", \"number\": \"1\"}, \"fig:wheel\": {\"number\": \"1\", \"kind\": \"figure\"}, \"eq:power\": {\"number\": \"1\", \"kind\": \"equation\"}}, \"blocks\": [[\"title\", \"main.tex\", 8], [\"abstracthead\", \"main.tex\", 9], [\"para\", \"main.tex\", 10], [\"heading\", \"main.tex\", 12], [\"para\", \"main.tex\", 13], [\"figure\", \"main.tex\", 14], [\"equation\", \"main.tex\", 18], [\"para\", \"main.tex\", 21], [\"equation\", \"main.tex\", 21], [\"para\", \"main.tex\", 21], [\"para\", \"appendix.tex\", 1], [\"bibliography\", \"main.tex\", 23]]}, \"bibSpans\": [[\"article\", \"marlow1987\", 19, 109], [\"book\", \"ashdown2003\", 134, 196], [\"misc\", \"broken\", 197, 249], [\"misc\", \"after\", 251, 280]], \"citedKeys\": [[[\"marlow1987\", 1], [\"quill1991\", 1], [\"fenn2010\", 1]], true]}")
const KNOWN = { labels: { 'fig:wheel': '2', 'eq:power': '1' }, cites: { quill1991: 'Quill, 1991', fenn2010: 'Fenn, 2010' } }
const megabyte = piece => piece.repeat(Math.ceil(1_000_000 / piece.length))

test('.bib entries and cited keys: an ordinary file reads as before, hostile ones in one pass', () => {
  const bib = '@string{jtm = "J"}\n@article{marlow1987,\n  title = {Wheels {of} the Severn},\n  doi = {10.5555/tide.1987.001}\n}\n% @misc{out, title={x}}\n@book(ashdown2003, title = {Sluices (and Gates)}, year = 2003)\n@misc{broken, title = {Unclosed {brace}, year = 2000\n\n@misc{after, title = {After}}\n'
  assert.deepEqual(bibSpans(bib).map(span => [span.type, span.key, span.start, span.end]), BEFORE.bibSpans)
  const cited = citedKeys(`${SAMPLE}\\nocite{*} % \\cite{hidden}\n`)
  assert.deepEqual([[...cited.counts], cited.all], BEFORE.citedKeys)
  // 20,000 entries that each open a brace and never close it: 5.4 s (each was read on to the end of the file); a megabyte is 25 times that.
  assert.equal(quick('unclosed braces', () => bibSpans(Array.from({ length: 100_000 }, (_, index) => `@misc{k${index},{`).join('\n'))).length, 100_000)
  assert.equal(quick('unclosed parentheses', () => bibSpans(Array.from({ length: 100_000 }, (_, index) => `@misc(k${index},`).join('\n'))).length, 100_000)
  assert.equal(quick('one line', () => bibSpans(Array.from({ length: 100_000 }, (_, index) => `@misc{k${index},}`).join(' '))).length, 100_000)
  // \cite[ 16,000 times: 2.4 s.
  assert.equal(quick('cited keys, unclosed [', () => citedKeys(megabyte('\\cite['))).counts.size, 0)
  assert.equal(quick('cited keys, unclosed {', () => citedKeys(megabyte('\\cite{'))).counts.size, 0)
})

test('LaTeX read on the server: ordinary text reads as before', () => {
  assert.deepEqual(proseNumbers(SAMPLE), BEFORE.proseNumbers)
  assert.deepEqual(references(SAMPLE), BEFORE.references)
  assert.deepEqual(labelMap([SAMPLE]), BEFORE.labelMap)
  const draft = SAMPLE.replace('41 mills', '42 mills').replace('\\eqref{eq:power}', '\\eqref{eq:energy}').replace('$h = 3.5$', '$h = 3.6$').replace(',fenn2010', '')
  assert.deepEqual(tokenChecks(SAMPLE, draft), BEFORE.tokenChecks)
  assert.equal(plainTex(SAMPLE.slice(SAMPLE.indexOf('\\section'), SAMPLE.indexOf('\\input')), KNOWN), BEFORE.plainTex)
  assert.equal(responseTex('We agree: see Fig.~\\ref{fig:wheel} and \\citep{quill1991}; $h_0 = 3.5$ is 12% & more_or_less {fixed}.', KNOWN), BEFORE.responseTex)
  assert.deepEqual([0, 12, 30].map(line => headingBefore(SAMPLE, line)), BEFORE.headingBefore)
  assert.equal(joinLines('one line\n  and the next\n\n潮汐\n磨坊  x'), BEFORE.joinLines)
  const lines = SAMPLE.split('\n')
  const changed = lines.map((line, index) => index === 12 ? line.replace('12\\%', '15\\%') : line)
  assert.deepEqual(changedSentences(SAMPLE, changed.join('\n'), { oldStart: 12, oldEnd: 13, newStart: 12, newEnd: 13, removed: [lines[12]], added: [changed[12]] }), BEFORE.changedSentences)
  assert.deepEqual(parseReviews('Dear authors,\n\nReviewer 1\n1. The head of water is not justified.   \n2. Add the 1791 figures.\n\nReviewer 2:\n- Fig. 2 is unreadable.\n\nSincerely,\nThe Editor\n'), BEFORE.parseReviews)
  assert.deepEqual(paperIdentity([SAMPLE]), BEFORE.paperIdentity)
  const preamble = parsePreamble(SAMPLE)
  assert.deepEqual({ cls: preamble.cls, options: preamble.options, packages: preamble.packages, macros: preamble.macros, bibstyle: preamble.bibstyle, names: preamble.names }, BEFORE.parsePreamble)
  const parsed = parseDocument({ 'main.tex': SAMPLE, 'appendix.tex': 'More~\\cite{ashdown2003}.\n' }, 'main.tex')
  assert.deepEqual({ citations: parsed.citations, labels: parsed.labels, blocks: parsed.blocks.map(block => [block.type, block.file, block.line]) }, BEFORE.parseDocument)
})

test('LaTeX read on the server: a megabyte of unclosed commands is read in one pass', () => {
  // Per megabyte, before: 3 to 5 minutes for each of these, by the square of the text (an expression for a whole
  // \cite[…]{…} reads on to the end of the text from every command whose bracket or brace never closes).
  const commands = ['\\cite[', '\\cite{', '\\ref{', '\\label{', '\\includegraphics[', '\\input{', '\\section{', '\\begin{', '\\footnote{', '\\title[']
  for (const piece of commands) {
    const text = megabyte(piece)
    quick(`proseNumbers ${piece}`, () => proseNumbers(text))
    quick(`references ${piece}`, () => references(text))
    quick(`labelMap ${piece}`, () => labelMap([text]))
    quick(`headingBefore ${piece}`, () => headingBefore(text, 3))
    quick(`paperIdentity ${piece}`, () => paperIdentity([text, `\\title{${text.replaceAll('}', ')')}}`]))
    quick(`parsePreamble ${piece}`, () => parsePreamble(text))
  }
  // The checks of a proposal read both texts, formulas included: 15 to 20 minutes per megabyte of \cite[, \ref{, $ or \[ before.
  for (const piece of [...commands, '$', '$$', '\\[', '\\(', '\\begin{equation}', '$ \\( $ ']) quick(`tokenChecks ${piece}`, () => tokenChecks(megabyte(piece), `${megabyte(piece)} more`))
  // A response letter reads what its authors wrote (8,000 characters) and the passages changed (60,000 each): 60,000
  // characters of white space took 24 s (the white space before a footnote was looked for from every space).
  for (const piece of [...commands, '\\[', '\\(', '\\begin{equation}', ' ', '\n', '% x\n', '\\begin{x}[']) {
    const passage = piece.repeat(Math.ceil(60_000 / piece.length))
    quick(`plainTex ${JSON.stringify(piece)}`, () => plainTex(passage))
    quick(`responseTex ${JSON.stringify(piece)}`, () => responseTex(passage))
    quick(`joinLines ${JSON.stringify(piece)}`, () => joinLines(passage))
  }
  // A decision letter of 200,000 characters on one line of spaces: two minutes.
  quick('parseReviews', () => parseReviews(`Reviewer 1\n1. A point.${' '.repeat(200_000)}\n2. Another.\n`))
  // A change is asked about hunk by hunk: 2,000 hunks of a text of 20,000 lines split it 4,000 times.
  const long = Array.from({ length: 20_000 }, (_, index) => `Line ${index} of a long section.`).join('\n')
  quick('headings and sentences of 2,000 hunks', () => { for (let index = 0; index < 2000; index += 1) { const at = index * 10; headingBefore(long, at); changedSentences(long, `${long}\n`, { oldStart: at, oldEnd: at + 1, newStart: at, newEnd: at + 1, removed: ['A line.'], added: ['Another line.'] }) } })
  // The Visual page's parser, where the server runs it (labels for a response letter): its citation and line-number passes.
  quick('parseDocument, unclosed citations', () => parseDocument({ 'main.tex': `\\documentclass{article}\n\\begin{document}\n${'\\cite['.repeat(40_000)}\n\\end{document}\n` }, 'main.tex'))
  const many = quick('parseDocument, 20,000 paragraphs with a key each', () => parseDocument({ 'main.tex': `\\documentclass{article}\n\\begin{document}\n${Array.from({ length: 20_000 }, (_, index) => `Mills~\\cite{k${index}}.\n\n`).join('')}\\end{document}\n` }, 'main.tex'))
  assert.deepEqual([many.citations.length, many.blocks.at(-1).line], [20_000, 40_001])
})

test('over HTTP, second pass: the bibliography overview, the pages of an extraction, anchors', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const ada = client(app.base)
  const user = await ada.register('ada@example.com', 'Ada')
  const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Tides', template: 'blank' })
  const put = (path, content) => ada.post(`/api/projects/${projectId}/files`, { path, content })

  await t.test('GET bibliography', async () => {
    await put('paper.tex', PAPER)
    await put('refs.bib', BIB)
    const { data: ordinary } = await ada.get(`/api/projects/${projectId}/bibliography`)
    // Recorded from the overview as it was: lines, @string names resolved, how often each key is cited, the keys no file defines.
    assert.deepEqual(ordinary.entries.map(entry => [entry.key, entry.file, entry.line, entry.type, entry.title, entry.venue, entry.cited, entry.year, entry.doi, entry.arxiv]), [
      ['marlow1987', 'refs.bib', 7, 'article', 'Wheels of the Severn', 'Journal of Tidal Machines', 3, '1987', '10.5555/tide.1987.001', null],
      ['quill1991', 'refs.bib', 15, 'inproceedings', 'Iron for Wood', 'Proceedings of the Mill Symposium', 2, '1991', null, null],
      ['fenn2010', 'refs.bib', 23, 'misc', 'Yearly Output, Revisited', '', 3, '2010', null, '9903.01234'],
    ])
    assert.deepEqual([ordinary.undefined, ordinary.more], [[{ key: 'ashdown2003', count: 2 }], undefined])
    // 20,000 entries: 6 s (the lines before each entry split again, every entry read after every @string).
    await put('long.bib', Array.from({ length: 20_000 }, (_, index) => `@misc{k${index},}`).join('\n'))
    const long = await quickly('GET bibliography, 20,000 entries', () => ada.get(`/api/projects/${projectId}/bibliography`))
    assert.deepEqual([long.data.entries.length, long.data.more, long.data.entries.at(-1).line], [MAX_ENTRIES, 20_003 - MAX_ENTRIES, MAX_ENTRIES])
    assert.equal((await ada.get(`/api/projects/${projectId}/bibliography/audit`)).data.more, 20_003 - MAX_ENTRIES)
    // Entries that never close their brace, and a file of \cite[: 1.5 s and 2.8 s at a tenth of this size.
    await put('long.bib', Array.from({ length: 80_000 }, (_, index) => `@misc{k${index},{`).join('\n'))
    await put('open.tex', '\\cite['.repeat(160_000))
    assert.equal((await quickly('GET bibliography, unclosed entries and citations', () => ada.get(`/api/projects/${projectId}/bibliography`))).data.entries.length, MAX_ENTRIES)
    assert.equal((await quickly('GET bibliography/audit, unclosed entries', () => ada.get(`/api/projects/${projectId}/bibliography/audit`))).status, 200)
    assert.equal((await quickly('citation_contexts, unclosed entries', () => ada.post(`/api/sdk/projects/${projectId}/tools/citation_contexts`, { limit: 1 }))).data.total, 8)
  })

  await t.test('library_apply_extraction: the pages its quotes are checked against', async () => {
    const item = '00000000-0000-4000-8000-000000000000'
    const call = pages => ada.post('/api/sdk/tools/library_apply_extraction', { item_id: item, answers: [], pages })
    // More text than a long work's: refused before the item is even looked for.
    const over = await quickly('pages over the limit', () => call(Array.from({ length: 10 }, () => 'y'.repeat(PAGES_LIMIT / 10 + 1))))
    assert.equal(over.status, 400)
    assert.match(over.data.error, /pages: \d+ characters, more than/)
    assert.equal((await call(Array.from({ length: 10 }, () => 'y'.repeat(PAGES_LIMIT / 10)))).status, 404, 'within the limit the call goes on (to find that there is no such item)')
  })

  await t.test('2,000 claims and 300 comments anchored in one long file', async () => {
    const body = Array.from({ length: 14_000 }, (_, index) => `The mill at site ${index} ground ${index % 97} sacks a day in the dry season.\n`).join('')
    await put('sites.tex', body)
    const fileId = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'sites.tex').id
    // Written through the services: the API takes claims one at a time.
    for (let index = 0, at = 0; index < 2000; index += 1) {
      const start = body.indexOf('The mill', at)
      at = start + 420
      app.sql.putNode(projectId, { kind: 'claim', title: `claim ${index}`, summary: '', selection: { fileId, start, end: start + 40, quote: body.slice(start, start + 40) }, anchor: app.docs.anchor(fileId, start, start + 40) }, user.id)
    }
    for (let index = 0; index < 300; index += 1) await ada.post(`/api/projects/${projectId}/comments`, { fileId, start: index * 700, end: index * 700 + 20, quote: body.slice(index * 700, index * 700 + 20), content: `note ${index}` })
    // 1.2 s, and 4 s after an edit (each anchor was resolved against a new copy of the text, the lines before it split again).
    const lineOf = offset => body.slice(0, offset).split('\n').length
    const claims = async label => (await quickly(label, () => ada.get(`/api/projects/${projectId}/ontology`))).data.nodes.filter(node => node.kind === 'claim')
    let nodes = await claims('GET ontology')
    assert.deepEqual(nodes.map(node => node.location.line), nodes.map(node => lineOf(node.selection.start)))
    assert.ok(nodes.every(node => node.location.current === node.selection.quote && node.location.file === 'sites.tex'))
    const threads = (await quickly('GET comments', () => ada.get(`/api/projects/${projectId}/comments`))).data
    assert.deepEqual(threads.map(thread => [thread.line, thread.current]), threads.map((thread, index) => [lineOf(index * 700), body.slice(index * 700, index * 700 + 20)]))
    // An edit above them all: every line moves by two, at once.
    app.docs.replace(fileId, `Two new lines.\nAt the top.\n${body}`, user.id)
    nodes = await claims('GET ontology after an edit')
    assert.deepEqual(nodes.map(node => node.location.line), nodes.map(node => lineOf(node.selection.start) + 2))
    assert.ok(nodes.every(node => node.location.current === node.selection.quote))
    assert.equal((await ada.get(`/api/projects/${projectId}/comments`)).data.at(-1).line, lineOf(299 * 700) + 2)
  })
})

/* ------------------------------------------------------------------ */
/* The Submit report, the rest of the Visual page's parser, and what    */
/* is typed between two flushes (third pass).                           */

// The word count and the theorem declarations of the paper above, and two counts, as the code gave them before.
const COUNTED = JSON.parse("{\"analysis\": {\"main\": \"main.tex\", \"preamble\": {\"raw\": \"\\\\documentclass[11pt,twocolumn]{article}\\n\\\\usepackage[utf8]{inputenc}\\n\\\\usepackage{graphicx,amsmath}\\n\\\\newcommand{\\\\tide}[1]{\\\\textsc{#1}}\\n\\\\title[Mills]{Tidal Mills of the Estuary}\\n\\\\bibliographystyle{plainnat}\\n\", \"cls\": \"article\", \"options\": [\"11pt\", \"twocolumn\"], \"packages\": [{\"name\": \"inputenc\", \"options\": [\"utf8\"]}, {\"name\": \"graphicx\", \"options\": []}, {\"name\": \"amsmath\", \"options\": []}], \"macros\": {\"tide\": {\"args\": 1, \"body\": \"\\\\textsc{#1}\"}}, \"within\": {}, \"names\": {}, \"bibresources\": [], \"bibstyle\": \"plainnat\", \"citestyle\": null, \"title\": \"Tidal Mills of the Estuary\", \"author\": null, \"date\": null, \"secnumdepth\": null}, \"macros\": {\"tide\": {\"args\": 1, \"body\": \"\\\\textsc{#1}\"}}, \"files\": [\"main.tex\", \"appendix.tex\"], \"region\": \"appendix\", \"targets\": [], \"captures\": [], \"run\": \"\", \"paraStart\": false, \"paraKind\": null, \"statementLevel\": null, \"buckets\": {\"title\": {\"latin\": 5, \"cjk\": 0, \"punct\": 0, \"words\": 5}, \"abstract\": {\"latin\": 9, \"cjk\": 0, \"punct\": 0, \"words\": 9}, \"headings\": {\"latin\": 1, \"cjk\": 0, \"punct\": 0, \"words\": 1}, \"captions\": {\"latin\": 2, \"cjk\": 0, \"punct\": 0, \"words\": 2}, \"footnotes\": {\"latin\": 2, \"cjk\": 0, \"punct\": 0, \"words\": 2}, \"tables\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}, \"discard\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}}, \"segments\": [{\"heading\": null, \"kind\": \"body\", \"counts\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}}, {\"heading\": {\"level\": 2, \"title\": \"Method\", \"starred\": false, \"path\": \"main.tex\", \"line\": 12, \"statements\": [], \"appendix\": false, \"command\": \"section\"}, \"kind\": \"body\", \"counts\": {\"latin\": 22, \"cjk\": 0, \"punct\": 0, \"words\": 22}}, {\"heading\": null, \"kind\": \"appendix\", \"counts\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}}], \"segment\": {\"heading\": null, \"kind\": \"appendix\", \"counts\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}}, \"headings\": [{\"level\": 2, \"title\": \"Method\", \"starred\": false, \"path\": \"main.tex\", \"line\": 12, \"statements\": [], \"appendix\": false, \"command\": \"section\"}], \"leads\": [], \"statements\": [], \"title\": {\"text\": \"Tidal Mills of the Estuary\", \"path\": \"main.tex\", \"line\": 5}, \"authors\": null, \"keywords\": null, \"abstract\": {\"text\": \"We count 41 mills and measure h=3.5 m of head.\", \"math\": 5, \"path\": \"main.tex\", \"line\": 9}, \"abstractHeads\": [], \"floats\": [{\"type\": \"figure\", \"env\": \"figure\", \"wide\": false, \"path\": \"main.tex\", \"line\": 14, \"labels\": [\"fig:wheel\"], \"captions\": [{\"text\": \"The wheel.\", \"words\": 2, \"path\": \"main.tex\", \"line\": 16}], \"graphics\": [0], \"placement\": null}], \"floatStack\": [], \"widths\": [], \"envs\": [], \"graphics\": [{\"file\": \"figs/wheel.pdf\", \"options\": \"width=\\\\linewidth\", \"path\": \"main.tex\", \"line\": 15, \"float\": 0, \"wide\": false, \"container\": null, \"svg\": false}], \"graphicsPath\": [], \"labels\": {\"sec:method\": {\"path\": \"main.tex\", \"line\": 12, \"kind\": \"text\"}, \"fig:wheel\": {\"path\": \"main.tex\", \"line\": 16, \"kind\": \"figure\"}, \"eq:power\": {\"path\": \"main.tex\", \"line\": 18, \"kind\": \"equation\"}}, \"duplicateLabels\": [], \"refs\": [{\"key\": \"fig:wheel\", \"path\": \"main.tex\", \"line\": 13}, {\"key\": \"eq:power\", \"path\": \"main.tex\", \"line\": 21}], \"cites\": [{\"key\": \"marlow1987\", \"path\": \"main.tex\", \"line\": 10}, {\"key\": \"quill1991\", \"path\": \"main.tex\", \"line\": 13}, {\"key\": \"fenn2010\", \"path\": \"main.tex\", \"line\": 13}, {\"key\": \"ashdown2003\", \"path\": \"appendix.tex\", \"line\": 1}], \"citeCommands\": 3, \"nocite\": [], \"nociteAll\": false, \"equations\": 2, \"inlineMath\": 1, \"markers\": [], \"bibFiles\": [\"refs\"], \"bibItems\": [], \"bibliography\": {\"path\": \"main.tex\", \"line\": 23}, \"longtables\": 0, \"depth\": 0, \"mathChars\": 0}, \"summary\": {\"main\": \"main.tex\", \"files\": [\"main.tex\", \"appendix.tex\"], \"title\": {\"text\": \"Tidal Mills of the Estuary\", \"chars\": 26, \"words\": 5, \"path\": \"main.tex\", \"line\": 5}, \"keywords\": null, \"abstract\": {\"latin\": 9, \"cjk\": 0, \"punct\": 0, \"words\": 9, \"chars\": 46, \"path\": \"main.tex\", \"line\": 9}, \"body\": {\"latin\": 22, \"cjk\": 0, \"punct\": 0, \"words\": 22}, \"headings\": {\"latin\": 1, \"cjk\": 0, \"punct\": 0, \"words\": 1}, \"captions\": {\"latin\": 2, \"cjk\": 0, \"punct\": 0, \"words\": 2}, \"footnotes\": {\"latin\": 2, \"cjk\": 0, \"punct\": 0, \"words\": 2}, \"tableCells\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}, \"statements\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}, \"appendix\": {\"latin\": 0, \"cjk\": 0, \"punct\": 0, \"words\": 0}, \"total\": {\"latin\": 33, \"cjk\": 0, \"punct\": 0, \"words\": 33}, \"lead\": null, \"sections\": [{\"title\": \"Method\", \"path\": \"main.tex\", \"line\": 12, \"kind\": \"body\", \"latin\": 22, \"cjk\": 0, \"punct\": 0, \"words\": 22}], \"abstractHeads\": [], \"figures\": 1, \"tables\": 0, \"equations\": 2, \"inlineMath\": 1, \"citations\": 4, \"citeCommands\": 3, \"bibItems\": 0, \"cjk\": false}, \"styles\": {\"conj\": {\"title\": \"Conjecture\", \"counter\": \"conj\", \"within\": null}, \"rem\": {\"title\": \"Remark\", \"counter\": null, \"within\": null}, \"cor\": {\"title\": \"Corollary\", \"counter\": \"conj\", \"within\": \"section\"}, \"a\": {\"title\": \"C\", \"counter\": \"b\", \"within\": \"d\"}, \"bad\": null}, \"counts\": [{\"latin\": 5, \"cjk\": 5, \"punct\": 2, \"words\": 10}, {\"latin\": 2, \"cjk\": 0, \"punct\": 0, \"words\": 2}]}")

test('the Submit report: counts as before, a megabyte of any shape in one pass', () => {
  const texts = { 'main.tex': SAMPLE, 'appendix.tex': 'More~\\cite{ashdown2003} words in the appendix, and a second sentence.\n' }
  const analysis = analyzeProject(texts, 'main.tex')
  assert.deepEqual(JSON.parse(JSON.stringify(analysis)), COUNTED.analysis)
  assert.deepEqual(JSON.parse(JSON.stringify(summarize(analysis))), COUNTED.summary)
  assert.deepEqual([countText('“中文”和 English words — 3,000 of them…'), countText('“ ” ‘quoted’ text')], COUNTED.counts)
  // Per megabyte, before: \[ about 18 minutes, \cite[ 7, \label{ 9, \input{ 4, \section{ 2, \footnote{ 2, \usepackage[ 2 (a group, a bracket
  // or a display that never closes was read for to the end of the text from every place that opened one).
  for (const piece of ['\\[', '\\(', '\\cite[', '\\cite{', '\\label{', '\\ref{', '\\input{', '\\section{', '\\footnote{', '\\usepackage[', '\\includegraphics[', '\\caption{', '\\title{', '\\url{', '\\textbf{', '\\item[', '\\def\\a', '\\verb', '$$\\label{', '\\author{\\thanks{', '\\begin{tabular}{', '$', '{', '[', 'a\n', 'word ']) {
    quick(`analyzeProject ${JSON.stringify(piece)}`, () => analyzeProject({ 'main.tex': `\\documentclass{article}\n\\begin{document}\n${megabyte(piece)}\n\\end{document}\n` }, 'main.tex'))
  }
  // \verb with a delimiter of its own each time: each was looked for to the end of the text.
  quick('analyzeProject, many \\verb delimiters', () => analyzeProject({ 'main.tex': Array.from({ length: 40_000 }, (_, index) => `\\verb${String.fromCharCode(0x4e00 + index % 20_000)}x `).join('') }, 'main.tex'))
  // Quotation marks and spaces: 30,000 characters took twelve seconds (each mark looked along the whole run for a neighbour).
  assert.deepEqual(quick('countText, marks and spaces', () => countText(megabyte('“ '))), { latin: 0, cjk: 0, punct: 0, words: 0 })
  assert.equal(quick('countText, marks beside Chinese', () => countText(`中${megabyte('“ ')}文`)).cjk, 500_002)
})

test('the Visual page\'s parser: declarations, lists, multi-cites and long paragraphs in one pass; the rest within a budget', () => {
  const styles = theoremStyles('\\newtheorem{conj}{Conjecture}\n\\newtheorem*{rem}{Remark}\n\\newtheorem{cor}[conj]{Corollary}[section]\n\\newtheorem {a} [b] {C} [d]\n\\newtheorem{bad}[]{X}\n')
  assert.deepEqual(Object.fromEntries(['conj', 'rem', 'cor', 'a', 'bad'].map(name => [name, styles[name] ?? null])), COUNTED.styles)
  const body = text => ({ 'main.tex': `\\documentclass{article}\n\\begin{document}\n${text}\n\\end{document}\n` })
  // Per megabyte, before: 2 to 3 minutes each (\def\a{, \setlength{, \newtheorem{, \setcounter{, \hypersetup{, \vspace{, \cites{a}[, \item[).
  for (const piece of ['\\def\\a{', '\\setlength{', '\\newtheorem{', '\\setcounter{', '\\hypersetup{', '\\vspace{', '\\cites{a}[', '\\item[', '\\begin{description}\\item[', '\\cite[', '\\label{', '\\section{']) quick(`parseDocument ${piece}`, () => parseDocument(body(megabyte(piece)), 'main.tex'))
  quick('theoremStyles', () => theoremStyles(megabyte('\\newtheorem{t}[')))
  quick('parseBib, entries that never close', () => parseBib(megabyte('@misc{k,{')))
  // One paragraph of half a million lines: its open braces were counted over the whole paragraph again at every line.
  const long = quick('parseDocument, a paragraph of 500,000 lines', () => parseDocument(body(megabyte('a\n')), 'main.tex'))
  assert.equal(long.blocks.filter(block => block.type === 'para').length, 1)
  // A footnote left open over lines still keeps a display in the middle of one of them from breaking the paragraph (as the parser had it before).
  const open = parseDocument(body('Text\\footnote{with a display\nso that \\[ a = b \\] holds\ninside} goes on.\n\nNext \\[ c \\] here.'), 'main.tex')
  assert.deepEqual(open.blocks.map(block => block.type), ['para', 'para', 'equation', 'para'])
  assert.equal(parseDocument(body('\\section{One}\\label{s}\nText.'), 'main.tex', { budgetMs: 200 }).labels.s.number, '1')
})

// What the parser made of five made-up documents before its displays, environments and headings were looked up rather than read for (sixth pass).
const PARSED = JSON.parse("{\"DOCS\":{\"group\":\"\\\\section{One}\\n\\\\begin{subequations}\\\\label{grp}\\n\\\\begin{align}\\na &= b \\\\label{one} \\\\\\\\[2pt]\\nc &= d \\\\label{two}\\\\\\\\\\n\\\\label{}\\n\\\\end{align}\\n% \\\\label{hidden}\\n\\\\begin{x}\\\\label{open}\\n\\\\la\\\\begin{y}\\\\end{y}bel{joined}\\n\\\\end{subequations}\\nSee \\\\ref{grp}.\",\"displays\":\"So that \\\\[ a = b \\\\] and $$ c $$ hold, \\\\begin{equation}e\\\\label{e}\\\\end{equation} where $x$ is small. % \\\\[ not this \\\\]\\nNext line.\",\"nested\":\"\\\\begin{abstract}\\nShort. \\\\begin{theorem}[Note] Claim \\\\[ x \\\\] holds.\\n\\\\begin{proof} By \\\\ref{e}. \\\\end{proof}\\n\\\\end{theorem}\\n\\\\end{abstract}\\n\\\\begin{center} Centred \\\\end{center} after.\",\"headings\":\"\\\\section{A {nested} title}\\\\label{s1}\\n\\\\subsection*{Starred}\\n\\\\section[short]{A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title A very long title }\\\\label{s2}\\nText.\\n\\\\section{Never closed\\nand more text.\",\"unclosed\":\"Before.\\n\\\\begin{theorem}\\nA claim.\\n\\\\begin{proof}\\nIts proof $x\\n\\n$$ y\\n\\\\begin{keywords} tide, mill\"},\"out\":{\"group\":{\"blocks\":[[\"heading\",71,84,\"1\",null,null],[\"equation\",117,199,\"1a\",null,[\"1a\",\"1b\"]],[\"raw\",217,270,null,null,null],[\"para\",289,303,null,null,null]],\"labels\":{\"grp\":{\"kind\":\"equation\",\"number\":\"1\"},\"one\":{\"number\":\"1a\",\"kind\":\"equation\"},\"two\":{\"number\":\"1b\",\"kind\":\"equation\"},\"open\":{\"kind\":\"equation\",\"number\":\"1\"},\"joined\":{\"kind\":\"equation\",\"number\":\"1\"}}},\"displays\":{\"blocks\":[[\"para\",71,78,null,null,null],[\"equation\",79,90,null,null,[null]],[\"para\",91,94,null,null,null],[\"equation\",95,102,null,null,[null]],[\"para\",103,108,null,null,null],[\"equation\",109,149,1,null,[1]],[\"para\",150,197,null,null,null]],\"labels\":{\"e\":{\"number\":\"1\",\"kind\":\"equation\"}}},\"nested\":{\"blocks\":[[\"abstracthead\",71,87,null,null,null],[\"para\",88,122,null,null,null],[\"equation\",123,130,null,null,[null]],[\"para\",131,137,null,null,null],[\"para\",152,163,null,\"Proof|null|null\",null],[\"para\",176,189,null,null,null],[\"para\",220,227,null,null,null]],\"labels\":{}},\"headings\":{\"blocks\":[[\"heading\",71,97,\"1\",null,null],[\"heading\",108,129,null,null,null],[\"heading\",130,2487,\"2\",null,null],[\"para\",2498,2503,null,null,null],[\"heading\",2504,2525,\"3\",null,null],[\"para\",2526,2540,null,null,null]],\"labels\":{\"s1\":{\"kind\":\"section\",\"number\":\"1\"},\"s2\":{\"kind\":\"section\",\"number\":\"2\"}}},\"unclosed\":{\"blocks\":[[\"para\",71,78,null,null,null],[\"para\",95,103,null,\"Theorem|1|null\",null],[\"para\",118,130,null,\"Proof|null|null\",null],[\"equation\",132,141,null,null,[null]]],\"labels\":{}}}}")

test('the Visual page\'s parser: displays, environments that never end, groups of displays and headings in one pass', () => {
  const body = text => ({ 'main.tex': `\\documentclass{article}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n${text}\n\\end{document}\n` })
  const view = doc => ({ blocks: doc.blocks.map(block => [block.type, block.start, block.end, block.number ?? null, block.lead ? `${block.lead.title}|${block.lead.number}|${block.lead.note}` : null, block.rows ? block.rows.map(row => row.number) : null]), labels: doc.labels })
  for (const [name, text] of Object.entries(PARSED.DOCS)) assert.deepEqual(JSON.parse(JSON.stringify(view(parseDocument(body(text), 'main.tex')))), PARSED.out[name], name)
  // Per megabyte, before: about 12 minutes of `$` or `$$`, 7 of displays on one line, 1 of equations on one line (each
  // display looked for its end, and each rest of the line for the next display, from where it stood).
  for (const piece of ['$', '$$', '$$a$$ ', '\\[a\\] ', 'so that \\[ a \\] and ', '\\begin{equation}a\\end{equation} ', '\\[', '\\begin{equation}\n', '\\begin{figure}\n', '\\begin{center}\n', '\\begin{tabular}{l}\n']) {
    quick(`parseDocument ${piece}`, () => parseDocument(body(megabyte(piece)), 'main.tex'))
  }
  // Found by repeating every pair of some hundred pieces. At 200 KB, before: 6.9 s of `\[\label{` (a megabyte: minutes, in
  // one call that the time allowed did not stop), 4 s and more of headings that never close, each on its line, and
  // 70 to 80 s of groups of displays that never end, nested in one another.
  for (const piece of ['\\[\\label{', '\n\\section{', '\\section{a\n', '\\begin{align}\\\\[', '\\\n\n', '\\begin{subequations}\\end{']) quick(`parseDocument ${piece}`, () => parseDocument(body(megabyte(piece)), 'main.tex'))
  assert.equal(quick('a display of 250,000 rows', () => parseDocument(body(`\\begin{align}${megabyte('a\\\\[')}\\end{align}`), 'main.tex')).blocks[0].rows.length, 250_001)
  assert.equal(quick('100,000 labels in a row', () => parseDocument(body(`\\begin{equation}${megabyte('\\label{k}')}\\end{equation}`), 'main.tex')).blocks.length, 1)
  // Environments that never end, 900 deep, before a megabyte of words: 55 ms for a tenth of it, by the square.
  const deep = quick('200 environments that never end', () => parseDocument(body(`${'\\begin{abstract}\n'.repeat(200)}${megabyte('word ')}`), 'main.tex'))
  assert.equal(deep.blocks.filter(block => block.type === 'abstracthead').length, 200)
  // Hundreds of environments opened on one line before a megabyte of words and a display (each read that line on for a
  // display: 2.1 s for 100 KB and 900 of them), and theorems nested in one another whose [note never closes.
  const tail = `${megabyte('word ')}\\[x\\] ${'tail '.repeat(3600)}`
  assert.equal(quick('200 environments on one line', () => parseDocument(body(`${'\\begin{abstract} '.repeat(200)}${tail}`), 'main.tex')).blocks.filter(block => block.type === 'equation').length, 1)
  quick('200 theorems on one line, closed', () => parseDocument(body(`${'\\begin{theorem} '.repeat(200)}${tail}${'\\end{theorem} '.repeat(200)}`), 'main.tex'))
  quick('200 theorems with a note that never closes', () => parseDocument(body(`${'\\begin{theorem}[\n'.repeat(200)}${megabyte('word ')}`), 'main.tex'))

  // Environments are read into one another 255 deep, as TeX groups them (deeper does not compile); the next one is
  // kept as source, like an environment the page does not know. Before, the parser ran out of stack somewhere between
  // 1,000 and 13,000 levels (a RangeError), after seconds to minutes of reading.
  assert.equal(MAX_NESTING, 255)
  const nest = (levels, [open, close], closed = true) => body(`${open.repeat(levels)}Deep words \\[x\\] here.\n${closed ? close.repeat(levels) : ''}After.`)
  const abstract = ['\\begin{abstract}\n', '\\end{abstract}\n']
  const kinds = doc => [doc.blocks.filter(block => block.type === 'abstracthead').length, doc.blocks.filter(block => block.type === 'raw').length, doc.blocks.filter(block => block.type === 'equation').length]
  assert.deepEqual(kinds(parseDocument(nest(255, abstract), 'main.tex')), [255, 0, 1])
  assert.deepEqual(kinds(parseDocument(nest(256, abstract), 'main.tex')), [255, 1, 0])
  const deepest = parseDocument(nest(256, abstract), 'main.tex').blocks.find(block => block.type === 'raw')
  assert.deepEqual([deepest.env, deepest.source], ['abstract', '\\begin{abstract}\nDeep words \\[x\\] here.\n\\end{abstract}'])
  for (const levels of [300, 1000, 20_000]) {
    for (const pair of [abstract, ['\\begin{theorem}\n', '\\end{theorem}\n'], ['\\begin{quote}\\begin{theorem}\\begin{minipage}{3cm}\\begin{titlepage}\n', '\\end{titlepage}\\end{minipage}\\end{theorem}\\end{quote}\n'], ['\\centering \\begin{subequations}', '\\end{subequations}']]) {
      for (const closed of [true, false]) {
        const texts = nest(levels, pair, closed)
        const parsed = quick(`parseDocument, ${levels} × ${pair[0]}`, () => parseDocument(texts, 'main.tex'))
        assert.ok(parsed.blocks.length >= 1 && parsed.blocks.length < 700, `${parsed.blocks.length} blocks`)
        // The phone's model of the page (shared/flowdoc.js) reads the same blocks.
        assert.ok(quick(`flowDocument, ${levels} × ${pair[0]}`, () => flowDocument(texts, 'main.tex')).blocks.length >= 1)
      }
    }
  }
  // A megabyte of openings, of any kind: read, where the stack ran out before.
  for (const piece of ['\\begin{abstract}', '\\begin{theorem}\n', '\\centering \\begin{subequations}', '\\begin{subequations}\\noindent ']) quick(`parseDocument ${piece}`, () => parseDocument(body(megabyte(piece)), 'main.tex'))
  quick('900 groups of displays with a comment in each', () => parseDocument(body(`${'\\begin{subequations}%\n'.repeat(900)}${megabyte('word ')}`), 'main.tex'))
  // What costs the depth of the nesting times the text — environments opened on one line that leave a formula open,
  // groups of displays with a label in each — is at most 255 readings of it (seconds for a megabyte), and stops at the
  // time the server allows (lib/revisions.mjs), between two nested groups too.
  for (const nested of [`${'\\begin{theorem}[$] '.repeat(900)}${tail}`, `${'\\begin{subequations}\\label{a}\n'.repeat(900)}${megabyte('word ')}`]) {
    const started = performance.now()
    assert.throws(() => parseDocument(body(nested), 'main.tex', { budgetMs: 200 }), /out of time/)
    assert.ok(performance.now() - started < QUICK)
  }
})

test('what is typed between two flushes: 20,000 small updates merged at once', () => {
  // Two people typing and deleting in one text: the merged update rebuilds the same document as Yjs's own merge of the list.
  const [left, right] = [new Y.Doc(), new Y.Doc()]
  const updates = []
  left.on('update', update => { updates.push(update); Y.applyUpdate(right, update, 'left') })
  right.on('update', (update, origin) => { if (origin !== 'left') { updates.push(update); Y.applyUpdate(left, update) } })
  for (let step = 0; step < 700; step += 1) {
    const text = (step % 3 ? left : right).getText('content')
    if (step % 7 === 6 && text.length > 4) text.delete(step % (text.length - 2), 2)
    else text.insert((step * 31) % (text.length + 1), `w${step} `)
  }
  const rebuilt = update => { const doc = new Y.Doc(); Y.applyUpdate(doc, update); return [doc.getText('content').toString(), Buffer.from(Y.encodeStateAsUpdate(doc)).toString('hex')] }
  assert.deepEqual(rebuilt(mergedUpdate(updates)), rebuilt(Y.mergeUpdates(updates)))
  assert.equal(rebuilt(mergedUpdate(updates))[0], left.getText('content').toString())
  assert.equal(mergedUpdate(updates.slice(0, 1)), updates[0])
  // 20,000 one-character updates: 5 s in one call of Yjs's merge, by the square of their number.
  const doc = new Y.Doc()
  const typed = []
  doc.on('update', update => typed.push(update))
  for (let index = 0; index < 20_000; index += 1) doc.getText('content').insert(index % 2 ? 0 : doc.getText('content').length, 'x')
  assert.equal(rebuilt(quick('20,000 updates', () => mergedUpdate(typed)))[0].length, 20_000)
})

test('over HTTP, third pass: the Submit report of a megabyte, a request after thousands of keystrokes', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const ada = client(app.base)
  await ada.register('ada@example.com', 'Ada')
  const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Tides', template: 'blank' })
  const main = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
  const report = label => quickly(label, () => ada.get(`/api/projects/${projectId}/submission`))
  app.docs.replace(main.id, SAMPLE, null)
  assert.equal((await report('GET submission')).data.counts.body.words, 13)
  // 24 KB of \[ took 1.2 s and 96 KB 14.7 s.
  for (const piece of ['\\[', '\\cite[', '\\label{', '“ ']) {
    app.docs.replace(main.id, `\\documentclass{article}\n\\begin{document}\n${piece.repeat(Math.floor(1_000_000 / Buffer.byteLength(piece)))}\n\\end{document}\n`, null)
    assert.equal((await report(`GET submission, a megabyte of ${piece}`)).status, 200)
  }
  // 20,000 keystrokes not yet written down, then any request that reads the file: 5 s.
  app.docs.replace(main.id, '', null)
  const text = app.docs.entry(main.id).doc.getText('content')
  for (let index = 0; index < 20_000; index += 1) text.insert(index % 2 ? 0 : text.length, 'x')
  assert.equal((await report('GET submission after 20,000 updates')).status, 200)
  assert.equal(app.docs.text(main.id).length, 20_000)
})

/* ------------------------------------------------------------------ */
/* The proposal listing, the local scan and the import readers          */
/* (fourth pass).                                                       */

// What the import readers made of two made-up files and of text with blank lines, before.
const IMPORTED = JSON.parse("{\"XML\": \"<?xml version=\\\"1.0\\\"?><xml><records><record><ref-type name=\\\"Journal Article\\\">17</ref-type><contributors><authors><author><style face=\\\"normal\\\">Marlow, Edith</style></author><author>Quill, Tobias</author></authors></contributors><titles><title>Wheels of the Severn &amp; the Wye</title><secondary-title>Journal of Tidal Machines</secondary-title></titles><dates><year>1987</year></dates><volume>3</volume><pages>1-20</pages><electronic-resource-num>10.5555/tide.1987.001</electronic-resource-num></record><record><ref-type>6</ref-type><titles><title>Sluices</title></titles><contributors><authors><author>Ashdown, Rex</author></authors></contributors><dates><year>2003</year></dates><publisher>Estuary Press</publisher></record><record><titles><title>Never closed</title></titles></xml>\", \"BIB\": \"@string{jtm = \\\"Journal of Tidal Machines\\\"}\\n@article{marlow1987,\\n  title = {Wheels of the {S}evern --- and the Wye},\\n  author = {Marlow, Edith and Quill, Tobias},\\n  journal = jtm,\\n  year = 1987,\\n  volume = 3,\\n  pages = {1--20},\\n  note = {Plain   words\\n here}\\n}\\n\\n\\n\\n@misc{fenn2010, title = \\\"Yearly Output\\\", author = \\\"Ida Fenn\\\", year = \\\"2010\\\"}\\n\", \"xml\": {\"format\": \"endnote-xml\", \"items\": [{\"kind\": \"paper\", \"type\": \"article\", \"title\": \"Wheels of the Severn & the Wye\", \"authors\": [\"Edith Marlow\", \"Tobias Quill\"], \"date\": \"1987\", \"venue\": \"Journal of Tidal Machines\", \"volume\": \"3\", \"pages\": \"1-20\", \"url\": \"https://doi.org/10.5555/tide.1987.001\", \"ids\": {\"doi\": \"10.5555/tide.1987.001\"}}, {\"kind\": \"paper\", \"type\": \"book\", \"title\": \"Sluices\", \"authors\": [\"Rex Ashdown\"], \"date\": \"2003\", \"publisher\": \"Estuary Press\"}], \"skipped\": []}, \"bib\": {\"format\": \"bibtex\", \"items\": [{\"kind\": \"paper\", \"type\": \"article\", \"title\": \"Wheels of the Severn — and the Wye\", \"authors\": [\"Edith Marlow\", \"Tobias Quill\"], \"date\": \"1987\", \"venue\": \"Journal of Tidal Machines\", \"volume\": \"3\", \"pages\": \"1-20\", \"citeKey\": \"marlow1987\"}, {\"kind\": \"paper\", \"title\": \"Yearly Output\", \"authors\": [\"Ida Fenn\"], \"date\": \"2010\", \"citeKey\": \"fenn2010\"}], \"skipped\": []}, \"blank\": {\"format\": \"bibtex\", \"items\": [{\"kind\": \"paper\", \"title\": \"After blank lines\", \"authors\": [], \"citeKey\": \"k\"}], \"skipped\": []}, \"none\": {\"format\": null, \"items\": [], \"skipped\": []}}")

test('import readers: ordinary files read as before, the largest import of any shape in time that grows with it', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(parseCitations(IMPORTED.XML, { filename: 'a.xml' }))), IMPORTED.xml)
  assert.deepEqual(JSON.parse(JSON.stringify(parseCitations(IMPORTED.BIB, { filename: 'refs.bib' }))), IMPORTED.bib)
  assert.deepEqual(JSON.parse(JSON.stringify(parseCitations('\n\n  \n@misc{k, title={After blank lines}}\n', {}))), IMPORTED.blank)
  assert.deepEqual(JSON.parse(JSON.stringify(parseCitations('\n\n  \n not a bibliography @ all\n', {}))), IMPORTED.none)
  // An import takes 7,000,000 characters. EndNote XML whose <record> never closes: 4.9 s for one megabyte, by the square of the length.
  const most = piece => piece.repeat(Math.ceil(7_000_000 / piece.length)).slice(0, 7_000_000)
  assert.equal(quick('XML, <record> never closed', () => parseCitations(`<xml><records>${most('<record>')}`, { filename: 'a.xml' })).items.length, 0)
  assert.equal(quick('XML, <record with no >', () => parseCitations(`<xml><records>${most('<record ')}`, { filename: 'a.xml' })).items.length, 0)
  assert.equal(quick('XML, < only', () => parseCitations(`<xml><records><record><title>${most('<')}`, { filename: 'a.xml' })).items.length, 0)
  assert.equal(quick('XML, authors never closed', () => parseCitations(`<xml><records><record><titles><title>T</title></titles>${most('<author>')}</record>`, { filename: 'a.xml' })).items.length, 1)
  // Blank lines in a file with no telling name: 200,000 of them took a minute (which format it is was asked of every run of them from each line).
  assert.equal(quick('blank lines', () => parseCitations(most('\n'), {})).format, null)
  assert.equal(quick('blank lines, then an entry', () => parseCitations(`${'\n'.repeat(190_000)}@misc{k, title={T}}`, {})).format, 'bibtex')
})

test('over HTTP, fourth pass: the proposal listing, the local scan, the audit read again', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const ada = client(app.base)
  const user = await ada.register('ada@example.com', 'Ada')
  const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Tides', template: 'blank' })
  const main = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
  const sentence = index => `Line ${index} says that 3.${index % 10} of the $x_${index}$ mills~\\cite{k${index}} stand, see \\ref{f${index}}.`
  const text = Array.from({ length: 800 }, (_, index) => sentence(index)).join('\n')

  await t.test('GET proposals: computed once per proposal, and again when its text changes', async () => {
    app.docs.replace(main.id, text, null)
    // 80 proposals on a file of 60 KB, a line changed in each (written through the store: the API joins one author's suggestions on a file into one).
    for (let index = 0; index < 80; index += 1) {
      const stamp = new Date(Date.now() + index).toISOString()
      app.sql.run('INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,rationale,source,status,created,updated,comment_id,agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        randomUUID(), projectId, user.id, main.id, text, text.replace(`Line ${index * 7} `, `Line ${index * 7}! `).replace(index % 2 ? '\\ref{f3}' : '\\ref{f5}', '\\ref{gone}'), '', 'agent', 'open', stamp, stamp, null, null)
    }
    const first = (await ada.get(`/api/projects/${projectId}/proposals`)).data
    assert.equal(first.length, 80)
    assert.deepEqual([first[0].hunks.length, first[0].checks.ok, first[0].checks.groups.refs.missing, first[0].checks.groups.refs.extra], [2, false, ['f3'], ['gone']])
    assert.deepEqual(first[0].hunks[1].added, [sentence(553).replace('Line 553 ', 'Line 553! ')])
    // Asked again: the same answer, without the 1.5 s of computing it took every time.
    const again = await quickly('GET proposals again', () => ada.get(`/api/projects/${projectId}/proposals`))
    assert.deepEqual(again.data, first)
    // A hunk accepted: the proposal's texts change, and so does what is listed of it (the others are as they were).
    const one = first[0]
    assert.equal((await ada.post(`/api/projects/${projectId}/proposals/${one.id}/accept`, { hunk: 0 })).status, 200)
    const after = (await ada.get(`/api/projects/${projectId}/proposals`)).data
    const changed = after.find(proposal => proposal.id === one.id)
    assert.deepEqual([changed.hunks.length, changed.checks.groups.refs.missing], [1, []])
    assert.deepEqual(after.filter(proposal => proposal.id !== one.id).map(proposal => proposal.hunks), first.filter(proposal => proposal.id !== one.id).map(proposal => proposal.hunks))
    // A suggestion of one's own, written further: one proposal, listed with both changes.
    const mine = (await ada.post(`/api/projects/${projectId}/proposals`, { fileId: main.id, proposed: app.docs.text(main.id).replace('Line 700 ', 'Line 700 (mine) ') })).data
    assert.equal(mine.hunks.length, 1)
    const more = (await ada.post(`/api/projects/${projectId}/proposals`, { fileId: main.id, proposed: app.docs.text(main.id).replace('Line 20 ', 'Line 20 (mine too) ') })).data
    assert.deepEqual([more.id, more.hunks.length], [mine.id, 2])
    assert.equal((await ada.get(`/api/projects/${projectId}/proposals`)).data.find(proposal => proposal.id === mine.id).hunks.length, 2)
  })

  await t.test('POST ontology/scan on a megabyte of figures that never end', async () => {
    const scan = { version: 1, name: 'tides', code: [], results: [{ path: 'results/a.json', metrics: { acc: 0.684 } }], figures: [{ path: 'figs/wheel.pdf' }], configs: [] }
    // An ordinary paper first: its figure is found with its label.
    app.docs.replace(main.id, SAMPLE, null)
    assert.equal((await ada.post(`/api/projects/${projectId}/ontology/scan`, scan)).status, 201)
    const figure = (await ada.get(`/api/projects/${projectId}/ontology`)).data.nodes.find(node => node.kind === 'artifact' && /wheel/.test(`${node.file ?? ''}${node.localPath ?? ''}${node.title}`))
    assert.equal(figure?.label, 'fig:wheel')
    // 18 ms at 30 KB and 245 ms at 120 KB: about 17 s for a megabyte.
    for (const piece of ['\\begin{figure} x ', '\\begin{figure*}', '\\begin{table} We get 68.4 here. ', '\\begin{equation}']) {
      app.docs.replace(main.id, `\\documentclass{article}\n\\begin{document}\n${megabyte(piece)}\n\\end{document}\n`, null)
      assert.equal((await quickly(`POST ontology/scan ${piece}`, () => ada.post(`/api/projects/${projectId}/ontology/scan`, scan))).status, 201)
    }
  })

  await t.test('the audit\'s state asked for again and again', async () => {
    const entry = index => `@article{key${index},\n  title = {A Made-up Title About Topic ${index}},\n  author = {Person${index}, Alex and Other${index}, Sam},\n  journal = {Journal of Examples},\n  year = {${1990 + index % 30}}\n}\n`
    await ada.post(`/api/projects/${projectId}/files`, { path: 'refs.bib', content: Array.from({ length: 3000 }, (_, index) => entry(index)).join('\n') })
    const first = (await ada.get(`/api/projects/${projectId}/bibliography/audit`)).data
    assert.deepEqual([first.entries.length, first.entries[2999].title, first.entries[2999].line], [3000, 'A Made-up Title About Topic 2999', 2999 * 7 + 1])
    const started = performance.now()
    for (let asked = 0; asked < 5; asked += 1) assert.deepEqual((await ada.get(`/api/projects/${projectId}/bibliography/audit`)).data, first)
    assert.ok(performance.now() - started < QUICK, 'five more readings of 3,000 entries')
    // An entry changed: read anew, the others as before.
    const file = (await ada.get(`/api/projects/${projectId}`)).data.files.find(candidate => candidate.path === 'refs.bib')
    app.docs.replace(file.id, app.docs.text(file.id).replace('Topic 7}', 'Topic Seven}'), null)
    const after = (await ada.get(`/api/projects/${projectId}/bibliography/audit`)).data.entries
    assert.deepEqual([after[7].title, after[8].title], ['A Made-up Title About Topic Seven', 'A Made-up Title About Topic 8'])
  })
})

test('over HTTP, fifth pass: a file\'s symbols, a quote looked for word by word, how many proposals a project holds', { timeout: 120_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const ada = client(app.base)
  await ada.register('ada-fifth@example.com', 'Ada')
  const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Tides', template: 'blank' })
  const main = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
  const megabyte = piece => piece.repeat(Math.ceil(1_000_000 / piece.length)).slice(0, 1_000_000)

  await t.test('GET symbols: labels, macros and .bib keys as before; a megabyte of openings', async () => {
    app.docs.replace(main.id, '\\newcommand{\\mill}{M}\n\\section{A}\\label{sec:a} and \\label{sec:b}\\label{}\\label{sec:c\\label{inner}\n\\label{open\n', null)
    await ada.post(`/api/projects/${projectId}/files`, { path: 'refs.bib', content: '@string{j = {Journal of Examples}}\n@article{tide2020,\n  title = {Tides of a Made-up Sea},\n  year = 2020\n}\n% @book{hidden, title = {Not this}}\n@book{mill1999, title = "Mills"}\n' })
    const symbols = (await ada.get(`/api/projects/${projectId}/symbols`)).data
    assert.deepEqual(symbols.labels.map(label => [label.key, label.line]), [['sec:a', 2], ['sec:b', 2], ['sec:c\\label{inner', 2]])
    assert.deepEqual(symbols.commands, ['mill'])
    assert.deepEqual(symbols.citations.map(entry => [entry.key, entry.title]), [['tide2020', 'Tides of a Made-up Sea'], ['mill1999', 'Mills']])
    // 187 ms at 30 KB and 2.9 s at 120 KB of `\label{` on one line: minutes for a megabyte.
    const bib = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'refs.bib')
    for (const [file, piece] of [[main, '\\label{'], [main, '\\label{a'], [bib, '@a{'], [bib, '@a{k, title = {'], [bib, '@a{k,\n']]) {
      app.docs.replace(file.id, megabyte(piece), null)
      assert.equal((await quickly(`GET symbols ${piece}`, () => ada.get(`/api/projects/${projectId}/symbols`))).status, 200)
    }
  })

  await t.test('a quote of 2,000 words against a megabyte of one word', async () => {
    const token = (await ada.post('/api/tokens', { name: 'agent', projectId, scope: 'agent' })).data.token
    const call = (tool, body) => fetch(`${app.base}/api/sdk/projects/${projectId}/tools/${tool}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    // Found across a line break and other white space, where it stands, as before.
    app.docs.replace(main.id, 'The mills\n  of the tide   stand\tstill.\n', null)
    const found = await call('add_comment', { path: 'main.tex', quote: 'mills of the tide stand still', text: 'Which mills?' })
    assert.equal(found.status, 200, await found.clone().text())
    const [comment] = (await ada.get(`/api/projects/${projectId}/comments`)).data
    assert.match(JSON.stringify(comment), /Which mills\?/)
    // 15.5 s before: every word of the quote tried at every place.
    app.docs.replace(main.id, megabyte('word '), null)
    const quote = `${Array.from({ length: 790 }, () => 'word').join('\n')} absent`
    const missed = await quickly('add_comment with a quote that is not there', () => call('add_comment', { path: 'main.tex', quote, text: 'x' }))
    assert.ok(missed.status >= 400)
  })

  await t.test('a project holds 200 open proposals; the next waits for some to be settled', async () => {
    app.docs.replace(main.id, Array.from({ length: 260 }, (_, index) => `Line ${index}.`).join('\n') + '\n', null)
    const user = (await ada.get('/api/me')).data.user
    for (let index = 0; index < 200; index += 1) app.sql.run('INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,rationale,source,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)', randomUUID(), projectId, user.id, main.id, 'a\n', 'b\n', '', 'agent', 'open', new Date().toISOString(), new Date().toISOString())
    const refused = await ada.post(`/api/projects/${projectId}/proposals`, { fileId: main.id, proposed: app.docs.text(main.id).replace('Line 3.', 'Line 3!') })
    assert.deepEqual([refused.status, /too many open proposals/.test(refused.data.error)], [409, true])
    // One settled: there is room again.
    const [first] = (await ada.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.equal((await ada.post(`/api/projects/${projectId}/proposals/${first.id}/reject`, {})).status, 200)
    assert.equal((await ada.post(`/api/projects/${projectId}/proposals`, { fileId: main.id, proposed: app.docs.text(main.id).replace('Line 3.', 'Line 3!') })).status, 201)
  })
})

/* ------------------------------------------------------------------ */
/* An import read in slices, proposals listed without their texts       */
/* (sixth pass).                                                        */

test('import readers in slices: the same answer as at once, the event loop let in between', async () => {
  const ris = Array.from({ length: 40 }, (_, index) => `TY  - JOUR\nTI  - A made-up study of tide mill ${index}\nAU  - Marlow, Edith\nAU  - Quill, Tobias\nPY  - ${1980 + index}\nJO  - Journal of Tidal Machines\nVL  - ${index + 1}\nSP  - ${index * 10 + 1}\nEP  - ${index * 10 + 9}\nDO  - 10.5555/tide.${index}\nER  - \n`).join('\n')
  const endnote = Array.from({ length: 30 }, (_, index) => `%0 Journal Article\n%T Sluices of the made-up estuary ${index}\n%A Ashdown, Rex\n%D ${1990 + index}\n%J Estuary Letters\n%V ${index + 2}\n%P ${index}-${index + 8}\n`).join('\n')
  const medline = Array.from({ length: 30 }, (_, index) => `PMID- ${99000000 + index}\nTI  - Wheels and weirs, made-up report ${index}\n      continued on a second line\nFAU - Fenn, Ida\nAU  - Fenn I\nDP  - ${2000 + index} Mar\nJT  - Made-up Journal of Weirs\nVI  - ${index + 1}\nPG  - ${index}-${index + 3}\n`).join('\n')
  const bib = `${IMPORTED.BIB}\n${Array.from({ length: 60 }, (_, index) => `@article{key${index},\n  title = {A Made-up Title About {T}opic ${index}},\n  author = {Person${index}, Alex and Other${index}, Sam},\n  journal = jtm,\n  year = {${1990 + index % 30}}\n}\n@misc{untitled${index}, year = 2001}\n`).join('\n')}`
  for (const [filename, text] of [['a.ris', ris], ['a.enw', endnote], ['a.nbib', medline], ['a.bib', bib], ['a.xml', IMPORTED.XML], ['notes.txt', 'not a bibliography @ all'], ['', ris], ['', bib]]) {
    const whole = JSON.parse(JSON.stringify(parseCitations(text, { filename })))
    // Read with a pause after every record or so: the same items in the same order, the same records left out.
    let pauses = 0
    const paced = await parseCitationsPaced(text, { filename, sliceMs: 0, pause: async () => { pauses += 1 } })
    assert.deepEqual(JSON.parse(JSON.stringify(paced)), whole, filename)
    if (whole.items.length > 20) assert.ok(pauses > 1, `${filename}: ${pauses} pauses`)
  }
  assert.equal((await parseCitationsPaced(ris, { filename: 'a.ris' })).items.length, 40)
  // 7,000,000 characters of the smallest BibTeX entries: 5.0 s in one go before; now no stretch of it holds the thread for long.
  const most = piece => piece.repeat(Math.ceil(7_000_000 / piece.length)).slice(0, 7_000_000)
  let longest = 0
  let last = performance.now()
  const paced = await parseCitationsPaced(most('@a{k,title={T}}\n'), { filename: 'a.bib', pause: () => new Promise(resolve => { longest = Math.max(longest, performance.now() - last); setImmediate(() => { last = performance.now(); resolve() }) }) })
  assert.deepEqual([paced.format, paced.items.length, paced.skipped.length], ['bibtex', 5000, 432_500])
  assert.ok(longest < 400, `the longest stretch without a pause: ${Math.round(longest)} ms`)
})

test('a long file\'s diff is the change, not the whole file', () => {
  const line = index => `Line ${index} of a made-up file, long enough to stand for a sentence of a paper.`
  const base = Array.from({ length: 6000 }, (_, index) => line(index)).join('\n')
  const lines = base.split('\n')
  lines[10] = `${lines[10]} (changed)`
  lines.splice(3000, 2)
  lines.splice(5000, 0, 'An added line.', 'And another.')
  const next = lines.join('\n')
  // Before: every one of the 6,000 lines removed and 6,000 added.
  const diff = quick('diffLines, 6,000 lines', () => diffLines(base, next))
  assert.deepEqual([diff.filter(entry => entry.kind === 'del').map(entry => entry.text), diff.filter(entry => entry.kind === 'add').map(entry => entry.text)], [[line(10), line(3000), line(3001)], [`${line(10)} (changed)`, 'An added line.', 'And another.']])
  assert.equal(diff.filter(entry => entry.kind !== 'add').map(entry => entry.text).join('\n'), base)
  assert.equal(diff.filter(entry => entry.kind !== 'del').map(entry => entry.text).join('\n'), next)
  assert.deepEqual([diffStats(base, next).added, diffStats(base, next).removed], [3, 3])
  // Two people's changes to a long file merge as on a short one.
  const other = base.replace(line(4000), `${line(4000)} (theirs)`)
  const merged = applyLocalEdit(base, base.replace(line(10), `${line(10)} (changed)`), other)
  assert.deepEqual([merged.ok, merged.mode, merged.text === other.replace(line(10), `${line(10)} (changed)`)], [true, 'merged', true])
  // A short text is compared as it always was.
  assert.deepEqual(diffLines('a\nb\nc\n', 'a\nB\nc\nd\n'), [{ kind: 'same', text: 'a' }, { kind: 'del', text: 'b' }, { kind: 'add', text: 'B' }, { kind: 'same', text: 'c' }, { kind: 'add', text: 'd' }, { kind: 'same', text: '' }])
  // Nothing in common and long: each side whole, at once.
  const apart = quick('diffLines, nothing in common', () => diffLines(Array.from({ length: 4000 }, (_, index) => `left ${index}`).join('\n'), Array.from({ length: 4000 }, (_, index) => `right ${index}`).join('\n')))
  assert.deepEqual([apart.length, apart.filter(entry => entry.kind === 'same').length], [8000, 0])
  // Thousands of lines that are all the same line (nothing to hold on to), one changed.
  const same = Array.from({ length: 5000 }, () => 'x').join('\n')
  const flat = quick('diffLines, one repeated line', () => diffLines(same, `${same.slice(0, 5000)}y${same.slice(5001)}`))
  assert.equal(flat.filter(entry => entry.kind !== 'add').map(entry => entry.text).join('\n'), same)
})

test('over HTTP, sixth pass: an import that lets other requests in, one at a time; the proposal listing without the texts of long files', { timeout: 180_000 }, async t => {
  const app = await boot()
  t.after(() => app.stop())
  const ada = client(app.base)
  const user = await ada.register('ada-sixth@example.com', 'Ada')
  const ben = client(app.base)
  await ben.register('ben-sixth@example.com', 'Ben')

  await t.test('POST library import: a second one meanwhile is refused, other requests are answered', async () => {
    const { data: { id: shelf } } = await ada.post('/api/library/collections', { name: 'Shelf' })
    const send = (who, collection, text) => who.post('/api/sdk/tools/library_import_references', { collection_id: collection, text, filename: 'refs.bib' })
    // 30,000 made-up entries (about 2.6 MB): 5,000 are saved, the rest reported as too many.
    const text = Array.from({ length: 30_000 }, (_, index) => `@article{key${index},\n  title = {A Made-up Title About Topic ${index}},\n  author = {Person${index}, Alex},\n  year = {${1990 + index % 30}}\n}\n`).join('')
    const first = send(ada, shelf, text)
    await new Promise(resolve => setTimeout(resolve, 30))
    // While it runs: Ada's second import is refused, Ben's requests are answered, each well inside the time the import takes.
    const second = await quickly('a second import meanwhile', () => send(ada, shelf, '@misc{again, title={Again}}'))
    assert.deepEqual([second.status, /still running/.test(second.data.error)], [429, true])
    let slowest = 0
    let asked = 0
    let done = false
    first.then(() => { done = true })
    while (!done) {
      const started = performance.now()
      assert.equal((await ben.get('/api/me')).status, 200)
      slowest = Math.max(slowest, performance.now() - started)
      asked += 1
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    const summary = (await first).data
    assert.deepEqual([(await first).status, summary.format, summary.added, summary.skippedCount, summary.skippedByReason['too-many'], summary.skipped[0].reason], [200, 'bibtex', 5000, 25_000, 25_000, 'too-many'])
    assert.ok(asked > 5 && slowest < 500, `${asked} requests meanwhile, the slowest ${Math.round(slowest)} ms`)
    assert.equal((await ada.get(`/api/library/collections/${shelf}/items`)).data.length, 5000)
    // Finished: the next import is taken, and one that fails leaves room for the next too.
    const { data: { id: other } } = await ada.post('/api/library/collections', { name: 'Other' })
    assert.deepEqual([(await send(ada, other, '@misc{again, title={Again}}')).data.added, (await send(ada, randomUUID(), '@misc{k, title={T}}')).status >= 400, (await send(ada, other, '@misc{more, title={More}}')).data.added], [1, true, 1])
  })

  await t.test('POST accept: hundreds of hunks merged with other requests let in, the proposal held meanwhile', async () => {
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Mills', template: 'blank' })
    const main = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
    const base = Array.from({ length: 1900 }, (_, index) => `Line ${index} of a made-up file.`).join('\n')
    const changed = every => base.split('\n').map((line, index) => index % every === 1 ? `${line} (changed)` : line).join('\n')
    const insert = proposed => {
      const id = randomUUID()
      app.sql.run('INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,rationale,source,status,created,updated,comment_id,agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, projectId, user.id, main.id, base, proposed, '', 'agent', 'open', new Date().toISOString(), new Date().toISOString(), null, null)
      return id
    }
    // The file as the proposal was made against it: 475 hunks taken at once (100 hunks took 6 s before, the two texts compared three times at every hunk).
    app.docs.replace(main.id, base, null)
    const doc = app.docs.entry(main.id).doc
    let updates = 0
    const count = () => { updates += 1 }
    doc.on('update', count)
    const whole = await quickly('accept 475 hunks', () => ada.post(`/api/projects/${projectId}/proposals/${insert(changed(4))}/accept`, {}))
    doc.off('update', count)
    assert.equal(updates, 1, 'accepting the whole unchanged base broadcasts one update')
    assert.deepEqual([whole.status, whole.data.outcomes.length, whole.data.outcomes.every(outcome => outcome.ok && outcome.mode === 'direct'), whole.data.proposal.status], [200, 475, true, 'done'])
    assert.equal(app.docs.text(main.id), changed(4))
    // The file moved on at both ends since: every hunk is merged onto it, which takes its time, and the server answers others meanwhile.
    const moved = text => text.replace('Line 0 of', 'Line zero of').replace('Line 1899 of', 'Line the last of')
    app.docs.replace(main.id, moved(base), null)
    const id = insert(changed(64))
    const first = ada.post(`/api/projects/${projectId}/proposals/${id}/accept`, {})
    await new Promise(resolve => setTimeout(resolve, 20))
    const [again, rejected] = [await ada.post(`/api/projects/${projectId}/proposals/${id}/accept`, {}), await ada.post(`/api/projects/${projectId}/proposals/${id}/reject`, {})]
    assert.deepEqual([again.status, rejected.status, /being accepted/.test(again.data.error)], [409, 409, true])
    let slowest = 0
    let asked = 0
    let done = false
    first.then(() => { done = true })
    while (!done) {
      const started = performance.now()
      assert.equal((await ben.get('/api/me')).status, 200)
      slowest = Math.max(slowest, performance.now() - started)
      asked += 1
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    const answer = await first
    assert.deepEqual([answer.status, answer.data.outcomes.length, answer.data.outcomes.every(outcome => outcome.ok && outcome.mode === 'merged'), answer.data.proposal.status], [200, 30, true, 'done'])
    assert.equal(app.docs.text(main.id), moved(changed(64)))
    assert.ok(asked > 3 && slowest < 500, `${asked} requests meanwhile, the slowest ${Math.round(slowest)} ms`)
    // Settled: asked again, it says so.
    assert.equal((await ada.post(`/api/projects/${projectId}/proposals/${id}/accept`, {})).status, 409)
  })

  await t.test('GET a response letter of a paper nested 20,000 deep', async () => {
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Deep', template: 'blank' })
    const main = (await ada.get(`/api/projects/${projectId}`)).data.files.find(file => file.path === 'main.tex')
    const made = await ada.post(`/api/projects/${projectId}/revisions`, { title: 'R1', reviewers: parseReviews('Reviewer 1:\n1. See \\ref{sec:deep} and \\ref{sec:top}.\n').reviewers })
    assert.equal(made.status, 201, JSON.stringify(made.data).slice(0, 200))
    const letter = () => ada.get(`/api/projects/${projectId}/revisions/${made.data.id}/letter?format=md`)
    for (const levels of [300, 1000, 20_000]) {
      app.docs.replace(main.id, `\\documentclass{article}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n\\section{Top}\\label{sec:top}\n${'\\begin{theorem}\n'.repeat(levels)}\\section{Deep}\\label{sec:deep}\n${'\\end{theorem}\n'.repeat(levels)}\\end{document}\n`, null)
      const answer = await quickly(`the letter, ${levels} deep`, letter)
      assert.equal(answer.status, 200)
      assert.match(answer.data.toString(), /See/)
    }
  })

  await t.test('GET proposals: hunks and checks of every proposal, the texts of the short ones only', async () => {
    const { data: { id: projectId } } = await ada.post('/api/projects', { name: 'Tides', template: 'blank' })
    const files = (await ada.get(`/api/projects/${projectId}`)).data.files
    const main = files.find(file => file.path === 'main.tex')
    const sentence = index => `Line ${index} says that 3.${index % 10} of the $x_${index}$ mills~\\cite{k${index}} stand, see \\ref{f${index}}, in a made-up sentence.`
    const long = Array.from({ length: 3000 }, (_, index) => sentence(index)).join('\n')
    assert.ok(Buffer.byteLength(long) > 250_000)
    app.docs.replace(main.id, long, null)
    const insert = (base, proposed, at) => {
      const id = randomUUID()
      const stamp = new Date(Date.now() + at).toISOString()
      app.sql.run('INSERT INTO proposals (id,project_id,user_id,file_id,base,proposed,rationale,source,status,created,updated,comment_id,agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, projectId, user.id, main.id, base, proposed, '', 'agent', 'open', stamp, stamp, null, null)
      return id
    }
    const ids = Array.from({ length: 30 }, (_, index) => insert(long, long.replace(`Line ${index * 90 + 5} `, `Line ${index * 90 + 5}! `), index))
    const short = insert('One line.\nAnother.\n', 'One line.\nAnother one.\n', 100)
    const listed = (await ada.get(`/api/projects/${projectId}/proposals`)).data
    assert.equal(listed.length, 31)
    // Before: 31 × (base + proposed), 16 MB; and for a file of this length every line of it removed and added in the hunks.
    assert.ok(JSON.stringify(listed).length < 60_000, `the listing: ${JSON.stringify(listed).length} characters`)
    const first = listed.find(proposal => proposal.id === ids[0])
    assert.deepEqual([first.texts, first.base, first.proposed, first.hunks.length, first.hunks[0].removed, first.hunks[0].added], [false, '', '', 1, [sentence(5)], [sentence(5).replace('Line 5 ', 'Line 5! ')]])
    assert.equal(first.checks.ok, true)
    const brief = listed.find(proposal => proposal.id === short)
    assert.deepEqual([brief.texts, brief.base, brief.proposed, brief.hunks.length], [undefined, 'One line.\nAnother.\n', 'One line.\nAnother one.\n', 1])
    // One proposal read whole, by members only.
    const whole = (await ada.get(`/api/projects/${projectId}/proposals/${ids[0]}`)).data
    assert.deepEqual([whole.base === long, whole.proposed === long.replace('Line 5 ', 'Line 5! '), whole.hunks.length, whole.texts], [true, true, 1, undefined])
    assert.equal((await ada.get(`/api/projects/${projectId}/proposals/${randomUUID()}`)).status, 404)
    assert.ok((await ben.get(`/api/projects/${projectId}/proposals/${ids[0]}`)).status >= 400)
    // Listed again at once; and accepting a listed one changes the file by its line only.
    assert.deepEqual((await quickly('GET proposals again', () => ada.get(`/api/projects/${projectId}/proposals`))).data, listed)
    assert.equal((await ada.post(`/api/projects/${projectId}/proposals/${ids[3]}/accept`, {})).status, 200)
    assert.equal(app.docs.text(main.id), long.replace('Line 275 ', 'Line 275! '))
    const open = (await ada.get(`/api/projects/${projectId}/proposals?status=open`)).data
    assert.equal(open.length, 30)
    // The others now stand against a file that moved on: still one hunk each, of their own line.
    assert.deepEqual(open.filter(proposal => proposal.id !== short).map(proposal => proposal.hunks.length), Array.from({ length: 29 }, () => 1))
  })
})

/* ------------------------------------------------------------------ */
/* Runs of white space (sixth pass).                                   */

// What these readers made of made-up texts with white space around every optional part, before their expressions were rewritten.
const SPACED = JSON.parse("{\"IN\":{\"preamble\":\"\\\\documentclass [twocolumn] {article}\\n\\\\newcommand { \\\\mill } [1] {M#1}\\n\\\\renewcommand \\\\figurename {Fig.}\\n\\\\def { \\\\tablename } {Tab.}\\n\\\\setmainlanguage [variant=british] {english}\\n\\\\renewcommand { \\\\thesection } {\\\\Roman{section}}\\n\",\"letter\":\"Reviewer : # 2 (minor) comments:\\nComment # 3 : The model is unclear.\\nPoint 4) Add an ablation.\\n\\n第 二 位 审稿人 # 3 的意见：\\n问题 1： 请补充实验。\\nBest regards ,\\n\",\"bib\":\"@misc{k, title = {Caf\\\\' { e} and \\\\' e and \\\\` { \\\\i} and \\\\c { c}}, author = {Marlow, Edith}}\",\"table\":\"\\\\begin{tabular}{ll}\\\\multirow [t] {2}{*}{a} & \\\\rotatebox [origin=c] { 90 } {b} \\\\\\\\ \\\\cmidrule (lr) {1-2} c & \\\\cellcolor [gray] {0.9} d \\\\\\\\ \\\\cmidrule {2-2} e & f\\\\end{tabular}\",\"body\":\"\\\\section [short] {One}\\\\label{s}\\n\\\\begin{restatable} [Main] {theorem} {main}\\nA claim.\\n\\\\end{restatable}\\n\\\\subsection* {Two}\\nText.\\n\\\\begin{thebibliography}{9}\\\\bibitem [M87] {marlow1987} Wheels.\\\\bibitem {quill1991} Sluices.\\\\end{thebibliography}\"},\"out\":{\"macros\":[\"mill\",\"figurename\",\"thesection\"],\"names\":{\"figure\":\"Fig.\",\"table\":\"Tab.\",\"abstract\":\"Abstract\",\"contents\":\"Contents\",\"listfigure\":\"List of Figures\",\"listtable\":\"List of Tables\",\"ref\":\"References\",\"bib\":\"Bibliography\",\"chapter\":\"Chapter\",\"appendix\":\"Appendix\",\"part\":\"Part\",\"proof\":\"Proof\",\"algorithm\":\"Algorithm\",\"keywords\":\"Keywords\",\"and\":\"and\",\"etal\":\"et al.\"},\"heads\":[[\"1\",null]],\"reviews\":{\"letter\":\"\",\"reviewers\":[{\"name\":\"Reviewer 2\",\"points\":[{\"section\":\"\",\"text\":\"The model is unclear.\"},{\"section\":\"\",\"text\":\"Add an ablation.\"}]},{\"name\":\"审稿人 2\",\"points\":[{\"section\":\"\",\"text\":\"请补充实验。\"}]}]},\"title\":\"Café and éand ì and ç\",\"table\":{\"rows\":3,\"cells\":[[[\"a\",2,1,null,null],[\"\\\\rotatebox [origin=c] { 90 } {b}\",1,1,null,90]],[[\"c\",1,1,null,null],[\"\\\\cellcolor [gray] {0.9} d\",1,1,[\"gray\",\"0.9\"],null]],[[\"e\",1,1,null,null],[\"f\",1,1,null,null]]],\"rules\":[[],[{\"kind\":\"partial\",\"from\":1,\"to\":2}],[{\"kind\":\"partial\",\"from\":2,\"to\":2}]]},\"body\":[[\"heading\",\"1\",null],[\"para\",null,\"Theorem|1|Main\"],[\"heading\",null,null],[\"para\",null,null],[\"raw\",null,null]],\"labels\":{\"s\":{\"kind\":\"section\",\"number\":\"1\"}},\"report\":[[\"marlow1987\",\"quill1991\"],null],\"ids\":[[\"2301.01234\",null,{\"arxiv\":\"2301.01234\"}],[null,\"33379846\",{\"pmid\":\"33379846\"}],[null,\"33379846\",{\"pmid\":\"33379846\"}],[null,null,{\"pmcid\":\"PMC7745181\"}],[null,null,{\"isbn\":\"9780131103627\"}]]}}")

test('a run of white space after a command, a label or a greeting is read once', () => {
  const doc = body => ({ 'main.tex': `\\documentclass{article}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n${body}\n\\end{document}\n` })
  const IN = SPACED.IN
  const pre = parsePreamble(IN.preamble)
  const parsed = parseDocument({ 'main.tex': `${IN.preamble}\\begin{document}\n\\section{A}\n\\begin{figure}\\caption{C}\\end{figure}\n\\end{document}\n` }, 'main.tex')
  const body = parseDocument(doc(IN.body), 'main.tex')
  const table = parseTabular(IN.table)
  const entries = parseBib(IN.bib)
  const entry = entries instanceof Map ? entries.get('k') : entries.k ?? entries[0]
  const report = analyzeProject(doc(IN.body), 'main.tex')
  assert.deepEqual(JSON.parse(JSON.stringify({
    macros: Object.keys(pre.macros ?? {}), names: parsed.layout.names ?? null, heads: parsed.blocks.filter(block => block.type === 'heading').map(block => [block.number, block.source ?? block.title ?? null]),
    reviews: parseReviews(IN.letter),
    title: entry?.fields?.title ?? entry?.title ?? JSON.stringify(entry),
    table: { rows: table.rows.length, cells: table.rows.map(row => row.cells.map(cell => [cell.source ?? cell.text ?? '', cell.rowspan ?? 1, cell.colspan ?? 1, cell.fill ?? null, cell.turn ?? cell.rotate ?? null])), rules: table.rules ?? table.rows.map(row => row.rule ?? row.rules ?? null) },
    body: body.blocks.map(block => [block.type, block.number ?? null, block.lead ? `${block.lead.title}|${block.lead.number}|${block.lead.note}` : null]), labels: body.labels,
    report: [report.bibItems ?? report.references?.items ?? null, report.counts?.body?.words ?? null],
    ids: ['arXiv : 2301.01234v2', 'pmid : 33379846', 'PubMed ID #33379846', 'pmcid : PMC7745181', 'ISBN : 978-0-13-110362-7'].map(text => [normalizeArxiv(text), normalizePmid(text), fromText(text)?.ids ?? null]),
  })), SPACED.out)
  // Each of these read `\s*(…)?\s*` before what must follow: where it did not follow, a run of spaces was divided
  // between the two in every way. 8,000 spaces took 100 to 200 ms and twice as many four times that — an hour for a
  // megabyte, in one expression, which the time the server allows the parser did not stop (\begin{restatable} and a
  // run of 200,000: 70 s).
  const run = ' '.repeat(300_000)
  const hostile = {
    'a letter, Comment': () => parseReviews(`Reviewer 1:\nComment${run}x\nA point.`),
    'a letter, Best regards': () => parseReviews(`Reviewer 1:\n1. A point.\nBest regards${run}x`),
    'a letter, Reviewer': () => parseReviews(`Reviewer${run}x\nA point.`),
    'a letter, 审稿人': () => parseReviews(`第${run}一${run}位${run}x\n审稿人${run}x`),
    '\\newcommand': () => parsePreamble(`\\documentclass{article}\n\\newcommand${run}x\n\\renewcommand${run}{${run}x\n\\def${run}\\figurename${run}x`),
    '\\setmainlanguage': () => parseDocument({ 'main.tex': `\\documentclass{article}\n\\setmainlanguage${run}x\n\\renewcommand${run}\\thesection${run}x\n\\begin{document}\nText.\n\\end{document}\n` }, 'main.tex'),
    '\\section': () => parseDocument(doc(`\\section${run}x\n\\section*${run}[${run}x`), 'main.tex'),
    '\\begin{restatable}': () => parseDocument(doc(`\\begin{restatable}${run}x`), 'main.tex'),
    'a .bib accent': () => parseBib(`@misc{k, title = {Caf\\'${run}! and \\'${run}{${run}!}}`),
    'a table': () => parseTabular(`\\rowcolors${run}x\\begin{tabular}{ll}\\multirow${run}x & \\rotatebox${run}x \\\\ \\cmidrule${run}x c & \\cellcolor${run}x \\\\ \\end{tabular}`),
    '\\bibitem': () => analyzeProject(doc(`\\begin{thebibliography}{9}\\bibitem${run}x\\end{thebibliography}`), 'main.tex'),
    'a heading about AI': () => analyzeProject(doc(`\\section{AI${run}工具${run}x}\nText.`), 'main.tex'),
    'an identifier': () => [fromText(`arxiv${run}x`), fromText(`pmid${run}x`), fromText(`isbn${run}x`), normalizeArxiv(`arxiv${run}:${run}x`)],
    '\\def': () => parsePreamble(`\\documentclass{article}\n\\def\\a${run}x\n\\def${run}\\figurename${run}x`),
    // And those that begin with white space and were tried from every character of a run (`\s+and\s+`, `\s*,\s*`, `[\s.:]+$`): 60 ms for 6,000 spaces.
    'a .bib name list': () => parseBib(`@misc{k, author = {Marlow${run}x and Quill${run}, T${run}x}, title = {T${run}x}, pages = {1${run}x}}`),
    'an import, RIS': () => parseCitations(`TY  - JOUR\nTI  - T\nAU  - Marlow${run}x\nSP  - 1${run}x\nER  - \n`, { filename: 'a.ris' }),
    'an import, BibTeX': () => parseCitations(`@misc{${run}x y, title={T}}\n@misc{k, author={A${run}x}, pages={1${run}x}, title={T${run}x}}`, { filename: 'a.bib' }),
    'a heading that ends in spaces': () => analyzeProject(doc(`\\section{Intro${run}x}\nText.\n\\begin{abstract}\\textbf{Abstract${run}x} Words.\\end{abstract}`), 'main.tex'),
    'a letter, 主编 and section headings': () => parseReviews(`主编${run}x\nMajor comments${run}x\nComments to the authors${run}x\nReviewer 1:\n1. A point.`),
  }
  // Read as before: names about "and" and commas, page ranges, a heading's trailing marks.
  const names = parseBib('@misc{k, author = {Marlow ,  Edith   and\tQuill, T. and {Estuary and Tide Board} and others}, title = {T}}')
  const first = names instanceof Map ? names.get('k') : names.k ?? names[0]
  assert.deepEqual([first.authors, first.authorText], [['Marlow', 'Quill', 'Estuary', 'Board', 'others'], 'Marlow , Edith; Quill, T.; Estuary; Tide Board; others'])
  assert.deepEqual(parseCitations('TY  - JOUR\nTI  - Wheels\nAU  - Marlow, Edith\nSP  - 1 \u2013 20\nER  - \n', { filename: 'a.ris' }).items.map(item => item.pages), ['1-20'])
  for (const [label, read] of Object.entries(hostile)) quick(label, read)
  // A figure of thousands of panels: its text was made anew for each, and read to its end for each that never closes (12 s for a megabyte).
  assert.deepEqual(floatCaption('\\begin{minipage}\\caption{inner}\\end{minipage}\\caption{Outer}\\begin{subfigure}\\caption{open}'), { value: 'Outer', start: 54, end: 59, commandStart: 45, after: 60 })
  assert.equal(quick('a figure of 60,000 panels that never close', () => floatCaption(megabyte('\\begin{minipage}'))), null)
  assert.equal(quick('a figure of 30,000 panels', () => floatCaption(`${megabyte('\\begin{minipage}x\\end{minipage}')}\\caption{C}`)).value, 'C')
})
