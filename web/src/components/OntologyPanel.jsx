import { useMemo, useState } from 'react'
import { AlertTriangle, BadgeCheck, Database, Download, FileBarChart2, FileCode2, FolderSearch, GitCommitHorizontal, Info, Link2, Play, Plus, Quote, Sparkles, Trash2, Unlink } from 'lucide-react'
import { del, post } from '../api.js'
import { localize, useI18n } from '../i18n.js'
import { LocalScan } from './LocalScan.jsx'
import { droppedRun } from '@shared/runlog.js'

const kindIcon = { claim: Quote, artifact: FileBarChart2, run: Play, code: FileCode2, commit: GitCommitHorizontal, dataset: Database }
const kindOrder = ['claim', 'artifact', 'run', 'code', 'commit', 'dataset']
const kindLabel = { claim: 'claims', artifact: 'artifacts', run: 'runs', code: 'codeFiles', commit: 'commits', dataset: 'datasets' }
const linkTargets = { code: [['generates', 'artifact'], ['realizes', 'claim'], ['reads', 'dataset']], artifact: [['supports', 'claim']], run: [['produces', 'artifact'], ['uses_commit', 'commit'], ['uses_dataset', 'dataset']], commit: [['implements', 'claim']] }

// A node's link was sent by a script or a collaborator: only a web address is opened (never javascript: or data:).
const openSource = source => { if (/^https?:\/\//i.test(String(source ?? ''))) window.open(source, '_blank', 'noopener') }

function NodeChip({ node, onClick }) {
  const Icon = kindIcon[node.kind]
  return <button className={`node-chip kind-${node.kind}`} onClick={onClick} title={node.summary || node.title}><Icon size={12} />{node.title}</button>
}

function Metrics({ metrics }) {
  const entries = Object.entries(metrics ?? {})
  if (!entries.length) return null
  return <span className="metrics small">{entries.slice(0, 4).map(([key, value]) => <span key={key}>{key}={typeof value === 'number' ? +value.toFixed(4) : value}</span>)}</span>
}

/** Layered graph: claims ← artifacts ← runs → code & data. */
function GraphView({ graph, onSelect, selected }) {
  const { t } = useI18n()
  const columns = [['claim'], ['artifact'], ['run', 'code'], ['commit', 'dataset']]
  // Library modules that nothing in the paper depends on directly would drown the picture.
  const wired = new Set(graph.edges.filter(edge => ['generates', 'realizes', 'reads'].includes(edge.kind)).map(edge => edge.from))
  const width = 480
  const colWidth = width / columns.length
  const rowHeight = 38
  const positions = new Map()
  let height = 80
  columns.forEach((kinds, column) => {
    const nodes = graph.nodes.filter(node => kinds.includes(node.kind) && (node.kind !== 'code' || wired.has(node.id)))
    nodes.forEach((node, row) => positions.set(node.id, { x: column * colWidth + 4, y: 32 + row * rowHeight, node }))
    height = Math.max(height, 60 + nodes.length * rowHeight)
  })
  return (
    <svg className="ontology-graph" viewBox={`0 0 ${width} ${height}`} width="100%">
      {[t('claims'), t('uxResults'), t('uxRuns'), t('uxData')].map((label, column) => (
        <text key={label} x={column * colWidth + 4} y={18} className="graph-col">{label}</text>
      ))}
      {graph.edges.map((edge, index) => {
        const from = positions.get(edge.from)
        const to = positions.get(edge.to)
        if (!from || !to) return null
        const [a, b] = from.x < to.x ? [from, to] : [to, from]
        const x1 = a.x + colWidth - 20
        const y1 = a.y + 13
        const x2 = b.x
        const y2 = b.y + 13
        const active = selected && (edge.from === selected || edge.to === selected)
        return <path key={index} d={`M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`} className={`graph-edge edge-${edge.kind} ${active ? 'active' : ''}`} />
      })}
      {[...positions.values()].map(({ x, y, node }) => (
        <g key={node.id} transform={`translate(${x},${y})`} className={`graph-node kind-${node.kind} ${selected === node.id ? 'selected' : ''}`} onClick={() => onSelect(node.id)}>
          <title>{node.title}</title>
          <rect width={colWidth - 20} height={26} rx={7} />
          <text x={7} y={17}>{node.title.length > 15 ? `${node.title.slice(0, 14)}…` : node.title}</text>
        </g>
      ))}
    </svg>
  )
}

export function OntologyPanel({ projectId, data, selection, currentFile, canEdit, onJump, onAskAgent, wide }) {
  const { t, lang } = useI18n()
  const [view, setView] = useState('list')
  const [selected, setSelected] = useState(null)
  const [creating, setCreating] = useState(false)
  const [claimTitle, setClaimTitle] = useState('')
  const [nodeForm, setNodeForm] = useState(null)
  const [linking, setLinking] = useState(null)
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const [allCode, setAllCode] = useState(false)
  // Runs an experiment loop threw away (discard, crash) stay in the graph, out of sight unless asked for.
  const [showDropped, setShowDropped] = useState(false)
  const byId = useMemo(() => new Map((data?.nodes ?? []).map(node => [node.id, node])), [data])
  if (!data) return <div className="panel"><p className="pad muted">…</p></div>
  const { lint } = data

  const act = async action => { setError(''); try { await action() } catch (problem) { setError(problem.message) } }

  async function create(body, done) {
    if (creating) return
    setCreating(true)
    try {
      await act(async () => {
        await post(`/api/projects/${projectId}/ontology/nodes`, body)
        done()
      })
    } finally { setCreating(false) }
  }

  function addClaim(event) {
    event.preventDefault()
    create({ kind: 'claim', title: claimTitle.trim() || selection.text.slice(0, 60), selection: { fileId: currentFile.id, start: selection.start, end: selection.end, quote: selection.text } }, () => setClaimTitle(''))
  }

  async function addNode(event) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    const metrics = Object.fromEntries(String(form.metrics ?? '').split(/[,\n]/).map(pair => pair.split('=').map(part => part.trim())).filter(([key, value]) => key && value !== undefined).map(([key, value]) => [key, Number.isFinite(Number(value)) ? Number(value) : value]))
    const body = { kind: nodeForm, title: form.title, summary: form.summary ?? '' }
    if (nodeForm === 'artifact') Object.assign(body, { file: form.file || undefined, label: form.label || undefined, source: form.source || undefined, metrics })
    if (nodeForm === 'run') Object.assign(body, { runId: form.runId || form.title, source: form.source || undefined, metrics })
    if (nodeForm === 'commit') Object.assign(body, { commit: form.commit, repo: form.repo || undefined, path: form.path || undefined })
    if (nodeForm === 'dataset') Object.assign(body, { version: form.version, source: form.source || undefined })
    await create(body, () => setNodeForm(null))
  }

  const issueIcon = level => level === 'error' || level === 'warning' ? <AlertTriangle size={12} className={level} /> : <Info size={12} />
  const claims = data.nodes.filter(node => node.kind === 'claim')
  const others = kindOrder.slice(1).map(kind => [kind, data.nodes.filter(node => node.kind === kind)])

  return (
    <div className={`panel ontology-panel ${wide ? 'wide' : ''}`}>
      <div className="panel-head">
        <span className="strong">{t('ontology')}</span>
        <span className="muted small">{kindOrder.filter(kind => lint.stats[kind]).map(kind => `${lint.stats[kind]} ${t(kindLabel[kind])}`).join(' · ')}</span>
        <span className="grow" />
        <div className="segmented small">
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>{t('list')}</button>
          <button className={view === 'graph' ? 'on' : ''} onClick={() => setView('graph')}>{t('graph')}</button>
        </div>
        <a className="button ghost tiny" href={`/api/projects/${projectId}/ontology.jsonld`} download title={t('exportJsonld')}><Download size={13} /></a>
      </div>
      {error && <div className="error-box small" role="alert">{error}</div>}
      <div className="panel-scroll">
        {canEdit && (
          <div className="claim-compose">
            {selection ? (
              <>
                <blockquote className="small">{selection.text.slice(0, 200)}</blockquote>
                <form className="row gap-s wrap" onSubmit={addClaim}>
                  <input className="small grow" disabled={creating} aria-label={t('claimTitle')} placeholder={t('claimTitle')} value={claimTitle} onChange={event => setClaimTitle(event.target.value)} />
                  <button className="small primary" disabled={creating}><Quote size={12} />{t('addClaim')}</button>
                </form>
              </>
            ) : <p className="muted small">{t('uxSelectClaim')}</p>}
            <div className="row gap-s wrap">
              <button className="small" onClick={() => setScanning(true)}><FolderSearch size={12} />{t('scanLocal')}</button>
            </div>
            <div className="row gap-s wrap">
              {kindOrder.slice(1).filter(kind => kind !== 'code').map(kind => <button key={kind} className="tiny ghost" disabled={creating} onClick={() => setNodeForm(kind)}><Plus size={11} />{t(kindLabel[kind])}</button>)}
              <span className="grow" />
              <button className="tiny ghost" onClick={() => onAskAgent('请通读论文，找出带有具体数值或结论的主要声明，用 ontology_add_claim 登记，并把已有的实验结果关联上；最后列出仍缺证据的声明。')}><Sparkles size={11} />{t('quickClaims')}</button>
            </div>
            {nodeForm && (
              <form className="node-form" onSubmit={addNode}>
                <input autoFocus name="title" required placeholder={`${t(kindLabel[nodeForm])} · ${t('titleLabel')}`} />
                {nodeForm === 'artifact' && <><input name="file" placeholder="figures/result.pdf" /><input name="label" placeholder="\label key, e.g. tab:main" /><input name="metrics" placeholder="acc=68.4, f1=0.71" /></>}
                {nodeForm === 'run' && <><input name="runId" placeholder="run id (wandb / mlflow / slurm)" /><input name="source" placeholder="https://wandb.ai/…" /><input name="metrics" placeholder="acc=0.684" /></>}
                {nodeForm === 'commit' && <><input name="commit" required placeholder="commit sha" /><input name="repo" placeholder="https://github.com/org/repo" /><input name="path" placeholder="src/train.py" /></>}
                {nodeForm === 'dataset' && <><input name="version" required placeholder="version" /><input name="source" placeholder="https://…" /></>}
                <div className="row gap-s"><button className="small primary" disabled={creating}>{t('create')}</button><button type="button" className="small ghost" disabled={creating} onClick={() => setNodeForm(null)}>{t('cancel')}</button></div>
              </form>
            )}
          </div>
        )}

        {(lint.issues.length > 0 || lint.suggestions.length > 0) && (
          <details className="lint" open>
            <summary className="small strong">{t('lint')} ({lint.issues.length})</summary>
            {lint.suggestions.map((suggestion, index) => (
              <div key={`s${index}`} className="lint-item small suggestion">
                <Link2 size={12} /> {localize(suggestion.message, lang)}
                {canEdit && <button className="tiny" onClick={() => act(() => post(`/api/projects/${projectId}/ontology/edges`, { kind: suggestion.kind, from: suggestion.from, to: suggestion.to }))}>{t('link')}</button>}
              </div>
            ))}
            {lint.issues.slice(0, 40).map((issue, index) => (
              <div key={index} className={`lint-item small ${issue.level}`} onClick={() => issue.node && setSelected(issue.node)}>{issueIcon(issue.level)} {localize(issue.message, lang)}</div>
            ))}
          </details>
        )}

        {view === 'graph' && <GraphView graph={data} selected={selected} onSelect={setSelected} />}

        {view === 'list' && (
          <>
            <h4 className="section-label">{t('claims')}</h4>
            {claims.length === 0 && <p className="muted small">—</p>}
            {data.trace.map(({ claim, evidence, code }) => (
              <div key={claim.id} className={`claim-card ${selected === claim.id ? 'selected' : ''}`}>
                <div className="row gap-s">
                  <Quote size={13} className="leaf" />
                  <button className="link strong" onClick={() => onJump(claim.location?.file, claim.location?.line)}>{claim.title}</button>
                  {!evidence.length && <span className="role-pill warn">{t('unsupported')}</span>}
                  {claim.verification?.state === 'confirmed' && <span className="claim-state confirmed" title={`${claim.verification.by} · ${claim.verification.at?.slice(0, 10)}${claim.verification.checked ? ` · ${claim.verification.checked.agent}: ${claim.verification.checked.note}` : ''}`}><BadgeCheck size={10} /> {t('claimConfirmed')}</span>}
                  {/* An agent that checked the text after it was confirmed and found otherwise: said beside the confirmation. */}
                  {claim.verification?.state === 'confirmed' && claim.verification.checked?.at && claim.verification.checked.outcome !== 'consistent' && <span className="claim-state warn" title={`${claim.verification.checked.agent ?? ''}: ${claim.verification.checked.note}`}>{t('claimChecked')} · {t(`claimOutcome_${claim.verification.checked.outcome}`)}</span>}
                  {claim.verification?.state === 'agent-checked' && <span className={`claim-state ${claim.verification.outcome === 'consistent' ? '' : 'warn'}`} title={`${claim.verification.agent ?? ''}: ${claim.verification.note}`}>{t('claimChecked')} · {t(`claimOutcome_${claim.verification.outcome}`)}</span>}
                  <span className="grow" />
                  {canEdit && claim.verification?.state !== 'confirmed' && <button className="tiny" data-confirm={claim.id} title={t('claimConfirm')} onClick={() => act(() => post(`/api/projects/${projectId}/ontology/nodes/${claim.id}/confirm`, { confirmed: true }))}><BadgeCheck size={11} />{t('claimConfirm')}</button>}
                  {canEdit && claim.verification?.state === 'confirmed' && <button className="tiny ghost" title={t('claimUnconfirm')} onClick={() => act(() => post(`/api/projects/${projectId}/ontology/nodes/${claim.id}/confirm`, { confirmed: false }))}>{t('claimUnconfirm')}</button>}
                  {canEdit && <button className="tiny ghost" title={t('quickEvidence')} onClick={() => onAskAgent(`请核对声明「${claim.title}」（id ${claim.id}）的证据：它引用的数值是否与关联实验一致？还缺哪些运行或代码链接？`)}><Sparkles size={11} /></button>}
                  {canEdit && <button className="tiny ghost danger" onClick={() => act(() => del(`/api/projects/${projectId}/ontology/nodes/${claim.id}`))}><Trash2 size={11} /></button>}
                </div>
                <blockquote className={`small ${claim.location?.current ? '' : 'stale'}`}>{(claim.location?.current ?? claim.selection?.quote ?? '').slice(0, 220)}</blockquote>
                <div className="evidence">
                  {evidence.map(({ artifact, runs, scripts = [] }) => (
                    <div key={artifact.id} className="evidence-row">
                      <NodeChip node={artifact} onClick={() => setSelected(artifact.id)} /><Metrics metrics={artifact.metrics} />
                      {scripts.map(script => script && <div key={script.id} className="evidence-run">← <NodeChip node={script} onClick={() => setSelected(script.id)} /><span className="muted small">{script.role}</span></div>)}
                      {canEdit && <button className="tiny ghost" title={t('unlink')} onClick={() => act(() => del(`/api/projects/${projectId}/ontology/edges`, { kind: 'supports', from: artifact.id, to: claim.id }))}><Unlink size={11} /></button>}
                      {runs.map(({ run, inputs }) => (
                        <div key={run.id} className="evidence-run">
                          ← <NodeChip node={run} onClick={() => setSelected(run.id)} /><Metrics metrics={run.metrics} />
                          {inputs.map(input => input && <span key={input.id}>· <NodeChip node={input} onClick={() => openSource(input.source)} /></span>)}
                        </div>
                      ))}
                    </div>
                  ))}
                  {code.map(commit => <div key={commit.id} className="evidence-row">⟵ <NodeChip node={commit} onClick={() => openSource(commit.source)} /></div>)}
                  {canEdit && (linking === claim.id ? (
                    <select autoFocus className="small" onChange={async event => {
                      const [kind, from] = event.target.value.split(':')
                      if (from) await act(async () => {
                        await post(`/api/projects/${projectId}/ontology/edges`, { kind, from, to: claim.id })
                        setLinking(null)
                      })
                    }} onBlur={() => setLinking(null)}>
                      <option value="">— {t('link')} —</option>
                      {data.nodes.filter(node => node.kind === 'artifact').map(node => <option key={node.id} value={`supports:${node.id}`}>{node.title}</option>)}
                      {data.nodes.filter(node => node.kind === 'commit').map(node => <option key={node.id} value={`implements:${node.id}`}>⌥ {node.title}</option>)}
                    </select>
                  ) : <button className="tiny ghost" onClick={() => setLinking(claim.id)}><Link2 size={11} />{t('link')}</button>)}
                </div>
              </div>
            ))}
            {others.map(([kind, all]) => all.length > 0 && (() => {
              const dropped = kind === 'run' ? all.filter(node => droppedRun(node.status)).length : 0
              const nodes = kind === 'run' && !showDropped ? all.filter(node => !droppedRun(node.status)) : all
              return (
              <div key={kind}>
                <h4 className="section-label">{t(kindLabel[kind])} ({nodes.length}){dropped > 0 && <button className="link small" onClick={() => setShowDropped(value => !value)} title={t('claimHideDropped')}> {showDropped ? '−' : '+'}{dropped} {t('claimDropped')}</button>}</h4>
                {(kind === 'code' && !allCode ? nodes.filter(node => node.role !== 'library').slice(0, 30) : nodes).map(node => (
                  <div key={node.id} className={`node-row ${selected === node.id ? 'selected' : ''}`}>
                    <NodeChip node={node} onClick={() => setSelected(node.id)} />
                    <span className="muted small">{node.runId ?? node.commit?.slice(0, 10) ?? node.version ?? (node.kind === 'code' ? `${node.role} · ${node.defs?.length ?? 0} defs` : null) ?? node.file ?? node.localPath ?? node.label ?? ''}</span>
                    <Metrics metrics={node.metrics} />
                    <span className="grow" />
                    {canEdit && linkTargets[kind] && (
                      <select className="tiny" value="" onChange={event => {
                        const [edgeKind, to] = event.target.value.split(':')
                        if (to) act(() => post(`/api/projects/${projectId}/ontology/edges`, { kind: edgeKind, from: node.id, to }))
                      }}>
                        <option value="">{t('link')} →</option>
                        {linkTargets[kind].flatMap(([edgeKind, targetKind]) => data.nodes.filter(target => target.kind === targetKind).map(target => (
                          <option key={`${edgeKind}:${target.id}`} value={`${edgeKind}:${target.id}`}>{edgeKind} → {target.title}</option>
                        )))}
                      </select>
                    )}
                    {canEdit && <button className="tiny ghost danger" onClick={() => act(() => del(`/api/projects/${projectId}/ontology/nodes/${node.id}`))}><Trash2 size={11} /></button>}
                  </div>
                ))}
                {kind === 'code' && !allCode && nodes.length > nodes.filter(node => node.role !== 'library').slice(0, 30).length && <button className="link small" onClick={() => setAllCode(true)}>{t('showAll')} ({nodes.length})</button>}
              </div>
              )
            })())}
            {selected && byId.get(selected) && <pre className="node-detail small">{JSON.stringify(byId.get(selected), (key, value) => ['anchor', 'selection'].includes(key) ? undefined : value, 2)}</pre>}
          </>
        )}
        <details className="howto small">
          <summary>{t('logFromCode')}</summary>
          <pre>{`export MIRALEAF_URL=${location.origin}
export MIRALEAF_PROJECT=${projectId}
export MIRALEAF_TOKEN=ml_…   # Account → Access tokens (scope: ontology)

# Python (${location.origin}/sdk/miraleaf_logger.py, stdlib only)
from miraleaf_logger import log_run
log_run("run-42", metrics={"acc": 0.684}, config={"lr": 3e-4},
        datasets=[("miniImageNet", "v2")],
        artifacts=[{"title": "Main table", "label": "tab:main"}])

# or the CLI, from your training repo (records git HEAD):
node Miraleaf/bin/miraleaf.mjs log-run --run-id run-42 --metric acc=0.684

# a loop's whole log (results.tsv, CSV, JSON Lines), one run per row:
node Miraleaf/bin/miraleaf.mjs log-run --from results.tsv

# analyse the whole repo (same as the “${t('scanLocal')}” button; uploads a summary, not code):
node Miraleaf/bin/miraleaf.mjs scan . --dry-run`}</pre>
        </details>
      </div>
      {scanning && <LocalScan projectId={projectId} onClose={() => setScanning(false)} />}
    </div>
  )
}
