// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Yanjian Zhang and Miraleaf contributors. https://github.com/miraleaf/miraleaf
// This file is under the MIT licence (sdk/LICENSE), unlike the rest of Miraleaf (AGPL-3.0-only): use it beside your own code.
/** Miraleaf SDK: see docs/SDK.md. */

export class MiraleafError extends Error {
  /** HTTP status of the refusal, when the server answered. */
  status?: number
  code?: string
}

export interface MiraleafOptions {
  /** Server address, e.g. https://miraleaf.org. Default: MIRALEAF_URL. */
  url?: string
  /** Access token of scope `agent` or `full`. Default: MIRALEAF_TOKEN, else the one `connect` saved — for the address it was saved with only. */
  token?: string
  /** Default project id. Default: MIRALEAF_PROJECT, else the project the token is bound to. */
  project?: string
  /** The folder of library PDFs on this computer. Default: MIRALEAF_LIBRARY_DIR, else the desktop app's folder. */
  libraryDir?: string
  fetch?: typeof fetch
}

export type Role = 'owner' | 'editor' | 'viewer'

export interface Identity {
  name: 'miraleaf'
  version: string
  api: number
  user: { id: string; name: string }
  scope: 'agent' | 'full'
  /** The project the token is bound to, or null. */
  projectId: string | null
  /** How an agent is expected to work with the tools. */
  instructions: string
  /** The step-by-step playbooks `guide(topic)` returns. */
  playbooks: { name: string; title: string; when: string }[]
}

export interface AgentPlaybook { name: string; title: string; when: string; /** It stands in for the official playbook of that name. */ replaces?: boolean }
/** Playbooks and standing rules laid over the official ones for a person's agents. Text only. */
export interface AgentPlugin { id: string; name: string; version: string; description: string; enabled: boolean; layer: 'official' | 'server' | 'personal' | 'project'; official?: boolean; server?: boolean; /** Length of its rules; 0 without. */ rules: number; playbooks: (AgentPlaybook & { disabled?: boolean; tools?: string[] })[]; venues: { key: string; name?: string; replaces?: boolean; disabled?: boolean }[]; reviewers: { seat: string; name: string }[]; updated?: string; addedBy?: string }

export interface ProjectSummary { id: string; name: string; main: string; updated: string; role: Role }
export interface ToolDefinition { name: string; description: string; inputSchema: Record<string, unknown> }

export interface FileRead {
  path: string
  totalLines: number
  from: number
  to: number
  /** The lines, each prefixed with its 1-based number and a tab. */
  content: string
}

export interface SearchResult { matches: string[]; truncated: boolean }

/** A proposed change. `diff` is a git-format unified diff of the file as it is now against the proposal. */
export interface Proposal {
  proposalId: string
  path: string
  status: 'open' | 'done' | 'rejected'
  /** "Agent (for Alice)", "Bob", "Alice (you)". */
  by: string
  created: string
  rationale: string
  /** The comment thread this proposal answers: accepting it resolves the thread. */
  answersComment?: string
  /** What a reviewer accepts or rejects, by index; `lines` is the range in the current file. */
  hunks: { index: number; lines: string }[]
  added: number
  removed: number
  /** 'ok', or which formulas, numbers, labels, refs and cites the change adds or drops. */
  preservationChecks: 'ok' | Record<string, { ok: boolean; missing: string[]; extra: string[] }>
  diff: string
  note?: string
}

export interface PendingDiff {
  of: 'open proposals'
  proposals: Omit<Proposal, 'diff' | 'hunks' | 'preservationChecks'>[]
  added: number
  removed: number
  diff: string
}

export interface VersionDiff {
  of: 'version'
  version: Version
  files: { path: string; status: 'added' | 'deleted' | 'modified'; added?: number; removed?: number; binary?: boolean }[]
  added: number
  removed: number
  diff: string
}

export interface Version { id: string; label: string; auto: boolean; created: string; author: string | null }

export interface AcceptResult {
  proposalId: string
  path: string
  status: 'open' | 'done' | 'rejected'
  /** One entry per hunk tried; `ok: false` when it overlaps a newer edit and was left open. */
  outcomes: { hunk: number; ok: boolean; mode?: string; reason?: string }[]
  applied: number
  conflicts: number
  openHunks: number
  added: number
  removed: number
  /** What was written to the file. */
  diff: string
}

