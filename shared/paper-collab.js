/**
 * The text logic behind collaborative editing of a paper, shared by the server
 * and the browser: line diffs and their statistics, the three-way merge that
 * carries an accepted proposal onto text edited meanwhile (hunk by hunk, by
 * words where two changes meet on a line), the checks that a proposal keeps
 * formulas, numbers, labels, references and citations, and finding a
 * project's main file. Pure functions: no I/O.
 */

import { commandsIn, replaceCommands } from './texscan.js';

/** Normalize line endings so diffs and merges never disagree about `\r`. */
export function normalizeText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n');
}

/** Split normalized text into lines, keeping a trailing empty line. */
export function splitLines(text) {
  return normalizeText(text).split('\n');
}

/**
 * Longest-common-subsequence line diff. Returns one entry per emitted line:
 * `{ kind: 'same' | 'del' | 'add', text }`. `del` lines exist only in `oldText`,
 * `add` lines only in `newText`.
 */
export function diffLines(oldText, newText) {
  return diffOf(splitLines(oldText), splitLines(newText));
}

/** The diff of two sequences, e.g. lines or the review units in hunks.js. */
export function diffOf(a, b) {
  const n = a.length;
  const m = b.length;
  // Guard against pathological inputs; LaTeX sources are small, but a
  // generated blob should still fail safely rather than allocate gigabytes.
  if (n * m > 4_000_000) {
    // A long file with a change in it: the lines it starts and ends with in common are the same, and what lies
    // between is compared (a one-line change to a file of 3,000 lines was "every line removed, every line added":
    // megabytes of hunks for every proposal on a long file). Only stretches with nothing to hold on to are replaced whole.
    let head = 0;
    while (head < n && head < m && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < n - head && tail < m - head && a[n - 1 - tail] === b[m - 1 - tail]) tail += 1;
    const out = a.slice(0, head).map((text) => ({ kind: 'same', text }));
    for (const line of apart(a.slice(head, n - tail), b.slice(head, m - tail), { cells: 16_000_000 })) out.push(line);
    for (const text of a.slice(n - tail)) out.push({ kind: 'same', text });
    return out;
  }
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: a[i] });
      i += 1;
    } else {
      out.push({ kind: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ kind: 'del', text: a[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ kind: 'add', text: b[j] });
    j += 1;
  }
  return out;
}

/**
 * The diff of two long lists of lines: split at the lines each side has exactly once, in the longest run of them that
 * keeps its order on both sides (a "patience" diff), and what lies between two such lines compared in turn — by the
 * table above where it is small (`budget.cells` of it in all), replaced whole where it has no such line.
 */
function apart(a, b, budget) {
  const whole = () => [...a.map((text) => ({ kind: 'del', text })), ...b.map((text) => ({ kind: 'add', text }))];
  if (!a.length || !b.length) return whole();
  if (a.length * b.length <= 4_000_000) {
    if (budget.cells < a.length * b.length) return whole();
    budget.cells -= a.length * b.length;
    return diffOf(a, b);
  }
  // Lines that stand once on each side, in the order of the left.
  const seen = new Map();
  a.forEach((line, at) => { const entry = seen.get(line); if (entry) entry.a = -2; else seen.set(line, { a: at, b: -1 }); });
  b.forEach((line, at) => { const entry = seen.get(line); if (entry) entry.b = entry.b === -1 ? at : -2; });
  const once = [...seen.values()].filter((entry) => entry.a >= 0 && entry.b >= 0);
  // The longest run of them that also rises on the right: the last of each length so far, and what each follows.
  const ends = [];
  const before = new Int32Array(once.length).fill(-1);
  once.forEach((entry, at) => {
    let low = 0;
    let high = ends.length;
    while (low < high) { const middle = (low + high) >> 1; if (once[ends[middle]].b < entry.b) low = middle + 1; else high = middle; }
    if (low > 0) before[at] = ends[low - 1];
    ends[low] = at;
  });
  const anchors = [];
  for (let at = ends.length ? ends[ends.length - 1] : -1; at >= 0; at = before[at]) anchors.unshift(once[at]);
  if (!anchors.length) return whole();
  const out = [];
  let [i, j] = [0, 0];
  for (const anchor of anchors) {
    for (const line of apart(a.slice(i, anchor.a), b.slice(j, anchor.b), budget)) out.push(line);
    out.push({ kind: 'same', text: a[anchor.a] });
    [i, j] = [anchor.a + 1, anchor.b + 1];
  }
  for (const line of apart(a.slice(i), b.slice(j), budget)) out.push(line);
  return out;
}

