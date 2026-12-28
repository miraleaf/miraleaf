// 自动更新清单携带 JSON 字符串，下载页清单携带对象。只接受目标版本的纯文本。
export function desktopNotes(value, version) {
  if (typeof value === 'string') {
    if (value.length > 32768) return null
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!version || value?.version !== version) return null
  const notes = { version }
  const valid = text => typeof text === 'string' && text.trim() && text.length <= 500
  for (const lang of ['en', 'zh']) {
    const { advice, items } = value[lang] ?? {}
    if (Array.isArray(items) && items.length && items.length <= 12 && items.every(valid)) {
      notes[lang] = { advice: valid(advice) ? advice : '', items }
    }
  }
  return notes.en || notes.zh ? notes : null
}