export interface RejectResult { proposalId: string; path: string; status: string; openHunks: number; /** What is still proposed. */ diff: string }

export interface CommentThread {
  id: string
  path: string | null
  line: number | null
  quote: string
  text: string
  author: string
  created: string
  resolved: boolean
  openProposals: number
  replies: string[]
}

export interface Edit { oldText: string; newText: string }

export class Miraleaf {
  constructor(options?: MiraleafOptions)
  readonly url: string
  whoami(): Promise<Identity>
  /** The rules and the list of playbooks, or one playbook: polish, comments, cite, review, revise, submit, library, read, requests. */
  guide(topic?: string): Promise<string>
  /** The official agent plugin and the person's own: playbooks and rules their agents are given. */
  plugins(options?: { project?: string }): Promise<{ official: AgentPlugin; server: AgentPlugin[]; plugins: AgentPlugin[]; project?: { id: string; name: string; role: Role; plugins: AgentPlugin[] } }>
  /** What is in force, each entry with its layer (official, server, personal, project) and plugin. */
  resolvePlugins(options?: { project?: string }): Promise<{ project: string | null; rules: { layer: string; plugin?: string; text: string }[]; playbooks: (AgentPlaybook & { layer: string; plugin?: string; tools?: string[] })[]; venues: { key: string; name: string; layer: string; plugin?: string }[]; reviewers: { seat: string; name: string; layer: string; plugin?: string }[]; removed: { kind: string; name: string; plugin: string; layer: string }[] }>
  /** One plugin in full, by name or id ("official" for the official one): its texts, and `files`, the same as a folder. */
  plugin(nameOrId: string): Promise<AgentPlugin & { rulesText: string; playbooks: (AgentPlaybook & { body: string })[]; files: { path: string; text: string }[] }>
  /** Import a plugin folder (`files`) or a plugin's fields; one of the same name is replaced. Needs a token of scope `full`. */
  importPlugin(plugin: { files: { path: string; text: string }[]; name?: string } | { name: string; version?: string; description?: string; rules?: string; playbooks?: { name: string; title?: string; when?: string; body?: string; tools?: string[]; disabled?: boolean }[]; venues?: { key: string; name?: string; zh?: string; rating?: string; notes?: string; disabled?: boolean }[]; reviewers?: { seat: 'rigor' | 'novelty' | 'clarity'; en?: string; zh?: string; label?: string; brief: string }[] }, options?: { project?: string }): Promise<AgentPlugin & { replaced?: boolean; project?: string }>
  enablePlugin(nameOrId: string, enabled?: boolean): Promise<AgentPlugin>
  removePlugin(nameOrId: string): Promise<{ ok: true }>
  projects(): Promise<ProjectSummary[]>
  /** Without an id: the default project, or the one the token is bound to. */
  project(id?: string): Project
  /** What the user saved (on the server), and `library.local`, the PDFs on this computer. */
  readonly library: Library
  request(method: string, path: string, body?: unknown): Promise<any>
}

export class Project {
  id(): Promise<string>
  /** Address of this project's MCP endpoint (Streamable HTTP, `Authorization: Bearer <token>`). */
  mcpUrl(): Promise<string>
  tools(): Promise<ToolDefinition[]>
  /** Any tool by name, with the arguments tools() documents. */
  call(tool: string, args?: Record<string, unknown>): Promise<any>

  overview(): Promise<any>
  read(path: string, options?: { startLine?: number; endLine?: number }): Promise<FileRead>
  /** The whole file as it is, without line numbers. */
  text(path: string): Promise<string>
  search(query: string, options?: { regex?: boolean; pathPrefix?: string }): Promise<SearchResult>
  /** What the user has open and selected in Miraleaf right now. */
  userContext(): Promise<any>

  /** Propose a change; nothing is written until a person accepts it. Give `edits` (each oldText must occur exactly once) or the whole `content`. */
  edit(path: string, change: { edits?: Edit[]; content?: string; rationale?: string; commentId?: string }): Promise<Proposal>
  createFile(path: string, content: string, options?: { rationale?: string }): Promise<Proposal>

