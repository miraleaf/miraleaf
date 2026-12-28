// 新建文本文件与服务器共用相同的后缀和路径限制。
const textExtensions = new Set(['.tex', '.bib', '.bbl', '.sty', '.cls', '.bst', '.bbx', '.cbx', '.def', '.cfg', '.clo', '.txt', '.md', '.csv', '.json', '.tsv', '.dat', '.yaml', '.yml', '.py', '.r', '.m', '.lua', '.tikz', '.pgf', '.ltx', '.dtx', '.ins', '.gnuplot', '.svg'])
const assetTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.eps': 'application/postscript', '.ps': 'application/postscript',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
}
export function typeForExtension(extension) {
  if (textExtensions.has(extension)) return 'text'
  if (Object.hasOwn(assetTypes, extension)) return assetTypes[extension]
  return null
}

export function validProjectPath(name) {
  return typeof name === 'string' && name.length <= 240 && !/[\\:\x00-\x1f\x7f]/.test(name) &&
    name.split('/').every(segment => segment && !segment.startsWith('.') && !segment.startsWith('-') &&
      segment === segment.trim() && !/[<>|?*"]/.test(segment))
}

// 只给未写后缀的文件名补 .tex，保留父文件夹中的点和用户指定的后缀。
export function newTextFile(input, files) {
  if (!input) return {}
  const leaf = input.split('/').at(-1)
  const path = leaf.includes('.') ? input : input + '.tex'
  if (!validProjectPath(path)) return { issue: 'invalid' }
  const type = typeForExtension(path.slice(path.lastIndexOf('.')).toLowerCase())
  if (type !== 'text') return { issue: type ? 'upload' : 'unsupported' }
  const key = value => value.normalize('NFC').toLowerCase()
  const name = key(path)
  for (const file of files) {
    const other = key(file.path)
    if (other === name) return { issue: 'duplicate' }
    if (other.startsWith(name + '/') || name.startsWith(other + '/')) return { issue: 'conflict' }
  }
  return { path }
}
