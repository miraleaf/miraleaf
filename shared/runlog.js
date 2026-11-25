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
 */

const ID = ['run_id', 'runid', 'run', 'id', 'name', 'experiment', 'exp']
const COMMIT = ['commit', 'sha', 'git_commit', 'git_sha', 'hash']
const STATUS = ['status', 'state', 'outcome', 'decision', 'keep']
const SUMMARY = ['description', 'desc', 'summary', 'note', 'notes', 'message', 'change', 'idea']
const TITLE = ['title', 'label']
const DROPPED = new Set(['discard', 'discarded', 'crash', 'crashed', 'fail', 'failed', 'error', 'reverted', 'reset'])

const pick = (row, names) => { for (const name of names) if (row[name] !== undefined && row[name] !== '') return row[name]; return undefined }
const numeric = value => typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))

/** One delimited line, with double-quoted fields ("a, b" and "" for a quote). */
function splitLine(line, delimiter) {
  const out = []
  let field = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') { field += '"'; index += 1 } else if (char === '"') quoted = false
      else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === delimiter) { out.push(field); field = '' } else field += char
  }
  out.push(field)
  return out.map(value => value.trim())
}

function rows(text, filename) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#'))
  if (!lines.length) return []
  if (/\.jsonl?$/i.test(filename) || lines[0].trim().startsWith('{')) {
    return lines.map((line, index) => {
      try { return JSON.parse(line) } catch { throw new Error(`line ${index + 1} is not JSON`) }
    }).filter(row => row && typeof row === 'object' && !Array.isArray(row))
  }
  const delimiter = /\.tsv$/i.test(filename) || lines[0].includes('\t') ? '\t' : ','
  const header = splitLine(lines[0], delimiter).map(name => name.toLowerCase().replace(/[^\w.@-]+/g, '_'))
  return lines.slice(1).map(line => Object.fromEntries(splitLine(line, delimiter).map((value, index) => [header[index] ?? `column${index + 1}`, value])))
}

/** The runs of a log file, as `ingestRun` takes them. `prefix` names runs without an id (default: the file's name). */
export function parseRunLog(text, filename = 'results.tsv', { prefix } = {}) {
  const stem = (prefix ?? String(filename).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')) || 'run'
  const known = new Set([...ID, ...COMMIT, ...STATUS, ...SUMMARY, ...TITLE, 'metrics', 'config', 'params', 'hyperparameters'])
  return rows(text, filename).map((row, index) => {
    const flat = Object.fromEntries(Object.entries(row).map(([name, value]) => [name.toLowerCase(), value]))
    const runId = String(pick(flat, ID) ?? `${stem}#${index + 1}`).slice(0, 180)
    const commit = String(pick(flat, COMMIT) ?? '').trim()
    let status = pick(flat, STATUS)
    if (typeof status === 'boolean') status = status ? 'keep' : 'discard'
    status = status === undefined ? undefined : String(status).trim().toLowerCase().slice(0, 40)
    const metrics = {}
    const config = {}
    for (const [name, value] of Object.entries(row)) {
      if (known.has(name.toLowerCase())) continue
      if (numeric(value)) metrics[name.slice(0, 80)] = Number(value)
      else if (value !== '' && value !== null && value !== undefined) config[name.slice(0, 80)] = typeof value === 'object' ? value : String(value).slice(0, 300)
    }
    for (const nested of ['metrics']) if (row[nested] && typeof row[nested] === 'object') for (const [name, value] of Object.entries(row[nested])) if (numeric(value) || typeof value === 'string') metrics[name.slice(0, 80)] = numeric(value) ? Number(value) : String(value).slice(0, 80)
    for (const nested of ['config', 'params', 'hyperparameters']) if (row[nested] && typeof row[nested] === 'object') Object.assign(config, row[nested])
    const hex = /^[a-f\d]{7,40}$/i.test(commit) || /^[a-f\d]{64}$/i.test(commit)
    const dropped = status !== undefined && DROPPED.has(status)
    if (hex && dropped) config.commit = commit
    const summary = pick(flat, SUMMARY)
    const title = pick(flat, TITLE)
    return Object.fromEntries(Object.entries({
      runId, title: title ? String(title).slice(0, 160) : undefined, summary: summary ? String(summary).slice(0, 1600) : undefined, status,
      metrics: Object.fromEntries(Object.entries(metrics).slice(0, 120)), config,
      commit: hex && !dropped ? { commit } : undefined,
    }).filter(([, value]) => value !== undefined))
  })
}

/** Whether a run was thrown away by its loop (discarded, crashed): such runs stay in the graph but are not shown by default. */
export const droppedRun = status => DROPPED.has(String(status ?? '').toLowerCase())
