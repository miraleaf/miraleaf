import { MAX_SENTENCE } from '../../../../shared/paper-translation.js'

// PDF 常把行内变量与上下标分开绘制。仅重组紧邻、字号变小且基线确实偏移的数学字形。
const superscript = { T: 'ᵀ', n: 'ⁿ', i: 'ⁱ', '+': '⁺', '−': '⁻', '-': '⁻' }
const subscript = { i: 'ᵢ', j: 'ⱼ', k: 'ₖ', m: 'ₘ', n: 'ₙ', p: 'ₚ', r: 'ᵣ', x: 'ₓ' }
function scriptText(base, text, left, baseline, size) {
  if (!base || size >= .85 * base.size || base.end || !/[\u{1D400}-\u{1D7FF}]$/u.test(base.text) ||
    Math.abs(left - base.right) > .16 * base.size) return
  const dy = (baseline - base.baseline) / base.size
  if (Math.abs(dy) < .15 || Math.abs(dy) > .6) return
  const map = dy < 0 ? superscript : subscript
  const chars = Array.from(text.normalize('NFKC'), c => /\d/.test(c) ? (dy < 0 ? '⁰¹²³⁴⁵⁶⁷⁸⁹' : '₀₁₂₃₄₅₆₇₈₉')[c] : map[c])
  if (chars.every(Boolean)) return chars.join('')
}

// 只在本机按 PDF 坐标重建段落。旋转标注、纯数字、独立公式和图片保留原版。
function runs({ items, styles }, viewport) {
  const result = []
  // 有些数学字体会在斜体大写字母后多给一个空格。只在同一字形串内、
  // 且该字体也用于带下标的函数时合拢，避免误合并英文冠词。
  const mathFonts = new Set()
  for (const [i, item] of items.entries()) {
    const next = items[i + 1]
    if (/^[A-Z] [a-z]+$/.test(item.str) && next?.height < item.height * .85 &&
      next.transform[5] < item.transform[5] && Math.abs(next.transform[4] - item.transform[4] - item.width) < 1) {
      mathFonts.add(item.fontName)
    }
  }
  let offset = 0, hat
  for (const [order, item] of items.entries()) {
    // 与 PDF.js 文字层中的文本和换行一一对应，重复的句子也能定位回当前段。
    const start = offset
    offset += (item.str?.length ?? 0) + (item.hasEOL ? 1 : 0)
    let text = item.str?.trim()
    if (!text || styles?.[item.fontName]?.vertical) continue
    if (mathFonts.has(item.fontName)) text = text.replace(/^([A-Z]) (?=[a-z]+(?:-|$))/, '$1')
    if (!item.width) {
      if (text === '\u0302') hat = { order, item }
      continue
    }
    const [a, b, , , x, y] = item.transform
    const [left, baseline] = viewport.convertToViewportPoint(x, y)
    const [dx, dy] = viewport.convertToViewportPoint(x + a, y + b)
    const unit = viewport.scale * viewport.userUnit
    const size = item.height * unit
    if (dx <= left || Math.abs(dy - baseline) > size * .05 || !size) continue
    const right = left + item.width * unit
    if (right <= 0 || left >= viewport.width || baseline < 0 || baseline > viewport.height) continue
    const prev = result.at(-1)
    const script = scriptText(prev, text, left, baseline, size)
    if (script) {
      prev.text += script
      prev.right = right
      prev.end = item.hasEOL
      prev.raised ||= baseline < prev.baseline
      continue
    }
    // 有的数学字体先画零宽帽号，再画其下的字母。转为 Unicode 的后置组合字符。
    const raised = hat && order - hat.order <= 2 && item.fontName === hat.item.fontName &&
      /^[\u{1D400}-\u{1D7FF}]/u.test(text) && Math.abs(x - hat.item.transform[4]) < item.height * .6
    if (raised) text = ('\u0302' + text).replace(/\u0302([\u{1D400}-\u{1D7FF}])/gu, '$1\u0302')
    result.push({ left, right, baseline, size, text, start, order, end: item.hasEOL, raised })
  }
  return result.sort((a, b) => a.baseline - b.baseline || a.left - b.left)
}

