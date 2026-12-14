import assert from 'node:assert/strict'
import { clipperFiles } from '../extension/package.mjs'
import { linkItem, pastedItems, selectionItem } from '../extension/clip.js'
import test from 'node:test'
import vm from 'node:vm'
import { boot, client } from './helpers.mjs'
import { fromText, fromPage, itemKey, siteOf } from '../shared/capture.js'

const worker = (await clipperFiles())['background.js'].toString()

// Only the browser events and toolbar are stand-ins. Run the shipped background
// script, including its actual POST, against an isolated library.
async function menu(settings, language = 'en', request = fetch, snapshot) {
  let install, click, changed, receive
  const menus = new Map()
  const badges = [], timers = [], receipts = []
  const api = {
    runtime: { onInstalled: { addListener(fn) { install = fn } }, onMessage: { addListener(fn) { receive = fn } }, getURL: name => 'chrome-extension://example/' + name },
    contextMenus: {
      create(details) { menus.set(details.id, details) }, removeAll: async () => menus.clear(),
      update(id, patch) { Object.assign(menus.get(id), patch) },
      onClicked: { addListener(fn) { click = fn } },
    },
    scripting: { executeScript: async opts => opts.files ? [{ result: snapshot }] : [] },
    storage: { local: { get: async () => settings }, session: { set: async value => receipts.push(value) }, onChanged: { addListener(fn) { changed = fn } } },
    action: { setBadgeText: value => badges.push(value) },
  }
  vm.runInNewContext(worker, {
    [language === 'en' ? 'chrome' : 'browser']: api, navigator: { language }, fetch: request, URL, URLSearchParams, AbortSignal,
    setTimeout(fn) { timers.push(fn) },
  })
  await install()
  const item = menus.get('miraleaf-save-link')
  const batch = items => new Promise(resolve => receive({ type: 'saveBatch', tabId: 3, items }, { url: api.runtime.getURL('popup.html') }, resolve))
  return { item, badges, timers, menus, changed, receipts, click, batch, save: (linkUrl, selectionText, id = 3) => click({ menuItemId: item.id, linkUrl, selectionText }, { id }) }
}

test('clipper batch skips invalid entries and retains only unsaved rows on connection loss', async () => {
  const connection = { server: 'https://test.invalid', token: 'fixture' }
  const requests = []
  const m = await menu(connection, 'en', async (_, request) => {
    const { item } = JSON.parse(request.body)
    requests.push(item.url)
    if (item.url.endsWith('/bad')) return Response.json({ error: 'bad item' }, { status: 400 })
    if (item.url.endsWith('/lost')) throw new Error('offline')
    return Response.json({ item: { id: 'saved' } })
  })
  const items = ['first', 'bad', 'third', 'lost', 'next'].map(path => linkItem('https://example.org/' + path))
  const result = await m.batch(items)
  assert.equal(result.count, 2)
  assert.deepEqual(Array.from(result.failed, entry => entry.index), [1, 3, 4])
  assert.deepEqual(requests, items.slice(0, 4).map(item => item.url))
  assert.equal(m.badges.at(-1).text, '!')
})

test('clipper link menu preserves parentheses and the PDF suffix', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('paper-fold@example.org')
  const { data: { token } } = await user.post('/api/tokens', { name: 'Reader', scope: 'library' })
  const { data: { personal } } = await user.get('/api/library')
  const english = await menu({ token, server: app.base })
  assert.equal(english.item.title, 'Save link to Miraleaf')
  const pdf = 'https://example.org/papers/fold_(A).pdf?part=1'
  await english.save(pdf, 'Wing profiles')
  await english.save(pdf, 'Wing profiles')
  const { data: items } = await user.get('/api/library/collections/' + personal + '/items')
  assert.equal(items.length, 1)
  assert.equal(items[0].url, pdf)
  assert.equal(items[0].pdfUrl, pdf)
  assert.equal(items[0].title, 'Wing profiles')
  assert.equal(fromText('Read (' + pdf + ') later').url, pdf)
  const literal = "https://example.org/note's-end)."
  assert.equal(linkItem(literal).url, literal)
  assert.equal(fromText('arXiv:9912.12345').pdfUrl, 'https://arxiv.org/pdf/9912.12345')
  assert.equal(fromText('doi:10.9999/wing(a)').ids.doi, '10.9999/wing(a)')
})

