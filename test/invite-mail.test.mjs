import test from 'node:test'
import assert from 'node:assert/strict'
import { boot, client } from './helpers.mjs'
import { startMockSmtp } from './mock-smtp.mjs'
import { inviteMessage } from '../lib/invite-mail.mjs'

// Invitations mailed by the server (lib/invite-mail.mjs): a project's link sent to an address, a shared collection
// announced to the person it was shared with. Only where the server sends mail.

const PASSWORD = 'correct horse battery'
const linkIn = text => text.match(/https?:\/\/\S+\/invite\/[\w-]+\?lang=(?:en|zh)/)?.[0]
const tokenOf = url => new URL(url).pathname.split('/invite/')[1]

/** An account on a server that sends mail: the code is read from the stand-in SMTP server. */
async function signUp(app, smtp, email) {
  const user = client(app.base)
  await user.call('POST', '/api/auth/signup-code', { email })
  const code = (await smtp.next()).subject.match(/\b(\d{6})\b/)[1]
  const made = await user.call('POST', '/api/auth/register', { email, name: email.split('@')[0], password: PASSWORD, code })
  assert.equal(made.status, 201)
  return user
}

test('the message: both languages, everything escaped, no image of any kind', () => {
  const message = inviteMessage({
    kind: 'project', site: 'Miraleaf', home: 'https://paper.example', language: 'en',
    inviter: { name: 'Ann <Lee>\nX', email: 'ann@example.com' }, title: 'Notes on "graphs" & <trees>', role: 'editor',
    url: 'https://paper.example/invite/abc', expires: Date.UTC(2031, 4, 6, 12),
  })
  assert.equal(message.subject, 'Ann <Lee> X invited you to the project “Notes on "graphs" & <trees>”')
  assert.match(message.text, /Ann <Lee> X \(ann@example\.com\) invited you to join:/)
  assert.match(message.text, /Join the project: https:\/\/paper\.example\/invite\/abc/)
  assert.match(message.text, /valid until May 6, 2031/)
  assert.match(message.html, /Notes on &quot;graphs&quot; &amp; &lt;trees&gt;/)
  assert.doesNotMatch(message.html, /<trees>|<Lee>/)
  assert.match(message.html, /href="https:\/\/paper\.example\/invite\/abc"/)
  assert.doesNotMatch(message.html, /<img|background-image|url\(|data:|src=/i, 'nothing to load')
  assert.match(message.html, /<html lang="en">/)

  const zh = inviteMessage({
    kind: 'collection', site: 'Miraleaf', home: 'https://paper.example', language: 'zh',
    inviter: { name: '李安', email: 'li@example.com' }, title: '图模型', role: 'viewer', url: 'https://paper.example/library',
  })
  assert.equal(zh.subject, '李安 邀请你加入文献集「图模型」')
  assert.match(zh.text, /只读 · 可以阅读其中的论文和笔记/)
  assert.match(zh.text, /查看邀请：https:\/\/paper\.example\/library/)
  assert.match(zh.html, /<html lang="zh-CN">/)
  assert.match(zh.html, /文献集邀请/)
})

test('without a mail server nothing is mailed: the link stays', { timeout: 60_000 }, async () => {
  const app = await boot()
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com')
    assert.equal((await owner.get('/api/config')).data.mail, false)
    const projectId = (await owner.post('/api/projects', { name: 'P', template: 'blank' })).data.id
    const mailed = await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'bea@example.com' })
    assert.equal(mailed.status, 503)
    assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM invites').n, 0)
    const link = await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor' })
    assert.equal(link.status, 201)
    assert.equal(link.data.url, app.base + '/invite/' + link.data.token + '?lang=en')
    await owner.patch('/api/account/preferences', { uiLanguage: 'zh' })
    for (const [language, expected] of [[undefined, 'zh'], ['en', 'en'], ['zh-CN', 'zh'], ['fr', 'en']]) {
      const { data } = await owner.post('/api/projects/' + projectId + '/invites', { role: 'viewer', language })
      assert.equal(data.url, app.base + '/invite/' + data.token + '?lang=' + expected)
    }
  } finally {
    await app.stop()
  }
})

