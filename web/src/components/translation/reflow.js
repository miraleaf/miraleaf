// 排版只读已保存的原译配对。文字层的字体切换、留白和编号用来找回行内小标题。
function typeHints(items) {
  const hints = new Map()
  let offset = 0
  for (const [i, item] of items.entries()) {
    const { str, height, fontName } = item
    const space = items[i + 1], next = items[i + 2]
    if (str && !item.hasEOL && space?.str === ' ' && space.width >= height * .75 && space.width <= height * 1.6 &&
      !space.hasEOL && next?.str && Math.abs(next.height - height) < .1 * height) {
      if (fontName !== next.fontName && /^\p{Lu}/u.test(str) && str.length <= 65 && !/[.,]$/.test(str)) {
        hints.set(offset, 'lead')
      } else if (fontName === next.fontName && /^(?:\d+(?:\.\d+)*|[A-Z](?:\.\d+)*)\.?$/.test(str)) {
        hints.set(offset + str.length + 1, 'section')
      }
    }
    offset += (str?.length ?? 0) + (item.hasEOL ? 1 : 0)
  }
  return hints
}

const field = /^[\p{L} ]{2,20}:$/u
const list = /^[•▪–-]\s/
const right = b => b.left + b.width
const bottom = b => b.top + b.height
const raw = b => b.sentences.join(' ')

// 同一窄栏偶尔把“字段名：值”拆成多段。仅在紧邻行确认栏宽时连接，
// 不把同一行的普通表头、数字列或左右两栏并在一起。
function fieldEnd(blocks, i, clear) {
  const first = blocks[i]
  if (first.lines !== 1 || !(field.test(raw(first)) || first.lead)) return i
  const { left, size, top } = first
  let end = i
  while (end + 1 < blocks.length) {
    const b = blocks[end + 1], gap = b.left - right(blocks[end])
    if (b.lines !== 1 || Math.abs(b.top - top) > .2 * size || Math.abs(b.size - size) > .05 * size ||
      gap < 0 || gap > 2.5 * size || field.test(raw(b)) || !contiguous(blocks[end], b) ||
      !clear(right(blocks[end]), top, gap, first.height)) break
    end++
  }
  if (end === i) return i
  const aligned = [blocks[i - 1], blocks[end + 1]].some(b => b && Math.abs(b.left - left) < .4 * size &&
    Math.abs(b.top - top) < 1.6 * size && Math.abs(right(b) - right(blocks[end])) <= 1.2 * size)
  return aligned ? end : i
}

function contiguous(a, b) {
  const gap = b.start - a.start - raw(a).length
  return gap >= -1 && gap <= 2 * a.lines
}

function continues(a, b, clear) {
  const { size } = a, gap = b.top - bottom(a)
  if (gap < -.18 * size || gap > .24 * size || Math.abs(a.left - b.left) > .35 * size ||
    Math.abs(b.size - size) > .04 * size || a.width < 7 * size || right(b) > right(a) + size ||
    !contiguous(a, b) || a.centered || b.heading || b.lead || a.heading) return false
  const prev = raw(a), next = raw(b)
  if (/[.!?:;。？！：]$/.test(prev) || list.test(next) || /^\p{L}{2,}:\s/u.test(next) || /https?:\/\//.test(prev)) return false
  if (!clear(a.left, bottom(a) - 1, a.width, gap + 2)) return false
  // 短尾行借用上行的宽度时，右侧还可能有不在译文里的数字、公式或图。
  if (right(a) > right(b) + 1 && !clear(right(b), b.top, right(a) - right(b), b.height, true)) return false
  // 引文末尾的年份可能恰好位于页面中央，逗号、年份和闭括号能排除独立的居中标题。
  if (a.lines > 1 && /,$/.test(prev) && /^\d{4}[a-z]?\)/.test(next)) return true
  if (b.centered) return false
  // 续行要有语义线索。紧邻的等高表格行本身不构成一个段落。
  if ((a.lines > 1 || a.lead) && /^[a-z]/.test(next)) return true
  return /\||<>/.test(prev) && Math.abs(right(a) - right(b)) < size && /^(?:[a-z]|<>|\||\d)/.test(next)
}

