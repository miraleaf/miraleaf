/**
 * Local research-project scanner.
 *
 * Runs where the files are — in the browser on a folder the user authorised
 * (File System Access API / folder input) or in the CLI — and produces a
 * *structural summary*: file paths, function and class names, which files a
 * script reads and writes, numbers found in result files, the git commit.
 * Source code bodies never leave the machine; secret-looking files are never
 * opened at all.
 *
 * Input: [{ path, size, read: () => Promise<string> }]
 */

export const SCAN_VERSION = 1

const SKIP_DIRS = new Set([
  'node_modules', '__pycache__', '.venv', 'venv', 'env', '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.ipynb_checkpoints',
  'dist', 'build', '.next', '.cache', 'site-packages', '.idea', '.vscode', 'checkpoints', 'ckpt', 'wandb', 'mlruns', '.dvc', 'target',
  '.miraleaf-out', '_miraleaf_snippets', '.superleaf-out', '_superleaf_snippets', // (the second pair: build folders from before the rename)
])
const SECRET = /(^|\/)(\.env(\..*)?|.*\.env|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_[rd]sa.*|id_ed25519.*|\.netrc|\.npmrc|\.pypirc|credentials.*|secrets?(\..*)?|.*token.*\.(txt|json)|.*apikey.*|.*api_key.*|\.htpasswd|known_hosts|authorized_keys)$/i
const CODE = { py: 'python', ipynb: 'notebook', sh: 'shell', bash: 'shell', js: 'javascript', mjs: 'javascript', ts: 'typescript', r: 'r', jl: 'julia', m: 'matlab', lua: 'lua', go: 'go', rs: 'rust', cpp: 'c++', cc: 'c++', c: 'c', java: 'java', scala: 'scala' }
const CONFIG = new Set(['yaml', 'yml', 'toml', 'cfg', 'ini'])
const RESULT = new Set(['json', 'jsonl', 'csv', 'tsv'])
const FIGURE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'svg', 'eps'])
const DATA = new Set(['parquet', 'arrow', 'feather', 'npy', 'npz', 'pkl', 'pickle', 'pt', 'pth', 'h5', 'hdf5', 'safetensors', 'bin', 'jsonl', 'csv', 'tsv', 'json', 'txt', 'zip', 'tar', 'gz'])
const PATHISH = /^[\w@.~{}$-]+(?:\/[\w@.{}$*-]+)*\.[A-Za-z0-9]{1,10}$/
const MAX_TEXT = 1_500_000
const LIMITS = { files: 20000, code: 600, results: 400, figures: 600, metrics: 160, defs: 60, refs: 60 }

