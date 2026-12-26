import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { compose, officialSet } from '../lib/agent/playbooks.mjs'
import { checkMarginNote, citationCommands, editorialBrief, preprintIds, surveyReadback } from '../lib/agent/editorial.mjs'
import { citationVersion } from '../lib/agent/citation-version.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

test('turn-level routing honors language, scope, replacement and opt-out', () => {
  const topics = task => editorialBrief(officialSet, task).map(r => r.topic)
  assert.deepEqual(topics({ text: '给这篇综述加批注' }), ['survey', 'comments', 'cite'])
  assert.deepEqual(topics({ text: 'Write a literature review' }), ['survey', 'cite'])
  assert.deepEqual(topics({ text: 'Prepare a questionnaire for survey respondents' }), [])
  assert.deepEqual(topics({ text: 'Insert a paragraph break' }), [])
  assert.deepEqual(topics({ kind: 'review', text: 'Review this survey' }), [])
  assert.deepEqual(topics({ text: '核对这条引用' }), ['cite'])
  const set = compose([{ layer: 'project', plugins: [{ name: 'desk', playbooks: [
    { name: 'survey', body: 'Use the lab taxonomy.' }, { name: 'comments', disabled: true }, { name: 'cite', disabled: true },
  ] }] }])
  assert.deepEqual(editorialBrief(set, { text: 'Comment on the survey' }), [{ topic: 'survey', layer: 'project', guidance: 'Use the lab taxonomy.' }])
  assert.equal(checkMarginNote(set, { kind: 'comment' }, { text: 'x'.repeat(300) }), null)
})

const draft = String.raw`\documentclass{article}
\title{A Survey of {Cell} Counting}
\begin{document}
\begin{abstract}We compare two sampling methods.\end{abstract}
\section{Unit of analysis}
% \cite{ignored}
\begin{figure}\caption{Image sampling}\label{fig:cells}\end{figure}
\begin{table*}\caption{Counts}\label{tab:cells}\end{table*}
\end{document}`

test('first-pass questions use the paper itself and skip partial manuscripts', () => {
  assert.equal(surveyReadback(draft).length, 3)
  assert.deepEqual(surveyReadback(draft.replace('% ', '\\cref{fig:cells,tab:cells} ')), [])
  assert.deepEqual(surveyReadback(draft.replace('Unit of analysis', '\\input{other}')), [])
  assert.deepEqual(surveyReadback(draft.replace('A Survey of {Cell} Counting', 'Counting cells')), [])
  assert.deepEqual(preprintIds('refs.bib', '@article{x, journal={arXiv preprint arXiv:2611.99999}}\n@inproceedings{y, booktitle={Test Conference}, eprint={2611.99997}}'), ['2611.99999'])
  assert.deepEqual(preprintIds('main.tex', '\\begin{filecontents}{main.bib}\n@misc{x, eprint={2611.99999}}\n\\end{filecontents}'), ['2611.99999'])
  assert.deepEqual(preprintIds('main.tex', '\\bibitem{a} See https://arxiv.org/abs/2611.99998v2.'), ['2611.99998'])
  assert.deepEqual(preprintIds('refs.bib', '@misc{x, doi={10.48550/arXiv.2611.99998}}'), ['2611.99998'])
})

test('survey prompts ask about unsupported rankings and foreground rules without claiming an overlap', () => {
  const paper = draft.replace('% ', '\\cref{fig:cells,tab:cells} ')
    .replace('We compare two sampling methods.', 'Grid A gives the best estimate.')
    .replace('Counts', 'Counts are not directly comparable.')
  const nodes = '\\node at (0,0) {Grid A};'
  const guide = '\\draw[gray, dashed] (-1,0) -- (1,0);'
  const figure = body => paper.replace('Image sampling', '\\begin{tikzpicture}' + body + '\\end{tikzpicture}')
  assert.match(surveyReadback(paper).join(' '), /shared benchmark/)
  assert.equal(surveyReadback(figure(guide + nodes)).length, 1)
  assert.match(surveyReadback(figure(nodes + guide)).join(' '), /cross any labels/)
  assert.deepEqual(surveyReadback(paper.replace('not directly comparable', 'directly comparable')), [])
})

