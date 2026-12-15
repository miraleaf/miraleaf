import { inflateSync } from 'node:zlib'
import { z } from 'zod'
import { createBlobs } from '../blobs.mjs'
import { contentHash, lru, now } from '../model.mjs'
import { analyzeProject } from '../../shared/wordcount.js'
import { PRESETS, checkSubmission, imageInfo, normalizeProfile, presetList, resolveGraphics, tally } from '../../shared/submission.js'
import { auditFindings } from '../bibaudit.mjs'
import { createAiUse } from '../aiuse.mjs'
import { citationFindings } from '../citecheck.mjs'
import { generatedFindings } from '../generated.mjs'

/** Findings kept by the server: entries of the bibliography audit, citations checked against their sources, generated files edited by hand. */
const serverFindings = (services, projectId, files) => [...auditFindings(services, projectId), ...citationFindings(services, projectId), ...generatedFindings(services, projectId, files)]

/**
 * Word counts and submission checks of a project (shared/wordcount.js,
 * shared/submission.js), computed on the server from the live text of every
 * file and the headers of the figure files. The Submit panel reads them
 * through lib/routes/submission.mjs, an agent through `submission_check`.
 * Nothing here calls a model.
 */

const KEY = 'submission'
// A report depends only on the content it was computed from, so it is kept by that content's fingerprint.
const reports = lru(80)
const headers = lru(800)

/** The journal profile a project is checked against (project_meta, key "submission"). */
export function readProfile(sql, projectId) {
  const row = sql.get('SELECT value FROM project_meta WHERE project_id=? AND key=?', projectId, KEY)
  try { return normalizeProfile(row ? JSON.parse(row.value) : null) } catch { return normalizeProfile(null) }
}

export function writeProfile(sql, projectId, input) {
  const profile = normalizeProfile(input)
  sql.run(`INSERT INTO project_meta (project_id,key,value,updated) VALUES (?,?,?,?)
    ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value, updated=excluded.updated`, projectId, KEY, JSON.stringify(profile), now())
  return profile
}

/**
 * Counts and findings of a project as it is now. `have` is the fingerprint a
 * caller already holds: when nothing changed the answer is only
 * `{ fingerprint, unchanged: true }`, so a panel can ask often.
 */
export function submissionReport({ sql, docs, projects, blobs = createBlobs(sql) }, projectId, { have } = {}) {
  const project = sql.get('SELECT main, engine FROM projects WHERE id=?', projectId)
  const files = projects.currentFiles(projectId)
  const profile = readProfile(sql, projectId)
  // The server compiles nothing: the page count is that of the last PDF a member compiled, and is stale once the project changed after it.
  const built = sql.get("SELECT pages, created FROM builds WHERE project_id=? AND pages > 0 AND status IN ('success','partial') ORDER BY created DESC LIMIT 1", projectId)
  const pages = built ? { count: built.pages, stale: sql.get('SELECT updated FROM projects WHERE id=?', projectId).updated > built.created } : null
  // What the AI-use record holds: accepted agent suggestions ask for an AI-use statement.
  const ai = { accepted: sql.get("SELECT COUNT(*) AS n FROM ai_use WHERE project_id=? AND action='accepted'", projectId).n }
  // Findings the server keeps apart from the text: the bibliography audit and the citation checks.
  const extra = serverFindings({ sql, docs, projects }, projectId, files)
  const fingerprint = contentHash(JSON.stringify([project.main, project.engine, files.map(file => [file.path, file.hash]), profile, pages, ai, extra]))
  if (have && have === fingerprint) return { fingerprint, unchanged: true }
  let report = reports.get(fingerprint)
  if (!report) {
    const texts = {}
    for (const file of files) if (file.type === 'text' && /\.(tex|ltx|sty|cls|bib)$/i.test(file.path)) texts[file.path] = docs.text(file.id)
    const analysis = analyzeProject(texts, project.main)
    const byPath = new Map(files.map(file => [file.path, file]))
    const images = {}
    for (const item of resolveGraphics(analysis, files, project.engine)) {
      const path = item.path ?? item.other
      const file = path ? byPath.get(path) : null
      if (!file || images[path]) continue
      if (file.type === 'text') { images[path] = imageInfo(new Uint8Array(), path); continue }
      let info = headers.get(file.hash)
      if (info === undefined) { const bytes = blobs.get(file.hash); headers.set(file.hash, info = bytes ? imageInfo(bytes, path, { inflate: inflateSync }) ?? false : false) }
      if (info) images[path] = info
    }
    report = checkSubmission({ analysis, profile, files, images, texts, engine: project.engine, pages, ai, extra })
    if (typeof texts[project.main] !== 'string') report.findings.unshift({ id: 'main.missing', level: 'error', label: { zh: '找不到主文件', en: 'Main file not found' }, detail: { zh: project.main, en: project.main } })
    reports.set(fingerprint, report)
  }
  return { fingerprint, engine: project.engine, profile, presets: presetList(), counts: report.counts, findings: report.findings }
}

const words = bucket => bucket?.words ?? 0

