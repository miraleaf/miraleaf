import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openStore } from '../lib/store.mjs'
import { createPublished, publishedPatch, samePaper } from '../lib/published.mjs'
import { BIB_TARGETS, bibEntry, bibTarget, citeCommand, detectBibTarget, editionFor, entryIssues, formatBib, isPreprint, pageLocator, protectTitle, texAccents } from '../shared/bibformat.js'
import { ordinalWord, venueLabel, venueName, venueOf } from '../shared/venues.js'
import { parsePreamble } from '../shared/texdoc.js'

/**
 * test/fixtures/published holds made-up records in the shape of the services'
 * answers, with the fields the lookup reads: OpenAlex works by arXiv DOI, Crossref searches
 * and one work, DBLP's SPARQL answers to the lookup's own queries, OpenReview
 * searches in both of its APIs, a NeurIPS 2017 listing and one of its BibTeX files, PMLR's index, an ICML 2021 volume and
 * one paper page, and an ACL Anthology .bib. The papers, their people and their ids are invented; the venues are real.
 * The arXiv ids are YYMM.9NNNN (no month has had that many papers), since the lookup reads a preprint's year from its id.
 */
const fixture = name => fs.readFileSync(new URL(`./fixtures/published/${name}`, import.meta.url), 'utf8')
const TRANSLATION = { kind: 'paper', title: 'Translation Without Recurrence', authors: ['Mateus Brandão', 'Ingrid Solheim', 'Łucja Kowal'], date: '2017-06-12', ids: { arxiv: '1706.90417' }, citeKey: 'brandao2017translation' }
const MARS = { kind: 'paper', title: 'Mars: A Method for Adaptive Step Sizes', authors: ['Daan P. Kuiper', 'Jia Bo'], date: '2014-12-22', ids: { arxiv: '1412.9980' }, citeKey: 'kuiper2014mars' }
const LARCH = { kind: 'paper', title: 'LARCH: Pre-training of Deep Bidirectional Encoders for Language Understanding', authors: ['Jared Devine', 'Mei-Lin Chao', 'Kendra Lowe', 'Katarina Todorova'], date: '2018-10-11', ids: { arxiv: '1810.94805' }, citeKey: 'devine2018larch' }
const SHORTCUT = { kind: 'paper', title: 'Deep Shortcut Networks for Image Recognition', authors: ['Keira Hale', 'Xavier Zimmer', 'Shreya Rao', 'Jun Sato'], date: '2015-12-10', ids: { arxiv: '1512.93385' }, citeKey: 'hale2015deep' }
const PORTABLE = { kind: 'paper', title: 'Learning Portable Visual Features From Caption Supervision', authors: ['Alma Radcliffe', 'Jun Woo Kang'], date: '2021-02-26', ids: { arxiv: '2103.90020' }, citeKey: 'radcliffe2021learning' }

