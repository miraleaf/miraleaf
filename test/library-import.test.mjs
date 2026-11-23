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
 * test/fixtures/library-import holds what the services and exporters sent on
 * 2026-11-22, trimmed, with their abstracts left out or replaced by synthetic
 * text: PubMed efetch XML and .nbib (E-utilities), Open Library and Crossref
 * answers, RIS and EndNote files from Crossref and Springer. cnki.enw is
 * synthetic: invented records in the layout of CNKI's EndNote export. The
 * Zotero RIS, EndNote XML and BibTeX samples below are written by hand in
 * those tools' formats.
 */
const fixture = name => fs.readFileSync(new URL(`./fixtures/library-import/${name}`, import.meta.url), 'utf8')
const metas = pairs => {
  const out = {}
  for (const [name, content] of pairs) (out[name.toLowerCase()] ??= []).push(content)
  return out
}

const ZOTERO_RIS = `TY  - JOUR
TI  - Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine
AU  - Polack, Fernando P.
AU  - Frenck, Robert W., Jr
AU  - Türeci, Özlem
T2  - The New England Journal of Medicine
AB  - BACKGROUND: An invented sentence stands in for this record's abstract and runs past the end of its line
and goes on in a line without a tag, which is still the same value.
DA  - 2020/12/31/
PY  - 2020
DO  - 10.1056/NEJMoa2034577
DP  - PubMed
VL  - 383
IS  - 27
SP  - 2603
EP  - 2615
J2  - N Engl J Med
LA  - eng
SN  - 1533-4406
AN  - 33301246
C2  - PMC7745181
UR  - https://pubmed.ncbi.nlm.nih.gov/33301246/
KW  - COVID-19 Vaccines
KW  - Humans
ER  -

TY  - BOOK
TI  - The Principles of Quantum Mechanics
AU  - Dirac, P. A. M.
CY  - Oxford
ET  - 4th ed.
PB  - Clarendon Press
PY  - 1958
SN  - 978-0-19-852011-5
ER  -

TY  - THES
TI  - A Mathematical Theory of Communication Networks
AU  - Doe, Jane
PB  - Massachusetts Institute of Technology
CY  - Cambridge, MA
M3  - PhD Thesis
PY  - 2019
ER  -

TY  - ELEC
TI  - The Bitter Lesson
AU  - Sutton, Rich
DA  - 2019/03/13/
UR  - http://www.incompleteideas.net/IncIdeas/BitterLesson.html
ER  -

TY  - JOUR
AU  - Nobody, A.
PY  - 2001
ER  -
`

const ENDNOTE_XML = `<?xml version="1.0" encoding="UTF-8"?><xml><records>
<record><database name="My EndNote Library.enl" path="C:\\x\\My EndNote Library.enl">My EndNote Library.enl</database><source-app name="EndNote" version="20.4">EndNote</source-app><rec-number>12</rec-number>
<ref-type name="Journal Article">17</ref-type>
<contributors><authors><author><style face="normal" font="default" size="100%">LeCun, Yann</style></author><author><style face="normal" font="default" size="100%">Bengio, Yoshua</style></author><author><style face="normal" font="default" size="100%">Hinton, Geoffrey</style></author></authors></contributors>
<titles><title><style face="normal" font="default" size="100%">Deep learning</style></title><secondary-title><style face="normal" font="default" size="100%">Nature</style></secondary-title></titles>
<periodical><full-title><style face="normal" font="default" size="100%">Nature</style></full-title></periodical>
<pages><style face="normal" font="default" size="100%">436-44</style></pages><volume><style face="normal" font="default" size="100%">521</style></volume><number><style face="normal" font="default" size="100%">7553</style></number>
<keywords><keyword><style face="normal" font="default" size="100%">Neural Networks, Computer</style></keyword></keywords>
<dates><year><style face="normal" font="default" size="100%">2015</style></year><pub-dates><date><style face="normal" font="default" size="100%">May 28</style></date></pub-dates></dates>
<isbn><style face="normal" font="default" size="100%">1476-4687 (Electronic)</style></isbn><accession-num><style face="normal" font="default" size="100%">26017442</style></accession-num>
<abstract><style face="normal" font="default" size="100%">Stacked placeholder modules &amp; more.</style></abstract>
<urls><related-urls><url><style face="normal" font="default" size="100%">https://www.ncbi.nlm.nih.gov/pubmed/26017442</style></url></related-urls></urls>
<electronic-resource-num><style face="normal" font="default" size="100%">10.1038/nature14539</style></electronic-resource-num><remote-database-provider><style face="normal" font="default" size="100%">NLM</style></remote-database-provider><language><style face="normal" font="default" size="100%">eng</style></language></record>
<record><ref-type name="Book Section">5</ref-type>
<contributors><authors><author>Wickham, Hadley</author></authors><secondary-authors><author>Gentleman, Robert</author><author>Hornik, Kurt</author></secondary-authors></contributors>
<titles><title>Getting Started with ggplot2</title><secondary-title>ggplot2: Elegant Graphics for Data Analysis</secondary-title></titles>
<pages>11-31</pages><dates><year>2016</year></dates><pub-location>Cham</pub-location><publisher>Springer International Publishing</publisher><isbn>978-3-319-24277-4</isbn>
<electronic-resource-num>10.1007/978-3-319-24277-4_2</electronic-resource-num></record>
<record><ref-type name="Thesis">32</ref-type><contributors><authors><author>李明</author></authors></contributors><titles><title>基于深度学习的图像识别方法研究</title></titles>
<dates><year>2020</year></dates><publisher>清华大学</publisher><work-type>硕士</work-type></record>
<record><ref-type name="Book">6</ref-type><titles><secondary-title>No title here</secondary-title></titles></record>
</records></xml>`

