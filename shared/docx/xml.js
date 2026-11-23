/**
 * The little XML this exporter needs: escaping for what it writes, and a
 * parser for the MathML KaTeX produces (well-formed, no DTD, no CDATA), so
 * the same code runs in a browser and in node without a DOM.
 */

// XML 1.0 forbids most control characters: one of them in a paragraph makes Word refuse the whole file.
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g

export const esc = value => String(value ?? '').replace(FORBIDDEN, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const attr = value => esc(value).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export const unescape = text => text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, name) => {
  if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
  return ENTITY[name] ?? whole
})

/** Parse a fragment with one root element into `{ name, attrs, children }`; text children are strings. */
export function parseXml(source) {
  const root = { name: '#root', attrs: {}, children: [] }
  const stack = [root]
  const pattern = /<!--[^]*?-->|<\?[^]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
  for (let match; (match = pattern.exec(source));) {
    const top = stack[stack.length - 1]
    if (match[1] !== undefined) {
      if (stack.length < 2 || top.name !== match[1]) throw new Error(`XML: unexpected </${match[1]}>`)
      stack.pop()
    } else if (match[2] !== undefined) {
      const attrs = {}
      for (const pair of match[3].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[pair[1]] = unescape(pair[2] ?? pair[3])
      const node = { name: match[2], attrs, children: [] }
      top.children.push(node)
      if (!match[4]) stack.push(node)
    } else if (match[5] !== undefined) top.children.push(unescape(match[5]))
  }
  if (stack.length !== 1) throw new Error(`XML: <${stack[stack.length - 1].name}> is not closed`)
  const elements = root.children.filter(child => typeof child !== 'string')
  if (elements.length !== 1) throw new Error('XML: one root element expected')
  return elements[0]
}

/** All the text inside a node. */
export const textOf = node => typeof node === 'string' ? node : node.children.map(textOf).join('')
