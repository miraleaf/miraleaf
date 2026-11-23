import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { boot, client } from './helpers.mjs'
import { createLocalCompiler } from '../desktop/compiler.mjs'
import { detectTex } from '../desktop/tex.mjs'
import { PRESETS } from '../shared/layout-presets.js'
import { PROFILE_VERSION, applyExactProfile, baseProfile, layoutPreamble, normalizeStyle, parseProbe, preambleHash, presetProfile, probeEngine, probeSource, profileKey, sha256, standardProfile, styleHash } from '../shared/layout-profile.js'
import { detectLayout, parseDocument, parsePreamble } from '../shared/texdoc.js'

const hasTex = spawnSync('pdflatex', ['--version']).status === 0
const layoutOf = (source, texts = {}, options = {}) => detectLayout(parsePreamble(`${source}\n\\begin{document}`), texts, options)
const near = (actual, expected, tolerance = 0.06) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`)

/** Compile the probe skeleton behind a preamble with the local TeX and read the profile back. */
function measure(preamble, { engine = 'pdflatex', files = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-probe-'))
  try {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text)
    const main = `${preamble}\n\\begin{document}\nbody\n\\end{document}\n`
    fs.writeFileSync(path.join(dir, 'probe.tex'), probeSource(main))
    spawnSync(engine, ['-interaction=nonstopmode', '-no-shell-escape', 'probe.tex'], { cwd: dir, env: { ...process.env, max_print_line: '10000' }, timeout: 120000 })
    return parseProbe(fs.readFileSync(path.join(dir, 'probe.log'), 'latin1'))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('the hash is SHA-256, and a style file is the same file whatever its line ends', () => {
  for (const text of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), '中文 ünï', 'z'.repeat(70000)]) assert.equal(sha256(text), createHash('sha256').update(text).digest('hex'))
  const style = '\\ProvidesPackage{venue}\n\\setlength\\textwidth{6.5in}\n'
  assert.equal(styleHash(style), styleHash(`\uFEFF${style.replace(/\n/g, '  \r\n')}\n\n`))
  assert.notEqual(styleHash(style), styleHash(style.replace('6.5in', '6.4in')))
  assert.equal(normalizeStyle('a \r\nb\t\n\n'), 'a\nb')
})

test('the key of an exact profile follows the preamble and the style files, not the paper', () => {
  const main = '\\documentclass[11pt]{article} % the class\n\\usepackage{venue}\n\\input{macros}\n\\title{A title}\n\\author{A. Author \\and B. Author}\n\\begin{document}\nText.\n\\end{document}\n'
  const texts = { 'main.tex': main, 'venue.sty': '\\textwidth=6in', 'macros.tex': '\\newcommand\\R{\\mathbb{R}}', 'sections/intro.tex': 'Intro', 'refs.bib': '@article{a}' }
  const key = profileKey(main, texts)
  assert.match(key, /^[a-f0-9]{32}$/)
  // The text of the paper, its title and authors, a comment, another section file, the bibliography: the same layout.
  assert.equal(profileKey(main.replace('Text.', 'Other text.'), texts), key)
  assert.equal(profileKey(main.replace('A title', 'Another {nested} title').replace('% the class', '% comment'), texts), key)
  assert.equal(profileKey(main, { ...texts, 'sections/intro.tex': 'More', 'refs.bib': '' }), key)
  assert.equal(preambleHash(main), preambleHash(main.replace('A. Author \\and B. Author', 'C')))
  // The preamble, a style file, a file the preamble reads, the engine: possibly another layout.
  assert.notEqual(profileKey(main.replace('11pt', '12pt'), texts), key)
  assert.notEqual(profileKey(main, { ...texts, 'venue.sty': '\\textwidth=5in' }), key)
  assert.notEqual(profileKey(main, { ...texts, 'macros.tex': '\\geometry{margin=1in}' }), key)
  assert.notEqual(profileKey(main, texts, 'xelatex'), key)
  // The engine: the project's own when it is not pdfLaTeX, else what the main file asks for.
  assert.deepEqual([probeEngine(main), probeEngine(main, 'lualatex'), probeEngine(`% !TEX program = xelatex\n${main}`), probeEngine(main.replace('{article}', '{ctexart}')), probeEngine(main.replace('{venue}', '{venue,fontspec}')), probeEngine(main.replace('{venue}', '{luatexja-fontspec}'))],
    ['pdflatex', 'lualatex', 'xelatex', 'xelatex', 'xelatex', 'lualatex'])
  // A \begin{document} in a comment is not where the document starts.
  assert.equal(layoutPreamble('\\documentclass{article}\n% \\begin{document}\n\\usepackage{a}\n\\begin{document}x'), '\\documentclass{article} \\usepackage{a}')
})

test('a probe log becomes a profile; a missing class or package is a refusal, not a guess', () => {
  const log = [
    '@@ mark=begin', '@@ len.paperwidth=614.295pt', '@@ len.paperheight=794.96999pt', '@@ len.textwidth=505.89pt', '@@ len.textheight=650.43pt', '@@ len.columnsep=27.1pt',
    '@@ len.hoffset=0.0pt', '@@ len.voffset=0.0pt', '@@ len.oddsidemargin=-18.07pt', '@@ len.evensidemargin=-18.07pt', '@@ len.topmargin=-54.2pt', '@@ len.headheight=0.0pt', '@@ len.headsep=36.13pt',
    '@@ len.parindent=10.0pt', '@@ len.parskip=0.0pt plus 1.0pt', '@@ len.leftmargini=13.0pt', '@@ len.abovecaptionskip=10.0pt', '@@ len.floatsep=12.0pt plus 2.0pt minus 2.0pt',
    '@@ page=614.295pt,794.96999pt', '@@ size.s4=10/11.0pt', '@@ size.s5=10.95/12.0pt', '@@ size.s6=12/14.0pt', '@@ size.s7=14.4/16.0pt', '@@ font.body=ntxtlf/m/n/10/11.0pt',
    '@@ twocolumn=1', '@@ twoside=0', '@@ count.secnumdepth=0', '@@ count.topnumber=2', '@@ frac.topfraction=.7', '@@ frac.baselinestretch=', '@@ name.figurename=macro:->Figure',
    '@@ font.title=ntxtlf/b/n/14.4/16.0pt/0.0pt plus 1.0fil/0.0pt plus 1.0fil/505.89pt', '@@ mark=body',
    // A class that sets headings in capitals changes the case of what the skeleton gave it.
    '@@ font.SECTION=ntxtlf/b/n/12/14.0pt/0.0pt plus 1.0fil/0.0pt plus 1.0fil/239.39pt', '@@ font.subsection=ntxtlf/b/n/10.95/12.0pt/0.0pt/0.0pt/239.39pt',
    '@@ body.twocolumn=1', '@@ body.columnwidth=239.39pt', '@@ body.baselineskip=11.0pt', '@@ body.parindent=10.0pt', '@@ body.parskip=0.0pt plus 1.0pt',
    '@@ font.figcaption=ntxtlf/m/n/10/11.0pt/0.0pt/0.0pt/239.39pt', '@@ list=4.0pt/0.5pt/2.0pt/13.0pt',
    // Positions in scaled points, as the pages are shipped: 65536 to the point, measured from the bottom.
    ...Object.entries({ SEC1: 700, p1: 686, p1e: 664, p2: 653, p2e: 653, sub1: 632, p3: 618, p3e: 618, p4e: 600, sec2: 577, p5: 563, fig: 500, figcap: 482.3 }).map(([name, y]) => `@@ pos.${name}=100,${Math.round(y * 65536)}`),
  ].join('\n')
  const { ok, profile } = parseProbe(log)
  assert.equal(ok, true)
  assert.deepEqual([profile.v, profile.text, profile.columns, profile.sep, profile.columnWidth], [PROFILE_VERSION, [505.89, 650.43], 2, 27.1, 239.39])
  assert.deepEqual(profile.margin, { left: 54.2, top: 54.2 })
  assert.deepEqual([profile.family, profile.size, profile.leading, profile.parindent, profile.parskip, profile.secnum], ['ntxtlf', 10, 11, 10, 0, 0])
  assert.deepEqual(profile.sizes.Large, [12, 14])
  assert.deepEqual(profile.headings.section, { size: 12, leading: 14, weight: 'bold', align: 'center' })
  assert.deepEqual(profile.gaps, { paragraph: 11, textToSection: 23, sectionToText: 14, textToSubsection: 21, subsectionToText: 14 })
  assert.equal(profile.caption.gap, 17.7)
  assert.deepEqual([profile.floats.topnumber, profile.floats.topfraction, profile.floats.floatsep, profile.stretch, profile.names.figure], [2, 0.7, 12, undefined, 'Figure'])

  // Two paragraphs that are not one line apart: the page was stretched (a class that balances its last page), so no distance on it is kept.
  const stretched = parseProbe(log.replace(`@@ pos.p2=100,${653 * 65536}`, `@@ pos.p2=100,${Math.round(650.3 * 65536)}`))
  assert.equal(stretched.profile.gaps, undefined)
  assert.equal(stretched.profile.caption.gap, undefined)
  assert.deepEqual(stretched.profile.text, [505.89, 650.43])
  // An error after the skeleton's body began: the page set-up stands, the distances do not.
  assert.equal(parseProbe(`${log}\n! Undefined control sequence.\nl.80 \\foo\n`).profile.partial, true)
  assert.equal(parseProbe(`${log}\n! Undefined control sequence.\nl.80 \\foo\n`).profile.gaps, undefined)
  // A class or package this TeX does not have: the numbers would be another document's.
  const missing = parseProbe(`! LaTeX Error: File \`venue.sty' not found.\n\nType X to quit\n${log}`)
  assert.equal(missing.ok, false)
  assert.match(missing.error, /File `venue\.sty' not found/)
  assert.equal(parseProbe('This is pdfTeX\n! Emergency stop.').ok, false)
  assert.equal(parseProbe('').ok, false)
})

test('article, report and book by their own rule', () => {
  // The numbers are TeX's (read with the probe on TeX Live 2022); the last test compares them live when TeX is installed.
  const eleven = standardProfile('article', ['11pt'])
  assert.deepEqual([eleven.text, eleven.margin, eleven.size, eleven.leading, eleven.parindent], [[360, 541.4], { left: 126.27, top: 130.27 }, 10.95, 13.6, 17])
  assert.deepEqual(standardProfile('article', ['12pt']).text, [390, 548.5])
  assert.deepEqual(standardProfile('article', ['11pt', 'a4paper']).text, [360, 595.8])
  assert.deepEqual([standardProfile('article', ['twocolumn']).text, standardProfile('article', ['twocolumn']).parindent, standardProfile('article', ['twocolumn']).columns], [[469, 550], 10, 2])
  assert.equal(standardProfile('book', []).twoside, true)
  assert.equal(standardProfile('book', ['oneside']).twoside, undefined)
  assert.equal(standardProfile('ctexart', []), null)
  assert.equal(standardProfile('IEEEtran', []), null)

  // In detectLayout: the text block of an 11pt article is 541.4pt high (it was taken for 598), its lines are 13.6pt apart.
  const plain = layoutOf('\\documentclass[11pt]{article}')
  assert.deepEqual([plain.profile, plain.text, plain.size, plain.leading], ['formula', [360, 541.4], 10.95, 13.6])
  near(plain.margin.top, 130.27)
  assert.deepEqual(plain.section, ['Large', 'left', 'bold'])
  assert.deepEqual(plain.title, ['LARGE', 'center', 'normal'])
  assert.ok(plain.headingSpace.section[0] > 15 && plain.headingSpace.section[1] > 8)   // 3.5ex and 2.3ex around a section, not the tight spacing of a conference style
  assert.equal(plain.listIndent, 27.38)
  // geometry and \setlength in the preamble still have the last word.
  const set = layoutOf('\\documentclass[11pt]{article}\n\\usepackage[margin=1in]{geometry}\n\\setlength{\\parskip}{6pt}\n\\setlength{\\parindent}{0pt}')
  near(set.text[0], 614.295 - 2 * 72.27)
  near(set.margin.top, 72.27)
  assert.deepEqual([set.parskip, set.parindent, set.leading], [6, 0, 13.6])
  // A known conference style, or a style file of the project that shapes the page, is not an article any more.
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage[final]{neurips_2026}').profile, undefined)
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage{myconf}', { 'myconf.sty': '\\setlength\\textwidth{6.5in}\\setlength\\textheight{9in}' }).profile, undefined)
  // …while a style file that only defines commands leaves it one.
  assert.equal(layoutOf('\\documentclass[11pt]{article}\n\\usepackage{mymacros}', { 'mymacros.sty': '\\newcommand\\R{\\mathbb{R}}' }).profile, 'formula')
})

test('a setting inside a definition of the style file is not the document\'s', () => {
  // AAAI's style sets \parskip inside its `links` environment; the document's own is 0pt.
  const style = '\\setlength\\textwidth{7in}\n\\setlength\\textheight{9in}\n\\newenvironment{links}{%\n  \\setlength{\\hangindent}{10pt}%\n  \\setlength{\\parskip}{2pt}%\n  \\begin{flushleft}%\n}{\\end{flushleft}}\n'
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage{venue}', { 'venue.sty': style }).parskip, 0)
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage{venue}', { 'venue.sty': `${style}\\setlength{\\parskip}{3pt}\n` }).parskip, 3)
  assert.equal(layoutOf('\\documentclass{article}\n\\usepackage{venue}', { 'venue.sty': `${style}\\AtBeginDocument{\\parskip=4pt \\parindent 0pt}\n` }).parskip, 4)
  assert.equal(layoutOf('\\documentclass{article}\n\\newcommand{\\tight}{\\setlength{\\parskip}{1pt}}').parskip, 0)
})

test('presets: a class of the TeX distribution by name and options, a style file by its content', () => {
  assert.equal(PRESETS.version, PROFILE_VERSION)
  // IEEEtran's conference mode has a shorter text block than its journal mode, and 24pt titles.
  const conference = layoutOf('\\documentclass[conference]{IEEEtran}')
  assert.deepEqual([conference.profile, conference.text, conference.columns, conference.sizes[conference.title[0]], conference.captionStyle.size], ['preset', [516, 672], 2, 24, 8])
  assert.deepEqual(layoutOf('\\documentclass[journal]{IEEEtran}').text, [516, 696])
  // Options the generator measured to change nothing, or to be what the class does anyway, do not stand in the way.
  assert.deepEqual(layoutOf('\\documentclass[10pt,conference,letterpaper,english]{IEEEtran}').text, [516, 672])
  // acmart is one column of 430pt as a manuscript and two columns as a conference paper; the table had one answer for both.
  const manuscript = layoutOf('\\documentclass[manuscript,screen,nonacm]{acmart}')
  assert.deepEqual([manuscript.profile, manuscript.text, manuscript.columns], ['preset', [430, 560], 1])
  const sigconf = layoutOf('\\documentclass[sigconf,review,anonymous]{acmart}')
  assert.deepEqual([sigconf.text, sigconf.columns, sigconf.font], [[506.3, 626], 2, 'libertine'])
  // Classes the table never knew.
  assert.deepEqual(layoutOf('\\documentclass[5p,twocolumn]{elsarticle}').text, [522, 682])
  assert.equal(layoutOf('\\documentclass[aps,prl,twocolumn,superscriptaddress]{revtex4-2}').columns, 2)
  // An option set that was not measured is not guessed from a neighbour: the older detection answers.
  assert.equal(layoutOf('\\documentclass[conference,draftcls]{IEEEtran}').profile, undefined)

  // A style file: found by what is in it, whatever it is called and wherever it lies; used for the options it was measured with.
  const style = '\\ProvidesPackage{venue}[2027]\n'
  const profile = { v: PROFILE_VERSION, paper: [614.29, 794.97], text: [500, 650], columns: 2, sep: 20, margin: { left: 57.15, top: 60 }, family: 'ptm', size: 10, leading: 11, parindent: 10, parskip: 0, secnum: 0, sizes: { normalsize: [10, 11], Large: [12, 14] }, headings: { section: { size: 12, leading: 14, weight: 'bold', align: 'center' } }, gaps: { textToSection: 23, sectionToText: 14 } }
  const presets = { version: PROFILE_VERSION, profiles: [profile], files: { [styleHash(style)]: { name: 'venue2027.sty', neutral: [], classNeutral: [], variants: [{ cls: 'article', classOptions: ['letterpaper'], options: [], p: 0 }, { cls: 'article', classOptions: ['letterpaper'], options: ['submission'], p: 0 }] } }, classes: {} }
  const pre = source => parsePreamble(`${source}\n\\begin{document}`)
  const hit = presetProfile(pre('\\documentclass[letterpaper]{article}\n\\usepackage[submission]{renamed}'), { 'styles/renamed.sty': style.replace(/\n/g, '\r\n') }, presets)
  assert.deepEqual([hit.source, hit.preset, hit.file, hit.text], ['preset', 'venue2027.sty', 'styles/renamed.sty', [500, 650]])
  assert.equal(presetProfile(pre('\\documentclass[letterpaper]{article}\n\\usepackage{renamed}'), { 'renamed.sty': `${style}\\textwidth=3in\n` }, presets), null)   // edited: another file
  assert.equal(presetProfile(pre('\\documentclass[letterpaper]{article}\n\\usepackage[preprint]{renamed}'), { 'renamed.sty': style }, presets), null)       // an option that was not measured
  assert.equal(presetProfile(pre('\\documentclass[a4paper,12pt]{article}\n\\usepackage{renamed}'), { 'renamed.sty': style }, presets), null)                 // not the class options the kit asks for
  // A preset wins over the rule of the class the style is loaded into; presets of another version of the profile are not read.
  assert.equal(baseProfile(pre('\\documentclass[letterpaper]{article}\n\\usepackage{renamed}'), { 'renamed.sty': style }, { presets }).source, 'preset')
  assert.equal(presetProfile(pre('\\documentclass[letterpaper]{article}\n\\usepackage{renamed}'), { 'renamed.sty': style }, { ...presets, version: PROFILE_VERSION + 1 }), null)
})

test('an exact profile is the last word: nothing of the preamble is applied after it', () => {
  const source = '\\documentclass[11pt]{article}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{fullpage}'
  const profile = {
    v: PROFILE_VERSION, page: [597.51, 845.05], text: [452.97, 700.5], columns: 1, sep: 10, columnWidth: 452.97, margin: { left: 72.27, top: 72.27 }, family: 'ptm', size: 10.95, leading: 20.4, parindent: 0, parskip: 6, secnum: 2,
    sizes: { footnotesize: [9, 11], normalsize: [10.95, 20.4], large: [12, 14], Large: [14.4, 18] }, headings: { title: { size: 20, leading: 24, weight: 'bold', align: 'center' }, section: { size: 13, leading: 16, weight: 'bold' }, subsection: { size: 12, leading: 14, shape: 'italic' } },
    gaps: { paragraph: 26.4, textToSection: 40, sectionToText: 30 }, caption: { figure: { size: 9, leading: 11 }, gap: 20 }, footnote: { size: 9, leading: 10 }, list: { leftmargin: 18 },
  }
  const exact = layoutOf(source, {}, { profile })
  assert.deepEqual([exact.profile, exact.page, exact.text, exact.margin, exact.columnWidth], ['exact', [597.51, 845.05], [452.97, 700.5], { left: 72.27, top: 72.27 }, 452.97])
  assert.deepEqual([exact.size, exact.leading, exact.parindent, exact.parskip, exact.secnum, exact.font], [10.95, 20.4, 0, 6, 2, 'times'])
  // A heading in a size no size command has gets a size of its own; one that matches a command is named by it.
  assert.deepEqual([exact.section, exact.sizes['@section'], exact.subsection, exact.title, exact.sizes['@title']], [['@section', 'left', 'bold'], 13, ['large', 'left', 'italic'], ['@title', 'center', 'bold'], 20])
  assert.deepEqual([exact.captionStyle.size, exact.listIndent, exact.sizeOverrides.footnotesize], [9, 18, { size: 9, leading: 10 }])
  assert.ok(exact.headingSpace.section[0] > 0 && exact.headingSpace.section[1] > 0)
  // Without the profile the same preamble is worked out as before; and the profile reaches the Visual view through parseDocument.
  assert.notEqual(layoutOf(source).profile, 'exact')
  const doc = parseDocument({ 'main.tex': `${source}\n\\begin{document}\n\\section{One}\nText.\n\\end{document}\n` }, 'main.tex', { profile })
  assert.deepEqual([doc.layout.profile, doc.layout.text], ['exact', [452.97, 700.5]])
  // Applied to a layout by hand: the measured page replaces a two-sided guess.
  const layout = applyExactProfile({ margin: { left: 80, top: 80, leftEven: 100 }, sizes: {}, text: [1, 1], sep: 10, columns: 1 }, profile)
  assert.equal(layout.margin.leftEven, undefined)
})

test('TeX agrees: the rule of the standard classes, a preset, and what the preamble adds', { skip: !hasTex && 'needs pdflatex' }, () => {
  // The rule against the real thing, over sizes, papers, columns and sides.
  for (const [cls, options] of [['article', []], ['article', ['11pt']], ['article', ['12pt']], ['article', ['a4paper']], ['article', ['11pt', 'a4paper', 'twocolumn']], ['article', ['12pt', 'twoside']], ['article', ['landscape']], ['report', ['11pt']], ['book', []], ['book', ['12pt', 'a4paper', 'oneside']]]) {
    const { ok, profile } = measure(`\\documentclass${options.length ? `[${options.join(',')}]` : ''}{${cls}}`)
    const rule = standardProfile(cls, options)
    const label = `${cls}[${options}]`
    assert.equal(ok, true, label)
    for (const key of ['paper', 'text']) for (const i of [0, 1]) near(rule[key][i], profile[key][i], 0.06)
    for (const key of ['left', 'top', 'leftEven']) if (rule.margin[key] !== undefined || profile.margin[key] !== undefined) assert.ok(Math.abs(rule.margin[key] - profile.margin[key]) <= 0.06, `${label} margin.${key}: ${rule.margin[key]} / ${profile.margin[key]}`)
    assert.deepEqual([rule.columns, rule.size, rule.leading, rule.sep, Boolean(rule.twoside)], [profile.columns, profile.size, profile.leading, profile.sep, Boolean(profile.twoside)], label)
    near(rule.parindent, profile.parindent, 0.06)
    assert.deepEqual(rule.sizes, profile.sizes, label)
    for (const level of ['section', 'subsection']) assert.deepEqual([rule.headings[level].size, rule.headings[level].weight], [profile.headings[level].size, profile.headings[level].weight], label)
    if (cls === 'article') for (const key of ['textToSection', 'sectionToText', 'textToSubsection', 'subsectionToText']) assert.ok(Math.abs(rule.gaps[key] - profile.gaps[key]) <= 0.3, `${label} ${key}: ${rule.gaps[key]} / ${profile.gaps[key]}`)
    near(rule.list.leftmargin, profile.list.leftmargin, 0.06)
  }
  // A preset is what this TeX measures for the same class and options (TeX Live's IEEEtran has not changed since 2015).
  const ieee = measure('\\documentclass[conference]{IEEEtran}')
  assert.deepEqual(ieee.profile.text, layoutOf('\\documentclass[conference]{IEEEtran}').text)
  // What the preamble adds, measured: fullpage (which the regular expressions never read) and a spread of the lines.
  const { profile } = measure('\\documentclass[11pt,a4paper]{article}\n\\usepackage{fullpage}\n\\usepackage{times}\n\\linespread{1.5}')
  assert.deepEqual(profile.text, [452.97, 670.51])
  near(profile.leading, 13.6 * 1.5, 0.01)
  const exact = layoutOf('\\documentclass[11pt,a4paper]{article}\n\\usepackage{fullpage}\n\\usepackage{times}\n\\linespread{1.5}', {}, { profile })
  assert.deepEqual([exact.text, exact.font, exact.page[1]], [[452.97, 670.51], 'times', profile.page[1]])
  near(exact.leading, 20.4, 0.01)
  // A style file of the project is found, and a package this TeX does not have is reported as such.
  const local = measure('\\documentclass{article}\n\\usepackage{venue}', { files: { 'venue.sty': '\\setlength\\textwidth{400pt}\\setlength\\parskip{3pt}\n' } })
  assert.deepEqual([local.profile.text[0], local.profile.parskip], [400, 3])
  assert.match(measure('\\documentclass{article}\n\\usepackage{miraleaf-no-such-package}').error, /File `miraleaf-no-such-package\.sty' not found/)
})