test('a project invitation mailed: the link goes only to the address, which then signs up without a code', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url, MIRALEAF_MAIL_FROM: 'Miraleaf <no-reply@example.test>' })
  const realNow = Date.now
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Olga Owner')
    assert.equal((await owner.get('/api/config')).data.mail, true)
    const projectId = (await owner.post('/api/projects', { name: 'Sparse <Graph> Notes', template: 'blank' })).data.id

    const sent = await owner.post(`/api/projects/${projectId}/invites`, { role: 'viewer', email: 'Bea@Example.com', language: 'en' })
    assert.equal(sent.status, 201)
    assert.equal(sent.data.email, 'bea@example.com')
    assert.equal(sent.data.mailed, true)
    assert.equal(sent.data.url, undefined, 'the link is not handed back to the owner')
    assert.equal(sent.data.token, undefined)
    const mail = await smtp.next()
    assert.deepEqual(mail.to, ['bea@example.com'])
    assert.equal(mail.from, 'no-reply@example.test')
    assert.match(mail.headers['reply-to'], /owner@example\.com/)
    assert.equal(mail.subject, 'Olga Owner invited you to the project “Sparse <Graph> Notes”')
    assert.match(mail.text, /Read only · Read the paper and comment on it/)
    const url = linkIn(mail.text)
    assert.ok(url?.startsWith(app.base))
    assert.ok(url.endsWith('?lang=en'))
    assert.ok(mail.html.includes(`href="${url}"`), 'the button carries the same link')
    assert.match(mail.html, /Sparse &lt;Graph&gt; Notes/)
    assert.doesNotMatch(mail.html, /<img|url\(|src=/i)

    // The owner sees where it went; the link itself tells the sign-up form the address.
    const open = (await owner.get(`/api/projects/${projectId}/invites`)).data
    assert.deepEqual(open.map(invite => [invite.email, invite.role]), [['bea@example.com', 'viewer']])
    assert.equal((await client(app.base).get(`/api/invites/${tokenOf(url)}`)).data.email, 'bea@example.com')

    // Someone else holding the link still needs a code for their own address.
    const other = client(app.base)
    const without = await other.call('POST', '/api/auth/register', { email: 'eve@example.com', name: 'Eve', password: PASSWORD, invite: tokenOf(url) })
    assert.equal(without.status, 400)
    assert.equal(without.data.code, 'code')

    // The invited address needs none: the link went only there.
    const bea = client(app.base)
    const made = await bea.call('POST', '/api/auth/register', { email: 'bea@example.com', name: 'Bea', password: PASSWORD, invite: tokenOf(url) })
    assert.equal(made.status, 201)
    assert.ok(app.sql.get("SELECT email_verified AS verified FROM users WHERE email='bea@example.com'").verified)
    assert.equal((await bea.post(`/api/invites/${tokenOf(url)}/accept`)).status, 200)
    assert.equal(app.sql.member(projectId, made.data.user.id), 'viewer')

    // The mailed link let one person in: it still opens the project for her, and nobody else joins with it.
    assert.equal((await bea.post(`/api/invites/${tokenOf(url)}/accept`)).data.projectId, projectId)
    const third = await signUp(app, smtp, 'third@example.com')
    assert.equal((await third.post(`/api/invites/${tokenOf(url)}/accept`)).status, 410)
    assert.equal(app.sql.member(projectId, (await third.get('/api/me')).data.user.id), undefined)

    // A member, written another way, is not invited again.
    const member = await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'BEA@example.com' })
    assert.equal(member.status, 409)

    // The same address once a minute; mailed again later, the earlier link ends.
    assert.equal((await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'cy@example.com' })).status, 201)
    const first = linkIn((await smtp.next()).text)
    assert.ok(first.endsWith('?lang=en'))
    assert.match(smtp.messages.at(-1).subject, /invited you to the project/)
    assert.equal((await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'cy@example.com' })).status, 429)
    Date.now = () => realNow() + 61_000
    assert.equal((await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'cy@example.com', language: 'zh' })).status, 201)
    const second = linkIn((await smtp.next()).text)
    assert.ok(second.endsWith('?lang=zh'))
    assert.match(smtp.messages.at(-1).subject, /邀请你加入项目/)
    Date.now = realNow
    assert.notEqual(first, second)
    assert.equal((await client(app.base).get(`/api/invites/${tokenOf(first)}`)).status, 404)
    assert.equal((await client(app.base).get(`/api/invites/${tokenOf(second)}`)).status, 200)

    // Another project of the owner's: the same address may be invited to it at once.
    const otherProject = (await owner.post('/api/projects', { name: 'Second', template: 'blank' })).data.id
    assert.equal((await owner.post(`/api/projects/${otherProject}/invites`, { role: 'editor', email: 'cy@example.com' })).status, 201)
    await smtp.next()

    // Only the owner invites.
    assert.equal((await bea.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'dan@example.com' })).status, 403)

    // A mail that does not go out leaves no invitation behind.
    const before = app.sql.get('SELECT COUNT(*) AS n FROM invites').n
    await smtp.close()
    const failed = await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'dan@example.com' })
    assert.equal(failed.status, 502)
    assert.equal(app.sql.get('SELECT COUNT(*) AS n FROM invites').n, before)
  } finally {
    Date.now = realNow
    await app.stop()
    await smtp.close().catch(() => {})
  }
})

