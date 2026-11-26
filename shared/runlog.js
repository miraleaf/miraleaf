/**
 * Experiment logs as runs of the project's experiment graph (lib/ontology.mjs
 * `ingestRun`): the `results.tsv` an autoresearch-style loop appends a row to
 * per experiment (commit, metric, memory, keep / discard / crash, description),
 * any CSV or TSV with a header row, and JSON Lines (one run per line, with
 * `metrics` and `config` objects or flat fields).
 *
 * Columns are read by name: an id (`run`, `run_id`, `id`, `name`), a commit
 * (`commit`, `sha`), a status (`status`, `state`), a description
 * (`description`, `summary`, `note`), a title; every other numeric column is
 * a metric and every other column a setting. A row without an id is named by
 * its position in the file (`results#12`), which stays the same as long as
 * the file only grows: logging the file again updates the runs it had and adds
 * the new ones. A discarded or crashed run keeps its commit as a setting
 * rather than as a commit of the graph — such commits are usually reset away.
 *
 * A log is read in time that grows with its length, whatever it holds: a line of more than MAX_LINE characters or a
 * row of more than MAX_COLUMNS fields is refused (a row of two million fields took half a minute to read), and so is
 * a log of more runs than the caller takes (`maxRuns`), before its rows are read.
 */

export const MAX_LINE = 200_000
export const MAX_COLUMNS = 500

const ID = ['run_id', 'runid', 'run', 'id', 'name', 'experiment', 'exp']
const COMMIT = ['commit', 'sha', 'git_commit', 'git_sha', 'hash']
const STATUS = ['status', 'state', 'outcome', 'decision', 'keep']
const SUMMARY = ['description', 'desc', 'summary', 'note', 'notes', 'message', 'change', 'idea']
const TITLE = ['title', 'label']
const NESTED = ['metrics', 'config', 'params', 'hyperparameters']
const DROPPED = new Set(['discard', 'discarded', 'crash', 'crashed', 'fail', 'failed', 'error', 'reverted', 'reset'])

const pick = (row, names) => { for (const name of names) if (row[name] !== undefined && row[name] !== '') return row[name]; return undefined }
const numeric = value => typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))

/** One delimited line, with double-quoted fields ("a, b" and "" for a quote). `number`: which line, for the message when it has too many fields. */
function splitLine(line, delimiter, number) {
  const out = []
  let field = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { field += '"'; index += 1 } else if (char === '"') quoted = false
      else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === delimiter) {
      if (out.length >= MAX_COLUMNS - 1) throw new Error(`line ${number} has more than ${MAX_COLUMNS} columns`)
      out.push(field)
      field = ''
    } else field += char
  }
  out.push(field)
  return out.map(value => value.trim())
}

/** A name that an object lists before its other names, in numeric order: a whole number below 2^32 - 1. */
const isIndex = name => /^(?:0|[1-9]\d{0,9})$/.test(name) && Number(name) < 4294967295

/**
 * Names and values in the order an object made of them lists them (a name used twice keeps its first place and its
 * last value; whole numbers come first, in order), without making the object: a wide one per row is what is slow.
 */
function listed(pairs) {
  const map = new Map(pairs)
  // An object made by assignment has no field of this name.
  map.delete('__proto__')
  const fields = [...map]
  if (!fields.some(([name]) => isIndex(name))) return fields
  return [...fields.filter(([name]) => isIndex(name)).sort((a, b) => Number(a[0]) - Number(b[0])), ...fields.filter(([name]) => !isIndex(name))]
}

