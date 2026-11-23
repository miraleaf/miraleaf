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
 * test/fixtures/published holds what the services answered on 2026-11-23,
 * trimmed to the fields read: OpenAlex works by arXiv DOI, Crossref searches
 * and one work, DBLP's SPARQL answers to the lookup's own queries, OpenReview
 * searches in both of its APIs, the NeurIPS 2017 listing and one of its BibTeX files, PMLR's index, the ICML 2021 volume and
 * one paper page, and an ACL Anthology .bib.
 */
const fixture = name => fs.readFileSync(new URL(`./fixtures/published/${name}`, import.meta.url), 'utf8')
const ATTENTION = { kind: 'paper', title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer', 'Łukasz Kaiser'], date: '2017-06-12', ids: { arxiv: '1706.03762' }, citeKey: 'vaswani2017attention' }
const ADAM = { kind: 'paper', title: 'Adam: A Method for Stochastic Optimization', authors: ['Diederik P. Kingma', 'Jimmy Ba'], date: '2014-12-22', ids: { arxiv: '1412.6980' }, citeKey: 'kingma2014adam' }
const BERT = { kind: 'paper', title: 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding', authors: ['Jacob Devlin', 'Ming-Wei Chang', 'Kenton Lee', 'Kristina Toutanova'], date: '2018-10-11', ids: { arxiv: '1810.04805' }, citeKey: 'devlin2018bert' }
const RESNET = { kind: 'paper', title: 'Deep Residual Learning for Image Recognition', authors: ['Kaiming He', 'Xiangyu Zhang', 'Shaoqing Ren', 'Jian Sun'], date: '2015-12-10', ids: { arxiv: '1512.03385' }, citeKey: 'he2015deep' }
const CLIP = { kind: 'paper', title: 'Learning Transferable Visual Models From Natural Language Supervision', authors: ['Alec Radford', 'Jong Wook Kim'], date: '2021-02-26', ids: { arxiv: '2103.00020' }, citeKey: 'radford2021learning' }

/** The services, answering from the fixtures; `calls` records every address asked. */
function services(overrides = {}) {
  const calls = []
  const empty = { message: { items: [] } }
  const routes = [
    [/api\.openalex\.org\/works\/doi:10\.48550\/arXiv\.([\d.]+)/, match => fs.existsSync(new URL(`./fixtures/published/openalex-${match[1]}.json`, import.meta.url)) ? fixture(`openalex-${match[1]}.json`) : null],
    [/api\.crossref\.org\/works\?query\.title=([^&]+)/, match => { const query = decodeURIComponent(match[1]); return /^BERT/.test(query) ? fixture('crossref-search-bert.json') : /^Deep Residual/.test(query) ? fixture('crossref-search-resnet.json') : /^Attention/.test(query) ? fixture('crossref-search-attention.json') : JSON.stringify(empty) }],
    [/api\.crossref\.org\/works\/10\.1109%2Fcvpr\.2016\.90$/i, () => fixture('crossref-work-cvpr2016.json')],
    [/aclanthology\.org\/N19-1423\.bib$/, () => fixture('acl-N19-1423.bib')],
    // DBLP: by the arXiv record when the id is known, else by the title itself. An id it has no fixture for is a paper it does not hold.
    [/sparql\.dblp\.org\/sparql\?query=(.+)$/, match => {
      const query = decodeURIComponent(match[1])
      const arxiv = query.match(/10\.48550\/ARXIV\.([\d.]+)>/)?.[1]
      if (arxiv) return overrides.dblp?.includes(arxiv) ? fixture(`dblp-arxiv-${arxiv}.json`) : JSON.stringify({ results: { bindings: [] } })
      return /learning transferable visual models/.test(query) && overrides.dblp?.includes('clip') ? fixture('dblp-title-clip.json') : JSON.stringify({ results: { bindings: [] } })
    }],
    [/api\.openreview\.net\/notes\/search\?term=([^&]+)/, match => /^Adam/.test(decodeURIComponent(match[1])) ? fixture('openreview-v1-adam.json') : JSON.stringify({ notes: [] })],
    [/api2\.openreview\.net\/notes\/search\?term=([^&]+)/, match => { const term = decodeURIComponent(match[1]); return /^Scaling and evaluating/.test(term) ? fixture('openreview-v2-sae.json') : /^Attention/.test(term) ? fixture('openreview-v2-attention.json') : JSON.stringify({ notes: [] }) }],
    [/proceedings\.neurips\.cc\/paper_files\/paper\/2017$/, () => fixture('neurips-2017.html')],
    [/proceedings\.neurips\.cc\/paper_files\/paper\/2017\/file\/3f5ee243547dee91fbd053c1c4a845aa-Bibtex\.bib$/, () => fixture('neurips-2017-attention.bib')],
    [/proceedings\.(neurips|iclr)\.cc\/paper_files\/paper\/\d{4}$/, () => '<html><ul class="paper-list"></ul></html>'],
    [/proceedings\.mlr\.press\/$/, () => fixture('pmlr-index.html')],
    [/proceedings\.mlr\.press\/v139\/$/, () => fixture('pmlr-v139.html')],
    [/proceedings\.mlr\.press\/v139\/radford21a\.html$/, () => fixture('pmlr-v139-radford21a.html')],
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
  assert.equal(venueOf('arXiv preprint arXiv:1706.03762'), null)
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
  assert.equal(protectTitle('BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding'), '{BERT}: Pre-training of Deep Bidirectional Transformers for Language Understanding')
  assert.equal(protectTitle('Attention Is All You Need'), 'Attention Is All You Need')
  assert.equal(protectTitle('Mask R-CNN'), 'Mask {R-CNN}')
  assert.equal(protectTitle('U-Net: Convolutional Networks for Biomedical Image Segmentation'), '{U-Net}: Convolutional Networks for Biomedical Image Segmentation')
  assert.equal(protectTitle('ImageNet Classification with Deep Convolutional Neural Networks'), '{ImageNet} Classification with Deep Convolutional Neural Networks')
  assert.equal(protectTitle('Auto-Encoding Variational Bayes'), 'Auto-Encoding Variational {Bayes}')
  assert.equal(protectTitle('A Non-Gaussian View of GPT-4 and ResNet-50 in 3D'), 'A Non-{Gaussian} View of {GPT-4} and {ResNet-50} in {3D}')
  assert.equal(protectTitle('Vitamin D and Type I Errors: A Review'), 'Vitamin {D} and Type {I} Errors: A Review')
  assert.equal(protectTitle('Learning in $O(N^2)$ Time with {SGD}'), 'Learning in $O(N^2)$ Time with {SGD}')
  assert.equal(protectTitle('基于深度学习的图像识别研究综述'), '基于深度学习的图像识别研究综述')
  assert.equal(texAccents('Łukasz Kaiser, Piotr Dollár, Jürgen Schmidhuber, François Chollet, Özlem Türeci, Tomáš Mikolov, 张三'), '{\\L}ukasz Kaiser, Piotr Doll{\\\'a}r, J{\\"u}rgen Schmidhuber, Fran{\\c{c}}ois Chollet, {\\"O}zlem T{\\"u}reci, Tom{\\\'a}{\\v{s}} Mikolov, 张三')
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
  const published = { ...ATTENTION, type: 'conference', venue: 'Advances in Neural Information Processing Systems', date: '2017', volume: '30', pages: '5998-6008', publisher: 'Curran Associates, Inc.' }
  // Only on arXiv: each target's way of saying so.
  assert.equal(isPreprint(ATTENTION), true)
  assert.match(bibEntry(ATTENTION, { target: 'neurips' }).text, /^@article\{vaswani2017attention,\n {2}title {3}= \{Attention Is All You Need\},\n {2}author {2}= \{Ashish Vaswani and Noam Shazeer and \{\\L\}ukasz Kaiser\},\n {2}journal = \{arXiv preprint arXiv:1706\.03762\},\n {2}year {4}= \{2017\}\n\}$/)
  assert.match(bibEntry(ATTENTION, { target: 'acl' }).text, /@misc\{[\s\S]*journal = \{Computing Research Repository\},\n\s+volume\s+= \{arXiv:1706\.03762\}/)
  assert.match(bibEntry(ATTENTION, { target: 'ieee' }).text, /@misc\{[\s\S]*note\s+= \{arXiv:1706\.03762\}/)
  assert.match(bibEntry(ATTENTION, { target: 'biblatex' }).text, /@online\{[\s\S]*Łukasz Kaiser[\s\S]*eprint\s+= \{1706\.03762\},\n\s+eprinttype = \{arxiv\}/)
  // Published: the venue as each target names it, and no trace of arXiv.
  assert.equal(isPreprint(published), false)
  const neurips = bibEntry(published, { target: 'neurips' })
  assert.equal(neurips.type, 'inproceedings')
  assert.deepEqual(neurips.fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'volume', 'pages', 'publisher'])
  assert.doesNotMatch(neurips.text, /arxiv|eprint|url/i)
  assert.match(bibEntry(published, { target: 'ieee' }).text, /booktitle = \{Proc\. Adv\. Neural Inf\. Process\. Syst\.\},\n\s+year\s+= \{2017\},\n\s+pages\s+= \{5998--6008\}\n\}$/)
  assert.match(bibEntry(published, { target: 'cvpr' }).text, /booktitle = \{NeurIPS\},\n\s+year\s+= \{2017\},\n\s+pages\s+= \{5998--6008\}\n\}$/)
  // The target's choice can be overridden for a project.
  assert.match(bibEntry(published, { target: 'cvpr', venue: 'official' }).text, /booktitle = \{Advances in Neural Information Processing Systems\}/)
  // ACL keeps what its Anthology gives: month, address, publisher, DOI and link.
  const bert = { ...BERT, type: 'conference', date: '2019-06', venue: 'Proceedings of the 2019 Conference of the North American Chapter of the Association for Computational Linguistics: Human Language Technologies, Volume 1 (Long and Short Papers)', pages: '4171-4186', publisher: 'Association for Computational Linguistics', place: 'Minneapolis, Minnesota', url: 'https://aclanthology.org/N19-1423/', ids: { ...BERT.ids, doi: '10.18653/v1/n19-1423' } }
  assert.deepEqual(bibEntry(bert, { target: 'acl' }).fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'month', 'pages', 'publisher', 'address', 'doi', 'url'])
  assert.match(bibEntry(bert, { target: 'acl' }).text, /title\s+= \{\{BERT\}: Pre-training of Deep Bidirectional Transformers for Language Understanding\}[\s\S]*month\s+= jun,/)
  // Elsewhere it is an entry like any other, with the publisher its own record names.
  assert.deepEqual(bibEntry(bert, { target: 'neurips' }).fields.map(([name]) => name), ['title', 'author', 'booktitle', 'year', 'pages', 'publisher'])
  // A book: its title is not re-cased by a .bst, so nothing is braced; the place of publication is kept.
  const book = { kind: 'paper', type: 'book', title: 'Pattern Recognition and Machine Learning', authors: ['Christopher M. Bishop'], date: '2006', publisher: 'Springer', place: 'New York', ids: { isbn: '9780387310732' }, citeKey: 'bishop2006pattern' }
  assert.equal(bibEntry(book, { target: 'acm' }).text, '@book{bishop2006pattern,\n  title     = {Pattern Recognition and Machine Learning},\n  author    = {Christopher M. Bishop},\n  year      = {2006},\n  publisher = {Springer},\n  address   = {New York},\n  isbn      = {9780387310732}\n}')
  // A page that is not a paper: an address every .bst prints, and the day it was read.
  const blog = { kind: 'blog', title: 'The Bitter Lesson', authors: ['Rich Sutton'], date: '2019-03-13', url: 'http://www.incompleteideas.net/IncIdeas/BitterLesson.html', capturedAt: '2026-11-23T01:00:00Z', citeKey: 'sutton2019bitter' }
  assert.match(bibEntry(blog, { target: 'neurips' }).text, /howpublished = \{\\url\{http:\/\/www\.incompleteideas\.net\/IncIdeas\/BitterLesson\.html\}\},\n\s+year\s+= \{2019\},\n\s+note\s+= \{Accessed: 2026-11-23\}/)
  assert.match(bibEntry(blog, { target: 'gbt7714' }).text, /url\s+= \{http:\/\/www\.incompleteideas\.net\/IncIdeas\/BitterLesson\.html\},\n\s+urldate = \{2026-11-23\}/)
  assert.equal(formatBib([published, book], { target: 'neurips' }).split('\n\n').length, 2)
  assert.equal(formatBib([published], { target: 'neurips', keys: new Map([[undefined, 'x']]) }).startsWith('@inproceedings{x,'), true)
})

test('what an entry lacks, and pages in a citation', () => {
  assert.deepEqual(entryIssues(ATTENTION), { missing: [], weak: [], preprint: true })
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
  assert.equal(citeCommand('bishop2006pattern', { pages: '33-35' }), '\\cite[pp.~33--35]{bishop2006pattern}')
  assert.equal(citeCommand(['a', 'b'], { command: 'citep' }), '\\citep{a,b}')
  assert.equal(bibTarget('nope').id, 'plain')
  // A book's edition: a word for the classic styles, a number where the style writes "2nd ed." or "第 2 版" itself.
  assert.deepEqual(['2', '2nd ed.', 'Second Edition', '第2版', '第二版', 'Revised'].map(edition => editionFor(edition, bibTarget('neurips'))), ['Second', 'Second', 'Second', 'Second', 'Second', 'Revised'])
  assert.deepEqual(['2', '2nd ed.', 'second', '第三版'].map(edition => editionFor(edition, bibTarget('gbt7714'))), ['2', '2', '2', '3'])
  // Every target has a way for each kind of entry, and its own name.
  for (const target of BIB_TARGETS) assert.match(bibEntry(ATTENTION, { target: target.id }).text, /^@(article|misc|online)\{vaswani2017attention,/, target.id)
  assert.match(bibEntry(ATTENTION, { target: 'aaai' }).text, /@misc\{[\s\S]*eprint\s+= \{1706\.03762\},\n\s+archivePrefix = \{arXiv\},\n\s+url\s+= \{https:\/\/arxiv\.org\/abs\/1706\.03762\}/)
  assert.match(bibEntry(ATTENTION, { target: 'nature' }).text, /howpublished = \{Preprint at \\url\{https:\/\/arxiv\.org\/abs\/1706\.03762\}\},\n\s+year\s+= \{2017\}/)
})

test('the published version of a preprint, from the venue\'s own record', async t => {
  const db = store()
  t.after(() => db.close())
  const { fetch, calls } = services()
  const published = createPublished(db.sql, { fetch, gap: 0 })

  await t.test('NeurIPS: OpenAlex knows the page, the proceedings give the entry', async () => {
    const result = await published.find(ATTENTION)
    assert.equal(result.found, true)
    assert.equal(result.via, 'openalex')
    assert.deepEqual({ type: result.record.type, venue: result.record.venue, date: result.record.date, volume: result.record.volume, publisher: result.record.publisher },
      { type: 'conference', venue: 'Advances in Neural Information Processing Systems', date: '2017', volume: '30', publisher: 'Curran Associates, Inc.' })
    // The NeurIPS file of 2017 has no pages: OpenAlex's are kept.
    assert.equal(result.record.pages, '5998-6008')
    assert.equal(result.record.published.source, 'neurips')
    assert.equal(result.record.url, 'https://proceedings.neurips.cc/paper_files/paper/2017/hash/3f5ee243547dee91fbd053c1c4a845aa-Abstract.html')
    // Nothing else was asked once the page was known.
    assert.deepEqual(calls.map(url => new URL(url).host), ['api.openalex.org', 'proceedings.neurips.cc'])
    // The item keeps its title's capitals, its authors and its arXiv id; the entry no longer mentions arXiv.
    const patch = publishedPatch(ATTENTION, result.record)
    assert.equal(patch.title, undefined)
    assert.equal(patch.authors, undefined)
    assert.deepEqual(patch.ids, { arxiv: '1706.03762' })
    const entry = bibEntry({ ...ATTENTION, ...patch }, { target: 'neurips' })
    assert.equal(entry.text, '@inproceedings{vaswani2017attention,\n  title     = {Attention Is All You Need},\n  author    = {Ashish Vaswani and Noam Shazeer and {\\L}ukasz Kaiser},\n  booktitle = {Advances in Neural Information Processing Systems},\n  year      = {2017},\n  volume    = {30},\n  pages     = {5998--6008},\n  publisher = {Curran Associates, Inc.}\n}')
    // Asked again: from the cache.
    const before = calls.length
    assert.equal((await published.find(ATTENTION)).cached, true)
    assert.equal(calls.length, before)
  })

  await t.test('ICLR 2015: the DBLP record OpenReview mirrors, found in its older API', async () => {
    const result = await published.find(ADAM)
    assert.equal(result.found, true)
    assert.equal(result.via, 'dblp')
    assert.equal(result.record.venue, 'ICLR (Poster)')
    assert.equal(result.record.date, '2015')
    const entry = bibEntry({ ...ADAM, ...publishedPatch(ADAM, result.record) }, { target: 'iclr' })
    assert.equal(entry.text, '@inproceedings{kingma2014adam,\n  title     = {{Adam}: A Method for Stochastic Optimization},\n  author    = {Diederik P. Kingma and Jimmy Ba},\n  booktitle = {International Conference on Learning Representations},\n  year      = {2015}\n}')
  })

  await t.test('NAACL: Crossref finds the DOI, the Anthology gives the entry', async () => {
    const result = await published.find(BERT)
    assert.equal(result.found, true)
    assert.equal(result.via, 'crossref')
    assert.equal(result.record.published.source, 'acl')
    assert.deepEqual({ date: result.record.date, pages: result.record.pages, place: result.record.place, publisher: result.record.publisher, doi: result.record.ids.doi },
      { date: '2019-06', pages: '4171-4186', place: 'Minneapolis, Minnesota', publisher: 'Association for Computational Linguistics', doi: '10.18653/v1/n19-1423' })
    assert.match(bibEntry({ ...BERT, ...publishedPatch(BERT, result.record) }, { target: 'acl' }).text, /booktitle = \{Proceedings of the 2019 Conference of the North American Chapter[\s\S]*address\s+= \{Minneapolis, Minnesota\},\n\s+doi\s+= \{10\.18653\/v1\/n19-1423\},\n\s+url\s+= \{https:\/\/aclanthology\.org\/N19-1423\/\}/)
  })

  await t.test('CVPR: Crossref\'s record, named as the proceedings are', async () => {
    const result = await published.find(RESNET)
    assert.equal(result.found, true)
    assert.equal(result.record.venue, '2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)')
    assert.equal(result.record.pages, '770-778')
    const item = { ...RESNET, ...publishedPatch(RESNET, result.record) }
    assert.match(bibEntry(item, { target: 'neurips' }).text, /booktitle = \{Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition \(CVPR\)\},\n\s+year\s+= \{2016\},\n\s+pages\s+= \{770--778\}\n\}$/)
    assert.match(bibEntry(item, { target: 'cvpr' }).text, /booktitle = \{CVPR\}/)
  })

  await t.test('ICML: no DOI, and DBLP cannot be reached — PMLR\'s volume for that year has it', async () => {
    const offline = services({ routes: [[/sparql\.dblp\.org/, () => new Response('bad gateway', { status: 502 })]] })
    const result = await createPublished(db.sql, { fetch: offline.fetch, gap: 0 }).find(CLIP)
    assert.deepEqual(result.failures, ['dblp: sparql.dblp.org 502'])
    assert.equal(result.found, true)
    assert.equal(result.via, 'pmlr')
    assert.deepEqual({ venue: result.record.venue, volume: result.record.volume, pages: result.record.pages, publisher: result.record.publisher, series: result.record.series },
      { venue: 'Proceedings of the 38th International Conference on Machine Learning', volume: '139', pages: '8748-8763', publisher: 'PMLR', series: 'Proceedings of Machine Learning Research' })
    assert.equal(bibEntry({ ...CLIP, ...publishedPatch(CLIP, result.record) }, { target: 'icml' }).text,
      '@inproceedings{radford2021learning,\n  title     = {Learning Transferable Visual Models From Natural Language Supervision},\n  author    = {Alec Radford and Jong Wook Kim},\n  booktitle = {Proceedings of the 38th International Conference on Machine Learning},\n  year      = {2021},\n  volume    = {139},\n  series    = {Proceedings of Machine Learning Research},\n  pages     = {8748--8763},\n  publisher = {PMLR}\n}')
  })
})

test('DBLP: the record that shares a preprint\'s title and an author', async t => {
  const db = store()
  t.after(() => db.close())

  await t.test('NeurIPS 2017 when OpenAlex has no link: DBLP names the page, the proceedings give the entry', async () => {
    const { fetch, calls } = services({ dblp: ['1706.03762'], routes: [[/api\.openalex\.org/, () => null]] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(ATTENTION)
    assert.deepEqual([result.found, result.via, result.record.published.source, result.record.venue, result.record.pages], [true, 'dblp', 'neurips', 'Advances in Neural Information Processing Systems', '5998-6008'])
    assert.deepEqual(calls.map(url => new URL(url).host), ['api.openalex.org', 'sparql.dblp.org', 'proceedings.neurips.cc'])
  })

  await t.test('ICLR 2014 had no proceedings: venue and year are what there is, under the arXiv record\'s own key', async () => {
    const vae = { kind: 'paper', title: 'Auto-Encoding Variational Bayes', authors: ['Diederik P. Kingma', 'Max Welling'], date: '2013-12-20', ids: { arxiv: '1312.6114' }, citeKey: 'kingma2013auto' }
    const { fetch } = services({ dblp: ['1312.6114'] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(vae)
    assert.deepEqual([result.found, result.via, result.record.type, result.record.venue, result.record.date], [true, 'dblp', 'conference', 'ICLR', '2014'])
    assert.equal(bibEntry({ ...vae, ...publishedPatch(vae, result.record) }, { target: 'neurips' }).text,
      '@inproceedings{kingma2013auto,\n  title     = {Auto-Encoding Variational {Bayes}},\n  author    = {Diederik P. Kingma and Max Welling},\n  booktitle = {International Conference on Learning Representations},\n  year      = {2014}\n}')
  })

  await t.test('by title alone, and on to PMLR for the entry', async () => {
    const { fetch } = services({ dblp: ['clip'] })
    const { ids, ...untagged } = CLIP
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(untagged)
    assert.deepEqual([result.found, result.via, result.record.published.source, result.record.volume, result.record.pages], [true, 'dblp', 'pmlr', '139', '8748-8763'])
  })

  await t.test('DBLP holds only the preprint: it is one, and no proceedings are read through', async () => {
    const ppo = { kind: 'paper', title: 'Proximal Policy Optimization Algorithms', authors: ['John Schulman', 'Filip Wolski'], date: '2017-07-20', ids: { arxiv: '1707.06347' } }
    const { fetch, calls } = services({ dblp: ['1707.06347'] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find(ppo)
    assert.deepEqual([result.found, result.failures], [false, []])
    assert.equal(calls.some(url => /proceedings\.(neurips|iclr|mlr)/.test(url)), false)
  })
})

test('what is not a publication: reposts, look-alikes, submissions; and what an unreachable service means', async t => {
  const db = store()
  t.after(() => db.close())

  await t.test('a title that only contains the one asked for is another paper', async () => {
    // Without OpenAlex's link, the searches return "Tensor Product Attention Is All You Need" and reposts on a preprint server.
    const { fetch } = services({ routes: [[/api\.openalex\.org/, () => null], [/proceedings\.neurips\.cc\/paper_files\/paper\/2017$/, () => '<html><ul class="paper-list"></ul></html>']] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find({ ...ATTENTION, ids: { arxiv: '1706.03763' } })
    assert.equal(result.found, false)
    assert.deepEqual(result.failures, [])
  })

  await t.test('a paper nobody published stays a preprint, and is asked about again only after three days', async () => {
    const { fetch, calls } = services()
    let clock = Date.UTC(2026, 10, 23)
    const published = createPublished(db.sql, { fetch, gap: 0, now: () => clock })
    const draft = { kind: 'paper', title: 'An Unpublished Study of Nothing in Particular', authors: ['Ada Example'], ids: { arxiv: '2605.01234' } }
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
    const draft = { kind: 'paper', title: 'A Paper Looked Up While Everything Is Down', authors: ['Ada Example'], ids: { arxiv: '2401.00001' } }
    const result = await published.find(draft)
    assert.equal(result.found, false)
    assert.ok(result.failures.some(failure => /openalex.*503/.test(failure)))
    assert.ok(result.failures.some(failure => /crossref.*503/.test(failure)))
    assert.equal((await published.find(draft)).cached, undefined)
  })

  await t.test('what one person\'s entry says is not another person\'s answer: its DOI and its title are part of what is remembered', async () => {
    const other = { message: { DOI: '10.9999/other', type: 'journal-article', title: ['A Totally Different Paper'], author: [{ given: 'Eve', family: 'Example' }], 'container-title': ['Journal of Something Else'], issued: { 'date-parts': [[2021]] }, page: '1-2' } }
    const { fetch } = services({ routes: [[/api\.crossref\.org\/works\/10\.9999%2Fother$/, () => JSON.stringify(other)]] })
    const published = createPublished(db.sql, { fetch, gap: 0 })
    // An entry that names a preprint's arXiv id with a DOI of its own: its owner gets what that DOI is…
    const theirs = await published.find({ ...ATTENTION, authors: ['Ashish Vaswani'], ids: { arxiv: '1706.03762', doi: '10.9999/other' } })
    assert.equal(theirs.record?.title, 'A Totally Different Paper')
    // …and nobody else who asks about that arXiv id does.
    const mine = await published.find(ATTENTION)
    assert.notEqual(mine.cached, true)
    assert.deepEqual([mine.found, mine.record?.venue, mine.record?.ids?.doi], [true, 'Advances in Neural Information Processing Systems', undefined])
    // The same through a title: an arXiv id given another paper's title finds that paper, for that entry alone.
    const borrowed = await published.find({ kind: 'paper', title: 'Deep Residual Learning for Image Recognition', authors: [], ids: { arxiv: '1512.99999' } })
    assert.equal(borrowed.record?.title, 'Deep Residual Learning for Image Recognition')
    const real = await published.find({ kind: 'paper', title: 'A Preprint Nobody Has Published Yet', authors: ['Ada Example'], ids: { arxiv: '1512.99999' } })
    assert.deepEqual([real.cached, real.found], [undefined, false])
  })

  await t.test('a DOI an index gives is the paper only when its record is: the same title and an author in common', async () => {
    // OpenAlex joins the preprint to a DOI whose record is another paper (an index's mistake, or a reused id).
    const openalex = { id: 'W1', title: 'An Ordinary Preprint About Graphs', publication_year: 2020, locations: [{ doi: 'https://doi.org/10.9999/mixup', version: 'publishedVersion', source: { type: 'journal', display_name: 'Journal of Mixups' } }] }
    const mixup = { message: { DOI: '10.9999/mixup', type: 'journal-article', title: ['Something Else Entirely'], author: [{ given: 'Eve', family: 'Example' }], 'container-title': ['Journal of Mixups'], issued: { 'date-parts': [[2020]] } } }
    const { fetch } = services({ routes: [[/api\.openalex\.org\/works\/doi:10\.48550\/arXiv\.2001\.99999/, () => JSON.stringify(openalex)], [/api\.crossref\.org\/works\/10\.9999%2Fmixup$/, () => JSON.stringify(mixup)]] })
    const result = await createPublished(db.sql, { fetch, gap: 0 }).find({ kind: 'paper', title: 'An Ordinary Preprint About Graphs', authors: ['Ada Example'], ids: { arxiv: '2001.99999' } })
    assert.notEqual(result.record?.title, 'Something Else Entirely')
  })

  assert.equal(samePaper({ title: 'Attention Is All You Need', authors: ['Ashish Vaswani'] }, { title: 'Attention is all you need.', authors: ['Vaswani, Ashish', 'Shazeer, Noam'] }), true)
  assert.equal(samePaper({ title: 'Attention Is All You Need', authors: ['Ashish Vaswani'] }, { title: 'Attention Is All You Need', authors: ['René Vidal'] }), false)
  assert.equal(samePaper({ title: 'Attention Is All You Need', authors: [] }, { title: 'Tensor Product Attention Is All You Need', authors: [] }), false)
  assert.equal(samePaper({ title: 'Preface' }, { title: 'Preface' }), false)
})
