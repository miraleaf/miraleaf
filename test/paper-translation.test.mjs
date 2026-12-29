import assert from 'node:assert/strict'
import test from 'node:test'
import { boot, client } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'
import { translationBatches, MAX_CHARS, MAX_SENTENCE, MAX_SENTENCES } from '../shared/paper-translation.js'

test('paper translation is private, checks read access and meters only the reader', async t => {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'translation-test', DEEPSEEK_BASE_URL: llm.url })
  t.after(() => app.stop())
  const owner = client(app.base), reader = client(app.base)
  await owner.register('transit@example.test')
  await reader.register('prism@example.test')
  await reader.patch('/api/account/preferences', { uiLanguage: 'zh', agentLanguage: 'en' })
  const { data: { id } } = await owner.post('/api/library/collections', { name: 'Prism survey' })
  const { data: { item } } = await owner.post(`/api/library/collections/${id}/items`,
    { kind: 'paper', title: 'Daylight through amber glass', note: 'private context excluded' })
  const path = '/api/library/items/' + item.id
  const translate = data => reader.post(path + '/translate', data)
  const input = { page: 7, segments: ['The reflection was faint.', 'We tested 13 prisms.'] }
  assert.equal((await translate(input)).status, 404)
  await owner.post(`/api/library/collections/${id}/members`, { email: 'prism@example.test', role: 'viewer' })
  await reader.post(`/api/library/invitations/${id}/accept`)
  for (const segments of [[], ['  '], ['x'.repeat(MAX_SENTENCE + 1)], Array(MAX_SENTENCES + 1).fill('x'), Array(4).fill('a'.repeat(MAX_SENTENCE))]) {
    assert.equal((await translate({ page: 1, segments })).status, 400)
  }
  for (const extra of [{ labels: [2] }, { labels: [-1] }, { captions: 'x'.repeat(961) }]) {
    assert.equal((await translate({ ...input, ...extra })).status, 400)
  }
  assert.equal(llm.requests.length, 0)
  const tokens = async who => (await who.get('/api/account')).data.usage.aiTokens
  const before = await tokens(reader), ownerBefore = await tokens(owner)
  const final = '{"translations":{"1":"我们测试了 13 个棱镜。","0":"反射光很弱。"}}'
  llm.queue({ final })
  const response = await translate(input)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(response.data.translations, ['反射光很弱。', '我们测试了 13 个棱镜。'])
  const request = llm.requests[0].body
  assert.match(request.system, /简体中文/)
  assert.deepEqual(JSON.parse(request.messages[0].content), { page: 7, segments: { ...input.segments } })
  assert.ok(await tokens(reader) > before)
  assert.equal(await tokens(owner), ownerBefore)
  const table = { page: 2, segments: ['Reference', 'Output'], labels: [0, 1], captions: 'Table 3: Generated texts.' }
  llm.queue({ final: JSON.stringify({ translations: { 0: '参考文本', 1: '输出' } }) })
  assert.equal((await translate(table)).status, 200)
  const prompt = llm.requests.at(-1).body
  assert.match(prompt.system, /参照列/)
  assert.deepEqual(JSON.parse(prompt.messages[0].content), { ...table, segments: { ...table.segments } })
  for (const invalid of [{ final, stop: 'max_tokens' }, { final: '{"translations":{"1":"缺句"}}' },
    { final: '{"translations":{"0":" ","1":"仅一项"}}' }, { final: 'missing JSON' }]) {
    llm.queue(invalid)
    assert.equal((await translate(input)).status, 502)
  }
  assert.deepEqual((await reader.get(path + '/chat')).data, [])
  assert.deepEqual((await owner.get(path + '/annotations')).data, [])
})

