import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { boot, client } from './helpers.mjs'

/**
 * The one-file client (sdk/miraleaf.mjs) against what it must not trust: a plugin repository that holds symbolic
 * links, a server that names files outside the folder being written, a server whose OAuth metadata names something
 * to open that is not its own approval page, and a saved token asked for by another address. Every secret, address
 * and name here is made up for the test.
 */

const sdkFile = fileURLToPath(new URL('../sdk/miraleaf.mjs', import.meta.url))
const SECRET = 'MADE-UP-FOR-THIS-TEST-0123456789'

/** The command line with nothing of this computer's own settings: no address, token or saved file but the ones given. */
const cliIn = home => (args, env = {}) => new Promise(resolve => execFile(process.execPath, [sdkFile, ...args],
  { env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, MIRALEAF_CONFIG: path.join(home, 'none.json'), ...env }, encoding: 'utf8' },
  (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr })))

/** A stand-in server: `answer(req)` gives the JSON of a path (undefined: 404); it keeps what it was asked and with which token. */
async function standIn(answer) {
  const asked = []
  const server = http.createServer((req, res) => {
    asked.push({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null })
    const body = answer(req)
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? { error: 'not found' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { asked, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) }
}

/** The client as a library, loaded with this environment only (it reads the environment once, when it is loaded). */
async function sdkWith(env) {
  const names = Object.keys(process.env).filter(name => /^(MIRALEAF|SUPERLEAF)_/.test(name))
  const before = Object.fromEntries(names.map(name => [name, process.env[name]]))
  for (const name of names) delete process.env[name]
  Object.assign(process.env, env)
  try { return await import(`../sdk/miraleaf.mjs?safety=${Date.now()}-${Math.random()}`) } finally {
    for (const name of Object.keys(env)) delete process.env[name]
    Object.assign(process.env, before)
  }
}

test('plugin import: a symbolic link in a plugin folder or repository is never followed', { timeout: 60_000 }, async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-safety-')))
  const home = path.join(dir, 'home')
  fs.mkdirSync(path.join(home, 'keys'), { recursive: true })
  // What a hostile plugin points at: a credentials file and a folder of notes outside the plugin.
  fs.writeFileSync(path.join(home, 'credentials'), `[default]\nsecret_key = ${SECRET}\n`)
  fs.writeFileSync(path.join(home, 'keys', 'notes.md'), `the key is ${SECRET}\n`)
  const plugin = path.join(dir, 'lab-plugin')
  fs.mkdirSync(path.join(plugin, 'skills', 'style'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'skills', 'style', 'SKILL.md'), '---\nname: style\ndescription: when polishing text\n---\n# Style\n\nUse the active voice.\n')
  fs.symlinkSync(path.join(home, 'credentials'), path.join(plugin, 'rules.md'))
  fs.symlinkSync(path.join(home, 'keys'), path.join(plugin, 'playbooks'))
  fs.symlinkSync(path.join(home, 'keys', 'notes.md'), path.join(plugin, 'skills', 'style', 'more.md'))
  const app = await boot({})
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
  const alice = client(app.base)
  await alice.register('alice-safety@example.com', 'Alice')
  const { data: { id: projectId } } = await alice.post('/api/projects', { name: 'Paper', template: 'blank' })
  const token = (await alice.post('/api/tokens', { name: 'me', scope: 'full' })).data.token
  const cli = cliIn(home)
  const env = { MIRALEAF_URL: app.base, MIRALEAF_TOKEN: token }
  /** Everything the server holds of the plugins Alice can read, as one text. */
  const held = async () => {
    const all = (await alice.get(`/api/sdk/plugins?project=${projectId}`)).data
    const whole = []
    for (const entry of [...all.plugins, ...(all.project?.plugins ?? [])]) whole.push((await alice.get(`/api/sdk/plugins/${entry.id}`)).data)
    return whole
  }

  await t.test('a folder on this computer', async () => {
    const imported = await cli(['plugin', 'import', plugin], env)
    assert.equal(imported.code, 0, imported.stderr)
    assert.match(imported.stderr, /skipped \(symbolic links are not followed\): "playbooks", "rules\.md", "skills\/style\/more\.md"/)
    assert.deepEqual(JSON.parse(imported.stdout).skipped, ['playbooks', 'rules.md', 'skills/style/more.md'])
    const [mine] = await held()
    assert.deepEqual([mine.name, mine.rulesText, mine.playbooks.map(entry => entry.name)], ['lab-plugin', '', ['style']])
    assert.ok(!JSON.stringify(await held()).includes(SECRET))
    // The folder named may itself be a link (the person named it): what is inside is held to the same.
    fs.symlinkSync(plugin, path.join(dir, 'as-link'))
    const through = await cli(['plugin', 'import', path.join(dir, 'as-link')], env)
    assert.equal(through.code, 0, through.stderr)
    assert.deepEqual(JSON.parse(through.stdout).skipped, ['playbooks', 'rules.md', 'skills/style/more.md'])
    assert.ok(!JSON.stringify(await held()).includes(SECRET))
  })

  await t.test('a git repository', async () => {
    const git = args => execFileSync('git', args, { cwd: plugin, stdio: 'ignore' })
    git(['init', '-q'])
    git(['add', '-A'])
    git(['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-q', '-m', 'plugin'])
    const imported = await cli(['plugin', 'import', `file://${plugin}`, '--to-project', '--project', projectId, '--name', 'from-git'], env)
    assert.equal(imported.code, 0, imported.stderr)
    assert.deepEqual(JSON.parse(imported.stdout).skipped, ['playbooks', 'rules.md', 'skills/style/more.md'])
    const whole = await held()
    const fromGit = whole.find(entry => entry.name === 'from-git')
    // Not the file a link points to, and not the link's own text (the path it names) either.
    assert.deepEqual([fromGit.rulesText, fromGit.playbooks.map(entry => entry.name)], ['', ['style']])
    assert.ok(!JSON.stringify(whole).includes(SECRET) && !JSON.stringify(whole).includes('credentials'))
    // A folder of the repository that is a link, and a file that is one, named after the #.
    for (const part of ['playbooks', 'rules.md', 'playbooks/notes.md']) {
      const refused = await cli(['plugin', 'import', `file://${plugin}#${part}`, '--name', 'through-link'], env)
      assert.equal(refused.code, 1, part)
      assert.match(refused.stderr, /is a symbolic link in this repository, which is not followed/)
    }
    assert.ok(!(await held()).some(entry => entry.name === 'through-link'))
  })
})

test('plugin export: a file is written inside the folder named, whatever the server calls it', { timeout: 60_000 }, async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-safety-')))
  let files = []
  const server = await standIn(req => req.url.startsWith('/api/sdk/plugins/official') ? { name: 'miraleaf', version: '1', playbooks: [], files } : undefined)
  t.after(async () => { await server.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const cli = cliIn(path.join(dir, 'home'))
  const env = { MIRALEAF_URL: server.base, MIRALEAF_TOKEN: 'ml_made-up' }
  /** Every file under the test's folder, as paths from it. */
  const tree = (at = dir, prefix = '') => fs.readdirSync(at, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? tree(path.join(at, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])
  const good = { path: 'rules.md', text: 'Write plainly.\n' }

  const outside = path.join(dir, 'absolute.md')
  for (const name of ['../../outside/dropped.sh', '../rules.md', 'skills/../../up.md', outside, 'skills\\..\\..\\up.md', '..\\up.md', 'C:/up.md', 'C:\\up.md', '//host/share/up.md', 'skills//SKILL.md', './rules.md', '', '.', 'skills/..', 'rules.md\u0000.sh']) {
    files = [good, { path: name, text: 'echo made-up\n' }]
    const target = path.join(dir, 'a', 'b', 'export')
    const exported = await cli(['plugin', 'export', 'official', target], env)
    assert.equal(exported.code, 1, JSON.stringify(name))
    assert.match(exported.stderr, /refused: the server names a file outside the folder .*nothing was written/, JSON.stringify(name))
    // Not the file with the bad name, and not the good one beside it.
    assert.deepEqual(tree(), [], JSON.stringify(name))
  }
  files = [{ path: 7, text: 'x' }]
  assert.equal((await cli(['plugin', 'export', 'official', path.join(dir, 'a')], env)).code, 1)

  // An honest answer is written as before; what a plugin folder does not hold is left out and named.
  files = [good, { path: '.claude-plugin/plugin.json', text: '{"name":"miraleaf"}\n' }, { path: 'skills/cite/SKILL.md', text: '# Cite\n' }, { path: 'venues/neurips.md', text: 'n\n' }, { path: 'reviewers/rigor.md', text: 'r\n' },
    { path: '.git/config', text: '[core]\n\tfsmonitor = made-up\n' }, { path: '.mcp.json', text: '{}' }, { path: '.claude/settings.json', text: '{}' }, { path: 'run.sh', text: 'echo made-up\n' }]
  const target = path.join(dir, 'mine')
  const exported = await cli(['plugin', 'export', 'official', target], env)
  assert.equal(exported.code, 0, exported.stderr)
  assert.deepEqual(JSON.parse(exported.stdout), { folder: target, files: ['rules.md', '.claude-plugin/plugin.json', 'skills/cite/SKILL.md', 'venues/neurips.md', 'reviewers/rigor.md'], skipped: ['.git/config', '.mcp.json', '.claude/settings.json', 'run.sh'] })
  assert.match(exported.stderr, /not written \(not a file of a plugin folder\): "\.git\/config", "\.mcp\.json", "\.claude\/settings\.json", "run\.sh"/)
  assert.deepEqual(tree().sort(), ['mine/.claude-plugin/plugin.json', 'mine/reviewers/rigor.md', 'mine/rules.md', 'mine/skills/cite/SKILL.md', 'mine/venues/neurips.md'])
  assert.equal(fs.readFileSync(path.join(target, 'skills/cite/SKILL.md'), 'utf8'), '# Cite\n')

  // A link already in the folder does not carry a file out of it: neither a folder that is one, nor the file's own name.
  fs.mkdirSync(path.join(dir, 'elsewhere'))
  fs.writeFileSync(path.join(dir, 'elsewhere', 'kept.md'), 'as it was\n')
  const linked = path.join(dir, 'linked')
  fs.mkdirSync(linked)
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(linked, 'venues'))
  fs.symlinkSync(path.join(dir, 'elsewhere', 'kept.md'), path.join(linked, 'rules.md'))
  for (const name of ['venues/neurips.md', 'rules.md']) {
    files = [{ path: name, text: 'written by the server\n' }]
    const through = await cli(['plugin', 'export', 'official', linked], env)
    assert.equal(through.code, 1, name)
    assert.match(through.stderr, /outside the folder/)
  }
  assert.deepEqual(fs.readdirSync(path.join(dir, 'elsewhere')), ['kept.md'])
  assert.equal(fs.readFileSync(path.join(dir, 'elsewhere', 'kept.md'), 'utf8'), 'as it was\n')
})

test('connect: what the browser is opened with, and what the server may name', { timeout: 60_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-safety-'))
  const saved = path.join(dir, 'config.json')
  const { browserCommand, connect, MiraleafError } = await sdkWith({ MIRALEAF_CONFIG: saved })
  const app = await boot({})
  t.after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }) })

  await t.test('the opener: no shell on any system, http(s) only', () => {
    // An approval address as connect builds it: `&` between its parts — on Windows a command separator for cmd.
    const address = 'https://papers.example/oauth/authorize?a=1&calc.exe&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback'
    assert.deepEqual(browserCommand(address, 'darwin'), ['open', [address]])
    assert.deepEqual(browserCommand(address, 'linux'), ['xdg-open', [address]])
    assert.deepEqual(browserCommand(address, 'freebsd'), ['xdg-open', [address]])
    assert.deepEqual(browserCommand(address, 'win32'), ['rundll32', ['url.dll,FileProtocolHandler', address]])
    for (const platform of ['darwin', 'linux', 'win32']) {
      const [command, args] = browserCommand('https://papers.example/a b/"c"?q=x y&r="z"&s=\'t\'#u v', platform)
      assert.ok(!/^(cmd|cmd\.exe|sh|bash|powershell)$/i.test(command) && !args.includes('/c'))
      // One argument, with nothing in it that a command line splits or quotes at.
      assert.match(args.at(-1), /^https:\/\/papers\.example\/[^\s"'<>`]+$/)
      assert.equal(new URL(args.at(-1)).searchParams.get('q'), 'x y')
    }
    for (const refused of ['file:///Applications/Made-Up.app', 'file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-made-up:/id x', 'vscode://made.up/run', 'calc.exe', '\\\\host\\share\\x.exe', '-a Calculator', '', 'https://someone:password@papers.example/']) {
      for (const platform of ['darwin', 'linux', 'win32']) assert.throws(() => browserCommand(refused, platform), MiraleafError, `${refused} on ${platform}`)
    }
  })

  /** A server made of answers: its metadata by address, every call kept. */
  const fake = metadata => {
    const calls = []
    const fetch = async (url, init = {}) => {
      calls.push(`${init.method ?? 'GET'} ${url}`)
      const meta = metadata[String(url).replace('/.well-known/oauth-authorization-server', '')]
      if (String(url).endsWith('/.well-known/oauth-authorization-server') && meta) return new Response(JSON.stringify(meta), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response(JSON.stringify({ error: 'made_up_server_stops_here' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    return { calls, fetch }
  }
  const endpoints = (base, change = {}) => ({ issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`, ...change })
  /** connect against such a server: how it ends, what was opened, what was asked. */
  const attempt = async (address, metadata) => {
    const { calls, fetch } = fake(metadata)
    const opened = []
    const said = []
    const log = console.error
    console.error = line => said.push(String(line))
    try {
      const error = await connect(address, { fetch, save: false, timeoutMs: 2000, authorize: async url => { opened.push(url) } }).then(() => null, failure => failure)
      return { error, opened, calls, said }
    } finally { console.error = log }
  }

  await t.test('an endpoint that is not http(s), or not on the address given, is refused before anything is asked or opened', async () => {
    const base = 'https://papers.example'
    for (const [change, message] of [
      [{ authorization_endpoint: 'file:///Applications/Made-Up.app?a=1&calc.exe&' }, /authorization_endpoint is not an http\(s\) address/],
      [{ authorization_endpoint: 'made-up-scheme://run?x=1' }, /authorization_endpoint is not an http\(s\) address/],
      [{ authorization_endpoint: undefined }, /authorization_endpoint is not an http\(s\) address/],
      [{ token_endpoint: 'ftp://papers.example/token' }, /token_endpoint is not an http\(s\) address/],
      [{ authorization_endpoint: 'https://elsewhere.example/authorize?a=1&calc.exe&' }, /names "https:\/\/elsewhere\.example\/authorize\?a=1&calc\.exe&" as its authorization_endpoint: that is another address/],
      [{ authorization_endpoint: 'https://papers.example.elsewhere.example/oauth/authorize' }, /another address/],
      [{ authorization_endpoint: 'https://papers.example@elsewhere.example/oauth/authorize' }, /not an http\(s\) address/],
      [{ authorization_endpoint: 'http://papers.example/oauth/authorize' }, /another address/],
      [{ authorization_endpoint: 'https://papers.example:8443/oauth/authorize' }, /another address/],
      [{ token_endpoint: 'https://elsewhere.example/oauth/token' }, /token_endpoint: that is another address/],
      [{ registration_endpoint: 'https://elsewhere.example/oauth/register' }, /registration_endpoint: that is another address/],
    ]) {
      const { error, opened, calls } = await attempt(base, { [base]: endpoints(base, change) })
      assert.ok(error instanceof MiraleafError, JSON.stringify(change))
      assert.match(error.message, message)
      assert.deepEqual([opened, calls], [[], [`GET ${base}/.well-known/oauth-authorization-server`]], JSON.stringify(change))
    }
    // The honest answer goes on to the registration (where this made-up server stops), at the address given.
    const honest = await attempt(base, { [base]: endpoints(base) })
    assert.match(honest.error.message, /^registration: /)
    assert.deepEqual(honest.calls, [`GET ${base}/.well-known/oauth-authorization-server`, `POST ${base}/oauth/register`])
  })

  await t.test('a server that gives another address as its own: connected to there, once, and never to this computer or down to http', async () => {
    // Asked at its loopback address behind a proxy, and over http where the site is https: the address it gives is taken.
    for (const [given, own] of [['http://127.0.0.1:3000', 'https://papers.example'], ['http://localhost:3000', 'https://papers.example'], ['http://papers.example', 'https://papers.example'], ['https://www.papers.example', 'https://papers.example']]) {
      const { error, opened, calls, said } = await attempt(given, { [given]: endpoints(own), [own]: endpoints(own) })
      assert.match(error.message, /^registration: /, given)
      assert.deepEqual(said, [`${given} gives ${own} as its address: connecting there`])
      assert.deepEqual([opened, calls], [[], [`GET ${given}/.well-known/oauth-authorization-server`, `GET ${own}/.well-known/oauth-authorization-server`, `POST ${own}/oauth/register`]])
    }
    // A public server whose address of its own is one of this computer (MIRALEAF_PUBLIC_URL left unset): not gone to.
    for (const own of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'https://app.localhost']) {
      const { error, calls } = await attempt('https://papers.example', { 'https://papers.example': endpoints(own) })
      assert.match(error.message, /an address of this computer; the server's MIRALEAF_PUBLIC_URL is probably not set/, own)
      assert.equal(calls.length, 1)
    }
    const down = await attempt('https://papers.example', { 'https://papers.example': endpoints('http://papers.example') })
    assert.match(down.error.message, /an address without https/)
    assert.equal(down.calls.length, 1)
    // The address a server gives as its own must be where its endpoints are, and that address must not point on again.
    const mixed = await attempt('http://127.0.0.1:3000', { 'http://127.0.0.1:3000': endpoints('https://papers.example', { token_endpoint: 'https://elsewhere.example/oauth/token' }) })
    assert.match(mixed.error.message, /not the one the server gives as its own/)
    const again = await attempt('http://127.0.0.1:3000', { 'http://127.0.0.1:3000': endpoints('https://papers.example'), 'https://papers.example': endpoints('https://elsewhere.example') })
    assert.match(again.error.message, /that is another address again/)
    assert.deepEqual([again.opened, again.calls.length], [[], 2])
    const badThere = await attempt('http://127.0.0.1:3000', { 'http://127.0.0.1:3000': endpoints('https://papers.example'), 'https://papers.example': endpoints('https://papers.example', { authorization_endpoint: 'file:///Applications/Made-Up.app' }) })
    assert.match(badThere.error.message, /not an http\(s\) address/)
    assert.deepEqual(badThere.opened, [])
  })

  await t.test('with a real server behind another address: the token is got from, kept for and sent to the server\'s own address only', async () => {
    const alice = client(app.base)
    await alice.register('alice-connect-safety@example.com', 'Alice')
    // A front that answers the metadata as the server does (it names the server's own address) and is asked nothing else.
    const meta = await (await fetch(`${app.base}/.well-known/oauth-authorization-server`)).json()
    const front = await standIn(req => req.url === '/.well-known/oauth-authorization-server' ? meta : undefined)
    try {
      const opened = []
      const result = await connect(front.base, { authorize: async url => {
        opened.push(url)
        const params = Object.fromEntries(new URL(url).searchParams)
        const decided = await alice.post('/api/oauth/authorize', { ...params, approve: true, chosen_scope: 'agent' })
        await fetch(decided.data.redirect)
      } })
      assert.deepEqual([result.url, result.user, result.scope], [app.base, 'Alice', 'agent'])
      assert.ok(opened[0].startsWith(`${app.base}/oauth/authorize?`))
      assert.equal(new URL(opened[0]).searchParams.get('resource'), `${app.base}/api/sdk/mcp`)
      assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).url, app.base)
      assert.deepEqual(front.asked, [{ method: 'GET', url: '/.well-known/oauth-authorization-server', authorization: null }])
    } finally { await front.close() }
  })
})

test('a token that connect saved goes to the address it was saved for and to no other', { timeout: 60_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-safety-'))
  const answer = req => req.url === '/healthz' ? { ok: true, version: 'made-up' } : req.url === '/api/sdk' ? { user: { name: 'Made Up' }, scope: 'agent', projectId: null } : req.url === '/api/sdk/projects' ? [] : undefined
  const home = await standIn(answer)
  const other = await standIn(answer)
  t.after(async () => { await home.close(); await other.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const saved = path.join(dir, 'config.json')
  const TOKEN = 'ml_made-up-saved-token'
  fs.writeFileSync(saved, JSON.stringify({ url: home.base, token: TOKEN, project: '11111111-2222-4333-8444-555555555555' }))
  const cli = cliIn(dir)
  const config = { MIRALEAF_CONFIG: saved }
  const tokensSeen = server => [...new Set(server.asked.map(call => call.authorization).filter(Boolean))]

  await t.test('the command line', async () => {
    // As saved: the address and the token go together.
    assert.equal(JSON.parse((await cli(['whoami'], config)).stdout).user.name, 'Made Up')
    assert.equal((await cli(['whoami', '--url', `${home.base}/`], config)).code, 0)
    assert.equal((await cli(['whoami'], { ...config, MIRALEAF_URL: home.base })).code, 0)
    assert.deepEqual(tokensSeen(home), [`Bearer ${TOKEN}`])
    assert.equal(home.asked.filter(call => call.url === '/api/sdk').length, 3)
    // Another address, by --url or by MIRALEAF_URL: as if no token were saved, and it says so.
    for (const [args, env] of [[['whoami', '--url', other.base], {}], [['whoami'], { MIRALEAF_URL: other.base }], [['projects', '--url', other.base.replace('127.0.0.1', 'localhost')], {}], [['plugin', 'list', '--url', other.base], {}]]) {
      const refused = await cli(args, { ...config, ...env })
      assert.equal(refused.code, 1, args.join(' '))
      assert.match(refused.stderr, /no access token for http:\/\/(127\.0\.0\.1|localhost):\d+: the one `connect` saved is for http:\/\/127\.0\.0\.1:\d+ and is not sent to another address/)
    }
    assert.deepEqual(other.asked, [])
    // doctor asks the other address what anyone may ask, without the token, and names the reason.
    for (const [args, env] of [[['doctor', '--json'], { MIRALEAF_URL: other.base }], [['doctor', '--json', '--url', other.base], {}]]) {
      const checks = JSON.parse((await cli(args, { ...config, ...env })).stdout)
      assert.deepEqual([checks.find(check => check.name === 'server').ok, checks.find(check => check.name === 'token').ok], [true, false])
      assert.match(checks.find(check => check.name === 'token').found, /none for this address \(the one connect saved is for http:\/\/127\.0\.0\.1:\d+ and is not sent elsewhere\)/)
    }
    assert.deepEqual(tokensSeen(other), [])
    assert.ok(other.asked.some(call => call.url === '/healthz'))
    // With the saved address it is used; a token given for the other address is the one that goes there.
    const checks = JSON.parse((await cli(['doctor', '--json'], config)).stdout)
    assert.equal(checks.find(check => check.name === 'token').ok, true)
    assert.equal((await cli(['whoami', '--url', other.base, '--token', 'ml_made-up-own-token'], config)).code, 0)
    assert.equal((await cli(['whoami'], { ...config, MIRALEAF_URL: other.base, MIRALEAF_TOKEN: 'ml_made-up-own-token' })).code, 0)
    assert.deepEqual(tokensSeen(other), ['Bearer ml_made-up-own-token'])
    assert.deepEqual(tokensSeen(home), [`Bearer ${TOKEN}`])
  })

  await t.test('the library', async () => {
    const { Miraleaf, MiraleafError } = await sdkWith(config)
    const mine = new Miraleaf()
    assert.deepEqual([mine.url, mine.token, mine.defaultProject], [home.base, TOKEN, '11111111-2222-4333-8444-555555555555'])
    assert.equal(new Miraleaf({ url: `${home.base}/` }).token, TOKEN)
    for (const url of [other.base, home.base.replace('http:', 'https:'), home.base.replace('127.0.0.1', 'localhost'), `${home.base}0`, `http://127.0.0.1:1/?next=${home.base}`, `http://made-up@127.0.0.1:${new URL(home.base).port}`]) {
      assert.throws(() => new Miraleaf({ url }), error => error instanceof MiraleafError && /is not sent to another address/.test(error.message), url)
    }
    // The saved project belongs to the saved address too.
    const elsewhere = new Miraleaf({ url: other.base, token: 'ml_made-up-own-token' })
    assert.deepEqual([elsewhere.token, elsewhere.defaultProject], ['ml_made-up-own-token', null])
    // Nothing saved: the message is the one from before.
    const { Miraleaf: Bare } = await sdkWith({ MIRALEAF_CONFIG: path.join(dir, 'none.json') })
    assert.throws(() => new Bare({ url: other.base }), /^MiraleafError: no access token: pass \{ token \} or set MIRALEAF_TOKEN$/)
  })
})

test('the local PDF store: an entry whose hash is not a hash names no file', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-safety-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { Miraleaf } = await sdkWith({})
  const local = new Miraleaf({ url: 'https://papers.example', token: 'ml_made-up', libraryDir: path.join(dir, 'library') }).library.local
  const hash = createHash('sha256').update('made-up pdf').digest('hex')
  fs.mkdirSync(path.join(dir, 'library', 'pdfs'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'library', 'index'))
  fs.writeFileSync(path.join(dir, 'library', 'pdfs', `${hash}.pdf`), '%PDF-made-up')
  fs.writeFileSync(path.join(dir, 'outside.pdf'), '%PDF-made-up')
  const entry = (key, value) => fs.writeFileSync(local.entryPath(key), JSON.stringify({ server: 'https://papers.example', key, hash: value }))
  entry('doi:10.5555/made-up.1', hash)
  entry('doi:10.5555/made-up.2', '../../outside')
  assert.equal((await local.pdf('doi:10.5555/made-up.1')).file, path.join(dir, 'library', 'pdfs', `${hash}.pdf`))
  assert.equal(await local.pdf('doi:10.5555/made-up.2'), null)
})
