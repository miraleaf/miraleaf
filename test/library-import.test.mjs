import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { boot, client } from './helpers.mjs'
import { openStore } from '../lib/store.mjs'
import { createLibrary } from '../lib/library.mjs'
import { fromCrossref, fromOpenLibrary, fromPage, fromPubmedXml, fromText, itemKey, normalizeDate, normalizeIsbn, normalizePmcid, normalizePmid, siteOf, toBibtex } from '../shared/capture.js'
import { bibtexEntries, detectFormat, parseBibtex, parseCitations, parseEndnote, parseEndnoteXml, parseMedline, parseRis, untex } from '../shared/ris.js'

/**
 * Everything in test/fixtures/library-import is made up for these tests:
 * invented records (people, titles, identifiers) in the shape of what the
 * services and exporters send — PubMed efetch XML and .nbib (E-utilities), the
 * PMC id converter, Open Library and Crossref answers, RIS, EndNote and BibTeX
 * files as Crossref and Springer write them, CNKI's EndNote export. The
 * Zotero RIS, EndNote XML and BibTeX samples below are written by hand in
 * those tools' formats, with invented records too.
 */
const fixture = name => fs.readFileSync(new URL(`./fixtures/library-import/${name}`, import.meta.url), 'utf8')
const metas = pairs => {
  const out = {}
  for (const [name, content] of pairs) (out[name.toLowerCase()] ??= []).push(content)
  return out
}

const ZOTERO_RIS = `TY  - JOUR
TI  - Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine
AU  - Paredes, Facundo P.
AU  - Franck, Rupert W., Jr
AU  - Gürsoy, Özge
T2  - The New England Journal of Medicine
AB  - BACKGROUND: An invented sentence stands in for this record's abstract and runs past the end of its line
and goes on in a line without a tag, which is still the same value.
DA  - 2020/12/31/
PY  - 2020
DO  - 10.5555/NEJMoa9934577
DP  - PubMed
VL  - 387
IS  - 26
SP  - 2411
EP  - 2423
J2  - N Engl J Med
LA  - eng
SN  - 0000-0045
AN  - 99301246
C2  - PMC99745181
UR  - https://pubmed.ncbi.nlm.nih.gov/99301246/
KW  - Viral Vaccines
KW  - Humans
ER  -

TY  - BOOK
TI  - The Elements of Lattice Mechanics
AU  - Darrow, P. A. M.
CY  - Oxford
ET  - 4th ed.
PB  - Clarendon Press
PY  - 1958
SN  - 978-0-0000-5201-8
ER  -

TY  - THES
TI  - A Queueing Theory of Relay Networks
AU  - Doe, Jane
PB  - Example Institute of Technology
CY  - Exampleton, MA
M3  - PhD Thesis
PY  - 2019
ER  -

TY  - ELEC
TI  - The Slow Lesson
AU  - Sandoval, Rhea
DA  - 2019/03/13/
UR  - http://www.example.org/notes/SlowLesson.html
ER  -

TY  - JOUR
AU  - Nobody, A.
PY  - 2001
ER  -
`

const ENDNOTE_XML = `<?xml version="1.0" encoding="UTF-8"?><xml><records>
<record><database name="My EndNote Library.enl" path="C:\\x\\My EndNote Library.enl">My EndNote Library.enl</database><source-app name="EndNote" version="20.4">EndNote</source-app><rec-number>12</rec-number>
<ref-type name="Journal Article">17</ref-type>
<contributors><authors><author><style face="normal" font="default" size="100%">Lecomte, Yara</style></author><author><style face="normal" font="default" size="100%">Benali, Yusuf</style></author><author><style face="normal" font="default" size="100%">Hinds, Greta</style></author></authors></contributors>
<titles><title><style face="normal" font="default" size="100%">Layered inference</style></title><secondary-title><style face="normal" font="default" size="100%">Nature</style></secondary-title></titles>
<periodical><full-title><style face="normal" font="default" size="100%">Nature</style></full-title></periodical>
<pages><style face="normal" font="default" size="100%">412-20</style></pages><volume><style face="normal" font="default" size="100%">519</style></volume><number><style face="normal" font="default" size="100%">7541</style></number>
<keywords><keyword><style face="normal" font="default" size="100%">Neural Networks, Computer</style></keyword></keywords>
<dates><year><style face="normal" font="default" size="100%">2015</style></year><pub-dates><date><style face="normal" font="default" size="100%">May 28</style></date></pub-dates></dates>
<isbn><style face="normal" font="default" size="100%">0000-0021 (Electronic)</style></isbn><accession-num><style face="normal" font="default" size="100%">99017442</style></accession-num>
<abstract><style face="normal" font="default" size="100%">Stacked placeholder modules &amp; more.</style></abstract>
<urls><related-urls><url><style face="normal" font="default" size="100%">https://www.ncbi.nlm.nih.gov/pubmed/99017442</style></url></related-urls></urls>
<electronic-resource-num><style face="normal" font="default" size="100%">10.5555/nature99539</style></electronic-resource-num><remote-database-provider><style face="normal" font="default" size="100%">NLM</style></remote-database-provider><language><style face="normal" font="default" size="100%">eng</style></language></record>
<record><ref-type name="Book Section">5</ref-type>
<contributors><authors><author>Winther, Halvard</author></authors><secondary-authors><author>Gantry, Rosalind</author><author>Horvat, Kaspar</author></secondary-authors></contributors>
<titles><title>First Steps with chartloom2</title><secondary-title>chartloom2: Layered Graphics for Field Data</secondary-title></titles>
<pages>9-27</pages><dates><year>2016</year></dates><pub-location>Cham</pub-location><publisher>Springer International Publishing</publisher><isbn>978-0-0000-2427-5</isbn>
<electronic-resource-num>10.5555/978-0-0000-2427-5_2</electronic-resource-num></record>
<record><ref-type name="Thesis">32</ref-type><contributors><authors><author>李明</author></authors></contributors><titles><title>基于深度学习的图像识别方法研究</title></titles>
<dates><year>2020</year></dates><publisher>示例大学</publisher><work-type>硕士</work-type></record>
<record><ref-type name="Book">6</ref-type><titles><secondary-title>No title here</secondary-title></titles></record>
</records></xml>`