test('translation batches include the entire text in order within both limits', () => {
  const parts = [...Array(99).fill('a'), ...Array(10).fill('b'.repeat(MAX_SENTENCE))]
  const batches = translationBatches(parts)
  assert.deepEqual(batches.flat(), parts)
  assert.ok(batches.every(batch => batch.length <= MAX_SENTENCES && batch.join('').length <= MAX_CHARS))
})

test('PDF layout keeps close columns, equations and headings separate and reconnects split words', async () => {
  const { pdfBlocks } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 612, height: 792, convertToViewportPoint: (x, y) => [x, 792 - y] }
  const line = (str, x, y, width) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y], hasEOL: true })
  const items = [
    line('We recorded changes in the apparent tempe-', 65, 700, 230),
    line('rature of the surface. It cooled.', 65, 688, 190),
    line('The second chamber had a higher pressure.', 305, 701, 228),
    line('The lid was red.', 305, 689, 105),
    line('x = y + z', 140, 663, 56), line('42', 200, 650, 12), line('实验结果', 65, 630, 40),
    line('Figure 1. Sensor placement.', 65, 610, 156),
    line('abc'.repeat(1100), 65, 545, 480),
  ]
  const blocks = pdfBlocks({ items }, viewport)
  assert.equal(blocks.length, 4)
  assert.deepEqual(blocks[0].sentences, ['We recorded changes in the apparent temperature of the surface.', 'It cooled.'])
  assert.deepEqual(blocks[1].sentences, ['The second chamber had a higher pressure.', 'The lid was red.'])
  assert.equal(blocks[0].left, 65)
  assert.equal(blocks[1].left, 305)
  assert.ok(blocks[0].left + blocks[0].width < blocks[1].left)
  assert.deepEqual(blocks[2].sentences, ['Figure 1. Sensor placement.'])
  assert.equal(blocks[3].sentences.join(''), items.at(-1).str)
  assert.ok(blocks[3].sentences.every(s => s.length <= MAX_SENTENCE))
})

test('PDF prose rejoins justified lines and short column continuations while protecting fraction components', async () => {
  const { pdfBlocks } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 600, height: 800, convertToViewportPoint: (x, y) => [x, y] }
  const line = (str, x, y, width, hasEOL = true) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y], hasEOL })
  const items = [
    line('The first experiment exposed a layer of', 62, 320, 212),
    line('salt for twelve hours.', 62, 332, 186, false), line('In', 259, 332, 15),
    line('total we measured three samples.', 62, 344, 187),
    line('fluxA · fluxB', 116, 370, 60), line('η2 · fluxA + fluxB', 105, 384, 84),
    line('The red beam passed through the narrow opening in the cabi-', 62, 720, 212),
    line('net door. A bell rang.', 295, 90, 155),
  ]
  const blocks = pdfBlocks({items}, viewport)
  assert.deepEqual(blocks.flatMap(b => b.sentences), [
    'The first experiment exposed a layer of salt for twelve hours.',
    'In total we measured three samples.',
    'The red beam passed through the narrow opening in the cabinet door.',
    'A bell rang.',
  ])
  assert.equal(blocks.at(-2).width, 212)
  assert.equal(blocks.at(-1).left, 295)
  assert.equal(blocks.at(-1).start, items.slice(0, -1).reduce((n, l) => n + l.str.length + Number(l.hasEOL), 0) + 'net door. '.length)
})

test('saved translations keep sentence pairs when old inset text and formula overlays are removed', async () => {
  const { translationLayout } = await import('../web/src/components/translation/pdfBlocks.js')
  const record = {
    blocks: [
      { start: 0, left: 60, top: 55, width: 210, height: 58, lines: 5, sentences: ['Cobalt dust.', 'Glass notes.'] },
      { start: 13, left: 251, top: 67, width: 17, height: 11, lines: 1, sentences: ['In'] },
      { start: 29, left: 110, top: 130, width: 91, height: 11, lines: 1, sentences: ['κ2 · tempA + tempB'] },
      { start: 48, left: 60, top: 155, width: 210, height: 11, lines: 1, sentences: ['We used 4 × 6 panes.'] },
    ],
    answers: ['钴粉。', '玻璃手记。', '见', 'κ2 · tempA + tempB', '我们用了 4 × 6 块玻璃。'],
  }
  const saved = structuredClone(record)
  const layout = translationLayout(record)
  assert.deepEqual(layout.map(b => b.sentences), [['Cobalt dust.', 'In', 'Glass notes.'], ['We used 4 × 6 panes.']])
  assert.deepEqual(layout.map(b => b.answers), [['钴粉。', '见', '玻璃手记。'], ['我们用了 4 × 6 块玻璃。']])
  assert.deepEqual(record, saved)
})

