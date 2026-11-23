import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../model.mjs'

/**
 * The one format of an agent plugin, the official one included: a folder of
 * text, laid out as Claude Code and Codex lay out theirs, so that one folder
 * serves all three. What each part contributes is consumed by the core
 * (lib/agent/playbooks.mjs composes them; the core holds no content of its own):
 *
 *   .claude-plugin/plugin.json | .codex-plugin/plugin.json | plugin.json   { name, version, description }
 *   rules.md                    standing rules, added to those before them
 *   skills/<name>/SKILL.md      a playbook: name and description (when it applies) in the header; `tools` it needs;
 *                               `disabled: true` takes a playbook of that name out of the composition
 *   playbooks/<name>.md         the same, in Miraleaf's own header (name, title, when)
 *   venues/<key>.md             a review venue's form: name, rating (the scale), zh; the text is what its form asks
 *   reviewers/<seat>.md         a reviewer of the panel (seat rigor, novelty or clarity): en, zh, label; the text is its brief
 *
 * A plugin is text, never code: code that changes a server is a deployment
 * plugin (lib/plugins.mjs), installed by whoever runs the server.
 */

export const PLUGIN_LIMITS = { plugins: 20, playbooks: 40, body: 12_000, when: 400, title: 120, rules: 4_000, description: 600, files: 200, fileChars: 200_000, venues: 20, notes: 4_000, rating: 600, brief: 6_000 }
export const OFFICIAL = 'miraleaf'
export const SEATS = ['rigor', 'novelty', 'clarity']

const slug = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim()
const line = (value, max) => clean(value).replace(/\s+/g, ' ').slice(0, max)
const refuse = message => { throw new HttpError(400, message) }
const yes = value => value === true || /^(true|yes|on|1)$/i.test(String(value ?? '').trim())
const list = value => (Array.isArray(value) ? value : String(value ?? '').replace(/^\[|\]$/g, '').split(',')).map(item => String(item).trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)

/** The `---` header of a markdown file (plain `key: value` lines, quoted values, folded lines) and what follows it. */
export function header(text) {
  const source = clean(text)
  const match = source.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/)
  if (!match) return { head: {}, body: source }
  const head = {}
  let key = null
  for (const row of match[1].split('\n')) {
    const pair = row.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (pair) {
      key = pair[1]
      const value = pair[2].trim()
      if (/^[>|][+-]?$/.test(value)) head[key] = ''
      else if (value.startsWith('"')) { try { head[key] = JSON.parse(value) } catch { head[key] = value.replace(/^"|"$/g, '') } }
      else head[key] = value.replace(/^'([\s\S]*)'$/, '$1')
    } else if (key && /^\s+\S/.test(row)) head[key] = `${head[key]} ${row.trim()}`.trim()
  }
  return { head, body: match[2].trim() }
}

/** The files of a plugin folder (or of its zip, or one markdown file on its own) as a plugin to normalize. */
export function readPluginFiles(files) {
  if (!Array.isArray(files) || !files.length) refuse('插件里没有文件 / the plugin has no files')
  if (files.length > PLUGIN_LIMITS.files) refuse(`插件文件过多 / too many files in the plugin (at most ${PLUGIN_LIMITS.files})`)
  let entries = files.map(file => ({ path: String(file?.path ?? '').replace(/\\/g, '/').replace(/^(\.\/)+/, ''), text: String(file?.text ?? '') }))
    .filter(file => file.path && !file.path.split('/').some(part => part === '..' || part === '__MACOSX' || part === '.DS_Store'))
  if (entries.some(file => file.text.length > PLUGIN_LIMITS.fileChars)) refuse('插件里有过大的文件 / a file in the plugin is too large')
  // A zip of a folder carries the folder's name on top of every path.
  let folder = null
  const tops = new Set(entries.map(file => file.path.split('/')[0]))
  if (tops.size === 1 && entries.every(file => file.path.includes('/')) && !/^(\.claude-plugin|\.codex-plugin|skills|playbooks|venues|reviewers)$/i.test([...tops][0])) {
    folder = [...tops][0]
    entries = entries.map(file => ({ ...file, path: file.path.slice(folder.length + 1) }))
  }
  let manifest = {}
  const manifestFile = entries.find(file => /^(\.claude-plugin\/|\.codex-plugin\/)?plugin\.json$/i.test(file.path))
  if (manifestFile) { try { manifest = JSON.parse(manifestFile.text) } catch { refuse('plugin.json 不是合法的 JSON / plugin.json is not valid JSON') } }
  const pages = entries.filter(file => /\.md$/i.test(file.path) && !/^(rules|readme|license|changelog)\.md$/i.test(file.path))
  const playbooks = []
  const venues = []
  const reviewers = []
  for (const file of pages) {
    const { head, body } = header(file.text)
    const venue = file.path.match(/^venues\/([^/]+)\.md$/i)
    const seat = file.path.match(/^reviewers\/([^/]+)\.md$/i)
    if (venue) { venues.push({ key: head.key || venue[1], name: head.name, zh: head.zh, rating: head.rating, notes: body, disabled: yes(head.disabled) }); continue }
    if (seat) { reviewers.push({ seat: head.seat || seat[1], en: head.en ?? head.name, zh: head.zh, label: head.label, brief: body }); continue }
    const skill = file.path.match(/^skills\/([^/]+)\/SKILL\.md$/i)
    const page = file.path.match(/^playbooks\/([^/]+)\.md$/i)
    // One markdown file on its own is a plugin of one playbook.
    if (!skill && !page && pages.length !== 1) continue
    const base = file.path.split('/').pop().replace(/\.md$/i, '')
    playbooks.push({ name: head.name || skill?.[1] || page?.[1] || (/^skill$/i.test(base) ? folder ?? manifest.name : base), title: head.title, when: head.when ?? head.description, body, tools: head.tools, disabled: yes(head.disabled) })
  }
  // `order` in plugin.json lists playbooks in the order they are offered; the rest follow in the folder's order.
  const order = Array.isArray(manifest.order) ? manifest.order.map(String) : []
  const rank = name => { const at = order.indexOf(name); return at < 0 ? order.length : at }
  playbooks.sort((a, b) => rank(a.name) - rank(b.name))
  venues.sort((a, b) => rank(a.key) - rank(b.key))
  reviewers.sort((a, b) => SEATS.indexOf(a.seat) - SEATS.indexOf(b.seat))
  // One markdown file on its own is named after the file.
  const single = pages.length === 1 && entries.length === 1 ? pages[0].path.split('/').pop().replace(/\.md$/i, '') : null
  return {
    name: manifest.name ?? folder ?? single ?? playbooks[0]?.name, version: manifest.version, description: manifest.description,
    rules: entries.find(file => /^rules\.md$/i.test(file.path))?.text ?? '', playbooks, venues, reviewers,
  }
}

