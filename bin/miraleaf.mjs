#!/usr/bin/env node
/**
 * miraleaf — command-line companion.
 *
 *   miraleaf log-run   push an experiment run (metrics, config, git commit,
 *                       datasets, artifacts) into a project's ontology
 *   miraleaf scan      analyse a local research repo (code, results, figures,
 *                       git commit) and build the project's ontology network;
 *                       only a structural summary is uploaded, never source code
 *   miraleaf user      create a user / reset a password / grant admin
 *                       (operates directly on the server's data directory)
 *   miraleaf read | search | edit | diff | comment | mcp | …
 *                       work on a project from outside with an access token:
 *                       sdk/miraleaf.mjs (docs/SDK.md), `miraleaf sdk --help`
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { loadPlugins } from '../lib/plugins.mjs'
import { withLegacyNames } from '../lib/config.mjs'

withLegacyNames(process.env) // SUPERLEAF_* settings from before the rename still count

const [command, ...rest] = process.argv.slice(2)

function git(args) {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}

/** git@github.com:org/repo.git → https://github.com/org/repo */
export function normalizeRemote(remote) {
  if (!remote) return undefined
  const ssh = remote.match(/^git@([^:]+):(.+?)(\.git)?$/)
  const url = ssh ? `https://${ssh[1]}/${ssh[2]}` : remote.replace(/\.git$/, '').replace(/^ssh:\/\/git@/, 'https://')
  return /^https?:\/\//.test(url) ? url.replace(/\/\/[^@/]+@/, '//') : undefined
}

function keyValues(list = []) {
  const out = {}
  for (const item of list) {
    const index = item.indexOf('=')
    if (index < 1) throw new Error(`expected key=value, got ${item}`)
    const value = item.slice(index + 1)
    out[item.slice(0, index)] = value !== '' && Number.isFinite(Number(value)) ? Number(value) : value
  }
  return out
}