export const extension = path => (path.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase()
export const basename = path => path.split('/').pop()
export const stem = path => basename(path).replace(/\.[A-Za-z0-9]+$/, '')

/** Why a path is left out, or null when it may be listed. */
export function exclusion(path) {
  const parts = path.split('/')
  if (SECRET.test(path) || parts.slice(0, -1).some(part => /^(secrets?|credentials?|private|\.ssh|\.aws|\.gnupg|\.kube)$/i.test(part))) return 'secret'
  if (parts.slice(0, -1).some(part => SKIP_DIRS.has(part) || (part.startsWith('.') && part !== '.git' && part !== '.github'))) return 'ignored'
  if (parts[0] === '.git' || parts.includes('.git')) return 'git'
  return null
}

function classify(path) {
  const ext = extension(path)
  if (CODE[ext]) return 'code'
  if (FIGURE.has(ext)) return 'figure'
  if (RESULT.has(ext)) return 'result'
  if (CONFIG.has(ext)) return 'config'
  if (ext === 'tex' || ext === 'bib') return 'paper'
  if (ext === 'log' || ext === 'out') return 'log'
  return null
}

function role(path, text) {
  const name = path.toLowerCase()
  const has = pattern => pattern.test(name)
  if (has(/(plot|figure|fig_|viz|visuali[sz]e|draw|chart)/) || /savefig\(|plt\.|ggsave\(|\.write_image\(/.test(text)) return 'plot'
  if (has(/(eval|score|metric|judge|grade|benchmark|test_)/)) return 'evaluate'
  if (has(/(train|finetune|fine_tune|fit)/)) return 'train'
  if (has(/(preprocess|prepare|download|build_data|dataset|data_)/)) return 'data'
  if (has(/(analy[sz]|aggregate|summar|table|report|stats)/)) return 'analysis'
  if (has(/(run_|launch|main|pipeline|sweep|submit)/) || has(/\.(sh|bash)$/)) return 'entry'
  return 'library'
}

/** String literals that look like file paths, with whether the code writes or reads them. */
function fileReferences(text) {
  const refs = new Map()
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.length > 600) continue
    for (const match of line.matchAll(/(["'`])((?:(?!\1)[^\\\n]){3,160})\1/g)) {
      let value = match[2].replace(/^f(?=["'])/, '')
      if (/^https?:|^\s|\s$/.test(value) || value.includes(' ')) continue
      value = value.replace(/^\.\//, '')
      if (!PATHISH.test(value)) continue
      const ext = extension(value)
      if (!(FIGURE.has(ext) || DATA.has(ext) || CONFIG.has(ext) || RESULT.has(ext))) continue
      const context = line.slice(Math.max(0, match.index - 90), match.index) + ' ' + line.slice(match.index + match[0].length, match.index + match[0].length + 40)
      const writes = /(savefig|to_csv|to_json|to_parquet|to_latex|to_excel|\.dump|json\.dump|\bsave\w*\(|write_text|write_image|imwrite|ggsave|writeFile|open\([^)]*$|output|--out|out_|_out\b|dest)/i.test(context)
        && !/(read_|\.load\(|loadtxt|from_pretrained|readFile|input)/i.test(context) || /["'](w|wb|a)["']\s*\)?/.test(line.slice(match.index + match[0].length, match.index + match[0].length + 16))
      const prior = refs.get(value)
      refs.set(value, { path: value, mode: prior?.mode === 'write' || writes ? 'write' : 'read', line: prior?.line ?? index + 1 })
    }
  }
  return [...refs.values()].slice(0, LIMITS.refs)
}

function notebookSource(text) {
  try {
    const notebook = JSON.parse(text)
    return (notebook.cells ?? []).filter(cell => cell.cell_type === 'code').map(cell => Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '')).join('\n\n')
  } catch { return '' }
}

export function summarizeCode(path, raw) {
  const language = CODE[extension(path)]
  const text = language === 'notebook' ? notebookSource(raw) : raw
  const defs = []
  const imports = new Set()
  const datasets = new Set()
  const args = new Set()
  let doc = ''
  if (language === 'python' || language === 'notebook') {
    for (const match of text.matchAll(/^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/gm)) defs.push({ kind: match[1] === 'def' ? 'function' : 'class', name: match[2], line: text.slice(0, match.index).split('\n').length })
    for (const match of text.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+(?:\s*,\s*[\w.]+)*))/gm)) {
      for (const name of (match[1] ?? match[2]).split(',')) imports.add(name.trim().split(/\s+as\s+/)[0])
    }
    for (const match of text.matchAll(/load_dataset\(\s*["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/g)) datasets.add(match[2] ? `${match[1]}:${match[2]}` : match[1])
    for (const match of text.matchAll(/add_argument\(\s*["'](--[\w-]+)["']/g)) args.add(match[1])
    doc = text.match(/^\s*(?:#!.*\n\s*)?(?:"""|''')\s*([^\n]{3,200})/)?.[1]?.trim() ?? ''
  } else if (language === 'javascript' || language === 'typescript') {
    for (const match of text.matchAll(/^(?:export\s+)?(?:async\s+)?(function|class)\s+([A-Za-z_$][\w$]*)/gm)) defs.push({ kind: match[1], name: match[2], line: text.slice(0, match.index).split('\n').length })
    for (const match of text.matchAll(/(?:from|require\()\s*["']([^"']+)["']/g)) imports.add(match[1])
  } else if (language === 'shell') {
    for (const match of text.matchAll(/(?:^|[;&|]\s*|\s)(?:python3?|accelerate launch|torchrun|node|Rscript|julia)\s+(?:-[\w-]+\s+)*([\w./-]+\.(?:py|js|mjs|R|r|jl))/gm)) imports.add(match[1])
    for (const match of text.matchAll(/^([A-Za-z_]\w*)\s*\(\)\s*\{/gm)) defs.push({ kind: 'function', name: match[1], line: text.slice(0, match.index).split('\n').length })
  } else {
    for (const match of text.matchAll(/^\s*(?:pub\s+)?(?:fn|func|function|def)\s+([A-Za-z_]\w*)/gm)) defs.push({ kind: 'function', name: match[1], line: text.slice(0, match.index).split('\n').length })
  }
  if (!doc) doc = text.match(/^\s*(?:#|\/\/)\s*([A-Za-z一-鿿][^\n]{8,200})/m)?.[1]?.trim() ?? ''
  return {
    path, language, role: role(path, text), lines: text.split('\n').length, doc: doc.slice(0, 200),
    defs: defs.slice(0, LIMITS.defs), imports: [...imports].slice(0, 80), files: fileReferences(text),
    datasets: [...datasets].slice(0, 20), args: [...args].slice(0, 40),
  }
}

function flatten(value, prefix, out, depth = 0) {
  if (out.size >= LIMITS.metrics || depth > 6) return
  if (typeof value === 'number' && Number.isFinite(value)) { out.set(prefix || 'value', value); return }
  if (typeof value === 'string' && value.length < 24 && /^-?\d+(\.\d+)?%?$/.test(value.trim())) { out.set(prefix || 'value', Number(value.replace('%', ''))); return }
  if (Array.isArray(value)) {
    if (value.length <= 24) value.forEach((item, index) => flatten(item, `${prefix}[${item?.name ?? item?.model ?? item?.id ?? index}]`, out, depth + 1))
    return
  }
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) flatten(item, prefix ? `${prefix}.${key}` : key, out, depth + 1)
}

function delimited(text, separator) {
  const rows = text.split('\n').filter(line => line.trim()).slice(0, 80).map(line => {
    const cells = []
    let current = ''
    let quoted = false
    for (const char of line) {
      if (char === '"') quoted = !quoted
      else if (char === separator && !quoted) { cells.push(current); current = '' }
      else current += char
    }
    cells.push(current)
    return cells.map(cell => cell.trim())
  })
  const out = new Map()
  if (rows.length < 2) return out
  const header = rows[0]
  for (const row of rows.slice(1)) {
    const key = row.find(cell => cell && !/^-?\d+(\.\d+)?(e-?\d+)?%?$/i.test(cell)) ?? `row${rows.indexOf(row)}`
    row.forEach((cell, column) => {
      if (out.size < LIMITS.metrics && /^-?\d+(\.\d+)?(e-?\d+)?%?$/i.test(cell)) out.set(`${key}.${header[column] ?? column}`.slice(0, 80), Number(cell.replace('%', '')))
    })
  }
  return out
}

/** Numeric leaves of a results file: { "model.metric": value }. */
export function summarizeResult(path, text) {
  const ext = extension(path)
  const out = new Map()
  try {
    if (ext === 'json') flatten(JSON.parse(text), '', out)
    else if (ext === 'jsonl') text.split('\n').filter(Boolean).slice(-12).forEach((line, index) => flatten(JSON.parse(line), `[${index}]`, out))
    else for (const [key, value] of delimited(text, ext === 'tsv' ? '\t' : ',')) out.set(key, value)
  } catch { /* not parseable: listed without metrics */ }
  return { path, metrics: Object.fromEntries([...out].map(([key, value]) => [key.slice(0, 80), value])) }
}

function gitInfo(files) {
  const byPath = new Map(files.map(file => [file.path, file]))
  return async () => {
    const head = byPath.get('.git/HEAD')
    if (!head) return null
    const content = (await head.read()).trim()
    let commit = /^[a-f\d]{40,64}$/i.test(content) ? content : ''
    const ref = content.match(/^ref:\s*(.+)$/)?.[1]
    if (!commit && ref) {
      const loose = byPath.get(`.git/${ref}`)
      if (loose) commit = (await loose.read()).trim()
      else {
        const packed = byPath.get('.git/packed-refs')
        if (packed) commit = (await packed.read()).split('\n').find(line => line.endsWith(` ${ref}`))?.split(' ')[0] ?? ''
      }
    }
    let repo
    const config = byPath.get('.git/config')
    if (config) {
      const remote = (await config.read()).match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1]
      const ssh = remote?.match(/^git@([^:]+):(.+?)(\.git)?$/)
      const url = ssh ? `https://${ssh[1]}/${ssh[2]}` : remote?.replace(/\.git$/, '')
      if (url && /^https?:\/\//.test(url)) repo = url.replace(/\/\/[^@/]+@/, '//')
    }
    return /^[a-f\d]{40,64}$/i.test(commit) ? { commit: commit.toLowerCase(), branch: ref?.replace(/^refs\/heads\//, ''), repo } : null
  }
}

/**
 * Scan a file list. `onProgress(done, total)` is optional. The result is what
 * gets sent to the server — show it to the user before uploading.
 */
export async function scanProject(files, { name = '', onProgress } = {}) {
  const skipped = { secret: 0, ignored: 0, large: 0, other: 0 }
  const listed = []
  for (const file of files.slice(0, LIMITS.files)) {
    const reason = exclusion(file.path)
    if (reason === 'git') continue
    if (reason) { skipped[reason] += 1; continue }
    const kind = classify(file.path)
    if (!kind) { skipped.other += 1; continue }
    listed.push({ ...file, kind })
  }
  const git = await gitInfo(files)().catch(() => null)
  const scan = { version: SCAN_VERSION, name, git, code: [], results: [], figures: [], configs: [], skipped, truncated: files.length > LIMITS.files }
  let done = 0
  for (const file of listed) {
    done += 1
    if (onProgress && done % 25 === 0) onProgress(done, listed.length)
    if (file.kind === 'figure') { if (scan.figures.length < LIMITS.figures) scan.figures.push({ path: file.path, size: file.size }); continue }
    if (file.kind === 'paper' || file.kind === 'log') continue
    if (file.size > MAX_TEXT) { skipped.large += 1; continue }
    if (file.kind === 'config') { if (scan.configs.length < 200) scan.configs.push({ path: file.path }); continue }
    let text
    try { text = await file.read() } catch { skipped.other += 1; continue }
    if (file.kind === 'code' && scan.code.length < LIMITS.code) scan.code.push(summarizeCode(file.path, text))
    if (file.kind === 'result' && scan.results.length < LIMITS.results) {
      const result = summarizeResult(file.path, text)
      // Data dumps without a single number are inputs, not results.
      if (Object.keys(result.metrics).length) scan.results.push(result)
    }
  }
  onProgress?.(listed.length, listed.length)
  return scan
}

export function scanStats(scan) {
  return {
    code: scan.code.length, results: scan.results.length, figures: scan.figures.length, configs: scan.configs.length,
    metrics: scan.results.reduce((sum, result) => sum + Object.keys(result.metrics).length, 0),
    functions: scan.code.reduce((sum, file) => sum + file.defs.length, 0), commit: scan.git?.commit ?? null, skipped: scan.skipped,
  }
}

/** Resolve a script's imports to other scanned files (python modules, relative JS, shell-invoked scripts). */
export function resolveImports(scan) {
  const paths = new Map(scan.code.map(file => [file.path, file]))
  const edges = []
  const moduleIndex = new Map()
  for (const file of scan.code) {
    if (file.language !== 'python') continue
    const parts = file.path.replace(/\.py$/, '').replace(/\/__init__$/, '').split('/')
    for (let start = 0; start < parts.length; start += 1) {
      const key = parts.slice(start).join('.')
      if (!moduleIndex.has(key)) moduleIndex.set(key, file.path)
    }
  }
  for (const file of scan.code) {
    const dir = file.path.split('/').slice(0, -1)
    for (const name of file.imports) {
      let target
      if (file.language === 'python' || file.language === 'notebook') target = moduleIndex.get(name.replace(/^\.+/, '')) ?? moduleIndex.get(name.replace(/^\.+/, '').split('.').slice(0, -1).join('.'))
      else if (name.startsWith('.')) {
        const joined = [...dir, ...name.split('/')].reduce((acc, part) => part === '.' ? acc : part === '..' ? acc.slice(0, -1) : [...acc, part], []).join('/')
        target = [joined, `${joined}.js`, `${joined}.mjs`, `${joined}.ts`, `${joined}/index.js`].find(candidate => paths.has(candidate))
      } else target = [name, [...dir, name].join('/')].map(candidate => candidate.replace(/^\.\//, '')).find(candidate => paths.has(candidate))
      if (target && target !== file.path) edges.push({ from: file.path, to: target })
    }
  }
  return edges
}
