import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { boot, client } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { changedSentences, escapeTex, parseReviews, plainTex, responseLetter, responseTex } from '../shared/revision.js'
import { exportDocx } from '../shared/docx/index.js'

const has = command => spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0

const ELSEVIER = `Dear Dr. Example,

Thank you for submitting your manuscript. The reviewers recommend major revision.
Reviewer 2 raised concerns about the baselines that we ask you to address in particular.

Reviewer #1: The paper proposes a masked pretraining recipe for few-shot recognition.

Major comments:
1. The supervised baseline is trained for fewer epochs than the proposed method.
2. Table 1 reports a single run. In 2020 several papers showed that results vary across seeds.
Please report the standard deviation over at least three seeds.
3. The masking ratio of 0.75 is taken from Ito et al. without justification.

Minor comments:
1. Eq. (1): the normalisation should be by |M|, not N.
2. Figure 2 is never discussed in the text.

Reviewer #2:
- The related work misses contrastive few-shot methods.
- The claim "no inference cost" needs a measurement.
`

test('decision letters: reviewers and points along the letter\'s own headings and numbering', () => {
  const elsevier = parseReviews(ELSEVIER)
  assert.match(elsevier.letter, /^Dear Dr\. Example/)
  assert.match(elsevier.letter, /Reviewer 2 raised concerns/, 'a sentence that names a reviewer is not a heading')
  assert.deepEqual(elsevier.reviewers.map(reviewer => [reviewer.name, reviewer.points.length]), [['Reviewer 1', 6], ['Reviewer 2', 2]])
  assert.deepEqual(elsevier.reviewers[0].points.map(point => point.section), ['', 'Major comments', 'Major comments', 'Major comments', 'Minor comments', 'Minor comments'])
  assert.match(elsevier.reviewers[0].points[2].text, /^Table 1 reports[^]*In 2020 several papers[^]*three seeds\.$/, 'a line that starts with a year stays in its point')
  assert.equal(elsevier.reviewers[0].points[4].text, 'Eq. (1): the normalisation should be by |M|, not N.')

  const scholarOne = parseReviews(`Associate Editor
Comments to the Author:
Both referees find the idea interesting but the evaluation incomplete.

Referee: 1

Comments to the Author
(1) Novelty over MPR is unclear.
(2) The 5-way 1-shot setting is too narrow; add 5-shot.

Referee: 2

Comments to the Author
The manuscript is well written. I have two questions.

Comment 1: How was the evaluation split chosen?
Comment 2: Are the 600 episodes fixed across methods?
`)
  assert.deepEqual(scholarOne.reviewers.map(reviewer => [reviewer.name, Boolean(reviewer.editor), reviewer.points.map(point => point.text)]), [
    ['Associate Editor', true, ['Both referees find the idea interesting but the evaluation incomplete.']],
    ['Referee 1', false, ['Novelty over MPR is unclear.', 'The 5-way 1-shot setting is too narrow; add 5-shot.']],
    ['Referee 2', false, ['The manuscript is well written. I have two questions.', 'How was the evaluation split chosen?', 'Are the 600 episodes fixed across methods?']],
  ])

  // No numbering at all: one point per paragraph.
  const prose = parseReviews(`Reviewer #1 (Remarks to the Author):

This manuscript reports a small study. I enjoyed reading it.

My main concern is that the improvement is measured on one split only.

Reviewer #2 (Remarks to the Author):

The work is sound. Minor: the abstract should state the number of parameters.
`)
  assert.deepEqual(prose.reviewers.map(reviewer => reviewer.points.length), [2, 1])

  const chinese = parseReviews(`编辑部意见：请作者按审稿意见逐条修改，并提交修改说明。

审稿人1：
本文研究了掩码预训练在小样本识别中的作用，选题有一定意义。存在以下问题：
1、基线模型的训练轮数与所提方法不一致，比较不公平。
2、表1只报告了单次实验结果，建议给出多次实验的均值和标准差。

审稿专家二意见：
（1）摘要中“不增加推理开销”的说法缺少实验支撑。
（2）图2在正文中没有引用。
`)
  assert.deepEqual(chinese.reviewers.map(reviewer => [reviewer.name, Boolean(reviewer.editor), reviewer.points.length]), [['编辑部', true, 1], ['审稿人 1', false, 3], ['审稿人 2', false, 2]])
  assert.equal(chinese.reviewers[2].points[1].text, '图2在正文中没有引用。')

  // A report with no reviewer heading is one reviewer's.
  assert.deepEqual(parseReviews('1. First point.\n2. Second point.').reviewers.map(reviewer => [reviewer.name, reviewer.points.length]), [['Reviewer 1', 2]])
  assert.deepEqual(parseReviews('   \n').reviewers, [])
})

