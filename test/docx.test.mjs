import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { exportDocx } from '../shared/docx/index.js'
import { createMath, specialMacros } from '../shared/docx/math.js'
import { formatEntry, parseBibitems, parseBibtex, parseName, shortNames } from '../shared/docx/bib.js'
import { algorithmLines } from '../shared/algorithm.js'
import { parseBib, parseDocument } from '../shared/texdoc.js'
import { alphaLabel, referenceText, sortReferences } from '../shared/bibstyle.js'
import { responseLetter } from '../shared/revision.js'
import { imageInfo, naturalSize } from '../shared/docx/images.js'
import { checkPackage } from './docx-check.mjs'

/**
 * Word export (shared/docx): a LaTeX project → a .docx Word opens without a
 * repair prompt. The package is checked structurally here; with pandoc
 * installed the file is also read back (headings, text, lists, footnotes and
 * the formulas, which come back as LaTeX), and with a TeX distribution the
 * numbers and citation labels are compared with what LaTeX itself prints.
 * Rasterising PDFs and drawings is the browser's part (web/src/export):
 * here the loaders hand back pictures made by the test.
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const has = (command, args = ['--version']) => spawnSync(command, args, { stdio: 'ignore' }).status === 0
const PANDOC = has('pandoc')
const LATEX = has('latexmk') && has('pdflatex') && has('pdftotext', ['-v'])

/* --------------------------------- fixtures -------------------------------- */

const crcTable = Array.from({ length: 256 }, (unused, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc32 = bytes => { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
/** A real PNG of the given size (a gradient with a frame), optionally with a resolution. */
function png(width, height, dpi = null) {
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const at = y * (1 + width * 3) + 1 + x * 3; const edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2; rows[at] = edge ? 30 : Math.round(255 * x / width); rows[at + 1] = edge ? 90 : Math.round(200 * y / height); rows[at + 2] = edge ? 160 : 180 }
  const chunk = (kind, data) => { const body = Buffer.concat([Buffer.from(kind), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2
  const phys = Buffer.alloc(9)
  if (dpi) { phys.writeUInt32BE(Math.round(dpi / 0.0254), 0); phys.writeUInt32BE(Math.round(dpi / 0.0254), 4); phys[8] = 1 }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...(dpi ? [chunk('pHYs', phys)] : []), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]))
}
// A 16 × 12 JPEG.
const JPEG = new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAABAAAADAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgADAAQAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/OqiiivzM/3QP//Z', 'base64'))
const PICTURE = png(240, 150)

/** A project folder as `{ texts, assets }`, without the folders named in `skip`. */
function project(dir, skip = []) {
  const texts = {}
  const assets = []
  const walk = (folder, rel) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) { if (!skip.includes(name)) walk(path.join(folder, entry.name), name) }
      else if (/\.(png|jpe?g|pdf|eps|gif)$/i.test(entry.name)) assets.push(name)
      else texts[name] = fs.readFileSync(path.join(folder, entry.name), 'utf8')
    }
  }
  walk(dir, '')
  return { texts, assets }
}

const fixtureDir = path.join(root, 'test/fixtures/docx')
const fixtureImages = { 'fig/single.png': PICTURE, 'fig/photo.jpg': JPEG }
async function fixture(options = {}) {
  const { texts } = project(fixtureDir, ['ieee'])
  return exportDocx({
    texts: { ...texts, ...options.texts }, main: 'main.tex', assets: Object.keys(fixtureImages),
    loadImage: async request => ({ bytes: fixtureImages[request.path] }),
    renderFragment: options.noTex ? undefined : async () => ({ bytes: PICTURE, naturalWidth: 120, naturalHeight: 75 }),
  })
}

const decode = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
/** Paragraphs of a document part: `{ style, text, xml }`; a formula reads as ⟦…⟧ with the text of its runs. */
function paragraphs(xml) {
  return [...xml.matchAll(/<w:p>([^]*?)<\/w:p>/g)].map(match => ({
    xml: match[1],
    style: match[1].match(/<w:pStyle w:val="([^"]+)"/)?.[1] ?? 'Normal',
    text: decode(match[1].replace(/<m:oMath>([^]*?)<\/m:oMath>/g, (whole, inner) => `⟦${inner.replace(/<[^>]+>/g, '')}⟧`).replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<w:footnoteReference[^>]*>/g, '†').replace(/<[^>]+>/g, '')),
  }))
}
const flat = text => text.replace(/[\u00a0\u2002\u2003\u2009]/g, ' ').replace(/\s+/g, ' ').trim()
const convert = async (source, extra = {}) => exportDocx({ texts: { 'main.tex': source, ...extra.texts }, main: 'main.tex', assets: extra.assets ?? [], loadImage: extra.loadImage, renderFragment: extra.renderFragment })
const article = body => `\\documentclass{article}\n\\usepackage{amsmath,graphicx}\n\\begin{document}\n${body}\n\\end{document}\n`

/* ----------------------------------- math ---------------------------------- */

