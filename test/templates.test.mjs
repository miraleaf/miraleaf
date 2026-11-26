import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { boot, client, desktopCompile, localCompiler, waitFor } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { VENUES, panelist, reviewerSystem, PERSONAS } from '../lib/agent/reviewer.mjs'
import { GROUPS, listTemplates, loadTemplate, previewFile } from '../lib/templates.mjs'
import { READERS, READER_CATEGORIES, readerChairSystem, readerRubric, readerSystem } from '../lib/agent/readers.mjs'
import { parseDocument } from '../shared/texdoc.js'

const texts = key => Object.fromEntries(loadTemplate(key).files.filter(file => file.type === 'text').map(file => [file.path, file.text]))

test('the gallery lists every template with a manifest, by group, in both languages', () => {
  const templates = listTemplates()
  const keys = templates.map(template => template.key)
  for (const key of ['blank', 'paper', 'statement', 'research-proposal', 'academic-cv', 'thesis', 'thesis-zh', 'mcm', 'cumcm', 'resume', 'cv-europass', 'cover-letter']) assert.ok(keys.includes(key), key)
  assert.deepEqual([...new Set(templates.map(template => template.group))], GROUPS.filter(group => templates.some(template => template.group === group)), 'groups come in gallery order')
  for (const template of templates) {
    assert.ok(template.name.zh && template.name.en, template.key)
    assert.ok(fs.existsSync(new URL(`../templates/${template.key}/main.tex`, import.meta.url)), `${template.key} has a main file`)
    // The reader named by a template is one the reviewer knows.
    if (template.reader && template.reader !== 'paper') assert.ok(READERS[template.reader], `${template.key}: reader ${template.reader}`)
  }
  assert.equal(templates.find(template => template.key === 'thesis-zh').engine, 'xelatex')
  assert.deepEqual(templates.find(template => template.key === 'mcm').limits, { pages: 25 })
  // Templates written in Chinese are offered in the Chinese interface only; the rest in both.
  assert.deepEqual(templates.filter(template => template.lang).map(template => [template.key, template.lang]).sort(), [['cumcm', 'zh'], ['thesis-zh', 'zh'], ['zh-article', 'zh']])
})

test('every template of the gallery has images of the pages it shows when picked (bin/template-previews.mjs)', () => {
  for (const template of listTemplates()) {
    const wanted = JSON.parse(fs.readFileSync(new URL(`../templates/${template.key}/template.json`, import.meta.url), 'utf8')).preview ?? [1, 2, 3]
    if (template.key === 'blank') { assert.deepEqual([wanted, template.preview], [[], []]); continue }
    assert.ok(template.preview.length >= 1, `${template.key}: no preview, run node bin/template-previews.mjs ${template.key}`)
    // The pages drawn are the ones the manifest names (fewer only where the document is shorter).
    assert.deepEqual(template.preview, wanted.slice(0, template.preview.length), template.key)
    for (const page of template.preview) {
      const file = previewFile(template.key, page)
      const head = fs.readFileSync(file).subarray(0, 12)
      assert.equal(`${head.subarray(0, 4)}${head.subarray(8, 12)}`, 'RIFFWEBP', `${template.key} page ${page}`)
      assert.ok(fs.statSync(file).size < 80_000, `${template.key} page ${page}: ${fs.statSync(file).size} bytes`)
    }
  }
  assert.deepEqual(listTemplates().find(template => template.key === 'thesis').preview, [1, 3, 4])
  assert.equal(previewFile('resume', 2), null)
  assert.equal(previewFile('../lib', 1), null)
  assert.equal(previewFile('nope', 1), null)
})

test('a template is loaded without its manifest, with the engine it needs', () => {
  const thesis = loadTemplate('thesis-zh')
  assert.equal(thesis.engine, 'xelatex')
  assert.ok(thesis.files.some(file => file.path === 'chapters/method.tex'))
  assert.ok(!thesis.files.some(file => file.path === 'template.json'))
  assert.ok(!thesis.files.some(file => file.path.startsWith('preview/')), 'the gallery\'s page images stay out of the project')
  assert.equal(loadTemplate('paper').engine, 'pdflatex')
  assert.throws(() => loadTemplate('../lib'), /unknown template/)
  assert.throws(() => loadTemplate('nope'), /unknown template/)
})

