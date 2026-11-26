import { z } from 'zod'
import { checkEdge, edgeInput, nodeInput, parse, requireValue, traceEvidence } from './model.mjs'
import { proseNumbers, references } from '../shared/latex.js'
import { basename, resolveImports, stem } from '../shared/scan.js'
import { droppedRun } from '../shared/runlog.js'
import { firstFrom, placesOf } from '../shared/texscan.js'
import { acting, agentLabel } from './agent/identity.mjs'

/**
 * The project ontology links what the paper says (claims) to the evidence
 * that backs it: artifacts (figures, tables, metric files) produced by runs,
 * which used specific code commits and dataset versions. It is stored as a
 * typed property graph and exported as PROV-O JSON-LD.
 */
export function createOntology(sql, docs, projects, bus) {
  function graph(projectId) {
    const data = sql.graph(projectId)
    for (const node of data.nodes) {
      if (node.kind === 'claim' && node.anchor) {
        // Only a file of this project is read: a claim names its file by id, and ids are not secrets.
        const file = sql.get('SELECT path FROM files WHERE id=? AND project_id=?', node.selection?.fileId, projectId)
        const resolved = file ? docs.resolve(node.selection.fileId, node.anchor) : null
        node.location = resolved ? { file: file.path, line: resolved.line, current: resolved.current } : { file: file?.path ?? null, line: null, current: null }
      }
    }
    return data
  }

  function addNode(projectId, user, input) {
    const node = parse(nodeInput, input)
    if (node.kind === 'claim') {
      const file = sql.get('SELECT id, type FROM files WHERE id=? AND project_id=?', node.selection.fileId, projectId)
      requireValue(file?.type === 'text', '声明必须锚定在项目文本文件中 / a claim must be anchored in a project text file')
      node.anchor = docs.anchor(file.id, node.selection.start, node.selection.end)
    }
    const stored = sql.putNode(projectId, node, user?.id)
    sql.event(projectId, user?.id, 'ontology.node', { kind: node.kind, title: node.title })
    bus.emit(projectId, { type: 'ontology' })
    return stored
  }

  function updateNode(projectId, user, nodeId, patch) {
    const row = sql.get('SELECT kind, title, data FROM nodes WHERE id=? AND project_id=?', nodeId, projectId)
    requireValue(row, '节点不存在 / node not found', 404)
    const stored = JSON.parse(row.data)
    // The anchor is the server's own, never the caller's; a claim given another selection is anchored again, in a text file of this project.
    const changes = { ...(patch && typeof patch === 'object' ? patch : {}) }
    delete changes.anchor
    // Whether a claim was checked or confirmed is set by verifyClaim alone.
    delete changes.verification
    const { anchor: kept, selection, verification, ...rest } = { ...stored, title: row.title, ...changes, kind: row.kind }
    let node
    if (row.kind === 'claim') {
      node = parse(nodeInput, { ...rest, selection })
      if (changes.selection === undefined) node.anchor = kept
      else {
        const file = sql.get('SELECT id, type FROM files WHERE id=? AND project_id=?', node.selection.fileId, projectId)
        requireValue(file?.type === 'text', '声明必须锚定在项目文本文件中 / a claim must be anchored in a project text file')
        node.anchor = docs.anchor(file.id, node.selection.start, node.selection.end)
      }
    } else node = parse(nodeInput, rest)
    const { kind, title, ...data } = node
    // A claim anchored elsewhere is a claim not yet checked there.
    if (verification && row.kind === 'claim' && changes.selection === undefined) data.verification = verification
    sql.run('UPDATE nodes SET title=?, data=? WHERE id=?', title, JSON.stringify(data), nodeId)
    bus.emit(projectId, { type: 'ontology' })
  }

  /**
   * Where a claim stands: `agent-checked` (an agent held its numbers and wording to the evidence: `outcome` consistent,
   * inconsistent or unbacked) or `confirmed` (a person did, for the text as it stands). Only a person confirms — the
   * route is a person's (lib/app.mjs), the agent's tool sets `agent-checked` alone. `unverified` takes a state back.
   */
  function verifyClaim(projectId, user, nodeId, { state, outcome = null, note = '' }) {
    const node = graph(projectId).nodes.find(candidate => candidate.id === nodeId)
    requireValue(node?.kind === 'claim', '声明不存在 / claim not found', 404)
    requireValue(['agent-checked', 'confirmed', 'unverified'].includes(state), 'state: agent-checked, confirmed or unverified')
    const { kind, title, location, id: nodeKey, created, ...stored } = node
    const previous = stored.verification ?? null
    const text = location?.current ?? stored.selection?.quote ?? ''
    // An agent's check does not undo a person's confirmation of the same text: it is kept beside it.
    const kept = state === 'agent-checked' && previous?.state === 'confirmed' && previous.text === text
    const entry = state === 'unverified' ? null : kept ? { ...previous, checked: { outcome: outcome ?? 'consistent', agent: agentLabel(acting()?.agent), note: String(note ?? '').slice(0, 1000), at: new Date().toISOString() } } : {
      state, by: user.name, at: new Date().toISOString(), note: String(note ?? '').slice(0, 1000), text,
      ...(state === 'agent-checked' ? { outcome: outcome ?? 'consistent', agent: agentLabel(acting()?.agent) } : {}),
      // A person's confirmation keeps the agent's check it followed.
      ...(state === 'confirmed' && previous?.state === 'agent-checked' ? { checked: { outcome: previous.outcome, agent: previous.agent, note: previous.note } } : {}),
    }
    const row = sql.get('SELECT data FROM nodes WHERE id=?', nodeId)
    const data = JSON.parse(row.data)
    if (entry) data.verification = entry
    else delete data.verification
    sql.run('UPDATE nodes SET data=? WHERE id=?', JSON.stringify(data), nodeId)
    sql.event(projectId, user.id, 'ontology.verify', { nodeId, state, outcome })
    bus.emit(projectId, { type: 'ontology' })
    return { id: nodeId, verification: entry }
  }

  function removeNode(projectId, user, nodeId) {
    const result = sql.run('DELETE FROM nodes WHERE id=? AND project_id=?', nodeId, projectId)
    requireValue(result.changes, '节点不存在 / node not found', 404)
    bus.emit(projectId, { type: 'ontology' })
  }

  function link(projectId, user, input) {
    const edge = parse(edgeInput, input)
    checkEdge(sql.graph(projectId), edge)
    sql.run('INSERT OR IGNORE INTO edges (project_id,kind,source,target) VALUES (?,?,?,?)', projectId, edge.kind, edge.from, edge.to)
    bus.emit(projectId, { type: 'ontology' })
    return edge
  }

  function unlink(projectId, user, input) {
    const edge = parse(edgeInput, input)
    sql.run('DELETE FROM edges WHERE project_id=? AND kind=? AND source=? AND target=?', projectId, edge.kind, edge.from, edge.to)
    bus.emit(projectId, { type: 'ontology' })
  }

  // Links a run or a scan sends are opened from the Ontology panel: web addresses only (no javascript:, data: …).
  const webUrl = z.url({ protocol: /^https?$/ })
  const runInput = z.object({
    runId: z.string().trim().min(1).max(180),
    title: z.string().trim().min(1).max(160).optional(),
    summary: z.string().max(1600).optional(),
    source: webUrl.optional(),
    status: z.string().max(40).optional(),
    config: z.record(z.string().max(80), z.unknown()).optional(),
    metrics: z.record(z.string().max(80), z.union([z.number(), z.string().max(80)])).optional(),
    commit: z.object({ commit: z.string(), repo: webUrl.optional(), path: z.string().max(240).optional(), title: z.string().max(160).optional() }).optional(),
    datasets: z.array(z.object({ title: z.string().min(1).max(160), version: z.string().min(1).max(180), source: webUrl.optional() })).max(20).optional(),
    artifacts: z.array(z.object({
      title: z.string().min(1).max(160), file: z.string().max(240).optional(), label: z.string().max(120).optional(),
      source: webUrl.optional(), metrics: z.record(z.string().max(80), z.union([z.number(), z.string().max(80)])).optional(),
      supports: z.array(z.uuid()).max(50).optional(),
    })).max(50).optional(),
  })

  /**
   * Idempotent ingest used by training scripts (`miraleaf log-run`, the
   * Python logger): upserts the run, its commit, datasets and artifacts and
   * links them. Re-sending the same runId updates metrics instead of duplicating.
   */
  function ingestRun(projectId, user, input) {
    return ingestRuns(projectId, user, [input])[0]
  }

  /** The most runs one call logs, and the most nodes (runs, commits, datasets, results) it may write: a longer log is sent in parts. */
  const MAX_RUNS = 2000
  const MAX_RUN_NODES = 12_000

  /**
   * The project's nodes as runs are matched against them: a run by its id, a commit by its hash, a dataset by title and
   * version, a result by its file or its title — each answering with the first such node, as going through the nodes in
   * order does. Read once for a call, however many runs it logs (it was read once per run: a log of 2,000 runs on a
   * graph of thousands of nodes held the server for minutes), and kept up as nodes are written.
   */
  function runIndex(projectId) {
    const [runs, commits, datasets, files, titles, claims] = [new Map(), new Map(), new Map(), new Map(), new Map(), new Set()]
    let count = 0
    const first = (map, key, node) => { if (!map.has(key)) map.set(key, node) }
    // Results change their title and file when logged again: per title and per file a heap by the nodes' order, an entry counting while its node still has that title or file.
    const push = (map, key, entry) => {
      let heap = map.get(key)
      if (!heap) map.set(key, heap = [])
      let at = heap.length
      heap.push(entry)
      for (let parent; at > 0 && heap[parent = (at - 1) >> 1].order > entry.order; at = parent) heap[at] = heap[parent]
      heap[at] = entry
    }
    const top = (map, key, field) => {
      const heap = map.get(key)
      while (heap?.length && heap[0][field] !== key) {
        const last = heap.pop()
        if (!heap.length) break
        let at = 0
        for (let child; (child = 2 * at + 1) < heap.length; at = child) {
          if (child + 1 < heap.length && heap[child + 1].order < heap[child].order) child += 1
          if (heap[child].order >= last.order) break
          heap[at] = heap[child]
        }
        heap[at] = last
      }
      return heap?.[0]
    }
    const add = node => {
      count += 1
      if (node.kind === 'run') first(runs, node.runId, node)
      else if (node.kind === 'commit' && typeof node.commit === 'string') first(commits, node.commit.toLowerCase(), node)
      else if (node.kind === 'dataset') first(datasets, JSON.stringify([node.title, node.version]), node)
      else if (node.kind === 'claim') claims.add(node.id)
      else if (node.kind === 'artifact') {
        const entry = { id: node.id, order: count, title: node.title, file: node.file }
        push(titles, entry.title, entry)
        if (entry.file !== undefined) push(files, entry.file, entry)
        return entry
      }
      return node
    }
    for (const node of sql.graph(projectId).nodes) add(node)
    return {
      add,
      run: runId => runs.get(runId),
      commit: hash => commits.get(hash.toLowerCase()),
      dataset: (title, version) => datasets.get(JSON.stringify([title, version])),
      artifact(file, title) {
        const [byFile, byTitle] = [file ? top(files, file, 'file') : undefined, top(titles, title, 'title')]
        return byFile && byTitle ? (byFile.order < byTitle.order ? byFile : byTitle) : byFile ?? byTitle
      },
      claim: claimId => claims.has(claimId),
      /** A result logged again under another title or file is found under them from the next run on. */
      rename(entry, title, file) {
        if (entry.title !== title) { entry.title = title; push(titles, title, entry) }
        if (entry.file !== file) { entry.file = file; if (file !== undefined) push(files, file, entry) }
      },
    }
  }

  /** One run written into the graph, matched against `index` (see ingestRun). */
  function writeRun(projectId, user, index, run) {
    const renamed = []
    const upsert = (match, node) => {
      if (match) {
        // A run sent again is held to the rules of a new node: the node as it will be stored is parsed whole.
        const prior = JSON.parse(sql.get('SELECT data FROM nodes WHERE id=?', match.id).data)
        const { kind, title, ...data } = parse(nodeInput, { ...prior, ...node })
        sql.run('UPDATE nodes SET title=?, data=? WHERE id=?', title, JSON.stringify(data), match.id)
        if (kind === 'artifact') renamed.push([match, title, data.file])
        return match.id
      }
      const parsed = parse(nodeInput, node)
      const stored = sql.putNode(projectId, parsed, user?.id)
      index.add({ ...stored })
      return stored.id
    }
    const edge = (kind, from, to) => sql.run('INSERT OR IGNORE INTO edges (project_id,kind,source,target) VALUES (?,?,?,?)', projectId, kind, from, to)

    const runNodeId = upsert(index.run(run.runId), {
      kind: 'run', title: run.title ?? run.runId, summary: run.summary ?? '', runId: run.runId, source: run.source,
      config: run.config ?? {}, metrics: run.metrics ?? {}, status: run.status,
    })
    const created = { run: runNodeId, artifacts: [], datasets: [] }
    if (run.commit) {
      const commitId = upsert(index.commit(run.commit.commit), {
        kind: 'commit', title: run.commit.title ?? run.commit.commit.slice(0, 10), commit: run.commit.commit, repo: run.commit.repo,
        path: run.commit.path, source: run.commit.repo ? `${run.commit.repo.replace(/\.git$/, '')}/commit/${run.commit.commit}` : undefined,
      })
      edge('uses_commit', runNodeId, commitId)
      created.commit = commitId
    }
    for (const dataset of run.datasets ?? []) {
      const datasetId = upsert(index.dataset(dataset.title, dataset.version), { kind: 'dataset', title: dataset.title, version: dataset.version, source: dataset.source })
      edge('uses_dataset', runNodeId, datasetId)
      created.datasets.push(datasetId)
    }
    for (const artifact of run.artifacts ?? []) {
      const artifactId = upsert(index.artifact(artifact.file, artifact.title), {
        kind: 'artifact', title: artifact.title, file: artifact.file, label: artifact.label, source: artifact.source, metrics: artifact.metrics ?? {},
      })
      edge('produces', runNodeId, artifactId)
      for (const claimId of artifact.supports ?? []) {
        if (index.claim(claimId)) edge('supports', artifactId, claimId)
      }
      created.artifacts.push(artifactId)
    }
    // Within a run a result is matched as it stood when the run began.
    for (const [entry, title, file] of renamed) index.rename(entry, title, file)
    sql.event(projectId, user?.id, 'ontology.ingest', { runId: run.runId })
    return created
  }

  /**
   * Many runs at once (a loop's log file), each as ingestRun takes it: checked before anything is written, then
   * written in one transaction with the graph read once — all of them or, when one is refused, none.
   */
  function ingestRuns(projectId, user, runs) {
    requireValue(Array.isArray(runs) && runs.length <= MAX_RUNS, `runs: a list of at most ${MAX_RUNS} runs`)
    const parsed = runs.map(run => parse(runInput, run))
    const nodes = parsed.reduce((sum, run) => sum + 1 + (run.commit ? 1 : 0) + (run.datasets?.length ?? 0) + (run.artifacts?.length ?? 0), 0)
    requireValue(nodes <= MAX_RUN_NODES, `runs: ${nodes} runs, commits, datasets and results in one call, more than ${MAX_RUN_NODES}: send them in parts`)
    if (!parsed.length) return []
    const made = sql.transaction(() => {
      const index = runIndex(projectId)
      return parsed.map(run => writeRun(projectId, user, index, run))
    })
    bus.emit(projectId, { type: 'ontology' })
    return made
  }


  const scanInput = z.object({
    version: z.number().int(),
    name: z.string().max(200).default(''),
    git: z.object({ commit: z.string().regex(/^[a-f\d]{40,64}$/i), branch: z.string().max(200).optional(), repo: webUrl.optional() }).nullable().optional(),
    code: z.array(z.object({
      path: z.string().min(1).max(400), language: z.string().max(40), role: z.string().max(40), lines: z.number().int().min(0), doc: z.string().max(240).default(''),
      defs: z.array(z.object({ kind: z.string().max(20), name: z.string().max(120), line: z.number().int().min(0) })).max(80).default([]),
      imports: z.array(z.string().max(200)).max(100).default([]),
      files: z.array(z.object({ path: z.string().max(200), mode: z.enum(['read', 'write']), line: z.number().int().optional() })).max(80).default([]),
      datasets: z.array(z.string().max(200)).max(30).default([]), args: z.array(z.string().max(80)).max(60).default([]),
    })).max(600).default([]),
    results: z.array(z.object({ path: z.string().min(1).max(400), metrics: z.record(z.string().max(80), z.number()) })).max(400).default([]),
    figures: z.array(z.object({ path: z.string().min(1).max(400), size: z.number().optional() })).max(600).default([]),
    configs: z.array(z.object({ path: z.string().max(400) })).max(200).default([]),
    skipped: z.record(z.string(), z.number()).optional(), truncated: z.boolean().optional(),
  })

  /** .tex files reachable from the main file through \input / \include. */
  function paperFiles(projectId) {
    const files = projects.listFiles(projectId).filter(file => file.type === 'text' && file.path.endsWith('.tex'))
    const byPath = new Map(files.map(file => [file.path, file]))
    const main = sql.get('SELECT main FROM projects WHERE id=?', projectId)?.main
    if (!byPath.has(main)) return files.map(file => ({ ...file, text: docs.text(file.id) }))
    const seen = new Map()
    const visit = path => {
      const file = byPath.get(path) ?? byPath.get(`${path}.tex`)
      if (!file || seen.has(file.path)) return
      const text = docs.text(file.id)
      seen.set(file.path, { ...file, text })
      const dir = file.path.split('/').slice(0, -1)
      for (const input of references(text.replace(/(^|[^\\])%.*$/gm, '$1')).inputs) { visit(input); if (dir.length) visit([...dir, input].join('/')) }
    }
    visit(main)
    return [...seen.values()]
  }

  /**
   * The figure environments of a text, each from its \begin{figure} (starred or not) to the first \end{figure} or
   * \end{figure*} after it — what \\begin\{figure\*?\}[\s\S]*?\\end\{figure\*?\} finds, with the endings listed once
   * (the expression read on to the end of the text from every figure that never ends).
   */
  function* figureBlocks(text) {
    const begin = /\\begin\{figure\*?\}/g
    let ends = null
    for (let match; (match = begin.exec(text));) {
      ends ??= ['\\end{figure}', '\\end{figure*}'].map(close => ({ close, places: placesOf(text, close) }))
      const [plain, starred] = ends.map(end => firstFrom(end.places, match.index + match[0].length))
      if (plain < 0 && starred < 0) return
      const first = starred < 0 || (plain >= 0 && plain < starred) ? 0 : 1
      const stop = [plain, starred][first] + ends[first].close.length
      yield text.slice(match.index, stop)
      begin.lastIndex = stop
    }
  }

  /** Prose with comments, floats and math environments blanked out (offsets preserved). */
  function proseOnly(text) {
    const blank = match => match.replace(/[^\n]/g, ' ')
    const bare = text.replace(/(^|[^\\])%.*$/gm, (match, lead) => lead + blank(match.slice(lead.length)))
    // \begin{figure} … \end{figure} and the like, each to the first \end of its name. The endings are listed once per name: as one
    // expression (…[\s\S]*?\\end\{\1\}) every environment that never ends was read for to the end of the text, and a megabyte of them took 17 s.
    const begin = /\\begin\{(table\*?|figure\*?|tabular\*?|algorithm\*?|algorithmic|tikzpicture|equation\*?|align\*?|verbatim|lstlisting|thebibliography)\}/g
    const ends = new Map()
    let out = ''
    let from = 0
    for (let match; (match = begin.exec(bare));) {
      const close = `\\end{${match[1]}}`
      if (!ends.has(close)) ends.set(close, placesOf(bare, close))
      const stop = firstFrom(ends.get(close), match.index + match[0].length)
      if (stop < 0) continue
      out += bare.slice(from, match.index) + blank(bare.slice(match.index, stop + close.length))
      from = begin.lastIndex = stop + close.length
    }
    return out + bare.slice(from)
  }

  function sentences(text) {
    const prose = proseOnly(text)
    const out = []
    const body = prose.indexOf('\\begin{document}')
    let start = body >= 0 ? body + 16 : 0
    const boundary = /[.!?](?=\s+[A-Z\\(]|\s*\n\s*\n|\s*$)|\n\s*\n/g
    let match
    while ((match = boundary.exec(prose))) {
      const end = match[0].trim() ? match.index + 1 : match.index
      const raw = prose.slice(start, end)
      // Headings, labels and list markers in front of a sentence are not part of the claim.
      const lead = raw.match(/^(?:\s+|\\(?:(?:sub)*section|paragraph|subparagraph|chapter|label|vspace|hspace)\*?(?:\[[^\]]*\])?\{[^}]*\}|\\(?:noindent|item|par|centering|medskip|smallskip|bigskip)\b)*/)[0].length
      if (raw.slice(lead).trim().length > 30) out.push({ start: start + lead, end: start + raw.trimEnd().length })
      start = match.index + match[0].length
    }
    return out
  }

  const plain = quote => quote.replace(/\\([%&_#$])/g, '$1').replace(/\\[a-zA-Z]+\*?(\[[^\]]*\])?/g, ' ').replace(/[{}$~]/g, ' ').replace(/\s+/g, ' ').trim()

  /**
   * Build the experiment-code-paper network from a local project scan
   * (see shared/scan.js). Idempotent: nodes are keyed by path, so re-scanning
   * updates in place and keeps links the user or the agent added by hand.
   */
  function ingestScan(projectId, user, input) {
    const scan = parse(scanInput, input)
    return sql.transaction(() => {
      const existing = sql.graph(projectId).nodes
      const seen = new Set()
      const counts = { code: 0, results: 0, figures: 0, datasets: 0, claims: 0, links: 0 }
      const upsert = (match, node) => {
        if (match) {
          const { kind, title, ...data } = parse(nodeInput, { ...node, origin: match.origin })
          const prior = JSON.parse(sql.get('SELECT data FROM nodes WHERE id=?', match.id).data)
          sql.run('UPDATE nodes SET title=?, data=? WHERE id=?', title, JSON.stringify({ ...prior, ...data }), match.id)
          Object.assign(match, data, { title })
          seen.add(match.id)
          return match.id
        }
        const stored = sql.putNode(projectId, parse(nodeInput, { ...node, origin: 'scan' }), user?.id)
        existing.push(stored)
        seen.add(stored.id)
        return stored.id
      }
      const edge = (kind, from, to) => { counts.links += sql.run('INSERT OR IGNORE INTO edges (project_id,kind,source,target) VALUES (?,?,?,?)', projectId, kind, from, to).changes }
      // Structural edges are recomputed from scratch on every scan.
      sql.run("DELETE FROM edges WHERE project_id=? AND kind IN ('generates','reads','imports','at_commit')", projectId)

      const commitId = scan.git ? upsert(existing.find(node => node.kind === 'commit' && node.commit?.toLowerCase() === scan.git.commit.toLowerCase()), {
        kind: 'commit', title: `${scan.git.branch ?? 'HEAD'} @ ${scan.git.commit.slice(0, 10)}`, commit: scan.git.commit, repo: scan.git.repo,
        source: scan.git.repo ? `${scan.git.repo}/commit/${scan.git.commit}` : undefined,
      }) : null

      const codeIds = new Map()
      for (const file of scan.code.slice(0, 400)) {
        codeIds.set(file.path, upsert(existing.find(node => node.kind === 'code' && node.path === file.path), {
          kind: 'code', title: file.path.split('/').slice(-2).join('/').slice(0, 160), summary: file.doc, path: file.path, language: file.language,
          role: file.role, lines: file.lines, defs: file.defs, args: file.args,
        }))
        counts.code += 1
        if (commitId && file.role !== 'library') edge('at_commit', codeIds.get(file.path), commitId)
      }
      for (const link of resolveImports(scan)) if (codeIds.has(link.from) && codeIds.has(link.to)) edge('imports', codeIds.get(link.from), codeIds.get(link.to))

      // Paper side: graphics and their labels, per figure environment.
      const paper = paperFiles(projectId)
      const graphics = new Map()
      for (const file of paper) {
        const text = file.text.replace(/(^|[^\\])%.*$/gm, '$1')
        for (const block of figureBlocks(text)) {
          const refs = references(block)
          for (const graphic of refs.graphics) graphics.set(stem(graphic), { file: graphic, label: refs.labels[0] })
        }
        for (const graphic of references(text).graphics) if (!graphics.has(stem(graphic))) graphics.set(stem(graphic), { file: graphic })
      }

      const writers = []
      for (const file of scan.code) for (const ref of file.files) if (ref.mode === 'write') {
        const pattern = new RegExp(`(^|/)${basename(ref.path).replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]*\}|\*/g, '[^/]*')}$`)
        writers.push({ code: file.path, pattern, wildcard: /[{*]/.test(ref.path) })
      }
      const writtenBy = path => writers.filter(writer => writer.pattern.test(path) && (!writer.wildcard || path.length > 4)).map(writer => writer.code)

      const artifactIds = new Map()
      for (const result of scan.results) {
        const metrics = Object.fromEntries(Object.entries(result.metrics).slice(0, 120))
        const id = upsert(existing.find(node => node.kind === 'artifact' && node.localPath === result.path), {
          kind: 'artifact', title: result.path.split('/').slice(-2).join('/').slice(0, 160), localPath: result.path, metrics,
        })
        artifactIds.set(result.path, id)
        counts.results += 1
        for (const code of new Set(writtenBy(result.path))) edge('generates', codeIds.get(code), id)
      }
      for (const figure of scan.figures) {
        const used = graphics.get(stem(figure.path))
        const scripts = [...new Set(writtenBy(figure.path))]
        if (!used && !scripts.length) continue
        const id = upsert(existing.find(node => node.kind === 'artifact' && (node.localPath === figure.path || (used && node.file && stem(node.file) === stem(figure.path)))), {
          kind: 'artifact', title: (used?.label ?? stem(figure.path)).slice(0, 160), localPath: figure.path, ...(used ? { file: used.file, label: used.label } : {}),
        })
        counts.figures += 1
        for (const code of scripts) edge('generates', codeIds.get(code), id)
      }

      const datasetIds = new Map()
      const dataset = (title, version) => {
        if (!datasetIds.has(title) && datasetIds.size < 80) datasetIds.set(title, upsert(existing.find(node => node.kind === 'dataset' && node.title === title), { kind: 'dataset', title: title.slice(0, 160), version }))
        return datasetIds.get(title)
      }
      for (const file of scan.code) {
        for (const name of file.datasets) { const id = dataset(name, 'hub'); if (id) edge('reads', codeIds.get(file.path), id) }
        for (const ref of file.files) {
          if (ref.mode !== 'read' || !/\.(parquet|arrow|feather|npy|npz|pkl|pickle|h5|hdf5|jsonl|csv|tsv|json)$/i.test(ref.path)) continue
          if (scan.results.some(result => result.path.endsWith(ref.path))) continue
          const id = dataset(ref.path, 'local')
          if (id) edge('reads', codeIds.get(file.path), id)
        }
      }
      counts.datasets = datasetIds.size

      // Claims: sentences whose numbers are found in a results file.
      const frequency = new Map()
      const keyOf = (value, decimals) => value.toFixed(decimals)
      const index = new Map()
      for (const result of scan.results) {
        const local = new Set()
        for (const [metric, value] of Object.entries(result.metrics)) {
          for (const candidate of [value, value * 100]) for (const decimals of [1, 2, 3, 4]) {
            const key = keyOf(candidate, decimals)
            const list = index.get(key) ?? []
            list.push({ path: result.path, metric })
            index.set(key, list)
            local.add(key)
          }
        }
        for (const key of local) frequency.set(key, (frequency.get(key) ?? 0) + 1)
      }
      const claims = existing.filter(node => node.kind === 'claim')
      const normal = text => String(text ?? '').replace(/\s+/g, ' ').trim()
      for (const file of paper) {
        if (counts.claims >= 80 || !index.size) break
        for (const span of sentences(file.text)) {
          const quote = file.text.slice(span.start, span.end)
          const perResult = new Map()
          let strong = false
          for (const item of proseNumbers(quote)) {
            const decimals = (item.raw.split('.')[1] ?? '').length
            if (!decimals || decimals > 4) continue
            const key = keyOf(item.value, decimals)
            if ((frequency.get(key) ?? 0) === 0 || frequency.get(key) > 3) continue
            if (decimals >= 2) strong = true
            for (const hit of index.get(key)) {
              const hits = perResult.get(hit.path) ?? new Map()
              if (!hits.has(item.raw)) hits.set(item.raw, hit.metric)
              perResult.set(hit.path, hits)
            }
          }
          const best = [...perResult].sort((a, b) => b[1].size - a[1].size).slice(0, 2)
          if (!best.length || !(strong || best[0][1].size >= 2)) continue
          let claim = claims.find(node => normal(node.selection?.quote) === normal(quote) || (node.selection?.fileId === file.id && normal(docs.resolve(file.id, node.anchor)?.current) === normal(quote)))
          if (!claim) {
            if (counts.claims >= 80) break
            const evidence = best.map(([path, hits]) => [...hits].map(([raw, metric]) => `${raw} = ${path}: ${metric}`).join('; ')).join(' | ')
            const node = parse(nodeInput, { kind: 'claim', origin: 'scan', title: plain(quote).slice(0, 80) || 'claim', summary: evidence.slice(0, 1500), selection: { fileId: file.id, start: span.start, end: span.end, quote } })
            node.anchor = docs.anchor(file.id, span.start, span.end)
            claim = sql.putNode(projectId, node, user?.id)
            claims.push(claim)
            counts.claims += 1
          }
          for (const [path] of best) edge('supports', artifactIds.get(path), claim.id)
        }
      }

      // Scan-created nodes that disappeared from the folder go away; hand-made ones stay.
      for (const node of existing) {
        if (node.origin === 'scan' && node.kind !== 'claim' && node.kind !== 'commit' && !seen.has(node.id)) sql.run('DELETE FROM nodes WHERE id=?', node.id)
      }
      sql.event(projectId, user?.id, 'ontology.scan', { name: scan.name, ...counts })
      bus.emit(projectId, { type: 'ontology' })
      return { ...counts, commit: scan.git?.commit ?? null, skipped: scan.skipped ?? {} }
    })
  }

  /** Everything the graph knows about a place in the paper: claims there, with evidence, scripts and code. */
  function context(projectId, { path, line, radius = 12 } = {}) {
    const data = graph(projectId)
    const claims = data.nodes.filter(node => node.kind === 'claim' && (!path || node.location?.file === path)
      && (!line || !node.location?.line || Math.abs(node.location.line - line) <= radius))
    const byId = new Map(data.nodes.map(node => [node.id, node]))
    const brief = node => node && ({
      id: node.id, kind: node.kind, title: node.title,
      ...(node.path ? { path: node.path, role: node.role, defs: (node.defs ?? []).slice(0, 25).map(def => def.name) } : {}),
      ...(node.localPath ? { localPath: node.localPath } : {}), ...(node.file ? { file: node.file } : {}), ...(node.label ? { label: node.label } : {}),
      ...(node.metrics && Object.keys(node.metrics).length ? { metrics: Object.fromEntries(Object.entries(node.metrics).slice(0, 40)) } : {}),
      ...(node.commit ? { commit: node.commit.slice(0, 12), repo: node.repo } : {}), ...(node.runId ? { runId: node.runId, config: node.config } : {}),
    })
    return traceEvidence(data, claims.map(node => node.id)).map(({ claim, evidence, code }) => ({
      claim: { id: claim.id, title: claim.title, file: claim.location?.file, line: claim.location?.line, text: claim.location?.current ?? claim.selection?.quote, matched: claim.summary || undefined },
      evidence: evidence.map(item => ({
        artifact: brief(item.artifact), scripts: item.scripts.map(brief),
        runs: item.runs.map(run => ({ run: brief(run.run), inputs: run.inputs.map(brief) })),
      })),
      code: code.map(brief),
      imports: [...new Set(evidence.flatMap(item => item.scripts).flatMap(script => data.edges.filter(edge => edge.kind === 'imports' && edge.from === script?.id).map(edge => byId.get(edge.to)?.path)))].filter(Boolean),
    }))
  }

  function search(projectId, query) {
    const needle = String(query).toLowerCase()
    return sql.graph(projectId).nodes.filter(node => [node.title, node.path, node.localPath, node.file, node.label, node.summary, ...(node.defs ?? []).map(def => def.name), ...Object.keys(node.metrics ?? {})]
      .some(value => String(value ?? '').toLowerCase().includes(needle))).slice(0, 40)
      .map(({ anchor, selection, ...node }) => ({ ...node, defs: node.defs?.map(def => `${def.name}:${def.line}`), ...(selection ? { quote: selection.quote?.slice(0, 300) } : {}) }))
  }

  /** Reproducibility and consistency checks over the graph and the paper text. */
  function lint(projectId) {
    const data = graph(projectId)
    const issues = []
    const byId = new Map(data.nodes.map(node => [node.id, node]))
    const into = (id, kind) => data.edges.filter(edge => edge.to === id && edge.kind === kind)
    const out = (id, kind) => data.edges.filter(edge => edge.from === id && edge.kind === kind)
    for (const node of data.nodes) {
      if (node.kind === 'claim') {
        if (!node.location?.current) issues.push({ level: 'error', node: node.id, rule: 'claim-deleted', message: `声明「${node.title}」锚定的文字已被删除 / anchored text was deleted` })
        else if (node.selection?.quote && node.location.current.replace(/\s+/g, ' ') !== node.selection.quote.replace(/\s+/g, ' ')) {
          issues.push({ level: 'info', node: node.id, rule: 'claim-drift', message: `声明「${node.title}」的原文在建立关联后被修改过 / the claim text changed after it was linked` })
        }
        const support = into(node.id, 'supports')
        if (!support.length) issues.push({ level: 'warning', node: node.id, rule: 'claim-unsupported', message: `声明「${node.title}」没有任何实验证据 / no evidence supports this claim` })
        const checked = node.verification
        const same = text => String(text ?? '').replace(/\s+/g, ' ').trim()
        if (checked?.state === 'confirmed' && node.location?.current && same(checked.text) !== same(node.location.current)) issues.push({ level: 'warning', node: node.id, rule: 'claim-confirmed-changed', message: `声明「${node.title}」在确认之后被改过，需要重新确认 / the claim changed after it was confirmed` })
        // An agent's check that found otherwise: on its own, or made after a person confirmed the same text (only such a check has a time of its own).
        const failed = checked?.state === 'agent-checked' ? checked : checked?.state === 'confirmed' && checked.checked?.at ? checked.checked : null
        if (failed?.outcome && failed.outcome !== 'consistent') issues.push({ level: 'warning', node: node.id, rule: 'claim-check-failed', message: `声明「${node.title}」核查未通过（${failed.outcome}）：${failed.note || ''} / the check found it ${failed.outcome}` })
        // Every number the claim states should appear among its evidence's metrics.
        const numbers = proseNumbers(node.location?.current ?? node.selection?.quote ?? '').filter(item => !Number.isInteger(item.value) || item.percent || item.value > 20)
        const metricValues = []
        for (const edge of support) {
          const artifact = byId.get(edge.from)
          metricValues.push(...Object.values(artifact?.metrics ?? {}))
          for (const producer of into(edge.from, 'produces')) metricValues.push(...Object.values(byId.get(producer.from)?.metrics ?? {}))
        }
        const numeric = metricValues.map(Number).filter(Number.isFinite)
        if (support.length && numeric.length) {
          for (const item of numbers) {
            const decimals = (item.raw.split('.')[1] ?? '').length
            const scaled = numeric.slice(0, 80).flatMap(value => [value, value * 100])
            // A stated gain or gap is backed when it is the difference of two linked metrics.
            const matches = scaled.some(candidate => candidate.toFixed(decimals) === item.value.toFixed(decimals))
              || scaled.some((a, i) => scaled.some((b, j) => i !== j && Math.abs(a - b).toFixed(decimals) === item.value.toFixed(decimals)))
            if (!matches) issues.push({ level: 'warning', node: node.id, rule: 'number-mismatch', message: `声明「${node.title}」中的数值 ${item.raw}${item.percent ? '%' : ''} 在关联实验指标中找不到 / ${item.raw} is not among the linked metrics` })
          }
        }
      }
      if (node.kind === 'artifact' && !into(node.id, 'produces').length && !into(node.id, 'generates').length) issues.push({ level: 'info', node: node.id, rule: 'artifact-no-run', message: `结果「${node.title}」没有记录产生它的实验运行 / no run produced this artifact` })
      if (node.kind === 'run' && !droppedRun(node.status) && !out(node.id, 'uses_commit').length) issues.push({ level: 'warning', node: node.id, rule: 'run-no-commit', message: `运行「${node.title}」没有关联代码提交，无法复现 / run has no code commit` })
    }
    // Figures used in the paper but never registered as artifacts.
    const registered = new Set(data.nodes.filter(node => node.kind === 'artifact' && node.file).map(node => node.file.replace(/\.[a-z]+$/i, '')))
    const labels = new Map(data.nodes.filter(node => node.kind === 'artifact' && node.label).map(node => [node.label, node]))
    for (const file of projects.listFiles(projectId).filter(file => file.type === 'text' && file.path.endsWith('.tex'))) {
      const text = docs.text(file.id)
      for (const graphic of references(text).graphics) {
        if (!registered.has(graphic.replace(/\.[a-z]+$/i, ''))) issues.push({ level: 'info', rule: 'figure-unregistered', file: file.path, message: `图 ${graphic} 尚未登记为实验结果 / figure is not registered as an artifact` })
      }
    }
    // Suggest supports-links when a claim's text \ref's a labelled artifact.
    const suggestions = []
    for (const claim of data.nodes.filter(node => node.kind === 'claim')) {
      for (const match of String(claim.location?.current ?? claim.selection?.quote ?? '').matchAll(/\\(?:ref|cref|Cref|autoref)\{([^}]+)\}/g)) {
        const artifact = labels.get(match[1])
        if (artifact && !data.edges.some(edge => edge.kind === 'supports' && edge.from === artifact.id && edge.to === claim.id)) {
          suggestions.push({ kind: 'supports', from: artifact.id, to: claim.id, message: `「${claim.title}」引用了 ${match[1]}，可关联到结果「${artifact.title}」 / “${claim.title}” cites ${match[1]}: link it to “${artifact.title}”` })
        }
      }
    }
    const claims = data.nodes.filter(node => node.kind === 'claim')
    return {
      issues, suggestions,
      stats: {
        ...Object.fromEntries(['claim', 'artifact', 'run', 'code', 'commit', 'dataset'].map(kind => [kind, data.nodes.filter(node => node.kind === kind).length])),
        claimsConfirmed: claims.filter(node => node.verification?.state === 'confirmed').length, claimsAgentChecked: claims.filter(node => node.verification?.state === 'agent-checked').length,
        runsDropped: data.nodes.filter(node => node.kind === 'run' && droppedRun(node.status)).length,
      },
    }
  }

  /** PROV-O JSON-LD export of the whole project graph. */
  function jsonld(projectId, baseUrl) {
    const data = graph(projectId)
    const project = sql.get('SELECT name FROM projects WHERE id=?', projectId)
    const iri = nodeId => `${baseUrl}/project/${projectId}#node-${nodeId}`
    const types = { claim: ['prov:Entity', 'sl:Claim'], artifact: ['prov:Entity', 'sl:Artifact'], run: ['prov:Activity', 'sl:Run'], commit: ['prov:Entity', 'sl:CodeCommit'], code: ['prov:Entity', 'prov:Plan', 'sl:Code'], dataset: ['prov:Entity', 'sl:Dataset'] }
    const nodes = data.nodes.map(node => {
      const out = { '@id': iri(node.id), '@type': types[node.kind], 'dcterms:title': node.title, 'dcterms:created': node.created }
      if (node.summary) out['dcterms:description'] = node.summary
      if (node.source) out['prov:atLocation'] = { '@id': node.source }
      if (node.kind === 'claim') Object.assign(out, { 'sl:quote': node.location?.current ?? node.selection?.quote, 'sl:file': node.location?.file, 'sl:line': node.location?.line })
      if (node.kind === 'artifact') Object.assign(out, { 'sl:file': node.file, 'sl:label': node.label, 'sl:metrics': node.metrics })
      if (node.kind === 'run') Object.assign(out, { 'sl:runId': node.runId, 'sl:config': node.config, 'sl:metrics': node.metrics, 'sl:status': node.status })
      if (node.kind === 'commit') Object.assign(out, { 'sl:commit': node.commit, 'sl:repository': node.repo, 'sl:path': node.path })
      if (node.kind === 'dataset') Object.assign(out, { 'sl:version': node.version })
      if (node.kind === 'code') Object.assign(out, { 'sl:path': node.path, 'sl:language': node.language, 'sl:role': node.role })
      return Object.fromEntries(Object.entries(out).filter(([, value]) => value !== undefined && value !== null))
    })
    const byIri = new Map(nodes.map(node => [node['@id'], node]))
    const push = (subject, predicate, object) => {
      const node = byIri.get(iri(subject))
      node[predicate] = [...(node[predicate] ?? []), { '@id': iri(object) }]
    }
    for (const edge of data.edges) {
      if (edge.kind === 'supports') push(edge.to, 'sl:supportedBy', edge.from)
      if (edge.kind === 'produces') push(edge.to, 'prov:wasGeneratedBy', edge.from)
      if (edge.kind === 'uses_commit' || edge.kind === 'uses_dataset') push(edge.from, 'prov:used', edge.to)
      if (edge.kind === 'implements' || edge.kind === 'realizes') push(edge.to, 'sl:implementedBy', edge.from)
      if (edge.kind === 'generates') push(edge.to, 'prov:wasAttributedTo', edge.from)
      if (edge.kind === 'reads' || edge.kind === 'imports' || edge.kind === 'at_commit') push(edge.from, 'prov:used', edge.to)
    }
    return {
      '@context': {
        prov: 'http://www.w3.org/ns/prov#', dcterms: 'http://purl.org/dc/terms/',
        sl: 'https://lunemira.com/ns/miraleaf#', 'sl:metrics': { '@type': '@json' }, 'sl:config': { '@type': '@json' },
      },
      '@id': `${baseUrl}/project/${projectId}`,
      'dcterms:title': project?.name,
      '@graph': nodes,
    }
  }

  function trace(projectId, claimIds) {
    const data = graph(projectId)
    return traceEvidence(data, claimIds ?? data.nodes.filter(node => node.kind === 'claim').map(node => node.id))
  }

  return { graph, addNode, updateNode, removeNode, link, unlink, ingestRun, ingestRuns, ingestScan, context, search, lint, jsonld, trace, verifyClaim }
}