/** The report as an agent reads it: English, no passed checks unless asked for. */
function compact(report, problemsOnly) {
  const { counts, profile } = report
  const preset = PRESETS.find(item => item.id === profile.preset)
  const findings = report.findings.filter(finding => !problemsOnly || finding.level === 'error' || finding.level === 'warn')
  return {
    counts: {
      title: counts.title ? { characters: counts.title.chars, words: counts.title.words } : null,
      abstract: counts.abstract ? { words: counts.abstract.words, characters: counts.abstract.chars } : null,
      main_text: words(counts.body), abstract_plus_main_text: words(counts.total), headings: words(counts.headings), captions: words(counts.captions), footnotes: words(counts.footnotes),
      table_cells: words(counts.tableCells), statements: words(counts.statements), appendix: words(counts.appendix),
      ...(counts.total.cjk ? { cjk_characters: counts.total.cjk, of_which_punctuation: counts.total.punct, latin_words: counts.total.latin } : {}),
      sections: counts.sections.map(section => ({ title: section.title || '(untitled)', words: section.words, ...(section.kind !== 'body' ? { kind: section.kind } : {}), ...(section.path ? { file: section.path, line: section.line } : {}) })),
      figures: counts.figures, tables: counts.tables, display_equations: counts.equations, inline_math: counts.inlineMath, references: counts.references, keywords: counts.keywords?.items ?? [],
      ...(counts.pages ? { pages_of_last_compiled_pdf: counts.pages.count, ...(counts.pages.stale ? { edited_since_that_compile: true } : {}) } : {}),
    },
    profile: {
      journal: preset ? preset.name : 'custom', ...(preset ? { source: preset.source, checked: preset.checked, note: preset.note.en } : {}),
      limits: profile.limits, ...(profile.soft.length ? { guidelines_not_hard_limits: profile.soft } : {}), required_statements: profile.statements,
      ...(profile.figures.formats.length || profile.figures.minDpi || profile.figures.maxMb ? { figures: profile.figures } : {}),
      ...(profile.structuredAbstract.length ? { structured_abstract: profile.structuredAbstract } : {}), ...(profile.anonymous ? { anonymous: true } : {}),
    },
    summary: tally(report.findings),
    findings: findings.map(finding => ({ level: finding.level, what: finding.label.en, ...(finding.detail ? { detail: finding.detail.en } : {}), ...(finding.path ? { file: finding.path, line: finding.line } : {}) })),
    how_counted: 'Comments, commands, math, \\ref and \\cite are not words; a hyphenated compound is one word; a Chinese or Japanese character counts as one word, punctuation marks included (the character count of a word processor). Main text leaves out the abstract, headings, captions, footnotes, table cells, end-matter statements, the bibliography and appendices.',
  }
}

export const submissionTools = [
  {
    name: 'submission_check',
    title: 'Check manuscript requirements',
    effect: 'read',
    role: 'viewer',
    description: 'Word counts of the paper (title, abstract, main text, each section, captions, footnotes, appendix; Chinese and Japanese characters count as words) and the checks before submitting, against the journal profile the authors chose in the Submit panel: word and item limits, required statements (data availability, competing interests, …), figure files (missing, format, resolution), \\ref and \\cite keys that point nowhere, floats never referred to, leftover TODO markers. Findings carry a level (error, warn, info, ok) and file and line where they have a place.',
    input: z.object({ problems_only: z.boolean().default(true).describe('Leave out the checks that passed.') }),
    async run({ projectId, services }, { problems_only: problemsOnly }) {
      return compact(submissionReport(services, projectId), problemsOnly)
    },
  },
  {
    name: 'ai_use_statement',
    title: 'Draft AI-use disclosure',
    effect: 'read',
    role: 'viewer',
    description: 'What agents did in this project as Miraleaf recorded it — per agent (tool, version, model), per kind of work (editing, citations, review, revision, figures …) and per section, with how much of it the authors accepted — and a draft of the AI-use statement venues and journals ask for: style "venue" (the paragraph of conference and journal policies), "guide" (the Chinese guideline on AIGC in academic publishing: tool and version, time of use, parts, purpose) "journal" (Chinese journals: tool, purpose, scope) or "thesis" (a Chinese graduate thesis: name, version, official address, purpose, stage, settings, verification — what the record cannot know is marked for the candidate to fill in). The draft is the authors\' to check and complete: `notes` say what the record cannot know.',
    input: z.object({ style: z.enum(['venue', 'guide', 'journal', 'thesis']).default('venue'), language: z.enum(['en', 'zh']).default('en') }),
    async run({ projectId, services }, { style, language }) {
      const { text, notes, summary } = createAiUse(services.sql).statement(projectId, { style, language, site: String(services.config?.publicUrl ?? '').replace(/\/$/, '') })
      return { draft: text, notes, agents: summary.agents.map(agent => ({ tool: agent.label, proposed: agent.proposed, accepted: agent.accepted, rejected: agent.rejected, acceptedWords: agent.acceptedWords, comments: agent.comments, from: agent.first, to: agent.last })), purposes: summary.purposes }
    },
  },
]
