import { useEffect, useMemo, useState } from 'react'
import { BookMarked, FileSearch, Plus, X } from 'lucide-react'
import { get, post } from '../api.js'
import { bridge, followIdentity } from '../desktop.js'
import { useI18n } from '../i18n.js'
import { readPdf, saveReferences } from '../pdftext.js'

const short = title => { const head = title.split(/:\s/)[0]; return head.length > 3 && head.length <= 34 ? head : title.length > 34 ? `${title.slice(0, 32)}…` : title }

function mapAction(label, activate) {
  return {
    role: 'button', tabIndex: 0, 'aria-label': label,
    onClick(event) { event.stopPropagation(); activate() },
    onKeyDown(event) {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      activate()
    },
  }
}

// 弧线和透明点击区共用路径，避免用户只能点到两端之间看不见的直线。
function Curve({ d, className }) {
  return <>
    <path d={d} className="map-hit" fill="none" />
    <path d={d} className={className} />
  </>
}

/** Weighted force layout, deterministic (no randomness): strong relations pull papers closer. */
function layout(papers, pairs) {
  const index = new Map(papers.map((paper, position) => [paper.id, position]))
  const nodes = papers.map((paper, position) => {
    const angle = (position / Math.max(1, papers.length)) * Math.PI * 2
    return { paper, x: Math.cos(angle) * 220, y: Math.sin(angle) * 220, vx: 0, vy: 0 }
  })
  // Strong relations pull closer, but never closer than a label's width (labels are up to ~34 characters).
  const springs = pairs.filter(entry => index.has(entry.a) && index.has(entry.b)).map(entry => ({ a: index.get(entry.a), b: index.get(entry.b), length: 170 + 260 / Math.sqrt(1 + entry.weight) }))
  const iterations = 320
  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const dx = nodes[i].x - nodes[j].x
        const dy = nodes[i].y - nodes[j].y
        const distance2 = Math.max(dx * dx + dy * dy, 25)
        // Strong repulsion inside label range keeps names apart.
        const force = (distance2 < 200 * 200 ? 60000 : 20000) / distance2
        const distance = Math.sqrt(distance2)
        nodes[i].vx += (dx / distance) * force; nodes[i].vy += (dy / distance) * force
        nodes[j].vx -= (dx / distance) * force; nodes[j].vy -= (dy / distance) * force
      }
    }
    for (const spring of springs) {
      const a = nodes[spring.a]
      const b = nodes[spring.b]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy))
      const force = (distance - spring.length) * 0.05
      a.vx += (dx / distance) * force; a.vy += (dy / distance) * force
      b.vx -= (dx / distance) * force; b.vy -= (dy / distance) * force
    }
    for (const node of nodes) {
      node.vx -= node.x * 0.003
      node.vy -= node.y * 0.003
      node.x += Math.max(-30, Math.min(30, node.vx)) * cooling
      node.y += Math.max(-30, Math.min(30, node.vy)) * cooling
      node.vx *= 0.5
      node.vy *= 0.5
    }
  }
  return new Map(nodes.map(node => [node.paper.id, node]))
}

/**
 * The paper map of a collection: papers only, joined by what links them
 * without anyone having said so — one citing the other, both citing the same
 * works, both building on the same model (or one of its family), training on
 * the same data… — and by the links people or the AI made. Select a paper or
 * a line to see the evidence.
 */