const BIBTEX = `% a comment line
@string{nips = "Advances in Neural Information Processing Systems"}
@comment{ignored @article{x, title = {No}}}
@inproceedings{vaswani2017attention,
  title     = {Attention Is All You Need},
  author    = {Vaswani, Ashish and Shazeer, Noam and {Google Brain Team} and others},
  booktitle = nips # { 30},
  year      = 2017,
  month     = dec,
  pages     = {5998--6008},
  eprint    = {1706.03762},
  archivePrefix = {arXiv},
  url = {https://papers.nips.cc/~paper/7181_attention},
}

@book{knuth:1984,
  author    = "Donald E. Knuth",
  title     = "The {\\TeX}book",
  publisher = "Addison-Wesley",
  address   = "Reading, Massachusetts",
  edition   = {1st},
  year      = "1984",
  isbn      = {0-201-13448-9},
}

@incollection{godel+incompleteness,
  author = {G{\\"o}del, Kurt and Erd\\H{o}s, P\\'al and \\v{Z}i\\v{z}ek, Slavoj},
  editor = {van Heijenoort, Jean},
  title = {On Formally Undecidable Propositions of {\\emph{Principia Mathematica}} \\& Related Systems},
  booktitle = {From Frege to G\\"odel},
  publisher = {Harvard University Press}, year = {1967}, pages = {596--616}
}

@mastersthesis{li2020, author = {李明}, title = {基于深度学习的图像识别方法研究}, school = {清华大学}, year = {2020}, langid = {chinese}}

@article{vaswani2017attention, title={Another Paper With The Same Key}, author={Someone, Else}, journal={Journal of Tests}, year={2018}, volume={7}, number={2}, doi={10.1234/same.key}}

@online{sutton2019bitter, author = {Rich Sutton}, title = {The Bitter Lesson}, year = {2019}, url = {http://www.incompleteideas.net/IncIdeas/BitterLesson.html}}
`

test('import: identifiers — PubMed ids, PMC ids, ISBNs', () => {
  assert.equal(normalizeIsbn('978-0-262-03561-3'), '9780262035613')
  assert.equal(normalizeIsbn('ISBN-10: 0-13-110362-8'), '9780131103627', 'an ISBN-10 becomes its ISBN-13')
  assert.equal(normalizeIsbn('080442957X'), '9780804429573', 'X is a check digit')
  assert.equal(normalizeIsbn('9780262035614'), null, 'a wrong check digit is no ISBN')
  assert.equal(normalizeIsbn('1476-4687'), null, 'an ISSN is no ISBN')
  assert.equal(normalizeIsbn('1533-4406 (Electronic) 978-3-319-24277-4 (Print)'), '9783319242774', 'found among other numbers')
  assert.deepEqual(['PMID: 33301246', '033301246', 'https://pubmed.ncbi.nlm.nih.gov/33301246/', 'https://www.ncbi.nlm.nih.gov/pubmed/33301246?dopt=Abstract', 'ten', '0'].map(normalizePmid), ['33301246', '33301246', '33301246', '33301246', null, null])
  assert.deepEqual(['pmc7745181', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7745181/', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7745181/pdf/x.pdf', 'PMCID'].map(normalizePmcid), ['PMC7745181', 'PMC7745181', 'PMC7745181', null])
  assert.deepEqual(siteOf('https://pubmed.ncbi.nlm.nih.gov/33301246/'), { site: 'pubmed', id: '33301246' })
  assert.deepEqual(siteOf('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7745181/'), { site: 'pmc', id: 'PMC7745181' })

  // The add box: an identifier and nothing else.
  assert.deepEqual(fromText('PMID: 33301246'), { kind: 'paper', ids: { pmid: '33301246' }, url: 'https://pubmed.ncbi.nlm.nih.gov/33301246/', title: '', resolve: 'pmid' })
  assert.equal(fromText('33301246').resolve, 'pmid', 'a bare number of PubMed\'s length')
  assert.equal(fromText('https://pubmed.ncbi.nlm.nih.gov/33301246/?utm_source=x').ids.pmid, '33301246')
  assert.deepEqual(fromText('PMC7745181').ids, { pmcid: 'PMC7745181' })
  assert.equal(fromText('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7745181/').resolve, 'pmcid')
  assert.deepEqual(fromText('ISBN 978-0-262-03561-3'), { kind: 'paper', type: 'book', ids: { isbn: '9780262035613' }, title: '', resolve: 'isbn' })
  assert.equal(fromText('0131103628').ids.isbn, '9780131103627')
  assert.equal(fromText('9780262035614').kind, 'note', 'a number that is no ISBN stays a note')
  assert.equal(fromText('2024').kind, 'note')
  assert.equal(fromText('read 33301246 tomorrow').kind, 'note', 'a number inside a sentence is not looked up')
  assert.equal(fromText('10.1056/NEJMoa2034577').resolve, 'doi', 'a DOI is still a DOI')
  assert.equal(fromText('arXiv:1706.03762').resolve, 'arxiv')

  // Identity: DOI, arXiv, PubMed id, a book's ISBN — a chapter shares its book's.
  assert.equal(itemKey({ kind: 'paper', title: 'x', ids: { pmid: '33301246' } }), 'pmid:33301246')
  assert.equal(itemKey({ kind: 'paper', title: 'x', ids: { pmid: '33301246', doi: '10.1056/NEJMoa2034577' } }), 'doi:10.1056/nejmoa2034577')
  assert.equal(itemKey({ kind: 'paper', type: 'book', title: 'x', ids: { isbn: '9780262035613' } }), 'isbn:9780262035613')
  assert.equal(itemKey({ kind: 'paper', type: 'chapter', title: 'A chapter', ids: { isbn: '9780262035613' } }), 'title:a chapter')

  assert.deepEqual(['2020 Dec 31', '3 January 2017', 'June 2003', 'Dec 31, 2020', '2020 Nov-Dec', '2017/06/12', '2017'].map(normalizeDate),
    ['2020-12-31', '2017-01-03', '2003-06', '2020-12-31', '2020-11', '2017-06-12', '2017'], 'month names are read without a time zone')
})

