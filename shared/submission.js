/**
 * Submission checks: a journal's limits and required statements as a profile,
 * and the findings a project gives against it — word limits, statements,
 * figure files, references that point nowhere, markers left in the text.
 * Works on the analysis of shared/wordcount.js. Pure functions.
 *
 * A preset holds only limits read on the journal's own author guidelines,
 * with the page and the day it was read. Anything else is the user's own
 * "custom" profile.
 */
import { detectLayout, dimension } from './texdoc.js'
import { STATEMENTS, countText, summarize } from './wordcount.js'

/* ------------------------------- profiles ------------------------------ */

/** Every limit a profile can set. `count` reads the number it is compared with from the counts. */
export const LIMITS = [
  { key: 'abstractWords', zh: '摘要词数', en: 'Abstract words', count: counts => counts.abstract?.words, needs: 'abstract' },
  { key: 'abstractChars', zh: '摘要字符数', en: 'Abstract characters', count: counts => counts.abstract?.chars, needs: 'abstract' },
  { key: 'mainWords', zh: '正文词数', en: 'Main text words', count: counts => counts.body.words },
  { key: 'totalWords', zh: '摘要 + 正文词数', en: 'Abstract + main text words', count: counts => (counts.abstract?.words ?? 0) + counts.body.words },
  { key: 'titleChars', zh: '标题字符数', en: 'Title characters', count: counts => counts.title?.chars, needs: 'title' },
  { key: 'keywordsMin', zh: '关键词下限', en: 'Keywords, at least', count: counts => counts.keywords?.count ?? 0, min: true },
  { key: 'keywordsMax', zh: '关键词上限', en: 'Keywords, at most', count: counts => counts.keywords?.count ?? 0 },
  { key: 'references', zh: '参考文献数', en: 'References', count: counts => counts.references },
  { key: 'figuresTables', zh: '图表总数', en: 'Figures + tables', count: counts => counts.figures + counts.tables },
  { key: 'figures', zh: '图数', en: 'Figures', count: counts => counts.figures },
  { key: 'tables', zh: '表数', en: 'Tables', count: counts => counts.tables },
  { key: 'captionWords', zh: '单个图表标题词数', en: 'Words per caption', count: counts => counts.longestCaption?.words ?? 0 },
  // Not counted from the source: the pages of the last PDF someone compiled (`counts.pages`, given by the caller).
  { key: 'pages', zh: '页数', en: 'Pages', count: counts => counts.pages?.count, needs: 'pages' },
]
/** What is said when a limit has nothing to be compared with. */
const MISSING = { abstract: ['没有找到摘要', 'No abstract found'], title: ['没有找到标题', 'No title found'], pages: ['还没有编译出 PDF，页数未知', 'Not compiled yet: the page count is unknown'] }
const LIMIT_KEYS = new Set(LIMITS.map(limit => limit.key))
export const STATEMENT_KEYS = Object.keys(STATEMENTS)
export const FIGURE_FORMATS = ['pdf', 'eps', 'tiff', 'png', 'jpg', 'svg']

const emptyProfile = () => ({ preset: 'custom', limits: {}, soft: [], partial: [], statements: [], figures: { formats: [], minDpi: null, maxMb: null }, structuredAbstract: [], anonymous: false })

/**
 * Journals' own rules, each read on the page in `source` on the day in `checked`.
 * `soft` limits are what the journal calls typical or ideal: exceeding them warns.
 * `partial` limits compare only part of what the journal counts (see `note`).
 */
export const PRESETS = [
  {
    id: 'plos-one', name: 'PLOS ONE', checked: '2026-11-22',
    source: ['https://journals.plos.org/plosone/s/submission-guidelines', 'https://journals.plos.org/plosone/s/figures'],
    note: { zh: '资助、利益冲突和数据可用性声明填在投稿系统里，不写进稿件；图片单独上传。', en: 'Funding, competing interests and data availability are entered in the submission form, not in the manuscript; figures are uploaded as separate files.' },
    profile: { limits: { abstractWords: 300, titleChars: 250 }, figures: { formats: ['tiff', 'eps'], minDpi: 300, maxMb: 10 } },
  },
  {
    id: 'nature', name: 'Nature (Article)', checked: '2026-11-22',
    source: ['https://www.nature.com/nature/for-authors/formatting-guide'],
    note: { zh: '正文篇幅、图表数和参考文献数是期刊给出的典型值；字数不含标题、作者、致谢和参考文献。', en: 'Text length, display items and references are the journal\'s typical figures; its word count leaves out title, authors, acknowledgements and references.' },
    profile: {
      limits: { abstractWords: 200, totalWords: 4300, titleChars: 75, references: 50, figuresTables: 6, captionWords: 299 }, soft: ['abstractWords', 'totalWords', 'references', 'figuresTables'],
      statements: ['dataAvailability', 'authorContributions', 'competingInterests'],
    },
  },
  {
    id: 'ieee-journal', name: 'IEEE journals', checked: '2026-11-22',
    source: ['https://journals.ieeeauthorcenter.ieee.org/create-your-ieee-journal-article/create-the-text-of-your-article/structure-your-article/'],
    note: { zh: 'IEEE 作者中心对期刊文章的通用要求；各刊另有自己的篇幅规定。', en: 'The IEEE Author Center\'s general rule for journal articles; each journal sets its own length limits.' },
    profile: { limits: { abstractWords: 250 } },
  },
  {
    id: 'prl', name: 'Physical Review Letters', checked: '2026-11-22',
    source: ['https://journals.aps.org/prl/info/infoL.html'],
    note: { zh: 'PRL 的篇幅还把公式、图和表折算成词数，这里只数了正文文字，所以是下限。', en: 'PRL\'s length also counts equations, figures and tables as word equivalents; only the text is counted here, so this is a lower bound.' },
    profile: { limits: { abstractChars: 600, mainWords: 3750 }, partial: ['mainWords'] },
  },
  {
    id: 'aer', name: 'American Economic Review', checked: '2026-11-22',
    source: ['https://www.aeaweb.org/journals/aer/submissions'],
    note: { zh: '稿件需匿名：作者、单位和致谢脚注放在单独的标题页里。', en: 'Manuscripts are anonymized: authors, affiliations and the acknowledgement footnote go on a separate title page.' },
    profile: { limits: { abstractWords: 100 }, anonymous: true },
  },
]