  proposals(options?: { path?: string }): Promise<Proposal[]>
  /** No arguments: everything pending. proposalId: one proposal. versionId: changes since that version. */
  diff(options?: { path?: string }): Promise<PendingDiff>
  diff(options: { proposalId: string }): Promise<Proposal & { of: 'proposal' }>
  diff(options: { versionId: string; path?: string }): Promise<VersionDiff>
  versions(): Promise<Version[]>
  /** Needs a token of scope `full`. */
  accept(proposalId: string, options?: { hunk?: number }): Promise<AcceptResult>
  /** Needs a token of scope `full`. */
  reject(proposalId: string, options?: { hunk?: number }): Promise<RejectResult>

  comments(options?: { includeResolved?: boolean }): Promise<CommentThread[]>
  /** `quote` must appear in the file; the comment is anchored on it. */
  comment(path: string, comment: { quote: string; text: string }): Promise<{ commentId: string }>
  reply(commentId: string, text: string, options?: { resolve?: boolean }): Promise<{ replyId: string }>

  /**
   * Cite library items: the key the bibliography already has, or a proposed BibTeX entry; with `path` and `after`
   * (the words the citation follows) the \cite itself is proposed there. `diff` holds what was proposed.
   */
  /** `pages` ("42", "33-35") cites one item to the page: `\cite[pp.~33--35]{key}`. */
  cite(itemIds: string | string[], options?: { path?: string; after?: string; command?: 'cite' | 'citep' | 'citet' | 'parencite' | 'textcite' | 'autocite'; pages?: string }): Promise<CiteResult>

  /**
   * Every .bib entry held to where its paper is recorded; call again while `remaining` > 0. The first 5,000 entries
   * of a project are audited: `notAudited` says how many more it has.
   */
  bibAudit(options?: { keys?: string[]; again?: boolean }): Promise<{ counts: Record<string, number>; remaining: number; notAudited?: string; entries: { key: string; file: string; line: number; status: string; title?: string; reason?: string; fields?: { field: string; entry: string; record: string }[]; fix?: string }[]; verified: string[] }>
  /**
   * Citations with their sentences, the library item of each cited work, and the verdicts so far. One call reads
   * 2,000 citations of a file and 5,000 of the project: `incomplete` names the files not read to the end (ask per
   * `path` or `key`). A sentence with no end within 1,500 characters is cut 450 characters either side of its citation.
   */
  citations(options?: { path?: string; key?: string; uncheckedOnly?: boolean; limit?: number; offset?: number }): Promise<{ total: number; citations: { path: string; line: number; sentence: string; works: { key: string; title?: string; authors?: string[]; year?: string; itemId?: string; inBibliography?: boolean; verdict?: { verdict: string; quote?: string; page?: number; quoteFound?: 'exact' | 'close' | 'not-found'; note?: string; by?: string } }[] }[]; next?: number; incomplete?: string }>
  /** Whether a cited work supports its sentence: the passage (`quote`, `page`) is checked against `pages`, the text read — 1,000,000 characters in all at most. */
  recordCitation(record: { path: string; key: string; line?: number; words?: string; verdict: 'supported' | 'partial' | 'unsupported' | 'abstract-only' | 'unverifiable'; quote?: string; page?: number; pages?: string[]; note?: string }): Promise<{ key: string; path: string; line: number; sentence: string; verdict: string; quoteFound?: 'exact' | 'close' | 'not-found'; commentId?: string }>
  /**
   * Runs of an experiment loop into the experiment graph: `runs` as objects, or `log`, a results.tsv / CSV / JSON Lines
   * file. At most 2,000 runs a call (12,000 runs, commits, datasets and results in all), logged all or none; a line of
   * a log holds 200,000 characters and 500 columns at most.
   */
  logRuns(options: { runs?: Record<string, unknown>[]; log?: { text: string; name?: string; prefix?: string } }): Promise<{ logged: number; runs: { runId: string; node: string; artifacts?: number }[] }>

