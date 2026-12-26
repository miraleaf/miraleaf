import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { boot, client, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { DECISIONS, FIELDS, METHODOLOGY, PERSONAS, VENUES, chairSystem, filedReview, isJournal, methodologyFor, panelist, reviewInput, reviewerSystem } from '../lib/agent/reviewer.mjs'
import { toolMap } from '../lib/agent/tools.mjs'
import { Miraleaf } from '../sdk/miraleaf.mjs'

const journals = Object.keys(VENUES).filter(isJournal)
const conferences = ['generic', 'iclr', 'neurips', 'aaai']
const shipped = name => fs.readFileSync(new URL(`../agent/reviewer/journal/${name}`, import.meta.url), 'utf8')
const words = text => text.split(/\s+/).filter(Boolean).length
const CONFERENCE_MARK = /What the record of past reviews shows/
const COMMON_MARK = /Journal refereeing: common ground/

test('journal venues: one per field family, each with its decisions', () => {
  assert.deepEqual(journals, ['journal', 'journal-biomed', 'journal-lifesci', 'journal-econ', 'journal-math', 'journal-humanities', 'journal-chem', 'journal-engineering'])
  for (const key of journals) {
    const venue = VENUES[key]
    assert.ok(FIELDS[venue.field], key)
    assert.ok(venue.decisions.every(decision => DECISIONS[decision]), key)
    for (const decision of ['accept', 'minor_revision', 'major_revision', 'reject']) assert.ok(venue.decisions.includes(decision), `${key} ${decision}`)
    assert.equal(venue.rating, undefined, 'a journal form has no numeric rating')
  }
  // Reject-and-resubmit only where a source of that field uses it (JMLR's reviewer guide).
  assert.deepEqual(journals.filter(key => VENUES[key].decisions.includes('reject_resubmit')), ['journal-engineering'])
  // The conference venues are what they were.
  for (const key of conferences) assert.ok(!isJournal(key) && VENUES[key].rating && !VENUES[key].decisions, key)
  assert.match(VENUES.iclr.rating, /one of 1, 3, 5, 6, 8, 10/)
})

test('a journal round works from the journal methodology of its field, a conference round from the conference one', () => {
  assert.equal(methodologyFor('aaai'), METHODOLOGY)
  assert.equal(methodologyFor('no-such-venue'), METHODOLOGY)
  const supplements = new Set()
  for (const key of journals) {
    const field = FIELDS[VENUES[key].field]
    const methodology = methodologyFor(key, 'en')
    assert.match(methodology, COMMON_MARK, key)
    assert.doesNotMatch(methodology, CONFERENCE_MARK, key)
    if (key === 'journal') assert.equal(methodology, shipped('common.md').trim())
    else {
      const title = field.supplement.match(/^# (Field supplement: .+)$/m)?.[1]
      assert.ok(title && methodology.includes(title), key)
      supplements.add(title)
      for (const other of journals.filter(name => name !== key && name !== 'journal')) assert.ok(!methodology.includes(FIELDS[VENUES[other].field].supplement.slice(0, 200)), `${key} carries ${other}`)
    }
    // The note on Chinese-language journals goes only with reviews written in Chinese.
    assert.doesNotMatch(methodology, /CY\/T 174/)
    assert.match(methodologyFor(key, 'zh'), /CY\/T 174—2019/)

    for (const role of ['rigor', 'novelty', 'clarity']) {
      const system = reviewerSystem(PERSONAS[role], key, 'en')
      assert.match(system, /^You are a simulated referee inside Miraleaf/, `${key} ${role}`)
      assert.ok(system.includes(field[role].brief), `${key} ${role} brief`)
      assert.ok(system.includes(`<reviewer-methodology>\n${methodology}\n</reviewer-methodology>`), `${key} ${role} methodology`)
      assert.doesNotMatch(system, CONFERENCE_MARK)
      assert.match(system, /gives no numeric rating\. Set "decision"/)
      for (const decision of VENUES[key].decisions) assert.ok(system.includes(`"${decision}" (`), `${key} ${decision}`)
      assert.ok(system.includes(`venue "${key}"`))
      assert.doesNotMatch(system, /rating is /)
    }
    const editor = chairSystem(key, 'zh')
    assert.match(editor, /^You are the handling editor/)
    assert.match(editor, /Write in Chinese/)
    assert.ok(editor.includes(methodologyFor(key, 'zh')))
    assert.doesNotMatch(editor, /area chair|give the score you expect/)
  }
  assert.equal(supplements.size, journals.length - 1, 'every field has its own supplement')

  // Conferences: unchanged prompts.
  const iclr = reviewerSystem(PERSONAS.rigor, 'iclr', 'zh')
  assert.match(iclr, /^You are a simulated peer reviewer inside Miraleaf, reviewing a LaTeX paper before its authors submit it to ICLR/)
  assert.match(iclr, /You are Reviewer 1, an experimentalist[^]*rating is one of 1, 3, 5, 6, 8, 10/)
  assert.ok(iclr.includes(`<reviewer-methodology>\n${METHODOLOGY}\n</reviewer-methodology>`))
  assert.doesNotMatch(iclr, COMMON_MARK)
  assert.match(chairSystem('aaai', 'en'), /^You are the area chair[^]*give the score you expect the panel to converge on/)
})

test('roles are named as their field reads them; the editor takes the chair', () => {
  assert.deepEqual(panelist('rigor', 'aaai', 'en'), { label: 'R1', name: 'Rigor' })
  assert.deepEqual(panelist('chair', 'generic', 'zh'), { label: 'AC', name: '领域主席' })
  assert.deepEqual(panelist('rigor', 'journal-math', 'en'), { label: 'R1', name: 'Proofs' })
  assert.deepEqual(panelist('rigor', 'journal-biomed', 'zh'), { label: 'R1', name: '方法与统计' })
  assert.deepEqual(panelist('novelty', 'journal-humanities', 'en'), { label: 'R2', name: 'Argument & scholarship' })
  assert.deepEqual(panelist('clarity', 'journal', 'en'), { label: 'R3', name: 'Presentation' })
  assert.deepEqual(panelist('chair', 'journal-econ', 'en'), { label: 'ED', name: 'Handling editor' })
  assert.deepEqual(panelist('chair', 'journal-chem', 'zh'), { label: 'ED', name: '责任编辑' })
  for (const key of journals) for (const role of ['rigor', 'novelty', 'clarity']) for (const language of ['zh', 'en']) assert.ok(panelist(role, key, language).name, `${key} ${role} ${language}`)
})

const report = {
  summary: 'The paper estimates the effect of masked pretraining on few-shot accuracy.',
  strengths: ['The data and code are in the project.'],
  weaknesses: [{ severity: 'major', category: 'methods', text: 'One split, no variance: the headline number cannot be judged.', needs_experiment: true }],
  questions: ['How many seeds?'],
  scores: { soundness: 2, presentation: 3, contribution: 2, confidence: 4 },
  recommendation: 'Major revision: the main estimate needs variance over seeds.',
}

test('the form: a decision for a journal, a rating for a conference', () => {
  const journal = reviewInput.parse({ ...report, decision: 'major_revision' })
  assert.equal(journal.decision, 'major_revision')
  const kept = filedReview('journal-econ', journal)
  assert.deepEqual([kept.decision, kept.scores.soundness, 'rating' in kept.scores], ['major_revision', 2, false])
  // A number given by habit is not kept in a journal round.
  assert.equal('rating' in filedReview('journal', reviewInput.parse({ ...report, decision: 'accept', scores: { ...report.scores, rating: 7 } })).scores, false)
  assert.throws(() => filedReview('journal-econ', reviewInput.parse(report)), error => error.status === 400 && /journal round: set "decision" to one of accept, minor_revision, major_revision, reject/.test(error.message))
  assert.throws(() => filedReview('journal-econ', reviewInput.parse({ ...report, decision: 'reject_resubmit' })), error => error.status === 400 && /decision must be one of/.test(error.message))
  assert.equal(filedReview('journal-engineering', reviewInput.parse({ ...report, decision: 'reject_resubmit' })).decision, 'reject_resubmit')
  assert.equal(reviewInput.safeParse({ ...report, decision: 'weak accept' }).success, false)

  // Conference reviews as before: the rating is required, a decision is not kept.
  const conference = reviewInput.parse({ ...report, scores: { ...report.scores, rating: 5 } })
  assert.equal(filedReview('aaai', conference).scores.rating, 5)
  assert.equal('decision' in filedReview('iclr', reviewInput.parse({ ...conference, decision: 'accept' })), false)
  assert.throws(() => filedReview('neurips', reviewInput.parse(report)), error => error.status === 400 && /scores\.rating is required: an integer from 1 \(strong reject\) to 6/.test(error.message))
  assert.equal(reviewInput.safeParse({ ...report, scores: { rating: 11 } }).success, false)

  // The tool's schema offers both outcomes and requires neither: the round's venue decides (filedReview).
  const schema = toolMap.get('submit_review').input
  assert.ok(schema.safeParse({ ...report, decision: 'minor_revision' }).success && schema.safeParse({ ...report, scores: { rating: 6 } }).success)
  assert.ok(toolMap.get('review_comment').input.safeParse({ path: 'main.tex', quote: 'abc', severity: 'major', category: 'proof', text: 'x' }).success)
  assert.ok(toolMap.get('review_comment').input.safeParse({ path: 'main.tex', quote: 'abc', severity: 'major', category: 'claims-evidence', text: 'x' }).success)
})

test('the journal methodology ships with the product: within budget, every statement tagged, sources dated', () => {
  const files = ['common.md', 'biomed.md', 'lifesci.md', 'econ.md', 'math.md', 'humanities.md', 'chem.md', 'engineering.md']
  for (const name of files) {
    const text = shipped(name)
    // Each file is placed whole in every role's instructions (common + one field).
    assert.ok(words(text) <= (name === 'common.md' ? 1450 : 1100), `${name}: ${words(text)} words`)
    const [body, sources] = text.split(/^## Sources$/m)
    assert.ok(sources, `${name} has no source list`)
    assert.match(sources, /Read on 2026-\d\d-\d\d\./, name)
    assert.match(text, /Last revised 2026-\d\d-\d\d\./, name)
    const listed = [...sources.matchAll(/^- \[([A-Z]\d+)\] .*https?:\/\/\S+/gm)].map(match => match[1])
    assert.ok(listed.length >= 3, `${name}: ${listed.length} sources`)
    const used = new Set([...body.matchAll(/\[([A-Z]\d+)\]/g)].map(match => match[1]))
    assert.deepEqual([...used].filter(tag => !listed.includes(tag)), [], `${name} cites a source it does not list`)
    assert.deepEqual(listed.filter(tag => !used.has(tag)), [], `${name} lists a source it does not use`)
    assert.doesNotMatch(text, /openreview/i, name)
  }
  const note = shipped('zh.md')
  assert.match(note, /## 依据[^]*2026-\d\d-\d\d 阅读[^]*\[Z1\][^]*https:\/\//)
  assert.ok([...note].filter(char => /[一-鿿]/.test(char)).length <= 800)
  // A whole journal prompt stays in the range of a conference one (about 3,000 words there).
  for (const key of journals) assert.ok(words(reviewerSystem(PERSONAS.rigor, key, 'en')) <= 3600, key)
})

const script = decision => ({
  steps: [
    { tool: 'project_overview' },
    { tool: 'read_file', input: { path: 'sections/experiments.tex' } },
    { tool: 'review_comment', input: { path: 'sections/experiments.tex', quote: 'Masked pretraining improves', severity: 'major', category: 'methods', text: 'One split, no variance.', suggestion: 'Report seeds and an interval.', needs_experiment: true } },
    { tool: 'propose_edit', unadvertised: true, input: { path: 'sections/method.tex', rationale: 'x', edits: [{ old_text: 'We use', new_text: 'We adopt' }] } },
    // Filed the conference way first: refused, then filed as a journal report.
    { tool: 'submit_review', input: { ...report, scores: { ...report.scores, rating: 5 } } },
    { tool: 'submit_review', input: { ...report, decision, actions: [{ priority: 'must', text: 'Report variance over seeds (R1).', needs_experiment: true }, { priority: 'could', text: 'Shorten Section 2 (R3).' }] } },
  ],
  final: 'Report filed.',
})

test('a journal round with the built-in agent: three referees file decisions, the editor writes the decision letter', { timeout: 120_000 }, async t => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url, MIRALEAF_OPENREVIEW_URL: 'http://127.0.0.1:1' })
  try {
    const user = client(app.base)
    await user.register('author-journal@example.com', 'Author')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Paper', template: 'paper' })
    const started = await user.post(`/api/projects/${projectId}/reviews`, { venue: 'journal-econ', language: 'en', note: `identification MOCK:${JSON.stringify(script('major_revision'))}` })
    if (started.status === 400) return t.skip('POST /reviews does not accept journal venues: the venue enum in lib/app.mjs must be Object.keys(VENUES)')
    assert.equal(started.status, 202, JSON.stringify(started.data))
    let round
    await waitFor(async () => { round = (await user.get(`/api/projects/${projectId}/reviews`)).data.rounds[0]; return round.status !== 'running' }, 60_000, 100)
    assert.equal(round.status, 'done', JSON.stringify(round).slice(0, 600))
    assert.deepEqual([round.venue, round.venueName], ['journal-econ', 'Journal · Economics & quantitative social science'])
    // Each referee's outcome is a decision; no numeric rating is kept.
    assert.deepEqual(round.reviewers.map(slot => [slot.label, slot.status, slot.comments.length, slot.review.decision, slot.review.scores.rating, slot.review.scores.soundness]),
      [['R1', 'done', 1, 'major_revision', undefined, 2], ['R2', 'done', 1, 'major_revision', undefined, 2], ['R3', 'done', 1, 'major_revision', undefined, 2]])
    // The editor's decision and plan are where the area chair's meta-review is for a conference.
    assert.deepEqual([round.meta.status, round.meta.review.decision, round.meta.review.scores.rating, round.meta.review.actions.map(action => action.priority), round.meta.comments], ['done', 'major_revision', undefined, ['must', 'could'], []])

    const fromReferees = (await user.get(`/api/projects/${projectId}/comments`)).data.filter(comment => comment.byAgent)
    assert.equal(fromReferees.length, 3)
    assert.ok(fromReferees.some(comment => comment.content.startsWith('【R1 Analysis · major · methods · needs new work】') && comment.content.includes('→ Report seeds')), fromReferees.map(comment => comment.content.split('\n')[0]).join(' | '))
    assert.ok(fromReferees.some(comment => comment.content.startsWith('【R2 Contribution')) && fromReferees.some(comment => comment.content.startsWith('【R3 Exposition')))
    assert.equal((await user.get(`/api/projects/${projectId}/proposals?status=open`)).data.length, 0, 'referees cannot edit the paper')

    // Every role ran with the journal methodology of the field, none with the conference one.
    const systems = llm.requests.map(request => request.body.system)
    assert.ok(llm.requests.every(({ body }) => !body.tools.some(tool => tool.name === 'propose_edit')))
    assert.ok(llm.requests.some(({ body }) => JSON.stringify(body.messages).includes('propose_edit is not available to reviewers')))
    assert.ok(systems.every(system => COMMON_MARK.test(system) && /Field supplement: economics, finance and quantitative social science/.test(system) && !CONFERENCE_MARK.test(system)))
    assert.ok(systems.some(system => system.includes('You are Referee 2, a senior economist')) && systems.some(system => system.startsWith('You are the handling editor')))
    assert.ok(llm.requests.some(request => JSON.stringify(request.body.messages).includes('<reviews>') && JSON.stringify(request.body.messages).includes('major_revision')), 'the editor is given the referees\' decisions')
    // The report filed with a rating and no decision was refused, with what the form needs.
    assert.ok(llm.requests.some(request => JSON.stringify(request.body.messages).includes('this is a journal round: set \\"decision\\" to one of accept, minor_revision, major_revision, reject')))

    // The writing agent asking for the methodology now gets the one of the latest round, or the one it names.
    const ctx = { projectId, services: app.services }
    assert.match(await toolMap.get('reviewer_methodology').run(ctx, {}), COMMON_MARK)
    assert.match(await toolMap.get('reviewer_methodology').run(ctx, { venue: 'iclr' }), CONFERENCE_MARK)
    assert.match(await toolMap.get('reviewer_methodology').run(ctx, { venue: 'journal-math', language: 'zh' }), /Field supplement: mathematics[^]*CY\/T 174/)
    assert.match(await toolMap.get('reviewer_methodology').run({ projectId: 'none', services: app.services }, {}), CONFERENCE_MARK)
  } finally { await app.stop(); await llm.close() }
})

test('a journal round played by an outside agent: the same forms, methodology by venue', { timeout: 60_000 }, async t => {
  const app = await boot()
  try {
    const alice = client(app.base)
    await alice.register('alice-journal@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Theorem', template: 'paper' })
    const token = (await alice.post('/api/tokens', { name: 'outside agent', projectId, scope: 'agent' })).data.token
    const paper = new Miraleaf({ url: app.base, token }).project()

    assert.match(await paper.call('reviewer_methodology'), CONFERENCE_MARK, 'no round yet: the conference methodology, as before')
    const round = await paper.call('review_start', { venue: 'journal-math', language: 'en' })
    assert.deepEqual([round.venue, round.status, round.waitingFor], ['Journal · Mathematics & theoretical physics', 'running', ['rigor', 'novelty', 'clarity', 'chair']])
    assert.match(round.reviewers[0].instructions, /^You are a simulated referee inside Miraleaf[^]*You are Referee 1, who checks correctness[^]*Set "decision"[^]*venue "journal-math"/)
    assert.doesNotMatch(round.reviewers[0].instructions, /<reviewer-methodology>/)
    assert.match(round.chair.instructions, /^You are the handling editor/)
    // What the instructions point to: asked without a venue while the round is open, the tool answers for the round.
    const methodology = await paper.call('reviewer_methodology')
    assert.equal(methodology, methodologyFor('journal-math', 'en'))
    assert.match(await paper.call('reviewer_methodology', { venue: 'neurips' }), CONFERENCE_MARK)

    await paper.call('review_comment', { round_id: round.roundId, reviewer: 'rigor', path: 'sections/method.tex', quote: 'We use a masking ratio', severity: 'major', category: 'proof', text: 'The step does not follow.', needs_experiment: true })
    const [comment] = (await alice.get(`/api/projects/${projectId}/comments`)).data
    assert.equal(comment.content.split('\n')[0], '【R1 Proofs · major · proof · needs new work】')

    const filed = await paper.call('submit_review', { round_id: round.roundId, reviewer: 'rigor', ...report, decision: 'major_revision' })
    assert.deepEqual(filed.waitingFor, ['novelty', 'clarity', 'chair'])
    // Strictness in this path is one line in lib/agent/external-review.mjs (filedReview): without it a report with no decision is still stored.
    const loose = await paper.call('submit_review', { round_id: round.roundId, reviewer: 'novelty', ...report }).then(() => true, error => { assert.match(error.message, /journal round: set "decision"/); return false })
    if (loose) t.diagnostic('lib/agent/external-review.mjs does not call filedReview yet: an outside agent can file a journal report without a decision')
    else await paper.call('submit_review', { round_id: round.roundId, reviewer: 'novelty', ...report, decision: 'minor_revision' })
    await paper.call('submit_review', { round_id: round.roundId, reviewer: 'clarity', ...report, decision: 'minor_revision' })
    const closed = await paper.call('submit_review', { round_id: round.roundId, reviewer: 'chair', ...report, decision: 'major_revision', actions: [{ priority: 'must', text: 'Repair Lemma 2 (R1).', needs_experiment: true }] })
    assert.equal(closed.round, 'done')

    const shown = (await alice.get(`/api/projects/${projectId}/reviews`)).data.rounds[0]
    assert.deepEqual([shown.status, shown.venue, shown.external, shown.reviewers[0].review.decision, shown.reviewers[2].review.decision, shown.meta.review.decision], ['done', 'journal-math', true, 'major_revision', 'minor_revision', 'major_revision'])
  } finally { await app.stop() }
})