/** The services, answering from the fixtures; `calls` records every address asked. */
function services(overrides = {}) {
  const calls = []
  const empty = { message: { items: [] } }
  const routes = [
    [/api\.openalex\.org\/works\/doi:10\.48550\/arXiv\.([\d.]+)/, match => fs.existsSync(new URL(`./fixtures/published/openalex-${match[1]}.json`, import.meta.url)) ? fixture(`openalex-${match[1]}.json`) : null],
    [/api\.crossref\.org\/works\?query\.title=([^&]+)/, match => { const query = decodeURIComponent(match[1]); return /^LARCH/.test(query) ? fixture('crossref-search-larch.json') : /^Deep Shortcut/.test(query) ? fixture('crossref-search-shortcut.json') : /^Translation/.test(query) ? fixture('crossref-search-translation.json') : JSON.stringify(empty) }],
    [/api\.crossref\.org\/works\/10\.5555%2Fcvpr\.2016\.90$/i, () => fixture('crossref-work-cvpr2016.json')],
    [/aclanthology\.org\/N19-9423\.bib$/, () => fixture('acl-N19-9423.bib')],
    // DBLP: by the arXiv record when the id is known, else by the title itself. An id it has no fixture for is a paper it does not hold.
    [/sparql\.dblp\.org\/sparql\?query=(.+)$/, match => {
      const query = decodeURIComponent(match[1])
      const arxiv = query.match(/10\.48550\/ARXIV\.([\d.]+)>/)?.[1]
      if (arxiv) return overrides.dblp?.includes(arxiv) ? fixture(`dblp-arxiv-${arxiv}.json`) : JSON.stringify({ results: { bindings: [] } })
      return /learning portable visual features/.test(query) && overrides.dblp?.includes('portable') ? fixture('dblp-title-portable.json') : JSON.stringify({ results: { bindings: [] } })
    }],
    [/api\.openreview\.net\/notes\/search\?term=([^&]+)/, match => /^Mars/.test(decodeURIComponent(match[1])) ? fixture('openreview-v1-mars.json') : JSON.stringify({ notes: [] })],
    [/api2\.openreview\.net\/notes\/search\?term=([^&]+)/, match => { const term = decodeURIComponent(match[1]); return /^Translation/.test(term) ? fixture('openreview-v2-translation.json') : JSON.stringify({ notes: [] }) }],
    [/proceedings\.neurips\.cc\/paper_files\/paper\/2017$/, () => fixture('neurips-2017.html')],
    [/proceedings\.neurips\.cc\/paper_files\/paper\/2017\/file\/7c1f0a93b25e4d68a1c7e05b9d3f2a64-Bibtex\.bib$/, () => fixture('neurips-2017-translation.bib')],
    [/proceedings\.(neurips|iclr)\.cc\/paper_files\/paper\/\d{4}$/, () => '<html><ul class="paper-list"></ul></html>'],
    [/proceedings\.mlr\.press\/$/, () => fixture('pmlr-index.html')],
    [/proceedings\.mlr\.press\/v139\/$/, () => fixture('pmlr-v139.html')],
    [/proceedings\.mlr\.press\/v139\/radcliffe21a\.html$/, () => fixture('pmlr-v139-radcliffe21a.html')],
    [/proceedings\.mlr\.press\/v\d+\/$/, () => '<html></html>'],
  ]
  const fetch = async address => {
    const url = String(address)
    calls.push(url)
    for (const [pattern, answer] of [...(overrides.routes ?? []), ...routes]) {
      const match = url.match(pattern)
      if (!match) continue
      const body = await answer(match)
      if (body instanceof Response) return body
      return body === null ? new Response('not found', { status: 404 }) : new Response(body, { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }
  return { fetch, calls }
}

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-published-'))
  const sql = openStore(path.join(dir, 'db.sqlite'))
  return { sql, close() { sql.close?.(); fs.rmSync(dir, { recursive: true, force: true }) } }
}

test('venues: one venue under its many names, and the three ways it is printed', () => {
  for (const name of ['NeurIPS', 'NIPS 2017', 'Advances in Neural Information Processing Systems 30', 'neural information processing systems', 'Proc. NeurIPS']) assert.equal(venueOf(name)?.id, 'neurips', name)
  assert.equal(venueOf('ICLR (Poster)')?.id, 'iclr')
  assert.equal(venueOf('The Thirteenth International Conference on Learning Representations')?.id, 'iclr')
  assert.equal(venueOf('2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)')?.id, 'cvpr')
  assert.equal(venueOf('Proceedings of the 38th International Conference on Machine Learning')?.id, 'icml')
  assert.equal(venueOf('Proceedings of the 2019 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies, Volume 1 (Long and Short Papers)')?.id, 'naacl')
  assert.equal(venueOf('IEEE Transactions on Pattern Analysis and Machine Intelligence')?.kind, 'journal')
  // Not the conference itself, and not a venue at all.
  assert.equal(venueOf('NeurIPS 2023 Workshop on Deep Learning and Differential Equations'), null)
  assert.equal(venueOf('Findings of the Association for Computational Linguistics: EMNLP 2021'), null)
  assert.equal(venueOf('arXiv preprint arXiv:1706.90417'), null)
  assert.equal(venueOf('CoRR'), null)
  assert.equal(venueOf('Journal of Obscure Results'), null)
  // A name that only begins like a known one, or carries another acronym, is another venue.
  assert.equal(venueOf('2023 4th International Conference on Computer Vision, Image and Deep Learning (CVIDL)'), null)
  assert.equal(venueOf('International Conference on Machine Learning and Applications'), null)
  assert.equal(venueOf('Pacific-Asia Conference on Knowledge Discovery and Data Mining (PAKDD)'), null)
  assert.equal(venueOf('AAAI/ACM Conference on AI, Ethics, and Society'), null)
  assert.equal(venueOf('Proceedings of the 26th ACM SIGKDD International Conference on Knowledge Discovery & Data Mining')?.id, 'kdd')
  assert.equal(venueOf('KDD')?.id, 'kdd')

  assert.equal(venueName('NIPS', { year: 2017 }), 'Advances in Neural Information Processing Systems')
  assert.equal(venueName('ICML', { year: 2021 }), 'Proceedings of the 38th International Conference on Machine Learning')
  assert.equal(venueName('ICML', { year: 2015 }), 'Proceedings of the 32nd International Conference on Machine Learning')
  assert.equal(venueName('2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)', { year: 2016 }), 'Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition (CVPR)')
  assert.equal(venueName('CVPR', { year: 2018 }), 'Proceedings of the IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)')
  assert.equal(venueName('ICCV', { year: 2017 }), 'Proceedings of the IEEE International Conference on Computer Vision (ICCV)')
  assert.equal(venueName('IJCAI', { year: 2019 }), 'Proceedings of the Twenty-Eighth International Joint Conference on Artificial Intelligence')
  assert.equal(venueName('CVPR', { form: 'abbr', year: 2016 }), 'Proc. IEEE Conf. Comput. Vis. Pattern Recognit. (CVPR)')
  assert.equal(venueName('International Journal of Computer Vision', { form: 'abbr' }), 'Int. J. Comput. Vis.')
  assert.equal(venueName('Advances in Neural Information Processing Systems', { form: 'short' }), 'NeurIPS')
  // A venue the table does not know is never abbreviated; Crossref's dated IEEE names become book titles.
  assert.equal(venueName('Journal of Obscure Results', { form: 'abbr' }), 'Journal of Obscure Results')
  assert.equal(venueName('2023 4th International Conference on Computer Vision, Image and Deep Learning (CVIDL)'), 'Proceedings of the 2023 4th International Conference on Computer Vision, Image and Deep Learning (CVIDL)')
  // The Anthology's titles differ by year and volume: the record's own is kept.
  const naacl = 'Proceedings of the 2019 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies, Volume 1 (Long and Short Papers)'
  assert.equal(venueName(naacl, { year: 2019 }), naacl)
  assert.equal(venueName('ACL', { year: 2020 }), 'Proceedings of the Annual Meeting of the Association for Computational Linguistics')
  assert.equal(venueLabel('Advances in Neural Information Processing Systems', '2017'), 'NeurIPS 2017')
  assert.deepEqual([20, 21, 28, 30, 33].map(ordinalWord), ['Twentieth', 'Twenty-First', 'Twenty-Eighth', 'Thirtieth', 'Thirty-Third'])
})

test('titles and names survive the .bst: protected capitals, accents as commands, math left alone', () => {
  assert.equal(protectTitle('LARCH: Pre-training of Deep Bidirectional Encoders for Language Understanding'), '{LARCH}: Pre-training of Deep Bidirectional Encoders for Language Understanding')
  assert.equal(protectTitle('Translation Without Recurrence'), 'Translation Without Recurrence')
  assert.equal(protectTitle('Sparse Q-MAP'), 'Sparse {Q-MAP}')
  assert.equal(protectTitle('V-Mesh: Convolutional Networks for Geological Image Segmentation'), '{V-Mesh}: Convolutional Networks for Geological Image Segmentation')
  assert.equal(protectTitle('ImageNet Retrieval with Shallow Convolutional Encoders'), '{ImageNet} Retrieval with Shallow Convolutional Encoders')
  assert.equal(protectTitle('Auto-Tuning Variational Bayes'), 'Auto-Tuning Variational {Bayes}')
  assert.equal(protectTitle('A Non-Gaussian View of NWL-4 and HexNet-50 in 3D'), 'A Non-{Gaussian} View of {NWL-4} and {HexNet-50} in {3D}')
  assert.equal(protectTitle('Vitamin D and Type I Errors: A Review'), 'Vitamin {D} and Type {I} Errors: A Review')
  assert.equal(protectTitle('Learning in $O(N^2)$ Time with {SGD}'), 'Learning in $O(N^2)$ Time with {SGD}')
  assert.equal(protectTitle('基于深度学习的图像识别研究综述'), '基于深度学习的图像识别研究综述')
  assert.equal(texAccents('Łucjan Brzoza, Imre Kollár, Jürgen Feldhaus, François Maret, Özge Türel, Tomáš Hruška, 张三'), '{\\L}ucjan Brzoza, Imre Koll{\\\'a}r, J{\\"u}rgen Feldhaus, Fran{\\c{c}}ois Maret, {\\"O}zge T{\\"u}rel, Tom{\\\'a}{\\v{s}} Hru{\\v{s}}ka, 张三')
  assert.equal(texAccents('pages 3–10 — “quoted”'), "pages 3--10 --- ``quoted''")
})

test('the target is read from the project: the kit\'s package, the class, the .bst', () => {
  const target = source => detectBibTarget(parsePreamble(source))
  assert.equal(target('\\documentclass{article}\n\\usepackage[final]{neurips_2026}\n\\begin{document}\\bibliographystyle{plainnat}\\end{document}'), 'neurips')
  assert.equal(target('\\documentclass{article}\n\\usepackage{iclr2026_conference,times}\n\\begin{document}\\bibliographystyle{iclr2026_conference}\\end{document}'), 'iclr')
  assert.equal(target('\\documentclass{article}\n\\usepackage{icml2026}\n\\begin{document}\\bibliographystyle{icml2026}\\end{document}'), 'icml')
  assert.equal(target('\\documentclass[letterpaper]{article}\n\\usepackage{aaai26}\n\\begin{document}\\end{document}'), 'aaai')
  assert.equal(target('\\documentclass[11pt]{article}\n\\usepackage[review]{acl}\n\\begin{document}\\bibliographystyle{acl_natbib}\\end{document}'), 'acl')
  assert.equal(target('\\documentclass[10pt,twocolumn,letterpaper]{article}\n\\usepackage[review]{cvpr}\n\\begin{document}\\bibliographystyle{ieeenat_fullname}\\end{document}'), 'cvpr')
  assert.equal(target('\\documentclass[journal]{IEEEtran}\n\\begin{document}\\bibliographystyle{IEEEtran}\\end{document}'), 'ieee')
  assert.equal(target('\\documentclass[sigconf]{acmart}\n\\begin{document}\\bibliographystyle{ACM-Reference-Format}\\end{document}'), 'acm')
  assert.equal(target('\\documentclass[runningheads]{llncs}\n\\begin{document}\\bibliographystyle{splncs04}\\end{document}'), 'lncs')
  assert.equal(target('\\documentclass{ctexart}\n\\usepackage{gbt7714}\n\\begin{document}\\bibliographystyle{gbt7714-numerical}\\end{document}'), 'gbt7714')
  assert.equal(target('\\documentclass{article}\n\\usepackage[backend=biber,style=gb7714-2015]{biblatex}\n\\begin{document}\\end{document}'), 'gbt7714')
  assert.equal(target('\\documentclass{article}\n\\usepackage[style=apa]{biblatex}\n\\begin{document}\\end{document}'), 'biblatex')
  assert.equal(target('\\documentclass{article}\n\\begin{document}\\bibliographystyle{plain}\\end{document}'), 'plain')
  assert.equal(target('\\documentclass{article}\n\\begin{document}\\end{document}'), null)
})

test('one paper, written for different targets', () => {
  const published = { ...TRANSLATION, type: 'conference', venue: 'Advances in Neural Information Processing Systems', date: '2017', volume: '30', pages: '4410-4421', publisher: 'Curran Associates, Inc.' }
  // Only on arXiv: each target's way of saying so.
  assert.equal(isPreprint(TRANSLATION), true)
  assert.match(bibEntry(TRANSLATION, { target: 'neurips' }).text, /^@article\{brandao2017translation,\n {2}title {3}= \{Translation Without Recurrence\},\n {2}author {2}= \{Mateus Brand\{\\~a\}o and Ingrid Solheim and \{\\L\}ucja Kowal\},\n {2}journal = \{arXiv preprint arXiv:1706\.90417\},\n {2}year {4}= \{2017\}\n\}$/)
  assert.match(bibEntry(TRANSLATION, { target: 'acl' }).text, /@misc\{[\s\S]*journal = \{Computing Research Repository\},\n\s+volume\s+= \{arXiv:1706\.90417\}/)
  assert.match(bibEntry(TRANSLATION, { target: 'ieee' }).text, /@misc\{[\s\S]*note\s+= \{arXiv:1706\.90417\}/)
  assert.match(bibEntry(TRANSLATION, { target: 'biblatex' }).text, /@online\{[\s\S]*Łucja Kowal[\s\S]*eprint\s+= \{1706\.90417\},\n\s+eprinttype = \{arxiv\}/)
  // Published: the venue as each target names it, and no trace of arXiv.
  assert.equal(isPreprint(published), false)
  const neurips = bibEntry(published, { target: 'neurips' })
  assert.equal(neurips.type, 'inproceedings')
  assert.deepEqual(neurips.fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'volume', 'pages', 'publisher'])
  assert.doesNotMatch(neurips.text, /arxiv|eprint|url/i)
  assert.match(bibEntry(published, { target: 'ieee' }).text, /booktitle = \{Proc\. Adv\. Neural Inf\. Process\. Syst\.\},\n\s+year\s+= \{2017\},\n\s+pages\s+= \{4410--4421\}\n\}$/)
  assert.match(bibEntry(published, { target: 'cvpr' }).text, /booktitle = \{NeurIPS\},\n\s+year\s+= \{2017\},\n\s+pages\s+= \{4410--4421\}\n\}$/)
  // The target's choice can be overridden for a project.
  assert.match(bibEntry(published, { target: 'cvpr', venue: 'official' }).text, /booktitle = \{Advances in Neural Information Processing Systems\}/)
  // ACL keeps what its Anthology gives: month, address, publisher, DOI and link.
  const larch = { ...LARCH, type: 'conference', date: '2019-06', venue: 'Proceedings of the 2019 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies, Volume 1 (Long and Short Papers)', pages: '3907-3922', publisher: 'Association for Computational Linguistics', place: 'Minneapolis, Minnesota', url: 'https://aclanthology.org/N19-9423/', ids: { ...LARCH.ids, doi: '10.18653/v1/n19-9423' } }
  assert.deepEqual(bibEntry(larch, { target: 'acl' }).fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'month', 'pages', 'publisher', 'address', 'doi', 'url'])
  assert.match(bibEntry(larch, { target: 'acl' }).text, /title\s+= \{\{LARCH\}: Pre-training of Deep Bidirectional Encoders for Language Understanding\}[\s\S]*month\s+= jun,/)
  // Elsewhere it is an entry like any other, with the publisher its own record names.
  assert.deepEqual(bibEntry(larch, { target: 'neurips' }).fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'pages', 'publisher'])
  // A book: its title is not re-cased by a .bst, so nothing is braced; the place of publication is kept.
  const book = { kind: 'paper', type: 'book', title: 'Pattern Analysis and Statistical Inference', authors: ['Corinne M. Ashby'], date: '2006', publisher: 'Springer', place: 'New York', ids: { isbn: '9780000031075' }, citeKey: 'ashby2006pattern' }
  assert.equal(bibEntry(book, { target: 'acm' }).text, '@book{ashby2006pattern,\n  title     = {Pattern Analysis and Statistical Inference},\n  author    = {Corinne M. Ashby},\n  year      = {2006},\n  publisher = {Springer},\n  address   = {New York},\n  isbn      = {9780000031075}\n}')
  // A page that is not a paper: an address every .bst prints, and the day it was read.
  const blog = { kind: 'blog', title: 'The Slow Lesson', authors: ['Rhea Sandoval'], date: '2019-03-13', url: 'http://www.example.org/notes/SlowLesson.html', capturedAt: '2026-11-23T01:00:00Z', citeKey: 'sandoval2019slow' }
  assert.match(bibEntry(blog, { target: 'neurips' }).text, /howpublished = \{\\url\{http:\/\/www\.example\.org\/notes\/SlowLesson\.html\}\},\n\s+year\s+= \{2019\},\n\s+note\s+= \{Accessed: 2026-11-23\}/)
  assert.match(bibEntry(blog, { target: 'gbt7714' }).text, /url\s+= \{http:\/\/www\.example\.org\/notes\/SlowLesson\.html\},\n\s+urldate = \{2026-11-23\}/)
  assert.equal(formatBib([published, book], { target: 'neurips' }).split('\n\n').length, 2)
  assert.equal(formatBib([published], { target: 'neurips', keys: new Map([[undefined, 'x']]) }).startsWith('@inproceedings{x,'), true)
})

