import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLocalCompiler } from '../desktop/compiler.mjs'
import { detectTex } from '../desktop/tex.mjs'
import { isCjk, spaceCjk, unspaceCjk } from '../desktop/marked.mjs'

const template = fileURLToPath(new URL('../templates/paper/', import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const found = (command, env) => spawnSync(command, ['--version'], { stdio: 'ignore', env }).status === 0

/** Every file under a directory, as { path: Buffer }. */
function readTree(dir, under = '') {
  const out = {}
  for (const entry of fs.readdirSync(path.join(dir, under), { withFileTypes: true })) {
    const relative = under ? `${under}/${entry.name}` : entry.name
    if (entry.isDirectory()) Object.assign(out, readTree(dir, relative))
    else out[relative] = fs.readFileSync(path.join(dir, relative))
  }
  return out
}

/** Put a tree into a compiler's build directory the way the app does. */
async function sync(compiler, key, files, engine = 'pdflatex') {
  const contents = Object.fromEntries(Object.entries(files).map(([name, data]) => [name, Buffer.from(data)]))
  await compiler.apply(key, { main: 'main.tex', engine, files: Object.entries(contents).map(([name, bytes]) => ({ path: name, hash: sha(bytes) })) }, contents)
}

const pdfText = file => spawnSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }).stdout ?? ''

test('CJK text is cut into words for the comparison, and only text', () => {
  assert.equal(isCjk('\\documentclass{ctexart}\\begin{document}x\\end{document}'), true)
  assert.equal(isCjk('\\documentclass{article}\\usepackage[UTF8]{ctex}'), true)
  assert.equal(isCjk('\\documentclass{article}\\begin{document}We cite 张三 once in an English paper about transformers and attention.\\end{document}'), false)
  assert.equal(isCjk('\\section{引言}\n自监督预训练已经成为获得可迁移视觉特征的默认方法。小样本识别是一个自然的测试场景。'), true)

  const source = [
    '\\documentclass{ctexart}', '\\title{掩码预训练}', '\\begin{document}',
    '\\section{引言与背景}\\label{sec:引言部分}',
    '自监督预训练已经成为默认方法，见图~\\ref{fig:结果图}和文献~\\cite{张三2020}。 % 这是注释不动',
    '其中 $x_{\\text{最大值}}$ 是上界，\\includegraphics[width=3cm]{图片/结果图.png}',
    '\\begin{verbatim}', '代码里的中文不动', '\\end{verbatim}',
    '\\begin{equation} y = \\text{损失函数} \\end{equation}',
    '\\end{document}',
  ].join('\n')
  const spaced = spaceCjk(source)
  assert.match(spaced, /^\\documentclass\{ctexart\}\n\\title\{掩码预训练\}\n/, 'the preamble is left alone')
  assert.match(spaced, /\\section\{引言 与 背景\}\\label\{sec:引言部分\}/, 'a heading is text, a label is a name')
  assert.match(spaced, /\\ref\{fig:结果图\}/)
  assert.match(spaced, /\\cite\{张三2020\}/)
  assert.match(spaced, /% 这是注释不动/)
  assert.match(spaced, /\$x_\{\\text\{最大值\}\}\$/)
  assert.match(spaced, /\\includegraphics\[width=3cm\]\{图片\/结果图\.png\}/)
  assert.match(spaced, /代码里的中文不动/)
  assert.match(spaced, /\\text\{损失函数\}/)
  // Words, not characters, and punctuation on its own.
  const line = spaced.split('\n')[4]
  assert.match(line, /方法 ， 见 图~/)
  assert.ok(line.split(' ').some(word => /^[\u4e00-\u9fff]{2,}$/.test(word)), `words of more than one character: ${line}`)
  assert.equal(unspaceCjk(spaced), source, 'taking the spaces out again gives the source back')
  // In latexdiff's output the space before a mark that follows CJK text would show.
  assert.equal(unspaceCjk('特征 的 \\DIFdelbegin \\DIFdel{默认}\\DIFdelend \\DIFaddbegin \\DIFadd{主流}\\DIFaddend 方法 。 and English words stay apart'), '特征的\\DIFdelbegin \\DIFdel{默认}\\DIFdelend \\DIFaddbegin \\DIFadd{主流}\\DIFaddend 方法。 and English words stay apart')
})