const FORMULAS = [
  [String.raw`\frac{a}{b}+\sqrt[3]{x}+x_i^2`, ['<m:f>', '<m:rad>', '<m:sSubSup>'], [String.raw`\frac{a}{b}`, String.raw`\sqrt[3]{x}`, 'x_{i}^{2}']],
  [String.raw`\sum_{i=1}^n x_i = \int_0^1 f(x)\,dx`, ['<m:nary>', 'm:val="∑"', 'm:val="∫"'], [String.raw`\sum_{i = 1}^{n}`, String.raw`\int_{0}^{1}`]],
  [String.raw`\left(\frac{a}{b}\right) \hat{x} \bar{y} \vec{v} \overline{ab} \underbrace{x+y}_{n}`, ['<m:d>', '<m:acc>', '<m:bar>', '<m:groupChr>', '<m:limLow>'], [String.raw`\left( \frac{a}{b} \right)`, String.raw`\widehat{x}`, String.raw`\overline{ab}`]],
  [String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`, ['<m:m>', '<m:begChr m:val="("/>'], [String.raw`\begin{pmatrix}`]],
  [String.raw`f(x)=\begin{cases} 1 & x>0 \\ 0 & \text{otherwise} \end{cases}`, ['<m:begChr m:val="{"/><m:endChr m:val=""/>', '<m:nor/>'], [String.raw`\left\{`, String.raw`\text{otherwise}`]],
  [String.raw`\mathbf{x} \in \mathbb{R}^n, \mathcal{L}, \boldsymbol{\theta}`, ['m:val="double-struck"', 'm:val="script"', '<m:sty m:val="b"/>', '<m:sty m:val="bi"/>'], [String.raw`\mathbf{x}`, String.raw`\mathbb{R}^{n}`, String.raw`\mathcal{L}`]],
  [String.raw`\lim_{x\to 0} \sin x = 0, \quad \max_x g`, ['<m:func>'], [String.raw`\lim_{x \rightarrow 0}`, String.raw`\sin x`]],
  [String.raw`\binom{n}{k} \le \lVert x \rVert_2^2 + |M|`, ['<m:type m:val="noBar"/>', '‖'], [String.raw`\binom{n}{k}`, String.raw`\leq`]],
]

test('formulas become Office Math; what cannot be converted keeps its source', async () => {
  const math = createMath({ R: { args: 0, body: '\\mathbb{R}' }, norm: { args: 1, body: '\\lVert #1 \\rVert' } })
  for (const [tex, structures] of FORMULAS) {
    for (const display of [false, true]) {
      const result = math.convert(tex, display)
      assert.equal(result.error, undefined, `${tex}: ${result.error}`)
      for (const structure of structures) assert.ok(result.xml.includes(structure), `${tex} has ${structure}`)
      assert.ok(!/<m:(e|num|den)><\/m:\1>/.test(result.xml.replace(/<m:(sub|sup|deg)><\/m:\1>/g, '')), `${tex}: no empty argument (Word shows a dotted box for one)`)
    }
  }
  // Displayed, a limit goes under its operator.
  assert.match(math.convert('\\lim_{x\\to 0} f(x)', true).xml, /<m:func><m:fName><m:limLow>/)
  // The paper's own macros.
  assert.match(math.convert('\\R^n + \\norm{x}').xml, /double-struck[^]*‖/)
  // Numbers: after "#", flush right, one per numbered line; "&" marks the alignment points.
  const aligned = math.convert('\\begin{aligned} a &= b \\\\ &= c \\\\ d &= e \\end{aligned}', true, ['(1)', null, '(2)']).xml
  assert.equal((aligned.match(/<m:e>/g) ?? []).length, 3)
  assert.match(aligned, /<m:eqArrPr><m:maxDist m:val="1"\/><\/m:eqArrPr>/)
  assert.deepEqual([...aligned.matchAll(/<m:t xml:space="preserve">#<\/m:t><\/m:r><m:r><m:rPr><m:nor\/><\/m:rPr><m:t xml:space="preserve">(\(\d\))/g)].map(match => match[1]), ['(1)', '(2)'])
  assert.equal((aligned.match(/>&amp;</g) ?? []).length, 3)
  // What KaTeX does not know.
  assert.ok(math.convert('\\undefinedmacro{x}').error)

  const { bytes, report } = await convert(article('Good $a^2$ and bad $\\undefinedmacro{x}$.\n\n\\begin{equation}\n\\undefinedmacro{y} = 1\n\\end{equation}'))
  const pack = checkPackage(bytes)
  assert.equal(report.mathFallbacks.length, 2)
  assert.equal(report.mathFallbacks[0].file, 'main.tex')
  assert.match(pack.document, /<w:rStyle w:val="LaTeXSource"\/><\/w:rPr><w:t xml:space="preserve">\$\\undefinedmacro\{x\}\$/)
})

test('pandoc reads the formulas back as the same mathematics', { skip: !PANDOC && 'pandoc is not installed' }, async () => {
  const { bytes } = await convert(article(FORMULAS.map(([tex]) => `Inline $${tex}$ here.\n\n\\[ ${tex} \\]`).join('\n\n')))
  checkPackage(bytes)
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-docx-')), 'math.docx')
  fs.writeFileSync(file, bytes)
  const latex = execFileSync('pandoc', ['-f', 'docx', '-t', 'latex', '--wrap=none', file], { encoding: 'utf8' })
  for (const [tex, , expected] of FORMULAS) {
    for (const piece of expected) {
      const count = latex.split(piece).length - 1
      assert.ok(count >= 2, `${piece} (from ${tex}) comes back inline and displayed, found ${count}`)
    }
  }
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

/* ------------------------------- sample paper ------------------------------ */

test('the sample paper: headings, numbers, citations in the order of plain.bst, the plot as a picture', async () => {
  const { texts, assets } = project(path.join(root, 'templates/paper'))
  const requests = []
  const run = renderFragment => exportDocx({ texts, main: 'main.tex', assets, renderFragment })
  const { bytes, report } = await run(async request => { requests.push(request); return { bytes: PICTURE, naturalWidth: 300, naturalHeight: 187.5 } })
  const pack = checkPackage(bytes)
  const paras = paragraphs(pack.document)
  const styled = style => paras.filter(item => item.style === style).map(item => flat(item.text))
  assert.deepEqual(styled('Title'), ['Masked Patch Pretraining for Few-Shot Recognition: A Miraleaf Sample Paper'])
  assert.deepEqual(styled('Author'), ['Ada Example, Ben Sample'])
  assert.deepEqual(styled('Heading1'), ['1 Introduction', '2 Method', '3 Experiments', 'References'])
  assert.equal(styled('Abstract').length, 1)
  // plain.bst sorts the list by author, and \cite keeps the order the keys were written in.
  assert.ok(styled('Normal').some(text => text.includes('transferable visual features [2, 1].')))
  assert.deepEqual(styled('Bibliography').map(text => text.slice(0, 20)), ['[1] Maren Carrow, Hu', '[2] Hanae Ito, Corin'])
  assert.match(styled('Bibliography')[0], /René Bégin/)
  // The equation carries its number; the table and figure captions theirs; references are links to bookmarks.
  assert.match(paras.find(item => item.style === 'Equation').xml, /<m:eqArr>[^]*#[^]*\(1\)/)
  assert.deepEqual(styled('Caption'), ['Table 1: 5-way 1-shot accuracy on the evaluation split.', 'Figure 1: Accuracy as a function of the masking ratio ⟦ρ⟧.'])
  assert.match(pack.document, /<w:hyperlink w:anchor="ml_table_1" w:history="1">/)
  assert.match(pack.document, /<w:bookmarkStart w:id="\d+" w:name="ml_figure_1"\/>/)
  // The table: three columns, booktabs rules as borders.
  const table = pack.document.match(/<w:tbl>[^]*?<\/w:tbl>/)[0]
  assert.equal((table.match(/<w:tr>/g) ?? []).length, 3)
  assert.deepEqual([...table.matchAll(/<w:tc>[^]*?<\/w:tc>/g)].map(cell => flat(decode(cell[0].replace(/<[^>]+>/g, '')))).slice(0, 6), ['Method', '1-shot acc. (%)', 'Params (M)', 'Supervised baseline', '61.2', '5.4'])
  assert.match(table, /<w:top w:val="single" w:sz="12"/)
  // The pgfplots figure is asked for as a fragment, at the width TeX gives it, and arrives as a picture.
  assert.equal(requests.length, 1)
  assert.match(requests[0].tex, /\\input\{figures\/mask-ratio\}/)
  assert.equal(Math.round(requests[0].width), 470)
  assert.equal(pack.media.length, 1)
  assert.deepEqual(report.rasterised.map(item => [item.type, item.file, item.line]), [['figure', 'sections/experiments.tex', 26]])
  assert.equal(report.lossy, 1)
  // Page: letter paper with the document's one-inch margins.
  assert.match(pack.document, /<w:pgSz w:w="12240" w:h="15840"\/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/)

  // Without TeX and without a drawing of its own: a visible stand-in, and the report says where.
  const bare = await run(undefined)
  const barePack = checkPackage(bare.bytes)
  assert.equal(barePack.media.length, 0)
  assert.match(barePack.document, /\[figure: a drawing that needs TeX: not converted\]/)
  assert.deepEqual(bare.report.skipped.map(item => [item.type, item.file, item.line]), [['figure', 'sections/experiments.tex', 26]])
})

/* --------------------------------- fixture --------------------------------- */

test('every construct of the fixture', async () => {
  const { bytes, report } = await fixture()
  const pack = checkPackage(bytes)
  const paras = paragraphs(pack.document)
  const text = paras.map(item => flat(item.text))
  const styled = style => paras.filter(item => item.style === style).map(item => flat(item.text))
  const has = needle => assert.ok(text.some(item => item.includes(needle)), `the document has: ${needle}`)

  // Title block and footnotes.
  assert.deepEqual(styled('Title'), ['A Fixture for the Word Export: Every Construct Once'])
  assert.match(paras.find(item => item.style === 'Title').xml, /<w:br\/>/)
  assert.deepEqual(styled('Author'), ['Ada Example†, Ben Sample'])
  assert.deepEqual(styled('Date'), ['March 2026'])
  const notes = paragraphs(pack.footnotes).filter(item => item.style === 'FootnoteText').map(item => flat(item.text))
  assert.deepEqual(notes, ['Corresponding author.', 'The footnote has ⟦x2⟧ and emphasis.'])
  assert.match(pack.footnotes, /<w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">emphasis/)

  // Headings, numbered as LaTeX numbers them, with the appendix lettered.
  assert.deepEqual(styled('Heading1'), ['1 Introduction', '2 Method', '3 Experiments', 'A More material', 'References'])
  assert.deepEqual(styled('Heading2'), ['1.1 Lists', '2.1 Details'])
  assert.deepEqual(styled('Heading3'), ['2.1.1 A third level'])

  // Inline formatting, accents, quotes and dashes.
  const intro = paras.find(item => item.text.startsWith('Plain words'))
  for (const [word, mark] of [['bold words', '<w:b/>'], ['italic words', '<w:i/>'], ['emphasised words', '<w:i/>'], ['Small Caps', '<w:smallCaps/>'], ['mono_spaced', 'VerbatimChar'], ['red words', '<w:color w:val="FF0000"/>']]) {
    assert.match(intro.xml, new RegExp(`${mark.replace(/[/]/g, '\\/')}[^]{0,80}<w:t xml:space="preserve">${word}`), `${word} is set with ${mark}`)
  }
  assert.match(intro.xml, /, H<\/w:t><\/w:r><w:r><w:rPr><w:vertAlign w:val="subscript"\/><\/w:rPr><w:t xml:space="preserve">2<[^]*x<\/w:t><\/w:r><w:r><w:rPr><w:vertAlign w:val="superscript"\/>/)
  has('Accents: Győri, Schönfeld, François, naïve, Étude, Škoda, straße.')
  has('Quotes “double” and ‘single’, dashes 1–2 and yes—no, 50% of $5 & more…')
  has('lives in ⟦Rn⟧ with ⟦α+β≤γ⟧ and a_b{c}.')
  assert.match(intro.xml, /<w:smallCaps\/><\/w:rPr><w:t xml:space="preserve">Brindle/)
  // Links: two external ones, declared as relationships.
  const rels = new TextDecoder().decode(pack.files['word/_rels/document.xml.rels'])
  assert.deepEqual([...rels.matchAll(/Target="(https:[^"]+)" TargetMode="External"/g)].map(match => match[1]), ['https://example.org/a_b', 'https://example.org'])

  // Citations (natbib numbers, sorted and compressed; list sorted by plain.bst) and cross-references.
  has('Citations: one [2], several [1–3], textual Hale et al. [1], and with a page [3, p. 3].')
  has('See Section 2, figs. 1 and 2, Table 1, Equation (1), Theorem 1, Algorithm 1, eq. (3) and panel 2b.')
  has('Figure 3 is drawn, and fig. 2a is a panel.')
  has('is (4) of Appendix A.')
  for (const anchor of ['ml_section_2', 'ml_figure_1', 'ml_figure_2', 'ml_table_1', 'ml_equation_1', 'ml_equation_3', 'ml_algorithm_1', 'ml_section_A', 'ml_equation_4']) assert.ok(pack.document.includes(`w:anchor="${anchor}"`), `a reference links to ${anchor}`)
  assert.deepEqual(styled('Bibliography').map(item => item.slice(0, 24)), ['[1] Keira Hale, Xavier Z', '[2] Dorian E. Kessler. T', '[3] Lena Lindqvist. LaTe'])
  assert.ok(!text.some(item => item.includes('Never Cited')))
  // plain.bst sets the title of a paper in sentence case, whatever the .bib file writes.
  assert.equal(styled('Bibliography')[0], '[1] Keira Hale, Xavier Zimmer, Shreya Rao, and Jun Sato. Deep shortcut networks for image recognition. In Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition, pages 1184–1192, 2016.')

  // Lists: real numbering; the nested enumerate counts 1, 2 one level in; a description has bold terms.
  const numbering = new TextDecoder().decode(pack.files['word/numbering.xml'])
  assert.equal((numbering.match(/<w:num w:numId=/g) ?? []).length, 3)
  const listed = paras.filter(item => item.style === 'ListParagraph').map(item => [item.xml.match(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"/)?.slice(1).join(':') ?? '-', flat(item.text)])
  assert.deepEqual(listed, [['0:1', 'first bullet with ⟦a2+b2=c2⟧;'], ['0:1', 'second bullet, which has a nested list:'], ['1:2', 'nested one;'], ['1:2', 'nested two.'], ['0:1', 'third bullet.'], ['0:3', 'step one;'], ['0:3', 'step two.'], ['-', 'Term its description;'], ['-', 'Other another description.']])
  assert.match(numbering, /<w:num w:numId="2"><w:abstractNumId w:val="1"\/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="1"\/><w:lvl w:ilvl="1"><w:start w:val="1"\/><w:numFmt w:val="decimal"\/><w:lvlText w:val="%2\."\/>/)

  // Displayed equations: numbers per line as LaTeX counts them, none on the \nonumber line and the \[ \] display.
  const equations = paras.filter(item => item.style === 'Equation')
  assert.equal(equations.length, 4)
  assert.deepEqual(equations.map(item => [...item.xml.matchAll(/<m:nor\/><\/m:rPr><m:t xml:space="preserve">(\(\d+\))/g)].map(match => match[1])), [['(1)'], ['(2)', '(3)'], [], ['(4)']])
  assert.equal((equations[1].xml.match(/<m:e>/g) ?? []).length >= 3, true)
  assert.match(equations[2].xml, /<m:begChr m:val="\{"\/><m:endChr m:val=""\/>[^]*<m:begChr m:val="\("\/>/)
  has('and ⟦θ=arg minθL(θ)⟧ inline.')

  // Theorems share a counter; the proof ends with its mark.
  has('Theorem 1 (Convergence). For every ⟦ϵ>0⟧ the iterates stay within ⟦ϵ⟧ of the optimum.')
  has('Lemma 2. The step size is bounded.')
  has('Proof. By induction on the number of steps. □')
  assert.match(paras.find(item => item.text.startsWith('Theorem 1')).xml, /<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">Theorem 1</)
  has('Run-in heading. Text that follows a run-in heading.')
  assert.deepEqual(styled('Quote'), ['A quoted passage, set apart from the text.'])

  // Code keeps its lines and its spaces; the algorithm its numbers, keywords and indents.
  const code = paras.filter(item => item.style === 'Code').map(item => item.text)
  assert.deepEqual(code.slice(0, 2), ['for i in range(3):', '    print(i)  # kept as written'])
  const algorithm = paras.filter(item => item.style === 'Algorithm')
  assert.deepEqual(algorithm.map(item => flat(item.text)).filter(Boolean), ['Require: data ⟦D⟧, step size ⟦η⟧', '1: ⟦θ←θ0⟧ ▷ the starting point', '2: for ⟦t=1,…,T⟧ do', '3: if ⟦t⟧ is even then', '4: ⟦θ←θ−η∇L(θ)⟧', '5: else', '6: skip', '7: end if', '8: end for', '9: return ⟦θ⟧'])
  assert.deepEqual(algorithm.map(item => Number(item.xml.match(/<w:ind w:left="(\d+)"/)?.[1] ?? 0)).slice(0, 5), [0, 480, 480, 840, 1200])
  // The number stands in a column of its own (hanging indent, a tab); a remark goes to a right tab at the edge of the text.
  assert.match(algorithm[1].xml, /<w:tabs><w:tab w:val="right" w:pos="\d+"\/><\/w:tabs><w:ind w:left="480" w:hanging="480"\/>[^]*1:<\/w:t><\/w:r><w:r><w:tab\/><\/w:r>[^]*<w:r><w:tab\/><\/w:r><w:r><w:t xml:space="preserve">▷ the starting point</)
  assert.match(algorithm[3].xml, /<w:ind w:left="840" w:hanging="840"\/>/)
  // Rules above and below the caption and under the last line, as the float is ruled in print.
  assert.match(paras.find(item => item.text.startsWith('Algorithm 1')).xml, /<w:pBdr><w:top w:val="single" w:sz="8"[^>]*\/><w:bottom w:val="single" w:sz="4"[^>]*\/><\/w:pBdr>/)
  assert.match(algorithm[algorithm.length - 1].xml, /<w:pBdr><w:bottom w:val="single" w:sz="8"/)
  assert.match(algorithm[2].xml, /<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">for<[^]*<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">do</)

  // The table: caption above (as in the source), merged cells, rules, a vertical rule after the first column.
  const captions = styled('Caption')
  assert.deepEqual(captions, ['Algorithm 1 Training loop', 'Table 1: Accuracy by method; best in bold.', 'Figure 1: A single picture, half a line wide.', '(a) left panel', '(b) right panel', 'Figure 2: Two panels side by side.', 'Figure 3: A drawing made by LaTeX itself.'])
  const tables = [...pack.document.matchAll(/<w:tbl>[^]*?<\/w:tbl>/g)].map(match => match[0])
  assert.ok(pack.document.indexOf('Accuracy by method') < pack.document.indexOf(tables[0].slice(0, 200)))
  assert.match(tables[0], /<w:gridSpan w:val="2"\/>/)
  assert.match(tables[0], /<w:vMerge w:val="restart"\/>/)
  assert.match(tables[0], /<w:vMerge\/>/)
  assert.match(tables[0], /<w:top w:val="single" w:sz="12"[^]*<w:top w:val="single" w:sz="6"[^]*<w:bottom w:val="single" w:sz="12"/)
  assert.match(tables[0], /<w:right w:val="single" w:sz="4"/)
  assert.match(tables[0], /<w:jc w:val="center"\/><\/w:pPr><w:r><w:rPr><w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">68\.4/)
  assert.match(tables[0], /<m:sty m:val="b"\/><\/m:rPr>[^]*?89\.1/)

  // Pictures: at the printed width (half of a 16 cm line; panels 0.45 of it), the JPEG as a JPEG, the drawing from the fragment renderer.
  assert.deepEqual(pack.media.map(name => name.split('.').pop()), ['png', 'png', 'jpg', 'png'])
  const extents = [...pack.document.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map(match => [Number(match[1]), Number(match[2])])
  const line = 21 - 5   // cm
  assert.ok(Math.abs(extents[0][0] / 360000 - line / 2) < 0.02, `the single picture is ${extents[0][0] / 360000} cm wide`)
  assert.ok(Math.abs(extents[0][1] / extents[0][0] - 150 / 240) < 0.001)
  // A panel 0.45 of the line wide, less the padding of its cell.
  assert.ok(extents[1][0] / 360000 > line * 0.45 - 0.6 && extents[1][0] / 360000 <= line * 0.45, `a panel's picture is ${extents[1][0] / 360000} cm wide`)
  assert.ok(Math.abs(extents[2][1] / extents[2][0] - 12 / 16) < 0.001)
  assert.match(tables[1], /\(a\) left panel[^]*\(b\) right panel/)
  assert.deepEqual(report.rasterised.map(item => [item.type, item.file]), [['tikzpicture', 'main.tex']])
  assert.equal(report.lossy, 1)
  assert.deepEqual(report.unknownCommands, [])

  // Page: A4 (210 mm is 11905.5 twentieths of a point: either rounding) with 2.5 cm margins; fonts with an East Asian fallback; named styles to restyle by.
  assert.match(pack.document, /<w:pgSz w:w="1190[56]" w:h="1683[78]"\/><w:pgMar w:top="141[78]" w:right="141[78]" w:bottom="141[78]" w:left="141[78]"/)
  const styles = new TextDecoder().decode(pack.files['word/styles.xml'])
  assert.match(styles, /<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="SimSun"/)
  for (const style of ['Title', 'Author', 'Abstract', 'Heading1', 'Heading2', 'Heading3', 'Normal', 'Caption', 'FootnoteText', 'Bibliography', 'Code']) assert.match(styles, new RegExp(`w:styleId="${style}"`))
  const core = new TextDecoder().decode(pack.files['docProps/core.xml'])
  assert.match(core, /<dc:title>A Fixture for the Word Export: Every Construct Once<\/dc:title>/)
})

test('pandoc reads the fixture back: headings, text, lists, table, footnotes', { skip: !PANDOC && 'pandoc is not installed' }, async () => {
  const { bytes } = await fixture()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-docx-'))
  fs.writeFileSync(path.join(dir, 'fixture.docx'), bytes)
  const markdown = execFileSync('pandoc', ['-s', '-f', 'docx', '-t', 'markdown', '--wrap=none', path.join(dir, 'fixture.docx')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\u00a0/g, ' ').replace(/\u2002/g, ' ')
  for (const expected of [
    'title: |\n  A Fixture for the Word Export:\\\n  Every Construct Once', 'author: Ada Example[^1], Ben Sample', 'date: March 2026',
    '# 1 Introduction', '## 1.1 Lists', '# 2 Method', '### 2.1.1 A third level', '# A More material', '# References',
    'Plain words with **bold words**, *italic words*, *emphasised words*, [Small Caps]{.smallcaps}, `mono_spaced`, H~2~O, x^2^, red words, a link <https://example.org/a_b> and [a named link](https://example.org).',
    '-   first bullet with $a^{2} + b^{2} = c^{2}$;', '    1.  nested one;', '    2.  nested two.', '1.  step one;', '2.  step two.', '**Term** its description;',
    '**Theorem 1** (Convergence)**.** *For every* $\\epsilon > 0$ *the iterates stay within* $\\epsilon$ *of the optimum.*',
    '[^1]: Corresponding author.', '[^2]: The footnote has $x^{2}$ and *emphasis*.',
    '\\mathcal{L}(\\theta) = \\frac{1}{N}\\sum_{i = 1}^{N}', '\\lambda\\int_{0}^{1}', 'e\\& = \\sqrt{f} + \\binom{n}{k}\\#\\text{(3)}', '|x| = \\left\\{ \\begin{matrix}', '\\begin{pmatrix}\n1 & 0 \\\\\n0 & 1 \\\\\n\\end{pmatrix}',
    'Baseline                61.2              83.0              12', '[Brindle]{.smallcaps}   **68.4**          $\\mathbf{89.1}$   12',
    '\\(a\\) left panel', 'Figure 2: Two panels side by side.',
  ]) assert.ok(markdown.includes(expected), `pandoc reads back: ${expected}`)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('numbers and citation labels are the ones LaTeX prints', { skip: !LATEX && 'latexmk, pdflatex or pdftotext is not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-docx-tex-'))
  fs.cpSync(fixtureDir, dir, { recursive: true })
  fs.mkdirSync(path.join(dir, 'fig'))
  for (const [name, data] of Object.entries(fixtureImages)) fs.writeFileSync(path.join(dir, name), data)
  const built = spawnSync('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: dir, encoding: 'utf8', timeout: 180_000 })
  if (built.status !== 0 || !fs.existsSync(path.join(dir, 'main.pdf'))) {
    // A TeX distribution without one of the fixture's packages (cleveref, algpseudocode, tikz): nothing to compare with.
    fs.rmSync(dir, { recursive: true, force: true })
    return test.skip?.('the fixture does not compile with this TeX distribution')
  }
  const pdf = flat(execFileSync('pdftotext', ['-layout', path.join(dir, 'main.pdf'), '-'], { encoding: 'utf8' }).replace(/-\n\s*/g, '').replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl'))
  const fromBib = await fixture()
  // With the .bbl BibTeX wrote beside the main file, the list is taken from it as it stands.
  const fromBbl = await fixture({ texts: { 'main.bbl': fs.readFileSync(path.join(dir, 'main.bbl'), 'utf8') } })
  for (const [name, made] of [['from the .bib', fromBib], ['from the .bbl', fromBbl]]) {
    const pack = checkPackage(made.bytes)
    const text = paragraphs(pack.document).map(item => flat(item.text))
    for (const sentence of [
      'See Section 2, figs. 1 and 2, Table 1, Equation (1), Theorem 1, Algorithm 1, eq. (3) and panel 2b.',
      'Figure 3 is drawn, and fig. 2a is a panel.',
      'is (4) of Appendix A.',
      'Citations: one [2], several [1–3],',
      'and with a page [3, p. 3].',
    ]) {
      assert.ok(pdf.includes(sentence), `LaTeX prints: ${sentence}`)
      assert.ok(text.some(item => item.includes(sentence)), `${name}: the Word file has: ${sentence}`)
    }
    for (const heading of ['1 Introduction', '1.1 Lists', '2 Method', '2.1 Details', '2.1.1 A third level', '3 Experiments', 'A More material']) {
      assert.ok(pdf.includes(heading), `LaTeX prints the heading ${heading}`)
      assert.ok(text.includes(heading), `${name}: the Word file has the heading ${heading}`)
    }
    for (const caption of ['Table 1: Accuracy by method; best in bold.', 'Figure 1: A single picture, half a line wide.', 'Figure 2: Two panels side by side.', 'Figure 3: A drawing made by']) {
      assert.ok(pdf.includes(caption), `LaTeX prints the caption ${caption}`)
      assert.ok(text.some(item => item.startsWith(caption)), `${name}: the Word file has the caption ${caption}`)
    }
    const list = paragraphs(pack.document).filter(item => item.style === 'Bibliography').map(item => flat(item.text))
    assert.deepEqual(list.map(item => item.slice(0, 16)), ['[1] Keira Hale, ', '[2] Dorian E. Ke', '[3] Lena Lindqvi'])
    for (const entry of ['[1] Keira Hale, Xavier Zimmer, Shreya Rao, and Jun Sato.', '[2] Dorian E. Kessler. The TEXcraft Primer. Addison-Wesley, Reading, MA, 1984.']) assert.ok(pdf.includes(entry), `LaTeX prints the entry ${entry}`)
    assert.equal(list[1], '[2] Dorian E. Kessler. The TeXcraft Primer. Addison-Wesley, Reading, MA, 1984.')
    if (name === 'from the .bbl') assert.match(list[0], /Deep shortcut networks for image recognition\. In Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition, pages 1184–1192, 2016\.$/)
  }
  fs.rmSync(dir, { recursive: true, force: true })
})

/* ------------------- a class with numbering of its own -------------------- */

const ieeeDir = path.join(fixtureDir, 'ieee')
const ieee = () => exportDocx({ texts: project(ieeeDir).texts, main: 'main.tex', renderFragment: async () => ({ bytes: PICTURE, naturalWidth: 120, naturalHeight: 75 }) })
/** Text without spaces, with the signs pdftotext writes differently made the same. */
const squash = text => text.replace(/[⟦⟧]/g, '').replace(/∖/g, '\\').replace(/\s+/g, '')

test('IEEEtran numbering, algorithm2e, sub-equations, \\intertext, tags, coloured and nested cells, lists of figures and tables', async () => {
  const { bytes, report } = await ieee()
  const pack = checkPackage(bytes)
  const paras = paragraphs(pack.document)
  const text = paras.map(item => flat(item.text))
  const styled = style => paras.filter(item => item.style === style).map(item => flat(item.text))
  const has = needle => assert.ok(text.some(item => item.includes(needle)), `the document has: ${needle}`)

  // Section numbers as IEEEtran prints them: "IV." and "A." and "1)" at the head, IV-A1 in a reference.
  assert.deepEqual(styled('Heading1'), ['I. Introduction', 'II. Tables', 'III. Algorithms', 'IV. More'])
  assert.deepEqual(styled('Heading2'), ['A. Sub-equations', 'B. Intertext', 'A. A subsection'])
  assert.deepEqual(styled('Heading3'), ['1) Third level'])
  has('Refs to sub: Section III-A, III-A1.')
  has('Refs: Section IV, Algorithm 1, Tables I and II.')
  assert.match(pack.document, /<w:hyperlink w:anchor="ml_section_3_1_1" w:history="1"><w:r><w:t xml:space="preserve">III-A1</)

  // A default for the first argument, in a formula and in the text; a starred operator (limits below); paired delimiters.
  has('Text with ⟦xn⟧, ⟦yk⟧, ⟦arg maxxf⟧, ⟦Exg⟧, ⟦|z|⟧, ⟦ab⟧ and (0, b) and (a, b).')
  const first = paras.find(item => item.text.startsWith('Text with')).xml
  assert.match(first, /<m:sSub><m:e><m:r><m:rPr><m:scr m:val="double-struck"\/><m:sty m:val="p"\/><\/m:rPr>(?:(?!<\/m:e>)[^])*E<\/m:t><\/m:r><\/m:e><m:sub>/)
  assert.match(first, /<m:d><m:dPr><m:begChr m:val="\|"\/><m:endChr m:val="\|"\/><\/m:dPr><m:e><m:f>/)
  assert.deepEqual(report.mathFallbacks, [])
  assert.deepEqual(report.unknownCommands, [])

  // Sub-equations share a number and are lettered; a \label of the group is that number; the next equation is (2).
  const equations = paras.filter(item => item.style === 'Equation')
  const numbers = equations.map(item => item.xml.split('#</m:t></m:r>').slice(1).map(part => part.split('</m:e>')[0].replace(/<[^>]+>/g, '')))
  assert.deepEqual(numbers, [['(1a)', '(1b)'], ['(2)'], ['(3)'], ['(4)'], ['(5)'], ['(⋆)'], ['A.1']])
  has('See (1), (1a) and (1b). Then')
  for (const anchor of ['ml_equation_1', 'ml_equation_1a', 'ml_equation_1b', 'ml_equation_2']) assert.ok(pack.document.includes(`w:anchor="${anchor}"`), `a reference links to ${anchor}`)
  // \intertext cuts the display: its words are a paragraph between the parts, and the numbers run on.
  const at = text.indexOf('and therefore, for every ⟦x⟧,')
  assert.deepEqual([paras[at - 1].style, paras[at].style, paras[at + 1].style, text[at + 2], paras[at + 3].style], ['Equation', 'Normal', 'Equation', 'so', 'Equation'])
  // A tag with a formula is a formula, in the display and in the reference to it; \tag* has no parentheses.
  assert.match(equations[5].xml, /#<\/m:t><\/m:r><m:r><m:rPr><m:nor\/><\/m:rPr><m:t xml:space="preserve">\(<\/m:t><\/m:r><m:r>[^]*?⋆<\/m:t><\/m:r><m:r><m:rPr><m:nor\/><\/m:rPr><m:t xml:space="preserve">\)</)
  has('and (⟦⋆⟧); then')

  // Tables: colours of a row, a column and a cell (the cell's own wins, then the row's), stripes, a turned cell, tabulars inside cells.
  const fills = row => [...row.matchAll(/<w:tcPr>((?:(?!<\/w:tcPr>)[^])*)<\/w:tcPr>/g)].map(cell => cell[1].match(/<w:shd w:val="clear" w:color="auto" w:fill="(\w+)"\/>/)?.[1] ?? '-')
  const coloured = pack.document.slice(pack.document.indexOf('Coloured rows and cells'), pack.document.lastIndexOf('Striped rows')).split('<w:tr>')
  assert.deepEqual(fills(coloured[1]), ['DCE6F1', 'DCE6F1', 'DCE6F1'])            // \rowcolor{band} over \columncolor
  assert.deepEqual(fills(coloured[2]), ['-', 'FFFF00', 'FFCCCC'])                  // \columncolor{yellow}, \cellcolor{red!20}
  assert.deepEqual(fills(coloured[3]), ['E6E6E6', 'E6E6E6', 'E6E6E6'])            // \rowcolor[gray]{0.9}
  assert.match(coloured[4], /<w:trHeight w:val="\d+" w:hRule="atLeast"\/>[^]*?<w:textDirection w:val="btLr"\/>[^]*?turned/)
  // One column inside a cell: its rows are lines of the cell. Two columns: a table of its own, with a paragraph after it.
  assert.match(coloured[4], /two<\/w:t><\/w:r><\/w:p><w:p>(?:(?!<\/w:p>)[^])*lines<\/w:t><\/w:r><\/w:p><\/w:tc>/)
  assert.match(coloured.slice(5).join('<w:tr>'), /gamma[^]*?<\/w:tcPr><w:tbl>[^]*?<\/w:tbl><w:p>(?:(?!<\/w:p>)[^])*<\/w:p><\/w:tc>[^]*?end/)
  assert.ok(!/rowcolor|cellcolor|columncolor|rotatebox|slnested|slrow/.test(pack.document))
  const striped = pack.document.slice(pack.document.lastIndexOf('Striped rows'), pack.document.lastIndexOf('A figure for the list')).split('<w:tr>')
  assert.deepEqual(striped.slice(1).map(row => fills(row)[0]), ['-', 'FFFFFF', 'ECECEC', 'FFFFFF'])   // \rowcolors{2}{gray!15}{white}

  // algorithm2e: one paragraph a line, numbered as TeX numbers them (heads and remarks are not), no "end" with vlined.
  const algorithm = paras.filter(item => item.style === 'Algorithm')
  assert.deepEqual(algorithm.map(item => flat(item.text)), [
    'Input: graph ⟦G=(V,E)⟧, source ⟦s⟧', 'Output: distances ⟦d⟧', '1 ⟦d[s]←0⟧;', '2 foreach ⟦v∈V∖{s}⟧ do', '3 ⟦d[v]←∞⟧; // unknown yet', '4 while ⟦Q⟧ is not empty do', '5 ⟦u←⟧ Pop(⟦Q⟧);',
    '6 if ⟦u⟧ is the target then', '7 return ⟦d⟧;', '8 else', '9 for ⟦v∈N(u)⟧ do', '10 if ⟦d[u]+w(u,v)<d[v]⟧ then', '11 ⟦d[v]←d[u]+w(u,v)⟧;', '12 if ⟦v=s⟧ then break;', '/* nothing found */',
    '13 repeat', '14 Pop(⟦Q⟧);', '15 until ⟦Q⟧ is empty;', '16 return ⟦∅⟧;',
  ])
  assert.deepEqual(algorithm.map(item => Number(item.xml.match(/<w:ind w:left="(\d+)"/)?.[1] ?? 0)), [480, 480, 480, 480, 840, 480, 840, 840, 1200, 840, 1200, 1560, 1920, 1560, 480, 480, 840, 480, 480])
  assert.match(algorithm[3].xml, /<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">foreach<[^]*<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">do</)
  assert.match(algorithm[6].xml, /VerbatimChar"\/><\/w:rPr><w:t xml:space="preserve">Pop</)
  assert.deepEqual(styled('Caption').filter(item => item.startsWith('Algorithm')), ['Algorithm 1: Greedy search'])
  assert.deepEqual(report.skipped, [])

  // Lists of figures and tables: the number, the short caption when there is one, the page as a field.
  assert.deepEqual(styled('TOCHeading'), ['List of Figures', 'List of Tables'])
  assert.deepEqual(styled('TableofFigures').map(item => item.replace(/ PAGEREF.*$/, '')), ['1 A figure for the list', 'I Coloured cells', 'II Striped rows'])
  assert.match(pack.document, /<w:tab w:val="right" w:leader="dot" w:pos="\d+"\/>[^]*?<w:instrText xml:space="preserve"> PAGEREF ml_table_II \\h <\/w:instrText>/)
  assert.deepEqual(report.notes, ['pageref'])
})

test('pandoc reads the second fixture back', { skip: !PANDOC && 'pandoc is not installed' }, async () => {
  const { bytes } = await ieee()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-docx-'))
  fs.writeFileSync(path.join(dir, 'ieee.docx'), bytes)
  const read = execFileSync('pandoc', ['-f', 'docx', '-t', 'markdown', '--wrap=none', path.join(dir, 'ieee.docx')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/[  ]/g, ' ')
  for (const expected of ['# I. Introduction', '## A. Sub-equations', '### 1) Third level', '\\text{(1a)}', '\\text{(1b)}', 'and therefore, for every $x$,', '$\\mathbf{x}_{n}$, $\\mathbf{y}_{k}$', '$\\left| \\frac{a}{b} \\right|$',
    '2 **foreach** $v \\in V \\smallsetminus \\{ s\\}$ **do**', '`// unknown yet`', '12 **if** $v = s$ **then** **break**;', '15 **until** $Q$ is empty;', 'List of Tables', 'I Coloured cells']) assert.ok(read.includes(expected), `pandoc reads back: ${expected}`)
  assert.match(read, /Refs to sub: Section \[III-A\]\([^)]*\), \[III-A1\]\([^)]*\)\./)
  // The nested tabular comes back as a table inside the cell.
  assert.match(read, /gamma[^]*?\|\s+a\s+b\s+\|[^]*?\|\s+c\s+d\s+\|/)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the second fixture against LaTeX: section, equation and line numbers, the lists', { skip: !LATEX && 'latexmk, pdflatex or pdftotext is not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-docx-tex-'))
  // One column, so that pdftotext reads the page in order; the numbers are the same.
  fs.writeFileSync(path.join(dir, 'main.tex'), fs.readFileSync(path.join(ieeeDir, 'main.tex'), 'utf8').replace('[conference]', '[conference,onecolumn]'))
  const built = spawnSync('latexmk', ['-pdf', '-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: dir, encoding: 'utf8', timeout: 180_000 })
  if (built.status !== 0 || !fs.existsSync(path.join(dir, 'main.pdf'))) {
    fs.rmSync(dir, { recursive: true, force: true })
    return test.skip?.('the fixture does not compile with this TeX distribution')
  }
  const pdf = squash(execFileSync('pdftotext', ['-layout', path.join(dir, 'main.pdf'), '-'], { encoding: 'utf8' }).replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl')).toLowerCase()
  const paras = paragraphs(checkPackage((await ieee()).bytes).document)
  const text = paras.map(item => flat(item.text))
  const both = (sentence, what = sentence) => {
    assert.ok(pdf.includes(squash(sentence).toLowerCase()), `LaTeX prints: ${what}`)
    assert.ok(text.some(item => squash(item).includes(squash(sentence))), `the Word file has: ${what}`)
  }
  for (const sentence of ['I. Introduction', 'A. Sub-equations', 'B. Intertext', 'II. Tables', 'III. Algorithms', 'A. A subsection', '1) Third level', 'IV. More',
    'See (1), (1a) and (1b). Then', 'is (2).', 'and (⋆); then', 'Refs to sub: Section III-A, III-A1.', 'Refs: Section IV, Algorithm 1, Tables I and II.', 'and (0, b) and (a, b).',
    'Algorithm 1: Greedy search', 'Fig. 1. A figure for the list']) both(sentence)
  // Every line of the algorithm, with the number TeX gave it (a remark's closing mark stands at the right edge in print).
  for (const line of paras.filter(item => item.style === 'Algorithm').map(item => flat(item.text))) both(line.replace(/ \*\/$/, ''), `the line ${line}`)
  // Equation numbers.
  for (const number of ['(1a)', '(1b)', '(2)', '(3)', '(4)', '(5)', '(⋆)', 'a.1']) assert.ok(pdf.includes(number), `LaTeX numbers an equation ${number}`)
  // The lists: number and short caption.
  for (const entry of paras.filter(item => item.style === 'TableofFigures').map(item => flat(item.text).replace(/ PAGEREF.*$/, ''))) assert.ok(pdf.includes(squash(entry).toLowerCase()), `LaTeX lists: ${entry}`)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('algorithms as lines: algorithmic, algpseudocode and algorithm2e, numbered as TeX numbers them', () => {
  const show = made => made.lines.map(line => `${line.number ?? '-'}|${line.indent}|${line.tex}${line.comment ? ` ## ${line.comment}` : ''}`)
  const stars = lines => lines.map(line => line.replace(/\\textbf\{([^}]*)\}/g, '*$1*'))
  // algpseudocode: every second line labelled, \Statex and \Require without a number, a \Comment, \Call, a renamed keyword.
  const pseudo = algorithmLines(String.raw`\begin{algorithm}\caption{X}\begin{algorithmic}[2]
\Require $n \ge 0$
\Function{Fact}{$n$}
  \If{$n = 0$} \State \Return $1$ \Comment{base case}
  \Else \State \Return $n \cdot$ \Call{Fact}{$n - 1$}
  \EndIf
\EndFunction
\Statex done
\end{algorithmic}\end{algorithm}`, { defs: String.raw`\renewcommand{\algorithmicrequire}{\textbf{Input:}}` })
  assert.equal(pseudo.package, 'algorithmic')
  assert.deepEqual(stars(show(pseudo)), ['-|0|*Input:* $n \\ge 0$', '-|0|*function* \\textsc{Fact}($n$)', '2|1|*if* $n = 0$ *then*', '-|2|*return* $1$ ## ▷ base case', '4|1|*else*', '-|2|*return* $n \\cdot$ \\textsc{Fact}($n - 1$)', '6|1|*end if*', '-|0|*end function*', '-|0|done'])
  // The old algorithmic package writes its commands in capitals; `noend` drops the closing lines but keeps "until".
  const old = String.raw`\begin{algorithmic}[1]\STATE $i \gets 0$ \WHILE{$i < n$} \STATE $i \gets i + 1$ \ENDWHILE \REPEAT \STATE step \UNTIL{done} \RETURN $i$\end{algorithmic}`
  assert.deepEqual(stars(show(algorithmLines(old))), ['1|0|$i \\gets 0$', '2|0|*while* $i < n$ *do*', '3|1|$i \\gets i + 1$', '4|0|*end while*', '5|0|*repeat*', '6|1|step', '7|0|*until* done', '8|0|*return* $i$'])
  assert.deepEqual(show(algorithmLines(old, { options: ['noend'] })).map(line => line.split('|')[0]), ['1', '2', '3', '4', '5', '6', '7'])
  // algorithm2e: with "end" lines unless vlined or noend; what the paper defines with \SetKw…; one-line forms; switch; a program.
  const source = String.raw`\begin{algorithm}\caption{Y}
\SetKwInOut{Input}{Input}\SetKwProg{Fn}{Function}{:}{end}\SetKwFunction{Main}{Main}\SetKwData{Best}{best}
\Input{a list $L$}
\Fn{\Main{$L$}}{
  \Best $\gets 0$\;
  \Switch{$x$}{ \Case{$1$}{one\;} \Other{many\;} }
  \lFor{$i \gets 1$ \KwTo $n$}{step}
  \uIf{$a$}{b\;} \Else{c\;}
}
\end{algorithm}`
  assert.deepEqual(stars(show(algorithmLines(source, { options: ['linesnumbered'] }))), ['-|0|*Input:* a list $L$', '1|0|*Function* \\texttt{Main}($L$):', '2|1|best $\\gets 0$;', '3|1|*switch* $x$ *do*', '4|2|*case* $1$ *do*', '5|3|one;', '6|2|*end*', '7|2|*otherwise* *do*', '8|3|many;', '9|2|*end*', '10|1|*end*',
    '11|1|*for* $i \\gets 1$ *to* $n$ *do* step;', '12|1|*if* $a$ *then*', '13|2|b;', '14|1|*else*', '15|2|c;', '16|1|*end*', '17|0|*end*'])
  assert.equal(algorithmLines(source, { options: ['linesnumbered', 'vlined'] }).lines.length, 13)
  assert.ok(algorithmLines(source, { options: [] }).lines.every(line => line.number === null))
  // Not pseudo-code of these packages: left to the caller (a picture from TeX, or the source).
  assert.equal(algorithmLines('\\begin{algorithm}\\begin{tabular}{l}x\\end{tabular}\\end{algorithm}'), null)
  // What a preamble defines that KaTeX cannot be told as a macro.
  const special = specialMacros(String.raw`\newcommand{\vect}[2][n]{\mathbf{#2}_{#1}} \NewDocumentCommand{\set}{O{i} m}{\{#2_{#1}\}} \DeclareMathOperator*{\Exp}{\mathbb{E}} \DeclarePairedDelimiter\norm{\lVert}{\rVert}`)
  assert.deepEqual(special, { optional: { vect: { args: 2, default: 'n', body: '\\mathbf{#2}_{#1}' }, set: { args: 2, default: 'i', body: '\\{#2_{#1}\\}' } }, paired: { norm: ['\\lVert', '\\rVert'] }, operators: { Exp: { star: true, body: '\\mathbb{E}' } } })
  const math = createMath({}, special)
  for (const tex of ['\\vect{x} + \\vect[k]{y}', '\\set{a} \\cup \\set[j]{b}', '\\Exp_{x} f', '\\norm{x} + \\norm*{\\frac{a}{b}} + \\norm[\\big]{y}', '\\norm{\\vect{x}}']) assert.equal(math.convert(tex).error, undefined, tex)
  assert.match(math.convert('\\norm*{\\frac{a}{b}}').xml, /<m:d><m:dPr><m:begChr m:val="‖"\/><m:endChr m:val="‖"\/>/)
  // A starred operator has its limits below in a display and beside it in the text, and keeps its font.
  assert.match(math.convert('\\Exp_{x} f', true).xml, /<m:limLow><m:e>(?:(?!<\/m:e>)[^])*double-struck(?:(?!<\/m:e>)[^])*<\/m:e><m:lim>/)
  assert.match(math.convert('\\Exp_{x} f', false).xml, /^<m:sSub><m:e>(?:(?!<\/m:e>)[^])*double-struck/)
})

/* ------------------------------- bibliography ------------------------------ */

test('BibTeX: names, the three generic layouts of an entry, author–year labels', async () => {
  assert.deepEqual(parseName('Ludo van Beekman'), { first: 'Ludo', von: 'van', last: 'Beekman', jr: '' })
  assert.deepEqual(parseName('de la Combe, Jeanne'), { von: 'de la', last: 'Combe', jr: '', first: 'Jeanne' })
  assert.deepEqual(parseName('Kingsley, Jr., Martin Lowell'), { von: '', last: 'Kingsley', jr: 'Jr.', first: 'Martin Lowell' })
  assert.deepEqual(parseName('{Example Health Organization}'), { von: '', last: '{Example Health Organization}', jr: '', first: '' })
  const entries = parseBibtex(`
    @string{nips = "Advances in Neural Information Processing Systems"}
    @article{brandao2017, author = {Brand{\\~a}o, Mateus and Solheim, Ingrid and Antwi, Kofi and others}, title = {Translation Without Recurrence}, journal = nips, volume = 30, number = {1}, pages = {4410--4421}, year = 2017, doi = {10.5555/9900417}}
    @book{goodwin2016, author = "Iris Goodwin and Yusuf Benali and Anton Courtois", title = "Layered Inference", publisher = "MIT Press", address = "Cambridge, MA", year = "2016"}
    @phdthesis{doe2020, author = {Jane Doe}, title = {On Things}, school = {Some University}, year = {2020}}
    @article{zhang2021, author = {张三 and 李四 and 王五 and 赵六}, title = {一种新的方法}, journal = {计算机学报}, year = {2021}, volume = {44}, number = {3}, pages = {100-110}}
    @comment{ignored}
  `)
  assert.deepEqual(Object.keys(entries), ['brandao2017', 'goodwin2016', 'doe2020', 'zhang2021'])
  assert.equal(entries.brandao2017.fields.journal, 'Advances in Neural Information Processing Systems')
  assert.equal(shortNames(entries.brandao2017), 'Brand{\\~a}o et al.')
  assert.equal(shortNames(entries.doe2020), 'Doe')
  assert.equal(shortNames(entries.zhang2021), '张三等')
  // plain.bst and IEEEtran set an article's title in sentence case (change.case$ "t"); the author–year layout leaves it as written.
  assert.equal(formatEntry(entries.brandao2017, 'plain'), 'Mateus Brand{\\~a}o, Ingrid Solheim, Kofi Antwi, et al. Translation without recurrence. \\emph{Advances in Neural Information Processing Systems}, 30(1):4410--4421, 2017.')
  // IEEEtran.bst: "et al." in italics with no comma before it; a paper with a place and a publisher, a chapter with editors,
  // a book, a thesis and a report as that style sets them (each compared with TeX's PDF: e2e/scratch/bst-lists.mjs).
  assert.equal(formatEntry(entries.brandao2017, 'ieee'), 'M. Brand{\\~a}o, I. Solheim, K. Antwi \\emph{et al.}, ``Translation without recurrence,\'\' \\emph{Advances in Neural Information Processing Systems}, vol. 30, no. 1, pp. 4410--4421, 2017.')
  const more = parseBibtex(`@inproceedings{c, author = {Carrow, Maren and B{\\'e}gin, Ren{\\'e}}, title = {Emergent Object Grouping in Vision Encoders}, booktitle = {Proceedings of ICCV}, publisher = {IEEE}, address = {Montreal}, pages = {8841--8851}, year = {2021}}
    @incollection{r, author = {Renwick, Daniel E. and Holloway, Gareth E.}, title = {Forming Distributed Codes}, booktitle = {Connectionist Models of Cognition}, editor = {Renwick, Daniel E. and McAllister, Joan L.}, publisher = {MIT Press}, pages = {204--251}, year = {1986}}
    @book{k, author = {Kessler, Dorian E.}, title = {The Primer}, publisher = {Addison-Wesley}, address = {Reading, MA}, year = {1984}}
    @phdthesis{s, author = {Sutcliffe, Ilse}, title = {Training Recurrent Sequence Models}, school = {Example University}, year = {2013}}
    @techreport{t, author = {Kravitz, Alec}, title = {Learning Stacked Layers of Features}, institution = {Example University}, year = {2009}}`)
  assert.deepEqual(['c', 'r', 'k', 's', 't'].map(key => formatEntry(more[key], 'ieee')), [
    "M. Carrow and R. B{\\'e}gin, ``Emergent object grouping in vision encoders,'' in \\emph{Proceedings of ICCV}. Montreal: IEEE, 2021, pp. 8841--8851.",
    "D. E. Renwick and G. E. Holloway, ``Forming distributed codes,'' in \\emph{Connectionist Models of Cognition}, D. E. Renwick and J. L. McAllister, Eds. MIT Press, 1986, pp. 204--251.",
    'D. E. Kessler, \\emph{The Primer}. Reading, MA: Addison-Wesley, 1984.',
    "I. Sutcliffe, ``Training recurrent sequence models,'' Ph.D. dissertation, Example University, 2013.",
    "A. Kravitz, ``Learning stacked layers of features,'' Example University, Tech. Rep., 2009.",
  ])
  // plain.bst: a paper in proceedings that names a place puts it before the year and the publisher after; a report's title is in roman and sentence case.
  assert.equal(formatEntry(more.c, 'plain'), "Maren Carrow and Ren{\\'e} B{\\'e}gin. Emergent object grouping in vision encoders. In \\emph{Proceedings of ICCV}, pages 8841--8851, Montreal, 2021. IEEE.")
  assert.equal(formatEntry(more.t, 'plain'), 'Alec Kravitz. Learning stacked layers of features. Technical report, Example University, 2009.')
  assert.equal(formatEntry(entries.brandao2017, 'authoryear', { year: '2017a' }), 'Brand{\\~a}o, M., Solheim, I., Antwi, K., et al. 2017a. Translation Without Recurrence. \\emph{Advances in Neural Information Processing Systems}, 30(1):4410--4421. \\url{https://doi.org/10.5555/9900417}')
  assert.equal(formatEntry(entries.goodwin2016, 'plain'), 'Iris Goodwin, Yusuf Benali, and Anton Courtois. \\emph{Layered Inference}. MIT Press, Cambridge, MA, 2016.')
  assert.equal(formatEntry(entries.doe2020, 'plain'), 'Jane Doe. \\emph{On Things}. PhD thesis, Some University, 2020.')

  // natbib in author–year mode: \citep, \citet, a note, two papers of the same authors and year.
  const bib = `@article{a1, author = {Ito, Hanae and Dahl, Sunniva}, title = {First}, journal = {J}, year = {2020}}
    @article{a2, author = {Ito, Hanae and Dahl, Sunniva}, title = {Second}, journal = {J}, year = {2020}}
    @book{k, author = {Kessler, Dorian E.}, title = {Book}, publisher = {P}, year = {1984}}`
  const made = await convert('\\documentclass{article}\n\\usepackage{natbib}\n\\begin{document}\nSee \\citep{k,a1}, \\citet{a2}, \\citep[p.~3]{k} and \\citeauthor{k} in \\citeyear{k}.\n\\bibliographystyle{plainnat}\n\\bibliography{refs}\n\\end{document}\n', { texts: { 'refs.bib': bib } })
  const text = paragraphs(checkPackage(made.bytes).document).map(item => flat(item.text))
  assert.equal(text[0], 'See (Kessler, 1984; Ito and Dahl, 2020a), Ito and Dahl (2020b), (Kessler, 1984, p. 3) and Kessler in 1984.')
  assert.deepEqual(text.slice(2).map(item => item.slice(0, 35)), ['Ito, H. and Dahl, S. 2020a. First. ', 'Ito, H. and Dahl, S. 2020b. Second.', 'Kessler, D. E. 1984. Book. P.'])
  assert.deepEqual(made.report.missingCitations, [])

  // A reference list written by hand, and a key nobody defined.
  const items = parseBibitems('\\begin{thebibliography}{9}\n\\bibitem{x} A. Author. \\newblock \\emph{A Title}. 2001.\n\\bibitem[Lindqvist(1994)]{y} L. Lindqvist. \\LaTeX.\n\\end{thebibliography}')
  assert.deepEqual(items.map(item => [item.key, item.text, item.names ?? null, item.year ?? null]), [['x', 'A. Author. \\emph{A Title}. 2001.', null, null], ['y', 'L. Lindqvist. \\LaTeX.', 'Lindqvist', '1994']])
  const byHand = await convert(article('As in \\cite{x} and \\cite{nokey}.\n\n\\begin{thebibliography}{9}\n\\bibitem{x} A. Author. \\emph{A Title}. 2001.\n\\end{thebibliography}'))
  const handText = paragraphs(checkPackage(byHand.bytes).document).map(item => flat(item.text))
  assert.deepEqual(handText, ['As in [1] and [?].', 'References', '[1] A. Author. A Title. 2001.'])
  assert.deepEqual(byHand.report.missingCitations, ['nokey'])
})

test('GB/T 7714 and biblatex: the list and the labels are those of shared/bibstyle.js, which are what TeX prints', async () => {
  const bibFixture = name => fs.readFileSync(path.join(root, 'test/fixtures', name), 'utf8')
  const run = async (main, bib) => {
    const texts = { 'main.tex': main, 'refs.bib': bib }
    const made = await exportDocx({ texts, main: 'main.tex' })
    const pack = checkPackage(made.bytes)
    const paras = paragraphs(pack.document)
    const style = parseDocument(texts, 'main.tex').layout.bib
    const entries = parseBib(bib)
    return {
      made, pack, paras, style, entries,
      body: paras.filter(item => item.style === 'Normal').map(item => flat(item.text)),
      list: paras.filter(item => item.style === 'Bibliography').map(item => item.text),
      notes: paragraphs(pack.footnotes).filter(item => item.style === 'FootnoteText').map(item => flat(item.text)),
      // The list as the Visual view writes it, entry by entry.
      expected: keys => sortReferences([...new Set(keys)], entries, style).map((key, index) => `${style.kind === 'numeric' ? `[${index + 1}]\t` : style.kind === 'alphabetic' ? `[${alphaLabel(entries[key])}]\t` : ''}${referenceText(entries[key], style)}`),
    }
  }

  // The gbt7714 BibTeX styles. The two sentences are what XeLaTeX printed (TeX Live 2022, gbt7714 2.1.4); the entries of
  // the list are checked against TeX one by one in test/bibstyle.test.mjs.
  const gb = bibFixture('references-gb7714.bib')
  const cited = ['zh-article', 'en-article', 'en-many', 'zh-book', 'zh-book-ed', 'en-conf', 'zh-conf', 'en-book']
  const paper = bst => `\\documentclass{ctexart}\n\\usepackage{gbt7714}\n\\bibliographystyle{${bst}}\n\\begin{document}\n单篇\\cite{zh-article}，多篇\\citep{en-article,en-many,zh-book}，带页码\\citep[25]{zh-book-ed}，\n作者\\citet{en-conf}，括号\\citep{zh-conf}，作者名\\citeauthor{en-book}。带页码的上标\\cite[30]{zh-book}，文中带页码\\citet[40]{en-conf}。\n\n\\nocite{*}\n\\bibliography{refs}\n\\end{document}\n`
  const numerical = await run(paper('gbt7714-numerical'), gb)
  assert.equal(numerical.body[0], '单篇[1]，多篇[2-4]，带页码[5]25，作者Hale et al. [6]，括号[7]，作者名Goodwin et al.。带页码的上标[4]30，文中带页码Hale et al. [6]40。')
  // \cite is raised, brackets and page with it; \citep stands on the line.
  const raisedRuns = xml => [...xml.matchAll(/<w:vertAlign w:val="superscript"\/><\/w:rPr><w:t xml:space="preserve">([^<]*)</g)].map(match => match[1])
  assert.deepEqual(raisedRuns(numerical.paras.find(item => item.text.startsWith('单篇')).xml), ['[1]', '25', '[4]30', '40'])
  assert.equal(numerical.list.length, 17)
  assert.deepEqual(numerical.list, numerical.expected([...cited, ...Object.keys(numerical.entries)]))
  assert.equal(numerical.list[1], '[2]\tHOLLOWAY G E, SADYKOV R R. Compressing tabular data with shallow networks[J/OL]. Science, 2006, 311(4971): 512-515. DOI: 10.5555/science.0127647.')
  const authorYear = await run(paper('gbt7714-author-year'), gb)
  assert.equal(authorYear.body[0], '单篇张三 等 (2020)，多篇(Holloway et al., 2006; Sievers et al., 2016; 周文澜, 2016)，带页码(李知远, 2019)25，作者Hale et al. (2016)，括号(陈一 等, 2021)，作者名Goodwin et al.。带页码的上标(周文澜, 2016)30，文中带页码Hale et al. (2016)40。')
  assert.deepEqual(raisedRuns(authorYear.paras.find(item => item.text.startsWith('单篇')).xml), ['25', '30', '40'])
  assert.deepEqual(authorYear.list, authorYear.expected(Object.keys(authorYear.entries)))
  // Chinese entries first, the year behind the names.
  assert.match(authorYear.list[0], /^全国示例文献标准化技术委员会, 2015\. /)
  assert.deepEqual(numerical.made.report.missingCitations.concat(authorYear.made.report.missingCitations), [])
  // biblatex's gb7714-2015 and gb7714-2015ay (XeLaTeX and biber): the same list set by biblatex's rules, and their own forms of a page.
  const biblatexGb = style => `\\documentclass{ctexart}\n\\usepackage[backend=biber,style=${style}]{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\n单篇\\cite{zh-article}，多篇\\parencite{en-article,en-many,zh-book}，带页码\\parencite[25]{zh-book-ed}，\n作者\\textcite{en-conf}，括号\\parencite{zh-conf}，作者名\\citeauthor{en-book}。带页码的上标\\cite[30]{zh-book}，文中带页码\\textcite[40]{en-conf}。\n\n\\nocite{*}\n\\printbibliography\n\\end{document}\n`
  const latexGb = await run(biblatexGb('gb7714-2015'), gb)
  assert.equal(latexGb.body[0], '单篇[1]，多篇[2-4]，带页码[5]25，作者Hale et al. [6]，括号[7]，作者名Goodwin et al.。带页码的上标[4]30，文中带页码Hale et al. [6, 40]。')
  assert.deepEqual(latexGb.list, latexGb.expected([...cited, ...Object.keys(latexGb.entries)]))
  assert.match(latexGb.list[1], /Compressing Tabular Data with Shallow Networks\[J\]/)
  const latexGbYear = await run(biblatexGb('gb7714-2015ay'), gb)
  assert.equal(latexGbYear.body[0], '单篇(张三 等, 2020)，多篇(周文澜, 2016; Holloway et al., 2006; Sievers et al., 2016)，带页码(李知远, 2019)p. 25，作者Hale et al. (2016)，括号(陈一 等, 2021)，作者名Goodwin et al.。带页码的上标(周文澜, 2016)30，文中带页码Hale et al. (2016, p. 40)。')
  assert.deepEqual(latexGbYear.list, latexGbYear.expected(Object.keys(latexGbYear.entries)))

  // biblatex's standard styles. Each sentence and footnote is what pdfLaTeX and biber printed (biblatex 3.17).
  const en = bibFixture('references-biblatex.bib')
  const latex = style => `\\documentclass{article}\n\\usepackage[style=${style}]{biblatex}\n\\addbibresource{refs.bib}\n\\begin{document}\nOne \\cite{engelhardt1979printers}, in parentheses \\parencite{jarrett1990pen}, with a page \\parencite[23]{grantham1997notes},\nin the text \\textcite{shepley2008marked}, several \\parencite{blaine2010order,holloway2006compressing,hale2016deep}, a note\\footcite{jacoby2001margin},\nautomatic \\autocite[30--32]{renwick1986forming}, the author \\citeauthor{smith2021study} in \\citeyear{smith2021study}, and \\citetitle{northwindai2023nwl4}.\nAgain \\parencite{engelhardt1979printers}.\n\n\\printbibliography\n\\end{document}\n`
  const printed = {
    numeric: ['One [2], in parentheses [7], with a page [3, p. 23], in the text Shepley [10], several [1, 5, 4], a note†, automatic [9, pp. 30–32], the author Smith in 2021, and NWL-4 Technical Report. Again [2].', ['6.']],
    authoryear: ['One Engelhardt 1979, in parentheses (Jarrett and Grantham 1990), with a page (Grantham 1997, p. 23), in the text Shepley (2008), several (Blaine 2010; Holloway and Sadykov 2006; Hale et al. 2016), a note†, automatic (Renwick, Holloway, and Wilkes 1986, pp. 30–32), the author Smith in 2021, and NWL-4 Technical Report. Again (Engelhardt 1979).', ['Jacoby 2001.']],
    alphabetic: ['One [Eng79], in parentheses [JG90], with a page [Gra97, p. 23], in the text Shepley [She08], several [Bla10; HS06; Hal+16], a note†, automatic [RHW86, pp. 30–32], the author Smith in 2021, and NWL-4 Technical Report. Again [Eng79].', ['Jac01.']],
  }
  for (const [style, [sentence, notes]] of Object.entries(printed)) {
    const made = await run(latex(style), en)
    assert.equal(made.body[0], sentence, style)
    assert.deepEqual(made.notes, notes, style)
    assert.equal(made.list.length, 11, style)
    assert.deepEqual(made.list, made.expected(Object.keys(made.entries)), style)
  }
  // Titles of books are italic, as in the Visual view; the label and the entry are parted by a tab.
  const numeric = await run(latex('numeric'), en)
  assert.equal(numeric.list[1], '[2]\tEdith L. Engelhardt. Printers, Paper and the Trade in Books. Cambridge: Cambridge University Press, 1979.')
  assert.match(paragraphs(numeric.pack.document).filter(item => item.style === 'Bibliography')[1].xml, /<w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">Printers, Paper and the Trade in Books</)
  // A verbose style gives the whole reference the first time and author and title after that; \textcite and \autocite make notes.
  const verbose = await run(latex('verbose'), en)
  assert.match(verbose.body[0], /^One Edith L\. Engelhardt\. Printers, Paper and the Trade in Books\. Cambridge: Cambridge University Press, 1979, in parentheses \(Lois Jarrett and Andrew Grantham\. /)
  assert.match(verbose.body[0], /in the text Shepley†, .* a note†, automatic †, .* Again \(Engelhardt, Printers, Paper and the Trade in Books\)\.$/)
  assert.deepEqual(verbose.notes.map(note => note.slice(0, 22)), ['Walter H. Shepley. Mar', 'H. R. Jacoby. In the M', 'Daniel E. Renwick, Gar'])
  assert.match(verbose.notes[2], /pp\. 204–251, pp\. 30–32\.$/)

  // A paper on plain BibTeX keeps the generic layout, and a .bbl beside the main file is still the list as TeX wrote it.
  const withBbl = await exportDocx({ texts: { 'main.tex': paper('gbt7714-numerical'), 'refs.bib': gb, 'main.bbl': '\\begin{thebibliography}{1}\n\\bibitem{zh-article} 张三. 由 BibTeX 写出的条目[J]. 学报, 2020.\n\\end{thebibliography}\n' }, main: 'main.tex' })
  assert.deepEqual(paragraphs(checkPackage(withBbl.bytes).document).filter(item => item.style === 'Bibliography').map(item => flat(item.text)), ['[1] 张三. 由 BibTeX 写出的条目[J]. 学报, 2020.'])
})

test('the response letter of a revision round as a Word file: reviewers, comments, answers with formulas, quoted changes', async () => {
  // What the Revision tab's .docx button makes: the letter in its plainest LaTeX, through the exporter.
  const round = { title: 'First revision', journal: 'Journal of Examples', manuscript: 'JE-24-0312', opening: 'Dear Dr. Lee,\n\nThank you for the reports.', closing: 'Sincerely,\n\nAda Example', reviewers: [
    { name: 'Editor', editor: true, points: [{ label: 'E.1', text: 'Please shorten the abstract.', response: 'The abstract is now 187 words.', changes: [{ path: 'main.tex', location: 'Abstract', before: 'Our method works in all settings.', after: 'Our method assumes i.i.d. patches.' }] }] },
    { name: 'Reviewer 1', points: [
      { label: 'R1.1', text: 'Is 50% of the gain due to A&B? The symbol x_i in {braces} is never defined.\n\nAlso, Table 2 reports a single run.', response: 'We now define $x_i \\in \\mathbb{R}^d$ and report $68.4 \\pm 0.3$.\n\n$$\\lVert f_\\theta(x) - y \\rVert_2^2 \\le \\epsilon .$$', changes: [] },
      { label: 'R1.2', text: 'The related work is thin.', response: '', changes: [] } ] },
  ] }
  const letter = async (data, lang) => { const made = await exportDocx({ texts: { 'letter.tex': responseLetter(data, { format: 'doc', lang }) }, main: 'letter.tex' }); return { made, paras: paragraphs(checkPackage(made.bytes).document) } }
  const en = await letter(round, 'en')
  const styled = (paras, style) => paras.filter(item => item.style === style).map(item => flat(item.text))
  assert.deepEqual(styled(en.paras, 'Title'), ['Response to the Reviewers'])
  assert.deepEqual(styled(en.paras, 'Heading1'), ['Editor', 'Reviewer 1'])
  assert.deepEqual(styled(en.paras, 'Heading2'), ['Comment E.1', 'Comment R1.1', 'Comment R1.2'])
  // A reviewer's words are quoted as written, whatever TeX would make of them; the answer keeps its formulas.
  assert.deepEqual(styled(en.paras, 'Quote'), ['Please shorten the abstract.', 'Is 50% of the gain due to A&B? The symbol x_i in {braces} is never defined.', 'Also, Table 2 reports a single run.', 'The related work is thin.'])
  assert.ok(en.paras.some(item => flat(item.text) === 'Response. We now define ⟦xi∈Rd⟧ and report ⟦68.4±0.3⟧.'))
  assert.equal(styled(en.paras, 'Equation').length, 1)
  assert.ok(en.paras.some(item => flat(item.text) === 'Response. (no response written yet)'))
  assert.deepEqual(styled(en.paras, 'ListParagraph'), ['main.tex — Abstract. Before: Our method works in all settings. Now: Our method assumes i.i.d. patches.'])
  assert.equal(en.made.report.lossy, 0)
  assert.deepEqual(en.made.report.unknownCommands, [])
  // A Chinese round: the Chinese wording, East Asian fonts and the paragraph indent of a Chinese document.
  const zh = await letter({ title: '第一轮修改', journal: '计算机学报', reviewers: [{ name: '审稿人 1', points: [{ label: 'R1.1', text: '表1只报告了单次实验结果。', response: '已补充五次实验的标准差（$68.4 \\pm 0.3$）。', changes: [{ path: 'sections/experiments.tex', location: '实验', before: '准确率为 68.4\\%。', after: '平均准确率为 68.4\\%，标准差为 0.3。' }] }] }] }, 'zh')
  assert.deepEqual(styled(zh.paras, 'Title'), ['审稿意见答复'])
  assert.deepEqual(styled(zh.paras, 'Heading2'), ['意见 R1.1'])
  assert.deepEqual(styled(zh.paras, 'Quote'), ['表1只报告了单次实验结果。'])
  assert.ok(styled(zh.paras, 'ListParagraph')[0].includes('准确率为 68.4%。') && styled(zh.paras, 'ListParagraph')[0].includes('平均准确率为 68.4%，标准差为 0.3。'))
  assert.equal(zh.made.report.lossy, 0)
})

/* ---------------------------------- images --------------------------------- */

test('pictures: sizes read from the file, PDFs through the loader, what is missing is said', async () => {
  assert.deepEqual(imageInfo(PICTURE), { type: 'png', width: 240, height: 150, dpi: null })
  assert.deepEqual(imageInfo(png(600, 300, 300)), { type: 'png', width: 600, height: 300, dpi: 300 })
  assert.deepEqual(naturalSize({ width: 600, height: 300, dpi: 300 }).map(Math.round), [145, 72])
  const jpeg = imageInfo(JPEG)
  assert.deepEqual([jpeg.type, jpeg.width, jpeg.height], ['jpeg', 16, 12])
  assert.equal(imageInfo(new TextEncoder().encode('%PDF-1.5\n%âãÏÓ\n1 0 obj')).type, 'pdf')

  const asked = []
  const body = article(`
\\begin{figure}\\centering\\includegraphics{pics/natural}\\caption{Natural size at 300 dpi.}\\end{figure}
\\begin{figure}\\centering\\includegraphics[width=3cm]{pics/vector.pdf}\\caption{A PDF figure.}\\end{figure}
\\begin{figure}\\centering\\includegraphics[height=2cm]{pics/natural.png}\\includegraphics[scale=0.5]{pics/natural.png}\\caption{By height, by scale.}\\end{figure}
\\begin{figure}\\centering\\includegraphics[width=30cm]{pics/natural.png}\\caption{Wider than the page.}\\end{figure}
\\begin{figure}\\centering\\includegraphics{pics/absent}\\caption{Not in the project.}\\end{figure}
\\begin{figure}\\centering\\includegraphics{pics/old.eps}\\caption{A format a browser cannot draw.}\\end{figure}`)
  const { bytes, report } = await convert(body, {
    assets: ['pics/natural.png', 'pics/vector.pdf', 'pics/old.eps'],
    loadImage: async request => {
      asked.push(request.path)
      if (request.path === 'pics/natural.png') return { bytes: png(600, 300, 300) }
      // What the browser does with a PDF: a PNG at 300 dpi of the printed width, and the PDF's own size.
      if (request.path === 'pics/vector.pdf') { assert.equal(Math.round(request.target(200, 100)), 85); return { bytes: PICTURE, naturalWidth: 200, naturalHeight: 100, rasterised: 'pdf' } }
      return null
    },
  })
  const pack = checkPackage(bytes)
  assert.deepEqual([...new Set(asked)].sort(), ['pics/natural.png', 'pics/old.eps', 'pics/vector.pdf'])
  const cm = [...pack.document.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map(match => [Number(match[1]) / 360000, Number(match[2]) / 360000].map(value => Math.round(value * 100) / 100))
  // 600 px at 300 dpi is 2 in; 3 cm wide keeps the PDF's 2:1; 2 cm high; half size; the widest is cut down to the
  // Word page's text width (article's margins are wider than the 1.75 in the exporter allows: 8.5 − 2 × 1.75 = 5 in).
  assert.deepEqual(cm.slice(0, 4), [[5.08, 2.54], [3, 1.5], [4, 2], [2.54, 1.27]])
  assert.deepEqual(cm[4], [12.7, 6.35])
  assert.deepEqual(report.rasterised.map(item => [item.type, item.name]), [['pdf', 'pics/vector.pdf']])
  assert.deepEqual(report.missingImages.map(item => [item.name, item.reason]), [['pics/absent', 'file not found'], ['pics/old.eps', 'could not be read']])
  assert.match(pack.document, /\[pics\/absent\]/)
  assert.deepEqual(paragraphs(pack.document).filter(item => item.style === 'Caption').map(item => flat(item.text).slice(0, 9)), ['Figure 1:', 'Figure 2:', 'Figure 3:', 'Figure 4:', 'Figure 5:', 'Figure 6:'])
})

/* ------------------------------ other documents ---------------------------- */

test('two columns become one; Chinese documents get their names and fonts; unknown things keep their text', async () => {
  // A two-column conference paper: one column in Word, one-inch margins, a column-wide picture at its printed width.
  const two = await convert('\\documentclass[twocolumn]{article}\n\\usepackage{graphicx}\n\\title{Two Columns}\n\\author{A \\and B}\n\\begin{document}\n\\maketitle\n\\section{One}\nText.\n\\begin{figure}\\includegraphics[width=\\linewidth]{p.png}\\caption{Column wide.}\\end{figure}\n\\begin{figure*}\\includegraphics[width=\\textwidth]{p.png}\\caption{Page wide.}\\end{figure*}\n\\end{document}\n', { assets: ['p.png'], loadImage: async () => ({ bytes: PICTURE }) })
  const twoPack = checkPackage(two.bytes)
  assert.match(twoPack.document, /<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/)
  assert.ok(!/<w:cols /.test(twoPack.document))
  const widths = [...twoPack.document.matchAll(/<wp:extent cx="(\d+)"/g)].map(match => Number(match[1]) / 914400)
  assert.ok(Math.abs(widths[0] - (469 - 10) / 2 / 72.27) < 0.01, `the column-wide picture is ${widths[0]} in`)
  assert.ok(Math.abs(widths[1] - 469 / 72.27) < 0.01, `the page-wide picture is ${widths[1]} in`)

  // Chinese: the names ctex prints, the East Asian language set, text kept as written.
  const zh = await convert('\\documentclass{ctexart}\n\\usepackage{graphicx}\n\\title{一种方法}\n\\author{张三}\n\\begin{document}\n\\maketitle\n\\begin{abstract}\n本文提出一种方法。\n\\end{abstract}\n\\section{引言}\n如图~\\ref{fig:a} 和表~\\ref{tab:a} 所示，$E=mc^2$。\n\\begin{figure}\\centering\\includegraphics[width=3cm]{p.png}\\caption{示意图}\\label{fig:a}\\end{figure}\n\\begin{table}\\centering\\caption{结果}\\label{tab:a}\\begin{tabular}{ll}\\hline 方法 & 精度 \\\\ \\hline 甲 & 0.9 \\\\ \\hline\\end{tabular}\\end{table}\n\\end{document}\n', { assets: ['p.png'], loadImage: async () => ({ bytes: PICTURE }) })
  const zhPack = checkPackage(zh.bytes)
  const zhText = paragraphs(zhPack.document).map(item => [item.style, flat(item.text)])
  assert.deepEqual(zhText.filter(([style]) => ['Title', 'AbstractTitle', 'Abstract', 'Caption'].includes(style)), [['Title', '一种方法'], ['AbstractTitle', '摘要'], ['Abstract', '本文提出一种方法。'], ['Caption', '图 1: 示意图'], ['Caption', '表 1: 结果']])
  assert.ok(zhText.some(([, text]) => text === '如图 1 和表 1 所示，⟦E=mc2⟧。'))
  const zhStyles = new TextDecoder().decode(zhPack.files['word/styles.xml'])
  assert.match(zhStyles, /w:eastAsia="SimSun"/)
  assert.match(zhStyles, /<w:lang w:val="en-US" w:eastAsia="zh-CN"/)
  // Two characters of first-line indent, as ctex sets Chinese paragraphs.
  assert.match(zhStyles, /w:styleId="Normal"><w:name w:val="Normal"\/><w:qFormat\/><w:pPr><w:jc w:val="both"\/><w:ind w:firstLine="420"\/>/)

  // An environment nobody knows keeps its words; an unknown command its argument; both are reported.
  const odd = await convert('\\documentclass{article}\n\\begin{document}\n\\begin{mybox}{A title}\nWords inside \\weird{an unknown command} stay.\n\\end{mybox}\n\n\\input{gone}\n\\end{document}\n')
  const oddText = paragraphs(checkPackage(odd.bytes).document).map(item => flat(item.text))
  assert.deepEqual(oddText, ['Words inside an unknown command stay.', '[\\input{gone}: file not found]'])
  assert.deepEqual(odd.report.skipped.map(item => [item.type, item.line]), [['mybox', 3], ['input', 7]])
  assert.deepEqual(odd.report.unknownCommands, [{ name: 'weird', count: 1 }])
  assert.equal(odd.report.lossy, 2)
})