test('the server measures a project\'s layout in its fragment sandbox, once per preamble', { skip: !hasTex && 'needs pdflatex' }, async () => {
  const app = await boot({ MIRALEAF_SNIPPETS_PER_USER: '3' })
  try {
    const alice = client(app.base)
    const mallory = client(app.base)
    await alice.register('alice@example.com', 'Alice')
    await mallory.register('mallory@example.com', 'Mallory')
    const projectId = (await alice.post('/api/projects', { name: 'Layout', template: 'paper' })).data.id
    const project = (await alice.get(`/api/projects/${projectId}`)).data
    const main = project.files.find(file => file.path === project.main)
    const source = (await alice.get(`/api/projects/${projectId}/files/${main.id}/raw`)).data.toString()

    const first = await alice.post(`/api/projects/${projectId}/layout`, {})
    assert.equal(first.status, 200)
    assert.equal(first.data.ok, true, JSON.stringify(first.data))
    // The sample paper: 11pt article, one-inch margins on letter paper.
    assert.deepEqual([first.data.profile.v, first.data.profile.text, first.data.profile.size, first.data.profile.columns], [PROFILE_VERSION, [469.76, 650.43], 10.95, 1])
    assert.equal(first.data.preamble, preambleHash(source))
    // The browser lays the page out with it.
    assert.deepEqual(layoutOf(source.slice(0, source.indexOf('\\begin{document}')), {}, { profile: first.data.profile }).text, [469.76, 650.43])

    // The same preamble again — also from another project made from the same template — is the kept answer: no TeX run, nothing charged.
    for (let i = 0; i < 4; i += 1) assert.equal((await alice.post(`/api/projects/${projectId}/layout`, {})).data.cached ?? true, true)
    const twin = (await alice.post('/api/projects', { name: 'Twin', template: 'paper' })).data.id
    assert.deepEqual((await alice.post(`/api/projects/${twin}/layout`, {})).data.profile, first.data.profile)

    // Editing the text of the paper asks nothing new; editing the preamble does, and the answer follows it.
    const splice = (from, to) => alice.post(`/api/projects/${projectId}/files/${main.id}/splice`, { start: source.indexOf(from), end: source.indexOf(from) + from.length, expected: from, text: to })
    assert.equal((await splice('\\usepackage[margin=1in]{geometry}', '\\usepackage[margin=1.5in]{geometry}')).status, 200)
    const wider = await alice.post(`/api/projects/${projectId}/layout`, {})
    assert.equal(wider.data.ok, true, JSON.stringify(wider.data))
    near(wider.data.profile.text[0], 614.295 - 3 * 72.27, 0.02)
    assert.notEqual(wider.data.preamble, first.data.preamble)

    // Not a member: nothing.
    assert.equal((await mallory.post(`/api/projects/${projectId}/layout`, {})).status, 404)
  } finally { await app.stop() }
})