test('translation keeps a centered title, numbered affiliations, list continuations and inline headings together', async () => {
  const { pdfBlocks } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 600, height: 800, convertToViewportPoint: (x, y) => [x, y] }
  const line = (str, x, y, width, hasEOL = true, size = 10) =>
    ({ str, width, height: size, transform: [size, 0, 0, size, x, y], hasEOL })
  const items = [
    line('Learning to Paint with Reflections', 75, 70, 450, true, 16),
    line('in Clear Water', 205, 88, 190, true, 16),
    line('1 Institute for Unusual Lighting and', 76, 121, 340),
    line('Rare Optics', 76, 133, 60, false), line('2 Mirrored Rivers, North', 159, 133, 241),
    line('Coast', 76, 145, 29),
    line('• Four samples, each with a circle and a', 76, 188, 190),
    line('triangle.', 89, 200, 47),
    line('Findings', 76, 240, 45, false), line('The first glass shape', 132, 240, 134),
    line('produced a reflection of the second one.', 76, 252, 190),
  ]
  const blocks = pdfBlocks({items}, viewport)
  assert.equal(blocks[0].centered, true)
  assert.deepEqual(blocks.map(b => b.sentences.join(' ')), [
    'Learning to Paint with Reflections in Clear Water',
    '1 Institute for Unusual Lighting and Rare Optics 2 Mirrored Rivers, North Coast',
    '• Four samples, each with a circle and a triangle.',
    'Findings The first glass shape produced a reflection of the second one.',
  ])
})

test('translation retains displaced math scripts in prose while leaving standalone expressions on the PDF', async () => {
  const { pdfBlocks } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 550, height: 790, convertToViewportPoint: (x, y) => [x, y] }
  const part = (str, x, y, width, size = 10) =>
    ({ str, width, height: size, transform: [size, 0, 0, size, x, y], hasEOL: false })
  const items = [
    part('We combine', 72, 88, 51), part('𝑄', 126, 88, 8), part('𝑇', 134.5, 84.5, 5, 7),
    part('𝑄', 140, 88, 8), part('with', 151, 88, 20), part('𝑎', 174, 88, 6),
    part('𝑗𝑘', 180, 90.5, 7, 7), part('and', 190, 88, 17),
    part('\u0302', 212, 85.7, 0), part('𝑣', 210, 88, 7), part('in this trial.', 220, 88, 65),
    part('𝑣 = arg min ‖𝑄 − 𝑀‖', 160, 128, 94),
    part('Rank (a′)', 167, 170, 34), part('=Min(Index(x),Index(y))', 145, 187, 124),
    part('𝑗𝑘', 195, 211, 7, 7), part('Two scores were recorded.', 72, 255, 145),
  ]
  const blocks = pdfBlocks({items}, viewport)
  assert.deepEqual(blocks.flatMap(b => b.sentences), [
    'We combine 𝑄ᵀ𝑄 with 𝑎ⱼₖ and 𝑣̂ in this trial.', 'Two scores were recorded.',
  ])
  assert.equal(blocks.at(-1).start, items.slice(0, -1).reduce((n, item) => n + item.str.length, 0))
})