test('import: PubMed and PMC pages in the clipper', () => {
  // The citation tags of pmc.ncbi.nlm.nih.gov/articles/PMC7745181 as Chromium read them (the author list shortened).
  const pmc = fromPage({
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7745181/', title: 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine - PMC',
    metas: metas([['citation_journal_title', 'The New England Journal of Medicine'], ['citation_title', 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine'],
      ['citation_author', 'Fernando P Polack'], ['citation_author', 'Robert W Frenck, Jr'], ['citation_author', 'Özlem Türeci'], ['citation_publication_date', '2020 Dec 10'],
      ['citation_firstpage', 'NEJMoa2034577'], ['citation_doi', '10.1056/NEJMoa2034577'], ['citation_pmid', '33301246'],
      ['citation_pdf_url', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7745181/pdf/NEJMoa2034577.pdf'], ['og:site_name', 'PubMed Central (PMC)']]),
  })
  assert.equal(pmc.kind, 'paper')
  assert.equal(pmc.site, 'pmc')
  assert.deepEqual(pmc.ids, { doi: '10.1056/nejmoa2034577', pmid: '33301246', pmcid: 'PMC7745181' })
  assert.deepEqual(pmc.authors, ['Fernando P Polack', 'Robert W Frenck Jr', 'Özlem Türeci'])
  assert.equal(pmc.date, '2020-12-10')
  assert.equal(pmc.venue, 'The New England Journal of Medicine')
  assert.equal(pmc.pages, undefined, 'an article number in citation_firstpage is not a page')

  // A PubMed page: its address names the record even where the page gives nothing else. (PubMed refuses headless browsers, so its
  // own tags could not be recorded here; "citation_authors" in one tag is how it is known to list people.)
  const bare = fromPage({ url: 'https://pubmed.ncbi.nlm.nih.gov/33301246/', title: 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine - PubMed', metas: {} })
  assert.deepEqual([bare.kind, bare.site, bare.ids.pmid, bare.title], ['paper', 'pubmed', '33301246', 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine'])
  assert.equal(itemKey(bare), 'pmid:33301246')
  const listed = fromPage({ url: 'https://pubmed.ncbi.nlm.nih.gov/33301246/', title: 'x - PubMed', metas: metas([['citation_title', 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine'], ['citation_authors', 'Polack FP;Frenck RW Jr;Perez Marc G;'], ['citation_journal_title', 'The New England journal of medicine'], ['citation_volume', '383'], ['citation_issue', '27']]) })
  assert.deepEqual(listed.authors, ['F. P. Polack', 'R. W. Frenck Jr', 'G. Perez Marc'])
  assert.deepEqual([listed.volume, listed.issue], ['383', '27'])

  // A publisher's page of a book, and of a chapter in it.
  const book = fromPage({ url: 'https://link.springer.com/book/10.1007/978-3-319-24277-4', title: 'ggplot2', metas: metas([['citation_title', 'ggplot2'], ['citation_author', 'Hadley Wickham'], ['citation_publisher', 'Springer International Publishing'], ['citation_isbn', '978-3-319-24277-4'], ['citation_doi', '10.1007/978-3-319-24277-4'], ['citation_publication_date', '2016']]) })
  assert.deepEqual([book.type, book.publisher, book.venue, book.ids.isbn], ['book', 'Springer International Publishing', undefined, '9783319242774'])
  const chapter = fromPage({ url: 'https://link.springer.com/chapter/10.1007/978-3-319-24277-4_2', title: 'x', metas: metas([['citation_title', 'Getting Started with ggplot2'], ['citation_inbook_title', 'ggplot2'], ['citation_publisher', 'Springer'], ['citation_firstpage', '11'], ['citation_lastpage', '31'], ['citation_doi', '10.1007/978-3-319-24277-4_2']]) })
  assert.deepEqual([chapter.type, chapter.venue, chapter.pages, chapter.publisher], ['chapter', 'ggplot2', '11-31', 'Springer'])
})

test('import: PubMed records, Open Library and Crossref books', () => {
  const paper = fromPubmedXml(fixture('pubmed-26017442.xml'), '26017442')
  assert.deepEqual(paper.authors, ['Yann LeCun', 'Yoshua Bengio', 'Geoffrey Hinton'])
  assert.deepEqual([paper.title, paper.venue, paper.date, paper.volume, paper.issue, paper.pages, paper.language, paper.type], ['Deep learning', 'Nature', '2015-05-28', '521', '7553', '436-44', 'en', 'article'])
  assert.deepEqual(paper.ids, { pmid: '26017442', doi: '10.1038/nature14539' }, 'its own DOI, not one from its reference list')
  assert.match(paper.abstract, /^A synthetic abstract written for this test file/)
  assert.equal(paper.url, 'https://pubmed.ncbi.nlm.nih.gov/26017442/')

  const trial = fromPubmedXml(fixture('pubmed-33301246.xml'), '33301246')
  assert.equal(trial.ids.pmcid, 'PMC7745181')
  assert.match(trial.abstract, /^BACKGROUND: This synthetic background .* METHODS: In an invented design, .*\(30 μg\).* RESULTS: .* CONCLUSIONS: /s, 'a structured abstract keeps its labels')
  assert.equal(trial.authors[0], 'Fernando P Polack')
  assert.equal(trial.venue, 'The New England journal of medicine')

  const chinese = fromPubmedXml(fixture('pubmed-33379846.xml'), '33379846')
  assert.equal(chinese.title, 'Establishment of percutaneous nephrolithotomy pathway guided by C-arm CT', 'the brackets of a translated title and the final period go')
  assert.equal(chinese.language, 'zh')
  assert.match(chinese.abstract, /^Objective: To test an invented reader .*\(60±11\) years/s, 'inline markup and entities are plain text')
  assert.equal(fromPubmedXml(fixture('pubmed-missing.xml'), '999999999'), null)

  const bibtex = toBibtex([{ ...paper, citeKey: 'lecun2015deep' }])
  assert.match(bibtex, /@article\{lecun2015deep,\n {2}title = \{Deep learning\},\n {2}author = \{Yann LeCun and Yoshua Bengio and Geoffrey Hinton\},\n {2}journal = \{Nature\},\n {2}year = \{2015\},\n {2}volume = \{521\},\n {2}number = \{7553\},\n {2}pages = \{436--44\},\n {2}doi = \{10\.1038\/nature14539\},\n {2}pmid = \{26017442\},/)

  const deep = fromOpenLibrary(JSON.parse(fixture('openlibrary-data-9780262035613.json')), '9780262035613', JSON.parse(fixture('openlibrary-details-9780262035613.json')))
  assert.deepEqual([deep.kind, deep.type, deep.title, deep.publisher, deep.date, deep.ids.isbn], ['paper', 'book', 'Deep Learning', 'MIT Press', '2017-01-03', '9780262035613'])
  assert.deepEqual(deep.authors.slice(0, 3), ['Ian Goodfellow', 'Yoshua Bengio', 'Aaron Courville'])
  const kr = fromOpenLibrary(JSON.parse(fixture('openlibrary-data-0131103628.json')), '9780131103627', JSON.parse(fixture('openlibrary-details-0131103628.json')))
  assert.deepEqual([kr.title, kr.publisher, kr.place, kr.edition, kr.date, kr.language], ['The C Programming Language', 'Prentice Hall', 'Englewood Cliffs, N.J', '2nd ed.', '1988', 'en'])
  assert.deepEqual(kr.authors, ['Brian W. Kernighan', 'Dennis MacAlistair Ritchie'])
  assert.equal(fromOpenLibrary({}, '9780000000002'), null)
  const edited = fromOpenLibrary({ 'ISBN:9780262033848': { title: 'Introduction to Things', authors: [{ name: 'Ann Editor' }], publishers: [{ name: 'A PRESS' }, { name: 'A Press' }], publish_date: 'c2009' } }, '9780262033848', { 'ISBN:9780262033848': { details: { by_statement: 'edited by Ann Editor.' } } })
  assert.deepEqual([edited.authors, edited.editors, edited.publisher, edited.date], [[], ['Ann Editor'], 'A Press', '2009'])

  const work = JSON.parse(fixture('crossref-isbn-9783319242774.json')).message.items[0]
  const ggplot = fromCrossref(work, '10.1007/978-3-319-24277-4', { isbn: '9783319242774' })
  assert.deepEqual([ggplot.type, ggplot.title, ggplot.publisher, ggplot.place, ggplot.venue, ggplot.ids.isbn], ['book', 'ggplot2', 'Springer International Publishing', 'Cham', undefined, '9783319242774'], 'a book has no venue: its series is not one')
  assert.match(toBibtex([{ ...kr, citeKey: 'kernighan1988c' }]), /@book\{kernighan1988c,\n {2}title = \{The C Programming Language\},\n {2}author = \{Brian W\. Kernighan and Dennis MacAlistair Ritchie\},\n {2}year = \{1988\},\n {2}publisher = \{Prentice Hall\},\n {2}address = \{Englewood Cliffs, N\.J\},\n {2}edition = \{2nd ed\.\},\n {2}isbn = \{9780131103627\},/)
  // What the DOI lookup always made of a Crossref work is unchanged where the work says nothing more.
  assert.deepEqual(fromCrossref({ title: ['Deep learning'], author: [{ given: 'Yann', family: 'LeCun' }], 'container-title': ['Nature'], issued: { 'date-parts': [[2015, 5, 27]] } }, '10.1038/nature14539'),
    { kind: 'paper', url: 'https://doi.org/10.1038/nature14539', title: 'Deep learning', authors: ['Yann LeCun'], venue: 'Nature', date: '2015-05-27', ids: { doi: '10.1038/nature14539' } })
  const chapter = fromCrossref({ type: 'book-chapter', title: ['Getting Started with ggplot2'], author: [{ given: 'Hadley', family: 'Wickham' }], 'container-title': ['Use R!', 'ggplot2'], publisher: 'Springer International Publishing', 'publisher-location': 'Cham', page: '11-31', ISBN: ['9783319242750', '9783319242774'], issued: { 'date-parts': [[2016]] } }, '10.1007/978-3-319-24277-4_2')
  assert.deepEqual([chapter.type, chapter.venue, chapter.pages, chapter.publisher], ['chapter', 'ggplot2', '11-31', 'Springer International Publishing'])
  assert.match(toBibtex([chapter]), /@incollection\{wickham2016getting,[\s\S]*booktitle = \{ggplot2\},[\s\S]*pages = \{11--31\},\n {2}publisher = \{Springer International Publishing\},\n {2}address = \{Cham\}/)
})

test('import: RIS from Crossref, Springer and Zotero', () => {
  assert.equal(detectFormat(fixture('crossref-article.ris')), 'ris')
  const [nejm] = parseRis(fixture('crossref-article.ris'))
  assert.deepEqual([nejm.kind, nejm.type, nejm.title, nejm.venue, nejm.date, nejm.volume, nejm.issue, nejm.pages], ['paper', 'article', 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine', 'New England Journal of Medicine', '2020-12-31', '383', '27', '2603-2615'])
  assert.equal(nejm.authors.length, 29)
  assert.deepEqual([nejm.authors[0], nejm.authors[7], nejm.authors[19]], ['Fernando P. Polack', 'Gonzalo Pérez Marc', 'Özlem Türeci'])
  assert.deepEqual(nejm.ids, { doi: '10.1056/nejmoa2034577' }, 'an ISSN in SN is not an ISBN')
  assert.equal(nejm.publisher, undefined, 'a journal\'s publisher is no part of the citation')

  const [chapter] = parseRis(fixture('springer-chapter.ris'))
  assert.deepEqual([chapter.type, chapter.title, chapter.venue, chapter.pages, chapter.publisher, chapter.place, chapter.date], ['chapter', 'Getting Started with ggplot2', 'ggplot2: Elegant Graphics for Data Analysis', '11-31', 'Springer International Publishing', 'Cham', '2016'])
  assert.deepEqual(chapter.ids, { doi: '10.1007/978-3-319-24277-4_2', isbn: '9783319242774' })
  assert.equal(itemKey(chapter), 'doi:10.1007/978-3-319-24277-4_2')
  const [book] = parseRis(fixture('crossref-book.ris'))
  assert.deepEqual([book.type, book.title, book.venue, book.publisher], ['book', 'ggplot2', undefined, 'Springer International Publishing'], 'Crossref\'s GENERIC with an ISBN is a book, its T2 a series')
  const [alphafold] = parseRis(fixture('springer-article.ris'))
  assert.deepEqual([alphafold.venue, alphafold.pages, alphafold.date], ['Nature', '583-589', '2021-08-01'])

  const zotero = parseCitations(ZOTERO_RIS, { filename: 'My Library.ris' })
  assert.equal(zotero.format, 'ris')
  assert.equal(zotero.items.length, 4)
  assert.deepEqual(zotero.skipped, [{ title: 'A. Nobody', reason: 'untitled' }])
  const [trial, dirac, thesis, page] = zotero.items
  assert.deepEqual(trial.ids, { doi: '10.1056/nejmoa2034577', pmid: '33301246', pmcid: 'PMC7745181' }, 'AN is a PubMed id when the record is PubMed\'s')
  assert.deepEqual(trial.authors, ['Fernando P. Polack', 'Robert W. Frenck Jr', 'Özlem Türeci'])
  assert.deepEqual([trial.venue, trial.pages, trial.date, trial.language, trial.url], ['The New England Journal of Medicine', '2603-2615', '2020-12-31', 'en', 'https://pubmed.ncbi.nlm.nih.gov/33301246/'])
  assert.match(trial.abstract, /the end of its line and goes on in a line without a tag/, 'a wrapped value is one value')
  assert.deepEqual(trial.tags, ['COVID-19 Vaccines', 'Humans'])
  assert.deepEqual([dirac.type, dirac.publisher, dirac.place, dirac.edition, dirac.ids.isbn, dirac.date], ['book', 'Clarendon Press', 'Oxford', '4th ed.', '9780198520115', '1958'])
  assert.deepEqual([thesis.type, thesis.publisher, thesis.degree], ['thesis', 'Massachusetts Institute of Technology', 'PhD Thesis'])
  assert.deepEqual([page.kind, page.type, page.url, page.date], ['web', undefined, 'http://www.incompleteideas.net/IncIdeas/BitterLesson.html', '2019-03-13'])
})

test('import: EndNote tagged (Springer, CNKI) and EndNote XML', () => {
  assert.equal(detectFormat(fixture('cnki.enw')), 'endnote')
  const [chapter] = parseEndnote(fixture('springer-chapter.enw'))
  assert.deepEqual([chapter.type, chapter.title, chapter.venue, chapter.publisher, chapter.place, chapter.pages, chapter.date], ['chapter', 'Getting Started with ggplot2', 'ggplot2: Elegant Graphics for Data Analysis', 'Springer International Publishing', 'Cham', '11-31', '2016'])
  assert.deepEqual(chapter.ids, { doi: '10.1007/978-3-319-24277-4_2', isbn: '9783319242774' })

  // 知网: Chinese names and titles as they are, one record per %0 whatever blank lines its abstract holds.
  const cnki = parseEndnote(fixture('cnki.enw'))
  assert.equal(cnki.length, 5)
  const [article, phd, talk, master, news] = cnki
  assert.deepEqual(article.authors, ['张示例', '李样本', '王测试', '赵虚构', '陈假设', '刘范例'])
  assert.deepEqual([article.type, article.title, article.venue, article.pages, article.language], ['article', '虚构植物多糖的示例提取工艺及其α-样本酶抑制活性', '示例食品科学', '1-15', 'zh'])
  assert.deepEqual(article.ids, { doi: '10.5555/j.issn0000-0019.2023000001' }, 'an ISSN in %@ is not an ISBN')
  assert.equal(article.url, 'https://link.cnki.net/doi/10.5555/j.issn0000-0019.2023000001')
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
  assert.deepEqual(deep.authors, ['Yann LeCun', 'Yoshua Bengio', 'Geoffrey Hinton'])
  assert.deepEqual([deep.type, deep.venue, deep.volume, deep.issue, deep.pages, deep.date, deep.language, deep.abstract], ['article', 'Nature', '521', '7553', '436-44', '2015-05-28', 'en', 'Stacked placeholder modules & more.'])
  assert.deepEqual(deep.ids, { doi: '10.1038/nature14539', pmid: '26017442' })
  assert.deepEqual([section.type, section.venue, section.publisher, section.place, section.editors, section.ids.isbn], ['chapter', 'ggplot2: Elegant Graphics for Data Analysis', 'Springer International Publishing', 'Cham', ['Robert Gentleman', 'Kurt Hornik'], '9783319242774'])
  assert.deepEqual([zh.type, zh.authors, zh.publisher, zh.degree, zh.language], ['thesis', ['李明'], '清华大学', '硕士', 'zh'])
})

test('import: PubMed .nbib and BibTeX', () => {
  assert.equal(detectFormat(fixture('pubmed.nbib')), 'medline')
  const [deep, chinese] = parseMedline(fixture('pubmed.nbib'))
  assert.deepEqual(deep.authors, ['Yann LeCun', 'Yoshua Bengio', 'Geoffrey Hinton'])
  assert.deepEqual([deep.type, deep.title, deep.venue, deep.date, deep.volume, deep.issue, deep.pages, deep.language], ['article', 'Deep learning', 'Nature', '2015-05-28', '521', '7553', '436-44', 'en'])
  assert.deepEqual(deep.ids, { doi: '10.1038/nature14539', pmid: '26017442' })
  assert.match(deep.abstract, /stacked placeholder modules turn example inputs into example outputs/, 'continuation lines are one value')
  assert.deepEqual([chinese.title, chinese.language, chinese.ids.pmid], ['Establishment of percutaneous nephrolithotomy pathway guided by C-arm CT', 'zh', '33379846'])
  // The same record through the file and through the lookup is the same item.
  assert.equal(itemKey(deep), itemKey(fromPubmedXml(fixture('pubmed-26017442.xml'), '26017442')))
  assert.equal(parseMedline('PMID- 1\nTI  - A title.\nAU  - Frenck RW Jr\nAU  - Perez Marc G\nDP  - 1999 Spring\n')[0].authors.join('; '), 'R. W. Frenck Jr; G. Perez Marc', 'short names when there are no full ones')
  assert.equal(parseMedline('PMID- 1\nTI  - A title.\nDP  - 1999 Spring\n')[0].date, '1999')

  assert.equal(untex('G{\\"o}del, Erd\\H{o}s \\& \\v{Z}i\\v{z}ek at the {\\TeX}nical Stra\\ss e~7'), 'Gödel, Erdős & Žižek at the TeXnical Straße 7')
  assert.equal(untex('An $O(n \\log n)$ bound for \\emph{sorting} --- revisited'), 'An $O(n \\log n)$ bound for sorting — revisited', 'math is left alone, no command is left behind')
  assert.deepEqual(bibtexEntries(BIBTEX).map(entry => [entry.type, entry.key]), [['inproceedings', 'vaswani2017attention'], ['book', 'knuth:1984'], ['incollection', 'godel+incompleteness'], ['mastersthesis', 'li2020'], ['article', 'vaswani2017attention'], ['online', 'sutton2019bitter']])
  const [attention, knuth, godel, li, other, page] = parseBibtex(BIBTEX)
  assert.deepEqual(attention.authors, ['Ashish Vaswani', 'Noam Shazeer', 'Google Brain Team'], '"and others" is nobody; a braced name is one name')
  assert.deepEqual([attention.type, attention.venue, attention.date, attention.pages, attention.citeKey], ['conference', 'Advances in Neural Information Processing Systems 30', '2017-12', '5998-6008', 'vaswani2017attention'], 'a macro joined to a string')
  assert.deepEqual([attention.ids, attention.url], [{ arxiv: '1706.03762' }, 'https://papers.nips.cc/~paper/7181_attention'], 'a tilde in a link is a tilde')
  assert.deepEqual([knuth.type, knuth.publisher, knuth.place, knuth.edition, knuth.ids.isbn, knuth.citeKey], ['book', 'Addison-Wesley', 'Reading, Massachusetts', '1st', '9780201134483', 'knuth:1984'])
  assert.deepEqual(godel.authors, ['Kurt Gödel', 'Pál Erdős', 'Slavoj Žižek'])
  assert.deepEqual([godel.type, godel.title, godel.venue, godel.editors, godel.citeKey], ['chapter', 'On Formally Undecidable Propositions of Principia Mathematica & Related Systems', 'From Frege to Gödel', ['Jean van Heijenoort'], undefined], 'a key the library cannot hold is replaced')
  assert.deepEqual([li.type, li.degree, li.publisher, li.language, li.authors], ['thesis', "Master's thesis", '清华大学', 'zh', ['李明']])
  assert.deepEqual([other.venue, other.volume, other.issue, other.ids.doi], ['Journal of Tests', '7', '2', '10.1234/same.key'])
  assert.deepEqual([page.kind, page.url], ['web', 'http://www.incompleteideas.net/IncIdeas/BitterLesson.html'])
  const [crossref] = parseBibtex(fixture('crossref-book.bib'))
  assert.deepEqual([crossref.type, crossref.title, crossref.venue, crossref.publisher, crossref.ids, crossref.citeKey], ['book', 'ggplot2', undefined, 'Springer International Publishing', { doi: '10.1007/978-3-319-24277-4', isbn: '9783319242774' }, 'Wickham_2016'], 'Crossref\'s one-line entry')

  assert.deepEqual(parseCitations('Just some notes, nothing a reference manager wrote.', { filename: 'notes.txt' }), { format: null, items: [], skipped: [] })
  assert.equal(parseCitations('', { filename: 'empty.ris' }).items.length, 0)
})

/** A stand-in for the outside services: answers recorded from them, and a list of what was asked. */
function recorded() {
  const calls = []
  const text = (body, type) => new Response(body, { headers: { 'content-type': type } })
  const fetch = async url => {
    calls.push(url)
    const { host, pathname, searchParams } = new URL(url)
    if (host === 'eutils.ncbi.nlm.nih.gov' && pathname === '/entrez/eutils/efetch.fcgi') {
      const id = searchParams.get('id')
      return text(['26017442', '33301246', '33379846'].includes(id) ? fixture(`pubmed-${id}.xml`) : fixture('pubmed-missing.xml'), 'text/xml')
    }
    if (host === 'pmc.ncbi.nlm.nih.gov' && pathname === '/tools/idconv/api/v1/articles/') {
      return searchParams.get('ids') === 'PMC7745181' ? text(fixture('pmc-idconv.json'), 'application/json') : Response.json({ status: 'ok', records: [{ 'requested-id': searchParams.get('ids'), status: 'error', errmsg: 'Identifier not found in PMC' }] })
    }
    if (host === 'openlibrary.org' && pathname === '/api/books') {
      const isbn = searchParams.get('bibkeys').replace('ISBN:', '')
      const name = `openlibrary-${searchParams.get('jscmd')}-${{ 9780131103627: '0131103628' }[isbn] ?? isbn}.json`
      return fs.existsSync(new URL(`./fixtures/library-import/${name}`, import.meta.url)) && isbn !== '9783319242774' ? text(fixture(name), 'application/json') : Response.json({})
    }
    if (host === 'api.crossref.org' && pathname === '/works') {
      return text(fixture(searchParams.get('filter').startsWith('isbn:9783319242774,') ? 'crossref-isbn-9783319242774.json' : 'crossref-isbn-none.json'), 'application/json')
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
    const paper = await library.resolve({ pmid: 'PMID: 26017442' })
    assert.deepEqual([paper.title, paper.venue, paper.ids.pmid, paper.ids.doi], ['Deep learning', 'Nature', '26017442', '10.1038/nature14539'])
    assert.equal(calls[0], 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=26017442&retmode=xml&tool=miraleaf')
    assert.equal((await library.resolve({ pmid: 'https://pubmed.ncbi.nlm.nih.gov/26017442/' })).title, 'Deep learning')
    assert.equal(calls.length, 1, 'the second answer comes from the cache')

    // A PMC id: converted to its PubMed id, then the record.
    const trial = await library.resolve({ pmcid: 'PMC7745181' })
    assert.deepEqual(trial.ids, { pmid: '33301246', doi: '10.1056/nejmoa2034577', pmcid: 'PMC7745181' })
    assert.deepEqual(calls.slice(1), ['https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles/?ids=PMC7745181&format=json&tool=miraleaf', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=33301246&retmode=xml&tool=miraleaf'])
    await assert.rejects(library.resolve({ pmid: '999999999' }), error => error.status === 404 && /no such paper/.test(error.message))
    await assert.rejects(library.resolve({ pmcid: 'PMC1' }), /no such paper/)

    // NCBI's requests go out one at a time, spaced.
    const stamps = []
    const paced = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 120, fetch: async url => { stamps.push(Date.now()); return fetch(url) } })
    await Promise.all([paced.resolve({ pmid: '33379846' }), paced.resolve({ pmid: '11111' }).catch(() => null), paced.resolve({ pmid: '22222' }).catch(() => null)])
    assert.equal(stamps.length, 3)
    assert.ok(stamps[1] - stamps[0] >= 110 && stamps[2] - stamps[1] >= 110, `spaced: ${stamps.map(stamp => stamp - stamps[0])}`)

    // ISBN: Open Library's two views of the record and Crossref, asked at once; an ISBN-10 is asked for as its ISBN-13.
    calls.length = 0
    const book = await library.resolve({ isbn: '978-0-262-03561-3' })
    assert.deepEqual([book.type, book.title, book.publisher, book.ids], ['book', 'Deep Learning', 'MIT Press', { isbn: '9780262035613' }])
    assert.deepEqual(calls.sort(), ['https://api.crossref.org/works?filter=isbn:9780262035613,type:book,type:monograph,type:edited-book,type:reference-book&rows=1',
      'https://openlibrary.org/api/books?bibkeys=ISBN:9780262035613&format=json&jscmd=data', 'https://openlibrary.org/api/books?bibkeys=ISBN:9780262035613&format=json&jscmd=details'])
    assert.equal((await library.resolve({ isbn: '9780262035613' })).title, 'Deep Learning')
    assert.equal(calls.length, 3, 'cached')
    const kr = await library.resolve({ isbn: '0-13-110362-8' })
    assert.deepEqual([kr.title, kr.edition, kr.ids.isbn], ['The C Programming Language', '2nd ed.', '9780131103627'])
    assert.ok(calls.includes('https://openlibrary.org/api/books?bibkeys=ISBN:9780131103627&format=json&jscmd=data'))

    // Open Library without the book: Crossref has the publishers that register their books.
    calls.length = 0
    const ggplot = await library.resolve({ isbn: '9783319242774' })
    assert.deepEqual([ggplot.type, ggplot.title, ggplot.publisher, ggplot.place, ggplot.ids], ['book', 'ggplot2', 'Springer International Publishing', 'Cham', { doi: '10.1007/978-3-319-24277-4', isbn: '9783319242774' }])
    assert.ok(calls.includes('https://api.crossref.org/works?filter=isbn:9783319242774,type:book,type:monograph,type:edited-book,type:reference-book&rows=1'))
    // Open Library out of reach (as from some networks), Crossref answering: the book is found all the same, and Open Library's record gains the DOI where both know it.
    const partly = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async url => { if (url.includes('openlibrary.org')) throw new Error('connect timeout'); return fetch(url.replace('9783319242750', '9783319242774')) } })
    assert.deepEqual([(await partly.resolve({ isbn: '9783319242750' })).title], ['ggplot2'])
    await assert.rejects(partly.resolve({ isbn: '9780198520115' }), error => error.status === 502 && /connect timeout/.test(error.message), 'not "no such book": one catalogue was never asked')
    const both = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async url => url.includes('openlibrary.org') ? Response.json(JSON.parse(fixture(`openlibrary-${new URL(url).searchParams.get('jscmd')}-9783319242774.json`.replace('details', 'data')))) : fetch(url.replace('9783319242767', '9783319242774')) })
    assert.deepEqual((await both.resolve({ isbn: '9783319242767' })).ids, { isbn: '9783319242767', doi: '10.1007/978-3-319-24277-4' })
    // A record with a title and nothing else is kept when no one knows more.
    const thin = await library.resolve({ isbn: '9787302423287' })
    assert.deepEqual([thin.title, thin.authors, thin.publisher, thin.ids.isbn], ['Machine Learning (Chinese Edition)', [], undefined, '9787302423287'])
    await assert.rejects(library.resolve({ isbn: '9780000000002' }), error => error.status === 404 && /no such book/.test(error.message))
    await assert.rejects(library.resolve({ isbn: '9780262035614' }), error => error.status === 400 && /not a valid ISBN/.test(error.message))

    // A service that is down is said to be down, and nothing is cached.
    const down = createLibrary(sql, { checkLibraryItems() {}, checkLibrarySharing() {} }, { ncbiGap: 0, fetch: async () => new Response('', { status: 503 }) })
    await assert.rejects(down.resolve({ pmid: '31452104' }), error => error.status === 502 && /eutils\.ncbi\.nlm\.nih\.gov 503/.test(error.message))
    await assert.rejects(down.resolve({ isbn: '9780198520115' }), error => error.status === 502 && /openlibrary\.org 503/.test(error.message))
  } finally {
    sql.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('library: importing files — dedupe, roles, books in BibTeX', async () => {
  // The server's own lookups are answered from the recordings; everything else (the test's requests to the server) goes out as usual.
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
    const send = (who, collection, text, filename) => who.post(`/api/library/collections/${collection}/import`, { text, filename })
    const list = async collection => (await owner.get(`/api/library/collections/${collection}/items`)).data

    // Saved earlier from its DOI page, with a note: the import completes it and keeps what was written.
    await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', title: 'Safety and Efficacy of the BNT162b2 mRNA Covid-19 Vaccine', ids: { doi: '10.1056/NEJMoa2034577' }, note: 'the phase 3 trial', citeKey: 'polack2020' })
    let result = await send(owner, personal, ZOTERO_RIS, 'My Library.ris')
    assert.equal(result.status, 200)
    assert.deepEqual([result.data.format, result.data.total, result.data.added, result.data.existing, result.data.limit], ['ris', 5, 3, 1, false])
    assert.deepEqual(result.data.skipped, [{ title: 'A. Nobody', reason: 'untitled' }])
    let items = await list(personal)
    assert.equal(items.length, 4)
    const trial = items.find(item => item.ids?.doi === '10.1056/nejmoa2034577')
    assert.deepEqual([trial.note, trial.citeKey, trial.ids.pmid, trial.volume, trial.pages, trial.type], ['the phase 3 trial', 'polack2020', '33301246', '383', '2603-2615', 'article'])
    assert.ok(!items.some(item => item.tags?.includes('zotero') || item.source), 'nothing marks an item as imported')

    // The same file again, and the same records from other tools: nothing new.
    result = await send(owner, personal, ZOTERO_RIS, 'My Library.ris')
    assert.deepEqual([result.data.added, result.data.existing], [0, 4])
    result = await send(owner, personal, fixture('crossref-article.ris'), 'citation.ris')
    assert.deepEqual([result.data.added, result.data.existing], [0, 1], 'the same DOI from Crossref')
    assert.equal((await list(personal)).length, 4)

    // Every format through the one route.
    const { data: { id: shelf } } = await owner.post('/api/library/collections', { name: 'Shelf' })
    for (const [text, name, format, added] of [[fixture('cnki.enw'), 'CNKI-20231010.txt', 'endnote', 5], [ENDNOTE_XML, 'library.xml', 'endnote-xml', 3], [fixture('pubmed.nbib'), 'pubmed-26017442.nbib', 'medline', 1], [BIBTEX, 'refs.bib', 'bibtex', 5], [fixture('springer-chapter.ris'), 'chapter.ris', 'ris', 0]]) {
      result = await send(owner, shelf, text, name)
      assert.deepEqual([result.status, result.data.format, result.data.added], [200, format, added], `${name}: ${JSON.stringify(result.data).slice(0, 300)}`)
    }
    items = await list(shelf)
    // 5 from CNKI; EndNote XML adds Deep learning, the ggplot2 chapter and a thesis; .nbib adds the Chinese article (Deep learning is there);
    // BibTeX adds five (李明's thesis is there, by its title); Springer's chapter is there.
    assert.equal(items.length, 14)
    assert.ok(items.every(item => item.citeKey), 'every source has a citation key')
    const keys = items.map(item => item.citeKey)
    assert.equal(new Set(keys).size, keys.length, 'unique in the collection')
    assert.ok(keys.includes('vaswani2017attention') && keys.includes('knuth:1984'), 'a BibTeX entry keeps its key')
    assert.notEqual(items.find(item => item.title === 'Another Paper With The Same Key').citeKey, 'vaswani2017attention', 'unless another item has it')
    const chinese = items.find(item => item.title === '虚构植物多糖的示例提取工艺及其α-样本酶抑制活性')
    assert.deepEqual([chinese.authors[0], chinese.venue, chinese.language], ['张示例', '示例食品科学', 'zh'])

    // Books and chapters come back out as @book and @incollection, theses with their school.
    const bib = (await owner.get(`/api/library/collections/${shelf}/export.bib`)).data.toString()
    assert.match(bib, /@book\{knuth:1984,\n {2}title = \{The TeXbook\},\n {2}author = \{Donald E\. Knuth\},\n {2}year = \{1984\},\n {2}publisher = \{Addison-Wesley\},\n {2}address = \{Reading, Massachusetts\},\n {2}edition = \{1st\},\n {2}isbn = \{9780201134483\}\n\}/)
    assert.match(bib, /@incollection\{[^,]+,\n {2}title = \{Getting Started with ggplot2\},\n {2}author = \{Hadley Wickham\},\n {2}editor = \{Robert Gentleman and Kurt Hornik\},\n {2}booktitle = \{ggplot2: Elegant Graphics for Data Analysis\},\n {2}year = \{2016\},\n {2}pages = \{11--31\},\n {2}publisher = \{Springer International Publishing\},\n {2}address = \{Cham\},\n {2}doi = \{10\.1007\/978-3-319-24277-4\\_2\},\n {2}isbn = \{9783319242774\}/)
    assert.match(bib, /@phdthesis\{[^,]+,\n {2}title = \{示例种子多糖[^}]+\},\n {2}author = \{孙示例\},\n {2}year = \{2014\},\n {2}school = \{示例大学\}/)
    assert.match(bib, /@mastersthesis\{[^,]+,\n {2}title = \{基于深度学习的图像识别方法研究\}/)
    assert.match(bib, /@inproceedings\{vaswani2017attention,[\s\S]*?booktitle = \{Advances in Neural Information Processing Systems 30\},\n {2}year = \{2017\},\n {2}pages = \{5998--6008\},\n {2}eprint = \{1706\.03762\}/)
    assert.match(bib, /@article\{[^,]+,\n {2}title = \{Deep learning\},[\s\S]*?journal = \{Nature\},\n {2}year = \{2015\},\n {2}volume = \{521\},\n {2}number = \{7553\},\n {2}pages = \{436--44\},\n {2}doi = \{10\.1038\/nature14539\},\n {2}pmid = \{26017442\}/)

    // What is not such a file is refused whole; a viewer cannot import; the clipper's token can.
    assert.equal((await send(owner, shelf, 'Dear all,\nplease find the minutes attached.', 'minutes.txt')).status, 400)
    assert.equal((await send(owner, shelf, '', 'empty.ris')).status, 400)
    await owner.post(`/api/library/collections/${shelf}/members`, { email: 'friend@example.com', role: 'viewer' })
    await friend.post(`/api/library/invitations/${shelf}/accept`)
    assert.equal((await send(friend, shelf, fixture('pubmed.nbib'), 'x.nbib')).status, 403)
    await owner.post(`/api/library/collections/${shelf}/members`, { email: 'friend@example.com', role: 'editor' })
    assert.deepEqual([(result = await send(friend, shelf, fixture('pubmed.nbib'), 'x.nbib')).status, result.data.existing], [200, 2])
    const { data: { token } } = await owner.post('/api/tokens', { name: 'clipper', scope: 'library' })
    const bearer = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    assert.equal((await real(`${app.base}/api/library/collections/${shelf}/import`, { method: 'POST', headers: bearer, body: JSON.stringify({ text: fixture('pubmed.nbib') }) })).status, 200)
    const { data: { token: ontology } } = await owner.post('/api/tokens', { name: 'runs', scope: 'ontology' })
    assert.equal((await real(`${app.base}/api/library/lookup`, { method: 'POST', headers: { ...bearer, authorization: `Bearer ${ontology}` }, body: '{"pmid":"26017442"}' })).status, 403)

    // The lookup route, and the add box's way through it: a PubMed id, a book's ISBN.
    result = await owner.post('/api/library/lookup', { pmid: '26017442' })
    assert.deepEqual([result.status, result.data.title, result.data.ids.pmid], [200, 'Deep learning', '26017442'])
    assert.equal((await owner.post('/api/library/lookup', { isbn: '9780262035614' })).status, 400)
    assert.equal((await owner.post('/api/library/lookup', {})).status, 400)
    const { data: found } = await owner.post('/api/library/lookup', { isbn: '0131103628' })
    result = await owner.post(`/api/library/collections/${personal}/items`, { ...fromText('0131103628'), ...found, resolve: undefined })
    assert.deepEqual([result.status, result.data.item.key, result.data.item.type, result.data.item.publisher], [201, 'isbn:9780131103627', 'book', 'Prentice Hall'])
    assert.equal((await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', type: 'book', title: 'K&R', ids: { isbn: '0-13-110362-8' } })).status, 200, 'the same book by its ISBN-10')
    // A PubMed link saved bare, then the record: one item, which takes the record's title and identity.
    const bare = await owner.post(`/api/library/collections/${personal}/items`, { kind: 'web', url: 'https://pubmed.ncbi.nlm.nih.gov/33379846/', title: '' })
    assert.equal(bare.data.item.key, 'url:https://pubmed.ncbi.nlm.nih.gov/33379846')
    const record = await owner.post(`/api/library/collections/${personal}/items`, (await owner.post('/api/library/lookup', { pmid: '33379846' })).data)
    assert.deepEqual([record.status, record.data.item.id, record.data.item.title, record.data.item.key], [200, bare.data.item.id, 'Establishment of percutaneous nephrolithotomy pathway guided by C-arm CT', 'doi:10.3760/cma.j.cn112137-20200524-01638'])
    // An identifier that could not be looked up still makes an item, and the book's type can be changed and cleared.
    result = await owner.post(`/api/library/collections/${personal}/items`, { kind: 'paper', type: 'book', ids: { isbn: '9787302423287' } })
    assert.deepEqual([result.status, result.data.item.title], [201, 'ISBN 9787302423287'])
    result = await owner.patch(`/api/library/items/${result.data.item.id}`, { title: '机器学习', authors: ['周志华'], publisher: '清华大学出版社', place: '北京', date: '2016', type: 'book' })
    assert.deepEqual([result.data.publisher, result.data.place, result.data.type], ['清华大学出版社', '北京', 'book'])
    assert.equal((await owner.patch(`/api/library/items/${result.data.id}`, { type: '', publisher: '' })).data.type, undefined)

    // The agent's tool learns the same identifiers.
    result = await owner.post('/api/sdk/tools/library_add', { pmid: '26017442', collection_id: personal })
    assert.deepEqual([result.status, result.data.created, result.data.identifiedBy, result.data.item.title], [200, true, 'PubMed', 'Deep learning'])
    result = await owner.post('/api/sdk/tools/library_add', { isbn: '978-0-262-03561-3', collection_id: personal })
    assert.deepEqual([result.data.identifiedBy, result.data.item.title], ['ISBN', 'Deep Learning'])
    result = await owner.post('/api/sdk/tools/library_add', { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7745181/', collection_id: personal })
    assert.deepEqual([result.data.created, result.data.identifiedBy], [false, 'PubMed'], 'the trial again, by its PMC link')
    assert.equal((await owner.post('/api/sdk/tools/library_add', { isbn: '9780262035614' })).status, 400)
    assert.ok(outside.calls.every(url => /^https:\/\/(eutils\.ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov|openlibrary\.org|api\.crossref\.org)\//.test(url)), 'only the lookup services are asked')
    assert.ok(outside.calls.every(url => !/owner|example\.com|Owner/i.test(url)), 'and nothing about the user goes with the question')
  } finally {
    globalThis.fetch = real
    await app.stop()
  }
})