/** The rows of a log: each row's fields as [name, value], and the row itself when it is an object of a JSON line. */
function rows(text, filename, maxRuns) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#'))
  if (!lines.length) return []
  const long = lines.findIndex(line => line.length > MAX_LINE)
  if (long >= 0) throw new Error(`line ${long + 1} is longer than ${MAX_LINE} characters`)
  const json = /\.jsonl?$/i.test(filename) || lines[0].trim().startsWith('{')
  if (lines.length - (json ? 0 : 1) > maxRuns) throw new Error(`more than ${maxRuns} runs: send it in parts`)
  if (json) {
    const fields = value => value && typeof value === 'object' ? Object.keys(value).length : 0
    return lines.map((line, index) => {
      let row
      try { row = JSON.parse(line) } catch { throw new Error(`line ${index + 1} is not JSON`) }
      // A line that is not an object is left out below; an object's own fields and those of its metrics and settings are counted.
      if (row && typeof row === 'object' && !Array.isArray(row) && Math.max(fields(row), ...NESTED.map(name => fields(row[name]))) > MAX_COLUMNS) throw new Error(`line ${index + 1} has more than ${MAX_COLUMNS} fields`)
      return row
    }).filter(row => row && typeof row === 'object' && !Array.isArray(row)).map(row => ({ fields: Object.entries(row), row }))
  }
  const delimiter = /\.tsv$/i.test(filename) || lines[0].includes('\t') ? '\t' : ','
  const header = splitLine(lines[0], delimiter, 1).map(name => name.toLowerCase().replace(/[^\w.@-]+/g, '_'))
  return lines.slice(1).map((line, index) => ({ fields: listed(splitLine(line, delimiter, index + 2).map((value, column) => [header[column] ?? `column${column + 1}`, value])), row: null }))
}

/**
 * The runs of a log file, as `ingestRun` takes them. `prefix` names runs without an id (default: the file's name).
 * `maxRuns`: a log of more rows is refused. Throws an Error that says what is wrong with the file.
 */
export function parseRunLog(text, filename = 'results.tsv', { prefix, maxRuns = Infinity } = {}) {
  const stem = (prefix ?? String(filename).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')) || 'run'
  const known = new Set([...ID, ...COMMIT, ...STATUS, ...SUMMARY, ...TITLE, 'metrics', 'config', 'params', 'hyperparameters'])
  return rows(text, filename, maxRuns).map(({ fields, row }, index) => {
    // The columns read by name, under their names in lower case; every other one is a metric or a setting.
    const flat = {}
    const measured = []
    const config = {}
    for (const [name, value] of fields) {
      const lower = name.toLowerCase()
      if (known.has(lower)) flat[lower] = value
      else if (numeric(value)) measured.push([name.slice(0, 80), Number(value)])
      else if (value !== '' && value !== null && value !== undefined && name !== '__proto__') config[name.slice(0, 80)] = typeof value === 'object' ? value : String(value).slice(0, 300)
    }
    const runId = String(pick(flat, ID) ?? `${stem}#${index + 1}`).slice(0, 180)
    const commit = String(pick(flat, COMMIT) ?? '').trim()
    let status = pick(flat, STATUS)
    if (typeof status === 'boolean') status = status ? 'keep' : 'discard'
    status = status === undefined ? undefined : String(status).trim().toLowerCase().slice(0, 40)
    for (const nested of ['metrics']) if (row?.[nested] && typeof row[nested] === 'object') for (const [name, value] of Object.entries(row[nested])) if (numeric(value) || typeof value === 'string') measured.push([name.slice(0, 80), numeric(value) ? Number(value) : String(value).slice(0, 80)])
    for (const nested of ['config', 'params', 'hyperparameters']) if (row?.[nested] && typeof row[nested] === 'object') Object.assign(config, row[nested])
    const metrics = Object.fromEntries(listed(measured).slice(0, 120))
    const hex = /^[a-f\d]{7,40}$/i.test(commit) || /^[a-f\d]{64}$/i.test(commit)
    const dropped = status !== undefined && DROPPED.has(status)
    if (hex && dropped) config.commit = commit
    const summary = pick(flat, SUMMARY)
    const title = pick(flat, TITLE)
    return Object.fromEntries(Object.entries({
      runId, title: title ? String(title).slice(0, 160) : undefined, summary: summary ? String(summary).slice(0, 1600) : undefined, status,
      metrics, config,
      commit: hex && !dropped ? { commit } : undefined,
    }).filter(([, value]) => value !== undefined))
  })
}

/** Whether a run was thrown away by its loop (discarded, crashed): such runs stay in the graph but are not shown by default. */
export const droppedRun = status => DROPPED.has(String(status ?? '').toLowerCase())
