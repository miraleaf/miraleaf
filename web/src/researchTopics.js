import { commandArg, stripComment } from '../../shared/texdoc.js'

// 本机提取候选词，只读标题。优先展示多篇参考文献中重复的短语。
const skip = new Set('a an and as at by for from in is of on or the to via using with towards based study analysis research method methods approach new paper title untitled'.split(' '))
function clean(raw) {
  let title = (raw || '').slice(0, 600)
  for (const command of ['thanks', 'footnote', 'author', 'email', 'href', 'url', 'cite']) {
    let group
    while ((group = commandArg(title, command))) title = title.slice(0, group.commandStart) + ' ' + title.slice(group.after)
  }
  return title.replace(/\\[a-zA-Z]+|[{}$\\~]/g, ' ').split(/\s+/).filter(s => !s.includes('@') && !s.includes('://')).join(' ').trim().slice(0, 150)
}

export function researchTopics(source = '', entries = []) {
  const pre = source.slice(0, 100000).split('\\begin{document}')[0].split('\n').map(stripComment).join('\n')
  const title = clean(commandArg(pre, 'title')?.value)
  const topics = new Map()
  function add(text, origin) {
    const key = text.toLowerCase()
    if (text.length >= 2 && !skip.has(key) && !topics.has(key)) topics.set(key, { text, origin })
  }
  add(title, 'title')
  const references = [...new Set(entries.slice(0, 160).map(e => clean(e.title)).filter(Boolean))]
  const scores = new Map()
  for (const text of references) {
    const words = text.toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\d-]+/gu) ?? []
    const seen = new Set()
    let prev = ''
    for (const word of words) {
      const han = /\p{Script=Han}/u.test(word)
      if (skip.has(word) || word.length < 2 || /^\d+$/.test(word)) { prev = ''; continue }
      if (prev && !han) seen.add(prev + ' ' + word)
      if (han || word.length > 3) seen.add(word)
      prev = han ? '' : word
    }
    for (const term of seen) scores.set(term, 1 + (scores.get(term) || 0))
  }
  for (const [term, count] of [...scores].sort((a,b) => b[1] - a[1] || b[0].length - a[0].length)) {
    if (count < 2 || topics.size >= 4) break
    if (![...topics.values()].some(t => t.origin === 'shared' && t.text.includes(term))) add(term, 'shared')
  }
  for (const ref of references.slice(0, 3)) add(ref, 'reference')
  return [...topics.values()]
}