test('the API lists templates to signed-in users and creates projects from them', async () => {
  const app = await boot()
  try {
    assert.equal((await client(app.base).get('/api/templates')).status, 401)
    const user = client(app.base)
    await user.register('writer@example.com', 'Writer')
    const listed = await user.get('/api/templates')
    assert.equal(listed.status, 200)
    assert.deepEqual(listed.data.find(template => template.key === 'statement').name, { zh: '个人陈述', en: 'Personal statement' })
    // The page images of a picked template, to signed-in users.
    const image = await user.get('/api/templates/resume/preview/1.webp')
    assert.equal(image.status, 200)
    assert.match(image.headers.get('content-type'), /^image\/webp/)
    assert.equal((await client(app.base).get('/api/templates/resume/preview/1.webp')).status, 401)
    for (const missing of ['/api/templates/resume/preview/2.webp', '/api/templates/nope/preview/1.webp', '/api/templates/resume/preview/0.webp', '/api/templates/..%2Flib/preview/1.webp']) assert.equal((await user.get(missing)).status, 404, missing)
    const created = await user.post('/api/projects', { name: '国赛', template: 'cumcm' })
    assert.equal(created.status, 201)
    const project = (await user.get(`/api/projects/${created.data.id}`)).data
    assert.equal(project.engine, 'xelatex')
    assert.equal(project.main, 'main.tex')
    assert.deepEqual(project.files.map(file => file.path).sort(), ['main.tex', 'refs.bib'])
    assert.equal((await user.post('/api/projects', { name: 'x', template: 'no-such' })).status, 404)
  } finally { await app.stop() }
})

test('the templates written to be edited on the page are read as text, lists and tables: nothing is left to TeX', () => {
  for (const key of ['statement', 'academic-cv', 'resume', 'cv-europass', 'cover-letter', 'research-proposal']) {
    const doc = parseDocument(texts(key), 'main.tex')
    assert.deepEqual(doc.blocks.filter(block => block.type === 'raw' || block.type === 'missing').map(block => block.source.slice(0, 40)), [], key)
  }
  // A line that starts with \noindent and holds short words is text, not layout.
  const statement = parseDocument(texts('statement'), 'main.tex')
  assert.match(statement.blocks[0].source, /^\\noindent\{\\large \\textbf\{Statement of Purpose\}\} \\hfill Ada Example/)
  assert.equal(statement.layout.parindent, 0)

  // The name on a CV is a centred paragraph; headings come from titlesec: bold, a rule under them, their own spacing.
  const resume = parseDocument(texts('resume'), 'main.tex')
  assert.equal(resume.blocks[0].type, 'para')
  assert.equal(resume.blocks[0].align, 'center')
  assert.deepEqual(resume.layout.section, ['large', 'left', 'bold rule'])
  assert.deepEqual(resume.layout.headingSpace.section, [9, 4])
  assert.ok(resume.blocks.filter(block => block.type === 'heading').every(block => block.number === null))

  // The language grid of the Europass CV is a table of its own inside \begin{center}, so its cells are edited in place.
  const europass = parseDocument(texts('cv-europass'), 'main.tex')
  const grid = europass.blocks.find(block => block.type === 'table')
  assert.ok(grid.bare && grid.align === 'center' && /German & C1/.test(grid.source))

  // The publication list of the academic CV: \nocite{*} on a line of its own lists every entry of the .bib file, under the name the CV gives the list.
  const cv = parseDocument(texts('academic-cv'), 'main.tex')
  assert.equal(cv.nocite, true)
  assert.equal(cv.layout.names.ref, 'Publications')
  assert.equal(cv.blocks.filter(block => block.type === 'bibliography').length, 1)

  // The letterhead is flush right.
  const letter = parseDocument(texts('cover-letter'), 'main.tex')
  assert.equal(letter.blocks[0].align, 'right')
  assert.match(letter.blocks[0].source, /\\today$/)
})

test('centred figures and pictures are still left to the drawing code', () => {
  const doc = parseDocument({ 'main.tex': '\\documentclass{article}\\begin{document}\n\\begin{center}\n\\includegraphics{a}\n\\end{center}\n\\begin{center}\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\n\\end{center}\n\\begin{center}\nJust text\n\\end{center}\n\\end{document}' }, 'main.tex')
  assert.deepEqual(doc.blocks.map(block => [block.type, block.align ?? null]), [['raw', null], ['raw', null], ['para', 'center']])
})

