// 引用只指向本次提问中的文献序号。真实条目 ID 由客户端用发送时的列表解析。
const figure = /(?:\bfig(?:ure)?\.?|图)\s*([sS]?\d{1,4}(?:[.\-]\d+)?)(?:\s*\([a-z]\)|[a-z]\b)?(?!\d)/i
const page = /(?:\b(?:pp?\.|pages?)\s*|第\s*(?=\d{1,6}\s*页))(\d{1,6})(?!\d)(?:\s*页)?/i
const paper = /\[(\d{1,3})(?=\]|[,，:：])/g
const plain = new RegExp(page.source + '|' + figure.source, 'gi')

export function pdfFragment(ref) {
  const parts = [ref.page && 'page=' + ref.page, ref.figure && 'figure=' + ref.figure].filter(Boolean)
  return parts.length ? '#' + parts.join('&') : ''
}

// Markdown 标题存放短原文，避免把引文写到地址、历史记录或远端请求中。
function explicit(token, count) {
  if (!/^#(?:paper|page)=/.test(token.href)) return
  const fields = new Map(token.href.slice(1).split('&').map(pair => pair.split('=')))
  const number = fields.get('page')
  const index = fields.get('paper') ?? (count === 1 ? '1' : '')
  if (!/^[1-9]\d{0,5}$/.test(number) || !/^[1-9]\d{0,2}$/.test(index) || +index > count) return
  return { paper: +index, page: +number, figure: token.text.match(figure)?.[1], quote: token.title?.trim().slice(0, 500) }
}

function inText(text, count, scope) {
  const result = []
  const sources = count > 1 ? [...text.matchAll(paper)] : []
  let from = 0, source = 0, index = scope
  for (const match of text.matchAll(plain)) {
    while (source < sources.length && sources[source].index < match.index) index = +sources[source++][1]
    if (!index || index > count) continue
    const before = text.slice(Math.max(0, match.index - 550), match.index)
    const quote = before.match(/[“"「]([^”"」\n]{3,500})[”"」]\s*[（(,，]?\s*$/)?.[1]
    const ref = { paper: index, page: +match[1] || undefined, figure: match[2], quote }
    if (!ref.page && !ref.figure) continue
    // “p. 2 图 1a” 两处都跳到同一张图。
    const previous = result.at(-1)
    const gap = text.slice(from, match.index)
    if (previous?.ref?.paper === index && /^[\s,，、(（]*$/.test(gap)) {
      if (ref.figure && previous.ref.page && !previous.ref.figure) {
        previous.ref.figure = ref.figure
        ref.page = previous.ref.page
      } else if (ref.page && previous.ref.figure && !previous.ref.page) {
        previous.ref.page = ref.page
        ref.figure = previous.ref.figure
      }
    }
    if (gap) result.push({ type: 'text', text: gap })
    result.push({ type: 'pdfCitation', text: match[0], ref })
    from = match.index + match[0].length
  }
  if (from < text.length) result.push({ type: 'text', text: text.slice(from) })
  return result
}

function scopeFor(text, fallback) {
  const ids = new Set([...text.matchAll(paper)].map(m => +m[1]))
  return ids.size === 1 ? [...ids][0] : ids.size ? undefined : fallback
}

// 只处理正文、列表和表格。代码、公式、外链中的示例页码保持原样。
export function pdfTokens(tokens, count = 1, scope = count === 1 ? 1 : undefined) {
  return tokens.flatMap(token => {
    if (token.type === 'link') {
      const ref = explicit(token, count)
      return ref ? { type: 'pdfCitation', text: token.text, ref } : token
    }
    if (token.type === 'text' && !token.tokens) return inText(token.text, count, scope)
    if (token.type === 'table') {
      for (const row of [token.header, ...token.rows]) {
        const rowScope = count === 1 ? 1 : scopeFor(row.map(cell => cell.text).join(' '), scope)
        for (const cell of row) cell.tokens = pdfTokens(cell.tokens, count, rowScope)
      }
    } else if (token.type === 'list') token.items = pdfTokens(token.items, count, scope)
    else if (token.tokens && token.type !== 'image') {
      const local = count === 1 ? 1 : scopeFor(token.text ?? '', scope)
      token.tokens = pdfTokens(token.tokens, count, local)
    }
    return token
  })
}