test('the desktop compiler measures the layout with the project\'s own class, style file and engine', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-layout-'))
  const tex = detectTex(root)
  if (!tex.found) { fs.rmSync(root, { recursive: true, force: true }); t.skip('needs a local TeX distribution'); return }
  try {
    const compiler = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex })
    const hash = text => createHash('sha256').update(text).digest('hex')
    const sync = (key, files, main = 'main.tex', engine = 'pdflatex') => compiler.apply(key, { main, engine, files: Object.entries(files).map(([file, text]) => ({ path: file, hash: hash(text) })) }, Object.fromEntries(Object.entries(files).map(([file, text]) => [file, Buffer.from(text)])))
    // A style file of the project, in a folder with the main file.
    const style = '\\setlength\\textwidth{420pt}\n\\setlength\\textheight{600pt}\n\\setlength\\parindent{0pt}\n\\twocolumn\n'
    const main = '\\documentclass[10pt]{article}\n\\usepackage{venue}\n\\title{T}\n\\begin{document}\nText.\n\\end{document}\n'
    await sync('p', { 'paper/main.tex': main, 'paper/venue.sty': style }, 'paper/main.tex')
    const first = await compiler.layout('p')
    assert.equal(first.ok, true, JSON.stringify(first))
    assert.deepEqual([first.profile.text, first.profile.columns, first.profile.parindent, first.profile.engine, first.preamble], [[420, 600], 2, 0, 'pdflatex', preambleHash(main)])
    // Kept: the second answer does not run TeX (the probe's files are gone, the profile is on disk).
    const started = Date.now()
    assert.deepEqual((await compiler.layout('p')).profile, first.profile)
    assert.ok(Date.now() - started < 200)
    assert.deepEqual(fs.readdirSync(path.join(compiler.buildDir('p'), '_miraleaf_snippets')).filter(name => !name.endsWith('.json')), [])
    // The style file changes: measured again.
    await sync('p', { 'paper/main.tex': main, 'paper/venue.sty': style.replace('420pt', '380pt') }, 'paper/main.tex')
    assert.equal((await compiler.layout('p')).profile.text[0], 380)
    // A package that is not installed: TeX's own message, which is what the installer of missing packages reads.
    await sync('q', { 'main.tex': main.replace('{venue}', '{miraleaf-no-such-package}') })
    const missing = await compiler.layout('q')
    assert.equal(missing.ok, false)
    assert.match(missing.error, /File `miraleaf-no-such-package\.sty' not found/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
