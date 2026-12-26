import test from 'node:test'
import assert from 'node:assert/strict'
import { aiMarkup } from '../web/src/aiMarkup.js'
import { aiBlocks } from '../ios/core/ai-reply.js'

test('Chinese steps keep their bold boundaries, nested lists and maths', () => {
  const text = '**测点（A）**和**测点（B）**，**间隔**相同。\n1. **求和 $x_i^*$**后继续\n   - 跳过缺失值\n2. 除以 \\(n\\)'
  const html = aiMarkup(text)
  assert.match(html, /<strong>测点（A）<\/strong>和<strong>测点（B）<\/strong>，<strong>间隔<\/strong>/)
  assert.match(html, /<ol start="1"><li><strong>求和 .*<\/strong>后继续<ul><li>跳过缺失值<\/li><\/ul>/)
  assert.equal(html.match(/class="ai-inline-math"/g).length, 2)
  const blocks = aiBlocks(text)
  assert.deepEqual(blocks.map(b => [b.depth, b.marker]), [[0, undefined], [1, '1.'], [2, '◦'], [1, '2.']])
  assert.equal(blocks[1].runs[0].b, true)
  assert.equal(blocks[1].runs[1].tex, 'x_i^*')
  assert.equal(blocks[3].runs.at(-1).tex, 'n')
  assert.match(aiMarkup('令**$x$**为变量，取**（A）**中的值'), /令<strong>.*<\/strong>为变量，取<strong>（A）<\/strong>中的值/)
  assert.match(aiMarkup('**估计 \\(x_i^*\\)**后'), /<strong>估计 .*<\/strong>后/)
})

test('display equations, environments and tables work between paragraphs', () => {
  const text = '水位\n$$\n\\bar h = \\frac{a+b}{2}\n$$\n接下来\n\\[a+b=c\\]\n\n' +
    '\\begin{align*}\na&=1\\\\\nb&=2\n\\end{align*}\n\n|变量|值|\n|---|---|\n|$n$|2|'
  const html = aiMarkup(text)
  assert.equal(html.match(/class="katex-display"/g).length, 3)
  assert.match(html, /<td><span class="ai-inline-math">/)
  assert.doesNotMatch(html, /ai-tex-source/)
  const blocks = aiBlocks(text)
  assert.deepEqual(blocks.filter(b => b.tex).map(b => b.tex),
    ['\\bar h = \\frac{a+b}{2}', 'a+b=c', '\\begin{aligned}a&=1\\\\\nb&=2\\end{aligned}'])
  assert.equal(blocks.at(-1).table[1][0][0].tex, 'n')
})

test('code, escaped dollars and prices stay literal and a bad formula is isolated', () => {
  const text = '价格 $10 to $20，另加 \\$3。公式 $n$，$\\badcommand{x}$ 后 **继续**。\n\n' +
    '`$x$`\n\n~~~tex\n\\[x\\] **example**\n~~~'
  const html = aiMarkup(text)
  assert.match(html, /价格 \$10 to \$20，另加 \$3。/)
  assert.equal(html.match(/class="katex"/g).length, 1)
  assert.match(html, /<code class="ai-tex-source">\$\\badcommand\{x\}\$<\/code> 后 <strong>继续<\/strong>/)
  assert.match(html, /<code>\$x\$<\/code>/)
  assert.match(html, /<pre><code>\\\[x\\\] \*\*example\*\*<\/code><\/pre>/)
  assert.equal(aiBlocks(text).at(-1).code, '\\[x\\] **example**')
})

test('model HTML, unsafe links and remote images cannot create active content', () => {
  const html = aiMarkup('<img src=x onerror="bad()">\n\n[bad](javascript:bad) ![img](https://example.test/image)\n' +
    '[normal](https://example.test/a?x=1&y=2)\n\n$\\includegraphics{https://example.test/a.png}$')
  assert.match(html, /&lt;img src=x/)
  assert.doesNotMatch(html, /<img\b|<script\b|href="javascript:|<image\b/)
  assert.match(html, /href="https:\/\/example.test\/a\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"/)
  assert.equal(html.match(/<a /g).length, 1)
})

test('PDF links are scoped to the paper snapshot and keep exact quotes outside the DOM', () => {
  const refs = [], papers = [{ id: 'a', title: 'Rain' }, { id: 'b', title: 'Wind' }]
  const body = [
    '第 2 步，裸页码 p. 3。',
    '',
    '| 论文 | 证据 |', '|---|---|', '| [2] | 第 5 页图 1a |',
    '',
    '**[1, p. 7](#page=7&paper=1 "exact words")** 与 [2, Fig. 1](#page=4&paper=2)。',
    '',
    '[p. 1](#page=1&paper=3) [p. 2](javascript:alert) [Fig. 3](https://example.test) `p. 7`',
  ].join('\n')
  const html = aiMarkup(body, { refs, papers })
  assert.deepEqual(refs.map(({ paper, page, figure, quote }) => [paper, page, figure, quote]), [
    [2, 5, '1', undefined], [2, 5, '1', undefined], [1, 7, undefined, 'exact words'], [2, 4, '1', undefined],
  ])
  assert.match(html, /href="\/library\/read\/b#page=5&amp;figure=1"/)
  assert.doesNotMatch(html, /javascript|exact words/)
  assert.doesNotMatch(aiMarkup(body), /data-pdf-ref/)
  const single = []
  aiMarkup('“one two three” (p. 6)，第 3 章和图 5。', { refs: single })
  assert.equal(single.length, 2)
  assert.equal(single[0].quote, 'one two three')
  assert.equal(single[1].figure, '5')
})

test('iOS PDF links use the same citation fields only inside the reader', () => {
  const answer = '[p. 3](#page=3 "heat and pressure")，见图 1。'
  const runs = aiBlocks(answer, true)[0].runs
  const links = runs.filter(run => run.t === 'pdfCitation')
  assert.deepEqual(links.map(run => JSON.parse(decodeURIComponent(new URL(run.url).search.slice(1)))), [
    { page: 3, paper: 1, quote: 'heat and pressure' }, { paper: 1, figure: '1' },
  ])
  assert.equal(aiBlocks(answer)[0].runs.some(run => run.t === 'pdfCitation'), false)
})