test('one person mails at most thirty invitations a day', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url })
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com')
    const projectId = (await owner.post('/api/projects', { name: 'P', template: 'blank' })).data.id
    for (let i = 0; i < 30; i += 1) assert.equal((await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: `guest${i}@example.com` })).status, 201)
    const over = await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor', email: 'guest30@example.com' })
    assert.equal(over.status, 429)
    assert.match(over.data.error, /too many invitations today/)
    assert.equal(smtp.messages.length, 30)
    // The link is not counted.
    assert.equal((await owner.post(`/api/projects/${projectId}/invites`, { role: 'editor' })).status, 201)
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('a collection shared with someone tells them by mail', { timeout: 60_000 }, async () => {
  const smtp = await startMockSmtp()
  const app = await boot({ MIRALEAF_SMTP_URL: smtp.url })
  try {
    const owner = client(app.base)
    await owner.register('owner@example.com', 'Olga')
    await signUp(app, smtp, 'reader@example.com')
    const collection = (await owner.post('/api/library/collections', { name: 'World models' })).data
    const shared = await owner.post(`/api/library/collections/${collection.id}/members`, { email: 'reader@example.com', role: 'viewer', language: 'en' })
    assert.equal(shared.status, 201)
    assert.equal(shared.data.pending, true)
    assert.equal(shared.data.mailed, true)
    const mail = await smtp.next()
    assert.deepEqual(mail.to, ['reader@example.com'])
    assert.equal(mail.subject, 'Olga invited you to the collection “World models”')
    assert.ok(mail.text.includes(app.base + '/library?lang=en'))
    assert.match(mail.html, /Collection invitation/)

    // No account, no invitation and no mail; a member changed in role is not mailed.
    assert.equal((await owner.post(`/api/library/collections/${collection.id}/members`, { email: 'nobody@example.com' })).status, 404)
    const reader = client(app.base)
    await reader.call('POST', '/api/auth/login', { email: 'reader@example.com', password: PASSWORD })
    assert.equal((await reader.post(`/api/library/invitations/${collection.id}/accept`)).status, 200)
    const changed = await owner.post(`/api/library/collections/${collection.id}/members`, { email: 'reader@example.com', role: 'editor' })
    assert.equal(changed.data.mailed, undefined)
    assert.equal(smtp.messages.length, 2, 'the sign-up code and the one invitation')
  } finally {
    await app.stop()
    await smtp.close()
  }
})

test('invitations by mail are counted before they are sent, and carry no link from what the inviter typed', async () => {
  const { createInviteMail, inviteMessage } = await import('../lib/invite-mail.mjs')
  // A mail server that takes its time: every request is in flight before the first is answered.
  let delivered = 0
  const mailer = { ready: true, send: async () => { await new Promise(resolve => setTimeout(resolve, 20)); delivered++ } }
  const mail = createInviteMail({ config: { siteName: 'Miraleaf', publicUrl: 'https://miraleaf.example' }, mailer })
  const sender = { id: 'u1', name: 'Mallory', email: 'mallory@example.com' }
  const results = await Promise.allSettled(Array.from({ length: 120 }, (_, index) => mail.project({ sender, to: `p${index}@example.com`, about: 'project', title: 'Notes', role: 'viewer', url: 'https://miraleaf.example/invite/x', expires: Date.now() + 86_400_000, language: 'en' })))
  assert.equal(delivered, 30)
  assert.deepEqual([results.filter(result => result.status === 'fulfilled').length, results.filter(result => result.reason?.status === 429).length], [30, 90])
  // One that is not sent gives its place back; everyone together has a day's limit of their own.
  let fail = true
  const flaky = createInviteMail({ config: { publicUrl: 'https://miraleaf.example', inviteMailsPerDay: 3 }, mailer: { ready: true, send: async () => { if (fail) throw new Error('down') } } })
  const invite = (id, to) => flaky.project({ sender: { id, name: id, email: `${id}@example.com` }, to, about: 'p', title: 'T', role: 'viewer', url: 'https://miraleaf.example/invite/x', expires: Date.now(), language: 'en' })
  await assert.rejects(invite('a', 'x@example.com'), error => error.status === 502)
  fail = false
  await invite('a', 'x@example.com')
  await invite('b', 'y@example.com')
  await invite('c', 'z@example.com')
  await assert.rejects(invite('d', 'w@example.com'), error => error.status === 429 && /this server has mailed/.test(error.message))

  const message = inviteMessage({ kind: 'project', site: 'Miraleaf', home: 'https://miraleaf.example', language: 'en', inviter: { name: 'Mallory www.evil.example', email: 'mallory@example.com' }, title: 'URGENT: account locked, verify at https://evil.example/login or evil.example/login (v2.1, Fig. 3)', role: 'editor', url: 'https://miraleaf.example/invite/t', expires: Date.now() })
  assert.equal(message.subject, 'Mallory … invited you to the project “URGENT: account locked, verify at … or … (v2.1, Fig. 3)”')
  assert.doesNotMatch(message.html.replaceAll('https://miraleaf.example', ''), /evil\.example/)
  assert.doesNotMatch(message.text.replaceAll('https://miraleaf.example', ''), /evil\.example/)
})