  /** Start (or continue) a simulated review that the caller carries out: each role's instructions and how to proceed. */
  startReview(options?: { venue?: 'generic' | 'iclr' | 'neurips' | 'aaai' | 'journal' | 'journal-biomed' | 'journal-lifesci' | 'journal-econ' | 'journal-math' | 'journal-humanities' | 'journal-chem' | 'journal-engineering'; language?: 'zh' | 'en'; reviewers?: Reviewer[]; note?: string }): Promise<ReviewRound>
  /** A round (the latest without an id), whoever ran it. */
  review(roundId?: string): Promise<ReviewRound>
  reviewComment(roundId: string, reviewer: Reviewer, comment: { path: string; quote: string; severity: 'major' | 'minor'; category: string; text: string; suggestion?: string; needs_experiment?: boolean }): Promise<{ commentId: string; comments: number }>
  submitReview(roundId: string, reviewer: Reviewer | 'chair', review: Review): Promise<{ ok: true; round: string; waitingFor: string[]; next?: string }>

  /**
   * What the user asked "the agent" in Miraleaf while the server has no model of its own: it waits for this caller.
   * Oldest first, with the requests you took and did not close. `wait`: seconds (up to 25) to hold the call until one arrives.
   */
  requests(options?: { wait?: number }): Promise<{ requests: RequestSummary[]; /** What to do with them (take one first). */ next?: string; note?: string }>
  /** Take a request (the oldest waiting one without an id): the user sees that you are working on it. */
  takeRequest(requestId?: string): Promise<AgentRequest>
  /** Write into the user's agent panel while working on a request; `progress`: a short note on what you are doing. */
  replyRequest(requestId: string, text: string, options?: { progress?: boolean }): Promise<{ messageId: string }>
  /** Close a request: `text` is your answer in the user's agent panel; `failed` closes it as not done, `text` saying why. */
  finishRequest(requestId: string, result?: { text?: string; failed?: boolean }): Promise<{ ok: true; requestId: string; status: 'done' | 'failed'; /** How many requests still wait. */ waiting: number; next?: string }>
  /** Wait for the next request and take it; null when none came within `timeoutMs` (default: wait until one does). */
  nextRequest(options?: { timeoutMs?: number }): Promise<AgentRequest | null>

  compile(): Promise<any>
  diagnoseCompile(): Promise<any>
  lookupReference(query: { query?: string; arxiv?: string; doi?: string }): Promise<any>
}

export interface RequestSummary {
  requestId: string
  /** A message typed in the agent panel (or about a selection), a comment thread handed over, a review round. */
  kind: 'message' | 'comment' | 'review'
  status: 'waiting' | 'taken by you'
  asked: string
  /** One line on what it is about. */
  about: string
}

export interface AgentRequest {
  requestId: string
  kind: 'message' | 'comment' | 'review'
  status: 'taken'
  asked: string
  askedBy: string
  /** What the user typed (for a thread: what they want; for a review: what the panel should look at). */
  request?: string
  /** What the user had open and selected when they asked. */
  context?: { file: string | null; line: number | null; selection?: { file: string; fromLine: number; toLine: number; text: string } }
  lastCompile?: { status: string; pages: number | null; errors: { file?: string | null; line?: number | null; message: string }[] }
  /** The thread a `comment` request is about; answer it with reply() and edit(…, { commentId }). */
  thread?: { commentId: string; path: string | null; line: number | null; quote: string; resolved: boolean; openProposals: number; messages: string[]; note?: string }
  /** The round a `review` request asks for, with each role's instructions. */
  review?: ReviewRound
  /** How to proceed. */
  how?: string
  note?: string
}

export type Reviewer = 'rigor' | 'novelty' | 'clarity'

export interface Review {
  summary: string
  strengths?: string[]
  weaknesses?: { severity: 'major' | 'minor'; category?: string; text: string; needs_experiment?: boolean }[]
  questions?: string[]
  /** `rating` in a conference round; a journal round has `decision` instead. */
  scores: { soundness?: number; presentation?: number; contribution?: number; rating?: number; confidence?: number }
  decision?: 'accept' | 'minor_revision' | 'major_revision' | 'reject_resubmit' | 'reject'
  recommendation: string
  /** The area chair's revision plan. */
  actions?: { priority: 'must' | 'should' | 'could'; text: string; needs_experiment?: boolean }[]
}