function textRows(content, viewport) {
  const rows = []
  // 一行常拆成若干字体和单词。先按基线合并，再按留白切开相邻栏或表格单元。
  let band = []
  function flush() {
    let row
    for (const run of band.sort((a, b) => a.left - b.left)) {
      const gap = row && run.left - row.right
      // 双栏正文的栏间距可能仅有一个字号。PDF 换行或非连续绘制时不跨栏拼接。
      if (!row || gap > .95 * row.size || (gap > .45 * row.size && (row.end || Math.abs(row.last - run.order) > 3))) {
        row = { ...run, last: run.order, singleGlyphs: run.text.length === 1 }
        rows.push(row)
      } else if (run.text !== row.text || Math.abs(run.left - row.left) > 1) {
        row.text += (gap > .14 * run.size ? ' ' : '') + run.text
        row.right = Math.max(row.right, run.right)
        row.size = Math.max(row.size, run.size)
        row.raised ||= run.raised
        row.end = run.end
        row.last = run.order
        row.singleGlyphs &&= run.text.length === 1
      }
    }
    band = []
  }
  for (const run of runs(content, viewport)) {
    if (band.length && run.baseline - band[0].baseline > .32 * run.size) flush()
    band.push(run)
  }
  flush()
  return joinInline(rows)
}

// 两端对齐、行内小标题和机构编号都会留下空隙。用相邻正文行确认栏宽，
// 且 PDF 绘制顺序连续时，才把拆出的词放回本行，避免跨栏或跨单元格。
function joinInline(rows) {
  const joined = []
  rows.sort((a, b) => a.baseline - b.baseline || a.left - b.left)
  function sameColumn(prev, row, index) {
    if (!prev || prev.end || row.order <= prev.last || row.order - prev.last > 3) return false
    const gap = row.left - prev.right
    const limit = /^\d{1,2}\s+\p{Lu}/u.test(row.text) ? 2.5 : 1.5
    if (gap < 0 || gap > prev.size * limit || row.baseline - prev.baseline > prev.size * .25) return false
    for (const step of [-1, 1]) {
      for (let i = index + step; rows[i]; i += step) {
        const line = rows[i], distance = Math.abs(prev.baseline - line.baseline) / prev.size
        if (distance > 1.7) break
        if (distance > .8 && line.text.length >= 32 && Math.abs(line.left - prev.left) < prev.size * .5 &&
          line.right >= row.right - prev.size * .5 && line.right <= row.right + prev.size * 3) return true
      }
    }
    return false
  }
  for (const [index, row] of rows.entries()) {
    const prev = joined.at(-1)
    if (sameColumn(prev, row, index)) {
      prev.text += ' ' + row.text
      prev.right = row.right
      prev.last = row.last
      prev.end = row.end
      prev.singleGlyphs = false
      prev.rejoined = true
    } else joined.push(row)
  }
  return joined
}

