// Reuse the same author colours in the reading room, the margin and the floating thread.
export function authorColour(name) {
  const palette = ['#3558ce', '#087660', '#79539b', '#985028', '#98427f', '#4d6593']
  const hash = Array.from(name).reduce((n, c) => n + c.codePointAt(0), 0)
  return palette[hash % palette.length]
}

export function byline(message, lang) {
  const full = message.agentLabel || message.authorName || '?'
  const name = message.byAgent ? full.replace(/ \([^()]+\)$/, '') : full
  const date = new Date(message.created)
  const locale = lang === 'zh' ? 'zh-CN' : 'en-GB'
  const time = Number.isNaN(+date) ? '' : date.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return { full, name, time, initial: Array.from(name)[0].toUpperCase(), colour: authorColour(name) }
}