function combine(a, b, inline) {
  const left = Math.min(a.left, b.left)
  return { ...a, left, width: Math.max(right(a), right(b)) - left, height: Math.max(bottom(a), bottom(b)) - a.top,
    lines: a.lines + (inline ? 0 : b.lines), before: 0, after: 0,
    sentences: a.sentences.concat(b.sentences), answers: a.answers.concat(b.answers),
    starts: a.starts.concat(b.starts), masks: (a.masks ?? [a]).concat(b.masks ?? [b]) }
}

export function reflowBlocks(blocks, content, clear) {
  const hints = typeHints(content.items)
  const parts = blocks.map(b => {
    const hint = hints.get(b.start)
    const heading = hint === 'section' && b.lines === 1 && b.width > 3 * b.size
    const lead = hint === 'lead' && b.answers[0].match(/^[\p{Script=Han}、，]{2,20}(?=\s|$)/u)?.[0]
    return { ...b, heading, lead, starts: b.sentences.map(() => b.start) }
  })
  const result = []
  for (let i = 0; i < parts.length; i++) {
    const end = fieldEnd(parts, i, clear)
    let current = parts[i]
    while (i < end) current = combine(current, parts[++i], true)
    const previous = result.at(-1)
    if (previous && continues(previous, current, clear)) result[result.length - 1] = combine(previous, current, false)
    else result.push(current)
  }
  return result
}

// 短引文可能横跨两个原译配对。用 Range 检查实际断行，保持复制和选区中的原始字符。
function citations(box) {
  const matches = [...box.textContent.matchAll(/[（(][^()（）]{1,18}[,，]\s*\d{4}[a-z]?[）)]/gu)]
  if (!matches.length) return []
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode(), start = 0
  function point(index) {
    while (start + node.length < index) {
      start += node.length
      node = walker.nextNode()
    }
    return [node, index - start]
  }
  return matches.map(match => {
    const range = document.createRange()
    range.setStart(...point(match.index))
    range.setEnd(...point(match.index + match[0].length))
    return range
  })
}

// 中文译文按原段落宽度自然换行。以浏览器实际排出的末行为准，避免依赖字数估算
// 或插入硬换行，让连选、复制及页面缩放都沿用同一份文字。
export function fitParagraph(box, preferred, height, limit) {
  box.style.lineHeight = 1.2
  box.style.fontSize = preferred + 'px'
  const em = preferred * limit / height
  const range = document.createRange()
  range.selectNodeContents(box)
  const refs = citations(box)
  function measure() {
    const rect = box.getBoundingClientRect()
    const lines = Math.round(rect.height / (1.2 * em))
    const rects = range.getClientRects()
    const last = rects[rects.length - 1]
    const tail = last ? (last.right - rect.left) / em : 0
    const splits = refs.filter(ref => ref.getBoundingClientRect().height > 1.8 * em).length
    return { lines, tail, short: lines > 1 && tail < 2.65, splits }
  }
  // 末行过短时优先收回一行，收不回就将前面少量文字移至末行。限制字距变化。
  let best = measure(), tracking = 0
  const capacity = Math.floor(height / (preferred * 1.14))
  if (best.short || best.lines > capacity || best.splits) {
    for (const adjust of [-.015, -.035, .015, .035]) {
      box.style.letterSpacing = adjust + 'em'
      const next = measure()
      if (next.lines > best.lines || next.short && (!best.short || next.tail <= best.tail)) continue
      if (next.lines < best.lines || best.short && next.tail > best.tail || next.splits < best.splits) {
        best = next
        tracking = adjust
        if (!best.short && !best.splits && best.lines <= capacity) break
      }
    }
    box.style.letterSpacing = tracking + 'em'
  }
  // 优先保持同栏正文的字号。剩余高度均匀留给行间，宽松的段落不无限拉大行距。
  const spacing = Math.min(1.62, (height - .05) / (preferred * best.lines))
  if (spacing >= 1.14) {
    box.style.lineHeight = spacing
    if (box.getBoundingClientRect().height <= limit + .2 && box.scrollWidth <= box.clientWidth + 1) return true
  }
  box.style.letterSpacing = ''
  return false
}