const positive = value => { const number = Math.round(Number(value)); return Number.isFinite(number) && number >= 1 && number < 1e7 ? number : null }
const list = value => Array.isArray(value) ? value : []

/** Only known keys, numbers that make sense, everything in one fixed order (so two equal profiles are equal as JSON). */
function canonical(input) {
  const profile = emptyProfile()
  if (!input || typeof input !== 'object') return profile
  for (const { key } of LIMITS) if (positive(input.limits?.[key]) !== null) profile.limits[key] = positive(input.limits[key])
  profile.soft = LIMITS.map(limit => limit.key).filter(key => list(input.soft).includes(key) && profile.limits[key] !== undefined)
  profile.partial = LIMITS.map(limit => limit.key).filter(key => list(input.partial).includes(key) && profile.limits[key] !== undefined)
  profile.statements = STATEMENT_KEYS.filter(key => list(input.statements).includes(key))
  const figures = input.figures ?? {}
  const formats = list(figures.formats).map(item => String(item).toLowerCase().replace(/^jpeg$/, 'jpg').replace(/^tif$/, 'tiff'))
  profile.figures.formats = FIGURE_FORMATS.filter(format => formats.includes(format))
  profile.figures.minDpi = positive(figures.minDpi)
  const megabytes = Number(figures.maxMb)
  profile.figures.maxMb = Number.isFinite(megabytes) && megabytes > 0 && megabytes < 10000 ? Math.round(megabytes * 10) / 10 : null
  const heads = Array.isArray(input.structuredAbstract) ? input.structuredAbstract : String(input.structuredAbstract ?? '').split(/[,;，；\n]/)
  profile.structuredAbstract = [...new Set(heads.map(item => String(item).trim()).filter(item => item && item.length <= 40))].slice(0, 8)
  profile.anonymous = Boolean(input.anonymous)
  return profile
}

/** The profile a preset stands for. */
export function presetProfile(id) {
  const preset = PRESETS.find(item => item.id === id)
  return preset ? { ...canonical(preset.profile), preset: preset.id } : emptyProfile()
}

/** A profile as stored. A preset someone changed becomes "custom". */
export function normalizeProfile(input) {
  const profile = canonical(input)
  const preset = PRESETS.find(item => item.id === input?.preset)
  if (preset && JSON.stringify(canonical(preset.profile)) === JSON.stringify(profile)) profile.preset = preset.id
  return profile
}

/** Presets as the UI lists them. */
export const presetList = () => PRESETS.map(preset => ({ id: preset.id, name: preset.name, source: preset.source, checked: preset.checked, note: preset.note, profile: presetProfile(preset.id) }))

/* -------------------------------- images ------------------------------- */

const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length))

/** The density an EXIF block declares (dots per inch), or null: `start` is its TIFF header, `end` the end of the block. */
function exifDensity(view, start, end) {
  const little = view.getUint16(start) === 0x4949
  if (!little && view.getUint16(start) !== 0x4d4d) return null
  const ifd = start + view.getUint32(start + 4, little)
  if (ifd + 2 > end) return null
  let unit = 2
  let resolution = null
  for (let k = 0, entries = view.getUint16(ifd, little); k < entries && ifd + 14 + k * 12 <= end; k += 1) {
    const at = ifd + 2 + k * 12
    const tag = view.getUint16(at, little)
    if (tag === 296) unit = view.getUint16(at + 8, little)
    else if (tag === 282 && view.getUint16(at + 2, little) === 5) {
      const value = start + view.getUint32(at + 8, little)
      if (value + 8 <= end) { const denominator = view.getUint32(value + 4, little); resolution = denominator ? view.getUint32(value, little) / denominator : null }
    }
  }
  if (!(resolution > 1)) return null
  return unit === 3 ? Math.round(resolution * 2.54) : unit === 2 ? Math.round(resolution) : null
}

/**
 * A PDF that is one bitmap filling its page (a screenshot or a scan saved as
 * PDF, a PNG converted for pdfLaTeX): `{ width, height, pageWidth }` — the
 * bitmap's pixels and the page's width in PDF points — or null. Judged only
 * when that is plain to see: one page, one image (masks apart) whose shape is
 * the page's. A plot with a picture inside it, or a file whose page objects
 * cannot be read, is left as the vector figure it claims to be. `inflate`
 * (zlib's, when the caller has one) opens the object streams newer writers
 * keep page objects in.
 */