/** Added/removed counts plus the changed line ranges of a diff. */
export function diffStats(oldText, newText) {
  const lines = diffLines(oldText, newText);
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'add') added += 1;
    else if (line.kind === 'del') removed += 1;
  }
  return { added, removed, lines };
}

/**
 * First/last differing line between the original and another version, in
 * original-line coordinates. `null` when the two are identical.
 */
export function changedRange(originalText, otherText) {
  const a = splitLines(originalText);
  const b = splitLines(otherText);
  if (a.length === b.length && a.every((line, index) => line === b[index])) return null;
  let start = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (start < maxPrefix && a[start] === b[start]) start += 1;
  let tail = 0;
  const maxSuffix = Math.min(a.length, b.length) - start;
  while (tail < maxSuffix && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return { start, oldEnd: a.length - tail, newEnd: b.length - tail };
}

/**
 * The changes that turn the sequence `a` into `b`: replacements
 * `{ start, end, items }` of ranges of `a`, in order, never touching one
 * another. Two sequences too long to compare give one replacement from the
 * first difference to the last.
 */
function replacements(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (!n && !m) return [];
  if (!n || !m || n * m > 4_000_000) return [{ start: head, end: head + n, items: b.slice(head, head + m) }];
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[head + i] === b[head + j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let open = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[head + i] === b[head + j]) {
      if (open) { out.push(open); open = null; }
      i += 1;
      j += 1;
      continue;
    }
    open ??= { start: head + i, end: head + i, items: [] };
    if (j >= m || (i < n && dp[i + 1][j] >= dp[i][j + 1])) { i += 1; open.end = head + i; }
    else { open.items.push(b[head + j]); j += 1; }
  }
  if (open) out.push(open);
  return out;
}

const sameChange = (a, b) => a.start === b.start && a.end === b.end && a.items.length === b.items.length && a.items.every((item, index) => item === b.items[index]);

/** `items` with the replacements `changes` (ranges of `items`, in order) made; `offset` is where `items` starts in the sequence the ranges count in. */
function applied(items, changes, offset = 0) {
  const out = [];
  let at = 0;
  for (const change of changes) {
    out.push(...items.slice(at, change.start - offset), ...change.items);
    at = change.end - offset;
  }
  out.push(...items.slice(at));
  return out;
}

// Words, TeX commands, single punctuation marks, single CJK characters, runs of white space: what two people can change independently on one line.
const WORD = /\s+|\\[a-zA-Z@]+\*?|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}])+|[^\s\p{L}\p{N}]/gu;

/**
 * Two changes to the same passage, merged word by word: the text with both,
 * or null when they change the same words, words next to each other (nothing
 * but white space unchanged between them), or insert at the same place.
 */
function mergeWords(original, mine, theirs) {
  const [base, a, b] = [original, mine, theirs].map(text => text.match(WORD) ?? []);
  const [ours, others] = [replacements(base, a), replacements(base, b)];
  const keep = others.filter(other => !ours.some(own => sameChange(own, other)));
  for (const own of ours) {
    for (const other of keep) {
      if (own.start < other.end && other.start < own.end) return null;
      const between = base.slice(Math.min(own.end, other.end), Math.max(own.start, other.start));
      if (!between.some(word => /\S/.test(word))) return null;
    }
  }
  return applied(base, [...ours, ...keep].sort((x, y) => x.start - y.start)).join('');
}

/**
 * Apply a draft edit onto the collaborator's latest file: a three-way merge
 * of `original → draft` and `original → latest`.
 *
 * - Latest unchanged since generation: take the draft verbatim (`direct`).
 * - Changes on different lines, wherever they are in the file — the draft's
 *   may sit between two of theirs: both are kept (`merged`).
 * - Changes that meet on the same lines: merged word by word when they change
 *   different words (`merged-words`); refused (`overlap`) when they change
 *   the same words or words next to each other, so that the caller keeps the
 *   current file and asks the user to regenerate.
 */
