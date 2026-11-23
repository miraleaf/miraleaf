import { strToU8, zipSync } from 'fflate'
import { attr, esc } from './xml.js'

/**
 * The parts of a .docx around the document body: styles, list numbering,
 * settings, footnotes, relationships, and the zip itself (OPC).
 */

export const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export const BODY_FONT = 'Times New Roman'
export const CJK_FONT = 'SimSun'
export const MONO_FONT = 'Courier New'

/**
 * Named styles, so that a journal's template can be applied by restyling.
 * `size` is the body size in points; sizes below are half-points.
 */
function stylesXml({ size, cjk, lang, eastAsia }) {
  const body = Math.round(size * 2)
  const small = body - 2
  const paragraph = (id, name, { based = 'Normal', next, pPr = '', rPr = '', quick = true } = {}) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${based ? `<w:basedOn w:val="${based}"/>` : ''}${next ? `<w:next w:val="${next}"/>` : ''}${quick ? '<w:qFormat/>' : ''}${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`
  const character = (id, name, rPr) => `<w:style w:type="character" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="DefaultParagraphFont"/><w:rPr>${rPr}</w:rPr></w:style>`
  const sz = half => `<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`
  const mono = `<w:rFonts w:ascii="${MONO_FONT}" w:hAnsi="${MONO_FONT}" w:cs="${MONO_FONT}"/>`
  const heading = (level, half, extra = '') => paragraph(`Heading${level}`, `heading ${level}`, {
    next: 'Normal', pPr: `<w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="120"/><w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="${level - 1}"/>`, rPr: `<w:b/><w:bCs/>${extra}${sz(half)}`,
  })
  return `${HEAD}<w:styles ${NS}>`
    + `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${BODY_FONT}" w:hAnsi="${BODY_FONT}" w:eastAsia="${CJK_FONT}" w:cs="${BODY_FONT}"/>${sz(body)}<w:lang w:val="${lang}" w:eastAsia="${eastAsia}" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>`
    + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:jc w:val="both"/>${cjk ? `<w:ind w:firstLine="${Math.round(size * 40)}"/>` : ''}</w:pPr></w:style>`
    + '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>'
    + '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>'
    + '<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/></w:style>'
    + paragraph('Title', 'Title', { next: 'Author', pPr: '<w:keepNext/><w:spacing w:before="240" w:after="180"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>', rPr: sz(Math.round(body * 1.6)) })
    + paragraph('Author', 'Author', { next: 'Normal', pPr: '<w:spacing w:after="120"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>', rPr: sz(body + 2) })
    + paragraph('Date', 'Date', { next: 'Normal', pPr: '<w:spacing w:after="240"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>' })
    + paragraph('AbstractTitle', 'Abstract Title', { next: 'Abstract', pPr: '<w:keepNext/><w:spacing w:before="240" w:after="60"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>', rPr: '<w:b/><w:bCs/>' })
    + paragraph('Abstract', 'Abstract', { pPr: '<w:ind w:left="567" w:right="567"/>', rPr: sz(small) })
    + paragraph('TOCHeading', 'TOC Heading', { next: 'Normal', pPr: '<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>', rPr: `<w:b/><w:bCs/>${sz(body + 6)}` })
    + heading(1, body + 6) + heading(2, body + 2) + heading(3, body, '<w:i/><w:iCs/>') + heading(4, body, '<w:i/><w:iCs/>')
    + paragraph('Caption', 'caption', { next: 'Normal', pPr: '<w:spacing w:before="60" w:after="200"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>', rPr: sz(small) })
    + paragraph('Figure', 'Figure', { next: 'Caption', pPr: '<w:keepNext/><w:spacing w:before="200" w:after="60"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>' })
    + paragraph('Equation', 'Equation', { next: 'Normal', pPr: '<w:spacing w:before="120" w:after="120"/><w:ind w:firstLine="0"/><w:jc w:val="center"/>' })
    + paragraph('TableText', 'Table Text', { pPr: '<w:spacing w:before="20" w:after="20" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>', rPr: sz(small) })
    + paragraph('ListParagraph', 'List Paragraph', { pPr: '<w:spacing w:after="60"/><w:ind w:firstLine="0"/><w:contextualSpacing/>' })
    + paragraph('Quote', 'Quote', { pPr: '<w:ind w:left="567" w:right="567" w:firstLine="0"/>' })
    + paragraph('Code', 'Code', { pPr: '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>', rPr: `${mono}${sz(small - 2)}<w:noProof/>` })
    + paragraph('Algorithm', 'Algorithm', { pPr: '<w:spacing w:after="0" w:line="252" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>', rPr: sz(small) })
    + paragraph('FootnoteText', 'footnote text', { pPr: '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/>', rPr: sz(small - 2), quick: false })
    + paragraph('TableofFigures', 'table of figures', { pPr: '<w:spacing w:after="40"/><w:ind w:left="567" w:hanging="567" w:firstLine="0"/><w:jc w:val="left"/>', quick: false })
    + paragraph('Bibliography', 'Bibliography', { pPr: '<w:spacing w:after="60"/><w:ind w:left="454" w:hanging="454"/>', rPr: sz(small) })
    + character('FootnoteReference', 'footnote reference', '<w:vertAlign w:val="superscript"/>')
    + character('Hyperlink', 'Hyperlink', '<w:color w:val="0563C1"/><w:u w:val="single"/>')
    + character('VerbatimChar', 'Verbatim Char', mono)
    + character('LaTeXSource', 'LaTeX Source', `${mono}<w:color w:val="9C5700"/><w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/>`)
    + '</w:styles>'
}

/** List definitions: abstract 0 bullets, abstract 1 numbers (1. (a) i. A.), and one instance per list so that each restarts. */
function numberingXml(lists) {
  const bullets = ['•', '–', '∗', '·']
  const ordered = [['decimal', '%1.'], ['lowerLetter', '(%2)'], ['lowerRoman', '%3.'], ['upperLetter', '%4.']]
  const level = (index, format, text) => `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${attr(text)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (index + 1) - 240}" w:hanging="360"/></w:pPr></w:lvl>`
  const levels = kind => Array.from({ length: 9 }, (unused, index) => kind === 'bullet'
    ? level(index, 'bullet', bullets[Math.min(index, 3)])
    : level(index, ordered[Math.min(index, 3)][0], ordered[Math.min(index, 3)][1].replace(/%\d/, `%${index + 1}`))).join('')
  return `${HEAD}<w:numbering ${NS}>`
    + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels('bullet')}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${levels('ordered')}</w:abstractNum>`
    + lists.map(list => {
      // The list's own level is redefined: numbering starts again, and the marker is that of its depth among lists of its kind.
      const depth = Math.min(list.depth ?? list.level, 3)
      const own = list.ordered ? level(list.level, ordered[depth][0], ordered[depth][1].replace(/%\d/, `%${list.level + 1}`)) : level(list.level, 'bullet', bullets[depth])
      return `<w:num w:numId="${list.id}"><w:abstractNumId w:val="${list.ordered ? 1 : 0}"/><w:lvlOverride w:ilvl="${list.level}">${list.ordered ? '<w:startOverride w:val="1"/>' : ''}${own}</w:lvlOverride></w:num>`
    }).join('')
    + '</w:numbering>'
}

const settingsXml = (lang, eastAsia) => `${HEAD}<w:settings ${NS}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>`
  + '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>'
  + '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>'
  + '<m:mathPr><m:mathFont m:val="Cambria Math"/><m:brkBin m:val="before"/><m:brkBinSub m:val="--"/><m:smallFrac m:val="0"/><m:dispDef/><m:lMargin m:val="0"/><m:rMargin m:val="0"/><m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/><m:intLim m:val="subSup"/><m:naryLim m:val="undOvr"/></m:mathPr>'
  + `<w:themeFontLang w:val="${lang}" w:eastAsia="${eastAsia}"/><w:decimalSymbol w:val="."/><w:listSeparator w:val=","/></w:settings>`

function footnotesXml(notes) {
  const separator = (id, type, mark) => `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><${mark}/></w:r></w:p></w:footnote>`
  return `${HEAD}<w:footnotes ${NS}>${separator(-1, 'separator', 'w:separator')}${separator(0, 'continuationSeparator', 'w:continuationSeparator')}${notes.map((xml, index) => `<w:footnote w:id="${index + 1}">${xml}</w:footnote>`).join('')}</w:footnotes>`
}

const relsXml = items => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(item => `<Relationship Id="${item.id}" Type="${item.type}" Target="${attr(item.target)}"${item.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`

/**
 * Zip the package. `body` is the content of <w:body> (with its sectPr),
 * `footnotes` the content of each footnote, `lists` the list instances,
 * `media` the embedded images, `links` external hyperlinks per part.
 */
export function packDocx({ body, footnotes = [], lists = [], media = [], links = { document: [], footnotes: [] }, meta = {}, size = 11, cjk = false }) {
  // Latin text keeps a Latin language even in a Chinese document: with zh-CN Word would set its letters and digits in the East Asian font.
  const asian = /^(zh|ja|ko)/.test(meta.lang ?? '')
  const lang = asian || !meta.lang ? 'en-US' : meta.lang
  const eastAsia = asian ? meta.lang : 'zh-CN'
  const extensions = new Set(media.map(item => item.name.split('.').pop()))
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + [...extensions].map(extension => `<Default Extension="${extension}" ContentType="image/${extension === 'jpg' ? 'jpeg' : extension}"/>`).join('')
    + `<Override PartName="/word/document.xml" ContentType="${MIME}.main+xml"/>`
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
    + '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>'
    + '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'
  const root = relsXml([
    { id: 'rId1', type: `${REL}/officeDocument`, target: 'word/document.xml' },
    { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' },
    { id: 'rId3', type: `${REL}/extended-properties`, target: 'docProps/app.xml' },
  ])
  const linkRels = list => list.map(link => ({ id: link.id, type: `${REL}/hyperlink`, target: link.target, external: true }))
  const mediaRels = part => media.filter(item => item.part === part).map(item => ({ id: item.id, type: `${REL}/image`, target: `media/${item.name}` }))
  const documentRels = relsXml([
    { id: 'rIdStyles', type: `${REL}/styles`, target: 'styles.xml' },
    { id: 'rIdNumbering', type: `${REL}/numbering`, target: 'numbering.xml' },
    { id: 'rIdSettings', type: `${REL}/settings`, target: 'settings.xml' },
    { id: 'rIdFootnotes', type: `${REL}/footnotes`, target: 'footnotes.xml' },
    ...mediaRels('document'), ...linkRels(links.document ?? []),
  ])
  const core = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title ?? '')}</dc:title><dc:creator>${esc(meta.author ?? '')}</dc:creator>${meta.created ? `<dcterms:created xsi:type="dcterms:W3CDTF">${esc(meta.created)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${esc(meta.created)}</dcterms:modified>` : ''}</cp:coreProperties>`
  const app = `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Miraleaf</Application></Properties>`
  const files = {
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(root),
    'docProps/core.xml': strToU8(core),
    'docProps/app.xml': strToU8(app),
    'word/document.xml': strToU8(`${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8(documentRels),
    'word/styles.xml': strToU8(stylesXml({ size, cjk, lang, eastAsia })),
    'word/numbering.xml': strToU8(numberingXml(lists)),
    'word/settings.xml': strToU8(settingsXml(lang, eastAsia)),
    'word/footnotes.xml': strToU8(footnotesXml(footnotes)),
    'word/_rels/footnotes.xml.rels': strToU8(relsXml([...mediaRels('footnotes'), ...linkRels(links.footnotes ?? [])])),
  }
  // Images are compressed already: stored as they are.
  for (const item of media) files[`word/media/${item.name}`] = [item.bytes, { level: 0 }]
  return zipSync(files, { level: 6, mtime: new Date('2024-01-01T00:00:00') })
}