async function logRun(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      server: { type: 'string', default: process.env.MIRALEAF_URL },
      project: { type: 'string', default: process.env.MIRALEAF_PROJECT },
      token: { type: 'string', default: process.env.MIRALEAF_TOKEN },
      'run-id': { type: 'string' },
      title: { type: 'string' },
      source: { type: 'string' },
      status: { type: 'string' },
      metric: { type: 'string', multiple: true },
      metrics: { type: 'string' },
      config: { type: 'string', multiple: true },
      dataset: { type: 'string', multiple: true },
      artifact: { type: 'string', multiple: true },
      from: { type: 'string' },
      prefix: { type: 'string' },
      'no-git': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || (!values['run-id'] && !values.from)) {
    console.log(`Usage: miraleaf log-run --run-id ID [options]
       miraleaf log-run --from results.tsv [--prefix NAME]

  --server URL           Miraleaf URL (or MIRALEAF_URL)
  --project ID           project id (or MIRALEAF_PROJECT)
  --token TOKEN          access token with ontology scope (or MIRALEAF_TOKEN)
  --metric k=v           repeatable; or --metrics results.json
  --config k=v           repeatable hyper-parameters
  --dataset name@ver     repeatable
  --artifact title=path[#label]   repeatable, e.g. "Main table=results/main.csv#tab:main"
  --from FILE            a loop's whole log: results.tsv (commit, metric, status, description), any CSV or
                         TSV with a header row, or JSON Lines — one run per row; logging it again updates
                         the runs it had and adds the new ones (a row without an id is FILE#line)
  --prefix NAME          name rows without an id NAME#line instead
  --no-git               do not record the current git commit (with --from: the repository's address)`)
    process.exit(values.help ? 0 : 1)
  }
  for (const key of ['server', 'project', 'token']) if (!values[key]) throw new Error(`--${key} is required`)
  if (values.from) {
    const { parseRunLog } = await import('../shared/runlog.js')
    const runs = parseRunLog(readFileSync(values.from, 'utf8'), path.basename(values.from), { prefix: values.prefix })
    if (!runs.length) throw new Error(`no runs in ${values.from}`)
    // The commits are this repository's: their address goes with them, so the paper links to the code.
    const repo = values['no-git'] ? undefined : normalizeRemote(git(['config', '--get', 'remote.origin.url']))
    if (repo) for (const run of runs) if (run.commit) run.commit.repo = repo
    let logged = 0
    for (let start = 0; start < runs.length; start += 1000) {
      const response = await fetch(`${values.server.replace(/\/+$/, '')}/api/projects/${values.project}/ontology/runs`, {
        method: 'POST', headers: { authorization: `Bearer ${values.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ runs: runs.slice(start, start + 1000) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`)
      logged += data.runs.length
    }
    const kept = runs.filter(run => !['discard', 'discarded', 'crash', 'crashed', 'fail', 'failed'].includes(run.status)).length
    console.log(`logged ${logged} run(s) from ${values.from}: ${kept} kept, ${logged - kept} discarded or crashed`)
    return
  }
  const metrics = { ...(values.metrics ? JSON.parse(readFileSync(values.metrics, 'utf8')) : {}), ...keyValues(values.metric) }
  const body = {
    runId: values['run-id'], title: values.title, source: values.source, status: values.status,
    metrics, config: keyValues(values.config),
    datasets: (values.dataset ?? []).map(item => { const [title, version = 'unversioned'] = item.split('@'); return { title, version } }),
    artifacts: (values.artifact ?? []).map(item => {
      const [title, target = ''] = item.split('=')
      const [file, label] = target.split('#')
      return { title, ...(file ? { file } : {}), ...(label ? { label } : {}) }
    }),
  }
  if (!values['no-git']) {
    const commit = git(['rev-parse', 'HEAD'])
    if (commit) {
      body.commit = { commit, repo: normalizeRemote(git(['config', '--get', 'remote.origin.url'])), title: git(['log', '-1', '--format=%s']).slice(0, 160) || undefined }
      if (git(['status', '--porcelain'])) console.warn('warning: working tree has uncommitted changes; the run is linked to HEAD')
    }
  }
  const response = await fetch(`${values.server.replace(/\/+$/, '')}/api/projects/${values.project}/ontology/runs`, {
    method: 'POST',
    headers: { authorization: `Bearer ${values.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`)
  console.log(`logged run ${body.runId}: ${JSON.stringify(data)}`)
}

/** Every file under `root` as scanner input; .git is listed only as far as HEAD/refs/config. */
export function listLocal(root) {
  const out = []
  const walk = (dir, relative) => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (rel === '.git') {
          for (const name of ['HEAD', 'config', 'packed-refs']) { try { statSync(path.join(full, name)); out.push({ path: `.git/${name}`, size: 0, read: async () => readFileSync(path.join(full, name), 'utf8') }) } catch { /* absent */ } }
          try {
            const ref = readFileSync(path.join(full, 'HEAD'), 'utf8').match(/^ref:\s*(.+)$/m)?.[1]?.trim()
            if (ref && !ref.includes('..')) { statSync(path.join(full, ref)); out.push({ path: `.git/${ref}`, size: 0, read: async () => readFileSync(path.join(full, ref), 'utf8') }) }
          } catch { /* packed */ }
          continue
        }
        if (entry.name.startsWith('.') && entry.name !== '.github') continue
        if (['node_modules', '__pycache__', 'venv', 'site-packages', 'wandb', 'checkpoints'].includes(entry.name)) continue
        walk(full, rel)
      } else if (entry.isFile()) {
        let size = 0
        try { size = statSync(full).size } catch { continue }
        out.push({ path: rel, size, read: async () => readFileSync(full, 'utf8') })
      }
    }
  }
  walk(root, '')
  return out
}

