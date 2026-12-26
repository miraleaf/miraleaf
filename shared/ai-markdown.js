import { Marked, Tokenizer } from 'marked'

// 在 Markdown 处理反斜线、下划线和星号前先读出公式。代码块和行内代码由
// Marked 整段读取，里面的 TeX 示例不会变成公式。
const environments = /^\\begin\{((?:equation|gather|align|alignat|multline|displaymath|aligned|cases)\*?)\}/
const delimiters = [['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)'], ['$', '$']]

function formula(src) {
  const env = environments.exec(src)
  const [open, close] = env ? [env[0], '\\end{' + env[1] + '}'] : delimiters.find(([left]) => src.startsWith(left)) ?? []
  if (!open) return
  const single = open === '$'
  let end = open.length
  while ((end = src.indexOf(close, end)) !== -1) {
    let pos = end
    while (src[pos - 1] === '\\') pos--
    if ((end - pos) % 2 === 0) break
    end += close.length
  }
  if (end === -1) return
  const content = src.slice(open.length, end)
  const raw = src.slice(0, end + close.length)
  // 两个金额之间的文字（如 "$10 to $20"）不要当作公式。
  if (single) {
    const amount = /^\d/.test(content)
    const trailingSpace = /\s$/.test(content)
    if (content.includes('\n') || (amount && trailingSpace) || ((amount || trailingSpace) && /\d/.test(src[raw.length]))) return
  }
  let text = content.trim()
  if (!text) return
  if (env) {
    const name = env[1].replace(/\*$/, '')
    const inner = { align: 'aligned', alignat: 'alignedat', gather: 'gathered', multline: 'gathered', aligned: 'aligned', cases: 'cases' }[name]
    if (inner) text = '\\begin{' + inner + '}' + text + '\\end{' + inner + '}'
  }
  return { type: 'formula', raw, text, display: !single && open !== '\\(' }
}

const markdown = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    emStrong(src, masked, prev) {
      // 汉字和加粗的引号、公式之间常常没有空格，例如 取**（A）**中的值。
      if (src.startsWith('**') && /\p{Script=Han}/u.test(prev)) {
        return Tokenizer.prototype.emStrong.call(this, src, masked, '')
      }
      return false
    },
  },
  extensions: [{
    name: 'formula', level: 'inline',
    start: src => src.search(/\$|\\(?:\(|\[|begin\{)/),
    tokenizer: formula,
  }, {
    name: 'formulaBlock', level: 'block',
    start: src => src.search(/\n(?=\$\$|\\\[|\\begin\{)/),
    tokenizer(src) {
      const token = formula(src)
      if (token?.display && /^[ \t]*(?:\n|$)/.test(src.slice(token.raw.length))) return token
    },
  }],
  hooks: {
    emStrongMask(src) {
      // 强调边界的等长掩码。避免把公式里的乘号、最优值上标等当成 Markdown。
      // Marked 此时已把 \( 和 \) 等转义标点换成了 ++。
      return src.replace(/\$\$[^$]+\$\$|\$[^$\n]+\$|\+\+(?:(?!\*\*|\+\+)[^\n])+\+\+/g, s => 'a'.repeat(s.length))
        .replace(/[）】》”」。，：！？)\]](?=\*\*[\p{Script=Han}，。、；：！？])/gu, 'a')
    },
  },
})

export function aiTokens(value) {
  const text = String(value ?? '')
  try { return markdown.lexer(text) }
  catch { return [{ type: 'text', text }] }
}
