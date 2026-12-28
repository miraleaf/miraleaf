import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { desktopNotes } from '../../shared/desktop-notes.js'

// 官网和安装包共用 CHANGELOG 的桌面版章节，不能把同日发布的服务端版本混进来。
export function releaseNotes(version, changelog = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8')) {
  const section = changelog.split(/^## /m).slice(1).find(part => part.split(/\s+·\s+|\r?\n/, 1)[0] === `Desktop v${version}`)
  if (!section) return null
  const [en, zh] = section.slice(section.indexOf('\n') + 1).split(/^### 中文\s*$/m)
  const parse = (body = '') => {
    const [advice, ...items] = body.split(/^### /m, 1)[0].split(/^- /m)
    const plain = text => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim()
    return { advice: plain(advice), items: items.map(plain) }
  }
  return desktopNotes({ version, en: parse(en), zh: parse(zh) }, version)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(releaseNotes(process.argv[2])))
}