const BIBTEX = `% a comment line
@string{nips = "Advances in Neural Information Processing Systems"}
@comment{ignored @article{x, title = {No}}}
@inproceedings{brandao2017translation,
  title     = {Translation Without Recurrence},
  author    = {Brand{\\~a}o, Mateus and Solheim, Ingrid and {Example Research Team} and others},
  booktitle = nips # { 30},
  year      = 2017,
  month     = dec,
  pages     = {4410--4421},
  eprint    = {1706.90417},
  archivePrefix = {arXiv},
  url = {https://papers.example.org/~paper/4410_translation},
}

@book{kessler:1984,
  author    = "Dorian E. Kessler",
  title     = "The {\\TeX}craft Primer",
  publisher = "Addison-Wesley",
  address   = "Reading, Massachusetts",
  edition   = {1st},
  year      = "1984",
  isbn      = {0-0000-1344-7},
}

@incollection{korber+undecidable,
  author = {K{\\"o}rber, Kuno and Sz\\H{o}ke, Mih\\'aly and \\v{Z}i\\v{z}mond, Tilen},
  editor = {van Heemskerk, Joris},
  title = {On Finitely Checkable Statements of {\\emph{Notationes Minores}} \\& Related Calculi},
  booktitle = {A Source Book for K\\"orber},
  publisher = {Harvard University Press}, year = {1968}, pages = {412--431}
}

@mastersthesis{li2020, author = {李明}, title = {基于深度学习的图像识别方法研究}, school = {示例大学}, year = {2020}, langid = {chinese}}

@article{brandao2017translation, title={Another Paper With The Same Key}, author={Someone, Else}, journal={Journal of Tests}, year={2018}, volume={7}, number={2}, doi={10.5555/same.key}}

@online{sandoval2019slow, author = {Rhea Sandoval}, title = {The Slow Lesson}, year = {2019}, url = {http://www.example.org/notes/SlowLesson.html}}
`

test('import: identifiers — PubMed ids, PMC ids, ISBNs', () => {
  assert.equal(normalizeIsbn('978-0-0000-3561-5'), '9780000035615')
  assert.equal(normalizeIsbn('ISBN-10: 0-0000-1103-7'), '9780000011039', 'an ISBN-10 becomes its ISBN-13')
  assert.equal(normalizeIsbn('000002953X'), '9780000029539', 'X is a check digit')
  assert.equal(normalizeIsbn('9780000035616'), null, 'a wrong check digit is no ISBN')
  assert.equal(normalizeIsbn('0000-0021'), null, 'an ISSN is no ISBN')
  assert.equal(normalizeIsbn('0000-0045 (Electronic) 978-0-0000-2427-5 (Print)'), '9780000024275', 'found among other numbers')
  assert.deepEqual(['PMID: 99301246', '099301246', 'https://pubmed.ncbi.nlm.nih.gov/99301246/', 'https://www.ncbi.nlm.nih.gov/pubmed/99301246?dopt=Abstract', 'ten', '0'].map(normalizePmid), ['99301246', '99301246', '99301246', '99301246', null, null])
  assert.deepEqual(['pmc99745181', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC99745181/', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC99745181/pdf/x.pdf', 'PMCID'].map(normalizePmcid), ['PMC99745181', 'PMC99745181', 'PMC99745181', null])
  assert.deepEqual(siteOf('https://pubmed.ncbi.nlm.nih.gov/99301246/'), { site: 'pubmed', id: '99301246' })
  assert.deepEqual(siteOf('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC99745181/'), { site: 'pmc', id: 'PMC99745181' })

  // The add box: an identifier and nothing else.
  assert.deepEqual(fromText('PMID: 99301246'), { kind: 'paper', ids: { pmid: '99301246' }, url: 'https://pubmed.ncbi.nlm.nih.gov/99301246/', title: '', resolve: 'pmid' })
  assert.equal(fromText('99301246').resolve, 'pmid', 'a bare number of PubMed\'s length')
  assert.equal(fromText('https://pubmed.ncbi.nlm.nih.gov/99301246/?utm_source=x').ids.pmid, '99301246')
  assert.deepEqual(fromText('PMC99745181').ids, { pmcid: 'PMC99745181' })
  assert.equal(fromText('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC99745181/').resolve, 'pmcid')
  assert.deepEqual(fromText('ISBN 978-0-0000-3561-5'), { kind: 'paper', type: 'book', ids: { isbn: '9780000035615' }, title: '', resolve: 'isbn' })
  assert.equal(fromText('0000011037').ids.isbn, '9780000011039')
  assert.equal(fromText('9780000035616').kind, 'note', 'a number that is no ISBN stays a note')
  assert.equal(fromText('2024').kind, 'note')
  assert.equal(fromText('read 99301246 tomorrow').kind, 'note', 'a number inside a sentence is not looked up')
  assert.equal(fromText('10.5555/NEJMoa9934577').resolve, 'doi', 'a DOI is still a DOI')
  assert.equal(fromText('arXiv:1706.90417').resolve, 'arxiv')

  // Identity: DOI, arXiv, PubMed id, a book's ISBN — a chapter shares its book's.
  assert.equal(itemKey({ kind: 'paper', title: 'x', ids: { pmid: '99301246' } }), 'pmid:99301246')
  assert.equal(itemKey({ kind: 'paper', title: 'x', ids: { pmid: '99301246', doi: '10.5555/NEJMoa9934577' } }), 'doi:10.5555/nejmoa9934577')
  assert.equal(itemKey({ kind: 'paper', type: 'book', title: 'x', ids: { isbn: '9780000035615' } }), 'isbn:9780000035615')
  assert.equal(itemKey({ kind: 'paper', type: 'chapter', title: 'A chapter', ids: { isbn: '9780000035615' } }), 'title:a chapter')

  assert.deepEqual(['2020 Dec 31', '3 January 2017', 'June 2003', 'Dec 31, 2020', '2020 Nov-Dec', '2017/06/12', '2017'].map(normalizeDate),
    ['2020-12-31', '2017-01-03', '2003-06', '2020-12-31', '2020-11', '2017-06-12', '2017'], 'month names are read without a time zone')
})