test('titlesec headings: size, shape, rule and capitals', () => {
  const layout = source => parseDocument({ 'main.tex': `\\documentclass{article}\n${source}\n\\begin{document}x\\end{document}` }, 'main.tex').layout
  assert.deepEqual(layout('\\usepackage{titlesec}\\titleformat{\\section}{\\vspace{-4pt}\\scshape\\raggedright\\large}{}{0em}{}[\\color{black}\\titlerule \\vspace{-5pt}]').section, ['large', 'left', 'smallcaps rule'])
  assert.deepEqual(layout('\\titleformat{\\section}{\\Large\\bfseries\\centering}{\\thesection}{1em}{\\MakeUppercase}').section, ['Large', 'center', 'bold upper'])
  assert.deepEqual(layout('\\titleformat*{\\subsection}{\\itshape}').subsection, ['normalsize', 'left', 'italic'])
  assert.deepEqual(layout('').section, ['Large', 'left', 'bold'], 'no titlesec: the class decides')
})

test('each reader has a rubric with sources, three seats and a chair', () => {
  assert.deepEqual(Object.keys(READERS), ['admissions', 'thesis', 'contest', 'hiring'])
  for (const [key, reader] of Object.entries(READERS)) {
    const rubric = readerRubric(key)
    assert.match(rubric, /^## Criteria$/m, key)
    assert.match(rubric, /^## Sources$/m, key)
    assert.ok((rubric.match(/https?:\/\//g) ?? []).length >= 5, `${key}: sources are named`)
    assert.deepEqual(Object.keys(reader.seats), ['rigor', 'novelty', 'clarity'], 'the seats of the conference panel')
    for (const [seat, persona] of Object.entries(reader.seats)) {
      const system = readerSystem(key, seat, 'zh')
      assert.ok(system.includes(persona.brief) && system.includes(rubric) && system.includes('<reviewer-methodology>'))
      assert.match(system, /Chinese/)
      assert.ok(system.includes(reader.categories.join(', ')))
    }
    assert.ok(readerChairSystem(key, 'en').includes(rubric))
    assert.ok(reader.categories.every(category => READER_CATEGORIES.includes(category)))
  }
  assert.match(readerSystem('contest', 'novelty', 'en'), /25 pages/)
})

test('a project made from a template is checked against that template\'s limits: words from the text, pages from the last compile', async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('limits@example.com', 'Limits')
    const finding = (report, id) => report.findings.find(item => item.id === id)

    // The statement: at most 1000 words and two pages, as guidelines.
    const { data: { id: statement } } = await user.post('/api/projects', { name: 'SoP', template: 'statement' })
    let report = (await user.get(`/api/projects/${statement}/submission`)).data
    assert.deepEqual(report.profile.limits, { mainWords: 1000, pages: 2 })
    assert.deepEqual(report.profile.soft, ['mainWords', 'pages'])
    assert.equal(report.profile.preset, 'custom')
    assert.deepEqual([finding(report, 'limit.mainWords').level, finding(report, 'limit.mainWords').detail.en], ['ok', '421 / 1,000'])
    // Nothing was compiled yet: the page limit cannot be checked, and says so.
    assert.equal(report.counts.pages, null)
    assert.deepEqual([finding(report, 'limit.pages').level, finding(report, 'limit.pages').detail.en], ['warn', 'Not compiled yet: the page count is unknown'])

    // A compile reports one page: within the limit.
    assert.equal((await user.post(`/api/projects/${statement}/builds`, { status: 'success', durationMs: 900, pages: 1 })).status, 201)
    report = (await user.get(`/api/projects/${statement}/submission?have=${report.fingerprint}`)).data
    assert.equal(report.unchanged, undefined, 'a new build is a new report')
    assert.deepEqual(report.counts.pages, { count: 1, stale: false })
    assert.deepEqual([finding(report, 'limit.pages').level, finding(report, 'limit.pages').detail.en], ['ok', '1 / 2'])
    assert.equal((await user.get(`/api/projects/${statement}/submission?have=${report.fingerprint}`)).data.unchanged, true)

    // A later compile runs to three pages: over a guideline is a warning, not an error. A failed compile without pages changes nothing.
    await user.post(`/api/projects/${statement}/builds`, { status: 'success', durationMs: 900, pages: 3 })
    await user.post(`/api/projects/${statement}/builds`, { status: 'failure', durationMs: 100, pages: null })
    report = (await user.get(`/api/projects/${statement}/submission`)).data
    assert.deepEqual([finding(report, 'limit.pages').level, finding(report, 'limit.pages').detail.en], ['warn', '3 / 2'])

    // The text changes after that compile: the count is that of the old PDF, and the finding says so.
    const file = (await user.get(`/api/projects/${statement}`)).data.files.find(item => item.path === 'main.tex')
    const text = (await user.get(`/api/projects/${statement}/files/${file.id}/raw`)).data.toString('utf8')
    const at = text.indexOf('After the degree')
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.equal((await user.post(`/api/projects/${statement}/files/${file.id}/splice`, { start: at, end: at, expected: '', text: 'One more sentence. ' })).status, 200)
    report = (await user.get(`/api/projects/${statement}/submission`)).data
    assert.deepEqual(report.counts.pages, { count: 3, stale: true })
    assert.deepEqual([finding(report, 'limit.pages').level, finding(report, 'limit.pages').detail.en], ['warn', '3 / 2 (edited since the last compile)'])
    assert.equal(finding(report, 'limit.mainWords').detail.en, '424 / 1,000')

    // The limit can be changed like any other in the Submit panel; as a hard limit an overrun is an error.
    const changed = await user.call('PUT', `/api/projects/${statement}/submission/profile`, { ...report.profile, limits: { ...report.profile.limits, pages: 2 }, soft: ['mainWords'] })
    assert.equal(finding(changed.data, 'limit.pages').level, 'error')

    // The contest paper: 25 pages. A template without limits, and a blank project, get no profile of their own.
    const { data: { id: contest } } = await user.post('/api/projects', { name: 'MCM', template: 'mcm' })
    await user.post(`/api/projects/${contest}/builds`, { status: 'success', durationMs: 2000, pages: 6 })
    report = (await user.get(`/api/projects/${contest}/submission`)).data
    assert.deepEqual(report.profile.limits, { pages: 25 })
    assert.deepEqual([finding(report, 'limit.pages').level, finding(report, 'limit.pages').detail.en], ['ok', '6 / 25'])
    const { data: { id: plain } } = await user.post('/api/projects', { name: 'Paper', template: 'paper' })
    report = (await user.get(`/api/projects/${plain}/submission`)).data
    assert.deepEqual(report.profile.limits, {})
    assert.equal(finding(report, 'limit.pages'), undefined)
  } finally { await app.stop() }
})

test('readers are venues of the reviewer: seats, chair and rubric follow the kind of document', () => {
  for (const key of Object.keys(READERS)) assert.equal(VENUES[key].kind, 'reader')
  assert.deepEqual(panelist('rigor', 'hiring', 'zh'), { label: 'H1', name: '用人经理' })
  assert.deepEqual(panelist('chair', 'thesis', 'en'), { label: 'Chair', name: 'Chair of examiners' })
  assert.deepEqual(panelist('novelty', 'aaai', 'en'), { label: 'R2', name: 'Novelty' }, 'conference seats are unchanged')
  assert.match(reviewerSystem(PERSONAS.novelty, 'contest', 'en'), /You are Judge 2, a triage judge/)
  assert.doesNotMatch(reviewerSystem(PERSONAS.novelty, 'aaai', 'en'), /Judge 2/)
})

test('a round read by the admissions committee: comments in its categories, a rating on its scale, a plan from the chair', { timeout: 120_000 }, async () => {
  const review = {
    summary: 'A statement that names its question and backs the preparation with a result.',
    strengths: ['The opening is about the work.'],
    weaknesses: [{ severity: 'major', category: 'fit', text: 'The programme paragraph names a course and a person without saying what the applicant would do with them.' }],
    questions: ['Which dataset did the second attempt fail on?'],
    scores: { soundness: 3, presentation: 3, contribution: 2, rating: 6, confidence: 3 },
    recommendation: 'Supports a competitive application once the fit paragraph is specific.',
    actions: [{ priority: 'must', text: 'Tie the named course to the gap described in paragraph 3.' }],
  }
  const script = {
    steps: [
      { tool: 'project_overview' },
      { tool: 'read_file', input: { path: 'main.tex' } },
      { tool: 'review_comment', input: { path: 'main.tex', quote: 'Example University is where I would like to get it.', severity: 'major', category: 'fit', text: 'Says where, not why there.', suggestion: 'Name what the course covers that the project lacked.' } },
      { tool: 'submit_review', input: review },
    ],
    final: 'Reading filed.',
  }
  const llm = await startMockLlm()
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  try {
    const user = client(app.base)
    await user.register('applicant@example.com', 'Applicant')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'SoP', template: 'statement' })
    assert.equal((await user.post(`/api/projects/${projectId}/reviews`, { venue: 'admissions', language: 'en', note: `fit MOCK:${JSON.stringify(script)}` })).status, 202)
    let round
    await waitFor(async () => { round = (await user.get(`/api/projects/${projectId}/reviews`)).data.rounds[0]; return round.status !== 'running' }, 60_000, 100)
    assert.equal(round.status, 'done', JSON.stringify(round).slice(0, 600))
    assert.equal(round.venue, 'admissions')
    assert.equal(round.venueName, 'Admissions committee')
    assert.deepEqual(round.reviewers.map(slot => [slot.status, slot.comments.length, slot.review.scores.rating]), [['done', 1, 6], ['done', 1, 6], ['done', 1, 6]])
    assert.equal(round.meta.review.actions[0].priority, 'must')
    // Each seat ran with its own brief and the admissions rubric, not the paper methodology; the chair saw the readings.
    const systems = llm.requests.map(request => request.body.system)
    assert.ok(systems.some(system => system.includes('You are Reader 1, a faculty member')) && systems.some(system => system.includes('You are Reader 3, a first reader')))
    assert.ok(systems.some(system => system.includes('You chair a simulated panel')))
    assert.ok(systems.every(system => system.includes('# Admissions reader: how a statement of purpose') && !system.includes('What the record of past reviews shows')))
    const comments = (await user.get(`/api/projects/${projectId}/comments`)).data.filter(comment => comment.byAgent)
    assert.equal(comments.length, 3)
    assert.ok(comments.every(comment => /· major · fit】/.test(comment.content) && comment.content.includes('→ Name what the course covers')))
    assert.equal((await user.get(`/api/projects/${projectId}/proposals?status=open`)).data.length, 0, 'readers cannot edit the document')
  } finally { await app.stop(); await llm.close() }
})

test('every template compiles with the engine its project is given', { timeout: 900_000 }, async t => {
  const { compiler, tex, root } = await localCompiler()
  if (!tex.found || !tex.latexmk) { t.skip('needs a local TeX distribution with latexmk'); fs.rmSync(root, { recursive: true, force: true }); return }
  const has = file => spawnSync('kpsewhich', [file], { env: tex.env, encoding: 'utf8' }).stdout?.trim()
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('compiler@example.com', 'Compiler')
    for (const template of listTemplates()) {
      const needs = { xelatex: ['ctexart.cls'], pdflatex: [] }[template.engine] ?? []
      if (['academic-cv', 'resume', 'cv-europass'].includes(template.key)) needs.push('titlesec.sty', 'enumitem.sty')
      const lacking = needs.filter(file => !has(file))
      if (lacking.length) { t.diagnostic(`${template.key}: skipped, this TeX has no ${lacking.join(', ')}`); continue }
      const { data: { id } } = await user.post('/api/projects', { name: template.key, template: template.key })
      const { result } = await desktopCompile(user, compiler, id)
      assert.equal(result.status, 'success', `${template.key}: ${JSON.stringify(result.issues?.slice(0, 3))}`)
      assert.ok(result.pages >= 1, template.key)
      // The page limits the templates are written to hold for their sample text.
      if (template.limits?.pages) assert.ok(result.pages <= template.limits.pages, `${template.key}: ${result.pages} pages, limit ${template.limits.pages}`)
    }
  } finally { await app.stop(); fs.rmSync(root, { recursive: true, force: true }) }
})