test('clipper link menu saves long Chinese selections without dropping the link', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('blue-paper@example.org')
  const { data: { token } } = await user.post('/api/tokens', { name: 'Reader', scope: 'library' })
  const { data: { personal } } = await user.get('/api/library')
  const zh = await menu({ token, server: app.base }, 'zh-CN')
  assert.equal(zh.item.title, '收藏链接到 Miraleaf')
  const url = 'https://example.org/notes/blue'
  await zh.save(url, '蓝色纸飞机🪁'.repeat(800))
  assert.equal(zh.badges.at(-1).text, '✓')
  const { data: items } = await user.get('/api/library/collections/' + personal + '/items')
  assert.equal(items.length, 1)
  assert.equal(items[0].url, url)
  assert.equal(items[0].title.isWellFormed(), true)
  assert.match(items[0].title, /^蓝色纸飞机🪁/)
})

test('clipper menu feedback belongs to the latest save on each tab', async () => {
  const settings = { server: 'https://test.invalid', token: 'fixture' }
  let release
  const slow = new Promise(resolve => { release = resolve })
  const m = await menu(settings, 'en', async (_, request) => request.body.includes('slow') ? slow : Response.json({ item: { id: 'saved' } }))
  await m.save('https://example.org/first')
  const late = m.save('https://example.org/slow')
  await m.save('https://example.org/new')
  const updates = m.badges.length
  release(Response.json({}, { status: 503 }))
  await late
  m.timers[0]()
  assert.equal(m.badges.length, updates)
  assert.equal(m.badges.at(-1).text, '✓')
  delete settings.token
  await m.save('https://example.org/other', '', 4)
  assert.equal(m.badges.at(-1).text, '!')
  assert.equal(m.badges.at(-1).tabId, 4)
})

test('menu: the chosen collection, page vs passage, repeated selections, images, media, blocked links', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('test-orchard@example.org')
  const { data: { token } } = await user.post('/api/tokens', { name: 'Reader', scope: 'library' })
  const { data: { personal } } = await user.get('/api/library')
  const { data: collection } = await user.post('/api/library/collections', { name: 'Field notes' })
  const state = { token, server: app.base, collectionId: collection.id, collectionName: 'Field notes' }
  const url = 'https://example.org/orchard'
  const snapshot = { url, title: 'Orchard sample', text: 'Private surrounding text.', metas: { 'og:description': ['Do not send with quote'], 'og:image': ['/cover.png'] } }
  const m = await menu(state, 'en', fetch, snapshot)
  assert.equal(m.menus.size, 5)
  assert.match(m.item.title, /Field notes/)
  m.changed({ collectionName: { newValue: 'New field' } }, 'local')
  assert.match(m.item.title, /New field/)
  const click = (action, info = {}) => m.click({ menuItemId: 'miraleaf-save-' + action, pageUrl: url, ...info }, { id: 7, url, title: snapshot.title })
  const list = async (id = collection.id) => (await user.get('/api/library/collections/' + id + '/items')).data
  for (const selectionText of ['One tree', 'Another tree', 'One tree']) await click('selection', { selectionText })
  const [entry] = await list()
  assert.equal(entry.quote, 'One tree\n\nAnother tree')
  assert.equal(entry.excerpt, undefined)
  assert.equal(entry.abstract, undefined)
  assert.equal(entry.images, undefined)
  assert.equal(m.receipts.at(-1).lastClip.id, entry.id)
  await click('page')
  await click('media', { srcUrl: 'blob:https://example.org/temporary' })
  assert.equal((await list())[0].excerpt, snapshot.text)
  assert.deepEqual((await list())[0].images, ['https://example.org/cover.png'])
  await click('image', { srcUrl: 'https://img.example.org/test.jpg' })
  const image = (await list()).find(item => item.url.endsWith('.jpg'))
  assert.equal(image.quotedUrl, url)
  assert.deepEqual(image.images, [image.url])
  await click('link', { linkUrl: 'javascript:void(0)' })
  assert.equal(m.badges.at(-1).text, '!')
  assert.equal((await list()).length, 2)
  assert.equal((await list(personal)).length, 0)
  await user.del('/api/library/collections/' + collection.id)
  await click('page')
  assert.equal(m.badges.at(-1).text, '!')
  assert.equal((await list(personal)).length, 0)
})