async function project(t, env = {}) {
  const app = await boot(env)
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('desk@example.com', 'Desk')
  const { data: { id } } = await user.post('/api/projects', { name: 'Test', template: 'blank' })
  const root = '/api/projects/' + id
  const agent = async name => {
    const { data: { token } } = await user.post('/api/tokens', { name, scope: 'agent', projectId: id })
    return new Miraleaf({ url: app.base, project: id, token })
  }
  return { app, user, root, agent }
}

test('a handoff re-reads linked comments and keeps identities, edits and decisions separate', async t => {
  const { user, root, agent } = await project(t)
  const writer = (await agent('Writer')).project()
  const reader = (await agent('Reader')).project()
  const ask = async (text, handoff) => (await user.post(root + '/agent/messages', { text, handoff })).data.queued
  const first = await reader.takeRequest(await ask('Comment on this survey'))
  assert.deepEqual(first.editorial.map(r => r.topic), ['survey', 'comments', 'cite'])
  const note = { path: 'main.tex', quote: 'Start writing here', text: 'A'.repeat(350) }
  // A long note can be intentional. No duplicate is posted on a retry.
  await assert.rejects(reader.call('add_comment', note), e => e.status === 422)
  assert.equal((await reader.comments()).length, 0)
  const { commentId } = await reader.call('add_comment', { ...note, text: 'Which sample?' })
  await reader.finishRequest(first.requestId, { text: 'One question.' })
  const pending = await ask('Take a look.', first.requestId)
  await reader.call('reply_comment', { comment_id: commentId, text: 'The second field, I think.' })
  const next = await writer.takeRequest(pending)
  assert.equal(next.discussion[0].commentId, commentId)
  assert.match(next.discussion[0].messages.at(-1), /Reader.*second field/)
  assert.equal(next.discussion[0].resolved, false)
  await writer.call('reply_comment', { comment_id: commentId, text: note.text, detailed: true })
  const proposal = await writer.call('propose_edit', { path: 'main.tex', content: draft, rationale: 'Define the sample.', comment_id: commentId })
  assert.equal(proposal.readerQuestions.length, 3)
  assert.equal((await writer.comments())[0].resolved, false)
  assert.match((await writer.read('main.tex')).content, /Start writing here/)
})

