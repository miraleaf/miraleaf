import assert from 'node:assert/strict'
import test from 'node:test'
import { extractionAspects, suggestResearchType } from '../shared/extraction.js'
import { boot, client } from './helpers.mjs'
import { startMockLlm } from './mock-llm.mjs'

test('paper type suggestions prefer a saved choice and leave ambiguous papers unselected', () => {
  const suggest = (title, extra) => suggestResearchType({ kind: 'paper', title, ...extra })
  assert.equal(suggest('A survey of sand grain model benchmarks'), 'survey')
  assert.equal(suggest('水纹模型研究综述'), 'survey')
  assert.equal(suggest('An evaluation suite for ridge models'), 'benchmark')
  assert.equal(suggest('Riverbanks', { abstract: 'We introduce a benchmark for mapping rivers.' }), 'benchmark')
  assert.equal(suggest('水纹预测模型'), 'model')
  assert.equal(suggest('Riverbanks', { abstract: 'We propose a model and test it on a benchmark.' }), 'model')
  assert.equal(suggest('Shoreline changes'), '')
  assert.equal(suggest('A survey of shorelines', { researchType: 'other' }), 'other')
  assert.equal(suggest('A survey of shorelines', { kind: 'blog' }), '')
  const collection = { customAspects: true, aspects: [{ key: 'field_site' }, { key: 'survey_scope' }] }
  const keys = extractionAspects('survey', collection).map(aspect => aspect.key)
  assert.equal(keys.at(-1), 'field_site')
  assert.equal(keys.filter(key => key === 'survey_scope').length, 1)
  assert.equal(extractionAspects(undefined, collection), collection.aspects)
})

test('confirmed types change the prompt, the accepted fields and the attribution of concepts', async t => {
  const llm = await startMockLlm()
  t.after(() => llm.close())
  const app = await boot({ MIRALEAF_AI_BACKEND: 'direct', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: llm.url })
  t.after(() => app.stop())
  const user = client(app.base)
  await user.register('floodplain@example.test', 'Floodplain')
  const { data: { personal } } = await user.get('/api/library')
  const collection = '/api/library/collections/' + personal
  for (const [researchType, key, relation, rule, missing] of [
    ['survey', 'survey_methods', 'about', /representative prior work/, 'training_data'],
    ['model', 'proposed_method', 'proposes', /pretrained backbone/, 'survey_gaps'],
    ['benchmark', 'benchmark_baselines', 'about', /Include named baselines/, 'training_data'],
    ['other', 'research_design', 'uses', /THIS source itself/, 'training_data'],
  ]) {
    const { data: { item } } = await user.post(collection + '/items', { kind: 'paper', type: 'article', title: 'Bedforms ' + researchType })
    const path = '/api/library/items/' + item.id
    const quote = 'We describe the DuneGrid network for mapping surface texture.'
    const answer = { summary: 'DuneGrid maps texture.', evidence: [{ page: 2, quote }], concepts: [{ name: 'DuneGrid', type: 'model' }] }
    llm.queue({ final: JSON.stringify({ aspects: { [key]: answer, [missing]: answer }, concepts: [{ name: 'RippleNet', type: 'model', relation: 'proposes' }] }) })
    const { data: response } = await user.post(path + '/extract', { researchType, context: '--- p. 2 ---\n' + quote })
    const { system, messages } = llm.requests.at(-1).body
    assert.match(system, rule)
    assert.ok(messages[0].content.includes(key))
    assert.ok(!messages[0].content.includes(missing))
    assert.equal(response.researchType, researchType)
    assert.equal(response.facets.find(f => f.key === key).concepts[0].relation, relation)
    assert.equal((await user.get(path)).data.researchType, undefined)
    const reviewed = ['survey', 'benchmark'].includes(researchType)
    assert.equal(response.concepts[0].relation, reviewed ? 'about' : 'proposes')
    const applied = await user.post(path + '/extract/apply', {
      researchType, facets: [...response.facets.filter(f => f.stated), { key: missing, ...answer }],
      concepts: [{ name: 'RippleNet', type: 'model', relation: 'proposes' }],
    })
    assert.equal(applied.status, 200)
    const saved = (await user.get(path)).data
    assert.equal(saved.researchType, researchType)
    assert.equal(saved.type, 'article')
    assert.equal(saved.facets[key].evidence[0].verified, true)
    assert.equal(saved.facets[missing], undefined)
    const links = (await user.get(collection + '/links')).data.filter(link => link.from === item.id)
    assert.equal(links.find(link => link.aspect === key).kind, relation)
    if (reviewed) assert.ok(links.every(link => link.kind === 'about'))
    assert.equal((await user.post(path + '/extract', { researchType: 'conference' })).status, 400)
  }
  assert.equal(llm.requests.length, 4)
  assert.equal((await user.get('/api/library')).data.collections[0].items, 4)
})