test('capture: social, video, code and publication links share the same identities as the popup', () => {
  const post = fromPage({ url: 'https://x.com/example/status/7123', x: { text: 'Private surrounding text. A short passage.' } })
  const snippet = selectionItem(post, 'A short passage.')
  assert.equal(snippet.quote, 'A short passage.')
  assert.doesNotMatch(JSON.stringify(snippet), /Private surrounding text/)
  assert.equal(selectionItem({ ...post, title: 'Custom heading' }, snippet.quote).title, 'Custom heading')
  assert.throws(() => selectionItem(post, 'a  '.repeat(7000)), /20,000/)
  const video = 'https://youtu.be/QqrStUvwxYz?si=example'
  const target = 'https://www.youtube.com/watch?v=QqrStUvwxYz'
  const watch = fromPage({ url: target + '&t=20', canonical: 'https://www.youtube.com/', jsonld: [
    { '@type': 'VideoObject', name: 'Testing wings', author: { name: 'Paper Studio' }, uploadDate: '2026-03-01' },
  ] })
  assert.equal(watch.title, 'Testing wings')
  assert.equal(watch.kind, 'post')
  assert.equal(watch.url, target)
  assert.equal(watch.date, '2026-03-01')
  assert.equal(itemKey(watch), itemKey(fromText(video)))
  assert.equal(fromText('https://www.bilibili.com/video/BV1a2b3c4D5e/?p=2&spm_id_from=abc').url, 'https://www.bilibili.com/video/BV1a2b3c4D5e?p=2')
  assert.equal(fromText('https://mp.weixin.qq.com/s/example').kind, 'blog')
  assert.equal(fromText('A note https://www.zhihu.com/question/3271/answer/9122').kind, 'post')
  assert.equal(fromText('https://huggingface.co/Example/Model').site, 'huggingface')
  assert.equal(fromText('https://openreview.net/pdf?id=Wing1').pdfUrl, 'https://openreview.net/pdf?id=Wing1')
  assert.equal(fromText('https://aclanthology.org/2099.test-case.17.pdf').url, 'https://aclanthology.org/2099.test-case.17')
  assert.equal(fromText('https://doi.org/10.9999/Wings(1)?utm_medium=test').ids.doi, '10.9999/wings(1)')
  assert.equal(siteOf('https://notarxiv.org/abs/9912.12345').site, null)
  assert.equal(fromText('https://user:pass@example.org/a'), null)
  const source = fromPage({ url: 'https://example.org/post/42', canonical: 'javascript:alert(1)', metas: { 'og:image': ['data:text/plain,test', '/ok.png'] } })
  assert.equal(source.url, 'https://example.org/post/42')
  assert.deepEqual(source.images, ['https://example.org/ok.png'])
  const paper = fromPage({ url: 'https://example.org/paper', metas: { citation_title: ['Title'], citation_pdf_url: ['/file.pdf'] } })
  assert.equal(paper.pdfUrl, 'https://example.org/file.pdf')
  assert.equal(pastedItems([video, target, 'https://github.com/example/orchard', 'arXiv:9912.12345'].join('\n')).length, 3)
  assert.equal(pastedItems('Orchard memo\nSecond line')[0].item.kind, 'note')
})

test('capture: a result link gains a DOI, retains previous passages and rejects overflow without losing the original', async t => {
  const app = await boot()
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('test-petals@example.org')
  const url = 'https://example.org/petals'
  const capture = item => user.post('/api/library/capture', { item: { url, ...item } })
  const first = (await capture({ kind: 'web', quote: 'A petal sample.' })).data.item
  const richer = await capture({ kind: 'paper', title: 'Petals in flight', ids: { doi: '10.9999/petal' }, quote: 'The blue sample.' })
  assert.equal(richer.status, 200)
  assert.equal(richer.data.item.id, first.id)
  assert.equal(richer.data.item.kind, 'paper')
  assert.equal(richer.data.item.quote, 'A petal sample.\n\nThe blue sample.')
  const repeated = await capture(linkItem(url))
  assert.equal(repeated.data.created, false)
  assert.equal(repeated.data.item.id, first.id)
  assert.equal(repeated.data.item.title, 'Petals in flight')
  const overflow = await capture({ kind: 'paper', ids: { doi: '10.9999/petal' }, quote: 'a'.repeat(20000) })
  assert.equal(overflow.status, 400)
  assert.equal((await user.get('/api/library/items/' + first.id)).data.quote, richer.data.item.quote)
})
