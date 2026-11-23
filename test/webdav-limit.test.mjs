import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RULES, createWebdavLimiter, ruleFor } from '../desktop/webdav-limit.mjs'

/** A fake clock: sleep() moves time forward instead of waiting. */
function clock(start = 1_000_000) {
  let time = start
  return { now: () => time, sleep: async ms => { time += ms }, advance: ms => { time += ms } }
}
const answer = (status, body = '') => new Response(body, { status })

test('webdav limiter: 坚果云 gets one request at a time, 3 s apart', async () => {
  assert.equal(ruleFor('dav.jianguoyun.com'), RULES.jianguoyun)
  assert.equal(ruleFor('cloud.example.org'), RULES.default)
  const time = clock()
  const limiter = createWebdavLimiter(time)
  const started = []
  let inFlight = 0
  let most = 0
  const fetch = limiter.wrap(async () => {
    started.push(time.now()); inFlight += 1; most = Math.max(most, inFlight)
    await Promise.resolve(); inFlight -= 1
    return answer(200)
  })
  await Promise.all(Array.from({ length: 5 }, (_, index) => fetch(`https://dav.jianguoyun.com/dav/zotero/${index}.zip`)))
  assert.equal(most, 1, 'never two at once')
  for (let index = 1; index < started.length; index += 1) assert.ok(started[index] - started[index - 1] >= 3000, `paced: ${started}`)
})

test('webdav limiter: a window budget waits for the oldest request to age out', async () => {
  const time = clock()
  const rule = { ...RULES.jianguoyun, interval: 0, budget: 3, window: 60_000 }
  const limiter = createWebdavLimiter({ ...time, rules: () => rule })
  const started = []
  const fetch = limiter.wrap(async () => { started.push(time.now()); return answer(200) })
  for (let index = 0; index < 4; index += 1) await fetch('https://dav.jianguoyun.com/dav/x')
  assert.equal(started[3] - started[0], 60_000, 'the fourth waits a full window after the first')
})

test('webdav limiter: a block stops every request until the cooldown, doubling while it lasts; kept across restarts', async () => {
  const time = clock()
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sl-limit-')), 'webdav-limits.json')
  let calls = 0
  let blocked = true
  const server = async url => { calls += 1; return blocked && url.includes('jianguoyun') ? answer(503, '<s:exception>BlockedTemporarily</s:exception>') : answer(207) }
  const limiter = createWebdavLimiter({ ...time, file })
  const fetch = limiter.wrap(server)
  await assert.rejects(fetch('https://dav.jianguoyun.com/dav/a'), error => error.busy && error.until === time.now() + 30 * 60_000)
  await assert.rejects(fetch('https://dav.jianguoyun.com/dav/b'), error => error.busy)
  assert.equal(calls, 1, 'nothing is sent while blocked')
  assert.ok(limiter.blocked()['dav.jianguoyun.com'])
  // Other servers are not affected.
  assert.equal((await fetch('https://cloud.example.org/dav/a')).status, 207)

  await new Promise(resolve => setTimeout(resolve, 1200)) // the state file is written (debounced)
  const restarted = createWebdavLimiter({ ...time, file }).wrap(server)
  await assert.rejects(restarted('https://dav.jianguoyun.com/dav/c'), error => error.busy)
  assert.equal(calls, 2, 'a restart does not lift the block (1 blocked + 1 other server)')

  time.advance(30 * 60_000 + 1)
  await assert.rejects(fetch('https://dav.jianguoyun.com/dav/d'), error => error.busy && error.until - time.now() === 60 * 60_000)
  time.advance(60 * 60_000 + 1)
  blocked = false
  assert.equal((await fetch('https://dav.jianguoyun.com/dav/e')).status, 207)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('webdav limiter: other servers retry 429/503 after Retry-After or a backoff', async () => {
  const time = clock()
  const limiter = createWebdavLimiter(time)
  const replies = [answer(503), new Response('', { status: 429, headers: { 'retry-after': '7' } }), answer(200)]
  const started = []
  const fetch = limiter.wrap(async () => { started.push(time.now()); return replies.shift() })
  assert.equal((await fetch('https://nextcloud.example.org/remote.php/dav/x')).status, 200)
  assert.deepEqual(started.map(at => at - started[0]), [0, 5000, 12000])
})

test('webdav limiter: 坚果云 out of download traffic stops everything with its own message; other 403s pass through', async () => {
  const time = clock()
  let calls = 0
  const limiter = createWebdavLimiter(time)
  const fetch = limiter.wrap(async url => {
    calls += 1
    if (url.endsWith('denied')) return answer(403, '<s:exception>Forbidden</s:exception>')
    return answer(403, '<d:error><s:exception>TrafficRateExhausted</s:exception><s:message>The downstream traffic rate is exhausted.</s:message></d:error>')
  })
  assert.equal((await fetch('https://dav.jianguoyun.com/dav/denied')).status, 403, 'an ordinary 403 is the caller\'s to handle')
  await assert.rejects(fetch('https://dav.jianguoyun.com/dav/a.zip'), error => error.busy && error.reason === 'traffic' && /下载流量已用完/.test(error.message) && error.until === time.now() + 6 * 3600_000)
  await assert.rejects(fetch('https://dav.jianguoyun.com/dav/b.zip'), error => error.reason === 'traffic')
  assert.equal(calls, 2, 'nothing more is requested')
})
