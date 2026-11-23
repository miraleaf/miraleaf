import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { parseXml } from '../shared/docx/xml.js'

/**
 * Structural checks of a .docx (an OPC package): what Word refuses a file
 * for, as far as it can be told without Word. Used by test/docx.test.mjs and
 * by the scratch script that exports from a real browser.
 * Returns `{ files, document, footnotes, media }`.
 */
export function checkPackage(bytes) {
  const files = unzipSync(bytes)
  const names = Object.keys(files)
  const text = name => strFromU8(files[name])
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels', 'word/styles.xml', 'word/numbering.xml', 'word/settings.xml', 'word/footnotes.xml']) assert.ok(files[name], `part ${name} is missing`)
  assert.equal(names[0], '[Content_Types].xml', 'the content types come first in the package')

  // Every XML part is well-formed.
  const trees = {}
  for (const name of names.filter(item => /\.(xml|rels)$/.test(item))) {
    try { trees[name] = parseXml(text(name)) } catch (problem) { assert.fail(`${name} is not well-formed: ${problem.message}`) }
  }
  const all = (node, tag, out = []) => { if (typeof node === 'string') return out; if (node.name === tag) out.push(node); for (const child of node.children) all(child, tag, out); return out }

  // Every part has a content type.
  const types = trees['[Content_Types].xml']
  const defaults = new Set(all(types, 'Default').map(node => node.attrs.Extension.toLowerCase()))
  const overrides = new Set(all(types, 'Override').map(node => node.attrs.PartName))
  for (const name of names.filter(item => item !== '[Content_Types].xml')) assert.ok(overrides.has(`/${name}`) || defaults.has(name.split('.').pop().toLowerCase()), `no content type for ${name}`)
  for (const part of overrides) assert.ok(files[part.slice(1)], `content type for a part that is not there: ${part}`)

  // Relationships point at parts that exist; the ones a part uses are declared.
  const relsOf = part => {
    const name = part.replace(/([^/]+)$/, '_rels/$1.rels')
    const map = new Map()
    for (const node of trees[name] ? all(trees[name], 'Relationship') : []) {
      map.set(node.attrs.Id, node.attrs)
      if (node.attrs.TargetMode !== 'External') {
        const base = part.includes('/') ? part.slice(0, part.lastIndexOf('/') + 1) : ''
        const target = node.attrs.Target.startsWith('/') ? node.attrs.Target.slice(1) : base + node.attrs.Target
        assert.ok(files[target], `${name}: ${node.attrs.Id} points at ${target}, which is not in the package`)
      }
    }
    return map
  }
  relsOf('')
  const styles = new Set(all(trees['word/styles.xml'], 'w:style').map(node => node.attrs['w:styleId']))
  const lists = new Set(all(trees['word/numbering.xml'], 'w:num').map(node => node.attrs['w:numId']))
  const notes = new Set(all(trees['word/footnotes.xml'], 'w:footnote').map(node => node.attrs['w:id']))
  const drawingIds = []
  const bookmarks = []
  const anchors = []
  for (const part of ['word/document.xml', 'word/footnotes.xml']) {
    const rels = relsOf(part)
    const tree = trees[part]
    for (const node of [...all(tree, 'a:blip').map(item => item.attrs['r:embed']), ...all(tree, 'w:hyperlink').map(item => item.attrs['r:id']).filter(Boolean)]) assert.ok(rels.has(node), `${part} uses relationship ${node}, which is not declared`)
    for (const node of [...all(tree, 'w:pStyle'), ...all(tree, 'w:rStyle')]) assert.ok(styles.has(node.attrs['w:val']), `${part} uses style ${node.attrs['w:val']}, which is not defined`)
    for (const node of all(tree, 'w:numId')) assert.ok(lists.has(node.attrs['w:val']), `${part} uses list ${node.attrs['w:val']}, which is not defined`)
    for (const node of all(tree, 'w:footnoteReference')) assert.ok(notes.has(node.attrs['w:id']), `footnote ${node.attrs['w:id']} is not in footnotes.xml`)
    drawingIds.push(...all(tree, 'wp:docPr').map(node => node.attrs.id))
    bookmarks.push(...all(tree, 'w:bookmarkStart').map(node => node.attrs['w:name']))
    anchors.push(...all(tree, 'w:hyperlink').map(node => node.attrs['w:anchor']).filter(Boolean))
    // What Word is strict about: a table cell ends with a paragraph, a table is not the last thing before the section.
    for (const cell of all(tree, 'w:tc')) { const kids = cell.children.filter(child => typeof child !== 'string'); assert.equal(kids[kids.length - 1]?.name, 'w:p', `${part}: a table cell does not end with a paragraph`) }
    for (const row of all(tree, 'w:tr')) assert.ok(all(row, 'w:tc').length, `${part}: a table row without cells`)
  }
  assert.equal(new Set(drawingIds).size, drawingIds.length, 'two drawings share an id')
  assert.equal(new Set(bookmarks).size, bookmarks.length, 'two bookmarks share a name')
  for (const name of bookmarks) assert.match(name, /^[A-Za-z][A-Za-z0-9_]{0,39}$/, `bookmark name ${name} is not one Word accepts`)
  for (const anchor of anchors) assert.ok(bookmarks.includes(anchor), `a link points at bookmark ${anchor}, which does not exist`)
  const body = all(trees['word/document.xml'], 'w:body')[0]
  const top = body.children.filter(child => typeof child !== 'string')
  assert.equal(top[top.length - 1].name, 'w:sectPr', 'the body ends with its section properties')
  assert.notEqual(top[top.length - 2]?.name, 'w:tbl', 'a table directly before the section properties')
  for (let index = 1; index < top.length; index += 1) assert.ok(!(top[index].name === 'w:tbl' && top[index - 1].name === 'w:tbl'), 'two tables with nothing between them would merge in Word')
  return { files, document: text('word/document.xml'), footnotes: text('word/footnotes.xml'), media: names.filter(name => name.startsWith('word/media/')), trees, all }
}