test('response letter: text that TeX would trip over is printed as written', () => {
  assert.equal(escapeTex('50% of A&B_c #1 {x} $y$ a^b ~ \\cmd'), '50\\% of A\\&B\\_c \\#1 \\{x\\} \\$y\\$ a\\textasciicircum{}b \\textasciitilde{} \\textbackslash{}cmd')
  // The letter is a document of its own: a reference prints as its number in the manuscript, a citation as author and year; by their key when the manuscript does not say.
  assert.equal(responseTex('We use $\\rho = 0.6$ (see \\ref{eq:loss} and \\cite{ito2022mpr}); 50% & more_less'), 'We use $\\rho = 0.6$ (see (eq:loss) and [ito2022mpr]); 50\\% \\& more\\_less')
  const known = { labels: { 'eq:loss': '1', 'sec:m': '2' }, cites: { ito2022mpr: 'Ito et al., 2022' } }
  assert.equal(responseTex(String.raw`See Eq.~\eqref{eq:loss} in Section~\ref{sec:m} and \cite{ito2022mpr,other}; $g_\phi$ & 5%.`, known), String.raw`See Eq.~(1) in Section~2 and [Ito et al., 2022; other]; $g_\phi$ \& 5\%.`)
  assert.equal(plainTex(String.raw`It is the count, i.e.\ the number of terms\,; cf.\@ $a\,b$.`), String.raw`It is the count, i.e. the number of terms ; cf. $a\,b$.`)
  // Formulas are quoted exactly as typed, braces and all.
  assert.equal(plainTex(String.raw`We mask $M \subseteq \{1,\dots,N\}$ with $|M| = \rho N$ as in~\cite{ito2022mpr} (Eq.~\eqref{eq:loss}, Section~\ref{sec:m}); 5\% of \textbf{all}.`, known), String.raw`We mask $M \subseteq \{1,\dots,N\}$ with $|M| = \rho N$ as in [Ito et al., 2022] (Eq. (1), Section 2); 5% of all.`)
  assert.equal(plainTex(String.raw`The loss is` + '\n' + String.raw`\begin{equation}` + '\n' + String.raw`  \mathcal{L} = \frac{1}{|M|}\sum_{i \in M} \lVert x_i \rVert_2^2 . \label{eq:loss}` + '\n' + String.raw`\end{equation}` + '\nwhere $M$ is the mask.'), 'The loss is\n' + String.raw`\mathcal{L} = \frac{1}{|M|}\sum_{i \in M} \lVert x_i \rVert_2^2 .` + '\nwhere $M$ is the mask.')
  assert.equal(plainTex('We use \\textbf{a ratio} of $\\rho$ as in~\\cite{ito2022mpr}, see Section~\\ref{sec:m}. % note'), 'We use a ratio of $\\rho$ as in [ito2022mpr], see Section (sec:m).')
  const round = {
    title: 'R1', journal: 'Pattern Letters', manuscript: 'PRL-1', opening: '', closing: '',
    reviewers: [{ name: 'Reviewer 1', points: [
      { label: 'R1.1', text: 'Why 50% & not more? See eq_1 {x} #3', response: 'We now report $n=3$ seeds.', changes: [{ path: 'sections/experiments.tex', location: 'Experiments', before: 'a gain of 7.2 points.', after: 'a gain of \\textbf{7.9} points~\\cite{ito2022mpr}.' }] },
      { label: 'R1.2', text: 'Second.', response: '', changes: [] },
    ] }],
  }
  const tex = responseLetter(round, { format: 'tex' })
  assert.match(tex, /\\reviewpoint\{Comment R1\.1\}\{Why 50\\% \\& not more\? See eq\\_1 \\\{x\\\} \\#3\}/)
  assert.match(tex, /\\changed\{Now\}\{change\}\{a gain of 7\.9 points \[ito2022mpr\]\.\}/)
  assert.match(tex, /no response written yet/)
  const md = responseLetter(round, { format: 'md' })
  assert.match(md, /\*\*Comment R1\.1\*\*\n\n> Why 50% & not more\?/)
  assert.match(md, /- Before: a gain of 7\.2 points\.\n- Now: a gain of 7\.9 points \[ito2022mpr\]\./)
  assert.match(responseLetter({ ...round, reviewers: [{ name: '审稿人 1', points: [{ label: 'R1.1', text: '表1只报告了单次实验结果，建议给出多次实验的均值和标准差。', response: '已补充。', changes: [] }] }] }, { format: 'txt' }), /审稿意见答复[^]*意见 R1\.1[^]*答复：已补充。/)
})

test('response letter as a Word file: its plain LaTeX form goes through the Word exporter', async () => {
  const round = { title: 'R1', journal: 'Pattern Letters', manuscript: 'PRL-1', opening: 'Dear Editor,\n\nThank you for the reviews.', closing: 'The authors', reviewers: [
    { name: 'Reviewer 1', points: [
      { label: 'R1.1', text: 'Is 50% of the gain due to A&B? The symbol x_i in {braces}.\n\nSecond paragraph.', response: 'We agree; see $\\rho = 0.6$ and 100% & more_less.', changes: [{ path: 'sections/method.tex', location: 'Method', before: 'a light decoder', after: 'a decoder~\\cite{ito2022mpr}' }] },
      { label: 'R1.2', text: 'Second point.', response: '', changes: [] },
    ] },
    { name: '审稿人 2', points: [{ label: 'R2.1', text: '表1只报告了单次实验结果。', response: '已补充三次实验的标准差。', changes: [] }] },
  ] }
  const source = responseLetter(round, { format: 'doc', lang: 'en' })
  assert.match(source, /\\section\*\{Reviewer 1\}\n\n\\subsection\*\{Comment R1\.1\}\n\n\\begin\{quote\}\nIs 50\\% of the gain due to A\\&B\?/)
  assert.doesNotMatch(source, /\\newcommand|\\reviewpoint|\\changed/, 'no macros of its own: only what a converter knows')
  const { bytes, report } = await exportDocx({ texts: { 'letter.tex': source }, main: 'letter.tex' })
  assert.equal(Buffer.from(bytes.subarray(0, 2)).toString(), 'PK')
  assert.equal(report.lossy, 0, JSON.stringify(report))
  if (has('pandoc')) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-letter-docx-'))
    try {
      fs.writeFileSync(path.join(dir, 'letter.docx'), bytes)
      const back = spawnSync('pandoc', ['-f', 'docx', '-t', 'markdown', '--wrap=none', path.join(dir, 'letter.docx')], { encoding: 'utf8' }).stdout
      assert.match(back, /# Reviewer 1\n\n## Comment R1\.1\n\n> Is 50% of the gain due to A&B\? The symbol x_i in \{braces\}\.\n>\n> Second paragraph\./)
      assert.match(back, /\*\*Response\.\*\* We agree; see \$\\rho = 0\.6\$ and 100% & more_less\./)
      assert.match(back, /`sections\/method\.tex — Method`\. \*\*Before:\*\* a light decoder \*\*Now:\*\* a decoder \\\[ito2022mpr\\\]/)
      assert.match(back, /# 审稿人 2\n\n## Comment R2\.1\n\n> 表1只报告了单次实验结果。\n\n\*\*Response\.\*\* 已补充三次实验的标准差。/)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
})

test('response letter compiles: pdfLaTeX for a Latin letter, XeLaTeX with ctex for a Chinese one', { skip: !has('pdflatex') && 'no TeX on this machine', timeout: 180_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-letter-'))
  try {
    const nasty = 'Is 50% of the gain due to A&B? The symbol x_i^2 in {braces}, a #hash, a $dollar, a ~tilde, a \\backslash, <angle> and |bar|.\n\nSecond paragraph with "quotes" and an é.'
    const round = { title: 'R1', journal: 'J', manuscript: 'M-1', opening: '', closing: 'Sincerely,\n\nThe authors', reviewers: [{ name: 'Reviewer #1', points: [
      { label: 'R1.1', text: nasty, response: 'We agree; see $\\rho = 0.6$ and \\textbf{the new table}. 100% & more_less.', changes: [{ path: 'a_b.tex', location: 'Method & more', before: nasty, after: '\\begin{equation} x_i^2 \\end{equation} and \\undefinedmacro{y}' }] },
    ] }] }
    fs.writeFileSync(path.join(dir, 'letter.tex'), responseLetter(round, { format: 'tex' }))
    const latin = spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'letter.tex'], { cwd: dir, encoding: 'utf8' })
    assert.equal(latin.status, 0, latin.stdout.slice(-1500))
    assert.ok(fs.statSync(path.join(dir, 'letter.pdf')).size > 5000)
    const kpse = spawnSync('kpsewhich', ['ctexart.cls'], { encoding: 'utf8' })
    if (has('xelatex') && kpse.status === 0 && kpse.stdout.trim()) {
      const chinese = { title: '一修', journal: '', manuscript: '', opening: '', closing: '', reviewers: [{ name: '审稿人 1', points: [{ label: 'R1.1', text: '表1只报告了单次实验结果（50%），建议给出均值和标准差。', response: '已补充三次实验的标准差。', changes: [{ path: 'main.tex', location: '实验', before: '提升7.2个点。', after: '提升7.9个点。' }] }] }] }
      const source = responseLetter(chinese, { format: 'tex' })
      assert.match(source, /^% !TEX program = xelatex\n\\documentclass\[11pt,fontset=fandol\]\{ctexart\}/)
      fs.writeFileSync(path.join(dir, 'zh.tex'), source)
      const result = spawnSync('xelatex', ['-interaction=nonstopmode', '-halt-on-error', 'zh.tex'], { cwd: dir, encoding: 'utf8' })
      assert.equal(result.status, 0, result.stdout.slice(-1500))
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('a revision round: points become threads, accepted proposals are quoted in the letter', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const alice = client(app.base)
    const vera = client(app.base)
    await alice.register('alice-rev@example.com', 'Alice')
    await vera.register('vera-rev@example.com', 'Vera')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const { data: invite } = await alice.post(`/api/projects/${projectId}/invites`, { role: 'viewer' })
    await vera.post(`/api/invites/${invite.token}/accept`)
    const api = `/api/projects/${projectId}`
    const tool = (who, name, args) => who.post(`/api/sdk/projects/${projectId}/tools/${name}`, args)

    // The submitted version, then the letter comes back.
    const { data: { id: versionId } } = await alice.post(`${api}/versions`, { label: 'submitted' })
    const parsed = parseReviews(ELSEVIER)
    const made = await alice.post(`${api}/revisions`, { title: 'R1', versionId, journal: 'Pattern Letters', manuscript: 'PRL-1', letter: parsed.letter, reviewers: parsed.reviewers })
    assert.equal(made.status, 201, JSON.stringify(made.data))
    const round = made.data
    assert.deepEqual([round.total, round.answered, round.changed, round.versionId], [8, 0, 0, versionId])
    assert.deepEqual(round.reviewers.map(reviewer => reviewer.points.map(point => point.label)), [['R1.1', 'R1.2', 'R1.3', 'R1.4', 'R1.5', 'R1.6'], ['R2.1', 'R2.2']])

    // Every point is a thread anchored nowhere, named after the point.
    const threads = (await alice.get(`${api}/comments`)).data
    assert.equal(threads.length, 8)
    const seeds = round.reviewers[0].points[2]
    const thread = threads.find(item => item.id === seeds.commentId)
    assert.match(thread.content, /^\[R1\.3\] Reviewer 1 · Major comments\nTable 1 reports a single run/)
    assert.deepEqual([thread.fileId, thread.path, thread.start, thread.line], [null, null, null, null])

    // Roles: a viewer reads the round and may not change it.
    assert.equal((await vera.get(`${api}/revisions/${round.id}`)).data.total, 8)
    assert.equal((await vera.post(`${api}/revisions`, { title: 'x', reviewers: parsed.reviewers })).status, 403)
    assert.equal((await vera.patch(`${api}/revision-points/${seeds.id}`, { response: 'no' })).status, 403)
    assert.equal((await tool(vera, 'revision_respond', { point: 'R1.3', response: 'no' })).status, 403)

    // An agent reads the round, proposes a change that answers the point's thread, and writes the response.
    const listed = (await tool(alice, 'revision_points', {})).data
    assert.equal(listed.roundId, round.id)
    assert.equal(listed.reviewers[0].points[2].comment_id, seeds.commentId)
    const proposed = await tool(alice, 'propose_edit', {
      path: 'sections/experiments.tex', rationale: 'Report the variance over seeds (R1.3).', comment_id: seeds.commentId,
      edits: [{ old_text: 'a gain of 7.2 points.', new_text: 'a gain of 7.2 points.\nOver three seeds the standard deviation is below 0.4 points.' }],
    })
    assert.equal(proposed.status, 200, JSON.stringify(proposed.data))
    const responded = await tool(alice, 'revision_respond', { point: 'r1.3', response: 'We repeated every run with three seeds and now report the standard deviation (below 0.4 points, 100% of runs).' })
    assert.equal(responded.status, 200, JSON.stringify(responded.data))
    assert.equal(responded.data.progress, '1 of 8 points answered')
    assert.equal((await tool(alice, 'revision_respond', { point: 'R9.9', response: 'x' })).status, 404)

    let current = (await alice.get(`${api}/revisions/${round.id}`)).data
    let point = current.reviewers[0].points[2]
    assert.deepEqual([point.proposals, point.changes.length, point.resolved, point.responseBy], [1, 0, false, 'Alice'])

    // A point can be handed to the agent like any thread; with no model on the server it waits for one outside.
    const handed = await alice.post(`${api}/comments/${round.reviewers[0].points[3].commentId}/agent`, { instruction: 'This thread is point R1.4 of the journal\'s reviews.' })
    assert.equal(handed.status, 202, JSON.stringify(handed.data))
    assert.ok(handed.data.queued)
    assert.equal((await vera.post(`${api}/comments/${round.reviewers[0].points[3].commentId}/agent`, {})).status, 403)

    // Accepting the proposal resolves the thread and is what the letter quotes.
    const [open] = (await alice.get(`${api}/proposals?status=open`)).data
    assert.equal(open.commentId, seeds.commentId)
    assert.equal((await alice.post(`${api}/proposals/${open.id}/accept`, {})).status, 200)
    current = (await alice.get(`${api}/revisions/${round.id}`)).data
    point = current.reviewers[0].points[2]
    assert.deepEqual([point.proposals, point.resolved, current.changed], [0, true, 1])
    assert.deepEqual(point.changes.map(change => [change.path, change.location, change.before, change.after]), [['sections/experiments.tex', 'Experiments', '', 'Over three seeds the standard deviation is below 0.4 points.']], 'a line added: nothing before')

    // A proposal that answers no thread leaves no record.
    await tool(alice, 'propose_edit', { path: 'sections/method.tex', rationale: 'Shorter.', edits: [{ old_text: 'a light decoder', new_text: 'a decoder' }] })
    const [other] = (await alice.get(`${api}/proposals?status=open`)).data
    await alice.post(`${api}/proposals/${other.id}/accept`, {})
    assert.equal(app.sql.all('SELECT * FROM proposal_changes WHERE project_id=?', projectId).length, 1)

    // Authors also revise by hand. What changed since the submitted version is listed hunk by hunk, with the points that quote it:
    // the seeds sentence is R1.3's already, the decoder edit nobody's.
    const since = (await alice.get(`${api}/revisions/${round.id}/changes`)).data
    assert.ok(Array.isArray(since), JSON.stringify(since))
    assert.deepEqual(since.map(change => [change.path, change.location, change.before, change.after, change.points]), [
      ['sections/experiments.tex', 'Experiments', '', 'Over three seeds the standard deviation is below 0.4 points.', [seeds.id]],
      // In a paper a change is the sentence it touches, not the line of the diff.
      ['sections/method.tex', 'Method', 'We mask a random subset $M$ with $|M| = \\rho N$ and train an encoder $f_\\theta$ and a light decoder $g_\\phi$ to reconstruct the masked patches:', 'We mask a random subset $M$ with $|M| = \\rho N$ and train an encoder $f_\\theta$ and a decoder $g_\\phi$ to reconstruct the masked patches:', []],
    ])
    // Quoting the decoder edit under R1.4 puts it in that point and in the letter; twice is once; it can be taken off again.
    const ratio = round.reviewers[0].points[3]
    const { points: ignored, line, ...decoder } = since[1]
    assert.equal((await vera.post(`${api}/revision-points/${ratio.id}/changes`, decoder)).status, 403)
    assert.equal((await alice.post(`${api}/revision-points/${ratio.id}/changes`, decoder)).status, 201)
    const quoted = (await alice.post(`${api}/revision-points/${ratio.id}/changes`, decoder)).data.reviewers[0].points[3]
    assert.deepEqual(quoted.changes.map(change => [change.path, change.manual, change.after]), [['sections/method.tex', true, decoder.after]])
    assert.deepEqual((await alice.get(`${api}/revisions/${round.id}/changes`)).data.map(change => change.points), [[seeds.id], [ratio.id]])
    assert.match((await alice.get(`${api}/revisions/${round.id}/letter?format=md`)).data.toString(), /\*\*Comment R1\.4\*\*[^]*`sections\/method\.tex — Method`\n- Before: We mask a random subset [^\n]*a light decoder \$g_\\phi\$ to reconstruct the masked patches:\n- Now: [^\n]*and a decoder \$g_\\phi\$[^\n]*\n/)
    assert.equal((await alice.del(`${api}/revision-points/${seeds.id}/changes/${quoted.changes[0].id}`)).status, 404, 'a change is taken off the point it is on')
    assert.equal((await alice.del(`${api}/revision-points/${ratio.id}/changes/${quoted.changes[0].id}`)).data.reviewers[0].points[3].changes.length, 0)
    await alice.post(`${api}/revision-points/${ratio.id}/changes`, decoder)

    // The letter, in each format.
    await alice.patch(`${api}/revisions/${round.id}`, { opening: 'Dear Editor,\n\nThank you for the reviews.', closing: 'The authors' })
    const tex = (await alice.get(`${api}/revisions/${round.id}/letter?format=tex`)).data.toString()
    assert.match(tex, /\\section\*\{Reviewer 1\}[^]*\\reviewpoint\{Comment R1\.3\}\{Table 1 reports a single run\./)
    assert.match(tex, /\\response\{Response\}We repeated every run with three seeds[^]*100\\% of runs\)\./)
    assert.match(tex, /\\texttt\{sections\/experiments\.tex — Experiments\}/)
    assert.match(tex, /\\changed\{Now\}\{change\}\{Over three seeds the standard deviation is below 0\.4 points\.\}/)
    assert.doesNotMatch(tex.split('Comment R1.3')[1].split('Comment R1.4')[0], /\\changed\{Before\}/, 'a line that was added has no before')
    assert.match(tex.split('Comment R1.4')[1].split('Comment R1.5')[0], /\\changed\{Before\}\{was\}\{We mask[^\n]*a light decoder [^\n]*masked patches:\}\n\\changed\{Now\}\{change\}\{We mask[^\n]*and a decoder [^\n]*masked patches:\}/)
    assert.match(tex, /Dear Editor,\n\nThank you for the reviews\./)
    const markdown = (await tool(alice, 'revision_letter', { format: 'md' })).data
    assert.match(markdown, /## Reviewer 2\n\n\*\*Comment R2\.1\*\*\n\n> The related work misses contrastive few-shot methods\./)
    assert.match((await alice.get(`${api}/revisions/${round.id}/letter?format=doc`)).data.toString(), /\\subsection\*\{Comment R1\.3\}/)
    const download = await alice.get(`${api}/revisions/${round.id}/letter?format=txt&download`)
    assert.match(download.headers.get('content-disposition'), /response-letter\.txt/)

    // Points can be corrected after the import: text, a point added, a point dropped (its untouched thread goes too).
    const added = (await alice.post(`${api}/revisions/${round.id}/points`, { reviewer: 'Reviewer 2', text: 'Typos: "a an".' })).data
    assert.deepEqual(added.reviewers[1].points.map(item => item.label), ['R2.1', 'R2.2', 'R2.3'])
    const extra = added.reviewers[1].points[2]
    assert.equal((await alice.get(`${api}/comments`)).data.length, 9)
    const dropped = (await alice.del(`${api}/revision-points/${extra.id}`)).data
    assert.equal(dropped.total, 8)
    assert.equal((await alice.get(`${api}/comments`)).data.length, 8)
    assert.equal((await alice.patch(`${api}/revision-points/${seeds.id}`, { text: 'Table 1 reports a single run.' })).data.reviewers[0].points[2].text, 'Table 1 reports a single run.')

    // The saved version, as the desktop app fetches it to build the old side of the comparison.
    const manifest = (await alice.get(`${api}/versions/${versionId}/manifest`)).data
    assert.equal(manifest.main, 'main.tex')
    const experiments = manifest.files.find(file => file.path === 'sections/experiments.tex')
    const old = (await alice.get(`${api}/versions/${versionId}/file?path=${encodeURIComponent(experiments.path)}`)).data
    assert.equal(createHash('sha256').update(Buffer.isBuffer(old) ? old : Buffer.from(old)).digest('hex'), experiments.hash)
    assert.doesNotMatch(old.toString(), /standard deviation/, 'the version holds the text as submitted')
    assert.equal((await alice.get(`${api}/versions/${versionId}/file?path=nope.tex`)).status, 404)

    // The marked-up manuscript a desktop app compiled is kept for the others, and survives blob collection.
    const pdf = Buffer.concat([Buffer.from('%PDF-1.5\n'), Buffer.alloc(200, 1)])
    assert.equal((await alice.get(`${api}/revisions/${round.id}/marked.pdf`)).status, 404)
    assert.equal((await vera.call('PUT', `${api}/revisions/${round.id}/marked.pdf`, pdf, { 'content-type': 'application/pdf' })).status, 403)
    assert.equal((await alice.call('PUT', `${api}/revisions/${round.id}/marked.pdf`, Buffer.from('not a pdf'), { 'content-type': 'application/pdf' })).status, 400)
    const kept = await alice.call('PUT', `${api}/revisions/${round.id}/marked.pdf?pages=2&from=submitted&to=now&mode=full`, pdf, { 'content-type': 'application/pdf' })
    assert.equal(kept.status, 201, JSON.stringify(kept.data))
    app.blobs.collect()
    assert.deepEqual((await vera.get(`${api}/revisions/${round.id}/marked.pdf`)).data, pdf)
    const marked = (await alice.get(`${api}/revisions`)).data[0].marked
    assert.deepEqual([marked.pages, marked.from, marked.to, marked.mode, marked.by, marked.size], [2, 'submitted', 'now', 'full', 'Alice', pdf.length])

    // An agent can start a round from the letter's text.
    const second = await tool(alice, 'revision_import', { title: 'R2', text: 'Reviewer #1:\n1. Thank you, one last point about the abstract.\n2. Please fix the caption of Figure 2.' })
    assert.equal(second.status, 200, JSON.stringify(second.data))
    assert.deepEqual(second.data.reviewers.map(reviewer => reviewer.points.map(item => item.point)), [['R1.1', 'R1.2']])
    assert.equal((await tool(alice, 'revision_points', {})).data.title, 'R2', 'the latest open round')

    // Removing a round drops its untouched threads; a thread with a reply or a proposal is a discussion and stays.
    await alice.post(`${api}/comments/${round.reviewers[1].points[0].commentId}/replies`, { content: 'Looking into it.' })
    assert.equal((await vera.del(`${api}/revisions/${round.id}`)).status, 403)
    assert.equal((await alice.del(`${api}/revisions/${round.id}`)).status, 200)
    const left = (await alice.get(`${api}/comments`)).data
    assert.deepEqual(left.map(item => item.content.slice(0, 6)).sort(), ['[R1.1]', '[R1.2]', '[R1.3]', '[R2.1]'], 'R2\'s two points, and R1\'s answered and replied-to threads')
    assert.equal((await alice.get(`${api}/revisions`)).data.length, 1)
  } finally { await app.stop() }
})


test('the built-in agent takes a reviewer point: reads the round, proposes the change under its thread, files the response', { timeout: 60_000 }, async () => {
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const alice = client(app.base)
    await alice.register('alice-rev-agent@example.com', 'Alice')
    const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'paper' })
    const api = `/api/projects/${projectId}`
    const round = (await alice.post(`${api}/revisions`, { title: 'R1', reviewers: [{ name: 'Reviewer 1', points: [{ text: 'Table 1 reports a single run. Please report the variance over seeds.' }] }] })).data
    const point = round.reviewers[0].points[0]
    const script = {
      steps: [
        { tool: 'revision_points', input: {} },
        { tool: 'propose_edit', input: { path: 'sections/experiments.tex', rationale: 'Variance over seeds (R1.1).', comment_id: point.commentId, edits: [{ old_text: 'a gain of 7.2 points.', new_text: 'a gain of 7.2 points.\nOver three seeds the standard deviation is below 0.4 points.' }] } },
        { tool: 'revision_respond', input: { point: 'R1.1', response: 'We propose to report the standard deviation over three seeds (pending the authors\' acceptance).' } },
      ],
      final: 'Proposed the change and drafted the response for R1.1.',
    }
    const handed = await alice.post(`${api}/comments/${point.commentId}/agent`, { instruction: `This thread is point R1.1 of the journal's reviews. MOCK:${JSON.stringify(script)}` })
    assert.equal(handed.status, 202, JSON.stringify(handed.data))
    let state
    for (let tries = 0; tries < 200; tries += 1) {
      state = (await alice.get(`${api}/agent`)).data
      if (!state.busy && state.messages.at(-1)?.content?.text === script.final) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.equal(state.messages.at(-1)?.content?.text, script.final, JSON.stringify(state.messages.at(-1)))
    // The first tool answer the model saw is the round, with the point and its thread.
    const seen = JSON.stringify(llm.requests.at(-1).body.messages)
    assert.match(seen, /R1\.1/)
    assert.ok(seen.includes(point.commentId))
    const now = (await alice.get(`${api}/revisions/${round.id}`)).data.reviewers[0].points[0]
    assert.equal(now.proposals, 1)
    assert.match(now.response, /^We propose to report the standard deviation/)
    const [open] = (await alice.get(`${api}/proposals?status=open`)).data
    assert.equal(open.commentId, point.commentId)
    await alice.post(`${api}/proposals/${open.id}/accept`, {})
    const done = (await alice.get(`${api}/revisions/${round.id}`)).data
    assert.deepEqual([done.answered, done.changed, done.reviewers[0].points[0].resolved], [1, 1, true])
    assert.equal(done.reviewers[0].points[0].rejected, 0)

    // A second point whose proposal the authors turn down: its response was written as if accepted, so the point says a proposal was rejected.
    const more = (await alice.post(`${api}/revisions/${round.id}/points`, { reviewer: 'Reviewer 1', text: 'Define the support set.' })).data.reviewers[0].points[1]
    const again = { steps: [
      { tool: 'propose_edit', input: { path: 'sections/method.tex', rationale: 'Define the support set (R1.2).', comment_id: more.commentId, edits: [{ old_text: 'the support set.', new_text: 'the support set (the labelled examples of an episode).' }] } },
      { tool: 'revision_respond', input: { point: 'R1.2', response: 'We have defined the support set where it first appears.' } },
    ], final: 'Done with R1.2.' }
    await alice.post(`${api}/comments/${more.commentId}/agent`, { instruction: `MOCK:${JSON.stringify(again)}` })
    for (let tries = 0; tries < 200; tries += 1) {
      state = (await alice.get(`${api}/agent`)).data
      if (!state.busy && state.messages.at(-1)?.content?.text === again.final) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    const [pending] = (await alice.get(`${api}/proposals?status=open`)).data
    assert.equal(pending.commentId, more.commentId)
    assert.deepEqual((({ proposals, rejected }) => [proposals, rejected])((await alice.get(`${api}/revisions/${round.id}`)).data.reviewers[0].points[1]), [1, 0])
    assert.equal((await alice.post(`${api}/proposals/${pending.id}/reject`, { hunk: 'all' })).status, 200)
    const turned = (await alice.get(`${api}/revisions/${round.id}`)).data.reviewers[0].points[1]
    assert.deepEqual([turned.proposals, turned.rejected, turned.changes.length, turned.resolved, turned.response], [0, 1, 0, false, 'We have defined the support set where it first appears.'])
    // The tool tells the agent how a response is to be written.
    assert.match((await alice.get(`/api/sdk/projects/${projectId}/tools`)).data.tools?.find?.(tool => tool.name === 'revision_respond')?.description ?? JSON.stringify((await alice.get(`/api/sdk/projects/${projectId}/tools`)).data), /as if the change you proposed for this point has been accepted/)
  } finally { await app.stop(); await llm.close() }
})

// Found with the real model working through a round (e2e/scratch/revision-live.mjs).
test('decision letters: the sign-off is not part of the last point', () => {
  const letter = 'Dear Dr. Example,\n\nA major revision.\n\nReviewer #1:\n\n1. First point.\n\n2. Second point,\nover two lines.\n\nSincerely,\nThe Editor\nJournal of Examples'
  assert.deepEqual(parseReviews(letter).reviewers, [{ name: 'Reviewer 1', points: [{ section: '', text: 'First point.' }, { section: '', text: 'Second point,\nover two lines.' }] }])
  assert.deepEqual(parseReviews('审稿人1：\n1、第一条意见。\n2、第二条意见。\n\n此致\n敬礼\n编辑部').reviewers[0].points.map(point => point.text), ['第一条意见。', '第二条意见。'])
  // The editor signs first and the reports follow: nothing of the signature becomes an editor's point, and the reports are read.
  const signedFirst = parseReviews('Dear Dr. Example,\n\nA major revision.\n\nBest regards,\nThe Editor\nJournal of Examples\n\nReviewer 1:\n- A point.\n- Another, which mentions kind regards in passing.\n\nKind regards,\nReviewer 1')
  assert.deepEqual(signedFirst.reviewers, [{ name: 'Reviewer 1', points: [{ section: '', text: 'A point.' }, { section: '', text: 'Another, which mentions kind regards in passing.' }] }])
  assert.match(signedFirst.letter, /^Dear Dr\. Example,[\s\S]*Journal of Examples$/)
})

test('a quoted change is the sentences it touches, whole', () => {
  const old = ['\\section{Introduction}', 'Self-supervised pretraining has become the default way to obtain transferable', 'visual features~\\cite{ito2022mpr}. Few-shot recognition is a', 'natural test bed: with one labelled example per class, the quality of the', 'representation dominates the result. We study a small setting.', '', 'Next paragraph, e.g. Fig. 2 shows it. Another sentence here.'].join('\n')
  const now = old.replace('natural test bed: with one', 'suitable evaluation: with one')
  // The diff's lines start in the middle of the sentence; the letter quotes the sentence.
  assert.deepEqual(changedSentences(old, now, { oldStart: 3, oldEnd: 4, newStart: 3, newEnd: 4, removed: [old.split('\n')[3]], added: [now.split('\n')[3]] }), {
    before: 'Few-shot recognition is a natural test bed: with one labelled example per class, the quality of the representation dominates the result.',
    after: 'Few-shot recognition is a suitable evaluation: with one labelled example per class, the quality of the representation dominates the result.',
  })
  // A sentence added: only that sentence (nothing "before"); "e.g." and "Fig." do not end one.
  const more = old.replace('Fig. 2 shows it. Another', 'Fig. 2 shows it. A new one, i.e. this. Another')
  assert.deepEqual(changedSentences(old, more, { oldStart: 6, oldEnd: 7, newStart: 6, newEnd: 7, removed: [old.split('\n')[6]], added: [more.split('\n')[6]] }), { before: '', after: 'A new one, i.e. this.' })
  // Chinese sentences end without a space.
  const zh = '本文研究掩码预训练。小样本识别是天然的试验场。我们只做小规模实验。'
  assert.deepEqual(changedSentences(zh, zh.replace('天然的试验场', '合适的评测任务'), { oldStart: 0, oldEnd: 1, newStart: 0, newEnd: 1, removed: [zh], added: [zh.replace('天然的试验场', '合适的评测任务')] }), { before: '小样本识别是天然的试验场。', after: '小样本识别是合适的评测任务。' })
  // A line break inside a Chinese sentence is no space; a sentence with a footnote is not cut at the footnote's own full stop, and the footnote is said to be one.
  const noted = ['小样本识别是检验表示质量的天然场景，每类只有一个标注样本时，', '结果几乎完全取决于特征本身\\footnote{这里的“小样本”指每类 1 到 5 个样本。', '与“低资源”不同。}。', '', '本文选择一个很小的设定。'].join('\n')
  const better = noted.replace('天然场景', '合适场景')
  const quotedZh = changedSentences(noted, better, { oldStart: 0, oldEnd: 1, newStart: 0, newEnd: 1, removed: [noted.split('\n')[0]], added: [better.split('\n')[0]] })
  assert.equal(quotedZh.before, '小样本识别是检验表示质量的天然场景，每类只有一个标注样本时，结果几乎完全取决于特征本身\\footnote{这里的“小样本”指每类 1 到 5 个样本。与“低资源”不同。}。')
  assert.equal(plainTex(quotedZh.after), '小样本识别是检验表示质量的合适场景，每类只有一个标注样本时，结果几乎完全取决于特征本身（脚注：这里的“小样本”指每类 1 到 5 个样本。与“低资源”不同。）。')
  assert.equal(plainTex('The result holds\\footnote{On one split. See Table 2.} in general.'), 'The result holds (footnote: On one split. See Table 2.) in general.')
  const zhRound = { title: '一审', reviewers: [{ name: '审稿人 1', points: [{ label: 'R1.1', text: '请说明原因。', response: '已在第~\\ref{sec:m} 节说明。', changes: [{ path: 'main.tex', location: '方法', before: '丢弃解码器，\n在支持集上拟合。', after: '解码器被丢弃，\n只用编码器。' }] }] }] }
  assert.match(responseLetter(zhRound, { format: 'md', labels: { 'sec:m': '2' } }), /\*\*答复：\*\*已在第 2 节说明。\n\n\*\*稿件中的修改\*\*\n\n`main\.tex — 方法`\n- 修改前：丢弃解码器，在支持集上拟合。\n- 修改后：解码器被丢弃，只用编码器。/)
  assert.match(responseLetter(zhRound, { format: 'tex' }), /\\newcommand\{\\response\}\[1\]\{\\par\\textbf\{#1：\}\}/)
  assert.match(responseLetter(zhRound, { format: 'txt' }), /答复：已在第 \(sec:m\) 节说明。/)
  // For Word a quoted formula stays a formula; as LaTeX it is printed as typed.
  const mathRound = { title: 'R1', reviewers: [{ name: 'Reviewer 1', points: [{ label: 'R1.1', text: 'Define it.', response: 'Done.', changes: [{ path: 'main.tex', location: 'Method', before: '', after: 'Here $|M| = \\rho N$ counts 50\\% of patches.' }] }] }] }
  assert.match(responseLetter(mathRound, { format: 'doc' }), /\\textbf\{Now:\} Here \$\|M\| = \\rho N\$ counts 50\\% of patches\./)
  assert.match(responseLetter(mathRound, { format: 'tex' }), /\\changed\{Now\}\{change\}\{Here \\\$\\textbar\{\}M\\textbar\{\} = \\textbackslash\{\}rho N\\\$ counts 50\\% of patches\.\}/)
  // Not prose (a table row, an equation): the lines of the diff, as before.
  const table = ['\\begin{tabular}{lc}', 'Baseline & 61.2 \\\\', 'Ours & 68.4 \\\\', '\\end{tabular}'].join('\n')
  assert.deepEqual(changedSentences(table, table.replace('68.4', '69.1'), { oldStart: 2, oldEnd: 3, newStart: 2, newEnd: 3, removed: ['Ours & 68.4 \\\\'], added: ['Ours & 69.1 \\\\'] }), { before: 'Ours & 68.4 \\\\', after: 'Ours & 69.1 \\\\' })
  const item = ['\\begin{itemize}', '  \\item first;', '\\end{itemize}'].join('\n')
  assert.deepEqual(changedSentences(item, item.replace('  \\item first;', '  \\item first;\n  \\item second;'), { oldStart: 2, oldEnd: 2, newStart: 2, newEnd: 3, removed: [], added: ['  \\item second;'] }), { before: '', after: '  \\item second;' })
})