/** A plugin as it is kept: names as slugs, sizes within the limits, every playbook saying when it applies. */
export function normalizePlugin(input, { official = false } = {}) {
  const name = slug(input?.name)
  if (!name) refuse('插件需要名称 / the plugin needs a name (plugin.json, or the folder\'s name)')
  if (!official && (name === OFFICIAL || name === 'official')) refuse(`“${name}” 是官方插件的名称，请换一个 / "${name}" is the official plugin's name: choose another`)
  const entries = Array.isArray(input.playbooks) ? input.playbooks : []
  if (entries.length > PLUGIN_LIMITS.playbooks) refuse(`一个插件最多 ${PLUGIN_LIMITS.playbooks} 个 playbook / at most ${PLUGIN_LIMITS.playbooks} playbooks in a plugin`)
  const seen = new Set()
  const playbooks = []
  for (const entry of entries) {
    const playbookName = slug(entry?.name)
    if (!playbookName) refuse('有一个 playbook 没有名称 / a playbook has no name')
    if (seen.has(playbookName)) refuse(`playbook “${playbookName}” 出现了两次 / the playbook "${playbookName}" is there twice`)
    seen.add(playbookName)
    // `disabled: true` takes the playbook of that name out of the composition: it needs nothing else.
    if (entry.disabled) { playbooks.push({ name: playbookName, disabled: true }); continue }
    let body = clean(entry.body)
    let title = line(entry.title, PLUGIN_LIMITS.title)
    // The page's own heading is its title; it is kept apart from the text.
    const heading = body.match(/^#\s+(.+)\n*/)
    if (heading) { title ||= heading[1].trim(); body = body.slice(heading[0].length).trim() }
    if (!body) refuse(`playbook “${playbookName}” 没有内容 / the playbook "${playbookName}" is empty`)
    if (body.length > PLUGIN_LIMITS.body) refuse(`playbook “${playbookName}” 过长 / the playbook "${playbookName}" is too long (at most ${PLUGIN_LIMITS.body} characters)`)
    const when = line(entry.when ?? entry.description, PLUGIN_LIMITS.when)
    if (!when) refuse(`playbook “${playbookName}” 需要说明何时使用（description）/ the playbook "${playbookName}" must say when it applies (description)`)
    const tools = list(entry.tools).filter(tool => /^[a-z][a-z0-9_]{1,60}$/.test(tool)).slice(0, 30)
    playbooks.push({ name: playbookName, title: (title || playbookName.replace(/-/g, ' ').replace(/^./, letter => letter.toUpperCase())).slice(0, PLUGIN_LIMITS.title), when, body, ...(tools.length ? { tools } : {}) })
  }
  const venues = []
  for (const entry of Array.isArray(input.venues) ? input.venues : []) {
    const key = slug(entry?.key)
    if (!key || venues.some(venue => venue.key === key)) refuse(`评审场所需要唯一的名称 / each venue needs a name of its own (venues/<name>.md)`)
    if (entry.disabled) { venues.push({ key, disabled: true }); continue }
    const venueName = line(entry.name, 120)
    const rating = line(entry.rating, PLUGIN_LIMITS.rating)
    if (!venueName || !rating) refuse(`评审场所 “${key}” 需要 name 和 rating / the venue "${key}" needs a name and a rating (its scale) in its header`)
    const notes = clean(entry.notes)
    if (notes.length > PLUGIN_LIMITS.notes) refuse(`评审场所 “${key}” 过长 / the venue "${key}" is too long (at most ${PLUGIN_LIMITS.notes} characters)`)
    venues.push({ key, name: venueName, ...(line(entry.zh, 120) ? { zh: line(entry.zh, 120) } : {}), rating, notes })
  }
  if (venues.length > PLUGIN_LIMITS.venues) refuse(`一个插件最多 ${PLUGIN_LIMITS.venues} 个评审场所 / at most ${PLUGIN_LIMITS.venues} venues in a plugin`)
  const reviewers = []
  for (const entry of Array.isArray(input.reviewers) ? input.reviewers : []) {
    const seat = slug(entry?.seat)
    if (!SEATS.includes(seat)) refuse(`审稿人的席位只能是 ${SEATS.join('、')} / a reviewer's seat is one of ${SEATS.join(', ')} (reviewers/<seat>.md)`)
    if (reviewers.some(reviewer => reviewer.seat === seat)) refuse(`席位 “${seat}” 出现了两次 / the seat "${seat}" is there twice`)
    const brief = clean(entry.brief)
    if (!brief || brief.length > PLUGIN_LIMITS.brief) refuse(`审稿人 “${seat}” 的说明为空或过长 / the reviewer "${seat}" needs a brief of at most ${PLUGIN_LIMITS.brief} characters`)
    reviewers.push({ seat, en: line(entry.en, 60) || seat.replace(/^./, letter => letter.toUpperCase()), ...(line(entry.zh, 60) ? { zh: line(entry.zh, 60) } : {}), ...(line(entry.label, 8) ? { label: line(entry.label, 8) } : {}), brief })
  }
  const rules = clean(input.rules)
  if (rules.length > PLUGIN_LIMITS.rules) refuse(`rules.md 过长 / rules.md is too long (at most ${PLUGIN_LIMITS.rules} characters)`)
  if (!playbooks.length && !rules && !venues.length && !reviewers.length) refuse('插件是空的：需要 skills/<名称>/SKILL.md、rules.md、venues/ 或 reviewers/ / nothing in it: a plugin has playbooks (skills/<name>/SKILL.md), rules.md, venues/ or reviewers/')
  return { name, version: line(input.version, 40) || '0.1.0', description: line(input.description, PLUGIN_LIMITS.description), rules, playbooks, venues, reviewers }
}

/** A plugin as a folder of files: what Claude Code and Codex install as theirs, and what is imported back here. */
export function pluginFiles(plugin, { rules = true } = {}) {
  const manifest = { name: plugin.name, version: plugin.version, description: plugin.description || `Playbooks for working in Miraleaf: ${plugin.playbooks.map(entry => entry.name).join(', ')}.` }
  // A description is quoted: it is a sentence, and a sentence may hold a colon.
  const quoted = value => JSON.stringify(value)
  return [
    { path: '.claude-plugin/plugin.json', text: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: '.codex-plugin/plugin.json', text: `${JSON.stringify({ ...manifest, skills: './skills/' }, null, 2)}\n` },
    ...(rules && plugin.rules ? [{ path: 'rules.md', text: `${plugin.rules}\n` }] : []),
    ...plugin.playbooks.map(entry => ({ path: `skills/${entry.name}/SKILL.md`, text: entry.disabled ? `---\nname: ${entry.name}\ndisabled: true\n---\n` : `---\nname: ${entry.name}\ndescription: ${quoted(entry.when)}\n${entry.tools?.length ? `tools: ${entry.tools.join(', ')}\n` : ''}---\n# ${entry.title}\n\n${entry.body}\n` })),
    ...(plugin.venues ?? []).map(venue => ({ path: `venues/${venue.key}.md`, text: venue.disabled ? `---\ndisabled: true\n---\n` : `---\nname: ${quoted(venue.name)}\n${venue.zh ? `zh: ${quoted(venue.zh)}\n` : ''}rating: ${quoted(venue.rating)}\n---\n${venue.notes ? `${venue.notes}\n` : ''}` })),
    ...(plugin.reviewers ?? []).map(reviewer => ({ path: `reviewers/${reviewer.seat}.md`, text: `---\n${reviewer.label ? `label: ${reviewer.label}\n` : ''}en: ${quoted(reviewer.en)}\n${reviewer.zh ? `zh: ${quoted(reviewer.zh)}\n` : ''}---\n${reviewer.brief}\n` })),
  ]
}

/** The text files of a plugin folder on disk. */
export function folderFiles(dir) {
  const files = []
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(current, entry.name), relative)
      else if (/\.(md|json)$/i.test(entry.name)) files.push({ path: relative, text: fs.readFileSync(path.join(current, entry.name), 'utf8') })
    }
  }
  walk(dir, '')
  return files
}

/** A plugin folder on disk (the official one, or one a server installs), read and checked like an import. */
export function loadPluginFolder(dir, { official = false, version } = {}) {
  const read = readPluginFiles(folderFiles(dir).map(file => ({ ...file, path: `${path.basename(dir)}/${file.path}` })))
  return normalizePlugin({ ...read, ...(version ? { version } : {}) }, { official })
}