export function applyLocalEdit(originalText, draftText, latestText) {
  const original = normalizeText(originalText);
  const draft = normalizeText(draftText);
  const latest = normalizeText(latestText);
  if (latest === original) return { ok: true, text: draft, mode: 'direct' };
  if (draft === original || draft === latest) return { ok: true, text: latest, mode: 'latest' };

  const lines = splitLines(original);
  const all = [
    ...replacements(lines, splitLines(draft)).map(change => ({ ...change, mine: true })),
    ...replacements(lines, splitLines(latest)).map(change => ({ ...change, mine: false })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);

  const out = [];
  let at = 0;
  let byWords = false;
  for (let k = 0; k < all.length;) {
    // The changes that meet this one: ranges that overlap, or two insertions at one point.
    const group = [all[k]];
    let end = all[k].end;
    const start = all[k].start;
    k += 1;
    while (k < all.length && (all[k].start < end || (all[k].start === all[k].end && start === end && all[k].start === start))) {
      group.push(all[k]);
      end = Math.max(end, all[k].end);
      k += 1;
    }
    const [mine, theirs] = [group.filter(change => change.mine), group.filter(change => !change.mine)];
    out.push(...lines.slice(at, start));
    at = end;
    const region = lines.slice(start, end);
    if (!mine.length || !theirs.length || (mine.length === theirs.length && mine.every((change, index) => sameChange(change, theirs[index])))) {
      out.push(...applied(region, mine.length ? mine : theirs, start));
      continue;
    }
    // An insertion and nothing else on both sides has no words in common to tell the two apart.
    const merged = region.length ? mergeWords(region.join('\n'), applied(region, mine, start).join('\n'), applied(region, theirs, start).join('\n')) : null;
    if (merged === null) return { ok: false, reason: 'overlap' };
    out.push(...merged.split('\n'));
    byWords = true;
  }
  out.push(...lines.slice(at));
  return { ok: true, text: out.join('\n'), mode: byWords ? 'merged-words' : 'merged' };
}

/**
 * Formulas as spans [start, end), found as these expressions find them, in this order of precedence:
 *   \$\$([\s\S]*?)\$\$   \\\[([\s\S]*?)\\\]   \\\(([\s\S]*?)\\\)
 *   \\begin\{(equation|align|gather|eqnarray|multline|displaymath)(\*?)\}([\s\S]*?)\\end\{\1\2\}   \$([^$\n]+?)\$
 * Each is read in one pass: an expression reads on to the end of the text from every opening that never closes
 * (a megabyte of `\[` took minutes), so the closing is looked up from the opening and not looked for again once
 * there is none.
 */
function* between(text, open, close) {
  for (let from = 0; ;) {
    const start = text.indexOf(open, from);
    if (start < 0) return;
    const stop = text.indexOf(close, start + open.length);
    if (stop < 0) return;
    yield [start, stop + close.length];
    from = stop + close.length;
  }
}

function* environments(text) {
  const begin = /\\begin\{(equation|align|gather|eqnarray|multline|displaymath)(\*?)\}/g;
  const never = new Set();
  for (let match; (match = begin.exec(text)) !== null;) {
    const close = `\\end{${match[1]}${match[2]}}`;
    const stop = never.has(close) ? -1 : text.indexOf(close, match.index + match[0].length);
    if (stop < 0) { never.add(close); continue; }
    yield [match.index, stop + close.length];
    begin.lastIndex = stop + close.length;
  }
}

function* inlineMath(text) {
  // The next line break at or after the opening, looked up once per line.
  let newline = -1;
  for (let from = 0; ;) {
    const start = text.indexOf('$', from);
    if (start < 0) return;
    const stop = text.indexOf('$', start + 1);
    if (stop < 0) return;
    if (newline !== -2 && newline < start) { newline = text.indexOf('\n', start); if (newline < 0) newline = -2; }
    // Not empty, and on one line.
    if (stop === start + 1 || (newline >= 0 && newline < stop)) { from = stop; continue; }
    yield [start, stop + 1];
    from = stop + 1;
  }
}

function collectFormulaSpans(text) {
  // Spans taken by the kinds before, in order and apart from one another: a later kind's match that overlaps one is left out.
  let consumed = [];
  const overlapsConsumed = (start, end) => {
    let low = 0;
    let high = consumed.length;
    while (low < high) { const middle = (low + high) >> 1; if (consumed[middle].start < end) low = middle + 1; else high = middle; }
    return low > 0 && consumed[low - 1].end > start;
  };
  for (const matches of [between(text, '$$', '$$'), between(text, '\\[', '\\]'), between(text, '\\(', '\\)'), environments(text), inlineMath(text)]) {
    const found = [];
    for (const [start, end] of matches) if (!overlapsConsumed(start, end)) found.push({ start, end, raw: text.slice(start, end) });
    if (!found.length) continue;
    const merged = [];
    for (let a = 0, b = 0; a < consumed.length || b < found.length;) merged.push(b >= found.length || (a < consumed.length && consumed[a].start < found[b].start) ? consumed[a++] : found[b++]);
    consumed = merged;
  }
  return consumed;
}

function collapse(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * Tokens that ordinary polishing must preserve: display/inline formulas,
 * prose numbers, `\label` keys, `\ref`/`\eqref` keys, and `\cite` keys.
 */
export function extractTokens(source) {
  const text = normalizeText(source);
  const formulaSpans = collectFormulaSpans(text);
  const formulas = formulaSpans.map((span) => collapse(span.raw));

  // Prose numbers: exclude formulas, command arguments and the command names
  // themselves so `\ref{fig:2}` does not read as a prose number.
  const pieces = [];
  let at = 0;
  for (const span of formulaSpans) { pieces.push(text.slice(at, span.start)); at = span.end; }
  pieces.push(text.slice(at));
  // Commands are read by shared/texscan.js: one expression for a whole \cite[…]{…} costs the square of a text of unclosed ones.
  const prose = replaceCommands(pieces.join(' '), /\\(?:label|ref|eqref|autoref|cref|Cref|pageref|nameref|cite[a-zA-Z]*)\*?(?=[[{])/g, {}, ' ');
  const numbers = (prose.match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) ?? []).map(collapse);

  const labels = [...commandsIn(text, /\\label(?=\{)/g, { optional: 0 })].map((command) => collapse(command.argument));
  const refs = [...commandsIn(text, /\\(?:ref|eqref|autoref|cref|Cref|pageref|nameref)\*?(?=\{)/g, { optional: 0 })]
    .flatMap((command) => command.argument.split(',').map(collapse))
    .filter(Boolean);
  const cites = [...commandsIn(text, /\\cite[a-zA-Z]*\*?(?=[[{])/g)]
    .flatMap((command) => command.argument.split(',').map(collapse))
    .filter(Boolean);

  return { formulas, numbers, labels, refs, cites };
}

/** Items present in `left` more often than in `right` (multiset difference). */
export function multisetMissing(left, right) {
  const counts = new Map();
  for (const item of right) counts.set(item, (counts.get(item) ?? 0) + 1);
  const missing = [];
  for (const item of left) {
    const remaining = counts.get(item) ?? 0;
    if (remaining <= 0) missing.push(item);
    else counts.set(item, remaining - 1);
  }
  return missing;
}

/**
 * Compare the preservation-sensitive tokens of the draft against the
 * original. The returned `ok` is false when anything was dropped, added or
 * altered, and `groups` names exactly what changed.
 */
export function tokenChecks(originalText, draftText) {
  const before = extractTokens(originalText);
  const after = extractTokens(draftText);
  const groups = {};
  let ok = true;
  for (const key of ['formulas', 'numbers', 'labels', 'refs', 'cites']) {
    const missing = multisetMissing(before[key], after[key]);
    const extra = multisetMissing(after[key], before[key]);
    const groupOk = missing.length === 0 && extra.length === 0;
    if (!groupOk) ok = false;
    groups[key] = { ok: groupOk, missing, extra };
  }
  return { ok, groups };
}

/**
 * Pick the project's root LaTeX file. With `contents` (path → text) the
 * choice is made by content: a root file has \documentclass; among several,
 * prefer main/paper, then the shallowest path, then the shortest name (so
 * `paper.tex` wins over `paper-supplement.tex`).
 */
export function findMainFile(paths, contents = null) {
  const tex = paths.filter((path) => path.toLowerCase().endsWith('.tex'));
  if (tex.length === 0) return null;
  const isRoot = (path) => /^[^%\n]*\\documentclass/m.test(contents?.[path] ?? '');
  const roots = contents ? tex.filter(isRoot) : [];
  const pool = roots.length ? roots : tex;
  const base = (path) => path.split('/').pop();
  const rank = (path) => [
    ['main.tex', 'paper.tex'].includes(base(path)) ? 0 : 1,
    path.split('/').length,
    /supp|appendix|deprecated|old|backup|template/i.test(path) ? 1 : 0,
    base(path).length,
  ];
  if (!contents) return pool.find((path) => base(path) === 'main.tex') ?? pool.find((path) => base(path) === 'paper.tex') ?? pool[0];
  return [...pool].sort((x, y) => {
    const [a, b] = [rank(x), rank(y)];
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
    return x.localeCompare(y);
  })[0];
}