// 分式的分子、分母可能单独成行，且含有多字母变量。重绘纯文本会抹掉上下标。
function formulaFragment(text) {
  // 数学字母下标、范数优化式和分式里的单个函数。PDF 有时把首字母单独绘制。
  if (/[\u{1D400}-\u{1D7FF}]/u.test(text) && !/\p{L}/u.test(text.replace(/[\u{1D400}-\u{1D7FF}ℓᵀⁿⁱᵢⱼₖₘₙₚᵣₓ]/gu, ''))) return true
  if (/\barg\s*(?:min|max)\b.*[‖∥]/.test(text)) return true
  if (/^=?\s*(?:\p{L}\s+)?[\p{L}\d_,]+\s*\([\p{L}\d_′'(),\s]+\)[.,]?$/u.test(text) &&
    (/^=/.test(text) || /\([\p{L}][′']?\)$/u.test(text))) return true
  return /[·⋅×÷∗±]/.test(text) && /^[\p{L}\p{N}_.^(){}+\-−*/=·⋅×÷∗±\s]+$/u.test(text) &&
    !/\p{L}\s+\p{L}/u.test(text)
}

// 当图注和同行标签可以消歧时，统一常见表头的短译法。只作用于独立短项，
// 不替换正文中的词，不覆盖用户已保存在设备上的模型原答。
function labelGlossary(blocks) {
  const terms = new Map(), labels = new Set(), captions = []
  for (const block of blocks) {
    const text = block.sentences.join(' ').toLowerCase()
    if (/^(?:tab(?:le)?|fig(?:ure)?)\.?\s*[a-z]?\d+[a-z]?\s*[.:：]/.test(text)) captions.push(text)
    else if (block.lines === 1 && block.sentences.length === 1) labels.add(text)
  }
  if (labels.has('title') && (labels.has('image') || labels.has('photo'))) terms.set('caption', '图注')
  if (labels.has('train') && labels.has('test') && labels.has('total') && captions.some(s => /frequenc/.test(s))) {
    terms.set('appearance frequency', '出现频次')
  }
  if (captions.length === 1) {
    const caption = captions[0]
    const object = caption.match(/\b(?:generated|reference) (images?|tables?|texts?)\b|\b(images?|tables?|texts?) generated\b/)
    if (object && /\breferences?\b/.test(caption)) {
      const name = { image: '图像', table: '表格', text: '文本' }[(object[1] || object[2]).replace(/s$/, '')]
      for (const label of ['reference', 'ref.']) terms.set(label, '参考' + name)
    }
    // 只有表注明确解释两种设置时才展开缩写，如 w/ Img. 和 w/o Img.。
    const nouns = { table: '表格', image: '图像', caption: '图注', text: '文本', label: '标签', context: '上下文' }
    const pairs = /\bw\/\s*([a-z]+)\.?[^,;]*?\bwith (\w+?)s?\b.*?\bw\/o\s*\1\b[^,;]*?\bwithout \2s?\b/g
    for (const [, abbr, noun] of caption.matchAll(pairs)) {
      if (!Object.hasOwn(nouns, noun)) continue
      for (const suffix of [abbr, abbr + '.']) {
        terms.set('w/ ' + suffix, '有' + nouns[noun])
        terms.set('w/o ' + suffix, '无' + nouns[noun])
      }
    }
  }
  return terms
}

// 已保存在设备上的旧译文也应受保护。只调整显示，不改缓存、句子配对和续传进度。
export function translationLayout({ blocks, answers }) {
  const layout = []
  const glossary = labelGlossary(blocks)
  let offset = 0
  for (const block of blocks) {
    const translated = answers.slice(offset, offset + block.sentences.length)
    offset += block.sentences.length
    if (block.lines === 1 && block.sentences.every(formulaFragment)) continue
    if (block.lines === 1 && translated.length === 1) {
      translated[0] = glossary.get(block.sentences[0].toLowerCase()) ?? translated[0]
    }
    const prev = layout.at(-1)
    if (block.lines === 1 && prev?.lines > 1 && block.left > prev.left &&
      block.left + block.width <= prev.left + prev.width + 1 && block.top > prev.top &&
      block.top + block.height <= prev.top + prev.height + 1 && block.start > prev.start) {
      // 短词落在整段的矩形内时，按原文位置插入最近的句间空隙，避免白底盖住前面的字。
      let at = 0, start = prev.start
      while (at < prev.sentences.length && start + prev.sentences[at].length / 2 < block.start) {
        start += prev.sentences[at++].length + 1
      }
      prev.sentences.splice(at, 0, ...block.sentences)
      prev.answers.splice(at, 0, ...translated)
    } else layout.push({ ...block, sentences: [...block.sentences], answers: translated })
  }
  return layout
}

function prose({ text, singleGlyphs }, tableHeading) {
  if (formulaFragment(text)) return false
  if ((singleGlyphs && text.length < 5) || /^(?:sin|cos|tan|log|lim|exp|max|min)\b.{0,10}$/i.test(text) && !tableHeading) return false
  if (/^(?:https?:\/\/|www\.|doi:|10\.\d{4,9}\/)\S+$/i.test(text) || /^\S+@\S+$/.test(text)) return false
  // 中文、编号和单独的数学变量无须重绘。保留带符号的正常句子。
  const words = text.replace(/\p{Script=Han}/gu, ' ').match(/\p{L}{2,}/gu)
  return !!words && (words.length > 2 || !/[=∫∑∏≤≥≈±]/.test(text))
}

const splitter = typeof Intl.Segmenter === 'function' && new Intl.Segmenter('en', { granularity: 'sentence' })
function sentences(text) {
  const result = []
  // 超长句优先在空格处切分，不截掉尾部。
  for (const part of splitter ? splitter.segment(text) : [{ segment: text }]) {
    let rest = part.segment.trim()
    while (rest.length > MAX_SENTENCE) {
      let end = rest.lastIndexOf(' ', MAX_SENTENCE)
      if (end < MAX_SENTENCE / 2) end = MAX_SENTENCE
      if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end--
      result.push(rest.slice(0, end))
      rest = rest.slice(end).trim()
    }
    if (rest && /^(?:Fig(?:ure)?|Tab(?:le)?)\.?\s*\d+[a-z]?\.$/i.test(result.at(-1)) && result.at(-1).length + rest.length < MAX_SENTENCE) {
      result[result.length - 1] += ' ' + rest
    } else if (rest) result.push(rest)
  }
  return result
}

function continues(block, row, pageWidth) {
  const prev = block.rows.at(-1), size = prev.size
  const gap = (row.baseline - prev.baseline) / size
  if (gap < .85 || gap > 1.65 || Math.abs(row.size - size) > size * .12) return false
  // 跨行居中的大标题仍是同一句，分别送译会颠倒修饰关系。
  if (size >= 13 && prev.size === row.size && prev.text.length >= 16 &&
    [prev, row].every(line => Math.abs(line.left + line.right - pageWidth) < size)) return true
  // 书目条目经常采用悬挂缩进，避免把作者和所属题名拆成两个很窄的独立段落。
  const hanging = /^[^。]*\b(?:19|20)\d\d[a-z]?\./.test(block.rows[0].text) &&
    row.left - block.left > .65 * size && row.left - block.left < 1.4 * size && row.right <= block.right + size * 2
  const indent = hanging || block.rows.length === 1 && row.left < block.left && block.left - row.left < 2 * size ||
    /^[•▪]/.test(block.rows[0].text) && row.left > block.left && row.left - block.left < 1.8 * size
  if ((!indent && Math.abs(row.left - block.left) > .65 * size) || /^\s*(?:[•▪]|\[\d+\]|\d+[.)]\s)/.test(row.text)) return false
  if (prev.text.length < 32 && !prev.rejoined && !/[-‐–]$/.test(prev.text)) return false
  return !(/[.!?:]$/.test(prev.text) && prev.right < block.right - size * 2)
}

// 短标签左右各至多借用一半间隙。原 PDF 中未翻译的数字、公式也算边界。
function labelSpace(blocks, rows, pageWidth) {
  for (const block of blocks) {
    if (block.lines !== 1) continue
    const { left, top, width, height, size } = block
    const right = left + width
    let before = Math.min(size * 2, left), after = Math.min(size * 3, pageWidth - right)
    let columnEnd = 0, aligned = 0
    for (const row of rows) {
      // 相邻多行左对齐时，按同列的右边界限制扩展，防止短行侵入未出现在文字层的图片。
      if (Math.abs(row.left - left) < size * .4 && Math.abs(row.baseline - (top + .9 * size)) <= size * 3.2 &&
        Math.abs(row.size - size) < .1 * size && row.right - row.left > 7 * size) {
        columnEnd = Math.max(columnEnd, row.right)
        aligned++
      }
      if (row.baseline < top || row.baseline - row.size * .7 >= top + height) continue
      if (row.right <= left) before = Math.min(before, (left - row.right) / 2 - 1)
      if (row.left >= right) after = Math.min(after, (row.left - right) / 2 - 1)
    }
    if (aligned >= 2 && width > 5 * size) {
      after = Math.min(after, columnEnd - right)
      before = 0
    }
    block.before = Math.max(0, before)
    block.after = Math.max(0, after)
  }
  return blocks
}

export function restoreLabelSpace(blocks, content, viewport) {
  return labelSpace(blocks, textRows(content, viewport), viewport.width)
}

export function pdfBlocks(content, viewport) {
  const groups = [], all = textRows(content, viewport)
  for (const row of all) {
    const tableHeading = /^(max|min)$/i.test(row.text) && all.some(other =>
      /^(mean|avg\.?|std\.?|median)$/i.test(other.text) && Math.abs(other.baseline - row.baseline) < row.size * .3)
    if (!prose(row, tableHeading)) continue
    const last = groups.findLast(block => continues(block, row, viewport.width))
    if (!last) groups.push({ left: row.left, right: row.right, rows: [row] })
    else {
      last.rows.push(row)
      last.left = Math.min(last.left, row.left)
      last.right = Math.max(last.right, row.right)
    }
  }
  const blocks = groups.sort((a, b) => a.rows[0].order - b.rows[0].order).map(({ left, right, rows }) => {
    const { size, baseline } = rows[0]
    const extra = rows[0].raised ? size * .2 : 0
    const top = baseline - .9 * size - extra, width = right - left
    const height = rows.at(-1).baseline - baseline + size * 1.18 + extra
    const centered = Math.abs(left + right - viewport.width) < size * 2 &&
      (rows.length === 1 && width < .68 * viewport.width || size >= 13)
    const text = rows.map(row => row.text).join('\n').replace(/(\p{Ll})[-‐]\n(?=\p{Ll})/gu, '$1').replaceAll('\n', ' ')
    return { left, top, width, height, size, centered, start: rows[0].start, lines: rows.length, sentences: sentences(text) }
  })
  // 栏底断词时，把下一栏很短的句尾交给同一次翻译。只移动文字，不扩大矩形跨过栏间距。
  for (let i = 1; i < blocks.length; i++) {
    const left = blocks[i - 1], right = blocks[i]
    const gap = groups[i].rows[0].order - groups[i - 1].rows.at(-1).last
    if (gap < 1 || gap > 3 || right.left < left.left + left.width || right.top >= left.top ||
      right.sentences.length < 2 || Math.abs(left.size - right.size) > .12 * left.size) continue
    const head = left.sentences.at(-1), tail = right.sentences[0]
    if (!/\p{Ll}{2}[-‐]$/u.test(head) || !/^\p{Ll}/u.test(tail) ||
      tail.length > head.length / 3 || head.length + tail.length > MAX_SENTENCE) continue
    left.sentences[left.sentences.length - 1] = head.slice(0, -1) + right.sentences.shift()
    right.start += tail.length + 1
  }
  return labelSpace(blocks, all, viewport.width)
}

// 页底被连字符切断的词可能隔着脚注和下一页的通栏表格。仅拼接同字号、
// 左栏以小写开头的短句尾，不移动图表、脚注或句子的原文定位。
export function pageTextReader(pages) {
  const cache = new Map()
  async function read(index) {
    if (!cache.has(index)) {
      const { page, viewport } = pages[index - 1]
      cache.set(index, page.getTextContent().then(content => pdfBlocks(content, viewport)))
    }
    return cache.get(index)
  }
  function bottom(blocks, viewport) {
    return blocks.findLast(b => b.lines >= 2 && b.top + b.height > viewport.height * .8 &&
      b.left + b.width > viewport.width * .65 && /\p{Ll}{2}[-‐]$/u.test(b.sentences.at(-1)))
  }
  function top(blocks, viewport) {
    return blocks.find(b => b.top < viewport.height * .36 && b.left < viewport.width * .23 &&
      b.lines > 1 && b.sentences.length > 1 && /^\p{Ll}/u.test(b.sentences[0]) && b.sentences[0].length <= 60)
  }
  function connects(a, b) {
    return a && b && Math.abs(a.size - b.size) < .05 * a.size &&
      b.sentences[0].length <= a.sentences.at(-1).length / 2 &&
      a.sentences.at(-1).length + b.sentences[0].length <= MAX_SENTENCE
  }
  return async ({ index, viewport }) => {
    const blocks = await read(index)
    const first = top(blocks, viewport), last = bottom(blocks, viewport)
    const before = first && index > 1 && bottom(await read(index - 1), pages[index - 2].viewport)
    const after = last && index < pages.length && top(await read(index + 1), pages[index].viewport)
    // 修改副本以保留缓存中的原始页边界，翻译起始页与续传顺序均不影响拼接。
    return blocks.map(block => {
      const head = block === first && connects(before, first)
      const tail = block === last && connects(last, after)
      if (!head && !tail) return block
      const sentences = block.sentences.slice()
      if (head) sentences.shift()
      if (tail) sentences[sentences.length - 1] = sentences.at(-1).slice(0, -1) + after.sentences[0]
      return { ...block, sentences, start: block.start + (head ? first.sentences[0].length + 1 : 0) }
    })
  }
}
