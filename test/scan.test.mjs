import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { boot, client } from './helpers.mjs'
import { exclusion, scanProject, summarizeCode, summarizeResult } from '../shared/scan.js'

const root = fileURLToPath(new URL('..', import.meta.url))

function makeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-scan-'))
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text) }
  write('src/kws/brindle.py', '"""BRINDLE: lattice pruning for streaming keyword spotting."""\nfrom kws.decoder import greedy_decode\n\nclass LatticePruner:\n    pass\n\ndef prune_paths(clip):\n    return greedy_decode(clip)\n')
  write('src/kws/decoder.py', 'def greedy_decode(clip):\n    return []\n')
  write('scripts/evaluate.py', 'import argparse, json\nfrom kws.brindle import prune_paths\nfrom datasets import load_dataset\n\nparser = argparse.ArgumentParser()\nparser.add_argument("--model")\nds = load_dataset("example-speech/keywords")\nwith open("results/accuracy.json", "w") as f:\n    json.dump({}, f)\n')
  write('scripts/plot_confusion.py', 'import matplotlib.pyplot as plt\nimport json\ndata = json.load(open("results/accuracy.json"))\nplt.savefig("figures/fig_confusion.pdf")\n')
  write('results/accuracy.json', JSON.stringify({ brindle: { accuracy: 0.874, latency: 6.31 }, greedy: { accuracy: 0.836 } }))
  write('results/latency.csv', 'method,ms,paths\nbrindle,5.27,648\ngreedy,3.40,500\n')
  write('figures/fig_confusion.pdf', '%PDF-1.4')
  write('.env', 'OPENAI_API_KEY=sk-should-never-be-read')
  write('secrets/api_key.txt', 'nope')
  write('node_modules/x/index.js', 'function hidden() {}')
  const sh = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  sh(['init', '-q'])
  sh(['add', 'src'])
  sh(['-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-q', '-m', 'init'])
  sh(['remote', 'add', 'origin', 'https://token123@github.com/example/brindle.git'])
  return { repo, head: sh(['rev-parse', 'HEAD']).trim() }
}

test('scanner summarises structure and never opens secrets', async () => {
  assert.equal(exclusion('.env'), 'secret')
  assert.equal(exclusion('conf/prod.env'), 'secret')
  assert.equal(exclusion('keys/id_rsa'), 'secret')
  assert.equal(exclusion('node_modules/a/b.js'), 'ignored')
  assert.equal(exclusion('src/train.py'), null)
  const code = summarizeCode('scripts/plot.py', 'import pandas as pd\ndf = pd.read_csv("data/in.csv")\ndf.to_csv("results/out.csv")\nplt.savefig(f"figures/{name}_curve.png")\n')
  assert.equal(code.role, 'plot')
  assert.deepEqual(code.files.map(ref => [ref.path, ref.mode]), [['data/in.csv', 'read'], ['results/out.csv', 'write'], ['figures/{name}_curve.png', 'write']])
  assert.deepEqual(summarizeResult('a.csv', 'model,acc\nours,68.4\nbase,61.2\n').metrics, { 'ours.acc': 68.4, 'base.acc': 61.2 })
  let opened = []
  const files = ['.env', 'a.pem', 'src/x.py', 'out/r.json'].map(name => ({ path: name, size: 10, read: async () => { opened.push(name); return name.endsWith('json') ? '{"acc": 0.5}' : 'def f(): pass' } }))
  const scan = await scanProject(files)
  assert.deepEqual(opened.sort(), ['out/r.json', 'src/x.py'])
  assert.equal(scan.skipped.secret, 2)
  assert.ok(!JSON.stringify(scan).includes('pass'), 'function bodies are not part of the summary')
})