export interface ReviewRound {
  roundId: string
  venue: string
  status: 'running' | 'done' | 'error'
  language: 'zh' | 'en'
  resumed?: boolean
  /** The request that asked for this round in the Reviewer panel: closing the round closes it. */
  requestId?: string
  reviewers: { reviewer: Reviewer; label: string; name: string; status: string; comments: number; review?: Review; instructions?: string }[]
  chair: { status: string; review?: Review; instructions?: string }
  waitingFor?: string[]
  task?: string
  how?: string
}

export interface CiteResult {
  /** `\cite{key1,key2}` */
  command: string
  /** The submission target the project's entries are written for (`neurips`, `acl`, `ieee`, `plain`…). */
  target: string
  citations: { itemId: string; title: string; key: string; bibliography?: string; status: 'in the bibliography' | 'proposed' | 'proposed, waiting to be accepted' }[]
  proposals?: { proposalId: string; path: string; hunks: { index: number; lines: string }[]; added: number; removed: number }[]
  /** `library.bib` when it was rewritten from the collections the project cites from. */
  refreshed?: string
  /** The check filed with the citation (`support`); `unchecked` when its pages were too long to read (over 1,000,000 characters). */
  support?: { key: string; verdict: string; quoteFound?: 'exact' | 'close' | 'not-found'; unchecked?: string }
  note?: string
  /** Git diff of the proposed bibliography entries and of the proposed \cite. */
  diff?: string
}

export interface LibraryItem {
  id: string
  collectionId: string
  kind: 'paper' | 'blog' | 'post' | 'web' | 'note' | 'concept'
  title: string
  authors?: string[]
  year?: string
  venue?: string
  citeKey?: string
  arxiv?: string
  doi?: string
  url?: string
  tags?: string[]
  /** The item's identity (DOI, arXiv id, link or title): the local PDF folder files its PDF under it. */
  key: string
  /** How many references are stored; absent until a reference list was read. */
  references?: number
}

export interface LibrarySearch {
  total: number
  items: (LibraryItem & { collection: string; matched?: string[]; snippet?: string })[]
  /** What the text inside the PDFs on this computer says (when a query was given). */
  fulltext?: FulltextSearch & { unavailable?: string }
}

export interface FulltextSearch {
  papers: { item: LibraryItem | null; key: string; file: string; pages: { page: number; snippet: string; inReferences?: boolean }[] }[]
  matched?: number
  searched?: number
  /** PDFs not read yet: run `local.index()`. */
  unread?: number
  note?: string
}

export interface LibraryNetwork {
  collection: { id: string; name: string }
  papers: { id: string; title: string; citeKey?: string; references: number; citedInCollection?: number }[]
  citations: { from: string; to: string; fromId: string; toId: string }[]
  related: { a: string; b: string; aId: string; bId: string; score: number; cites?: string[]; sharedReferences?: number; sharedReferenceExamples?: string[]; sharedConcepts?: string[]; links?: string[] }[]
  /** Works several papers cite that the collection does not hold. */
  mostCitedOutside: { title: string; arxiv?: string; doi?: string; year?: string; citedBy: number }[]
  withoutReferences: { id: string; title: string }[]
}