async function scan(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      server: { type: 'string', default: process.env.MIRALEAF_URL },
      project: { type: 'string', default: process.env.MIRALEAF_PROJECT },
      token: { type: 'string', default: process.env.MIRALEAF_TOKEN },
      'dry-run': { type: 'boolean', default: false },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(`Usage: miraleaf scan [DIR] [--dry-run] [--out summary.json]

  Analyses DIR (default: current directory) on this machine and uploads a
  structural summary: file paths, function names, which files scripts read and
  write, numbers found in result files (json/csv), figures, the git commit.
  Source code is not uploaded. .env, keys and credential files are never opened.

  --dry-run              print what would be uploaded and stop
  --out FILE             also write the summary to FILE
  --server/--project/--token   as for log-run (or MIRALEAF_URL / _PROJECT / _TOKEN)`)
    process.exit(0)
  }
  const { scanProject, scanStats } = await import('../shared/scan.js')
  const root = path.resolve(positionals[0] ?? '.')
  const summary = await scanProject(listLocal(root), { name: path.basename(root) })
  const { writeFileSync } = await import('node:fs')
  if (values.out) writeFileSync(values.out, JSON.stringify(summary, null, 1))
  console.log(`scanned ${root}: ${JSON.stringify(scanStats(summary))}`)
  if (values['dry-run']) return
  for (const key of ['server', 'project', 'token']) if (!values[key]) throw new Error(`--${key} is required (or use --dry-run)`)
  const response = await fetch(`${values.server.replace(/\/+$/, '')}/api/projects/${values.project}/ontology/scan`, {
    method: 'POST', headers: { authorization: `Bearer ${values.token}`, 'content-type': 'application/json' }, body: JSON.stringify(summary),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`)
  console.log(`ontology updated: ${JSON.stringify(data)}`)
}

async function user(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' },
      admin: { type: 'boolean', default: false },
    },
  })
  if (!values.email || !values.password) {
    console.log('Usage: miraleaf user --email E --password P [--name N] [--admin]\n  Creates a user or resets an existing password (8–200 characters). Resets revoke sessions and access tokens. Uses MIRALEAF_DATA_DIR.')
    process.exit(1)
  }
  const { loadDotEnv, readConfig } = await import('../lib/config.mjs')
  const { openStore } = await import('../lib/store.mjs')
  const { hashPassword, invalidateSessions } = await import('../lib/auth.mjs')
  const { email: emailSchema, password: passwordSchema, parse } = await import('../lib/model.mjs')
  const email = parse(emailSchema, values.email.trim())
  const hash = await hashPassword(parse(passwordSchema, values.password))
  loadDotEnv()
  const sql = openStore(readConfig().dataDir)
  const existing = sql.get('SELECT id FROM users WHERE email=?', email)
  if (existing) {
    sql.transaction(() => {
      sql.run('UPDATE users SET password=?, is_admin=MAX(is_admin, ?) WHERE id=?', hash, values.admin ? 1 : 0, existing.id)
      invalidateSessions(sql, existing.id, { revokeTokens: true })
    })
    console.log(`updated ${email}`)
  } else {
    sql.addUser({ email, name: values.name ?? email.split('@')[0], password: hash, isAdmin: values.admin, verified: true })
    console.log(`created ${email}${values.admin ? ' (admin)' : ''}`)
  }
  sql.close()
}

// Commands of plugins (lib/plugins.mjs), loaded only when the command is none of these.
let plugins = null
try {
  if (command === 'log-run') await logRun(rest)
  else if (command === 'scan') await scan(rest)
  else if (command === 'user') await user(rest)
  else if (command && (plugins = await loadPlugins()).commands[command]) await plugins.commands[command](rest)
  else {
    // Reading, commenting and proposing edits with an access token is the SDK's command line.
    const sdk = await import('../sdk/miraleaf.mjs')
    if (command === 'sdk') await sdk.main(rest.length ? rest : ['--help'])
    else if (sdk.COMMANDS.includes(command)) await sdk.main([command, ...rest])
    else {
      console.log(`Usage: miraleaf <${['log-run', 'scan', 'user', ...Object.keys((plugins ?? await loadPlugins()).commands)].join('|')}> [options]   (add --help for details)\n       miraleaf sdk --help     read, comment and propose edits from outside (docs/SDK.md)`)
      process.exit(command ? 1 : 0)
    }
  }
} catch (error) {
  console.error(`miraleaf: ${error.message}`)
  process.exit(1)
}