test('miraleaf scan builds the code-result-paper network and links paper numbers', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const user = client(app.base)
    await user.register('scan@example.com', 'Scan')
    const { data: { id: projectId } } = await user.post('/api/projects', { name: 'Brindle', template: 'blank' })
    const tex = `\\documentclass{article}\n\\begin{document}\n\\section{Results}\nBRINDLE improves accuracy over the greedy decoder (0.874 vs. 0.836) at a cost of 5.27 milliseconds per utterance. This sentence has no numbers that matter at all, really none.\n\n% a commented claim 0.874 is ignored\n\\begin{figure}\\includegraphics[width=\\linewidth]{figures/pdf/fig_confusion}\\caption{Confusion.}\\label{fig:confusion}\\end{figure}\n\\end{document}\n`
    const files = (await user.get(`/api/projects/${projectId}`)).data.files
    const main = files.find(file => file.path === 'main.tex')
    if (main) await user.call('DELETE', `/api/projects/${projectId}/files/${main.id}`)
    await user.post(`/api/projects/${projectId}/files`, { path: 'main.tex', content: tex })
    await user.patch(`/api/projects/${projectId}`, { main: 'main.tex' })
    const { data: { token } } = await user.post('/api/tokens', { name: 'scan', projectId, scope: 'ontology' })
    const { repo, head } = makeRepo()
    const run = async args => (await promisify(execFile)(process.execPath, [path.join(root, 'bin/miraleaf.mjs'), 'scan', repo, ...args], { encoding: 'utf8', env: { ...process.env, MIRALEAF_URL: app.base, MIRALEAF_PROJECT: projectId, MIRALEAF_TOKEN: token } })).stdout
    const dry = await run(['--dry-run', '--out', path.join(os.tmpdir(), `miraleaf-summary-${process.pid}.json`)])
    assert.match(dry, /"code":4/)
    const summary = fs.readFileSync(path.join(os.tmpdir(), `miraleaf-summary-${process.pid}.json`), 'utf8')
    assert.ok(!summary.includes('sk-should-never') && !summary.includes('token123') && !summary.includes('hidden'))
    assert.equal((await user.get(`/api/projects/${projectId}/ontology`)).data.nodes.length, 0, 'dry run uploads nothing')

    assert.match(await run([]), /ontology updated/)
    const graph = (await user.get(`/api/projects/${projectId}/ontology`)).data
    const kinds = kind => graph.nodes.filter(node => node.kind === kind)
    const named = (kind, key, value) => graph.nodes.find(node => node.kind === kind && node[key] === value)
    const linked = (kind, from, to) => graph.edges.some(edge => edge.kind === kind && edge.from === from.id && edge.to === to.id)
    assert.equal(kinds('code').length, 4)
    assert.equal(kinds('commit')[0].commit, head)
    assert.equal(kinds('commit')[0].repo, 'https://github.com/example/brindle')
    const evaluate = named('code', 'path', 'scripts/evaluate.py')
    const plot = named('code', 'path', 'scripts/plot_confusion.py')
    const brindle = named('code', 'path', 'src/kws/brindle.py')
    const accuracy = named('artifact', 'localPath', 'results/accuracy.json')
    const figure = named('artifact', 'localPath', 'figures/fig_confusion.pdf')
    assert.ok(linked('generates', evaluate, accuracy) && !linked('generates', plot, accuracy), 'the writer, not the reader, generates the result')
    assert.ok(linked('generates', plot, figure))
    assert.equal(figure.label, 'fig:confusion')
    assert.equal(figure.file, 'figures/pdf/fig_confusion')
    assert.ok(linked('imports', evaluate, brindle) && linked('imports', brindle, named('code', 'path', 'src/kws/decoder.py')))
    assert.ok(linked('reads', evaluate, named('dataset', 'title', 'example-speech/keywords')))
    assert.deepEqual(brindle.defs.map(def => def.name), ['LatticePruner', 'prune_paths'])
    const claims = kinds('claim')
    assert.equal(claims.length, 1, 'only the sentence with result numbers becomes a claim')
    assert.match(claims[0].location.current, /^BRINDLE improves accuracy.*per utterance\.$/)
    assert.ok(linked('supports', accuracy, claims[0]) && linked('supports', named('artifact', 'localPath', 'results/latency.csv'), claims[0]))
    assert.ok(!graph.lint.issues.some(issue => issue.rule === 'number-mismatch'), JSON.stringify(graph.lint.issues))
    const trace = graph.trace.find(item => item.claim.id === claims[0].id)
    assert.ok(trace.evidence.some(item => item.scripts.some(script => script.path === 'scripts/evaluate.py')))

    // Re-scan after the repo changed: nodes are updated in place, stale ones go, hand-made links stay.
    await user.post(`/api/projects/${projectId}/ontology/edges`, { kind: 'realizes', from: brindle.id, to: claims[0].id })
    fs.rmSync(path.join(repo, 'scripts/plot_confusion.py'))
    fs.writeFileSync(path.join(repo, 'results/accuracy.json'), JSON.stringify({ brindle: { accuracy: 0.891 }, greedy: { accuracy: 0.836 } }))
    await run([])
    const next = (await user.get(`/api/projects/${projectId}/ontology`)).data
    assert.equal(next.nodes.filter(node => node.kind === 'code').length, 3)
    assert.equal(next.nodes.filter(node => node.kind === 'claim').length, 1)
    assert.equal(next.nodes.find(node => node.localPath === 'results/accuracy.json').id, accuracy.id)
    assert.ok(next.edges.some(edge => edge.kind === 'realizes' && edge.from === brindle.id))
    assert.ok(next.lint.issues.some(issue => issue.rule === 'number-mismatch' && issue.message.includes('0.874')), 'the paper now disagrees with the results file')
  } finally { await app.stop() }
})