test('marked-up manuscript: two versions of a paper → a PDF with the changes struck out and underlined', { timeout: 600_000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-marked-'))
  const tex = detectTex(root)
  if (!tex.found || !tex.latexmk || !found('latexdiff', tex.env)) { t.skip('needs a local TeX distribution with latexmk and latexdiff'); fs.rmSync(root, { recursive: true, force: true }); return }
  try {
    const compiler = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex })
    const old = readTree(template)
    const edited = { ...old }
    const replace = (file, from, to) => { const text = edited[file].toString(); assert.ok(text.includes(from), `${file}: ${from}`); edited[file] = Buffer.from(text.replace(from, to)) }
    replace('sections/introduction.tex', 'natural test bed', 'demanding test bed')
    replace('sections/introduction.tex', '  \\item a fully linked record', '  \\item an ablation over the masking ratio;\n  \\item a fully linked record')
    replace('sections/method.tex', '\\frac{1}{|M|}', '\\frac{1}{\\rho N}')
    replace('sections/method.tex', '$\\rho = 0.75$', '$\\rho = 0.6$')
    replace('sections/experiments.tex', '68.4 & 5.4', '69.1 & 5.4')
    await sync(compiler, 'old', old)
    await sync(compiler, 'new', edited)

    // The paper's own PDF is built first: the marked-up build must leave it alone.
    assert.equal((await compiler.compile('new', { main: 'main.tex' })).status, 'success')
    const own = sha(fs.readFileSync(compiler.pdfPath('new')))

    const result = await compiler.marked('new', 'old', { main: 'main.tex' })
    assert.equal(result.status, 'success', JSON.stringify(result.attempts) + result.log.slice(-600))
    assert.deepEqual([result.mode, result.cjk, result.attempts.length], ['full', false, 1])
    assert.ok(result.pages >= 1)
    assert.equal(fs.readFileSync(compiler.markedPath('new')).subarray(0, 5).toString(), '%PDF-')
    assert.equal(sha(fs.readFileSync(compiler.pdfPath('new'))), own, 'output.pdf is untouched')
    assert.deepEqual(fs.readdirSync(compiler.buildDir('new')).filter(name => /marked/.test(name)), [], 'the marked source is not left in the tree')
    assert.equal(fs.existsSync(path.join(compiler.buildDir('new'), '.miraleaf-out', 'marked-src')), false)
    if (found('pdftotext')) {
      const text = pdfText(compiler.markedPath('new'))
      for (const word of ['natural', 'demanding', 'an ablation over the masking ratio', '68.4', '69.1']) assert.ok(text.includes(word), `the marked PDF shows "${word}"`)
    }

    // When the strongest markup does not compile cleanly, the next one is used.
    const broken = path.join(root, 'broken-preamble.tex')
    fs.writeFileSync(broken, '\\providecommand{\\DIFadd}[1]{\\undefinedmarkupcommand #1}\\providecommand{\\DIFdel}[1]{#1}\\providecommand{\\DIFaddbegin}{}\\providecommand{\\DIFaddend}{}\\providecommand{\\DIFdelbegin}{}\\providecommand{\\DIFdelend}{}\\providecommand{\\DIFmodbegin}{}\\providecommand{\\DIFmodend}{}\\providecommand{\\DIFaddFL}[1]{#1}\\providecommand{\\DIFdelFL}[1]{#1}\\providecommand{\\DIFaddbeginFL}{}\\providecommand{\\DIFaddendFL}{}\\providecommand{\\DIFdelbeginFL}{}\\providecommand{\\DIFdelendFL}{}\n')
    const second = await compiler.marked('new', 'old', { main: 'main.tex', modes: [{ mode: 'broken', args: [`--preamble=${broken}`] }, { mode: 'formulas-whole', args: ['--math-markup=whole'] }] })
    assert.equal(second.status, 'success', second.log.slice(-600))
    assert.equal(second.mode, 'formulas-whole')
    assert.equal(second.attempts[0].ok, false)
    assert.ok(second.attempts[0].errors > 0)
    // When nothing compiles cleanly, the attempt with the fewest errors is kept and said to be partial.
    const partial = await compiler.marked('new', 'old', { main: 'main.tex', modes: [{ mode: 'broken', args: [`--preamble=${broken}`] }] })
    assert.deepEqual([partial.status, partial.mode], ['partial', 'broken'])

    // What cannot work is said plainly.
    assert.equal((await compiler.marked('new', 'old', { main: 'missing.tex' })).status, 'failure')
    const bare = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => ({ ...tex, env: { ...tex.env, PATH: path.join(root, 'no-such-bin'), Path: path.join(root, 'no-such-bin') } }) })
    const missing = await bare.marked('new', 'old', { main: 'main.tex' })
    assert.deepEqual([missing.status, missing.missing], ['failure', 'latexdiff'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('marked-up manuscript in Chinese: changed words, not whole sentences, and lines that still break', { timeout: 600_000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miraleaf-marked-zh-'))
  const tex = detectTex(root)
  const ctex = tex.found && spawnSync('kpsewhich', ['ctexart.cls'], { encoding: 'utf8', env: tex.env }).stdout?.trim()
  if (!tex.found || !tex.latexmk || !found('latexdiff', tex.env) || !found('xelatex', tex.env) || !ctex) { t.skip('needs XeLaTeX, ctex, latexmk and latexdiff'); fs.rmSync(root, { recursive: true, force: true }); return }
  try {
    const compiler = createLocalCompiler({ root: path.join(root, 'builds'), toolchain: () => tex })
    const paper = (intro, method, title) => ({
      'main.tex': `\\documentclass{ctexart}\n\\usepackage{amsmath}\n\\begin{document}\n\\input{sections/intro}\n\\section{${title}}\\label{sec:方法}\n${method}\n\\end{document}\n`,
      'sections/intro.tex': `\\section{引言}\n${intro}\n`,
    })
    await sync(compiler, 'old', paper(
      '自监督预训练已经成为获得可迁移视觉特征的默认方法。小样本识别是一个自然的测试场景：每个类别只有一个标注样本时，表示的质量决定了结果。我们研究一个刻意缩小的设定，使每个实验都可以在单块显卡上复现。',
      '我们将图像划分为 $N$ 个图像块，随机遮盖其中比例为 $\\rho = 0.75$ 的部分，并训练编码器重建被遮盖的图像块，见第~\\ref{sec:方法}节。', '方法'), 'xelatex')
    await sync(compiler, 'new', paper(
      '自监督预训练已经成为获得可迁移视觉特征的主流方法。小样本识别是一个要求很高的测试场景：每个类别只有一个标注样本时，表示的质量在很大程度上决定了结果，这一点在近年来的多项研究中得到了反复验证，也是我们选择这一设定的主要原因。我们研究一个刻意缩小的设定，使每个实验都可以在单块显卡上复现。',
      '我们将图像划分为 $N$ 个图像块，随机遮盖其中比例为 $\\rho = 0.6$ 的部分，并训练编码器与轻量解码器重建被遮盖的图像块，见第~\\ref{sec:方法}节。', '方法与实现'), 'xelatex')
    const result = await compiler.marked('new', 'old', { main: 'main.tex', engine: 'xelatex' })
    assert.equal(result.status, 'success', JSON.stringify(result.attempts) + result.log.slice(-800))
    assert.deepEqual([result.mode, result.cjk], ['full', true])
    // ulem's underline keeps a CJK sentence on one line, far into the margin; xeCJK's breaks it.
    const widest = Math.max(0, ...[...result.log.matchAll(/Overfull \\hbox \(([\d.]+)pt too wide\)/g)].map(match => Number(match[1])))
    assert.ok(widest < 15, `no line runs into the margin (widest overfull box: ${widest}pt)`)
    assert.doesNotMatch(result.log, /Reference `sec:方法' on page \d+ undefined/, 'labels keep their names')
    if (found('pdftotext')) {
      const text = pdfText(compiler.markedPath('new')).replace(/\s+/g, '')
      for (const word of ['默认', '主流', '自然', '要求很高', '与实现']) assert.ok(text.includes(word), `the marked PDF shows “${word}”`)
      // The unchanged start of the first sentence is printed once: only the changed word is doubled.
      assert.equal(text.split('自监督预训练已经成为获得可迁移视觉特征的').length - 1, 1)
    }
    // Without XeLaTeX there is no xeCJK: colour and font only. (pdfLaTeX with CJKutf8; skipped when its fonts are not installed.)
    const plain = sentence => ({ 'main.tex': `\\documentclass{article}\n\\usepackage{CJKutf8}\n\\begin{document}\n\\begin{CJK}{UTF8}{gbsn}\n\\section{引言}\n${sentence}的一句话，用来比较两个版本之间的差别。方法保持不变。\n\\end{CJK}\n\\end{document}\n` })
    await sync(compiler, 'old-pdf', plain('旧'))
    await sync(compiler, 'new-pdf', plain('新'))
    if ((await compiler.compile('new-pdf', { main: 'main.tex' })).status === 'success') {
      const other = await compiler.marked('new-pdf', 'old-pdf', { main: 'main.tex' })
      assert.deepEqual([other.status, other.mode, other.cjk, other.attempts.length], ['success', 'text-only', true, 1], JSON.stringify(other.attempts) + other.log.slice(-600))
      if (found('pdftotext')) assert.match(pdfText(compiler.markedPath('new-pdf')).replace(/\s+/g, ''), /旧的新的一句话/)
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