test('labels use same-page caption context across batches without duplicating content or numbering on resume', async () => {
  const { translationRequests, MAX_CAPTION_CONTEXT } = await import('../shared/paper-translation.js')
  const picture = 'Figure 3: Reflection of a distant lamp.'
  const title = 'Table 4: Reference images for the optical test.'
  const block = text => ({ lines: 1, width: 48, size: 10, sentences: [text] })
  const blocks = [block(picture), block('Reference'), ...Array.from({ length: 46 }, () => block('Surface')), block(title), block('Lamp')]
  const [first, last] = translationRequests(blocks)
  assert.equal(first.captions, title)
  assert.ok(first.labels.includes(1))
  assert.deepEqual(last.labels, [1])
  assert.equal(last.captions, picture)
  assert.deepEqual(translationRequests(blocks, 48), [last])
  assert.equal(translationRequests([block('Lamp'), ...Array(48).fill(block('Glass')), block(title.repeat(30))])[0].captions.length, MAX_CAPTION_CONTEXT)
  assert.deepEqual(translationRequests([block('No diagram here.')]), [{ segments: ['No diagram here.'] }])
})

test('short labels recover space without moving into data columns, images or adjacent headings', async () => {
  const { pdfBlocks } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 500, height: 720, convertToViewportPoint: (x, y) => [x, y] }
  const line = (str, x, y, width) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y], hasEOL: true })
  const rows = [
    line('Mean', 50, 70, 20), line('Std.', 92, 70, 15), line('Max', 135, 70, 19),
    line('All', 50, 84, 11), line('23.6', 83, 84, 23), line('Min', 65, 148, 20),
    line('Orange shading', 50, 200, 111), line('Purple shading', 50, 212, 105), line('Pink shading', 50, 224, 85),
  ]
  const data = pdfBlocks({ items: rows }, viewport)
  const [mean, std, max, all] = data
  assert.deepEqual(data.slice(0, 4).map(b => b.sentences[0]), ['Mean', 'Std.', 'Max', 'All'])
  assert.ok(std.before + std.width + std.after >= 30)
  assert.ok(mean.left + mean.width + mean.after < std.left - std.before)
  assert.ok(std.left + std.width + std.after < max.left - max.before)
  assert.ok(all.width + all.after >= 20 && all.left + all.width + all.after < 83)
  assert.equal(data.at(-1).width + data.at(-1).after, 111)
  assert.ok(!data.find(b => b.sentences.includes('Min')))
})

test('figure and table terms follow their definitions without rewriting similar prose or stored answers', async () => {
  const { translationLayout } = await import('../web/src/components/translation/pdfBlocks.js')
  const record = {
    blocks: ['Title', 'Photo', 'Caption', 'w/ Img.', 'w/o Img.', 'Ref.', 'An ordinary caption.',
      'Table 2: Generated images and reference images. w/ Img. means with images, w/o Img. means without images.']
      .map((s, i) => ({ sentences: [s], lines: 1, left: 40, top: i * 16, width: 110, height: 12 })),
    answers: ['标题', '照片', '标题', '有 Img.', '无 Img.', '参考文献', '普通图注。', '图像对照'],
  }
  const copy = structuredClone(record)
  assert.deepEqual(translationLayout(record).flatMap(b => b.answers),
    ['标题', '照片', '图注', '有图像', '无图像', '参考图像', '普通图注。', '图像对照'])
  assert.deepEqual(record, copy)
  const plain = { blocks: record.blocks.slice(3, 6), answers: record.answers.slice(3, 6) }
  assert.deepEqual(translationLayout(plain).flatMap(b => b.answers), plain.answers)
})