test('what an entry lacks, and pages in a citation', () => {
  assert.deepEqual(entryIssues(TRANSLATION), { missing: [], weak: [], preprint: true })
  assert.deepEqual(entryIssues({ kind: 'paper', title: 'A draft' }), { missing: ['authors', 'year', 'venue'], weak: [], preprint: false })
  const conference = { kind: 'paper', type: 'conference', title: 'T', authors: ['A B'], date: '2020', venue: 'Proceedings of the 26th ACM SIGKDD International Conference on Knowledge Discovery and Data Mining' }
  assert.deepEqual(entryIssues(conference, { target: 'neurips' }), { missing: [], weak: ['pages'], preprint: false })
  assert.deepEqual(entryIssues(conference, { target: 'acm' }), { missing: ['pages'], weak: [], preprint: false })
  // ICLR's papers had no page numbers; a book needs its publisher, and its place where the style prints one.
  assert.deepEqual(entryIssues({ ...conference, venue: 'ICLR' }, { target: 'acm' }), { missing: [], weak: ['publisher'], preprint: false })
  assert.deepEqual(entryIssues({ kind: 'paper', type: 'book', title: 'T', authors: ['A B'], date: '2006' }, { target: 'gbt7714' }), { missing: ['publisher'], weak: ['place'], preprint: false })
  assert.equal(pageLocator('42'), 'p.~42')
  assert.equal(pageLocator('pp. 33-35'), 'pp.~33--35')
  assert.equal(pageLocator('12, 15–18'), 'pp.~12, 15--18')
  assert.equal(pageLocator('xii'), 'p.~xii')
  assert.equal(pageLocator('ch. 3'), 'ch. 3')
  assert.equal(pageLocator('第 42 页', { target: 'gbt7714' }), '42')
  assert.equal(pageLocator('33-35', { target: 'biblatex' }), '33--35')
  assert.equal(citeCommand('ashby2006pattern', { pages: '33-35' }), '\\cite[pp.~33--35]{ashby2006pattern}')
  assert.equal(citeCommand(['a', 'b'], { command: 'citep' }), '\\citep{a,b}')
  assert.equal(bibTarget('nope').id, 'plain')
  // A book's edition: a word for the classic styles, a number where the style writes "2nd ed." or "第 2 版" itself.
  assert.deepEqual(['2', '2nd ed.', 'Second Edition', '第2版', '第二版', 'Revised'].map(edition => editionFor(edition, bibTarget('neurips'))), ['Second', 'Second', 'Second', 'Second', 'Second', 'Revised'])
  assert.deepEqual(['2', '2nd ed.', 'second', '第三版'].map(edition => editionFor(edition, bibTarget('gbt7714'))), ['2', '2', '2', '3'])
  // Every target has a way for each kind of entry, and its own name.
  for (const target of BIB_TARGETS) assert.match(bibEntry(TRANSLATION, { target: target.id }).text, /^@(article|misc|online)\{brandao2017translation,/, target.id)
  assert.match(bibEntry(TRANSLATION, { target: 'aaai' }).text, /@misc\{[\s\S]*eprint\s+= \{1706\.90417\},\n\s+archivePrefix = \{arXiv\},\n\s+url\s+= \{https:\/\/arxiv\.org\/abs\/1706\.90417\}/)
  assert.match(bibEntry(TRANSLATION, { target: 'nature' }).text, /howpublished = \{Preprint at \\url\{https:\/\/arxiv\.org\/abs\/1706\.90417\}\},\n\s+year\s+= \{2017\}/)
})

test('the published version of a preprint, from the venue\'s own record', async t => {
  const db = store()
  t.after(() => db.close())
  const { fetch, calls } = services()
  const published = createPublished(db.sql, { fetch, gap: 0 })

  await t.test('NeurIPS: OpenAlex knows the page, the proceedings give the entry', async () => {
    const result = await published.find(TRANSLATION)
    assert.equal(result.found, true)
    assert.equal(result.via, 'openalex')
    assert.deepEqual({ type: result.record.type, venue: result.record.venue, date: result.record.date, volume: result.record.volume, publisher: result.record.publisher },
      { type: 'conference', venue: 'Advances in Neural Information Processing Systems', date: '2017', volume: '30', publisher: 'Curran Associates, Inc.' })
    // The NeurIPS file of 2017 has no pages: OpenAlex's are kept.
    assert.equal(result.record.pages, '4410-4421')
    assert.equal(result.record.published.source, 'neurips')
    assert.equal(result.record.url, 'https://proceedings.neurips.cc/paper_files/paper/2017/hash/7c1f0a93b25e4d68a1c7e05b9d3f2a64-Abstract.html')
    // Nothing else was asked once the page was known.
    assert.deepEqual(calls.map(url => new URL(url).host), ['api.openalex.org', 'proceedings.neurips.cc'])
    // The item keeps its title's capitals, its authors and its arXiv id; the entry no longer mentions arXiv.
    const patch = publishedPatch(TRANSLATION, result.record)
    assert.equal(patch.title, undefined)
    assert.equal(patch.authors, undefined)
    assert.deepEqual(patch.ids, { arxiv: '1706.90417' })
    const entry = bibEntry({ ...TRANSLATION, ...patch }, { target: 'neurips' })
    assert.equal(entry.text, '@inproceedings{brandao2017translation,\n  title     = {Translation Without Recurrence},\n  author    = {Mateus Brand{\\~a}o and Ingrid Solheim and {\\L}ucja Kowal},\n  booktitle = {Advances in Neural Information Processing Systems},\n  year      = {2017},\n  volume    = {30},\n  pages     = {4410--4421},\n  publisher = {Curran Associates, Inc.}\n}')
    // Asked again: from the cache.
    const before = calls.length
    assert.equal((await published.find(TRANSLATION)).cached, true)
    assert.equal(calls.length, before)
  })

  await t.test('ICLR 2015: the DBLP record OpenReview mirrors, found in its older API', async () => {
    const result = await published.find(MARS)
    assert.equal(result.found, true)
    assert.equal(result.via, 'dblp')
    assert.equal(result.record.venue, 'ICLR (Poster)')
    assert.equal(result.record.date, '2015')
    const entry = bibEntry({ ...MARS, ...publishedPatch(MARS, result.record) }, { target: 'iclr' })
    assert.equal(entry.text, '@inproceedings{kuiper2014mars,\n  title     = {{Mars}: A Method for Adaptive Step Sizes},\n  author    = {Daan P. Kuiper and Jia Bo},\n  booktitle = {International Conference on Learning Representations},\n  year      = {2015}\n}')
  })

  await t.test('NAACL: Crossref finds the DOI, the Anthology gives the entry', async () => {
    const result = await published.find(LARCH)
    assert.equal(result.found, true)
    assert.equal(result.via, 'crossref')
    assert.equal(result.record.published.source, 'acl')
    assert.deepEqual({ date: result.record.date, pages: result.record.pages, place: result.record.place, publisher: result.record.publisher, doi: result.record.ids.doi },
      { date: '2019-06', pages: '3907-3922', place: 'Minneapolis, Minnesota', publisher: 'Association for Computational Linguistics', doi: '10.18653/v1/n19-9423' })
    assert.match(bibEntry({ ...LARCH, ...publishedPatch(LARCH, result.record) }, { target: 'acl' }).text, /booktitle = \{Proceedings of the 2019 Conference of the North American Chapter[\s\S]*address\s+= \{Minneapolis, Minnesota\},\n\s+doi\s+= \{10\.18653\/v1\/n19-9423\},\n\s+url\s+= \{https:\/\/aclanthology\.org\/N19-9423\/\}/)
  })

  await t.test('CVPR: Crossref\'s record, named as the proceedings are', async () => {
    const result = await published.find(SHORTCUT)
    assert.equal(result.found, true)
    assert.equal(result.record.venue, '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)')
    assert.equal(result.record.pages, '1184-1192')
    const item = { ...SHORTCUT, ...publishedPatch(SHORTCUT, result.record) }
    assert.match(bibEntry(item, { target: 'neurips' }).text, /booktitle = \{Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition \(CVPR\)\},\n\s+year\s+= \{2016\},\n\s+pages\s+= \{1184--1192\}\n\}$/)
    assert.match(bibEntry(item, { target: 'cvpr' }).text, /booktitle = \{CVPR\}/)
  })

  await t.test('ICML: no DOI, and DBLP cannot be reached — PMLR\'s volume for that year has it', async () => {
    const offline = services({ routes: [[/sparql\.dblp\.org/, () => new Response('bad gateway', { status: 502 })]] })
    const result = await createPublished(db.sql, { fetch: offline.fetch, gap: 0 }).find(PORTABLE)
    assert.deepEqual(result.failures, ['dblp: sparql.dblp.org 502'])
    assert.equal(result.found, true)
    assert.equal(result.via, 'pmlr')
    assert.deepEqual({ venue: result.record.venue, volume: result.record.volume, pages: result.record.pages, publisher: result.record.publisher, series: result.record.series },
      { venue: 'Proceedings of the 38th International Conference on Machine Learning', volume: '139', pages: '7214-7229', publisher: 'PMLR', series: 'Proceedings of Machine Learning Research' })
    assert.equal(bibEntry({ ...PORTABLE, ...publishedPatch(PORTABLE, result.record) }, { target: 'icml' }).text,
      '@inproceedings{radcliffe2021learning,\n  title     = {Learning Portable Visual Features From Caption Supervision},\n  author    = {Alma Radcliffe and Jun Woo Kang},\n  booktitle = {Proceedings of the 38th International Conference on Machine Learning},\n  year      = {2021},\n  volume    = {139},\n  series    = {Proceedings of Machine Learning Research},\n  pages     = {7214--7229},\n  publisher = {PMLR}\n}')
  })
})

test('DBLP: the record that shares a preprint\'s title and an author', async t => {
  const db = store()
  t.after(() => db.close())

  await t.test('NeurIPS 2017 when OpenAlex has no link: DBLP names the page, the proceedings give the entry', async () => {
    const { fetch, calls } = services({ dblp: ['1706.90417'], routes: [[/api\.openalex\.org/, () => null]] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(TRANSLATION)
    assert.deepEqual([result.found, result.via, result.record.published.source, result.record.venue, result.record.pages], [true, 'dblp', 'neurips', 'Advances in Neural Information Processing Systems', '4410-4421'])
    assert.deepEqual(calls.map(url => new URL(url).host), ['api.openalex.org', 'sparql.dblp.org', 'proceedings.neurips.cc'])
  })

  await t.test('ICLR 2014 had no proceedings: venue and year are what there is, under the arXiv record\'s own key', async () => {
    const tuned = { kind: 'paper', title: 'Auto-Tuning Variational Bayes', authors: ['Daan P. Kuiper', 'Mara Wellens'], date: '2013-12-20', ids: { arxiv: '1312.9914' }, citeKey: 'kuiper2013auto' }
    const { fetch } = services({ dblp: ['1312.9914'] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(tuned)
    assert.deepEqual([result.found, result.via, result.record.type, result.record.venue, result.record.date], [true, 'dblp', 'conference', 'ICLR', '2014'])
    assert.equal(bibEntry({ ...tuned, ...publishedPatch(tuned, result.record) }, { target: 'neurips' }).text,
      '@inproceedings{kuiper2013auto,\n  title     = {Auto-Tuning Variational {Bayes}},\n  author    = {Daan P. Kuiper and Mara Wellens},\n  booktitle = {International Conference on Learning Representations},\n  year      = {2014}\n}')
  })

  await t.test('by title alone, and on to PMLR for the entry', async () => {
    const { fetch } = services({ dblp: ['portable'] })
    const { ids, ...untagged } = PORTABLE
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(untagged)
    assert.deepEqual([result.found, result.via, result.record.published.source, result.record.volume, result.record.pages], [true, 'dblp', 'pmlr', '139', '7214-7229'])
  })

  await t.test('DBLP holds only the preprint: it is one, and no proceedings are read through', async () => {
    const bounded = { kind: 'paper', title: 'Bounded Policy Improvement Algorithms', authors: ['Jonas Schuller', 'Filipa Wolak'], date: '2017-07-20', ids: { arxiv: '1707.96347' } }
    const { fetch, calls } = services({ dblp: ['1707.96347'] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(bounded)
    assert.deepEqual([result.found, result.failures], [false, []])
    assert.equal(calls.some(url => /proceedings\.(neurips|iclr|mlr)/.test(url)), false)
  })
})

test('what is not a publication: reposts, look-alikes, submissions; and what an unreachable service means', async t => {
  const db = store()
  t.after(() => db.close())

  await t.test('a title that only contains the one asked for is another paper', async () => {
    // Without OpenAlex's link, the searches return "Tensor Product Translation Without Recurrence" and reposts on a preprint server.
    const { fetch } = services({ routes: [[/api\.openalex\.org/, () => null], [/proceedings\.neurips\.cc\/paper_files\/paper\/2017$/, () => '<html><ul class="paper-list"></ul></html>']] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find({ ...TRANSLATION, ids: { arxiv: '1706.90418' } })
    assert.equal(result.found, false)
    assert.deepEqual(result.failures, [])
  })

  await t.test('a paper nobody published stays a preprint, and is asked about again only after three days', async () => {
    const { fetch, calls } = services()
    let clock = Date.UTC(2026, 10, 23)
    const published = createPublished(db.sql, { fetch, gap: 0, now: () => clock })
    const draft = { kind: 'paper', title: 'An Unpublished Study of Nothing in Particular', authors: ['Ada Example'], ids: { arxiv: '2605.91234' } }
    assert.equal((await published.find(draft)).found, false)
    const asked = calls.length
    // OpenAlex, DBLP, OpenReview's two APIs and Crossref.
    assert.equal(asked, 5)
    assert.equal((await published.find(draft)).cached, true)
    assert.equal(calls.length, asked)
    clock += 4 * 86400_000
    assert.equal((await published.find(draft)).cached, undefined)
    assert.ok(calls.length > asked)
  })

  await t.test('services that cannot be reached are named, and the answer is not remembered', async () => {
    const down = async () => new Response('busy', { status: 503 })
    const published = createPublished(db.sql, { fetch: down, gap: 0 })
    const draft = { kind: 'paper', title: 'A Paper Looked Up While Everything Is Down', authors: ['Ada Example'], ids: { arxiv: '2401.90001' } }
    const result = await published.find(draft)
    assert.equal(result.found, false)
    assert.ok(result.failures.some(failure => /openalex.*503/.test(failure)))
    assert.ok(result.failures.some(failure => /crossref.*503/.test(failure)))
    assert.equal((await published.find(draft)).cached, undefined)
  })

  await t.test('what one person\'s entry says is not another person\'s answer: its DOI and its title are part of what is remembered', async () => {
    const other = { message: { DOI: '10.5555/other', type: 'journal-article', title: ['A Totally Different Paper'], author: [{ given: 'Eve', family: 'Example' }], 'container-title': ['Journal of Something Else'], issued: { 'date-parts': [[2021]] }, page: '1-2' } }
    const { fetch } = services({ routes: [[/api\.crossref\.org\/works\/10\.5555%2Fother$/, () => JSON.stringify(other)]] })
    const published = createPublished(db.sql, { fetch, gap: 0 })
    // An entry that names a preprint's arXiv id with a DOI of its own: its owner gets what that DOI is…
    const theirs = await published.find({ ...TRANSLATION, authors: ['Mateus Brandão'], ids: { arxiv: '1706.90417', doi: '10.5555/other' } })
    assert.equal(theirs.record?.title, 'A Totally Different Paper')
    // …and nobody else who asks about that arXiv id does.
    const mine = await published.find(TRANSLATION)
    assert.notEqual(mine.cached, true)
    assert.deepEqual([mine.found, mine.record?.venue, mine.record?.ids?.doi], [true, 'Advances in Neural Information Processing Systems', undefined])
    // The same through a title: an arXiv id given another paper's title finds that paper, for that entry alone.
    const borrowed = await published.find({ kind: 'paper', title: 'Deep Shortcut Networks for Image Recognition', authors: [], ids: { arxiv: '1512.99999' } })
    assert.equal(borrowed.record?.title, 'Deep Shortcut Networks for Image Recognition')
    const real = await published.find({ kind: 'paper', title: 'A Preprint Nobody Has Published Yet', authors: ['Ada Example'], ids: { arxiv: '1512.99999' } })
    assert.deepEqual([real.cached, real.found], [undefined, false])
  })

  await t.test('a DOI an index gives is the paper only when its record is: the same title and an author in common', async () => {
    // OpenAlex joins the preprint to a DOI whose record is another paper (an index's mistake, or a reused id).
    const openalex = { id: 'W1', title: 'An Ordinary Preprint About Graphs', publication_year: 2020, locations: [{ doi: 'https://doi.org/10.5555/mixup', version: 'publishedVersion', source: { type: 'journal', display_name: 'Journal of Mixups' } }] }
    const mixup = { message: { DOI: '10.5555/mixup', type: 'journal-article', title: ['Something Else Entirely'], author: [{ given: 'Eve', family: 'Example' }], 'container-title': ['Journal of Mixups'], issued: { 'date-parts': [[2020]] } } }
    const { fetch } = services({ routes: [[/api\.openalex\.org\/works\/doi:10\.48550\/arXiv\.2001\.99999/, () => JSON.stringify(openalex)], [/api\.crossref\.org\/works\/10\.5555%2Fmixup$/, () => JSON.stringify(mixup)]] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find({ kind: 'paper', title: 'An Ordinary Preprint About Graphs', authors: ['Ada Example'], ids: { arxiv: '2001.99999' } })
    assert.notEqual(result.record?.title, 'Something Else Entirely')
  })

  assert.equal(samePaper({ title: 'Translation Without Recurrence', authors: ['Mateus Brandão'] }, { title: 'Translation without recurrence.', authors: ['Brandão, Mateus', 'Solheim, Ingrid'] }), true)
  assert.equal(samePaper({ title: 'Translation Without Recurrence', authors: ['Mateus Brandão'] }, { title: 'Translation Without Recurrence', authors: ['Rémi Valcourt'] }), false)
  assert.equal(samePaper({ title: 'Translation Without Recurrence', authors: [] }, { title: 'Tensor Product Translation Without Recurrence', authors: [] }), false)
  assert.equal(samePaper({ title: 'Preface' }, { title: 'Preface' }), false)
})