export function PaperMap({ collection, items, links, filteredItems, local, selected, onSelect, canEdit, onChanged, onError, onNotice }) {
  const { t } = useI18n()
  const [relations, setData] = useState(null)
  const data = useMemo(() => {
    if (!relations || !filteredItems) return relations
    const ids = new Set(filteredItems.map(item => item.id))
    const topWorks = relations.topWorks.map(work => ({ ...work, citedBy: work.citedBy.filter(id => ids.has(id)) }))
      .filter(work => work.citedBy.length >= 2).sort((a, b) => b.citedBy.length - a.citedBy.length)
    return { ...relations, topWorks, papers: relations.papers.filter(entry => ids.has(entry.id)),
      pairs: relations.pairs.filter(entry => ids.has(entry.a) && ids.has(entry.b)) }
  }, [relations, filteredItems])
  const [show, setShow] = useState({ cites: true, shared: true, concepts: true, links: true })
  // null: chosen from the data — papers in one field all cite the classics, so a single shared reference says little.
  const [chosenMin, setMinShared] = useState(null)
  const maxSharedAll = Math.max(1, ...(data?.pairs ?? []).map(entry => entry.shared.length))
  const minShared = Math.min(maxSharedAll, chosenMin ?? Math.max(1, Math.round(maxSharedAll * 0.35)))
  const [selectedPair, setPair] = useState(null)
  const [reading, setReading] = useState('')
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  // 添加和移除关联不会修改条目的更新时间。
  const signature = items.map(item => `${item.id}:${item.updated}:${item.referenceCount ?? ''}`).join()
    + '|' + links.map(edge => `${edge.from}:${edge.kind}:${edge.to}`).join()

  useEffect(() => {
    if (!collection) return
    let cancelled = false
    setLoadError('')
    get(`/api/library/collections/${collection.id}/relations`).then(next => {
      if (!cancelled) setData(next)
    }).catch(problem => { if (!cancelled) setLoadError(problem.message) })
    return () => { cancelled = true }
  }, [collection?.id, signature, retry])

  const visible = useMemo(() => (data?.pairs ?? []).map(entry => {
    const shared = show.shared && entry.shared.length >= minShared ? entry.shared : []
    const cites = show.cites ? entry.cites : []
    const concepts = show.concepts ? entry.concepts : []
    const links = show.links ? entry.links : []
    return { ...entry, shared, cites, concepts, links, weight: cites.length * 4 + links.length * 3 + concepts.length * 2 + Math.min(shared.length, 12) }
  }).filter(entry => entry.weight > 0), [data, show, minShared])
  const papers = data?.papers ?? []
  const positions = useMemo(() => layout(papers, visible), [papers, visible])
  const pair = selectedPair && visible.find(entry => entry.a === selectedPair.a && entry.b === selectedPair.b)
  useEffect(() => { if (!pair) setPair(null) }, [pair])

  if (loadError) return <div className="library-graph card row gap" role="alert">
    <span className="grow">{loadError}</span><button className="small" onClick={() => setRetry(value => value + 1)}>{t('uxRetry')}</button>
  </div>
  if (!data) return <div className="library-graph card muted center" role="status">{t('uxLoading')}</div>
  if (!papers.length) return <div className="library-graph card muted center">{t(filteredItems ? 'refsNoMatch' : 'libEmpty')}</div>
  const maxShared = maxSharedAll
  const missing = papers.filter(paper => !paper.references)
  const readable = bridge?.library ? missing.filter(paper => local[items.find(item => item.id === paper.id)?.key]) : []
  const title = id => papers.find(paper => paper.id === id)?.title ?? '?'
  const focus = pair ? [pair.a, pair.b] : positions.has(selected) ? [selected] : []
  const touches = entry => focus.length === 0 || focus.includes(entry.a) || focus.includes(entry.b)
  const xs = [...positions.values()].map(node => node.x)
  const ys = [...positions.values()].map(node => node.y)
  const width = Math.max(820, (Math.max(...xs, 0) - Math.min(...xs, 0)) + 260)
  const height = Math.max(480, (Math.max(...ys, 0) - Math.min(...ys, 0)) + 180)
  const cx = xs.length ? (Math.max(...xs) + Math.min(...xs)) / 2 : 0
  const cy = ys.length ? (Math.max(...ys) + Math.min(...ys)) / 2 : 0

  async function readLocal() {
    for (const [index, paper] of readable.entries()) {
      setReading(t('libReadingRefs').replace('{n}', index + 1).replace('{total}', readable.length))
      const item = items.find(entry => entry.id === paper.id)
      try {
        const file = await bridge.library.open(item.key)
        if (file) await saveReferences(item.id, (await readPdf(file.url)).references)
      } catch (problem) { onError(`${paper.title}: ${problem.message}`) }
    }
    setReading('')
    await onChanged().catch(problem => onError(problem.message))
  }

  async function addWork(work) {
    try {
      const draft = work.arxiv ? await post('/api/library/resolve', { arxiv: work.arxiv }).catch(() => null) : null
      const result = await followIdentity(await post(`/api/library/collections/${collection.id}/items`, draft ?? { kind: 'paper', title: work.title, ...(work.arxiv ? { ids: { arxiv: work.arxiv }, url: `https://arxiv.org/abs/${work.arxiv}` } : {}), ...(work.doi ? { ids: { doi: work.doi } } : {}), ...(work.year ? { date: work.year } : {}) }))
      await onChanged()
      onNotice(`${t(result.created ? 'batchNew' : 'batchMerged')} · ${result.item.title}`)
    } catch (problem) { onError(problem.message) }
  }

  const relationLabel = side => `${side.kinds.map(kind => t(`libLink_${kind}`)).join('/')} ${side.names.join(', ')}`

  return (
    <div className="paper-map card">
      <div className="paper-map-controls">
        {['cites', 'shared', 'concepts', 'links'].map(kind => (
          <label key={kind} className={`paper-map-toggle edge-${kind}`}>
            <input type="checkbox" disabled={!data.pairs.some(pair => pair[kind].length)} checked={show[kind]} onChange={() => setShow(old => ({ ...old, [kind]: !old[kind] }))} /><i />{t(`libMap_${kind}`)}
          </label>
        ))}
        <label className="paper-map-toggle">
          {t('libMapMinShared')} <input type="range" min={1} max={maxShared} disabled={!show.shared || maxShared <= 1} value={minShared} onChange={event => setMinShared(Number(event.target.value))} /> <b>{minShared}</b>
        </label>
      </div>
      {missing.length > 0 && (
        <div className="paper-map-missing small">
          <FileSearch size={13} /> {t('libMapMissing').replace('{n}', missing.length)}
          {readable.length > 0 && canEdit && <button className="tiny" disabled={Boolean(reading)} onClick={readLocal}>{reading || t('libMapReadLocal').replace('{n}', readable.length)}</button>}
        </div>
      )}
      <svg viewBox={`${cx - width / 2} ${cy - height / 2} ${width} ${height}`} width="100%" style={{ aspectRatio: `${width} / ${height}`, maxHeight: '64vh' }} onClick={() => setPair(null)}>
        <defs>
          <marker id="map-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="map-arrow" /></marker>
        </defs>
        {visible.map(entry => {
          const a = positions.get(entry.a)
          const b = positions.get(entry.b)
          if (!a || !b) return null
          const dim = !touches(entry)
          const active = pair && pair.a === entry.a && pair.b === entry.b
          const dx = b.x - a.x
          const dy = b.y - a.y
          const length = Math.max(1, Math.hypot(dx, dy))
          const nx = -dy / length
          const ny = dx / length
          const radius = 15
          return (
            <g key={`${entry.a}|${entry.b}`} className={`map-edge ${dim ? 'dim' : ''} ${active ? 'active' : ''}`} aria-pressed={!!active}
              {...mapAction(`${a.paper.title} — ${b.paper.title}`, () => setPair(active ? null : entry))}>
              {(entry.shared.length > 0 || entry.cites.length > 0) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="map-hit" />}
              {entry.shared.length > 0 && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="map-shared" style={{ strokeWidth: 1 + Math.log2(1 + entry.shared.length) * 1.6 }} />}
              {entry.concepts.length > 0 && <Curve d={`M${a.x},${a.y} Q${(a.x + b.x) / 2 + nx * 34},${(a.y + b.y) / 2 + ny * 34} ${b.x},${b.y}`} className="map-concepts" />}
              {entry.links.length > 0 && <Curve d={`M${a.x},${a.y} Q${(a.x + b.x) / 2 - nx * 34},${(a.y + b.y) / 2 - ny * 34} ${b.x},${b.y}`} className="map-links" />}
              {entry.cites.map(cite => {
                const from = positions.get(cite.from)
                const to = positions.get(cite.to)
                const ux = (to.x - from.x) / length
                const uy = (to.y - from.y) / length
                return <line key={cite.from} x1={from.x + ux * radius} y1={from.y + uy * radius} x2={to.x - ux * (radius + 3)} y2={to.y - uy * (radius + 3)} className="map-cite" markerEnd="url(#map-arrow)" />
              })}
              {(active || (selected && !dim && focus.length === 1)) && (
                <text x={(a.x + b.x) / 2 + nx * 14} y={(a.y + b.y) / 2 + ny * 14} className="map-edge-label">
                  {[entry.cites.length && t('libMap_cites'), entry.shared.length && `${entry.shared.length} ${t('libMapSharedShort')}`, entry.concepts.length && entry.concepts.slice(0, 3).map(concept => concept.same ? concept.a.names[0] : `${concept.a.names[0]}≈${concept.b.names[0]}`).join(', ')].filter(Boolean).join(' · ')}
                </text>
              )}
            </g>
          )
        })}
        {papers.map(paper => {
          const node = positions.get(paper.id)
          const dim = focus.length > 0 && !focus.includes(paper.id) && !visible.some(entry => touches(entry) && (entry.a === paper.id || entry.b === paper.id))
          const radius = 9 + Math.min(10, paper.citedInCollection * 3)
          return (
            <g key={paper.id} transform={`translate(${node.x},${node.y})`} className={`map-node kind-${paper.kind} ${selected === paper.id ? 'selected' : ''} ${dim ? 'dim' : ''} ${paper.references ? '' : 'no-refs'}`}
              {...mapAction(paper.title, () => { setPair(null); onSelect(paper.id) })}>
              <circle r={radius} />
              <text y={radius + 14} textAnchor="middle">{short(paper.title)}</text>
              <title>{`${paper.title}\n${t('libMapRefs').replace('{n}', paper.references)}`}</title>
            </g>
          )
        })}
      </svg>
      <div className="paper-map-legend small muted">
        <span><i className="edge-cites" />{t('libMap_cites')}</span><span><i className="edge-shared" />{t('libMap_shared')}</span>
        <span><i className="edge-concepts" />{t('libMap_concepts')}</span><span><i className="edge-links" />{t('libMap_links')}</span>
        <span>{t('libMapHint')}</span>
      </div>

      {pair ? (
        <div className="paper-map-evidence">
          <div className="row gap"><strong className="grow">{short(title(pair.a))} — {short(title(pair.b))}</strong>
            <button className="ghost tiny" aria-label={t('uxClose')} onClick={() => setPair(null)}><X size={14} /></button>
          </div>
          {pair.cites.map(cite => <div key={cite.from} className="small">→ {t('libMapCitesSentence').replace('{a}', short(title(cite.from))).replace('{b}', short(title(cite.to)))}</div>)}
          {pair.links.map((link, index) => <div key={index} className="small">⇢ {short(title(link.from))} <span className="chip accent">{t(`libLink_${link.kind}`)}</span> {short(title(link.to))}</div>)}
          {pair.concepts.length > 0 && <div className="small strong">{t('libMap_concepts')}</div>}
          {pair.concepts.map((entry, index) => (
            <div key={index} className="small paper-map-concept">
              <span>{short(title(pair.a))}: <span className="chip accent">{relationLabel(entry.a)}</span></span>
              <span className="muted">{entry.same ? '=' : '≈'}</span>
              <span>{short(title(pair.b))}: <span className="chip accent">{relationLabel(entry.b)}</span></span>
            </div>
          ))}
          {pair.shared.length > 0 && <div className="small strong">{t('libMapSharedTitle').replace('{n}', pair.shared.length)}</div>}
          <ul className="paper-map-works">
            {pair.shared.map((work, index) => (
              <li key={index} className="small">
                {work.arxiv ? <a href={`https://arxiv.org/abs/${work.arxiv}`} target="_blank" rel="noreferrer noopener">{work.title}</a> : work.title}
                {canEdit && <button className="ghost tiny" title={t('libMapAdd')} onClick={() => addWork(work)}><Plus size={11} /></button>}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="paper-map-evidence">
          <div className="small strong"><BookMarked size={13} /> {t('libMapTopWorks')}</div>
          {data.topWorks.length === 0 && <div className="small muted">{t('libMapNoWorks')}</div>}
          <ul className="paper-map-works">
            {data.topWorks.slice(0, 15).map((work, index) => (
              <li key={index} className="small">
                <span className="chip">{work.citedBy.length}/{papers.length}</span>{' '}
                {work.arxiv ? <a href={`https://arxiv.org/abs/${work.arxiv}`} target="_blank" rel="noreferrer noopener">{work.title}</a> : work.title}
                <span className="muted"> · {work.citedBy.map(id => short(title(id))).join(', ')}</span>
                {canEdit && <button className="ghost tiny" title={t('libMapAdd')} onClick={() => addWork(work)}><Plus size={11} /></button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