test('short hyphenated continuations can span a footnote and a top table in either reading order', async () => {
  const { pageTextReader } = await import('../web/src/components/translation/pdfBlocks.js')
  const viewport = { scale: 1, userUnit: 1, width: 600, height: 800, convertToViewportPoint: (x, y) => [x, y] }
  const line = (str, x, y, width = 210, size = 10) => ({ str, width, height: size, transform: [size, 0, 0, size, x, y], hasEOL: true })
  const pages = [
    [line('In the final round we observed the other', 310, 702), line('three samples in the blue cham-', 310, 714), line('Note about the samples.', 310, 746, 116, 8)],
    [line('Table 1: Filters.', 65, 110), line('ber. The early measurements are still', 65, 156), line('consistent.', 65, 168)],
  ].map((items, i) => ({ index: i + 1, page: { getTextContent: async () => ({ items }) }, viewport }))
  const read = pageTextReader(pages)
  const second = await read(pages[1])
  const first = await read(pages[0])
  assert.ok(first[0].sentences.at(-1).endsWith('chamber.'))
  assert.deepEqual(second[1].sentences, ['The early measurements are still consistent.'])
  assert.deepEqual(second, await read(pages[1]))
})

test('reflow restores inline headings and joins a broken citation inside one column without touching the saved pairs', async () => {
  const { reflowBlocks } = await import('../web/src/components/translation/reflow.js')
  const source = 'Results Measurements confirmed the longer path (Meadow et al.,'
  const items = [{ str: 'Results', fontName: 'title', height: 10 }, { str: ' ', width: 10 },
    { str: source.slice(8), fontName: 'body', height: 10 }]
  const blocks = [
    { left: 62, top: 85, width: 213, height: 24, lines: 2, size: 10, start: 0,
      sentences: [source], answers: ['结果 测量证实了更长的光程（Meadow 等，'] },
    { left: 62, top: 110, width: 60, height: 12, lines: 1, size: 10, start: source.length + 1, centered: true,
      sentences: ['2024).'], answers: ['2024）。'] },
  ]
  const prior = structuredClone(blocks)
  const [para] = reflowBlocks(blocks, { items }, () => true)
  assert.equal(para.lead, '结果')
  assert.equal(para.width, 213)
  assert.equal(para.height, 37)
  assert.deepEqual(para.answers, blocks.flatMap(b => b.answers))
  assert.deepEqual(para.starts, [0, source.length + 1])
  assert.deepEqual(para.masks.map(b => b.width), [213, 60])
  assert.deepEqual(blocks, prior)
  assert.equal(reflowBlocks(blocks, { items }, () => false).length, 2)
  // 接缝干净，但续行右边有原图或未翻译的数值。
  assert.equal(reflowBlocks(blocks, { items }, x => x < 122).length, 2)
  for (const changes of [{ left: 290 }, { size: 8 }, { top: 143 }, { start: source.length + 51 }]) {
    assert.equal(reflowBlocks([blocks[0], { ...blocks[1], ...changes }], { items }, () => true).length, 2)
  }
})

test('narrow field fragments require matching column edges, adjacent source and an unobstructed backdrop', async () => {
  const { reflowBlocks } = await import('../web/src/components/translation/reflow.js')
  const field = (left, top, width, start, text) => ({
    left, top, width, start, size: 10, height: 12, lines: 1, sentences: [text], answers: [text],
  })
  const a = field(30, 100, 32, 0, 'Place:')
  const b = field(74, 100, 31, 7, 'Clear')
  const c = field(117, 100, 32, 13, 'River')
  const d = field(30, 112, 118, 19, 'Summary of features.')
  const run = (parts, clear = () => true) => reflowBlocks(parts, { items: [] }, clear)
  assert.equal(run([a, b, c]).length, 3)
  assert.equal(run([a, b, c, d], () => false).length, 4)
  assert.equal(run([a, b, { ...c, left: 179 }, d]).length, 4)
  const arranged = run([a, b, c, d])
  assert.equal(arranged.length, 2)
  assert.deepEqual(arranged[0].starts, [0, 7, 13])
  assert.equal(arranged[0].width, 119)
  assert.equal(arranged[0].lines, 1)
})
