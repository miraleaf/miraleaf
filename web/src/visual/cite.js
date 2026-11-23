import { bibText, isCiteCommand } from '@shared/texdoc.js'
import { alphaLabel, compressNumbers, pagePrefix, referenceParts, shortNames, sortReferences, standardReference } from '@shared/bibstyle.js'
import { formatEntry, parseBibtex, sortKey } from '@shared/docx/bib.js'

/**
 * Citations and reference lists of biblatex and of GB/T 7714 for the Visual
 * view: \parencite, \textcite, \footcite, \autocite, \fullcite and the rest,
 * numbered or labelled as the style in use does it. Documents on plain BibTeX
 * or natbib styles keep the engine's own drawing (`legacy`), so nothing
 * changes for them.
 */
export function createCitations({ esc, chip, inline, getState, note }) {
  const html = parts => parts.map(part => part.i ? `<i>${esc(part.v)}</i>` : esc(part.v)).join('')

  function reset(state) {
    const bib = state.layout.bib ?? { format: 'plain', system: 'bibtex', kind: 'numeric' }
    const cited = state.doc.citations ?? []
    const keys = state.doc.nocite ? [...new Set([...cited, ...Object.keys(state.bib)])] : cited
    const order = sortReferences(keys, state.bib, bib)
    state.cite = {
      bib, order, seen: new Set(),
      // Plain BibTeX and natbib styles: drawn by the engine as before.
      legacy: bib.format === 'plain' && bib.system !== 'biblatex',
      numbers: new Map(order.map((key, index) => [key, index + 1])),
    }
    // A numbered list of a BibTeX style (plain, abbrv, acm, siam, IEEEtran …). The engine draws the citations, but the numbers
    // are BibTeX's: the styles that sort number the list by name, not in the order of citation, so [1] in the text must be
    // the first name of the alphabet as in the PDF. And each entry is set as the style family sets it — the layouts the Word
    // export uses (shared/docx/bib.js) — instead of one author–year form for every style.
    if (state.cite.legacy && state.layout.cite === 'numeric') {
      const raw = {}
      for (const [path, text] of Object.entries(state.texts ?? {})) if (/\.bib$/i.test(path)) Object.assign(raw, parseBibtex(text))
      const bst = String(bib.style ?? '').toLowerCase()
      const format = /^ieee/.test(bst) || state.layout.name === 'IEEE' ? 'ieee' : 'plain'
      const abbreviate = /^(abbrv|ieeetr|acm|siam)/.test(bst)
      if (bib.sort === 'name') keys.filter(key => state.bib[key] && raw[key]).sort((a, b) => sortKey(raw[a]).localeCompare(sortKey(raw[b]))).forEach((key, index) => state.citeNumber.set(key, index + 1))
      // Accents written as TeX writes them (Doll{\'a}r) are letters on the page.
      const accents = text => text.replace(/\{?\\(?:[`'^"~=.]|[uvHtcdbk](?![a-zA-Z]))\s*\{?\\?[a-zA-Z]\}?\}?|\{?\\(?:ss|ae|oe|aa|o|l|AE|OE|AA|O|L)(?![a-zA-Z])\{?\}?\}?/g, written => bibText(written))
      state.cite.entry = key => raw[key] ? inline(accents(formatEntry(raw[key], format, { abbreviate }))) : null
    }
  }

  /** Arguments of a citation command as groups: [{ pre, post, keys }] (one group, or one per {keys} of a multi-cite). */
  function groupsOf(args) {
    const groups = []
    let notes = []
    for (const arg of args) {
      if (arg.optional) { notes.push(arg.value); continue }
      const keys = arg.value.split(',').map(key => key.trim()).filter(Boolean)
      groups.push({ pre: notes.length > 1 ? notes[0] : '', post: notes.length > 1 ? notes[1] : notes[0] ?? '', keys })
      notes = []
    }
    return groups
  }

  const titleOf = entry => {
    if (!entry) return ''
    const title = esc(entry.fields?.title ?? entry.title ?? '')
    return /^(article|inproceedings|conference|incollection|inbook|phdthesis|mastersthesis|thesis)$/.test(entry.type) ? `“${title}”` : `<i>${title}</i>`
  }

  function command(node) {
    const state = getState()
    const { name, args, raw } = node
    if (!isCiteCommand(name) || !state?.cite) return null
    const { bib, legacy } = state.cite
    if (legacy && /^cite/.test(name)) return null
    if (/^(nocite|pnocite)$/i.test(name)) return chip(raw, '', 'hidden')
    const groups = groupsOf(args)
    for (const group of groups) for (const key of group.keys) state.cited.add(key)
    const gb = bib.format === 'gb7714'
    const natbib = bib.system !== 'biblatex'
    // biblatex's gb7714-2015 sorts the keys of one citation as the list is sorted.
    if (gb && !natbib) for (const group of groups) group.keys.sort((a, b) => (state.cite.numbers.get(a) ?? 1e9) - (state.cite.numbers.get(b) ?? 1e9))
    // GB/T 7714 prints the page of a citation raised, after the citation: [5]²⁵, He et al. [6]⁴⁰, (李航, 2019)²⁵ — as TeX does
    // with gbt7714 and with biblatex's gb7714-2015 (which writes "p. 25" up there for \parencite, and keeps the page inside the
    // parentheses of a \textcite). The Word export follows the same rules (shared/docx/convert.js), checked against TeX's PDF.
    const raised = (value, prefixed = false) => value ? `<sup>${inline(prefixed ? pagePrefix(value) : value)}</sup>` : ''
    const names = entry => esc(shortNames(entry, { max: gb ? 1 : natbib ? 2 : 3, and: state.layout.names?.and && state.layout.lang !== 'en' ? state.layout.names.and : 'and' }))
    const entryOf = key => state.bib[key]
    const yearSep = gb || bib.format === 'apa' || (natbib && !state.layout.known) ? ', ' : ' '
    const post = value => value ? `, ${inline(natbib || gb ? value : pagePrefix(value))}` : ''
    const pre = value => value ? `${inline(value)} ` : ''
    const [open, close] = bib.brackets ?? ['[', ']']
    const sup = body => `<sup>${body}</sup>`
    const missing = key => `<b>${esc(key)}?</b>`

    // The command in terms of biblatex's: \citep is \parencite, \citet is \textcite, a multi-cite is its single form.
    let kind = name[0].toLowerCase() + name.slice(1)
    if (/cites$/.test(kind)) kind = kind.slice(0, -1)
    kind = { citep: 'parencite', citet: 'textcite', citealp: 'cite', citealt: 'cite', citeauthoryear: 'textcite', smartcite: 'autocite', footcitetext: 'footcite', notecite: 'parencite' }[kind] ?? kind
    if (kind === 'autocite') kind = { inline: 'parencite', footnote: 'footcite', superscript: 'supercite', plain: 'cite' }[bib.autocite] ?? 'parencite'
    // natbib's \cite is textual in author–year styles; biblatex's gb7714-2015ay puts it in parentheses.
    if (kind === 'cite' && bib.kind === 'authoryear' && name === 'cite') kind = natbib ? 'textcite' : gb ? 'parencite' : 'cite'
    const noNote = state.inNote || !state.notes
    if (kind === 'footcite' && noNote) kind = 'parencite'
    if (kind === 'footfullcite' && noNote) kind = 'fullcite'

    const full = key => entryOf(key) ? html(bib.format === 'gb7714' ? referenceParts(entryOf(key), bib) : standardReference(entryOf(key), { year: bib.kind === 'authoryear' ? 'label' : 'end' })).replace(/\.$/, '') : missing(key)
    if (kind === 'citeauthor') return chip(raw, groups.flatMap(group => group.keys).map(key => entryOf(key) ? names(entryOf(key)) : missing(key)).join('; '), 'cite')
    if (kind === 'citeyear' || kind === 'citeyearpar') { const years = groups.flatMap(group => group.keys).map(key => esc(entryOf(key)?.year ?? '?')).join(', '); return chip(raw, kind === 'citeyearpar' ? `(${years})` : years, 'cite') }
    if (kind === 'citetitle') return chip(raw, groups.flatMap(group => group.keys).map(key => titleOf(entryOf(key)) || missing(key)).join('; '), 'cite')
    if (kind === 'fullcite') return chip(raw, groups.flatMap(group => group.keys).map(full).join('; '), 'cite wrap')

    // One key's label, without brackets.
    const label = key => {
      const entry = entryOf(key)
      if (!entry) return missing(key)
      if (bib.kind === 'numeric') return String(state.cite.numbers.get(key) ?? '?')
      if (bib.kind === 'alphabetic') return esc(alphaLabel(entry))
      if (bib.kind === 'authoryear') return `${names(entry)}${yearSep}${esc(entry.year)}`
      // Title styles: the whole reference the first time (verbose), author and title after that.
      if (bib.kind === 'verbose' && !state.cite.seen.has(key)) { state.cite.seen.add(key); return full(key) }
      return `${names(entry)}, ${titleOf(entry)}`
    }
    const numeric = bib.kind === 'numeric'
    const labelled = numeric || bib.kind === 'alphabetic'
    const inside = (group, withNotes = true) => {
      const plainNumbers = numeric && bib.compress && group.keys.every(key => state.cite.numbers.has(key))
      const body = plainNumbers ? compressNumbers(group.keys.map(key => state.cite.numbers.get(key)), { min: gb ? 2 : 3, dash: gb ? '-' : '–' }) : group.keys.map(label).join(numeric ? ', ' : '; ')
      return withNotes ? `${pre(group.pre)}${body}${post(group.post)}` : body
    }
    const joined = () => groups.map(group => inside(group)).join(labelled && !gb ? (numeric ? ', ' : '; ') : '; ')

    const footnoted = body => {
      state.footnotes += 1
      const index = note(`${body}.`)
      state.notes[index].label = String(state.footnotes)
      return `<span class="tx fn cite" contenteditable="false" data-tex="${esc(raw)}" data-fn="${index}"><sup>${state.footnotes}</sup></span>`
    }
    // A verbose style names the author in the text and gives the reference in a footnote.
    if (kind === 'textcite' && bib.kind === 'verbose' && !noNote) {
      const keys = groups.flatMap(group => group.keys)
      const who = keys.map(key => entryOf(key) ? names(entryOf(key)) : missing(key)).join(', ')
      return `<span class="tx cite" contenteditable="false" data-tex="${esc(raw)}">${who}</span>${footnoted(joined()).replace(`data-tex="${esc(raw)}"`, 'data-tex=""')}`
    }
    if (kind === 'textcite') {
      const one = (key, group) => {
        const entry = entryOf(key)
        if (!entry) return missing(key)
        if (labelled && gb && natbib) return `${names(entry)} ${open}${label(key)}${close}${raised(group.post)}`
        if (labelled) return `${names(entry)} ${open}${label(key)}${post(group.post)}${close}`
        if (bib.kind === 'authoryear' && gb && natbib) return name === 'cite' && group.post ? `(${names(entry)}, ${esc(entry.year)})${raised(group.post)}` : `${names(entry)} (${esc(entry.year)})${raised(group.post)}`
        if (bib.kind === 'authoryear' && gb) return `${names(entry)} (${esc(entry.year)}${group.post ? `, ${inline(pagePrefix(group.post))}` : ''})`
        if (bib.kind === 'authoryear') return `${names(entry)} (${pre(group.pre)}${esc(entry.year)}${post(group.post)})`
        return `${names(entry)} (${titleOf(entry)}${post(group.post)})`
      }
      return chip(raw, groups.flatMap(group => group.keys.map(key => one(key, group))).join(gb ? '; ' : ', '), 'cite')
    }
    if (kind === 'footcite' || kind === 'footfullcite') {
      return footnoted(kind === 'footfullcite' ? groups.flatMap(group => group.keys).map(full).join('; ') : joined())
    }
    if (kind === 'supercite' || (numeric && bib.superscript && kind === 'cite')) {
      // GB/T 7714 keeps the brackets up there, and a page number follows them.
      const body = gb ? groups.map(group => `${open}${inside(group, false)}${close}${group.post ? esc(group.post) : ''}`).join('') : groups.map(group => inside(group, false)).join(', ')
      return chip(raw, sup(body), 'cite')
    }
    if (kind === 'cite' && !labelled) return chip(raw, joined(), 'cite')
    if (gb && !labelled) return chip(raw, groups.map(group => `(${pre(group.pre)}${inside(group, false)})${raised(group.post, !natbib && name !== 'cite')}`).join(''), 'cite')
    if (gb) return chip(raw, groups.map(group => `${open}${pre(group.pre)}${inside(group, false)}${close}${raised(group.post)}`).join(''), 'cite')
    return chip(raw, `${labelled ? open : '('}${joined()}${labelled ? close : ')'}`, 'cite')
  }

  /** The entries of the reference list as elements, or null when the engine draws them. */
  function bibliography(block, { make, tag }) {
    const state = getState()
    const { bib, legacy, order } = state.cite
    const layout = state.layout
    if (legacy) {
      // Same entries as the engine's, under a heading this module draws (a chapter, or a name that is not "References").
      if (!layout.chapters && layout.lang === 'en' && !block.title && !layout.cjk) return null
      const keys = [...state.cited].filter(key => state.bib[key])
      if (layout.cite === 'numeric') keys.sort((a, b) => state.citeNumber.get(a) - state.citeNumber.get(b))
      else keys.sort((a, b) => (state.bib[a].authors[0] ?? '').localeCompare(state.bib[b].authors[0] ?? '') || state.bib[a].year.localeCompare(state.bib[b].year))
      return keys.map(key => {
        const entry = state.bib[key]
        const set = state.cite.entry?.(key)
        if (set) return tag(make('p', 'vbib num', `<span class="label">[${state.citeNumber.get(key)}]</span><span>${set}</span>`))
        return tag(make('p', 'vbib', `${layout.cite === 'numeric' ? `[${state.citeNumber.get(key)}] ` : ''}${esc(entry.authorText)}${entry.authorText.endsWith('.') ? '' : '.'} ${esc(entry.year)}. ${esc(entry.title)}.${entry.venue ? ` <i>${esc(entry.venue)}</i>.` : ''}`))
      })
    }
    const labelled = bib.kind === 'numeric' || bib.kind === 'alphabetic'
    return order.map(key => {
      const entry = state.bib[key]
      const body = html(referenceParts(entry, bib))
      const mark = bib.kind === 'numeric' ? state.cite.numbers.get(key) : bib.kind === 'alphabetic' ? alphaLabel(entry) : null
      const element = labelled ? make('p', `vbib ${bib.format === 'gb7714' ? 'gb' : 'num'}`, `<span class="label">[${esc(mark)}]</span><span>${body}</span>`) : make('p', 'vbib hang', body)
      element.style.overflowWrap = 'anywhere'
      return tag(element)
    })
  }

  return { reset, command, bibliography }
}
