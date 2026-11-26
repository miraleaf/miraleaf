import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLocalEdit,
  changedRange,
  diffLines,
  findMainFile,
  tokenChecks,
} from '../shared/paper-collab.js';

test('diffLines marks added and removed lines', () => {
  const lines = diffLines('a\nb\nc', 'a\nB\nc');
  assert.deepEqual(
    lines.map((line) => line.kind),
    ['same', 'del', 'add', 'same'],
  );
});

test('changedRange finds the edited paragraph', () => {
  const range = changedRange('one\ntwo\nthree\nfour', 'one\ntwo CHANGED\nthree\nfour');
  assert.equal(range.start, 1);
  assert.equal(range.oldEnd, 2);
  assert.equal(changedRange('same', 'same'), null);
});

test('applyLocalEdit applies directly when latest is unchanged', () => {
  const result = applyLocalEdit('a\nb', 'a\nB', 'a\nb');
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'direct');
  assert.equal(result.text, 'a\nB');
});

test('applyLocalEdit merges a disjoint collaborator edit', () => {
  const result = applyLocalEdit('p1\np2\np3\np4\np5', 'P1\np2\np3\np4\np5', 'p1\np2\np3\np4\nP5');
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'merged');
  assert.equal(result.text, 'P1\np2\np3\np4\nP5');
});

test('applyLocalEdit rejects a same-paragraph edit', () => {
  const result = applyLocalEdit('p1\np2\np3', 'p1\nDRAFT\np3', 'p1\nCOLLAB\np3');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'overlap');
});

test('tokenChecks accepts preserved tokens', () => {
  const original = 'See \\cite{kessler1984} and \\ref{eq:x} with $x^2$ and 85.';
  const draft = 'As shown in \\cite{kessler1984} and \\ref{eq:x}, with $x^2$ and 85.';
  assert.equal(tokenChecks(original, draft).ok, true);
});

test('tokenChecks flags a dropped citation key', () => {
  const checks = tokenChecks('See \\cite{kessler1984} and \\cite{sharpe2011merge}.', 'See \\cite{kessler1984}.');
  assert.equal(checks.ok, false);
  assert.deepEqual(checks.groups.cites.missing, ['sharpe2011merge']);
});

test('tokenChecks flags a changed number', () => {
  const checks = tokenChecks('latency is 85 ms', 'latency is 58 ms');
  assert.equal(checks.ok, false);
  assert.equal(checks.groups.numbers.ok, false);
});

test('tokenChecks flags a dropped label', () => {
  const checks = tokenChecks('\\label{fig:a} and text', 'text');
  assert.equal(checks.ok, false);
  assert.deepEqual(checks.groups.labels.missing, ['fig:a']);
});

test('findMainFile prefers main.tex', () => {
  assert.equal(findMainFile(['a.tex', 'main.tex', 'b.tex']), 'main.tex');
});

test('applyLocalEdit merges when the draft edit is after the collaborator edit', () => {
  const result = applyLocalEdit('p1\np2\np3\np4\np5', 'p1\np2\np3\np4\nDRAFT5', 'COLLAB1\np2\np3\np4\np5');
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'merged');
  assert.equal(result.text, 'COLLAB1\np2\np3\np4\nDRAFT5');
});

test('applyLocalEdit treats two insertions at the same point as a conflict', () => {
  const result = applyLocalEdit('a\nb', 'a\nX\nb', 'a\nY\nb');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'overlap');
});

test('tokenChecks preserves display equations, labels and eqref', () => {
  const original = '\\begin{equation}\\label{eq:a} E=mc^2 \\end{equation} see \\eqref{eq:a}.';
  const draft = 'As shown,\n\\begin{equation}\\label{eq:a} E=mc^2 \\end{equation} see \\eqref{eq:a}.';
  const checks = tokenChecks(original, draft);
  assert.equal(checks.ok, true);
  assert.equal(checks.groups.formulas.ok, true);
  assert.equal(checks.groups.labels.ok, true);
  assert.equal(checks.groups.refs.ok, true);
});

test('tokenChecks catches a changed display equation', () => {
  const checks = tokenChecks('\\begin{equation} E=mc^2 \\end{equation}', '\\begin{equation} E=mc^3 \\end{equation}');
  assert.equal(checks.ok, false);
  assert.equal(checks.groups.formulas.ok, false);
});

// Found with the real model working through a revision round: several proposals on one file, accepted one after another.
test('applyLocalEdit: an edit between two changes made meanwhile is not a conflict', () => {
  const original = Array.from({ length: 12 }, (unused, index) => `line ${index + 1}`).join('\n');
  const draft = original.replace('line 6', 'LINE SIX');
  const latest = original.replace('line 2', 'LINE TWO').replace('line 11', 'LINE ELEVEN\nand one more');
  const result = applyLocalEdit(original, draft, latest);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.mode, 'merged');
  assert.equal(result.text, latest.replace('line 6', 'LINE SIX'));
  // Several draft hunks among several of theirs.
  const both = applyLocalEdit(original, original.replace('line 1\n', 'first\n').replace('line 6', 'LINE SIX').replace('line 12', 'last'), latest);
  assert.equal(both.text, latest.replace('line 1\n', 'first\n').replace('line 6', 'LINE SIX').replace('line 12', 'last'));
});

test('applyLocalEdit: two edits on one line merge when they change different words, and only then', () => {
  const original = 'We mask a random subset\n$M$ with $|M| = \\rho N$ and train an encoder. After\npretraining, the decoder is discarded.\nNext paragraph.';
  const draft = original.replace('After\npretraining, the decoder is discarded.', 'After\npretraining, the decoder is discarded, so inference runs the encoder alone.');
  const latest = original.replace('$M$ with', '$M \\subseteq \\{1,\\dots,N\\}$ with');
  const merged = applyLocalEdit(original, draft, latest);
  assert.equal(merged.ok, true, merged.reason);
  assert.equal(merged.text, latest.replace('the decoder is discarded.', 'the decoder is discarded, so inference runs the encoder alone.'));
  // The same line, different words.
  const line = 'Few-shot recognition is a natural test bed for pretrained features on small data.';
  const words = applyLocalEdit(line, line.replace('natural test bed', 'suitable evaluation'), line.replace('small data', 'five classes'));
  assert.deepEqual([words.ok, words.mode, words.text], [true, 'merged-words', 'Few-shot recognition is a suitable evaluation for pretrained features on five classes.']);
  // The same words, or words next to each other: a conflict, as before.
  assert.equal(applyLocalEdit(line, line.replace('natural', 'demanding'), line.replace('natural test', 'fair test')).ok, false);
  assert.equal(applyLocalEdit(line, line.replace('natural', 'demanding'), line.replace('test bed', 'benchmark')).ok, false);
  // Chinese: by character, with unchanged characters between the two edits.
  const zh = '本文研究掩码图像预训练在小样本识别中的作用。';
  assert.equal(applyLocalEdit(zh, zh.replace('本文', '我们'), zh.replace('作用', '效果')).text, '我们研究掩码图像预训练在小样本识别中的效果。');
  // Both made the very same change: nothing to merge.
  assert.deepEqual(applyLocalEdit(line, line.replace('natural', 'demanding'), line.replace('natural', 'demanding')).text, line.replace('natural', 'demanding'));
});
