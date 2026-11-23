#!/usr/bin/env node
// Measure layout presets with the local TeX and write shared/layout-presets.js.
//
//   node bin/layout-presets.mjs                      the classes of the TeX distribution (IEEEtran, acmart, llncs, …)
//   node bin/layout-presets.mjs --kits <folder> …    also the conference style files found in those folders
//   node bin/layout-presets.mjs --check              measure, compare with the file as it is, write nothing
//
// A preset is the profile of shared/layout-profile.js for one class or style file with one set of options, measured
// by compiling the probe skeleton. Options listed as `neutral` are candidates for "changes nothing on the page": each
// is measured too, and kept as neutral only if the profile comes out the same. Style files are identified by the hash
// of their content, so a folder of author kits can be measured without the kits entering the repository.
//
// Only point --kits at style files you trust: they are run by TeX.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PROFILE_VERSION, parseProbe, probeSource, styleHash } from '../shared/layout-profile.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const target = path.join(here, '..', 'shared', 'layout-presets.js')
const args = process.argv.slice(2)
const check = args.includes('--check')
const kitFolders = args.flatMap((arg, index) => arg === '--kits' ? args.slice(index + 1).filter(value => !value.startsWith('--')) : [])

const cross = (...lists) => lists.reduce((all, list) => all.flatMap(left => list.map(right => [...left, ...right])), [[]])

/**
 * Classes of the TeX distribution: the option sets worth a preset, the options that should be what the class does
 * anyway (`defaults`: adding one to the plain class changes nothing) and those that should change nothing at all
 * (`neutral`: nothing with the first variant, nothing with the last). Both lists are candidates until measured.
 */
const CLASSES = {
  IEEEtran: {
    variants: cross([[], ['conference'], ['technote'], ['compsoc'], ['conference', 'compsoc']], [[], ['a4paper']], [[], ['onecolumn']]),
    defaults: ['10pt', 'letterpaper', 'journal', 'twocolumn', 'twoside', 'final'], neutral: ['english', 'nofonttune'],
  },
  acmart: {
    variants: [[], ['acmsmall'], ['acmlarge'], ['acmtog'], ['sigconf'], ['sigplan']],
    defaults: ['manuscript', '9pt'], neutral: ['screen', 'review', 'anonymous', 'nonacm', 'natbib', 'authorversion', 'balance', 'timestamp', 'english'],
  },
  llncs: { variants: [[], ['runningheads'], ['a4paper'], ['a4paper', 'runningheads']], defaults: ['10pt', 'letterpaper'], neutral: ['oribibl', 'envcountsame', 'envcountsect', 'english'] },
  elsarticle: {
    variants: cross([[], ['review'], ['1p'], ['3p'], ['3p', 'twocolumn'], ['5p'], ['5p', 'twocolumn']], [[], ['12pt']]),
    defaults: ['preprint', '10pt'], neutral: ['number', 'numbers', 'authoryear', 'sort&compress', 'final', 'nopreprintline'],
  },
  'revtex4-2': {
    variants: cross([[], ['reprint'], ['preprint'], ['twocolumn']], [[], ['prl'], ['pra'], ['prb'], ['prd'], ['pre'], ['prx']]),
    defaults: ['aps', '10pt', 'letterpaper'], neutral: ['amsmath', 'amssymb', 'amsfonts', 'superscriptaddress', 'groupedaddress', 'showpacs', 'showkeys', 'nofootinbib', 'floatfix', 'longbibliography', 'nobibnotes', 'english'],
  },
  amsart: { variants: cross([[], ['11pt'], ['12pt']], [[], ['a4paper']]), defaults: ['10pt', 'letterpaper', 'twoside'], neutral: ['reqno', 'leqno', 'english'] },
  mnras: { variants: [[], ['onecolumn'], ['usenatbib'], ['onecolumn', 'usenatbib']], defaults: ['a4paper', 'twocolumn'], neutral: ['fleqn', 'usegraphicx', 'useAMS', 'usedcolumn'] },
  aastex631: { variants: [[], ['twocolumn'], ['manuscript'], ['preprint'], ['preprint2'], ['modern']], defaults: [], neutral: ['linenumbers', 'trackchanges', 'longauthor', 'astrosymb', 'anonymous'] },
}

/**
 * Conference style files, found by name in the folders given with --kits. `preamble` is the kit's own first lines with
 * the package options left open; `variants` are the option sets its authors use.
 */