export class Library {
  /** The PDFs on this computer. */
  readonly local: LocalLibrary
  /** Any library tool by name. */
  call(tool: string, args?: Record<string, unknown>): Promise<any>
  collections(): Promise<{ id: string; name: string; personal?: boolean; role: Role; items: number; members: number; citedByThisProject?: boolean }[]>
  /** By metadata, notes and highlights on the server and, unless `fulltext: false`, by the text inside the PDFs here. */
  search(query?: string, options?: { collectionId?: string; kind?: string; tag?: string; limit?: number; fulltext?: boolean }): Promise<LibrarySearch>
  item(id: string): Promise<LibraryItem & Record<string, any>>
  /** Import decoded RIS, BibTeX, EndNote, MEDLINE or Refer text. */
  importReferences(text: string, options?: { filename?: string; collectionId?: string }): Promise<{
    collectionId: string; format: string; total: number; added: number; existing: number; limit: boolean
    skippedCount: number; skippedByReason: Record<string, number>; skipped: { title: string; reason: string }[]; items: string[]
  }>
  add(source: { arxiv?: string; doi?: string; pmid?: string; isbn?: string; url?: string; title?: string; authors?: string[]; date?: string; venue?: string; abstract?: string; kind?: string; tags?: string[]; note?: string; collectionId?: string; fileName?: string; firstPage?: string }): Promise<{ created: boolean; item: LibraryItem; identifiedBy?: string; note?: string }>
  update(id: string, changes: { title?: string; authors?: string[]; date?: string; venue?: string; abstract?: string; url?: string; arxiv?: string; doi?: string; citeKey?: string; tags?: string[]; addTags?: string[]; removeTags?: string[]; note?: string; appendNote?: string }): Promise<{ item: LibraryItem; previousKey?: string }>
  createCollection(name: string): Promise<{ id: string; name: string }>
  copy(id: string, collectionId: string): Promise<{ created: boolean; item: LibraryItem }>
  /** Needs a token of scope `full`. */
  remove(id: string): Promise<{ removed: { id: string; title: string } }>
  /** `to`: an item id, or a concept by name (made if the collection lacks it). */
  link(from: string, to: string | { concept: string; type?: string; family?: string }, kind: string, options?: { remove?: boolean }): Promise<any>
  setReferences(id: string, list: { pages?: string[]; references?: { title?: string; arxiv?: string; doi?: string; year?: string }[] }): Promise<{ count: number; examples?: string[]; note?: string }>
  /** Where a preprint was published, from the venue's own record; `apply` makes the item that version. */
  published(id: string, options?: { apply?: boolean; again?: boolean }): Promise<{ found: boolean; source?: string; url?: string; venue?: string; year?: string; pages?: string; doi?: string; applied?: boolean; alreadyInCollection?: boolean; changes?: { field: string; from: unknown; to: unknown }[]; lacks?: string[]; failures?: string[]; note?: string; item?: LibraryItem; previousKey?: string }>
  network(collectionId?: string, options?: { limit?: number }): Promise<LibraryNetwork>
  /** Keep a note on an item (an explanation, an answer), shown in the reader. */
  annotate(id: string, note: { page?: number; text?: string; note: string }): Promise<{ annotationId: string; page: number | null }>
  /** What a collection asks of every source, with the rules for answering. */
  aspects(of?: { collectionId?: string; itemId?: string }): Promise<any>
  /** File answers read from a source; quotes are checked against `pages`. */
  applyExtraction(id: string, extraction: { answers?: any[]; concepts?: any[]; links?: { kind: string; to: string }[]; pages?: string[] }): Promise<any>
}

export interface LocalPdf { key: string; hash: string; size: number; source: string; added: string; file: string }

/** The library's PDFs on this computer (the desktop app's folder) and the text read from them. Nothing here is uploaded. */
export class LocalLibrary {
  readonly dir: string
  readonly server: string
  entries(): Promise<LocalPdf[]>
  /** The PDF of an item (an item, its id or its key), or null when it is not here. */
  pdf(item: string | { key: string }): Promise<LocalPdf | null>
  /** A stored PDF's text, page by page (read once, kept in `text/`). */
  pages(hash: string): Promise<string[]>
  /** Read the first page of a locally stored PDF. */
  firstPage(hash: string): Promise<string>
  text(item: string | { key: string }): Promise<{ file: string; hash: string; pages: string[] } | null>
  /** Read the PDFs not read yet and send the reference pages of papers whose list the server lacks. */
  index(options?: { references?: boolean; budgetMs?: number; onProgress?: (step: { read?: number; of?: number; references?: number }) => void }): Promise<{ dir: string; pdfs: number; read: number; failed: { file: string; error: string }[]; remaining: number; referenceLists: number; referenceListsRemaining: number }>
  search(query: string, options?: { limit?: number; pagesPerPaper?: number }): Promise<FulltextSearch>
  /** Bring a PDF file into the library: kept here, saved as an item, its reference list stored. */
  import(file: string, options?: { collectionId?: string; tags?: string[] }): Promise<{ created: boolean; item: LibraryItem; identifiedBy?: string; file: string; pages: number; references?: number }>
}

/** Run a stdio MCP server that forwards to the project's MCP endpoint. */
export function serveMcp(client: Miraleaf, projectId?: string | null, options?: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; referenceImportDir?: string }): Promise<void>
/** The command line: `main(process.argv.slice(2))`. */
export function main(argv: string[]): Promise<void>
export const COMMANDS: string[]
