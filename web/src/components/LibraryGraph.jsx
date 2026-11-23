import { useMemo } from 'react'

const KIND_CLASS = { paper: 'paper', blog: 'blog', post: 'post', web: 'web', note: 'note', concept: 'concept' }

/**
 * The library's ontology as a graph: sources and concepts as nodes, links as
 * edges. A small deterministic force layout (no randomness: the same graph
 * always lands the same way), computed once per change.
 */
function layout(items, links) {
  const index = new Map(items.map((item, position) => [item.id, position]))
  const edges = links.filter(edge => index.has(edge.from) && index.has(edge.to)).map(edge => ({ ...edge, a: index.get(edge.from), b: index.get(edge.to) }))
  const count = items.length
  const nodes = items.map((item, position) => {
    const angle = (position / Math.max(1, count)) * Math.PI * 2
    const radius = item.kind === 'concept' ? 120 : 260
    return { item, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, vx: 0, vy: 0, degree: 0 }
  })
  for (const edge of edges) { nodes[edge.a].degree += 1; nodes[edge.b].degree += 1 }
  const iterations = count > 300 ? 120 : 300
  for (let step = 0; step < iterations; step += 1) {
    const cooling = 1 - step / iterations
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const dx = nodes[i].x - nodes[j].x
        const dy = nodes[i].y - nodes[j].y
        const distance2 = Math.max(dx * dx + dy * dy, 25)
        const force = 2600 / distance2
        const distance = Math.sqrt(distance2)
        nodes[i].vx += (dx / distance) * force; nodes[i].vy += (dy / distance) * force
        nodes[j].vx -= (dx / distance) * force; nodes[j].vy -= (dy / distance) * force
      }
    }
    for (const edge of edges) {
      const a = nodes[edge.a]
      const b = nodes[edge.b]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy))
      const force = (distance - 110) * 0.04
      a.vx += (dx / distance) * force; a.vy += (dy / distance) * force
      b.vx -= (dx / distance) * force; b.vy -= (dy / distance) * force
    }
    for (const node of nodes) {
      // Unlinked nodes drift towards the middle instead of off to infinity.
      node.vx -= node.x * 0.004
      node.vy -= node.y * 0.004
      node.x += Math.max(-30, Math.min(30, node.vx)) * cooling
      node.y += Math.max(-30, Math.min(30, node.vy)) * cooling
      node.vx *= 0.5
      node.vy *= 0.5
    }
  }
  const xs = nodes.map(node => node.x)
  const ys = nodes.map(node => node.y)
  const pad = 90
  // A small graph keeps its natural size instead of being blown up to the panel's width.
  const width = Math.max(900, Math.max(...xs, 0) - Math.min(...xs, 0) + pad * 2)
  const height = Math.max(520, Math.max(...ys, 0) - Math.min(...ys, 0) + pad * 2)
  const cx = count ? (Math.max(...xs) + Math.min(...xs)) / 2 : 0
  const cy = count ? (Math.max(...ys) + Math.min(...ys)) / 2 : 0
  const box = [cx - width / 2, cy - height / 2, width, height]
  return { nodes, edges, box }
}

export function LibraryGraph({ items, links, aspects = [], selected, onSelect, t }) {
  const aspectLabel = new Map(aspects.map(aspect => [aspect.key, aspect.label.split(' · ').pop()]))
  const { nodes, edges, box } = useMemo(() => layout(items, links), [items, links])
  const neighbours = useMemo(() => new Set(edges.filter(edge => edge.from === selected || edge.to === selected).flatMap(edge => [edge.from, edge.to])), [edges, selected])
  if (!items.length) return <div className="library-graph card muted center">{t('libEmpty')}</div>
  return (
    <div className="library-graph card">
      <svg viewBox={box.join(' ')} width="100%" style={{ aspectRatio: `${box[2]} / ${box[3]}`, maxHeight: '72vh' }}>
        <defs>
          <marker id="lib-arrow" viewBox="0 0 10 10" refX="16" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" className="lib-arrow" /></marker>
        </defs>
        {edges.map((edge, position) => {
          const a = nodes[edge.a]
          const b = nodes[edge.b]
          const active = selected && (edge.from === selected || edge.to === selected)
          return (
            <g key={position} className={`lib-edge ${active ? 'active' : ''} ${selected && !active ? 'dim' : ''}`}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} markerEnd="url(#lib-arrow)" />
              {active && <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} className="lib-edge-label">{edge.aspect && aspectLabel.has(edge.aspect) ? aspectLabel.get(edge.aspect) : t(`libLink_${edge.kind}`)}</text>}
            </g>
          )
        })}
        {nodes.map(node => {
          const { item } = node
          const radius = item.kind === 'concept' ? 7 + Math.min(8, node.degree) : 9 + Math.min(6, node.degree)
          const dim = selected && selected !== item.id && !neighbours.has(item.id)
          return (
            <g key={item.id} transform={`translate(${node.x},${node.y})`} className={`lib-node kind-${KIND_CLASS[item.kind] ?? 'web'} ${selected === item.id ? 'selected' : ''} ${dim ? 'dim' : ''}`} onClick={() => onSelect(item.id)}>
              {item.kind === 'concept' ? <rect x={-radius} y={-radius} width={radius * 2} height={radius * 2} rx={3} transform="rotate(45)" /> : <circle r={radius} />}
              <text y={radius + 13} textAnchor="middle">{item.title.length > 34 ? `${item.title.slice(0, 32)}…` : item.title}</text>
            </g>
          )
        })}
      </svg>
      <div className="lib-legend small muted">
        {['paper', 'blog', 'post', 'web', 'concept'].map(kind => <span key={kind}><i className={`kind-${kind}`} />{t(`libOne_${kind}`)}</span>)}
      </div>
    </div>
  )
}
