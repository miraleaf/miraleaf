// Probe a fresh local Compose install before and after its container is replaced.
// The CI job generates a new run ID and keeps the volume between the two calls.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const phase = process.argv[2]
const run = process.env.MIRALEAF_TEST_ID
assert.ok(['seed', 'verify'].includes(phase))
assert.match(run ?? '', /^[a-f0-9-]{36}$/)
const port = Number(process.env.SUPERLEAF_HOST_PORT || 3000)
const site = `http://127.0.0.1:${port}`
const email = `paper-${run}@example.org`
const name = `Test paper ${run}`
let cookie, csrf

async function request(path, body) {
  const response = await fetch(site + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  assert.ok(response.ok, `${path} returned HTTP ${response.status}`)
  const session = response.headers.get('set-cookie')
  if (session) cookie = session.split(';')[0]
  return response
}

for (let attempt = 0; ; attempt++) {
  try {
    const health = await fetch(site + '/healthz', { signal: AbortSignal.timeout(3000), redirect: 'error' })
    assert.equal((await health.json()).ok, true)
    break
  } catch (error) {
    if (attempt === 59) throw error
    await delay(1500)
  }
}
const json = async (path, body) => (await request(path, body)).json()
const home = await (await request('/')).text()
// 首屏带有等待客户端接管的标记，同时应已输出真正的主页内容。
assert.match(home, /<div id="root"[^>]*>[\s\S]*?<h1\b/)
assert.match(home, /<script type="application\/json" id="first-paint">/)
assert.match(await (await request('/sdk/miraleaf.mjs')).text(), /SPDX-License-Identifier: MIT/)
assert.equal((await json('/api/config')).snippets, true)
const credentials = { email, password: `test-paper-${run}` }
const auth = phase === 'seed'
  ? await json('/api/auth/register', { ...credentials, name: 'Guest author' })
  : await json('/api/auth/login', credentials)
csrf = auth.csrf
assert.ok(cookie && csrf)
const me = await json('/api/me')
assert.equal(me.user.email, email)
assert.equal(me.user.isAdmin, true)
if (phase === 'seed') await json('/api/projects', { name, template: 'paper' })
const papers = (await json('/api/projects')).filter(project => project.name === name)
assert.equal(papers.length, 1)
const url = `/api/projects/${papers[0].id}`
const paper = await json(url)
const main = paper.files.find(file => file.path === paper.main)
assert.ok(main)
assert.match(await (await request(`${url}/files/${main.id}/raw`)).text(), /\\documentclass/)
const rendered = await json(`${url}/snippets`, {
  tex: `\\begin{tikzpicture}\\draw (0,0) circle (${phase === 'seed' ? 1 : 2});\\end{tikzpicture}`,
  width: 300, font: 'cm',
})
assert.ok(rendered.ok, 'TeX did not render a fragment')
const pdf = await request(`${url}/snippets/${rendered.id}.pdf`)
assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
console.log(`${phase} passed: health, UI, SDK, admin, project source and TeX fragment PDF`)
