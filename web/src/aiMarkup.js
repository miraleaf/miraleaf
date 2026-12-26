import katex from 'katex'
import { aiTokens } from '../../shared/ai-markdown.js'
import { pdfFragment, pdfTokens } from '../../shared/pdf-citations.js'
import { escapeHtml } from './visual/safe.js'

// 只从解析出来的结构生成白名单标签。模型给出的 HTML、文件内容和公式错误
// 都只能作为文字显示，不自动加载外部图片，也不允许 TeX 写 HTML 或链接。
function math({ text, raw, display }) {
  try {
    if (text.length <= 8000) {
      const html = katex.renderToString(text, {
        displayMode: display, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 12,
      })
      return display ? html : '<span class="ai-inline-math">' + html + '</span>'
    }
  } catch { /* 单个公式无法排版时保留原文，继续显示其余回复。 */ }
  return '<code class="ai-tex-source">' + escapeHtml(raw.trim()) + '</code>'
}

function row(cells, tag, pdf) {
  return '<tr>' + cells.map(cell => '<' + tag + '>' + render(cell.tokens, pdf) + '</' + tag + '>').join('') + '</tr>'
}

function render(tokens, pdf) {
  return tokens.map(token => {
    const { type, text, tokens: inner } = token
    switch (type) {
      case 'space': case 'def': return ''
      case 'text': return inner ? render(inner, pdf) : escapeHtml(text)
      case 'br': return '<br>'
      case 'hr': return '<hr>'
      case 'checkbox': return token.checked ? '☑ ' : '☐ '
      case 'codespan': return '<code>' + escapeHtml(text) + '</code>'
      case 'code': return '<pre><code>' + escapeHtml(text) + '</code></pre>'
      case 'formula': return math(token)
      case 'heading': return '<h' + token.depth + '>' + render(inner, pdf) + '</h' + token.depth + '>'
      case 'paragraph': return '<p>' + render(inner, pdf) + '</p>'
      case 'strong': case 'em': case 'del': case 'blockquote':
        return '<' + type + '>' + render(inner, pdf) + '</' + type + '>'
      case 'list': {
        const items = token.items.map(item => '<li>' + render(item.tokens, pdf) + '</li>').join('')
        return token.ordered ? '<ol start="' + Number(token.start) + '">' + items + '</ol>' : '<ul>' + items + '</ul>'
      }
      case 'table':
        return '<div class="ai-table"><table><thead>' + row(token.header, 'th', pdf) + '</thead><tbody>' +
          token.rows.map(cells => row(cells, 'td', pdf)).join('') + '</tbody></table></div>'
      case 'pdfCitation': {
        const { ref } = token
        const item = pdf.papers?.[ref.paper - 1]
        const path = item ? '/library/read/' + encodeURIComponent(item.id) : ''
        const index = pdf.refs.push(ref) - 1
        return '<a class="pdf-citation" data-pdf-ref="' + index + '" href="' + escapeHtml(path + pdfFragment(ref)) + '"' +
          (item ? ' title="' + escapeHtml(item.title) + '"' : '') + '>' + escapeHtml(text) + '</a>'
      }
      case 'link': {
        const label = inner ? render(inner, pdf) : escapeHtml(text)
        if (!/^https?:\/\/|^mailto:/i.test(token.href)) return label
        return '<a href="' + escapeHtml(token.href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
      }
      default: return escapeHtml(text ?? token.raw)
    }
  }).join('')
}

export function aiMarkup(text, pdf) {
  try {
    const tokens = aiTokens(text)
    return pdf ? render(pdfTokens(tokens, pdf.papers?.length ?? 1), pdf) : render(tokens)
  }
  catch { return escapeHtml(text).replace(/\n/g, '<br>') }
}
