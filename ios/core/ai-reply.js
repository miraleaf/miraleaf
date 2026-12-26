import { aiTokens } from '../../shared/ai-markdown.js'
import { pdfTokens } from '../../shared/pdf-citations.js'

// 与网页共用分词。把段落转成正文已有的 Run，行间公式单独交给 SwiftMath。
function runs(tokens, style = {}) {
  return tokens.flatMap(token => {
    switch (token.type) {
      case 'space': case 'def': return []
      case 'pdfCitation': return [{ t: 'pdfCitation', v: token.text, ...style,
        url: 'miraleaf-citation://reader?' + encodeURIComponent(JSON.stringify(token.ref)) }]
      case 'formula': return [{ t: 'math', tex: token.text, display: token.display }]
      case 'br': return [{ t: 'br' }]
      case 'checkbox': return [{ t: 'text', v: token.checked ? '☑ ' : '☐ ' }]
      case 'codespan': return [{ t: 'text', v: token.text, code: true }]
      case 'strong': return runs(token.tokens, { ...style, b: true })
      case 'em': return runs(token.tokens, { ...style, i: true })
      case 'del': return runs(token.tokens, { ...style, strike: true })
      default: return token.tokens ? runs(token.tokens, style) : [{ t: 'text', v: token.text ?? token.raw, ...style }]
    }
  })
}

export function aiBlocks(text, pdf = false) {
  const blocks = []
  function visit(tokens, depth = 0, quote = false) {
    function push(content) { blocks.push({ depth, quote, ...content }) }
    for (const token of tokens) {
      switch (token.type) {
        case 'space': case 'def': break
        case 'blockquote': visit(token.tokens, depth, true); break
        case 'list':
          token.items.forEach((item, index) => {
            const first = blocks.length
            visit(item.tokens, depth + 1, quote)
            if (blocks[first]) blocks[first].marker = token.ordered ? (token.start + index) + '.' : depth ? '◦' : '•'
          })
          break
        case 'hr': push({ rule: true }); break
        case 'code': push({ code: token.text }); break
        case 'table':
          push({ table: [token.header, ...token.rows].map(row => row.map(cell => runs(cell.tokens))) })
          break
        default: {
          let line = []
          function flush() {
            if (line.length) push({ runs: line, heading: token.depth })
            line = []
          }
          for (const run of runs([token])) {
            if (run.display) { flush(); push({ tex: run.tex }) }
            else line.push(run)
          }
          flush()
        }
      }
    }
  }
  const tokens = aiTokens(text)
  visit(pdf ? pdfTokens(tokens) : tokens)
  return blocks
}