function pdfBitmap(data, inflate) {
  if (data.length > 64 * 1024 * 1024) return null
  let text = new TextDecoder('latin1').decode(data)
  if (inflate && /\/Type\s*\/ObjStm/.test(text)) {
    for (const match of text.matchAll(/<<(?:[^<>]|<<[^<>]*>>)*\/Type\s*\/ObjStm(?:[^<>]|<<[^<>]*>>)*>>\s*stream\r?\n/g)) {
      const from = match.index + match[0].length
      const stated = Number(match[0].match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/)?.[1])
      const to = stated ? from + stated : text.indexOf('endstream', from)
      if (to <= from || !/\/FlateDecode/.test(match[0])) continue
      try { text += `\n${new TextDecoder('latin1').decode(inflate(data.subarray(from, to)))}` } catch { /* not readable: its objects stay unseen */ }
    }
  }
  const pages = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0
  if (pages !== 1) return null
  const box = (text.match(/\/CropBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/) ?? text.match(/\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/))?.slice(1).map(Number)
  if (!box) return null
  const [pageWidth, pageHeight] = [box[2] - box[0], box[3] - box[1]]
  if (!(pageWidth > 0 && pageHeight > 0)) return null
  // Image dictionaries are never inside object streams (they are streams themselves), so they are in the file as written.
  const masks = new Set([...text.matchAll(/\/(?:SMask|Mask)\s+(\d+)\s+\d+\s+R/g)].map(match => match[1]))
  const images = []
  for (const match of text.matchAll(/(\d+)\s+\d+\s+obj\s*(<<(?:[^<>]|<<[^<>]*>>)*>>)\s*stream/g)) {
    const dictionary = match[2]
    if (!/\/Subtype\s*\/Image/.test(dictionary) || /\/ImageMask\s+true/.test(dictionary) || masks.has(match[1])) continue
    const [width, height] = [Number(dictionary.match(/\/Width\s+(\d+)/)?.[1]), Number(dictionary.match(/\/Height\s+(\d+)/)?.[1])]
    if (width > 0 && height > 0) images.push({ width, height })
  }
  if (images.length !== 1) return null
  const [image] = images
  // The page may be the bitmap turned on its side.
  const shape = image.width / image.height
  const fits = ratio => Math.abs(shape / ratio - 1) < 0.03
  if (fits(pageWidth / pageHeight)) return { ...image, pageWidth }
  return null
}

/**
 * What a figure file is, from its first bytes: format, pixel size and the
 * density it declares. Vector formats have no pixels — except a PDF that is
 * a single bitmap, which carries it as `bitmap` (see `pdfBitmap`; `inflate`
 * is passed on to it). Null when unknown.
 */
export function imageInfo(bytes, name = '', { inflate } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? [])
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const extension = String(name).split('.').pop().toLowerCase()
  try {
    if (data.length >= 24 && data[0] === 0x89 && ascii(data, 1, 3) === 'PNG') {
      const info = { format: 'png', width: view.getUint32(16), height: view.getUint32(20), dpi: null }
      for (let at = 8; at + 12 <= data.length;) {
        const length = view.getUint32(at)
        const type = ascii(data, at + 4, 4)
        if (type === 'pHYs' && at + 17 <= data.length && data[at + 16] === 1) info.dpi = Math.round(view.getUint32(at + 8) * 0.0254)
        if (type === 'IDAT' || type === 'IEND') break
        at += 12 + length
      }
      return info
    }
    if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
      const info = { format: 'jpg', width: null, height: null, dpi: null }
      for (let at = 2; at + 9 < data.length;) {
        if (data[at] !== 0xff) { at += 1; continue }
        const marker = data[at + 1]
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { at += marker === 0xff ? 1 : 2; continue }
        const length = view.getUint16(at + 2)
        if (marker === 0xe0 && ascii(data, at + 4, 4) === 'JFIF') {
          const units = data[at + 11]
          const density = view.getUint16(at + 12)
          if (units === 1 && density > 1) info.dpi = density
          else if (units === 2 && density > 1) info.dpi = Math.round(density * 2.54)
        }
        // Cameras and Photoshop declare it in EXIF instead (a TIFF header inside APP1): XResolution with its unit.
        if (marker === 0xe1 && !info.dpi && ascii(data, at + 4, 4) === 'Exif' && at + 18 <= data.length) info.dpi = exifDensity(view, at + 10, Math.min(data.length, at + 2 + length))
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          info.height = view.getUint16(at + 5)
          info.width = view.getUint16(at + 7)
          return info
        }
        if (marker === 0xda) break
        at += 2 + length
      }
      return info.width ? info : { ...info, partial: true }
    }
    if (data.length >= 8 && (ascii(data, 0, 4) === 'II*\0' || ascii(data, 0, 4) === 'MM\0*')) {
      const little = data[0] === 0x49
      const info = { format: 'tiff', width: null, height: null, dpi: null }
      const ifd = view.getUint32(4, little)
      if (ifd + 2 > data.length) return { ...info, partial: true }
      const entries = view.getUint16(ifd, little)
      let unit = 2
      let resolution = null
      for (let k = 0; k < entries && ifd + 14 + k * 12 <= data.length; k += 1) {
        const at = ifd + 2 + k * 12
        const tag = view.getUint16(at, little)
        const type = view.getUint16(at + 2, little)
        const value = type === 3 ? view.getUint16(at + 8, little) : view.getUint32(at + 8, little)
        if (tag === 256) info.width = value
        else if (tag === 257) info.height = value
        else if (tag === 296) unit = value
        else if (tag === 282 && type === 5 && value + 8 <= data.length) { const denominator = view.getUint32(value + 4, little); resolution = denominator ? view.getUint32(value, little) / denominator : null }
      }
      if (resolution && unit === 2) info.dpi = Math.round(resolution)
      else if (resolution && unit === 3) info.dpi = Math.round(resolution * 2.54)
      return info.width ? info : { ...info, partial: true }
    }
    if (data.length >= 10 && ascii(data, 0, 3) === 'GIF') return { format: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true), dpi: null }
    if (data.length >= 26 && ascii(data, 0, 2) === 'BM') return { format: 'bmp', width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)), dpi: null }
    if (data.length >= 12 && ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 4) === 'WEBP') return { format: 'webp', width: null, height: null, dpi: null }
    if (data.length >= 5 && ascii(data, 0, 5) === '%PDF-') {
      let bitmap = null
      try { bitmap = pdfBitmap(data, inflate) } catch { /* a file that cannot be read this way is a vector figure, as before */ }
      return { format: 'pdf', vector: true, ...(bitmap ? { bitmap } : {}) }
    }
    if (data.length >= 4 && (ascii(data, 0, 4) === '%!PS' || (data[0] === 0xc5 && data[1] === 0xd0 && data[2] === 0xd3 && data[3] === 0xc6))) return { format: 'eps', vector: true }
    const head = ascii(data, 0, Math.min(data.length, 400))
    if (/<svg[\s>]/i.test(head) || (extension === 'svg' && /^\s*<\?xml/.test(head))) return { format: 'svg', vector: true }
  } catch { /* a truncated header: fall through to the extension */ }
  const byExtension = { png: 'png', jpg: 'jpg', jpeg: 'jpg', tif: 'tiff', tiff: 'tiff', gif: 'gif', bmp: 'bmp', webp: 'webp', pdf: 'pdf', eps: 'eps', ps: 'eps', svg: 'svg' }[extension]
  return byExtension ? { format: byExtension, vector: ['pdf', 'eps', 'svg'].includes(byExtension) || undefined, partial: true } : null
}