test('import: PubMed and PMC pages in the clipper', () => {
  // Made-up citation tags in the layout of a pmc.ncbi.nlm.nih.gov article page (a short author list).
  const pmc = fromPage({
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC99745181/', title: 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine - PMC',
    metas: metas([['citation_journal_title', 'The New England Journal of Medicine'], ['citation_title', 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine'],
      ['citation_author', 'Facundo P Paredes'], ['citation_author', 'Rupert W Franck, Jr'], ['citation_author', 'Özge Gürsoy'], ['citation_publication_date', '2020 Dec 10'],
      ['citation_firstpage', 'NEJMoa9934577'], ['citation_doi', '10.5555/NEJMoa9934577'], ['citation_pmid', '99301246'],
      ['citation_pdf_url', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC99745181/pdf/NEJMoa9934577.pdf'], ['og:site_name', 'PubMed Central (PMC)']]),
  })
  assert.equal(pmc.kind, 'paper')
  assert.equal(pmc.site, 'pmc')
  assert.deepEqual(pmc.ids, { doi: '10.5555/nejmoa9934577', pmid: '99301246', pmcid: 'PMC99745181' })
  assert.deepEqual(pmc.authors, ['Facundo P Paredes', 'Rupert W Franck Jr', 'Özge Gürsoy'])
  assert.equal(pmc.date, '2020-12-10')
  assert.equal(pmc.venue, 'The New England Journal of Medicine')
  assert.equal(pmc.pages, undefined, 'an article number in citation_firstpage is not a page')

  // A PubMed page: its address names the record even where the page gives nothing else. ("citation_authors" in one tag is how
  // PubMed is known to list people.)
  const bare = fromPage({ url: 'https://pubmed.ncbi.nlm.nih.gov/99301246/', title: 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine - PubMed', metas: {} })
  assert.deepEqual([bare.kind, bare.site, bare.ids.pmid, bare.title], ['paper', 'pubmed', '99301246', 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine'])
  assert.equal(itemKey(bare), 'pmid:99301246')
  const listed = fromPage({ url: 'https://pubmed.ncbi.nlm.nih.gov/99301246/', title: 'x - PubMed', metas: metas([['citation_title', 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine'], ['citation_authors', 'Paredes FP;Franck RW Jr;Nunez Prat G;'], ['citation_journal_title', 'The New England journal of medicine'], ['citation_volume', '387'], ['citation_issue', '26']]) })
  assert.deepEqual(listed.authors, ['F. P. Paredes', 'R. W. Franck Jr', 'G. Nunez Prat'])
  assert.deepEqual([listed.volume, listed.issue], ['387', '26'])

  // A publisher's page of a book, and of a chapter in it.
  const book = fromPage({ url: 'https://link.springer.com/book/10.5555/978-0-0000-2427-5', title: 'chartloom2', metas: metas([['citation_title', 'chartloom2'], ['citation_author', 'Halvard Winther'], ['citation_publisher', 'Springer International Publishing'], ['citation_isbn', '978-0-0000-2427-5'], ['citation_doi', '10.5555/978-0-0000-2427-5'], ['citation_publication_date', '2016']]) })
  assert.deepEqual([book.type, book.publisher, book.venue, book.ids.isbn], ['book', 'Springer International Publishing', undefined, '9780000024275'])
  const chapter = fromPage({ url: 'https://link.springer.com/chapter/10.5555/978-0-0000-2427-5_2', title: 'x', metas: metas([['citation_title', 'First Steps with chartloom2'], ['citation_inbook_title', 'chartloom2'], ['citation_publisher', 'Springer'], ['citation_firstpage', '9'], ['citation_lastpage', '27'], ['citation_doi', '10.5555/978-0-0000-2427-5_2']]) })
  assert.deepEqual([chapter.type, chapter.venue, chapter.pages, chapter.publisher], ['chapter', 'chartloom2', '9-27', 'Springer'])
})

test('import: PubMed records, Open Library and Crossref books', () => {
  const paper = fromPubmedXml(fixture('pubmed-99017442.xml'), '99017442')
  assert.deepEqual(paper.authors, ['Yara Lecomte', 'Yusuf Benali', 'Greta Hinds'])
  assert.deepEqual([paper.title, paper.venue, paper.date, paper.volume, paper.issue, paper.pages, paper.language, paper.type], ['Layered inference', 'Nature', '2015-05-28', '519', '7541', '412-20', 'en', 'article'])
  assert.deepEqual(paper.ids, { pmid: '99017442', doi: '10.5555/nature99539' }, 'its own DOI, not one from its reference list')
  assert.match(paper.abstract, /^A synthetic abstract written for this test file/)
  assert.equal(paper.url, 'https://pubmed.ncbi.nlm.nih.gov/99017442/')

  const trial = fromPubmedXml(fixture('pubmed-99301246.xml'), '99301246')
  assert.equal(trial.ids.pmcid, 'PMC99745181')
  assert.match(trial.abstract, /^BACKGROUND: This synthetic background .* METHODS: In an invented design, .*\(30 μg\).* RESULTS: .* CONCLUSIONS: /s, 'a structured abstract keeps its labels')
  assert.equal(trial.authors[0], 'Facundo P Paredes')
  assert.equal(trial.venue, 'The New England journal of medicine')

  const chinese = fromPubmedXml(fixture('pubmed-99379846.xml'), '99379846')
  assert.equal(chinese.title, 'Establishment of a day-ward discharge pathway guided by B-mode ultrasound', 'the brackets of a translated title and the final period go')
  assert.equal(chinese.language, 'zh')
  assert.match(chinese.abstract, /^Objective: To test an invented reader .*\(60±11\) years/s, 'inline markup and entities are plain text')
  assert.equal(fromPubmedXml(fixture('pubmed-missing.xml'), '999999999'), null)

  const bibtex = toBibtex([{ ...paper, citeKey: 'lecomte2015layered' }])
  assert.match(bibtex, /@article\{lecomte2015layered,\n {2}title = \{Layered inference\},\n {2}author = \{Yara Lecomte and Yusuf Benali and Greta Hinds\},\n {2}journal = \{Nature\},\n {2}year = \{2015\},\n {2}volume = \{519\},\n {2}number = \{7541\},\n {2}pages = \{412--20\},\n {2}doi = \{10\.5555\/nature99539\},\n {2}pmid = \{99017442\},/)

  const deep = fromOpenLibrary(JSON.parse(fixture('openlibrary-data-9780000035615.json')), '9780000035615', JSON.parse(fixture('openlibrary-details-9780000035615.json')))
  assert.deepEqual([deep.kind, deep.type, deep.title, deep.publisher, deep.date, deep.ids.isbn], ['paper', 'book', 'Layered Inference', 'MIT Press', '2017-01-03', '9780000035615'])
  assert.deepEqual(deep.authors.slice(0, 3), ['Iris Goodwin', 'Yusuf Benali', 'Anton Courtois'])
  const manual = fromOpenLibrary(JSON.parse(fixture('openlibrary-data-0000011037.json')), '9780000011039', JSON.parse(fixture('openlibrary-details-0000011037.json')))
  assert.deepEqual([manual.title, manual.publisher, manual.place, manual.edition, manual.date, manual.language], ['The Tarn Programming Language', 'Prentice Hall', 'Englewood Cliffs, N.J', '2nd ed.', '1988', 'en'])
  assert.deepEqual(manual.authors, ['Brenna W. Kerrigan', 'Declan MacAllister Rourke'])
  assert.equal(fromOpenLibrary({}, '9780000000002'), null)
  const edited = fromOpenLibrary({ 'ISBN:9780000033840': { title: 'Introduction to Things', authors: [{ name: 'Ann Editor' }], publishers: [{ name: 'A PRESS' }, { name: 'A Press' }], publish_date: 'c2009' } }, '9780000033840', { 'ISBN:9780000033840': { details: { by_statement: 'edited by Ann Editor.' } } })
  assert.deepEqual([edited.authors, edited.editors, edited.publisher, edited.date], [[], ['Ann Editor'], 'A Press', '2009'])

  const work = JSON.parse(fixture('crossref-isbn-9780000024275.json')).message.items[0]
  const charts = fromCrossref(work, '10.5555/978-0-0000-2427-5', { isbn: '9780000024275' })
  assert.deepEqual([charts.type, charts.title, charts.publisher, charts.place, charts.venue, charts.ids.isbn], ['book', 'chartloom2', 'Springer International Publishing', 'Cham', undefined, '9780000024275'], 'a book has no venue: its series is not one')
  assert.match(toBibtex([{ ...manual, citeKey: 'kerrigan1988tarn' }]), /@book\{kerrigan1988tarn,\n {2}title = \{The Tarn Programming Language\},\n {2}author = \{Brenna W\. Kerrigan and Declan MacAllister Rourke\},\n {2}year = \{1988\},\n {2}publisher = \{Prentice Hall\},\n {2}address = \{Englewood Cliffs, N\.J\},\n {2}edition = \{2nd ed\.\},\n {2}isbn = \{9780000011039\},/)
  // What the DOI lookup always made of a Crossref work is unchanged where the work says nothing more.
  assert.deepEqual(fromCrossref({ title: ['Layered inference'], author: [{ given: 'Yara', family: 'Lecomte' }], 'container-title': ['Nature'], issued: { 'date-parts': [[2015, 5, 27]] } }, '10.5555/nature99539'),
    { kind: 'paper', url: 'https://doi.org/10.5555/nature99539', title: 'Layered inference', authors: ['Yara Lecomte'], venue: 'Nature', date: '2015-05-27', ids: { doi: '10.5555/nature99539' } })
  const chapter = fromCrossref({ type: 'book-chapter', title: ['First Steps with chartloom2'], author: [{ given: 'Halvard', family: 'Winther' }], 'container-title': ['Plot It!', 'chartloom2'], publisher: 'Springer International Publishing', 'publisher-location': 'Cham', page: '9-27', ISBN: ['9780000024251', '9780000024275'], issued: { 'date-parts': [[2016]] } }, '10.5555/978-0-0000-2427-5_2')
  assert.deepEqual([chapter.type, chapter.venue, chapter.pages, chapter.publisher], ['chapter', 'chartloom2', '9-27', 'Springer International Publishing'])
  assert.match(toBibtex([chapter]), /@incollection\{winther2016first,[\s\S]*booktitle = \{chartloom2\},[\s\S]*pages = \{9--27\},\n {2}publisher = \{Springer International Publishing\},\n {2}address = \{Cham\}/)
})

test('import: RIS from Crossref, Springer and Zotero', () => {
  assert.equal(detectFormat(fixture('crossref-article.ris')), 'ris')
  const [registered] = parseRis(fixture('crossref-article.ris'))
  assert.deepEqual([registered.kind, registered.type, registered.title, registered.venue, registered.date, registered.volume, registered.issue, registered.pages], ['paper', 'article', 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine', 'New England Journal of Medicine', '2020-12-31', '387', '26', '2411-2423'])
  assert.equal(registered.authors.length, 29)
  assert.deepEqual([registered.authors[0], registered.authors[7], registered.authors[19]], ['Facundo P. Paredes', 'Gaspar Núñez Prat', 'Özge Gürsoy'])
  assert.deepEqual(registered.ids, { doi: '10.5555/nejmoa9934577' }, 'an ISSN in SN is not an ISBN')
  assert.equal(registered.publisher, undefined, 'a journal\'s publisher is no part of the citation')

  const [chapter] = parseRis(fixture('springer-chapter.ris'))
  assert.deepEqual([chapter.type, chapter.title, chapter.venue, chapter.pages, chapter.publisher, chapter.place, chapter.date], ['chapter', 'First Steps with chartloom2', 'chartloom2: Layered Graphics for Field Data', '9-27', 'Springer International Publishing', 'Cham', '2016'])
  assert.deepEqual(chapter.ids, { doi: '10.5555/978-0-0000-2427-5_2', isbn: '9780000024275' })
  assert.equal(itemKey(chapter), 'doi:10.5555/978-0-0000-2427-5_2')
  const [book] = parseRis(fixture('crossref-book.ris'))
  assert.deepEqual([book.type, book.title, book.venue, book.publisher], ['book', 'chartloom2', undefined, 'Springer International Publishing'], 'Crossref\'s GENERIC with an ISBN is a book, its T2 a series')
  const [fold] = parseRis(fixture('springer-article.ris'))
  assert.deepEqual([fold.venue, fold.pages, fold.date], ['Nature', '571-577', '2021-08-01'])

  const zotero = parseCitations(ZOTERO_RIS, { filename: 'My Library.ris' })
  assert.equal(zotero.format, 'ris')
  assert.equal(zotero.items.length, 4)
  assert.deepEqual(zotero.skipped, [{ title: 'A. Nobody', reason: 'untitled' }])
  const [trial, mechanics, thesis, page] = zotero.items
  assert.deepEqual(trial.ids, { doi: '10.5555/nejmoa9934577', pmid: '99301246', pmcid: 'PMC99745181' }, 'AN is a PubMed id when the record is PubMed\'s')
  assert.deepEqual(trial.authors, ['Facundo P. Paredes', 'Rupert W. Franck Jr', 'Özge Gürsoy'])
  assert.deepEqual([trial.venue, trial.pages, trial.date, trial.language, trial.url], ['The New England Journal of Medicine', '2411-2423', '2020-12-31', 'en', 'https://pubmed.ncbi.nlm.nih.gov/99301246/'])
  assert.match(trial.abstract, /the end of its line and goes on in a line without a tag/, 'a wrapped value is one value')
  assert.deepEqual(trial.tags, ['Viral Vaccines', 'Humans'])
  assert.deepEqual([mechanics.type, mechanics.publisher, mechanics.place, mechanics.edition, mechanics.ids.isbn, mechanics.date], ['book', 'Clarendon Press', 'Oxford', '4th ed.', '9780000052018', '1958'])
  assert.deepEqual([thesis.type, thesis.publisher, thesis.degree], ['thesis', 'Example Institute of Technology', 'PhD Thesis'])
  assert.deepEqual([page.kind, page.type, page.url, page.date], ['web', undefined, 'http://www.example.org/notes/SlowLesson.html', '2019-03-13'])
})

test('import: EndNote tagged (Springer, CNKI) and EndNote XML', () => {
  assert.equal(detectFormat(fixture('cnki.enw')), 'endnote')
  const [chapter] = parseEndnote(fixture('springer-chapter.enw'))
  assert.deepEqual([chapter.type, chapter.title, chapter.venue, chapter.publisher, chapter.place, chapter.pages, chapter.date], ['chapter', 'First Steps with chartloom2', 'chartloom2: Layered Graphics for Field Data', 'Springer International Publishing', 'Cham', '9-27', '2016'])
  assert.deepEqual(chapter.ids, { doi: '10.5555/978-0-0000-2427-5_2', isbn: '9780000024275' })

  // 知网: Chinese names and titles as they are, one record per %0 whatever blank lines its abstract holds.
  const cnki = parseEndnote(fixture('cnki.enw'))
  assert.equal(cnki.length, 5)
  const [article, phd, talk, master, news] = cnki
  assert.deepEqual(article.authors, ['张示例', '李样本', '王测试', '赵虚构', '陈假设', '刘范例'])
  assert.deepEqual([article.type, article.title, article.venue, article.pages, article.language], ['article', '虚构植物多糖的示例提取工艺及其α-样本酶抑制活性', '示例食品科学', '1-15', 'zh'])
  assert.deepEqual(article.ids, { doi: '10.5555/j.issn0000-0018.2023000001' }, 'an ISSN in %@ is not an ISBN')
  assert.equal(article.url, 'https://link.cnki.net/doi/10.5555/j.issn0000-0018.2023000001')
  assert.deepEqual(article.tags, ['虚构植物多糖', '示例工艺', '提取条件', '响应面', 'α-样本酶活性'])
  assert.deepEqual([phd.type, phd.publisher, phd.degree, phd.date, phd.venue], ['thesis', '示例大学', '博士', '2014', undefined], 'the school, wherever the export put it')
  assert.equal(phd.url, undefined, 'a link with a session token is not kept')
  assert.equal(itemKey(phd), 'title:示例种子多糖的虚构消化特征及其对样本模型的作用')
  assert.deepEqual([talk.type, talk.venue, talk.place, talk.pages], ['conference', '2013年示例药学学术会议', '中国示例省示例市', '269-273'], 'the page range, not the page count')
  assert.deepEqual([master.type, master.publisher, master.degree], ['thesis', '示例理工大學', '碩士'])
  assert.match(master.abstract, /示例教育的現狀 第二部分說明了研究的目的/, 'the abstract goes on after its blank lines')
  assert.deepEqual([news.type, news.venue, news.date, news.ids.doi], ['article', '示例科技报', '2023-09-21', '10.5555/n.cnki.example.2023.000001'])
  assert.match(toBibtex([{ ...master, citeKey: 'he2006' }]), /@mastersthesis\{he2006,\n {2}title = \{東西方高校示例教育的虛構比較研究\},\n {2}author = \{何範例\},\n {2}year = \{2006\},\n {2}school = \{示例理工大學\}/)
  assert.match(toBibtex([{ ...phd, citeKey: 'sun2014' }]), /@phdthesis\{sun2014,[\s\S]*school = \{示例大学\}/)
  // Several people on one line, as CNKI writes them for patents.
  assert.deepEqual(parseEndnote('%0 Patent\n%T Example generating device\n%A Ada Example;Bruno Sample\n%8 2023-05-16\n%W CNKI\n')[0].authors, ['Ada Example', 'Bruno Sample'])

  assert.equal(detectFormat(ENDNOTE_XML, 'export.xml'), 'endnote-xml')
  const xml = parseCitations(ENDNOTE_XML)
  assert.equal(xml.items.length, 3)
  assert.equal(xml.skipped.length, 1)
  const [deep, section, zh] = xml.items
  assert.deepEqual(deep.authors, ['Yara Lecomte', 'Yusuf Benali', 'Greta Hinds'])
  assert.deepEqual([deep.type, deep.venue, deep.volume, deep.issue, deep.pages, deep.date, deep.language, deep.abstract], ['article', 'Nature', '519', '7541', '412-20', '2015-05-28', 'en', 'Stacked placeholder modules & more.'])
  assert.deepEqual(deep.ids, { doi: '10.5555/nature99539', pmid: '99017442' })
  assert.deepEqual([section.type, section.venue, section.publisher, section.place, section.editors, section.ids.isbn], ['chapter', 'chartloom2: Layered Graphics for Field Data', 'Springer International Publishing', 'Cham', ['Rosalind Gantry', 'Kaspar Horvat'], '9780000024275'])
  assert.deepEqual([zh.type, zh.authors, zh.publisher, zh.degree, zh.language], ['thesis', ['李明'], '示例大学', '硕士', 'zh'])
})

test('import: PubMed .nbib and BibTeX', () => {
  assert.equal(detectFormat(fixture('pubmed.nbib')), 'medline')
  const [deep, chinese] = parseMedline(fixture('pubmed.nbib'))
  assert.deepEqual(deep.authors, ['Yara Lecomte', 'Yusuf Benali', 'Greta Hinds'])
  assert.deepEqual([deep.type, deep.title, deep.venue, deep.date, deep.volume, deep.issue, deep.pages, deep.language], ['article', 'Layered inference', 'Nature', '2015-05-28', '519', '7541', '412-20', 'en'])
  assert.deepEqual(deep.ids, { doi: '10.5555/nature99539', pmid: '99017442' })
  assert.match(deep.abstract, /stacked placeholder modules turn example inputs into example outputs/, 'continuation lines are one value')
  assert.deepEqual([chinese.title, chinese.language, chinese.ids.pmid], ['Establishment of a day-ward discharge pathway guided by B-mode ultrasound', 'zh', '99379846'])
  // The same record through the file and through the lookup is the same item.
  assert.equal(itemKey(deep), itemKey(fromPubmedXml(fixture('pubmed-99017442.xml'), '99017442')))
  assert.equal(parseMedline('PMID- 1\nTI  - A title.\nAU  - Franck RW Jr\nAU  - Nunez Prat G\nDP  - 1999 Spring\n')[0].authors.join('; '), 'R. W. Franck Jr; G. Nunez Prat', 'short names when there are no full ones')
  assert.equal(parseMedline('PMID- 1\nTI  - A title.\nDP  - 1999 Spring\n')[0].date, '1999')

  assert.equal(untex('K{\\"o}rber, Sz\\H{o}ke \\& \\v{Z}i\\v{z}mond at the {\\TeX}nical Stra\\ss e~7'), 'Körber, Szőke & Žižmond at the TeXnical Straße 7')
  assert.equal(untex('An $O(n \\log n)$ bound for \\emph{sorting} --- revisited'), 'An $O(n \\log n)$ bound for sorting — revisited', 'math is left alone, no command is left behind')
  assert.deepEqual(bibtexEntries(BIBTEX).map(entry => [entry.type, entry.key]), [['inproceedings', 'brandao2017translation'], ['book', 'kessler:1984'], ['incollection', 'korber+undecidable'], ['mastersthesis', 'li2020'], ['article', 'brandao2017translation'], ['online', 'sandoval2019slow']])
  const [talk, primer, logic, li, other, page] = parseBibtex(BIBTEX)
  assert.deepEqual(talk.authors, ['Mateus Brandão', 'Ingrid Solheim', 'Example Research Team'], '"and others" is nobody; a braced name is one name')
  assert.deepEqual([talk.type, talk.venue, talk.date, talk.pages, talk.citeKey], ['conference', 'Advances in Neural Information Processing Systems 30', '2017-12', '4410-4421', 'brandao2017translation'], 'a macro joined to a string')
  assert.deepEqual([talk.ids, talk.url], [{ arxiv: '1706.90417' }, 'https://papers.example.org/~paper/4410_translation'], 'a tilde in a link is a tilde')
  assert.deepEqual([primer.type, primer.publisher, primer.place, primer.edition, primer.ids.isbn, primer.citeKey], ['book', 'Addison-Wesley', 'Reading, Massachusetts', '1st', '9780000013446', 'kessler:1984'])
  assert.deepEqual(logic.authors, ['Kuno Körber', 'Mihály Szőke', 'Tilen Žižmond'])
  assert.deepEqual([logic.type, logic.title, logic.venue, logic.editors, logic.citeKey], ['chapter', 'On Finitely Checkable Statements of Notationes Minores & Related Calculi', 'A Source Book for Körber', ['Joris van Heemskerk'], undefined], 'a key the library cannot hold is replaced')
  assert.deepEqual([li.type, li.degree, li.publisher, li.language, li.authors], ['thesis', "Master's thesis", '示例大学', 'zh', ['李明']])
  assert.deepEqual([other.venue, other.volume, other.issue, other.ids.doi], ['Journal of Tests', '7', '2', '10.5555/same.key'])
  assert.deepEqual([page.kind, page.url], ['web', 'http://www.example.org/notes/SlowLesson.html'])
  const [crossref] = parseBibtex(fixture('crossref-book.bib'))
  assert.deepEqual([crossref.type, crossref.title, crossref.venue, crossref.publisher, crossref.ids, crossref.citeKey], ['book', 'chartloom2', undefined, 'Springer International Publishing', { doi: '10.5555/978-0-0000-2427-5', isbn: '9780000024275' }, 'Winther_2016'], 'Crossref\'s one-line entry')

  assert.deepEqual(parseCitations('Just some notes, nothing a reference manager wrote.', { filename: 'notes.txt' }), { format: null, items: [], skipped: [] })
  assert.equal(parseCitations('', { filename: 'empty.ris' }).items.length, 0)
})

/** A stand-in for the outside services: made-up answers in the shape of theirs (the fixtures), and a list of what was asked. */
function recorded() {
  const calls = []
  const text = (body, type) => new Response(body, { headers: { 'content-type': type } })
  const fetch = async url => {
    calls.push(url)
    const { host, pathname, searchParams } = new URL(url)
    if (host === 'eutils.ncbi.nlm.nih.gov' && pathname === '/entrez/eutils/efetch.fcgi') {
      const id = searchParams.get('id')
      return text(['99017442', '99301246', '99379846'].includes(id) ? fixture(`pubmed-${id}.xml`) : fixture('pubmed-missing.xml'), 'text/xml')
    }
    if (host === 'pmc.ncbi.nlm.nih.gov' && pathname === '/tools/idconv/api/v1/articles/') {
      return searchParams.get('ids') === 'PMC99745181' ? text(fixture('pmc-idconv.json'), 'application/json') : Response.json({ status: 'ok', records: [{ 'requested-id': searchParams.get('ids'), status: 'error', errmsg: 'Identifier not found in PMC' }] })
    }
    if (host === 'openlibrary.org' && pathname === '/api/books') {
      const isbn = searchParams.get('bibkeys').replace('ISBN:', '')
      const name = `openlibrary-${searchParams.get('jscmd')}-${{ 9780000011039: '0000011037' }[isbn] ?? isbn}.json`
      return fs.existsSync(new URL(`./fixtures/library-import/${name}`, import.meta.url)) && isbn !== '9780000024275' ? text(fixture(name), 'application/json') : Response.json({})
    }
    if (host === 'api.crossref.org' && pathname === '/works') {
      return text(fixture(searchParams.get('filter').startsWith('isbn:9780000024275,') ? 'crossref-isbn-9780000024275.json' : 'crossref-isbn-none.json'), 'application/json')
    }
    return new Response('', { status: 404 })
  }
  return { calls, fetch }
}

test('library: PubMed and ISBN lookups ask only their services, and cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-lookup-'))
  const sql = openStore(dir)
  const { calls, fetch } = recorded()
  const library = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { fetch, ncbiGap: 60 })
  try {
    const paper = await library.resolve({ pmid: 'PMID: 99017442' })
    assert.deepEqual([paper.title, paper.venue, paper.ids.pmid, paper.ids.doi], ['Layered inference', 'Nature', '99017442', '10.5555/nature99539'])
    assert.equal(calls[0], 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=99017442&retmode=xml&tool=miraleaf')
    assert.equal((await library.resolve({ pmid: 'https://pubmed.ncbi.nlm.nih.gov/99017442/' })).title, 'Layered inference')
    assert.equal(calls.length, 1, 'the second answer comes from the cache')

    // A PMC id: converted to its PubMed id, then the record.
    const trial = await library.resolve({ pmcid: 'PMC99745181' })
    assert.deepEqual(trial.ids, { pmid: '99301246', doi: '10.5555/nejmoa9934577', pmcid: 'PMC99745181' })
    assert.deepEqual(calls.slice(1), ['https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?ids=PMC99745181&format=json&tool=miraleaf', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=99301246&retmode=xml&tool=miraleaf'])
    await assert.rejects(library.resolve({ pmid: '999999999' }), error => error.status === 404 && /no such paper/.test(error.message))
    await assert.rejects(library.resolve({ pmcid: 'PMC1' }), /no such paper/)

    // NCBI's requests go out one at a time, spaced.
    const stamps = []
    const paced = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 120, fetch: async url => { stamps.push(Date.now()); return fetch(url) } })
    await Promise.all([paced.resolve({ pmid: '99379846' }), paced.resolve({ pmid: '99000111' }).catch(() => null), paced.resolve({ pmid: '99000222' }).catch(() => null)])
    assert.equal(stamps.length, 3)
    assert.ok(stamps[1] - stamps[0] >= 110 && stamps[2] - stamps[1] >= 110, `spaced: ${stamps.map(stamp => stamp - stamps[0])}`)

    // ISBN: Open Library's two views of the record and Crossref, asked at once; an ISBN-10 is asked for as its ISBN-13.
    calls.length = 0
    const book = await library.resolve({ isbn: '978-0-0000-3561-5' })
    assert.deepEqual([book.type, book.title, book.publisher, book.ids], ['book', 'Layered Inference', 'MIT Press', { isbn: '9780000035615' }])
    assert.deepEqual(calls.sort(), ['https://api.crossref.org/works?filter=isbn:9780000035615,type:book,type:monograph,type:edited-book,type:reference-book&rows=1',
      'https://openlibrary.org/api/books?bibkeys=ISBN:9780000035615&format=json&jscmd=data', 'https://openlibrary.org/api/books?bibkeys=ISBN:9780000035615&format=json&jscmd=details'])
    assert.equal((await library.resolve({ isbn: '9780000035615' })).title, 'Layered Inference')
    assert.equal(calls.length, 3, 'cached')
    const manual = await library.resolve({ isbn: '0-0000-1103-7' })
    assert.deepEqual([manual.title, manual.edition, manual.ids.isbn], ['The Tarn Programming Language', '2nd ed.', '9780000011039'])
    assert.ok(calls.includes('https://openlibrary.org/api/books?bibkeys=ISBN:9780000011039&format=json&jscmd=data'))

    // Open Library without the book: Crossref has the publishers that register their books.
    calls.length = 0
    const charts = await library.resolve({ isbn: '9780000024275' })
    assert.deepEqual([charts.type, charts.title, charts.publisher, charts.place, charts.ids], ['book', 'chartloom2', 'Springer International Publishing', 'Cham', { doi: '10.5555/978-0-0000-2427-5', isbn: '9780000024275' }])
    assert.ok(calls.includes('https://api.crossref.org/works?filter=isbn:9780000024275,type:book,type:monograph,type:edited-book,type:reference-book&rows=1'))
    // Open Library out of reach (as from some networks), Crossref answering: the book is found all the same, and Open Library's record gains the DOI where both know it.
    const partly = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async url => { if (url.includes('openlibrary.org')) throw new Error('connect timeout'); return fetch(url.replace('9780000024251', '9780000024275')) } })
    assert.deepEqual([(await partly.resolve({ isbn: '9780000024251' })).title], ['chartloom2'])
    await assert.rejects(partly.resolve({ isbn: '9780000052018' }), error => error.status === 502 && /connect timeout/.test(error.message), 'not "no such book": one catalogue was never asked')
    const both = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async url => url.includes('openlibrary.org') ? Response.json(JSON.parse(fixture(`openlibrary-${new URL(url).searchParams.get('jscmd')}-9780000024275.json`.replace('details', 'data')))) : fetch(url.replace('9780000024268', '9780000024275')) })
    assert.deepEqual((await both.resolve({ isbn: '9780000024268' })).ids, { isbn: '9780000024268', doi: '10.5555/978-0-0000-2427-5' })
    // A record with a title and nothing else is kept when no one knows more.
    const thin = await library.resolve({ isbn: '9787000042322' })
    assert.deepEqual([thin.title, thin.authors, thin.publisher, thin.ids.isbn], ['Example Machine Learning Course (Chinese Edition)', [], undefined, '9787000042322'])
    await assert.rejects(library.resolve({ isbn: '9780000000002' }), error => error.status === 404 && /no such book/.test(error.message))
    await assert.rejects(library.resolve({ isbn: '9780000035616' }), error => error.status === 400 && /not a valid ISBN/.test(error.message))

    // A service that is down is said to be down, and nothing is cached.
    const down = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async () => new Response('', { status: 503 }) })
    await assert.rejects(down.resolve({ pmid: '99452104' }), error => error.status === 502 && /eutils\.ncbi\.nlm\.nih\.gov 503/.test(error.message))
    await assert.rejects(down.resolve({ isbn: '9780000052018' }), error => error.status === 502 && /openlibrary\.org 503/.test(error.message))
  } finally {
    sql.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('library: importing files — dedupe, roles, books in BibTeX', async () => {
  // The server's own lookups are answered from the fixtures; everything else (the test's requests to the server) goes out as usual.
  const real = globalThis.fetch
  const outside = recorded()
  globalThis.fetch = (url, options) => /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(String(url)) ? real(url, options) : outside.fetch(String(url), options)
  const app = await boot()
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Owner')
    const friend = client(app.base)
    await friend.register('friend@example.com', 'Friend')
    const { data: { personal } } = await owner.get('/api/library')
    const send = (who, collection, text, filename) => who.post('/api/sdk/tools/library_import_references', { collection_id: collection, text, filename })
    const list = async collection => (await owner.get(`/api/library/collections/${collection}/items`)).data

    // Saved earlier from its DOI page, with a note: the import completes it and keeps what was written.
    await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', title: 'Safety and Efficacy of the KLV204a7 mRNA Norovirus-3 Vaccine', ids: { doi: '10.5555/NEJMoa9934577' }, note: 'the phase 3 trial', citeKey: 'paredes2020' })
    let result = await send(owner, personal, ZOTERO_RIS, 'My Library.ris')
    assert.equal(result.status, 200)
    assert.deepEqual([result.data.format, result.data.total, result.data.added, result.data.existing, result.data.limit], ['ris', 5, 3, 1, false])
    assert.deepEqual(result.data.skipped, [{ title: 'A. Nobody', reason: 'untitled' }])
    let items = await list(personal)
    assert.equal(items.length, 4)
    const trial = items.find(item => item.ids?.doi === '10.5555/nejmoa9934577')
    assert.deepEqual([trial.note, trial.citeKey, trial.ids.pmid, trial.volume, trial.pages, trial.type], ['the phase 3 trial', 'paredes2020', '99301246', '387', '2411-2423', 'article'])
    assert.ok(!items.some(item => item.tags?.includes('zotero') || item.source), 'nothing marks an item as imported')

    // The same file again, and the same records from other tools: nothing new.
    result = await send(owner, personal, ZOTERO_RIS, 'My Library.ris')
    assert.deepEqual([result.data.added, result.data.existing], [0, 4])
    result = await send(owner, personal, fixture('crossref-article.ris'), 'citation.ris')
    assert.deepEqual([result.data.added, result.data.existing], [0, 1], 'the same DOI from Crossref')
    assert.equal((await list(personal)).length, 4)

    // Every format through the same tool.
    const { data: { id: shelf } } = await owner.post('/api/library/collections', { name: 'Shelf' })
    for (const [text, name, format, added] of [[fixture('cnki.enw'), 'CNKI-20231010.txt', 'endnote', 5], [ENDNOTE_XML, 'library.xml', 'endnote-xml', 3], [fixture('pubmed.nbib'), 'pubmed-99017442.nbib', 'medline', 1], [BIBTEX, 'refs.bib', 'bibtex', 5], [fixture('springer-chapter.ris'), 'chapter.ris', 'ris', 0]]) {
      result = await send(owner, shelf, text, name)
      assert.deepEqual([result.status, result.data.format, result.data.added], [200, format, added], `${name}: ${JSON.stringify(result.data).slice(0, 300)}`)
    }
    items = await list(shelf)
    // 5 from CNKI; EndNote XML adds Layered inference, the chartloom2 chapter and a thesis; .nbib adds the Chinese article (Layered inference is there);
    // BibTeX adds five (李明's thesis is there, by its title); Springer's chapter is there.
    assert.equal(items.length, 14)
    assert.ok(items.every(item => item.citeKey), 'every source has a citation key')
    const keys = items.map(item => item.citeKey)
    assert.equal(new Set(keys).size, keys.length, 'unique in the collection')
    assert.ok(keys.includes('brandao2017translation') && keys.includes('kessler:1984'), 'a BibTeX entry keeps its key')
    assert.notEqual(items.find(item => item.title === 'Another Paper With The Same Key').citeKey, 'brandao2017translation', 'unless another item has it')
    const chinese = items.find(item => item.title === '虚构植物多糖的示例提取工艺及其α-样本酶抑制活性')
    assert.deepEqual([chinese.authors[0], chinese.venue, chinese.language], ['张示例', '示例食品科学', 'zh'])

    // Books and chapters come back out as @book and @incollection, theses with their school.
    const bib = (await owner.get(`/api/library/collections/${shelf}/export.bib`)).data.toString()
    assert.match(bib, /@book\{kessler:1984,\n {2}title = \{The TeXcraft Primer\},\n {2}author = \{Dorian E\. Kessler\},\n {2}year = \{1984\},\n {2}publisher = \{Addison-Wesley\},\n {2}address = \{Reading, Massachusetts\},\n {2}edition = \{1st\},\n {2}isbn = \{9780000013446\}\n\}/)
    assert.match(bib, /@incollection\{[^,]+,\n {2}title = \{First Steps with chartloom2\},\n {2}author = \{Halvard Winther\},\n {2}editor = \{Rosalind Gantry and Kaspar Horvat\},\n {2}booktitle = \{chartloom2: Layered Graphics for Field Data\},\n {2}year = \{2016\},\n {2}pages = \{9--27\},\n {2}publisher = \{Springer International Publishing\},\n {2}address = \{Cham\},\n {2}doi = \{10\.5555\/978-0-0000-2427-5\\_2\},\n {2}isbn = \{9780000024275\}/)
    assert.match(bib, /@phdthesis\{[^,]+,\n {2}title = \{示例种子多糖[^}]+\},\n {2}author = \{孙示例\},\n {2}year = \{2014\},\n {2}school = \{示例大学\}/)
    assert.match(bib, /@mastersthesis\{[^,]+,\n {2}title = \{基于深度学习的图像识别方法研究\}/)
    assert.match(bib, /@inproceedings\{brandao2017translation,[\s\S]*?booktitle = \{Advances in Neural Information Processing Systems 30\},\n {2}year = \{2017\},\n {2}pages = \{4410--4421\},\n {2}eprint = \{1706\.90417\}/)
    assert.match(bib, /@article\{[^,]+,\n {2}title = \{Layered inference\},[\s\S]*?journal = \{Nature\},\n {2}year = \{2015\},\n {2}volume = \{519\},\n {2}number = \{7541\},\n {2}pages = \{412--20\},\n {2}doi = \{10\.5555\/nature99539\},\n {2}pmid = \{99017442\}/)

    // What is not such a file is refused whole; a viewer and a clipper token cannot import through the agent tool.
    assert.equal((await send(owner, shelf, 'Dear all,\nplease find the minutes attached.', 'minutes.txt')).status, 400)
    assert.equal((await send(owner, shelf, '', 'empty.ris')).status, 400)
    await owner.post(`/api/library/collections/${shelf}/members`, { email: 'friend@example.com', role: 'viewer' })
    await friend.post(`/api/library/invitations/${shelf}/accept`)
    assert.equal((await send(friend, shelf, fixture('pubmed.nbib'), 'x.nbib')).status, 403)
    await owner.post(`/api/library/collections/${shelf}/members`, { email: 'friend@example.com', role: 'editor' })
    assert.deepEqual([(result = await send(friend, shelf, fixture('pubmed.nbib'), 'x.nbib')).status, result.data.existing], [200, 2])
    const { data: { token } } = await owner.post('/api/tokens', { name: 'clipper', scope: 'library' })
    const bearer = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    const sdkImport = `${app.base}/api/sdk/tools/library_import_references`
    const input = JSON.stringify({ collection_id: shelf, text: fixture('pubmed.nbib') })
    assert.equal((await real(sdkImport, { method: 'POST', headers: bearer, body: input })).status, 403)
    const { data: { token: agent } } = await owner.post('/api/tokens', { name: 'external importer', scope: 'agent' })
    assert.equal((await real(sdkImport, { method: 'POST', headers: { ...bearer, authorization: `Bearer ${agent}` }, body: input })).status, 200)
    const { data: { token: ontology } } = await owner.post('/api/tokens', { name: 'runs', scope: 'ontology' })
    assert.equal((await real(`${app.base}/api/library/lookup`, { method: 'POST', headers: { ...bearer, authorization: `Bearer ${ontology}` }, body: '{"pmid":"99017442"}' })).status, 403)

    // The lookup route, and the add box's way through it: a PubMed id, a book's ISBN.
    result = await owner.post('/api/library/lookup', { pmid: '99017442' })
    assert.deepEqual([result.status, result.data.title, result.data.ids.pmid], [200, 'Layered inference', '99017442'])
    assert.equal((await owner.post('/api/library/lookup', { isbn: '9780000035616' })).status, 400)
    assert.equal((await owner.post('/api/library/lookup', {})).status, 400)
    const { data: found } = await owner.post('/api/library/lookup', { isbn: '0000011037' })
    result = await owner.post(`/api/library/collections/${personal}/items`, { ...fromText('0000011037'), ...found, resolve: undefined })
    assert.deepEqual([result.status, result.data.item.key, result.data.item.type, result.data.item.publisher], [201, 'isbn:9780000011039', 'book', 'Prentice Hall'])
    assert.equal((await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', type: 'book', title: 'Tarn, second edition', ids: { isbn: '0-0000-1103-7' } })).status, 200, 'the same book by its ISBN-10')
    // A PubMed link saved bare, then the record: one item, which takes the record's title and identity.
    const bare = await owner.post(`/api/library/collections/${personal}/items`, { kind: 'web', url: 'https://pubmed.ncbi.nlm.nih.gov/99379846/', title: '' })
    assert.equal(bare.data.item.key, 'url:https://pubmed.ncbi.nlm.nih.gov/99379846')
    const record = await owner.post(`/api/library/collections/${personal}/items`, (await owner.post('/api/library/lookup', { pmid: '99379846' })).data)
    assert.deepEqual([record.status, record.data.item.id, record.data.item.title, record.data.item.key], [200, bare.data.item.id, 'Establishment of a day-ward discharge pathway guided by B-mode ultrasound', 'doi:10.5555/cma.j.cn999137-20200524-09638'])
    // An identifier that could not be looked up still makes an item, and the book's type can be changed and cleared.
    result = await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', type: 'book', ids: { isbn: '9787000042322' } })
    assert.deepEqual([result.status, result.data.item.title], [201, 'ISBN 9787000042322'])
    result = await owner.patch(`/api/library/items/${result.data.item.id}`, { title: '示例机器学习教程', authors: ['周文澜'], publisher: '清华大学出版社', place: '北京', date: '2016', type: 'book' })
    assert.deepEqual([result.data.publisher, result.data.place, result.data.type], ['清华大学出版社', '北京', 'book'])
    assert.equal((await owner.patch(`/api/library/items/${result.data.id}`, { type: '', publisher: '' })).data.type, undefined)

    // The agent's tool learns the same identifiers.
    result = await owner.post('/api/sdk/tools/library_add', { pmid: '99017442', collection_id: personal })
    assert.deepEqual([result.status, result.data.created, result.data.identifiedBy, result.data.item.title], [200, true, 'PubMed', 'Layered inference'])
    result = await owner.post('/api/sdk/tools/library_add', { isbn: '978-0-0000-3561-5', collection_id: personal })
    assert.deepEqual([result.data.identifiedBy, result.data.item.title], ['ISBN', 'Layered Inference'])
    result = await owner.post('/api/sdk/tools/library_add', { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC99745181/', collection_id: personal })
    assert.deepEqual([result.data.created, result.data.identifiedBy], [false, 'PubMed'], 'the trial again, by its PMC link')
    assert.equal((await owner.post('/api/sdk/tools/library_add', { isbn: '9780000035616' })).status, 400)
    assert.ok(outside.calls.every(url => /^https:\/\/(eutils\.ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov|openlibrary\.org|api\.crossref\.org)\//.test(url)), 'only the lookup services are asked')
    assert.ok(outside.calls.every(url => !/owner|example\.com|Owner/i.test(url)), 'and nothing about the user goes with the question')
  } finally {
    globalThis.fetch = real
    await app.stop()
  }
})