const KITS = [
  { name: /^aaai2\d\.sty$|^aaai20\d\d\.sty$/, cls: 'article', classOptions: ['letterpaper'], variants: [[], ['submission']], extra: '\\usepackage[hyphens]{url}\\usepackage{graphicx}\\usepackage{natbib}\\usepackage{caption}\\frenchspacing' },
  { name: /^neurips_20\d\d\.sty$/, cls: 'article', classOptions: [], variants: cross([[], ['final'], ['preprint']], [[], ['nonatbib']]) },
  { name: /^icml20\d\d\.sty$/, cls: 'article', classOptions: [], variants: [[], ['accepted'], ['preprint']], extra: '\\usepackage{hyperref}' },
  { name: /^iclr20\d\d_conference\.sty$/, cls: 'article', classOptions: [], variants: [[]], extra: '\\usepackage{times}' },
  { name: /^acl\.sty$/, cls: 'article', classOptions: ['11pt'], variants: [[], ['review'], ['final'], ['preprint']], extra: '\\usepackage{times}\\usepackage{latexsym}' },
  { name: /^cvpr\.sty$/, cls: 'article', classOptions: ['10pt', 'twocolumn', 'letterpaper'], variants: [[], ['review'], ['pagenumbers'], ['final']] },
]

const tex = spawnSync('pdflatex', ['--version'], { encoding: 'utf8' })
if (tex.status !== 0) { console.error('pdflatex was not found: presets are measured with a local TeX distribution'); process.exit(1) }
const texName = tex.stdout.match(/\((TeX Live[^)]*|MiKTeX[^)]*)\)/)?.[1] ?? 'TeX'