const formatOf = path => ({ png: 'png', jpg: 'jpg', jpeg: 'jpg', tif: 'tiff', tiff: 'tiff', gif: 'gif', bmp: 'bmp', webp: 'webp', pdf: 'pdf', eps: 'eps', ps: 'eps', svg: 'svg', mps: 'mps' }[String(path).split('.').pop().toLowerCase()] ?? null)
const FORMAT_NAME = { png: 'PNG', jpg: 'JPEG', tiff: 'TIFF', gif: 'GIF', bmp: 'BMP', webp: 'WebP', pdf: 'PDF', eps: 'EPS', svg: 'SVG', mps: 'MetaPost' }
const ENGINE_NAME = { pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' }
/** What \includegraphics takes, and in which order it tries extensions when none is given. */
const INCLUDABLE = {
  pdflatex: ['pdf', 'png', 'jpg', 'jpeg', 'mps'],
  lualatex: ['pdf', 'png', 'jpg', 'jpeg', 'mps'],
  xelatex: ['pdf', 'eps', 'ps', 'png', 'jpg', 'jpeg', 'bmp'],
}

const normalizePath = path => {
  const parts = []
  for (const part of String(path).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}
const dirOf = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''

/**
 * The project file each \includegraphics of an analysis loads: `path` when
 * the engine can include it, `other` when a file of that name exists in a
 * format it cannot. `files` is the project's file list ({ path, size }).
 */
export function resolveGraphics(analysis, files, engine = 'pdflatex') {
  const byPath = new Map(files.map(file => [file.path, file]))
  const lower = new Map(files.map(file => [file.path.toLowerCase(), file.path]))
  const extensions = INCLUDABLE[engine] ?? INCLUDABLE.pdflatex
  const mainDir = dirOf(analysis.main)
  const roots = [...new Set(['', mainDir, ...analysis.graphicsPath.map(dir => normalizePath(mainDir + dir) + '/'), ...analysis.graphicsPath.map(dir => normalizePath(dir) + '/')].map(dir => dir === '/' ? '' : dir))]
  return analysis.graphics.map(graphic => {
    const name = graphic.file.replace(/^"|"$/g, '') + (graphic.svg && !/\.svg$/i.test(graphic.file) ? '.svg' : '')
    const hasExtension = /\.[a-zA-Z0-9]{2,4}$/.test(name) && formatOf(name) !== null
    const bases = [...roots, dirOf(graphic.path)]
    let found = null
    let other = null
    for (const base of bases) {
      const stem = normalizePath(base + name)
      if (hasExtension) {
        const exact = byPath.has(stem) ? stem : lower.get(stem.toLowerCase())
        if (exact) { if (graphic.svg || extensions.includes(exact.split('.').pop().toLowerCase())) found ??= exact; else other ??= exact }
      } else {
        for (const extension of extensions) { const exact = byPath.has(`${stem}.${extension}`) ? `${stem}.${extension}` : lower.get(`${stem}.${extension}`.toLowerCase()); if (exact) { found ??= exact; break } }
        if (!found) for (const file of files) if (file.path.toLowerCase().startsWith(`${stem.toLowerCase()}.`) && formatOf(file.path)) { other ??= file.path; break }
      }
      if (found) break
    }
    return { graphic, path: found, other: found ? null : other, size: byPath.get(found ?? other)?.size ?? null }
  })
}

/** A LaTeX length as TeX points: "0.8\linewidth", "8cm", "\columnwidth". */
function lengthPt(value, widths) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const relative = text.match(/^(-?\d*\.?\d*)\s*\\(linewidth|columnwidth|textwidth|hsize|paperwidth|textheight|paperheight)\b/)
  if (relative) return (relative[1] === '' ? 1 : Number(relative[1])) * (widths[relative[2]] ?? widths.linewidth)
  return dimension(text, widths.em ?? 10)
}

function options(text) {
  const out = {}
  let depth = 0
  let part = ''
  const push = () => { const at = part.indexOf('='); if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim(); else if (part.trim()) out[part.trim()] = true; part = '' }
  for (const c of String(text ?? '')) {
    if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    if (c === ',' && depth <= 0) push()
    else part += c
  }
  push()
  return out
}

/** The width a raster image is printed at (TeX points) and the resolution that gives. */
export function printedSize(graphic, info, layout) {
  if (!info?.width || !info?.height) return null
  const widths = { textwidth: layout.textwidth, columnwidth: layout.columnwidth, hsize: layout.columnwidth, paperwidth: layout.paperwidth, textheight: layout.textheight, paperheight: layout.paperheight, em: layout.em }
  const base = graphic.wide ? layout.textwidth : layout.columnwidth
  widths.linewidth = graphic.container ? (lengthPt(graphic.container, { ...widths, linewidth: base }) ?? base) : base
  const set = options(graphic.options)
  const natural = info.width / (info.dpi || 72) * 72.27
  let width = lengthPt(set.width, widths)
  if (!width && set.height) { const height = lengthPt(set.height, { ...widths, linewidth: widths.textheight }); if (height) width = height * info.width / info.height }
  if (!width && set.scale && Number(set.scale) > 0) width = natural * Number(set.scale)
  if (!width && (set.width || set.height)) return null
  if (!width) width = natural
  if (!(width > 0)) return null
  return { widthPt: width, dpi: Math.round(info.width / (width / 72.27)), stated: Boolean(set.width || set.height || set.scale) }
}

/* -------------------------------- checks ------------------------------- */

const both = (zh, en) => ({ zh, en })
const ORDER = { error: 0, warn: 1, info: 2, ok: 3 }
const bibKeys = text => { const keys = []; for (const match of String(text).matchAll(/@(\w+)\s*\{\s*([^,\s]+)\s*,/g)) if (!/^(comment|string|preamble)$/i.test(match[1])) keys.push(match[2]); return keys }

/** Counts plus what the limits compare: references, the longest caption. */
export function submissionCounts(analysis, texts = {}) {
  const counts = summarize(analysis)
  const bib = bibliography(analysis, texts)
  const cited = new Set([...analysis.cites.map(cite => cite.key), ...analysis.nocite])
  counts.references = analysis.bibItems.length ? analysis.bibItems.length : analysis.nociteAll ? bib.keys.size : cited.size
  const captions = analysis.floats.flatMap(float => float.captions)
  const longest = captions.reduce((best, caption) => !best || caption.words > best.words ? caption : best, null)
  counts.longestCaption = longest ? { words: longest.words, path: longest.path, line: longest.line } : null
  return counts
}

/** The .bib files a document reads and the keys they define. */
function bibliography(analysis, texts) {
  const paths = Object.keys(texts)
  const mainDir = dirOf(analysis.main)
  const named = []
  const missing = []
  for (const name of new Set(analysis.bibFiles)) {
    const file = name.endsWith('.bib') ? name : `${name}.bib`
    const found = [normalizePath(mainDir + file), normalizePath(file)].find(path => typeof texts[path] === 'string') ?? paths.find(path => path.endsWith(`/${file}`))
    if (found) named.push(found)
    else missing.push(file)
  }
  const used = named.length ? named : paths.filter(path => path.endsWith('.bib'))
  const keys = new Set()
  for (const path of used) for (const key of bibKeys(texts[path])) keys.add(key)
  return { files: used, missing, keys }
}

/**
 * Findings of a project against a profile.
 * `files`: the project's files ({ path, size }); `images`: project path →
 * imageInfo for the figure files; `texts`: path → text of every text file.
 */
// `ai`: what the project's AI-use record holds ({ accepted, events }; lib/aiuse.mjs), or null where nothing is recorded.
export function checkSubmission({ analysis, profile: given, files = [], images = {}, texts = {}, engine = 'pdflatex', pages = null, ai = null, extra = [] }) {
  const profile = normalizeProfile(given)
  const counts = submissionCounts(analysis, texts)
  // `pages`: { count, stale } of the last compiled PDF, `stale` when the project changed after it; null when there is none.
  counts.pages = pages && Number.isFinite(pages.count) ? { count: pages.count, stale: Boolean(pages.stale) } : null
  const findings = []
  const push = (id, level, label, detail, where) => findings.push({ id, level, label, ...(detail ? { detail } : {}), ...(where?.path ? { path: where.path, line: where.line ?? 1 } : {}) })
  const number = value => Number(value).toLocaleString('en-US')

  // Limits.
  for (const limit of LIMITS) {
    const max = profile.limits[limit.key]
    if (max === undefined) continue
    const label = both(limit.zh, limit.en)
    const where = limit.key.startsWith('abstract') ? counts.abstract : limit.key === 'titleChars' ? counts.title : limit.key.startsWith('keywords') ? counts.keywords : limit.key === 'captionWords' ? counts.longestCaption : null
    if (limit.needs && !counts[limit.needs]) { push(`limit.${limit.key}`, 'warn', label, both(...MISSING[limit.needs])); continue }
    // A paper with two abstracts (a Chinese and an English one) has each of them held to the limit, not only the first.
    if ((limit.key === 'abstractWords' || limit.key === 'abstractChars') && counts.abstracts?.length > 1) {
      counts.abstracts.forEach((abstract, index) => {
        const value = (limit.key === 'abstractWords' ? abstract.words : abstract.chars) ?? 0
        const ratio = `${number(value)} / ${number(max)}`
        const name = abstract.title || String(index + 1)
        push(`limit.${limit.key}${index ? `.${index + 1}` : ''}`, value > max ? (profile.soft.includes(limit.key) ? 'warn' : 'error') : 'ok', both(`${limit.zh} · ${name}`, `${limit.en} · ${name}`), both(ratio, ratio), abstract)
      })
      continue
    }
    const value = limit.count(counts) ?? 0
    const over = limit.min ? value < max : value > max
    const ratio = `${number(value)} / ${limit.min ? '≥ ' : ''}${number(max)}`
    // A page count is as old as the PDF it was read from.
    if (limit.key === 'pages' && counts.pages.stale) { push('limit.pages', over ? (profile.soft.includes('pages') ? 'warn' : 'error') : 'info', label, both(`${ratio}（上次编译后有改动）`, `${ratio} (edited since the last compile)`)); continue }
    if (over) push(`limit.${limit.key}`, profile.soft.includes(limit.key) ? 'warn' : 'error', label, both(ratio, ratio), where)
    else if (profile.partial.includes(limit.key)) push(`limit.${limit.key}`, 'info', label, both(`${ratio}（只数了文字，是下限）`, `${ratio} (text only: a lower bound)`), where)
    else push(`limit.${limit.key}`, 'ok', label, both(ratio, ratio), where)
  }

  // Statements.
  for (const key of profile.statements) {
    const found = analysis.statements.find(statement => statement.kind === key)
    const label = both(STATEMENTS[key].zh, STATEMENTS[key].en)
    if (found) push(`statement.${key}`, 'ok', label, both('已有', 'Present'), found)
    else push(`statement.${key}`, 'error', label, both('缺少这一声明', 'Statement missing'))
  }

  // AI use: suggestions from agents were accepted into the paper, and it does not say so.
  if (ai?.accepted && !profile.statements.includes('aiUse')) {
    const found = analysis.statements.find(statement => statement.kind === 'aiUse')
    const label = both(STATEMENTS.aiUse.zh, STATEMENTS.aiUse.en)
    if (found) push('statement.aiUse', 'ok', label, both('已有', 'Present'), found)
    else push('statement.aiUse', 'warn', label, both(`接受过 ${ai.accepted} 条 AI 修改，正文没有 AI 使用声明`, `${ai.accepted} AI suggestion${ai.accepted > 1 ? 's were' : ' was'} accepted; the paper has no AI-use statement`))
  }

  // Structured abstract.
  if (profile.structuredAbstract.length) {
    const text = analysis.abstract?.text ?? ''
    const heads = analysis.abstractHeads.map(head => head.toLowerCase())
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const missing = profile.structuredAbstract.filter(head => !heads.some(item => item.startsWith(head.toLowerCase())) && !new RegExp(`(^|[.。!?]\\s*)${escape(head)}\\s*[:：.—-]`, 'i').test(text))
    const label = both('结构化摘要', 'Structured abstract')
    if (!analysis.abstract) push('abstract.structure', 'warn', label, both('没有找到摘要', 'No abstract found'))
    else if (missing.length) push('abstract.structure', 'error', label, both(`缺少小标题：${missing.join('、')}`, `Missing headings: ${missing.join(', ')}`), analysis.abstract)
    else push('abstract.structure', 'ok', label, both(profile.structuredAbstract.join(' · '), profile.structuredAbstract.join(' · ')), analysis.abstract)
  }

  // Anonymous submission.
  if (profile.anonymous) {
    const label = both('匿名投稿', 'Anonymous submission')
    const authors = String(analysis.authors?.raw ?? '').replace(/\\(?:thanks|footnote|inst|email|affiliation|orcid)\s*\{[^{}]*\}/g, ' ').replace(/\\[a-zA-Z]+\*?|[{}~\\,;.&]/g, ' ').replace(/\b(anonymous|anon|authors?|submission|paper|id|under review|blind(ed)?|for review)\b|匿名|作者|\d+/gi, ' ').trim()
    const thanks = analysis.statements.find(statement => statement.kind === 'acknowledgements')
    if (authors) push('anonymous.authors', 'error', label, both('作者栏里还有名字', 'The author block still names people'), analysis.authors)
    if (thanks) push('anonymous.acknowledgements', 'error', label, both('致谢会暴露作者身份', 'Acknowledgements give the authors away'), thanks)
    if (!authors && !thanks) push('anonymous', 'ok', label, both('作者栏和致谢为空', 'No authors, no acknowledgements'))
  }

  // References that point nowhere.
  const loose = new Set()
  for (const path of new Set(analysis.files)) {
    const source = String(texts[path] ?? '')
    for (const match of source.matchAll(/\\label\s*\{([^}]+)\}|\blabel\s*=\s*\{?([^,\]}\s]+)/g)) loose.add((match[1] ?? match[2]).trim())
  }
  const external = /\\externaldocument\b/.test(analysis.preamble?.raw ?? '')
  const undefinedRefs = new Map()
  for (const ref of analysis.refs) if (!analysis.labels[ref.key] && !loose.has(ref.key) && !undefinedRefs.has(ref.key)) undefinedRefs.set(ref.key, ref)
  if (!external) for (const [key, ref] of [...undefinedRefs].slice(0, 20)) push(`ref.${key}`, 'error', both('引用了不存在的标签', 'Reference to a missing label'), both(`\\ref{${key}}`, `\\ref{${key}}`), ref)
  if (!external && undefinedRefs.size > 20) push('ref.more', 'error', both('引用了不存在的标签', 'Reference to a missing label'), both(`另有 ${undefinedRefs.size - 20} 处`, `${undefinedRefs.size - 20} more`))
  for (const duplicate of analysis.duplicateLabels.slice(0, 10)) push(`label.duplicate.${duplicate.key}`, 'warn', both('标签重复定义', 'Label defined twice'), both(`\\label{${duplicate.key}}`, `\\label{${duplicate.key}}`), duplicate)

  const bib = bibliography(analysis, texts)
  for (const file of bib.missing) push(`bib.missing.${file}`, 'error', both('找不到参考文献文件', 'Bibliography file not found'), both(file, file), analysis.bibliography)
  const known = new Set([...bib.keys, ...analysis.bibItems])
  if (analysis.cites.length && !analysis.bibliography && !analysis.bibItems.length) push('cite.nobib', 'error', both('有引用但没有参考文献列表', 'Citations but no bibliography'), both(`${analysis.cites.length} 个引用键`, `${analysis.cites.length} citation keys`), analysis.cites[0])
  else if (!bib.missing.length) {
    const unknown = analysis.cites.filter(cite => !known.has(cite.key))
    for (const cite of unknown.slice(0, 20)) push(`cite.${cite.key}`, 'error', both('引用了不存在的文献', 'Citation of a missing entry'), both(`\\cite{${cite.key}}`, `\\cite{${cite.key}}`), cite)
    if (unknown.length > 20) push('cite.more', 'error', both('引用了不存在的文献', 'Citation of a missing entry'), both(`另有 ${unknown.length - 20} 个`, `${unknown.length - 20} more`))
  }

  // Floats nobody refers to.
  const referenced = new Set(analysis.refs.map(ref => ref.key))
  const numberOf = { figure: 0, table: 0 }
  for (const float of analysis.floats) {
    if (float.type !== 'figure' && float.type !== 'table') continue
    numberOf[float.type] += 1
    const name = both(`${float.type === 'figure' ? '图' : '表'} ${numberOf[float.type]}`, `${float.type === 'figure' ? 'Figure' : 'Table'} ${numberOf[float.type]}`)
    const id = `float.${float.type}.${numberOf[float.type]}`
    if (!float.captions.length) push(`${id}.caption`, 'warn', both('图表没有标题', 'Float without a caption'), name, float)
    if (!float.labels.length) push(`${id}.label`, 'warn', both('图表没有标签，正文无法引用', 'Float without a label'), name, float)
    else if (!float.labels.some(label => referenced.has(label))) push(`${id}.unreferenced`, 'warn', both('图表在正文中没有被引用', 'Float never referred to in the text'), both(`${name.zh}（${float.labels[0]}）`, `${name.en} (${float.labels[0]})`), float)
  }

  // Figure files.
  const layout = layoutOf(analysis, texts)
  const resolved = resolveGraphics(analysis, files, engine)
  const seen = new Set()
  const offFormat = []
  const tooBig = []
  for (const item of resolved) {
    const { graphic } = item
    const shown = graphic.file
    if (!item.path && !item.other) { if (!seen.has(`missing ${shown}`)) push(`graphic.missing.${shown}`, 'error', both('找不到图片文件', 'Figure file not found'), both(shown, shown), graphic); seen.add(`missing ${shown}`); continue }
    const path = item.path ?? item.other
    const info = images[path] ?? null
    const format = info?.format ?? formatOf(path)
    if (!item.path) {
      const eps = format === 'eps' && engine !== 'xelatex'
      if (!seen.has(`format ${path}`)) {
        push(`graphic.format.${path}`, eps ? 'warn' : 'error',
          eps ? both(`${ENGINE_NAME[engine] ?? engine} 需要先把 EPS 转成 PDF`, `EPS must be converted to PDF for ${ENGINE_NAME[engine] ?? engine}`) : both(`${ENGINE_NAME[engine] ?? engine} 不能插入 ${FORMAT_NAME[format] ?? '这种格式'}`, `${ENGINE_NAME[engine] ?? engine} cannot include ${FORMAT_NAME[format] ?? 'this format'}`),
          both(path, path), graphic)
      }
      seen.add(`format ${path}`)
      continue
    }
    if (graphic.svg) {
      if (!seen.has(`svg ${path}`)) push(`graphic.svg.${path}`, 'warn', both('SVG 要靠 Inkscape 在编译时转换', 'SVG is converted by Inkscape at compile time'), both(path, path), graphic)
      seen.add(`svg ${path}`)
    }
    if (info && format && formatOf(path) && info.format !== formatOf(path) && !info.partial && !seen.has(`mismatch ${path}`)) { push(`graphic.mismatch.${path}`, 'warn', both('扩展名和文件内容不一致', 'Extension does not match the file'), both(`${path}：${FORMAT_NAME[info.format] ?? info.format}`, `${path}: ${FORMAT_NAME[info.format] ?? info.format}`), graphic); seen.add(`mismatch ${path}`) }
    if (profile.figures.formats.length && format && !profile.figures.formats.includes(format) && !seen.has(`off ${path}`)) { offFormat.push({ path, graphic }); seen.add(`off ${path}`) }
    if (profile.figures.maxMb && item.size > profile.figures.maxMb * 1024 * 1024 && !seen.has(`big ${path}`)) { tooBig.push({ path, graphic, size: item.size }); seen.add(`big ${path}`) }
    // A PDF that is one bitmap: its pixels over the width it is printed at (its page width is its natural size).
    const raster = info?.bitmap ? { width: info.bitmap.width, height: info.bitmap.height, dpi: info.bitmap.width / (info.bitmap.pageWidth / 72) } : info && !info.vector ? info : null
    if (profile.figures.minDpi && raster) {
      const printed = printedSize(graphic, raster, layout)
      const key = `dpi ${path} ${printed?.dpi}`
      if (printed && printed.dpi < profile.figures.minDpi && !seen.has(key)) {
        const inches = (printed.widthPt / 72.27).toFixed(1)
        const what = info.bitmap ? both('PDF 里是一张位图，', 'a bitmap inside the PDF, ') : both('', '')
        push(`graphic.dpi.${path}.${graphic.line}`, 'warn', both('图片分辨率不足', 'Figure resolution too low'), both(`${path}：${what.zh}${raster.width}×${raster.height} 像素，印刷宽 ${inches} 英寸 → ${printed.dpi} dpi（要求 ${profile.figures.minDpi}）`, `${path}: ${what.en}${raster.width}×${raster.height} px printed ${inches} in wide → ${printed.dpi} dpi (${profile.figures.minDpi} required)`), graphic)
      }
      seen.add(key)
    }
  }
  if (offFormat.length) {
    const names = offFormat.slice(0, 4).map(item => item.path).join(', ') + (offFormat.length > 4 ? ' …' : '')
    const wanted = profile.figures.formats.map(format => FORMAT_NAME[format] ?? format).join(' / ')
    push('graphic.formats', 'warn', both(`期刊要求图片为 ${wanted}`, `The journal takes figures as ${wanted}`), both(`${offFormat.length} 个文件不是：${names}`, `${offFormat.length} file${offFormat.length > 1 ? 's are' : ' is'} not: ${names}`), offFormat[0].graphic)
  } else if (profile.figures.formats.length && resolved.some(item => item.path)) push('graphic.formats', 'ok', both('图片格式', 'Figure formats'), both(profile.figures.formats.map(format => FORMAT_NAME[format]).join(' / '), profile.figures.formats.map(format => FORMAT_NAME[format]).join(' / ')))
  for (const item of tooBig.slice(0, 10)) push(`graphic.size.${item.path}`, 'warn', both('图片文件过大', 'Figure file too large'), both(`${item.path}：${(item.size / 1048576).toFixed(1)} MB（上限 ${profile.figures.maxMb} MB）`, `${item.path}: ${(item.size / 1048576).toFixed(1)} MB (limit ${profile.figures.maxMb} MB)`), item.graphic)
  if (profile.figures.minDpi && resolved.some(item => item.path && images[item.path] && (!images[item.path].vector || images[item.path].bitmap)) && !findings.some(finding => finding.id.startsWith('graphic.dpi.'))) push('graphic.dpi', 'ok', both('图片分辨率', 'Figure resolution'), both(`≥ ${profile.figures.minDpi} dpi`, `≥ ${profile.figures.minDpi} dpi`))

  // Markers left in the text.
  const markerLabel = { todo: both('遗留的待办标记', 'Leftover marker'), filler: both('占位文字', 'Filler text'), unresolved: both('正文里有 ??', '"??" in the text') }
  for (const marker of analysis.markers.slice(0, 30)) push(`marker.${marker.path}.${marker.line}.${marker.kind}`, 'warn', markerLabel[marker.kind], both(marker.text, marker.text), marker)
  if (analysis.markers.length > 30) push('marker.more', 'warn', markerLabel.todo, both(`另有 ${analysis.markers.length - 30} 处`, `${analysis.markers.length - 30} more`))

  // Checks the server keeps outside the text (the bibliography audit, citation checks): passed in as findings already made.
  for (const finding of extra) findings.push(finding)
  findings.sort((a, b) => ORDER[a.level] - ORDER[b.level])
  return { counts, findings }
}

/** The widths figures are measured against, from the document's layout. */
function layoutOf(analysis, texts) {
  try {
    const layout = detectLayout(analysis.preamble, texts)
    return { textwidth: layout.text[0], textheight: layout.text[1], columnwidth: layout.columnWidth ?? layout.text[0], paperwidth: layout.page?.[0] ?? 614.295, paperheight: layout.page?.[1] ?? 794.97, em: layout.size ?? 10 }
  } catch {
    return { textwidth: 345, textheight: 550, columnwidth: 345, paperwidth: 614.295, paperheight: 794.97, em: 10 }
  }
}

/** Counts by level, for a badge or a one-line summary. */
export function tally(findings) {
  const out = { error: 0, warn: 0, info: 0, ok: 0 }
  for (const finding of findings) out[finding.level] += 1
  return out
}

export { countText }
