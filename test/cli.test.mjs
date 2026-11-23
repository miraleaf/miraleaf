import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { boot, client } from './helpers.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('CLI and Python logger push runs linked to the current git commit', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('ml@example.com', 'ML')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Runs', template: 'blank' })
    const { data: { token } } = await user.post('/api/tokens', { name: 'ci', projectId, scope: 'ontology' })
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-repo-'))
    const sh = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } })
    // The server lives in this process, so anything that calls it must not block the event loop.
    const run = async (cmd, args, env = {}) => (await promisify(execFile)(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } })).stdout
    sh('git', ['init', '-q'])
    sh('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'train baseline'])
    sh('git', ['remote', 'add', 'origin', 'git@github.com:example/fewshot.git'])
    const head = sh('git', ['rev-parse', 'HEAD']).trim()
    const env = { MIRALEAF_URL: app.base, MIRALEAF_PROJECT: projectId, MIRALEAF_TOKEN: token }
    const out = await run(process.execPath, [path.join(root, 'bin/miraleaf.mjs'), 'log-run', '--run-id', 'baseline-1', '--metric', 'acc=0.612', '--config', 'lr=0.001', '--dataset', 'miniImageNet@v2', '--artifact', 'Baseline curve=figures/base.pdf#fig:base'], env)
    assert.match(out, /logged run baseline-1/)
    const python = `import sys; sys.path.insert(0, ${JSON.stringify(path.join(root, 'python'))})
from miraleaf_logger import log_run
print(log_run("mae-1", metrics={"acc": 0.684}, datasets=[("miniImageNet", "v2")], artifacts=[{"title": "Main table", "label": "tab:main"}]))`
    await run('python3', ['-c', python], env)
    const graph = (await user.get(`/api/projects/${projectId}/ontology`)).data
    const commits = graph.nodes.filter(node => node.kind === 'commit')
    assert.equal(commits.length, 1)
    assert.equal(commits[0].commit, head)
    assert.equal(commits[0].repo, 'https://github.com/example/fewshot')
    assert.equal(graph.nodes.filter(node => node.kind === 'dataset').length, 1, 'same dataset@version is shared')
    assert.equal(graph.nodes.filter(node => node.kind === 'run').length, 2)
    assert.equal(graph.edges.filter(edge => edge.kind === 'uses_commit').length, 2)
    fs.rmSync(repo, { recursive: true, force: true })
  } finally {
    await app.stop()
  }
})