/** Compile the skeleton behind a preamble and read the profile back. */
function measure(preamble, { cls, inputs = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-preset-'))
  try {
    fs.writeFileSync(path.join(dir, 'probe.tex'), probeSource(`${preamble}\n\\begin{document}`, { cls }))
    spawnSync('pdflatex', ['-interaction=nonstopmode', '-no-shell-escape', 'probe.tex'], { cwd: dir, encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20, env: { ...process.env, max_print_line: '10000', ...(inputs ? { TEXINPUTS: `${inputs}${path.delimiter}` } : {}) } })
    const log = fs.existsSync(path.join(dir, 'probe.log')) ? fs.readFileSync(path.join(dir, 'probe.log'), 'latin1') : ''
    const result = parseProbe(log)
    if (!result.ok) return result
    // A preset speaks of the class, not of this computer: the page is the paper the class set, whatever this TeX's default output size.
    const { page, ...profile } = result.profile
    return { ok: true, profile }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

const alike = (left, right) => {
  if (typeof left === 'number' && typeof right === 'number') return Math.abs(left - right) <= 0.34
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return left === right
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every(key => alike(left[key], right[key]))
}

/**
 * Whether two profiles describe the same page: numbers within a third of a point, everything else equal. Three
 * things an option may change without changing the page are left out: a two-sided class whose margins are the same
 * on both sides (IEEEtran), footnotes that exist with one option and are end notes with the other (revtex), and the
 * indent of a list by a few points (acmart with `review`: 28.7pt for 24.5pt) — the exact probe has the last word there.
 */
function same(left, right) {
  const trim = (profile, other) => {
    const { twoside, footnote, margin = {}, list = {}, ...rest } = profile
    const { leftEven, ...sides } = margin
    const { leftmargin, ...items } = list
    const near = Math.abs((leftmargin ?? 0) - (other.list?.leftmargin ?? 0)) < 5
    return { ...rest, margin: leftEven === undefined || Math.abs(leftEven - margin.left) < 0.34 ? sides : margin, list: near ? items : list, ...(footnote && other.footnote ? { footnote } : {}), ...(twoside && leftEven !== undefined && Math.abs(leftEven - margin.left) >= 0.34 ? { twoside } : {}) }
  }
  return alike(trim(left, right), trim(right, left))
}

const profiles = []
const indexOf = profile => {
  const text = JSON.stringify(profile)
  let index = profiles.findIndex(item => JSON.stringify(item) === text)
  if (index < 0) index = profiles.push(profile) - 1
  return index
}
const options = list => list.length ? `[${list.join(',')}]` : ''

const classes = {}
for (const [cls, spec] of Object.entries(CLASSES)) {
  if (spawnSync('kpsewhich', [`${cls}.cls`], { encoding: 'utf8' }).stdout.trim() === '') { console.log(`- ${cls}: not in this TeX distribution, skipped`); continue }
  const line = list => `\\documentclass${options(list)}{${cls}}`
  const variants = []
  for (const variant of spec.variants) {
    const result = measure(line(variant), { cls })
    if (!result.ok) { console.log(`  ${cls}${options(variant)}: ${result.error.split('\n')[0]}`); continue }
    variants.push({ options: variant, p: indexOf(result.profile), profile: result.profile })
  }
  if (!variants.length) continue
  const unchanged = (variant, option) => { const result = measure(line([...variant.options, option]), { cls }); return result.ok && same(result.profile, variant.profile) }
  const plain = variants.find(variant => !variant.options.length)
  const defaults = plain ? (spec.defaults ?? []).filter(option => unchanged(plain, option)) : []
  const neutral = spec.neutral.filter(option => [variants[0], variants[variants.length - 1]].every(variant => unchanged(variant, option)))
  classes[cls] = { defaults, neutral, variants: variants.map(({ options: list, p }) => ({ options: list, p })) }
  const dropped = [...(spec.defaults ?? []).filter(option => !defaults.includes(option)), ...spec.neutral.filter(option => !neutral.includes(option))]
  console.log(`- ${cls}: ${variants.length} variants, ${new Set(variants.map(variant => variant.p)).size} distinct; defaults: ${defaults.join(' ') || '—'}; neutral: ${neutral.join(' ') || '—'}${dropped.length ? `; measured and not so: ${dropped.join(' ')}` : ''}`)
}

const files = {}
for (const folder of kitFolders) {
  for (const name of fs.readdirSync(folder)) {
    const kit = KITS.find(item => item.name.test(name))
    if (!kit) continue
    const hash = styleHash(fs.readFileSync(path.join(folder, name), 'utf8'))
    const pkg = name.replace(/\.sty$/, '')
    const variants = []
    for (const variant of kit.variants) {
      const result = measure(`\\documentclass${options(kit.classOptions)}{${kit.cls}}\n\\usepackage${options(variant)}{${pkg}}\n${kit.extra ?? ''}`, { cls: kit.cls, inputs: path.resolve(folder) })
      if (!result.ok) { console.log(`  ${name}${options(variant)}: ${result.error.split('\n')[0]}`); continue }
      variants.push({ cls: kit.cls, classOptions: kit.classOptions, options: variant, p: indexOf(result.profile) })
    }
    if (!variants.length) continue
    files[hash] = { name, neutral: [], classNeutral: [], variants }
    console.log(`- ${name} (${hash.slice(0, 12)}…): ${variants.length} variants, ${new Set(variants.map(variant => variant.p)).size} distinct`)
  }
}

// Style files measured earlier stay unless they were measured again: a kit folder is not needed to regenerate the classes.
let previous = null
try { previous = (await import(`${target}?${Date.now()}`)).PRESETS } catch { /* no file yet */ }
if (previous?.version === PROFILE_VERSION) {
  for (const [hash, entry] of Object.entries(previous.files ?? {})) {
    if (files[hash]) continue
    files[hash] = { ...entry, variants: entry.variants.map(variant => ({ ...variant, p: indexOf(previous.profiles[variant.p]) })) }
  }
}

const presets = { version: PROFILE_VERSION, tex: texName, profiles, files, classes }
const text = `// Generated by bin/layout-presets.mjs with ${texName} — do not edit by hand.\n// Layout profiles (shared/layout-profile.js) measured ahead of time: \`classes\` by the name of a class of the TeX\n// distribution, \`files\` by the hash of a style file's content. A variant names its profile by index.\nexport const PRESETS = ${JSON.stringify(presets)}\n`
if (check) {
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
  console.log(current === text ? 'shared/layout-presets.js is up to date' : 'shared/layout-presets.js differs from what this TeX measures')
  process.exit(current === text ? 0 : 1)
}
fs.writeFileSync(target, text)
console.log(`wrote ${path.relative(process.cwd(), target)}: ${Object.keys(classes).length} classes, ${Object.keys(files).length} style files, ${profiles.length} profiles, ${(text.length / 1024).toFixed(1)} KB`)