test('built-in prompts get scoped guidance without changing user history', async t => {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const { user, root } = await project(t, { MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  for (const text of ['请起草综述', 'Fix the spelling']) {
    llm.queue({ final: 'Done' })
    assert.equal((await user.post(root + '/agent/messages', { text })).status, 202)
    const state = await waitFor(async () => {
      const { data } = await user.get(root + '/agent')
      return !data.busy && data.messages.at(-1)?.role === 'assistant' && data
    })
    assert.equal(state.messages.at(-2).content.text, text)
    assert.equal(JSON.stringify(llm.requests.at(-1).body.messages.at(-1)).includes('Miraleaf · survey'), text.includes('综述'))
  }
})

const preprint = { kind: 'paper', title: 'Partitioning Iris Tiles by Angle', authors: ['Livia Finch'], ids: { arxiv: '2607.99999' }, date: '2026-07' }
const record = { ...preprint, type: 'conference', venue: 'Proceedings of the Test Geometry Conference', date: '2026-11', pages: '1-9', ids: { doi: '10.5555/geometry.9999' } }

test('the resolver distinguishes unavailable, ambiguous and unmatched versions', async () => {
  const status = async result => (await citationVersion({ lookupPublished: async () => result }, preprint)).check.status
  assert.equal(await status({ found: false, failures: ['timeout'] }), 'unavailable')
  assert.equal(await status({ found: false }), 'not_found')
  assert.equal(await status({ found: true, record: { ...record, authors: ['Helen Eaves'] } }), 'ambiguous')
  assert.equal(await status({ found: true, record: { ...record, venue: 'arXiv' } }), 'ambiguous')
})

test('citation prefers proceedings or journal, upgrades an old key by proposal and leaves the library alone', async t => {
  const { app, user, root, agent } = await project(t)
  const sdk = await agent('Editor')
  const paper = sdk.project()
  const { library } = app.services
  library.resolve = async () => preprint
  library.lookupPublished = async () => ({ found: true, record, via: 'proceedings' })
  const answer = await paper.call('lookup_reference', { arxiv: preprint.ids.arxiv })
  assert.match(answer.candidates[0].bibtex, /^@inproceedings/)
  assert.equal(answer.candidates[0].venue, record.venue)
  const byUrl = await paper.call('lookup_reference', { query: 'https://arxiv.org/abs/' + preprint.ids.arxiv })
  assert.equal(byUrl.candidates[0].publication.status, 'published')
  const byDoi = await paper.call('lookup_reference', { doi: '10.48550/arXiv.' + preprint.ids.arxiv })
  assert.equal(byDoi.candidates[0].publication.status, 'published')
  library.search = async () => [
    { title: preprint.title, authors: preprint.authors, arxiv: preprint.ids.arxiv },
    { title: preprint.title, authors: preprint.authors, venue: record.venue, doi: record.ids.doi },
  ]
  const byTitle = await paper.call('lookup_reference', { query: preprint.title })
  assert.equal(byTitle.candidates.length, 1)
  assert.equal(byTitle.candidates[0].doi, record.ids.doi)
  const { item } = await sdk.library.add({ arxiv: preprint.ids.arxiv })
  const proposed = await paper.call('create_file', { path: 'refs.bib', rationale: 'Old entry', content: '@article{keep, title={Partitioning Iris Tiles by Angle}, journal={arXiv preprint arXiv:2607.99999}, year={2026}}\n' })
  assert.deepEqual(proposed.preprintsToVerify.arxiv, [preprint.ids.arxiv])
  await user.post(root + '/file-proposals/' + proposed.proposalId + '/accept', { hunk: 'all' })
  const result = await paper.cite([item.id])
  assert.equal(result.command, '\\cite{keep}')
  assert.match(result.diff, /^\+@inproceedings\{keep,/m)
  assert.match(result.diff, /booktitle\s*= \{Proceedings of the Test Geometry Conference/)
  assert.equal(result.publicationChecks[0].status, 'published')
  assert.match((await paper.read('refs.bib')).content, /arXiv preprint/)
  assert.notEqual((await sdk.library.item(item.id)).venue, record.venue)
  const article = { ...record, type: 'article', title: 'Iris Tiles Under Soft Lighting', venue: 'Journal of Test Geometry', volume: '7', ids: { doi: '10.5555/geometry.9998' } }
  library.lookupPublished = async () => ({ found: true, record: article })
  library.resolve = async () => ({ ...preprint, title: article.title, ids: { arxiv: '2607.99998' } })
  const journal = (await sdk.library.add({ arxiv: '2607.99998' })).item
  const cited = await paper.cite([journal.id])
  assert.match(cited.diff, /^\+@article/m)
  assert.match(cited.diff, /journal\s*= \{Journal of Test Geometry/)
})

test('a biblatex draft is checked for incompatible citation commands before compilation', () => {
  const tex = '\\usepackage[backend=biber]{biblatex}\n\\begin{document}\\citet{a} \\citep{b} \\end{document}'
  assert.equal(citationCommands(tex).length, 2)
  assert.deepEqual(citationCommands(tex.replace('backend=biber', 'backend=biber,natbib=true')), [])
  assert.deepEqual(citationCommands(tex.replace('biblatex', 'natbib')), [])
  assert.deepEqual(citationCommands(tex.replace('\\begin', '\\let\\citet\\textcite\n\\newcommand{\\citep}{\\parencite}\n\\begin')), [])
})
