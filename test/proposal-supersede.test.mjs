import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { callTool } from '../lib/agent/tools.mjs'
import { placeProposals } from '../shared/proposal-place.js'

// An agent asked twice to change a paragraph proposes twice. The second proposal takes the place of the first on the
// lines both rewrite, so the paragraph carries one pending rewriting — drawn together in place, the two would show
// what both add, and the paragraph would read longer with every request.
const LONG = 'Rubric benchmarks give such specifications through hierarchical rubrics, which make failures inspectable, although building the evaluators is costly.'
const PAPER = [
  '\\section{Summary}',
  '',
  LONG,
  '',
  '\\section{Setup}',
  '',
  'We use three papers and one seed for every condition in the study.',
  '',
  '\\section{Closing}',
  '',
  'The work ends here.',
  '',
].join('\n')

test('an agent\'s new proposal replaces what it proposed for the same lines before', async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const bob = client(app.base)
    const aliceUser = await alice.register('alice-supersede@example.com', 'Alice')
    await bob.register('bob-supersede@example.com', 'Bob')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Supersede', template: 'paper' })
    const { data: { token } } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
    await bob.post(`/api/invites/${token}/accept`)
    assert.equal((await alice.post(`/api/projects/${projectId}/files`, { path: 'summary.tex', content: PAPER })).status, 201)
    const file = (await alice.get(`/api/projects/${projectId}`)).data.files.find(entry => entry.path === 'summary.tex')
    const ctx = { projectId, user: aliceUser, services: app.services, context: () => null, thread: () => null }
    const call = async (name, input = {}, context = ctx) => {
      const result = await callTool(name, input, context)
      assert.equal(result.isError, false, result.text)
      return JSON.parse(result.text)
    }
    const open = async () => (await alice.get(`/api/projects/${projectId}/proposals?status=open`)).data
    const statusOf = id => app.services.sql.get('SELECT status FROM proposals WHERE id=?', id).status
    const words = text => text.trim().split(/\s+/).length

    // First request: the paragraph with qualifications added (longer).
    const longer = `${LONG.slice(0, -1)}, and they are bound to the papers their authors chose.`
    const first = await call('propose_edit', { path: 'summary.tex', rationale: 'Qualify the claim.', edits: [{ old_text: LONG, new_text: longer }] })
    assert.equal(first.replaces, undefined)

    // Second request, "shorter": written against the file, which still holds the first text.
    const shorter = 'Rubric benchmarks specify this through hierarchical rubrics, but the evaluators are costly to build.'
    const second = await call('propose_edit', { path: 'summary.tex', rationale: 'Shorter.', edits: [{ old_text: LONG, new_text: shorter }] })
    assert.deepEqual(second.replaces, [first.proposalId])
    assert.equal(statusOf(first.proposalId), 'superseded')
    let list = await open()
    assert.deepEqual(list.map(proposal => proposal.id), [second.proposalId])
    // What the page now shows for the paragraph is the shorter text, not both.
    const placed = placeProposals(list, PAPER, 'summary.tex').filter(item => !item.hidden)
    assert.equal(placed.length, 1)
    assert.ok(words(placed[0].added) < words(LONG))
    // A superseded proposal is neither accepted nor rejected: nobody refused it, and it cannot be settled any more.
    assert.equal(app.services.sql.get("SELECT COUNT(*) AS n FROM ai_use WHERE target=? AND action='rejected'", first.proposalId).n, 0)
    assert.equal((await alice.post(`/api/projects/${projectId}/proposals/${first.proposalId}/accept`, { hunk: 'all' })).status, 409)

    // A proposal of two hunks loses only the hunk the new one rewrites.
    const setup = 'We use three papers and one seed for every condition in the study.'
    const two = await call('propose_edit', { path: 'summary.tex', rationale: 'Two places.', edits: [{ old_text: setup, new_text: 'We use three papers and one seed per condition.' }, { old_text: 'The work ends here.', new_text: 'The work ends here, for now.' }] })
    assert.equal(two.hunks, 2)
    assert.equal(two.replaces, undefined)
    const again = await call('propose_edit', { path: 'summary.tex', rationale: 'Closing once more.', edits: [{ old_text: 'The work ends here.', new_text: 'This closes the work.' }] })
    assert.deepEqual(again.replaces, [`${two.proposalId} (1 hunk of it)`])
    list = await open()
    const kept = list.find(proposal => proposal.id === two.proposalId)
    assert.equal(kept.hunks.length, 1)
    assert.match(kept.hunks[0].added[0], /per condition/)

    // A collaborator's suggestion on the same paragraph is theirs: an agent's proposal does not withdraw it,
    // and of the two the page draws the newer one.
    const suggested = PAPER.replace(LONG, LONG.replace('although building', 'though building'))
    const { data: bobs } = await bob.post(`/api/projects/${projectId}/proposals`, { fileId: file.id, proposed: suggested, rationale: 'Wording.' })
    const third = await call('propose_edit', { path: 'summary.tex', rationale: 'Shorter still.', edits: [{ old_text: LONG, new_text: 'Rubric benchmarks specify this, at a cost.' }] })
    assert.deepEqual(third.replaces, [second.proposalId])
    list = await open()
    assert.ok(list.some(proposal => proposal.id === bobs.id))
    const shown = placeProposals(list, PAPER, 'summary.tex')
    assert.equal(shown.find(item => item.proposal.id === bobs.id).hidden, true)
    assert.equal(shown.find(item => item.proposal.id === third.proposalId).hidden, false)

    // Proposals that answer different comment threads are two answers: both stay.
    const at = PAPER.indexOf('three papers')
    const thread = async content => (await bob.post(`/api/projects/${projectId}/comments`, { fileId: file.id, start: at, end: at + 12, quote: 'three papers', content })).data
    const [one, other] = [await thread('Which papers?'), await thread('Why one seed?')]
    // (What is still proposed for that sentence is settled first.)
    for (const proposal of await open()) if (proposal.id !== bobs.id && proposal.id !== third.proposalId) await alice.post(`/api/projects/${projectId}/proposals/${proposal.id}/reject`, { hunk: 'all' })
    const forOne = await call('propose_edit', { path: 'summary.tex', rationale: 'Name them.', comment_id: one.id, edits: [{ old_text: setup, new_text: setup.replace('three papers', 'the three controlled papers') }] })
    const forOther = await call('propose_edit', { path: 'summary.tex', rationale: 'Say why.', comment_id: other.id, edits: [{ old_text: setup, new_text: setup.replace('one seed', 'one seed (the budget allows no more)') }] })
    assert.equal(forOther.replaces, undefined)
    assert.equal(statusOf(forOne.proposalId), 'open')
    // The same thread answered again: the later answer stands.
    const forOneAgain = await call('propose_edit', { path: 'summary.tex', rationale: 'Name them, shorter.', comment_id: one.id, edits: [{ old_text: setup, new_text: setup.replace('three papers', 'the controlled papers') }] })
    assert.deepEqual(forOneAgain.replaces, [forOne.proposalId])
    assert.equal(statusOf(forOther.proposalId), 'open')
    // The thread whose only answer was replaced by a newer answer is not marked as refused, and stays open.
    const threads = (await alice.get(`/api/projects/${projectId}/comments`)).data
    assert.equal(threads.find(item => item.id === one.id).resolved, false)
    assert.deepEqual(threads.find(item => item.id === one.id).proposals.map(proposal => proposal.status).sort(), ['open', 'superseded'])

    // Two additions at one place are two additions.
    const end = await call('propose_edit', { path: 'summary.tex', rationale: 'Add a line.', edits: [{ old_text: '\\section{Closing}\n', new_text: '\\section{Closing}\n\nA first added line.\n' }] })
    const end2 = await call('propose_edit', { path: 'summary.tex', rationale: 'Add another.', edits: [{ old_text: '\\section{Closing}\n', new_text: '\\section{Closing}\n\nA second added line.\n' }] })
    assert.equal(end2.replaces, undefined)
    assert.equal(statusOf(end.proposalId), 'open')

    // The proposal that stands is accepted as any other.
    const accepted = await alice.post(`/api/projects/${projectId}/proposals/${third.proposalId}/accept`, { hunk: 'all' })
    assert.equal(accepted.status, 200)
    assert.match((await alice.get(`/api/projects/${projectId}/files/${file.id}/raw`)).data.toString(), /Rubric benchmarks specify this, at a cost\./)
  } finally { await app.close() }
})
